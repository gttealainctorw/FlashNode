/**
 * Adapter for our own "Probar sin clave" endpoint (`POST /api/ai/free`, Workers AI, owned by agent D1).
 * Contract: request `{messages:[{role,content}], image?:{mime,base64}, maxTokens?, stream?}`;
 * response SSE `data: {"response":"..."}` chunks (optionally ending with `[DONE]`) or JSON `{response}`;
 * errors JSON `{error:{code,message}}` (e.g. `quota_exhausted`, `rate_limited`).
 */
import { AuthError, NetworkError, ProviderError, QuotaError, RateLimitError, abortError, isAbortError, scrubMessage } from './errors';
import { doFetch, parseRetryAfter, readErrorBody } from './http';
import { extractJson, stripThinking } from './json';
import type { ProviderInfo } from './providers';
import { schemaInstruction } from './schema';
import { readSse } from './sse';
import type { ChatImage, ChatMessage, ChatResult, JsonSchema, Usage } from './types';

export interface FreeRequest {
  readonly provider: ProviderInfo;
  readonly system?: string;
  readonly messages: readonly ChatMessage[];
  readonly schema?: JsonSchema;
  readonly image?: ChatImage;
  readonly signal?: AbortSignal;
  readonly onToken?: (delta: string) => void;
  readonly maxTokens?: number;
  readonly freeUrl: string;
  readonly fetch: typeof fetch;
  readonly lang?: 'es' | 'en';
}

type JsonObject = Record<string, unknown>;

/** Maps the endpoint's `{error:{code,message}}` to a typed error. */
export function freeError(status: number, body: string, headers: Headers | undefined): Error {
  let code = '';
  let message = '';
  try {
    const j = JSON.parse(body) as JsonObject;
    const e = (j.error ?? {}) as JsonObject;
    code = typeof e.code === 'string' ? e.code : '';
    message = typeof e.message === 'string' ? e.message : '';
  } catch {
    message = body.slice(0, 200);
  }
  message = scrubMessage(message || `HTTP ${status}`);
  const retry = parseRetryAfter(headers?.get('retry-after'));
  if (code === 'quota_exhausted') return new QuotaError(message, 'free');
  if (code === 'rate_limited' || status === 429) return new RateLimitError(message, 'free', retry);
  if (status === 401 || status === 403 || code === 'origin_not_allowed') return new AuthError(message, 'free');
  if (status >= 500) return new NetworkError(message, 'free', status);
  return new ProviderError(message, 'free', status);
}

function toUsage(u: unknown): Usage | undefined {
  if (!u || typeof u !== 'object') return undefined;
  const o = u as JsonObject;
  const inputTokens = typeof o.prompt_tokens === 'number' ? o.prompt_tokens : undefined;
  const outputTokens = typeof o.completion_tokens === 'number' ? o.completion_tokens : undefined;
  return inputTokens === undefined && outputTokens === undefined ? undefined : { inputTokens, outputTokens };
}

export async function freeChat(r: FreeRequest): Promise<ChatResult> {
  let system = r.system;
  if (r.schema) {
    const contract = schemaInstruction(r.schema, r.lang ?? 'en');
    system = system ? `${system}\n\n${contract}` : contract;
  }
  const messages: { role: string; content: string }[] = [];
  if (system) messages.push({ role: 'system', content: system });
  for (const m of r.messages) messages.push({ role: m.role, content: m.content });
  const stream = !!r.onToken;
  const body: JsonObject = { messages, stream };
  if (r.image) body.image = { mime: r.image.mime, base64: r.image.base64 };
  if (r.maxTokens !== undefined) body.maxTokens = r.maxTokens;

  const res = await doFetch(
    r.fetch,
    r.freeUrl,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: stream ? 'text/event-stream' : 'application/json' },
      body: JSON.stringify(body),
      signal: r.signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    },
    'free',
  );
  if (!res.ok) throw freeError(res.status, await readErrorBody(res), res.headers);

  const model = r.image ? (r.provider.visionModel ?? r.provider.defaultModel) : r.provider.defaultModel;
  const ctype = res.headers.get('content-type') ?? '';
  let raw = '';
  let usage: Usage | undefined;
  let finish: string | undefined;

  if (/text\/event-stream/i.test(ctype)) {
    let emitted = 0;
    try {
      for await (const ev of readSse(res, r.signal)) {
        const data = ev.data.trim();
        if (!data) continue;
        if (data === '[DONE]') break;
        let j: JsonObject;
        try {
          j = JSON.parse(data) as JsonObject;
        } catch {
          continue;
        }
        if (j.error || ev.event === 'error') throw freeError(200, JSON.stringify(j.error ? j : { error: j }), undefined);
        // Workers AI native chunks use `response`; tolerate OpenAI-style deltas too.
        let piece = typeof j.response === 'string' ? j.response : '';
        if (!piece && Array.isArray(j.choices)) {
          const c = j.choices[0] as JsonObject | undefined;
          const d = (c?.delta ?? {}) as JsonObject;
          if (typeof d.content === 'string') piece = d.content;
          if (typeof c?.finish_reason === 'string') finish = c.finish_reason;
        }
        const u = toUsage(j.usage);
        if (u) usage = u;
        if (piece) {
          raw += piece;
          if (r.onToken) {
            const clean = stripThinking(raw);
            if (clean.length > emitted) {
              r.onToken(clean.slice(emitted));
              emitted = clean.length;
            }
          }
        }
      }
    } catch (e) {
      if (isAbortError(e) || r.signal?.aborted) throw abortError();
      throw e;
    }
  } else {
    let j: JsonObject;
    try {
      j = (await res.json()) as JsonObject;
    } catch {
      throw new ProviderError('The free endpoint returned something that is not JSON.', 'free', res.status);
    }
    if (j.error) throw freeError(res.status, JSON.stringify(j), res.headers);
    // Workers AI may wrap: {response} or {result:{response}}.
    const inner = (j.result && typeof j.result === 'object' ? (j.result as JsonObject) : j) as JsonObject;
    raw = typeof inner.response === 'string' ? inner.response : '';
    usage = toUsage(inner.usage);
    if (raw) r.onToken?.(stripThinking(raw));
  }

  const text = stripThinking(raw);
  return {
    text,
    ...(r.schema ? { json: extractJson(text) } : {}),
    usage,
    stopReason: finish === 'length' ? 'length' : 'end',
    servedBy: { provider: 'free', model, via: 'free' },
  };
}

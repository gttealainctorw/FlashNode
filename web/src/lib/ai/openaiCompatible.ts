/**
 * Adapter for every OpenAI-compatible provider (Z.ai, SiliconFlow, Alibaba, OpenRouter, Gemini, Groq, Cerebras,
 * Mistral, DeepSeek, Ollama, LM Studio). Plain `fetch`; when `via === 'relay'` the same request goes to
 * `POST <relayUrl>?target=<encoded upstream url>` with the same headers.
 */
import { AuthError, ProviderError, QuotaError, RateLimitError, RefusalError, abortError, isAbortError, scrubMessage } from './errors';
import { contentToText, doFetch, errorText, httpError, readErrorBody } from './http';
import { extractJson, stripThinking } from './json';
import type { ProviderInfo } from './providers';
import { schemaInstruction } from './schema';
import { readSse } from './sse';
import type { ChatImage, ChatMessage, ChatResult, JsonSchema, ServedBy, StopReason, Usage } from './types';

export interface OpenAiRequest {
  readonly provider: ProviderInfo;
  readonly model: string;
  readonly apiKey?: string;
  readonly system?: string;
  readonly messages: readonly ChatMessage[];
  readonly schema?: JsonSchema;
  readonly schemaName?: string;
  readonly image?: ChatImage;
  readonly signal?: AbortSignal;
  readonly onToken?: (delta: string) => void;
  readonly maxTokens?: number;
  readonly temperature?: number;
  readonly baseUrl: string;
  readonly via: 'direct' | 'relay' | 'local';
  readonly relayUrl: string;
  readonly fetch: typeof fetch;
  readonly lang?: 'es' | 'en';
  /** Non-streaming even when onToken is absent is the default; set to force streaming. */
  readonly stream?: boolean;
}

type JsonObject = Record<string, unknown>;

export function chatUrl(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
}

/** Final URL the browser calls (relay wraps the upstream URL). */
export function requestUrl(upstream: string, via: OpenAiRequest['via'], relayUrl: string): string {
  return via === 'relay' ? `${relayUrl}?target=${encodeURIComponent(upstream)}` : upstream;
}

export function buildMessages(system: string | undefined, messages: readonly ChatMessage[], image?: ChatImage): JsonObject[] {
  const out: JsonObject[] = [];
  if (system) out.push({ role: 'system', content: system });
  messages.forEach((m, i) => {
    const isLast = i === messages.length - 1;
    if (image && isLast && m.role === 'user') {
      out.push({
        role: 'user',
        content: [
          { type: 'text', text: m.content },
          { type: 'image_url', image_url: { url: `data:${image.mime};base64,${image.base64}` } },
        ],
      });
    } else {
      out.push({ role: m.role, content: m.content });
    }
  });
  return out;
}

export function mapFinishReason(reason: unknown): StopReason {
  switch (reason) {
    case 'stop':
    case 'end_turn':
      return 'end';
    case 'length':
    case 'max_tokens':
      return 'length';
    case 'content_filter':
    case 'refusal':
      return 'refusal';
    default:
      return reason == null ? 'end' : 'other';
  }
}

function toUsage(u: unknown): Usage | undefined {
  if (!u || typeof u !== 'object') return undefined;
  const o = u as JsonObject;
  const inputTokens = typeof o.prompt_tokens === 'number' ? o.prompt_tokens : undefined;
  const outputTokens = typeof o.completion_tokens === 'number' ? o.completion_tokens : undefined;
  return inputTokens === undefined && outputTokens === undefined ? undefined : { inputTokens, outputTokens };
}

/** Error object found inside a 200 response / SSE event. */
export function inlineError(provider: ProviderInfo['id'], err: unknown, apiKey?: string): Error {
  const text = scrubMessage(errorText(JSON.stringify({ error: err })) || 'Provider error', apiKey);
  const code = typeof err === 'object' && err !== null ? String((err as JsonObject).code ?? (err as JsonObject).type ?? '') : '';
  if (/quota|balance|insufficient|billing|credit/i.test(`${code} ${text}`)) return new QuotaError(text, provider);
  if (/rate|too[_ ]many|overloaded/i.test(`${code} ${text}`)) return new RateLimitError(text, provider);
  if (/auth|api[_ ]?key|unauthori[sz]ed|permission/i.test(`${code} ${text}`)) return new AuthError(text, provider);
  return new ProviderError(text, provider);
}

function buildBody(r: OpenAiRequest, withFormat: boolean, stream: boolean): string {
  const native = r.provider.jsonMode;
  let system = r.system;
  if (r.schema && native !== 'json_schema') {
    const contract = schemaInstruction(r.schema, r.lang ?? 'en');
    system = system ? `${system}\n\n${contract}` : contract;
  }
  const body: JsonObject = {
    model: r.model,
    messages: buildMessages(system, r.messages, r.image),
    stream,
  };
  if (r.maxTokens !== undefined) body.max_tokens = r.maxTokens;
  if (r.temperature !== undefined) body.temperature = r.temperature;
  if (stream && r.provider.streamUsage) body.stream_options = { include_usage: true };
  if (r.schema && withFormat) {
    if (native === 'json_schema') {
      body.response_format = { type: 'json_schema', json_schema: { name: r.schemaName ?? 'result', schema: r.schema, strict: true } };
    } else if (native === 'json_object') {
      body.response_format = { type: 'json_object' };
    }
  }
  return JSON.stringify(body);
}

function servedBy(r: OpenAiRequest, model: string): ServedBy {
  return { provider: r.provider.id, model, via: r.via };
}

export async function openAiChat(r: OpenAiRequest): Promise<ChatResult> {
  const upstream = chatUrl(r.baseUrl);
  const url = requestUrl(upstream, r.via, r.relayUrl);
  const stream = r.stream ?? !!r.onToken;
  const hasNativeFormat = !!r.schema && r.provider.jsonMode !== 'none';

  const send = async (withFormat: boolean): Promise<Response> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: stream ? 'text/event-stream' : 'application/json' };
    if (r.apiKey) headers.Authorization = `Bearer ${r.apiKey}`;
    return doFetch(
      r.fetch,
      url,
      { method: 'POST', headers, body: buildBody(r, withFormat, stream), signal: r.signal, credentials: 'omit', referrerPolicy: 'no-referrer' },
      r.provider.id,
      r.apiKey,
    );
  };

  let res = await send(hasNativeFormat);
  if (!res.ok) {
    const body = await readErrorBody(res);
    // Some providers/models reject `response_format`: retry once without it (the schema is still in the prompt).
    if (hasNativeFormat && res.status === 400 && /response_format|json_schema|json_object|structured/i.test(body)) {
      res = await send(false);
      if (!res.ok) throw httpError(res.status, await readErrorBody(res), res.headers, r.provider.id, r.apiKey);
    } else {
      throw httpError(res.status, body, res.headers, r.provider.id, r.apiKey);
    }
  }

  const ctype = res.headers.get('content-type') ?? '';
  const result = stream && /text\/event-stream/i.test(ctype) ? await readStream(res, r) : await readJson(res, r);
  if (result.stopReason === 'refusal') throw new RefusalError('The model declined to answer.', r.provider.id, result.refusalCategory);
  return r.schema ? { ...result, json: extractJson(result.text) } : result;
}

async function readJson(res: Response, r: OpenAiRequest): Promise<ChatResult> {
  let data: JsonObject;
  try {
    data = (await res.json()) as JsonObject;
  } catch {
    throw new ProviderError('The provider returned something that is not JSON.', r.provider.id, res.status);
  }
  if (data.error) throw inlineError(r.provider.id, data.error, r.apiKey);
  const choice = (Array.isArray(data.choices) ? data.choices[0] : undefined) as JsonObject | undefined;
  const message = (choice?.message ?? {}) as JsonObject;
  const text = stripThinking(contentToText(message.content));
  if (typeof message.refusal === 'string' && message.refusal && !text) {
    return { text: '', stopReason: 'refusal', servedBy: servedBy(r, r.model), refusalCategory: null };
  }
  if (text) r.onToken?.(text);
  const model = typeof data.model === 'string' ? data.model : r.model;
  return { text, usage: toUsage(data.usage), stopReason: mapFinishReason(choice?.finish_reason), servedBy: servedBy(r, model) };
}

async function readStream(res: Response, r: OpenAiRequest): Promise<ChatResult> {
  let raw = '';
  let finish: unknown;
  let usage: Usage | undefined;
  let model = r.model;
  // Text between <think> and </think> is not forwarded to the UI token callback.
  let emitted = 0;
  const forward = (): void => {
    if (!r.onToken) return;
    const clean = stripThinking(raw);
    if (clean.length > emitted) {
      r.onToken(clean.slice(emitted));
      emitted = clean.length;
    }
  };
  try {
    for await (const ev of readSse(res, r.signal)) {
      const data = ev.data.trim();
      if (!data) continue;
      if (data === '[DONE]') break;
      let json: JsonObject;
      try {
        json = JSON.parse(data) as JsonObject;
      } catch {
        continue; // keep-alive / partial garbage: ignore
      }
      if (ev.event === 'error' || json.error) throw inlineError(r.provider.id, json.error ?? json, r.apiKey);
      if (typeof json.model === 'string') model = json.model;
      const u = toUsage(json.usage);
      if (u) usage = u;
      const choice = (Array.isArray(json.choices) ? json.choices[0] : undefined) as JsonObject | undefined;
      if (!choice) continue;
      const delta = (choice.delta ?? {}) as JsonObject;
      const piece = contentToText(delta.content);
      if (piece) {
        raw += piece;
        forward();
      }
      if (choice.finish_reason != null) finish = choice.finish_reason;
    }
  } catch (e) {
    if (isAbortError(e) || r.signal?.aborted) throw abortError();
    throw e;
  }
  return { text: stripThinking(raw), usage, stopReason: mapFinishReason(finish), servedBy: servedBy(r, model) };
}

/** GET {base}/models → model ids (best effort; used by the UI to refresh editable model lists). */
export async function listOpenAiModels(
  provider: ProviderInfo,
  opts: { apiKey?: string; baseUrl: string; via: OpenAiRequest['via']; relayUrl: string; fetch: typeof fetch; signal?: AbortSignal },
): Promise<string[]> {
  // The relay is POST-only (spec 5): relayed providers cannot list models; the UI keeps the editable static list.
  if (opts.via === 'relay') return [];
  const upstream = `${opts.baseUrl.replace(/\/+$/, '')}/models`;
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (opts.apiKey) headers.Authorization = `Bearer ${opts.apiKey}`;
  const res = await doFetch(opts.fetch, requestUrl(upstream, opts.via, opts.relayUrl), { method: 'GET', headers, signal: opts.signal, credentials: 'omit', referrerPolicy: 'no-referrer' }, provider.id, opts.apiKey);
  if (!res.ok) throw httpError(res.status, await readErrorBody(res), res.headers, provider.id, opts.apiKey);
  const data = (await res.json()) as JsonObject;
  const list = Array.isArray(data.data) ? data.data : Array.isArray(data.models) ? data.models : [];
  return list
    .map((m) => (m && typeof m === 'object' ? String((m as JsonObject).id ?? (m as JsonObject).name ?? '') : ''))
    .filter(Boolean)
    .map((id) => id.replace(/^models\//, ''))
    .slice(0, 500);
}

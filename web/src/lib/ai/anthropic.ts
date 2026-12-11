/**
 * Anthropic adapter on the official SDK (`@anthropic-ai/sdk`), following the `claude-api` skill:
 *  - browser use: `dangerouslyAllowBrowser: true` (the key is the user's own and stays in their browser);
 *  - streaming via `client.beta.messages.stream(...)` + `finalMessage()`; text deltas go to `onToken`;
 *  - Claude 5.5 models: thinking is always adaptive -> the `thinking` field is NEVER sent (no `budget_tokens`, no
 *    `disabled`); depth is controlled with `output_config.effort` (set explicitly, default `medium`);
 *  - JSON via structured outputs: `output_config.format = {type:'json_schema', schema}` (constraints stripped, the
 *    original schema is re-validated locally); NO forced `tool_choice`;
 *  - safety: `stop_reason === 'refusal'` is surfaced (the client throws RefusalError) and server-side fallbacks are
 *    on by default (`fallbacks: "default"` + beta `server-side-fallback-2026-07-01`), except for Haiku, which has none.
 * This module is imported lazily (dynamic import) so the SDK stays out of the initial bundle.
 */
import Anthropic from '@anthropic-ai/sdk';
import { AuthError, NetworkError, ProviderError, QuotaError, RateLimitError, UnsupportedError, abortError, scrubMessage } from './errors';
import { parseRetryAfter } from './http';
import { extractJson } from './json';
import { toAnthropicSchema } from './schema';
import type { ChatImage, ChatMessage, ChatResult, Effort, JsonSchema, StopReason } from './types';

export const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
const DEFAULT_MAX_TOKENS = 16000;

export interface AnthropicRequest {
  readonly model: string;
  readonly apiKey: string;
  readonly system?: string;
  readonly messages: readonly ChatMessage[];
  readonly schema?: JsonSchema;
  readonly image?: ChatImage;
  readonly signal?: AbortSignal;
  readonly onToken?: (delta: string) => void;
  readonly effort?: Effort;
  readonly maxTokens?: number;
  readonly fetch?: typeof fetch;
}

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const;
type ImageType = (typeof IMAGE_TYPES)[number];

/** Haiku 5.5 has no server-side fallback: sending `fallbacks` there is wrong (the skill says not to). */
export function supportsServerFallback(model: string): boolean {
  return !/haiku/i.test(model);
}

/** Effort is a Claude 5.x parameter; older models (user-edited ids) would reject it. */
export function supportsEffort(model: string): boolean {
  return /^claude-(opus|sonnet|haiku|fable|mythos)-5/i.test(model);
}

export function makeClient(apiKey: string, f?: typeof fetch): Anthropic {
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 1, ...(f ? { fetch: f } : {}) });
}

/** The exact request body/params (exported so tests and the UI "what is sent" view can inspect them). */
export function buildParams(r: AnthropicRequest): Anthropic.Beta.Messages.MessageCreateParamsNonStreaming {
  const last = r.messages.length - 1;
  const messages: Anthropic.Beta.BetaMessageParam[] = r.messages.map((m, i) => {
    if (r.image && i === last && m.role === 'user') {
      const media = r.image.mime as ImageType;
      return {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: media, data: r.image.base64 } },
          { type: 'text', text: m.content },
        ],
      };
    }
    return { role: m.role, content: m.content };
  });
  const outputConfig: Anthropic.Beta.Messages.BetaOutputConfig = {};
  if (supportsEffort(r.model)) outputConfig.effort = r.effort ?? 'medium';
  else if (r.effort) outputConfig.effort = r.effort;
  if (r.schema) outputConfig.format = { type: 'json_schema', schema: toAnthropicSchema(r.schema) };

  return {
    model: r.model,
    max_tokens: r.maxTokens ?? DEFAULT_MAX_TOKENS,
    ...(r.system ? { system: r.system } : {}),
    messages,
    ...(Object.keys(outputConfig).length ? { output_config: outputConfig } : {}),
    ...(supportsServerFallback(r.model) ? { betas: [FALLBACK_BETA], fallbacks: 'default' as const } : {}),
  };
}

function mapStop(reason: string | null | undefined): StopReason {
  switch (reason) {
    case 'end_turn':
    case 'stop_sequence':
      return 'end';
    case 'max_tokens':
    case 'model_context_window_exceeded':
      return 'length';
    case 'refusal':
      return 'refusal';
    default:
      return 'other';
  }
}

export function mapAnthropicError(e: unknown, apiKey?: string): Error {
  if (e instanceof Anthropic.APIUserAbortError) return abortError();
  if (e instanceof Error && e.name === 'AbortError') return e;
  if (e instanceof Anthropic.APIConnectionError) {
    return new NetworkError(`Could not reach Anthropic (${scrubMessage(e.message, apiKey)}). Check your connection.`, 'anthropic');
  }
  if (e instanceof Anthropic.APIError) {
    const text = scrubMessage(e.apiMessage ?? e.message, apiKey);
    const status = e.status as number | undefined;
    const quota = /credit balance|insufficient|billing|quota/i.test(text);
    if (status === 401) return new AuthError(text, 'anthropic');
    if (status === 402 || (status === 400 && quota)) return new QuotaError(text, 'anthropic');
    if (status === 403) return quota ? new QuotaError(text, 'anthropic') : new AuthError(text, 'anthropic');
    if (status === 429) return quota ? new QuotaError(text, 'anthropic') : new RateLimitError(text, 'anthropic', parseRetryAfter(e.headers?.get('retry-after')));
    if (status !== undefined && status >= 500) return new NetworkError(text, 'anthropic', status);
    return new ProviderError(text, 'anthropic', status);
  }
  return new NetworkError(scrubMessage(e instanceof Error ? e.message : String(e), apiKey), 'anthropic');
}

export async function anthropicChat(r: AnthropicRequest): Promise<ChatResult> {
  if (r.image && !IMAGE_TYPES.includes(r.image.mime as ImageType)) {
    throw new UnsupportedError(`Claude accepts JPEG, PNG, GIF and WebP images, not ${r.image.mime}.`, 'anthropic');
  }
  const client = makeClient(r.apiKey, r.fetch);
  try {
    // Always stream: long outputs (code generation, adaptive thinking) must not hit HTTP timeouts.
    const stream = client.beta.messages.stream(buildParams(r), { signal: r.signal });
    if (r.onToken) {
      const cb = r.onToken;
      stream.on('text', (delta: string) => cb(delta));
    }
    const msg = await stream.finalMessage();

    const text = msg.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('');
    const iterations = (msg.usage as unknown as { iterations?: { type?: string }[] }).iterations ?? [];
    const fellBack = iterations.some((it) => it.type === 'fallback_message') || msg.content.some((b) => b.type === 'fallback');
    const stopReason = mapStop(msg.stop_reason);
    const category = (msg as { stop_details?: { category?: string | null } | null }).stop_details?.category;
    return {
      text,
      ...(r.schema && stopReason !== 'refusal' ? { json: extractJson(text) } : {}),
      usage: { inputTokens: msg.usage.input_tokens, outputTokens: msg.usage.output_tokens },
      stopReason,
      servedBy: { provider: 'anthropic', model: msg.model, via: 'direct', ...(fellBack ? { fallback: true } : {}) },
      ...(stopReason === 'refusal' ? { refusalCategory: category ?? null } : {}),
    };
  } catch (e) {
    throw mapAnthropicError(e, r.apiKey);
  }
}

/** Cheap key check: listing one model costs nothing and needs no tokens. */
export async function anthropicPing(apiKey: string, f?: typeof fetch, signal?: AbortSignal): Promise<void> {
  const client = makeClient(apiKey, f);
  try {
    await client.models.list({ limit: 1 }, { signal });
  } catch (e) {
    throw mapAnthropicError(e, apiKey);
  }
}


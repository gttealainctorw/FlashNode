/**
 * Common chat interface over every provider:
 *   chat({ provider, model, apiKey, system, messages, schema?, image?, signal, onToken, effort? })
 *     -> { text, json?, usage?, stopReason, servedBy }
 * Adapters: anthropic (official SDK, lazy-loaded), openaiCompatible (fetch), free (our /api/ai/free).
 * Relay providers (`cors: 'relay'`) send the same OpenAI-style request through `POST /api/ai/relay?target=<url>`.
 */
import { AiError, AuthError, NetworkError, ProviderError, QuotaError, RateLimitError, RefusalError, UnsupportedError, isAbortError } from './errors';
import { freeChat } from './free';
import { chatUrl, listOpenAiModels, openAiChat } from './openaiCompatible';
import { getProvider, isLocalUrl, resolveModel, type ProviderInfo } from './providers';
import type { ChatDeps, ChatFn, ChatParams, ChatRequest, ChatResult, ProviderId } from './types';

export const DEFAULT_RELAY_URL = '/api/ai/relay';
export const DEFAULT_FREE_URL = '/api/ai/free';

function pickFetch(deps?: ChatDeps): typeof fetch {
  if (deps?.fetch) return deps.fetch;
  return (input, init) => globalThis.fetch(input, init);
}

function effectiveBaseUrl(p: ProviderInfo, override: string | undefined): string {
  if (override && override.trim()) {
    if (!p.baseUrlEditable) throw new UnsupportedError(`The endpoint of ${p.name} cannot be changed.`, p.id);
    if (!isLocalUrl(override)) throw new UnsupportedError('Custom endpoints must point to localhost (http://localhost:… or http://127.0.0.1:…).', p.id);
    return override.trim();
  }
  return p.baseUrl;
}

export async function chat(params: ChatParams, deps?: ChatDeps): Promise<ChatResult> {
  const p = getProvider(params.provider);
  if (params.signal?.aborted) {
    const e = new Error('Cancelled');
    e.name = 'AbortError';
    throw e;
  }
  if (p.requiresKey && !params.apiKey) throw new AuthError(`${p.name} needs an API key.`, p.id);
  if (params.image && !p.supportsVision) throw new UnsupportedError(`${p.name} cannot read images. Pick a provider with vision.`, p.id);
  const model = resolveModel(p, params.model, !!params.image);
  const f = pickFetch(deps);

  let result: ChatResult;
  switch (p.protocol) {
    case 'anthropic': {
      const { anthropicChat } = await import('./anthropic');
      result = await anthropicChat({
        model,
        apiKey: params.apiKey ?? '',
        system: params.system,
        messages: params.messages,
        schema: params.schema,
        image: params.image,
        signal: params.signal,
        onToken: params.onToken,
        effort: params.effort ?? p.defaultEffort,
        maxTokens: params.maxTokens,
        fetch: deps?.fetch,
      });
      break;
    }
    case 'free':
      result = await freeChat({
        provider: p,
        system: params.system,
        messages: params.messages,
        schema: params.schema,
        image: params.image,
        signal: params.signal,
        onToken: params.onToken,
        maxTokens: params.maxTokens,
        freeUrl: deps?.freeUrl ?? DEFAULT_FREE_URL,
        fetch: f,
      });
      break;
    case 'openai':
      result = await openAiChat({
        provider: p,
        model,
        apiKey: params.apiKey,
        system: params.system,
        messages: params.messages,
        schema: params.schema,
        schemaName: params.schemaName,
        image: params.image,
        signal: params.signal,
        onToken: params.onToken,
        maxTokens: params.maxTokens,
        temperature: params.temperature,
        baseUrl: effectiveBaseUrl(p, params.baseUrl),
        via: p.cors === 'relay' ? 'relay' : p.cors === 'local' ? 'local' : 'direct',
        relayUrl: deps?.relayUrl ?? DEFAULT_RELAY_URL,
        fetch: f,
      });
      break;
  }
  if (result.stopReason === 'refusal') {
    throw new RefusalError('The model declined to answer this request.', p.id, result.refusalCategory);
  }
  return result;
}

/** Binds provider/model/key once; this is what tasks receive (they never see the key). */
export function bindChat(
  base: { provider: ProviderId; model?: string; apiKey?: string; baseUrl?: string; effort?: ChatParams['effort'] },
  deps?: ChatDeps,
): ChatFn {
  return (req: ChatRequest) => chat({ ...req, effort: req.effort ?? base.effort, provider: base.provider, model: base.model, apiKey: base.apiKey, baseUrl: base.baseUrl }, deps);
}

export type TestResult =
  | { readonly ok: true; readonly latencyMs: number; readonly model: string; readonly via: 'direct' | 'relay' | 'free' | 'local' }
  | { readonly ok: false; readonly kind: 'auth' | 'quota' | 'rate_limit' | 'network' | 'refusal' | 'unsupported' | 'other'; readonly message: string; readonly retryAfterSec?: number };

export function describeFailure(e: unknown): Extract<TestResult, { ok: false }> {
  if (e instanceof AuthError) return { ok: false, kind: 'auth', message: e.message };
  if (e instanceof QuotaError) return { ok: false, kind: 'quota', message: e.message };
  if (e instanceof RateLimitError) return { ok: false, kind: 'rate_limit', message: e.message, retryAfterSec: e.retryAfterSec };
  if (e instanceof NetworkError) return { ok: false, kind: 'network', message: e.message };
  if (e instanceof RefusalError) return { ok: false, kind: 'refusal', message: e.message };
  if (e instanceof UnsupportedError) return { ok: false, kind: 'unsupported', message: e.message };
  if (e instanceof AiError || e instanceof ProviderError) return { ok: false, kind: 'other', message: e.message };
  if (isAbortError(e)) return { ok: false, kind: 'other', message: 'Cancelled' };
  return { ok: false, kind: 'other', message: e instanceof Error ? e.message : String(e) };
}

/** Cheap connectivity/key check. Never throws (except nothing): returns a typed result for the UI. */
export async function testConnection(
  provider: ProviderId,
  apiKey: string | undefined,
  opts: { model?: string; baseUrl?: string; signal?: AbortSignal } = {},
  deps?: ChatDeps,
): Promise<TestResult> {
  const p = getProvider(provider);
  const started = Date.now();
  try {
    if (p.protocol === 'anthropic') {
      if (!apiKey) throw new AuthError(`${p.name} needs an API key.`, p.id);
      const { anthropicPing } = await import('./anthropic');
      await anthropicPing(apiKey, deps?.fetch, opts.signal);
      return { ok: true, latencyMs: Date.now() - started, model: resolveModel(p, opts.model, false), via: 'direct' };
    }
    const res = await chat(
      {
        provider,
        model: opts.model,
        apiKey,
        baseUrl: opts.baseUrl,
        signal: opts.signal,
        messages: [{ role: 'user', content: 'Reply with the single word: ok' }],
        maxTokens: p.id === 'free' ? undefined : 32,
      },
      deps,
    );
    return { ok: true, latencyMs: Date.now() - started, model: res.servedBy.model, via: res.servedBy.via };
  } catch (e) {
    return describeFailure(e);
  }
}

/** Model ids reported by the provider (`GET /models`), for the editable model picker. Empty when not available. */
export async function listModels(
  provider: ProviderId,
  apiKey: string | undefined,
  opts: { baseUrl?: string; signal?: AbortSignal } = {},
  deps?: ChatDeps,
): Promise<string[]> {
  const p = getProvider(provider);
  if (p.protocol !== 'openai') return [];
  const base = effectiveBaseUrl(p, opts.baseUrl);
  return listOpenAiModels(p, {
    apiKey,
    baseUrl: base,
    via: p.cors === 'relay' ? 'relay' : p.cors === 'local' ? 'local' : 'direct',
    relayUrl: deps?.relayUrl ?? DEFAULT_RELAY_URL,
    fetch: pickFetch(deps),
    signal: opts.signal,
  });
}

/** The URL a request would be sent to (for the "what leaves your browser" disclosure in the UI). */
export function describeDestination(provider: ProviderId, baseUrl?: string): { readonly host: string; readonly viaRelay: boolean; readonly url: string } {
  const p = getProvider(provider);
  if (p.protocol === 'free') return { host: 'FlashNode (/api/ai/free)', viaRelay: false, url: DEFAULT_FREE_URL };
  const base = effectiveBaseUrl(p, baseUrl);
  const url = p.protocol === 'anthropic' ? `${base}/v1/messages` : chatUrl(base);
  return { host: new URL(base).host, viaRelay: p.cors === 'relay', url };
}

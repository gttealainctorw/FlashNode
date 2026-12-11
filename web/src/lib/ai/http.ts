/** Shared HTTP helpers for the fetch-based adapters: error mapping and abortable fetch. */
import { AuthError, NetworkError, ProviderError, QuotaError, RateLimitError, abortError, isAbortError, scrubMessage } from './errors';
import type { AiError } from './errors';
import type { ProviderId } from './types';

export function parseRetryAfter(value: string | null | undefined): number | undefined {
  if (!value) return undefined;
  const n = Number(value);
  if (Number.isFinite(n) && n >= 0) return Math.ceil(n);
  const date = Date.parse(value);
  if (Number.isFinite(date)) return Math.max(0, Math.ceil((date - Date.now()) / 1000));
  return undefined;
}

const QUOTA_RE = /insufficient[_ ]?(quota|balance|funds)|exceeded your current quota|quota[_ ]?(exceeded|exhausted)|billing|credit balance|out of credits|payment required|balance is not enough|account.*(suspended|overdue)/i;

/** Pulls a short human message out of the typical error bodies (`{error:{message}}`, `{message}`, `{error:"..."}`). */
export function errorText(body: string): string {
  try {
    const j = JSON.parse(body) as unknown;
    if (j && typeof j === 'object') {
      const o = j as Record<string, unknown>;
      const err = o.error;
      if (typeof err === 'string') return err;
      if (err && typeof err === 'object') {
        const e = err as Record<string, unknown>;
        const parts = [e.code, e.type, e.message].filter((x): x is string => typeof x === 'string');
        if (parts.length) return parts.join(': ');
      }
      if (typeof o.message === 'string') return o.message;
      if (Array.isArray(j) && j[0] && typeof j[0] === 'object') return errorText(JSON.stringify(j[0]));
    }
  } catch {
    /* not JSON */
  }
  return body.trim().slice(0, 300);
}

/** Maps an HTTP failure to a typed error. The message is scrubbed of anything key-like. */
export function httpError(status: number, body: string, headers: Headers | undefined, provider: ProviderId, apiKey?: string): AiError {
  const text = scrubMessage(errorText(body) || `HTTP ${status}`, apiKey);
  if (status === 401 || status === 403) {
    return QUOTA_RE.test(text) ? new QuotaError(text, provider) : new AuthError(text, provider);
  }
  if (status === 402) return new QuotaError(text, provider);
  if (status === 429) {
    if (QUOTA_RE.test(text)) return new QuotaError(text, provider);
    return new RateLimitError(text, provider, parseRetryAfter(headers?.get('retry-after')));
  }
  if (status >= 500) return new NetworkError(text, provider, status);
  return new ProviderError(text, provider, status);
}

/** fetch wrapper: turns network failures into NetworkError, keeps AbortError intact. */
export async function doFetch(f: typeof fetch, url: string, init: RequestInit, provider: ProviderId, apiKey?: string): Promise<Response> {
  try {
    return await f(url, init);
  } catch (e) {
    if (isAbortError(e) || init.signal?.aborted) throw abortError();
    const msg = scrubMessage(e instanceof Error ? e.message : String(e), apiKey);
    throw new NetworkError(`Could not reach the AI service (${msg}). Check your connection; for local models also OLLAMA_ORIGINS / CORS.`, provider);
  }
}

export async function readErrorBody(res: Response): Promise<string> {
  try {
    return (await res.text()).slice(0, 4000);
  } catch {
    return '';
  }
}

/** Collects text of an OpenAI `message.content` that can be a string or an array of parts. */
export function contentToText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((p) => (p && typeof p === 'object' && typeof (p as { text?: unknown }).text === 'string' ? (p as { text: string }).text : ''))
      .join('');
  }
  return '';
}

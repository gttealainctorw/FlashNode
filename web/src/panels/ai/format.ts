/** Pure helpers of the AI panels (no DOM, no Svelte): error classification for the UI, small text formatting. */
import {
  AuthError,
  NetworkError,
  QuotaError,
  RateLimitError,
  RefusalError,
  SchemaError,
  SecretLeakError,
  UnsupportedError,
  isAbortError,
  scrubMessage,
  type Bilingual,
  type Lang,
} from '../../lib/ai';

export type ErrorKind = 'quota' | 'rate_limit' | 'auth' | 'refusal' | 'schema' | 'network' | 'unsupported' | 'leak' | 'other';

export interface ErrorView {
  readonly kind: ErrorKind;
  /** i18n key (`ai.err.*`). */
  readonly key: string;
  readonly params: Readonly<Record<string, string | number>>;
  /** What the notice offers next. */
  readonly action: 'settings' | 'provider' | 'retry' | 'none';
  readonly retryAfterSec?: number;
}

/** Maps any thrown value to a calm, actionable message. Never includes raw provider text for known kinds. */
export function errorView(e: unknown, providerName: string): ErrorView {
  const base = { name: providerName };
  if (e instanceof QuotaError) return { kind: 'quota', key: 'ai.err.quota', params: base, action: 'provider' };
  if (e instanceof RateLimitError) {
    const s = e.retryAfterSec && e.retryAfterSec > 0 ? Math.min(Math.ceil(e.retryAfterSec), 600) : 20;
    return { kind: 'rate_limit', key: 'ai.err.rate', params: { ...base, s }, action: 'retry', retryAfterSec: s };
  }
  if (e instanceof AuthError) return { kind: 'auth', key: 'ai.err.auth', params: base, action: 'settings' };
  if (e instanceof RefusalError) return { kind: 'refusal', key: 'ai.err.refusal', params: base, action: 'retry' };
  if (e instanceof SchemaError) return { kind: 'schema', key: 'ai.err.schema', params: base, action: 'retry' };
  if (e instanceof SecretLeakError) return { kind: 'leak', key: 'ai.err.leak', params: base, action: 'none' };
  if (e instanceof NetworkError) return { kind: 'network', key: 'ai.err.network', params: base, action: 'retry' };
  if (e instanceof UnsupportedError) return { kind: 'unsupported', key: 'ai.err.unsupported', params: { ...base, detail: scrubMessage(e.message) }, action: 'settings' };
  const detail = scrubMessage(e instanceof Error ? e.message : String(e)).slice(0, 240);
  return { kind: 'other', key: 'ai.err.other', params: { ...base, detail }, action: 'retry' };
}

export { isAbortError };

export const pick = (b: Bilingual, lang: Lang): string => b[lang];

export type ConfidenceLabel = 'low' | 'medium' | 'high';
export const confidenceLabel = (c: number): ConfidenceLabel => (c >= 0.75 ? 'high' : c >= 0.45 ? 'medium' : 'low');
export const pct = (c: number): number => Math.round(Math.min(1, Math.max(0, c)) * 100);

export interface DiffRow {
  readonly kind: 'add' | 'del' | 'ctx' | 'hunk' | 'file';
  readonly text: string;
}

/** Splits a unified diff (as produced by `renderUnifiedDiff`) into typed rows. Never interprets the text. */
export function parseDiff(diff: string): { rows: DiffRow[]; added: number; removed: number } {
  const rows: DiffRow[] = [];
  let added = 0;
  let removed = 0;
  for (const line of diff.split('\n')) {
    if (line.startsWith('--- ') || line.startsWith('+++ ')) rows.push({ kind: 'file', text: line });
    else if (line.startsWith('@@')) rows.push({ kind: 'hunk', text: line });
    else if (line.startsWith('+')) {
      rows.push({ kind: 'add', text: line.slice(1) });
      added++;
    } else if (line.startsWith('-')) {
      rows.push({ kind: 'del', text: line.slice(1) });
      removed++;
    } else rows.push({ kind: 'ctx', text: line.startsWith(' ') ? line.slice(1) : line });
  }
  return { rows, added, removed };
}

/** Keeps the tail of a streaming buffer so the live box stays small. */
export const tail = (text: string, max = 1500): string => (text.length > max ? '…' + text.slice(-max) : text);

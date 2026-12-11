import { i18n, t } from '../../state/i18n.svelte';

/** `1:05` or `12 s`. */
export function formatDuration(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms)) return '-';
  const total = Math.max(0, Math.round(ms / 1000));
  if (total < 60) return `${total} s`;
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** Local date and time for a timestamp, in the app language. */
export function formatDateTime(ms: number): string {
  try {
    return new Intl.DateTimeFormat(i18n.lang === 'es' ? 'es-MX' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString();
  }
}

/** `YYYY-MM-DD` for `<input type="date">`. */
export function dateInputValue(ms: number): string {
  const d = new Date(ms);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Start of a local day from `YYYY-MM-DD`; undefined for empty or invalid. */
export function dayStart(value: string, endOfDay = false): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return undefined;
  const d = endOfDay ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59, 999) : new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const n = d.getTime();
  return Number.isFinite(n) ? n : undefined;
}

export const params = (p: Readonly<Record<string, string | number>> | undefined): Record<string, string> => Object.fromEntries(Object.entries(p ?? {}).map(([k, v]) => [k, String(v)]));

export const stageLabel = (stage: string): string => t(`fleet.stage.${stage}`);
export const outcomeLabel = (outcome: string): string => t(`fleet.outcome.${outcome}`);
export const stepLabel = (step: string | undefined): string => (step ? t(`fleet.step.${step}`) : '');

export interface IssueLike {
  readonly path: string;
  readonly code: string;
  readonly params?: Readonly<Record<string, string | number>> | undefined;
}

export const issueMessage = (issue: IssueLike): string => t(`fleet.err.${issue.code}`, params(issue.params));

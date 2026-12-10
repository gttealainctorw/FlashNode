import { t } from '../i18n';
import type { Issue, PartKind } from '../lib/image';
import { formatBytes, formatOffset } from '../lib/offsets';
import type { Problem } from '../store';

const HEX_PARAMS = new Set(['offset', 'address', 'end']);
const BYTE_PARAMS = new Set(['flash', 'max', 'bytes']);

function formatParams(params: Readonly<Record<string, string | number>> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(params ?? {})) {
    if (typeof v === 'number' && HEX_PARAMS.has(k)) out[k] = formatOffset(v);
    else if (typeof v === 'number' && BYTE_PARAMS.has(k)) out[k] = formatBytes(v);
    else out[k] = String(v);
  }
  return out;
}

export function issueText(issue: Issue): string {
  return t(`issue.${issue.code}`, formatParams(issue.params));
}

export function problemText(problem: Problem): string {
  return t(problem.key, formatParams(problem.params));
}

export const kindText = (kind: PartKind): string => t(`kind.${kind}`);

/** First and last characters of a hash, for compact display next to the full value. */
export const shortHash = (h: string): string => `${h.slice(0, 12)}…${h.slice(-8)}`;

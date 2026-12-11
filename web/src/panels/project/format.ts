import { formatBytes } from '../../lib/offsets';
import type { Problem } from '../../state/flash.svelte';
import { i18n, t } from '../../state/i18n.svelte';

/** Text of a Problem from the Project panel (its own `project.err.*` keys, plus `mpy.*` keys from the upload). */
export function problemMsg(p: Problem): string {
  const params: Record<string, string> = {};
  for (const [k, v] of Object.entries(p.params ?? {})) {
    if (k === 'resetAt' && typeof v === 'number') params['time'] = new Date(v).toLocaleTimeString(i18n.lang, { hour: '2-digit', minute: '2-digit' });
    else if (typeof v === 'number' && (k === 'max' || k === 'bytes')) params[k] = formatBytes(v);
    else params[k] = String(v);
  }
  if (/\.rate_\w+$/.test(p.key) && params['time'] === undefined) params['time'] = '?';
  return t(p.key, params);
}

export const severityTone = (s: 'info' | 'warning' | 'error' | 'warn'): 'info' | 'warn' | 'err' => (s === 'error' ? 'err' : s === 'info' ? 'info' : 'warn');

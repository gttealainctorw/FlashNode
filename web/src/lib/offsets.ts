/** Parsing and formatting of flash offsets typed by the user. */

export const FLASH_SECTOR = 0x1000;
export const MAX_OFFSET = 0xffffffff;

export type OffsetResult = { ok: true; value: number } | { ok: false; reason: 'empty' | 'format' | 'range' };

/** Accepts `0x1000` / `0X1000` (hex) or plain digits (decimal). Underscores are ignored. */
export function parseOffset(text: string): OffsetResult {
  const s = text.trim().replace(/_/g, '');
  if (s === '') return { ok: false, reason: 'empty' };
  let value: number;
  if (/^0x[0-9a-f]+$/i.test(s)) value = parseInt(s.slice(2), 16);
  else if (/^[0-9]+$/.test(s)) value = parseInt(s, 10);
  else return { ok: false, reason: 'format' };
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_OFFSET) return { ok: false, reason: 'range' };
  return { ok: true, value };
}

export function formatOffset(value: number): string {
  return '0x' + value.toString(16).toUpperCase();
}

export function formatBytes(n: number): string {
  if (n >= 1024 * 1024) return (n / (1024 * 1024)).toFixed(n % (1024 * 1024) === 0 ? 0 : 2) + ' MiB';
  if (n >= 1024) return (n / 1024).toFixed(n % 1024 === 0 ? 0 : 1) + ' KiB';
  return n + ' B';
}

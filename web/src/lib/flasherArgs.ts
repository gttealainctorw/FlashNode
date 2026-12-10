/**
 * ESP-IDF / PlatformIO `flasher_args.json` support.
 *
 * Only `flash_files` ({ "0x1000": "bootloader/bootloader.bin", ... }) is used. Paths are never opened:
 * they are only matched against files the user dropped, and anything that could escape the build folder
 * (absolute paths, drive letters, `..`) is rejected outright.
 */
import { parseOffset } from './offsets';

export const MAX_FLASHER_ARGS_BYTES = 256 * 1024;
export const MAX_FLASH_FILES = 32;

export interface FlasherEntry {
  readonly offset: number;
  readonly path: string;
}

export type FlasherRejectReason = 'offset' | 'path' | 'type';

export type FlasherParse =
  | { ok: true; entries: FlasherEntry[]; rejected: { key: string; reason: FlasherRejectReason }[] }
  | { ok: false; error: 'json' | 'shape' | 'no_flash_files' | 'too_many' };

/** Returns a clean relative path with `/` separators, or null when it is unsafe or empty. */
export function normalizeRelPath(raw: string): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 512) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f]/.test(raw)) return null;
  const p = raw.replace(/\\/g, '/');
  if (p.startsWith('/') || /^[a-zA-Z]:/.test(p) || p.startsWith('~')) return null;
  const parts: string[] = [];
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') return null;
    parts.push(seg);
  }
  return parts.length ? parts.join('/') : null;
}

export function parseFlasherArgs(text: string): FlasherParse {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, error: 'json' };
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return { ok: false, error: 'shape' };
  const files = (json as Record<string, unknown>)['flash_files'];
  if (typeof files !== 'object' || files === null || Array.isArray(files)) return { ok: false, error: 'no_flash_files' };
  const keys = Object.keys(files);
  if (keys.length === 0) return { ok: false, error: 'no_flash_files' };
  if (keys.length > MAX_FLASH_FILES) return { ok: false, error: 'too_many' };

  const entries: FlasherEntry[] = [];
  const rejected: { key: string; reason: FlasherRejectReason }[] = [];
  for (const key of keys) {
    const value = (files as Record<string, unknown>)[key];
    const offset = parseOffset(key);
    if (!offset.ok) {
      rejected.push({ key, reason: 'offset' });
      continue;
    }
    if (typeof value !== 'string') {
      rejected.push({ key, reason: 'type' });
      continue;
    }
    const path = normalizeRelPath(value);
    if (path === null) {
      rejected.push({ key, reason: 'path' });
      continue;
    }
    entries.push({ offset: offset.value, path });
  }
  entries.sort((a, b) => a.offset - b.offset);
  return { ok: true, entries, rejected };
}

export type FlasherMatch =
  | { entry: FlasherEntry; status: 'found'; fileIndex: number }
  | { entry: FlasherEntry; status: 'missing' }
  | { entry: FlasherEntry; status: 'ambiguous' };

const basename = (p: string): string => p.slice(p.lastIndexOf('/') + 1);

/**
 * Maps each flasher entry to one of the dropped files (given by relative path), first by full relative
 * path (as a path suffix, so `build/bootloader/bootloader.bin` matches `bootloader/bootloader.bin`),
 * then by unique basename.
 */
export function mapFlasherFiles(entries: readonly FlasherEntry[], droppedPaths: readonly string[]): FlasherMatch[] {
  const dropped = droppedPaths.map((p) => normalizeRelPath(p) ?? '');
  return entries.map((entry): FlasherMatch => {
    const bySuffix: number[] = [];
    dropped.forEach((p, i) => {
      if (p && (p === entry.path || p.endsWith('/' + entry.path))) bySuffix.push(i);
    });
    if (bySuffix.length === 1) return { entry, status: 'found', fileIndex: bySuffix[0]! };
    if (bySuffix.length > 1) return { entry, status: 'ambiguous' };
    const name = basename(entry.path);
    const byName: number[] = [];
    dropped.forEach((p, i) => {
      if (p && basename(p) === name) byName.push(i);
    });
    if (byName.length === 1) return { entry, status: 'found', fileIndex: byName[0]! };
    if (byName.length > 1) return { entry, status: 'ambiguous' };
    return { entry, status: 'missing' };
  });
}

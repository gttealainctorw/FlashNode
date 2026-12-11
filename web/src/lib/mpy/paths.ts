/**
 * Device path handling. Device paths are POSIX, absolute, never contain '..', backslashes or control characters.
 * Everything that reaches the board goes through `normalizeDevicePath` first.
 */

export class PathError extends Error {
  override name = 'PathError';
  readonly code = 'invalid-path' as const;
  constructor(message: string) {
    super(message);
  }
}

const MAX_PATH = 255;

/** Returns a canonical absolute path ('/', '/lib/x.py'). Throws PathError for anything unsafe. */
export function normalizeDevicePath(input: string): string {
  if (typeof input !== 'string' || input === '') throw new PathError('Empty path');
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(input)) throw new PathError('Path contains control characters');
  if (input.includes('\\')) throw new PathError('Path contains a backslash (use "/")');
  const out: string[] = [];
  for (const seg of input.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') throw new PathError('Path contains ".."');
    out.push(seg);
  }
  const path = '/' + out.join('/');
  if (path.length > MAX_PATH) throw new PathError('Path is too long');
  return path;
}

export const isRootPath = (p: string): boolean => normalizeDevicePath(p) === '/';

export function parentDir(path: string): string {
  const p = normalizeDevicePath(path);
  const i = p.lastIndexOf('/');
  return i <= 0 ? '/' : p.slice(0, i);
}

export function baseName(path: string): string {
  const p = normalizeDevicePath(path);
  return p.slice(p.lastIndexOf('/') + 1);
}

export function joinDevicePath(dir: string, name: string): string {
  if (name.includes('/')) throw new PathError('A file name cannot contain "/"');
  return normalizeDevicePath(`${dir}/${name}`);
}

/** All ancestors of a path from the top, e.g. '/a/b/c' -> ['/a', '/a/b']. */
export function ancestors(path: string): string[] {
  const parts = normalizeDevicePath(path).split('/').filter(Boolean);
  const out: string[] = [];
  for (let i = 1; i < parts.length; i++) out.push('/' + parts.slice(0, i).join('/'));
  return out;
}

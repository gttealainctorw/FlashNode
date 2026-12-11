/**
 * Shared plumbing to turn "a bag of files" (zip, folder, GitHub tree, pasted code) into a RepoSnapshot:
 * path hygiene, ignore rules, size limits and which files get their text loaded.
 */
import type { RepoFile, RepoSnapshot, SnapshotSource } from '../contracts';
import { normalizeRelPath } from '../flasherArgs';
import { RepoError } from './errors';

export const LIMITS = {
  maxEntries: 5000,
  maxTotalBytes: 64 * 1024 * 1024,
  maxFileBytes: 16 * 1024 * 1024,
  /** Text is only loaded for files up to this size. */
  maxTextBytes: 256 * 1024,
  /** Number of files whose text is pre-loaded (the rest stay lazy). */
  maxTextFiles: 400,
} as const;

export type Limits = { -readonly [K in keyof typeof LIMITS]: number };

export type SkipReason = 'ignored' | 'unsafe_path' | 'too_large' | 'too_many' | 'symlink' | 'encrypted' | 'duplicate' | 'total_size';

export interface SkippedEntry {
  readonly path: string;
  readonly reason: SkipReason;
}

/** Directory names never worth looking at. */
const IGNORED_DIRS = new Set(['.git', 'node_modules', '.pio', 'build', '__pycache__', '__macosx', '.idea', '.vscode', '.venv', 'venv', '.svn', '.hg', '.cache', '.mypy_cache', '.pytest_cache']);
const IGNORED_FILES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini']);

/**
 * True when the path is in an ignored directory. Exception: compiled artifacts under `build/` and
 * `.pio/build/` (flasher_args.json, *.bin, *.elf is NOT kept) are exactly what a user who drops a build
 * folder wants flashed, so those files survive.
 */
export function isIgnoredPath(path: string): boolean {
  const parts = path.split('/');
  const name = parts[parts.length - 1]!.toLowerCase();
  if (IGNORED_FILES.has(name)) return true;
  const dirs = parts.slice(0, -1).map((d) => d.toLowerCase());
  const hit = dirs.findIndex((d) => IGNORED_DIRS.has(d));
  if (hit === -1) return false;
  const dir = dirs[hit]!;
  if (dir === 'build' || dir === '.pio') {
    // keep build outputs only (never the intermediate objects) and only a handful of file types
    if (name === 'flasher_args.json' || name === 'flash_args' || /\.bin$/i.test(name)) return false;
  }
  return true;
}

const TEXT_EXT = new Set([
  'py', 'ino', 'h', 'hpp', 'c', 'cpp', 'cc', 'cxx', 'ini', 'json', 'md', 'txt', 'toml', 'cmake', 'yml', 'yaml', 'csv', 'html', 'css', 'js', 'cfg', 'conf', 'mk', 'gradle', 'kconfig', 'defaults', 'env', 'example', 'rst',
]);
const TEXT_NAMES = new Set(['cmakelists.txt', 'makefile', 'sdkconfig', 'sdkconfig.defaults', 'component.mk', 'idf_component.yml', 'readme', 'partitions.csv']);

export function extname(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? '' : name.slice(dot + 1).toLowerCase();
}
export const basename = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

export function isTextCandidate(path: string, size: number, max = LIMITS.maxTextBytes): boolean {
  if (size > max) return false;
  const base = basename(path).toLowerCase();
  return TEXT_EXT.has(extname(path)) || TEXT_NAMES.has(base) || base.startsWith('sdkconfig');
}

/** Heuristic: no NUL bytes in the first 8 KB. */
export function looksBinary(bytes: Uint8Array): boolean {
  const n = Math.min(bytes.length, 8192);
  for (let i = 0; i < n; i++) if (bytes[i] === 0) return true;
  return false;
}

export function decodeText(bytes: Uint8Array): string | undefined {
  if (looksBinary(bytes)) return undefined;
  let text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return text;
}

/** Lower-priority files are loaded last if the text budget runs out. */
function textPriority(path: string): number {
  const base = basename(path).toLowerCase();
  if (/^(platformio\.ini|manifest\.json|flasher_args\.json|main\.py|boot\.py|code\.py|cmakelists\.txt|settings\.toml|secrets\.py|config\.py|config\.h|secrets\.h|arduino_secrets\.h|readme\.md|readme)$/.test(base)) return 0;
  if (path.split('/').length <= 2) return 1;
  return 2;
}

export interface RawEntry {
  /** Already-normalised relative path (use `cleanEntryPath`). */
  readonly path: string;
  readonly size: number;
  readonly load: () => Promise<Uint8Array>;
}

/** Normalises a raw archive/file-system path. Returns null if it is unsafe (zip-slip, absolute, drive letter...). */
export function cleanEntryPath(raw: string): string | null {
  return normalizeRelPath(raw);
}

export interface BuildResult {
  readonly snapshot: RepoSnapshot;
  readonly skipped: readonly SkippedEntry[];
}

/**
 * Applies ignore rules and limits, preloads text of the interesting files and builds the snapshot.
 * Throws `zip_limits` when the project has more entries or bytes than allowed (so analysis never silently
 * sees half a project without saying so: files over the per-file cap are skipped and reported).
 */
export async function buildSnapshot(
  source: SnapshotSource,
  entries: readonly RawEntry[],
  limits: Partial<Limits> = {},
  extra: { releases?: RepoSnapshot['releases']; truncated?: boolean } = {},
): Promise<BuildResult> {
  const lim: Limits = { ...LIMITS, ...limits };
  const skipped: SkippedEntry[] = [];
  const kept: RawEntry[] = [];
  const seen = new Set<string>();
  let total = 0;
  let truncated = extra.truncated === true;

  for (const e of entries) {
    if (isIgnoredPath(e.path)) {
      skipped.push({ path: e.path, reason: 'ignored' });
      continue;
    }
    if (seen.has(e.path)) {
      skipped.push({ path: e.path, reason: 'duplicate' });
      continue;
    }
    if (e.size > lim.maxFileBytes) {
      skipped.push({ path: e.path, reason: 'too_large' });
      continue;
    }
    if (kept.length >= lim.maxEntries) {
      skipped.push({ path: e.path, reason: 'too_many' });
      truncated = true;
      continue;
    }
    if (total + e.size > lim.maxTotalBytes) {
      skipped.push({ path: e.path, reason: 'total_size' });
      truncated = true;
      continue;
    }
    seen.add(e.path);
    total += e.size;
    kept.push(e);
  }

  const wantText = kept
    .filter((e) => isTextCandidate(e.path, e.size, lim.maxTextBytes))
    .sort((a, b) => textPriority(a.path) - textPriority(b.path) || a.path.localeCompare(b.path))
    .slice(0, lim.maxTextFiles);
  const texts = new Map<string, string>();
  await Promise.all(
    wantText.map(async (e) => {
      try {
        const t = decodeText(await e.load());
        if (t !== undefined) texts.set(e.path, t);
      } catch {
        /* a failed text preload only costs detection quality */
      }
    }),
  );

  const files: RepoFile[] = kept
    .map((e): RepoFile => {
      const text = texts.get(e.path);
      return { path: e.path, size: e.size, ...(text !== undefined ? { text } : {}), load: e.load };
    })
    .sort((a, b) => a.path.localeCompare(b.path));

  const readmeFile = files.filter((f) => f.text !== undefined && /^readme(\.(md|rst|txt))?$/i.test(basename(f.path))).sort((a, b) => a.path.split('/').length - b.path.split('/').length)[0];
  const snapshot: RepoSnapshot = {
    source,
    files,
    ...(readmeFile?.text !== undefined ? { readme: readmeFile.text } : {}),
    ...(extra.releases ? { releases: extra.releases } : {}),
    ...(truncated ? { truncated: true } : {}),
  };
  return { snapshot, skipped };
}

/**
 * GitHub zipballs (and most people's zips) wrap everything in one top-level folder. Returns that folder
 * name when ALL paths live inside a single directory (and none sits at the root).
 */
export function commonTopFolder(paths: readonly string[]): string | undefined {
  if (paths.length === 0) return undefined;
  let top: string | undefined;
  for (const p of paths) {
    const slash = p.indexOf('/');
    if (slash < 0) return undefined;
    const first = p.slice(0, slash);
    if (top === undefined) top = first;
    else if (top !== first) return undefined;
  }
  return top;
}

export function stripPrefix<T extends { path: string }>(items: readonly T[], prefix: string): T[] {
  const p = prefix + '/';
  return items.map((i) => ({ ...i, path: i.path.startsWith(p) ? i.path.slice(p.length) : i.path }));
}

// ---------------------------------------------------------------------------------------------
// Pasted code
// ---------------------------------------------------------------------------------------------

export function guessLanguage(code: string): 'python' | 'arduino' | 'unknown' {
  if (/\bvoid\s+setup\s*\(\s*\)/.test(code) || /\bvoid\s+loop\s*\(\s*\)/.test(code) || /#include\s*[<"]/.test(code)) return 'arduino';
  if (/^\s*(import\s+\w|from\s+\w+\s+import|def\s+\w+\s*\(|while\s+True\s*:)/m.test(code)) return 'python';
  return 'unknown';
}

export function snapshotFromPaste(code: string, language?: 'python' | 'arduino' | 'unknown'): RepoSnapshot {
  if (code.length > LIMITS.maxTextBytes * 4) throw new RepoError('too_large', 'Pasted code is too large');
  const lang = language ?? guessLanguage(code);
  const name = lang === 'arduino' ? 'sketch/sketch.ino' : 'main.py';
  const bytes = new TextEncoder().encode(code);
  return {
    source: { type: 'paste', language: lang },
    files: [{ path: name, size: bytes.length, text: code, load: async () => bytes }],
  };
}

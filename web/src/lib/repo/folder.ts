/**
 * Folder -> RepoSnapshot, from either an `<input webkitdirectory>` / drag&drop `File[]` (with
 * `webkitRelativePath`) or a File System Access `FileSystemDirectoryHandle`. Same limits and ignore rules
 * as zips (`.git`, `node_modules`, `.pio`, `build`, `__pycache__`... are never read).
 */
import type { RepoSnapshot } from '../contracts';
import { RepoError } from './errors';
import { buildSnapshot, cleanEntryPath, isIgnoredPath, LIMITS, type Limits, type RawEntry, type SkippedEntry } from './snapshot';

/** Structural subset of `File` (so tests need no DOM). */
export interface FileLike {
  readonly name: string;
  readonly size: number;
  readonly webkitRelativePath?: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface FolderResult {
  readonly snapshot: RepoSnapshot;
  readonly skipped: readonly SkippedEntry[];
  /** Name of the picked folder (first path segment), when known. */
  readonly folderName?: string;
}

export async function snapshotFromFiles(files: ArrayLike<FileLike>, limits: Partial<Limits> = {}): Promise<FolderResult> {
  const lim = { ...LIMITS, ...limits };
  if (files.length > lim.maxEntries * 20) {
    // A node_modules-sized pick: stop before touching anything.
    throw new RepoError('zip_limits', 'That folder has far too many files', { entries: files.length, max: lim.maxEntries });
  }
  const list = Array.from({ length: files.length }, (_, i) => files[i]!);
  // <input webkitdirectory> and drops give "PickedFolder/sub/file": the first segment is the folder itself.
  const hasRel = list.length > 0 && list.every((f) => (f.webkitRelativePath ?? '').includes('/'));
  const folderName = hasRel ? list[0]!.webkitRelativePath!.split('/')[0] : undefined;

  const skipped: SkippedEntry[] = [];
  const raw: RawEntry[] = [];
  for (const f of list) {
    let rel = f.webkitRelativePath && f.webkitRelativePath !== '' ? f.webkitRelativePath : f.name;
    if (hasRel) rel = rel.slice(rel.indexOf('/') + 1);
    const path = cleanEntryPath(rel);
    if (path === null) {
      skipped.push({ path: rel, reason: 'unsafe_path' });
      continue;
    }
    if (isIgnoredPath(path)) {
      skipped.push({ path, reason: 'ignored' });
      continue;
    }
    raw.push({ path, size: f.size, load: async () => new Uint8Array(await f.arrayBuffer()) });
  }
  const built = await buildSnapshot({ type: 'folder', name: folderName ?? 'folder' }, raw, lim);
  return { snapshot: built.snapshot, skipped: [...skipped, ...built.skipped], ...(folderName ? { folderName } : {}) };
}

// ---------------------------------------------------------------------------------------------
// File System Access API
// ---------------------------------------------------------------------------------------------

export interface DirHandleLike {
  readonly kind: 'directory';
  readonly name: string;
  entries(): AsyncIterable<[string, FileHandleLike | DirHandleLike]>;
}
export interface FileHandleLike {
  readonly kind: 'file';
  readonly name: string;
  getFile(): Promise<FileLike>;
}

export async function snapshotFromDirectoryHandle(root: DirHandleLike, limits: Partial<Limits> = {}): Promise<FolderResult> {
  const lim = { ...LIMITS, ...limits };
  const skipped: SkippedEntry[] = [];
  const raw: RawEntry[] = [];
  let visited = 0;

  async function walk(dir: DirHandleLike, prefix: string): Promise<void> {
    for await (const [name, handle] of dir.entries()) {
      if (++visited > lim.maxEntries * 20) throw new RepoError('zip_limits', 'That folder has far too many files', { max: lim.maxEntries });
      const path = prefix ? `${prefix}/${name}` : name;
      if (handle.kind === 'directory') {
        // Prune ignored directories without descending (a probe path decides: `x/` + a dummy file).
        if (isIgnoredPath(`${path}/__probe__`) && !/^(build|\.pio)$/i.test(name)) {
          skipped.push({ path, reason: 'ignored' });
          continue;
        }
        await walk(handle, path);
        continue;
      }
      const clean = cleanEntryPath(path);
      if (clean === null) {
        skipped.push({ path, reason: 'unsafe_path' });
        continue;
      }
      if (isIgnoredPath(clean)) {
        skipped.push({ path: clean, reason: 'ignored' });
        continue;
      }
      const file = await handle.getFile();
      raw.push({ path: clean, size: file.size, load: async () => new Uint8Array(await file.arrayBuffer()) });
    }
  }
  await walk(root, '');
  const built = await buildSnapshot({ type: 'folder', name: root.name }, raw, lim);
  return { snapshot: built.snapshot, skipped: [...skipped, ...built.skipped], folderName: root.name };
}

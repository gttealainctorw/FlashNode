/**
 * ZIP -> RepoSnapshot with hard limits. Nothing is ever written to disk, but a zip is still untrusted:
 *  - the central directory is scanned FIRST (entry count, declared sizes, symlinks, encryption, zip64);
 *    nothing is inflated until every limit passed;
 *  - names with `..`, absolute paths, drive letters or control characters are skipped (zip-slip);
 *  - only entries that survived filtering are inflated, and the inflated size must equal the declared size;
 *  - a single top-level folder (GitHub zipballs: `repo-ref/`) is stripped.
 */
import { strFromU8, unzipSync } from 'fflate';
import type { RepoSnapshot, SnapshotSource } from '../contracts';
import { RepoError } from './errors';
import { buildSnapshot, cleanEntryPath, commonTopFolder, LIMITS, stripPrefix, type Limits, type RawEntry, type SkippedEntry } from './snapshot';

export interface ZipEntryInfo {
  readonly name: string;
  readonly cleanPath: string | null;
  readonly isDir: boolean;
  readonly isSymlink: boolean;
  readonly encrypted: boolean;
  readonly compressedSize: number;
  readonly size: number;
  readonly method: number;
  readonly crc32: number;
}

// CRC-32 (IEEE) to catch truncated/corrupt entries: fflate stops at the declared size without complaining.
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const u16 = (d: Uint8Array, i: number): number => d[i]! | (d[i + 1]! << 8);
const u32 = (d: Uint8Array, i: number): number => (d[i]! | (d[i + 1]! << 8) | (d[i + 2]! << 16) | (d[i + 3]! << 24)) >>> 0;

/** Parses the central directory. Throws `zip_invalid` / `zip_limits`. */
export function listZipEntries(data: Uint8Array, limits: Partial<Limits> = {}): ZipEntryInfo[] {
  const lim = { ...LIMITS, ...limits };
  if (data.length < 22) throw new RepoError('zip_invalid', 'Not a zip file');
  // End of central directory record: signature 0x06054b50, searched backwards (comment is <= 65535 bytes).
  let eocd = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 22 - 65535); i--) {
    if (data[i] === 0x50 && data[i + 1] === 0x4b && data[i + 2] === 0x05 && data[i + 3] === 0x06) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new RepoError('zip_invalid', 'Not a zip file (no central directory)');
  const count = u16(data, eocd + 10);
  const cdSize = u32(data, eocd + 12);
  const cdOffset = u32(data, eocd + 16);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new RepoError('zip_limits', 'zip64 archives are not supported', { entries: count });
  }
  if (count > lim.maxEntries) throw new RepoError('zip_limits', 'Too many entries in the zip', { entries: count, max: lim.maxEntries });
  if (cdOffset + cdSize > data.length) throw new RepoError('zip_invalid', 'Corrupt zip (central directory out of range)');

  const out: ZipEntryInfo[] = [];
  let p = cdOffset;
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > data.length || u32(data, p) !== 0x02014b50) throw new RepoError('zip_invalid', 'Corrupt zip (bad central directory entry)');
    const versionMadeBy = u16(data, p + 4);
    const flags = u16(data, p + 8);
    const method = u16(data, p + 10);
    const crc32 = u32(data, p + 16);
    const compressedSize = u32(data, p + 20);
    const size = u32(data, p + 24);
    const nameLen = u16(data, p + 28);
    const extraLen = u16(data, p + 30);
    const commentLen = u16(data, p + 32);
    const externalAttrs = u32(data, p + 38);
    if (p + 46 + nameLen > data.length) throw new RepoError('zip_invalid', 'Corrupt zip (name out of range)');
    const nameBytes = data.subarray(p + 46, p + 46 + nameLen);
    const utf8 = (flags & 0x800) !== 0;
    const name = strFromU8(nameBytes, !utf8);
    p += 46 + nameLen + extraLen + commentLen;

    if (compressedSize === 0xffffffff || size === 0xffffffff) throw new RepoError('zip_limits', 'zip64 entries are not supported');
    const isDir = name.endsWith('/') || name.endsWith('\\');
    // Unix mode lives in the high 16 bits when the archive was made on Unix (host 3). S_IFLNK = 0o120000.
    const hostUnix = versionMadeBy >> 8 === 3;
    const mode = externalAttrs >>> 16;
    const isSymlink = hostUnix && (mode & 0o170000) === 0o120000;
    out.push({ name, cleanPath: isDir ? null : cleanEntryPath(name), isDir, isSymlink, encrypted: (flags & 1) !== 0, compressedSize, size, method, crc32 });
    if (!isDir) total += size;
    if (total > lim.maxTotalBytes * 4) throw new RepoError('zip_limits', 'The zip expands to far too much data', { max: lim.maxTotalBytes });
  }
  return out;
}

export interface ZipResult {
  readonly snapshot: RepoSnapshot;
  readonly skipped: readonly SkippedEntry[];
  /** Name of the stripped top-level folder, if any. */
  readonly strippedFolder?: string;
}

export async function snapshotFromZip(
  data: Uint8Array,
  source: SnapshotSource = { type: 'zip', name: 'archive.zip' },
  limits: Partial<Limits> = {},
): Promise<ZipResult> {
  const lim = { ...LIMITS, ...limits };
  const infos = listZipEntries(data, lim);
  const skipped: SkippedEntry[] = [];
  const wanted = new Map<string, ZipEntryInfo>(); // original zip name -> info
  const clean = new Map<string, string>(); // original zip name -> normalised path
  let declaredTotal = 0;

  for (const e of infos) {
    if (e.isDir) continue;
    if (e.cleanPath === null) {
      skipped.push({ path: e.name, reason: 'unsafe_path' });
      continue;
    }
    if (e.isSymlink) {
      skipped.push({ path: e.cleanPath, reason: 'symlink' });
      continue;
    }
    if (e.encrypted || (e.method !== 0 && e.method !== 8)) {
      skipped.push({ path: e.cleanPath, reason: 'encrypted' });
      continue;
    }
    if (e.size > lim.maxFileBytes) {
      skipped.push({ path: e.cleanPath, reason: 'too_large' });
      continue;
    }
    wanted.set(e.name, e);
    clean.set(e.name, e.cleanPath);
    declaredTotal += e.size;
  }
  if (declaredTotal > lim.maxTotalBytes) {
    throw new RepoError('zip_limits', 'The zip is larger than 64 MB once unpacked', { size: declaredTotal, max: lim.maxTotalBytes });
  }

  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(data, { filter: (f) => wanted.has(f.name) });
  } catch (err) {
    throw new RepoError('zip_invalid', `Could not read the zip: ${err instanceof Error ? err.message : String(err)}`);
  }

  const entries: RawEntry[] = [];
  for (const [name, bytes] of Object.entries(files)) {
    const info = wanted.get(name);
    if (!info) continue;
    if (bytes.length !== info.size) {
      // The central directory lied about the size: treat as corruption rather than trust either number.
      throw new RepoError('zip_invalid', 'Corrupt zip (size mismatch)', { file: name });
    }
    if (crc32(bytes) !== info.crc32) throw new RepoError('zip_invalid', 'Corrupt zip (checksum mismatch)', { file: name });
    entries.push({ path: clean.get(name)!, size: bytes.length, load: async () => bytes });
  }

  const top = commonTopFolder(entries.map((e) => e.path));
  const normalised = top ? stripPrefix(entries, top) : entries;
  const built = await buildSnapshot(source, normalised, lim);
  return { snapshot: built.snapshot, skipped: [...skipped, ...built.skipped], ...(top ? { strippedFolder: top } : {}) };
}

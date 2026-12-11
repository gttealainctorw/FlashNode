/**
 * File manager on the board, built on the raw REPL. All MicroPython code here is a fixed template (MicroPython
 * >= 1.20, no f-strings, no walrus); dynamic values only travel inside the `a=(...)` literal (see pyLiteral.ts).
 */
import { ReplAbortedError, RemoteError } from './errors';
import { concatBytes, crc32, fromBase64, toBase64, toHex } from './bytes';
import { ancestors, baseName, isRootPath, normalizeDevicePath, PathError } from './paths';
import { fnSnippet, type PyValue } from './pyLiteral';
import type { RawRepl, RawStream } from './rawRepl';

/** Snippet names (shared with the simulator). */
export const FILE_FN = {
  list: 'ls',
  stat: 'stat',
  read: 'rd',
  write: 'wr',
  sha: 'sha',
  crc: 'crc',
  mkdir: 'mkdirp',
  remove: 'rm',
  rename: 'mv',
  statvfs: 'df',
  run: 'run',
} as const;

const TYPE_DIR = 0x4000;

export const fileCode = {
  list: (path: string): string =>
    fnSnippet(
      FILE_FN.list,
      [path],
      `import os,json
p=a[0]
r=[]
for e in os.ilistdir(p):
 n=e[0];t=e[1]
 s=e[3] if len(e)>3 else os.stat(p.rstrip('/')+'/'+n)[6]
 r.append([n,t,s])
print(json.dumps(r))`,
    ),
  stat: (path: string): string =>
    fnSnippet(
      FILE_FN.stat,
      [path],
      `import os,json
try:
 s=os.stat(a[0]);print(json.dumps([s[0],s[6],s[8]]))
except OSError:
 print('null')`,
    ),
  read: (path: string, offset: number, length: number): string =>
    fnSnippet(
      FILE_FN.read,
      [path, offset, length],
      `import binascii
with open(a[0],'rb') as f:
 f.seek(a[1]);d=f.read(a[2])
print(binascii.b2a_base64(d).decode().strip())`,
    ),
  write: (path: string, mode: 'wb' | 'ab', b64: string): string =>
    fnSnippet(
      FILE_FN.write,
      [path, mode, b64],
      `import binascii
with open(a[0],a[1]) as f:f.write(binascii.a2b_base64(a[2]))`,
    ),
  sha: (path: string): string =>
    fnSnippet(
      FILE_FN.sha,
      [path],
      `import hashlib,binascii
h=hashlib.sha256()
with open(a[0],'rb') as f:
 while True:
  d=f.read(1024)
  if not d:break
  h.update(d)
print(binascii.hexlify(h.digest()).decode())`,
    ),
  crc: (path: string): string =>
    fnSnippet(
      FILE_FN.crc,
      [path],
      `import binascii
c=0
with open(a[0],'rb') as f:
 while True:
  d=f.read(1024)
  if not d:break
  c=binascii.crc32(d,c)
print(c&0xffffffff)`,
    ),
  mkdirp: (path: string): string =>
    fnSnippet(
      FILE_FN.mkdir,
      [path],
      `import os
d=''
for s in a[0].split('/'):
 if not s:continue
 d+='/'+s
 try:os.mkdir(d)
 except OSError:pass
if not os.stat(a[0])[0]&0x4000:raise OSError(20)`,
    ),
  remove: (path: string): string =>
    fnSnippet(
      FILE_FN.remove,
      [path],
      `import os
def r(p):
 for e in list(os.ilistdir(p)):
  q=p.rstrip('/')+'/'+e[0]
  if e[1]==0x4000:r(q)
  else:os.remove(q)
 os.rmdir(p)
if os.stat(a[0])[0]&0x4000:r(a[0])
else:os.remove(a[0])`,
    ),
  rename: (from: string, to: string): string =>
    fnSnippet(
      FILE_FN.rename,
      [from, to],
      `import os
try:os.rename(a[0],a[1])
except OSError:
 os.remove(a[1]);os.rename(a[0],a[1])`,
    ),
  statvfs: (path: string): string =>
    fnSnippet(
      FILE_FN.statvfs,
      [path],
      `import os,json
s=os.statvfs(a[0])
print(json.dumps([s[1],s[2],s[3]]))`,
    ),
  run: (path: string): string =>
    fnSnippet(
      FILE_FN.run,
      [path],
      `exec(open(a[0]).read(),{'__name__':'__main__'})`,
    ),
};

// ---- types ---------------------------------------------------------------------------------------------------

export type FileErrorCode =
  | 'not-found'
  | 'exists'
  | 'not-dir'
  | 'is-dir'
  | 'no-space'
  | 'denied'
  | 'io'
  | 'not-empty'
  | 'protected'
  | 'invalid-path'
  | 'verify-failed'
  | 'unknown';

export class FileOpError extends Error {
  override name = 'FileOpError';
  readonly code: FileErrorCode;
  readonly path: string | undefined;
  constructor(code: FileErrorCode, message: string, path?: string, options?: { cause?: unknown }) {
    super(message, options);
    this.code = code;
    this.path = path;
  }
}

const ERRNO_CODES: Record<number, FileErrorCode> = {
  2: 'not-found',
  5: 'io',
  13: 'denied',
  17: 'exists',
  19: 'io',
  20: 'not-dir',
  21: 'is-dir',
  28: 'no-space',
  30: 'denied',
  39: 'not-empty',
};
const ERRNAME_CODES: ReadonlyArray<readonly [RegExp, FileErrorCode]> = [
  [/ENOENT/, 'not-found'],
  [/EEXIST/, 'exists'],
  [/ENOTDIR/, 'not-dir'],
  [/EISDIR/, 'is-dir'],
  [/ENOSPC/, 'no-space'],
  [/EACCES|EPERM|EROFS/, 'denied'],
  [/ENOTEMPTY/, 'not-empty'],
  [/EIO|ENODEV/, 'io'],
];

/** Maps a Python exception raised by one of our snippets to a FileOpError. Other errors pass through. */
export function mapRemoteError(e: unknown, path?: string): unknown {
  if (!(e instanceof RemoteError)) return e;
  let code: FileErrorCode | undefined;
  if (e.errno !== undefined) code = ERRNO_CODES[e.errno];
  if (!code && /^\d+$/.test(e.remoteMessage)) code = ERRNO_CODES[Number(e.remoteMessage)];
  if (!code) for (const [re, c] of ERRNAME_CODES) if (re.test(e.remoteMessage)) code = c;
  if (!code && e.type === 'OSError') code = 'unknown';
  if (!code) return e;
  return new FileOpError(code, e.message, path, { cause: e });
}

export interface DirEntry {
  readonly name: string;
  readonly path: string;
  readonly type: 'file' | 'dir';
  readonly size: number;
}

export interface FileStat {
  readonly type: 'file' | 'dir';
  readonly size: number;
  /** Seconds since the device epoch (2000 on most ports), 0 when unknown. */
  readonly mtime: number;
}

export interface DiskUsage {
  readonly total: number;
  readonly free: number;
  readonly used: number;
}

export interface TransferProgress {
  readonly done: number;
  readonly total: number;
}

export interface TransferOptions {
  onProgress?: (p: TransferProgress) => void;
  signal?: AbortSignal;
}

export type VerifyMethod = 'sha256' | 'crc32' | 'size';

export interface WriteOptions extends TransferOptions {
  /** Verify the stored bytes (sha256 on the device, else crc32, else size). Default true. */
  verify?: boolean;
  /** Write to `<path>.fntmp` and rename once verified, so a failed transfer never corrupts the old file. Default true. */
  atomic?: boolean;
  /** Create missing parent directories. Default true. */
  makeDirs?: boolean;
}

export interface WriteResult {
  readonly bytes: number;
  /** How the transfer was verified; undefined when `verify: false`. */
  readonly verified: VerifyMethod | undefined;
}

export interface UploadEntry {
  readonly devicePath: string;
  readonly bytes: Uint8Array;
}

export interface UploadProgress {
  readonly index: number;
  readonly count: number;
  readonly path: string;
  readonly bytesDone: number;
  readonly bytesTotal: number;
}

export interface UploadOptions extends WriteOptions {
  onFile?: (p: UploadProgress) => void;
  /** Skip files whose device-side hash already matches (needs sha256 on the device). Default false. */
  skipUnchanged?: boolean;
  /** Refuse to start when the free space cannot hold the whole tree (+5 %). Default true. */
  checkSpace?: boolean;
}

export interface UploadReport {
  readonly written: readonly string[];
  readonly skipped: readonly string[];
  readonly bytes: number;
}

export interface DeviceFilesOptions {
  /** Bytes read per round trip. Default 2048. */
  readChunk?: number;
  /** Bytes written per round trip. Default 2048. */
  writeChunk?: number;
}

const TMP_SUFFIX = '.fntmp';

const checkAbort = (signal?: AbortSignal): void => {
  if (signal?.aborted) throw new ReplAbortedError();
};

export class DeviceFiles {
  private readonly readChunk: number;
  private readonly writeChunk: number;
  /** Learned on the first verification: which digest the firmware supports. */
  private hashMethod: VerifyMethod | undefined;

  constructor(
    private readonly repl: RawRepl,
    options: DeviceFilesOptions = {},
  ) {
    this.readChunk = Math.max(64, options.readChunk ?? 2048);
    this.writeChunk = Math.max(64, options.writeChunk ?? 2048);
  }

  private async run<T>(path: string | undefined, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      throw mapRemoteError(e, path);
    }
  }

  private cleanPath(path: string): string {
    try {
      return normalizeDevicePath(path);
    } catch (e) {
      if (e instanceof PathError) throw new FileOpError('invalid-path', e.message, path, { cause: e });
      throw e;
    }
  }

  async listDir(path = '/'): Promise<DirEntry[]> {
    const p = this.cleanPath(path);
    const rows = await this.run(p, () => this.repl.execJson<Array<[string, number, number]>>(fileCode.list(p)));
    const dirs: DirEntry[] = [];
    const files: DirEntry[] = [];
    for (const [name, type, size] of rows) {
      const isDir = (type & TYPE_DIR) === TYPE_DIR;
      const entry: DirEntry = {
        name,
        path: p === '/' ? `/${name}` : `${p}/${name}`,
        type: isDir ? 'dir' : 'file',
        size: isDir ? 0 : Math.max(0, size),
      };
      (isDir ? dirs : files).push(entry);
    }
    const byName = (a: DirEntry, b: DirEntry): number => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });
    return [...dirs.sort(byName), ...files.sort(byName)];
  }

  /** null when the path does not exist. */
  async stat(path: string): Promise<FileStat | null> {
    const p = this.cleanPath(path);
    const r = await this.run(p, () => this.repl.execJson<[number, number, number] | null>(fileCode.stat(p)));
    if (r === null) return null;
    return { type: (r[0] & TYPE_DIR) === TYPE_DIR ? 'dir' : 'file', size: r[1], mtime: r[2] };
  }

  async exists(path: string): Promise<boolean> {
    return (await this.stat(path)) !== null;
  }

  /** Total, free and used bytes of the filesystem holding `path` (os.statvfs). */
  async diskUsage(path = '/'): Promise<DiskUsage> {
    const p = this.cleanPath(path);
    const [frsize, blocks, bfree] = await this.run(p, () => this.repl.execJson<[number, number, number]>(fileCode.statvfs(p)));
    const total = frsize * blocks;
    const free = frsize * bfree;
    return { total, free, used: total - free };
  }

  /** Reads a whole file in chunks. */
  async readFile(path: string, options: TransferOptions & { verify?: boolean } = {}): Promise<Uint8Array> {
    const p = this.cleanPath(path);
    const st = await this.stat(p);
    if (!st) throw new FileOpError('not-found', `No such file: ${p}`, p);
    if (st.type === 'dir') throw new FileOpError('is-dir', `${p} is a directory`, p);
    const parts: Uint8Array[] = [];
    let got = 0;
    options.onProgress?.({ done: 0, total: st.size });
    while (got < st.size) {
      checkAbort(options.signal);
      const want = Math.min(this.readChunk, st.size - got);
      const { stdout } = await this.run(p, () => this.repl.exec(fileCode.read(p, got, want)));
      const chunk = fromBase64(stdout);
      if (chunk.length === 0) break; // the file shrank while reading
      parts.push(chunk);
      got += chunk.length;
      options.onProgress?.({ done: got, total: st.size });
    }
    const data = concatBytes(parts);
    if (options.verify) {
      const ok = await this.matches(p, data);
      if (ok === false) throw new FileOpError('verify-failed', `Checksum mismatch reading ${p}`, p);
    }
    return data;
  }

  async readText(path: string, options: TransferOptions = {}): Promise<string> {
    return new TextDecoder('utf-8').decode(await this.readFile(path, options));
  }

  /** Writes a file in chunks, verifies it end to end and (by default) swaps it in atomically. */
  async writeFile(path: string, data: Uint8Array | string, options: WriteOptions = {}): Promise<WriteResult> {
    const p = this.cleanPath(path);
    if (isRootPath(p)) throw new FileOpError('protected', 'Cannot write to "/"', p);
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    const atomic = options.atomic !== false;
    const target = atomic ? p + TMP_SUFFIX : p;
    if (options.makeDirs !== false) {
      const dir = ancestors(p).pop();
      if (dir) await this.mkdirp(dir);
    }
    try {
      options.onProgress?.({ done: 0, total: bytes.length });
      let offset = 0;
      do {
        checkAbort(options.signal);
        const chunk = bytes.subarray(offset, offset + this.writeChunk);
        await this.run(p, () => this.repl.exec(fileCode.write(target, offset === 0 ? 'wb' : 'ab', toBase64(chunk))));
        offset += chunk.length;
        options.onProgress?.({ done: offset, total: bytes.length });
      } while (offset < bytes.length);
      let verified: VerifyMethod | undefined;
      if (options.verify !== false) {
        verified = await this.verifyFile(target, bytes);
      }
      if (atomic) await this.run(p, () => this.repl.exec(fileCode.rename(target, p)));
      return { bytes: bytes.length, verified };
    } catch (e) {
      if (atomic) await this.repl.execCapture(fileCode.remove(target)).catch(() => undefined);
      throw e;
    }
  }

  /**
   * Compares the file on the board with `expected` using the strongest available method. Returns the method used,
   * or throws FileOpError('verify-failed').
   */
  private async verifyFile(path: string, expected: Uint8Array): Promise<VerifyMethod> {
    const result = await this.compare(path, expected);
    if (!result.ok) throw new FileOpError('verify-failed', `Verification failed for ${path} (${result.method})`, path);
    return result.method;
  }

  private async compare(path: string, expected: Uint8Array): Promise<{ ok: boolean; method: VerifyMethod }> {
    const order: VerifyMethod[] = this.hashMethod ? [this.hashMethod] : ['sha256', 'crc32', 'size'];
    for (const method of order) {
      try {
        if (method === 'sha256') {
          const dev = await this.deviceSha256(path);
          this.hashMethod = 'sha256';
          return { ok: dev === (await sha256(expected)), method };
        }
        if (method === 'crc32') {
          const { stdout } = await this.repl.exec(fileCode.crc(path));
          this.hashMethod = 'crc32';
          return { ok: Number(stdout.trim()) === crc32(expected), method };
        }
        const st = await this.stat(path);
        this.hashMethod = 'size';
        return { ok: st?.size === expected.length, method };
      } catch (e) {
        // Missing hashlib / binascii.crc32 on this firmware: try the next method. Anything else is a real failure.
        const missing =
          e instanceof RemoteError && ['ImportError', 'AttributeError', 'NameError', 'NotImplementedError'].includes(e.type);
        if (!missing) throw mapRemoteError(e, path);
      }
    }
    const st = await this.stat(path);
    this.hashMethod = 'size';
    return { ok: st?.size === expected.length, method: 'size' };
  }

  /** true/false, or undefined when no check was possible. */
  private async matches(path: string, expected: Uint8Array): Promise<boolean | undefined> {
    try {
      return (await this.compare(path, expected)).ok;
    } catch {
      return undefined;
    }
  }

  /** SHA-256 hex computed on the board (throws RemoteError ImportError/AttributeError if unsupported). */
  async deviceSha256(path: string): Promise<string> {
    const { stdout } = await this.repl.exec(fileCode.sha(this.cleanPath(path)));
    const hex = stdout.trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(hex)) throw new FileOpError('unknown', 'The board returned an invalid hash', path);
    return hex;
  }

  /** mkdir -p. */
  async mkdirp(path: string): Promise<void> {
    const p = this.cleanPath(path);
    if (isRootPath(p)) return;
    await this.run(p, () => this.repl.exec(fileCode.mkdirp(p)));
  }

  /** Deletes a file, or a directory with everything inside. Refuses "/". */
  async remove(path: string): Promise<void> {
    const p = this.cleanPath(path);
    if (isRootPath(p)) throw new FileOpError('protected', 'Refusing to delete the root directory', p);
    await this.run(p, () => this.repl.exec(fileCode.remove(p)));
  }

  async rename(from: string, to: string, options: { overwrite?: boolean } = {}): Promise<void> {
    const a = this.cleanPath(from);
    const b = this.cleanPath(to);
    if (isRootPath(a) || isRootPath(b)) throw new FileOpError('protected', 'Cannot rename the root directory', a);
    if (b === a || b.startsWith(a + '/')) throw new FileOpError('invalid-path', 'Cannot move a folder into itself', b);
    if (!options.overwrite && (await this.exists(b))) throw new FileOpError('exists', `${b} already exists`, b);
    const dir = ancestors(b).pop();
    if (dir) await this.mkdirp(dir);
    await this.run(a, () => this.repl.exec(fileCode.rename(a, b)));
  }

  /** Uploads many files, creating the folders they need. */
  async uploadTree(entries: readonly UploadEntry[], options: UploadOptions = {}): Promise<UploadReport> {
    const files = entries.map((e) => ({ path: this.cleanPath(e.devicePath), bytes: e.bytes }));
    const seen = new Set<string>();
    for (const f of files) {
      if (isRootPath(f.path)) throw new FileOpError('protected', 'Cannot write to "/"', f.path);
      if (seen.has(f.path)) throw new FileOpError('invalid-path', `Duplicate destination ${f.path}`, f.path);
      seen.add(f.path);
    }
    const total = files.reduce((n, f) => n + f.bytes.length, 0);
    if (options.checkSpace !== false && total > 0) {
      const { free } = await this.diskUsage('/');
      if (free < total * 1.05 + 4096) {
        throw new FileOpError('no-space', `Not enough space: need ${total} bytes, ${free} free`);
      }
    }
    const dirs = new Set<string>();
    for (const f of files) {
      const parent = ancestors(f.path).pop();
      if (parent) dirs.add(parent);
    }
    for (const d of [...dirs].sort()) await this.mkdirp(d);

    const written: string[] = [];
    const skipped: string[] = [];
    let done = 0;
    for (const [index, f] of files.entries()) {
      checkAbort(options.signal);
      const base = { index, count: files.length, path: f.path, bytesTotal: total };
      options.onFile?.({ ...base, bytesDone: done });
      let skip = false;
      if (options.skipUnchanged && this.hashMethod !== 'crc32' && this.hashMethod !== 'size') {
        try {
          skip = (await this.deviceSha256(f.path)) === (await sha256(f.bytes));
          this.hashMethod = 'sha256';
        } catch (e) {
          const missing = e instanceof RemoteError && ['ImportError', 'AttributeError'].includes(e.type);
          if (missing) this.hashMethod = undefined; // no sha256: just write
          // ENOENT (new file) and everything else: write it.
        }
      }
      if (skip) {
        skipped.push(f.path);
        done += f.bytes.length;
        options.onProgress?.({ done, total });
        continue;
      }
      const startDone = done;
      await this.writeFile(f.path, f.bytes, {
        verify: options.verify ?? true,
        atomic: options.atomic ?? true,
        makeDirs: false,
        ...(options.signal ? { signal: options.signal } : {}),
        onProgress: (p) => {
          options.onProgress?.({ done: startDone + p.done, total });
          options.onFile?.({ ...base, bytesDone: startDone + p.done });
        },
      });
      done += f.bytes.length;
      written.push(f.path);
    }
    return { written, skipped, bytes: total };
  }
}

async function sha256(data: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data as BufferSource);
  return toHex(new Uint8Array(digest));
}

/** Runs a file on the board and streams its output. Use `stream.stop()` for Ctrl-C. */
export function runFile(repl: RawRepl, path: string, onOutput: (text: string) => void, maxMs?: number): RawStream {
  const p = normalizeDevicePath(path);
  return repl.stream(fileCode.run(p), { onOutput, ...(maxMs !== undefined ? { maxMs } : {}) });
}

/** Runs a snippet typed by the user (REPL console). Streaming, interruptible. */
export function runCode(repl: RawRepl, code: string, onOutput: (text: string) => void, maxMs?: number): RawStream {
  return repl.stream(code, { onOutput, ...(maxMs !== undefined ? { maxMs } : {}) });
}

export { baseName };
export type { PyValue };

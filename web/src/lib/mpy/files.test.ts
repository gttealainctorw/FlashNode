import { describe, expect, it } from 'vitest';
import { fromUtf8, sha256HexSync, utf8 } from './bytes';
import { DeviceFiles, FileOpError, fileCode, mapRemoteError, runFile } from './files';
import { normalizeDevicePath, PathError } from './paths';
import { parseFnSnippet } from './pyLiteral';
import { RawRepl } from './rawRepl';
import { RemoteError, ReplAbortedError } from './errors';
import { MicroPythonSimulator, type SimulatorOptions } from './simulator';

function setup(sim: SimulatorOptions = {}, chunk = 256) {
  const board = new MicroPythonSimulator({ tickMs: 1, ...sim });
  const channel = board.createChannel();
  const repl = new RawRepl(channel, { classicChunkDelayMs: 0, enterTimeoutMs: 300 });
  const files = new DeviceFiles(repl, { readChunk: chunk, writeChunk: chunk });
  return { board, channel, repl, files };
}

const bytesOf = (n: number, seed = 1): Uint8Array => {
  const out = new Uint8Array(n);
  let s = seed;
  for (let i = 0; i < n; i++) out[i] = (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) >>> 24;
  return out;
};

describe('paths', () => {
  it('normalises to absolute POSIX paths', () => {
    expect(normalizeDevicePath('lib//a/./b.py')).toBe('/lib/a/b.py');
    expect(normalizeDevicePath('/')).toBe('/');
    expect(normalizeDevicePath('/lib/')).toBe('/lib');
  });

  it.each(['', '..', '/a/../b', 'a\\b', 'a\nb', 'a\x00b', 'x/\x04', '/' + 'a'.repeat(300)])('rejects %j', (p) => {
    expect(() => normalizeDevicePath(p)).toThrow(PathError);
  });
});

describe('listing and stat', () => {
  it('lists folders first, sorted, with sizes', async () => {
    const { files } = setup({ files: { '/main.py': 'print(1)', '/lib/b.py': 'bb', '/Zeta/x': 'x', '/boot.py': '' } });
    const rows = await files.listDir('/');
    expect(rows.map((r) => `${r.type}:${r.name}`)).toEqual(['dir:lib', 'dir:Zeta', 'file:boot.py', 'file:main.py']);
    expect(rows.find((r) => r.name === 'main.py')).toMatchObject({ size: 8, path: '/main.py' });
    expect((await files.listDir('/lib'))[0]).toMatchObject({ name: 'b.py', path: '/lib/b.py', size: 2 });
  });

  it('maps ENOENT / ENOTDIR to typed errors', async () => {
    const { files } = setup({ files: { '/f': 'x' } });
    await expect(files.listDir('/nope')).rejects.toMatchObject({ name: 'FileOpError', code: 'not-found' });
    await expect(files.listDir('/f')).rejects.toMatchObject({ code: 'not-dir' });
  });

  it('stat returns type/size or null', async () => {
    const { files } = setup({ files: { '/a/b.txt': 'hello' } });
    expect(await files.stat('/a/b.txt')).toMatchObject({ type: 'file', size: 5 });
    expect(await files.stat('/a')).toMatchObject({ type: 'dir' });
    expect(await files.stat('/none')).toBeNull();
    expect(await files.exists('/a')).toBe(true);
  });

  it('diskUsage reads statvfs', async () => {
    const { files } = setup({ totalBytes: 100 * 4096, files: { '/a': new Uint8Array(4096 * 3) } });
    const u = await files.diskUsage();
    expect(u.total).toBe(100 * 4096);
    expect(u.used).toBe(4 * 4096); // root + 3 blocks
    expect(u.free).toBe(96 * 4096);
  });
});

describe('reading', () => {
  it('reads a file across several chunks with progress', async () => {
    const data = bytesOf(1000);
    const { files, board } = setup({ files: { '/data.bin': data } }, 300);
    const progress: number[] = [];
    const got = await files.readFile('/data.bin', { onProgress: (p) => progress.push(p.done) });
    expect(got).toEqual(data);
    expect(progress).toEqual([0, 300, 600, 900, 1000]);
    expect(board.history.filter((c) => parseFnSnippet(c)?.name === 'rd')).toHaveLength(4);
  });

  it('reads empty files and text', async () => {
    const { files } = setup({ files: { '/e': '', '/t': 'héllo 日本' } });
    expect(await files.readFile('/e')).toEqual(new Uint8Array(0));
    expect(await files.readText('/t')).toBe('héllo 日本');
  });

  it('errors for directories and missing files', async () => {
    const { files } = setup({ files: { '/d/x': 'x' } });
    await expect(files.readFile('/d')).rejects.toMatchObject({ code: 'is-dir' });
    await expect(files.readFile('/zz')).rejects.toMatchObject({ code: 'not-found' });
  });

  it('can verify a read against the device hash', async () => {
    const { files } = setup({ files: { '/f': bytesOf(500) } });
    expect(await files.readFile('/f', { verify: true })).toHaveLength(500);
  });
});

describe('writing', () => {
  it('writes in chunks, verifies with sha256 on the device and swaps atomically', async () => {
    const data = bytesOf(1000, 3);
    const { files, board } = setup({}, 256);
    const progress: number[] = [];
    const r = await files.writeFile('/lib/pkg/mod.bin', data, { onProgress: (p) => progress.push(p.done) });
    expect(r).toEqual({ bytes: 1000, verified: 'sha256' });
    expect(board.files.get('/lib/pkg/mod.bin')).toEqual(data);
    expect(board.files.has('/lib/pkg/mod.bin.fntmp')).toBe(false);
    expect(progress).toEqual([0, 256, 512, 768, 1000]);
    const writes = board.history.map((c) => parseFnSnippet(c)).filter((s) => s?.name === 'wr');
    expect(writes.map((w) => w?.args[1])).toEqual(['wb', 'ab', 'ab', 'ab']);
    expect(writes[0]?.args[0]).toBe('/lib/pkg/mod.bin.fntmp');
  });

  it('creates parent folders and accepts text', async () => {
    const { files, board } = setup();
    await files.writeFile('/a/b/c.txt', 'añ');
    expect(board.readText('/a/b/c.txt')).toBe('añ');
    expect(board.dirs.has('/a/b')).toBe(true);
  });

  it('writes an empty file', async () => {
    const { files, board } = setup();
    await files.writeFile('/empty', new Uint8Array(0));
    expect(board.files.get('/empty')).toEqual(new Uint8Array(0));
  });

  it('overwrites an existing file only after the new one verified', async () => {
    const { files, board } = setup({ files: { '/main.py': 'old' } });
    board.corruptNextWrite();
    await expect(files.writeFile('/main.py', 'new content')).rejects.toMatchObject({ code: 'verify-failed' });
    expect(board.readText('/main.py')).toBe('old');
    expect(board.files.has('/main.py.fntmp')).toBe(false);
    await files.writeFile('/main.py', 'new content');
    expect(board.readText('/main.py')).toBe('new content');
  });

  it('non-atomic mode writes directly', async () => {
    const { files, board } = setup();
    await files.writeFile('/x', 'abc', { atomic: false, verify: false });
    expect(board.history.some((c) => c.includes('.fntmp'))).toBe(false);
    expect(board.readText('/x')).toBe('abc');
  });

  it('falls back to crc32 when hashlib is missing, then to size', async () => {
    const a = setup({ hasHashlib: false });
    expect((await a.files.writeFile('/f', bytesOf(300))).verified).toBe('crc32');
    expect((await a.files.writeFile('/g', bytesOf(300))).verified).toBe('crc32');
    // the capability is remembered: no more sha probes
    expect(a.board.history.filter((c) => parseFnSnippet(c)?.name === 'sha')).toHaveLength(1);

    const b = setup({ hasHashlib: false, hasCrc32: false });
    expect((await b.files.writeFile('/f', bytesOf(300))).verified).toBe('size');
  });

  it('crc fallback still catches corruption', async () => {
    const { files, board } = setup({ hasHashlib: false });
    board.corruptNextWrite();
    await expect(files.writeFile('/f', bytesOf(100))).rejects.toMatchObject({ code: 'verify-failed' });
  });

  it('verify:false skips the check', async () => {
    const { files, board } = setup();
    const r = await files.writeFile('/f', 'x', { verify: false });
    expect(r.verified).toBeUndefined();
    expect(board.history.some((c) => parseFnSnippet(c)?.name === 'sha')).toBe(false);
  });

  it('reports ENOSPC as no-space and cleans the temp file', async () => {
    const { files, board } = setup({ totalBytes: 6 * 4096 });
    await expect(files.writeFile('/big', new Uint8Array(10 * 4096), {})).rejects.toMatchObject({ code: 'no-space' });
    expect([...board.files.keys()]).toEqual([]);
  });

  it('can be cancelled between chunks and removes the partial file', async () => {
    const { files, board } = setup({}, 100);
    const ctl = new AbortController();
    const err = await files
      .writeFile('/f', bytesOf(1000), { signal: ctl.signal, onProgress: (p) => p.done >= 300 && ctl.abort() })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ReplAbortedError);
    expect(board.files.has('/f')).toBe(false);
    expect(board.files.has('/f.fntmp')).toBe(false);
  });

  it('refuses to write to "/"', async () => {
    const { files } = setup();
    await expect(files.writeFile('/', 'x')).rejects.toMatchObject({ code: 'protected' });
  });
});

describe('never interpolates user strings into code', () => {
  const nasty = ["it's.py", 'a"b', "x'); import os; os.remove('/boot.py'); ('", 'back\\slash', 'línea\n2', 'tab\t', 'ctrl\x04d', '日本語.py', '😀.txt'];

  it('hostile file names stay inside the argument literal', async () => {
    for (const name of nasty) {
      if (name.includes('\\') || name.includes('\n') || name.includes('\t') || name.includes('\x04')) {
        // rejected before touching the board
        expect(() => normalizeDevicePath('/' + name)).toThrow(PathError);
        continue;
      }
      const { files, board } = setup({ files: { '/boot.py': 'keep' } });
      await files.writeFile('/' + name, 'data');
      expect(board.readText('/' + name)).toBe('data');
      expect(board.readText('/boot.py')).toBe('keep');
      for (const code of board.history) {
        const s = parseFnSnippet(code);
        expect(s).not.toBeNull();
        // all programs have a fixed body: the first non-header lines never contain the file name
        const body = code.split('\n').slice(2).join('\n');
        expect(body.includes('import os; os.remove')).toBe(false);
        // eslint-disable-next-line no-control-regex
        expect(/[\x01-\x03\x05-\x08\x0b-\x1f\x7f]/.test(code)).toBe(false);
      }
    }
  });

  it('generated code is pure data around fixed templates', () => {
    const code = fileCode.read("/a'b", 0, 10);
    expect(code.split('\n')[1]).toBe("a=('/a\\'b',0,10,)");
  });
});

describe('mkdir / remove / rename', () => {
  it('mkdirp creates nested folders and is idempotent', async () => {
    const { files, board } = setup();
    await files.mkdirp('/a/b/c');
    await files.mkdirp('/a/b/c');
    expect([...board.dirs].sort()).toEqual(['/', '/a', '/a/b', '/a/b/c']);
    await files.mkdirp('/');
  });

  it('mkdirp over a file fails', async () => {
    const { files } = setup({ files: { '/a': 'x' } });
    await expect(files.mkdirp('/a/b')).rejects.toMatchObject({ code: 'not-dir' });
  });

  it('removes files and folders recursively, never "/"', async () => {
    const { files, board } = setup({ files: { '/a/b/c.txt': '1', '/a/d.txt': '2', '/keep.txt': '3' } });
    await files.remove('/a');
    expect([...board.files.keys()]).toEqual(['/keep.txt']);
    expect(board.dirs.has('/a/b')).toBe(false);
    await files.remove('/keep.txt');
    await expect(files.remove('/')).rejects.toMatchObject({ code: 'protected' });
    await expect(files.remove('/a/..')).rejects.toMatchObject({ code: 'invalid-path' });
    await expect(files.remove('/nope')).rejects.toMatchObject({ code: 'not-found' });
    // the refusal happened client-side: nothing was sent
    expect(board.history.filter((c) => c.includes("#fn:rm")).length).toBe(3);
  });

  it('renames files and folders, refusing to clobber unless asked', async () => {
    const { files, board } = setup({ files: { '/a/x.txt': 'x', '/b.txt': 'b', '/c.txt': 'c' } });
    await files.rename('/a', '/z');
    expect(board.readText('/z/x.txt')).toBe('x');
    expect(board.files.has('/a/x.txt')).toBe(false);
    await expect(files.rename('/b.txt', '/c.txt')).rejects.toMatchObject({ code: 'exists' });
    await files.rename('/b.txt', '/c.txt', { overwrite: true });
    expect(board.readText('/c.txt')).toBe('b');
    await files.rename('/c.txt', '/new/dir/c.txt');
    expect(board.readText('/new/dir/c.txt')).toBe('b');
    await expect(files.rename('/z', '/z/inner')).rejects.toMatchObject({ code: 'invalid-path' });
    await expect(files.rename('/', '/x')).rejects.toMatchObject({ code: 'protected' });
  });
});

describe('uploadTree', () => {
  it('uploads a tree, creating folders, with per-file progress', async () => {
    const { files, board } = setup();
    const tree = [
      { devicePath: '/lib/a/x.py', bytes: utf8('x = 1\n') },
      { devicePath: '/lib/a/y.py', bytes: bytesOf(700) },
      { devicePath: 'main.py', bytes: utf8("print('hi')") },
    ];
    const seen: string[] = [];
    const rep = await files.uploadTree(tree, { onFile: (p) => seen.push(`${p.index}/${p.count}`) });
    expect(rep.written).toEqual(['/lib/a/x.py', '/lib/a/y.py', '/main.py']);
    expect(rep.skipped).toEqual([]);
    expect(rep.bytes).toBe(6 + 700 + 11);
    expect(fromUtf8(board.files.get('/main.py') as Uint8Array)).toBe("print('hi')");
    expect(board.dirs.has('/lib/a')).toBe(true);
    expect(new Set(seen)).toEqual(new Set(['0/3', '1/3', '2/3']));
  });

  it('skipUnchanged compares sha256 on the device', async () => {
    const { files, board } = setup({ files: { '/lib/a.py': 'same' } });
    const rep = await files.uploadTree(
      [
        { devicePath: '/lib/a.py', bytes: utf8('same') },
        { devicePath: '/lib/b.py', bytes: utf8('new') },
      ],
      { skipUnchanged: true },
    );
    expect(rep.skipped).toEqual(['/lib/a.py']);
    expect(rep.written).toEqual(['/lib/b.py']);
    expect(board.readText('/lib/b.py')).toBe('new');
  });

  it('refuses duplicates, root and trees that do not fit', async () => {
    const { files, board } = setup({ totalBytes: 8 * 4096 });
    await expect(files.uploadTree([{ devicePath: '/a', bytes: utf8('1') }, { devicePath: 'a', bytes: utf8('2') }])).rejects.toMatchObject({ code: 'invalid-path' });
    await expect(files.uploadTree([{ devicePath: '/', bytes: utf8('1') }])).rejects.toMatchObject({ code: 'protected' });
    await expect(files.uploadTree([{ devicePath: '/big', bytes: new Uint8Array(40000) }])).rejects.toMatchObject({ code: 'no-space' });
    expect(board.files.size).toBe(0);
  });

  it('stops on cancel', async () => {
    const { files, board } = setup();
    const ctl = new AbortController();
    const err = await files
      .uploadTree(
        [
          { devicePath: '/a', bytes: utf8('1') },
          { devicePath: '/b', bytes: utf8('2') },
        ],
        { signal: ctl.signal, onFile: (p) => p.index === 1 && ctl.abort() },
      )
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ReplAbortedError);
    expect([...board.files.keys()]).toEqual(['/a']);
  });
});

describe('run a file', () => {
  it('streams a program stored on the board and can stop it', async () => {
    const { files, repl, board } = setup({ files: { '/main.py': "print('start')\nwhile True:\n    print('tick')\n" } });
    void files;
    const out: string[] = [];
    const s = runFile(repl, '/main.py', (t) => out.push(t));
    for (let i = 0; i < 200 && !out.join('').includes('tick'); i++) await new Promise((r) => setTimeout(r, 5));
    expect(out.join('')).toContain('start\r\n');
    await s.stop();
    expect((await s.done).stopped).toBe(true);
    expect(board.isRunning).toBe(false);
  });

  it('a missing file is reported in the result', async () => {
    const { repl } = setup();
    const r = await runFile(repl, '/nope.py', () => undefined).done;
    expect(r.error?.type).toBe('OSError');
    expect(mapRemoteError(r.error, '/nope.py')).toMatchObject({ code: 'not-found' });
  });
});

describe('mapRemoteError', () => {
  it('maps errno numbers, names and bare numbers; passes everything else through', () => {
    const tb = (m: string): RemoteError => new RemoteError(`Traceback (most recent call last):\r\n  File "<stdin>", line 1, in <module>\r\n${m}\r\n`);
    expect(mapRemoteError(tb('OSError: [Errno 28] ENOSPC'))).toMatchObject({ code: 'no-space' });
    expect(mapRemoteError(tb('OSError: 20'))).toMatchObject({ code: 'not-dir' });
    expect(mapRemoteError(tb('OSError: EEXIST'))).toMatchObject({ code: 'exists' });
    expect(mapRemoteError(tb('OSError: [Errno 99] weird'))).toMatchObject({ code: 'unknown' });
    const other = tb('ValueError: x');
    expect(mapRemoteError(other)).toBe(other);
    const plain = new Error('x');
    expect(mapRemoteError(plain)).toBe(plain);
    expect(new FileOpError('io', 'm').name).toBe('FileOpError');
  });
});

describe('sha256HexSync (simulator support)', () => {
  it('matches SubtleCrypto', async () => {
    for (const n of [0, 1, 55, 56, 63, 64, 65, 1000]) {
      const d = bytesOf(n, n + 1);
      const web = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', d as BufferSource)), (b) => b.toString(16).padStart(2, '0')).join('');
      expect(sha256HexSync(d)).toBe(web);
    }
    expect(sha256HexSync(utf8('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

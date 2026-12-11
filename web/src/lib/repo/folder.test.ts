import { describe, expect, it } from 'vitest';
import { snapshotFromDirectoryHandle, snapshotFromFiles, type DirHandleLike, type FileHandleLike, type FileLike } from './folder';
import { guessLanguage, isIgnoredPath, snapshotFromPaste } from './snapshot';

const enc = new TextEncoder();
function f(rel: string, text = 'x', size?: number): FileLike {
  const bytes = enc.encode(text);
  return {
    name: rel.slice(rel.lastIndexOf('/') + 1),
    size: size ?? bytes.length,
    webkitRelativePath: rel,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
  };
}

describe('snapshotFromFiles', () => {
  it('strips the picked folder name and ignores junk directories', async () => {
    const r = await snapshotFromFiles([
      f('proj/main.py', 'import machine'),
      f('proj/lib/a.py'),
      f('proj/.git/HEAD'),
      f('proj/node_modules/x/y.js'),
      f('proj/__pycache__/m.pyc'),
      f('proj/.pio/libdeps/a/b.cpp'),
      f('proj/build/obj/a.o'),
      f('proj/build/flasher_args.json', '{}'),
      f('proj/.pio/build/esp32/firmware.bin', 'bin'),
    ]);
    expect(r.folderName).toBe('proj');
    expect(r.snapshot.files.map((x) => x.path)).toEqual(['.pio/build/esp32/firmware.bin', 'build/flasher_args.json', 'lib/a.py', 'main.py']);
    expect(r.snapshot.source).toEqual({ type: 'folder', name: 'proj' });
  });

  it('does not treat the picked folder named "build" as ignored', async () => {
    const r = await snapshotFromFiles([f('build/flasher_args.json', '{}'), f('build/bootloader/bootloader.bin', 'b')]);
    expect(r.snapshot.files.map((x) => x.path)).toEqual(['bootloader/bootloader.bin', 'flasher_args.json']);
  });

  it('keeps a lone sub-folder (no accidental double strip)', async () => {
    const r = await snapshotFromFiles([f('pick/src/main.py'), f('pick/src/boot.py')]);
    expect(r.snapshot.files.map((x) => x.path)).toEqual(['src/boot.py', 'src/main.py']);
  });

  it('rejects traversal in relative paths and enforces limits', async () => {
    const r = await snapshotFromFiles([f('p/../../evil.py'), f('p/ok.py')]);
    expect(r.snapshot.files.map((x) => x.path)).toEqual(['ok.py']);
    expect(r.skipped.some((s) => s.reason === 'unsafe_path')).toBe(true);
    const big = [f('p/a.bin', '', 20 * 1024 * 1024), f('p/b.py')];
    const r2 = await snapshotFromFiles(big);
    expect(r2.snapshot.files.map((x) => x.path)).toEqual(['b.py']);
    const many = Array.from({ length: 5003 }, (_, i) => f(`p/f${i}.txt`));
    const r3 = await snapshotFromFiles(many);
    expect(r3.snapshot.files).toHaveLength(5000);
    expect(r3.snapshot.truncated).toBe(true);
    await expect(snapshotFromFiles(Array.from({ length: 100_001 }, (_, i) => f(`p/${i}`)))).rejects.toMatchObject({ code: 'zip_limits' });
  });

  it('works for plain File lists without relative paths', async () => {
    const r = await snapshotFromFiles([{ name: 'main.py', size: 1, arrayBuffer: async () => new ArrayBuffer(1) }]);
    expect(r.snapshot.files.map((x) => x.path)).toEqual(['main.py']);
  });
});

describe('snapshotFromDirectoryHandle', () => {
  const fileHandle = (name: string, text: string): FileHandleLike => ({
    kind: 'file',
    name,
    getFile: async () => f(name, text),
  });
  const dir = (name: string, children: Record<string, FileHandleLike | DirHandleLike>): DirHandleLike => ({
    kind: 'directory',
    name,
    async *entries() {
      for (const e of Object.entries(children)) yield e;
    },
  });

  it('walks recursively and never enters ignored directories', async () => {
    let visitedIgnored = false;
    const ignored: DirHandleLike = {
      kind: 'directory',
      name: 'node_modules',
      async *entries() {
        visitedIgnored = true;
      },
    };
    const root = dir('esp', {
      'main.py': fileHandle('main.py', 'x'),
      lib: dir('lib', { 'a.py': fileHandle('a.py', 'y') }),
      node_modules: ignored,
      '.git': dir('.git', { HEAD: fileHandle('HEAD', 'ref') }),
      build: dir('build', { 'flasher_args.json': fileHandle('flasher_args.json', '{}'), 'a.o': fileHandle('a.o', 'o') }),
    });
    const r = await snapshotFromDirectoryHandle(root);
    expect(visitedIgnored).toBe(false);
    expect(r.snapshot.files.map((x) => x.path)).toEqual(['build/flasher_args.json', 'lib/a.py', 'main.py']);
    expect(r.folderName).toBe('esp');
  });
});

describe('ignore rules and paste', () => {
  it('isIgnoredPath', () => {
    for (const p of ['.git/config', 'a/node_modules/b.js', 'x/__pycache__/y.pyc', '.pio/libdeps/a/a.h', 'build/a.o', 'a/.DS_Store', 'x/Thumbs.db']) expect(isIgnoredPath(p), p).toBe(true);
    for (const p of ['main.py', 'lib/a.py', 'src/build.py', 'build/flasher_args.json', 'build/app.bin', '.pio/build/esp32/firmware.bin', 'buildings/a.py']) expect(isIgnoredPath(p), p).toBe(false);
  });
  it('detects pasted language', () => {
    expect(guessLanguage('void setup(){}\nvoid loop(){}')).toBe('arduino');
    expect(guessLanguage('#include <WiFi.h>')).toBe('arduino');
    expect(guessLanguage('import machine\nwhile True:\n  pass')).toBe('python');
    expect(guessLanguage('hello')).toBe('unknown');
    const s = snapshotFromPaste('import machine\n');
    expect(s.files[0]!.path).toBe('main.py');
    expect(snapshotFromPaste('void setup(){}').files[0]!.path).toBe('sketch/sketch.ino');
  });
});

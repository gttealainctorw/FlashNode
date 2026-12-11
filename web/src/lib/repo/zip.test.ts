import { strToU8, zipSync, type Zippable } from 'fflate';
import { describe, expect, it } from 'vitest';
import { RepoError } from './errors';
import { listZipEntries, snapshotFromZip } from './zip';

const z = (files: Zippable): Uint8Array => zipSync(files, { level: 1 });
const t = (s: string): Uint8Array => strToU8(s);
const paths = async (data: Uint8Array, limits = {}) => (await snapshotFromZip(data, undefined, limits)).snapshot.files.map((f) => f.path);

describe('snapshotFromZip', () => {
  it('strips the single top-level folder of a GitHub zipball and loads text', async () => {
    const data = z({
      'repo-main/': new Uint8Array(),
      'repo-main/main.py': t('import machine\nled = machine.Pin(2, machine.Pin.OUT)\n'),
      'repo-main/lib/umqtt/simple.py': t('# lib'),
      'repo-main/README.md': t('# hi'),
    });
    const r = await snapshotFromZip(data);
    expect(r.strippedFolder).toBe('repo-main');
    expect(r.snapshot.files.map((f) => f.path)).toEqual(['lib/umqtt/simple.py', 'main.py', 'README.md']);
    expect(r.snapshot.files.find((f) => f.path === 'main.py')!.text).toContain('machine.Pin');
    expect(r.snapshot.readme).toBe('# hi');
    expect(await (await r.snapshot.files[0]!.load!()).length).toBeGreaterThan(0);
  });

  it('does not strip when files exist at the root or in several folders', async () => {
    expect(await paths(z({ 'a/x.py': t('1'), 'b/y.py': t('2') }))).toEqual(['a/x.py', 'b/y.py']);
    expect(await paths(z({ 'main.py': t('1'), 'a/y.py': t('2') }))).toEqual(['a/y.py', 'main.py']);
  });

  it('skips zip-slip, absolute, drive-letter and backslash-traversal names', async () => {
    const data = z({
      'ok/main.py': t('x'),
      'ok/../../evil.py': t('x'),
      '../evil2.py': t('x'),
      '/etc/passwd': t('x'),
      'C:/Windows/evil.py': t('x'),
      'ok\\..\\..\\evil3.py': t('x'),
      'ok/sub/../../../evil4.py': t('x'),
      '~/evil5.py': t('x'),
    });
    const r = await snapshotFromZip(data);
    expect(r.snapshot.files.map((f) => f.path)).toEqual(['main.py']);
    expect(r.skipped.filter((s) => s.reason === 'unsafe_path')).toHaveLength(7);
    for (const f of r.snapshot.files) {
      expect(f.path.startsWith('/')).toBe(false);
      expect(f.path).not.toContain('..');
    }
  });

  it('skips symlinks, ignored folders and junk files', async () => {
    const data = z({
      'p/main.py': t('x'),
      'p/link.py': [t('main.py'), { os: 3, attrs: 0o120777 << 16 }],
      'p/node_modules/x/index.js': t('x'),
      'p/.git/config': t('x'),
      'p/__pycache__/a.pyc': t('x'),
      'p/.pio/libdeps/x/y.cpp': t('x'),
      'p/build/CMakeFiles/a.o': t('x'),
      'p/build/flasher_args.json': t('{}'),
      'p/__MACOSX/._main.py': t('x'),
      'p/.DS_Store': t('x'),
    });
    const r = await snapshotFromZip(data);
    expect(r.snapshot.files.map((f) => f.path)).toEqual(['build/flasher_args.json', 'main.py']);
    expect(r.skipped.some((s) => s.reason === 'symlink' && s.path.endsWith('link.py'))).toBe(true);
  });

  it('enforces the entry limit before inflating anything', async () => {
    const many: Zippable = {};
    for (let i = 0; i < 5001; i++) many[`f${i}.txt`] = t('x');
    await expect(snapshotFromZip(z(many))).rejects.toMatchObject({ code: 'zip_limits' });
    expect(() => listZipEntries(z(many))).toThrowError(RepoError);
    const ok: Zippable = {};
    for (let i = 0; i < 5000; i++) ok[`f${i}.txt`] = t('x');
    expect((await snapshotFromZip(z(ok))).snapshot.files).toHaveLength(5000);
  });

  it('enforces the total uncompressed limit (declared sizes)', async () => {
    const big = new Uint8Array(3 * 1024 * 1024); // compresses to nothing
    const data = z({ 'a.bin': big, 'b.bin': big, 'c.bin': big });
    await expect(snapshotFromZip(data, undefined, { maxTotalBytes: 10 * 1024 * 1024 })).resolves.toBeDefined();
    await expect(snapshotFromZip(data, undefined, { maxTotalBytes: 9 * 1024 * 1024 - 1 })).rejects.toMatchObject({ code: 'zip_limits' });
  });

  it('skips single files over the per-file limit but keeps the rest', async () => {
    const data = z({ 'big.bin': new Uint8Array(2 * 1024 * 1024), 'small.py': t('x') });
    const r = await snapshotFromZip(data, undefined, { maxFileBytes: 1024 * 1024 });
    expect(r.snapshot.files.map((f) => f.path)).toEqual(['small.py']);
    expect(r.skipped).toContainEqual({ path: 'big.bin', reason: 'too_large' });
  });

  it('rejects data that is not a zip', async () => {
    await expect(snapshotFromZip(t('definitely not a zip file at all'))).rejects.toMatchObject({ code: 'zip_invalid' });
    await expect(snapshotFromZip(new Uint8Array(5))).rejects.toMatchObject({ code: 'zip_invalid' });
    const good = z({ 'a.py': t('x') });
    await expect(snapshotFromZip(good.subarray(0, good.length - 10))).rejects.toBeInstanceOf(RepoError);
  });

  it('rejects an archive whose central directory lies about the size (zip bomb)', async () => {
    const real = new Uint8Array(4 * 1024 * 1024); // 4 MiB of zeros
    const data = z({ 'bomb.bin': real });
    // Patch the uncompressed size in the central directory (and local header) to 100 bytes.
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    for (let i = 0; i < data.length - 4; i++) {
      const sig = view.getUint32(i, true);
      if (sig === 0x02014b50) view.setUint32(i + 24, 100, true);
      if (sig === 0x04034b50) view.setUint32(i + 22, 100, true);
    }
    await expect(snapshotFromZip(data)).rejects.toBeInstanceOf(RepoError);
  });

  it('refuses encrypted entries', async () => {
    const data = z({ 'p/a.py': t('x'), 'p/b.py': t('y') });
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    for (let i = 0; i < data.length - 4; i++) {
      if (view.getUint32(i, true) === 0x02014b50) {
        const name = new TextDecoder().decode(data.subarray(i + 46, i + 46 + view.getUint16(i + 28, true)));
        if (name === 'p/b.py') view.setUint16(i + 8, view.getUint16(i + 8, true) | 1, true);
      }
    }
    const r = await snapshotFromZip(data);
    expect(r.snapshot.files.map((f) => f.path)).toEqual(['a.py']);
    expect(r.skipped.some((s) => s.reason === 'encrypted')).toBe(true);
  });
});

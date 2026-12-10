import { describe, expect, it } from 'vitest';
import { mapFlasherFiles, normalizeRelPath, parseFlasherArgs } from './flasherArgs';

const sample = JSON.stringify({
  write_flash_args: ['--flash_mode', 'dio', '--flash_size', '2MB', '--flash_freq', '80m'],
  flash_settings: { flash_mode: 'dio' },
  flash_files: {
    '0x10000': 'hello_world.bin',
    '0x1000': 'bootloader/bootloader.bin',
    '0x8000': 'partition_table/partition-table.bin',
  },
});

describe('parseFlasherArgs', () => {
  it('parses flash_files and sorts by offset', () => {
    const r = parseFlasherArgs(sample);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.entries).toEqual([
      { offset: 0x1000, path: 'bootloader/bootloader.bin' },
      { offset: 0x8000, path: 'partition_table/partition-table.bin' },
      { offset: 0x10000, path: 'hello_world.bin' },
    ]);
    expect(r.rejected).toEqual([]);
  });

  it('reports invalid JSON and wrong shapes', () => {
    expect(parseFlasherArgs('{nope')).toEqual({ ok: false, error: 'json' });
    expect(parseFlasherArgs('[]')).toEqual({ ok: false, error: 'shape' });
    expect(parseFlasherArgs('{}')).toEqual({ ok: false, error: 'no_flash_files' });
    expect(parseFlasherArgs('{"flash_files":{}}')).toEqual({ ok: false, error: 'no_flash_files' });
    expect(parseFlasherArgs('{"flash_files":[1]}')).toEqual({ ok: false, error: 'no_flash_files' });
  });

  it('rejects path traversal and absolute paths instead of using them', () => {
    const r = parseFlasherArgs(
      JSON.stringify({
        flash_files: {
          '0x0': '../../etc/passwd',
          '0x1000': '/etc/passwd',
          '0x2000': 'C:\\Windows\\system32\\evil.bin',
          '0x3000': 'ok/../../escape.bin',
          '0x4000': '..\\up.bin',
          '0x5000': '~/secret.bin',
          '0x6000': 'good.bin',
        },
      }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.entries).toEqual([{ offset: 0x6000, path: 'good.bin' }]);
    expect(r.rejected.map((x) => x.key).sort()).toEqual(['0x0', '0x1000', '0x2000', '0x3000', '0x4000', '0x5000']);
    expect(r.rejected.every((x) => x.reason === 'path')).toBe(true);
  });

  it('rejects bad offsets and non-string values', () => {
    const r = parseFlasherArgs(JSON.stringify({ flash_files: { zzz: 'a.bin', '0x1000': 5, '0x2000': 'b.bin', '0x1FFFFFFFFF': 'c.bin' } }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.entries).toEqual([{ offset: 0x2000, path: 'b.bin' }]);
    expect(r.rejected).toEqual(expect.arrayContaining([{ key: 'zzz', reason: 'offset' }, { key: '0x1000', reason: 'type' }, { key: '0x1FFFFFFFFF', reason: 'offset' }]));
  });

  it('refuses absurd numbers of files', () => {
    const many = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`0x${(i * 0x1000).toString(16)}`, `f${i}.bin`]));
    expect(parseFlasherArgs(JSON.stringify({ flash_files: many }))).toEqual({ ok: false, error: 'too_many' });
  });
});

describe('normalizeRelPath', () => {
  it('normalises separators and dots', () => {
    expect(normalizeRelPath('./build\\bootloader//bootloader.bin')).toBe('build/bootloader/bootloader.bin');
  });
  it('rejects unsafe or empty paths', () => {
    for (const p of ['', '.', '..', '../x', 'a/../../x', '/abs', 'C:/x', 'c:x', 'a\u0000b', '~/x', '\\\\server\\share\\x']) {
      expect(normalizeRelPath(p), JSON.stringify(p)).toBeNull();
    }
  });
});

describe('mapFlasherFiles', () => {
  const entries = [
    { offset: 0x1000, path: 'bootloader/bootloader.bin' },
    { offset: 0x8000, path: 'partition_table/partition-table.bin' },
    { offset: 0x10000, path: 'hello_world.bin' },
  ];

  it('maps by relative path suffix when a whole build folder was dropped', () => {
    const dropped = ['build/bootloader/bootloader.bin', 'build/partition_table/partition-table.bin', 'build/hello_world.bin', 'build/hello_world.elf'];
    const m = mapFlasherFiles(entries, dropped);
    expect(m.map((x) => x.status)).toEqual(['found', 'found', 'found']);
    expect(m.map((x) => (x.status === 'found' ? x.fileIndex : -1))).toEqual([0, 1, 2]);
  });

  it('falls back to a unique basename when files were dropped flat', () => {
    const m = mapFlasherFiles(entries, ['bootloader.bin', 'partition-table.bin', 'hello_world.bin']);
    expect(m.map((x) => x.status)).toEqual(['found', 'found', 'found']);
  });

  it('reports missing and ambiguous files', () => {
    const m = mapFlasherFiles(entries, ['bootloader.bin', 'a/hello_world.bin', 'b/hello_world.bin']);
    expect(m.map((x) => x.status)).toEqual(['found', 'missing', 'ambiguous']);
  });

  it('never matches a dropped file whose own path is unsafe', () => {
    const m = mapFlasherFiles([{ offset: 0, path: 'x.bin' }], ['../x.bin']);
    expect(m[0]!.status).toBe('missing');
  });
});

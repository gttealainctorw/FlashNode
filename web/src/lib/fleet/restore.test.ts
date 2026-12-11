import { describe, expect, it } from 'vitest';
import { parseBackupFileName, validateRestore, type RestoreInput } from './restore';

const MB = 1024 * 1024;

/**
 * Builds a fake flash dump: blank (0xFF) flash with an ESP image header at the bootloader offset (one tiny
 * segment) and a partition table at 0x8000.
 */
function dump(opts: { size?: number; bootAt?: number; chipId?: number; table?: boolean } = {}): Uint8Array {
  const size = opts.size ?? 4 * MB;
  const bootAt = opts.bootAt ?? 0x1000;
  const d = new Uint8Array(size).fill(0xff);
  const h = new Uint8Array(24 + 8 + 8 + 16);
  h[0] = 0xe9;
  h[1] = 1; // one segment
  h[2] = 2; // flash mode
  h[12] = opts.chipId ?? 0; // ESP32
  h[13] = 0;
  // segment: load addr (4) + length (4)
  h[24 + 4] = 8; // length 8
  d.set(h, bootAt);
  if (opts.table !== false) {
    d[0x8000] = 0xaa;
    d[0x8001] = 0x50;
  }
  return d;
}

const board = { chip: 'ESP32', mac: 'AA:BB:CC:DD:EE:FF', flashBytes: 4 * MB };
const input = (over: Partial<RestoreInput> = {}): RestoreInput => ({
  bytes: dump(),
  fileName: 'backup_aabbccddeeff_20261210.bin',
  board,
  ...over,
});
const codes = (r: ReturnType<typeof validateRestore>): string[] => r.issues.map((i) => `${i.severity}:${i.code}`);

describe('parseBackupFileName', () => {
  it('reads MAC and date', () => {
    expect(parseBackupFileName('backup_aabbccddeeff_20261210.bin')).toEqual({ mac: 'aa:bb:cc:dd:ee:ff', date: '2026-12-10' });
    expect(parseBackupFileName('C:\\Users\\x\\Downloads\\backup_AABBCCDDEEFF_2026-12-10_153000.bin')).toEqual({ mac: 'aa:bb:cc:dd:ee:ff', date: '2026-12-10' });
    expect(parseBackupFileName('/tmp/backup_aa-bb-cc-dd-ee-ff_20261210.BIN')).toEqual({ mac: 'aa:bb:cc:dd:ee:ff', date: '2026-12-10' });
  });
  it('tolerates names that do not follow the pattern', () => {
    expect(parseBackupFileName('firmware.bin')).toEqual({});
    expect(parseBackupFileName('backup_unknown_20261210.bin')).toEqual({});
    expect(parseBackupFileName('backup_aabbccddeeff_notadate.bin')).toEqual({ mac: 'aa:bb:cc:dd:ee:ff' });
    expect(parseBackupFileName('backup_aabbccddeeff_20261340.bin')).toEqual({ mac: 'aa:bb:cc:dd:ee:ff' });
    expect(parseBackupFileName('')).toEqual({});
  });
});

describe('validateRestore: happy path', () => {
  it('accepts a matching backup and returns a single part at 0x0', () => {
    const r = validateRestore(input());
    expect(r.ok).toBe(true);
    expect(r.plan).toHaveLength(1);
    expect(r.plan![0]).toMatchObject({ offset: 0, name: 'backup_aabbccddeeff_20261210.bin' });
    expect(r.plan![0]!.data.length).toBe(4 * MB);
    expect(r.issues).toEqual([]);
    expect(r.requiredOverrides).toEqual([]);
    expect(r.file).toEqual({ mac: 'aa:bb:cc:dd:ee:ff', date: '2026-12-10' });
  });

  it('works for chips whose bootloader sits at 0x0', () => {
    const r = validateRestore({ ...input(), bytes: dump({ bootAt: 0, chipId: 9, size: 8 * MB }), board: { chip: 'ESP32-S3', mac: 'aa:bb:cc:dd:ee:ff', flashBytes: 8 * MB } });
    expect(r.ok).toBe(true);
  });

  it('strips folders from the plan name', () => {
    expect(validateRestore(input({ fileName: 'C:\\x\\backup_aabbccddeeff_20261210.bin' })).plan![0]!.name).toBe('backup_aabbccddeeff_20261210.bin');
  });
});

describe('validateRestore: size', () => {
  it('blocks a smaller file unless the user accepts', () => {
    const small = dump({ size: 2 * MB });
    const blocked = validateRestore(input({ bytes: small }));
    expect(blocked.ok).toBe(false);
    expect(blocked.plan).toBeUndefined();
    expect(blocked.requiredOverrides).toEqual(['size']);
    expect(codes(blocked)).toContain('error:size_mismatch');
    const accepted = validateRestore(input({ bytes: small, allowSizeMismatch: true }));
    expect(accepted.ok).toBe(true);
    expect(accepted.issues.find((i) => i.code === 'size_mismatch')).toMatchObject({ severity: 'warning', overridden: true });
    expect(accepted.requiredOverrides).toEqual([]);
  });

  it('refuses a file larger than the flash, even with overrides', () => {
    const r = validateRestore(input({ bytes: dump({ size: 8 * MB }), allowSizeMismatch: true, allowMacMismatch: true }));
    expect(r.ok).toBe(false);
    expect(codes(r)).toContain('error:larger_than_flash');
    expect(r.requiredOverrides).toEqual([]);
  });

  it('warns when the flash size is unknown', () => {
    const r = validateRestore(input({ board: { chip: 'ESP32', mac: board.mac } }));
    expect(r.ok).toBe(true);
    expect(codes(r)).toContain('warning:flash_unknown');
  });

  it('rejects empty and oversize files', () => {
    expect(validateRestore(input({ bytes: new Uint8Array(0) })).issues[0]!.code).toBe('empty');
    const huge = validateRestore(input({ bytes: dump({ size: 17 * MB }), board: { chip: 'ESP32', mac: board.mac, flashBytes: 32 * MB } }));
    expect(huge.ok).toBe(false);
    expect(codes(huge)).toContain('error:too_large');
  });

  it('warns about lengths that are not sector multiples', () => {
    const r = validateRestore(input({ bytes: dump({ size: 4 * MB }).subarray(0, 4 * MB - 5), board: { chip: 'ESP32', mac: board.mac } }));
    expect(codes(r)).toContain('warning:unaligned_length');
  });
});

describe('validateRestore: MAC', () => {
  it('blocks a backup of another board until the user accepts', () => {
    const other = input({ fileName: 'backup_112233445566_20261210.bin' });
    const blocked = validateRestore(other);
    expect(blocked.ok).toBe(false);
    expect(blocked.requiredOverrides).toEqual(['mac']);
    expect(blocked.issues.find((i) => i.code === 'mac_mismatch')!.params).toEqual({ fileMac: '11:22:33:44:55:66', boardMac: 'aa:bb:cc:dd:ee:ff' });
    const accepted = validateRestore({ ...other, allowMacMismatch: true });
    expect(accepted.ok).toBe(true);
    expect(accepted.issues.find((i) => i.code === 'mac_mismatch')).toMatchObject({ severity: 'warning', overridden: true });
  });

  it('warns (does not block) when the name has no MAC or the board MAC is unknown', () => {
    const noMac = validateRestore(input({ fileName: 'my backup.bin' }));
    expect(noMac.ok).toBe(true);
    expect(codes(noMac)).toContain('warning:filename_no_mac');
    const unknown = validateRestore(input({ board: { chip: 'ESP32', flashBytes: 4 * MB } }));
    expect(unknown.ok).toBe(true);
    expect(codes(unknown)).toContain('warning:board_mac_unknown');
  });

  it('accepts any MAC spelling on the board side', () => {
    expect(validateRestore(input({ board: { ...board, mac: 'aa-bb-cc-dd-ee-ff' } })).ok).toBe(true);
  });

  it('can need both overrides at once', () => {
    const r = validateRestore(input({ bytes: dump({ size: 2 * MB }), fileName: 'backup_112233445566_20261210.bin' }));
    expect([...r.requiredOverrides].sort()).toEqual(['mac', 'size']);
  });
});

describe('validateRestore: content', () => {
  it('rejects files that are not flash dumps', () => {
    for (const bytes of [new Uint8Array(4 * MB).fill(0xff), new Uint8Array(4 * MB), new Uint8Array(4 * MB).fill(0x41)]) {
      const r = validateRestore(input({ bytes }));
      expect(r.ok).toBe(false);
      expect(codes(r)).toContain('error:not_flash_dump');
      expect(r.imageIssues.some((i) => i.code === 'boot_image_missing')).toBe(false); // no duplicate message
      expect(r.requiredOverrides).toEqual([]);
    }
  });

  it('uses the chip bootloader offset: an ESP32 dump with the image at 0x0 is not a dump', () => {
    expect(validateRestore(input({ bytes: dump({ bootAt: 0 }) })).ok).toBe(false);
    // ...while for an S3 the image at 0x1000 is wrong
    const s3 = validateRestore({ ...input(), bytes: dump({ bootAt: 0x1000, chipId: 9 }), board: { chip: 'ESP32-S3', mac: board.mac, flashBytes: 4 * MB } });
    expect(s3.ok).toBe(false);
  });

  it('refuses a dump from another chip family (image chip id)', () => {
    const r = validateRestore(input({ bytes: dump({ chipId: 9 }) }));
    expect(r.ok).toBe(false);
    expect(r.imageIssues.some((i) => i.code === 'chip_mismatch')).toBe(true);
  });

  it('warns when the partition table is missing', () => {
    const r = validateRestore(input({ bytes: dump({ table: false }) }));
    expect(r.ok).toBe(true);
    expect(codes(r)).toContain('warning:no_partition_table');
  });

  it('flags unknown chips with a warning', () => {
    const r = validateRestore(input({ board: { chip: 'ESP99', mac: board.mac, flashBytes: 4 * MB } }));
    expect(codes(r)).toContain('warning:chip_unknown');
  });
});

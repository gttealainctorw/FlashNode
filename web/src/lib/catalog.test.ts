import { describe, expect, it } from 'vitest';
import { checkCatalogBytes, entriesForChip, parseDeepLink, parseSources, resolveCatalog, SOURCES } from './catalog';

const HEX = (c: string): string => c.repeat(64);
const esp32 = SOURCES.find((s) => s.chip === 'ESP32')!;
const s3 = SOURCES.find((s) => s.chip === 'ESP32-S3')!;
// Every bundled image is pinned now; the trust-on-first-use path is exercised with an unpinned copy of S3.
const s3u = { ...s3, sha256: null };
const UNPINNED = SOURCES.map((s) => (s === s3 ? s3u : s));

const built = (s: typeof esp32, over: Record<string, unknown> = {}) => ({
  chip: s.chip, version: s.version, file: s.file, offset: s.offset, sha256: s.sha256 ?? HEX('a'), size: 1000, ...over,
});

describe('known sources', () => {
  it('pins the documented SHA-256 values', () => {
    expect(SOURCES.find((s) => s.file === 'ESP32_GENERIC-20241025-v1.24.0.bin')?.sha256).toBe('648e655fdaa8c31ece4e8f2a5c7815b015a7bca1c8db56246287799164ad9bff');
    expect(SOURCES.find((s) => s.file === 'ESP32_GENERIC_C3-20241025-v1.24.0.bin')?.sha256).toBe('48dc337687608c4f98398a0bf1242142bf5282738ba8256aaf517993cf40c27c');
    expect(SOURCES.find((s) => s.file === 'ESP32_GENERIC_S2-20241025-v1.24.0.bin')?.sha256).toBe('21eba67e761f7c3e699101fe549dde4d0b12218505cdc9e80bd2ea476973dfa9');
    expect(SOURCES.find((s) => s.file === 'ESP32_GENERIC_S3-20241025-v1.24.0.bin')?.sha256).toBe('34898c976a114bf13ad594ba3d8680f1f6faa6e58956126dbf2679139d379d84');
  });
  it('validates the sources file shape', () => {
    expect(() => parseSources({})).toThrow();
    expect(() => parseSources({ images: [{ id: 'x', chip: 'ESP32', label: 'm', version: 'v', file: '../x.bin', offset: '0x0', sha256: null }] })).toThrow();
    expect(() => parseSources({ images: [{ id: 'x', chip: 'ESP32', label: 'm', version: 'v', file: 'x.bin', offset: 'zz', sha256: null }] })).toThrow();
    expect(() => parseSources({ images: [{ id: 'x', chip: 'ESP32', label: 'm', version: 'v', file: 'x.bin', offset: '0x0', sha256: 'abc' }] })).toThrow();
  });
});

describe('resolveCatalog', () => {
  it('marks images missing from catalog.json as not bundled', () => {
    const entries = resolveCatalog(SOURCES, { images: [built(esp32)] });
    expect(entries.find((e) => e.source.chip === 'ESP32')?.status).toBe('ready');
    expect(entries.find((e) => e.source.chip === 'ESP32-S3')?.status).toBe('not_bundled');
    expect(resolveCatalog(SOURCES, null).every((e) => e.status === 'not_bundled')).toBe(true);
    expect(resolveCatalog(SOURCES, 'garbage').every((e) => e.status === 'not_bundled')).toBe(true);
  });

  it('rejects entries whose hash differs from the pinned one', () => {
    const e = resolveCatalog(SOURCES, { images: [built(esp32, { sha256: HEX('b') })] }).find((x) => x.source.chip === 'ESP32')!;
    expect(e.status).toBe('invalid');
    expect(e.reason).toBe('pin_mismatch');
  });

  it('rejects wrong offsets, bad sizes and unsafe file names', () => {
    expect(resolveCatalog(SOURCES, { images: [built(esp32, { offset: 0 })] })[0]!.reason).toBe('offset_mismatch');
    expect(resolveCatalog(SOURCES, { images: [built(esp32, { size: 0 })] })[0]!.reason).toBe('bad_entry');
    expect(resolveCatalog(SOURCES, { images: [built(esp32, { size: 9 * 1024 * 1024 })] })[0]!.reason).toBe('bad_entry');
    expect(resolveCatalog(SOURCES, { images: [built(esp32, { sha256: 'xyz' })] })[0]!.reason).toBe('bad_entry');
    expect(resolveCatalog(SOURCES, { images: [built(esp32, { chip: 'ESP32-C3' })] })[0]!.reason).toBe('bad_entry');
  });

  it('accepts a non-pinned image on the strength of catalog.json (trust-on-first-use lock)', () => {
    const e = resolveCatalog(UNPINNED, { images: [built(s3u, { sha256: HEX('c') })] }).find((x) => x.source.chip === 'ESP32-S3')!;
    expect(e.status).toBe('ready');
  });
});

describe('checkCatalogBytes (catalog hash comparison)', () => {
  const ready = resolveCatalog(SOURCES, { images: [built(esp32, { size: 1234 })] })[0]!;
  const pinned = esp32.sha256!;

  it('passes when size and SHA-256 match', () => {
    expect(checkCatalogBytes(ready, 1234, pinned)).toEqual({ ok: true });
  });
  it('blocks a hash mismatch', () => {
    expect(checkCatalogBytes(ready, 1234, HEX('d'))).toEqual({ ok: false, reason: 'pin' });
  });
  it('blocks a size mismatch even if the hash matches', () => {
    expect(checkCatalogBytes(ready, 1235, pinned)).toEqual({ ok: false, reason: 'size' });
  });
  it('compares against the catalog hash for non-pinned images', () => {
    const e = resolveCatalog(UNPINNED, { images: [built(s3u, { sha256: HEX('c'), size: 10 })] }).find((x) => x.source.chip === 'ESP32-S3')!;
    expect(checkCatalogBytes(e, 10, HEX('c'))).toEqual({ ok: true });
    expect(checkCatalogBytes(e, 10, HEX('e'))).toEqual({ ok: false, reason: 'sha256' });
  });
  it('refuses entries that are not ready', () => {
    const missing = resolveCatalog(SOURCES, null)[0]!;
    expect(checkCatalogBytes(missing, 1, pinned)).toEqual({ ok: false, reason: 'not_ready' });
  });
});

describe('entry lookup and deep links', () => {
  const entries = resolveCatalog(SOURCES, { images: [built(esp32)] });
  it('finds entries by chip', () => {
    expect(entriesForChip(entries, 'ESP32-C3').map((e) => e.source.chip)).toEqual(['ESP32-C3']);
    expect(entriesForChip(entries, 'ESP32-C6')).toEqual([]);
  });
  it('only resolves catalog ids, never arbitrary URLs', () => {
    expect(parseDeepLink(`#catalog=${esp32.id}`, entries)?.source.id).toBe(esp32.id);
    expect(parseDeepLink('#catalog=https://evil.example/fw.bin', entries)).toBeUndefined();
    expect(parseDeepLink('#catalog=../../etc/passwd', entries)).toBeUndefined();
    expect(parseDeepLink('#fw=https://evil.example/fw.bin', entries)).toBeUndefined();
    expect(parseDeepLink('#catalog=unknown-id', entries)).toBeUndefined();
    expect(parseDeepLink('', entries)).toBeUndefined();
  });
});

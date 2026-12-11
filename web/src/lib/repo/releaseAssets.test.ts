import { describe, expect, it } from 'vitest';
import { makeImage, makeMerged } from '../testImages';
import { bestForCleanInstall, classifyAssetRole, findComponentSet, rankReleaseAssets, resolveAssetOffset } from './releaseAssets';
import { asset, release } from './testFixtures';

const names = (c: ReturnType<typeof rankReleaseAssets>) => c.map((x) => x.asset.name);

describe('classifyAssetRole', () => {
  it.each([
    ['firmware-esp32s3-merged.bin', 'merged'],
    ['project.factory.bin', 'merged'],
    ['Project_full_flash.bin', 'merged'],
    ['all-in-one-esp32.bin', 'merged'],
    ['esp32-ota.bin', 'app'],
    ['firmware-update.bin', 'app'],
    ['esp32-app-only.bin', 'app'],
    ['bootloader.bin', 'bootloader'],
    ['bootloader-esp32s3.bin', 'bootloader'],
    ['partitions.bin', 'partitions'],
    ['partition-table.bin', 'partitions'],
    ['boot_app0.bin', 'boot-app0'],
    ['spiffs.bin', 'data'],
    ['littlefs.bin', 'data'],
    ['firmware.bin', 'unknown'],
    ['wled_0_15_esp32.bin', 'unknown'],
  ])('%s -> %s', (name, role) => {
    expect(classifyAssetRole(name)).toBe(role);
  });
});

describe('rankReleaseAssets', () => {
  it('"esp32" must not match esp32s3 assets and vice versa', () => {
    const rel = release('v1', [asset('fw-esp32.bin'), asset('fw-esp32s3.bin'), asset('fw-esp32c3.bin')]);
    expect(names(rankReleaseAssets([rel], 'ESP32'))).toEqual(['fw-esp32.bin']);
    expect(names(rankReleaseAssets([rel], 'ESP32-S3'))).toEqual(['fw-esp32s3.bin']);
    expect(names(rankReleaseAssets([rel], 'ESP32-C3'))).toEqual(['fw-esp32c3.bin']);
    expect(names(rankReleaseAssets([rel], 'ESP32-C6'))).toEqual([]);
  });

  it('prefers merged/factory images over app-only and generic names', () => {
    const rel = release('v1', [
      asset('fw-esp32s3-ota.bin', 900_000),
      asset('fw-esp32s3.bin', 900_000),
      asset('fw-esp32s3-factory.bin', 1_000_000),
      asset('firmware.bin', 900_000),
    ]);
    const ranked = rankReleaseAssets([rel], 'ESP32-S3');
    expect(names(ranked)).toEqual(['fw-esp32s3-factory.bin', 'fw-esp32s3.bin', 'firmware.bin', 'fw-esp32s3-ota.bin']);
    expect(ranked[0]!.reasons).toContain('merged_name');
    expect(ranked[0]!.roleOffset).toBe(0);
    expect(ranked.at(-1)!.warnings).toContain('needs_bootloader');
    expect(ranked.at(-1)!.roleOffset).toBe(0x10000);
  });

  it('only offers app-only images when nothing else exists, with a warning', () => {
    const rel = release('v1', [asset('fw-esp32-ota.bin', 900_000), asset('bootloader.bin', 20_000), asset('notes.txt', 10)]);
    const ranked = rankReleaseAssets([rel], 'ESP32');
    expect(names(ranked)).toEqual(['fw-esp32-ota.bin']);
    expect(bestForCleanInstall(ranked)!.warnings).toContain('needs_bootloader');
  });

  it('excludes non-bin, components, debug files, tiny and oversized assets (and explains when asked)', () => {
    const rel = release('v1', [
      asset('fw.elf'),
      asset('fw.bin.gz', 500_000),
      asset('fw.map'),
      asset('partitions.bin', 3072),
      asset('boot_app0.bin', 8192),
      asset('spiffs.bin', 400_000),
      asset('fw-debug.bin', 900_000),
      asset('tiny.bin', 1000),
      asset('huge.bin', 40 * 1024 * 1024),
      asset('ok.bin', 700_000),
    ]);
    expect(names(rankReleaseAssets([rel], 'ESP32'))).toEqual(['ok.bin']);
    const all = rankReleaseAssets([rel], 'ESP32', { includeExcluded: true });
    expect(all[0]!.asset.name).toBe('ok.bin');
    expect(Object.fromEntries(all.slice(1).map((c) => [c.asset.name, c.excluded]))).toMatchObject({
      'fw.elf': 'not_bin',
      'fw.bin.gz': 'not_bin',
      'partitions.bin': 'component',
      'spiffs.bin': 'component',
      'tiny.bin': 'too_small',
      'huge.bin': 'too_large',
      'fw-debug.bin': 'debug_symbols',
    });
  });

  it('respects the detected flash size and treats power-of-two sizes as full images', () => {
    const rel = release('v1', [asset('a-merged.bin', 4 * 1024 * 1024), asset('b-merged.bin', 3_000_000)]);
    expect(names(rankReleaseAssets([rel], 'ESP32', { flashBytes: 2 * 1024 * 1024 }))).toEqual([]);
    const ranked = rankReleaseAssets([rel], 'ESP32', { flashBytes: 8 * 1024 * 1024 });
    expect(ranked[0]!.reasons).toContain('full_flash_size');
  });

  it('prefers newer and stable releases', () => {
    const rels = [
      release('v2.0.0-rc1', [asset('fw-esp32.bin')], { prerelease: true }),
      release('v1.9.0', [asset('fw-esp32.bin')]),
    ];
    const ranked = rankReleaseAssets(rels, 'ESP32');
    expect(ranked[0]!.release.tag).toBe('v1.9.0');
    expect(ranked[1]!.warnings).toContain('prerelease');
  });

  it('carries the published sha256 through', () => {
    const rel = release('v1', [asset('fw-esp32.bin', 700_000, { sha256: 'a'.repeat(64) })]);
    expect(rankReleaseAssets([rel], 'ESP32')[0]!.asset.sha256).toBe('a'.repeat(64));
  });

  it('warns when the name has no chip and still ranks it behind chip-named ones', () => {
    const rel = release('v1', [asset('firmware.bin'), asset('firmware-esp32c3.bin')]);
    const ranked = rankReleaseAssets([rel], 'ESP32-C3');
    expect(ranked[0]!.asset.name).toBe('firmware-esp32c3.bin');
    expect(ranked[1]!.warnings).toContain('no_chip_in_name');
  });
});

describe('findComponentSet', () => {
  it('assembles bootloader + partitions + boot_app0 + app with conventional offsets', () => {
    const rel = release('v1', [
      asset('bootloader.bin', 20_000),
      asset('partitions.bin', 3072),
      asset('boot_app0.bin', 8192),
      asset('firmware.bin', 800_000),
      asset('firmware-esp32c3.bin', 800_000),
      asset('notes.md', 1),
    ]);
    const set = findComponentSet(rel, 'ESP32');
    expect(set!.map((p) => [p.asset.name, p.offset])).toEqual([
      ['bootloader.bin', 0x1000],
      ['partitions.bin', 0x8000],
      ['boot_app0.bin', 0xe000],
      ['firmware.bin', 0x10000],
    ]);
    const s3 = findComponentSet(rel, 'ESP32-S3');
    expect(s3!.map((p) => p.offset)).toEqual([0, 0x8000, 0xe000, 0x10000]);
  });
  it('needs partitions and an app', () => {
    expect(findComponentSet(release('v', [asset('bootloader.bin', 20000), asset('firmware.bin', 800000)]), 'ESP32')).toBeUndefined();
    expect(findComponentSet(release('v', [asset('partitions.bin', 3000)]), 'ESP32')).toBeUndefined();
  });
});

describe('resolveAssetOffset (content based)', () => {
  it('merged S3 image -> 0x0', () => {
    const r = resolveAssetOffset(makeMerged(9, 0), 'ESP32-S3');
    expect(r.offset).toBe(0);
    expect(r.report!.kind).toBe('merged');
    expect(r.report!.ok).toBe(true);
  });
  it('padded classic ESP32 merged image -> 0x0', () => {
    expect(resolveAssetOffset(makeMerged(0, 0x1000), 'ESP32').offset).toBe(0);
  });
  it('a bare app image -> 0x10000, and chip mismatch is reported', () => {
    const app = makeImage(9, { segments: [20000, 30000] });
    expect(resolveAssetOffset(app, 'ESP32-S3').offset).toBe(0x10000);
    const wrong = resolveAssetOffset(app, 'ESP32');
    expect(wrong.report!.ok).toBe(false);
  });
  it('garbage has no offset', () => {
    expect(resolveAssetOffset(new Uint8Array(100), 'ESP32').offset).toBeUndefined();
    expect(resolveAssetOffset(new Uint8Array(100), 'NOT-A-CHIP').offset).toBeUndefined();
  });
});

describe('vendor names that glue the chip to the product (tasmota32s3)', () => {
  const rel = release('v1', [
    asset('tasmota32-zbbrdgpro.factory.bin', 1_800_000),
    asset('tasmota32.factory.bin', 1_800_000),
    asset('tasmota32s3-bluetooth.factory.bin', 1_900_000),
    asset('tasmota32s3.factory.bin', 1_900_000),
    asset('tasmota32c3.factory.bin', 1_700_000),
  ]);
  it('picks the S3 build, not a random variant', () => {
    const best = bestForCleanInstall(rankReleaseAssets([rel], 'ESP32-S3'));
    expect(best?.asset.name).toBe('tasmota32s3.factory.bin');
    expect(best?.reasons).toContain('chip_in_name');
  });
  it('ties go to the shortest (canonical) name; other chips are excluded', () => {
    expect(bestForCleanInstall(rankReleaseAssets([rel], 'ESP32'))?.asset.name).toBe('tasmota32.factory.bin');
    const names = rankReleaseAssets([rel], 'ESP32-C3').map((c) => c.asset.name);
    expect(names[0]).toBe('tasmota32c3.factory.bin');
    expect(names).not.toContain('tasmota32s3.factory.bin');
  });
});

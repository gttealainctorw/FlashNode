import { describe, expect, it } from 'vitest';
import { targetFor } from './chips';
import { inspectPart, suggestOffset, suggestedOffsets, validatePlan, MAX_IMAGE_BYTES, type PlanPart } from './image';
import { makeImage, makeMerged } from './testImages';

const MiB = 1024 * 1024;
const esp32 = targetFor('ESP32', 4 * MiB);
const c3 = targetFor('ESP32-C3', 4 * MiB);
const s3 = targetFor('ESP32-S3', 8 * MiB);

const codes = (r: { issues: { code: string }[] }): string[] => r.issues.map((i) => i.code);
const part = (name: string, offset: number, data: Uint8Array): PlanPart => ({ name, offset, data });

describe('image header parsing', () => {
  it('accepts a well-formed app image for the matching chip', () => {
    const r = inspectPart(part('app.bin', 0x10000, makeImage(0)), esp32);
    expect(r.kind).toBe('app');
    expect(r.ok).toBe(true);
    expect(r.issues).toEqual([]);
  });

  it('reads the chip id from bytes 12-13 of the header', () => {
    for (const [name, id] of [['ESP32-S2', 2], ['ESP32-C3', 5], ['ESP32-S3', 9], ['ESP32-C6', 13], ['ESP32-P4', 18], ['ESP32-C5', 23]] as const) {
      const target = targetFor(name, 16 * MiB);
      expect(inspectPart(part('a', 0x10000, makeImage(id)), target).ok, name).toBe(true);
    }
  });

  it('rejects an image with an impossible segment count', () => {
    const img = makeImage(0, { segments: [16] });
    img[1] = 0;
    expect(codes(inspectPart(part('a', 0x10000, img), esp32))).toContain('bad_segments');
    img[1] = 17;
    expect(codes(inspectPart(part('a', 0x10000, img), esp32))).toContain('bad_segments');
  });

  it('detects a truncated image', () => {
    const img = makeImage(0, { segments: [512] });
    const cut = img.slice(0, img.length - 100);
    const r = inspectPart(part('a', 0x10000, cut), esp32);
    expect(codes(r)).toContain('image_truncated');
    expect(r.ok).toBe(false);
  });

  it('accounts for the appended SHA-256 digest when checking truncation', () => {
    const img = makeImage(0, { digest: true });
    expect(inspectPart(part('a', 0x10000, img), esp32).ok).toBe(true);
    expect(codes(inspectPart(part('a', 0x10000, img.slice(0, img.length - 10)), esp32))).toContain('image_truncated');
  });

  it('warns about an odd flash mode byte but does not block', () => {
    const r = inspectPart(part('a', 0x10000, makeImage(0, { flashMode: 9 })), esp32);
    expect(codes(r)).toContain('bad_flash_mode');
    expect(r.ok).toBe(true);
  });
});

describe('chip id mismatch blocks flashing', () => {
  it('blocks an ESP32-S3 image on an ESP32-C3', () => {
    const r = inspectPart(part('app', 0x10000, makeImage(9)), c3);
    expect(codes(r)).toContain('chip_mismatch');
    expect(r.ok).toBe(false);
    expect(r.issues.find((i) => i.code === 'chip_mismatch')?.params).toEqual({ image: 'ESP32-S3', device: 'ESP32-C3' });
  });

  it('blocks an image with an unknown chip id', () => {
    const r = inspectPart(part('app', 0x10000, makeImage(0x77)), esp32);
    expect(codes(r)).toContain('chip_id_unknown');
    expect(r.ok).toBe(false);
  });

  it('also checks the bootloader image inside a merged file', () => {
    const merged = makeMerged(5, 0); // built for C3
    const report = validatePlan([part('merged.bin', 0, merged)], s3);
    expect(report.ok).toBe(false);
    expect(codes(report.parts[0]!)).toContain('chip_mismatch');
  });
});

describe('merged images', () => {
  it('recognises a classic ESP32 merged image: 0xFF padding until a header at 0x1000', () => {
    const merged = makeMerged(0, 0x1000);
    const r = inspectPart(part('merged.bin', 0, merged), esp32);
    expect(r.kind).toBe('merged');
    expect(r.ok).toBe(true);
    expect(r.issues).toEqual([]);
  });

  it('warns when the padding before the bootloader is not blank', () => {
    const merged = makeMerged(0, 0x1000);
    merged[0x10] = 0x12;
    const r = inspectPart(part('merged.bin', 0, merged), esp32);
    expect(codes(r)).toContain('prefix_not_blank');
    expect(r.ok).toBe(true);
  });

  it('blocks a padded image written at the wrong offset (no header at the bootloader address)', () => {
    const merged = makeMerged(0, 0x1000);
    const r = inspectPart(part('merged.bin', 0x1000, merged), esp32);
    expect(codes(r)).toContain('boot_image_missing');
    expect(r.ok).toBe(false);
  });

  it('blocks a file at offset 0 on a classic ESP32 that has no bootloader header at 0x1000', () => {
    const r = inspectPart(part('x.bin', 0, new Uint8Array(0x2000).fill(0x55)), esp32);
    expect(codes(r)).toContain('boot_image_missing');
  });

  it('treats a bootloader-at-0 image on C3 as bootloader or merged depending on the partition table', () => {
    expect(inspectPart(part('boot', 0, makeMerged(5, 0)), c3).kind).toBe('merged');
    expect(inspectPart(part('boot', 0, makeImage(5, { digest: true })), c3).kind).toBe('bootloader');
  });
});

describe('partition tables and data parts', () => {
  it('only checks size and alignment for a partition table', () => {
    const pt = new Uint8Array(0xc00).fill(0xff);
    pt[0] = 0xaa;
    pt[1] = 0x50;
    const r = inspectPart(part('partitions.bin', 0x8000, pt), esp32);
    expect(r.kind).toBe('partition-table');
    expect(r.ok).toBe(true);
  });

  it('accepts raw data parts', () => {
    const r = inspectPart(part('spiffs.bin', 0x290000, new Uint8Array(4096).fill(1)), esp32);
    expect(r.kind).toBe('data');
    expect(r.ok).toBe(true);
  });
});

describe('alignment, size and overlap', () => {
  it('requires 4 KiB aligned offsets', () => {
    const r = inspectPart(part('a', 0x10010, makeImage(0)), esp32);
    expect(codes(r)).toContain('unaligned');
    expect(r.ok).toBe(false);
  });

  it('rejects empty files and files over 16 MiB', () => {
    expect(codes(inspectPart(part('e', 0x10000, new Uint8Array(0)), esp32))).toContain('empty');
    const huge = new Uint8Array(MAX_IMAGE_BYTES + 1);
    expect(codes(inspectPart(part('h', 0x10000, huge), targetFor('ESP32', 64 * MiB)))).toContain('too_large');
    expect(codes(inspectPart(part('ok', 0x10000, new Uint8Array(MAX_IMAGE_BYTES - 0x10000).fill(7)), targetFor('ESP32', 64 * MiB)))).not.toContain('too_large');
  });

  it('rejects parts that do not fit in the detected flash', () => {
    const big = new Uint8Array(2 * MiB).fill(1);
    const r = inspectPart(part('big', 3 * MiB, big), esp32);
    expect(codes(r)).toContain('exceeds_flash');
    expect(inspectPart(part('big', 2 * MiB, big), esp32).ok).toBe(true); // ends exactly at 4 MiB
  });

  it('skips the size check with a warning when the flash size is unknown', () => {
    const report = validatePlan([part('a', 0x10000, makeImage(0))], targetFor('ESP32'));
    expect(codes(report)).toContain('flash_unknown');
    expect(report.ok).toBe(true);
  });

  it('detects overlapping parts', () => {
    const a = new Uint8Array(0x3000).fill(1);
    const b = new Uint8Array(0x1000).fill(2);
    const report = validatePlan([part('a', 0x10000, a), part('b', 0x12000, b)], esp32);
    expect(codes(report)).toContain('overlap');
    expect(report.ok).toBe(false);
    expect(validatePlan([part('a', 0x10000, a), part('b', 0x13000, b)], esp32).issues.some((i) => i.code === 'overlap')).toBe(false);
  });

  it('detects overlap regardless of the order the parts are listed in', () => {
    const a = new Uint8Array(0x3000).fill(1);
    const b = new Uint8Array(0x1000).fill(2);
    expect(codes(validatePlan([part('b', 0x12000, b), part('a', 0x10000, a)], esp32))).toContain('overlap');
  });

  it('blocks an empty plan', () => {
    const report = validatePlan([], esp32);
    expect(codes(report)).toContain('no_parts');
    expect(report.ok).toBe(false);
  });

  it('warns when nothing is written at the bootloader address', () => {
    const report = validatePlan([part('app', 0x10000, makeImage(0))], esp32);
    expect(codes(report)).toContain('no_boot_image');
    expect(report.ok).toBe(true);
  });

  it('accepts a complete multi-part plan for ESP-IDF', () => {
    const report = validatePlan(
      [
        part('bootloader.bin', 0x1000, makeImage(0, { digest: true })),
        part('partition-table.bin', 0x8000, Uint8Array.from([0xaa, 0x50, ...new Array(0xbfe).fill(0xff)])),
        part('app.bin', 0x10000, makeImage(0, { segments: [1000, 500] })),
      ],
      esp32,
    );
    expect(report.issues).toEqual([]);
    expect(report.ok).toBe(true);
  });
});

describe('offset suggestions', () => {
  it('suggests 0x0 for a padded merged image on classic ESP32', () => {
    expect(suggestOffset(makeMerged(0, 0x1000), esp32)).toBe(0);
  });
  it('suggests the bootloader offset for a bootloader+table+app image on C3', () => {
    expect(suggestOffset(makeMerged(5, 0), c3)).toBe(0);
  });
  it('suggests 0x10000 for an app-only image and 0x8000 for a partition table', () => {
    expect(suggestOffset(makeImage(5, { segments: [60000] }), c3)).toBe(0x10000);
    const withDesc = makeImage(5, { segments: [2000] });
    withDesc.set([0x32, 0x54, 0xcd, 0xab], 32);
    expect(suggestOffset(withDesc, c3)).toBe(0x10000);
    expect(suggestOffset(makeImage(5, { segments: [2000], digest: true }), c3)).toBe(0); // small, no app descriptor: a bootloader
    expect(suggestOffset(Uint8Array.from([0xaa, 0x50, 0, 0, 0, 0, 0, 0, 0]), c3)).toBe(0x8000);
  });
  it('gives no suggestion for unknown data', () => {
    expect(suggestOffset(new Uint8Array(100).fill(3), c3)).toBeUndefined();
  });
  it('offers the bootloader offset of the chip as a one-click suggestion', () => {
    expect(suggestedOffsets(esp32).map((s) => s.offset)).toEqual([0, 0x1000, 0x8000, 0x10000]);
    expect(suggestedOffsets(c3).map((s) => s.offset)).toEqual([0, 0x8000, 0x10000]);
    expect(suggestedOffsets(targetFor('ESP32-P4')).map((s) => s.offset)).toContain(0x2000);
  });
});

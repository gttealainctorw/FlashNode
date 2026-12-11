import { describe, expect, it, vi } from 'vitest';
import { sha256Hex } from '../hash';
import { makeImage, makeMerged } from '../testImages';
import { validatePlan } from '../image';
import { targetFor } from '../chips';
import { describeNote } from './messages';
import { assessSketch, planFromRelease, planProject } from './plan';
import { asset, binFile, file, PIO_MULTI, release, snap } from './testFixtures';
import type { ReleaseAsset } from '../contracts';

const mergedS3 = makeMerged(9, 0);

describe('planProject: MicroPython', () => {
  const s = snap([
    file('main.py', 'import network\nfrom machine import Pin\nled = Pin(2, Pin.OUT)\n'),
    file('config.py', 'WIFI_SSID = "Net"\nWIFI_PASSWORD = "pw"\n'),
    file('lib/helper.py', 'x=1'),
    file('README.md', '# demo'),
  ]);

  it('plans uploads, config, pins and the runtime requirement', async () => {
    const r = await planProject(s, { chip: 'ESP32' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.requiresRuntime).toBe('micropython');
    expect(r.plan.flashParts).toEqual([]);
    expect(r.plan.uploads.map((u) => u.devicePath)).toEqual(['/config.py', '/lib/helper.py', '/main.py']);
    expect(r.plan.config.map((c) => [c.key, c.secret])).toEqual([['WIFI_SSID', false], ['WIFI_PASSWORD', true]]);
    expect(r.plan.pins).toEqual([{ file: 'main.py', line: 3, gpio: 2, purpose: 'led' }]);
    expect(r.plan.warnings.join(' ')).toContain('MicroPython');
    expect(r.plan.detection.primary).toBe('micropython');
  });

  it('works without a chip (nothing to choose) and renders English on request', async () => {
    const r = await planProject(s, { lang: 'en' });
    expect(r.ok && r.plan.warnings.some((w) => w.startsWith('The board needs MicroPython'))).toBe(true);
  });
});

describe('planProject: release binaries', () => {
  const rel = release('v1.0.0', [asset('fw-esp32s3-factory.bin', mergedS3.length), asset('fw-esp32-factory.bin', 900_000), asset('fw-esp32s3-ota.bin', 800_000)]);
  const s = snap([file('README.md', 'x')], { releases: [rel] });

  it('asks for the chip first', async () => {
    const r = await planProject(s);
    expect(r).toMatchObject({ ok: false, reason: 'chip_required' });
  });

  it('picks the merged image for the chip and decides the offset by content', async () => {
    const fetchAsset = vi.fn(async (_a: ReleaseAsset) => mergedS3);
    const r = await planProject(s, { chip: 'ESP32-S3', fetchAsset });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.flashParts).toHaveLength(1);
    const part = r.plan.flashParts[0]!;
    expect(part.name).toBe('fw-esp32s3-factory.bin');
    expect(part.offset).toBe(0);
    expect(fetchAsset).toHaveBeenCalledTimes(1);
    const data = await part.load();
    expect(fetchAsset).toHaveBeenCalledTimes(1); // memoised
    // the result is directly valid for lib/image
    const report = validatePlan([{ name: part.name, offset: part.offset, data }], targetFor('ESP32-S3'));
    expect(report.ok).toBe(true);
    expect(r.candidates![0]!.asset.name).toBe('fw-esp32s3-factory.bin');
  });

  it('keeps parts downloadable on demand with loadAsset, without downloading while planning', async () => {
    const loadAsset = vi.fn(async (_a: ReleaseAsset) => mergedS3);
    const r = await planProject(s, { chip: 'ESP32-S3', loadAsset });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(loadAsset).not.toHaveBeenCalled();
    const part = r.plan.flashParts[0]!;
    expect(part.offset).toBe(0); // merged image by role
    expect(await part.load()).toBe(mergedS3);
    expect(loadAsset).toHaveBeenCalledTimes(1);
  });

  it('without a download function it falls back to the role offset', async () => {
    const r = await planProject(s, { chip: 'ESP32-S3' });
    expect(r.ok && r.plan.flashParts[0]!.offset).toBe(0);
  });

  it('verifies the published sha256 when the part is loaded', async () => {
    const digest = await sha256Hex(mergedS3);
    const good = snap([], { releases: [release('v1', [asset('fw-esp32s3-merged.bin', mergedS3.length, { sha256: digest })])] });
    const ok = await planProject(good, { chip: 'ESP32-S3', fetchAsset: async () => mergedS3 });
    expect(ok.ok && ok.plan.flashParts[0]!.sha256).toBe(digest);
    const tampered = new Uint8Array(mergedS3);
    tampered[100] = (tampered[100] ?? 0) ^ 0xff;
    await expect(planProject(good, { chip: 'ESP32-S3', fetchAsset: async () => tampered })).rejects.toMatchObject({ code: 'hash_mismatch' });
    // lazily too: without a downloader the plan builds, the hash is enforced when loading
    const lazy = await planProject(good, { chip: 'ESP32-S3' });
    expect(lazy.ok && lazy.plan.flashParts[0]!.sha256).toBe(digest);
  });

  it('reports when no asset suits the chip', async () => {
    const r = await planProject(s, { chip: 'ESP32-C6' });
    expect(r).toMatchObject({ ok: false, reason: 'nothing_to_flash' });
    expect(r.notes.map((n) => n.code)).toContain('release_no_match');
  });

  it('warns about app-only images', async () => {
    const only = snap([], { releases: [release('v1', [asset('fw-esp32s3-ota.bin', 800_000)])] });
    const r = await planProject(only, { chip: 'ESP32-S3' });
    expect(r.ok && r.plan.warnings.some((w) => w.includes('bootloader'))).toBe(true);
    expect(r.ok && r.plan.flashParts[0]!.offset).toBe(0x10000);
  });

  it('uses a bootloader+partitions+app set when there is no merged image', async () => {
    const rels = [release('v1', [asset('bootloader.bin', 20_000), asset('partitions.bin', 3072), asset('boot_app0.bin', 8192), asset('firmware.bin', 800_000)])];
    const planned = await planFromRelease(rels, 'ESP32-S3');
    expect(planned.parts.map((p) => [p.name, p.offset])).toEqual([
      ['bootloader.bin', 0],
      ['partitions.bin', 0x8000],
      ['boot_app0.bin', 0xe000],
      ['firmware.bin', 0x10000],
    ]);
  });

  it('decides ambiguous "firmware.bin" by content (app image -> 0x10000)', async () => {
    const app = makeImage(9, { segments: [20000, 30000] });
    const rels = [release('v1', [asset('firmware.bin', app.length)])];
    const planned = await planFromRelease(rels, 'ESP32-S3', { fetchAsset: async () => app });
    expect(planned.parts[0]!.offset).toBe(0x10000);
  });
});

describe('planProject: manifest and flasher_args', () => {
  it('ESP Web Tools manifest with files in the repo', async () => {
    const m = JSON.stringify({ builds: [{ chipFamily: 'ESP32-S3', parts: [{ path: 'firmware/merged.bin', offset: 0 }] }, { chipFamily: 'ESP32', parts: [{ path: 'firmware/esp32.bin', offset: 0 }] }] });
    const s = snap([file('web/manifest.json', m), binFile('web/firmware/merged.bin', mergedS3)]);
    const r = await planProject(s, { chip: 'ESP32-S3' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.flashParts.map((p) => [p.name, p.offset])).toEqual([['merged.bin', 0]]);
    expect(await r.plan.flashParts[0]!.load()).toEqual(mergedS3);
    const missing = await planProject(snap([file('web/manifest.json', m)]), { chip: 'ESP32-S3' });
    expect(missing.ok).toBe(false);
    expect(missing.notes.map((n) => n.code)).toContain('manifest_part_missing');
    const none = await planProject(s, { chip: 'ESP32-C3' });
    expect(none.notes.map((n) => n.code)).toContain('manifest_no_build');
  });

  it('manifest parts hosted elsewhere need the downloader', async () => {
    const m = JSON.stringify({ builds: [{ chipFamily: 'ESP32', parts: [{ path: 'https://cdn.example.com/a.bin', offset: 0 }] }] });
    const s = snap([file('manifest.json', m)]);
    expect((await planProject(s, { chip: 'ESP32' })).ok).toBe(false);
    const fetchUrl = vi.fn(async () => new Uint8Array([1]));
    const r = await planProject(s, { chip: 'ESP32', fetchUrl });
    expect(r.ok && r.plan.flashParts).toHaveLength(1);
  });

  it('flasher_args.json maps files relative to the build folder', async () => {
    const args = JSON.stringify({ flash_files: { '0x0': 'bootloader/bootloader.bin', '0x8000': 'partition_table/partition-table.bin', '0x10000': 'app.bin' } });
    const s = snap([
      file('build/flasher_args.json', args),
      binFile('build/bootloader/bootloader.bin', new Uint8Array([1])),
      binFile('build/partition_table/partition-table.bin', new Uint8Array([2])),
      binFile('build/app.bin', new Uint8Array([3])),
    ]);
    const r = await planProject(s);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.flashParts.map((p) => [p.name, p.offset])).toEqual([['bootloader.bin', 0], ['partition-table.bin', 0x8000], ['app.bin', 0x10000]]);
    const incomplete = snap([file('build/flasher_args.json', args), binFile('build/app.bin', new Uint8Array([3]))]);
    const bad = await planProject(incomplete);
    expect(bad.ok).toBe(false);
    expect(bad.notes.filter((n) => n.code === 'flasher_missing_file')).toHaveLength(2);
  });

  it('flasher_args entries that try to escape the folder are rejected', async () => {
    const args = JSON.stringify({ flash_files: { '0x0': '../../etc/passwd', '0x10000': 'app.bin' } });
    const r = await planProject(snap([file('flasher_args.json', args), binFile('app.bin', new Uint8Array([3]))]));
    expect(r.ok).toBe(true);
    expect(r.notes.map((n) => n.code)).toContain('flasher_rejected');
  });
});

describe('planProject: projects that need compiling', () => {
  it('PlatformIO: options with desktop app, suggested env for the chip, extra_scripts warning', async () => {
    const s = snap([file('platformio.ini', PIO_MULTI), file('src/main.cpp', '#include <Arduino.h>\nvoid setup(){}\nvoid loop(){}')]);
    const r = await planProject(s, { chip: 'ESP32-C3' });
    expect(r.ok).toBe(false);
    if (r.ok || r.reason !== 'needs_compile') throw new Error('expected needs_compile');
    expect(r.suggestedEnv).toBe('c3');
    expect(r.options.map((o) => o.kind)).toEqual(['convert-micropython', 'desktop-app']);
    expect(r.notes.map((n) => n.code)).toContain('pio_extra_scripts');
    expect(describeNote(r.notes.find((n) => n.code === 'pio_extra_scripts')!, 'es')).toContain('extra_scripts');
  });

  it('offers existing releases for source projects', async () => {
    const s = snap([file('platformio.ini', '[env:a]\nboard=esp32dev\nplatform=espressif32'), file('src/a.cpp', 'x')], {
      releases: [release('v3.0.0', [asset('fw-esp32.bin', 900_000), asset('fw-esp32s3.bin', 900_000)])],
    });
    const r = await planProject(s, { chip: 'ESP32' });
    if (r.ok || r.reason !== 'needs_compile') throw new Error('expected needs_compile');
    const opt = r.options.find((o) => o.kind === 'use-release')!;
    expect(opt.kind === 'use-release' && opt.candidates.map((c) => c.asset.name)).toEqual(['fw-esp32.bin']);
    // and the caller can turn that choice into a plan
    const planned = await planFromRelease(s.releases!, 'ESP32', { fetchAsset: async () => makeImage(0, { segments: [20000, 30000] }) });
    expect(planned.parts[0]!.name).toBe('fw-esp32.bin');
  });

  it('ESP-IDF: only the desktop recommendation; env mismatch warning for PlatformIO', async () => {
    const idf = snap([file('CMakeLists.txt', 'include($ENV{IDF_PATH}/tools/cmake/project.cmake)\nproject(x)'), file('main/main.c', 'void app_main(){}')]);
    const r = await planProject(idf, { chip: 'ESP32-S3' });
    if (r.ok || r.reason !== 'needs_compile') throw new Error('expected needs_compile');
    expect(r.options).toEqual([{ kind: 'desktop-app', why: 'esp-idf' }]);
    const pio = snap([file('platformio.ini', PIO_MULTI)]);
    const m = await planProject(pio, { chip: 'ESP32-C6' });
    expect(m.notes.map((n) => n.code)).toContain('env_not_for_chip');
  });

  it('assessSketch separates simple sketches from complex ones', () => {
    const simple = snap([file('a/a.ino', '#include <WiFi.h>\nvoid setup(){ pinMode(2, OUTPUT); }\nvoid loop(){ digitalWrite(2, HIGH); delay(500); }')]);
    expect(assessSketch(simple).simple).toBe(true);
    const complex = snap([file('a/a.ino', '#include <WiFi.h>\nvoid setup(){ xTaskCreate(a, "a", 1000, 0, 1, 0); }')]);
    expect(assessSketch(complex).simple).toBe(false);
    const long = snap([file('a/a.ino', 'int x;\n'.repeat(400))]);
    expect(assessSketch(long).simple).toBe(false);
  });
});

describe('planProject: edge cases', () => {
  it('unknown project -> nothing_to_flash', async () => {
    const r = await planProject(snap([file('notes.txt', 'x')]));
    expect(r).toMatchObject({ ok: false, reason: 'nothing_to_flash' });
  });
  it('truncated snapshots carry a warning into the plan', async () => {
    const r = await planProject(snap([file('main.py', 'import machine')], { truncated: true }));
    expect(r.ok && r.plan.warnings.some((w) => w.includes('incompleta'))).toBe(true);
  });
  it('unknown chips are reported, not trusted', async () => {
    const r = await planProject(snap([file('main.py', 'import machine')]), { chip: 'PENTIUM' });
    expect(r.notes.map((n) => n.code)).toContain('chip_unknown');
  });
});

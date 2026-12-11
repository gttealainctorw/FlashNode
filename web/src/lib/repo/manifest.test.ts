import { describe, expect, it } from 'vitest';
import { canonicalChip, chipsInName } from './chipNames';
import { buildForChip, looksLikeManifest, parseManifest } from './manifest';

const good = JSON.stringify({
  name: 'Demo',
  version: '1.2.3',
  new_install_prompt_erase: true,
  builds: [
    { chipFamily: 'ESP32', parts: [{ path: 'bootloader.bin', offset: 4096 }, { path: 'fw/app.bin', offset: 65536 }] },
    { chipFamily: 'ESP32-S3', improv: false, parts: [{ path: 'https://cdn.example.com/s3.bin', offset: 0 }] },
  ],
});

describe('parseManifest', () => {
  it('parses and resolves relative paths against the manifest URL', () => {
    const r = parseManifest(good, 'https://user.github.io/proj/manifest.json');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.manifest.name).toBe('Demo');
    expect(r.manifest.newInstallPromptErase).toBe(true);
    const esp32 = buildForChip(r.manifest, 'ESP32')!;
    expect(esp32.parts.map((p) => [p.url, p.offset])).toEqual([
      ['https://user.github.io/proj/bootloader.bin', 4096],
      ['https://user.github.io/proj/fw/app.bin', 65536],
    ]);
    expect(buildForChip(r.manifest, 'ESP32-S3')!.parts[0]!.url).toBe('https://cdn.example.com/s3.bin');
    expect(buildForChip(r.manifest, 'ESP32-C3')).toBeUndefined();
  });

  it('keeps relative paths unresolved when no URL is known', () => {
    const r = parseManifest(good);
    expect(r.ok && buildForChip(r.manifest, 'ESP32')!.parts[0]!.url).toBeUndefined();
  });

  it('rejects non-https manifests and parts', () => {
    expect(parseManifest(good, 'http://x.com/m.json')).toMatchObject({ ok: false });
    const http = JSON.stringify({ builds: [{ chipFamily: 'ESP32', parts: [{ path: 'http://evil.com/a.bin', offset: 0 }] }] });
    expect(parseManifest(http, 'https://x.com/m.json')).toMatchObject({ ok: false });
    for (const path of ['file:///etc/passwd', 'javascript:alert(1)', 'data:text/plain,hi', '//evil.com/a.bin', 'ftp://x.com/a.bin']) {
      const m = JSON.stringify({ builds: [{ chipFamily: 'ESP32', parts: [{ path, offset: 0 }] }] });
      expect(parseManifest(m, 'https://x.com/m.json').ok, path).toBe(false);
    }
  });

  it('validates offsets and shapes', () => {
    const mk = (parts: unknown) => JSON.stringify({ builds: [{ chipFamily: 'ESP32', parts }] });
    expect(parseManifest(mk([{ path: 'a.bin', offset: -1 }])).ok).toBe(false);
    expect(parseManifest(mk([{ path: 'a.bin', offset: 1.5 }])).ok).toBe(false);
    expect(parseManifest(mk([{ path: 'a.bin', offset: '0x1000' }])).ok).toBe(false);
    expect(parseManifest(mk([{ path: 'a.bin', offset: 100 }])).ok).toBe(false); // not sector aligned
    expect(parseManifest(mk([{ offset: 0 }])).ok).toBe(false);
    expect(parseManifest(mk([])).ok).toBe(false);
    expect(parseManifest(mk(new Array(40).fill({ path: 'a.bin', offset: 0 }))).ok).toBe(false);
    expect(parseManifest('{').ok).toBe(false);
    expect(parseManifest('[]').ok).toBe(false);
    expect(parseManifest('{"builds":[]}').ok).toBe(false);
    expect(parseManifest('x'.repeat(300_000)).ok).toBe(false);
  });

  it('keeps unknown chip families as undefined chip with an issue', () => {
    const m = JSON.stringify({ builds: [{ chipFamily: 'ESP9000', parts: [{ path: 'a.bin', offset: 0 }] }] });
    const r = parseManifest(m, 'https://x.com/m.json');
    expect(r.ok && r.manifest.builds[0]!.chip).toBeUndefined();
    expect(r.issues.some((i) => i.code === 'unknown_chip')).toBe(true);
  });

  it('detects improv hints and looksLikeManifest', () => {
    const r = parseManifest(JSON.stringify({ improv: true, builds: [{ chipFamily: 'ESP32-C3', parts: [{ path: 'a.bin', offset: 0 }] }] }));
    expect(r.ok && r.manifest.improv).toBe(true);
    expect(looksLikeManifest(good)).toBe(true);
    expect(looksLikeManifest('{"name":"package.json"}')).toBe(false);
    expect(looksLikeManifest('nope')).toBe(false);
  });
});

describe('chip names', () => {
  it('canonicalChip', () => {
    expect(canonicalChip('ESP32')).toBe('ESP32');
    expect(canonicalChip('esp32s3')).toBe('ESP32-S3');
    expect(canonicalChip('ESP32_C6')).toBe('ESP32-C6');
    expect(canonicalChip(' ESP32-H2 ')).toBe('ESP32-H2');
    expect(canonicalChip('ESP8266')).toBe('ESP8266');
    expect(canonicalChip('ESP32-X9')).toBeUndefined();
    expect(canonicalChip('arduino')).toBeUndefined();
  });
  it('chipsInName never confuses esp32 with esp32s3', () => {
    expect([...chipsInName('firmware-esp32s3.bin')]).toEqual(['ESP32-S3']);
    expect([...chipsInName('firmware-esp32-s3-merged.bin')]).toEqual(['ESP32-S3']);
    expect([...chipsInName('firmware_ESP32_S3.bin')]).toEqual(['ESP32-S3']);
    expect([...chipsInName('app-esp32.bin')]).toEqual(['ESP32']);
    expect([...chipsInName('esp32dev-firmware.bin')]).toEqual(['ESP32']);
    expect([...chipsInName('firmware-s3.bin')]).toEqual(['ESP32-S3']);
    expect([...chipsInName('firmware-c6-factory.bin')]).toEqual(['ESP32-C6']);
    expect([...chipsInName('firmware.bin')]).toEqual([]);
    expect([...chipsInName('webs3rver.bin')]).toEqual([]);
    expect([...chipsInName('esp8266-fw.bin')]).toEqual(['ESP8266']);
    expect([...chipsInName('esp32-and-esp32s3.bin')].sort()).toEqual(['ESP32', 'ESP32-S3']);
  });
});

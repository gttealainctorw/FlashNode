import { describe, expect, it } from 'vitest';
import { targetFor } from '../chips';
import { validatePlan } from '../image';
import { pinValidatorFor, validatePins } from '../pins';
import { demoMicroPython, demoRelease } from './demo';
import { REPO_EXAMPLES, specToUrl } from './examples';
import { parseGithubUrl } from './githubUrl';
import { materializeUploads } from './applyConfig';
import { planProject } from './plan';

describe('demo fixtures', () => {
  it('release demo plans offline and validates for several chips', async () => {
    for (const chip of ['ESP32', 'ESP32-S3', 'ESP32-C3', 'ESP32-C6']) {
      const demo = await demoRelease(chip);
      const r = await planProject(demo.snapshot, { chip, fetchAsset: demo.fetchAsset });
      expect(r.ok, chip).toBe(true);
      if (!r.ok) continue;
      expect(r.plan.flashParts).toHaveLength(1);
      const part = r.plan.flashParts[0]!;
      expect(part.sha256).toMatch(/^[0-9a-f]{64}$/);
      const data = await part.load();
      const report = validatePlan([{ name: part.name, offset: part.offset, data }], targetFor(chip));
      expect(report.ok, chip).toBe(true);
    }
  });
  it('micropython demo yields uploads, config fields and a flagged pin', async () => {
    const r = await planProject(demoMicroPython(), { chip: 'ESP32-S3' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.requiresRuntime).toBe('micropython');
    expect(r.plan.uploads.map((u) => u.devicePath)).toEqual(expect.arrayContaining(['/main.py', '/boot.py', '/config.py']));
    expect(r.plan.config.map((c) => c.key)).toEqual(expect.arrayContaining(['WIFI_SSID', 'WIFI_PASSWORD']));
    expect(r.plan.pins.length).toBeGreaterThan(2);
    const bad = r.plan.pins.map((p) => ({ p, v: pinValidatorFor('ESP32-S3')(p.gpio) })).filter((x) => x.v.level === 'error');
    expect(bad.map((x) => x.p.gpio)).toContain(26);
    expect(validatePins('ESP32-S3', r.plan.pins).some((i) => i.severity === 'error')).toBe(true);
    const out = await materializeUploads(r.plan.uploads, r.plan.config as never, { WIFI_SSID: 'Aula', WIFI_PASSWORD: 'x1' });
    const cfg = out.files.find((f) => f.devicePath === '/config.py')!;
    expect(new TextDecoder().decode(cfg.bytes)).toContain('WIFI_SSID = "Aula"');
  });
});

describe('examples and specs', () => {
  it('every example URL parses', () => {
    for (const e of REPO_EXAMPLES) expect(() => parseGithubUrl(e.url), e.id).not.toThrow();
  });
  it('specToUrl turns deep-link specs into URLs', () => {
    expect(specToUrl('owner/repo')).toBe('owner/repo');
    expect(specToUrl('owner/repo@v1.2')).toBe('https://github.com/owner/repo/tree/v1.2');
    expect(specToUrl('owner/repo@main/examples/x')).toBe('https://github.com/owner/repo/tree/main/examples/x');
    expect(specToUrl('owner/repo/sub/dir')).toBe('https://github.com/owner/repo/tree/HEAD/sub/dir');
    expect(specToUrl('https://github.com/a/b')).toBe('https://github.com/a/b');
    expect(parseGithubUrl(specToUrl('owner/repo@v1.2')).repo.ref).toBe('v1.2');
  });
});

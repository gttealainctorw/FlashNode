import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoEn, repoEs } from '../../i18n/repo';
import { REPO_EXAMPLES } from '../../lib/repo';

const root = join(__dirname, '..', '..');
const files = [
  join(root, 'panels', 'Project.svelte'),
  join(root, 'state', 'project.svelte.ts'),
  ...readdirSync(__dirname)
    .filter((f) => /\.(svelte|ts)$/.test(f) && !f.endsWith('.test.ts'))
    .map((f) => join(__dirname, f)),
];

describe('Project panel strings', () => {
  const used = new Set<string>();
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/['"`](project\.[a-z0-9_.-]+)['"`]/gi)) used.add(m[1]!);
  }

  it('every literal key exists in Spanish and English', () => {
    expect(used.size).toBeGreaterThan(50);
    for (const key of used) {
      expect(key in repoEn, key).toBe(true);
      expect(key in repoEs, key).toBe(true);
    }
  });

  it('both languages have the same keys and no empty text', () => {
    expect(Object.keys(repoEs).sort()).toEqual(Object.keys(repoEn).sort());
    for (const [k, v] of Object.entries(repoEs)) expect(v.trim().length, k).toBeGreaterThan(0);
  });

  it('dynamic key families are complete', () => {
    const kinds = ['release-binaries', 'esp-web-tools-manifest', 'flasher-args', 'micropython', 'circuitpython', 'arduino', 'platformio', 'esp-idf', 'unknown'];
    for (const k of kinds) expect(`project.kind.${k}` in repoEn, k).toBe(true);
    for (const e of REPO_EXAMPLES) {
      expect(`project.example.${e.id}` in repoEn, e.id).toBe(true);
      expect(`project.example.${e.id}.desc` in repoEn, e.id).toBe(true);
    }
    const codes = ['bad_url', 'not_github', 'not_found', 'rate_limited', 'bad_token', 'too_large', 'network', 'http', 'bad_response', 'zip_invalid', 'zip_limits', 'proxy_blocked', 'hash_mismatch', 'aborted', 'rate_anon', 'rate_auth', 'unknown'];
    for (const c of codes) expect(`project.err.${c}` in repoEn, c).toBe(true);
    for (const r of ['chip_in_name', 'generic_name', 'merged_name', 'full_flash_size', 'stable_release', 'newest_release']) expect(`project.reason.${r}` in repoEn, r).toBe(true);
    for (const r of ['needs_bootloader', 'role_unclear', 'prerelease', 'no_chip_in_name']) expect(`project.reasonwarn.${r}` in repoEn, r).toBe(true);
    for (const h of ['verified', 'computed', 'mismatch']) expect(`project.hash.${h}` in repoEn, h).toBe(true);
    for (const w of ['platformio', 'esp-idf', 'arduino']) expect(`project.compile.desktop.${w}` in repoEn, w).toBe(true);
  });

  it('placeholders match between languages', () => {
    const ph = (s: string): string => (s.match(/\{\w+\}/g) ?? []).sort().join(',');
    for (const k of Object.keys(repoEn) as (keyof typeof repoEn)[]) expect(ph(repoEs[k]), k).toBe(ph(repoEn[k]));
  });
});

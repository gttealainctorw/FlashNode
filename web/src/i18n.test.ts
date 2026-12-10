import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { detectLang, en, es, translate } from './i18n';
import { ISSUE_CODES } from './lib/image';

const placeholders = (s: string): string[] => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return sources(p);
    return /\.ts$/.test(f) && !/\.test\.ts$/.test(f) ? [p] : [];
  });
}

describe('i18n completeness', () => {
  it('has the same keys in Spanish and English', () => {
    expect(Object.keys(es).sort()).toEqual(Object.keys(en).sort());
  });

  it('has no empty strings and the same placeholders in both languages', () => {
    for (const key of Object.keys(en) as (keyof typeof en)[]) {
      expect(en[key].trim(), `en ${key}`).not.toBe('');
      expect(es[key].trim(), `es ${key}`).not.toBe('');
      expect(placeholders(es[key]), key).toEqual(placeholders(en[key]));
    }
  });

  it('defines every key referenced statically from the source with t("...")', () => {
    const known = new Set(Object.keys(en));
    const used = new Set<string>();
    for (const file of sources(join(__dirname))) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/\bt\(\s*'([^']+)'/g)) used.add(m[1]!);
      for (const m of text.matchAll(/\bkey:\s*'([a-z][\w.]*)'/g)) used.add(m[1]!);
    }
    expect(used.size).toBeGreaterThan(50);
    const missing = [...used].filter((k) => !known.has(k));
    expect(missing).toEqual([]);
  });

  it('defines the dynamically built key families', () => {
    const families: Record<string, string[]> = {
      issue: [...ISSUE_CODES],
      kind: ['merged', 'bootloader', 'app', 'partition-table', 'data'],
      'flash.phase': ['idle', 'connect', 'erase', 'write', 'reset'],
      'monitor.status': ['closed', 'opening', 'open'],
      step: ['connect', 'firmware', 'flash', 'monitor'],
      'custom.role': ['merged', 'bootloader', 'partition-table', 'app'],
      'catalog.fail': ['fetch', 'not_ready', 'size', 'pin', 'sha256'],
      error: ['cancelled', 'busy', 'lost', 'sync', 'unknown', 'connect'],
    };
    const underscored: Record<string, string[]> = {
      'row.offset': ['empty', 'format', 'range'].map((x) => '_' + x),
      'notice.flasher': ['json', 'shape', 'no_flash_files', 'too_many', 'big', 'loaded', 'rejected_offset', 'rejected_path', 'rejected_type'].map((x) => '_' + x),
    };
    for (const [prefix, names] of Object.entries(underscored)) {
      for (const n of names) {
        expect(en, prefix + n).toHaveProperty([prefix + n]);
        expect(es, prefix + n).toHaveProperty([prefix + n]);
      }
    }
    for (const [prefix, names] of Object.entries(families)) {
      for (const n of names) {
        const key = `${prefix}.${n}`;
        expect(en, key).toHaveProperty([key]);
        expect(es, key).toHaveProperty([key]);
      }
    }
  });
});

describe('language selection and interpolation', () => {
  it('defaults to Spanish for es* browsers and English otherwise', () => {
    expect(detectLang('es-MX', null)).toBe('es');
    expect(detectLang('ES', null)).toBe('es');
    expect(detectLang('en-US', null)).toBe('en');
    expect(detectLang('fr', null)).toBe('en');
    expect(detectLang(undefined, null)).toBe('en');
  });
  it('lets a saved preference win', () => {
    expect(detectLang('es-ES', 'en')).toBe('en');
    expect(detectLang('en-US', 'es')).toBe('es');
    expect(detectLang('en-US', 'klingon')).toBe('en');
  });
  it('interpolates parameters and falls back to the key', () => {
    expect(translate('en', 'custom.remove_named', { name: 'a.bin' })).toBe('Remove a.bin');
    expect(translate('es', 'custom.remove_named', { name: 'a.bin' })).toBe('Quitar a.bin');
    expect(translate('en', 'no.such.key')).toBe('no.such.key');
    expect(translate('en', 'error.busy')).toContain('Details:');
  });
});

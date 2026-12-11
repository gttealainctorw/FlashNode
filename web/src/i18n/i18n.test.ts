import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ISSUE_CODES } from '../lib/image';
import { detectLang, en, es, translate } from './index';
import { aiEn, aiEs } from './ai';
import { fleetEn, fleetEs } from './fleet';
import { mpyEn, mpyEs } from './mpy';
import { en as coreEn, es as coreEs } from './core';

const placeholders = (s: string): string[] => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === 'three' || f === 'node_modules' ? [] : sources(p);
    return /\.(ts|svelte)$/.test(f) && !/\.test\.ts$/.test(f) ? [p] : [];
  });
}

describe('i18n completeness', () => {
  it('has the same keys in Spanish and English', () => {
    expect(Object.keys(es).sort()).toEqual(Object.keys(en).sort());
  });

  it('keeps one dictionary per area and merges them without collisions', () => {
    const parts = [coreEn, mpyEn, aiEn, fleetEn].map((d) => Object.keys(d));
    expect(new Set(parts.flat()).size).toBe(parts.flat().length);
    for (const [e, s] of [[coreEn, coreEs], [mpyEn, mpyEs], [aiEn, aiEs], [fleetEn, fleetEs]] as const) {
      expect(Object.keys(s).sort()).toEqual(Object.keys(e).sort());
    }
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
    for (const file of sources(join(__dirname, '..'))) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/\bt\(\s*'([a-z]+\.[\w.]+)'/g)) used.add(m[1]!);
      // Problem keys and panel registry keys always contain a dot (`error.busy`, `tab.flash`).
      for (const m of text.matchAll(/\b(?:key|labelKey):\s*'([a-z]+\.[\w.]+)'/g)) used.add(m[1]!);
    }
    expect(used.size).toBeGreaterThan(50);
    const missing = [...used].filter((k) => !known.has(k));
    expect(missing).toEqual([]);
  });

  it('defines the dynamically built key families', () => {
    const families: Record<string, string[]> = {
      issue: [...ISSUE_CODES],
      kind: ['merged', 'bootloader', 'app', 'partition-table', 'data'],
      'flash.step': ['connect', 'backup', 'erase', 'write', 'verify', 'reset'],
      'monitor.status': ['closed', 'opening', 'open'],
      'stage.phase': ['idle', 'connecting', 'detected', 'flashing', 'verifying', 'done', 'error'],
      tab: ['flash', 'project', 'files', 'monitor', 'test', 'classroom', 'history', 'settings'],
      owner: ['flash', 'detect', 'monitor', 'repl', 'backup', 'task', 'serial'],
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
  it('defaults to Spanish; English only for en* browsers', () => {
    expect(detectLang('es-MX', null)).toBe('es');
    expect(detectLang('ES', null)).toBe('es');
    expect(detectLang('en-US', null)).toBe('en');
    expect(detectLang('fr', null)).toBe('es');
    expect(detectLang(undefined, null)).toBe('es');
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
    expect(translate('es', 'stage.callout.flash', { mb: 8 })).toBe('Flash 8 MB');
  });
});

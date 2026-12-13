import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrast } from './contrast';

const css = readFileSync(join(__dirname, 'tokens.css'), 'utf8');

/** Reads `--name: #hex` pairs from the block whose selector contains `selector`. */
function tokens(selector: string): Record<string, string> {
  const start = css.indexOf(selector);
  expect(start, `selector ${selector}`).toBeGreaterThanOrEqual(0);
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('\n}', start));
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) out[m[1]!] = m[2]!;
  return out;
}

const dark = { ...tokens(':root,\n:root[data-theme=\'dark\']') };
const light = { ...tokens(":root[data-theme='light']") };

const SURFACES = ['bg', 'surface-sunken', 'surface-1', 'surface-2'] as const;
const STATUS = ['ok', 'err', 'info', 'warn'] as const;

describe.each([
  ['dark graphite', dark],
  ['light technical sheet', light],
])('%s theme meets WCAG AA', (_name, t) => {
  it('spec colours are present', () => {
    expect(Object.keys(t).length).toBeGreaterThan(15);
  });
  it.each(SURFACES)('body text on %s has >= 4.5:1', (s) => {
    expect(contrast(t['text']!, t[s]!)).toBeGreaterThanOrEqual(4.5);
  });
  it.each(SURFACES)('secondary text on %s has >= 4.5:1', (s) => {
    expect(contrast(t['text-2']!, t[s]!)).toBeGreaterThanOrEqual(4.5);
  });
  it.each(SURFACES)('accent text on %s has >= 4.5:1', (s) => {
    expect(contrast(t['accent-text']!, t[s]!)).toBeGreaterThanOrEqual(4.5);
  });
  it.each(SURFACES)('status colours used as text on %s have >= 4.5:1', (s) => {
    for (const c of STATUS) expect(contrast(t[c]!, t[s]!), `${c} on ${s}`).toBeGreaterThanOrEqual(4.5);
  });
  it('primary button label on the accent fill has >= 4.5:1 (also on hover)', () => {
    expect(contrast(t['on-accent']!, t['accent-strong']!)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t['on-accent']!, t['accent-hover']!)).toBeGreaterThanOrEqual(4.5);
  });
  it('text on a solid status fill has >= 4.5:1', () => {
    for (const c of STATUS) expect(contrast(t['on-status']!, t[c]!), c).toBeGreaterThanOrEqual(4.5);
  });
  it('focus ring (accent) and control borders have >= 3:1 against the surfaces (WCAG 1.4.11)', () => {
    for (const s of SURFACES) {
      expect(contrast(t['accent']!, t[s]!), `accent on ${s}`).toBeGreaterThanOrEqual(3);
      expect(contrast(t['control-border']!, t[s]!), `control border on ${s}`).toBeGreaterThanOrEqual(3);
    }
  });
  it('keeps the decorative border distinguishable from the background', () => {
    expect(contrast(t['border']!, t['bg']!)).toBeGreaterThan(1.1);
  });
});

describe('spec palette (PCB solder mask)', () => {
  it('uses the specified dark values', () => {
    expect(dark['bg']).toBe('#1d2227');
    expect(dark['surface-1']).toBe('#272d34');
    expect(dark['surface-2']).toBe('#313841');
    expect(dark['border']).toBe('#3f4750');
    expect(dark['text']).toBe('#f3f5f6');
    expect(dark['accent']).toBe('#ff6a2a');
    expect(dark['ok']).toBe('#dcbb72');
  });
  it('uses the specified light paper, ink and accent', () => {
    expect(light['bg']).toBe('#e8e7e3');
    expect(light['text']).toBe('#141414');
    expect(light['accent-strong']).toBe('#ff5a1f');
  });
  it('never uses a traffic-light green for "correct"', () => {
    for (const t of [dark, light]) {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(t['ok']!.slice(i, i + 2), 16)) as [number, number, number];
      expect(g > r && g > b).toBe(false);
    }
  });
});

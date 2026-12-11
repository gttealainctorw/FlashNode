import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BADGE_PALETTES, badgeLink, badgeSnippets, badgeSvg } from './badge';
import { parseIncomingLink } from './share';

const publicFile = (name: string): string => readFileSync(new URL(`../../../public/${name}`, import.meta.url), 'utf8');

describe('badgeSvg', () => {
  it('is 20 px high, accessible and uses the palette', () => {
    for (const theme of ['dark', 'light'] as const) {
      const svg = badgeSvg({ theme });
      expect(svg).toContain('height="20"');
      expect(svg).toContain('role="img"');
      expect(svg).toContain('<title>Flashear con FlashNode</title>');
      expect(svg).toContain(BADGE_PALETTES[theme].iconBg);
      expect(svg).toContain(BADGE_PALETTES[theme].text);
      expect(svg).not.toMatch(/<script|<image|href=|url\(http/);
    }
    expect(badgeSvg({ theme: 'dark' })).toContain('#FFB020');
    expect(badgeSvg({ theme: 'dark' })).toContain('#0B0D10');
    expect(badgeSvg({ theme: 'dark' })).toContain('#171C22');
    expect(badgeSvg({ theme: 'light' })).toContain('#D9480F');
    expect(badgeSvg({ theme: 'light' })).toContain('#F4F1EA');
    expect(badgeSvg({ theme: 'light' })).toContain('#14171A');
  });

  it('supports English and escapes custom labels', () => {
    expect(badgeSvg({ lang: 'en' })).toContain('Flash with FlashNode');
    const svg = badgeSvg({ label: '<b>"x"</b> & y' });
    expect(svg).not.toContain('<b>');
    expect(svg).toContain('&lt;b&gt;&quot;x&quot;&lt;/b&gt; &amp; y');
    expect(badgeSvg({ label: '   ' })).toContain('Flashear con FlashNode');
  });

  it('width matches the text length attribute', () => {
    const svg = badgeSvg();
    const width = Number(/<svg[^>]*width="(\d+)"/.exec(svg)![1]);
    const textLen = Number(/textLength="(\d+)"/.exec(svg)![1]);
    expect(width).toBe(22 + 12 + textLen);
  });

  it('public/badge.svg and badge-light.svg are the generator output', () => {
    expect(publicFile('badge.svg')).toBe(badgeSvg({ theme: 'dark' }));
    expect(publicFile('badge-light.svg')).toBe(badgeSvg({ theme: 'light' }));
  });
});

describe('badgeSnippets', () => {
  it('builds Markdown, HTML and reStructuredText for a repo', () => {
    const s = badgeSnippets({ repo: 'user/proyecto' })!;
    expect(s.link).toBe('https://flashnode.pages.dev/?repo=user/proyecto');
    expect(s.markdown).toBe('[![Flashear con FlashNode](https://flashnode.pages.dev/badge.svg)](https://flashnode.pages.dev/?repo=user/proyecto)');
    expect(s.html).toBe('<a href="https://flashnode.pages.dev/?repo=user/proyecto"><img src="https://flashnode.pages.dev/badge.svg" alt="Flashear con FlashNode" height="20"></a>');
    expect(s.rst).toBe('.. image:: https://flashnode.pages.dev/badge.svg\n   :target: https://flashnode.pages.dev/?repo=user/proyecto\n   :alt: Flashear con FlashNode\n   :height: 20px');
    expect(s.htmlThemed).toContain('prefers-color-scheme: dark');
    expect(s.htmlThemed).toContain('badge-light.svg');
    expect(s.imageUrlLight).toBe('https://flashnode.pages.dev/badge-light.svg');
  });

  it('links parse back to the same target', () => {
    const s = badgeSnippets({ repo: { owner: 'a', repo: 'b', ref: 'dev', path: 'firmware/esp32' } })!;
    expect(parseIncomingLink(s.link)).toEqual({ kind: 'repo', spec: { owner: 'a', repo: 'b', ref: 'dev', path: 'firmware/esp32' } });
    const r = badgeSnippets({ recipeUrl: 'https://example.com/aula.flashnode.json' })!;
    expect(parseIncomingLink(r.link)).toEqual({ kind: 'recipe-url', url: 'https://example.com/aula.flashnode.json' });
    const d = badgeSnippets({ demo: 'esp32s3' })!;
    expect(parseIncomingLink(d.link)).toEqual({ kind: 'demo', chip: 'ESP32-S3' });
  });

  it('uses a configurable base URL, with or without a trailing slash or path', () => {
    for (const base of ['https://flash.example.org', 'https://flash.example.org/']) {
      expect(badgeSnippets({ repo: 'a/b' }, { base })!.markdown).toBe('[![Flashear con FlashNode](https://flash.example.org/badge.svg)](https://flash.example.org/?repo=a/b)');
    }
    expect(badgeSnippets({ repo: 'a/b' }, { base: 'https://example.org/tools' })!.imageUrl).toBe('https://example.org/tools/badge.svg');
    expect(badgeSnippets({ repo: 'a/b' }, { base: 'javascript:alert(1)' })!.imageUrl).toBe('https://flashnode.pages.dev/badge.svg'); // invalid base -> default
  });

  it('supports English alt text and custom alt', () => {
    expect(badgeSnippets({ repo: 'a/b' }, { lang: 'en' })!.markdown).toContain('![Flash with FlashNode]');
    expect(badgeSnippets({ repo: 'a/b' }, { alt: 'Probar' })!.html).toContain('alt="Probar"');
  });

  it('escapes hostile alt text in every format', () => {
    const s = badgeSnippets({ repo: 'a/b' }, { alt: '"><script>alert(1)</script>] [x](y)\n' })!;
    expect(s.html).not.toContain('<script');
    expect(s.htmlThemed).not.toContain('<script');
    expect(s.markdown).toContain('\\]');
    expect(s.markdown).toContain('\\[');
    expect(s.markdown).not.toContain('\n');
    expect(s.rst).not.toMatch(/alt:.*\n.*<script\n/);
  });

  it('percent-encodes parentheses and spaces so Markdown links cannot break', () => {
    const s = badgeSnippets({ repo: { owner: 'a', repo: 'b', path: 'dir (1)/x y' } })!;
    expect(s.markdown).not.toMatch(/\(1\)/);
    expect(s.markdown).toContain('%28');
    expect(s.markdown).toContain('%29');
    expect(s.markdown).not.toContain(' x');
    const r = badgeSnippets({ recipeUrl: 'https://example.com/a(1).json' })!;
    expect(r.markdown).toContain('%28');
  });

  it('returns undefined for invalid targets', () => {
    for (const bad of [{ repo: '' }, { repo: 'nope' }, { repo: 'a/b/c' }, { repo: '../x' }, { recipeUrl: 'http://example.com/r.json' }, { recipeUrl: 'javascript:1' }, { demo: 'zzz' }] as const) {
      expect(badgeSnippets(bad), JSON.stringify(bad)).toBeUndefined();
      expect(badgeLink(bad)).toBeUndefined();
    }
  });
});

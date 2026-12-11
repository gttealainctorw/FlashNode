import { deflateSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { SOURCES } from '../catalog';
import { canonicalJson, validateRecipe, type Recipe } from './recipe';
import {
  base64UrlToBytes,
  buildDemoLink,
  buildRecipeUrlLink,
  buildRepoLink,
  bytesToBase64Url,
  decodeRecipeLink,
  decodeRecipePayload,
  DEFAULT_BASE_URL,
  encodeRecipeLink,
  encodeRecipePayload,
  normalizeBase,
  parseIncomingLink,
  parseRepoSpec,
  resolveChipName,
} from './share';


function recipe(over: Record<string, unknown> = {}): Recipe {
  const r = validateRecipe({
    schema: 'flashnode.recipe/1',
    name: 'Taller ñandú — 2026',
    firmware: { catalog: SOURCES[0]!.id },
    wifi: 'ask',
    chips: ['ESP32', 'ESP32-S3'],
    ...over,
  });
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return r.recipe;
}

describe('base64url', () => {
  it('round-trips arbitrary bytes', () => {
    for (const len of [0, 1, 2, 3, 4, 5, 255, 1000]) {
      const bytes = new Uint8Array(len).map((_, i) => (i * 37 + 11) & 0xff);
      const text = bytesToBase64Url(bytes);
      expect(text).toMatch(/^[A-Za-z0-9_-]*$/);
      expect(base64UrlToBytes(text)).toEqual(bytes);
    }
  });
  it('rejects bad alphabets and impossible lengths', () => {
    for (const bad of ['a', 'abcde', 'ab+/', 'ab==', 'ab cd', 'ñ', '%41%41']) expect(base64UrlToBytes(bad), bad).toBeUndefined();
  });
});

describe('normalizeBase', () => {
  it('keeps origin and path, drops query and fragment', () => {
    expect(normalizeBase('https://example.org/app?x=1#y')).toBe('https://example.org/app/');
    expect(normalizeBase('https://example.org')).toBe('https://example.org/');
    expect(normalizeBase(undefined)).toBe(`${DEFAULT_BASE_URL}/`);
    expect(normalizeBase('http://localhost:5173/')).toBe('http://localhost:5173/');
  });
  it('rejects non-http bases', () => {
    for (const bad of ['javascript:alert(1)', 'ftp://x.y', 'nope', '', 'https://u:p@example.org/']) expect(normalizeBase(bad), bad).toBeUndefined();
  });
});

describe('inline recipe links', () => {
  it('round-trips a recipe through the link', async () => {
    const original = recipe({ description: 'Línea 1\nLínea 2', author: 'Profa' });
    const enc = encodeRecipeLink(original);
    expect(enc.ok).toBe(true);
    if (!enc.ok) return;
    expect(enc.link.startsWith(`${DEFAULT_BASE_URL}/#/r/`)).toBe(true);
    const parsed = parseIncomingLink(enc.link);
    expect(parsed.kind).toBe('recipe-inline');
    if (parsed.kind === 'recipe-inline') {
      expect(parsed.result.ok).toBe(true);
      if (parsed.result.ok) expect(canonicalJson(parsed.result.recipe)).toBe(canonicalJson(original));
    }
  });

  it('works from window.location-like objects and with a custom base', () => {
    const enc = encodeRecipeLink(recipe(), { base: 'https://example.org/flash' });
    if (!enc.ok) throw new Error('should fit');
    expect(enc.link.startsWith('https://example.org/flash/#/r/')).toBe(true);
    const parsed = parseIncomingLink({ search: '', hash: enc.fragment });
    expect(parsed.kind).toBe('recipe-inline');
  });

  it('falls back to "too_long" beyond the limit', () => {
    // incompressible-ish notes
    let seed = 7;
    const rnd = (): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    let notes = '';
    for (let i = 0; i < 1800; i++) notes += String.fromCharCode(33 + Math.floor(rnd() * 90));
    const big = recipe({ notes });
    const enc = encodeRecipeLink(big);
    expect(enc.ok).toBe(false);
    if (!enc.ok) {
      expect(enc.reason).toBe('too_long');
      expect(enc.length).toBeGreaterThan(enc.max);
    }
    expect(encodeRecipeLink(big, { maxLength: 100_000 }).ok).toBe(true);
  });

  it('compresses: the link is shorter than the plain base64 of the JSON', () => {
    const r = recipe({ description: 'abc '.repeat(100) });
    const plain = bytesToBase64Url(new TextEncoder().encode(canonicalJson(r)));
    expect(encodeRecipePayload(r).length).toBeLessThan(plain.length);
  });

  it('decodes payloads with or without the prefix', () => {
    const payload = encodeRecipePayload(recipe());
    expect(decodeRecipeLink(payload).ok).toBe(true);
    expect(decodeRecipeLink(`#/r/${payload}`).ok).toBe(true);
  });
});

describe('malformed inline links never throw', () => {
  const cases: [string, string][] = [
    ['empty payload', '#/r/'],
    ['not base64', '#/r/!!!'],
    ['bad length', '#/r/abcde'],
    ['valid base64, not deflate', '#/r/aGVsbG8gd29ybGQ'],
    ['too long', '#/r/' + 'A'.repeat(13_000)],
    ['percent encoded', '#/r/%00%01%02'],
    ['unicode', '#/r/ñandú'],
  ];
  for (const [name, hash] of cases) {
    it(name, () => {
      const parsed = parseIncomingLink({ hash });
      expect(parsed.kind).toBe('recipe-inline');
      if (parsed.kind === 'recipe-inline') expect(parsed.result.ok).toBe(false);
    });
  }

  it('deflate of non-JSON text is reported as a validation failure', () => {
    const payload = bytesToBase64Url(deflateSync(new TextEncoder().encode('hello'), { level: 9 }));
    const r = decodeRecipeLink(payload);
    expect(r.ok).toBe(false);
  });

  it('deflate of valid JSON that is not a recipe is rejected by the validator', () => {
    const payload = bytesToBase64Url(deflateSync(new TextEncoder().encode('{"a":1}'), { level: 9 }));
    expect(decodeRecipeLink(payload).ok).toBe(false);
  });

  it('refuses a decompression bomb', () => {
    const bomb = deflateSync(new Uint8Array(5_000_000).fill(0x20), { level: 9 });
    expect(bomb.length).toBeLessThan(12_000);
    const r = decodeRecipePayload(bytesToBase64Url(bomb));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('too_large');
  });

  it('rejects invalid UTF-8', () => {
    const payload = bytesToBase64Url(deflateSync(new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]), { level: 9 }));
    const r = decodeRecipePayload(payload);
    expect(!r.ok && r.reason).toBe('bad_utf8');
  });

  it('fuzz: random hashes, queries and strings', () => {
    let seed = 99;
    const rnd = (): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const alphabet = 'abcXYZ019-_=+/%#?&:. \u0000ñ€\ud800';
    for (let i = 0; i < 500; i++) {
      const len = Math.floor(rnd() * 60);
      let s = '';
      for (let j = 0; j < len; j++) s += alphabet[Math.floor(rnd() * alphabet.length)];
      expect(() => parseIncomingLink(s)).not.toThrow();
      expect(() => parseIncomingLink({ hash: '#/r/' + s })).not.toThrow();
      expect(() => parseIncomingLink({ search: '?repo=' + s + '&recipe=' + s + '&demo=' + s })).not.toThrow();
    }
  });
});

describe('?recipe=', () => {
  it('accepts https URLs', () => {
    const parsed = parseIncomingLink('https://flashnode.pages.dev/?recipe=' + encodeURIComponent('https://example.com/r.flashnode.json'));
    expect(parsed).toEqual({ kind: 'recipe-url', url: 'https://example.com/r.flashnode.json' });
  });
  it('rejects anything but https', () => {
    for (const url of ['http://example.com/r.json', 'javascript:alert(1)', 'data:text/plain,x', 'https://localhost/r.json', 'https://user@example.com/r', '']) {
      const parsed = parseIncomingLink({ search: '?recipe=' + encodeURIComponent(url) });
      expect(parsed.kind, url).toBe('invalid');
    }
  });
  it('builds a link that parses back', () => {
    const link = buildRecipeUrlLink('https://example.com/a b.json'.replace(' ', '%20'), 'https://x.example.org');
    expect(link).toBe('https://x.example.org/?recipe=https%3A%2F%2Fexample.com%2Fa%2520b.json');
    expect(parseIncomingLink(link!)).toEqual({ kind: 'recipe-url', url: 'https://example.com/a%20b.json' });
    expect(buildRecipeUrlLink('http://example.com/a')).toBeUndefined();
  });
});

describe('?repo=', () => {
  it('parses owner/name with optional ref and path', () => {
    expect(parseIncomingLink({ search: '?repo=micropython/micropython' })).toEqual({ kind: 'repo', spec: { owner: 'micropython', repo: 'micropython' } });
    expect(parseIncomingLink({ search: '?repo=a/b&ref=v1.0&path=examples%2Fblink/' })).toEqual({
      kind: 'repo',
      spec: { owner: 'a', repo: 'b', ref: 'v1.0', path: 'examples/blink' },
    });
  });
  it('rejects malformed specs', () => {
    for (const q of ['?repo=', '?repo=a', '?repo=a/b/c', '?repo=/b', '?repo=a/', '?repo=a/..', '?repo=-a/b', '?repo=a/b&ref=../x', '?repo=a/b&path=../x', '?repo=a/b&path=a//b', '?repo=a b/c', '?repo=a/b%00']) {
      expect(parseIncomingLink({ search: q }).kind, q).toBe('invalid');
    }
  });
  it('builds links that parse back', () => {
    const spec = { owner: 'user', repo: 'proj.x', ref: 'feature/x', path: 'sub dir/app' };
    const link = buildRepoLink(spec, 'https://flashnode.pages.dev');
    expect(link).toBe('https://flashnode.pages.dev/?repo=user/proj.x&ref=feature/x&path=sub%20dir/app');
    const parsed = parseIncomingLink(link!);
    expect(parsed).toEqual({ kind: 'repo', spec });
    expect(buildRepoLink({ owner: '..', repo: 'x' })).toBeUndefined();
    expect(parseRepoSpec('a/b')).toEqual({ owner: 'a', repo: 'b' });
  });
});

describe('?demo= and chip names', () => {
  it('normalises chip spellings', () => {
    expect(resolveChipName('esp32s3')).toBe('ESP32-S3');
    expect(resolveChipName('ESP32-S3')).toBe('ESP32-S3');
    expect(resolveChipName('s3')).toBe('ESP32-S3');
    expect(resolveChipName('c3')).toBe('ESP32-C3');
    expect(resolveChipName('ESP32')).toBe('ESP32');
    expect(resolveChipName('esp8266')).toBe('ESP8266');
    for (const bad of ['', 'foo', 'esp99', 'x'.repeat(40), '<script>']) expect(resolveChipName(bad), bad).toBeUndefined();
  });
  it('parses and builds', () => {
    expect(parseIncomingLink({ search: '?demo=esp32c6' })).toEqual({ kind: 'demo', chip: 'ESP32-C6' });
    expect(parseIncomingLink({ search: '?demo=nope' }).kind).toBe('invalid');
    expect(buildDemoLink('s3')).toBe(`${DEFAULT_BASE_URL}/?demo=ESP32-S3`);
    expect(buildDemoLink('zzz')).toBeUndefined();
  });
});

describe('precedence and empties', () => {
  it('returns none without parameters', () => {
    expect(parseIncomingLink('')).toEqual({ kind: 'none' });
    expect(parseIncomingLink('https://flashnode.pages.dev/')).toEqual({ kind: 'none' });
    expect(parseIncomingLink({})).toEqual({ kind: 'none' });
    expect(parseIncomingLink('#/grabar')).toEqual({ kind: 'none' });
    expect(parseIncomingLink({ search: '?other=1' })).toEqual({ kind: 'none' });
  });
  it('inline fragment wins over query parameters, recipe over repo over demo', () => {
    const enc = encodeRecipeLink(recipe());
    if (!enc.ok) throw new Error('fits');
    expect(parseIncomingLink({ search: '?repo=a/b', hash: enc.fragment }).kind).toBe('recipe-inline');
    expect(parseIncomingLink({ search: '?demo=esp32&repo=a/b' }).kind).toBe('repo');
    expect(parseIncomingLink({ search: '?demo=esp32&repo=a/b&recipe=https%3A%2F%2Fexample.com%2Fr' }).kind).toBe('recipe-url');
  });
  it('accepts URL objects', () => {
    expect(parseIncomingLink(new URL('https://flashnode.pages.dev/?demo=esp32'))).toEqual({ kind: 'demo', chip: 'ESP32' });
  });
});

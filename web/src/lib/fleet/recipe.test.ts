import { describe, expect, it } from 'vitest';
import { SOURCES } from '../catalog';
import {
  buildTrustSummary,
  canonicalJson,
  checkDevicePath,
  checkHttpsUrl,
  emptyRecipe,
  githubAssetUrl,
  MAX_RECIPE_BYTES,
  parseRecipeText,
  recipeAllowsChip,
  recipeFingerprint,
  serializeRecipe,
  shortFingerprint,
  validateRecipe,
  type Recipe,
  type RecipeIssue,
} from './recipe';

const H = (c: string): string => c.repeat(64);
const catalogId = SOURCES[0]!.id;

const base = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  schema: 'flashnode.recipe/1',
  name: 'Aula 1',
  firmware: { url: 'https://example.com/fw.bin', sha256: H('a') },
  ...over,
});

function issues(input: unknown): RecipeIssue[] {
  const r = validateRecipe(input);
  if (r.ok) throw new Error('expected failure');
  return [...r.issues];
}
const codeAt = (list: RecipeIssue[], path: string): string | undefined => list.find((i) => i.path === path)?.code;

describe('validateRecipe: accepted shapes', () => {
  it('accepts a catalog firmware', () => {
    const r = validateRecipe(base({ firmware: { catalog: catalogId } }));
    expect(r.ok).toBe(true);
  });

  it('accepts url, github and parts firmware', () => {
    expect(validateRecipe(base()).ok).toBe(true);
    expect(validateRecipe(base({ firmware: { github: { owner: 'espressif', repo: 'esp-idf', tag: 'v5.2.1', asset: 'fw.bin' }, sha256: H('b') } })).ok).toBe(true);
    const r = validateRecipe(
      base({ firmware: { parts: [{ offset: '0x10000', url: 'https://a.example.org/app.bin', sha256: H('c') }, { offset: 0x1000, url: 'https://a.example.org/boot.bin', sha256: H('D') }] } }),
    );
    expect(r.ok).toBe(true);
    if (r.ok && 'parts' in r.recipe.firmware) {
      expect(r.recipe.firmware.parts.map((p) => p.offset)).toEqual([0x1000, 0x10000]); // sorted
      expect(r.recipe.firmware.parts[0]!.sha256).toBe(H('d')); // lower-cased
    }
  });

  it('normalises text, drops defaults and sorts files and chips', () => {
    const r = validateRecipe(
      base({
        name: '  Curso  ',
        erase: false,
        wifi: 'none',
        test: { enabled: false },
        chips: ['ESP32-S3', 'ESP32'],
        files: [
          { devicePath: '/lib/b.py', url: 'https://example.com/b.py', sha256: H('1') },
          { devicePath: '/lib/a.py', url: 'https://example.com/a.py', sha256: H('2') },
        ],
      }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.recipe.name).toBe('Curso');
    expect(r.recipe).not.toHaveProperty('erase');
    expect(r.recipe).not.toHaveProperty('wifi');
    expect(r.recipe).not.toHaveProperty('test');
    expect(r.recipe.chips).toEqual(['ESP32', 'ESP32-S3']);
    expect(r.recipe.files?.map((f) => f.devicePath)).toEqual(['/lib/a.py', '/lib/b.py']);
  });

  it('accepts the optional sections', () => {
    const r = validateRecipe(
      base({ description: 'Línea 1\nLínea 2', author: 'Profe', erase: true, wifi: 'ask', test: { enabled: true, i2c: { sda: 21, scl: 22 }, led: 2 }, notes: 'Nota' }),
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.recipe.erase).toBe(true);
      expect(r.recipe.wifi).toBe('ask');
      expect(r.recipe.test).toEqual({ enabled: true, i2c: { sda: 21, scl: 22 }, led: 2 });
    }
  });
});

describe('validateRecipe: rejections with paths', () => {
  it('rejects non-objects and wrong schema', () => {
    for (const bad of [null, 1, 'x', [], undefined, true]) expect(validateRecipe(bad).ok).toBe(false);
    expect(codeAt(issues({ ...base(), schema: 'flashnode.recipe/2' }), 'schema')).toBe('schema');
    expect(codeAt(issues({ name: 'x', firmware: { url: 'https://example.com/a', sha256: H('a') } }), 'schema')).toBe('required');
  });

  it('rejects unknown fields at every level', () => {
    expect(codeAt(issues(base({ extra: 1 })), 'extra')).toBe('unknown_field');
    expect(codeAt(issues(base({ firmware: { url: 'https://example.com/a', sha256: H('a'), cmd: 'x' } })), 'firmware.cmd')).toBe('unknown_field');
    expect(codeAt(issues(base({ test: { enabled: true, shell: 1 } })), 'test.shell')).toBe('unknown_field');
    expect(codeAt(issues(base({ files: [{ devicePath: '/a.py', url: 'https://example.com/a', sha256: H('a'), mode: 1 }] })), 'files[0].mode')).toBe('unknown_field');
  });

  it('rejects "__proto__" style keys as unknown fields', () => {
    const evil = JSON.parse('{"schema":"flashnode.recipe/1","name":"x","firmware":{"catalog":"' + catalogId + '"},"__proto__":{"polluted":true}}') as unknown;
    expect(codeAt(issues(evil), '__proto__')).toBe('unknown_field');
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('requires exactly one firmware source', () => {
    expect(codeAt(issues(base({ firmware: {} })), 'firmware')).toBe('one_of');
    expect(codeAt(issues(base({ firmware: { catalog: catalogId, url: 'https://example.com/a', sha256: H('a') } })), 'firmware')).toBe('one_of');
    expect(codeAt(issues(base({ firmware: undefined })), 'firmware')).toBe('required');
  });

  it('requires SHA-256 for remote bytes and rejects it for catalog', () => {
    expect(codeAt(issues(base({ firmware: { url: 'https://example.com/a' } })), 'firmware.sha256')).toBe('required');
    expect(codeAt(issues(base({ firmware: { url: 'https://example.com/a', sha256: 'abc' } })), 'firmware.sha256')).toBe('bad_sha256');
    expect(codeAt(issues(base({ firmware: { url: 'https://example.com/a', sha256: 'g'.repeat(64) } })), 'firmware.sha256')).toBe('bad_sha256');
    expect(codeAt(issues(base({ firmware: { catalog: catalogId, sha256: H('a') } })), 'firmware.sha256')).toBe('not_allowed');
    expect(codeAt(issues(base({ files: [{ devicePath: '/a.py', url: 'https://example.com/a' }] })), 'files[0].sha256')).toBe('required');
  });

  it('rejects unknown catalog ids unless the check is disabled', () => {
    expect(codeAt(issues(base({ firmware: { catalog: 'nope-1.0' } })), 'firmware.catalog')).toBe('unknown_catalog');
    expect(validateRecipe(base({ firmware: { catalog: 'nope-1.0' } }), { catalogIds: null }).ok).toBe(true);
    expect(codeAt(issues(base({ firmware: { catalog: '../x' } })), 'firmware.catalog')).toBe('bad_value');
  });

  it('flags a catalog image that cannot run on the allowed chips', () => {
    const src = SOURCES.find((s) => s.chip === 'ESP32')!;
    expect(codeAt(issues(base({ firmware: { catalog: src.id }, chips: ['ESP32-S3'] })), 'firmware.catalog')).toBe('catalog_chip_conflict');
  });

  it('rejects offsets that are unaligned, out of range or malformed', () => {
    const mk = (offset: unknown) => base({ firmware: { parts: [{ offset, url: 'https://example.com/a', sha256: H('a') }] } });
    expect(codeAt(issues(mk(0x1001)), 'firmware.parts[0].offset')).toBe('offset_unaligned');
    expect(codeAt(issues(mk('0x1800')), 'firmware.parts[0].offset')).toBe('offset_unaligned');
    expect(codeAt(issues(mk(0x1000000)), 'firmware.parts[0].offset')).toBe('offset_range');
    expect(codeAt(issues(mk('zz')), 'firmware.parts[0].offset')).toBe('bad_offset');
    expect(codeAt(issues(mk(-4096)), 'firmware.parts[0].offset')).toBe('bad_offset');
    expect(codeAt(issues(mk(1.5)), 'firmware.parts[0].offset')).toBe('bad_offset');
    expect(codeAt(issues(mk(undefined)), 'firmware.parts[0].offset')).toBe('required');
    expect(validateRecipe(mk(0xfff000)).ok).toBe(true);
  });

  it('rejects empty, oversized and duplicate parts', () => {
    expect(codeAt(issues(base({ firmware: { parts: [] } })), 'firmware.parts')).toBe('too_short');
    const part = { offset: 0, url: 'https://example.com/a', sha256: H('a') };
    expect(codeAt(issues(base({ firmware: { parts: [part, part] } })), 'firmware.parts')).toBe('duplicate');
    const many = Array.from({ length: 17 }, (_, i) => ({ ...part, offset: i * 0x1000 }));
    expect(codeAt(issues(base({ firmware: { parts: many } })), 'firmware.parts')).toBe('too_many');
  });

  it('rejects bad chips', () => {
    expect(codeAt(issues(base({ chips: ['ESP99'] })), 'chips[0]')).toBe('unknown_chip');
    expect(codeAt(issues(base({ chips: [] })), 'chips')).toBe('too_short');
    expect(codeAt(issues(base({ chips: ['ESP32', 'ESP32'] })), 'chips[1]')).toBe('duplicate');
    expect(codeAt(issues(base({ chips: 'ESP32' })), 'chips')).toBe('type');
  });

  it('rejects bad scalar types and enums', () => {
    expect(codeAt(issues(base({ erase: 'yes' })), 'erase')).toBe('type');
    expect(codeAt(issues(base({ wifi: 'maybe' })), 'wifi')).toBe('bad_enum');
    expect(codeAt(issues(base({ name: 5 })), 'name')).toBe('type');
    expect(codeAt(issues(base({ name: '   ' })), 'name')).toBe('too_short');
    expect(codeAt(issues(base({ name: 'x'.repeat(81) })), 'name')).toBe('too_long');
    expect(codeAt(issues(base({ notes: 'x'.repeat(2001) })), 'notes')).toBe('too_long');
  });

  it('rejects control and bidi characters in text', () => {
    expect(codeAt(issues(base({ name: 'a‮b' })), 'name')).toBe('bad_text');
    expect(codeAt(issues(base({ name: 'a\nb' })), 'name')).toBe('bad_text');
    expect(codeAt(issues(base({ name: 'a\u0000b' })), 'name')).toBe('bad_text');
    expect(codeAt(issues(base({ description: 'a\u0007b' })), 'description')).toBe('bad_text');
    expect(validateRecipe(base({ description: 'a\nb\tc' })).ok).toBe(true);
  });

  it('validates the test block', () => {
    expect(codeAt(issues(base({ test: {} })), 'test.enabled')).toBe('required');
    expect(codeAt(issues(base({ test: { enabled: true, i2c: { sda: 4, scl: 4 } } })), 'test.i2c')).toBe('bad_value');
    expect(codeAt(issues(base({ test: { enabled: true, i2c: { sda: 4 } } })), 'test.i2c.scl')).toBe('required');
    expect(codeAt(issues(base({ test: { enabled: true, led: 99 } })), 'test.led')).toBe('bad_value');
    expect(codeAt(issues(base({ test: { enabled: true, led: 1.5 } })), 'test.led')).toBe('bad_value');
  });

  it('reports several problems at once', () => {
    const list = issues({ schema: 'x', name: '', firmware: { url: 'http://a.b/c' }, wifi: 3, extra: 1 });
    expect(list.length).toBeGreaterThanOrEqual(5);
  });

  it('validates github asset coordinates', () => {
    const gh = (g: Record<string, unknown>) => base({ firmware: { github: g, sha256: H('a') } });
    const ok = { owner: 'a-b', repo: 'r.x_y', tag: 'v1.0/rc', asset: 'fw 1.bin' };
    expect(validateRecipe(gh(ok)).ok).toBe(true);
    expect(codeAt(issues(gh({ ...ok, owner: '-bad' })), 'firmware.github.owner')).toBe('bad_value');
    expect(codeAt(issues(gh({ ...ok, repo: '..' })), 'firmware.github.repo')).toBe('bad_value');
    expect(codeAt(issues(gh({ ...ok, tag: '../x' })), 'firmware.github.tag')).toBe('bad_value');
    expect(codeAt(issues(gh({ ...ok, asset: 'a/b.bin' })), 'firmware.github.asset')).toBe('bad_value');
    expect(codeAt(issues(gh({ owner: 'a' })), 'firmware.github.repo')).toBe('required');
  });
});

describe('checkHttpsUrl', () => {
  it('accepts normal https URLs', () => {
    const r = checkHttpsUrl('https://Example.com/a%20b.bin?x=1#f');
    expect(r.ok && r.host).toBe('example.com');
  });
  it('rejects everything else', () => {
    const bad: Record<string, string> = {
      'http://example.com/a': 'not_https',
      'ftp://example.com/a': 'not_https',
      'javascript:alert(1)': 'not_https',
      'data:text/plain,hi': 'not_https',
      'https://user:pw@example.com/a': 'bad_host',
      'https://example.com:8443/a': 'bad_host',
      'https://localhost/a': 'bad_host',
      'https://foo.localhost/a': 'bad_host',
      'https://printer.local/a': 'bad_host',
      'https://10.0.0.1/a': 'bad_host',
      'https://0x7f.1/a': 'bad_host',
      'https://[::1]/a': 'bad_host',
      'https://intranet/a': 'bad_host',
      'https:///nohost': 'bad_host',
      'not a url': 'bad_url',
      'https://exa mple.com/': 'bad_url',
      '': 'bad_url',
    };
    for (const [url, code] of Object.entries(bad)) {
      const r = checkHttpsUrl(url);
      expect(r.ok, url).toBe(false);
      if (!r.ok) expect(r.code, url).toBe(code);
    }
    expect(checkHttpsUrl('https://example.com/' + 'a'.repeat(3000))).toEqual({ ok: false, code: 'too_long' });
  });
});

describe('checkDevicePath', () => {
  it('accepts clean absolute POSIX paths', () => {
    for (const p of ['/main.py', '/lib/urequests.py', '/a/b/c.txt', '/My File.py']) expect(checkDevicePath(p).ok, p).toBe(true);
  });
  it('rejects traversal, relative, empty and odd paths', () => {
    for (const p of ['main.py', '/', '', '/a/../b', '/..', '/a/./b', '//a', '/a//b', '/a/', '\\a', '/a\\b', '/a\u0000b', '/ a', '/a /b', '/' + 'x'.repeat(101), '/é.py', '/a:b']) {
      expect(checkDevicePath(p).ok, JSON.stringify(p)).toBe(false);
    }
    expect(checkDevicePath('/' + Array.from({ length: 13 }, () => 'a').join('/')).ok).toBe(false);
  });
  it('is enforced through validateRecipe', () => {
    expect(codeAt(issues(base({ files: [{ devicePath: '/../etc', url: 'https://example.com/a', sha256: H('a') }] })), 'files[0].devicePath')).toBe('bad_path');
    const dup = { devicePath: '/a.py', url: 'https://example.com/a', sha256: H('a') };
    expect(codeAt(issues(base({ files: [dup, dup] })), 'files[1].devicePath')).toBe('duplicate');
  });
});

describe('parseRecipeText', () => {
  it('parses JSON, tolerates a BOM, rejects garbage', () => {
    const text = JSON.stringify(base());
    expect(parseRecipeText(text).ok).toBe(true);
    expect(parseRecipeText('﻿' + text).ok).toBe(true);
    for (const bad of ['', '{', 'null', '[]', '123', '{"a":1}', 'undefined']) expect(parseRecipeText(bad).ok, bad).toBe(false);
    const r = parseRecipeText('{nope');
    expect(!r.ok && r.issues[0]?.code).toBe('json');
  });
  it('enforces the size limit', () => {
    const r = parseRecipeText(JSON.stringify(base({ notes: 'x'.repeat(MAX_RECIPE_BYTES) })));
    expect(!r.ok && r.issues[0]?.code).toBe('too_large');
  });
  it('counts bytes, not characters', () => {
    const r = parseRecipeText('€'.repeat(MAX_RECIPE_BYTES / 3 + 10));
    expect(!r.ok && r.issues[0]?.code).toBe('too_large');
  });
});

describe('canonical form and fingerprint', () => {
  const recipe = (over: Record<string, unknown> = {}): Recipe => {
    const r = validateRecipe(base(over));
    if (!r.ok) throw new Error('bad fixture');
    return r.recipe;
  };

  it('is independent of key order, defaults and part order', () => {
    const a = parseRecipeText('{"schema":"flashnode.recipe/1","name":"x","firmware":{"parts":[{"offset":"0x10000","url":"https://a.example.com/a","sha256":"' + H('a') + '"},{"offset":4096,"url":"https://a.example.com/b","sha256":"' + H('b') + '"}]},"erase":false}');
    const b = parseRecipeText('{"erase":false,"firmware":{"parts":[{"sha256":"' + H('b') + '","url":"https://a.example.com/b","offset":"0x1000"},{"url":"https://a.example.com/a","offset":65536,"sha256":"' + H('A') + '"}]},"name":"x","schema":"flashnode.recipe/1"}');
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) expect(canonicalJson(a.recipe)).toBe(canonicalJson(b.recipe));
  });

  it('is compact, sorted and stable', () => {
    expect(canonicalJson(recipe({ firmware: { catalog: catalogId } }))).toBe(
      `{"firmware":{"catalog":"${catalogId}"},"name":"Aula 1","schema":"flashnode.recipe/1"}`,
    );
  });

  it('fingerprint is a 64-hex SHA-256 that changes with content', async () => {
    const f1 = await recipeFingerprint(recipe());
    const f2 = await recipeFingerprint(recipe({ name: 'Aula 2' }));
    expect(f1).toMatch(/^[0-9a-f]{64}$/);
    expect(f1).not.toBe(f2);
    expect(await recipeFingerprint(recipe())).toBe(f1);
    expect(shortFingerprint(f1)).toMatch(/^[0-9a-f]{4} [0-9a-f]{4} [0-9a-f]{4} [0-9a-f]{4}$/);
  });

  it('serialises to readable text that parses back to the same recipe', async () => {
    const r = recipe({
      firmware: { parts: [{ offset: 0x1000, url: 'https://a.example.com/b', sha256: H('b') }] },
      files: [{ devicePath: '/main.py', url: 'https://a.example.com/m.py', sha256: H('c') }],
      wifi: 'ask',
      erase: true,
      chips: ['ESP32'],
      test: { enabled: true, led: 2 },
      description: 'd',
    });
    const text = serializeRecipe(r);
    expect(text).toContain('"offset": "0x1000"');
    const back = parseRecipeText(text);
    expect(back.ok).toBe(true);
    if (back.ok) expect(await recipeFingerprint(back.recipe)).toBe(await recipeFingerprint(r));
  });

  it('emptyRecipe is a valid starting point once named', () => {
    const e = { ...emptyRecipe(), name: 'Nueva' };
    expect(validateRecipe(e).ok).toBe(true);
  });
});

describe('githubAssetUrl', () => {
  it('builds a release download URL with encoded segments', () => {
    expect(githubAssetUrl({ owner: 'o', repo: 'r', tag: 'v1/rc 1'.replace(' ', ''), asset: 'my fw.bin' })).toBe('https://github.com/o/r/releases/download/v1/rc1/my%20fw.bin');
  });
});

describe('buildTrustSummary', () => {
  const parse = (over: Record<string, unknown>): Recipe => {
    const r = validateRecipe(base(over));
    if (!r.ok) throw new Error(JSON.stringify(r.issues));
    return r.recipe;
  };
  const keys = (r: Recipe): string[] => buildTrustSummary(r).items.map((i) => i.key);

  it('a catalog-only recipe is low risk and contacts no host', () => {
    const s = buildTrustSummary(parse({ firmware: { catalog: catalogId } }));
    expect(s.risk).toBe('low');
    expect(s.hosts).toEqual([]);
    expect(s.items.map((i) => i.key)).toContain('fleet.trust.fw.catalog');
    expect(s.items.map((i) => i.key)).toContain('fleet.trust.noErase');
  });

  it('lists hosts, hashes and risk for remote firmware', () => {
    const s = buildTrustSummary(parse({}));
    expect(s.risk).toBe('medium');
    expect(s.hosts).toEqual(['example.com']);
    const fw = s.items.find((i) => i.key === 'fleet.trust.fw.url')!;
    expect(fw.params['sha256']).toBe(H('a'));
    expect(fw.level).toBe('caution');
  });

  it('flags erase, boot scripts and Wi-Fi as high risk', () => {
    expect(buildTrustSummary(parse({ erase: true })).risk).toBe('high');
    expect(buildTrustSummary(parse({ wifi: 'ask' })).risk).toBe('high');
    const withBoot = parse({ files: [{ devicePath: '/boot.py', url: 'https://x.example.org/boot.py', sha256: H('a') }] });
    const s = buildTrustSummary(withBoot);
    expect(s.risk).toBe('high');
    expect(s.items.some((i) => i.key === 'fleet.trust.file.autorun' && i.level === 'danger')).toBe(true);
    expect(s.hosts).toEqual(['example.com', 'x.example.org']);
  });

  it('a plain uploaded file is a caution, not autorun', () => {
    const s = buildTrustSummary(parse({ files: [{ devicePath: '/lib/x.py', url: 'https://example.com/x.py', sha256: H('a') }] }));
    expect(s.items.some((i) => i.key === 'fleet.trust.file')).toBe(true);
    expect(s.risk).toBe('medium');
  });

  it('describes parts, github, test and chips', () => {
    const parts = parse({ firmware: { parts: [{ offset: 0, url: 'https://a.example.org/a', sha256: H('a') }, { offset: 0x10000, url: 'https://b.example.org/b', sha256: H('b') }] } });
    expect(keys(parts).filter((k) => k === 'fleet.trust.fw.part')).toHaveLength(2);
    const gh = parse({ firmware: { github: { owner: 'o', repo: 'r', tag: 't', asset: 'a.bin' }, sha256: H('a') }, chips: ['ESP32-C3'], test: { enabled: true, i2c: { sda: 1, scl: 2 } } });
    const k = keys(gh);
    expect(k).toContain('fleet.trust.fw.github');
    expect(k).toContain('fleet.trust.chips');
    expect(k).toContain('fleet.trust.test');
    expect(buildTrustSummary(gh).hosts).toEqual(['github.com']);
    expect(keys(parse({}))).toContain('fleet.trust.chips.any');
  });

  it('all params are primitives', () => {
    const s = buildTrustSummary(parse({ erase: true, wifi: 'ask', notes: 'n', files: [{ devicePath: '/main.py', url: 'https://example.com/m.py', sha256: H('a') }] }));
    for (const item of s.items) for (const v of Object.values(item.params)) expect(['string', 'number']).toContain(typeof v);
  });
});

describe('recipeAllowsChip', () => {
  it('allows anything without a chip list and filters with one', () => {
    const open = validateRecipe(base());
    const closed = validateRecipe(base({ chips: ['ESP32-S3'] }));
    if (!open.ok || !closed.ok) throw new Error('fixture');
    expect(recipeAllowsChip(open.recipe, 'ESP32')).toBe(true);
    expect(recipeAllowsChip(open.recipe, undefined)).toBe(true);
    expect(recipeAllowsChip(closed.recipe, 'ESP32-S3')).toBe(true);
    expect(recipeAllowsChip(closed.recipe, 'ESP32')).toBe(false);
    expect(recipeAllowsChip(closed.recipe, undefined)).toBe(false);
  });
});

describe('fuzz-ish inputs never throw', () => {
  it('survives random structures', () => {
    const samples: unknown[] = [
      { schema: 'flashnode.recipe/1', name: 'x', firmware: { parts: [null] } },
      { schema: 'flashnode.recipe/1', name: 'x', firmware: { parts: 'x' } },
      { schema: 'flashnode.recipe/1', name: 'x', firmware: [] },
      { schema: 'flashnode.recipe/1', name: 'x', firmware: { catalog: 5 } },
      { schema: 'flashnode.recipe/1', name: 'x', firmware: { github: 'a/b', sha256: H('a') } },
      { schema: 'flashnode.recipe/1', name: 'x', firmware: { catalog: catalogId }, files: [1, null, 'x', []] },
      { schema: 'flashnode.recipe/1', name: 'x', firmware: { catalog: catalogId }, chips: [1, null] },
      { schema: 'flashnode.recipe/1', name: 'x', firmware: { catalog: catalogId }, test: 'yes' },
      Object.create(null),
    ];
    for (const s of samples) expect(() => validateRecipe(s)).not.toThrow();
    let seed = 12345;
    const rnd = (): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let i = 0; i < 300; i++) {
      const len = Math.floor(rnd() * 80);
      let text = '';
      for (let j = 0; j < len; j++) text += String.fromCharCode(Math.floor(rnd() * 128));
      expect(() => parseRecipeText(text)).not.toThrow();
    }
  });
});

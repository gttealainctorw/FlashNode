import { describe, expect, it } from 'vitest';
import { balancedEnd, extractJson, stripFences, stripThinking } from './json';
import { PROVIDERS, connectHosts, getProvider, isLocalUrl, resolveModel } from './providers';
import { S, assertValid, formatIssues, schemaInstruction, toAnthropicSchema, validate } from './schema';
import { SseParser, readSse } from './sse';
import { SchemaError } from './errors';

describe('schema validator', () => {
  const schema = S.obj({
    name: S.str({ maxLength: 5 }),
    kind: S.str({ enum: ['a', 'b'] }),
    n: S.int({ minimum: 0, maximum: 10 }),
    flag: S.bool(),
    tags: S.arr(S.str(), { maxItems: 2 }),
    nested: S.obj({ x: S.num() }),
  }, ['name', 'kind', 'n']);

  it('accepts a valid value, optional properties may be missing', () => {
    expect(validate(schema, { name: 'abc', kind: 'a', n: 3 }).ok).toBe(true);
    expect(validate(schema, { name: 'abc', kind: 'a', n: 3, tags: ['x'], nested: { x: 1.5 }, flag: false }).ok).toBe(true);
  });

  it('reports precise paths for every problem', () => {
    const r = validate(schema, { name: 'toolong', kind: 'z', n: 1.5, tags: ['a', 'b', 'c'], nested: { x: 'no' }, extra: 1 });
    const paths = r.issues.map((i) => i.path).sort();
    expect(paths).toEqual(['$.extra', '$.kind', '$.n', '$.name', '$.nested.x', '$.tags'].sort());
  });

  it('flags missing required, wrong root type, arrays vs objects, NaN and unknown keys', () => {
    expect(validate(schema, {}).issues.map((i) => i.path)).toEqual(['$.name', '$.kind', '$.n']);
    expect(validate(schema, [])).toMatchObject({ ok: false });
    expect(validate(schema, null).ok).toBe(false);
    expect(validate(S.num(), Number.NaN).ok).toBe(false);
    expect(validate(S.arr(S.int()), [1, 2, 'x']).issues[0]?.path).toBe('$[2]');
  });

  it('treats __proto__ keys from JSON.parse as unexpected', () => {
    const v = JSON.parse('{"name":"a","kind":"a","n":1,"__proto__":{"x":1}}');
    expect(validate(schema, v).ok).toBe(false);
  });

  it('assertValid throws SchemaError carrying the issues', () => {
    try {
      assertValid(schema, { name: 1 });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(SchemaError);
      expect((e as SchemaError).issues.length).toBeGreaterThan(0);
    }
    expect(formatIssues([{ path: '$.a', message: 'bad' }])).toBe('$.a: bad');
  });

  it('strips constraints for Anthropic structured outputs but keeps enums and additionalProperties:false', () => {
    const out = toAnthropicSchema(schema) as { properties: Record<string, Record<string, unknown>>; additionalProperties: boolean };
    expect(out.additionalProperties).toBe(false);
    expect(out.properties.name).toEqual({ type: 'string' });
    expect(out.properties.kind).toEqual({ type: 'string', enum: ['a', 'b'] });
    expect(out.properties.n).toEqual({ type: 'integer' });
    expect(JSON.stringify(out)).not.toMatch(/maxLength|maxItems|minimum|maximum/);
  });

  it('builds a JSON contract for providers without native schemas', () => {
    expect(schemaInstruction(S.obj({ a: S.str() }), 'es')).toContain('JSON');
  });
});

describe('JSON extraction', () => {
  it('parses plain, fenced, prefixed and suffixed JSON', () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Sure! Here it is:\n{"a":{"b":[1,2]}}\nHope it helps {not json}')).toEqual({ a: { b: [1, 2] } });
  });
  it('skips brace noise before the real object and respects braces inside strings', () => {
    expect(extractJson('use {name} here then {"s":"} not the end {","t":1}')).toEqual({ s: '} not the end {', t: 1 });
  });
  it('repairs trailing commas', () => {
    expect(extractJson('{"a":[1,2,],}')).toEqual({ a: [1, 2] });
  });
  it('removes <think> blocks, also unterminated ones', () => {
    expect(extractJson('<think>{"fake":1}</think>{"real":2}')).toEqual({ real: 2 });
    expect(stripThinking('hello <think>reasoning')).toBe('hello ');
  });
  it('returns undefined when there is no object; arrays only on request', () => {
    expect(extractJson('no json at all')).toBeUndefined();
    expect(extractJson('{"a":')).toBeUndefined();
    expect(extractJson('[1,2]')).toBeUndefined();
    expect(extractJson('[1,2]', { allowArray: true })).toEqual([1, 2]);
  });
  it('helpers', () => {
    expect(stripFences('x ```\nabc\n``` y')).toBe('abc');
    expect(balancedEnd('{"a":"}"}x', 0)).toBe(9);
    expect(balancedEnd('{"a":[}', 0)).toBe(-1);
  });
});

describe('SSE parser', () => {
  const feed = (chunks: string[]): string[] => {
    const p = new SseParser();
    const out: string[] = [];
    for (const c of chunks) for (const e of p.push(c)) out.push(e.data);
    for (const e of p.flush()) out.push(e.data);
    return out;
  };

  it('handles events split at arbitrary points', () => {
    const text = 'data: {"a":1}\n\ndata: {"b":2}\n\ndata: [DONE]\n\n';
    for (let cut = 1; cut < text.length; cut += 3) expect(feed([text.slice(0, cut), text.slice(cut)])).toEqual(['{"a":1}', '{"b":2}', '[DONE]']);
    expect(feed([...text])).toEqual(['{"a":1}', '{"b":2}', '[DONE]']);
  });
  it('supports CRLF (also split between chunks), CR-only, comments/keep-alives and multi-line data', () => {
    expect(feed(['data: x\r\n\r\ndata: y\r', '\n\r\n'])).toEqual(['x', 'y']);
    expect(feed([': keep-alive\n\n', 'data: z\n\n', ':ping\n'])).toEqual(['z']);
    expect(feed(['data: line1\ndata: line2\n\n'])).toEqual(['line1\nline2']);
    expect(feed(['data: cr\r\r'])).toEqual(['cr']);
  });
  it('flushes a final event without trailing blank line and ignores `event:` only blocks', () => {
    expect(feed(['data: last'])).toEqual(['last']);
    expect(feed(['event: ping\n\n'])).toEqual([]);
  });
  it('decodes UTF-8 split across byte chunks', async () => {
    const bytes = new TextEncoder().encode('data: {"t":"ñandú 🔐"}\n\n');
    const res = new Response(
      new ReadableStream({
        start(c) {
          for (let i = 0; i < bytes.length; i += 2) c.enqueue(bytes.slice(i, i + 2));
          c.close();
        },
      }),
    );
    const got: string[] = [];
    for await (const e of readSse(res)) got.push(e.data);
    expect(JSON.parse(got[0]!)).toEqual({ t: 'ñandú 🔐' });
  });
  it('rejects with AbortError when aborted', async () => {
    const ac = new AbortController();
    const res = new Response(new ReadableStream({ start() { /* never ends */ } }));
    const it = readSse(res, ac.signal);
    const p = it.next();
    ac.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('provider catalog', () => {
  it('has unique ids, Z.ai first and recommended, free endpoint next', () => {
    expect(new Set(PROVIDERS.map((p) => p.id)).size).toBe(PROVIDERS.length);
    expect(PROVIDERS[0]!.id).toBe('zai');
    expect(PROVIDERS[0]!.recommended).toBe(true);
    expect(PROVIDERS.filter((p) => p.recommended)).toHaveLength(1);
    expect(PROVIDERS[1]!.id).toBe('free');
    expect(PROVIDERS.map((p) => p.id)).toEqual(['zai', 'free', 'siliconflow', 'alibaba', 'openrouter', 'gemini', 'groq', 'cerebras', 'mistral', 'deepseek', 'anthropic', 'ollama', 'lmstudio']);
  });
  it('encodes the CORS facts measured on 2026-12-10', () => {
    expect(getProvider('zai').cors).toBe('relay');
    for (const id of ['gemini', 'groq', 'openrouter', 'anthropic', 'deepseek', 'alibaba', 'siliconflow', 'mistral', 'cerebras'] as const) expect(getProvider(id).cors).toBe('direct');
    expect(getProvider('ollama').cors).toBe('local');
  });
  it('uses the documented base URLs', () => {
    expect(getProvider('zai').baseUrl).toBe('https://api.z.ai/api/paas/v4');
    expect(getProvider('siliconflow').baseUrl).toBe('https://api.siliconflow.com/v1');
    expect(getProvider('alibaba').baseUrl).toBe('https://dashscope-intl.aliyuncs.com/compatible-mode/v1');
    expect(getProvider('gemini').baseUrl).toMatch(/^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/openai\/?$/);
    expect(getProvider('deepseek').baseUrl).toBe('https://api.deepseek.com');
    expect(getProvider('ollama').baseUrl).toBe('http://localhost:11434/v1');
  });
  it('never guesses needsCard (unknown stays undefined) and flags unverified ids', () => {
    expect(getProvider('zai').needsCard).toBeUndefined();
    expect(getProvider('zai').models.every((m) => !m.verified)).toBe(true);
    expect(getProvider('anthropic').models.map((m) => m.id)).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']);
    expect(getProvider('anthropic').defaultModel).toBe('claude-opus-5-5');
  });
  it('every provider has bilingual privacy text, a default model in its list and a docs URL', () => {
    for (const p of PROVIDERS) {
      expect(p.privacy.es.length).toBeGreaterThan(10);
      expect(p.privacy.en.length).toBeGreaterThan(10);
      expect(p.models.some((m) => m.id === p.defaultModel)).toBe(true);
      expect(p.docsUrl).toMatch(/^https:\/\//);
      if (p.visionModel) expect(p.supportsVision).toBe(true);
    }
    expect(getProvider('gemini').privacy.es).toMatch(/mejorar/);
  });
  it('resolves models: explicit > vision fallback > default', () => {
    const z = getProvider('zai');
    expect(resolveModel(z, ' custom ', false)).toBe('custom');
    expect(resolveModel(z, undefined, false)).toBe('glm-4.7-flash');
    expect(resolveModel(z, undefined, true)).toBe('glm-4.6v-flash');
    expect(resolveModel(getProvider('anthropic'), undefined, true)).toBe('claude-opus-5-5');
  });
  it('only localhost counts as local', () => {
    expect(isLocalUrl('http://localhost:11434/v1')).toBe(true);
    expect(isLocalUrl('http://127.0.0.1:1234/v1')).toBe(true);
    expect(isLocalUrl('http://[::1]:8080')).toBe(true);
    expect(isLocalUrl('https://evil.example.com/v1')).toBe(false);
    expect(isLocalUrl('http://localhost.evil.com')).toBe(false);
    expect(isLocalUrl('ftp://localhost')).toBe(false);
    expect(isLocalUrl('not a url')).toBe(false);
  });
  it('connectHosts separates direct hosts (CSP) from relay-only hosts', () => {
    const h = connectHosts();
    expect(h.relay).toEqual(['https://api.z.ai']);
    expect(h.direct).toContain('https://api.anthropic.com');
    expect(h.direct).toContain('https://api.groq.com');
    expect(h.direct).not.toContain('https://api.z.ai');
    expect(h.direct.every((x) => x.startsWith('https://'))).toBe(true);
  });
});

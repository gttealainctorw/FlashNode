import { describe, expect, it, vi } from 'vitest';
import {
  classifyAiError,
  consumeQuota,
  FREE_DAILY_LIMIT,
  FREE_TEXT_MODEL,
  FREE_VISION_MODEL,
  handleFree,
  parseFreeRequest,
  type AiBinding,
  type FreeDeps,
} from './free';

const BASE = 'https://flashnode.pages.dev';
const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request(`${BASE}/api/ai/free`, {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { Origin: BASE, 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.7', ...headers },
  });
const chat = (extra: Record<string, unknown> = {}) => ({ messages: [{ role: 'user', content: 'hola' }], ...extra });

function memoryCache() {
  const store = new Map<string, string>();
  return {
    store,
    match: vi.fn(async (r: Request) => (store.has(r.url) ? new Response(store.get(r.url)!) : undefined)),
    put: vi.fn(async (r: Request, res: Response) => {
      store.set(r.url, await res.text());
    }),
  };
}
const okAi = () => ({ run: vi.fn(async () => ({ choices: [{ message: { content: 'respuesta' } }], usage: { total_tokens: 5 } })) });
const mk = (ai: AiBinding | undefined, cache?: ReturnType<typeof memoryCache>, now?: () => number): FreeDeps => ({ ai, cache, ...(now ? { now } : {}) });

describe('parseFreeRequest', () => {
  it('accepts a minimal chat and applies defaults and caps', () => {
    const r = parseFreeRequest(chat({ maxTokens: 99999 }));
    expect(r.ok && r.value.maxTokens).toBe(2048);
    const d = parseFreeRequest(chat());
    expect(d.ok && d.value.maxTokens).toBe(1024);
    expect(d.ok && d.value.stream).toBe(false);
  });
  it.each([
    [null],
    [[]],
    [{}],
    [{ messages: [] }],
    [{ messages: [{ role: 'tool', content: 'x' }] }],
    [{ messages: [{ role: 'user', content: 5 }] }],
    [{ messages: [{ role: 'assistant', content: 'x' }] }],
    [chat({ maxTokens: 0 })],
    [chat({ maxTokens: 1.5 })],
    [chat({ maxTokens: '10' })],
    [chat({ image: { mime: 'image/svg+xml', base64: 'AAAA' } })],
    [chat({ image: { mime: 'image/png', base64: 'not base64!' } })],
    [chat({ image: { mime: 'image/png', base64: '' } })],
    [chat({ image: 'x' })],
  ])('rejects invalid input %#', (input) => {
    expect(parseFreeRequest(input).ok).toBe(false);
  });
  it('limits text to 64 KB and images to 1.5 MB', () => {
    const big = parseFreeRequest({ messages: [{ role: 'user', content: 'a'.repeat(64 * 1024 + 1) }] });
    expect(!big.ok && big.code).toBe('input_too_large');
    const edge = parseFreeRequest({ messages: [{ role: 'user', content: 'a'.repeat(64 * 1024) }] });
    expect(edge.ok).toBe(true);
    const img = parseFreeRequest(chat({ image: { mime: 'image/png', base64: 'A'.repeat(2_100_000) } }));
    expect(!img.ok && img.code).toBe('image_too_large');
    const ok = parseFreeRequest(chat({ image: { mime: 'image/jpeg', base64: 'A'.repeat(1_000_000) } }));
    expect(ok.ok).toBe(true);
  });
  it('counts UTF-8 bytes, not characters', () => {
    const r = parseFreeRequest({ messages: [{ role: 'user', content: 'ñ'.repeat(33 * 1024) }] });
    expect(!r.ok && r.code).toBe('input_too_large');
  });
});

describe('quota', () => {
  const NOW = Date.UTC(2026, 11, 10, 15, 0, 0);
  it('allows up to the limit and then refuses, per IP and per day', async () => {
    const cache = memoryCache();
    for (let i = 0; i < FREE_DAILY_LIMIT; i++) {
      const q = await consumeQuota(cache, '1.1.1.1', NOW);
      expect(q.allowed).toBe(true);
      expect(q.remaining).toBe(FREE_DAILY_LIMIT - 1 - i);
    }
    expect((await consumeQuota(cache, '1.1.1.1', NOW)).allowed).toBe(false);
    expect((await consumeQuota(cache, '2.2.2.2', NOW)).allowed).toBe(true);
    expect((await consumeQuota(cache, '1.1.1.1', NOW + 24 * 3600 * 1000)).allowed).toBe(true);
  });
  it('never stores the raw IP and sets a TTL up to UTC midnight', async () => {
    const cache = memoryCache();
    await consumeQuota(cache, '203.0.113.9', NOW);
    const key = [...cache.store.keys()][0]!;
    expect(key).not.toContain('203.0.113.9');
    const putCall = cache.put.mock.calls[0]![1] as Response;
    expect(putCall.headers.get('Cache-Control')).toBe(`public, max-age=${9 * 3600}`);
  });
  it('fails open when the cache is missing or broken', async () => {
    expect((await consumeQuota(undefined, 'x', NOW)).allowed).toBe(true);
    const broken = { match: vi.fn().mockRejectedValue(new Error('x')), put: vi.fn().mockRejectedValue(new Error('x')) };
    expect((await consumeQuota(broken, 'x', NOW)).allowed).toBe(true);
  });
});

describe('classifyAiError', () => {
  it('maps the daily free allocation error to quota_exhausted', () => {
    expect(classifyAiError(new Error('4006: you have used up your daily free allocation of 10,000 neurons, please upgrade to Cloudflare\'s Workers Paid plan')).code).toBe('quota_exhausted');
    expect(classifyAiError(new Error('5007: No such model @cf/x')).code).toBe('model_unavailable');
    expect(classifyAiError(new Error('boom')).code).toBe('ai_error');
    expect(classifyAiError('weird').status).toBe(502);
  });
});

describe('POST /api/ai/free', () => {
  it('runs the text model with thinking off and returns JSON', async () => {
    const ai = okAi();
    const res = await handleFree(post(chat({ maxTokens: 300 })), mk(ai, memoryCache()));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { text: string; model: string; quota: { remaining: number } };
    expect(body.text).toBe('respuesta');
    expect(body.model).toBe(FREE_TEXT_MODEL);
    expect(body.quota.remaining).toBe(FREE_DAILY_LIMIT - 1);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(BASE);
    const [model, input] = ai.run.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(model).toBe(FREE_TEXT_MODEL);
    expect(input['max_completion_tokens']).toBe(300);
    expect(input['chat_template_kwargs']).toEqual({ enable_thinking: false });
    expect(input['stream']).toBeUndefined();
  });

  it('uses the vision model when an image is attached', async () => {
    const ai = okAi();
    await handleFree(post(chat({ image: { mime: 'image/png', base64: 'iVBORw0KGgo=' } })), mk(ai));
    const [model, input] = ai.run.mock.calls[0] as unknown as [string, { messages: { content: unknown }[] }];
    expect(model).toBe(FREE_VISION_MODEL);
    const content = input.messages[0]!.content as { type: string; image_url?: { url: string } }[];
    expect(content[0]).toEqual({ type: 'text', text: 'hola' });
    expect(content[1]!.image_url!.url).toBe('data:image/png;base64,iVBORw0KGgo=');
  });

  it('accepts the legacy { response } output shape', async () => {
    const res = await handleFree(post(chat()), mk({ run: async () => ({ response: 'viejo' }) }));
    expect(((await res.json()) as { text: string }).text).toBe('viejo');
  });

  it('passes the SSE stream through when stream=true', async () => {
    const sse = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"ho"}}]}\n\n'));
        c.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
        c.close();
      },
    });
    const ai = { run: vi.fn(async () => sse) };
    const res = await handleFree(post(chat({ stream: true })), mk(ai));
    expect(res.headers.get('Content-Type')).toContain('text/event-stream');
    expect(await res.text()).toBe('data: {"choices":[{"delta":{"content":"ho"}}]}\n\ndata: [DONE]\n\n');
    expect((ai.run.mock.calls[0] as unknown as [string, Record<string, unknown>])[1]['stream']).toBe(true);
  });

  it('returns rate_limited after the per-IP limit and does not call the model', async () => {
    const cache = memoryCache();
    const ai = okAi();
    const now = () => Date.UTC(2026, 11, 10, 12);
    for (let i = 0; i < FREE_DAILY_LIMIT; i++) expect((await handleFree(post(chat()), mk(ai, cache, now))).status).toBe(200);
    const res = await handleFree(post(chat()), mk(ai, cache, now));
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('rate_limited');
    expect(ai.run).toHaveBeenCalledTimes(FREE_DAILY_LIMIT);
  });

  it('maps the account allocation being used up to quota_exhausted (429)', async () => {
    const ai = { run: vi.fn().mockRejectedValue(new Error('4006: you have used up your daily free allocation of 10,000 neurons')) };
    const res = await handleFree(post(chat()), mk(ai));
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('quota_exhausted');
  });

  it('rejects wrong origin, wrong method, bad JSON, huge bodies and a missing binding', async () => {
    const ai = okAi();
    expect((await handleFree(post(chat(), { Origin: 'https://evil.com' }), mk(ai))).status).toBe(403);
    expect((await handleFree(new Request(`${BASE}/api/ai/free`, { headers: { Origin: BASE } }), mk(ai))).status).toBe(405);
    expect((await handleFree(post('{not json'), mk(ai))).status).toBe(400);
    expect((await handleFree(post(chat({ image: { mime: 'image/png', base64: 'A'.repeat(3_000_000) } })), mk(ai))).status).toBe(413);
    expect((await handleFree(post(chat()), mk(undefined))).status).toBe(503);
    expect(ai.run).not.toHaveBeenCalled();
  });

  it('answers preflight for allowed origins only', async () => {
    const ok = await handleFree(new Request(`${BASE}/api/ai/free`, { method: 'OPTIONS', headers: { Origin: 'http://localhost:4173' } }), mk(okAi()));
    expect(ok.status).toBe(204);
    const bad = await handleFree(new Request(`${BASE}/api/ai/free`, { method: 'OPTIONS', headers: { Origin: 'https://evil.com' } }), mk(okAi()));
    expect(bad.status).toBe(403);
  });
});

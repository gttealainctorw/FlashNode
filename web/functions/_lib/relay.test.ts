import { describe, expect, it, vi } from 'vitest';
import { handleRelay, RELAY_MAX_BODY } from './relay';

const BASE = 'https://flashnode.pages.dev';
const TARGET = 'https://api.z.ai/api/paas/v4/chat/completions';
const url = (t: string) => `${BASE}/api/ai/relay?target=${encodeURIComponent(t)}`;
const post = (t: string, body: BodyInit | null, headers: Record<string, string> = {}) =>
  new Request(url(t), { method: 'POST', body, headers: { Origin: BASE, 'Content-Type': 'application/json', ...headers } });

describe('POST /api/ai/relay', () => {
  it('forwards only Authorization, Content-Type and Accept, and streams the answer back', async () => {
    const f = vi.fn(async () => {
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new TextEncoder().encode('data: {"a":1}\n\n'));
          c.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
          c.close();
        },
      });
      return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream', 'Set-Cookie': 'x=1', 'X-Secret': 'no' } });
    });
    const res = await handleRelay(
      post(TARGET, '{"model":"glm"}', { Authorization: 'Bearer sk-secret', Accept: 'text/event-stream', Cookie: 'sid=1', 'X-Custom': 'hi', 'X-Forwarded-For': '1.2.3.4' }),
      { fetch: f as unknown as typeof fetch },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('text/event-stream');
    expect(res.headers.get('Set-Cookie')).toBeNull();
    expect(res.headers.get('X-Secret')).toBeNull();
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(BASE);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await res.text()).toBe('data: {"a":1}\n\ndata: [DONE]\n\n');

    const [calledUrl, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(calledUrl).toBe(TARGET);
    const sent = new Headers(init.headers);
    expect([...sent.keys()].sort()).toEqual(['accept', 'authorization', 'content-type']);
    expect(sent.get('authorization')).toBe('Bearer sk-secret');
    expect(init.redirect).toBe('manual');
    expect(new TextDecoder().decode(init.body as Uint8Array)).toBe('{"model":"glm"}');
  });

  it('never echoes the Authorization header or logs anything', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    const f = vi.fn(async () => new Response('{"error":"bad key"}', { status: 401, headers: { 'Content-Type': 'application/json' } }));
    const res = await handleRelay(post(TARGET, '{"secretprompt":1}', { Authorization: 'Bearer sk-secret' }), { fetch: f as unknown as typeof fetch });
    expect(res.status).toBe(401);
    expect(JSON.stringify([...res.headers.entries()])).not.toContain('sk-secret');
    expect(await res.text()).not.toContain('sk-secret');
    for (const s of spies) expect(s).not.toHaveBeenCalled();
    spies.forEach((s) => s.mockRestore());
  });

  it('rejects non-POST, foreign origins and a missing Origin', async () => {
    const f = vi.fn();
    const get = await handleRelay(new Request(url(TARGET), { method: 'GET', headers: { Origin: BASE } }), { fetch: f as unknown as typeof fetch });
    expect(get.status).toBe(405);
    for (const origin of ['https://evil.com', 'null', 'https://flashnode.pages.dev.evil.com']) {
      const res = await handleRelay(post(TARGET, '{}', { Origin: origin }), { fetch: f as unknown as typeof fetch });
      expect(res.status, origin).toBe(403);
      expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
    }
    const noOrigin = new Request(url(TARGET), { method: 'POST', body: '{}' });
    expect((await handleRelay(noOrigin, { fetch: f as unknown as typeof fetch })).status).toBe(403);
    expect(f).not.toHaveBeenCalled();
  });

  it('answers preflight only for allowed origins', async () => {
    const f = vi.fn();
    const ok = await handleRelay(new Request(url(TARGET), { method: 'OPTIONS', headers: { Origin: 'http://localhost:5173' } }), { fetch: f as unknown as typeof fetch });
    expect(ok.status).toBe(204);
    expect(ok.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');
    expect(ok.headers.get('Access-Control-Allow-Headers')).toContain('Authorization');
    const bad = await handleRelay(new Request(url(TARGET), { method: 'OPTIONS', headers: { Origin: 'https://evil.com' } }), { fetch: f as unknown as typeof fetch });
    expect(bad.status).toBe(403);
  });

  it.each([
    'https://evil.com/api/paas/v4/chat/completions',
    'https://api.z.ai@evil.com/api/paas/v4/chat/completions',
    'http://api.z.ai/api/paas/v4/chat/completions',
    'https://api.z.ai/api/paas/v4/../v3/x',
    'https://api.z.ai/admin',
    'https://api.openai.com/v1/chat/completions',
    'https://169.254.169.254/latest/meta-data',
  ])('rejects target %s', async (t) => {
    const f = vi.fn();
    const res = await handleRelay(post(t, '{}'), { fetch: f as unknown as typeof fetch });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('target_not_allowed');
    expect(f).not.toHaveBeenCalled();
  });

  it('requires exactly one target', async () => {
    const f = vi.fn();
    const none = await handleRelay(new Request(`${BASE}/api/ai/relay`, { method: 'POST', body: '{}', headers: { Origin: BASE } }), { fetch: f as unknown as typeof fetch });
    expect(none.status).toBe(400);
  });

  it('refuses bodies over 1 MB (declared and streamed)', async () => {
    const f = vi.fn();
    const big = new Uint8Array(RELAY_MAX_BODY + 1);
    const declared = await handleRelay(post(TARGET, big, { 'Content-Length': String(big.length) }), { fetch: f as unknown as typeof fetch });
    expect(declared.status).toBe(413);
    // No Content-Length: chunked stream.
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        c.enqueue(new Uint8Array(256 * 1024));
      },
    });
    const req = new Request(url(TARGET), { method: 'POST', body: stream, headers: { Origin: BASE }, duplex: 'half' } as RequestInit);
    const streamed = await handleRelay(req, { fetch: f as unknown as typeof fetch });
    expect(streamed.status).toBe(413);
    expect(f).not.toHaveBeenCalled();
  });

  it('does not follow upstream redirects and downgrades unknown content types', async () => {
    const redirect = await handleRelay(post(TARGET, '{}'), {
      fetch: (async () => new Response(null, { status: 302, headers: { Location: 'https://evil.com' } })) as unknown as typeof fetch,
    });
    expect(redirect.status).toBe(502);
    const html = await handleRelay(post(TARGET, '{}'), {
      fetch: (async () => new Response('<script>alert(1)</script>', { headers: { 'Content-Type': 'text/html' } })) as unknown as typeof fetch,
    });
    expect(html.headers.get('Content-Type')).toBe('application/octet-stream');
    const down = await handleRelay(post(TARGET, '{}'), { fetch: (async () => Promise.reject(new Error('x'))) as unknown as typeof fetch });
    expect(down.status).toBe(502);
  });

  it('passes rate-limit information through', async () => {
    const res = await handleRelay(post(TARGET, '{}'), {
      fetch: (async () => new Response('{}', { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '30' } })) as unknown as typeof fetch,
    });
    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBe('30');
  });
});

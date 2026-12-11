import { describe, expect, it, vi } from 'vitest';
import { handleProxy, PROXY_MAX_BYTES, type ProxyDeps } from './proxy';

const BASE = 'https://flashnode.pages.dev';
const ASSET = 'https://github.com/o/r/releases/download/v1/fw.bin';
const proxyUrl = (target: string) => `${BASE}/api/proxy?url=${encodeURIComponent(target)}`;

function req(target: string, init: RequestInit = {}) {
  return new Request(proxyUrl(target), init);
}
const bytes = (n: number, fill = 7) => new Uint8Array(n).fill(fill);

function memoryCache() {
  const store = new Map<string, Response>();
  return {
    store,
    match: vi.fn(async (r: Request) => store.get(r.url)?.clone()),
    put: vi.fn(async (r: Request, res: Response) => {
      // Consume the body like the real cache does.
      const buf = await res.arrayBuffer();
      store.set(r.url, new Response(buf, { status: res.status, headers: res.headers }));
    }),
  };
}

function deps(fetchImpl: (url: string, init?: RequestInit) => Promise<Response>, cache?: ReturnType<typeof memoryCache>): ProxyDeps {
  return { fetch: fetchImpl as typeof fetch, cache, waitUntil: () => undefined };
}

describe('GET /api/proxy', () => {
  it('streams an allowed asset as opaque bytes with safe headers', async () => {
    const f = vi.fn(async (_u: string, _i?: RequestInit) => new Response(bytes(100), { status: 200, headers: { 'Content-Type': 'text/html', 'Content-Length': '100', 'Set-Cookie': 'a=b; Path=/' } }));
    const res = await handleProxy(req(ASSET), deps(f));
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/octet-stream');
    expect(res.headers.get('Content-Disposition')).toBe('attachment');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Set-Cookie')).toBeNull();
    expect(res.headers.get('Content-Length')).toBe('100');
    expect((await res.arrayBuffer()).byteLength).toBe(100);
    // Upstream got no cookies / auth, only our fixed headers.
    const init = f.mock.calls[0]![1] as RequestInit;
    const sent = new Headers(init.headers);
    expect([...sent.keys()].sort()).toEqual(['accept', 'user-agent']);
    expect(init.redirect).toBe('manual');
    expect(init.method).toBe('GET');
  });

  it('does not forward the caller cookies or authorization', async () => {
    const f = vi.fn(async (_u: string, _i?: RequestInit) => new Response(bytes(4)));
    await handleProxy(req(ASSET, { headers: { Cookie: 'sid=1', Authorization: 'Bearer secret' } }), deps(f));
    const sent = new Headers((f.mock.calls[0]![1] as RequestInit).headers);
    expect(sent.get('cookie')).toBeNull();
    expect(sent.get('authorization')).toBeNull();
  });

  it('rejects methods other than GET (and handles preflight)', async () => {
    const f = vi.fn();
    for (const method of ['POST', 'PUT', 'DELETE', 'HEAD', 'PATCH']) {
      const res = await handleProxy(req(ASSET, { method }), deps(f));
      expect(res.status, method).toBe(405);
    }
    expect(f).not.toHaveBeenCalled();
    const pre = await handleProxy(req(ASSET, { method: 'OPTIONS', headers: { Origin: 'http://localhost:5173' } }), deps(f));
    expect(pre.status).toBe(204);
    expect(pre.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');
    expect(pre.headers.get('Access-Control-Allow-Methods')).toContain('GET');
    const evil = await handleProxy(req(ASSET, { method: 'OPTIONS', headers: { Origin: 'https://evil.com' } }), deps(f));
    expect(evil.status).toBe(403);
    expect(evil.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('checks origins: foreign origin refused, cross-site fetch metadata refused, allowed origins get ACAO', async () => {
    const f = vi.fn(async () => new Response(bytes(4)));
    const evil = await handleProxy(req(ASSET, { headers: { Origin: 'https://evil.com' } }), deps(f));
    expect(evil.status).toBe(403);
    expect(((await evil.json()) as { error: { code: string } }).error.code).toBe('origin_not_allowed');
    const cross = await handleProxy(req(ASSET, { headers: { 'Sec-Fetch-Site': 'cross-site' } }), deps(f));
    expect(cross.status).toBe(403);
    expect(f).not.toHaveBeenCalled();

    const same = await handleProxy(req(ASSET, { headers: { Origin: BASE } }), deps(f));
    expect(same.headers.get('Access-Control-Allow-Origin')).toBe(BASE);
    const preview = await handleProxy(req(ASSET, { headers: { Origin: 'https://pr-12.flashnode.pages.dev' } }), deps(f));
    expect(preview.headers.get('Access-Control-Allow-Origin')).toBe('https://pr-12.flashnode.pages.dev');
    const noOrigin = await handleProxy(req(ASSET, { headers: { 'Sec-Fetch-Site': 'same-origin' } }), deps(f));
    expect(noOrigin.status).toBe(200);
    expect(noOrigin.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('requires exactly one url parameter', async () => {
    const f = vi.fn();
    const none = await handleProxy(new Request(`${BASE}/api/proxy`), deps(f));
    expect(none.status).toBe(400);
    const two = await handleProxy(new Request(`${BASE}/api/proxy?url=${encodeURIComponent(ASSET)}&url=${encodeURIComponent(ASSET)}`), deps(f));
    expect(two.status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });

  it('refuses non-allowlisted URLs without calling upstream', async () => {
    const f = vi.fn();
    for (const bad of [
      'https://github.com@evil.com/o/r/releases/download/v1/a.bin',
      'http://github.com/o/r/releases/download/v1/a.bin',
      'https://evil.com/o/r/releases/download/v1/a.bin',
      'https://github.com/o/r/releases/download/v1/../../a',
      'https://10.0.0.1/a',
      'https://github.com:444/o/r/releases/download/v1/a.bin',
    ]) {
      const res = await handleProxy(req(bad), deps(f));
      expect(res.status, bad).toBe(403);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('url_not_allowed');
    }
    expect(f).not.toHaveBeenCalled();
  });

  it('follows allowed redirects (GitHub -> release-assets host) and re-checks every hop', async () => {
    const calls: string[] = [];
    const f = vi.fn(async (url: string) => {
      calls.push(url);
      if (url === ASSET) return new Response(null, { status: 302, headers: { Location: 'https://release-assets.githubusercontent.com/github-production-release-asset/1/2?sig=x' } });
      return new Response(bytes(10), { status: 200, headers: { 'Content-Length': '10' } });
    });
    const res = await handleProxy(req(ASSET), deps(f));
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(2);
    expect((await res.arrayBuffer()).byteLength).toBe(10);
  });

  it.each([
    'https://evil.com/steal',
    'http://objects.githubusercontent.com/x',
    'https://169.254.169.254/latest/meta-data/',
    'https://objects.githubusercontent.com@evil.com/x',
    'https://github.com/login',
    'file:///etc/passwd',
  ])('blocks a redirect to %s', async (location) => {
    const f = vi.fn(async () => new Response(null, { status: 302, headers: { Location: location } }));
    const res = await handleProxy(req(ASSET), deps(f));
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('redirect_blocked');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('resolves relative redirects and caps the number of hops', async () => {
    const f = vi.fn(async () => new Response(null, { status: 301, headers: { Location: '/o/r/releases/download/v1/fw.bin' } }));
    const res = await handleProxy(req(ASSET), deps(f));
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('too_many_redirects');
    expect(f.mock.calls.length).toBeLessThanOrEqual(6);
  });

  it('refuses oversized downloads by Content-Length', async () => {
    const f = vi.fn(async () => new Response(bytes(10), { headers: { 'Content-Length': String(PROXY_MAX_BYTES + 1) } }));
    const res = await handleProxy(req(ASSET), deps(f));
    expect(res.status).toBe(413);
  });

  it('aborts the stream when an undeclared body exceeds the limit', async () => {
    const chunk = bytes(1024 * 1024);
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        if (sent > 40) return c.close();
        sent++;
        c.enqueue(chunk);
      },
    });
    const f = vi.fn(async () => new Response(body, { status: 200 }));
    const res = await handleProxy(req(ASSET), deps(f));
    expect(res.status).toBe(200);
    await expect(res.arrayBuffer()).rejects.toThrow();
  });

  it('maps upstream failures to JSON errors', async () => {
    const nf = await handleProxy(req(ASSET), deps(async () => new Response('nope', { status: 404 })));
    expect(nf.status).toBe(404);
    expect(((await nf.json()) as { error: { code: string } }).error.code).toBe('upstream_not_found');
    const boom = await handleProxy(req(ASSET), deps(async () => new Response('x', { status: 500 })));
    expect(boom.status).toBe(502);
    const down = await handleProxy(req(ASSET), deps(async () => Promise.reject(new Error('dns'))));
    expect(down.status).toBe(502);
    expect(((await down.json()) as { error: { code: string } }).error.code).toBe('upstream_unreachable');
  });

  it('caches successful downloads keyed by the upstream URL and serves hits without fetching', async () => {
    const cache = memoryCache();
    const f = vi.fn(async () => new Response(bytes(50), { status: 200, headers: { 'Content-Length': '50' } }));
    const first = await handleProxy(req(ASSET, { headers: { Origin: BASE } }), deps(f, cache));
    expect((await first.arrayBuffer()).byteLength).toBe(50);
    await new Promise((r) => setTimeout(r, 10));
    expect([...cache.store.keys()]).toEqual([ASSET]);
    const stored = cache.store.get(ASSET)!;
    expect(stored.headers.get('Cache-Control')).toMatch(/max-age=\d+/);
    expect(stored.headers.get('Access-Control-Allow-Origin')).toBeNull();

    const second = await handleProxy(req(ASSET, { headers: { Origin: 'http://localhost:5173' } }), deps(f, cache));
    expect(f).toHaveBeenCalledTimes(1);
    expect(second.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');
    expect((await second.arrayBuffer()).byteLength).toBe(50);
  });

  it('does not cache errors and survives a failing cache', async () => {
    const cache = memoryCache();
    await handleProxy(req(ASSET), deps(async () => new Response('x', { status: 500 }), cache));
    expect(cache.put).not.toHaveBeenCalled();
    const broken = { match: vi.fn().mockRejectedValue(new Error('x')), put: vi.fn().mockRejectedValue(new Error('y')) };
    const res = await handleProxy(req(ASSET), { fetch: (async () => new Response(bytes(3))) as typeof fetch, cache: broken, waitUntil: () => undefined });
    expect(res.status).toBe(200);
    expect((await res.arrayBuffer()).byteLength).toBe(3);
  });
});

/**
 * Core of `GET /api/proxy?url=<encoded>`: a narrow, allow-listed download proxy for GitHub release
 * assets, zipballs, GitHub Pages files and MicroPython downloads (none of which send CORS headers).
 * Kept separate from the route file so it can be unit-tested with an injected fetch and cache.
 */
import { checkProxyTarget, checkRedirectTarget, isAllowedOrigin, type ProxyTargetKind } from './allowlist';
import { applyCors, baseHeaders, jsonError, limitStream, preflight } from './http';

export const PROXY_MAX_BYTES = 32 * 1024 * 1024;
export const PROXY_MAX_REDIRECTS = 5;

/** Cache lifetime by kind: release assets are effectively immutable, branches are not. */
const TTL_SECONDS: Record<ProxyTargetKind, number> = {
  'github-release': 6 * 3600,
  'github-codeload': 600,
  'github-pages': 600,
  micropython: 3600,
};

export interface ProxyDeps {
  fetch: typeof fetch;
  /** `caches.default` (absent in unit tests that do not need caching). */
  cache?: Pick<Cache, 'match' | 'put'> | undefined;
  waitUntil?: ((p: Promise<unknown>) => void) | undefined;
}

const UPSTREAM_HEADERS = { Accept: 'application/octet-stream, */*;q=0.5', 'User-Agent': 'FlashNode-Proxy' };

export async function handleProxy(request: Request, deps: ProxyDeps): Promise<Response> {
  const origin = request.headers.get('Origin');
  const url = new URL(request.url);

  if (request.method === 'OPTIONS') return preflight(request, 'GET, OPTIONS', 'Accept');
  if (request.method !== 'GET') {
    return jsonError(405, 'method_not_allowed', 'Only GET is supported.', { headers: { Allow: 'GET, OPTIONS' } });
  }

  // Browsers omit Origin on same-origin GETs; cross-site callers either send it or Sec-Fetch-Site.
  if (origin !== null) {
    if (!isAllowedOrigin(origin, request.url)) return jsonError(403, 'origin_not_allowed', 'This origin may not use the proxy.');
  } else {
    const site = request.headers.get('Sec-Fetch-Site');
    if (site === 'cross-site' || site === 'same-site') return jsonError(403, 'origin_not_allowed', 'This origin may not use the proxy.');
  }
  const cors = { origin, requestUrl: request.url };

  const params = url.searchParams.getAll('url');
  if (params.length !== 1 || !params[0]) return jsonError(400, 'missing_url', 'Pass exactly one ?url= parameter.', cors);
  const checked = checkProxyTarget(params[0]);
  if (!checked.ok) {
    return jsonError(403, 'url_not_allowed', 'That URL is not on the download allow-list.', { ...cors, extra: { reason: checked.reason } });
  }
  const { target } = checked;
  const cacheKey = new Request(target.url.toString(), { method: 'GET' });

  if (deps.cache) {
    try {
      const hit = await deps.cache.match(cacheKey);
      if (hit) return withCors(hit, origin, request.url);
    } catch {
      /* a broken cache must never break downloads */
    }
  }

  // Follow redirects by hand so every hop is re-validated against the allow-list.
  let current = target.url;
  let upstream: Response | undefined;
  for (let hop = 0; hop <= PROXY_MAX_REDIRECTS; hop++) {
    let res: Response;
    try {
      res = await deps.fetch(current.toString(), { method: 'GET', redirect: 'manual', headers: UPSTREAM_HEADERS });
    } catch {
      return jsonError(502, 'upstream_unreachable', 'The download server could not be reached.', cors);
    }
    if (res.status >= 300 && res.status < 400 && res.status !== 304) {
      const location = res.headers.get('Location');
      await res.body?.cancel().catch(() => undefined);
      if (!location) return jsonError(502, 'upstream_error', 'Redirect without a location.', cors);
      let next: string;
      try {
        next = new URL(location, current).toString();
      } catch {
        return jsonError(502, 'redirect_blocked', 'Invalid redirect target.', cors);
      }
      const ok = checkRedirectTarget(next);
      if (!ok.ok) return jsonError(502, 'redirect_blocked', 'The download redirected somewhere that is not allowed.', cors);
      if (hop === PROXY_MAX_REDIRECTS) return jsonError(502, 'too_many_redirects', 'Too many redirects.', cors);
      current = ok.url;
      continue;
    }
    upstream = res;
    break;
  }
  if (!upstream) return jsonError(502, 'too_many_redirects', 'Too many redirects.', cors);

  if (upstream.status === 404 || upstream.status === 410) {
    await upstream.body?.cancel().catch(() => undefined);
    return jsonError(404, 'upstream_not_found', 'The file does not exist (or the repository is private).', cors);
  }
  if (upstream.status !== 200) {
    await upstream.body?.cancel().catch(() => undefined);
    return jsonError(502, 'upstream_error', 'The download server answered with an error.', { ...cors, extra: { status: upstream.status } });
  }

  const declared = upstream.headers.get('Content-Length');
  if (declared !== null && Number(declared) > PROXY_MAX_BYTES) {
    await upstream.body?.cancel().catch(() => undefined);
    return jsonError(413, 'too_large', 'The file is larger than the 32 MB limit.', { ...cors, extra: { max: PROXY_MAX_BYTES } });
  }
  if (!upstream.body) return jsonError(502, 'upstream_error', 'Empty response.', cors);

  // Only these headers survive. Set-Cookie and everything else from upstream is dropped on purpose.
  const ttl = TTL_SECONDS[target.kind];
  const headers = baseHeaders({
    // Always opaque bytes: a github.io page must never be served as HTML from our origin.
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': 'attachment',
    'Cache-Control': `public, max-age=${ttl}`,
  });
  if (declared !== null && /^\d+$/.test(declared)) headers.set('Content-Length', declared);

  const counted = limitStream(upstream.body, PROXY_MAX_BYTES);
  let clientBody: ReadableStream<Uint8Array> = counted;
  if (deps.cache) {
    const [a, b] = counted.tee();
    clientBody = a;
    const toCache = new Response(b, { status: 200, headers: new Headers(headers) });
    const p = Promise.resolve(deps.cache.put(cacheKey, toCache)).catch(() => undefined);
    deps.waitUntil?.(p);
  }
  const out = new Response(clientBody, { status: 200, headers });
  return withCors(out, origin, request.url);
}

function withCors(res: Response, origin: string | null, requestUrl: string): Response {
  const headers = new Headers(res.headers);
  headers.delete('Set-Cookie');
  headers.delete('Access-Control-Allow-Origin');
  applyCors(headers, origin, requestUrl, ['Content-Length']);
  return new Response(res.body, { status: res.status, headers });
}

/**
 * Decides how the browser should fetch a URL: directly (CORS-enabled hosts) or through `/api/proxy`.
 * The allow-list itself lives in functions/_lib/allowlist.ts so the server and the client never drift.
 */
import { checkProxyTarget } from '../../../functions/_lib/allowlist';

export const PROXY_PATH = '/api/proxy';

export type FetchRoute = 'direct' | 'proxy' | 'blocked';

const DIRECT_HOSTS = new Set(['api.github.com', 'raw.githubusercontent.com']);

export function routeFor(rawUrl: string): FetchRoute {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return 'blocked';
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return 'blocked';
  if (DIRECT_HOSTS.has(url.hostname)) return 'direct';
  return checkProxyTarget(rawUrl).ok ? 'proxy' : 'blocked';
}

/** `/api/proxy?url=<encoded>` for URLs that need it. */
export function proxyUrl(originalUrl: string, base: string = PROXY_PATH): string {
  return `${base}?url=${encodeURIComponent(originalUrl)}`;
}

/**
 * URL allow-lists shared by the Pages Functions (and re-used by the browser app to decide which
 * fetch route a URL needs). Pure TypeScript, no Cloudflare types, no I/O.
 *
 * Everything here is deliberately strict: an attacker controls the `url` / `target` query string,
 * so the URL is parsed once with WHATWG `URL`, re-checked part by part and never string-matched.
 */

export type UrlCheck = { readonly ok: true; readonly url: URL } | { readonly ok: false; readonly reason: string };

const MAX_URL_LENGTH = 2048;

// eslint-disable-next-line no-control-regex
const CONTROL_OR_SPACE = /[\u0000- \u007f]/;

/** Raw-text checks that must happen BEFORE `new URL` normalises away the evidence. */
function rawLooksUnsafe(raw: string): string | null {
  if (raw.length === 0 || raw.length > MAX_URL_LENGTH) return 'length';
  if (CONTROL_OR_SPACE.test(raw)) return 'control_chars';
  if (raw.includes('\\')) return 'backslash';
  // Only the scheme, host and path decide where a request goes; the query string is passed through untouched.
  // (GitHub's signed asset redirects carry `%2F`, `%3D`… in their query, which must stay allowed.)
  const cut = raw.search(/[?#]/);
  const beforeQuery = cut === -1 ? raw : raw.slice(0, cut);
  // Encoded slashes / backslashes / dots / NUL: used to smuggle path traversal past naive matchers.
  if (/%(2f|5c|2e|00|25)/i.test(beforeQuery)) return 'encoded_separator';
  // Dot segments (`/../`, `/./`, trailing `/..`). `new URL` would silently resolve them.
  if (/(^|[/])\.\.?([/]|$)/.test(beforeQuery.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '/'))) return 'dot_segment';
  return null;
}

const IPV4_LIKE = /^\d{1,3}(\.\d{1,3}){3}$/;
const NUMERIC_HOST = /^(0x[0-9a-f]+|\d+)(\.(0x[0-9a-f]+|\d+))*$/i;

/** Parses a candidate and applies the checks every outbound URL must pass. */
export function parseSafeHttpsUrl(raw: string): UrlCheck {
  const bad = rawLooksUnsafe(raw);
  if (bad) return { ok: false, reason: bad };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: 'unparseable' };
  }
  if (url.protocol !== 'https:') return { ok: false, reason: 'not_https' };
  if (url.username !== '' || url.password !== '') return { ok: false, reason: 'userinfo' };
  if (url.port !== '') return { ok: false, reason: 'port' };
  const host = url.hostname;
  if (host.startsWith('[') || host.includes(':')) return { ok: false, reason: 'ip_literal' };
  if (IPV4_LIKE.test(host) || NUMERIC_HOST.test(host)) return { ok: false, reason: 'ip_literal' };
  if (host.endsWith('.') || host.length > 253) return { ok: false, reason: 'bad_host' };
  // `new URL` lower-cases and punycodes the host; anything non-ASCII after that is suspicious.
  if (!/^[a-z0-9.-]+$/.test(host)) return { ok: false, reason: 'bad_host' };
  // Round-trip check: the path we validate is the path that is sent.
  if (url.pathname.includes('//')) return { ok: false, reason: 'empty_segment' };
  return { ok: true, url };
}

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;
const SEGMENT = /^[A-Za-z0-9._~%+@=,()-]{1,255}$/;
const GITHUB_IO_HOST = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\.github\.io$/;

function segments(url: URL): string[] {
  return url.pathname.split('/').slice(1);
}

function validOwnerRepo(owner: string | undefined, repo: string | undefined): boolean {
  return (
    owner !== undefined &&
    repo !== undefined &&
    OWNER.test(owner) &&
    REPO.test(repo) &&
    repo !== '.' &&
    repo !== '..'
  );
}
function segmentsOk(parts: string[]): boolean {
  return parts.every((s) => SEGMENT.test(s) && s !== '.' && s !== '..');
}

/** Hosts that the proxy may reach as the FIRST hop, with their path rules. */
export type ProxyTargetKind = 'github-release' | 'github-codeload' | 'github-pages' | 'micropython';

export interface ProxyTarget {
  readonly url: URL;
  readonly kind: ProxyTargetKind;
}

export type ProxyTargetCheck = { readonly ok: true; readonly target: ProxyTarget } | { readonly ok: false; readonly reason: string };

/** First-hop allow-list for `/api/proxy?url=`. */
export function checkProxyTarget(raw: string): ProxyTargetCheck {
  const parsed = parseSafeHttpsUrl(raw);
  if (!parsed.ok) return parsed;
  const url = parsed.url;
  const host = url.hostname;
  const seg = segments(url);

  if (host === 'github.com') {
    // /<owner>/<repo>/releases/download/<tag>/<asset>
    if (seg.length === 6 && validOwnerRepo(seg[0], seg[1]) && seg[2] === 'releases' && seg[3] === 'download' && segmentsOk(seg.slice(4))) {
      return { ok: true, target: { url, kind: 'github-release' } };
    }
    return { ok: false, reason: 'path_not_allowed' };
  }
  if (host === 'codeload.github.com') {
    // /<owner>/<repo>/(zip|legacy.zip)/<ref...>  (ref may be `refs/heads/main`)
    if (seg.length >= 4 && validOwnerRepo(seg[0], seg[1]) && (seg[2] === 'zip' || seg[2] === 'legacy.zip') && segmentsOk(seg.slice(3))) {
      return { ok: true, target: { url, kind: 'github-codeload' } };
    }
    return { ok: false, reason: 'path_not_allowed' };
  }
  if (GITHUB_IO_HOST.test(host)) {
    if (segmentsOk(seg.filter((s) => s !== ''))) return { ok: true, target: { url, kind: 'github-pages' } };
    return { ok: false, reason: 'path_not_allowed' };
  }
  if (host === 'micropython.org') {
    const p = url.pathname;
    if ((p.startsWith('/pi/v2/') || p.startsWith('/resources/firmware/')) && segmentsOk(seg.filter((s) => s !== ''))) {
      return { ok: true, target: { url, kind: 'micropython' } };
    }
    return { ok: false, reason: 'path_not_allowed' };
  }
  return { ok: false, reason: 'host_not_allowed' };
}

/** Hosts a redirect may land on (any path), in addition to everything `checkProxyTarget` accepts. */
export const REDIRECT_ONLY_HOSTS: readonly string[] = ['objects.githubusercontent.com', 'release-assets.githubusercontent.com'];

export function checkRedirectTarget(raw: string): UrlCheck {
  const parsed = parseSafeHttpsUrl(raw);
  if (!parsed.ok) return parsed;
  if (REDIRECT_ONLY_HOSTS.includes(parsed.url.hostname)) return parsed;
  const first = checkProxyTarget(raw);
  return first.ok ? { ok: true, url: first.target.url } : { ok: false, reason: first.reason };
}

// ---------------------------------------------------------------------------------------------
// AI relay allow-list. Add hosts here (one constant) when a provider turns out to lack CORS.
// ---------------------------------------------------------------------------------------------

export interface RelayRule {
  readonly host: string;
  readonly pathPrefix: string;
}

export const RELAY_RULES: readonly RelayRule[] = [{ host: 'api.z.ai', pathPrefix: '/api/paas/v4/' }];

export function checkRelayTarget(raw: string, rules: readonly RelayRule[] = RELAY_RULES): UrlCheck {
  const parsed = parseSafeHttpsUrl(raw);
  if (!parsed.ok) return parsed;
  const url = parsed.url;
  const rule = rules.find((r) => r.host === url.hostname);
  if (!rule) return { ok: false, reason: 'host_not_allowed' };
  if (!url.pathname.startsWith(rule.pathPrefix) || url.pathname === rule.pathPrefix) return { ok: false, reason: 'path_not_allowed' };
  if (!segmentsOk(segments(url).filter((s) => s !== ''))) return { ok: false, reason: 'path_not_allowed' };
  return { ok: true, url };
}

// ---------------------------------------------------------------------------------------------
// Caller origins.
// ---------------------------------------------------------------------------------------------

const PREVIEW_ORIGIN = /^https:\/\/(?:[a-z0-9-]+\.)?flashnode\.pages\.dev$/;
const DEV_ORIGINS: readonly string[] = ['http://localhost:5173', 'http://localhost:4173', 'http://127.0.0.1:5173', 'http://127.0.0.1:4173'];

/** True when `origin` (the value of the Origin header) may call our API. */
export function isAllowedOrigin(origin: string | null | undefined, requestUrl: string): boolean {
  if (!origin || origin === 'null') return false;
  let own: string;
  try {
    own = new URL(requestUrl).origin;
  } catch {
    return false;
  }
  if (origin === own) return true;
  if (PREVIEW_ORIGIN.test(origin)) return true;
  return DEV_ORIGINS.includes(origin);
}

/**
 * Share links: recipes inside the URL fragment, recipes hosted elsewhere, repo deep links and demo links.
 *
 *   #/r/<base64url(deflate(canonical recipe json))>   recipe carried by the link (never sent to a server)
 *   ?recipe=<https url>                                 recipe hosted as a file
 *   ?repo=owner/name[&ref=...][&path=...]               "from repo to board" deep link (badge target)
 *   ?demo=<chip>                                        open the simulated board for a chip
 *
 * Everything that comes out of a link is untrusted: this module only DECODES and validates shapes. A recipe
 * decoded here must still go through the trust summary + explicit confirmation before it runs.
 */
import { deflateSync, inflateSync } from 'fflate';
import { CHIPS } from '../chips';
import { canonicalJson, checkHttpsUrl, MAX_RECIPE_BYTES, parseRecipeText, type Recipe, type RecipeParseResult } from './recipe';

export const DEFAULT_BASE_URL = 'https://flashnode.pages.dev';
/** Longest link we are willing to hand out. Longer ones break in chats/mail clients and make dense QR codes. */
export const DEFAULT_MAX_LINK_LENGTH = 2000;
/** Hard cap on the base64url payload we are willing to decode (bounds decompression work). */
export const MAX_INLINE_PAYLOAD = 12_000;
export const INLINE_PREFIX = '#/r/';

// -------------------------------------------------------------------------------------------------
// base64url
// -------------------------------------------------------------------------------------------------

const B64URL = /^[A-Za-z0-9_-]*$/;

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Strict decoder: undefined for any character outside the alphabet or an impossible length. */
export function base64UrlToBytes(text: string): Uint8Array | undefined {
  if (!B64URL.test(text) || text.length % 4 === 1) return undefined;
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return undefined;
  }
}

// -------------------------------------------------------------------------------------------------
// Base URL
// -------------------------------------------------------------------------------------------------

/** `https://host/path` with a single trailing slash, no query or fragment; undefined if not http(s). */
export function normalizeBase(base: string | undefined): string | undefined {
  try {
    const u = new URL((base ?? DEFAULT_BASE_URL).trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return undefined;
    if (u.username !== '' || u.password !== '') return undefined;
    return `${u.origin}${u.pathname.replace(/\/*$/, '/')}`;
  } catch {
    return undefined;
  }
}

const baseOrDefault = (base: string | undefined): string => normalizeBase(base) ?? `${DEFAULT_BASE_URL}/`;

// -------------------------------------------------------------------------------------------------
// Inline recipe links
// -------------------------------------------------------------------------------------------------

export type InlineEncodeResult =
  | { readonly ok: true; readonly link: string; readonly fragment: string; readonly length: number }
  | { readonly ok: false; readonly reason: 'too_long'; readonly length: number; readonly max: number };

/** Payload part of an inline link (without `#/r/`). */
export function encodeRecipePayload(recipe: Recipe): string {
  const bytes = new TextEncoder().encode(canonicalJson(recipe));
  return bytesToBase64Url(deflateSync(bytes, { level: 9 }));
}

/**
 * Builds `<base>#/r/<payload>`. When the link would exceed `maxLength`, returns `too_long`: the UI should then
 * offer "host the file somewhere and share `?recipe=<url>`" (see {@link buildRecipeUrlLink}).
 */
export function encodeRecipeLink(recipe: Recipe, options: { base?: string; maxLength?: number } = {}): InlineEncodeResult {
  const max = options.maxLength ?? DEFAULT_MAX_LINK_LENGTH;
  const fragment = INLINE_PREFIX + encodeRecipePayload(recipe);
  const link = baseOrDefault(options.base) + fragment;
  if (link.length > max) return { ok: false, reason: 'too_long', length: link.length, max };
  return { ok: true, link, fragment, length: link.length };
}

export type PayloadError = 'empty' | 'too_long' | 'bad_base64' | 'bad_deflate' | 'too_large' | 'bad_utf8';

/** Decodes the payload of an inline link into recipe text. Bounded in input and output size. */
export function decodeRecipePayload(payload: string): { readonly ok: true; readonly text: string } | { readonly ok: false; readonly reason: PayloadError } {
  if (payload === '') return { ok: false, reason: 'empty' };
  if (payload.length > MAX_INLINE_PAYLOAD) return { ok: false, reason: 'too_long' };
  const compressed = base64UrlToBytes(payload);
  if (!compressed) return { ok: false, reason: 'bad_base64' };
  let raw: Uint8Array;
  try {
    // A fixed output buffer one byte larger than the limit: fflate truncates silently, so a full buffer = too big.
    raw = inflateSync(compressed, { out: new Uint8Array(MAX_RECIPE_BYTES + 1) });
  } catch {
    return { ok: false, reason: 'bad_deflate' };
  }
  if (raw.length > MAX_RECIPE_BYTES) return { ok: false, reason: 'too_large' };
  try {
    return { ok: true, text: new TextDecoder('utf-8', { fatal: true }).decode(raw) };
  } catch {
    return { ok: false, reason: 'bad_utf8' };
  }
}

/** Decodes and validates `#/r/<payload>` (or just the payload). Never throws. */
export function decodeRecipeLink(hashOrPayload: string): RecipeParseResult | { readonly ok: false; readonly issues: readonly []; readonly payloadError: PayloadError } {
  const payload = hashOrPayload.startsWith(INLINE_PREFIX) ? hashOrPayload.slice(INLINE_PREFIX.length) : hashOrPayload;
  const decoded = decodeRecipePayload(payload);
  if (!decoded.ok) return { ok: false, issues: [], payloadError: decoded.reason };
  return parseRecipeText(decoded.text);
}

// -------------------------------------------------------------------------------------------------
// Repo / chip specs
// -------------------------------------------------------------------------------------------------

export interface RepoLinkSpec {
  readonly owner: string;
  readonly repo: string;
  readonly ref?: string;
  /** Sub-folder inside the repo, no leading/trailing slash. */
  readonly path?: string;
}

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;
const REF = /^[A-Za-z0-9._+\-/]{1,200}$/;
const REPO_PATH_SEGMENT = /^[A-Za-z0-9._\- +()@]{1,100}$/;

/** Validates `owner/name` (plus optional ref and path). Undefined when anything looks wrong. */
export function parseRepoSpec(spec: string, ref?: string | null, path?: string | null): RepoLinkSpec | undefined {
  const m = /^([^/\s]+)\/([^/\s]+)$/.exec(spec.trim());
  if (!m) return undefined;
  const owner = m[1]!;
  const repo = m[2]!;
  if (!OWNER.test(owner) || owner.endsWith('-') || !REPO.test(repo) || repo === '.' || repo === '..') return undefined;
  let cleanRef: string | undefined;
  if (ref !== undefined && ref !== null && ref !== '') {
    if (!REF.test(ref) || ref.includes('..') || ref.startsWith('/') || ref.endsWith('/') || ref.includes('//')) return undefined;
    cleanRef = ref;
  }
  let cleanPath: string | undefined;
  if (path !== undefined && path !== null && path !== '') {
    const segments = path.replace(/^\/+|\/+$/g, '').split('/');
    if (segments.length > 12 || path.length > 300) return undefined;
    for (const s of segments) if (s === '' || s === '.' || s === '..' || !REPO_PATH_SEGMENT.test(s)) return undefined;
    cleanPath = segments.join('/');
  }
  return { owner, repo, ...(cleanRef ? { ref: cleanRef } : {}), ...(cleanPath ? { path: cleanPath } : {}) };
}

/** `esp32s3`, `ESP32-S3`, `s3` -> `ESP32-S3`; undefined when no known chip matches. */
export function resolveChipName(input: string): string | undefined {
  const key = input.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (key === '' || key.length > 16) return undefined;
  const squash = (name: string): string => name.replace(/[^A-Z0-9]/g, '');
  const exact = CHIPS.find((c) => squash(c.name) === key);
  if (exact) return exact.name;
  if (!key.startsWith('ESP')) return CHIPS.find((c) => squash(c.name) === `ESP32${key}`)?.name;
  return undefined;
}

// -------------------------------------------------------------------------------------------------
// Link builders
// -------------------------------------------------------------------------------------------------

const encodePath = (p: string): string => p.split('/').map(encodeURIComponent).join('/');

/** `<base>?repo=owner/name[&ref=..][&path=..]`; undefined when the spec is invalid. */
export function buildRepoLink(spec: RepoLinkSpec, base?: string): string | undefined {
  const clean = parseRepoSpec(`${spec.owner}/${spec.repo}`, spec.ref, spec.path);
  if (!clean) return undefined;
  let link = `${baseOrDefault(base)}?repo=${clean.owner}/${clean.repo}`;
  if (clean.ref) link += `&ref=${encodePath(clean.ref)}`;
  if (clean.path) link += `&path=${encodePath(clean.path)}`;
  return link;
}

/** `<base>?recipe=<url>`; undefined unless `url` is an acceptable https URL. */
export function buildRecipeUrlLink(url: string, base?: string): string | undefined {
  const checked = checkHttpsUrl(url.trim());
  if (!checked.ok) return undefined;
  return `${baseOrDefault(base)}?recipe=${encodeURIComponent(checked.url)}`;
}

/** `<base>?demo=<chip>`; undefined for unknown chips. */
export function buildDemoLink(chip: string, base?: string): string | undefined {
  const name = resolveChipName(chip);
  return name ? `${baseOrDefault(base)}?demo=${encodeURIComponent(name)}` : undefined;
}

// -------------------------------------------------------------------------------------------------
// Parsing an incoming location
// -------------------------------------------------------------------------------------------------

export type LinkParam = 'hash' | 'recipe' | 'repo' | 'demo';

export type IncomingLink =
  | { readonly kind: 'none' }
  /** Recipe carried in the fragment: `result` is the validation outcome (decode failures give `ok: false`). */
  | { readonly kind: 'recipe-inline'; readonly result: RecipeParseResult | { readonly ok: false; readonly issues: readonly []; readonly payloadError: PayloadError } }
  | { readonly kind: 'recipe-url'; readonly url: string }
  | { readonly kind: 'repo'; readonly spec: RepoLinkSpec }
  | { readonly kind: 'demo'; readonly chip: string }
  | { readonly kind: 'invalid'; readonly param: LinkParam; readonly reason: string };

export interface LocationLike {
  readonly search?: string;
  readonly hash?: string;
}

function toLocation(input: string | URL | LocationLike): LocationLike {
  if (typeof input === 'string') {
    const text = input.trim();
    const hashAt = text.indexOf('#');
    const beforeHash = hashAt >= 0 ? text.slice(0, hashAt) : text;
    const hash = hashAt >= 0 ? text.slice(hashAt) : '';
    const q = beforeHash.indexOf('?');
    return { search: q >= 0 ? beforeHash.slice(q) : '', hash };
  }
  if (input instanceof URL) return { search: input.search, hash: input.hash };
  return input;
}

/**
 * Interprets the current location (`window.location`, a URL object or a link string). Precedence:
 * inline recipe in the fragment, then `?recipe=`, `?repo=`, `?demo=`. Never throws, whatever the input.
 */
export function parseIncomingLink(input: string | URL | LocationLike): IncomingLink {
  let loc: LocationLike;
  try {
    loc = toLocation(input);
  } catch {
    return { kind: 'none' };
  }
  const hash = (loc.hash ?? '').trim();
  if (hash.startsWith(INLINE_PREFIX)) {
    const payload = hash.slice(INLINE_PREFIX.length).replace(/[?&].*$/, '');
    return { kind: 'recipe-inline', result: decodeRecipeLink(payload) };
  }

  let params: URLSearchParams;
  try {
    params = new URLSearchParams(loc.search ?? '');
  } catch {
    return { kind: 'none' };
  }

  const recipe = params.get('recipe');
  if (recipe !== null) {
    const checked = checkHttpsUrl(recipe.trim());
    return checked.ok ? { kind: 'recipe-url', url: checked.url } : { kind: 'invalid', param: 'recipe', reason: checked.code };
  }

  const repo = params.get('repo');
  if (repo !== null) {
    const spec = parseRepoSpec(repo, params.get('ref'), params.get('path'));
    return spec ? { kind: 'repo', spec } : { kind: 'invalid', param: 'repo', reason: 'bad_repo' };
  }

  const demo = params.get('demo');
  if (demo !== null) {
    const chip = resolveChipName(demo);
    return chip ? { kind: 'demo', chip } : { kind: 'invalid', param: 'demo', reason: 'unknown_chip' };
  }

  return { kind: 'none' };
}

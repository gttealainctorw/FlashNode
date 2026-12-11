/**
 * micropython-lib installer that needs NO Wi-Fi on the board: the browser downloads the package (through an
 * injected `fetch`), verifies it and hands back a list of files to upload over serial.
 *
 * Format (verified against micropython-lib `tools/build.py` and `mpremote/mip.py`, December 2026):
 *   index:    {INDEX}/index.json -> { v: 2, updated, packages: [{ name, version, description, license, versions, path }] }
 *   package:  {INDEX}/package/{mpy_version|"py"}/{name}/{version|"latest"}.json
 *             -> { v: 1, version, hashes: [[path, shortSha256]], urls: [[path, url]], deps: [[name, version]] }
 *   file:     {INDEX}/file/{hash[0:2]}/{hash}     (hash = first N hex chars of the file's SHA-256, N >= 4, usually 8)
 *   Files go to `{target}/{path}` (default `/lib`). `github:org/repo/path` URLs map to raw.githubusercontent.com.
 *
 * micropython.org sends no CORS headers: the web app must wrap `fetch` with `createProxiedFetch` (-> /api/proxy).
 */
import { toHex } from './bytes';
import { normalizeDevicePath, PathError } from './paths';
import type { UploadEntry } from './files';

export const DEFAULT_INDEX = 'https://micropython.org/pi/v2';
/** Hosts the planner may contact. The web app's proxy allowlist must contain `micropython.org`. */
export const PACKAGE_HOSTS = ['micropython.org', 'raw.githubusercontent.com', 'gitlab.com', 'codeberg.org'] as const;

export interface FetchResponseLike {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
  arrayBuffer(): Promise<ArrayBuffer>;
}
export type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<FetchResponseLike>;

export type PackageErrorCode = 'bad-spec' | 'not-found' | 'network' | 'invalid-package' | 'hash-mismatch' | 'conflict' | 'limit' | 'aborted';

export class PackageError extends Error {
  override name = 'PackageError';
  readonly code: PackageErrorCode;
  /** Package / URL the error refers to. */
  readonly subject: string;
  constructor(code: PackageErrorCode, subject: string, message?: string) {
    super(message ?? `${code}: ${subject}`);
    this.code = code;
    this.subject = subject;
  }
}

export interface ResolveOptions {
  fetch: FetchLike;
  /** Default micropython.org/pi/v2. No trailing slash needed. */
  index?: string;
  /** `.mpy` bytecode version of the board (DeviceInfo.mpyVersion) or 'py' for source (default). */
  mpyVersion?: number | 'py';
  /** Folder on the board. Default '/lib'. */
  target?: string;
  /** Max distinct packages (including dependencies). Default 24. */
  maxPackages?: number;
  /** Max files in the plan. Default 300. */
  maxFiles?: number;
  /** Max size of a single file. Default 1 MB. */
  maxFileBytes?: number;
  /** Max total download. Default 4 MB. */
  maxTotalBytes?: number;
  signal?: AbortSignal;
  onProgress?: (event: { stage: 'package' | 'file'; name: string }) => void;
}

export interface ResolvedFile {
  readonly devicePath: string;
  readonly bytes: Uint8Array;
  readonly sha256: string;
  readonly source: string;
  /** true when the index gave a hash and it matched; false for `urls` entries (no hash available). */
  readonly verified: boolean;
  readonly package: string;
}

export interface ResolvedPackage {
  readonly name: string;
  readonly version: string;
  readonly requestedBy: string | undefined;
}

export interface PackagePlan {
  readonly packages: readonly ResolvedPackage[];
  readonly files: readonly ResolvedFile[];
  /** Ready for `DeviceFiles.uploadTree`. */
  readonly uploads: readonly UploadEntry[];
  readonly totalBytes: number;
  /** Human-readable English notes for logs; UI shows `unverified` as a warning badge. */
  readonly unverified: readonly string[];
}

// ---- specs ---------------------------------------------------------------------------------------------------

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const VERSION_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;
const GIT_PREFIXES = ['github:', 'gitlab:', 'codeberg:'] as const;

export type ParsedSpec =
  | { readonly kind: 'index'; readonly name: string; readonly version: string }
  | { readonly kind: 'url'; readonly url: string; readonly version: string | undefined };

/** "umqtt.simple", "aioble@0.4", "github:org/repo/dir@v1", "https://host/x/package.json". */
export function parsePackageSpec(input: string): ParsedSpec {
  const text = input.trim();
  if (text === '') throw new PackageError('bad-spec', input, 'Empty package name');
  const isUrl = /^(https:\/\/|github:|gitlab:|codeberg:)/i.test(text);
  if (/^http:\/\//i.test(text)) throw new PackageError('bad-spec', input, 'Only https:// URLs are allowed');
  const at = text.lastIndexOf('@');
  const base = at > 0 ? text.slice(0, at) : text;
  const version = at > 0 ? text.slice(at + 1) : undefined;
  if (version !== undefined && !VERSION_RE.test(version)) throw new PackageError('bad-spec', input, 'Invalid version');
  if (isUrl) return { kind: 'url', url: base, version };
  if (!NAME_RE.test(base)) throw new PackageError('bad-spec', input, 'Invalid package name');
  return { kind: 'index', name: base, version: version ?? 'latest' };
}

const RAW_HOSTS: Record<string, (org: string, repo: string, branch: string, path: string) => string> = {
  'github:': (o, r, b, p) => `https://raw.githubusercontent.com/${o}/${r}/${b}/${p}`,
  'gitlab:': (o, r, b, p) => `https://gitlab.com/${o}/${r}/-/raw/${b}/${p}`,
  'codeberg:': (o, r, b, p) => `https://codeberg.org/api/v1/repos/${o}/${r}/raw/${p}?ref=${b}`,
};

/** `github:org/repo/path` -> https URL (branch defaults to HEAD), like mip's `_rewrite_url`. */
export function rewriteUrl(url: string, branch?: string): string {
  for (const prefix of GIT_PREFIXES) {
    if (!url.startsWith(prefix)) continue;
    const parts = url.slice(prefix.length).split('/');
    const [org, repo] = parts;
    const segs = [org, repo, ...parts.slice(2)];
    if (!org || !repo || parts.length < 3 || segs.some((s) => s === '..' || s === undefined)) {
      throw new PackageError('bad-spec', url, 'Invalid repository URL');
    }
    const b = branch && branch !== 'latest' ? branch : 'HEAD';
    if (!VERSION_RE.test(b) && b !== 'HEAD') throw new PackageError('bad-spec', url, 'Invalid branch');
    return RAW_HOSTS[prefix]!(org, repo, b, parts.slice(2).join('/'));
  }
  if (!url.startsWith('https://')) throw new PackageError('bad-spec', url, 'Only https:// URLs are allowed');
  return url;
}

/** Wraps `fetch` so the listed hosts go through the same-origin proxy (`/api/proxy?url=<encoded>`). */
export function createProxiedFetch(
  baseFetch: FetchLike,
  options: { proxy?: string; hosts?: readonly string[] } = {},
): FetchLike {
  const proxy = options.proxy ?? '/api/proxy';
  const hosts = options.hosts ?? ['micropython.org'];
  return (url, init) => {
    let host = '';
    try {
      host = new URL(url).hostname;
    } catch {
      /* relative URL: leave as is */
    }
    const needsProxy = hosts.some((h) => host === h || host.endsWith('.' + h));
    return baseFetch(needsProxy ? `${proxy}?url=${encodeURIComponent(url)}` : url, init);
  };
}

// ---- index search --------------------------------------------------------------------------------------------

export interface IndexEntry {
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly license: string;
  readonly path: string;
}

export async function fetchIndex(options: Pick<ResolveOptions, 'fetch' | 'index' | 'signal'>): Promise<IndexEntry[]> {
  const url = `${stripSlash(options.index ?? DEFAULT_INDEX)}/index.json`;
  const json = await getJson(options.fetch, url, options.signal);
  const root = asObj(json, url);
  const list = Array.isArray(root['packages']) ? (root['packages'] as unknown[]) : Object.values(asObj(root['packages'], url));
  const out: IndexEntry[] = [];
  for (const item of list) {
    if (item === null || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    if (typeof o['name'] !== 'string' || !NAME_RE.test(o['name'])) continue;
    out.push({
      name: o['name'],
      version: typeof o['version'] === 'string' ? o['version'] : '',
      description: typeof o['description'] === 'string' ? o['description'] : '',
      license: typeof o['license'] === 'string' ? o['license'] : '',
      path: typeof o['path'] === 'string' ? o['path'] : '',
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Simple ranked search: exact name, prefix, substring, description. */
export function searchIndex(entries: readonly IndexEntry[], query: string, limit = 30): IndexEntry[] {
  const q = query.trim().toLowerCase();
  if (q === '') return entries.slice(0, limit);
  const scored: Array<[number, IndexEntry]> = [];
  for (const e of entries) {
    const n = e.name.toLowerCase();
    const score = n === q ? 0 : n.startsWith(q) ? 1 : n.includes(q) ? 2 : e.description.toLowerCase().includes(q) ? 3 : -1;
    if (score >= 0) scored.push([score, e]);
  }
  return scored.sort((a, b) => a[0] - b[0] || a[1].name.localeCompare(b[1].name)).slice(0, limit).map(([, e]) => e);
}

// ---- resolution ----------------------------------------------------------------------------------------------

const stripSlash = (s: string): string => s.replace(/\/+$/, '');

function asObj(v: unknown, subject: string): Record<string, unknown> {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new PackageError('invalid-package', subject, 'Expected a JSON object');
  return v as Record<string, unknown>;
}

function pairs(v: unknown, subject: string, what: string): Array<[string, string]> {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new PackageError('invalid-package', subject, `"${what}" must be a list`);
  return v.map((p): [string, string] => {
    if (!Array.isArray(p) || typeof p[0] !== 'string' || typeof p[1] !== 'string') {
      throw new PackageError('invalid-package', subject, `"${what}" entries must be [string, string]`);
    }
    return [p[0], p[1]];
  });
}

/** Relative path inside the package, validated and joined to the target folder. */
function devicePathFor(target: string, rel: string, subject: string): string {
  if (rel === '' || rel.startsWith('/') || rel.includes('\\') || rel.split('/').some((s) => s === '' || s === '.' || s === '..')) {
    throw new PackageError('invalid-package', subject, `Unsafe file path "${rel}"`);
  }
  try {
    return normalizeDevicePath(`${target}/${rel}`);
  } catch (e) {
    if (e instanceof PathError) throw new PackageError('invalid-package', subject, e.message);
    throw e;
  }
}

async function getResponse(fetchFn: FetchLike, url: string, signal: AbortSignal | undefined, subject: string): Promise<FetchResponseLike> {
  if (signal?.aborted) throw new PackageError('aborted', subject, 'Cancelled');
  let res: FetchResponseLike;
  try {
    res = await fetchFn(url, signal ? { signal } : undefined);
  } catch (e) {
    if ((e as { name?: string } | null)?.name === 'AbortError') throw new PackageError('aborted', subject, 'Cancelled');
    throw new PackageError('network', subject, `Could not reach ${new URL(url, 'https://x.invalid').host}`);
  }
  if (res.status === 404) throw new PackageError('not-found', subject, `Not found: ${url}`);
  if (!res.ok) throw new PackageError('network', subject, `HTTP ${res.status} for ${url}`);
  return res;
}

async function getJson(fetchFn: FetchLike, url: string, signal: AbortSignal | undefined, subject = url): Promise<unknown> {
  const res = await getResponse(fetchFn, url, signal, subject);
  try {
    return await res.json();
  } catch {
    throw new PackageError('invalid-package', subject, 'The response is not valid JSON');
  }
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource)));
}

interface QueueItem {
  readonly spec: string;
  readonly requestedBy: string | undefined;
}

/** Resolves packages (and their dependencies), downloads and verifies every file. Nothing touches the board. */
export async function resolvePackages(specs: readonly string[], options: ResolveOptions): Promise<PackagePlan> {
  const index = stripSlash(options.index ?? DEFAULT_INDEX);
  const target = normalizeDevicePath(options.target ?? '/lib');
  const mpy = options.mpyVersion ?? 'py';
  const maxPackages = options.maxPackages ?? 24;
  const maxFiles = options.maxFiles ?? 300;
  const maxFileBytes = options.maxFileBytes ?? 1_000_000;
  const maxTotalBytes = options.maxTotalBytes ?? 4_000_000;
  const { fetch: fetchFn, signal } = options;

  const seen = new Set<string>();
  const packages: ResolvedPackage[] = [];
  const files = new Map<string, ResolvedFile>();
  const unverified: string[] = [];
  let total = 0;

  const download = async (url: string, devicePath: string, expectedShort: string | undefined, pkg: string): Promise<void> => {
    if (files.size >= maxFiles && !files.has(devicePath)) throw new PackageError('limit', pkg, `More than ${maxFiles} files`);
    options.onProgress?.({ stage: 'file', name: devicePath });
    const res = await getResponse(fetchFn, url, signal, pkg);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > maxFileBytes) throw new PackageError('limit', pkg, `${devicePath} is larger than ${maxFileBytes} bytes`);
    const sha = await sha256Hex(bytes);
    if (expectedShort !== undefined && !sha.startsWith(expectedShort.toLowerCase())) {
      throw new PackageError('hash-mismatch', pkg, `${devicePath}: downloaded file does not match the published hash`);
    }
    const existing = files.get(devicePath);
    if (existing) {
      if (existing.sha256 === sha) return;
      throw new PackageError('conflict', pkg, `${devicePath} is provided by two packages with different content`);
    }
    total += bytes.length;
    if (total > maxTotalBytes) throw new PackageError('limit', pkg, `Downloads exceed ${maxTotalBytes} bytes`);
    files.set(devicePath, { devicePath, bytes, sha256: sha, source: url, verified: expectedShort !== undefined, package: pkg });
    if (expectedShort === undefined) unverified.push(devicePath);
  };

  const queue: QueueItem[] = specs.map((spec) => ({ spec, requestedBy: undefined }));
  while (queue.length > 0) {
    const item = queue.shift() as QueueItem;
    const parsed = parsePackageSpec(item.spec);
    const key = parsed.kind === 'index' ? `${parsed.name}@${parsed.version}` : `${parsed.url}@${parsed.version ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (seen.size > maxPackages) throw new PackageError('limit', item.spec, `More than ${maxPackages} packages (dependency loop?)`);
    options.onProgress?.({ stage: 'package', name: item.spec });

    if (parsed.kind === 'url' && /\.m?py$/.test(parsed.url)) {
      // A single source file: goes straight into the target folder.
      const name = parsed.url.slice(parsed.url.lastIndexOf('/') + 1);
      await download(rewriteUrl(parsed.url, parsed.version), devicePathFor(target, name, parsed.url), undefined, parsed.url);
      packages.push({ name: parsed.url, version: parsed.version ?? '', requestedBy: item.requestedBy });
      continue;
    }

    let jsonUrl: string;
    let baseUrl = '';
    let pkgName: string;
    if (parsed.kind === 'index') {
      pkgName = parsed.name;
      jsonUrl = `${index}/package/${mpy}/${parsed.name}/${parsed.version}.json`;
    } else {
      pkgName = parsed.url;
      const withJson = parsed.url.endsWith('.json') ? parsed.url : `${stripSlash(parsed.url)}/package.json`;
      baseUrl = withJson.slice(0, withJson.lastIndexOf('/'));
      jsonUrl = rewriteUrl(withJson, parsed.version);
    }
    const json = asObj(await getJson(fetchFn, jsonUrl, signal, pkgName), pkgName);
    packages.push({
      name: pkgName,
      version: typeof json['version'] === 'string' && json['version'] !== '' ? json['version'] : (parsed.version ?? ''),
      requestedBy: item.requestedBy,
    });

    for (const [path, shortHash] of pairs(json['hashes'], pkgName, 'hashes')) {
      if (!/^[0-9a-fA-F]{4,64}$/.test(shortHash)) throw new PackageError('invalid-package', pkgName, `Bad hash for ${path}`);
      const h = shortHash.toLowerCase();
      await download(`${index}/file/${h.slice(0, 2)}/${h}`, devicePathFor(target, path, pkgName), h, pkgName);
    }
    for (const [path, url] of pairs(json['urls'], pkgName, 'urls')) {
      const absolute = /^(https:\/\/|github:|gitlab:|codeberg:)/.test(url) ? url : baseUrl === '' ? `${stripSlash(jsonUrl.slice(0, jsonUrl.lastIndexOf('/')))}/${url}` : `${baseUrl}/${url}`;
      await download(rewriteUrl(absolute, parsed.version), devicePathFor(target, path, pkgName), undefined, pkgName);
    }
    for (const [dep, depVersion] of pairs(json['deps'], pkgName, 'deps')) {
      queue.push({ spec: depVersion !== '' ? `${dep}@${depVersion}` : dep, requestedBy: pkgName });
    }
  }

  const list = [...files.values()];
  return {
    packages,
    files: list,
    uploads: list.map((f) => ({ devicePath: f.devicePath, bytes: f.bytes })),
    totalBytes: total,
    unverified,
  };
}

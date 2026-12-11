/**
 * GitHub access for the browser: REST API (api.github.com, CORS ok) and raw files
 * (raw.githubusercontent.com, CORS ok) directly; release assets and zipballs through `/api/proxy`
 * (github.com/.../releases/download and codeload.github.com send no CORS headers).
 * `fetch` is injected so everything is testable offline.
 */
import type { ReleaseAsset, ReleaseInfo, RepoRef, RepoSnapshot } from '../contracts';
import { RateLimitError, RepoError } from './errors';
import { proxyUrl, PROXY_PATH } from './hosts';
import { parseGithubUrl, type ParsedGithubUrl } from './githubUrl';
import { buildSnapshot, cleanEntryPath, isIgnoredPath, LIMITS, type RawEntry, type SkippedEntry } from './snapshot';

export interface GithubClientOptions {
  readonly fetch?: typeof fetch;
  /** Optional personal access token (kept in memory by the caller; sent only to api.github.com). */
  readonly token?: string;
  readonly apiBase?: string;
  readonly rawBase?: string;
  readonly proxyBase?: string;
  /** Max bytes accepted from a raw file (default 2 MB). */
  readonly maxRawBytes?: number;
  /** Max bytes accepted through the proxy (matches the 32 MB server limit). */
  readonly maxProxyBytes?: number;
  readonly signal?: AbortSignal;
}

export interface RepoMeta {
  readonly fullName: string;
  readonly defaultBranch: string;
  readonly description: string | undefined;
  readonly archived: boolean;
  readonly private: boolean;
  readonly sizeKb: number | undefined;
}

export interface TreeEntry {
  readonly path: string;
  readonly size: number;
  readonly sha: string;
}

export interface TreeResult {
  readonly entries: readonly TreeEntry[];
  /** GitHub truncates huge trees (~100k entries / 7 MB). */
  readonly truncated: boolean;
  readonly sha: string;
}

export interface RateInfo {
  readonly remaining: number | undefined;
  readonly resetAt: number | undefined;
}

const encodePath = (p: string): string => p.split('/').map(encodeURIComponent).join('/');

export class GithubClient {
  private readonly f: typeof fetch;
  private readonly opts: GithubClientOptions;
  /** Last rate-limit headers seen from api.github.com. */
  lastRate: RateInfo = { remaining: undefined, resetAt: undefined };

  constructor(opts: GithubClientOptions = {}) {
    this.opts = opts;
    this.f = opts.fetch ?? ((input, init) => fetch(input, init));
  }

  private get apiBase(): string {
    return this.opts.apiBase ?? 'https://api.github.com';
  }
  private get rawBase(): string {
    return this.opts.rawBase ?? 'https://raw.githubusercontent.com';
  }

  // ----- low level ---------------------------------------------------------------------------

  private async doFetch(url: string, init: RequestInit): Promise<Response> {
    try {
      return await this.f(url, { ...init, ...(this.opts.signal ? { signal: this.opts.signal } : {}) });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw new RepoError('aborted', 'Request aborted');
      throw new RepoError('network', 'Network error while contacting GitHub');
    }
  }

  private readRate(res: Response): void {
    const remaining = res.headers.get('x-ratelimit-remaining');
    const reset = res.headers.get('x-ratelimit-reset');
    if (remaining !== null || reset !== null) {
      this.lastRate = {
        remaining: remaining !== null && /^\d+$/.test(remaining) ? Number(remaining) : undefined,
        resetAt: reset !== null && /^\d+$/.test(reset) ? Number(reset) * 1000 : undefined,
      };
    }
  }

  private async api<T>(path: string): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    if (this.opts.token) headers['Authorization'] = `Bearer ${this.opts.token}`;
    const res = await this.doFetch(`${this.apiBase}${path}`, { headers });
    this.readRate(res);
    if (res.status === 401) throw new RepoError('bad_token', 'GitHub rejected the token');
    if (res.status === 403 || res.status === 429) {
      const limited = this.lastRate.remaining === 0 || res.headers.get('retry-after') !== null || res.status === 429;
      if (limited) {
        const retry = res.headers.get('retry-after');
        const resetAt = this.lastRate.resetAt ?? (retry && /^\d+$/.test(retry) ? Date.now() + Number(retry) * 1000 : undefined);
        throw new RateLimitError(resetAt, Boolean(this.opts.token));
      }
      throw new RepoError('not_found', 'GitHub denied access (private repository?)');
    }
    if (res.status === 404) throw new RepoError('not_found', 'Repository, branch or file not found (or it is private)');
    if (!res.ok) throw new RepoError('http', `GitHub answered ${res.status}`, { status: res.status });
    try {
      return (await res.json()) as T;
    } catch {
      throw new RepoError('bad_response', 'GitHub sent something that is not JSON');
    }
  }

  /** Reads a response body enforcing `max` bytes both by Content-Length and while streaming. */
  private async readBody(res: Response, max: number): Promise<Uint8Array> {
    const declared = res.headers.get('content-length');
    if (declared !== null && Number(declared) > max) {
      await res.body?.cancel().catch(() => undefined);
      throw new RepoError('too_large', 'File is too large', { max });
    }
    if (!res.body) {
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.length > max) throw new RepoError('too_large', 'File is too large', { max });
      return buf;
    }
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) {
        await reader.cancel().catch(() => undefined);
        throw new RepoError('too_large', 'File is too large', { max });
      }
      chunks.push(value);
    }
    const out = new Uint8Array(total);
    let pos = 0;
    for (const c of chunks) {
      out.set(c, pos);
      pos += c.byteLength;
    }
    return out;
  }

  // ----- API ---------------------------------------------------------------------------------

  async getRepo(ref: RepoRef): Promise<RepoMeta> {
    const j = await this.api<Record<string, unknown>>(`/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}`);
    const branch = j['default_branch'];
    if (typeof branch !== 'string') throw new RepoError('bad_response', 'Missing default branch');
    return {
      fullName: typeof j['full_name'] === 'string' ? j['full_name'] : `${ref.owner}/${ref.repo}`,
      defaultBranch: branch,
      description: typeof j['description'] === 'string' ? j['description'] : undefined,
      archived: j['archived'] === true,
      private: j['private'] === true,
      sizeKb: typeof j['size'] === 'number' ? j['size'] : undefined,
    };
  }

  async getTree(ref: RepoRef, treeRef: string): Promise<TreeResult> {
    const j = await this.api<{ sha?: unknown; tree?: unknown; truncated?: unknown }>(
      `/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}/git/trees/${encodeURIComponent(treeRef)}?recursive=1`,
    );
    if (!Array.isArray(j.tree)) throw new RepoError('bad_response', 'Missing tree');
    const entries: TreeEntry[] = [];
    for (const t of j.tree as Record<string, unknown>[]) {
      // blobs only: skip folders (tree), submodules (commit) ; symlinks have mode 120000
      if (t['type'] !== 'blob' || typeof t['path'] !== 'string' || t['mode'] === '120000') continue;
      entries.push({ path: t['path'], size: typeof t['size'] === 'number' ? t['size'] : 0, sha: typeof t['sha'] === 'string' ? t['sha'] : '' });
    }
    return { entries, truncated: j.truncated === true, sha: typeof j.sha === 'string' ? j.sha : '' };
  }

  async getReleases(ref: RepoRef, perPage = 10): Promise<ReleaseInfo[]> {
    const list = await this.api<unknown[]>(`/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}/releases?per_page=${perPage}`);
    if (!Array.isArray(list)) throw new RepoError('bad_response', 'Releases is not a list');
    return list.map(parseRelease).filter((r): r is ReleaseInfo => r !== undefined && r !== null);
  }

  async getReleaseByTag(ref: RepoRef, tag: string): Promise<ReleaseInfo> {
    const j = await this.api<unknown>(`/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}/releases/tags/${encodeURIComponent(tag)}`);
    const r = parseRelease(j);
    if (!r) throw new RepoError('bad_response', 'Unexpected release shape');
    return r;
  }

  // ----- raw files & downloads --------------------------------------------------------------

  rawUrl(ref: RepoRef, path: string, refName = ref.ref ?? 'HEAD'): string {
    return `${this.rawBase}/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}/${encodePath(refName)}/${encodePath(path)}`;
  }

  async fetchRaw(ref: RepoRef, path: string, refName?: string, maxBytes?: number): Promise<Uint8Array> {
    const res = await this.doFetch(this.rawUrl(ref, path, refName), { headers: {} });
    if (res.status === 404) throw new RepoError('not_found', `File not found: ${path}`);
    if (res.status === 429) throw new RateLimitError(undefined, Boolean(this.opts.token));
    if (!res.ok) throw new RepoError('http', `raw.githubusercontent.com answered ${res.status}`, { status: res.status });
    return this.readBody(res, maxBytes ?? this.opts.maxRawBytes ?? 2 * 1024 * 1024);
  }

  async fetchRawText(ref: RepoRef, path: string, refName?: string, maxBytes?: number): Promise<string> {
    return new TextDecoder('utf-8').decode(await this.fetchRaw(ref, path, refName, maxBytes));
  }

  /** Download through our proxy (release assets, zipballs, GitHub Pages...). */
  async fetchViaProxy(originalUrl: string, maxBytes?: number): Promise<Uint8Array> {
    const res = await this.doFetch(proxyUrl(originalUrl, this.opts.proxyBase ?? PROXY_PATH), {});
    if (res.status === 403) throw new RepoError('proxy_blocked', 'The download proxy refused that URL');
    if (res.status === 404) throw new RepoError('not_found', 'Download not found (or the repository is private)');
    if (res.status === 413) throw new RepoError('too_large', 'File is too large', { max: maxBytes ?? this.opts.maxProxyBytes ?? 32 * 1024 * 1024 });
    if (!res.ok) throw new RepoError('http', `Download proxy answered ${res.status}`, { status: res.status });
    return this.readBody(res, maxBytes ?? this.opts.maxProxyBytes ?? 32 * 1024 * 1024);
  }

  zipballUrl(ref: RepoRef, refName = ref.ref): string {
    const r = refName ?? 'HEAD';
    return `https://codeload.github.com/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}/zip/${encodePath(r)}`;
  }

  // ----- composite ---------------------------------------------------------------------------

  /**
   * `tree/<a>/<b>/<c>` is ambiguous when branch names contain slashes. Tries the first segment, then longer
   * prefixes (max 4 attempts); returns the first ref whose tree exists.
   */
  async resolveRefAndPath(parsed: ParsedGithubUrl): Promise<{ ref: string; path: string | undefined; tree: TreeResult }> {
    const segs = parsed.refPathSegments ?? (parsed.repo.ref ? [parsed.repo.ref] : []);
    if (segs.length === 0) {
      const meta = await this.getRepo(parsed.repo);
      return { ref: meta.defaultBranch, path: parsed.repo.path, tree: await this.getTree(parsed.repo, meta.defaultBranch) };
    }
    const attempts = Math.min(segs.length, 4);
    let lastError: unknown;
    for (let n = 1; n <= attempts; n++) {
      const ref = segs.slice(0, n).join('/');
      try {
        const tree = await this.getTree(parsed.repo, ref);
        const rest = segs.slice(n).join('/');
        return { ref, path: rest || undefined, tree };
      } catch (err) {
        if (!(err instanceof RepoError) || err.code !== 'not_found') throw err;
        lastError = err;
      }
    }
    throw lastError instanceof Error ? lastError : new RepoError('not_found', 'Branch or tag not found');
  }

  /**
   * Builds a snapshot for any GitHub URL: metadata, recursive tree (restricted to the URL sub-folder),
   * releases, and lazy raw loaders. Raw files do not count against the API quota.
   */
  async snapshotFromUrl(input: string | ParsedGithubUrl): Promise<{ snapshot: RepoSnapshot; ref: RepoRef; skipped: readonly SkippedEntry[]; rate: RateInfo }> {
    const parsed = typeof input === 'string' ? parseGithubUrl(input) : input;
    const base = parsed.repo;
    const meta = await this.getRepo(base);

    let refName: string;
    let path: string | undefined = base.path;
    let tree: TreeResult;
    if (parsed.refPathSegments && parsed.refPathSegments.length > 0) {
      const r = await this.resolveRefAndPath(parsed);
      refName = r.ref;
      path = r.path;
      tree = r.tree;
      if (parsed.kind === 'blob' || parsed.kind === 'raw') {
        // The user pointed at a file: analyse its folder.
        const slash = path?.lastIndexOf('/') ?? -1;
        path = slash > 0 ? path!.slice(0, slash) : undefined;
      }
    } else {
      refName = meta.defaultBranch;
      tree = await this.getTree(base, refName);
    }

    const prefix = path ? path.replace(/\/+$/, '') + '/' : '';
    const finalRef: RepoRef = { owner: base.owner, repo: base.repo, ref: refName, ...(path ? { path } : {}), ...(base.release ? { release: base.release } : {}) };

    const entries: RawEntry[] = [];
    for (const t of tree.entries) {
      if (prefix && !t.path.startsWith(prefix)) continue;
      const rel = cleanEntryPath(prefix ? t.path.slice(prefix.length) : t.path);
      if (rel === null || isIgnoredPath(rel)) continue;
      const fullPath = t.path;
      entries.push({ path: rel, size: t.size, load: () => this.fetchRaw(base, fullPath, refName, Math.max(t.size + 1024, 64 * 1024)) });
    }

    let releases: ReleaseInfo[] | undefined;
    try {
      releases = await this.getReleases(base);
    } catch (err) {
      // Releases are optional; a rate limit here must not hide the files we already have.
      if (!(err instanceof RepoError) || err.code === 'aborted') throw err;
    }

    const truncated = tree.truncated || entries.length > LIMITS.maxEntries;
    const built = await buildSnapshot({ type: 'github', ref: finalRef }, entries, {}, { ...(releases ? { releases } : {}), ...(truncated ? { truncated: true } : {}) });
    return { snapshot: built.snapshot, ref: finalRef, skipped: built.skipped, rate: this.lastRate };
  }
}

function parseRelease(raw: unknown): ReleaseInfo | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r['tag_name'] !== 'string' || r['draft'] === true) return undefined;
  const assets: ReleaseAsset[] = [];
  if (Array.isArray(r['assets'])) {
    for (const a of r['assets'] as Record<string, unknown>[]) {
      if (typeof a?.['name'] !== 'string' || typeof a['browser_download_url'] !== 'string') continue;
      const digest = typeof a['digest'] === 'string' ? /^sha256:([0-9a-f]{64})$/i.exec(a['digest']) : null;
      assets.push({
        name: a['name'],
        size: typeof a['size'] === 'number' ? a['size'] : 0,
        downloadUrl: a['browser_download_url'],
        ...(digest ? { sha256: digest[1]!.toLowerCase() } : {}),
      });
    }
  }
  return {
    tag: r['tag_name'],
    name: typeof r['name'] === 'string' && r['name'] ? r['name'] : r['tag_name'],
    prerelease: r['prerelease'] === true,
    ...(typeof r['published_at'] === 'string' ? { publishedAt: r['published_at'] } : {}),
    assets,
  };
}

/** Parsing of every GitHub URL form people paste. Pure: no network. */
import type { RepoRef } from '../contracts';
import { RepoError } from './errors';

export type GithubUrlKind = 'repo' | 'tree' | 'blob' | 'releases' | 'release-tag' | 'release-asset' | 'raw';

export interface ParsedGithubUrl {
  readonly kind: GithubUrlKind;
  readonly repo: RepoRef;
  /**
   * `tree`/`blob`/`raw` URLs carry `<ref>/<path>` as one run of segments and branch names may contain
   * slashes, so the split is ambiguous. `repo.ref` holds the first segment; this keeps all of them so the
   * API client can try longer refs (see `GithubClient.resolveRefAndPath`).
   */
  readonly refPathSegments?: readonly string[];
  /** File path for `blob`/`raw` URLs (relative to `repo.ref`), using the first-segment split. */
  readonly file?: string;
  /** Asset file name for `release-asset` URLs. */
  readonly asset?: string;
}

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
const GITHUB_HOSTS = new Set(['github.com', 'www.github.com']);

function decodeSegment(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    throw new RepoError('bad_url', 'Invalid percent-encoding in the URL');
  }
}

function checkOwnerRepo(owner: string | undefined, repoRaw: string | undefined): { owner: string; repo: string } {
  if (!owner || !repoRaw) throw new RepoError('bad_url', 'Expected owner/repo');
  const repo = repoRaw.replace(/\.git$/i, '');
  if (!OWNER_RE.test(owner) || !REPO_RE.test(repo) || repo === '.' || repo === '..') {
    throw new RepoError('bad_url', 'That does not look like a GitHub owner/repo');
  }
  return { owner, repo };
}

function cleanPath(segments: readonly string[]): string | undefined {
  const parts = segments.map(decodeSegment).filter((s) => s !== '');
  if (parts.some((s) => s === '..' || s === '.' || s.includes('\\') || s.includes('\0'))) {
    throw new RepoError('bad_url', 'Unsafe path in the URL');
  }
  return parts.length ? parts.join('/') : undefined;
}

function ref(owner: string, repo: string, extra: { ref?: string; path?: string; release?: string } = {}): RepoRef {
  return { owner, repo, ...(extra.ref ? { ref: extra.ref } : {}), ...(extra.path ? { path: extra.path } : {}), ...(extra.release ? { release: extra.release } : {}) };
}

/**
 * Accepts: `owner/repo`, `github.com/owner/repo`, `https://github.com/owner/repo(.git)`, `git@github.com:owner/repo.git`,
 * `/tree/<ref>/<path>`, `/blob/<ref>/<file>`, `/releases`, `/releases/latest`, `/releases/tag/<tag>`,
 * `/releases/download/<tag>/<asset>`, and `raw.githubusercontent.com/owner/repo/<ref>/<path>`.
 * Anything on another host throws `not_github`.
 */
export function parseGithubUrl(input: string): ParsedGithubUrl {
  const text = input.trim();
  if (!text) throw new RepoError('bad_url', 'Empty URL');
  if (text.length > 2048 || /[\u0000-\u001f\s]/.test(text)) throw new RepoError('bad_url', 'Invalid characters in the URL');

  // `new URL` silently resolves dot segments and %2e; refuse them up front instead of guessing.
  if (/%(2e|2f|5c|00)/i.test(text) || /(^|[/:@])\.\.?(?=[/?#]|$)/.test(text.replace(/^[a-z][a-z0-9+.-]*:\/\//i, ''))) {
    throw new RepoError('bad_url', 'Unsafe path in the URL');
  }

  // git@github.com:owner/repo.git
  const ssh = /^git@([^:]+):(.+)$/i.exec(text);
  if (ssh) {
    if (!GITHUB_HOSTS.has(ssh[1]!.toLowerCase())) throw new RepoError('not_github', 'Only github.com repositories are supported');
    const [owner, repo] = ssh[2]!.split('/');
    const r = checkOwnerRepo(owner, repo);
    return { kind: 'repo', repo: ref(r.owner, r.repo) };
  }

  let host: string;
  let pathname: string;
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
  if (hasScheme) {
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      throw new RepoError('bad_url', 'Not a valid URL');
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new RepoError('not_github', 'Only http(s) URLs are supported');
    if (url.username || url.password) throw new RepoError('not_github', 'URLs with credentials are not accepted');
    host = url.hostname.toLowerCase();
    pathname = url.pathname;
  } else {
    const first = text.split('/')[0]!;
    if (first.includes('.') || first.includes(':')) {
      // "github.com/o/r" or "gitlab.com/o/r": treat the first segment as a host.
      host = first.toLowerCase().replace(/^www\./, 'www.');
      pathname = text.slice(first.length);
    } else {
      host = 'github.com';
      pathname = '/' + text;
    }
  }

  if (host === 'raw.githubusercontent.com') {
    const seg = pathname.split('/').filter((s) => s !== '');
    const { owner, repo } = checkOwnerRepo(seg[0], seg[1]);
    if (seg.length < 4) throw new RepoError('bad_url', 'Expected raw.githubusercontent.com/owner/repo/<ref>/<file>');
    const rest = seg.slice(2);
    const refName = decodeSegment(rest[0]!);
    const file = cleanPath(rest.slice(1));
    return { kind: 'raw', repo: ref(owner, repo, { ref: refName, ...(file ? { path: file } : {}) }), refPathSegments: rest.map(decodeSegment), ...(file ? { file } : {}) };
  }
  if (!GITHUB_HOSTS.has(host)) throw new RepoError('not_github', `Only github.com is supported (got ${host})`);

  const seg = pathname.split('/').filter((s) => s !== '');
  const { owner, repo } = checkOwnerRepo(seg[0], seg[1]);
  const rest = seg.slice(2);
  if (rest.length === 0) return { kind: 'repo', repo: ref(owner, repo) };

  switch (rest[0]) {
    case 'tree':
    case 'blob': {
      if (rest.length < 2) return { kind: 'repo', repo: ref(owner, repo) };
      const tail = rest.slice(1).map(decodeSegment);
      const refName = tail[0]!;
      const path = cleanPath(tail.slice(1));
      const kind: GithubUrlKind = rest[0] === 'blob' ? 'blob' : 'tree';
      return {
        kind,
        repo: ref(owner, repo, { ref: refName, ...(path ? { path } : {}) }),
        refPathSegments: tail,
        ...(kind === 'blob' && path ? { file: path } : {}),
      };
    }
    case 'releases': {
      if (rest.length === 1 || rest[1] === 'latest') return { kind: 'releases', repo: ref(owner, repo) };
      if (rest[1] === 'tag' && rest.length >= 3) {
        const tag = rest.slice(2).map(decodeSegment).join('/');
        return { kind: 'release-tag', repo: ref(owner, repo, { release: tag }) };
      }
      if (rest[1] === 'download' && rest.length >= 4) {
        const asset = decodeSegment(rest[rest.length - 1]!);
        const tag = rest.slice(2, -1).map(decodeSegment).join('/');
        return { kind: 'release-asset', repo: ref(owner, repo, { release: tag }), asset };
      }
      return { kind: 'releases', repo: ref(owner, repo) };
    }
    default:
      // issues, pulls, actions, wiki...: still the same repo, which is what the user most likely wants.
      return { kind: 'repo', repo: ref(owner, repo) };
  }
}

/** Short `owner/repo` label. */
export function repoLabel(r: RepoRef): string {
  return `${r.owner}/${r.repo}${r.ref ? `@${r.ref}` : ''}${r.path ? `:${r.path}` : ''}`;
}

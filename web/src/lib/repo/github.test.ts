import { describe, expect, it, vi } from 'vitest';
import { RateLimitError, RepoError } from './errors';
import { GithubClient } from './github';
import { parseGithubUrl } from './githubUrl';
import { PROXY_PATH, proxyUrl, routeFor } from './hosts';

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;
function client(routes: Record<string, Handler | Response>, opts: { token?: string } = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, init });
    for (const [prefix, h] of Object.entries(routes)) {
      if (url.startsWith(prefix)) return typeof h === 'function' ? h(url, init) : h.clone();
    }
    return new Response('not mocked: ' + url, { status: 500 });
  });
  return { c: new GithubClient({ fetch: f as unknown as typeof fetch, ...opts }), calls, f };
}
const json = (body: unknown, headers: Record<string, string> = {}, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

const REPO = { full_name: 'o/r', default_branch: 'main', description: 'd', archived: false, private: false, size: 10 };
const TREE = {
  sha: 'abc',
  truncated: false,
  tree: [
    { path: 'main.py', type: 'blob', size: 30, sha: '1', mode: '100644' },
    { path: 'lib', type: 'tree', sha: '2', mode: '040000' },
    { path: 'lib/a.py', type: 'blob', size: 10, sha: '3', mode: '100644' },
    { path: 'link.py', type: 'blob', size: 5, sha: '4', mode: '120000' },
    { path: 'sub', type: 'commit', sha: '5', mode: '160000' },
    { path: 'node_modules/x/i.js', type: 'blob', size: 1, sha: '6', mode: '100644' },
    { path: 'examples/blink/main.py', type: 'blob', size: 12, sha: '7', mode: '100644' },
  ],
};
const RELEASES = [
  { tag_name: 'v1.0.0', name: 'First', prerelease: false, draft: false, published_at: '2026-01-01T00:00:00Z', assets: [{ name: 'fw-esp32.bin', size: 1000, browser_download_url: 'https://github.com/o/r/releases/download/v1.0.0/fw-esp32.bin', digest: 'sha256:' + 'ab'.repeat(32) }, { name: 'x.zip', size: 5, browser_download_url: 'https://github.com/o/r/releases/download/v1.0.0/x.zip', digest: null }] },
  { tag_name: 'v0.9', draft: true, assets: [] },
];

describe('API calls', () => {
  it('reads repo metadata, recursive tree (blobs only) and releases with digests', async () => {
    const { c, calls } = client({
      'https://api.github.com/repos/o/r/git/trees/main?recursive=1': json(TREE),
      'https://api.github.com/repos/o/r/releases?per_page=10': json(RELEASES),
      'https://api.github.com/repos/o/r': json(REPO),
    });
    const ref = { owner: 'o', repo: 'r' };
    expect((await c.getRepo(ref)).defaultBranch).toBe('main');
    const tree = await c.getTree(ref, 'main');
    expect(tree.entries.map((e) => e.path)).toEqual(['main.py', 'lib/a.py', 'node_modules/x/i.js', 'examples/blink/main.py']);
    expect(tree.truncated).toBe(false);
    const rel = await c.getReleases(ref);
    expect(rel).toHaveLength(1); // drafts dropped
    expect(rel[0]!.assets[0]).toEqual({ name: 'fw-esp32.bin', size: 1000, downloadUrl: 'https://github.com/o/r/releases/download/v1.0.0/fw-esp32.bin', sha256: 'ab'.repeat(32) });
    expect(rel[0]!.assets[1]!.sha256).toBeUndefined();
    expect(calls.every((x) => !(x.init.headers as Record<string, string>)['Authorization'])).toBe(true);
  });

  it('honours the truncated flag', async () => {
    const { c } = client({ 'https://api.github.com/repos/o/r/git/trees/': json({ ...TREE, truncated: true }) });
    expect((await c.getTree({ owner: 'o', repo: 'r' }, 'main')).truncated).toBe(true);
  });

  it('sends the token only to api.github.com', async () => {
    const { c, calls } = client(
      {
        'https://api.github.com/repos/o/r/git/trees/': json(TREE),
        'https://api.github.com/repos/o/r': json(REPO),
        'https://raw.githubusercontent.com/': new Response('x'),
        [PROXY_PATH]: new Response(new Uint8Array([1])),
      },
      { token: 'ghp_secret' },
    );
    await c.getRepo({ owner: 'o', repo: 'r' });
    await c.fetchRaw({ owner: 'o', repo: 'r' }, 'a.py', 'main');
    await c.fetchViaProxy('https://github.com/o/r/releases/download/v1/a.bin');
    const withAuth = calls.filter((x) => JSON.stringify(x.init.headers ?? {}).includes('ghp_secret')).map((x) => x.url);
    expect(withAuth).toEqual(['https://api.github.com/repos/o/r']);
  });

  it('maps rate limiting to a typed error with the reset time', async () => {
    const reset = Math.floor(Date.now() / 1000) + 1800;
    const { c } = client({ 'https://api.github.com/': json({ message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) }, 403) });
    const err = await c.getRepo({ owner: 'o', repo: 'r' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RateLimitError);
    expect((err as RateLimitError).resetAt).toBe(reset * 1000);
    expect((err as RateLimitError).authenticated).toBe(false);
    expect(c.lastRate).toEqual({ remaining: 0, resetAt: reset * 1000 });
    const secondary = client({ 'https://api.github.com/': json({}, { 'retry-after': '60' }, 429) });
    await expect(secondary.c.getRepo({ owner: 'o', repo: 'r' })).rejects.toBeInstanceOf(RateLimitError);
  });

  it('tracks remaining quota on success and distinguishes 403 permission from rate limits', async () => {
    const { c } = client({ 'https://api.github.com/repos/o/r': json(REPO, { 'x-ratelimit-remaining': '41', 'x-ratelimit-reset': '1900000000' }) });
    await c.getRepo({ owner: 'o', repo: 'r' });
    expect(c.lastRate.remaining).toBe(41);
    const forbidden = client({ 'https://api.github.com/': json({ message: 'Resource not accessible' }, { 'x-ratelimit-remaining': '10' }, 403) });
    await expect(forbidden.c.getRepo({ owner: 'o', repo: 'r' })).rejects.toMatchObject({ code: 'not_found' });
  });

  it('maps 404, 401, 5xx, network failures and aborts', async () => {
    const r404 = client({ 'https://api.github.com/': new Response('{}', { status: 404 }) });
    await expect(r404.c.getRepo({ owner: 'o', repo: 'r' })).rejects.toMatchObject({ code: 'not_found' });
    const r401 = client({ 'https://api.github.com/': new Response('{}', { status: 401 }) }, { token: 'bad' });
    await expect(r401.c.getRepo({ owner: 'o', repo: 'r' })).rejects.toMatchObject({ code: 'bad_token' });
    const r500 = client({ 'https://api.github.com/': new Response('x', { status: 502 }) });
    await expect(r500.c.getRepo({ owner: 'o', repo: 'r' })).rejects.toMatchObject({ code: 'http', params: { status: 502 } });
    const net = new GithubClient({ fetch: (async () => Promise.reject(new TypeError('Failed to fetch'))) as unknown as typeof fetch });
    await expect(net.getRepo({ owner: 'o', repo: 'r' })).rejects.toMatchObject({ code: 'network' });
    const abort = new GithubClient({ fetch: (async () => Promise.reject(new DOMException('x', 'AbortError'))) as unknown as typeof fetch });
    await expect(abort.getRepo({ owner: 'o', repo: 'r' })).rejects.toMatchObject({ code: 'aborted' });
    const bad = client({ 'https://api.github.com/': new Response('<html>', { status: 200 }) });
    await expect(bad.c.getRepo({ owner: 'o', repo: 'r' })).rejects.toMatchObject({ code: 'bad_response' });
  });
});

describe('raw files and proxy downloads', () => {
  it('builds raw URLs with encoded segments and enforces size limits', async () => {
    const { c, calls } = client({ 'https://raw.githubusercontent.com/': new Response('hello') });
    expect(c.rawUrl({ owner: 'o', repo: 'r' }, 'dir with space/a b.py', 'feature/x')).toBe('https://raw.githubusercontent.com/o/r/feature/x/dir%20with%20space/a%20b.py');
    expect(await c.fetchRawText({ owner: 'o', repo: 'r' }, 'a.py', 'main')).toBe('hello');
    expect(calls[0]!.url).toBe('https://raw.githubusercontent.com/o/r/main/a.py');

    const big = client({ 'https://raw.githubusercontent.com/': () => new Response(new Uint8Array(100), { headers: { 'content-length': '100' } }) });
    await expect(big.c.fetchRaw({ owner: 'o', repo: 'r' }, 'a', 'main', 50)).rejects.toMatchObject({ code: 'too_large' });
    const streamed = client({ 'https://raw.githubusercontent.com/': () => new Response(new ReadableStream({ start(ctl) { ctl.enqueue(new Uint8Array(80)); ctl.enqueue(new Uint8Array(80)); ctl.close(); } })) });
    await expect(streamed.c.fetchRaw({ owner: 'o', repo: 'r' }, 'a', 'main', 100)).rejects.toMatchObject({ code: 'too_large' });
    const missing = client({ 'https://raw.githubusercontent.com/': new Response('404', { status: 404 }) });
    await expect(missing.c.fetchRaw({ owner: 'o', repo: 'r' }, 'a', 'main')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('routes release assets and zipballs through /api/proxy', async () => {
    const { c, calls } = client({ [PROXY_PATH]: new Response(new Uint8Array([9, 9, 9])) });
    const url = 'https://github.com/o/r/releases/download/v1/fw%20esp32.bin';
    expect(await c.fetchViaProxy(url)).toEqual(new Uint8Array([9, 9, 9]));
    expect(calls[0]!.url).toBe(`/api/proxy?url=${encodeURIComponent(url)}`);
    expect(c.zipballUrl({ owner: 'o', repo: 'r', ref: 'main' })).toBe('https://codeload.github.com/o/r/zip/main');
    expect(c.zipballUrl({ owner: 'o', repo: 'r' })).toBe('https://codeload.github.com/o/r/zip/HEAD');
    const blocked = client({ [PROXY_PATH]: new Response('{}', { status: 403 }) });
    await expect(blocked.c.fetchViaProxy(url)).rejects.toMatchObject({ code: 'proxy_blocked' });
    const huge = client({ [PROXY_PATH]: new Response('{}', { status: 413 }) });
    await expect(huge.c.fetchViaProxy(url)).rejects.toMatchObject({ code: 'too_large' });
  });

  it('hosts: routeFor / proxyUrl', () => {
    expect(routeFor('https://api.github.com/repos/o/r')).toBe('direct');
    expect(routeFor('https://raw.githubusercontent.com/o/r/main/a')).toBe('direct');
    expect(routeFor('https://github.com/o/r/releases/download/v1/a.bin')).toBe('proxy');
    expect(routeFor('https://codeload.github.com/o/r/zip/main')).toBe('proxy');
    expect(routeFor('https://micropython.org/pi/v2/index.json')).toBe('proxy');
    expect(routeFor('https://evil.com/a')).toBe('blocked');
    expect(routeFor('http://api.github.com/x')).toBe('blocked');
    expect(routeFor('https://api.github.com@evil.com/x')).toBe('blocked');
    expect(routeFor('not a url')).toBe('blocked');
    expect(proxyUrl('https://a/b?c=d')).toBe('/api/proxy?url=https%3A%2F%2Fa%2Fb%3Fc%3Dd');
  });
});

describe('snapshotFromUrl', () => {
  const routes = (): Record<string, Handler | Response> => ({
    'https://api.github.com/repos/o/r/git/trees/main?recursive=1': json(TREE),
    'https://api.github.com/repos/o/r/git/trees/': (url) => (url.includes('/trees/feature%2Fx') ? json(TREE) : new Response('{}', { status: 404 })),
    'https://api.github.com/repos/o/r/releases': json(RELEASES),
    'https://api.github.com/repos/o/r': json(REPO),
    'https://raw.githubusercontent.com/o/r/main/main.py': new Response('import machine\nled = Pin(2)\n'),
    'https://raw.githubusercontent.com/o/r/': new Response('# text'),
  });

  it('builds a snapshot with lazy loaders, releases, ignores and text for key files', async () => {
    const { c, calls } = client(routes());
    const r = await c.snapshotFromUrl('https://github.com/o/r');
    expect(r.snapshot.files.map((f) => f.path)).toEqual(['examples/blink/main.py', 'lib/a.py', 'main.py']);
    expect(r.snapshot.files.find((f) => f.path === 'main.py')!.text).toContain('import machine');
    expect(r.snapshot.releases![0]!.tag).toBe('v1.0.0');
    expect(r.ref).toEqual({ owner: 'o', repo: 'r', ref: 'main' });
    expect(r.snapshot.source).toEqual({ type: 'github', ref: r.ref });
    expect(calls.some((x) => x.url.includes('node_modules'))).toBe(false);
  });

  it('restricts to a sub-folder from a /tree/ URL', async () => {
    const { c } = client(routes());
    const r = await c.snapshotFromUrl('https://github.com/o/r/tree/main/examples/blink');
    expect(r.snapshot.files.map((f) => f.path)).toEqual(['main.py']);
    expect(r.ref.path).toBe('examples/blink');
  });

  it('resolves branch names that contain slashes', async () => {
    const { c } = client(routes());
    const r = await c.snapshotFromUrl('https://github.com/o/r/tree/feature/x/lib');
    expect(r.ref.ref).toBe('feature/x');
    expect(r.ref.path).toBe('lib');
    expect(r.snapshot.files.map((f) => f.path)).toEqual(['a.py']);
  });

  it('a blob URL analyses the containing folder', async () => {
    const { c } = client(routes());
    const r = await c.snapshotFromUrl(parseGithubUrl('https://github.com/o/r/blob/main/examples/blink/main.py'));
    expect(r.snapshot.files.map((f) => f.path)).toEqual(['main.py']);
  });

  it('survives a rate-limited releases call and propagates a rate-limited tree call', async () => {
    const r1 = routes();
    r1['https://api.github.com/repos/o/r/releases'] = json({}, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1900000000' }, 403);
    const ok = await client(r1).c.snapshotFromUrl('https://github.com/o/r');
    expect(ok.snapshot.releases).toBeUndefined();
    expect(ok.snapshot.files.length).toBeGreaterThan(0);
    const r2 = routes();
    r2['https://api.github.com/repos/o/r/git/trees/main?recursive=1'] = json({}, { 'x-ratelimit-remaining': '0' }, 403);
    await expect(client(r2).c.snapshotFromUrl('https://github.com/o/r')).rejects.toBeInstanceOf(RepoError);
  });

  it('marks truncated trees', async () => {
    const r = routes();
    r['https://api.github.com/repos/o/r/git/trees/main?recursive=1'] = json({ ...TREE, truncated: true });
    expect((await client(r).c.snapshotFromUrl('https://github.com/o/r')).snapshot.truncated).toBe(true);
  });
});

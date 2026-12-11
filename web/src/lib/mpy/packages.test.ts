import { describe, expect, it } from 'vitest';
import { sha256HexSync, utf8 } from './bytes';
import { DeviceFiles } from './files';
import {
  createProxiedFetch,
  DEFAULT_INDEX,
  fetchIndex,
  PackageError,
  parsePackageSpec,
  resolvePackages,
  rewriteUrl,
  searchIndex,
  type FetchLike,
  type FetchResponseLike,
} from './packages';
import { RawRepl } from './rawRepl';
import { MicroPythonSimulator } from './simulator';

const I = DEFAULT_INDEX;

interface Fixture {
  readonly files: Map<string, Uint8Array>;
  readonly json: Map<string, unknown>;
  readonly calls: string[];
  readonly fetch: FetchLike;
}

function fixture(): Fixture {
  const files = new Map<string, Uint8Array>();
  const json = new Map<string, unknown>();
  const calls: string[] = [];
  const respond = (ok: boolean, status: number, body: () => Uint8Array | unknown): FetchResponseLike => ({
    ok,
    status,
    json: async () => body(),
    arrayBuffer: async () => {
      const b = body() as Uint8Array;
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
    },
  });
  const fetchFn: FetchLike = async (url) => {
    calls.push(url);
    const f = files.get(url);
    if (f) return respond(true, 200, () => f);
    if (json.has(url)) return respond(true, 200, () => json.get(url));
    return respond(false, 404, () => new Uint8Array());
  };
  return { files, json, calls, fetch: fetchFn };
}

/** Publishes a file the way micropython-lib does: hash prefix of its sha256. Returns the [path, shortHash] pair. */
function publish(fx: Fixture, path: string, text: string, prefix = 8): [string, string] {
  const bytes = utf8(text);
  const h = sha256HexSync(bytes).slice(0, prefix);
  fx.files.set(`${I}/file/${h.slice(0, 2)}/${h}`, bytes);
  return [path, h];
}

describe('parsePackageSpec', () => {
  it('index names, versions and URLs', () => {
    expect(parsePackageSpec('umqtt.simple')).toEqual({ kind: 'index', name: 'umqtt.simple', version: 'latest' });
    expect(parsePackageSpec(' aioble@0.4 ')).toEqual({ kind: 'index', name: 'aioble', version: '0.4' });
    expect(parsePackageSpec('github:org/repo/dir@v1.2')).toEqual({ kind: 'url', url: 'github:org/repo/dir', version: 'v1.2' });
    expect(parsePackageSpec('https://example.org/x/package.json')).toEqual({ kind: 'url', url: 'https://example.org/x/package.json', version: undefined });
  });

  it.each(['', '../etc/passwd', 'a b', 'a/b', 'x@', 'x@../y', 'http://insecure.example/x.py', '-rm'])('rejects %j', (s) => {
    expect(() => parsePackageSpec(s)).toThrow(PackageError);
  });
});

describe('rewriteUrl', () => {
  it('maps git hosts like mip', () => {
    expect(rewriteUrl('github:org/repo/path/x.py', 'v1')).toBe('https://raw.githubusercontent.com/org/repo/v1/path/x.py');
    expect(rewriteUrl('github:org/repo/x.py')).toBe('https://raw.githubusercontent.com/org/repo/HEAD/x.py');
    expect(rewriteUrl('gitlab:o/r/a/b.py', 'main')).toBe('https://gitlab.com/o/r/-/raw/main/a/b.py');
    expect(rewriteUrl('codeberg:o/r/a.py', 'main')).toBe('https://codeberg.org/api/v1/repos/o/r/raw/a.py?ref=main');
    expect(rewriteUrl('https://example.org/a.py')).toBe('https://example.org/a.py');
  });
  it('rejects non-https and traversal', () => {
    expect(() => rewriteUrl('http://x/a.py')).toThrow(PackageError);
    expect(() => rewriteUrl('github:o/r/../x.py')).toThrow(PackageError);
    expect(() => rewriteUrl('github:o')).toThrow(PackageError);
  });
});

describe('resolvePackages', () => {
  it('downloads files by hash, verifies them and builds the upload list', async () => {
    const fx = fixture();
    const hashes = [publish(fx, 'umqtt/simple.py', "print('simple')"), publish(fx, 'umqtt/robust.py', 'robust = 1')];
    fx.json.set(`${I}/package/py/umqtt.simple/latest.json`, { v: 1, version: '1.5.0', hashes });
    const plan = await resolvePackages(['umqtt.simple'], { fetch: fx.fetch });
    expect(plan.packages).toEqual([{ name: 'umqtt.simple', version: '1.5.0', requestedBy: undefined }]);
    expect(plan.files.map((f) => f.devicePath)).toEqual(['/lib/umqtt/simple.py', '/lib/umqtt/robust.py']);
    expect(plan.uploads.map((u) => u.devicePath)).toEqual(['/lib/umqtt/simple.py', '/lib/umqtt/robust.py']);
    expect(plan.files.every((f) => f.verified)).toBe(true);
    expect(plan.files[0]?.sha256).toBe(sha256HexSync(utf8("print('simple')")));
    expect(plan.totalBytes).toBe(utf8("print('simple')").length + utf8('robust = 1').length);
    expect(plan.unverified).toEqual([]);
    expect(fx.calls[0]).toBe(`${I}/package/py/umqtt.simple/latest.json`);
  });

  it('uses the requested version and the mpy bytecode version directory', async () => {
    const fx = fixture();
    fx.json.set(`${I}/package/6/aioble/0.4.json`, { v: 1, version: '0.4', hashes: [publish(fx, 'aioble/__init__.mpy', 'x')] });
    const plan = await resolvePackages(['aioble@0.4'], { fetch: fx.fetch, mpyVersion: 6, target: '/lib/' });
    expect(plan.files[0]?.devicePath).toBe('/lib/aioble/__init__.mpy');
    expect(fx.calls[0]).toBe(`${I}/package/6/aioble/0.4.json`);
  });

  it('resolves dependencies recursively and deduplicates shared files', async () => {
    const fx = fixture();
    const shared = publish(fx, 'shared.py', 'shared');
    fx.json.set(`${I}/package/py/app/latest.json`, { v: 1, version: '1', hashes: [publish(fx, 'app.py', 'app'), shared], deps: [['dep1', 'latest'], ['dep2', '2.0']] });
    fx.json.set(`${I}/package/py/dep1/latest.json`, { v: 1, version: '1', hashes: [publish(fx, 'dep1.py', 'dep1'), shared], deps: [['dep2', '2.0']] });
    fx.json.set(`${I}/package/py/dep2/2.0.json`, { v: 1, version: '2.0', hashes: [publish(fx, 'dep2.py', 'dep2')] });
    const plan = await resolvePackages(['app'], { fetch: fx.fetch });
    expect(plan.packages.map((p) => [p.name, p.requestedBy])).toEqual([['app', undefined], ['dep1', 'app'], ['dep2', 'app']]);
    expect(plan.files.map((f) => f.devicePath).sort()).toEqual(['/lib/app.py', '/lib/dep1.py', '/lib/dep2.py', '/lib/shared.py']);
    expect(fx.calls.filter((c) => c.includes('dep2/2.0.json'))).toHaveLength(1);
  });

  it('stops dependency loops and runaway trees with a cap', async () => {
    const fx = fixture();
    fx.json.set(`${I}/package/py/a/latest.json`, { v: 1, hashes: [], deps: [['b', 'latest']] });
    fx.json.set(`${I}/package/py/b/latest.json`, { v: 1, hashes: [], deps: [['a', 'latest']] });
    const plan = await resolvePackages(['a'], { fetch: fx.fetch });
    expect(plan.packages.map((p) => p.name)).toEqual(['a', 'b']);

    for (let i = 0; i < 40; i++) fx.json.set(`${I}/package/py/n${i}/latest.json`, { v: 1, hashes: [], deps: [[`n${i + 1}`, 'latest']] });
    await expect(resolvePackages(['n0'], { fetch: fx.fetch, maxPackages: 10 })).rejects.toMatchObject({ code: 'limit' });
  });

  it('rejects a file whose content does not match the published hash', async () => {
    const fx = fixture();
    const [path, h] = publish(fx, 'x.py', 'genuine');
    fx.files.set(`${I}/file/${h.slice(0, 2)}/${h}`, utf8('tampered'));
    fx.json.set(`${I}/package/py/x/latest.json`, { v: 1, hashes: [[path, h]] });
    await expect(resolvePackages(['x'], { fetch: fx.fetch })).rejects.toMatchObject({ code: 'hash-mismatch', subject: 'x' });
  });

  it('handles longer hash prefixes and uppercase', async () => {
    const fx = fixture();
    const [p, h] = publish(fx, 'x.py', 'abc', 16);
    fx.json.set(`${I}/package/py/x/latest.json`, { v: 1, hashes: [[p, h.toUpperCase()]] });
    expect((await resolvePackages(['x'], { fetch: fx.fetch })).files[0]?.verified).toBe(true);
  });

  it('urls entries (github:) download without a hash and are flagged unverified', async () => {
    const fx = fixture();
    fx.json.set(`${I}/package/py/ext/latest.json`, { v: 1, urls: [['ext/driver.py', 'github:org/repo/driver.py']] });
    fx.files.set('https://raw.githubusercontent.com/org/repo/latest/driver.py'.replace('latest', 'HEAD'), utf8('driver'));
    const plan = await resolvePackages(['ext'], { fetch: fx.fetch });
    expect(plan.files[0]).toMatchObject({ devicePath: '/lib/ext/driver.py', verified: false });
    expect(plan.unverified).toEqual(['/lib/ext/driver.py']);
  });

  it('installs a package straight from a GitHub package.json with relative urls', async () => {
    const fx = fixture();
    fx.json.set('https://raw.githubusercontent.com/org/repo/v2/sub/package.json', { urls: [['mod.py', 'mod.py']] });
    fx.files.set('https://raw.githubusercontent.com/org/repo/v2/sub/mod.py', utf8('mod'));
    const plan = await resolvePackages(['github:org/repo/sub@v2'], { fetch: fx.fetch });
    expect(plan.files.map((f) => f.devicePath)).toEqual(['/lib/mod.py']);
  });

  it('a single .py URL goes into the target folder', async () => {
    const fx = fixture();
    fx.files.set('https://raw.githubusercontent.com/org/repo/HEAD/tools/helper.py', utf8('h'));
    const plan = await resolvePackages(['github:org/repo/tools/helper.py'], { fetch: fx.fetch, target: '/lib' });
    expect(plan.files[0]?.devicePath).toBe('/lib/helper.py');
  });

  it('refuses paths that try to escape /lib', async () => {
    for (const bad of ['../boot.py', '/boot.py', 'a/../../x', 'a\\b', 'a//b', './x']) {
      const fx = fixture();
      const [, h] = publish(fx, 'x', 'x');
      fx.json.set(`${I}/package/py/evil/latest.json`, { v: 1, hashes: [[bad, h]] });
      await expect(resolvePackages(['evil'], { fetch: fx.fetch })).rejects.toMatchObject({ code: 'invalid-package' });
    }
  });

  it('refuses unsafe hash strings (no URL injection through the index)', async () => {
    const fx = fixture();
    fx.json.set(`${I}/package/py/evil/latest.json`, { v: 1, hashes: [['x.py', '../../x']] });
    await expect(resolvePackages(['evil'], { fetch: fx.fetch })).rejects.toMatchObject({ code: 'invalid-package' });
  });

  it('refuses two packages writing different content to the same path', async () => {
    const fx = fixture();
    fx.json.set(`${I}/package/py/a/latest.json`, { v: 1, hashes: [publish(fx, 'same.py', 'one')], deps: [['b', 'latest']] });
    fx.json.set(`${I}/package/py/b/latest.json`, { v: 1, hashes: [publish(fx, 'same.py', 'two')] });
    await expect(resolvePackages(['a'], { fetch: fx.fetch })).rejects.toMatchObject({ code: 'conflict' });
  });

  it('enforces size and file-count limits', async () => {
    const fx = fixture();
    fx.json.set(`${I}/package/py/big/latest.json`, { v: 1, hashes: [publish(fx, 'a.py', 'x'.repeat(100)), publish(fx, 'b.py', 'y'.repeat(100))] });
    await expect(resolvePackages(['big'], { fetch: fx.fetch, maxFileBytes: 50 })).rejects.toMatchObject({ code: 'limit' });
    await expect(resolvePackages(['big'], { fetch: fx.fetch, maxTotalBytes: 150 })).rejects.toMatchObject({ code: 'limit' });
    await expect(resolvePackages(['big'], { fetch: fx.fetch, maxFiles: 1 })).rejects.toMatchObject({ code: 'limit' });
  });

  it('reports not-found, network and malformed answers distinctly', async () => {
    const fx = fixture();
    await expect(resolvePackages(['ghost'], { fetch: fx.fetch })).rejects.toMatchObject({ code: 'not-found', subject: 'ghost' });
    await expect(resolvePackages(['x'], { fetch: async () => { throw new TypeError('Failed to fetch'); } })).rejects.toMatchObject({ code: 'network' });
    await expect(resolvePackages(['x'], { fetch: async () => ({ ok: false, status: 502, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) }) })).rejects.toMatchObject({ code: 'network' });
    fx.json.set(`${I}/package/py/weird/latest.json`, { v: 1, hashes: 'nope' });
    await expect(resolvePackages(['weird'], { fetch: fx.fetch })).rejects.toMatchObject({ code: 'invalid-package' });
    fx.json.set(`${I}/package/py/arr/latest.json`, [1, 2]);
    await expect(resolvePackages(['arr'], { fetch: fx.fetch })).rejects.toMatchObject({ code: 'invalid-package' });
  });

  it('can be cancelled', async () => {
    const fx = fixture();
    fx.json.set(`${I}/package/py/x/latest.json`, { v: 1, hashes: [] });
    const ctl = new AbortController();
    ctl.abort();
    await expect(resolvePackages(['x'], { fetch: fx.fetch, signal: ctl.signal })).rejects.toMatchObject({ code: 'aborted' });
  });

  it('reports progress', async () => {
    const fx = fixture();
    fx.json.set(`${I}/package/py/x/latest.json`, { v: 1, hashes: [publish(fx, 'x.py', 'x')] });
    const events: string[] = [];
    await resolvePackages(['x'], { fetch: fx.fetch, onProgress: (e) => events.push(`${e.stage}:${e.name}`) });
    expect(events).toEqual(['package:x', 'file:/lib/x.py']);
  });
});

describe('index', () => {
  const index = {
    v: 2,
    updated: 1,
    packages: [
      { name: 'umqtt.simple', version: '1.5', description: 'Lightweight MQTT client', license: 'MIT', path: 'micropython/umqtt.simple' },
      { name: 'aioble', version: '0.4', description: 'Bluetooth Low Energy using asyncio', license: 'MIT', path: 'micropython/bluetooth/aioble' },
      { name: 'urequests', version: '0.7', description: 'HTTP client (requests-like)', license: 'MIT', path: 'python-ecosys/urequests' },
      { name: 'requests', version: '0.10', description: 'HTTP requests', license: 'MIT', path: 'python-ecosys/requests' },
      { name: 'bad name!', version: '1' },
      null,
    ],
  };

  it('fetches, validates and sorts the index', async () => {
    const fx = fixture();
    fx.json.set(`${I}/index.json`, index);
    const list = await fetchIndex({ fetch: fx.fetch });
    expect(list.map((e) => e.name)).toEqual(['aioble', 'requests', 'umqtt.simple', 'urequests']);
    expect(list[0]).toMatchObject({ version: '0.4', license: 'MIT', path: 'micropython/bluetooth/aioble' });
  });

  it('ranks searches: exact, prefix, substring, description', async () => {
    const fx = fixture();
    fx.json.set(`${I}/index.json`, index);
    const list = await fetchIndex({ fetch: fx.fetch });
    expect(searchIndex(list, 'requests').map((e) => e.name)).toEqual(['requests', 'urequests']);
    expect(searchIndex(list, 'mqtt').map((e) => e.name)).toEqual(['umqtt.simple']);
    expect(searchIndex(list, 'bluetooth')[0]?.name).toBe('aioble');
    expect(searchIndex(list, '')).toHaveLength(4);
    expect(searchIndex(list, 'zzz')).toEqual([]);
    expect(searchIndex(list, '', 2)).toHaveLength(2);
  });
});

describe('createProxiedFetch', () => {
  it('routes micropython.org through /api/proxy?url=<encoded> and leaves other hosts alone', async () => {
    const seen: string[] = [];
    const base: FetchLike = async (url) => {
      seen.push(url);
      return { ok: true, status: 200, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) };
    };
    const f = createProxiedFetch(base);
    await f('https://micropython.org/pi/v2/index.json');
    await f('https://raw.githubusercontent.com/org/repo/HEAD/x.py');
    await f('https://evilmicropython.org/x');
    expect(seen).toEqual([
      '/api/proxy?url=' + encodeURIComponent('https://micropython.org/pi/v2/index.json'),
      'https://raw.githubusercontent.com/org/repo/HEAD/x.py',
      'https://evilmicropython.org/x',
    ]);
  });
});

describe('install over serial (no Wi-Fi needed)', () => {
  it('resolved packages upload to /lib with verification on the board', async () => {
    const fx = fixture();
    fx.json.set(`${I}/package/py/umqtt.simple/latest.json`, { v: 1, version: '1.5', hashes: [publish(fx, 'umqtt/simple.py', "class MQTTClient:\n    pass\n")] });
    const plan = await resolvePackages(['umqtt.simple'], { fetch: fx.fetch });
    const board = new MicroPythonSimulator({ tickMs: 1 });
    const repl = new RawRepl(board.createChannel(), { classicChunkDelayMs: 0, enterTimeoutMs: 300 });
    const rep = await new DeviceFiles(repl).uploadTree(plan.uploads, { skipUnchanged: true });
    expect(rep.written).toEqual(['/lib/umqtt/simple.py']);
    expect(board.readText('/lib/umqtt/simple.py')).toBe('class MQTTClient:\n    pass\n');
    const again = await new DeviceFiles(repl).uploadTree(plan.uploads, { skipUnchanged: true });
    expect(again.skipped).toEqual(['/lib/umqtt/simple.py']);
  });
});

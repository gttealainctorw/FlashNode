import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { download, isRedirectAllowed, run } from './fetch-firmware.mjs';

const sha = (b) => createHash('sha256').update(b).digest('hex');
const silent = { log() {}, warn() {} };

const A = Buffer.alloc(2048, 1);
const B = Buffer.alloc(4096, 2);
let files;
let server;
let base;
let root;

function setup(sources) {
  root = mkdtempSync(join(tmpdir(), 'flashnode-fw-'));
  mkdirSync(join(root, 'public', 'firmware'), { recursive: true });
  writeFileSync(join(root, 'firmware.sources.json'), JSON.stringify({ baseUrl: base, maxBytes: 5000, images: sources }));
}
const source = (file, sha256) => ({ id: file, chip: 'ESP32', label: 'T', version: 'v1', file, offset: '0x1000', sha256 });
const env = () => ({ FIRMWARE_BASE_URL: base });

beforeEach(async () => {
  files = { 'a.bin': A, 'b.bin': B, 'big.bin': Buffer.alloc(9000, 3) };
  server = createServer((req, res) => {
    const body = files[req.url.slice(1)];
    if (!body) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-length': body.length }).end(body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
});

afterEach(async () => {
  await new Promise((r) => server.close(r));
  rmSync(root, { recursive: true, force: true });
});

describe('fetch-firmware', () => {
  it('downloads, verifies against the pinned hash, and writes the catalog', async () => {
    setup([source('a.bin', sha(A))]);
    const { catalog, failed } = await run({ root, env: env(), log: silent });
    expect(failed).toBe(false);
    expect(catalog).toEqual([{ chip: 'ESP32', version: 'v1', file: 'a.bin', offset: 0x1000, sha256: sha(A), size: 2048 }]);
    const written = JSON.parse(readFileSync(join(root, 'public', 'firmware', 'catalog.json'), 'utf8'));
    expect(written.images).toHaveLength(1);
    expect(existsSync(join(root, 'public', 'firmware', 'a.bin.part'))).toBe(false);
  });

  it('records unpinned images in firmware.lock.json on first use and verifies against it afterwards', async () => {
    setup([source('a.bin', null)]);
    expect((await run({ root, env: env(), log: silent })).failed).toBe(false);
    const lock = JSON.parse(readFileSync(join(root, 'firmware.lock.json'), 'utf8'));
    expect(lock.images['a.bin']).toBe(sha(A));

    // the upstream file changes: the lock must catch it
    rmSync(join(root, 'public', 'firmware', 'a.bin'));
    files['a.bin'] = Buffer.alloc(2048, 9);
    const second = await run({ root, env: env(), log: silent });
    expect(second.failed).toBe(true);
    expect(second.catalog).toEqual([]);
    expect(existsSync(join(root, 'public', 'firmware', 'a.bin'))).toBe(false);
  });

  it('fails and deletes the file on a pinned SHA-256 mismatch', async () => {
    setup([source('a.bin', sha(B))]);
    const { failed, catalog } = await run({ root, env: env(), log: silent });
    expect(failed).toBe(true);
    expect(catalog).toEqual([]);
    expect(existsSync(join(root, 'public', 'firmware', 'a.bin'))).toBe(false);
  });

  it('does not fail when the network is unavailable: catalog only lists what is present', async () => {
    setup([source('a.bin', sha(A)), source('b.bin', sha(B))]);
    await run({ root, env: env(), log: silent });
    rmSync(join(root, 'public', 'firmware', 'b.bin'));
    await new Promise((r) => server.close(r));
    server = createServer(); // so afterEach can close it
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const { failed, catalog } = await run({ root, env: env(), log: silent }); // base now points at a closed port
    expect(failed).toBe(false);
    expect(catalog.map((c) => c.file)).toEqual(['a.bin']);
  });

  it('never touches the network with FLASHNODE_SKIP_FETCH=1', async () => {
    setup([source('a.bin', sha(A))]);
    const { catalog, failed } = await run({ root, env: { ...env(), FLASHNODE_SKIP_FETCH: '1' }, log: silent });
    expect(failed).toBe(false);
    expect(catalog).toEqual([]);
  });

  it('refuses files larger than maxBytes', async () => {
    setup([source('big.bin', null)]);
    const { catalog, failed } = await run({ root, env: env(), log: silent });
    expect(failed).toBe(false);
    expect(catalog).toEqual([]);
    expect(existsSync(join(root, 'public', 'firmware', 'big.bin'))).toBe(false);
    expect(existsSync(join(root, 'public', 'firmware', 'big.bin.part'))).toBe(false);
  });

  it('refuses a non-https base URL', async () => {
    setup([source('a.bin', null)]);
    await expect(run({ root, env: { FIRMWARE_BASE_URL: 'http://example.com/fw/' }, log: silent })).rejects.toThrow(/https/);
  });
});

describe('redirect policy', () => {
  it('refuses https -> http downgrades and plain http targets', () => {
    expect(isRedirectAllowed('https://a.example/x', 'https://b.example/y')).toBe(true);
    expect(isRedirectAllowed('https://a.example/x', 'http://b.example/y')).toBe(false);
    expect(isRedirectAllowed('http://127.0.0.1:1/x', 'https://b.example/y')).toBe(true);
    expect(isRedirectAllowed('https://a.example/x', 'http://127.0.0.1:1/y')).toBe(false);
    expect(isRedirectAllowed('https://a.example/x', 'file:///etc/passwd')).toBe(false);
  });

  it('download() throws on a downgrade redirect', async () => {
    const fake = async () => new Response(null, { status: 302, headers: { location: 'http://evil.example/fw.bin' } });
    setup([]);
    await expect(download('https://micropython.org/x.bin', join(root, 'x.part'), 1000, fake)).rejects.toThrow(/refusing redirect/);
  });

  it('download() rejects non-https URLs outright', async () => {
    setup([]);
    await expect(download('http://example.com/x.bin', join(root, 'x.part'), 1000, fetch)).rejects.toThrow(/non-https/);
  });
});

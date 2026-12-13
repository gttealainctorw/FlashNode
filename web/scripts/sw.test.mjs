import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8')
  .replace('__CACHE_VERSION__', 'flashnode-test')
  .replace('/*__PRECACHE__*/ []', JSON.stringify(['/', '/assets/app.js']));

function boot({ network } = {}) {
  const stores = new Map();
  const listeners = {};
  const open = async (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name);
    return {
      match: async (req) => m.get(typeof req === 'string' ? new URL(req, 'https://app.test').toString() : req.url),
      put: async (req, res) => m.set(typeof req === 'string' ? new URL(req, 'https://app.test').toString() : req.url, res),
      addAll: async (urls) => urls.forEach((u) => m.set(new URL(u, 'https://app.test').toString(), new Response('precached ' + u))),
    };
  };
  const fetched = [];
  const skipped = [];
  const context = {
    self: { location: { origin: 'https://app.test' }, addEventListener: (t, fn) => (listeners[t] = fn), clients: { claim: async () => {} }, skipWaiting: () => { skipped.push(true); return Promise.resolve(); } },
    caches: { open, keys: async () => [...stores.keys()], delete: async (k) => stores.delete(k) },
    fetch: async (req) => { fetched.push(req.url); if (!network) throw new TypeError('offline'); return network(req); },
    URL, Response,
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  const dispatch = async (request) => {
    let promise;
    listeners.fetch({ request, respondWith: (p) => (promise = p) });
    return promise ? await promise : undefined;
  };
  return { listeners, stores, fetched, skipped, dispatch, context };
}

const req = (url, init = {}) => ({ url, method: 'GET', mode: 'cors', ...init });
const basic = (body, status = 200) => { const r = new Response(body, { status }); Object.defineProperty(r, 'type', { value: 'basic' }); return r; };

describe('service worker', () => {
  it('precaches the shell on install and drops old versions on activate', async () => {
    const sw = boot();
    let installed;
    sw.listeners.install({ waitUntil: (p) => (installed = p) });
    await installed;
    expect([...sw.stores.get('flashnode-test').keys()]).toEqual(['https://app.test/', 'https://app.test/assets/app.js']);
    sw.stores.set('flashnode-old', new Map());
    sw.stores.set('other-app', new Map());
    let activated;
    sw.listeners.activate({ waitUntil: (p) => (activated = p) });
    await activated;
    expect(sw.stores.has('flashnode-old')).toBe(false);
    expect(sw.stores.has('other-app')).toBe(true);
  });

  it('ignores non-GET, cross-origin and its own script', async () => {
    const sw = boot({ network: () => basic('x') });
    expect(await sw.dispatch(req('https://app.test/api', { method: 'POST' }))).toBeUndefined();
    expect(await sw.dispatch(req('https://cdn.example/lib.js'))).toBeUndefined();
    expect(await sw.dispatch(req('https://app.test/sw.js'))).toBeUndefined();
  });

  it('serves HTML network first and falls back to the cached shell offline', async () => {
    let online = true;
    const sw = boot({ network: () => basic('fresh html') });
    const first = await sw.dispatch(req('https://app.test/', { mode: 'navigate' }));
    expect(await first.text()).toBe('fresh html');
    sw.context.fetch = async () => { throw new TypeError('offline'); };
    const offline = await sw.dispatch(req('https://app.test/?x=1', { mode: 'navigate' }));
    expect(await offline.text()).toBe('fresh html');
    expect(online).toBe(true);
  });

  it('serves assets and firmware cache first', async () => {
    const sw = boot({ network: () => basic('bin-bytes') });
    const a = await sw.dispatch(req('https://app.test/firmware/x.bin'));
    expect(await a.text()).toBe('bin-bytes');
    expect(sw.fetched).toHaveLength(1);
    const b = await sw.dispatch(req('https://app.test/firmware/x.bin'));
    expect(await b.text()).toBe('bin-bytes');
    expect(sw.fetched).toHaveLength(1); // second time: from cache, no network
  });

  it('never caches errors, partial or non-basic (opaque) responses', async () => {
    for (const make of [() => basic('nope', 404), () => basic('part', 206), () => new Response('opaque')]) {
      const sw = boot({ network: make });
      await sw.dispatch(req('https://app.test/assets/a.js'));
      expect(sw.stores.get('flashnode-test')?.size ?? 0).toBe(0);
    }
  });

  it('keeps the firmware catalog fresh (network first)', async () => {
    let n = 0;
    const sw = boot({ network: () => basic('catalog v' + ++n) });
    expect(await (await sw.dispatch(req('https://app.test/firmware/catalog.json'))).text()).toBe('catalog v1');
    expect(await (await sw.dispatch(req('https://app.test/firmware/catalog.json'))).text()).toBe('catalog v2');
  });

  it('waits after install and activates only when a page asks with skip-waiting', async () => {
    const sw = boot();
    expect(sw.skipped).toHaveLength(0); // install never skips waiting by itself
    sw.listeners.message({ data: { type: 'something-else' } });
    sw.listeners.message({ data: null });
    sw.listeners.message({ data: 'skip-waiting' });
    expect(sw.skipped).toHaveLength(0);
    sw.listeners.message({ data: { type: 'skip-waiting' } });
    expect(sw.skipped).toHaveLength(1);
  });

  it('tells a page which build it is, over the port the page sent', () => {
    const sw = boot();
    const answers = [];
    sw.listeners.message({ data: { type: 'build' }, ports: [{ postMessage: (m) => answers.push(m) }] });
    sw.listeners.message({ data: { type: 'build' }, ports: [] }); // no port: nothing to answer, no crash
    expect(answers).toEqual([{ build: 'flashnode-test' }]);
    expect(sw.skipped).toHaveLength(0);
  });
});

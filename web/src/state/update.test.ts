import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SEEN_KEY } from '../lib/pwa/whatsNew';

const sessions: { busy: unknown }[] = [];
vi.mock('./sessions.svelte', () => ({ board: { get sessions() { return sessions; } } }));

class MemoryStorage {
  data = new Map<string, string>();
  fail = false;
  get length(): number {
    return this.data.size;
  }
  key(i: number): string | null {
    return [...this.data.keys()][i] ?? null;
  }
  getItem(k: string): string | null {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    if (this.fail) throw new DOMException('quota', 'QuotaExceededError');
    this.data.set(k, v);
  }
  removeItem(k: string): void {
    this.data.delete(k);
  }
}

let storage: MemoryStorage;
let reloads = 0;

async function load(): Promise<typeof import('./update.svelte')> {
  vi.resetModules();
  return import('./update.svelte');
}

beforeEach(() => {
  storage = new MemoryStorage();
  reloads = 0;
  sessions.length = 0;
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('location', { reload: () => reloads++ });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("what's new store", () => {
  it('a first visit records the version and shows nothing', async () => {
    const m = await load();
    m.initWhatsNew('3.1.0', false);
    expect(m.appUpdate.whatsNew).toBeUndefined();
    expect(storage.getItem(SEEN_KEY)).toBe('3.1.0');
  });

  it('a 3.0 user (service worker from an earlier visit) sees the notes until they dismiss them', async () => {
    const m = await load();
    m.initWhatsNew('3.1.0', true);
    expect(m.appUpdate.whatsNew).toBe('3.1');
    expect(storage.getItem(SEEN_KEY)).toBeNull(); // not dismissed yet: shown again next time
    m.dismissWhatsNew('3.1.0');
    expect(m.appUpdate.whatsNew).toBeUndefined();
    expect(storage.getItem(SEEN_KEY)).toBe('3.1.0');
    const again = await load();
    again.initWhatsNew('3.1.0', true);
    expect(again.appUpdate.whatsNew).toBeUndefined();
  });

  it('a 3.0 user without a service worker is recognised by saved preferences', async () => {
    storage.setItem('flashnode.lang', 'es');
    const m = await load();
    m.initWhatsNew('3.1.0', false);
    expect(m.appUpdate.whatsNew).toBe('3.1');
  });

  it('works when storage is blocked', async () => {
    storage.fail = true;
    const m = await load();
    expect(() => m.initWhatsNew('3.1.0', true)).not.toThrow();
    expect(() => m.dismissWhatsNew('3.1.0')).not.toThrow();
  });
});

describe('update banner store', () => {
  it('refuses to reload while a board is busy, and reloads once it is free', async () => {
    const m = await load();
    m.appUpdate.waiting = true;
    sessions.push({ busy: { owner: 'flash' } });
    expect(m.appUpdate.busy).toBe(true);
    expect(m.applyUpdate()).toBe(false);
    expect(reloads).toBe(0);
    expect(m.appUpdate.waiting).toBe(true);
    sessions[0]!.busy = undefined;
    expect(m.applyUpdate()).toBe(true);
    expect(reloads).toBe(1); // no service worker registered here: a plain reload
    expect(m.appUpdate.waiting).toBe(false);
  });

  it('"Later" hides the banner without reloading', async () => {
    const m = await load();
    m.appUpdate.waiting = true;
    m.postponeUpdate();
    expect(m.appUpdate.waiting).toBe(false);
    expect(reloads).toBe(0);
  });

  it('startUpdates does nothing without service workers', async () => {
    vi.stubGlobal('navigator', {});
    const m = await load();
    await expect(m.startUpdates()).resolves.toBeUndefined();
  });
});

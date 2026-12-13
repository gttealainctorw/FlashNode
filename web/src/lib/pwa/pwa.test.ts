import { describe, expect, it } from 'vitest';
import { en, es } from '../../i18n';
import { ASK_BUILD, askBuild, CHECK_EVERY_MS, MIN_CHECK_GAP_MS, pageBuildOf, SKIP_WAITING, watchUpdates, type WatchOptions, type WorkerLike } from './update';
import { compareVersions, hasEarlierPrefs, minorOf, NOTES, notesFor, parseVersion, SEEN_KEY, whatsNewFor } from './whatsNew';

class FakeWorker extends EventTarget {
  state = 'installing';
  messages: unknown[] = [];
  constructor(public build?: string) {
    super();
  }
  postMessage(message: unknown): void {
    this.messages.push(message);
  }
  become(state: string): void {
    this.state = state;
    this.dispatchEvent(new Event('statechange'));
  }
}

class FakeRegistration extends EventTarget {
  installing: FakeWorker | null = null;
  waiting: FakeWorker | null = null;
  updates = 0;
  async update(): Promise<void> {
    this.updates++;
  }
  /** A build starts installing (what the browser does after `update()` finds a changed sw.js). */
  found(build: string): FakeWorker {
    const w = new FakeWorker(build);
    this.installing = w;
    this.dispatchEvent(new Event('updatefound'));
    return w;
  }
  installed(w: FakeWorker): void {
    this.installing = null;
    this.waiting = w;
    w.become('installed');
  }
}

class FakeContainer extends EventTarget {
  constructor(public controller: unknown = {}) {
    super();
  }
}

class FakeDoc extends EventTarget {
  visibilityState: DocumentVisibilityState = 'visible';
  show(): void {
    this.visibilityState = 'visible';
    this.dispatchEvent(new Event('visibilitychange'));
  }
}

const PAGE = 'flashnode-3.1.0-aaaa';
const NEWER = 'flashnode-3.1.1-bbbb';
const flush = () => new Promise((r) => setTimeout(r, 0));

function setup(opts: { controller?: unknown; waitingBuild?: string; pageBuild?: string | null } = {}) {
  const reg = new FakeRegistration();
  const preWaiting = opts.waitingBuild !== undefined ? new FakeWorker(opts.waitingBuild) : undefined;
  if (preWaiting) {
    preWaiting.state = 'installed';
    reg.waiting = preWaiting;
  }
  const container = new FakeContainer('controller' in opts ? opts.controller : {});
  const doc = new FakeDoc();
  let clock = 1_000_000;
  const log = { waiting: 0, reloads: 0, asked: 0, timers: [] as (() => void)[], repeats: [] as { fn: () => void; ms: number }[], cleared: 0 };
  const options: WatchOptions = {
    pageBuild: opts.pageBuild === null ? undefined : (opts.pageBuild ?? PAGE),
    onWaiting: () => log.waiting++,
    reload: () => log.reloads++,
    ask: async (w) => (log.asked++, (w as FakeWorker).build),
    now: () => clock,
    doc: doc as unknown as Document,
    setTimer: (fn) => log.timers.push(fn),
    setRepeat: (fn, ms) => (log.repeats.push({ fn, ms }), 'h'),
    clearRepeat: () => log.cleared++,
  };
  const watcher = watchUpdates(reg, container, options);
  return { reg, container, doc, watcher, log, preWaiting, tick: (ms: number) => (clock += ms) };
}

describe('update watcher', () => {
  it('looks for a new worker right after load (browsers do not always do it)', () => {
    const s = setup();
    expect(s.reg.updates).toBe(1);
  });

  it("quietly activates the page's own build: no banner, no reload", async () => {
    const s = setup();
    const w = s.reg.found(PAGE);
    s.reg.installed(w);
    await flush();
    expect(w.messages).toEqual([SKIP_WAITING]);
    expect(s.log.waiting).toBe(0);
    s.container.dispatchEvent(new Event('controllerchange'));
    expect(s.log.reloads).toBe(0);
  });

  it('announces a newer build (a deploy while the tab was open), once', async () => {
    const s = setup();
    const w = s.reg.found(NEWER);
    w.become('installing');
    await flush();
    expect(s.log.waiting).toBe(0);
    s.reg.installed(w);
    await flush();
    expect(s.log.waiting).toBe(1);
    expect(w.messages).toEqual([]);
    s.reg.installed(s.reg.found('flashnode-3.1.2-cccc'));
    await flush();
    expect(s.log.waiting).toBe(1);
  });

  it('a build already waiting at load: quiet if it is the page, announced if it is another', async () => {
    const same = setup({ waitingBuild: PAGE });
    await flush();
    expect(same.preWaiting!.messages).toEqual([SKIP_WAITING]);
    expect(same.log.waiting).toBe(0);
    const other = setup({ waitingBuild: NEWER }); // e.g. offline, the page came from the old cache
    await flush();
    expect(other.preWaiting!.messages).toEqual([]);
    expect(other.log.waiting).toBe(1);
  });

  it('announces when the build is unknown (no meta tag, or a worker that does not answer)', async () => {
    const noMeta = setup({ pageBuild: null });
    noMeta.reg.installed(noMeta.reg.found(PAGE));
    await flush();
    expect(noMeta.log.asked).toBe(0);
    expect(noMeta.log.waiting).toBe(1);
    const silent = setup();
    silent.reg.installed(silent.reg.found(undefined as unknown as string));
    await flush();
    expect(silent.log.waiting).toBe(1);
  });

  it('does not call the first install of a fresh visit an update (no controller yet)', async () => {
    const s = setup({ controller: null });
    s.reg.installed(s.reg.found(NEWER));
    await flush();
    expect(s.log.waiting).toBe(0);
    expect(s.log.asked).toBe(0);
  });

  it('apply() activates the waiting build and reloads once the new worker takes over', async () => {
    const s = setup();
    const w = s.reg.found(NEWER);
    s.reg.installed(w);
    await flush();
    s.watcher.apply();
    expect(w.messages).toEqual([SKIP_WAITING]);
    expect(s.log.reloads).toBe(0);
    s.container.dispatchEvent(new Event('controllerchange'));
    expect(s.log.reloads).toBe(1);
    s.log.timers.forEach((fn) => fn()); // the safety timeout must not reload a second time
    expect(s.log.reloads).toBe(1);
  });

  it('apply() still reloads if the worker never takes over, and just reloads when nothing waits', async () => {
    const s = setup();
    s.reg.installed(s.reg.found(NEWER));
    await flush();
    s.watcher.apply();
    s.log.timers.forEach((fn) => fn());
    expect(s.log.reloads).toBe(1);
    const t = setup();
    t.watcher.apply();
    expect(t.log.reloads).toBe(1);
  });

  it('a controllerchange that the user did not ask for never reloads', () => {
    const s = setup();
    s.container.dispatchEvent(new Event('controllerchange'));
    expect(s.log.reloads).toBe(0);
  });

  it('checks every hour, and on returning to the tab at most every 10 minutes', () => {
    const s = setup();
    expect(s.log.repeats).toEqual([{ fn: expect.any(Function), ms: CHECK_EVERY_MS }]);
    expect(s.reg.updates).toBe(1);
    s.doc.show();
    expect(s.reg.updates).toBe(1); // just checked at load
    s.tick(MIN_CHECK_GAP_MS + 1);
    s.doc.show();
    expect(s.reg.updates).toBe(2);
    s.doc.show();
    expect(s.reg.updates).toBe(2);
    s.log.repeats[0]!.fn();
    expect(s.reg.updates).toBe(3);
  });

  it('a failed check is harmless', async () => {
    const s = setup();
    s.reg.update = async () => {
      throw new TypeError('offline');
    };
    s.tick(MIN_CHECK_GAP_MS + 1);
    expect(() => s.watcher.check()).not.toThrow();
    await flush();
  });

  it('stop() removes every listener and the hourly check', async () => {
    const s = setup();
    s.watcher.stop();
    expect(s.log.cleared).toBe(1);
    s.reg.installed(s.reg.found(NEWER));
    s.tick(MIN_CHECK_GAP_MS + 1);
    s.doc.show();
    await flush();
    expect(s.log.waiting).toBe(0);
    expect(s.reg.updates).toBe(1);
  });

  it('reads the build id from the page, and only a well-formed one', () => {
    const doc = (content: string | null) => ({ querySelector: () => (content === null ? null : { getAttribute: () => content }) }) as unknown as Document;
    expect(pageBuildOf(doc(PAGE))).toBe(PAGE);
    expect(pageBuildOf(doc(null))).toBeUndefined();
    expect(pageBuildOf(doc('<script>'))).toBeUndefined();
    expect(pageBuildOf(undefined)).toBeUndefined();
  });

  it('asks a real worker over a MessageChannel, and gives up on a silent one', async () => {
    const answering = {
      postMessage: (msg: unknown, transfer?: Transferable[]) => {
        expect(msg).toEqual(ASK_BUILD);
        (transfer![0] as MessagePort).postMessage({ build: PAGE });
      },
    } as unknown as WorkerLike;
    expect(await askBuild(answering)).toBe(PAGE);
    const silent = { postMessage: () => undefined } as unknown as WorkerLike;
    expect(await askBuild(silent, 20)).toBeUndefined();
    const broken = { postMessage: () => { throw new Error('gone'); } } as unknown as WorkerLike;
    expect(await askBuild(broken)).toBeUndefined();
  });
});

describe("what's new", () => {
  it('parses and compares plain versions only', () => {
    expect(parseVersion('3.1.0')).toEqual([3, 1, 0]);
    expect(parseVersion(' 3.1 ')).toEqual([3, 1]);
    for (const bad of [null, undefined, '', 'v3.1', '3.1.0-beta', 'abc']) expect(parseVersion(bad)).toBeUndefined();
    expect(compareVersions([3, 0, 9], [3, 1])).toBeLessThan(0);
    expect(compareVersions([3, 1], [3, 1, 0])).toBe(0);
    expect(minorOf('3.1.4')).toBe('3.1');
    expect(minorOf('4')).toBe('4.0');
  });

  it.each([
    ['first visit: nothing to compare with', null, false, undefined],
    ['coming from 3.0, which kept no record', null, true, '3.1'],
    ['coming from 3.0.0 with a record', '3.0.0', true, '3.1'],
    ['already seen this minor version', '3.1.0', true, undefined],
    ['a patch of the same minor version', '3.1.0', true, undefined],
    ['rolled back from a newer version', '3.2.0', true, undefined],
    ['a corrupt record counts as no record', 'garbage', true, '3.1'],
  ])('%s', (_label, seen, returning, expected) => {
    expect(whatsNewFor('3.1.2', seen, returning)).toBe(expected);
  });

  it('shows nothing for a version without notes', () => {
    expect(notesFor('9.9.0')).toEqual([]);
    expect(whatsNewFor('9.9.0', '3.0.0', true)).toBeUndefined();
  });

  it('recognises a returning user by FlashNode preferences, ignoring other sites and its own record', () => {
    const storage = (keys: string[]) => ({ length: keys.length, key: (i: number) => keys[i] ?? null });
    expect(hasEarlierPrefs(undefined)).toBe(false);
    expect(hasEarlierPrefs(storage([]))).toBe(false);
    expect(hasEarlierPrefs(storage(['other.app', SEEN_KEY]))).toBe(false);
    expect(hasEarlierPrefs(storage(['flashnode.theme']))).toBe(true);
  });

  it('every note exists in both languages and the current release has notes', () => {
    const keys = [...Object.values(NOTES).flat(), 'whatsnew.title', 'whatsnew.try', 'whatsnew.close', 'update.available', 'update.reload', 'update.later', 'update.busy', 'update.region'];
    for (const key of keys) {
      expect((en as Record<string, string>)[key], key).toBeTruthy();
      expect((es as Record<string, string>)[key], key).toBeTruthy();
    }
    expect(notesFor(__APP_VERSION__).length).toBeGreaterThan(0);
  });
});

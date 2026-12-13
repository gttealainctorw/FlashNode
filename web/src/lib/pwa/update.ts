/**
 * Service-worker updates while the app is open.
 *
 * Pages are fetched network first, so opening or reloading FlashNode online always shows the latest build, even while
 * an older service worker is still in charge. Each build therefore carries its id twice: in the page
 * (`<meta name="flashnode-build">`, written by the build) and in its service worker (the cache name, which the
 * worker tells when asked). When a new worker is installed and waiting:
 *  - same build as the page: it is the page the user already sees. It is activated quietly (no banner, no reload),
 *    which also keeps this build's files cached for offline use;
 *  - another build (a deploy while the tab stayed open, or an old page served from cache offline): `onWaiting` is
 *    called once and `apply()` switches and reloads when the user asks (never in the middle of a flash).
 * The registration is checked right after load (to install the page's own build), every hour, and when the tab comes
 * back to the foreground (at most every 10 minutes).
 */

export const CHECK_EVERY_MS = 60 * 60 * 1000;
export const MIN_CHECK_GAP_MS = 10 * 60 * 1000;
/** Reload anyway if the new worker has not taken over after this long. */
export const APPLY_TIMEOUT_MS = 4000;
export const ASK_TIMEOUT_MS = 2000;
export const SKIP_WAITING = { type: 'skip-waiting' } as const;
export const ASK_BUILD = { type: 'build' } as const;
export const BUILD_META = 'flashnode-build';

/** The parts of `ServiceWorkerRegistration` used here (a fake in tests). */
export interface RegistrationLike extends EventTarget {
  readonly installing: WorkerLike | null;
  readonly waiting: WorkerLike | null;
  update(): Promise<unknown>;
}
export interface WorkerLike extends EventTarget {
  readonly state: string;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}
export interface ContainerLike extends EventTarget {
  readonly controller: unknown;
}

export interface WatchOptions {
  /** This page's build id (from the meta tag); undefined when unknown, then every new worker is announced. */
  pageBuild: string | undefined;
  onWaiting: () => void;
  reload: () => void;
  /** Asks a worker for its build id; the default uses a MessageChannel. */
  ask?: (worker: WorkerLike) => Promise<string | undefined>;
  now?: () => number;
  /** Where `visibilitychange` is heard; `undefined` outside a browser. */
  doc?: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;
  setTimer?: (fn: () => void, ms: number) => unknown;
  setRepeat?: (fn: () => void, ms: number) => unknown;
  clearRepeat?: (handle: unknown) => void;
}

export interface UpdateWatcher {
  /** Asks the server for a new service worker (throttled). */
  check(): void;
  /** Switches to the waiting build and reloads (or just reloads when nothing is waiting). */
  apply(): void;
  stop(): void;
}

/** Reads the build id the build wrote into the page. */
export function pageBuildOf(doc: Pick<Document, 'querySelector'> | undefined): string | undefined {
  const content = doc?.querySelector(`meta[name="${BUILD_META}"]`)?.getAttribute('content');
  return content && /^flashnode-[\w.-]+$/.test(content) ? content : undefined;
}

/** Asks a service worker which build it is. Old workers do not answer: undefined after a short wait. */
export function askBuild(worker: WorkerLike, timeoutMs = ASK_TIMEOUT_MS): Promise<string | undefined> {
  return new Promise((resolve) => {
    if (typeof MessageChannel === 'undefined') {
      resolve(undefined);
      return;
    }
    const channel = new MessageChannel();
    const timer = setTimeout(() => resolve(undefined), timeoutMs);
    channel.port1.onmessage = (event: MessageEvent) => {
      clearTimeout(timer);
      channel.port1.close();
      const build: unknown = (event.data as { build?: unknown } | null)?.build;
      resolve(typeof build === 'string' ? build : undefined);
    };
    try {
      worker.postMessage(ASK_BUILD, [channel.port2]);
    } catch {
      clearTimeout(timer);
      resolve(undefined);
    }
  });
}

export function watchUpdates(reg: RegistrationLike, container: ContainerLike, options: WatchOptions): UpdateWatcher {
  const now = options.now ?? (() => Date.now());
  const ask = options.ask ?? ((w: WorkerLike) => askBuild(w));
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const setRepeat = options.setRepeat ?? ((fn, ms) => setInterval(fn, ms));
  const clearRepeat = options.clearRepeat ?? ((h) => clearInterval(h as ReturnType<typeof setInterval>));

  let stopped = false;
  let announced = false;
  let applying = false;
  let reloaded = false;
  let lastCheck = now();
  const handled = new WeakSet<WorkerLike>();

  const reloadOnce = (): void => {
    if (reloaded) return;
    reloaded = true;
    options.reload();
  };

  // A worker is installed and waiting: is it the page's own build, or a newer one?
  const consider = async (worker: WorkerLike): Promise<void> => {
    if (handled.has(worker)) return;
    handled.add(worker);
    // The very first install of a visit (no controller yet) activates by itself and is not "a new version".
    if (!container.controller) return;
    const build = options.pageBuild ? await ask(worker) : undefined;
    if (stopped) return;
    if (build !== undefined && build === options.pageBuild) {
      worker.postMessage(SKIP_WAITING);
      return;
    }
    if (!announced && reg.waiting === worker) {
      announced = true;
      options.onWaiting();
    }
  };

  const track = (worker: WorkerLike | null): void => {
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed') void consider(worker);
    });
  };

  const onUpdateFound = (): void => track(reg.installing);
  const onControllerChange = (): void => {
    if (applying) reloadOnce();
  };

  const update = (): void => {
    lastCheck = now();
    void reg.update().catch(() => undefined);
  };
  const check = (): void => {
    if (now() - lastCheck < MIN_CHECK_GAP_MS) return;
    update();
  };
  const onVisibility = (): void => {
    if (options.doc?.visibilityState === 'visible') check();
  };

  if (reg.waiting) void consider(reg.waiting);
  track(reg.installing);
  reg.addEventListener('updatefound', onUpdateFound);
  container.addEventListener('controllerchange', onControllerChange);
  options.doc?.addEventListener('visibilitychange', onVisibility);
  const repeat = setRepeat(update, CHECK_EVERY_MS);
  // Browsers do not always look for a new worker when the page opens: ask now, so the page's own build gets
  // installed (and cached for offline use) without waiting for the hourly check.
  update();

  return {
    check,
    apply(): void {
      const waiting = reg.waiting;
      if (!waiting) {
        reloadOnce();
        return;
      }
      applying = true;
      waiting.postMessage(SKIP_WAITING);
      setTimer(reloadOnce, APPLY_TIMEOUT_MS);
    },
    stop(): void {
      stopped = true;
      reg.removeEventListener('updatefound', onUpdateFound);
      container.removeEventListener('controllerchange', onControllerChange);
      options.doc?.removeEventListener('visibilitychange', onVisibility);
      clearRepeat(repeat);
    },
  };
}

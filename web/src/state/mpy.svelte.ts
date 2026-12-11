/**
 * MicroPython connection per board (Files and Test panels share it).
 *
 * The REPL is held through `session.withRaw` as a PREEMPTIBLE task (like the serial monitor): while it is open the
 * panels run file, Wi-Fi and board-test operations on it without reopening the port every time, and a flash (or the
 * monitor) simply takes the board away; the controller then reports `closedBy = 'preempted'` and the panel offers
 * "Reconnect". Nothing here reconnects by itself in a loop.
 *
 * Demo mode (`?demo=esp32s3`): when the session runs on the `SimulatedDriver`, a `MicroPythonSimulator` is plugged
 * into the driver with `setDeviceResponder` for as long as the REPL is held, so the same code paths run end to end.
 */
import { DeviceFiles, ImprovClient, ImprovState, NoReplError, RawRepl, readDeviceInfo, describeMpyError, type DeviceInfo, type ImprovDeviceInfo, type MpyProblem } from '../lib/mpy';
import type { MicroPythonSimulator } from '../lib/mpy/simulator';
import { SimulatedDriver, type RawChannel, type Session } from '../lib/session';
import { fw, setSource } from './flash.svelte';
import { router } from './router.svelte';

export type MpyStatus = 'closed' | 'opening' | 'open';
/** `repl`: MicroPython raw REPL. `improv`: the board does not run MicroPython but speaks Improv Wi-Fi serial. */
export type MpyMode = 'repl' | 'improv';
export type ClosedBy = 'user' | 'preempted' | 'lost' | 'error';

export interface MpyHandle {
  readonly repl: RawRepl;
  readonly files: DeviceFiles;
  /** Aborted when the board is taken away or lost. */
  readonly signal: AbortSignal;
}

export interface ImprovHandle {
  readonly client: ImprovClient;
  readonly signal: AbortSignal;
}

/** Reasons for which an unreachable REPL is worth an Improv probe (a different firmware may be running). */
const IMPROV_PROBE = new Set(['other-firmware', 'silent', 'unresponsive']);

export class MpyController {
  status = $state<MpyStatus>('closed');
  mode = $state<MpyMode | undefined>(undefined);
  problem = $state<MpyProblem | undefined>(undefined);
  info = $state<DeviceInfo | undefined>(undefined);
  improvInfo = $state<{ state: number; device: ImprovDeviceInfo | undefined } | undefined>(undefined);
  closedBy = $state<ClosedBy | undefined>(undefined);

  private handle: MpyHandle | undefined;
  private improv: ImprovHandle | undefined;
  private opening: Promise<void> | undefined;
  private releaseHold: (() => void) | undefined;
  private done: Promise<void> = Promise.resolve();

  constructor(readonly session: Session) {}

  get isOpen(): boolean {
    return this.status === 'open';
  }

  /** Opens the REPL (or Improv) and resolves when it is ready; rejects with the original error otherwise. */
  open(): Promise<void> {
    if (this.status === 'open') return Promise.resolve();
    if (this.opening) return this.opening;
    this.status = 'opening';
    this.problem = undefined;
    this.closedBy = undefined;
    let resolve!: () => void;
    let reject!: (e: unknown) => void;
    const ready = new Promise<void>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    const opening = ready.finally(() => {
      if (this.opening === opening) this.opening = undefined;
    });
    this.opening = opening;
    // The promise returned to callers is `opening`; a failure is also stored in `problem` for the UI.
    opening.catch(() => undefined);
    this.done = this.hold({ resolve, reject });
    return opening;
  }

  /** Lets go of the board (leaves the REPL in its friendly mode). */
  async close(): Promise<void> {
    this.releaseHold?.();
    await this.done;
  }

  /** Runs `fn` on the open REPL (opening it first when needed). */
  async use<T>(fn: (handle: MpyHandle) => Promise<T>): Promise<T> {
    await this.open();
    const h = this.handle;
    if (!h || this.mode !== 'repl') throw new NoReplError('other-firmware', '');
    return fn(h);
  }

  /** Runs `fn` on the Improv client (only when the board answered to Improv instead of MicroPython). */
  async useImprov<T>(fn: (handle: ImprovHandle) => Promise<T>): Promise<T> {
    await this.open().catch(() => undefined);
    const h = this.improv;
    if (!h) throw new NoReplError('other-firmware', '');
    return fn(h);
  }

  private async hold(ready: { resolve: () => void; reject: (e: unknown) => void }): Promise<void> {
    const session = this.session;
    let settled = false;
    const ok = (): void => {
      settled = true;
      ready.resolve();
    };
    const fail = (e: unknown): void => {
      if (settled) return;
      settled = true;
      ready.reject(e);
    };
    const released = new Promise<void>((res) => {
      this.releaseHold = res;
    });
    const abort = new AbortController();
    let closedBy = 'user' as ClosedBy;
    let detach: (() => void) | undefined;
    try {
      await session.withRaw(
        async (port: RawChannel) => {
          detach = await attachDemoBoard(session);
          const repl = new RawRepl(port, {});
          try {
            await repl.enter();
          } catch (e) {
            if (e instanceof NoReplError && IMPROV_PROBE.has(e.reason) && (await this.probeImprov(port, abort.signal))) {
              this.mode = 'improv';
              this.status = 'open';
              ok();
              closedBy = await this.waitForEnd(port, released);
              return;
            }
            throw e;
          }
          this.handle = { repl, files: new DeviceFiles(repl), signal: port.signal };
          this.mode = 'repl';
          this.info = await readDeviceInfo(repl).catch(() => undefined);
          this.status = 'open';
          session.log.info(`--- MicroPython REPL open${this.info ? ` (${this.info.implementation} ${this.info.version})` : ''} ---`);
          ok();
          closedBy = await this.waitForEnd(port, released);
          if (closedBy === 'user') await repl.exit().catch(() => undefined);
        },
        { owner: 'repl', preemptible: true, baud: 115200, signal: abort.signal },
      );
    } catch (e) {
      const problem = describeMpyError(e);
      if (!settled) {
        this.problem = problem;
        fail(e);
      } else if (problem.key !== 'mpy.err.aborted') {
        this.problem = problem;
        closedBy = 'error';
      }
    } finally {
      detach?.();
      this.handle = undefined;
      this.improv = undefined;
      this.mode = undefined;
      this.releaseHold = undefined;
      this.status = 'closed';
      this.closedBy = this.problem && closedBy !== 'preempted' ? 'error' : closedBy;
      if (!settled) fail(new Error('closed'));
      session.log.info('--- MicroPython REPL closed ---');
    }
  }

  private async waitForEnd(port: RawChannel, released: Promise<void>): Promise<ClosedBy> {
    if (port.signal.aborted) return 'preempted';
    const aborted = new Promise<ClosedBy>((res) => port.signal.addEventListener('abort', () => res('preempted'), { once: true }));
    const lost = port.closed.then((c): ClosedBy => (c.lost ? 'lost' : 'preempted'));
    return Promise.race([released.then((): ClosedBy => 'user'), aborted, lost]);
  }

  private async probeImprov(port: RawChannel, signal: AbortSignal): Promise<boolean> {
    const client = new ImprovClient(port);
    const state = await client.detect({ attempts: 2, timeoutMs: 1200 }).catch(() => null);
    if (state === null || state === ImprovState.stopped) return false;
    const device = await client.getDeviceInfo().catch(() => undefined);
    this.improv = { client, signal: port.signal ?? signal };
    this.improvInfo = { state, device };
    return true;
  }
}

const controllers = new WeakMap<Session, MpyController>();

export function mpyFor(session: Session): MpyController {
  let c = controllers.get(session);
  if (!c) {
    c = new MpyController(session);
    controllers.set(session, c);
  }
  return c;
}

/** Sends the user to the flashing tab with the MicroPython catalog open. */
export function installMicroPython(): void {
  fw.intent = 'mpy';
  setSource('catalog');
  router.go('flash');
}

/* ------------------------------------------------------------------ demo board */

const demoBoards = new WeakMap<Session, MicroPythonSimulator>();

/** Demo files the simulated board starts with. */
const DEMO_FILES: Record<string, string> = {
  '/boot.py': '# boot.py: runs once at power-on\nimport gc\ngc.collect()\n',
  '/main.py': "# main.py: runs after boot.py\nprint('FlashNode demo: hola desde la placa')\nwhile True:\n    print('tick')\n",
  '/lib/helpers.py': 'def clamp(x, lo, hi):\n    return max(lo, min(hi, x))\n',
  '/data/notes.txt': 'Notas de la placa de demostracion.\n',
};

/**
 * When the session runs on the simulated driver, plugs a `MicroPythonSimulator` in as its device. Returns a function
 * that unplugs it (the driver's own console is restored for the monitor). No-op on real boards.
 */
export async function attachDemoBoard(session: Session): Promise<(() => void) | undefined> {
  const driver = session.driver;
  if (!(driver instanceof SimulatedDriver)) return undefined;
  let sim = demoBoards.get(session);
  if (!sim) {
    const { MicroPythonSimulator } = await import('../lib/mpy/simulator');
    const info = session.info;
    sim = new MicroPythonSimulator({
      files: DEMO_FILES,
      version: '1.24.1',
      machine: `${info?.chipName ?? 'ESP32'} module with ${(info?.chipName ?? 'ESP32').replace('-', '')}`,
      flashBytes: info?.flashBytes ?? 4 * 1048576,
      mac: (info?.mac ?? '02:f1:a5:00:00:01').replace(/[^0-9a-fA-F]/g, '').toLowerCase().padEnd(12, '0').slice(0, 12),
      totalBytes: 2 * 1024 * 1024,
      wifiNetworks: [
        { ssid: 'Taller-IoT', rssi: -48, channel: 6, authmode: 3, password: 'demo-wifi-1' },
        { ssid: 'Aula-2.4G', rssi: -61, channel: 1, authmode: 4, password: 'demo-wifi-2' },
        { ssid: 'Biblioteca', rssi: -73, channel: 11, authmode: 0 },
      ],
      i2cAddresses: [0x3c, 0x68],
      tickMs: 250,
      boardTest: info?.psramMB ? { psram: { hint: true, heap: info.psramMB * 1048576 } } : {},
    });
    demoBoards.set(session, sim);
  }
  // A fresh start: the previous holder always leaves raw mode, but a lost connection may not have.
  sim.boot();
  driver.setDeviceResponder(sim.asResponder());
  return () => driver.setDeviceResponder(undefined);
}

export const demoBoardFor = (session: Session): MicroPythonSimulator | undefined => demoBoards.get(session);

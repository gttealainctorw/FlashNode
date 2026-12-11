/**
 * Reactive-agnostic list of connected boards. UI code wraps `subscribe` (see `state/sessions.svelte.ts`).
 * Designed for many boards: every `Session` has its own driver, lock, log and events, and nothing here is global
 * except the list and which board is `active`.
 */
import { DEFAULT_BAUD } from '../baud';
import { Session } from './session';
import { SimulatedDriver, type SimulatedOptions } from './simulatedDriver';
import type { SessionDriver, SessionEvent } from './types';
import { WebSerialDriver } from './webSerialDriver';

export type ManagerEvent =
  | { readonly type: 'sessions' }
  | { readonly type: 'active' }
  | { readonly type: 'session'; readonly session: Session; readonly event: SessionEvent };

export type ManagerListener = (event: ManagerEvent) => void;

export interface ConnectOptions {
  readonly baud?: number;
  /** Detect right after adding the board (default true). Errors end up in `session.error`, they are not thrown. */
  readonly detect?: boolean;
  /** Make it the active board (default true). */
  readonly activate?: boolean;
}

export interface ManagerDeps {
  /** Opens the browser's port chooser (user gesture needed). Defaults to Web Serial. */
  readonly requestDriver?: () => Promise<SessionDriver>;
  readonly createSession?: (id: string, driver: SessionDriver) => Session;
}

export class SessionManager {
  private _sessions: Session[] = [];
  private _activeId: string | undefined;
  private seq = 0;
  private listeners = new Set<ManagerListener>();
  private unsubs = new Map<string, () => void>();
  private stopWatching: (() => void) | undefined;

  constructor(private readonly deps: ManagerDeps = {}) {}

  /** Current boards, in the order they were added. A new array on every change. */
  get sessions(): readonly Session[] {
    return this._sessions;
  }
  get active(): Session | undefined {
    return this._sessions.find((s) => s.id === this._activeId);
  }
  get activeId(): string | undefined {
    return this._activeId;
  }

  subscribe(listener: ManagerListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: ManagerEvent): void {
    for (const fn of [...this.listeners]) fn(event);
  }

  /** Adds a session for an already-built driver. */
  add(driver: SessionDriver, options: { activate?: boolean } = {}): Session {
    const id = `b${++this.seq}`;
    const session = this.deps.createSession ? this.deps.createSession(id, driver) : new Session({ id, driver });
    this._sessions = [...this._sessions, session];
    this.unsubs.set(
      id,
      session.subscribe((event) => this.emit({ type: 'session', session, event })),
    );
    this.emit({ type: 'sessions' });
    if (options.activate !== false || this._activeId === undefined) this.setActive(id);
    return session;
  }

  /**
   * Asks the browser for a port (must run inside a click handler), adds it and detects the chip. Throws when
   * the user cancels the chooser (`NotFoundError`), so callers can ignore that case with `classifyError`.
   */
  async connect(options: ConnectOptions = {}): Promise<Session> {
    const driver = await (this.deps.requestDriver ?? (() => WebSerialDriver.request()))();
    return this.attach(driver, options);
  }

  /** "Probar sin placa": a simulated board. */
  async connectSimulated(sim: SimulatedOptions = {}, options: ConnectOptions = {}): Promise<Session> {
    return this.attach(new SimulatedDriver(sim), options);
  }

  private async attach(driver: SessionDriver, options: ConnectOptions): Promise<Session> {
    const existing = driver instanceof WebSerialDriver ? this._sessions.find((s) => s.driver instanceof WebSerialDriver && s.driver.port === driver.port && s.status !== 'closed') : undefined;
    const session = existing ?? this.add(driver, { activate: options.activate !== false });
    if (existing && options.activate !== false) this.setActive(existing.id);
    if (options.detect !== false) {
      try {
        await session.detect(options.baud ?? DEFAULT_BAUD);
      } catch {
        /* the error is stored in session.error and logged */
      }
    }
    return session;
  }

  setActive(id: string): void {
    if (this._activeId === id || !this._sessions.some((s) => s.id === id)) return;
    this._activeId = id;
    this.emit({ type: 'active' });
  }

  async remove(id: string): Promise<void> {
    const session = this._sessions.find((s) => s.id === id);
    if (!session) return;
    await session.close();
    this.unsubs.get(id)?.();
    this.unsubs.delete(id);
    this._sessions = this._sessions.filter((s) => s.id !== id);
    if (this._activeId === id) this._activeId = this._sessions[this._sessions.length - 1]?.id;
    this.emit({ type: 'sessions' });
    this.emit({ type: 'active' });
  }

  /** Closes everything (used when leaving the app). */
  async dispose(): Promise<void> {
    this.stopWatching?.();
    await Promise.all(this._sessions.map((s) => this.remove(s.id)));
  }

  /**
   * Workshop mode: when an already authorised board is plugged in, it is added and detected without a click.
   * Needs a Web Serial browser; call again with `false` to stop.
   */
  watchPorts(enabled: boolean, options: ConnectOptions = {}): void {
    this.stopWatching?.();
    this.stopWatching = undefined;
    if (!enabled || typeof navigator === 'undefined' || !('serial' in navigator)) return;
    const handler = (event: Event): void => {
      const port = event.target as SerialPort | null;
      if (port) void this.attach(new WebSerialDriver(port), options);
    };
    navigator.serial.addEventListener('connect', handler);
    this.stopWatching = () => navigator.serial.removeEventListener('connect', handler);
  }
}

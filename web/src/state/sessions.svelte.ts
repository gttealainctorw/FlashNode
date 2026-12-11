/**
 * Svelte bridge for the framework-free `SessionManager`. Components read `sessions`/`board` (reactive getters);
 * code that drives hardware can use `manager` directly or `board.active`.
 *
 * Two clocks keep rendering cheap: `structure` ticks on real changes (boards, status, phase, info, busy) and
 * `live` ticks at most once per animation frame for the high-rate events (progress, log lines).
 */
import { SessionManager, type Session, type SessionInfo, type SessionPhase, type SessionStatus, type BusyInfo, type FlashProgress } from '../lib/session';

export const manager = new SessionManager();

let structure = $state(0);
let live = $state(0);
let liveScheduled = false;

function tickLive(): void {
  if (liveScheduled) return;
  liveScheduled = true;
  const run = (): void => {
    liveScheduled = false;
    live++;
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
  else setTimeout(run, 16);
}

manager.subscribe((event) => {
  if (event.type === 'session' && (event.event.type === 'progress' || event.event.type === 'log')) tickLive();
  else structure++;
});

export const board = {
  /** All boards, in connection order. */
  get sessions(): readonly Session[] {
    void structure;
    return manager.sessions;
  },
  get active(): Session | undefined {
    void structure;
    return manager.active;
  },
  get count(): number {
    void structure;
    return manager.sessions.length;
  },
  get info(): SessionInfo | undefined {
    void structure;
    return manager.active?.info;
  },
  get status(): SessionStatus | undefined {
    void structure;
    return manager.active?.status;
  },
  get phase(): SessionPhase {
    void structure;
    return manager.active?.phase ?? 'idle';
  },
  get busy(): BusyInfo | undefined {
    void structure;
    return manager.active?.busy;
  },
  get baud(): number | undefined {
    void structure;
    return manager.active?.baud;
  },
  get error(): unknown {
    void structure;
    return manager.active?.error;
  },
  get simulated(): boolean {
    void structure;
    return manager.active?.simulated ?? false;
  },
  get portLabel(): string | undefined {
    void structure;
    return manager.active?.portLabel;
  },
  get progress(): FlashProgress | undefined {
    void live;
    void structure;
    return manager.active?.progress;
  },
  /** Ticks for log consumers that do not subscribe to the session log themselves. */
  get liveTick(): number {
    return live;
  },
};

export const webSerialSupported = typeof navigator !== 'undefined' && 'serial' in navigator;
export const secureContext = typeof isSecureContext === 'undefined' ? true : isSecureContext;

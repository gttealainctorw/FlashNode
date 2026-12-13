/** App updates: the "new version" banner (service worker) and the one-time "what's new" card. */
import { pageBuildOf, watchUpdates, type UpdateWatcher } from '../lib/pwa/update';
import { hasEarlierPrefs, SEEN_KEY, whatsNewFor } from '../lib/pwa/whatsNew';
import { board } from './sessions.svelte';

class UpdateStore {
  /** A new build is installed and waiting for "Reload". */
  waiting = $state(false);
  /** Minor version whose notes are shown (e.g. '3.1'), or undefined. */
  whatsNew = $state<string | undefined>(undefined);
  /** Something holds a board (flashing, uploading, testing): reloading now would cut it off. */
  get busy(): boolean {
    return board.sessions.some((s) => s.busy !== undefined);
  }
}

export const appUpdate = new UpdateStore();

let watcher: UpdateWatcher | undefined;

function storage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

function remember(version: string): void {
  try {
    storage()?.setItem(SEEN_KEY, version);
  } catch {
    /* storage blocked: the card may show again next time */
  }
}

/**
 * Decides whether to show "what's new". `controlled`: a service worker from an earlier visit controls this page.
 * Call once at startup, before anything writes FlashNode preferences.
 */
export function initWhatsNew(version: string, controlled: boolean): void {
  const store = storage();
  let seen: string | null = null;
  try {
    seen = store?.getItem(SEEN_KEY) ?? null;
  } catch {
    /* storage blocked */
  }
  const show = whatsNewFor(version, seen, controlled || hasEarlierPrefs(store));
  appUpdate.whatsNew = show;
  // Nothing to show (first visit, or already seen): record the version so the next update can be told apart.
  if (!show && seen !== version) remember(version);
}

export function dismissWhatsNew(version: string): void {
  appUpdate.whatsNew = undefined;
  remember(version);
}

/** Registers the service worker and starts watching for new builds. */
export async function startUpdates(): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const container = navigator.serviceWorker;
    const reg = await container.register('/sw.js');
    watcher = watchUpdates(reg, container, {
      pageBuild: pageBuildOf(document),
      onWaiting: () => (appUpdate.waiting = true),
      reload: () => location.reload(),
      doc: document,
    });
  } catch {
    /* no service worker (private mode, blocked): the app still works online */
  }
}

/** "Reload": refused while a board is busy. Returns whether the reload started. */
export function applyUpdate(): boolean {
  if (appUpdate.busy) return false;
  appUpdate.waiting = false;
  if (watcher) watcher.apply();
  else location.reload();
  return true;
}

/** "Later": hides the banner; the new build loads on the next visit or reload. */
export function postponeUpdate(): void {
  appUpdate.waiting = false;
}

export function resetUpdateForTests(): void {
  watcher?.stop();
  watcher = undefined;
  appUpdate.waiting = false;
  appUpdate.whatsNew = undefined;
}

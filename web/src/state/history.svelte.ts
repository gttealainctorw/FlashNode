/**
 * Flash history: every flash (from the Classroom, from the Flash tab and from a backup restore) is stored in this
 * browser only (IndexedDB). When IndexedDB is not available (private windows, blocked storage) it keeps the records in
 * memory for this visit and says so (`hist.memoryOnly`).
 */
import { downloadBlob, downloadText } from '../lib/download';
import {
  createDefaultHistoryStore,
  csvBlob,
  FlashHistory,
  MemoryHistoryStore,
  type HistoryQuery,
  type HistoryRecord,
  type HistorySource,
  type NewHistoryRecord,
} from '../lib/fleet';
import { stampForFile } from '../lib/report';
import { fw } from './flash.svelte';
import { manager } from './sessions.svelte';

export const hist = $state({
  ready: false,
  /** True when records cannot be persisted: they live in memory until the tab closes. */
  memoryOnly: false,
  records: [] as HistoryRecord[],
  /** A storage error worth showing (not fatal: the page keeps working in memory). */
  error: undefined as string | undefined,
});

let history: FlashHistory | undefined;
let opening: Promise<FlashHistory> | undefined;

async function openHistory(): Promise<FlashHistory> {
  let store = createDefaultHistoryStore();
  if (store instanceof MemoryHistoryStore) hist.memoryOnly = true;
  else {
    try {
      await store.count();
    } catch {
      store.close?.();
      store = new MemoryHistoryStore();
      hist.memoryOnly = true;
    }
  }
  history = new FlashHistory(store);
  return history;
}

const ready = (): Promise<FlashHistory> => (history ? Promise.resolve(history) : (opening ??= openHistory()));

/** Switches to memory after a storage failure, keeping what is already loaded. */
async function fallToMemory(): Promise<FlashHistory> {
  const keep = hist.records.slice();
  const memory = new FlashHistory(new MemoryHistoryStore());
  for (const r of keep) await memory.record(r);
  history = memory;
  hist.memoryOnly = true;
  return memory;
}

export async function initHistory(): Promise<void> {
  const h = await ready();
  try {
    hist.records = await h.query({});
  } catch (e) {
    hist.error = e instanceof Error ? e.message : String(e);
  }
  hist.ready = true;
}

export async function reloadHistory(): Promise<void> {
  const h = await ready();
  hist.records = await h.query({});
}

/** Adds one record. Never throws for storage problems (falls back to memory). */
export async function recordHistory(record: NewHistoryRecord): Promise<HistoryRecord | undefined> {
  let h = await ready();
  let saved: HistoryRecord | undefined;
  try {
    saved = await h.record(record);
  } catch {
    h = await fallToMemory();
    try {
      saved = await h.record(record);
    } catch {
      return undefined;
    }
  }
  if (hist.ready) hist.records = [saved, ...hist.records.filter((r) => r.id !== saved!.id)].sort((a, b) => b.startedAt - a.startedAt);
  return saved;
}

export async function saveNotes(id: string, notes: string): Promise<void> {
  const h = await ready();
  const updated = await h.updateNotes(id, notes);
  if (updated) hist.records = hist.records.map((r) => (r.id === id ? updated : r));
}

export async function deleteRecord(id: string): Promise<void> {
  const h = await ready();
  await h.remove(id);
  hist.records = hist.records.filter((r) => r.id !== id);
}

export async function deleteMatching(query: HistoryQuery): Promise<number> {
  const h = await ready();
  const n = await h.removeMatching(query);
  await reloadHistory();
  return n;
}

export async function deleteAll(): Promise<void> {
  const h = await ready();
  await h.clear();
  hist.records = [];
}

const stamp = (): string => stampForFile(new Date());

export async function exportHistoryCsv(query: HistoryQuery): Promise<void> {
  const h = await ready();
  downloadBlob(csvBlob(await h.exportCsv(query)), `flashnode_historial_${stamp()}.csv`);
}

export async function exportHistoryJson(query: HistoryQuery): Promise<void> {
  const h = await ready();
  downloadText(await h.exportJson(query), `flashnode_historial_${stamp()}.json`, 'application/json');
}

/** Merges a JSON export (existing ids are skipped). Throws with a plain message when the file is not valid. */
export async function importHistoryJson(text: string): Promise<{ added: number; skipped: number }> {
  const h = await ready();
  const result = await h.importJson(text);
  await reloadHistory();
  return result;
}

/**
 * Records flashes made in the Flash tab (it keeps its own job list in `fw.jobs`; this watches it, so that tab does
 * not need to know about the history). Returns the stop function. Call once.
 */
let recorder: (() => void) | undefined;

export function startHistoryRecorder(): () => void {
  if (recorder) return recorder;
  let seen = fw.jobs.length;
  const startedAt = new Map<string, number>();
  const offManager = manager.subscribe((event) => {
    if (event.type === 'session' && event.event.type === 'phase' && event.event.phase === 'flashing') startedAt.set(event.session.id, Date.now());
  });
  const stopEffect = $effect.root(() => {
    $effect(() => {
      const total = fw.jobs.length;
      if (total <= seen) {
        seen = total;
        return;
      }
      const fresh = fw.jobs.slice(seen, total);
      seen = total;
      for (const job of fresh) {
        const session = manager.sessions.find((s) => s.info?.mac === job.mac && s.info?.mac !== undefined);
        const begin = (session ? startedAt.get(session.id) : undefined) ?? Date.now();
        const ended = Date.parse(job.timestamp);
        const sha = job.firmwareSha256.split(' + ')[0] ?? '';
        const outcome = job.result === 'ok' ? 'ok' : job.result === 'cancelled' ? 'cancelled' : 'failed';
        const source: HistorySource = fw.source === 'catalog' ? 'catalog' : 'file';
        void recordHistory({
          mac: job.mac,
          chip: job.chip,
          firmwareName: job.firmwareName,
          ...(/^[0-9a-f]{64}$/i.test(sha) ? { firmwareSha256: sha } : {}),
          source,
          startedAt: begin,
          durationMs: Math.max(0, (Number.isFinite(ended) ? ended : Date.now()) - begin),
          outcome,
          ...(job.error ? { error: job.error } : {}),
        });
      }
    });
  });
  recorder = () => {
    offManager();
    stopEffect();
    recorder = undefined;
  };
  return recorder;
}

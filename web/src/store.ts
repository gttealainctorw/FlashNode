/** Application state plus a tiny topic-based change notifier. No framework: views subscribe to topics. */
import type { CatalogEntry } from './catalog';
import type { BoardInfo, Device } from './lib/device';
import type { PlanPart, PlanReport } from './lib/image';
import { Log } from './lib/log';
import { SerialMonitor } from './lib/monitor';
import { TermBuffer } from './lib/term';
import { DEFAULT_BAUD } from './lib/device';

export type Topic = 'support' | 'board' | 'firmware' | 'rows' | 'plan' | 'flash' | 'progress' | 'monitor' | 'monitor-data' | 'lang';

const listeners = new Map<Topic, Set<() => void>>();

export function on(topic: Topic | Topic[], fn: () => void): void {
  for (const t of Array.isArray(topic) ? topic : [topic]) {
    if (!listeners.has(t)) listeners.set(t, new Set());
    listeners.get(t)!.add(fn);
  }
}

export function emit(...topics: Topic[]): void {
  for (const t of topics) for (const fn of listeners.get(t) ?? []) fn();
}

/** A translatable message with parameters (never pre-rendered text, so it follows language changes). */
export interface Problem {
  readonly key: string;
  readonly params?: Record<string, string | number>;
}

export interface CustomRow {
  readonly id: number;
  name: string;
  size: number;
  offsetText: string;
  data?: Uint8Array;
  sha256?: string;
  loading: boolean;
  /** Path expected by flasher_args.json but not provided yet. */
  missingPath?: string;
  problem?: Problem;
}

export interface CatalogImageState {
  entryId: string;
  status: 'loading' | 'verified' | 'failed';
  received: number;
  total: number;
  data?: Uint8Array;
  sha256?: string;
  failure?: Problem;
}

export interface PlanState {
  parts: PlanPart[];
  hashes: string[];
  report: PlanReport | null;
  problems: Problem[];
  ready: boolean;
}

export type FlashPhaseState = 'idle' | 'connect' | 'erase' | 'write' | 'reset';

export interface FlashState {
  running: boolean;
  phase: FlashPhaseState;
  overall: number;
  parts: number[];
  done: boolean;
  /** What was flashed, for the success message. */
  doneKind?: 'catalog' | 'custom';
  error?: Problem;
}

export interface MonitorState {
  status: 'closed' | 'opening' | 'open';
  error?: Problem;
}

export interface State {
  supported: boolean;
  secure: boolean;
  device: Device | undefined;
  info: BoardInfo | undefined;
  connecting: boolean;
  connectError: Problem | undefined;
  catalog: CatalogEntry[];
  source: 'catalog' | 'custom';
  catalogId: string | undefined;
  catalogImage: CatalogImageState | undefined;
  rows: CustomRow[];
  notices: Problem[];
  plan: PlanState;
  options: { eraseAll: boolean; eraseTouched: boolean; baud: number };
  flash: FlashState;
  monitor: MonitorState;
}

export const log = new Log();
export const term = new TermBuffer();
export const monitorRef: { current: SerialMonitor | undefined } = { current: undefined };

export const state: State = {
  supported: typeof navigator !== 'undefined' && 'serial' in navigator,
  secure: typeof isSecureContext === 'undefined' ? true : isSecureContext,
  device: undefined,
  info: undefined,
  connecting: false,
  connectError: undefined,
  catalog: [],
  source: 'catalog',
  catalogId: undefined,
  catalogImage: undefined,
  rows: [],
  notices: [],
  plan: { parts: [], hashes: [], report: null, problems: [], ready: false },
  options: { eraseAll: true, eraseTouched: false, baud: DEFAULT_BAUD },
  flash: { running: false, phase: 'idle', overall: 0, parts: [], done: false },
  monitor: { status: 'closed' },
};

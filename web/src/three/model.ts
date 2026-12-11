// State machine and per-phase animation targets (pure, no three.js).
import { formFactorForChip } from './chips';
import { clamp01 } from './anim';
import type { FormFactor, StagePhase, StageState } from './types';

export interface ResolvedState {
  phase: StagePhase;
  chip: string | undefined;
  formFactor: FormFactor;
  progress: number;
  flashSizeMB: number | undefined;
  psramMB: number | undefined;
}

export interface StateDiff {
  phase: boolean;
  chip: boolean;
  formFactor: boolean;
  progress: boolean;
  memory: boolean;
  any: boolean;
}

const PHASES: readonly StagePhase[] = ['idle', 'connecting', 'detected', 'flashing', 'verifying', 'done', 'error'];
const FORM_FACTORS: readonly FormFactor[] = ['devkit-wide', 'devkit-narrow', 'mini'];

export function isPhase(v: unknown): v is StagePhase {
  return typeof v === 'string' && (PHASES as readonly string[]).includes(v);
}

const positive = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);

export function sanitizeProgress(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? clamp01(v) : 0;
}

/** Merges partial updates into a fully resolved state and reports what changed. */
export class StageModel {
  state: ResolvedState = {
    phase: 'idle',
    chip: undefined,
    formFactor: 'devkit-narrow',
    progress: 0,
    flashSizeMB: undefined,
    psramMB: undefined,
  };
  private explicitFF: FormFactor | undefined;

  apply(patch: Partial<StageState>): StateDiff {
    const prev = this.state;
    const next: ResolvedState = { ...prev };
    if ('phase' in patch && isPhase(patch.phase)) next.phase = patch.phase;
    if ('chip' in patch) {
      const c = typeof patch.chip === 'string' ? patch.chip.trim() : '';
      next.chip = c || undefined;
    }
    if ('formFactor' in patch) {
      this.explicitFF = patch.formFactor && FORM_FACTORS.includes(patch.formFactor) ? patch.formFactor : undefined;
    }
    next.formFactor = this.explicitFF ?? (next.chip ? formFactorForChip(next.chip) : prev.formFactor);
    if ('progress' in patch) next.progress = sanitizeProgress(patch.progress);
    if ('flashSizeMB' in patch) next.flashSizeMB = positive(patch.flashSizeMB);
    if ('psramMB' in patch) next.psramMB = positive(patch.psramMB);
    // Entering a phase that restarts a task clears stale progress.
    if (next.phase !== prev.phase && (next.phase === 'idle' || next.phase === 'connecting' || next.phase === 'detected') && !('progress' in patch)) {
      next.progress = 0;
    }
    if (next.phase === 'done' && !('progress' in patch)) next.progress = 1;

    const diff: StateDiff = {
      phase: next.phase !== prev.phase,
      chip: next.chip !== prev.chip,
      formFactor: next.formFactor !== prev.formFactor,
      progress: next.progress !== prev.progress,
      memory: next.flashSizeMB !== prev.flashSizeMB || next.psramMB !== prev.psramMB,
      any: false,
    };
    diff.any = diff.phase || diff.chip || diff.formFactor || diff.progress || diff.memory;
    this.state = next;
    return diff;
  }
}

export type LedMode = 'off' | 'steady' | 'blink' | 'breathe';
export type Tone = 'accent' | 'ok' | 'err' | 'info';
export type Pose = 'idle' | 'work' | 'settled';

export interface Targets {
  cablePlugged: boolean;
  powerLed: number;
  userLed: { mode: LedMode; tone: Tone; level: number; hz: number };
  /** Energy of the pulses travelling along the traces (0..1). */
  flow: number;
  /** +1 = USB to module, -1 = module to USB (read back). */
  flowDir: 1 | -1;
  /** mm/s of the travelling pulses. */
  flowSpeed: number;
  ring: number;
  ringTone: Tone;
  sweep: number;
  spin: boolean;
  pose: Pose;
}

/** Per-phase targets (spec 2.2 table). */
export function deriveTargets(phase: StagePhase): Targets {
  const base: Targets = {
    cablePlugged: true,
    powerLed: 1,
    userLed: { mode: 'off', tone: 'info', level: 0, hz: 0 },
    flow: 0,
    flowDir: 1,
    flowSpeed: 26,
    ring: 0,
    ringTone: 'accent',
    sweep: 0,
    spin: false,
    pose: 'work',
  };
  switch (phase) {
    case 'idle':
      return { ...base, cablePlugged: false, powerLed: 0, spin: true, pose: 'idle' };
    case 'connecting':
      return { ...base, userLed: { mode: 'breathe', tone: 'info', level: 0.9, hz: 0.9 }, flow: 0.22, flowSpeed: 16 };
    case 'detected':
      return { ...base, userLed: { mode: 'steady', tone: 'info', level: 0.75, hz: 0 }, flow: 0.1, flowSpeed: 12 };
    case 'flashing':
      return { ...base, userLed: { mode: 'blink', tone: 'accent', level: 1, hz: 3.2 }, flow: 1, flowSpeed: 34, ring: 1 };
    case 'verifying':
      return { ...base, userLed: { mode: 'blink', tone: 'info', level: 1, hz: 5 }, flow: 0.75, flowDir: -1, flowSpeed: 30, ring: 1, sweep: 1 };
    case 'done':
      return { ...base, userLed: { mode: 'steady', tone: 'ok', level: 1, hz: 0 }, ring: 0.55, ringTone: 'ok', pose: 'settled' };
    case 'error':
      return { ...base, userLed: { mode: 'steady', tone: 'err', level: 1, hz: 0 }, ring: 0.5, ringTone: 'err' };
  }
}

/** LED brightness (0..1) for a mode at time `t` seconds. */
export function ledLevel(led: Targets['userLed'], t: number): number {
  switch (led.mode) {
    case 'off':
      return 0;
    case 'steady':
      return led.level;
    case 'blink': {
      // Soft square wave: mostly on/off with short ramps.
      const s = Math.sin(t * led.hz * Math.PI * 2);
      return led.level * clamp01(0.5 + s * 1.6);
    }
    case 'breathe':
      return led.level * (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * led.hz * Math.PI * 2)));
  }
}

/** Does this phase need continuous frames (as opposed to only while values are easing)? */
export function isContinuous(phase: StagePhase): boolean {
  return phase !== 'done' && phase !== 'error';
}

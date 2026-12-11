// FlashNode 3.0 - 3D board stage. Public API (spec 2.2).
//
// This file is deliberately tiny and free of three.js: it keeps the state, forwards it to the
// WebGL engine and loads that engine with a dynamic import() so the first paint never waits for it.
import { StageModel, type StateDiff } from './model';
import type { BoardStage, StageCallout, StageOptions, StageState, StageTheme } from './types';

export type {
  BoardStage,
  CalloutAnchor,
  FormFactor,
  StageCallout,
  StagePhase,
  StageState,
} from './types';
export { formFactorForChip } from './chips';

import type { EngineApi } from './engine';

let webglProbe: boolean | undefined;

/** True when a WebGL context can be created. Never throws; the result is cached. */
export function isWebGLAvailable(): boolean {
  if (webglProbe !== undefined) return webglProbe;
  try {
    if (typeof document === 'undefined' || typeof WebGLRenderingContext === 'undefined') return (webglProbe = false);
    const c = document.createElement('canvas');
    const gl = (c.getContext('webgl2') || c.getContext('webgl')) as WebGLRenderingContext | WebGL2RenderingContext | null;
    const ok = !!gl;
    try {
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      /* ignore */
    }
    webglProbe = ok;
  } catch {
    webglProbe = false;
  }
  return webglProbe;
}

export interface EngineInit {
  state: StageModel['state'];
  callouts: StageCallout[];
  theme: StageTheme;
}
export type EngineLoader = (canvas: HTMLCanvasElement, overlay: HTMLElement, opts: StageOptions, initial: EngineInit) => Promise<EngineApi>;

const loadEngine: EngineLoader = (canvas, overlay, opts, initial) => import('./engine').then((m) => m.createEngine(canvas, overlay, opts, initial));

const ALL_CHANGED: StateDiff = { phase: true, chip: true, formFactor: true, progress: true, memory: true, any: true };

/**
 * Creates the stage on `canvas`; HTML callouts go inside `overlay`. The canvas keeps a transparent
 * background so the page shows through. Safe to call before WebGL is known to work: if the engine
 * cannot start, the stage stays inert and `canvas.dataset.stage` becomes "unavailable".
 */
export function createBoardStage(
  canvas: HTMLCanvasElement,
  overlay: HTMLElement,
  opts: { reducedMotion?: boolean; theme?: 'dark' | 'light' } = {},
): BoardStage {
  return createBoardStageWith(loadEngine, canvas, overlay, opts);
}

/** Same as createBoardStage with an injectable engine loader (tests). */
export function createBoardStageWith(
  loader: EngineLoader,
  canvas: HTMLCanvasElement,
  overlay: HTMLElement,
  opts: StageOptions = {},
): BoardStage {
  const model = new StageModel();
  let callouts: StageCallout[] = [];
  let theme: StageTheme = opts.theme === 'light' ? 'light' : 'dark';
  let engine: EngineApi | null = null;
  let disposed = false;
  let failed = false;

  const reducedMotion =
    opts.reducedMotion ?? (typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)').matches : false);

  const ready: Promise<EngineApi> = Promise.resolve()
    .then(() => loader(canvas, overlay, { reducedMotion, theme }, { state: model.state, callouts, theme }))
    .then((e) => {
      if (disposed) {
        e.dispose();
        throw new Error('disposed');
      }
      engine = e;
      // Catch up with anything that changed while the engine was loading.
      e.setTheme(theme);
      e.setCallouts(callouts);
      e.apply(model.state, ALL_CHANGED);
      return e;
    });
  ready.catch((err: unknown) => {
    if (disposed) return;
    failed = true;
    canvas.dataset.stage = 'unavailable';
    try {
      canvas.dispatchEvent(new CustomEvent('fn-stage-unavailable', { detail: err }));
    } catch {
      /* ignore */
    }
    console.warn('[FlashNode] 3D board stage unavailable:', err instanceof Error ? err.message : err);
  });

  return {
    setState(patch: Partial<StageState>): void {
      if (disposed) return;
      const diff = model.apply(patch ?? {});
      if (engine && diff.any) engine.apply(model.state, diff);
    },
    setCallouts(c: StageCallout[]): void {
      if (disposed) return;
      callouts = Array.isArray(c) ? c.map((x) => ({ ...x })) : [];
      engine?.setCallouts(callouts);
    },
    setTheme(t: StageTheme): void {
      if (disposed) return;
      theme = t === 'light' ? 'light' : 'dark';
      engine?.setTheme(theme);
    },
    resize(): void {
      if (!disposed) engine?.resize();
    },
    async snapshot(width = 1200, height = 800): Promise<Blob> {
      if (disposed) throw new Error('Stage disposed');
      const e = await ready.catch(() => null);
      if (!e || failed || disposed) throw new Error('3D stage unavailable');
      const w = Math.max(16, Math.min(4096, Math.round(width)));
      const h = Math.max(16, Math.min(4096, Math.round(height)));
      return e.snapshot(w, h);
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      engine?.dispose();
      engine = null;
    },
  };
}

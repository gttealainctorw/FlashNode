// The WebGL engine behind createBoardStage(). Loaded lazily (dynamic import) so that three.js never
// weighs on the first paint. Everything stateful about rendering lives here; pure logic is elsewhere.
import {
  AgXToneMapping,
  Color,
  Matrix4,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from 'three';
import { Eased, angleDiff, damp, easeInCubic, easeInOutCubic, easeOutCubic, lerp, smoothstep } from './anim';
import { buildBoard, type BoardContext, type BoardModel } from './board';
import { CalloutLayer } from './callouts';
import { BASE_YAW, CameraRig } from './camera';
import { formatLabelLines, labelKey } from './chips';
import { createMaterials } from './materials';
import { deriveTargets, ledLevel, type ResolvedState, type StateDiff, type Targets, type Tone } from './model';
import { facesCamera, isInView, projectPoint } from './projection';
import { Resources } from './resources';
import { createStudio, type Studio } from './studio';
import { brushedRoughness, glowTexture } from './textures';
import type { CalloutAnchor, StageCallout, StageOptions, StageTheme } from './types';

export interface EngineApi {
  apply(state: ResolvedState, diff: StateDiff): void;
  setCallouts(c: StageCallout[]): void;
  setTheme(t: StageTheme): void;
  resize(): void;
  snapshot(width: number, height: number): Promise<Blob>;
  dispose(): void;
}

const FALLBACK = {
  dark: { accent: '#FF6A2A', ok: '#DCBB72', err: '#FF7B72', info: '#9CC4EC' },
  light: { accent: '#E24600', ok: '#A07C2C', err: '#B8231A', info: '#18579B' },
} as const;

const SPIN_SPEED = 0.26; // rad/s

function validCssColor(v: string): boolean {
  return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v) || /^(rgb|hsl)a?\(/i.test(v);
}

async function ensureFonts(): Promise<void> {
  const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
  if (!fonts?.load) return;
  const loads = Promise.all([
    fonts.load('700 40px "Geist Mono"'),
    fonts.load('400 40px "Geist Mono"'),
    fonts.load('700 40px "Instrument Sans"'),
  ]).catch(() => undefined);
  await Promise.race([loads, new Promise((r) => setTimeout(r, 900))]);
}

export async function createEngine(
  canvas: HTMLCanvasElement,
  overlay: HTMLElement,
  opts: StageOptions,
  initial: { state: ResolvedState; callouts: StageCallout[]; theme: StageTheme },
): Promise<EngineApi> {
  await ensureFonts();

  const reduced = !!opts.reducedMotion;
  const res = new Resources();
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = AgXToneMapping;
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  const scene = new Scene();
  const rig = new CameraRig();
  const glow = res.track(glowTexture());
  const brushed = res.track(brushedRoughness(maxAniso));
  const mats = createMaterials(res, brushed);
  const studio: Studio = createStudio(renderer, scene, glow, res);
  const ctx: BoardContext = { res, mats, brushed, glow, aniso: maxAniso };
  const callouts = new CalloutLayer(overlay);

  // ---- mutable state ------------------------------------------------------------------
  let disposed = false;
  let contextLost = false;
  let hidden = typeof document !== 'undefined' ? document.hidden : false;
  let offscreen = false;
  let raf = 0;
  let lastTs = 0;
  let t = 0;
  let width = 0;
  let height = 0;
  let snapNext = true;
  let state = initial.state;
  let targets: Targets = deriveTargets(state.phase);
  let theme: StageTheme = initial.theme;
  let board: BoardModel | null = null;
  let boardKey = '';
  let lastLabelKey = '';

  const cableE = new Eased(targets.cablePlugged ? 1 : 0);
  const spinE = new Eased(targets.spin && !reduced ? 1 : 0);
  const flowE = new Eased(targets.flow);
  const ringE = new Eased(targets.ring);
  const sweepE = new Eased(targets.sweep);
  const powerE = new Eased(targets.powerLed);
  const themeE = new Eased(initial.theme === 'light' ? 1 : 0);
  const popE = new Eased(1);
  const labelE = new Eased(0);
  // Exploded view: the first time a board shape is detected its layers lift apart for a moment, then settle.
  const explodeE = new Eased(0);
  const revealed = new Set<string>();
  let revealHold = 0;
  let firstBoard = true;
  const settle = { yaw: BASE_YAW, progress: state.progress, speed: targets.flowSpeed, dir: targets.flowDir as number, userLevel: 0 };
  let yaw = BASE_YAW;
  let flowPhaseHold = 0;
  const userColor = new Color('#5AB0FF');
  const powerColor = new Color('#ff3b30');
  const ringColor = new Color('#FFB020');
  const traceColor = new Color('#FFB020');
  const palette = { accent: new Color(), ok: new Color(), err: new Color(), info: new Color() };
  const white = new Color('#ffffff');

  function readVar(name: string, fallback: string): Color {
    try {
      const v = getComputedStyle(canvas).getPropertyValue(name).trim();
      if (v && validCssColor(v)) return new Color(v);
    } catch {
      /* no layout (tests) */
    }
    return new Color(fallback);
  }
  function refreshPalette(): void {
    const f = FALLBACK[theme];
    palette.accent.copy(readVar('--fn-accent', f.accent));
    palette.ok.copy(readVar('--fn-ok', f.ok));
    palette.err.copy(readVar('--fn-err', f.err));
    palette.info.copy(readVar('--fn-info', f.info));
  }
  const toneColor = (tone: Tone): Color => (tone === 'accent' ? palette.accent : tone === 'ok' ? palette.ok : tone === 'err' ? palette.err : palette.info);
  refreshPalette();

  // ---- helpers ------------------------------------------------------------------------
  const ease = (e: Eased, target: number, ms: number, fn = easeOutCubic): void => {
    if (reduced) e.snap(target);
    else e.set(target, ms, fn);
  };

  const exitE = new Eased(0);
  let exiting = false;
  function ensureBoard(): void {
    const key = state.formFactor;
    if (board && boardKey === key) return;
    if (board && !reduced && !exiting) {
      // Let the current board sink away first; update() swaps it when the exit finishes.
      exiting = true;
      exitE.snap(0);
      exitE.set(1, 420, easeInCubic);
      return;
    }
    if (exiting && exitE.value < 1) return;
    exiting = false;
    exitE.snap(0);
    const fresh = buildBoard(key, ctx);
    if (board) {
      scene.remove(board.root);
      board.dispose();
    }
    board = fresh;
    boardKey = key;
    scene.add(board.root);
    rig.dims = { halfL: board.halfL, halfW: board.halfW, height: board.height };
    lastLabelKey = '';
    popE.snap(reduced ? 1 : 0);
    ease(popE, 1, firstBoard ? 1100 : 900, easeOutCubic);
    firstBoard = false;
    board.setExplode(explodeE.value);
    snapNext = snapNext || false;
    syncBoardState();
  }

  function syncBoardState(): void {
    if (!board) return;
    const lines = formatLabelLines(state.chip, state.flashSizeMB, state.psramMB);
    const k = labelKey(lines);
    if (k !== lastLabelKey) {
      board.setLabel(lines);
      lastLabelKey = k;
      if (!reduced) {
        labelE.snap(0);
        labelE.set(1, 1100, easeInOutCubic);
      }
    }
    board.setMemory(state.flashSizeMB, state.psramMB);
  }

  function applyTargets(prevPhaseChanged: boolean): void {
    targets = deriveTargets(state.phase);
    const plugging = targets.cablePlugged;
    ease(cableE, plugging ? 1 : 0, plugging ? 1050 : 720, plugging ? easeInOutCubic : easeInCubic);
    ease(spinE, targets.spin && !reduced ? 1 : 0, 700, easeInOutCubic);
    ease(flowE, targets.flow, 500, easeOutCubic);
    ease(ringE, targets.ring, 600, easeOutCubic);
    ease(sweepE, targets.sweep, 450, easeOutCubic);
    ease(powerE, targets.powerLed, 300, easeOutCubic);
    if (prevPhaseChanged) refreshPalette();
  }
  applyTargets(false);
  ensureBoard();
  callouts.setTheme(theme);
  callouts.set(initial.callouts);

  // ---- sizing -------------------------------------------------------------------------
  const dprCap = 2;
  function measure(): { w: number; h: number } {
    let w = canvas.clientWidth;
    let h = canvas.clientHeight;
    if (!w || !h) {
      const r = canvas.parentElement?.getBoundingClientRect();
      w = Math.round(r?.width ?? 0) || canvas.width || 300;
      h = Math.round(r?.height ?? 0) || canvas.height || 200;
    }
    return { w: Math.max(1, Math.round(w)), h: Math.max(1, Math.round(h)) };
  }
  function resize(): void {
    const { w, h } = measure();
    const dpr = Math.min(window.devicePixelRatio || 1, dprCap);
    if (w === width && h === height && renderer.getPixelRatio() === dpr) return;
    width = w;
    height = h;
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    snapNext = true;
    invalidate();
  }

  // ---- projection of callouts ---------------------------------------------------------
  const viewProj = new Matrix4();
  const tmp = new Vector3();
  function projectCallouts(): void {
    if (!board || !callouts.hasItems) return;
    viewProj.multiplyMatrices(rig.camera.projectionMatrix, rig.camera.matrixWorldInverse);
    const cam = rig.camera.position;
    callouts.update(
      (anchor: CalloutAnchor) => {
        const obj = board?.anchors[anchor];
        if (!obj) return null;
        obj.getWorldPosition(tmp);
        const p = projectPoint(viewProj.elements, tmp.x, tmp.y, tmp.z, width, height);
        const ok = isInView(p, width, height, -6) && facesCamera([tmp.x, tmp.y, tmp.z], [0, 1, 0], [cam.x, cam.y, cam.z]);
        return { x: p.x, y: p.y, visible: ok };
      },
      width,
      height,
    );
  }

  // ---- per-frame update ---------------------------------------------------------------
  function update(dt: number): boolean {
    if (!board) return false;
    t += dt;
    let busy = false;
    for (const e of [cableE, spinE, flowE, ringE, sweepE, powerE, themeE, popE, labelE, explodeE, exitE]) busy = e.update(dt) || busy;
    if (exiting) {
      busy = true;
      if (exitE.value >= 1) ensureBoard();
    }
    if (revealHold > 0) {
      busy = true;
      revealHold -= dt;
      if (revealHold <= 0) ease(explodeE, 0, 1000, easeInOutCubic);
    }

    // Turntable / pose.
    const spinW = spinE.value;
    if (!reduced) {
      yaw += SPIN_SPEED * spinW * dt;
      const pull = 1 - spinW;
      if (pull > 0.001) yaw += angleDiff(BASE_YAW, yaw) * pull * (1 - Math.exp(-dt / 0.3));
      if (spinW > 0.001 || Math.abs(angleDiff(BASE_YAW, yaw)) > 0.002) busy = true;
    } else {
      yaw = BASE_YAW;
    }
    // Entrance: rises from below the floor, turning a little, and settles.
    const pv = popE.value;
    board.root.rotation.y = yaw + (1 - pv) * 0.9;
    const xv = exiting ? exitE.value : 0;
    board.root.position.y = -14 * (1 - pv) * (1 - pv) - 18 * xv;
    board.root.rotation.y -= xv * 0.5;
    board.root.scale.setScalar((0.86 + 0.14 * pv) * (1 - 0.14 * xv));
    board.setExplode(explodeE.value);
    rig.dims = { halfL: board.halfL, halfW: board.halfW, height: board.height + 16 * explodeE.value };

    // Theme.
    studio.setThemeMix(themeE.value);
    board.setShadowOpacity(lerp(0.62, 0.4, themeE.value));

    // Cable: slide in along the port axis with a small settling arc.
    const c = cableE.value;
    board.setCable(-72 * (1 - c), 4.5 * (1 - c) * (1 - c));

    // LEDs.
    const target = targets.userLed;
    const level = reduced ? (target.mode === 'off' ? 0 : target.level) : ledLevel(target, t);
    settle.userLevel = damp(settle.userLevel, level, reduced ? 0 : 0.03, dt);
    const wantTone = target.mode === 'off' ? userColor : toneColor(target.tone);
    userColor.lerp(wantTone, reduced ? 1 : 1 - Math.exp(-dt / 0.1));
    const power = powerE.value * smoothstep(0.86, 1, c);
    board.setLeds(power, settle.userLevel * smoothstep(0.9, 1, c), userColor, powerColor);
    if (target.mode === 'blink' || target.mode === 'breathe') busy = true;
    if (Math.abs(settle.userLevel - level) > 0.004) busy = true;

    // Pulses along the traces.
    traceColor.copy(palette.accent);
    if (state.phase === 'verifying') traceColor.lerp(palette.info, 0.55);
    settle.speed = damp(settle.speed, targets.flowSpeed, 0.3, dt);
    settle.dir = targets.flowDir;
    const flow = flowE.value;
    if (reduced) {
      flowPhaseHold = 17;
      board.trace.update(0, flow, 1, 0, flow * 0.28, traceColor);
      board.trace.material.uniforms.uPhase!.value = flowPhaseHold;
    } else {
      board.trace.update(dt, flow, settle.dir as 1 | -1, settle.speed, flow * 0.18, traceColor);
    }
    if (flow > 0.003 && !reduced) busy = true;

    // Progress ring.
    ringColor.copy(toneColor(targets.ringTone));
    const wantProgress = state.phase === 'done' ? 1 : state.progress;
    settle.progress = reduced ? wantProgress : damp(settle.progress, wantProgress, 0.16, dt);
    if (Math.abs(settle.progress - wantProgress) > 0.002) busy = true;
    board.ring.update(t, settle.progress, ringE.value, ringColor);
    if (ringE.value > 0.01 && state.phase === 'flashing' && !reduced) busy = true;

    // Light sweep over the shield: loops while verifying, one pass when the label changes.
    let sweepPos = -1;
    let sweepAmp = 0;
    if (!reduced) {
      if (sweepE.value > 0.01) {
        sweepPos = ((t * 0.62) % 1.9) - 0.45;
        sweepAmp = sweepE.value;
        busy = true;
      } else if (labelE.active) {
        const k = labelE.value;
        sweepPos = -0.35 + 1.7 * k;
        sweepAmp = Math.sin(Math.PI * Math.min(1, k)) * 0.9;
      }
    }
    board.sweep.update(sweepPos, sweepAmp, white);

    // Camera.
    const moving = rig.update(dt, { pose: targets.pose, spinWeight: spinW, yaw, aspect: width / Math.max(1, height), snap: snapNext || reduced });
    snapNext = false;
    return busy || moving;
  }

  function renderFrame(): void {
    if (!board) return;
    renderer.render(scene, rig.camera);
    projectCallouts();
  }

  function frame(now: number): void {
    raf = 0;
    if (disposed || contextLost || hidden || offscreen) return;
    const dt = lastTs ? Math.min(0.1, Math.max(0, (now - lastTs) / 1000)) : 1 / 60;
    lastTs = now;
    const keep = update(dt);
    renderFrame();
    if (keep) schedule();
    else lastTs = 0;
  }

  function schedule(): void {
    if (raf || disposed || contextLost || hidden || offscreen) return;
    raf = requestAnimationFrame(frame);
  }
  function invalidate(): void {
    schedule();
  }

  // ---- listeners ----------------------------------------------------------------------
  const onVisibility = (): void => {
    hidden = document.hidden;
    if (hidden) {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      lastTs = 0;
    } else {
      lastTs = 0;
      invalidate();
    }
  };
  document.addEventListener('visibilitychange', onVisibility);

  const onPointer = (ev: PointerEvent): void => {
    if (reduced || hidden) return;
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const nx = ((ev.clientX - (r.left + r.width / 2)) / (r.width * 0.8)) * 1;
    const ny = ((ev.clientY - (r.top + r.height / 2)) / (r.height * 0.8)) * 1;
    rig.parallax.x = Math.max(-1, Math.min(1, nx));
    rig.parallax.y = Math.max(-1, Math.min(1, ny));
    invalidate();
  };
  const onLeave = (): void => {
    rig.parallax.x = 0;
    rig.parallax.y = 0;
    invalidate();
  };
  window.addEventListener('pointermove', onPointer, { passive: true });
  document.documentElement.addEventListener('pointerleave', onLeave);

  const onLost = (ev: Event): void => {
    ev.preventDefault();
    contextLost = true;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  };
  const onRestored = (): void => {
    contextLost = false;
    snapNext = true;
    invalidate();
  };
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);

  let ro: ResizeObserver | undefined;
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(() => resize());
    ro.observe(canvas);
  } else {
    window.addEventListener('resize', resize);
  }
  let io: IntersectionObserver | undefined;
  if (typeof IntersectionObserver !== 'undefined') {
    io = new IntersectionObserver((entries) => {
      const last = entries[entries.length - 1];
      if (!last) return;
      offscreen = !last.isIntersecting;
      if (!offscreen) {
        lastTs = 0;
        invalidate();
      }
    });
    io.observe(canvas);
  }

  resize();
  studio.setThemeMix(themeE.value);
  canvas.dataset.stage = 'ready';
  invalidate();

  // ---- public API ---------------------------------------------------------------------
  return {
    apply(next, diff) {
      state = next;
      if (diff.formFactor) ensureBoard();
      if ((diff.chip || diff.memory) && !exiting) syncBoardState();
      if (diff.phase) applyTargets(true);
      if (diff.phase && state.phase === 'detected' && !reduced && !revealed.has(state.formFactor)) {
        revealed.add(state.formFactor);
        ease(explodeE, 1, 1100, easeInOutCubic);
        revealHold = 2.4;
      }
      invalidate();
    },
    setCallouts(c) {
      callouts.set(c);
      invalidate();
    },
    setTheme(next) {
      theme = next;
      callouts.setTheme(next);
      ease(themeE, next === 'light' ? 1 : 0, 450, easeInOutCubic);
      refreshPalette();
      invalidate();
      // Design tokens usually switch right after this call; read them again on the next frame.
      requestAnimationFrame(() => {
        if (disposed) return;
        refreshPalette();
        invalidate();
      });
    },
    resize() {
      width = 0;
      resize();
    },
    snapshot(w, h) {
      return new Promise<Blob>((resolve, reject) => {
        if (disposed || !board) return reject(new Error('Stage is not available'));
        const prevSize = { w: width, h: height };
        const prevDpr = renderer.getPixelRatio();
        try {
          renderer.setPixelRatio(1);
          renderer.setSize(w, h, false);
          rig.update(0, { pose: targets.pose, spinWeight: spinE.value, yaw, aspect: w / h, snap: true });
          renderer.render(scene, rig.camera);
          canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not encode the snapshot'))), 'image/png');
        } catch (err) {
          reject(err instanceof Error ? err : new Error(String(err)));
        } finally {
          renderer.setPixelRatio(prevDpr);
          renderer.setSize(prevSize.w, prevSize.h, false);
          snapNext = true;
          invalidate();
        }
      });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pointermove', onPointer);
      window.removeEventListener('resize', resize);
      document.documentElement.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      ro?.disconnect();
      io?.disconnect();
      callouts.dispose();
      if (board) {
        scene.remove(board.root);
        board.dispose();
        board = null;
      }
      studio.dispose();
      res.dispose();
      // The canvas belongs to the caller and may be reused for a new stage, so the context is kept
      // (forceContextLoss would make it unusable). All GPU objects are released by renderer.dispose().
      renderer.dispose();
      delete canvas.dataset.stage;
    },
  };
}

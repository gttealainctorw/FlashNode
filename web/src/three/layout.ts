// Board geometry description (pure data + math, no three.js). Units are millimetres.
// Axes: +x runs from the USB end towards the antenna, +y is up, +z points at the viewer.
// The PCB occupies y in [0, thickness]; components start at y = thickness.
import type { CalloutAnchor, FormFactor } from './types';

export const PITCH = 2.54;
export const PCB_T = 1.6;

export interface Rect {
  /** Centre. */
  x: number;
  z: number;
  /** Size along x / z. */
  w: number;
  d: number;
}

export interface ModuleSpec extends Rect {
  shieldW: number;
  shieldD: number;
  shieldH: number;
  subH: number;
  /** Bare antenna area (module PCB without shield). */
  antennaW: number;
  /** Shield centre relative to the module centre (x). */
  shieldDX: number;
}

export interface UsbSpec {
  /** x of the shell's open end. */
  frontX: number;
  backX: number;
  /** z of every receptacle. */
  zs: number[];
  /** Receptacle the cable plugs into. */
  plugIndex: number;
}

export interface PinSpec {
  perRow: number;
  rowZ: number;
  xs: number[];
  plastic: boolean;
}

export interface BoardSpec {
  ff: FormFactor;
  length: number;
  width: number;
  corner: number;
  /** How far the module's antenna hangs past the PCB end. */
  overhang: number;
  pins: PinSpec;
  module: ModuleSpec;
  usb: UsbSpec;
  bridge?: Rect;
  flash?: Rect;
  psram?: Rect;
  button: { w: number; d: number; boot: { x: number; z: number }; en: { x: number; z: number } };
  led: { power: { x: number; z: number }; user: { x: number; z: number } };
}

function pinXs(perRow: number): number[] {
  const half = ((perRow - 1) * PITCH) / 2;
  return Array.from({ length: perRow }, (_, i) => round3(-half + i * PITCH));
}
const round3 = (v: number): number => Math.round(v * 1000) / 1000;

function makeModule(cx: number, cz: number, w: number, d: number, shieldW: number, shieldD: number, shieldH: number): ModuleSpec {
  const shieldLeft = -w / 2 + 0.5;
  return {
    x: cx,
    z: cz,
    w,
    d,
    shieldW,
    shieldD,
    shieldH,
    subH: 0.8,
    antennaW: w - shieldW - 0.5 - 0.3,
    shieldDX: shieldLeft + shieldW / 2,
  };
}

const SPECS: Record<FormFactor, BoardSpec> = (() => {
  // devkit-wide: classic ESP32 DevKitC (2 x 19 pins).
  const wideL = 54.4;
  const wide: BoardSpec = {
    ff: 'devkit-wide',
    length: wideL,
    width: 27.9,
    corner: 1.5,
    overhang: 3,
    pins: { perRow: 19, rowZ: 11.43, xs: pinXs(19), plastic: true },
    module: makeModule(wideL / 2 - 25.5 / 2 + 3, 0, 25.5, 18, 18.7, 16.9, 2.2),
    usb: { frontX: -wideL / 2 - 1.4, backX: -wideL / 2 - 1.4 + 7.3, zs: [0], plugIndex: 0 },
    bridge: { x: -16.8, z: 0, w: 5, d: 5 },
    flash: { x: -7.5, z: -3.2, w: 5.1, d: 4 },
    psram: { x: -7.5, z: 3.2, w: 5.1, d: 4 },
    button: { w: 4, d: 3, boot: { x: -9.5, z: 7.4 }, en: { x: -9.5, z: -7.4 } },
    led: { power: { x: -12.8, z: -3.6 }, user: { x: -12.8, z: 3.6 } },
  };

  // devkit-narrow: ESP32-S3 / C6 DevKitC style (2 x 22 pins, two USB-C).
  const narrowL = 70;
  const narrow: BoardSpec = {
    ff: 'devkit-narrow',
    length: narrowL,
    width: 25.4,
    corner: 1.5,
    overhang: 3,
    pins: { perRow: 22, rowZ: 11.43, xs: pinXs(22), plastic: true },
    module: makeModule(narrowL / 2 - 25.5 / 2 + 3, 0, 25.5, 18, 18.7, 16.9, 2.2),
    usb: { frontX: -narrowL / 2 - 1.4, backX: -narrowL / 2 - 1.4 + 7.3, zs: [-5.2, 5.2], plugIndex: 1 },
    bridge: { x: -24.2, z: 5.2, w: 5, d: 5 },
    flash: { x: -14.5, z: -4.5, w: 5.1, d: 4 },
    psram: { x: -8, z: -4.5, w: 5.1, d: 4 },
    button: { w: 4, d: 3, boot: { x: -17.5, z: 8.4 }, en: { x: -17.5, z: -8.4 } },
    led: { power: { x: -19.5, z: -2 }, user: { x: -19.5, z: 1 } },
  };

  // mini: SuperMini / Zero style (2 x 8 pins, single USB-C, chip antenna side).
  const miniL = 24;
  const mini: BoardSpec = {
    ff: 'mini',
    length: miniL,
    width: 18,
    corner: 1.2,
    overhang: 0,
    pins: { perRow: 8, rowZ: 7.62, xs: pinXs(8), plastic: false },
    module: makeModule(miniL / 2 - 13.2 / 2 - 0.5, 0, 13.2, 11.6, 9.2, 10.4, 1.6),
    usb: { frontX: -miniL / 2 - 1.2, backX: -miniL / 2 - 1.2 + 6.2, zs: [0], plugIndex: 0 },
    button: { w: 2.6, d: 2, boot: { x: -9, z: 5.7 }, en: { x: -9, z: -5.7 } },
    led: { power: { x: -4.3, z: -2.8 }, user: { x: -4.3, z: 2.8 } },
  };
  return { 'devkit-wide': wide, 'devkit-narrow': narrow, mini };
})();

export function boardSpec(ff: FormFactor): BoardSpec {
  return SPECS[ff] ?? SPECS['devkit-narrow'];
}

/** x extent used for framing: the PCB plus module overhang. The cable plug is left out on purpose, it is just margin. */
export function boardExtents(spec: BoardSpec): { minX: number; maxX: number; centerX: number; halfW: number; halfL: number } {
  const minX = -spec.length / 2 - 1.2;
  const maxX = spec.length / 2 + spec.overhang;
  return { minX, maxX, centerX: (minX + maxX) / 2, halfW: spec.width / 2, halfL: (maxX - minX) / 2 };
}

export interface PinPos {
  x: number;
  z: number;
  row: 0 | 1;
  index: number;
}

/** Every header pin of the board (row 0 at -z, row 1 at +z). */
export function pinLayout(spec: BoardSpec): PinPos[] {
  const out: PinPos[] = [];
  for (const row of [0, 1] as const) {
    spec.pins.xs.forEach((x, index) => out.push({ x, z: (row === 0 ? -1 : 1) * spec.pins.rowZ, row, index }));
  }
  return out;
}

export const rectLeft = (r: Rect): number => r.x - r.w / 2;
export const rectRight = (r: Rect): number => r.x + r.w / 2;
export const rectBack = (r: Rect): number => r.z - r.d / 2;
export const rectFront = (r: Rect): number => r.z + r.d / 2;

export function rectsOverlap(a: Rect, b: Rect, margin = 0): boolean {
  return (
    Math.abs(a.x - b.x) < (a.w + b.w) / 2 + margin &&
    Math.abs(a.z - b.z) < (a.d + b.d) / 2 + margin
  );
}

/** Footprints of the large parts, used for overlap tests and to scatter passives around them. */
export function footprints(spec: BoardSpec): Record<string, Rect> {
  const out: Record<string, Rect> = {
    module: { x: spec.module.x, z: spec.module.z, w: spec.module.w, d: spec.module.d },
    boot: { x: spec.button.boot.x, z: spec.button.boot.z, w: spec.button.w, d: spec.button.d },
    en: { x: spec.button.en.x, z: spec.button.en.z, w: spec.button.w, d: spec.button.d },
    ledPower: { x: spec.led.power.x, z: spec.led.power.z, w: 2, d: 1.25 },
    ledUser: { x: spec.led.user.x, z: spec.led.user.z, w: 2, d: 1.25 },
  };
  const usbDepth = spec.usb.backX - spec.usb.frontX;
  spec.usb.zs.forEach((z, i) => {
    out[`usb${i}`] = { x: spec.usb.frontX + usbDepth / 2, z, w: usbDepth, d: 8.94 };
  });
  if (spec.bridge) out.bridge = spec.bridge;
  if (spec.flash) out.flash = spec.flash;
  if (spec.psram) out.psram = spec.psram;
  if (spec.pins.plastic) {
    const len = spec.pins.perRow * PITCH;
    out.headerA = { x: 0, z: -spec.pins.rowZ, w: len, d: PITCH };
    out.headerB = { x: 0, z: spec.pins.rowZ, w: len, d: PITCH };
  }
  return out;
}

export type Pt = [number, number];

export interface TracePath {
  points: Pt[];
  width: number;
  /** 0 = USB -> module data lanes (primary), 1 = module -> header fan-out. */
  kind: 0 | 1;
}

/** Horizontal run, 45 degree jog, horizontal run. */
export function route45(from: Pt, to: Pt, midX: number): Pt[] {
  const dz = to[1] - from[1];
  const jog = Math.abs(dz);
  const x1 = Math.min(Math.max(midX - jog / 2, from[0]), to[0] - jog);
  if (Math.abs(dz) < 1e-6 || x1 + jog > to[0]) return [from, to];
  return [from, [x1, from[1]], [x1 + jog, to[1]], to];
}

/** Copper traces drawn on the PCB and lit by the flowing-pulse shader. */
export function tracePaths(spec: BoardSpec): TracePath[] {
  const paths: TracePath[] = [];
  const m = spec.module;
  const modLeft = rectLeft(m);
  const usbZ = spec.usb.zs[spec.usb.plugIndex] ?? 0;
  const laneZ = [-1.05, -0.35, 0.35, 1.05];
  const pitchIn = 0.7;

  if (spec.bridge) {
    const b = spec.bridge;
    const inZ = [-1.5, -0.5, 0.5, 1.5].map((z) => usbZ + z);
    const bridgeIn: Pt[] = [-1.5, -0.5, 0.5, 1.5].map((z) => [rectLeft(b), b.z + z * 0.8]);
    const bridgeOut: Pt[] = [-2, -0.7, 0.7, 2].map((z) => [rectRight(b), b.z + z]);
    laneZ.forEach((lz, i) => {
      const a = bridgeIn[i];
      const o = bridgeOut[i];
      if (!a || !o) return;
      const pre = route45([spec.usb.backX, inZ[i] ?? usbZ], a, (spec.usb.backX + a[0]) / 2);
      const post = route45(o, [modLeft, lz], (o[0] + modLeft) / 2 - (i - 1.5) * 1.4);
      // The line passes underneath the USB-UART bridge, so the pulse keeps travelling.
      paths.push({ points: [...pre, a, o, ...post.slice(0)], width: i === 0 ? 0.42 : 0.3, kind: 0 });
    });
  } else {
    laneZ.forEach((lz, i) => {
      const zin = usbZ + (i - 1.5) * pitchIn * 1.4;
      paths.push({ points: route45([spec.usb.backX, zin], [modLeft, lz], (spec.usb.backX + modLeft) / 2), width: i === 0 ? 0.42 : 0.3, kind: 0 });
    });
  }

  // Fan-out from the module to the header pads, nearest pins first (outer lanes), so lanes never cross.
  const padInset = 0.95;
  for (const sign of [-1, 1] as const) {
    const near = spec.pins.xs.map((x, i) => ({ x, i })).filter((p) => p.x < modLeft - 0.3);
    near.sort((a, b) => b.x - a.x);
    const laneOuter = m.d / 2 + 0.6;
    const laneStep = Math.min(0.45, (laneOuter - 3.2) / Math.max(1, near.length));
    near.forEach((p, rank) => {
      const lane = laneOuter - rank * laneStep;
      const zPad = sign * (spec.pins.rowZ - padInset);
      const pts: Pt[] = [
        [modLeft + 0.3, sign * lane],
        [p.x, sign * lane],
        [p.x, zPad],
      ];
      paths.push({ points: pts, width: 0.2, kind: 1 });
    });
    spec.pins.xs.forEach((x) => {
      if (x < modLeft - 0.3 || x > modLeft + m.w - m.antennaW - 1.2) return;
      const zEdge = sign * (m.d / 2 - 0.2);
      paths.push({ points: [[x, zEdge], [x, sign * (spec.pins.rowZ - padInset)]], width: 0.2, kind: 1 });
    });
  }
  return paths;
}

export function pathLength(points: Pt[]): number {
  let len = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a && b) len += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return len;
}

export interface Passive {
  x: number;
  z: number;
  /** 0 = capacitor (tan), 1 = resistor (black). */
  kind: 0 | 1;
  /** Rotated 90 degrees about y. */
  rot: boolean;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic scatter of 0603 passives on free board area. */
export function scatterPassives(spec: BoardSpec, count?: number): Passive[] {
  const seed = spec.ff === 'mini' ? 7 : spec.ff === 'devkit-wide' ? 21 : 42;
  const rnd = mulberry32(seed);
  const target = count ?? (spec.ff === 'mini' ? 12 : spec.ff === 'devkit-wide' ? 30 : 40);
  const fps = Object.values(footprints(spec));
  const out: Passive[] = [];
  const halfL = spec.length / 2 - 1.4;
  const halfW = spec.width / 2 - 1.4;
  let guard = 0;
  while (out.length < target && guard++ < target * 60) {
    const x = (rnd() * 2 - 1) * halfL;
    const z = (rnd() * 2 - 1) * halfW;
    const rot = rnd() < 0.5;
    const cand: Rect = { x, z, w: rot ? 0.9 : 1.7, d: rot ? 1.7 : 0.9 };
    if (fps.some((f) => rectsOverlap(cand, f, 0.5))) continue;
    if (spec.pins.plastic === false && Math.abs(z) > spec.pins.rowZ - 1.4 && spec.pins.xs.some((px) => Math.abs(px - x) < 1.6)) continue;
    if (out.some((o) => rectsOverlap(cand, { x: o.x, z: o.z, w: o.rot ? 0.9 : 1.7, d: o.rot ? 1.7 : 0.9 }, 0.4))) continue;
    // Keep the data lanes free so the lit traces stay readable.
    if (Math.abs(z - (spec.usb.zs[spec.usb.plugIndex] ?? 0)) < 2.4 && x < spec.module.x) continue;
    out.push({ x, z, kind: rnd() < 0.62 ? 0 : 1, rot });
  }
  return out;
}

export interface AnchorPoint {
  x: number;
  y: number;
  z: number;
}

/** Anchor positions (board space) for the HTML callouts. */
export function anchorPoints(spec: BoardSpec): Record<CalloutAnchor, AnchorPoint> {
  const m = spec.module;
  const top = PCB_T + m.subH + m.shieldH;
  const plugZ = spec.usb.zs[spec.usb.plugIndex] ?? 0;
  const backRowZ = -spec.pins.rowZ;
  const midPin = spec.pins.xs[Math.floor(spec.pins.xs.length / 2)] ?? 0;
  const flashTop = spec.flash ? PCB_T + 1.1 : top;
  return {
    module: { x: m.x + m.shieldDX, y: top, z: m.z },
    flash: spec.flash ? { x: spec.flash.x, y: flashTop, z: spec.flash.z } : { x: m.x + m.shieldDX - m.shieldW * 0.28, y: top, z: m.z - m.shieldD * 0.2 },
    usb: { x: spec.usb.frontX + (spec.usb.backX - spec.usb.frontX) * 0.5, y: PCB_T + 3.3, z: plugZ },
    led: { x: spec.led.user.x, y: PCB_T + 0.7, z: spec.led.user.z },
    antenna: { x: m.x + m.w / 2 - m.antennaW / 2, y: PCB_T + m.subH + 0.05, z: m.z },
    pins: { x: midPin, y: PCB_T + (spec.pins.plastic ? 2.5 : 0) + 2.8, z: backRowZ },
    boot: { x: spec.button.boot.x, y: PCB_T + 1.9, z: spec.button.boot.z },
  };
}

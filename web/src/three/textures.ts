// Procedural canvas textures: PCB art, module substrate, engraved label, chip markings, glow and shadow.
// Everything is drawn at runtime; nothing is fetched (strict CSP).
import { CanvasTexture, ClampToEdgeWrapping, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, SRGBColorSpace } from 'three';
import type { LabelLines } from './chips';
import { footprints, rectLeft, tracePaths, type BoardSpec, type ModuleSpec } from './layout';

export const MONO = '"Geist Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace';
export const SANS = '"Instrument Sans", system-ui, "Segoe UI", Roboto, sans-serif';

export function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

function ctx2d(c: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D canvas is not available');
  return ctx;
}

function toTexture(canvas: HTMLCanvasElement, color: boolean, maxAniso: number): CanvasTexture {
  const t = new CanvasTexture(canvas);
  t.colorSpace = color ? SRGBColorSpace : NoColorSpace;
  t.anisotropy = maxAniso;
  t.wrapS = t.wrapT = ClampToEdgeWrapping;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function setLetterSpacing(ctx: CanvasRenderingContext2D, px: number): void {
  (ctx as unknown as { letterSpacing?: string }).letterSpacing = `${px}px`;
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

// ---------------------------------------------------------------------------------------------
// PCB
// ---------------------------------------------------------------------------------------------

export type PcbKind = 'color' | 'bump';

interface PcbPalette {
  mask: string;
  pour: string;
  trace: string;
  via: string;
  hole: string;
  silk: string;
  gold: string;
  goldHi: string;
}

// Matte black solder mask with ENIG (gold) pads, the same gold the UI uses for "verified".
const PCB_GRAPHITE: PcbPalette = { mask: '#111519', pour: '#151a1f', trace: '#1c2228', via: '#3a4148', hole: '#050607', silk: '#dfe3e6', gold: '#a8884a', goldHi: '#d6b56f' };
const PCB_WHITE: PcbPalette = { mask: '#dedcd6', pour: '#d8d6d0', trace: '#cbc9c2', via: '#c4c3bd', hole: '#2a2a2a', silk: '#3d4044', gold: '#b08f4c', goldHi: '#d9b874' };
const PCB_COLOR: PcbPalette = { ...PCB_GRAPHITE };
export function setPcbLook(look: 'graphite' | 'white'): void { Object.assign(PCB_COLOR, look === 'white' ? PCB_WHITE : PCB_GRAPHITE); }
const PCB_BUMP: PcbPalette = {
  mask: '#808080',
  pour: '#7d7d7d',
  trace: '#929292',
  via: '#9a9a9a',
  hole: '#2a2a2a',
  silk: '#c8c8c8',
  gold: '#b4b4b4',
  goldHi: '#c0c0c0',
};

export interface PcbArt {
  canvas: HTMLCanvasElement;
  /** Pixels per millimetre. */
  ppm: number;
}

/** Draws the board's top face: mask, ground pour, traces, vias, pads and silkscreen. */
export function drawPcb(spec: BoardSpec, kind: PcbKind): PcbArt {
  const ppm = Math.min(60, 2048 / spec.length);
  const W = Math.round(spec.length * ppm);
  const H = Math.round(spec.width * ppm);
  const canvas = makeCanvas(W, H);
  const ctx = ctx2d(canvas);
  const P = kind === 'color' ? PCB_COLOR : PCB_BUMP;
  const X = (x: number): number => (x + spec.length / 2) * ppm;
  const Z = (z: number): number => (z + spec.width / 2) * ppm;
  const mm = (v: number): number => v * ppm;

  ctx.fillStyle = P.mask;
  ctx.fillRect(0, 0, W, H);

  // Ground pour: faint diagonal hatch, like copper fill seen through the solder mask.
  ctx.save();
  ctx.strokeStyle = P.pour;
  ctx.lineWidth = mm(0.2);
  ctx.beginPath();
  const step = mm(0.7);
  for (let k = -H; k < W + H; k += step) {
    ctx.moveTo(k, 0);
    ctx.lineTo(k + H, H);
  }
  ctx.stroke();
  ctx.restore();

  // Keep-out under the module antenna and a clean border.
  const fps = footprints(spec);
  const mod = fps.module;
  if (mod) {
    ctx.fillStyle = P.mask;
    ctx.fillRect(X(rectLeft(mod)) - mm(0.2), Z(mod.z - mod.d / 2) - mm(0.2), mm(mod.w + 0.4), mm(mod.d + 0.4));
  }
  ctx.strokeStyle = P.mask;
  ctx.lineWidth = mm(0.9);
  ctx.strokeRect(0, 0, W, H);

  // Traces.
  ctx.lineJoin = 'round';
  ctx.lineCap = 'butt';
  ctx.strokeStyle = P.trace;
  for (const path of tracePaths(spec)) {
    ctx.lineWidth = mm(path.width);
    ctx.beginPath();
    path.points.forEach(([x, z], i) => (i === 0 ? ctx.moveTo(X(x), Z(z)) : ctx.lineTo(X(x), Z(z))));
    ctx.stroke();
  }

  // Vias at trace corners / ends.
  const vias: [number, number][] = [];
  for (const path of tracePaths(spec)) {
    if (path.kind === 1 && path.points[0]) vias.push(path.points[0]);
  }
  const r = rng(spec.ff.length * 17);
  for (let i = 0; i < 26; i++) {
    const x = (r() * 2 - 1) * (spec.length / 2 - 2);
    const z = (r() * 2 - 1) * (spec.width / 2 - 2);
    const clash = Object.values(fps).some((f) => Math.abs(x - f.x) < f.w / 2 + 0.8 && Math.abs(z - f.z) < f.d / 2 + 0.8);
    if (!clash) vias.push([x, z]);
  }
  for (const [x, z] of vias) {
    ctx.fillStyle = P.via;
    ctx.beginPath();
    ctx.arc(X(x), Z(z), mm(0.42), 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = P.hole;
    ctx.beginPath();
    ctx.arc(X(x), Z(z), mm(0.17), 0, Math.PI * 2);
    ctx.fill();
  }

  // Header pads (gold annular rings, exposed through the mask).
  for (const row of [-1, 1]) {
    for (const px of spec.pins.xs) {
      const cx = X(px);
      const cz = Z(row * spec.pins.rowZ);
      ctx.fillStyle = P.gold;
      ctx.beginPath();
      ctx.arc(cx, cz, mm(0.88), 0, Math.PI * 2);
      ctx.fill();
      if (kind === 'color') {
        ctx.strokeStyle = P.goldHi;
        ctx.lineWidth = mm(0.08);
        ctx.beginPath();
        ctx.arc(cx, cz, mm(0.8), Math.PI * 1.15, Math.PI * 1.85);
        ctx.stroke();
      }
      ctx.fillStyle = P.hole;
      ctx.beginPath();
      ctx.arc(cx, cz, mm(0.5), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Silkscreen.
  ctx.strokeStyle = P.silk;
  ctx.fillStyle = P.silk;
  ctx.lineWidth = mm(0.16);
  ctx.lineJoin = 'miter';
  const outline = (x: number, z: number, w: number, d: number): void => {
    ctx.strokeRect(X(x - w / 2), Z(z - d / 2), mm(w), mm(d));
  };
  const cornerMarks = (x: number, z: number, w: number, d: number, len: number): void => {
    ctx.beginPath();
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      const cx = X(x + (sx * w) / 2);
      const cz = Z(z + (sz * d) / 2);
      ctx.moveTo(cx - sx * mm(len), cz);
      ctx.lineTo(cx, cz);
      ctx.lineTo(cx, cz - sz * mm(len));
    }
    ctx.stroke();
  };
  const text = (s: string, x: number, z: number, sizeMm: number, weight = 500, align: CanvasTextAlign = 'center'): void => {
    ctx.font = `${weight} ${mm(sizeMm)}px ${MONO}`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    setLetterSpacing(ctx, mm(0.12));
    ctx.fillText(s, X(x), Z(z));
    setLetterSpacing(ctx, 0);
  };

  if (mod) {
    cornerMarks(mod.x, mod.z, mod.w + 1.4, mod.d + 1.4, 1.4);
  }
  if (spec.bridge) outline(spec.bridge.x, spec.bridge.z, spec.bridge.w + 1.2, spec.bridge.d + 1.2);
  if (spec.flash) outline(spec.flash.x, spec.flash.z, 7.4, 5.6);
  if (spec.psram) outline(spec.psram.x, spec.psram.z, 7.4, 5.6);
  for (const b of [spec.button.boot, spec.button.en]) outline(b.x, b.z, spec.button.w + 1.1, spec.button.d + 1.1);

  if (spec.ff !== 'mini') {
    text('BOOT', spec.button.boot.x, spec.button.boot.z + Math.sign(spec.button.boot.z) * 3, 1.15);
    text('EN', spec.button.en.x, spec.button.en.z + Math.sign(spec.button.en.z) * 3, 1.15);
    text('PWR', spec.led.power.x, spec.led.power.z - 1.7, 0.95);
    text('USER', spec.led.user.x, spec.led.user.z + 1.7, 0.95);
    if (spec.flash) text('FLASH', spec.flash.x, spec.flash.z - 3.9, 0.95);
    if (spec.psram) text('PSRAM', spec.psram.x, spec.psram.z + 3.9, 0.95);
    text('DEVKIT', spec.module.x - spec.module.w / 2 - 5.8, -4.4, 1.5, 600);
  }

  // Pin numbers and pin-1 markers.
  const modLeft = mod ? rectLeft(mod) : spec.length / 2;
  for (const row of [-1, 1]) {
    spec.pins.xs.forEach((px, i) => {
      const n = i + 1;
      if (px > modLeft - 1.5) return;
      if (n === 1 || n % 5 === 0) text(String(n), px, row * (spec.pins.rowZ - (spec.pins.plastic ? 2.3 : 1.7)), 0.85, 500);
    });
    const x0 = (spec.pins.xs[0] ?? 0) - 1.6;
    ctx.beginPath();
    ctx.moveTo(X(x0), Z(row * spec.pins.rowZ) - mm(0.5));
    ctx.lineTo(X(x0), Z(row * spec.pins.rowZ) + mm(0.5));
    ctx.lineTo(X(x0 - 0.8), Z(row * spec.pins.rowZ));
    ctx.closePath();
    ctx.fill();
  }

  // Fiducials and a tiny corner scale.
  ctx.lineWidth = mm(0.14);
  for (const [fx, fz] of [[-1, -1], [1, 1]] as const) {
    const cx = X(fx * (spec.length / 2 - 1.8));
    const cz = Z(fz * (spec.width / 2 - 1.8));
    ctx.beginPath();
    ctx.arc(cx, cz, mm(0.5), 0, Math.PI * 2);
    ctx.moveTo(cx - mm(0.9), cz);
    ctx.lineTo(cx + mm(0.9), cz);
    ctx.moveTo(cx, cz - mm(0.9));
    ctx.lineTo(cx, cz + mm(0.9));
    ctx.stroke();
  }
  return { canvas, ppm };
}

export function pcbTexture(spec: BoardSpec, kind: PcbKind, aniso: number): CanvasTexture {
  return toTexture(drawPcb(spec, kind).canvas, kind === 'color', aniso);
}

// ---------------------------------------------------------------------------------------------
// Module substrate (antenna with meander trace + castellated pads)
// ---------------------------------------------------------------------------------------------

export function drawModuleSubstrate(m: ModuleSpec, kind: PcbKind): HTMLCanvasElement {
  const ppm = 46;
  const canvas = makeCanvas(m.w * ppm, m.d * ppm);
  const ctx = ctx2d(canvas);
  const color = kind === 'color';
  const mm = (v: number): number => v * ppm;
  ctx.fillStyle = color ? PCB_COLOR.mask : '#808080';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const gold = color ? PCB_COLOR.goldHi : '#b8b8b8';
  const ant0 = m.w - m.antennaW; // antenna zone starts here (px / ppm from the left)

  // Castellated edge pads in the 0.5 mm margin around the shield.
  ctx.fillStyle = gold;
  for (let x = 1.3; x < ant0 - 1; x += 1.27) {
    for (const zEdge of [0.05, m.d - 0.55]) ctx.fillRect(mm(x - 0.4), mm(zEdge), mm(0.8), mm(0.5));
  }
  for (let z = 1.6; z < m.d - 1.4; z += 1.27) ctx.fillRect(mm(0.05), mm(z - 0.4), mm(0.5), mm(0.8));

  // Antenna: copper keep-out boundary and a meander trace.
  const x0 = ant0 + 0.6;
  const x1 = m.w - 0.7;
  const z0 = 0.95;
  const z1 = m.d - 0.95;
  ctx.strokeStyle = gold;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.lineWidth = mm(0.42);
  ctx.beginPath();
  ctx.moveTo(mm(ant0 - 0.2), mm(m.d / 2));
  ctx.lineTo(mm(x0 + 0.3), mm(m.d / 2));
  const pitch = Math.max(0.95, (x1 - x0) / 5);
  let x = x0 + 0.3;
  let up = true;
  ctx.moveTo(mm(x), mm(m.d / 2));
  ctx.lineTo(mm(x), mm(z0));
  while (x + pitch <= x1 + 0.01) {
    x += pitch;
    ctx.lineTo(mm(x), mm(up ? z0 : z1));
    ctx.lineTo(mm(x), mm(up ? z1 : z0));
    up = !up;
  }
  ctx.stroke();
  // Ground strip along the free edge.
  ctx.lineWidth = mm(0.3);
  ctx.beginPath();
  ctx.moveTo(mm(ant0 + 0.15), mm(0.3));
  ctx.lineTo(mm(m.w - 0.3), mm(0.3));
  ctx.lineTo(mm(m.w - 0.3), mm(m.d - 0.3));
  ctx.lineTo(mm(ant0 + 0.15), mm(m.d - 0.3));
  ctx.stroke();
  return canvas;
}

// ---------------------------------------------------------------------------------------------
// Engraved shield label
// ---------------------------------------------------------------------------------------------

export interface ShieldArt {
  color: HTMLCanvasElement;
  bump: HTMLCanvasElement;
}

/** Brushed + laser-engraved metal label. Canvas x runs along +x, canvas y along +z. */
export function drawShieldLabel(lines: LabelLines, aspect: number, seed = 5): ShieldArt {
  const W = 1024;
  const H = Math.round(W * aspect);
  const color = makeCanvas(W, H);
  const bump = makeCanvas(W, H);
  const c = ctx2d(color);
  const b = ctx2d(bump);

  // Base metal + fine brushed lines.
  const grad = c.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, '#9ea5ad');
  grad.addColorStop(0.5, '#868e97');
  grad.addColorStop(1, '#969da6');
  c.fillStyle = grad;
  c.fillRect(0, 0, W, H);
  b.fillStyle = '#808080';
  b.fillRect(0, 0, W, H);
  const r = rng(seed);
  for (let i = 0; i < 900; i++) {
    const y = r() * H;
    const len = 80 + r() * 520;
    const x = r() * (W - len + 120) - 60;
    const light = r() < 0.5;
    c.strokeStyle = light ? `rgba(255,255,255,${0.04 + r() * 0.1})` : `rgba(40,48,56,${0.03 + r() * 0.08})`;
    c.lineWidth = 0.6 + r() * 1.3;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + len, y + (r() - 0.5) * 2);
    c.stroke();
    b.strokeStyle = light ? `rgba(255,255,255,${0.05 + r() * 0.06})` : `rgba(0,0,0,${0.05 + r() * 0.06})`;
    b.lineWidth = 0.8;
    b.beginPath();
    b.moveTo(x, y);
    b.lineTo(x + len, y);
    b.stroke();
  }

  // Raised border frame.
  const inset = W * 0.035;
  c.strokeStyle = 'rgba(70,78,88,0.55)';
  c.lineWidth = 3;
  roundRectPath(c, inset, inset, W - inset * 2, H - inset * 2, W * 0.02);
  c.stroke();
  b.strokeStyle = '#4a4a4a';
  b.lineWidth = 5;
  roundRectPath(b, inset, inset, W - inset * 2, H - inset * 2, W * 0.02);
  b.stroke();

  const ink = '#262b31';
  const engrave = (draw: (g: CanvasRenderingContext2D, ink: string) => void): void => {
    draw(c, ink);
    draw(b, '#000000');
  };

  const left = W * 0.09;
  const maxW = W * 0.82;
  engrave((g, fill) => {
    g.fillStyle = fill;
    g.textBaseline = 'alphabetic';
    g.textAlign = 'left';
    // Maker line.
    g.font = `600 ${W * 0.034}px ${SANS}`;
    setLetterSpacing(g, W * 0.012);
    g.fillText('ESPRESSIF', left, H * 0.17);
    setLetterSpacing(g, 0);
    // Title, shrunk to fit.
    let size = W * 0.17;
    g.font = `700 ${size}px ${MONO}`;
    const measured = g.measureText(lines.title).width;
    if (measured > maxW) {
      size *= maxW / measured;
      g.font = `700 ${size}px ${MONO}`;
    }
    g.fillText(lines.title, left, H * 0.17 + W * 0.045 + size * 0.82);
    let y = H * 0.17 + W * 0.045 + size * 0.82 + W * 0.075;
    const sub = (s: string, px: number, weight = 500): void => {
      if (!s) return;
      let sz = px;
      g.font = `${weight} ${sz}px ${MONO}`;
      const w = g.measureText(s).width;
      if (w > maxW) {
        sz *= maxW / w;
        g.font = `${weight} ${sz}px ${MONO}`;
      }
      g.fillText(s, left, y);
      y += sz * 1.55;
    };
    sub(lines.detail, W * 0.058);
    sub(lines.revision, W * 0.05);
    sub(lines.memory, W * 0.046);
  });

  // Pin-1 dot and a small data-matrix block bottom-right (decorative).
  const cell = W * 0.0165;
  const n = 11;
  const gx = W - inset - W * 0.045 - cell * n;
  const gy = H - inset - W * 0.045 - cell * n;
  const rr = rng(hashText(lines.title));
  engrave((g, fill) => {
    g.fillStyle = fill;
    g.beginPath();
    g.arc(left - W * 0.025, H - H * 0.1, W * 0.012, 0, Math.PI * 2);
    g.fill();
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const solid = i === n - 1 || j === n - 1 || (i === 0 && j % 2 === 0) || (j === 0 && i % 2 === 0);
        const on = solid ? true : i > 0 && j > 0 && i < n - 1 && j < n - 1 && ((i * 31 + j * 17 + Math.floor(rr() * 7)) & 3) < 2;
        if (on) g.fillRect(gx + i * cell, gy + j * cell, cell * 0.92, cell * 0.92);
      }
    }
  });
  return { color, bump };
}

function hashText(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function shieldTextures(art: ShieldArt, aniso: number): { map: CanvasTexture; bump: CanvasTexture } {
  return { map: toTexture(art.color, true, aniso), bump: toTexture(art.bump, false, aniso) };
}

/** Static brushed-metal roughness variation. */
export function brushedRoughness(aniso: number): CanvasTexture {
  const W = 512;
  const H = 512;
  const canvas = makeCanvas(W, H);
  const ctx = ctx2d(canvas);
  ctx.fillStyle = '#6e6e6e';
  ctx.fillRect(0, 0, W, H);
  const r = rng(99);
  for (let i = 0; i < 1500; i++) {
    const v = 90 + Math.floor(r() * 90);
    ctx.strokeStyle = `rgba(${v},${v},${v},${0.12 + r() * 0.3})`;
    ctx.lineWidth = 0.7 + r() * 1.2;
    const y = r() * H;
    const x = r() * W;
    const len = 40 + r() * 260;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + len, y);
    ctx.stroke();
  }
  const t = toTexture(canvas, false, aniso);
  t.wrapS = t.wrapT = 1000; // RepeatWrapping
  return t;
}

// ---------------------------------------------------------------------------------------------
// Chip package markings
// ---------------------------------------------------------------------------------------------

export function drawChipMarking(lines: string[], w: number, d: number, dot = true): { color: HTMLCanvasElement; bump: HTMLCanvasElement } {
  const ppm = 120;
  const W = Math.round(w * ppm);
  const H = Math.round(d * ppm);
  const color = makeCanvas(W, H);
  const bump = makeCanvas(W, H);
  const c = ctx2d(color);
  const bp = ctx2d(bump);
  c.fillStyle = '#14171a';
  c.fillRect(0, 0, W, H);
  bp.fillStyle = '#808080';
  bp.fillRect(0, 0, W, H);
  const r = rng(w * 100 + d);
  for (let i = 0; i < 260; i++) {
    c.fillStyle = `rgba(255,255,255,${r() * 0.03})`;
    c.fillRect(r() * W, r() * H, 1 + r() * 2, 1);
  }
  const rows = lines.filter(Boolean);
  const lh = Math.min(H * 0.28, (H * 0.7) / Math.max(1, rows.length));
  rows.forEach((s, i) => {
    for (const [g, fill] of [[c, 'rgba(205,212,218,0.82)'], [bp, '#b0b0b0']] as const) {
      g.fillStyle = fill;
      g.font = `600 ${lh * 0.82}px ${MONO}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(s, W / 2, H / 2 + (i - (rows.length - 1) / 2) * lh * 1.08);
    }
  });
  if (dot) {
    for (const [g, fill] of [[c, 'rgba(205,212,218,0.7)'], [bp, '#101010']] as const) {
      g.fillStyle = fill;
      g.beginPath();
      g.arc(H * 0.14, H * 0.16, H * 0.055, 0, Math.PI * 2);
      g.fill();
    }
  }
  return { color, bump };
}

// ---------------------------------------------------------------------------------------------
// Glow / shadow
// ---------------------------------------------------------------------------------------------

/** White radial falloff, used for LED sprites and the floor light pool. */
export function glowTexture(): CanvasTexture {
  const S = 128;
  const canvas = makeCanvas(S, S);
  const ctx = ctx2d(canvas);
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.18, 'rgba(255,255,255,0.55)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.14)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  return toTexture(canvas, true, 1);
}

/** Soft rounded-rectangle shadow (black with alpha). `fill` is the fraction of the canvas the board covers. */
export function shadowTexture(aspect: number, fill = 0.62): CanvasTexture {
  const W = 512;
  const H = Math.max(64, Math.round(W / aspect));
  const canvas = makeCanvas(W, H);
  const ctx = ctx2d(canvas);
  const w = W * fill;
  const h = H * fill;
  const far = 4000;
  ctx.shadowColor = 'rgba(0,0,0,1)';
  ctx.shadowBlur = Math.min(W, H) * 0.14;
  ctx.shadowOffsetX = far;
  ctx.fillStyle = '#000';
  roundRectPath(ctx, (W - w) / 2 - far, (H - h) / 2, w, h, Math.min(w, h) * 0.06);
  ctx.fill();
  return toTexture(canvas, false, 1);
}

export function textureAspect(spec: BoardSpec): number {
  return (spec.length + 8) / (spec.width + 8);
}


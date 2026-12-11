// Callout projection and camera-fit math (pure; works on plain number arrays).

/** Column-major 4x4 matrix (as stored by three.js `Matrix4.elements`). */
export type Mat4Like = ArrayLike<number>;

export interface Projected {
  /** Pixels from the top-left of the viewport. */
  x: number;
  y: number;
  /** Clip-space w: <= 0 means the point is behind the camera. */
  w: number;
  /** Normalised device depth. */
  depth: number;
}

/** Projects a world point with a combined projection*view matrix. */
export function projectPoint(viewProj: Mat4Like, px: number, py: number, pz: number, width: number, height: number): Projected {
  const m = viewProj;
  const x = (m[0] ?? 0) * px + (m[4] ?? 0) * py + (m[8] ?? 0) * pz + (m[12] ?? 0);
  const y = (m[1] ?? 0) * px + (m[5] ?? 0) * py + (m[9] ?? 0) * pz + (m[13] ?? 0);
  const z = (m[2] ?? 0) * px + (m[6] ?? 0) * py + (m[10] ?? 0) * pz + (m[14] ?? 0);
  const w = (m[3] ?? 0) * px + (m[7] ?? 0) * py + (m[11] ?? 0) * pz + (m[15] ?? 0);
  const iw = w !== 0 ? 1 / w : 0;
  return {
    x: (x * iw * 0.5 + 0.5) * width,
    y: (1 - (y * iw * 0.5 + 0.5)) * height,
    w,
    depth: z * iw,
  };
}

/** Is the projected point inside the viewport (with a margin in px) and in front of the camera? */
export function isInView(p: Projected, width: number, height: number, margin = 0): boolean {
  return p.w > 0 && p.depth <= 1 && p.x >= -margin && p.x <= width + margin && p.y >= -margin && p.y <= height + margin;
}

/** True when a surface with `normal` can be seen from `cameraPos` (all in world space). */
export function facesCamera(
  point: readonly [number, number, number],
  normal: readonly [number, number, number],
  cameraPos: readonly [number, number, number],
  threshold = 0.02,
): boolean {
  const dx = cameraPos[0] - point[0];
  const dy = cameraPos[1] - point[1];
  const dz = cameraPos[2] - point[2];
  const len = Math.hypot(dx, dy, dz) || 1;
  return (normal[0] * dx + normal[1] * dy + normal[2] * dz) / len > threshold;
}

/**
 * Camera distance that keeps a box of half-extents (hx across the screen, hy up the screen)
 * inside a perspective frustum. `fovV` is the vertical field of view in radians.
 */
export function fitDistance(hx: number, hy: number, fovV: number, aspect: number, margin = 1.1): number {
  const t = Math.tan(fovV / 2);
  const byHeight = hy / t;
  const byWidth = hx / (t * Math.max(aspect, 0.05));
  return Math.max(byHeight, byWidth) * margin;
}

/** Screen-space half extents of a board of half length/width after a yaw and camera elevation. */
export function projectedHalfExtents(halfL: number, halfW: number, yaw: number, elevation: number, height: number): { hx: number; hy: number } {
  const c = Math.abs(Math.cos(yaw));
  const s = Math.abs(Math.sin(yaw));
  const hx = c * halfL + s * halfW;
  const depthHalf = s * halfL + c * halfW;
  return { hx, hy: depthHalf * Math.sin(elevation) + height * Math.cos(elevation) };
}

export interface CalloutInput {
  id: string;
  /** Projected anchor in pixels. */
  ax: number;
  ay: number;
  /** Measured or estimated label width in px. */
  labelW: number;
  visible: boolean;
}

export interface CalloutPlacement {
  id: string;
  visible: boolean;
  ax: number;
  ay: number;
  /** Label attachment point relative to the anchor. */
  dx: number;
  dy: number;
  side: 'left' | 'right';
}

export interface CalloutLayoutOptions {
  /** Horizontal / vertical leader offsets. */
  offsetX?: number;
  offsetY?: number;
  /** Minimum vertical distance between labels on the same side. */
  gap?: number;
  /** Margin kept from the viewport edges. */
  pad?: number;
}

/**
 * Places every callout label so that labels stay inside the viewport and never overlap each other.
 * Each label prefers the side where its anchor sits (left half -> left) and tries a few vertical
 * offsets (above, below, further above, further below) until one is free.
 */
export function layoutCallouts(items: CalloutInput[], width: number, height: number, opts: CalloutLayoutOptions = {}): CalloutPlacement[] {
  const offsetX = opts.offsetX ?? 30;
  const offsetY = opts.offsetY ?? -26;
  const gap = opts.gap ?? 28;
  const pad = opts.pad ?? 6;
  const labelH = Math.max(14, gap - 6);

  interface R { x0: number; x1: number; y0: number; y1: number }
  const placed: R[] = [];
  const out = new Map<string, CalloutPlacement>();
  const overlaps = (r: R): number => {
    let area = 0;
    for (const o of placed) {
      const w = Math.min(r.x1, o.x1) - Math.max(r.x0, o.x0);
      const h = Math.min(r.y1, o.y1) - Math.max(r.y0, o.y0);
      if (w > 0 && h > 0) area += w * h;
    }
    return area;
  };
  const outside = (r: R): number => Math.max(0, pad - r.x0) + Math.max(0, r.x1 - (width - pad)) + Math.max(0, pad - r.y0) + Math.max(0, r.y1 - (height - pad));

  const order = items.map((it, i) => ({ it, i })).sort((a, b) => a.it.ay - b.it.ay || a.i - b.i);
  for (const { it } of order) {
    const pref: 'left' | 'right' = it.ax < width / 2 ? 'left' : 'right';
    const sides: Array<'left' | 'right'> = pref === 'left' ? ['left', 'right'] : ['right', 'left'];
    const dys = [offsetY, -offsetY, offsetY * 2, -offsetY * 2, offsetY * 3, -offsetY * 3];
    let best: { side: 'left' | 'right'; dy: number; r: R; cost: number } | undefined;
    for (const side of sides) {
      const dx = side === 'right' ? offsetX : -offsetX;
      for (const dy of dys) {
        const cy = it.ay + dy;
        const x0 = side === 'right' ? it.ax + dx : it.ax + dx - it.labelW;
        const r: R = { x0, x1: x0 + it.labelW, y0: cy - labelH / 2, y1: cy + labelH / 2 };
        const cost = overlaps(r) * 4 + outside(r) * 50 + Math.abs(dy - offsetY) * 0.01 + (side === pref ? 0 : 1);
        if (!best || cost < best.cost) best = { side, dy, r, cost };
        if (cost < 1) break;
      }
      if (best && best.cost < 1) break;
    }
    const b = best as NonNullable<typeof best>;
    if (it.visible) placed.push(b.r);
    out.set(it.id, {
      id: it.id,
      visible: it.visible,
      ax: it.ax,
      ay: it.ay,
      dx: b.side === 'right' ? offsetX : -offsetX,
      dy: b.dy,
      side: b.side,
    });
  }
  return items.map((it) => out.get(it.id) as CalloutPlacement);
}

/** Rough label width until the real one is measured. */
export function estimateLabelWidth(text: string): number {
  return Math.round(text.length * 6.6 + 22);
}

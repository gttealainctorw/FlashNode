// Flat ribbon (polyline with width) mesh data, laid on the XZ plane. Pure arrays, no three.js.
import type { Pt } from './layout';

export interface RibbonArrays {
  /** x,y,z triples. */
  positions: number[];
  /** Distance travelled along the path in mm, per vertex. */
  s: number[];
  /** Total path length minus `s` (distance to the end), per vertex. */
  sr: number[];
  /** Per-vertex copy of the extra attribute (e.g. kind). */
  kind: number[];
  seed: number[];
  indices: number[];
  length: number;
}

export function emptyRibbon(): RibbonArrays {
  return { positions: [], s: [], sr: [], kind: [], seed: [], indices: [], length: 0 };
}

/**
 * Appends a mitred ribbon along `points` at height `y`. `closed` joins the last point to the first.
 * Returns the total length of the centre line.
 */
export function appendRibbon(out: RibbonArrays, points: Pt[], width: number, y: number, kind: number, seed: number, closed = false): number {
  const pts = points.filter((p, i) => i === 0 || Math.hypot(p[0] - (points[i - 1]?.[0] ?? 0), p[1] - (points[i - 1]?.[1] ?? 0)) > 1e-6);
  if (closed && pts.length > 2) pts.push(pts[0] as Pt);
  const n = pts.length;
  if (n < 2) return 0;

  const cum: number[] = [0];
  const dirs: Pt[] = [];
  for (let i = 1; i < n; i++) {
    const a = pts[i - 1] as Pt;
    const b = pts[i] as Pt;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz) || 1;
    dirs.push([dx / len, dz / len]);
    cum.push((cum[i - 1] ?? 0) + len);
  }
  const total = cum[n - 1] ?? 0;
  const half = width / 2;
  const base = out.positions.length / 3;

  for (let i = 0; i < n; i++) {
    const p = pts[i] as Pt;
    const prev = i > 0 ? dirs[i - 1] : closed ? dirs[dirs.length - 1] : undefined;
    const next = i < n - 1 ? dirs[i] : closed ? dirs[0] : undefined;
    const d0 = prev ?? (next as Pt);
    const d1 = next ?? (prev as Pt);
    // Normals of the two adjoining segments.
    const n0: Pt = [-d0[1], d0[0]];
    const n1: Pt = [-d1[1], d1[0]];
    let mx = n0[0] + n1[0];
    let mz = n0[1] + n1[1];
    const ml = Math.hypot(mx, mz);
    let scale = half;
    if (ml < 1e-4) {
      mx = n0[0];
      mz = n0[1];
    } else {
      mx /= ml;
      mz /= ml;
      const cos = mx * n0[0] + mz * n0[1];
      scale = half / Math.max(cos, 0.5);
    }
    const s = cum[i] ?? 0;
    for (const side of [-1, 1]) {
      out.positions.push(p[0] + mx * scale * side, y, p[1] + mz * scale * side);
      out.s.push(s);
      out.sr.push(total - s);
      out.kind.push(kind);
      out.seed.push(seed);
    }
  }
  for (let i = 0; i < n - 1; i++) {
    const a = base + i * 2;
    out.indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  out.length += total;
  return total;
}

/** Rounded rectangle centre-line, starting at the top-centre and running clockwise (seen from +y). */
export function roundedRectPath(cx: number, cz: number, w: number, d: number, r: number, stepsPerCorner = 8): Pt[] {
  const rr = Math.min(r, w / 2, d / 2);
  const hx = w / 2;
  const hz = d / 2;
  const pts: Pt[] = [[cx, cz - hz]];
  const corner = (ccx: number, ccz: number, a0: number): void => {
    for (let i = 0; i <= stepsPerCorner; i++) {
      const a = a0 + (i / stepsPerCorner) * (Math.PI / 2);
      pts.push([ccx + Math.cos(a) * rr, ccz + Math.sin(a) * rr]);
    }
  };
  // Clockwise when looking down -y... order: top-right, bottom-right, bottom-left, top-left (z grows towards the viewer).
  corner(cx + hx - rr, cz - hz + rr, -Math.PI / 2);
  corner(cx + hx - rr, cz + hz - rr, 0);
  corner(cx - hx + rr, cz + hz - rr, Math.PI / 2);
  corner(cx - hx + rr, cz - hz + rr, Math.PI);
  pts.push([cx, cz - hz]);
  return pts;
}

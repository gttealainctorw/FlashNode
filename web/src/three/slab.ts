// Bevelled rounded-rectangle slab (PCB, module substrate) with caps UV-mapped to the full face.
import { ExtrudeGeometry, Shape, type BufferGeometry } from 'three';

/**
 * Slab of size w (x) x d (z) and thickness t (y, from 0 to t), centred on x/z.
 * Groups: 0 = top & bottom caps, 1 = sides. Cap UVs span 0..1 with canvas-top at -z.
 */
export function createSlab(w: number, d: number, t: number, radius: number, bevel = 0.14): BufferGeometry {
  const inset = bevel * 0.9;
  const sw = w - inset * 2;
  const sd = d - inset * 2;
  const r = Math.max(0.01, Math.min(radius - inset, sw / 2, sd / 2));
  const x0 = -sw / 2;
  const y0 = -sd / 2;
  const shape = new Shape();
  shape.moveTo(x0 + r, y0);
  shape.lineTo(x0 + sw - r, y0);
  shape.quadraticCurveTo(x0 + sw, y0, x0 + sw, y0 + r);
  shape.lineTo(x0 + sw, y0 + sd - r);
  shape.quadraticCurveTo(x0 + sw, y0 + sd, x0 + sw - r, y0 + sd);
  shape.lineTo(x0 + r, y0 + sd);
  shape.quadraticCurveTo(x0, y0 + sd, x0, y0 + sd - r);
  shape.lineTo(x0, y0 + r);
  shape.quadraticCurveTo(x0, y0, x0 + r, y0);
  const geo = new ExtrudeGeometry(shape, {
    depth: Math.max(0.01, t - bevel * 2),
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: inset,
    bevelSegments: 2,
    curveSegments: 8,
  });
  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, (pos.getX(i) + w / 2) / w, (pos.getY(i) + d / 2) / d);
  }
  uv.needsUpdate = true;
  geo.rotateX(-Math.PI / 2); // shape y -> -z, extrusion z -> +y
  geo.translate(0, bevel, 0);
  return geo;
}

// Generates the PWA PNG icons from the same geometry as public/icon.svg. No dependencies.
// Usage: node scripts/make-icons.mjs   (output is committed; only re-run when the logo changes)
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const out = (name) => fileURLToPath(new URL(`../public/${name}`, import.meta.url));
// Solder-mask palette (src/design/tokens.css, dark theme): mask, chip body, orange accent, ENIG gold pins, silk.
const BG = [29, 34, 39];
const BODY = [39, 45, 52];
const ORANGE = [255, 106, 42];
const GOLD = [220, 187, 114];
const SILK = [236, 240, 243];

const bolt = [[17.6, 10.2], [12.2, 17.3], [15.5, 17.3], [14.5, 21.8], [19.9, 14.6], [16.6, 14.6]];
const pins = [
  [11.5, 3.5, 11.5, 7], [16, 3.5, 16, 7], [20.5, 3.5, 20.5, 7],
  [11.5, 25, 11.5, 28.5], [16, 25, 16, 28.5], [20.5, 25, 20.5, 28.5],
  [3.5, 11.5, 7, 11.5], [3.5, 16, 7, 16], [3.5, 20.5, 7, 20.5],
  [25, 11.5, 28.5, 11.5], [25, 16, 28.5, 16], [25, 20.5, 28.5, 20.5],
];

const sdRoundRect = (x, y, cx, cy, hw, hh, r) => {
  const qx = Math.abs(x - cx) - (hw - r);
  const qy = Math.abs(y - cy) - (hh - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
};
const sdSegment = (px, py, ax, ay, bx, by) => {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
};
const inPolygon = (x, y, poly) => {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};

function shade(u, v, maskable) {
  // u,v in 0..32 icon space. Maskable icons keep the logo inside the central safe zone.
  let x = u, y = v;
  if (maskable) { x = (u - 16) / 0.68 + 16; y = (v - 16) / 0.68 + 16; }
  let c = null;
  if (maskable || sdRoundRect(u, v, 16, 16, 16, 16, 6) <= 0) c = [...BG];
  else return null;
  const mix = (col, a) => { c = c.map((k, i) => k * (1 - a) + col[i] * a); };
  for (const [ax, ay, bx, by] of pins) if (sdSegment(x, y, ax, ay, bx, by) <= 0.8) mix(GOLD, 1);
  const body = sdRoundRect(x, y, 16, 16, 9, 9, 4.5);
  if (body <= 0) mix(BODY, 1);
  if (Math.abs(body) <= 0.8) mix(ORANGE, 1);
  if (Math.hypot(x - 10.6, y - 10.6) <= 0.9) mix(SILK, 0.45);
  if (inPolygon(x, y, bolt)) mix(ORANGE, 1);
  return c;
}

function render(size, maskable) {
  const SS = 3;
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let py = 0; py < size; py++) {
    raw[py * (size * 4 + 1)] = 0;
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
        const c = shade(((px + (sx + 0.5) / SS) / size) * 32, ((py + (sy + 0.5) / SS) / size) * 32, maskable);
        if (c) { r += c[0]; g += c[1]; b += c[2]; a += 1; }
      }
      const o = py * (size * 4 + 1) + 1 + px * 4;
      const n = Math.max(a, 1);
      raw[o] = Math.round(r / n); raw[o + 1] = Math.round(g / n); raw[o + 2] = Math.round(b / n);
      raw[o + 3] = Math.round((a / (SS * SS)) * 255);
    }
  }
  return png(size, raw);
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function png(size, raw) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

writeFileSync(out('icon-192.png'), render(192, false));
writeFileSync(out('icon-512.png'), render(512, false));
writeFileSync(out('icon-maskable-512.png'), render(512, true));
console.log('icons written');

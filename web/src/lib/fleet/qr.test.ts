import { describe, expect, it } from 'vitest';
import { createQr, drawQrToCanvas, fitsInQr, matrixToSvg, qrPathData, qrToSvg, QrTooLongError, type QrCanvasContext } from './qr';

/** Byte-mode capacities (ISO/IEC 18004) for the first versions. */
const CAPACITY = {
  L: [17, 32, 53, 78, 106],
  M: [14, 26, 42, 62, 84],
  Q: [11, 20, 32, 46, 60],
  H: [7, 14, 24, 34, 44],
} as const;

describe('createQr sizes', () => {
  for (const ecc of ['L', 'M', 'Q', 'H'] as const) {
    it(`picks the smallest version for level ${ecc}`, () => {
      CAPACITY[ecc].forEach((cap, i) => {
        const fits = createQr('a'.repeat(cap), { ecc, autoEcc: false });
        expect(fits.version, `${ecc} ${cap}`).toBe(i + 1);
        expect(fits.size).toBe(21 + 4 * i);
        const next = createQr('a'.repeat(cap + 1), { ecc, autoEcc: false });
        expect(next.version, `${ecc} ${cap + 1}`).toBe(i + 2);
      });
    });
  }

  it('counts UTF-8 bytes, not characters', () => {
    expect(createQr('ñ'.repeat(8), { ecc: 'M', autoEcc: false }).bytes).toBe(16);
    expect(createQr('ñ'.repeat(8), { ecc: 'M', autoEcc: false }).version).toBe(2); // 16 bytes > 14
  });

  it('has the three finder patterns', () => {
    const m = createQr('https://flashnode.pages.dev/?repo=a/b');
    const finder = (r0: number, c0: number): boolean => {
      for (let r = 0; r < 7; r++) {
        for (let c = 0; c < 7; c++) {
          const edge = r === 0 || r === 6 || c === 0 || c === 6;
          const core = r >= 2 && r <= 4 && c >= 2 && c <= 4;
          if (m.isDark(r0 + r, c0 + c) !== (edge || core)) return false;
        }
      }
      return true;
    };
    expect(finder(0, 0)).toBe(true);
    expect(finder(0, m.size - 7)).toBe(true);
    expect(finder(m.size - 7, 0)).toBe(true);
    expect(m.isDark(-1, 0)).toBe(false);
    expect(m.isDark(0, m.size)).toBe(false);
  });

  it('is deterministic', () => {
    expect(qrPathData(createQr('hola'))).toBe(qrPathData(createQr('hola')));
    expect(qrPathData(createQr('hola'))).not.toBe(qrPathData(createQr('hole')));
  });

  it('downgrades the level automatically when needed, or fails', () => {
    const text = 'x'.repeat(100); // too big for H at v<=... but fits H at higher version
    expect(createQr(text, { ecc: 'H' }).ecc).toBe('H');
    const huge = 'x'.repeat(2000);
    expect(createQr(huge, { ecc: 'H' }).ecc).not.toBe('H');
    expect(() => createQr(huge, { ecc: 'H', autoEcc: false })).toThrow(QrTooLongError);
    expect(() => createQr('x'.repeat(4000), { ecc: 'L' })).toThrow(QrTooLongError);
    expect(fitsInQr('x'.repeat(2000), 'H')).toBe(false);
    expect(fitsInQr('x'.repeat(2000), 'L')).toBe(true);
  });

  it('honours a minimum version', () => {
    expect(createQr('a', { minVersion: 5 }).version).toBe(5);
    expect(createQr('a', { minVersion: 1 }).version).toBe(1);
  });
});

describe('SVG output', () => {
  it('is well-formed, crisp and has the quiet zone in the viewBox', () => {
    const m = createQr('hola', { ecc: 'M' });
    const svg = matrixToSvg(m, { title: 'Enlace <a> & "b"', description: 'desc' });
    const total = m.size + 8;
    expect(svg.startsWith('<svg ')).toBe(true);
    expect(svg).toContain(`viewBox="0 0 ${total} ${total}"`);
    expect(svg).toContain('shape-rendering="crispEdges"');
    expect(svg).toContain('role="img"');
    expect(svg).toContain('<title id="qr-title">Enlace &lt;a&gt; &amp; &quot;b&quot;</title>');
    expect(svg).toContain('aria-labelledby="qr-title qr-desc"');
    expect(svg).toContain('<rect width="' + total + '"');
    expect(svg.endsWith('</svg>')).toBe(true);
    // balanced tags
    expect((svg.match(/<(?!\/)[a-z]/g) ?? []).length).toBe((svg.match(/<\/[a-z]+>|\/>/g) ?? []).length);
    // path coordinates stay inside the viewBox
    const nums = [...svg.matchAll(/M(\d+) (\d+)h(\d+)/g)].map((x) => [Number(x[1]), Number(x[2]), Number(x[3])] as const);
    expect(nums.length).toBeGreaterThan(0);
    for (const [x, y, w] of nums) {
      expect(x).toBeGreaterThanOrEqual(4);
      expect(y).toBeGreaterThanOrEqual(4);
      expect(x + w).toBeLessThanOrEqual(m.size + 4);
    }
  });

  it('applies colours only when they are safe hex values', () => {
    const svg = qrToSvg('x', { dark: '#FFB020', light: '#0b0d10' });
    expect(svg).toContain('fill="#FFB020"');
    expect(svg).toContain('fill="#0b0d10"');
    const evil = qrToSvg('x', { dark: '"/><script>', light: 'red' });
    expect(evil).not.toContain('script');
    expect(evil).toContain('fill="#000000"');
    expect(evil).toContain('fill="#ffffff"');
  });

  it('supports transparent background, custom quiet zone and pixel size', () => {
    const m = createQr('x');
    const svg = matrixToSvg(m, { light: null, quiet: 2, pixelSize: 200, idPrefix: 'a b!' });
    expect(svg).not.toContain('<rect');
    expect(svg).toContain(`viewBox="0 0 ${m.size + 4} ${m.size + 4}"`);
    expect(svg).toContain('width="200" height="200"');
    expect(svg).toContain('id="ab-title"');
  });

  it('path run count equals the number of dark runs', () => {
    const m = createQr('abc');
    let runs = 0;
    for (let r = 0; r < m.size; r++) for (let c = 0; c < m.size; c++) if (m.isDark(r, c) && !m.isDark(r, c - 1)) runs++;
    expect((qrPathData(m).match(/M/g) ?? []).length).toBe(runs);
  });
});

describe('drawQrToCanvas', () => {
  it('paints integer-sized modules centred in the square', () => {
    const calls: { fill: string; x: number; y: number; w: number; h: number }[] = [];
    const ctx: QrCanvasContext = {
      fillStyle: '',
      fillRect(x, y, w, h) {
        calls.push({ fill: String(this.fillStyle), x, y, w, h });
      },
    };
    const m = createQr('hola');
    const total = m.size + 8;
    const px = drawQrToCanvas(ctx, m, { size: total * 5 + 3, dark: '#112233', light: '#ffffff' });
    expect(px).toBe(5);
    expect(calls[0]).toMatchObject({ fill: '#ffffff', x: 0, y: 0, w: total * 5 + 3, h: total * 5 + 3 });
    const dark = calls.slice(1);
    expect(dark.every((c) => c.fill === '#112233' && c.h === 5 && c.w % 5 === 0)).toBe(true);
    const minX = Math.min(...dark.map((c) => c.x));
    expect(minX).toBe(1 + 4 * 5); // (3 leftover px)/2 -> 1, plus the quiet zone
  });

  it('skips the background when light is null', () => {
    const calls: unknown[] = [];
    const ctx: QrCanvasContext = { fillStyle: '', fillRect: (...a) => calls.push(a) };
    drawQrToCanvas(ctx, createQr('x'), { size: 100, light: null });
    expect(calls.length).toBeGreaterThan(0);
    expect((calls[0] as number[])[2]).not.toBe(100);
  });
});

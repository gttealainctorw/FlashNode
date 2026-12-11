import { describe, expect, it } from 'vitest';
import { getLabelPreset, labelDate, labelSvg, LABEL_PRESETS, LABEL_PRESET_IDS, layoutLabels, qrPayload, resolvePreset, type LabelData } from './labels';

const data = (n = 1, over: Partial<LabelData> = {}): LabelData => ({
  mac: `aa:bb:cc:dd:ee:0${n % 10}`,
  chip: 'ESP32-S3',
  firmware: 'MicroPython v1.24.0',
  date: '2026-12-10',
  ...over,
});

/** Very small well-formedness check: balanced tags, no stray `<` or `&` inside text/attributes. */
function assertWellFormed(svg: string): void {
  const stack: string[] = [];
  const re = /<(\/?)([A-Za-z][\w:-]*)([^>]*?)(\/?)>/g;
  let m: RegExpExecArray | null;
  let last = 0;
  while ((m = re.exec(svg))) {
    const between = svg.slice(last, m.index);
    expect(between).not.toMatch(/[<>]/);
    expect(between).not.toMatch(/&(?!amp;|lt;|gt;|quot;|apos;)/);
    last = re.lastIndex;
    const [, closing, name, attrs, selfClose] = m;
    expect(attrs).not.toMatch(/[<]/);
    expect(attrs!.replace(/&(amp|lt|gt|quot|apos);/g, '')).not.toContain('&');
    if (closing) expect(stack.pop()).toBe(name);
    else if (!selfClose) stack.push(name!);
  }
  expect(stack).toEqual([]);
}

describe('presets', () => {
  it('defines the four required layouts in mm', () => {
    expect(LABEL_PRESET_IDS.sort()).toEqual(['a4-3x8', 'die-29x90', 'letter-3x10', 'tape-62']);
    expect(LABEL_PRESETS['tape-62']).toMatchObject({ pageWidth: 62, kind: 'continuous' });
    expect(LABEL_PRESETS['die-29x90']).toMatchObject({ pageWidth: 29, pageHeight: 90 });
    expect(LABEL_PRESETS['a4-3x8']).toMatchObject({ pageWidth: 210, pageHeight: 297, columns: 3, rows: 8 });
    expect(LABEL_PRESETS['letter-3x10']).toMatchObject({ columns: 3, rows: 10 });
    expect(getLabelPreset('nope')).toBeUndefined();
  });

  it('sheet grids fit inside their page', () => {
    for (const p of Object.values(LABEL_PRESETS)) {
      const right = p.marginLeft + p.columns * p.labelWidth + (p.columns - 1) * p.gapX;
      const bottom = p.marginTop + p.rows * p.labelHeight + (p.rows - 1) * p.gapY;
      expect(right, p.id).toBeLessThanOrEqual(p.pageWidth + 0.01);
      expect(bottom, p.id).toBeLessThanOrEqual(p.pageHeight + 0.01);
    }
  });

  it('applies length and landscape options', () => {
    expect(resolvePreset(LABEL_PRESETS['tape-62'], { lengthMm: 1000 }).pageHeight).toBe(200);
    expect(resolvePreset(LABEL_PRESETS['tape-62'], { lengthMm: 5 }).pageHeight).toBe(20);
    const land = resolvePreset(LABEL_PRESETS['die-29x90'], { landscape: true });
    expect([land.pageWidth, land.pageHeight, land.labelWidth, land.labelHeight]).toEqual([90, 29, 90, 29]);
    expect(resolvePreset(LABEL_PRESETS['a4-3x8'], { landscape: true }).pageWidth).toBe(210); // sheets never rotate
  });
});

describe('qrPayload', () => {
  it('uses the link when given, otherwise a short summary', () => {
    expect(qrPayload(data(1, { link: 'https://flashnode.pages.dev/?repo=a/b' }))).toBe('https://flashnode.pages.dev/?repo=a/b');
    expect(qrPayload(data())).toBe('MAC aa:bb:cc:dd:ee:01\nCHIP ESP32-S3\nFW MicroPython v1.24.0\nDATE 2026-12-10');
    expect(qrPayload({ mac: 'aa:bb' })).toBe('MAC aa:bb');
    expect(qrPayload({})).toBe('');
  });
  it('squashes whitespace and newlines in fields', () => {
    expect(qrPayload({ firmware: 'a\nb\tc   d' })).toBe('FW a b c d');
  });
});

describe('labelDate', () => {
  it('formats local dates', () => {
    expect(labelDate(new Date(2026, 11, 10, 15).getTime())).toBe('2026-12-10');
    expect(labelDate(new Date(2026, 0, 5).getTime())).toBe('2026-01-05');
  });
});

describe('labelSvg', () => {
  it('is a well-formed SVG sized in mm with the label text', () => {
    const svg = labelSvg(data(), 62, 40);
    assertWellFormed(svg);
    expect(svg).toContain('width="62mm" height="40mm" viewBox="0 0 62 40"');
    expect(svg).toContain('AA:BB:CC:DD:EE:01');
    expect(svg).toContain('ESP32-S3');
    expect(svg).toContain('MicroPython v1.24.0');
    expect(svg).toContain('2026-12-10');
    expect(svg).toContain('shape-rendering="crispEdges"');
  });

  it('escapes hostile text (< & quotes)', () => {
    const evil = `<script>alert("x")</script> & 'q' </text><rect/>`;
    const svg = labelSvg(data(1, { firmware: evil, chip: '"><svg onload=x>', mac: '&amp;' }), 62, 40);
    assertWellFormed(svg);
    expect(svg).not.toContain('<script');
    expect(svg).not.toContain('onload=x>');
    expect(svg).toContain('&lt;');
    expect(svg).toContain('&amp;amp;');
    expect(svg).not.toMatch(/<rect\/>(?!<)/);
  });

  it('survives control characters and lone surrogates', () => {
    const svg = labelSvg(data(1, { firmware: 'a\u0000b\u0008c\ud800d' }), 62, 40);
    assertWellFormed(svg);
    expect(svg).not.toMatch(/[\u0000-\u0008\ud800]/);
  });

  it('truncates long text with an ellipsis instead of overflowing', () => {
    const svg = labelSvg(data(1, { firmware: 'X'.repeat(200) }), 29, 90);
    assertWellFormed(svg);
    expect(svg).toContain('…');
  });

  it('omits the QR (with a warning in layoutLabels) when the text cannot fit', () => {
    const sheet = layoutLabels([data(1, { link: 'https://example.com/' + '€'.repeat(980) })], 'a4-3x8');
    expect(sheet.warnings).toEqual([{ index: 0, code: 'qr_too_long' }]);
    assertWellFormed(sheet.pages[0]!.svg);
  });

  it('handles a label with no data at all', () => {
    assertWellFormed(labelSvg({}, 62, 40));
  });

  it('draws guides on request', () => {
    expect(labelSvg(data(), 62, 40, { guides: true })).toContain('stroke="#999999"');
    expect(labelSvg(data(), 62, 40)).not.toContain('stroke="#999999"');
  });
});

describe('layoutLabels', () => {
  it('fills an A4 3x8 sheet row by row and starts a new page after 24', () => {
    const labels = Array.from({ length: 30 }, (_, i) => data(i));
    const sheet = layoutLabels(labels, 'a4-3x8');
    expect(sheet.labelsPerPage).toBe(24);
    expect(sheet.pages).toHaveLength(2);
    expect(sheet.pages.map((p) => p.labelCount)).toEqual([24, 6]);
    const p0 = sheet.pages[0]!;
    expect(p0).toMatchObject({ widthMm: 210, heightMm: 297, cssPageSize: '210mm 297mm' });
    assertWellFormed(p0.svg);
    expect(p0.svg).toContain('width="210mm" height="297mm" viewBox="0 0 210 297"');
    const xs = [...p0.svg.matchAll(/<svg x="([\d.]+)" y="([\d.]+)" width="63.5"/g)].map((m) => [Number(m[1]), Number(m[2])]);
    expect(xs).toHaveLength(24);
    expect(xs[0]).toEqual([7.2, 12.9]);
    expect(xs[1]![0]).toBeCloseTo(7.2 + 63.5 + 2.54, 3);
    expect(xs[3]).toEqual([7.2, 12.9 + 33.9]); // 4th label starts row 2
  });

  it('skips already-used cells and applies calibration offsets', () => {
    const sheet = layoutLabels([data(1)], 'a4-3x8', { skip: 4, offsetXmm: 1, offsetYmm: -0.5 });
    const m = /<svg x="([\d.]+)" y="([\d.]+)" width="63.5"/.exec(sheet.pages[0]!.svg)!;
    expect(Number(m[1])).toBeCloseTo(7.2 + 63.5 + 2.54 + 1, 3); // cell 4 = row 1, col 1
    expect(Number(m[2])).toBeCloseTo(12.9 + 33.9 - 0.5, 3);
    expect(layoutLabels(Array.from({ length: 21 }, (_, i) => data(i)), 'a4-3x8', { skip: 5 }).pages).toHaveLength(2);
    expect(layoutLabels([data()], 'a4-3x8', { skip: 999 }).pages).toHaveLength(1); // clamped, never empty page
  });

  it('gives one page per label for tape and die-cut presets', () => {
    const tape = layoutLabels([data(1), data(2), data(3)], 'tape-62', { lengthMm: 30 });
    expect(tape.pages).toHaveLength(3);
    expect(tape.pages[0]).toMatchObject({ widthMm: 62, heightMm: 30, cssPageSize: '62mm 30mm' });
    const die = layoutLabels([data(1)], 'die-29x90');
    expect(die.pages[0]).toMatchObject({ widthMm: 29, heightMm: 90 });
    const land = layoutLabels([data(1)], 'die-29x90', { landscape: true });
    expect(land.pages[0]).toMatchObject({ widthMm: 90, heightMm: 29 });
    for (const s of [tape, die, land]) for (const p of s.pages) assertWellFormed(p.svg);
  });

  it('handles Letter sheets and empty input', () => {
    const letter = layoutLabels(Array.from({ length: 31 }, (_, i) => data(i)), 'letter-3x10');
    expect(letter.pages.map((p) => p.labelCount)).toEqual([30, 1]);
    expect(letter.pages[0]!.cssPageSize).toBe('215.9mm 279.4mm');
    expect(layoutLabels([], 'a4-3x8').pages).toEqual([]);
  });

  it('warns when the QR modules would print too small', () => {
    const dense = layoutLabels([data(1, { link: 'https://example.com/' + 'a'.repeat(900) })], 'letter-3x10');
    expect(dense.warnings[0]).toMatchObject({ index: 0, code: 'qr_too_dense' });
    expect(dense.warnings[0]!.moduleMm).toBeLessThan(0.34);
    expect(layoutLabels([data(1)], 'a4-3x8').warnings).toEqual([]);
  });

  it('the QR keeps the 4-module quiet zone inside the label and fits it', () => {
    const svg = labelSvg(data(), 62, 40);
    const m = /translate\(([\d.]+) ([\d.]+)\) scale\(([\d.]+)\)/.exec(svg)!;
    const scale = Number(m[3]);
    const total = Number(/<rect width="(\d+)" height="\d+" fill="#ffffff"\/>/.exec(svg)![1]);
    expect(Number(m[1]) + total * scale).toBeLessThanOrEqual(62);
    expect(Number(m[2]) + total * scale).toBeLessThanOrEqual(40.01);
    expect(total).toBeGreaterThanOrEqual(21 + 8);
  });
});

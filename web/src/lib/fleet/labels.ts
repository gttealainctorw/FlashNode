/**
 * Printable board labels: MAC, chip, firmware, date and a QR code.
 *
 * This module only produces SVG strings in millimetres. The UI renders each page SVG inside a print stylesheet
 * (`@page { size: <cssPageSize>; margin: 0 }`), so there is no HTML here. All text is escaped for XML, and the
 * QR modules are drawn as one path per label.
 *
 * Sheet presets are common stock layouts. // VERIFY: dimensions follow the published templates of the usual
 * products (Avery L7159-style 3x8 on A4, Avery 5160-style 3x10 on Letter, Brother 62 mm tape, 29x90 mm die-cut
 * labels); printers add their own margins, so `offsetXmm`/`offsetYmm` let the user calibrate.
 */
import { createQr, qrPathData, QR_QUIET_ZONE, type QrEcc } from './qr';
import { escapeXml, num } from './xml';

export type LabelPresetId = 'tape-62' | 'die-29x90' | 'a4-3x8' | 'letter-3x10';

export interface LabelPreset {
  readonly id: LabelPresetId;
  /** Spanish/English display names live in the i18n files; this is a neutral technical name. */
  readonly name: string;
  /** `continuous`: one label per page, length adjustable; `die`: fixed single label; `sheet`: grid of labels. */
  readonly kind: 'continuous' | 'die' | 'sheet';
  /** Page size in mm (for continuous tape the length is the default and can be overridden). */
  readonly pageWidth: number;
  readonly pageHeight: number;
  readonly labelWidth: number;
  readonly labelHeight: number;
  readonly columns: number;
  readonly rows: number;
  /** Position of the first label's top-left corner. */
  readonly marginLeft: number;
  readonly marginTop: number;
  /** Space between labels (0 for tape). */
  readonly gapX: number;
  readonly gapY: number;
}

export const LABEL_PRESETS: Readonly<Record<LabelPresetId, LabelPreset>> = {
  'tape-62': { id: 'tape-62', name: '62 mm continuous tape', kind: 'continuous', pageWidth: 62, pageHeight: 40, labelWidth: 62, labelHeight: 40, columns: 1, rows: 1, marginLeft: 0, marginTop: 0, gapX: 0, gapY: 0 },
  'die-29x90': { id: 'die-29x90', name: '29 x 90 mm label', kind: 'die', pageWidth: 29, pageHeight: 90, labelWidth: 29, labelHeight: 90, columns: 1, rows: 1, marginLeft: 0, marginTop: 0, gapX: 0, gapY: 0 },
  // 24 labels of 63.5 x 33.9 mm on A4 (3 columns, 8 rows)
  'a4-3x8': { id: 'a4-3x8', name: 'A4 3 x 8 sheet', kind: 'sheet', pageWidth: 210, pageHeight: 297, labelWidth: 63.5, labelHeight: 33.9, columns: 3, rows: 8, marginLeft: 7.2, marginTop: 12.9, gapX: 2.54, gapY: 0 },
  // 30 labels of 66.7 x 25.4 mm on US Letter (3 columns, 10 rows)
  'letter-3x10': { id: 'letter-3x10', name: 'Letter 3 x 10 sheet', kind: 'sheet', pageWidth: 215.9, pageHeight: 279.4, labelWidth: 66.7, labelHeight: 25.4, columns: 3, rows: 10, marginLeft: 4.76, marginTop: 12.7, gapX: 3.18, gapY: 0 },
};

export const LABEL_PRESET_IDS = Object.keys(LABEL_PRESETS) as LabelPresetId[];

export function getLabelPreset(id: string): LabelPreset | undefined {
  return (LABEL_PRESETS as Record<string, LabelPreset | undefined>)[id];
}

/** What is printed on one label. All fields optional; missing ones are left out. */
export interface LabelData {
  /** Any MAC spelling; printed as given (trimmed). */
  readonly mac?: string;
  readonly chip?: string;
  readonly firmware?: string;
  /** Already formatted, e.g. `2026-12-10`. See {@link labelDate}. */
  readonly date?: string;
  /** If set, the QR holds this link (e.g. the certificate or repo link) instead of the plain-text summary. */
  readonly link?: string;
}

export interface LabelOptions {
  /** Number of already-used cells at the start of the first sheet. */
  readonly skip?: number;
  /** Thin outline around every label (preview / calibration), not for final printing. */
  readonly guides?: boolean;
  /** Printer calibration, mm (can be negative). */
  readonly offsetXmm?: number;
  readonly offsetYmm?: number;
  /** Length of a continuous label, 20..200 mm. */
  readonly lengthMm?: number;
  /** Swap width and height of `tape-62`/`die` labels (content is laid out for the landscape shape). */
  readonly landscape?: boolean;
  readonly ecc?: QrEcc;
}

export interface LabelWarning {
  /** Index in the input list. */
  readonly index: number;
  /** `qr_too_dense`: modules smaller than {@link MIN_MODULE_MM}; `qr_too_long`: text did not fit, QR omitted. */
  readonly code: 'qr_too_dense' | 'qr_too_long';
  readonly moduleMm?: number;
}

export interface LabelPage {
  readonly index: number;
  readonly widthMm: number;
  readonly heightMm: number;
  /** Value for `@page { size: ... }`, e.g. `210mm 297mm`. */
  readonly cssPageSize: string;
  /** Number of labels drawn on this page. */
  readonly labelCount: number;
  /** Complete `<svg>` document of the page, sized in mm. */
  readonly svg: string;
}

export interface LabelSheet {
  readonly preset: LabelPreset;
  readonly pages: readonly LabelPage[];
  readonly warnings: readonly LabelWarning[];
  readonly labelsPerPage: number;
}

export const MAX_LABELS = 1000;
/** Smallest module a 300 dpi printer reproduces reliably (about 4 dots). */
export const MIN_MODULE_MM = 0.34;
const MIN_FONT = 2.0;
const MONO = "'IBM Plex Mono', ui-monospace, Menlo, Consolas, monospace";
const SANS = "'IBM Plex Sans', system-ui, 'Segoe UI', Arial, sans-serif";

/** `YYYY-MM-DD` in local time. */
export function labelDate(ms: number): string {
  const d = new Date(ms);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const oneLine = (s: string | undefined, max: number): string => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** The text stored in the QR: the link when there is one, else a short readable summary. */
export function qrPayload(data: LabelData): string {
  const link = oneLine(data.link, 1000);
  if (link) return link;
  const lines = [
    ['MAC', oneLine(data.mac, 24)],
    ['CHIP', oneLine(data.chip, 24)],
    ['FW', oneLine(data.firmware, 40)],
    ['DATE', oneLine(data.date, 24)],
  ].filter(([, v]) => v !== '');
  return lines.map(([k, v]) => `${k} ${v}`).join('\n');
}

/** Applies the preset's orientation/length options. */
export function resolvePreset(preset: LabelPreset, options: LabelOptions = {}): LabelPreset {
  let p = preset;
  if (p.kind === 'continuous' && options.lengthMm !== undefined && Number.isFinite(options.lengthMm)) {
    const len = Math.min(200, Math.max(20, options.lengthMm));
    p = { ...p, pageHeight: len, labelHeight: len };
  }
  if (options.landscape && p.kind !== 'sheet') {
    p = { ...p, pageWidth: p.pageHeight, pageHeight: p.pageWidth, labelWidth: p.labelHeight, labelHeight: p.labelWidth };
  }
  return p;
}

interface Line {
  readonly text: string;
  readonly mono: boolean;
  readonly bold: boolean;
}

/** Shrinks the font until `text` fits `maxWidth`, truncating with an ellipsis below {@link MIN_FONT}. */
function fit(text: string, maxWidth: number, font: number, mono: boolean): { text: string; font: number } {
  const ratio = mono ? 0.6 : 0.56;
  let f = font;
  while (f > MIN_FONT && text.length * f * ratio > maxWidth) f -= 0.1;
  f = Math.max(MIN_FONT, f);
  const maxChars = Math.max(1, Math.floor(maxWidth / (f * ratio)));
  return { text: text.length > maxChars ? text.slice(0, Math.max(1, maxChars - 1)) + '…' : text, font: f };
}

function lineSet(data: LabelData, height: number): Line[] {
  const mac = oneLine(data.mac, 24);
  const chip = oneLine(data.chip, 24);
  const fw = oneLine(data.firmware, 60);
  const date = oneLine(data.date, 24);
  const compact = height < 24;
  const lines: Line[] = [];
  if (mac) lines.push({ text: mac.toUpperCase(), mono: true, bold: true });
  if (compact) {
    const a = [chip, date].filter(Boolean).join(' · ');
    if (a) lines.push({ text: a, mono: false, bold: false });
    if (fw) lines.push({ text: fw, mono: false, bold: false });
  } else {
    if (chip) lines.push({ text: chip, mono: false, bold: true });
    if (fw) lines.push({ text: fw, mono: false, bold: false });
    if (date) lines.push({ text: date, mono: true, bold: false });
  }
  return lines;
}

interface Rendered {
  readonly body: string;
  readonly warning?: Omit<LabelWarning, 'index'>;
}

/** SVG content (no wrapping `<svg>`) of one label of `w` x `h` mm. */
function renderLabel(data: LabelData, w: number, h: number, ecc: QrEcc): Rendered {
  const pad = Math.min(2.2, Math.max(1, Math.min(w, h) * 0.06));
  const horizontal = w >= h * 1.25;
  let body = `<rect x="0" y="0" width="${num(w)}" height="${num(h)}" fill="#ffffff"/>`;

  // --- QR -----------------------------------------------------------------------------------------
  const payload = qrPayload(data);
  let warning: Rendered['warning'];
  let qrSide = 0;
  let qrX = pad;
  let qrY = pad;
  if (payload) {
    try {
      const qr = createQr(payload, { ecc });
      const total = qr.size + 2 * QR_QUIET_ZONE;
      qrSide = horizontal ? Math.min(h - 2 * pad, w * 0.45) : Math.min(w - 2 * pad, h * 0.5);
      const module = qrSide / total;
      if (module < MIN_MODULE_MM) warning = { code: 'qr_too_dense', moduleMm: Math.round(module * 1000) / 1000 };
      qrX = horizontal ? pad : (w - qrSide) / 2;
      qrY = horizontal ? (h - qrSide) / 2 : pad;
      body +=
        `<g transform="translate(${num(qrX)} ${num(qrY)}) scale(${num(module)})" shape-rendering="crispEdges">` +
        `<rect width="${total}" height="${total}" fill="#ffffff"/>` +
        `<path fill="#000000" d="${qrPathData(qr, QR_QUIET_ZONE)}"/></g>`;
    } catch {
      warning = { code: 'qr_too_long' };
      qrSide = 0;
    }
  }

  // --- text ---------------------------------------------------------------------------------------
  const lines = lineSet(data, h);
  if (lines.length > 0) {
    const area = horizontal
      ? { x: qrSide > 0 ? qrX + qrSide + pad : pad, y: pad, w: w - (qrSide > 0 ? qrX + qrSide + pad : pad) - pad, h: h - 2 * pad }
      : { x: pad, y: qrSide > 0 ? qrY + qrSide + pad * 0.5 : pad, w: w - 2 * pad, h: h - (qrSide > 0 ? qrY + qrSide + pad * 0.5 : pad) - pad };
    const lineH = Math.min(area.h / lines.length, 6);
    const font = Math.min(4, Math.max(MIN_FONT, lineH * 0.62));
    let y = area.y + (area.h - lineH * lines.length) / 2;
    for (const line of lines) {
      const f = fit(line.text, area.w, font, line.mono);
      const baseline = y + lineH / 2 + f.font * 0.35;
      body +=
        `<text x="${num(area.x)}" y="${num(baseline)}" font-family="${line.mono ? MONO : SANS}" font-size="${num(f.font)}" ` +
        `${line.bold ? 'font-weight="700" ' : ''}fill="#000000">${escapeXml(f.text)}</text>`;
      y += lineH;
    }
  }
  return warning ? { body, warning } : { body };
}

function accessibleName(data: LabelData): string {
  return ['Label', oneLine(data.mac, 24), oneLine(data.chip, 24), oneLine(data.firmware, 60), oneLine(data.date, 24)].filter(Boolean).join(' ');
}

/** One label as a standalone SVG of `widthMm` x `heightMm` (for previews and single-label printing). */
export function labelSvg(data: LabelData, widthMm: number, heightMm: number, options: { ecc?: QrEcc; guides?: boolean } = {}): string {
  const w = Math.max(10, widthMm);
  const h = Math.max(10, heightMm);
  const r = renderLabel(data, w, h, options.ecc ?? 'M');
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${num(w)}mm" height="${num(h)}mm" viewBox="0 0 ${num(w)} ${num(h)}" role="img" aria-label="${escapeXml(accessibleName(data))}">` +
    r.body +
    (options.guides ? `<rect x="0.1" y="0.1" width="${num(w - 0.2)}" height="${num(h - 0.2)}" fill="none" stroke="#999999" stroke-width="0.2"/>` : '') +
    `</svg>`
  );
}

/**
 * Lays labels out on pages of the chosen preset. Sheet presets fill row by row (after `skip` used cells); tape and
 * die-cut presets give one page per label. Returns ready-to-render SVG documents plus warnings.
 */
export function layoutLabels(labels: readonly LabelData[], presetId: LabelPresetId, options: LabelOptions = {}): LabelSheet {
  const base = LABEL_PRESETS[presetId];
  const preset = resolvePreset(base, options);
  const list = labels.slice(0, MAX_LABELS);
  const ecc = options.ecc ?? 'M';
  const perPage = preset.columns * preset.rows;
  const skip = Math.max(0, Math.min(perPage - 1, Math.floor(options.skip ?? 0)));
  const dx = Number.isFinite(options.offsetXmm) ? (options.offsetXmm as number) : 0;
  const dy = Number.isFinite(options.offsetYmm) ? (options.offsetYmm as number) : 0;
  const warnings: LabelWarning[] = [];

  const pages: LabelPage[] = [];
  let cell = preset.kind === 'sheet' ? skip : 0;
  let current: { parts: string[]; count: number } | undefined;

  const flush = (): void => {
    if (!current) return;
    const { pageWidth: pw, pageHeight: ph } = preset;
    pages.push({
      index: pages.length,
      widthMm: pw,
      heightMm: ph,
      cssPageSize: `${num(pw)}mm ${num(ph)}mm`,
      labelCount: current.count,
      svg:
        `<svg xmlns="http://www.w3.org/2000/svg" width="${num(pw)}mm" height="${num(ph)}mm" viewBox="0 0 ${num(pw)} ${num(ph)}" role="group" aria-label="Labels page ${pages.length + 1}">` +
        current.parts.join('') +
        `</svg>`,
    });
    current = undefined;
  };

  list.forEach((data, index) => {
    if (cell >= perPage) {
      flush();
      cell = 0;
    }
    current ??= { parts: [], count: 0 };
    const col = cell % preset.columns;
    const row = Math.floor(cell / preset.columns);
    const x = preset.marginLeft + col * (preset.labelWidth + preset.gapX) + dx;
    const y = preset.marginTop + row * (preset.labelHeight + preset.gapY) + dy;
    const r = renderLabel(data, preset.labelWidth, preset.labelHeight, ecc);
    if (r.warning) warnings.push({ index, ...r.warning });
    current.parts.push(
      `<svg x="${num(x)}" y="${num(y)}" width="${num(preset.labelWidth)}" height="${num(preset.labelHeight)}" viewBox="0 0 ${num(preset.labelWidth)} ${num(preset.labelHeight)}">` +
        `<title>${escapeXml(accessibleName(data))}</title>` +
        r.body +
        (options.guides ? `<rect x="0.1" y="0.1" width="${num(preset.labelWidth - 0.2)}" height="${num(preset.labelHeight - 0.2)}" fill="none" stroke="#999999" stroke-width="0.2"/>` : '') +
        `</svg>`,
    );
    current.count++;
    cell++;
  });
  flush();
  return { preset, pages, warnings, labelsPerPage: perPage };
}

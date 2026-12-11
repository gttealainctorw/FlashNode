/**
 * QR codes generated in the browser (no external service) with `qrcode-generator`.
 *
 * - Text is always encoded as UTF-8 bytes (the library's default encoder is Latin-1 and would mangle `ñ`).
 * - SVG output is one merged `<path>` with `shape-rendering="crispEdges"`, a 4-module quiet zone by default
 *   (the QR specification minimum) and a `<title>` for assistive technology.
 * - {@link drawQrToCanvas} draws the same matrix on a canvas context for PNG export.
 */
import qrcode from 'qrcode-generator';
import { escapeXml, num, safeColor } from './xml';

export type QrEcc = 'L' | 'M' | 'Q' | 'H';

/** Quiet zone required by the QR specification, in modules. */
export const QR_QUIET_ZONE = 4;
export const QR_MAX_VERSION = 40;

export interface QrMatrix {
  /** Modules per side (21 for version 1 ... 177 for version 40). */
  readonly size: number;
  /** QR version 1..40. */
  readonly version: number;
  /** Error-correction level actually used (may be lower than requested when `autoEcc` kicked in). */
  readonly ecc: QrEcc;
  /** Length of the UTF-8 payload in bytes. */
  readonly bytes: number;
  isDark(row: number, col: number): boolean;
}

export class QrTooLongError extends Error {
  constructor(readonly bytes: number, readonly ecc: QrEcc) {
    super(`The text (${bytes} bytes) does not fit in a QR code at level ${ecc}`);
    this.name = 'QrTooLongError';
  }
}

export interface QrOptions {
  /** Requested error-correction level. Default `M`. */
  readonly ecc?: QrEcc;
  /** When the text does not fit, retry with lower levels (H -> Q -> M -> L) instead of failing. Default true. */
  readonly autoEcc?: boolean;
  /** Smallest version to use (1..40); useful to keep a series of labels the same size. */
  readonly minVersion?: number;
}

const ECC_ORDER: readonly QrEcc[] = ['H', 'Q', 'M', 'L'];

/** UTF-8 bytes as a "binary string" (each char = one byte): what the library's byte mode consumes. */
function utf8BinaryString(text: string): { binary: string; bytes: number } {
  const encoded = new TextEncoder().encode(text);
  let binary = '';
  for (const b of encoded) binary += String.fromCharCode(b);
  return { binary, bytes: encoded.length };
}

function build(binary: string, bytes: number, ecc: QrEcc, minVersion: number): QrMatrix {
  let qr: ReturnType<typeof qrcode>;
  try {
    // Version 0 = automatic. A minimum version is honoured by trying versions upwards.
    qr = qrcode(minVersion > 1 ? (minVersion as Parameters<typeof qrcode>[0]) : 0, ecc);
    qr.addData(binary, 'Byte');
    qr.make();
  } catch {
    throw new QrTooLongError(bytes, ecc);
  }
  const size = qr.getModuleCount();
  const modules = new Uint8Array(size * size);
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) modules[r * size + c] = qr.isDark(r, c) ? 1 : 0;
  return {
    size,
    version: (size - 17) / 4,
    ecc,
    bytes,
    isDark: (row, col) => row >= 0 && col >= 0 && row < size && col < size && modules[row * size + col] === 1,
  };
}

/** Creates the QR matrix for `text`. Throws {@link QrTooLongError} when it does not fit even at level L. */
export function createQr(text: string, options: QrOptions = {}): QrMatrix {
  const wanted = options.ecc ?? 'M';
  const minVersion = Math.min(QR_MAX_VERSION, Math.max(1, Math.floor(options.minVersion ?? 1)));
  const { binary, bytes } = utf8BinaryString(text);
  const levels = options.autoEcc === false ? [wanted] : ECC_ORDER.slice(ECC_ORDER.indexOf(wanted));
  let last: QrTooLongError | undefined;
  for (const level of levels) {
    try {
      return build(binary, bytes, level, minVersion);
    } catch (e) {
      if (!(e instanceof QrTooLongError)) throw e;
      last = e;
    }
  }
  throw last ?? new QrTooLongError(bytes, wanted);
}

/** Does `text` fit in a QR code at `ecc` (no automatic downgrade)? */
export function fitsInQr(text: string, ecc: QrEcc = 'M'): boolean {
  try {
    createQr(text, { ecc, autoEcc: false });
    return true;
  } catch {
    return false;
  }
}

/**
 * SVG path data (`M..h..v..h..z` runs, merged per row) for the dark modules. Coordinates are in modules, offset by
 * `quiet` so the path can be dropped inside an SVG whose viewBox already includes the quiet zone.
 */
export function qrPathData(matrix: QrMatrix, quiet = 0): string {
  const parts: string[] = [];
  for (let r = 0; r < matrix.size; r++) {
    let c = 0;
    while (c < matrix.size) {
      if (!matrix.isDark(r, c)) {
        c++;
        continue;
      }
      let end = c;
      while (end < matrix.size && matrix.isDark(r, end)) end++;
      parts.push(`M${c + quiet} ${r + quiet}h${end - c}v1h-${end - c}z`);
      c = end;
    }
  }
  return parts.join('');
}

export interface QrSvgOptions extends QrOptions {
  /** Quiet zone in modules. Default 4 (the minimum the specification asks for). */
  readonly quiet?: number;
  /** Colour of the dark modules, `#rgb`/`#rrggbb`. Default `#000000`. */
  readonly dark?: string;
  /** Background colour; `null` for a transparent background. Default `#ffffff`. */
  readonly light?: string | null;
  /** Accessible name. Default "QR code". */
  readonly title?: string;
  /** Extra description (e.g. the link the code opens). */
  readonly description?: string;
  /** Pixel width/height attributes; omit to let CSS size the SVG. */
  readonly pixelSize?: number;
  /** Prefix of the element ids, to keep several inline SVGs on one page apart. Default `qr`. */
  readonly idPrefix?: string;
}

/** Builds the SVG for an existing matrix. */
export function matrixToSvg(matrix: QrMatrix, options: QrSvgOptions = {}): string {
  const quiet = Math.max(0, Math.floor(options.quiet ?? QR_QUIET_ZONE));
  const total = matrix.size + 2 * quiet;
  const dark = safeColor(options.dark, '#000000');
  const light = options.light === null ? null : safeColor(options.light, '#ffffff');
  const prefix = (options.idPrefix ?? 'qr').replace(/[^A-Za-z0-9_-]/g, '') || 'qr';
  const title = options.title ?? 'QR code';
  const size = options.pixelSize !== undefined && options.pixelSize > 0 ? ` width="${num(options.pixelSize)}" height="${num(options.pixelSize)}"` : '';
  const labelled = options.description ? `${prefix}-title ${prefix}-desc` : `${prefix}-title`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}"${size} shape-rendering="crispEdges" role="img" aria-labelledby="${labelled}">` +
    `<title id="${prefix}-title">${escapeXml(title)}</title>` +
    (options.description ? `<desc id="${prefix}-desc">${escapeXml(options.description)}</desc>` : '') +
    (light === null ? '' : `<rect width="${total}" height="${total}" fill="${light}"/>`) +
    `<path fill="${dark}" d="${qrPathData(matrix, quiet)}"/>` +
    `</svg>`
  );
}

/** Encodes `text` and returns the SVG string. Throws {@link QrTooLongError} if it cannot fit. */
export function qrToSvg(text: string, options: QrSvgOptions = {}): string {
  return matrixToSvg(createQr(text, options), options);
}

/** The minimal subset of CanvasRenderingContext2D needed to paint a QR code (also satisfied by test doubles). */
export interface QrCanvasContext {
  fillStyle: string | CanvasGradient | CanvasPattern;
  fillRect(x: number, y: number, w: number, h: number): void;
}

export interface QrCanvasOptions {
  readonly x?: number;
  readonly y?: number;
  /** Side of the square area (quiet zone included), in canvas pixels. */
  readonly size: number;
  readonly quiet?: number;
  readonly dark?: string;
  /** `null` = leave the background untouched. */
  readonly light?: string | null;
}

/**
 * Paints the QR code inside a `size` x `size` square. Modules are drawn with an integer pixel size so edges stay
 * sharp (the code is centred in the square, leftover pixels become extra quiet zone). Returns the module size in px.
 */
export function drawQrToCanvas(ctx: QrCanvasContext, matrix: QrMatrix, options: QrCanvasOptions): number {
  const quiet = Math.max(0, Math.floor(options.quiet ?? QR_QUIET_ZONE));
  const total = matrix.size + 2 * quiet;
  const px = Math.max(1, Math.floor(options.size / total));
  const used = px * total;
  const x0 = (options.x ?? 0) + Math.floor((options.size - used) / 2);
  const y0 = (options.y ?? 0) + Math.floor((options.size - used) / 2);
  if (options.light !== null) {
    ctx.fillStyle = safeColor(options.light, '#ffffff');
    ctx.fillRect(options.x ?? 0, options.y ?? 0, options.size, options.size);
  }
  ctx.fillStyle = safeColor(options.dark, '#000000');
  for (let r = 0; r < matrix.size; r++) {
    let c = 0;
    while (c < matrix.size) {
      if (!matrix.isDark(r, c)) {
        c++;
        continue;
      }
      let end = c;
      while (end < matrix.size && matrix.isDark(r, end)) end++;
      ctx.fillRect(x0 + (c + quiet) * px, y0 + (r + quiet) * px, (end - c) * px, px);
      c = end;
    }
  }
  return px;
}

/** Renders `text` to a PNG blob (browser only: uses a canvas). `sizePx` defaults to 512. */
export async function qrToPngBlob(text: string, options: QrOptions & Omit<QrCanvasOptions, 'size'> & { sizePx?: number } = {}): Promise<Blob> {
  const size = Math.min(4096, Math.max(64, Math.floor(options.sizePx ?? 512)));
  const matrix = createQr(text, options);
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(size, size);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D is not available');
    drawQrToCanvas(ctx, matrix, { ...options, size, x: 0, y: 0 });
    return canvas.convertToBlob({ type: 'image/png' });
  }
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D is not available');
  drawQrToCanvas(ctx, matrix, { ...options, size, x: 0, y: 0 });
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('PNG export failed'))), 'image/png');
  });
}

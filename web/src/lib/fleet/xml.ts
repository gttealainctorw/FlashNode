/** Small XML/SVG text helpers shared by qr.ts, labels.ts and badge.ts. */

/** Characters that are not allowed in XML 1.0 documents (control characters, U+FFFE/F, lone surrogates). */
// eslint-disable-next-line no-control-regex
const XML_INVALID = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * Escapes text for use in XML/SVG text nodes AND double- or single-quoted attribute values.
 * Characters that XML 1.0 cannot represent are dropped, so the output is always well-formed.
 */
export function escapeXml(text: string): string {
  return text
    .replace(XML_INVALID, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Formats a number for SVG output: at most 3 decimals, no trailing zeros, never "NaN"/"Infinity". */
export function num(n: number): string {
  if (!Number.isFinite(n)) return '0';
  return String(Math.round(n * 1000) / 1000);
}

/** `#rgb`, `#rrggbb` or `#rrggbbaa` only (never a free-form CSS string, so it cannot break out of an attribute). */
export const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

/** Returns `value` when it is a safe hex colour, otherwise `fallback`. */
export function safeColor(value: string | undefined, fallback: string): string {
  return value !== undefined && HEX_COLOR.test(value) ? value : fallback;
}

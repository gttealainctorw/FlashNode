// Chip-name helpers (pure): form factor mapping and the text engraved on the module shield.
import type { FormFactor } from './types';

export interface ParsedChip {
  /** Family as engraved, e.g. "ESP32-S3". */
  family: string;
  /** Silicon variant / ordering code, e.g. "D0WD-V3". */
  variant?: string;
  /** Package, e.g. "QFN56". */
  pkg?: string;
  /** Silicon revision, e.g. "v0.2". */
  revision?: string;
}

const FAMILY_RE = /\bESP32(?:-([SCHP]\d{1,2}))?\b/;
const OTHER_RE = /\bESP\d{4,5}[A-Z]?\b/;
const REVISION_RE = /\brev(?:ision)?\.?\s*v?(\d+(?:\.\d+)?)/i;

/** Splits a loader chip description ("ESP32-S3 (QFN56) (revision v0.2)") into engravable parts. */
export function parseChip(raw: string | undefined): ParsedChip | undefined {
  if (!raw) return undefined;
  const text = String(raw).trim().toUpperCase().replace(/[_\s]+/g, ' ');
  if (!text) return undefined;

  let revision: string | undefined;
  const rev = REVISION_RE.exec(text);
  if (rev) revision = `v${rev[1]}`;

  const fam = FAMILY_RE.exec(text);
  const other = fam ? undefined : OTHER_RE.exec(text);
  if (!fam && !other) return { family: text.replace(/\([^)]*\)/g, '').trim().slice(0, 18) || 'ESP32', revision };

  const family = (fam ? fam[0] : other?.[0]) ?? 'ESP32';
  const afterIdx = (fam ? fam.index : (other?.index ?? 0)) + family.length;
  const rest = text.slice(afterIdx);

  let pkg: string | undefined;
  const paren = /\(([^)]*)\)/g;
  for (let m = paren.exec(rest); m; m = paren.exec(rest)) {
    const inner = (m[1] ?? '').trim();
    if (!inner || REVISION_RE.test(inner)) continue;
    if (/^(QFN|QFP|LGA|BGA|WLCSP)/.test(inner)) pkg = inner.replace(/\s+/g, '');
  }
  const variantMatch = /^-([A-Z0-9][A-Z0-9-]*)/.exec(rest.replace(/\(.*$/, '').trim());
  const variant = variantMatch?.[1]?.replace(/-+$/, '') || undefined;
  return { family, variant, pkg, revision };
}

/** Maps a chip name to the board shape that suits it best (spec 2.2). Unknown chips use devkit-narrow. */
export function formFactorForChip(chip: string): FormFactor {
  const parsed = parseChip(chip);
  switch (parsed?.family) {
    case 'ESP32':
    case 'ESP32-S2':
      return 'devkit-wide';
    case 'ESP32-C3':
      return 'mini';
    default:
      return 'devkit-narrow';
  }
}

export function formatMB(mb: number | undefined): string | undefined {
  if (mb === undefined || !Number.isFinite(mb) || mb <= 0) return undefined;
  if (mb < 1) return `${Math.round(mb * 1024)} KB`;
  const rounded = Math.round(mb * 100) / 100;
  return `${rounded} MB`;
}

export interface LabelLines {
  /** Big engraved text. */
  title: string;
  /** Variant / package line (may be empty). */
  detail: string;
  /** Silicon revision line (may be empty). */
  revision: string;
  /** Memory line (may be empty), e.g. "FLASH 8 MB · PSRAM 2 MB". */
  memory: string;
}

/** Text engraved on the RF shield for the detected chip. */
export function formatLabelLines(chip: string | undefined, flashMB?: number, psramMB?: number): LabelLines {
  const parsed = parseChip(chip);
  const title = parsed?.family ?? 'ESP32';
  const detail = parsed ? [parsed.variant, parsed.pkg].filter(Boolean).join(' \u00B7 ') : '';
  const revision = parsed?.revision ? `REV ${parsed.revision}` : '';
  const parts: string[] = [];
  const f = formatMB(flashMB);
  const p = formatMB(psramMB);
  if (f) parts.push(`FLASH ${f}`);
  if (p) parts.push(`PSRAM ${p}`);
  return { title, detail, revision, memory: parts.join(' \u00B7 ') };
}

/** Stable key: the label texture is only redrawn when this changes. */
export function labelKey(l: LabelLines): string {
  return [l.title, l.detail, l.revision, l.memory].join('|');
}

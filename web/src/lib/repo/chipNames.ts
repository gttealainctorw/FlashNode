/** Mapping between free-text chip names (manifests, asset names, board ids) and `lib/chips` names. */
import { chipByName } from '../chips';

const VARIANT = '(?:s2|s3|c2|c3|c5|c6|c61|h2|h4|h21|p4|s31)';

/** "esp32s3", "ESP32-S3", "ESP32_S3" -> "ESP32-S3"; "ESP32" -> "ESP32"; unknown -> undefined. */
export function canonicalChip(raw: string): string | undefined {
  const s = raw.trim().toLowerCase().replace(/\s+/g, '');
  if (s === 'esp32') return 'ESP32';
  if (s === 'esp8266') return 'ESP8266';
  const m = new RegExp(`^esp32[-_]?(${VARIANT})$`).exec(s);
  if (!m) return undefined;
  const name = `ESP32-${m[1]!.toUpperCase()}`;
  return chipByName(name) ? name : undefined;
}

/**
 * Chips explicitly named inside a file name. "esp32" is only reported when it is NOT the prefix of a
 * variant ("esp32s3" is S3, not ESP32). Bare "s3"/"c3"... tokens count only as separate words
 * ("firmware-s3.bin"), so "wifi_s3cure" or "webs3rver" do not match.
 */
export function chipsInName(name: string): Set<string> {
  const lower = name.toLowerCase();
  const found = new Set<string>();
  const variantRe = new RegExp(`esp32[-_ ]?(${VARIANT})(?![a-z0-9])`, 'g');
  for (const m of lower.matchAll(variantRe)) {
    const c = canonicalChip(`esp32-${m[1]}`);
    if (c) found.add(c);
  }
  // vendor names glue the chip to the product: "tasmota32s3", "wled32c3"
  const glued = new RegExp(`[a-z]32(${VARIANT})(?![a-z0-9])`, 'g');
  for (const m of lower.matchAll(glued)) {
    const c = canonicalChip(`esp32-${m[1]}`);
    if (c) found.add(c);
  }
  // variant-less "esp32": must not be followed by a variant token
  const plain = new RegExp(`esp32(?![-_ ]?${VARIANT}(?![a-z0-9]))`, 'g');
  if (plain.test(lower.replace(variantRe, '_'))) found.add('ESP32');
  if (/esp8266/.test(lower)) found.add('ESP8266');
  // standalone variant tokens ("-s3-", "_c6.")
  const alone = new RegExp(`(?:^|[^a-z0-9])(${VARIANT})(?=$|[^a-z0-9])`, 'g');
  for (const m of lower.matchAll(alone)) {
    const c = canonicalChip(`esp32-${m[1]}`);
    if (c) found.add(c);
  }
  return found;
}

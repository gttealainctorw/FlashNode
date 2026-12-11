/**
 * Secrets never reach an AI provider (spec 4.3). Before anything is sent:
 *  1. user-entered secret values (Wi-Fi password, tokens...) are replaced by `{{NAME}}` placeholders, also in their
 *     JSON-escaped and URL-encoded spellings (`{{NAME__JSON}}`, `{{NAME__URL}}`);
 *  2. well-known secret shapes are replaced too (GitHub / Anthropic / OpenAI-style / Google / Slack / AWS keys, JWTs,
 *     private keys, Bearer tokens, URL credentials, `password = "..."` assignments, `WiFi.begin("ssid","pass")`, .env and
 *     YAML lines).
 * After the answer comes back, `restore()` swaps placeholders for the real values locally (right before upload).
 * The same Redactor instance must be used for the whole task so numbering and values stay consistent.
 */
import type { ConfigField } from '../contracts';

export interface SecretInput {
  /** Becomes the placeholder name: `WIFI_PASSWORD` -> `{{WIFI_PASSWORD}}`. */
  readonly name: string;
  readonly value: string;
}

interface Rule {
  readonly kind: string;
  readonly re: RegExp;
}

// All regexes: global + hasIndices ('d') so the span of the capture group (the secret itself) is known.
const RULES: readonly Rule[] = [
  { kind: 'PRIVATE_KEY', re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/dg },
  { kind: 'GITHUB_TOKEN', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,255}/dg },
  { kind: 'GITHUB_TOKEN', re: /\bgithub_pat_[A-Za-z0-9_]{20,255}/dg },
  { kind: 'API_KEY', re: /\bsk-[A-Za-z0-9][A-Za-z0-9_-]{18,}/dg },
  { kind: 'GOOGLE_API_KEY', re: /\bAIza[0-9A-Za-z_-]{30,}/dg },
  { kind: 'SLACK_TOKEN', re: /\bxox[abprsoe]-[A-Za-z0-9-]{10,}/dg },
  { kind: 'SLACK_TOKEN', re: /\bxapp-[A-Za-z0-9-]{10,}/dg },
  { kind: 'JWT', re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/dg },
  { kind: 'AWS_ACCESS_KEY', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/dg },
  { kind: 'API_KEY', re: /\b(?:gsk_[A-Za-z0-9]{20,}|csk-[A-Za-z0-9]{20,}|hf_[A-Za-z0-9]{30,})/dg },
  { kind: 'BEARER_TOKEN', re: /\bBearer\s+([A-Za-z0-9._~+/=-]{20,})/dg },
  { kind: 'PASSWORD', re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/'"]+:([^\s@/'"]+)@/dg },
  { kind: 'WIFI_PASSWORD', re: /WiFi\.begin\(\s*(?:"[^"\n]*"|'[^'\n]*'|[A-Za-z_]\w*)\s*,\s*"([^"\n]+)"/dg },
  { kind: 'WIFI_PASSWORD', re: /\.connect\(\s*(?:'[^'\n]*'|"[^"\n]*")\s*,\s*(?:'([^'\n]+)'|"([^"\n]+)")/dg },
  {
    kind: 'PASSWORD',
    re: /#define\s+[A-Za-z0-9_]{0,60}(?:PASS|PWD|PSK|SECRET|TOKEN|API_?KEY)[A-Za-z0-9_]{0,60}\s+"((?:[^"\\\n]|\\.)+)"/dgi,
  },
  {
    kind: 'PASSWORD',
    re: /(?<![A-Za-z0-9])[A-Za-z0-9_.-]{0,60}(?:pass(?:word|wd|phrase)?|pwd|psk|secret|token|api[_-]?key|apikey|auth[_-]?key|private[_-]?key|credential)s?[A-Za-z0-9_.-]{0,60}["']?\s*[:=]\s*(?:[rubf]{0,2})(?:"((?:[^"\\\n]|\\.)+)"|'((?:[^'\\\n]|\\.)+)')/dgi,
  },
  {
    kind: 'PASSWORD',
    re: /^[ \t]*(?:export[ \t]+)?[A-Za-z0-9_]{0,60}(?:PASSWORD|PASSWD|SECRET|TOKEN|API_?KEY|PSK|PRIVATE_KEY)[A-Za-z0-9_]{0,60}[ \t]*=[ \t]*([^\s"'#][^\s#]*)/dgim,
  },
  {
    kind: 'PASSWORD',
    re: /^[ \t-]*[A-Za-z0-9_.-]{0,60}(?:password|passwd|secret|token|api[_-]?key|psk)[A-Za-z0-9_.-]{0,60}[ \t]*:[ \t]*([^\s"'#{][^\s#]*)[ \t]*$/dgim,
  },
];

const PLACEHOLDER_RE = /\{\{([A-Z][A-Z0-9_]*)\}\}/g;

interface Candidate {
  start: number;
  end: number;
  /** Named placeholder (user secret) or undefined -> allocated from `kind`. */
  placeholder?: string;
  kind?: string;
  priority: number;
}

interface UserLiteral {
  readonly placeholder: string;
  readonly literal: string;
}

/** `WIFI password` -> `WIFI_PASSWORD`. */
export function placeholderName(raw: string): string {
  let n = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!n) n = 'SECRET';
  if (!/^[A-Z]/.test(n)) n = `S_${n}`;
  return n;
}

export const placeholderToken = (name: string): string => `{{${name}}}`;

/** Placeholder tokens present in a text (unique, in order). */
export function findPlaceholders(text: string): string[] {
  const seen = new Set<string>();
  for (const m of text.matchAll(PLACEHOLDER_RE)) seen.add(m[0]);
  return [...seen];
}

export class Redactor {
  /** placeholder token -> original text (restore). */
  private readonly values = new Map<string, string>();
  /** original text -> placeholder (same value, same placeholder). */
  private readonly byValue = new Map<string, string>();
  private readonly counters = new Map<string, number>();
  private readonly user: UserLiteral[] = [];
  private readonly usedNames = new Set<string>();

  constructor(secrets: readonly SecretInput[] = [], private readonly opts: { patterns?: boolean } = {}) {
    for (const s of secrets) this.addSecret(s.name, s.value);
  }

  /** Registers a user-entered secret. Empty values are ignored. Returns the placeholder token (or undefined). */
  addSecret(name: string, value: string): string | undefined {
    if (!value) return undefined;
    const existing = this.byValue.get(value);
    if (existing && this.user.some((u) => u.placeholder === existing)) return existing;
    let base = placeholderName(name);
    let n = base;
    for (let i = 2; this.usedNames.has(n); i++) n = `${base}_${i}`;
    base = n;
    this.usedNames.add(base);
    const token = placeholderToken(base);
    this.register(token, value);
    this.user.push({ placeholder: token, literal: value });
    const json = JSON.stringify(value).slice(1, -1);
    if (json !== value) {
      const t = placeholderToken(`${base}__JSON`);
      this.register(t, json);
      this.user.push({ placeholder: t, literal: json });
    }
    const url = encodeURIComponent(value);
    if (url !== value && url !== json) {
      const t = placeholderToken(`${base}__URL`);
      this.register(t, url);
      this.user.push({ placeholder: t, literal: url });
    }
    return token;
  }

  private register(token: string, value: string): void {
    this.values.set(token, value);
    if (!this.byValue.has(value)) this.byValue.set(value, token);
  }

  private allocate(kind: string, value: string): string {
    const known = this.byValue.get(value);
    if (known) return known;
    let token: string;
    do {
      const n = (this.counters.get(kind) ?? 0) + 1;
      this.counters.set(kind, n);
      token = placeholderToken(`${kind}_${n}`);
    } while (this.values.has(token));
    this.register(token, value);
    return token;
  }

  /** Every placeholder created so far (for the UI: "3 secrets were hidden from the AI"). */
  placeholders(): string[] {
    return [...this.values.keys()];
  }

  /** Number of distinct secret values hidden so far. */
  get hiddenCount(): number {
    return this.byValue.size;
  }

  private collect(text: string): Candidate[] {
    const found: Candidate[] = [];
    for (const u of this.user) {
      const lit = u.literal;
      // Very short secrets (PINs) would hit unrelated text: require non-word neighbours.
      const short = [...lit].length < 4;
      if (short) {
        const re = new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRe(lit)}(?![\\p{L}\\p{N}_])`, 'gu');
        for (const m of text.matchAll(re)) found.push({ start: m.index, end: m.index + lit.length, placeholder: u.placeholder, priority: 100 });
      } else {
        for (let i = text.indexOf(lit); i >= 0; i = text.indexOf(lit, i + lit.length)) {
          found.push({ start: i, end: i + lit.length, placeholder: u.placeholder, priority: 100 });
        }
      }
    }
    if (this.opts.patterns !== false) {
      for (const rule of RULES) {
        rule.re.lastIndex = 0;
        for (const m of text.matchAll(rule.re)) {
          const indices = (m as RegExpMatchArray & { indices?: ([number, number] | undefined)[] }).indices;
          let span: [number, number] | undefined;
          if (m.length > 1) {
            for (let g = 1; g < m.length; g++) {
              if (m[g] !== undefined && indices?.[g]) {
                span = indices[g];
                break;
              }
            }
            if (!span) continue;
          } else {
            span = [m.index, m.index + m[0].length];
          }
          const value = text.slice(span[0], span[1]);
          if (!value || /^\{\{[A-Z][A-Z0-9_]*\}\}$/.test(value)) continue; // already a placeholder / nothing to hide
          found.push({ start: span[0], end: span[1], kind: rule.kind, priority: 10 });
        }
      }
    }
    return found;
  }

  /** Returns `text` with every secret replaced by its placeholder. */
  redact(text: string): string {
    if (!text) return text;
    const cands = this.collect(text).sort((a, b) => a.start - b.start || b.priority - a.priority || b.end - a.end);
    if (cands.length === 0) return text;

    // Cluster overlapping spans; a cluster is replaced by ONE placeholder so no fragment of any secret survives.
    interface Cluster {
      start: number;
      end: number;
      members: Candidate[];
    }
    const clusters: Cluster[] = [];
    for (const c of cands) {
      const last = clusters[clusters.length - 1];
      if (last && c.start < last.end) {
        last.end = Math.max(last.end, c.end);
        last.members.push(c);
      } else {
        clusters.push({ start: c.start, end: c.end, members: [c] });
      }
    }

    let out = '';
    let pos = 0;
    for (const cl of clusters) {
      out += text.slice(pos, cl.start);
      const whole = cl.members.filter((m) => m.start === cl.start && m.end === cl.end).sort((a, b) => b.priority - a.priority)[0];
      const original = text.slice(cl.start, cl.end);
      let token: string;
      if (whole?.placeholder) {
        token = whole.placeholder;
      } else if (whole?.kind && cl.members.length === 1) {
        token = this.allocate(whole.kind, original);
      } else if (whole?.kind) {
        // Several overlapping detections around the same span: keep the most specific kind.
        token = this.allocate(whole.kind, original);
      } else {
        token = this.allocate('SECRET', original);
      }
      out += token;
      pos = cl.end;
    }
    return out + text.slice(pos);
  }

  /** Replaces known placeholders by their real values (single pass: restored values are never re-expanded). */
  restore(text: string): string {
    if (!text || !text.includes('{{')) return text;
    return text.replace(PLACEHOLDER_RE, (token) => this.values.get(token) ?? token);
  }

  /** `restore` over every string inside arrays/objects. Returns a new structure. */
  restoreDeep<T>(value: T): T {
    if (typeof value === 'string') return this.restore(value) as unknown as T;
    if (Array.isArray(value)) return value.map((v) => this.restoreDeep(v)) as unknown as T;
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = this.restoreDeep(v);
      return out as T;
    }
    return value;
  }

  /** `redact` over every string inside arrays/objects. */
  redactDeep<T>(value: T): T {
    if (typeof value === 'string') return this.redact(value) as unknown as T;
    if (Array.isArray(value)) return value.map((v) => this.redactDeep(v)) as unknown as T;
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = this.redactDeep(v);
      return out as T;
    }
    return value;
  }

  /** Names of user secrets whose literal text (any spelling) is still present: must be empty before sending. */
  findLeaks(text: string): string[] {
    const leaks = new Set<string>();
    for (const u of this.user) {
      if (u.literal.length < 4) continue; // short secrets are boundary-matched in `redact`; not re-checked here
      if (text.includes(u.literal)) leaks.add(u.placeholder);
    }
    return [...leaks];
  }

  /** Placeholders in `text` that this redactor does not know (the model invented them). */
  unknownPlaceholders(text: string, extraKnown: readonly string[] = []): string[] {
    const known = new Set([...this.values.keys(), ...extraKnown.map((k) => (k.startsWith('{{') ? k : placeholderToken(k)))]);
    return findPlaceholders(text).filter((p) => !known.has(p));
  }
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Builds redactor inputs from config fields marked `secret` and the values the user typed. */
export function secretsFromConfig(fields: readonly ConfigField[], values: Readonly<Record<string, string | undefined>>): SecretInput[] {
  const out: SecretInput[] = [];
  for (const f of fields) {
    if (!f.secret) continue;
    const v = values[f.key];
    if (v) out.push({ name: f.key, value: v });
  }
  return out;
}

/** Placeholder token for a config field key (`WIFI_PASSWORD` -> `{{WIFI_PASSWORD}}`). */
export const fieldPlaceholder = (key: string): string => placeholderToken(placeholderName(key));

/** Looks like a secret by name only (used to force `secret: true` on AI-proposed config fields). */
export function looksSecretName(name: string): boolean {
  return /pass(word|wd|phrase)?|pwd|psk|secret|token|api[_-]?key|apikey|credential|private[_-]?key|auth/i.test(name);
}

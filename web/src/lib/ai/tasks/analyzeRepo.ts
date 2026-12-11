/**
 * Task 1 - Analyze repo: project kind, target environment, entry files, required config (name, description, secret,
 * default), pin usage and warnings. The deterministic detection (lib/repo) has the last word on the project kind;
 * everything the AI says about files, lines and pins is checked against the snapshot before it reaches the form.
 */
import type { ConfigField, Detection, PinUse, ProjectKind, RepoSnapshot } from '../../contracts';
import { injectionSuspicions, injectionWarning, packText, renderContext, selectRepoContext, systemPrompt, type ContextOptions } from '../prompt';
import { looksSecretName, placeholderName } from '../redact';
import { S } from '../schema';
import type { JsonSchema } from '../types';
import { clamp01, runStructured, splitLines, t, type TaskContext, type TaskMeta } from './common';
import { scanPins } from './pins';

const KINDS: readonly ProjectKind[] = ['release-binaries', 'esp-web-tools-manifest', 'flasher-args', 'micropython', 'circuitpython', 'arduino', 'platformio', 'esp-idf', 'unknown'];

export const ANALYZE_REPO_SCHEMA: JsonSchema = S.obj(
  {
    summary: S.str({ maxLength: 700, description: 'What the project does and how it is run, 1-3 sentences' }),
    projectKind: S.str({ enum: KINDS }),
    targetEnv: S.str({ maxLength: 80, description: 'PlatformIO env, IDF target or chip family the project is meant for; empty if unknown' }),
    configFields: S.arr(
      S.obj(
        {
          key: S.str({ maxLength: 64, description: 'UPPER_SNAKE_CASE name, e.g. WIFI_PASSWORD' }),
          label: S.str({ maxLength: 80 }),
          description: S.str({ maxLength: 240 }),
          secret: S.bool('true for passwords, tokens and keys'),
          default: S.str({ maxLength: 200, description: 'default value; empty string if none' }),
          file: S.str({ maxLength: 160, description: 'repository path where the value is used' }),
          pattern: S.str({ maxLength: 160, description: 'optional regular expression for validation; empty if none' }),
        },
        ['key', 'label', 'description', 'secret', 'file'],
      ),
      { maxItems: 24 },
    ),
    pinUses: S.arr(
      S.obj({ file: S.str({ maxLength: 160 }), line: S.int({ minimum: 1 }), gpio: S.int({ minimum: 0, maximum: 60 }), purpose: S.str({ maxLength: 80 }) }, ['file', 'line', 'gpio']),
      { maxItems: 60 },
    ),
    steps: S.arr(S.str({ maxLength: 240 }), { maxItems: 12, description: 'ordered steps to get it running on the board' }),
    warnings: S.arr(S.str({ maxLength: 300 }), { maxItems: 12 }),
    confidence: S.num({ minimum: 0, maximum: 1 }),
  },
  ['summary', 'projectKind', 'configFields', 'pinUses', 'steps', 'warnings', 'confidence'],
);

/** What lib/repo already found without AI; kept as-is and used to cross-check the model. */
export interface DeterministicFindings {
  readonly configFields?: readonly ConfigField[];
  readonly pinUses?: readonly PinUse[];
  readonly warnings?: readonly string[];
}

export interface VerifiedPinUse extends PinUse {
  /** True when the given line of the file really mentions that GPIO number. */
  readonly verified: boolean;
}

export interface AnalyzeRepoResult {
  /** In the UI language. */
  readonly summary: string;
  /** Final kind (deterministic detection wins when it knows). */
  readonly projectKind: ProjectKind;
  readonly aiProjectKind: ProjectKind;
  readonly targetEnv?: string;
  readonly configFields: readonly ConfigField[];
  readonly pinUses: readonly VerifiedPinUse[];
  readonly steps: readonly string[];
  readonly warnings: readonly string[];
  readonly confidence: number;
  /** AI items that were rejected by the checks, with the reason (shown in a collapsed "details" area). */
  readonly dropped: readonly string[];
  readonly meta: TaskMeta;
}

const KEY_RE = /^[A-Z][A-Z0-9_]{0,63}$/;

export async function analyzeRepo(
  ctx: TaskContext,
  snapshot: RepoSnapshot,
  detection: Detection,
  found: DeterministicFindings = {},
  opts: { context?: ContextOptions } = {},
): Promise<AnalyzeRepoResult> {
  const env = ctx.newEnv();
  const pack = selectRepoContext(snapshot, detection, opts.context);
  const lang = ctx.lang;

  const facts = [
    `Deterministic detection: primary=${detection.primary}; kinds=${detection.kinds.join(', ')}; needsCompile=${detection.needsCompile}`,
    detection.platformioEnvs?.length ? `PlatformIO environments: ${detection.platformioEnvs.join(', ')}` : '',
    detection.entryFiles.length ? `Entry files: ${detection.entryFiles.join(', ')}` : '',
    detection.evidence.length ? `Evidence: ${detection.evidence.slice(0, 8).join(' | ')}` : '',
    found.configFields?.length ? `Config fields already found by static analysis: ${found.configFields.map((f) => f.key).join(', ')}` : '',
    snapshot.truncated ? 'The repository listing is truncated: say so in warnings.' : '',
  ].filter(Boolean);

  const system = systemPrompt(env, 'Analyze the repository below and describe how to run it on an ESP32-family board.', [
    'Use ONLY files that appear in the listing. Cite repository paths exactly and real line numbers from the shown code; if you are not sure of a line, omit that pin.',
    'Config fields are values the user must provide (Wi-Fi SSID/password, MQTT broker, API tokens, pins). Mark passwords, tokens and keys as secret=true and never give them a default value.',
    'The deterministic detection is authoritative for projectKind; only disagree if the evidence is clearly wrong, and then say why in warnings.',
    'Report in warnings anything risky or unsupported on the web app (needs compilation, huge assets, missing dependencies).',
  ]);
  const user = [
    'Analyze this project.',
    facts.join('\n'),
    renderContext(env, pack, snapshot.truncated),
  ].join('\n\n');

  const call = await runStructured<RawAnalysis>(ctx, { system, user, schema: ANALYZE_REPO_SCHEMA, schemaName: 'repo_analysis' });
  const raw = call.value;

  const paths = new Map(snapshot.files.map((f) => [f.path, f]));
  const dropped: string[] = [];
  const warnings: string[] = [...(found.warnings ?? [])];

  // --- project kind: deterministic detection wins ---
  let projectKind = raw.projectKind;
  if (detection.primary !== 'unknown' && raw.projectKind !== detection.primary) {
    warnings.push(t(lang, `La IA propuso "${raw.projectKind}" pero la detección automática dice "${detection.primary}". Se usa la automática.`, `The AI proposed "${raw.projectKind}" but the automatic detection says "${detection.primary}". The automatic one is used.`));
    projectKind = detection.primary;
  }

  // --- config fields ---
  const fields = new Map<string, ConfigField>();
  for (const f of found.configFields ?? []) fields.set(f.key, f);
  for (const f of raw.configFields) {
    const key = placeholderName(f.key);
    if (!KEY_RE.test(key)) {
      dropped.push(`configField ${f.key}: invalid key`);
      continue;
    }
    if (fields.has(key)) {
      // Deterministic field wins; the AI may only add a missing description.
      continue;
    }
    if (!paths.has(f.file)) {
      dropped.push(`configField ${key}: file "${f.file}" is not in the repository`);
      continue;
    }
    const secret = f.secret || looksSecretName(key) || looksSecretName(f.label);
    let pattern = f.pattern && f.pattern.length > 0 ? f.pattern : undefined;
    if (pattern && !isSafePattern(pattern)) {
      dropped.push(`configField ${key}: unusable validation pattern`);
      pattern = undefined;
    }
    fields.set(key, {
      key,
      label: f.label,
      description: f.description,
      secret,
      // Secrets never get a default, and a default that looks like a real credential is discarded as well.
      ...(f.default !== undefined && f.default !== '' && !secret ? { default: f.default } : {}),
      file: f.file,
      ...(pattern ? { pattern } : {}),
    });
  }

  // --- pin uses: must exist in the file at that line ---
  const pinUses: VerifiedPinUse[] = (found.pinUses ?? []).map((p) => ({ ...p, verified: true }));
  const seenPins = new Set(pinUses.map((p) => `${p.file}:${p.line}:${p.gpio}`));
  for (const p of raw.pinUses) {
    const file = paths.get(p.file);
    if (!file) {
      dropped.push(`pin GPIO${p.gpio}: file "${p.file}" is not in the repository`);
      continue;
    }
    const key = `${p.file}:${p.line}:${p.gpio}`;
    if (seenPins.has(key)) continue;
    let verified = false;
    if (typeof file.text === 'string') {
      const lines = splitLines(file.text);
      if (p.line > lines.length) {
        dropped.push(`pin GPIO${p.gpio}: line ${p.line} is beyond the end of ${p.file}`);
        continue;
      }
      verified = scanPins(lines[p.line - 1] ?? '').some((m) => m.gpio === p.gpio) || new RegExp(`\\b${p.gpio}\\b`).test(lines[p.line - 1] ?? '');
      if (!verified) {
        dropped.push(`pin GPIO${p.gpio}: line ${p.line} of ${p.file} does not mention that pin`);
        continue;
      }
    }
    seenPins.add(key);
    pinUses.push({ file: p.file, line: p.line, gpio: p.gpio, ...(p.purpose ? { purpose: p.purpose } : {}), verified });
  }

  // --- warnings ---
  for (const w of raw.warnings) warnings.push(w);
  if (snapshot.truncated) warnings.push(t(lang, 'El repositorio es muy grande y la lista de archivos se recortó: el análisis puede estar incompleto.', 'The repository is very large and the file list was truncated: the analysis may be incomplete.'));
  if (pack.omitted.length > 0) warnings.push(t(lang, `${pack.omitted.length} archivos no se enviaron a la IA por el límite de tamaño.`, `${pack.omitted.length} files were not sent to the AI because of the size limit.`));
  const injection = injectionWarning(lang, [...injectionSuspicions(packText(pack)), ...injectionSuspicions(snapshot.readme ?? '')]);
  if (injection) warnings.push(injection);

  let confidence = clamp01(raw.confidence);
  if (snapshot.truncated || pack.omitted.length > 0) confidence = Math.min(confidence, 0.7);
  if (dropped.length > 0) confidence = Math.max(0, confidence - Math.min(0.3, dropped.length * 0.05));

  return {
    summary: raw.summary,
    projectKind,
    aiProjectKind: raw.projectKind,
    ...(raw.targetEnv ? { targetEnv: raw.targetEnv } : {}),
    configFields: [...fields.values()],
    pinUses,
    steps: raw.steps,
    warnings: [...new Set(warnings)],
    confidence,
    dropped,
    meta: call.meta,
  };
}

interface RawAnalysis {
  summary: string;
  projectKind: ProjectKind;
  targetEnv?: string;
  configFields: { key: string; label: string; description: string; secret: boolean; default?: string; file: string; pattern?: string }[];
  pinUses: { file: string; line: number; gpio: number; purpose?: string }[];
  steps: string[];
  warnings: string[];
  confidence: number;
}

/** Validation patterns come from a model: they must compile and avoid nested quantifiers (ReDoS). */
export function isSafePattern(src: string): boolean {
  if (src.length > 160) return false;
  if (/(\([^)]*[+*][^)]*\))[+*{]/.test(src)) return false; // (a+)+ style
  try {
    new RegExp(src);
    return true;
  } catch {
    return false;
  }
}

/** Convenience used by the UI tests: the placeholder a config field will have in code. */
export const configPlaceholders = (fields: readonly ConfigField[]): string[] => fields.map((f) => `{{${f.key}}}`);


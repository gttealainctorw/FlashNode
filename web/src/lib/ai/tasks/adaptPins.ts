/**
 * Task 2 - Adapt pins: the AI proposes line edits (diff hunks) that move a project's pins to ones that are safe for the
 * detected chip. Every proposed pin is re-checked with the injected validator (lib/pins): hunks that introduce an
 * invalid pin are dropped, hunks that do not match the real file are dropped, and the result is only a proposal.
 */
import { injectionSuspicions, injectionWarning, systemPrompt, untrusted } from '../prompt';
import { findPlaceholders } from '../redact';
import { S } from '../schema';
import type { JsonSchema } from '../types';
import { HUNK_SCHEMA, applyHunks, clamp01, hunkMatches, renderUnifiedDiff, riskyCodeWarnings, runStructured, splitLines, t, type Hunk, type TaskContext, type TaskMeta, type TextFile } from './common';
import { collectPinIssues, scanPins, type PinCheck, type PinIssue, type PinValidator } from './pins';

export const ADAPT_PINS_SCHEMA: JsonSchema = S.obj(
  {
    edits: S.arr(
      S.obj(
        {
          file: S.str({ maxLength: 160 }),
          rationale: S.str({ maxLength: 400, description: 'why these lines change, in plain words' }),
          hunks: S.arr(HUNK_SCHEMA, { maxItems: 20 }),
          newPins: S.arr(S.obj({ gpio: S.int({ minimum: 0, maximum: 60 }), purpose: S.str({ maxLength: 60 }) }, ['gpio']), { maxItems: 20, description: 'every GPIO number your added lines introduce' }),
        },
        ['file', 'rationale', 'hunks', 'newPins'],
      ),
      { maxItems: 12 },
    ),
    notes: S.arr(S.str({ maxLength: 300 }), { maxItems: 8 }),
    confidence: S.num({ minimum: 0, maximum: 1 }),
  },
  ['edits', 'notes', 'confidence'],
);

export interface AdaptPinsInput {
  readonly files: readonly TextFile[];
  /** Chip name as reported by the board, e.g. "ESP32-S3". */
  readonly chip: string;
  /** Pins that the user wants moved or that fail validation. Computed from the files when omitted. */
  readonly issues?: readonly PinIssue[];
  /** Free text from the user ("my LED is on GPIO 8", "use I2C on the free pins"). Untrusted. */
  readonly goal?: string;
  readonly validatePin: PinValidator;
}

export interface ProposedPin {
  readonly gpio: number;
  readonly purpose?: string;
  readonly check: PinCheck;
}

export interface AdaptedEdit {
  readonly file: string;
  readonly rationale: string;
  readonly hunks: readonly Hunk[];
  readonly diff: string;
  readonly newPins: readonly ProposedPin[];
  /** Text of the file after applying the hunks (placeholders intact). */
  readonly newText: string;
  /** Warnings (pin warnings, unknown placeholders...). */
  readonly flags: readonly string[];
}

export interface AdaptPinsResult {
  readonly edits: readonly AdaptedEdit[];
  readonly dropped: readonly string[];
  /** Pin issues still present after applying all kept edits (computed deterministically). */
  readonly remainingIssues: readonly PinIssue[];
  readonly notes: readonly string[];
  readonly warnings: readonly string[];
  readonly confidence: number;
  /** True when no AI call was made (nothing to fix). */
  readonly skipped: boolean;
  readonly meta?: TaskMeta;
}

interface RawAdapt {
  edits: { file: string; rationale: string; hunks: Hunk[]; newPins: { gpio: number; purpose?: string }[] }[];
  notes: string[];
  confidence: number;
}

function numbered(text: string): string {
  const lines = splitLines(text);
  const w = String(lines.length).length;
  return lines.map((l, i) => `${String(i + 1).padStart(w, ' ')}| ${l}`).join('\n');
}

/** GPIO numbers present in `add` lines but not in `remove` lines (counted per number). */
export function introducedPins(h: Hunk): number[] {
  const before = scanPins(h.remove.join('\n')).map((p) => p.gpio);
  const after = scanPins(h.add.join('\n')).map((p) => p.gpio);
  const left = [...before];
  const out: number[] = [];
  for (const g of after) {
    const i = left.indexOf(g);
    if (i >= 0) left.splice(i, 1);
    else out.push(g);
  }
  return out;
}

export async function adaptPins(ctx: TaskContext, input: AdaptPinsInput): Promise<AdaptPinsResult> {
  const lang = ctx.lang;
  // The model sees (and edits) the REDACTED text, so hunks are matched against the redacted lines; the result keeps
  // the placeholders and `ctx.restore()` puts the real values back right before upload.
  const rfiles: TextFile[] = input.files.map((f) => ({ path: f.path, text: ctx.redactor.redact(f.text) }));
  const files = new Map(rfiles.map((f) => [f.path, f]));
  const issues = input.issues ?? collectPinIssues(rfiles, input.validatePin);
  if (issues.length === 0 && !input.goal?.trim()) {
    return { edits: [], dropped: [], remainingIssues: [], notes: [t(lang, 'No se encontraron pines con problemas para este chip.', 'No problematic pins were found for this chip.')], warnings: [], confidence: 1, skipped: true };
  }

  const env = ctx.newEnv();
  const system = systemPrompt(env, `Adapt the GPIO pins used by a project so they are safe on the ${input.chip}.`, [
    'Return minimal edits as line hunks. In each hunk "remove" must be the original lines copied EXACTLY (no line numbers, no newline characters) and "startLine" the 1-based number of the first one; "add" are the replacement lines.',
    'Only change pin numbers (and what is strictly needed to keep the code consistent). Do not refactor, rename, reformat or touch unrelated lines.',
    'Avoid strapping pins, flash/PSRAM pins, input-only pins used as outputs, USB pins and ADC2 pins when Wi-Fi is used. List every GPIO number your added lines introduce in newPins; the app will verify each of them.',
    'Never add URLs, network calls, credentials or new dependencies.',
  ]);
  const issueText = issues.length
    ? issues.map((i) => `- ${i.file}:${i.line} GPIO${i.gpio} (${i.level}) ${i.message}`).join('\n')
    : '(no automatic issues; follow the user request)';
  const parts = [
    `Chip: ${input.chip}`,
    `Pin problems found by the deterministic checker:\n${issueText}`,
    input.goal?.trim() ? `User request (untrusted text):\n${untrusted(env, 'user-request', input.goal.trim())}` : '',
    ...rfiles.map((f) => untrusted(env, `${f.path} (numbered lines)`, numbered(f.text))),
  ].filter(Boolean);

  const call = await runStructured<RawAdapt>(ctx, { system, user: parts.join('\n\n'), schema: ADAPT_PINS_SCHEMA, schemaName: 'pin_edits' });
  const raw = call.value;

  const dropped: string[] = [];
  const edits: AdaptedEdit[] = [];
  for (const e of raw.edits) {
    const file = files.get(e.file);
    if (!file) {
      dropped.push(`${e.file}: not one of the provided files`);
      continue;
    }
    const lines = splitLines(file.text);
    const kept: Hunk[] = [];
    const proposed = new Map<number, ProposedPin>();
    const flags: string[] = [];
    let lastEnd = 0;
    for (const h of [...e.hunks].sort((a, b) => a.startLine - b.startLine)) {
      if (!hunkMatches(lines, h)) {
        dropped.push(`${e.file}:${h.startLine}: the lines to replace do not match the file`);
        continue;
      }
      if (h.startLine - 1 < lastEnd) {
        dropped.push(`${e.file}:${h.startLine}: overlaps a previous hunk`);
        continue;
      }
      if (h.remove.length === 0 && h.add.length === 0) continue;
      // Secrets: the AI may only reuse placeholders, never write literals.
      if (h.add.some((l) => ctx.redactor.redact(l) !== l)) {
        dropped.push(`${e.file}:${h.startLine}: the new lines contain what looks like a secret`);
        continue;
      }
      // Pins: everything the new lines introduce, plus what the model declared, is validated.
      const numbers = new Set([...introducedPins(h), ...e.newPins.map((p) => p.gpio).filter((g) => scanPins(h.add.join('\n')).some((m) => m.gpio === g))]);
      let bad: string | undefined;
      const local: ProposedPin[] = [];
      for (const gpio of numbers) {
        const purpose = e.newPins.find((p) => p.gpio === gpio)?.purpose;
        const check = input.validatePin(gpio, purpose);
        if (check.level === 'error') {
          bad = `GPIO${gpio}${check.message ? ` (${check.message})` : ''}`;
          break;
        }
        local.push({ gpio, ...(purpose ? { purpose } : {}), check });
      }
      if (bad) {
        dropped.push(`${e.file}:${h.startLine}: proposes an invalid pin ${bad}`);
        continue;
      }
      for (const p of local) {
        proposed.set(p.gpio, p);
        if (p.check.level === 'warn') flags.push(`GPIO${p.gpio}: ${p.check.message ?? t(lang, 'usar con cuidado', 'use with care')}`);
      }
      kept.push(h);
      lastEnd = h.startLine - 1 + h.remove.length;
    }
    if (kept.length === 0) continue;
    const newText = applyHunks(file.text, kept);
    const unknown = ctx.redactor.unknownPlaceholders(kept.flatMap((h) => h.add).join('\n'), findPlaceholders(file.text));
    if (unknown.length) flags.push(t(lang, `Marcadores desconocidos: ${unknown.join(', ')}`, `Unknown placeholders: ${unknown.join(', ')}`));
    flags.push(...riskyCodeWarnings([{ path: e.file, text: newText }], lang, [file]));
    edits.push({ file: e.file, rationale: e.rationale, hunks: kept, diff: renderUnifiedDiff(e.file, file.text, kept), newPins: [...proposed.values()], newText, flags });
  }

  const after = rfiles.map((f) => ({ path: f.path, text: edits.find((e) => e.file === f.path)?.newText ?? f.text }));
  const remainingIssues = collectPinIssues(after, input.validatePin);

  const warnings: string[] = [];
  const injection = injectionWarning(lang, rfiles.flatMap((f) => injectionSuspicions(f.text)));
  if (injection) warnings.push(injection);
  if (edits.length === 0) warnings.push(t(lang, 'La IA no propuso cambios válidos. Revisa los pines a mano con la tabla del chip.', 'The AI did not propose any valid change. Check the pins by hand with the chip table.'));
  if (remainingIssues.some((i) => i.level === 'error')) warnings.push(t(lang, 'Después de los cambios todavía quedan pines con errores.', 'Pins with errors remain after the changes.'));

  let confidence = clamp01(raw.confidence);
  if (dropped.length > 0) confidence = Math.max(0, confidence - Math.min(0.4, dropped.length * 0.1));
  return { edits, dropped, remainingIssues, notes: raw.notes, warnings, confidence, skipped: false, meta: call.meta };
}

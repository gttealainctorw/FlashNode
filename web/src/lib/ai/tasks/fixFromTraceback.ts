/**
 * Task 3b - Fix from traceback: after the generated/uploaded program fails, the AI proposes a fix. The controller
 * enforces at most 3 rounds and an explicit user confirmation callback BEFORE every round is applied (uploaded).
 */
import { AiError } from '../errors';
import { injectionSuspicions, injectionWarning, systemPrompt, untrusted } from '../prompt';
import { S } from '../schema';
import type { JsonSchema } from '../types';
import { HUNK_SCHEMA, applyHunks, clamp01, hunkMatches, renderUnifiedDiff, riskyCodeWarnings, runStructured, safePath, splitLines, t, type Hunk, type TaskContext, type TaskMeta, type TextFile } from './common';
import { introducedPins } from './adaptPins';
import type { PinValidator } from './pins';
import { lintPython, parseTraceback, type ParsedTraceback } from './python';

export const MAX_FIX_ITERATIONS = 3;

export const FIX_SCHEMA: JsonSchema = S.obj(
  {
    explanation: S.str({ maxLength: 700, description: 'what went wrong and what the fix changes, in plain words' }),
    edits: S.arr(S.obj({ file: S.str({ maxLength: 160 }), rationale: S.str({ maxLength: 300 }), hunks: S.arr(HUNK_SCHEMA, { maxItems: 20 }) }), { maxItems: 8 }),
    newFiles: S.arr(S.obj({ path: S.str({ maxLength: 120 }), content: S.str({ maxLength: 20000 }) }), { maxItems: 3 }),
    confidence: S.num({ minimum: 0, maximum: 1 }),
  },
  ['explanation', 'edits', 'newFiles', 'confidence'],
);

export interface FixInput {
  readonly files: readonly TextFile[];
  readonly traceback: string;
  /** Last console output of the run (untrusted). */
  readonly lastOutput?: string;
  /** 1-based round number (informational for the prompt). */
  readonly iteration?: number;
  /** Explanations of earlier rounds so the model does not repeat a failed fix. */
  readonly previous?: readonly string[];
  readonly validatePin?: PinValidator;
}

export interface FixEdit {
  readonly file: string;
  readonly rationale: string;
  readonly hunks: readonly Hunk[];
  readonly diff: string;
  /** Placeholders intact; use `ctx.restore` before uploading. */
  readonly newText: string;
}

export interface FixProposal {
  readonly explanation: string;
  readonly parsed?: ParsedTraceback;
  readonly edits: readonly FixEdit[];
  readonly newFiles: readonly TextFile[];
  readonly warnings: readonly string[];
  readonly dropped: readonly string[];
  readonly confidence: number;
  readonly meta: TaskMeta;
}

export async function fixFromTraceback(ctx: TaskContext, input: FixInput): Promise<FixProposal> {
  const lang = ctx.lang;
  const rfiles: TextFile[] = input.files.map((f) => ({ path: f.path, text: ctx.redactor.redact(f.text) }));
  const byPath = new Map(rfiles.map((f) => [f.path, f]));
  const parsed = parseTraceback(input.traceback);
  const env = ctx.newEnv();
  const system = systemPrompt(env, 'Fix a MicroPython program that raised an error on the board.', [
    'Propose the smallest fix as line hunks: "remove" is the original lines copied EXACTLY (no numbers), "startLine" the 1-based line of the first one, "add" the replacement. Use newFiles only for files that do not exist yet.',
    'Fix the cause shown by the traceback; do not rewrite working code, add network calls, URLs or credentials. Keep {{PLACEHOLDERS}} exactly as they are.',
    'If the error cannot be fixed in code (wrong firmware, missing hardware, no memory), return no edits and explain it in "explanation".',
  ]);
  const numbered = (text: string): string => {
    const l = splitLines(text);
    const w = String(l.length).length;
    return l.map((x, i) => `${String(i + 1).padStart(w, ' ')}| ${x}`).join('\n');
  };
  const user = [
    `Round ${input.iteration ?? 1} of ${MAX_FIX_ITERATIONS}.`,
    parsed?.userFrame ? `Failing location: ${parsed.userFrame.file}:${parsed.userFrame.line}${parsed.userFrame.fn ? ` in ${parsed.userFrame.fn}` : ''} — ${parsed.errorType}: ${parsed.message}` : '',
    input.previous?.length ? `Earlier attempts that did NOT fix it:\n${input.previous.map((p, i) => `${i + 1}. ${p}`).join('\n')}` : '',
    `Traceback:\n${untrusted(env, 'traceback', input.traceback.slice(-4000))}`,
    input.lastOutput ? `Last console output:\n${untrusted(env, 'console', input.lastOutput.slice(-3000))}` : '',
    ...rfiles.map((f) => untrusted(env, `${f.path} (numbered lines)`, numbered(f.text))),
  ]
    .filter(Boolean)
    .join('\n\n');

  const call = await runStructured<{ explanation: string; edits: { file: string; rationale: string; hunks: Hunk[] }[]; newFiles: { path: string; content: string }[]; confidence: number }>(ctx, {
    system,
    user,
    schema: FIX_SCHEMA,
    schemaName: 'fix_proposal',
    maxTokens: 10000,
  });
  const raw = call.value;

  const dropped: string[] = [];
  const warnings: string[] = [];
  const edits: FixEdit[] = [];
  for (const e of raw.edits) {
    const file = byPath.get(e.file);
    if (!file) {
      dropped.push(`${e.file}: not one of the project files`);
      continue;
    }
    const lines = splitLines(file.text);
    const kept: Hunk[] = [];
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
      if (h.add.some((l) => ctx.redactor.redact(l) !== l)) {
        dropped.push(`${e.file}:${h.startLine}: the new lines contain what looks like a secret`);
        continue;
      }
      if (input.validatePin) {
        const bad = introducedPins(h).find((g) => input.validatePin!(g).level === 'error');
        if (bad !== undefined) {
          dropped.push(`${e.file}:${h.startLine}: introduces an invalid pin GPIO${bad}`);
          continue;
        }
      }
      kept.push(h);
      lastEnd = h.startLine - 1 + h.remove.length;
    }
    if (kept.length === 0) continue;
    const newText = applyHunks(file.text, kept);
    if (e.file.endsWith('.py')) for (const i of lintPython(newText)) warnings.push(`${e.file}:${i.line}: ${t(lang, i.es, i.en)}`);
    warnings.push(...riskyCodeWarnings([{ path: e.file, text: newText }], lang, [file]));
    edits.push({ file: e.file, rationale: e.rationale, hunks: kept, diff: renderUnifiedDiff(e.file, file.text, kept), newText });
  }

  const newFiles: TextFile[] = [];
  for (const f of raw.newFiles) {
    const path = safePath(f.path);
    if (!path || !/\.(py|json|txt)$/i.test(path)) {
      dropped.push(`${f.path}: unsafe or unsupported file name`);
      continue;
    }
    if (byPath.has(path)) {
      dropped.push(`${path}: already exists (use edits)`);
      continue;
    }
    if (ctx.redactor.redact(f.content) !== f.content) {
      dropped.push(`${path}: contains what looks like a secret`);
      continue;
    }
    newFiles.push({ path, text: f.content });
  }
  warnings.push(...riskyCodeWarnings(newFiles, lang));
  const inj = injectionWarning(lang, [...injectionSuspicions(input.traceback), ...injectionSuspicions(input.lastOutput ?? '')]);
  if (inj) warnings.push(inj);
  if (edits.length === 0 && newFiles.length === 0) warnings.push(t(lang, 'La IA no propuso ningún cambio de código.', 'The AI did not propose any code change.'));

  let confidence = clamp01(raw.confidence);
  if (dropped.length) confidence = Math.max(0, confidence - 0.15);
  return { explanation: raw.explanation, ...(parsed ? { parsed } : {}), edits, newFiles, warnings: [...new Set(warnings)], dropped, confidence, meta: call.meta };
}

/** Applies a proposal to the (redacted) working files. */
export function applyFix(files: readonly TextFile[], proposal: FixProposal): TextFile[] {
  const out = new Map(files.map((f) => [f.path, f.text]));
  for (const e of proposal.edits) out.set(e.file, e.newText);
  for (const n of proposal.newFiles) out.set(n.path, n.text);
  return [...out.entries()].map(([path, text]) => ({ path, text }));
}

// ---------------------------------------------------------------------------------------------
// Controller: max 3 rounds, explicit confirmation before each one is applied.
// ---------------------------------------------------------------------------------------------

export interface RunResult {
  readonly ok: boolean;
  /** Traceback text when the run failed. */
  readonly traceback?: string;
  /** Console output of the run. */
  readonly output: string;
}

export interface FixRound {
  readonly iteration: number;
  readonly proposal: FixProposal;
  readonly confirmed: boolean;
  readonly result?: RunResult;
}

export type FixStatus = 'fixed' | 'declined' | 'no-proposal' | 'exhausted' | 'cancelled';

export interface FixLoopResult {
  readonly status: FixStatus;
  readonly rounds: readonly FixRound[];
  /** Working files (placeholders intact). */
  readonly files: readonly TextFile[];
}

export interface FixControllerOptions {
  readonly ctx: TaskContext;
  /** Files currently on the board (real text; they are redacted internally). */
  readonly files: readonly TextFile[];
  readonly initial: { readonly traceback: string; readonly output?: string };
  /** Hard limit; values above 3 are clamped to 3. */
  readonly maxIterations?: number;
  readonly validatePin?: PinValidator;
  /**
   * Called with every proposal BEFORE anything is applied. Return false to stop. The UI must show the diff and wait
   * for the user; the controller never uploads without this returning true.
   */
  readonly confirm: (proposal: FixProposal, info: { iteration: number; max: number }) => Promise<boolean>;
  /** Uploads the files (real values restored), runs the program and reads the console. Provided by the app. */
  readonly apply: (files: readonly TextFile[]) => Promise<RunResult>;
}

export class FixController {
  readonly max: number;
  private readonly rounds: FixRound[] = [];
  private files: TextFile[];
  private running = false;

  constructor(private readonly o: FixControllerOptions) {
    this.max = Math.max(1, Math.min(MAX_FIX_ITERATIONS, Math.floor(o.maxIterations ?? MAX_FIX_ITERATIONS)));
    this.files = o.files.map((f) => ({ path: f.path, text: o.ctx.redactor.redact(f.text) }));
  }

  get history(): readonly FixRound[] {
    return this.rounds;
  }

  async run(): Promise<FixLoopResult> {
    if (this.running) throw new AiError('The fix loop is already running.');
    this.running = true;
    try {
      let traceback = this.o.initial.traceback;
      let output = this.o.initial.output;
      for (let iteration = 1; iteration <= this.max; iteration++) {
        if (this.o.ctx.signal?.aborted) return this.done('cancelled');
        let proposal: FixProposal;
        try {
          proposal = await fixFromTraceback(this.o.ctx, {
            files: this.files,
            traceback,
            lastOutput: output,
            iteration,
            previous: this.rounds.map((r) => r.proposal.explanation),
            validatePin: this.o.validatePin,
          });
        } catch (e) {
          if ((e as { name?: string }).name === 'AbortError') return this.done('cancelled');
          throw e;
        }
        if (proposal.edits.length === 0 && proposal.newFiles.length === 0) {
          this.rounds.push({ iteration, proposal, confirmed: false });
          return this.done('no-proposal');
        }
        const confirmed = await this.o.confirm(proposal, { iteration, max: this.max });
        if (this.o.ctx.signal?.aborted) return this.done('cancelled');
        if (!confirmed) {
          this.rounds.push({ iteration, proposal, confirmed: false });
          return this.done('declined');
        }
        const next = applyFix(this.files, proposal);
        const result = await this.o.apply(next.map((f) => ({ path: f.path, text: this.o.ctx.restore(f.text) })));
        this.files = next;
        this.rounds.push({ iteration, proposal, confirmed: true, result });
        if (result.ok) return this.done('fixed');
        traceback = result.traceback ?? result.output;
        output = result.output;
      }
      return this.done('exhausted');
    } finally {
      this.running = false;
    }
  }

  private done(status: FixStatus): FixLoopResult {
    return { status, rounds: [...this.rounds], files: this.files };
  }
}


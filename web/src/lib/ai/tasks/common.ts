/**
 * Plumbing shared by the AI tasks: the task context (bound chat + redaction), structured calls with one repair
 * attempt, safe path/line helpers and unified-diff-like hunks.
 */
import { SchemaError, SecretLeakError, UnsupportedError, abortError } from '../errors';
import { extractJson } from '../json';
import { newPromptEnv, randomId, type PromptEnv } from '../prompt';
import { Redactor, type SecretInput } from '../redact';
import { formatIssues, validate } from '../schema';
import type { ChatFn, ChatImage, ChatRequest, ChatResult, Effort, JsonSchema, Lang, ServedBy, Usage } from '../types';

export interface TaskContextOptions {
  /** Bound chat function (provider, model and key are already inside; see `bindChat`). */
  readonly send: ChatFn;
  readonly lang?: Lang;
  /** User-entered secrets (Wi-Fi password, tokens) that must never leave the browser. */
  readonly secrets?: readonly SecretInput[];
  /** Reuse one redactor across tasks of the same session so placeholders stay stable. */
  readonly redactor?: Redactor;
  readonly signal?: AbortSignal;
  readonly onToken?: (delta: string) => void;
  /** False when the chosen provider/model cannot read images (identifyBoardFromPhoto then refuses early). */
  readonly supportsVision?: boolean;
  readonly effort?: Effort;
  readonly idGenerator?: () => string;
}

export interface TaskContext {
  readonly lang: Lang;
  readonly redactor: Redactor;
  readonly signal?: AbortSignal;
  readonly supportsVision: boolean;
  /** Fresh fence boundary for each request. */
  newEnv(): PromptEnv;
  /** Sends a request: redacts system + messages first, aborts with SecretLeakError if a secret literal survives. */
  chat(req: ChatRequest): Promise<ChatResult>;
  /** Swaps placeholders for the real secret values. Call right before uploading to the board, never before showing diffs to the AI. */
  restore<T>(value: T): T;
}

export function createTaskContext(opts: TaskContextOptions): TaskContext {
  const redactor = opts.redactor ?? new Redactor(opts.secrets ?? []);
  if (opts.redactor) for (const s of opts.secrets ?? []) redactor.addSecret(s.name, s.value);
  const lang = opts.lang ?? 'es';
  const idGen = opts.idGenerator ?? randomId;
  return {
    lang,
    redactor,
    signal: opts.signal,
    supportsVision: opts.supportsVision ?? true,
    newEnv: () => newPromptEnv(lang, idGen),
    async chat(req) {
      if ((req.signal ?? opts.signal)?.aborted) throw abortError();
      const system = req.system === undefined ? undefined : redactor.redact(req.system);
      const messages = req.messages.map((m) => ({ role: m.role, content: redactor.redact(m.content) }));
      const outgoing = [system ?? '', ...messages.map((m) => m.content)].join('\n');
      const leaks = redactor.findLeaks(outgoing);
      if (leaks.length > 0) throw new SecretLeakError('A secret survived redaction; the request was not sent.');
      return opts.send({
        ...req,
        system,
        messages,
        signal: req.signal ?? opts.signal,
        onToken: req.onToken ?? opts.onToken,
        effort: req.effort ?? opts.effort,
      });
    },
    restore: (v) => redactor.restoreDeep(v),
  };
}

export interface TaskMeta {
  readonly servedBy: ServedBy;
  readonly usage?: Usage;
  /** True when the first answer failed schema validation and a repair round fixed it. */
  readonly repaired: boolean;
}

export interface StructuredCall<T> {
  readonly value: T;
  readonly meta: TaskMeta;
  readonly result: ChatResult;
}

export interface StructuredOptions {
  readonly system: string;
  readonly user: string;
  readonly schema: JsonSchema;
  readonly schemaName?: string;
  readonly image?: ChatImage;
  readonly effort?: Effort;
  readonly maxTokens?: number;
  /** Extra attempts after the first one (default 1). */
  readonly repairs?: number;
}

/** Calls the model, extracts JSON, validates it against the task schema; on failure asks once for a corrected answer. */
export async function runStructured<T>(ctx: TaskContext, o: StructuredOptions): Promise<StructuredCall<T>> {
  const repairs = o.repairs ?? 1;
  const messages: { role: 'user' | 'assistant'; content: string }[] = [{ role: 'user', content: o.user }];
  let last: ChatResult | undefined;
  let issues: ReturnType<typeof validate>['issues'] = [];
  for (let attempt = 0; attempt <= repairs; attempt++) {
    const result = await ctx.chat({
      system: o.system,
      messages,
      schema: o.schema,
      schemaName: o.schemaName,
      image: attempt === 0 ? o.image : undefined,
      effort: o.effort,
      maxTokens: o.maxTokens,
    });
    last = result;
    const json = result.json ?? extractJson(result.text);
    if (json === undefined) {
      issues = [{ path: '$', message: result.stopReason === 'length' ? 'the answer was cut off before the JSON was complete' : 'no JSON object found in the answer' }];
    } else {
      const v = validate(o.schema, json);
      if (v.ok) return { value: json as T, result, meta: { servedBy: result.servedBy, usage: result.usage, repaired: attempt > 0 } };
      issues = v.issues;
    }
    if (attempt < repairs) {
      messages.push({ role: 'assistant', content: result.text.slice(0, 3000) });
      messages.push({
        role: 'user',
        content: `Your previous answer did not match the required JSON schema: ${formatIssues(issues, 8)}. Reply again with ONLY the corrected JSON object.`,
      });
    }
  }
  throw new SchemaError(`The AI answer is not valid for this task: ${formatIssues(issues, 4)}`, issues, last?.text.slice(0, 2000));
}

export function requireVision(ctx: TaskContext): void {
  if (!ctx.supportsVision) throw new UnsupportedError('This provider/model cannot read images. Choose a vision model (e.g. GLM-4.6V-Flash, Claude, Gemini).');
}

// ---------------------------------------------------------------------------------------------
// Files, paths and hunks
// ---------------------------------------------------------------------------------------------

export interface TextFile {
  readonly path: string;
  readonly text: string;
}

/** Safe relative POSIX path for files the AI proposes to create or edit (no traversal, no hidden dirs, no weird chars). */
export function safePath(p: string): string | undefined {
  const path = p.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (!path || path.length > 120 || path.startsWith('/') || /^[A-Za-z]:/.test(path)) return undefined;
  if (path.split('/').some((seg) => seg === '' || seg === '.' || seg === '..' || seg.startsWith('.git'))) return undefined;
  if (!/^[A-Za-z0-9_./ -]+$/.test(path)) return undefined;
  return path;
}

/** One replaced region: lines `startLine..startLine+remove.length-1` (1-based) become `add`. Pure insertion: remove = []. */
export interface Hunk {
  readonly startLine: number;
  readonly remove: readonly string[];
  readonly add: readonly string[];
}

export interface FileEdit {
  readonly file: string;
  readonly hunks: readonly Hunk[];
  readonly rationale: string;
}

export const HUNK_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    startLine: { type: 'integer', minimum: 1, description: '1-based line of the first original line that is replaced (for a pure insertion: the line before which the new lines go)' },
    remove: { type: 'array', items: { type: 'string', maxLength: 400 }, maxItems: 60, description: 'the original lines to replace, copied EXACTLY (without newline characters); empty for a pure insertion' },
    add: { type: 'array', items: { type: 'string', maxLength: 400 }, maxItems: 80, description: 'the new lines (without newline characters)' },
  },
  required: ['startLine', 'remove', 'add'],
  additionalProperties: false,
};

export function splitLines(text: string): string[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** True when the lines at `startLine` equal `remove` (ignoring trailing whitespace). */
export function hunkMatches(lines: readonly string[], h: Hunk): boolean {
  if (h.startLine < 1 || h.startLine > lines.length + 1) return false;
  if (h.remove.length === 0) return true;
  for (let i = 0; i < h.remove.length; i++) {
    const orig = lines[h.startLine - 1 + i];
    if (orig === undefined || orig.trimEnd() !== h.remove[i]!.trimEnd()) return false;
  }
  return true;
}

/** Applies non-overlapping hunks (validated with `hunkMatches` against the same text). Throws on overlap/mismatch. */
export function applyHunks(text: string, hunks: readonly Hunk[]): string {
  const lines = splitLines(text);
  const ordered = [...hunks].sort((a, b) => a.startLine - b.startLine);
  let lastEnd = 0;
  for (const h of ordered) {
    if (!hunkMatches(lines, h)) throw new Error(`Hunk at line ${h.startLine} does not match the file`);
    if (h.startLine - 1 < lastEnd) throw new Error(`Hunks overlap near line ${h.startLine}`);
    lastEnd = h.startLine - 1 + h.remove.length;
  }
  const out: string[] = [];
  let cursor = 0;
  for (const h of ordered) {
    out.push(...lines.slice(cursor, h.startLine - 1), ...h.add);
    cursor = h.startLine - 1 + h.remove.length;
  }
  out.push(...lines.slice(cursor));
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  return out.join(eol) + (text.endsWith('\n') || text === '' ? eol : '');
}

/** Renders hunks as a unified diff (3 lines of context) for the review dialog. */
export function renderUnifiedDiff(path: string, original: string, hunks: readonly Hunk[], context = 3): string {
  const lines = splitLines(original);
  const ordered = [...hunks].sort((a, b) => a.startLine - b.startLine);
  const out = [`--- a/${path}`, `+++ b/${path}`];
  let delta = 0;
  for (const h of ordered) {
    const from = Math.max(1, h.startLine - context);
    const before = lines.slice(from - 1, h.startLine - 1);
    const afterStart = h.startLine - 1 + h.remove.length;
    const after = lines.slice(afterStart, afterStart + context);
    const oldCount = before.length + h.remove.length + after.length;
    const newCount = before.length + h.add.length + after.length;
    out.push(`@@ -${from},${oldCount} +${from + delta},${newCount} @@`);
    for (const l of before) out.push(` ${l}`);
    for (const l of h.remove) out.push(`-${l}`);
    for (const l of h.add) out.push(`+${l}`);
    for (const l of after) out.push(` ${l}`);
    delta += h.add.length - h.remove.length;
  }
  return out.join('\n');
}

// ---------------------------------------------------------------------------------------------
// Generated-code heuristics (warnings only; the user reviews everything)
// ---------------------------------------------------------------------------------------------

const RISKY_CODE: readonly { readonly id: string; readonly re: RegExp; readonly es: string; readonly en: string }[] = [
  { id: 'eval-exec', re: /\b(eval|exec)\s*\(/, es: 'usa eval()/exec(), que ejecuta texto como código', en: 'uses eval()/exec(), which runs text as code' },
  { id: 'os-system', re: /\b(os\.system|subprocess|__import__)\b/, es: 'ejecuta comandos o importa módulos de forma dinámica', en: 'runs commands or imports modules dynamically' },
  { id: 'http-request', re: /\b(urequests|requests)\.(get|post|put|request)\s*\(|\bhttp(s)?:\/\/[^\s"')]+/i, es: 'hace peticiones de red o contiene una URL: confirma que es la que esperas', en: 'makes network requests or contains a URL: make sure it is the one you expect' },
  { id: 'raw-socket', re: /\bsocket\.socket\s*\(|\busocket\b/, es: 'abre sockets de red', en: 'opens network sockets' },
  { id: 'file-delete', re: /\b(os\.remove|os\.rmdir|os\.rename|uos\.remove|uos\.rmdir)\s*\(/, es: 'borra o renombra archivos de la placa', en: 'deletes or renames files on the board' },
  { id: 'flash-write', re: /\b(esp\.flash_erase|esp\.flash_write|Partition\()/, es: 'escribe directamente en la flash', en: 'writes directly to flash' },
  { id: 'reset', re: /\bmachine\.(reset|bootloader)\s*\(/, es: 'reinicia la placa', en: 'resets the board' },
];

export function riskyCodeWarnings(files: readonly TextFile[], lang: Lang, baseline: readonly TextFile[] = []): string[] {
  const before = new Set<string>();
  for (const f of baseline) for (const r of RISKY_CODE) if (r.re.test(f.text)) before.add(`${f.path}:${r.id}`);
  const out: string[] = [];
  for (const f of files) {
    for (const r of RISKY_CODE) {
      if (r.re.test(f.text) && !before.has(`${f.path}:${r.id}`)) out.push(`${f.path}: ${lang === 'es' ? r.es : r.en}`);
    }
  }
  return out;
}

/** Warning strings in the UI language. */
export function t(lang: Lang, es: string, en: string): string {
  return lang === 'es' ? es : en;
}

export function clamp01(n: number): number {
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
}

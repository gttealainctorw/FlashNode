/**
 * Run / Stop / console. Output is appended in batches (one update per animation frame) so a program that prints
 * hundreds of lines per second does not freeze the page, and the buffer is capped.
 */
import { describeMpyError, isAbort, runCode, runFile, type MpyProblem, type RawStream } from '../../lib/mpy';
import { t } from '../../state/i18n.svelte';
import type { MpyController } from '../../state/mpy.svelte';

export interface ConsoleChunk {
  readonly id: number;
  readonly kind: 'out' | 'err' | 'info';
  readonly text: string;
}

const MAX_CHARS = 60_000;
// Terminal control sequences printed by some programs (colours, cursor moves) would show as garbage.
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;

const clean = (text: string): string => text.replace(ANSI, '').replace(/\r\n/g, '\n').replace(/\r/g, '');

export class RunnerModel {
  chunks = $state<ConsoleChunk[]>([]);
  /** What is running: a file path, or `<code>` for a typed snippet. */
  running = $state<string | undefined>(undefined);
  stopping = $state(false);
  problem = $state<MpyProblem | undefined>(undefined);

  private seq = 0;
  private pending: { kind: ConsoleChunk['kind']; text: string }[] = [];
  private scheduled = false;
  private stream: RawStream | undefined;

  constructor(readonly mpy: MpyController) {}

  get busy(): boolean {
    return this.running !== undefined;
  }

  private push(kind: ConsoleChunk['kind'], text: string): void {
    if (text === '') return;
    this.pending.push({ kind, text });
    if (this.scheduled) return;
    this.scheduled = true;
    // A short timer (not requestAnimationFrame): it also runs while the tab is in the background.
    setTimeout(() => {
      this.scheduled = false;
      this.flush();
    }, 40);
  }

  private flush(): void {
    const next = [...this.chunks];
    for (const p of this.pending) {
      const last = next[next.length - 1];
      if (last && last.kind === p.kind) next[next.length - 1] = { ...last, text: last.text + p.text };
      else next.push({ id: ++this.seq, kind: p.kind, text: p.text });
    }
    this.pending = [];
    let size = next.reduce((n, c) => n + c.text.length, 0);
    while (size > MAX_CHARS && next.length > 1) size -= next.shift()!.text.length;
    const first = next[0];
    if (first && size > MAX_CHARS) next[0] = { ...first, text: first.text.slice(size - MAX_CHARS) };
    this.chunks = next;
  }

  clear(): void {
    this.pending = [];
    this.chunks = [];
  }

  info(text: string): void {
    this.push('info', text.endsWith('\n') ? text : text + '\n');
  }

  async runPath(path: string, label: string): Promise<void> {
    await this.start(label, (repl) => runFile(repl, path, (s) => this.push('out', clean(s))));
  }

  async runSnippet(code: string): Promise<void> {
    const line = code.trimEnd();
    if (line === '') return;
    this.push('info', `>>> ${line}\n`);
    await this.start('<code>', (repl) => runCode(repl, line, (s) => this.push('out', clean(s))), false);
  }

  private async start(label: string, make: (repl: import('../../lib/mpy').RawRepl) => RawStream, announce = true): Promise<void> {
    if (this.running) return;
    this.problem = undefined;
    this.running = label;
    this.stopping = false;
    if (announce) this.push('info', `--- ${t('mpy.run.started', { name: label })} ---\n`);
    try {
      await this.mpy.use(async ({ repl }) => {
        const stream = make(repl);
        this.stream = stream;
        const result = await stream.done;
        if (result.error && !result.error.isInterrupt) this.push('err', clean(result.error.traceback).replace(/\s+$/, '') + '\n');
        this.push('info', `--- ${result.stopped || result.error?.isInterrupt ? t('mpy.run.stopped') : t('mpy.run.finished')} ---\n`);
        if (result.lost) this.problem = { key: 'mpy.run.lost', params: {} };
      });
    } catch (e) {
      if (!isAbort(e)) this.problem = describeMpyError(e);
    } finally {
      this.stream = undefined;
      this.running = undefined;
      this.stopping = false;
    }
  }

  async stop(): Promise<void> {
    if (!this.stream || this.stopping) return;
    this.stopping = true;
    try {
      await this.stream.stop();
    } catch (e) {
      if (!isAbort(e)) this.problem = describeMpyError(e);
    }
  }

  /** Ctrl-D in raw mode: a fresh interpreter (boot.py runs again, main.py does not). */
  async softReset(): Promise<void> {
    if (this.running) return;
    this.problem = undefined;
    try {
      await this.mpy.use(({ repl }) => repl.softReset('raw'));
      this.push('info', `--- ${t('mpy.run.soft_reset_done')} ---\n`);
    } catch (e) {
      if (!isAbort(e)) this.problem = describeMpyError(e);
    }
  }
}

const runners = new WeakMap<MpyController, RunnerModel>();

export function runnerFor(mpy: MpyController): RunnerModel {
  let r = runners.get(mpy);
  if (!r) {
    r = new RunnerModel(mpy);
    runners.set(mpy, r);
  }
  return r;
}

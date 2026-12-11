/**
 * Runs one AI task at a time for a flow component: builds the context from the shared AI state, streams the raw
 * text into `stream`, supports Cancel (AbortSignal) and keeps the last error for `AiErrorNotice`.
 */
import type { SecretInput, TaskContext } from '../../lib/ai';
import { announcer } from '../../state/announce.svelte';
import { ai } from '../../state/ai.svelte';
import { t } from '../../state/i18n.svelte';
import { isAbortError, tail } from './format';
import { AuthError } from '../../lib/ai';

export class TaskRunner {
  busy = $state(false);
  stream = $state('');
  error = $state<unknown>(undefined);
  cancelled = $state(false);
  /** Context of the last run: `restore()` puts redacted secrets back before anything is applied locally. */
  ctx: TaskContext | undefined;

  private abort: AbortController | undefined;
  private buffer = '';

  constructor(private readonly secrets: () => readonly SecretInput[] | undefined = () => undefined) {}

  async run<T>(job: (ctx: TaskContext) => Promise<T>): Promise<T | undefined> {
    if (this.busy) return undefined;
    this.error = undefined;
    this.cancelled = false;
    this.stream = '';
    this.buffer = '';
    this.busy = true;
    const abort = new AbortController();
    this.abort = abort;
    announcer.say(t('ai.working'));
    try {
      const ctx = await ai.createContext({
        signal: abort.signal,
        secrets: this.secrets(),
        onToken: (d) => {
          this.buffer = tail(this.buffer + d, 3000);
          this.stream = this.buffer;
        },
      });
      if (!ctx) throw new AuthError('The AI is not configured.');
      this.ctx = ctx;
      const out = await job(ctx);
      announcer.say(t('ai.done'));
      return out;
    } catch (e) {
      if (isAbortError(e) || abort.signal.aborted) {
        this.cancelled = true;
        announcer.say(t('ai.cancelled'));
      } else {
        this.error = e;
        announcer.say(t('ai.failed'));
      }
      return undefined;
    } finally {
      this.busy = false;
      this.abort = undefined;
    }
  }

  cancel(): void {
    this.abort?.abort();
  }

  clear(): void {
    this.error = undefined;
    this.cancelled = false;
    this.stream = '';
  }
}

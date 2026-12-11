/**
 * Serial monitor per board. It holds the board's lock through `session.withRaw` while open, but as a
 * preemptible holder: starting a flash (or the REPL) simply closes it.
 */
import { errorMessage, classifyError } from '../lib/errors';
import type { RawChannel, Session } from '../lib/session';
import { TermBuffer } from '../lib/term';
import type { Problem } from './flash.svelte';

export type MonitorStatus = 'closed' | 'opening' | 'open';

export class MonitorController {
  readonly term = new TermBuffer();
  status = $state<MonitorStatus>('closed');
  error = $state<Problem | undefined>(undefined);
  /** Ticks when new text arrives (batched by the view). */
  revision = $state(0);
  readonly history: string[] = [];

  private abort: AbortController | undefined;
  private port: RawChannel | undefined;

  constructor(private readonly session: Session) {}

  async open(): Promise<void> {
    if (this.status !== 'closed') return;
    this.error = undefined;
    this.status = 'opening';
    const abort = new AbortController();
    this.abort = abort;
    this.term.clear();
    try {
      await this.session.withRaw(
        async (port) => {
          this.port = port;
          const decoder = new TextDecoder('utf-8', { fatal: false });
          const off = port.onData((chunk) => {
            this.term.write(decoder.decode(chunk, { stream: true }));
            this.revision++;
          });
          this.status = 'open';
          this.session.log.info('--- serial monitor opened (115200 baud) ---');
          const end = await Promise.race([
            port.closed.then((c) => (c.lost ? 'lost' : 'closed')),
            new Promise<'aborted'>((resolve) => port.signal.addEventListener('abort', () => resolve('aborted'), { once: true })),
          ]);
          off();
          if (end === 'lost') this.error = { key: 'monitor.lost' };
        },
        { owner: 'monitor', preemptible: true, baud: 115200, signal: abort.signal },
      );
    } catch (e) {
      if (classifyError(e) !== 'cancelled') this.error = { key: 'monitor.open_failed', params: { error: errorMessage(e) } };
    } finally {
      this.port = undefined;
      this.abort = undefined;
      this.status = 'closed';
      this.session.log.info('--- serial monitor closed ---');
    }
  }

  async close(): Promise<void> {
    this.abort?.abort();
  }

  async send(text: string): Promise<void> {
    try {
      await this.port?.write(text);
    } catch (e) {
      this.session.log.error(`Serial write failed: ${errorMessage(e)}`);
    }
  }

  async reset(): Promise<void> {
    try {
      await this.port?.hardReset?.();
    } catch (e) {
      this.session.log.error(`Reset failed: ${errorMessage(e)}`);
    }
  }

  clear(): void {
    this.term.clear();
    this.revision++;
  }
}

const controllers = new WeakMap<Session, MonitorController>();

export function monitorFor(session: Session): MonitorController {
  let c = controllers.get(session);
  if (!c) {
    c = new MonitorController(session);
    controllers.set(session, c);
  }
  return c;
}

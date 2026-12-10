/** Timestamped in-memory log shared by the flasher, the monitor and the on-screen console. */

export type LogLevel = 'info' | 'ok' | 'warn' | 'error' | 'debug';

export interface LogLine {
  readonly time: Date;
  readonly level: LogLevel;
  readonly text: string;
}

export interface Logger {
  info(text: string): void;
  error(text: string): void;
  debug(text: string): void;
}

const MAX_LINES = 5000;

const pad = (n: number, w = 2): string => String(n).padStart(w, '0');
export const formatTime = (d: Date): string => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;

export class Log implements Logger {
  readonly lines: LogLine[] = [];
  private listeners = new Set<(line: LogLine | null) => void>();

  add(level: LogLevel, text: string): void {
    const line: LogLine = { time: new Date(), level, text };
    this.lines.push(line);
    if (this.lines.length > MAX_LINES) this.lines.splice(0, this.lines.length - MAX_LINES);
    for (const fn of this.listeners) fn(line);
  }

  info(text: string): void {
    this.add('info', text);
  }
  ok(text: string): void {
    this.add('ok', text);
  }
  warn(text: string): void {
    this.add('warn', text);
  }
  error(text: string): void {
    this.add('error', text);
  }
  debug(text: string): void {
    this.add('debug', text);
  }

  clear(): void {
    this.lines.length = 0;
    for (const fn of this.listeners) fn(null);
  }

  /** `null` means the log was cleared. Returns an unsubscribe function. */
  subscribe(fn: (line: LogLine | null) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  toText(): string {
    return this.lines.map((l) => `[${formatTime(l.time)}] ${l.level.toUpperCase().padEnd(5)} ${l.text}`).join('\n') + '\n';
  }
}

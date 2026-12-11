/** Maps low-level serial / esptool errors to a small set of user-facing categories. */
export type ErrorKind = 'cancelled' | 'busy' | 'lost' | 'sync' | 'unknown';

export function classifyError(e: unknown): ErrorKind {
  const name = (e as { name?: unknown } | null)?.name;
  const message = String((e as { message?: unknown } | null)?.message ?? e ?? '');
  if (name === 'AbortError') return 'cancelled';
  if (name === 'NotFoundError' && /no port selected|cancel/i.test(message)) return 'cancelled';
  if (name === 'NetworkError' && /device has been lost|disconnect/i.test(message)) return 'lost';
  if (name === 'NetworkError' || name === 'InvalidStateError' || /failed to open|already open/i.test(message)) return 'busy';
  if (/failed to connect|invalid head of packet|timeout|no serial data|sync/i.test(message)) return 'sync';
  return 'unknown';
}

export const errorMessage = (e: unknown): string => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));

/** Thrown when the user presses Stop. `name` is `AbortError` so `classifyError` / `fallbackBaud` recognise it. */
export class CancelledError extends Error {
  override name = 'AbortError';
  constructor(message = 'Cancelled by the user') {
    super(message);
  }
}

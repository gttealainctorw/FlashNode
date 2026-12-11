/** Serial speeds offered to the user and the automatic fallback policy (pure, no hardware). */

export const ROM_BAUD = 115200;
export const BAUD_RATES = [115200, 460800, 921600] as const;
export type BaudRate = (typeof BAUD_RATES)[number];
export const DEFAULT_BAUD = 460800;

export function isKnownBaud(value: number): value is BaudRate {
  return (BAUD_RATES as readonly number[]).includes(value);
}

/**
 * Speed to retry with after a failure at `baud`: always the safe ROM speed, but only when the failed attempt
 * was faster than that and the failure was not a deliberate cancellation. `undefined` means "do not retry".
 */
export function fallbackBaud(baud: number, error?: unknown): number | undefined {
  if (baud <= ROM_BAUD) return undefined;
  const name = (error as { name?: unknown } | null | undefined)?.name;
  if (name === 'AbortError') return undefined;
  return ROM_BAUD;
}

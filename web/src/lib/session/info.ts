import type { BoardInfo } from '../device';
import type { SessionInfo } from './types';

/** `Embedded PSRAM 8MB (AP_3v3)` -> 8. Returns undefined when the chip does not report PSRAM. */
export function psramMBFromFeatures(features: readonly string[]): number | undefined {
  for (const f of features) {
    const m = /PSRAM\s+(\d+)\s*MB/i.exec(f);
    if (m) return parseInt(m[1]!, 10);
  }
  return undefined;
}

export function toSessionInfo(board: BoardInfo, simulated = false): SessionInfo {
  return { ...board, psramMB: psramMBFromFeatures(board.features), simulated };
}

/** `AA:BB:CC:DD:EE:FF` -> `AABBCCDDEEFF` (safe for file names). */
export const macForFile = (mac: string | undefined): string => (mac ? mac.replace(/[^0-9a-fA-F]/g, '').toLowerCase() : 'unknown');

/**
 * Flash authenticity: a quick JEDEC-ID verdict (read-only) and an optional deep test that writes a pattern into the
 * last sector of the claimed size and looks for it at mirror addresses (and ALWAYS restores the sector).
 *
 * Both run through `session.withLoader` (esptool-js), which takes the board away from the REPL; at the end the board
 * is reset so it boots MicroPython again. On the simulated board there is no esptool loader: the quick check reads
 * the simulated ID and the deep test runs on an in-memory chip of the claimed size (a genuine one), so the whole
 * flow can be tried in demo mode.
 */
import { downloadBlob } from '../../lib/download';
import {
  assessJedec,
  createEsptoolFlashIO,
  formatJedec,
  isSupportedClaim,
  parseJedec,
  runDeepFlashTest,
  type DeepStep,
  type DeepTestResult,
  type EsptoolLike,
  type FlashIO,
  type QuickAssessment,
  SECTOR,
  FlashCheckError,
} from '../../lib/flashcheck';
import { describeMpyError, isAbort, type MpyProblem } from '../../lib/mpy';
import { backupFileName } from '../../lib/report';
import type { Session } from '../../lib/session';
import { toasts } from '../../design/toast.svelte';
import { t } from '../../state/i18n.svelte';

export interface QuickState {
  readonly assessment: QuickAssessment;
  readonly idText: string;
  readonly simulated: boolean;
}

export type DeepPhase = 'idle' | 'backup' | 'test' | 'done';

/** A genuine chip held in memory (sparse): only used by the demo board. */
function memoryFlash(): FlashIO {
  const sectors = new Map<number, Uint8Array>();
  const key = (addr: number): number => Math.floor(addr / SECTOR);
  return {
    async read(addr, length) {
      const out = new Uint8Array(length).fill(0xff);
      for (let off = 0; off < length; off += SECTOR) {
        const s = sectors.get(key(addr + off));
        if (s) out.set(s.subarray(0, Math.min(SECTOR, length - off)), off);
      }
      return out;
    },
    async write(addr, data) {
      for (let off = 0; off < data.length; off += SECTOR) sectors.set(key(addr + off), data.slice(off, off + SECTOR));
    },
    async eraseSector(addr) {
      sectors.delete(key(addr));
    },
  };
}

/** The simulated loader returns a made-up ID; for the demo, answer like a real Winbond part of the claimed size. */
function simulatedJedecRaw(claimedBytes: number): number {
  const cap = Math.round(Math.log2(claimedBytes));
  return 0xef | (0x40 << 8) | (cap << 16);
}

export class FlashAuthModel {
  quick = $state<QuickState | undefined>(undefined);
  quickRunning = $state(false);
  deepPhase = $state<DeepPhase>('idle');
  step = $state<DeepStep | undefined>(undefined);
  backupFraction = $state(0);
  result = $state<DeepTestResult | undefined>(undefined);
  /** The deep test failed before a verdict; `restored` tells whether the original sector is known to be back. */
  failure = $state<{ problem: MpyProblem; restored: boolean } | undefined>(undefined);
  problem = $state<MpyProblem | undefined>(undefined);

  constructor(readonly session: Session) {}

  get busy(): boolean {
    return this.quickRunning || this.deepPhase === 'backup' || this.deepPhase === 'test';
  }

  get claimedBytes(): number {
    return this.session.info?.flashBytes ?? 0;
  }

  get deepSupported(): boolean {
    return isSupportedClaim(this.claimedBytes);
  }

  async runQuick(): Promise<void> {
    if (this.busy) return;
    this.quickRunning = true;
    this.problem = undefined;
    try {
      const simulated = this.session.simulated;
      const claimed = this.claimedBytes;
      await this.session.withLoader(
        async (loader) => {
          const raw = simulated ? simulatedJedecRaw(claimed) : await loader.readFlashId();
          const jedec = parseJedec(raw);
          this.quick = { assessment: assessJedec(jedec, claimed), idText: formatJedec(jedec), simulated };
          await loader.hardReset().catch(() => undefined);
        },
        { owner: 'task' },
      );
    } catch (e) {
      if (!isAbort(e)) this.problem = describeMpyError(e);
    } finally {
      this.quickRunning = false;
    }
  }

  /** Optional full-flash backup, then the deep test. The caller already obtained the user's strong confirmation. */
  async runDeep(options: { backup: boolean }): Promise<void> {
    if (this.busy) return;
    this.result = undefined;
    this.failure = undefined;
    this.problem = undefined;
    this.step = undefined;
    this.backupFraction = 0;
    this.deepPhase = options.backup ? 'backup' : 'test';
    const claimed = this.claimedBytes;
    try {
      await this.session.withLoader(
        async (loader, ctx) => {
          if (options.backup) {
            const data = await loader.readFlash(0, claimed, (f) => {
              if (ctx.signal.aborted) throw new FlashCheckError('cancelled', 'Cancelled');
              this.backupFraction = f;
            });
            downloadBlob(new Blob([data as BlobPart], { type: 'application/octet-stream' }), backupFileName(this.session.info?.mac, new Date()));
            toasts.push(t('mpy.flash.backup_saved'), 'ok');
            this.deepPhase = 'test';
          }
          const io = this.session.simulated ? memoryFlash() : createEsptoolFlashIO(loader.esp as EsptoolLike);
          this.result = await runDeepFlashTest({ io, claimedBytes: claimed, signal: ctx.signal, onStep: (s) => (this.step = s) });
          await loader.hardReset().catch(() => undefined);
        },
        { owner: 'task' },
      );
      const done = this.result as DeepTestResult | undefined; // assigned inside the task above
      this.session.log.info(`[flashcheck] deep test: ${done?.verdict ?? '?'} (sector restored: ${done?.restored ? 'yes' : 'NO'})`);
    } catch (e) {
      if (e instanceof FlashCheckError) {
        this.failure = { problem: describeMpyError(e), restored: e.restored };
        this.session.log.warn(`[flashcheck] deep test stopped: ${e.code} (sector restored: ${e.restored ? 'yes' : 'NO'})`);
      } else if (!isAbort(e)) {
        this.problem = describeMpyError(e);
      }
    } finally {
      this.deepPhase = (this.result as DeepTestResult | undefined) || (this.failure as unknown) ? 'done' : 'idle';
      this.step = undefined;
    }
  }

  cancel(): void {
    this.session.cancel();
  }
}

const models = new WeakMap<Session, FlashAuthModel>();

export function flashAuthFor(session: Session): FlashAuthModel {
  let m = models.get(session);
  if (!m) {
    m = new FlashAuthModel(session);
    models.set(session, m);
  }
  return m;
}

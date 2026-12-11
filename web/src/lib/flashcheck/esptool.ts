/**
 * esptool-js adapter for the flash checks.
 *
 * esptool-js 0.7.1 primitives used (names verified in node_modules/esptool-js/lib/esploader.d.ts):
 *   readFlashId()                 -> SPIFLASH_RDID (0x9F) value, 24 bits
 *   readFlash(addr, size, cb)     -> ESP_READ_FLASH (needs the flasher stub on most chips: run `runStub()`/`main()`)
 *   flashBegin(size, offset)      -> erases the region [offset, offset+size) and enters flash mode
 *   flashBlock(data, seq, timeout)-> ESP_FLASH_DATA (uncompressed block of FLASH_WRITE_SIZE bytes)
 *   flashFinish(reboot)           -> leaves flash mode
 *
 * MISSING in esptool-js 0.7.1: a stand-alone "erase region/sector" call (`ESP_ERASE_REGION` is declared but never
 * sent). Closest safe alternative: `flashBegin(4096, addr)` erases exactly that sector, then `flashFinish(false)`.
 * Writes pad the final block to FLASH_WRITE_SIZE with 0xFF as esptool.py does (programming 0xFF changes nothing on
 * NOR flash).
 */
import { assessJedec, parseJedec, type JedecInfo, type QuickAssessment } from './jedec';
import { FlashCheckError, SECTOR, type FlashIO } from './deep';

/** Structural subset of esptool-js `ESPLoader` (a real loader satisfies it; tests pass a fake). */
export interface EsptoolLike {
  IS_STUB: boolean;
  FLASH_WRITE_SIZE: number;
  ERASE_WRITE_TIMEOUT_PER_MB: number;
  readFlashId(): Promise<number>;
  readFlash(addr: number, size: number): Promise<Uint8Array>;
  flashBegin(size: number, offset: number): Promise<number>;
  flashBlock(data: Uint8Array, seq: number, timeout: number): Promise<void>;
  flashFinish(reboot?: boolean, timeout?: number): Promise<void>;
  timeoutPerMb(secondsPerMb: number, sizeBytes: number): number;
}

/** Reads and parses the JEDEC ID (works in ROM mode too). */
export async function readJedecId(esp: Pick<EsptoolLike, 'readFlashId'>): Promise<JedecInfo> {
  return parseJedec(await esp.readFlashId());
}

/** Quick check: ID vs the size the board claims. */
export async function quickFlashCheck(esp: Pick<EsptoolLike, 'readFlashId'>, claimedBytes: number): Promise<QuickAssessment> {
  return assessJedec(await readJedecId(esp), claimedBytes);
}

/** `FlashIO` on top of a connected ESPLoader. Every call wraps loader failures in FlashCheckError('io-failed'). */
export function createEsptoolFlashIO(esp: EsptoolLike): FlashIO {
  const wrap = async <T>(what: string, fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (e) {
      throw new FlashCheckError('io-failed', `${what} failed`, { cause: e });
    }
  };
  return {
    read: (addr, length) => wrap('read', () => esp.readFlash(addr, length)),
    eraseSector: (addr) =>
      wrap('erase', async () => {
        await esp.flashBegin(SECTOR, addr);
        await esp.flashFinish(false);
      }),
    write: (addr, data) =>
      wrap('write', async () => {
        const block = esp.FLASH_WRITE_SIZE;
        const blocks = Math.ceil(data.length / block);
        // flashBegin erases the target region again (harmless: it was erased right before).
        await esp.flashBegin(data.length, addr);
        for (let seq = 0; seq < blocks; seq++) {
          const chunk = new Uint8Array(block).fill(0xff);
          chunk.set(data.subarray(seq * block, (seq + 1) * block));
          await esp.flashBlock(chunk, seq, esp.timeoutPerMb(esp.ERASE_WRITE_TIMEOUT_PER_MB, block));
        }
        await esp.flashFinish(false);
      }),
  };
}

/**
 * Thin adapter around esptool-js (0.7.x) and the Web Serial port. All decisions (what to write, whether it
 * is safe) are taken by the pure modules (image.ts, catalog.ts); this file only talks to hardware.
 *
 * esptool-js APIs used: `Transport`, `ESPLoader` (`main`, `chip.*`, `detectFlashSize`, `flashSizeBytes`,
 * `eraseFlash`, `writeFlash`, `after`) and `IEspLoaderTerminal`.
 */
import { ESPLoader, Transport, type FlashSizeValues, type IEspLoaderTerminal } from 'esptool-js';
import { targetFor, usbBridgeName, type ChipTarget } from './chips';
import type { Logger } from './log';
import { md5Hex } from './md5';
import type { PlanPart } from './image';

import { fallbackBaud, ROM_BAUD } from './baud';
import { CancelledError, errorMessage } from './errors';

export { BAUD_RATES, DEFAULT_BAUD, ROM_BAUD } from './baud';

export interface BoardInfo {
  readonly chipName: string;
  readonly description: string;
  readonly revision: number | undefined;
  readonly features: string[];
  readonly mac: string | undefined;
  readonly crystalMHz: number | undefined;
  readonly flashBytes: number | undefined;
  readonly secureDownload: boolean;
  readonly usb: { vendorId: number | undefined; productId: number | undefined; bridge: string | undefined };
  readonly target: ChipTarget;
}

export type FlashPhase = 'connect' | 'erase' | 'write' | 'reset';

export interface FlashHooks {
  onPhase(phase: FlashPhase): void;
  /** Progress of one part, 0..1. `index` follows the order of the parts passed to `flash`. */
  onProgress(index: number, fraction: number): void;
}

export interface FlashOptions {
  readonly eraseAll: boolean;
  readonly baud: number;
}

/** Bridges esptool-js terminal output to our logger, line by line. */
function makeTerminal(log: Logger): IEspLoaderTerminal {
  let partial = '';
  return {
    clean: () => {
      partial = '';
    },
    writeLine: (data: string) => {
      log.debug(partial + data);
      partial = '';
    },
    write: (data: string) => {
      partial += data;
      const parts = partial.split('\n');
      partial = parts.pop() ?? '';
      for (const line of parts) log.debug(line);
    },
  };
}

export { CancelledError, errorMessage };

export class Device {
  info: BoardInfo | undefined;
  private loader: ESPLoader | undefined;
  private transport: Transport | undefined;
  private baud = 0;

  constructor(
    public port: SerialPort,
    private readonly log: Logger,
  ) {}

  get connected(): boolean {
    return this.loader !== undefined;
  }

  /** Speed of the current connection (0 when disconnected). */
  get currentBaud(): number {
    return this.loader ? this.baud : 0;
  }

  /** Must be called from a user gesture. Throws a DOMException (NotFoundError) if the user cancels. */
  static requestPort(): Promise<SerialPort> {
    return navigator.serial.requestPort();
  }

  /** Opens the port, resets the board into the bootloader, uploads the stub and reads board information. */
  async connect(baud: number): Promise<BoardInfo> {
    try {
      return await this.connectOnce(baud);
    } catch (e) {
      const retry = fallbackBaud(baud, e);
      if (retry === undefined) throw e;
      this.log.error(`Connection at ${baud} baud failed (${errorMessage(e)}). Retrying at ${retry}.`);
      return await this.connectOnce(retry);
    }
  }

  private async connectOnce(baud: number): Promise<BoardInfo> {
    await this.release();
    const transport = new Transport(this.port, false);
    const loader = new ESPLoader({
      transport,
      baudrate: baud,
      romBaudrate: ROM_BAUD,
      terminal: makeTerminal(this.log),
      debugLogging: false,
    });
    try {
      await loader.main('default_reset');
      const info = await this.readInfo(loader, transport);
      this.transport = transport;
      this.loader = loader;
      this.baud = baud;
      this.info = info;
      return info;
    } catch (e) {
      await disconnectQuietly(transport);
      throw e;
    }
  }

  private async readInfo(loader: ESPLoader, transport: Transport): Promise<BoardInfo> {
    const chip = loader.chip;
    const secureDownload = loader.secureDownloadMode;
    let description = chip.CHIP_NAME;
    let revision: number | undefined;
    let features: string[] = [];
    let mac: string | undefined;
    let crystalMHz: number | undefined;
    let flashBytes: number | undefined;

    if (!secureDownload) {
      try {
        description = await chip.getChipDescription(loader);
        revision = chip.getChipRevision ? await chip.getChipRevision(loader) : undefined;
        features = await chip.getChipFeatures(loader);
        crystalMHz = await chip.getCrystalFreq(loader);
        mac = await chip.readMac(loader);
      } catch (e) {
        this.log.error(`Could not read all board details: ${errorMessage(e)}`);
      }
      try {
        const size = await loader.detectFlashSize();
        if (size) {
          const bytes = loader.flashSizeBytes(size as FlashSizeValues);
          if (bytes > 0) flashBytes = bytes;
        }
      } catch (e) {
        this.log.error(`Could not detect flash size: ${errorMessage(e)}`);
      }
    }

    const vendorId = transport.getVid();
    const productId = transport.getPid();
    const fallback = {
      ...(chip.IMAGE_CHIP_ID !== undefined ? { imageChipId: chip.IMAGE_CHIP_ID } : {}),
      bootloaderOffset: chip.BOOTLOADER_FLASH_OFFSET,
    };
    return {
      chipName: chip.CHIP_NAME,
      description,
      revision,
      features,
      mac,
      crystalMHz,
      flashBytes,
      secureDownload,
      usb: { vendorId, productId, bridge: usbBridgeName(vendorId) },
      target: targetFor(chip.CHIP_NAME, flashBytes, fallback),
    };
  }

  /**
   * Erases (optionally), writes and verifies (MD5 against the flash) every part, then hard-resets the board.
   * If a fast baud rate fails mid-way, the whole job is retried once at 115200.
   */
  async flash(parts: readonly PlanPart[], options: FlashOptions, hooks: FlashHooks): Promise<void> {
    try {
      await this.flashOnce(parts, options, options.baud, hooks);
    } catch (e) {
      const retry = fallbackBaud(options.baud, e); // never after a cancellation
      if (retry === undefined) throw e;
      this.log.error(`Flashing at ${options.baud} baud failed (${errorMessage(e)}). Retrying at ${retry} baud.`);
      await this.flashOnce(parts, options, retry, hooks);
    }
  }

  /** The underlying esptool-js loader (only while connected). For advanced tasks such as flash checks. */
  get esp(): ESPLoader {
    if (!this.loader) throw new Error('The board is not connected in loader mode');
    return this.loader;
  }

  /** Reads `length` bytes of flash starting at `offset`. `onFraction` gets 0..1; throw from it to abort. */
  async readFlash(offset: number, length: number, onFraction: (fraction: number) => void): Promise<Uint8Array> {
    return this.esp.readFlash(offset, length, (_packet, progress, total) => onFraction(total > 0 ? progress / total : 1));
  }

  /** JEDEC-style flash id as reported by esptool-js (manufacturer, type, capacity packed in one number). */
  async readFlashId(): Promise<number> {
    return this.esp.readFlashId();
  }

  /** Leaves the bootloader and runs the application (best effort, never throws). */
  async hardReset(): Promise<void> {
    try {
      await this.loader?.after('hard_reset');
    } catch (e) {
      this.log.debug(`hard reset failed: ${errorMessage(e)}`);
    }
  }

  private async flashOnce(parts: readonly PlanPart[], options: FlashOptions, baud: number, hooks: FlashHooks): Promise<void> {
    if (!this.loader || this.baud !== baud) {
      hooks.onPhase('connect');
      await this.connectOnce(baud);
    }
    const loader = this.loader!;
    if (options.eraseAll) {
      hooks.onPhase('erase');
      await loader.eraseFlash();
    }
    hooks.onPhase('write');
    // flashMode/Freq/Size 'keep': the image is written byte for byte as validated and hashed.
    await loader.writeFlash({
      fileArray: parts.map((p) => ({ data: p.data, address: p.offset })),
      flashMode: 'keep',
      flashFreq: 'keep',
      flashSize: 'keep',
      eraseAll: false,
      compress: true,
      reportProgress: (index, written, total) => hooks.onProgress(index, total > 0 ? written / total : 1),
      calculateMD5Hash: md5Hex,
    });
    hooks.onPhase('reset');
    await loader.after('hard_reset');
  }

  /** Disconnects esptool-js and closes the port so something else (the monitor) can use it. */
  async release(): Promise<void> {
    const transport = this.transport;
    this.transport = undefined;
    this.loader = undefined;
    if (transport) await disconnectQuietly(transport);
  }
}

async function disconnectQuietly(transport: Transport): Promise<void> {
  try {
    await transport.disconnect();
  } catch {
    /* the port may already be closed or lost */
  }
}

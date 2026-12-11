/**
 * Real hardware driver: esptool-js for the bootloader (through `lib/device.ts`) and plain Web Serial for the
 * monitor / REPL. esptool-js is imported lazily so it stays out of the first-paint bundle.
 */
import type { Device } from '../device';
import { SerialMonitor } from '../monitor';
import { toSessionInfo } from './info';
import { RawChannelImpl } from './rawChannel';
import type { DriverContext, LoaderApi, RawChannel, SessionDriver, SessionInfo } from './types';

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export function portLabelOf(port: SerialPort): string {
  try {
    const info = port.getInfo();
    if (info.usbVendorId !== undefined) {
      const hex = (n: number): string => n.toString(16).toUpperCase().padStart(4, '0');
      return `USB ${hex(info.usbVendorId)}:${hex(info.usbProductId ?? 0)}`;
    }
  } catch {
    /* not available */
  }
  return 'Serial';
}

export class WebSerialDriver implements SessionDriver {
  readonly kind = 'webserial' as const;
  readonly portLabel: string;
  private device: Device | undefined;
  private info: SessionInfo | undefined;
  private monitor: SerialMonitor | undefined;
  private channel: RawChannelImpl | undefined;

  constructor(readonly port: SerialPort) {
    this.portLabel = portLabelOf(port);
  }

  /** Must be called from a user gesture. Throws a `NotFoundError` DOMException when the user cancels. */
  static async request(): Promise<WebSerialDriver> {
    return new WebSerialDriver(await navigator.serial.requestPort());
  }

  private async deviceFor(ctx: DriverContext): Promise<Device> {
    if (!this.device) {
      const { Device: DeviceClass } = await import('../device');
      this.device = new DeviceClass(this.port, ctx.log);
    }
    return this.device;
  }

  async detect(baud: number, ctx: DriverContext): Promise<SessionInfo> {
    await this.leaveRaw();
    const device = await this.deviceFor(ctx);
    ctx.log.info('--- connecting ---');
    this.info = toSessionInfo(await device.connect(baud));
    return this.info;
  }

  async enterLoader(baud: number, ctx: DriverContext): Promise<LoaderApi> {
    await this.leaveRaw();
    const device = await this.deviceFor(ctx);
    if (!device.connected || !this.info) {
      this.info = toSessionInfo(await device.connect(baud));
    }
    const info = this.info;
    return {
      info,
      get baud() {
        return device.currentBaud;
      },
      get esp() {
        return device.esp;
      },
      flash: (parts, options, hooks) => device.flash(parts, options, hooks),
      readFlash: (offset, length, onFraction) => device.readFlash(offset, length, onFraction),
      readFlashId: () => device.readFlashId(),
      hardReset: () => device.hardReset(),
    };
  }

  async enterRaw(baud: number, ctx: DriverContext): Promise<RawChannel> {
    await this.leaveRaw();
    await this.device?.release();
    await sleep(150);
    // The channel exists before the port opens so bytes that arrive during `open` are not lost.
    const monitor: SerialMonitor = new SerialMonitor(
      this.port,
      () => undefined,
      (error) => {
        if (this.monitor === monitor) this.channel?.close(error !== undefined);
      },
      (chunk) => this.channel?.push(chunk),
    );
    const channel = new RawChannelImpl({
      baud,
      signal: ctx.signal,
      write: (data) => monitor.writeBytes(data),
      setSignals: (s) => monitor.setSignals(s),
      hardReset: () => monitor.resetBoard(),
    });
    this.channel = channel;
    this.monitor = monitor;
    try {
      await monitor.open(baud);
    } catch (e) {
      this.channel = undefined;
      this.monitor = undefined;
      throw e;
    }
    return channel;
  }

  async leaveRaw(): Promise<void> {
    const monitor = this.monitor;
    const channel = this.channel;
    this.monitor = undefined;
    this.channel = undefined;
    channel?.close(false);
    await monitor?.close();
  }

  async release(): Promise<void> {
    await this.leaveRaw();
    await this.device?.release();
  }

  onLost(listener: () => void): () => void {
    if (typeof navigator === 'undefined' || !('serial' in navigator)) return () => undefined;
    const handler = (event: Event): void => {
      if (event.target === this.port) listener();
    };
    navigator.serial.addEventListener('disconnect', handler);
    return () => navigator.serial.removeEventListener('disconnect', handler);
  }
}

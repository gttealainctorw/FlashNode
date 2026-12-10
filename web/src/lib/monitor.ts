/**
 * Serial monitor / REPL over a Web Serial port. The port must not be in use by esptool-js: call
 * `Device.release()` first (it disconnects the transport, which cancels its reader and closes the port).
 */

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export class SerialMonitor {
  private reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  private loop: Promise<void> | undefined;
  private closing = false;
  private readonly encoder = new TextEncoder();

  constructor(
    private readonly port: SerialPort,
    private readonly onText: (text: string) => void,
    private readonly onEnd: (error?: unknown) => void,
  ) {}

  async open(baudRate = 115200): Promise<void> {
    this.closing = false;
    await this.port.open({ baudRate });
    this.loop = this.readLoop();
  }

  private async readLoop(): Promise<void> {
    const decoder = new TextDecoder('utf-8', { fatal: false });
    let failure: unknown;
    try {
      // Non-fatal read errors (framing, buffer overrun) make the stream error out; re-acquire it.
      while (this.port.readable && !this.closing) {
        this.reader = this.port.readable.getReader();
        let streamEnded = false;
        try {
          for (;;) {
            const { value, done } = await this.reader.read();
            if (done) {
              streamEnded = true;
              break;
            }
            if (value) this.onText(decoder.decode(value, { stream: true }));
          }
        } catch (e) {
          if (!this.closing) failure = e;
        } finally {
          this.reader.releaseLock();
          this.reader = undefined;
        }
        if (streamEnded) break; // the stream closed for good (port closed or device gone)
        if (failure && (failure as { name?: string }).name === 'NetworkError') break; // device unplugged
        failure = undefined;
        if (!this.closing) await sleep(50);
        if (!this.port.readable) break;
      }
    } finally {
      if (!this.closing) this.onEnd(failure);
    }
  }

  async write(text: string): Promise<void> {
    if (!this.port.writable) throw new Error('port is not writable');
    const writer = this.port.writable.getWriter();
    try {
      await writer.write(this.encoder.encode(text));
    } finally {
      writer.releaseLock();
    }
  }

  /** Pulses EN low through RTS (DTR released so GPIO0 stays high) to reboot into the application. */
  async resetBoard(): Promise<void> {
    await this.port.setSignals({ dataTerminalReady: false, requestToSend: true });
    await sleep(120);
    await this.port.setSignals({ dataTerminalReady: false, requestToSend: false });
  }

  async close(): Promise<void> {
    this.closing = true;
    try {
      await this.reader?.cancel();
    } catch {
      /* already closed */
    }
    try {
      await this.loop;
    } catch {
      /* ignored */
    }
    try {
      await this.port.close();
    } catch {
      /* already closed */
    }
  }
}

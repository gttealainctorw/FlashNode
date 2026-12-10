import { describe, expect, it } from 'vitest';
import { SerialMonitor } from './monitor';

/** Minimal Web Serial port: like the real one, close() fails while a reader or writer still holds a stream lock. */
class MockPort {
  readable: ReadableStream<Uint8Array> | null = null;
  writable: WritableStream<Uint8Array> | null = null;
  signals: { dataTerminalReady?: boolean; requestToSend?: boolean }[] = [];
  written: number[] = [];
  openedWith: number | undefined;
  controller: ReadableStreamDefaultController<Uint8Array> | undefined;

  async open(opts: { baudRate: number }): Promise<void> {
    if (this.readable) throw new DOMException('already open', 'InvalidStateError');
    this.openedWith = opts.baudRate;
    this.readable = new ReadableStream<Uint8Array>({ start: (c) => { this.controller = c; } });
    this.writable = new WritableStream<Uint8Array>({ write: (chunk) => { this.written.push(...chunk); } });
  }
  async close(): Promise<void> {
    if (this.readable?.locked || this.writable?.locked) throw new TypeError('streams still locked');
    this.readable = null;
    this.writable = null;
  }
  async setSignals(s: { dataTerminalReady?: boolean; requestToSend?: boolean }): Promise<void> {
    this.signals.push(s);
  }
  push(text: string): void {
    this.controller?.enqueue(new TextEncoder().encode(text));
  }
  get isOpen(): boolean {
    return this.readable !== null;
  }
}

const tick = (ms = 10): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Polls until `cond()` holds, so the tests do not depend on how fast the stream pipes run under load. */
async function waitFor(cond: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!cond()) {
    if (Date.now() > deadline) throw new Error('condition not met in time');
    await tick(5);
  }
}

describe('SerialMonitor', () => {
  it('opens at the requested baud rate and delivers decoded text, including split UTF-8', async () => {
    const port = new MockPort();
    let text = '';
    const mon = new SerialMonitor(port as unknown as SerialPort, (t) => (text += t), () => {});
    await mon.open(115200);
    expect(port.openedWith).toBe(115200);
    port.push('>>> ');
    await waitFor(() => text === '>>> ');
    const bytes = new TextEncoder().encode('é');
    port.controller?.enqueue(bytes.slice(0, 1));
    port.controller?.enqueue(bytes.slice(1));
    await waitFor(() => text.length > 4);
    expect(text).toBe('>>> é');
    await mon.close();
  });

  it('writes text and releases the writer so the next write works', async () => {
    const port = new MockPort();
    const mon = new SerialMonitor(port as unknown as SerialPort, () => {}, () => {});
    await mon.open();
    await mon.write('print(1)\r');
    await mon.write('\x03');
    expect(String.fromCharCode(...port.written)).toBe('print(1)\r\x03');
    await mon.close();
  });

  it('close() releases every lock and really closes the port (no esptool/monitor conflict)', async () => {
    const port = new MockPort();
    let ended = 0;
    const mon = new SerialMonitor(port as unknown as SerialPort, () => {}, () => ended++);
    await mon.open();
    await tick();
    await mon.close();
    expect(port.isOpen).toBe(false);
    expect(ended).toBe(0); // a deliberate close is not reported as a lost connection
    // and the port can be opened again by something else
    await port.open({ baudRate: 921600 });
    expect(port.isOpen).toBe(true);
  });

  it('pulses RTS (DTR released) to reset the board', async () => {
    const port = new MockPort();
    const mon = new SerialMonitor(port as unknown as SerialPort, () => {}, () => {});
    await mon.open();
    await mon.resetBoard();
    expect(port.signals).toEqual([
      { dataTerminalReady: false, requestToSend: true },
      { dataTerminalReady: false, requestToSend: false },
    ]);
    await mon.close();
  });

  it('reports the end of the stream when the device goes away', async () => {
    const port = new MockPort();
    let ended = 0;
    const mon = new SerialMonitor(port as unknown as SerialPort, () => {}, () => ended++);
    await mon.open();
    port.controller?.close();
    await waitFor(() => ended > 0);
    await tick(20);
    expect(ended).toBe(1);
  });
});

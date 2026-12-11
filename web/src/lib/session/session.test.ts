import { describe, expect, it } from 'vitest';
import { validatePlan, type PlanPart } from '../image';
import { BusyError } from './lock';
import { SessionManager } from './manager';
import { Session } from './session';
import { SimulatedDriver, demoChipFromParam, evalSimulatedLine, type SimulatedOptions } from './simulatedDriver';
import type { SessionEvent } from './types';

const fast: SimulatedOptions = { sleep: async () => undefined, speed: 50 };
const part = (size = 200_000, offset = 0): PlanPart => ({ name: 'fw.bin', offset, data: new Uint8Array(size).fill(0xab) });

function make(options: SimulatedOptions = {}): { session: Session; driver: SimulatedDriver; events: SessionEvent[] } {
  const driver = new SimulatedDriver({ ...fast, ...options });
  const session = new Session({ id: 'b1', driver });
  const events: SessionEvent[] = [];
  session.subscribe((e) => events.push(e));
  return { session, driver, events };
}

describe('Session.detect', () => {
  it('detects the simulated chip and walks connecting -> detected', async () => {
    const { session, events } = make({ chip: 'ESP32-S3' });
    const info = await session.detect(460800);
    expect(info.chipName).toBe('ESP32-S3');
    expect(info.simulated).toBe(true);
    expect(info.psramMB).toBe(8);
    expect(info.flashBytes).toBe(8 * 1024 * 1024);
    expect(info.target.imageChipId).toBe(9);
    expect(session.status).toBe('connected');
    expect(events.filter((e) => e.type === 'phase').map((e) => (e as { phase: string }).phase)).toEqual(['connecting', 'detected']);
  });
  it('stores the error and enters the error phase when the board does not answer', async () => {
    const { session } = make({ failure: 'connect' });
    await expect(session.detect(115200)).rejects.toThrow(/Failed to connect/);
    expect(session.status).toBe('error');
    expect(session.phase).toBe('error');
    expect(session.error).toBeInstanceOf(Error);
  });
});

describe('Session.flash', () => {
  it('flashes, reports progress with bytes and finishes in the done phase', async () => {
    const { session, events } = make({ chip: 'ESP32-C3' });
    await session.detect(460800);
    const result = await session.flash([part()], { eraseAll: true, baud: 460800 });
    expect(result).toMatchObject({ ok: true, cancelled: false });
    expect(session.phase).toBe('done');
    const progress = events.filter((e) => e.type === 'progress').map((e) => (e as { progress: { fraction: number; step: string; totalBytes: number } | undefined }).progress);
    const writes = progress.filter((p) => p?.step === 'write');
    expect(writes.length).toBeGreaterThan(2);
    expect(writes.at(-1)?.fraction).toBeCloseTo(1, 5);
    expect(writes[0]?.totalBytes).toBe(200_000);
    expect(session.progress).toBeUndefined();
    expect(progress.some((p) => p?.step === 'erase')).toBe(true);
  });
  it('reports a failure midway without throwing, and leaves the session usable', async () => {
    const { session, driver } = make({ failure: 'midway' });
    await session.detect(115200);
    const result = await session.flash([part()], { eraseAll: false, baud: 115200 });
    expect(result.ok).toBe(false);
    expect(result.cancelled).toBe(false);
    expect(String(result.error)).toMatch(/stopped responding/);
    expect(session.phase).toBe('error');
    expect(session.busy).toBeUndefined();
    driver.failure = 'none';
    expect((await session.flash([part()], { eraseAll: false, baud: 115200 })).ok).toBe(true);
  });
  it('fails verification at the end', async () => {
    const { session } = make({ failure: 'verify' });
    await session.detect(115200);
    const result = await session.flash([part(50_000)], { eraseAll: false, baud: 115200 });
    expect(result.ok).toBe(false);
    expect(String(result.error)).toMatch(/MD5/);
  });
  it('falls back to 115200 when a fast speed fails', async () => {
    const { session } = make({ failure: 'fast-baud' });
    await session.detect(921600);
    const result = await session.flash([part()], { eraseAll: false, baud: 921600 });
    expect(result.ok).toBe(true);
    expect(result.baud).toBe(115200);
  });
  it('cancel() stops the write, reports cancelled and resets to the detected phase', async () => {
    let session!: Session;
    const sleep = async (): Promise<void> => {
      // press Stop once the write is under way
      if (session.progress?.step === 'write' && session.progress.fraction > 0.2) session.cancel();
    };
    const driver = new SimulatedDriver({ sleep, speed: 2 });
    session = new Session({ id: 'b1', driver });
    await session.detect(460800);
    const result = await session.flash([part(400_000)], { eraseAll: true, baud: 460800 });
    expect(result.cancelled).toBe(true);
    expect(result.ok).toBe(false);
    expect(session.phase).toBe('detected');
    expect(session.busy).toBeUndefined();
    expect(driver.writtenRegions).toHaveLength(0); // nothing is recorded as written
  });
  it('makes a backup before erasing and hands the bytes over', async () => {
    const { session } = make({ chip: 'ESP32-C3' });
    await session.detect(460800);
    await session.flash([part(100_000)], { eraseAll: true, baud: 460800 });
    let backup: Uint8Array | undefined;
    const result = await session.flash([part(10_000)], {
      eraseAll: true,
      baud: 460800,
      backup: true,
      onBackup: (data) => {
        backup = data;
      },
    });
    expect(result.ok).toBe(true);
    expect(result.backupBytes).toBe(4 * 1024 * 1024);
    expect(backup?.length).toBe(4 * 1024 * 1024);
    expect(backup?.[0]).toBe(0xab); // the previous firmware was read back before the erase
  });
  it('validates against the simulated chip like a real board', async () => {
    const { session } = make({ chip: 'ESP32' });
    const info = await session.detect(115200);
    expect(validatePlan([part(10, 0x1001)], info.target).ok).toBe(false);
  });
});

describe('Session locking', () => {
  it('serialises withLoader and withRaw and names the holder', async () => {
    const { session } = make();
    await session.detect(115200);
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const first = session.withLoader(async () => {
      order.push('loader-start');
      await gate;
      order.push('loader-end');
    }, { owner: 'flash' });
    await new Promise((r) => setTimeout(r, 0));
    expect(session.busy).toMatchObject({ owner: 'flash', kind: 'loader' });
    await expect(session.withRaw(async () => 1, { owner: 'repl', wait: false })).rejects.toBeInstanceOf(BusyError);
    const second = session.withRaw(async () => {
      order.push('raw');
    }, { owner: 'repl' });
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(['loader-start', 'loader-end', 'raw']);
    expect(session.busy).toBeUndefined();
  });

  it('a loader task preempts the monitor, which sees its signal abort', async () => {
    const { session } = make();
    await session.detect(115200);
    let monitorAborted = false;
    const monitor = session.withRaw(
      async (port) => {
        await new Promise<void>((resolve) => port.signal.addEventListener('abort', () => { monitorAborted = true; resolve(); }));
      },
      { owner: 'monitor', preemptible: true },
    );
    await new Promise((r) => setTimeout(r, 0));
    expect(session.busy?.owner).toBe('monitor');
    await session.withLoader(async (loader) => loader.info.chipName, { owner: 'flash' });
    await monitor;
    expect(monitorAborted).toBe(true);
  });

  it('refuses new work once the board is lost', async () => {
    const { session, driver, events } = make();
    await session.detect(115200);
    driver.simulateUnplug();
    expect(session.status).toBe('lost');
    expect(events.some((e) => e.type === 'lost')).toBe(true);
    await expect(session.withLoader(async () => 1)).rejects.toMatchObject({ code: 'closed' });
  });
});

describe('raw channel (ByteChannel contract)', () => {
  it('echoes typed text and returns null on read timeout without throwing', async () => {
    const { session } = make();
    await session.detect(115200);
    await session.withRaw(async (port) => {
      // banner arrives first
      const chunks: string[] = [];
      for (let i = 0; i < 5; i++) {
        const c = await port.read(100);
        if (!c) break;
        chunks.push(new TextDecoder().decode(c));
      }
      expect(chunks.join('')).toContain('MicroPython (demo)');
      await port.write('print("hola")\r');
      let out = '';
      for (let i = 0; i < 20; i++) {
        const c = await port.read(30);
        if (c) out += new TextDecoder().decode(c);
        if (out.includes('>>> ') && out.includes('hola\r\n')) break;
      }
      expect(out).toContain('hola\r\n');
      expect(await port.read(10)).toBeNull();
    }, { owner: 'repl' });
  });
  it('lets a registered responder emulate a device (raw REPL hook)', async () => {
    const { session, driver } = make();
    await session.detect(115200);
    driver.setDeviceResponder((input, reply) => {
      if (input.length === 1 && input[0] === 0x01) {
        reply('raw REPL; CTRL-B to exit\r\n>');
        return true;
      }
    });
    await session.withRaw(async (port) => {
      let seen = '';
      port.onData((c) => (seen += new TextDecoder().decode(c)));
      await port.write(new Uint8Array([0x01]));
      expect(seen).toContain('raw REPL');
    });
  });
  it('aborts a pending read when the signal fires', async () => {
    const { session } = make();
    await session.detect(115200);
    await session.withRaw(async (port) => {
      await port.read(500); // banner
      const pending = port.read(5000);
      session.cancel();
      expect(await pending).toBeNull();
    });
  });
});

describe('SessionManager', () => {
  it('keeps several independent boards and an active one', async () => {
    const manager = new SessionManager();
    const events: string[] = [];
    manager.subscribe((e) => events.push(e.type));
    const a = await manager.connectSimulated({ ...fast, chip: 'ESP32' });
    const b = await manager.connectSimulated({ ...fast, chip: 'ESP32-S3' }, { activate: false });
    expect(manager.sessions.map((s) => s.id)).toEqual([a.id, b.id]);
    expect(manager.active).toBe(a);
    expect(a.info?.chipName).toBe('ESP32');
    expect(b.info?.chipName).toBe('ESP32-S3');
    expect(a.info?.mac).not.toBe(b.info?.mac);
    manager.setActive(b.id);
    expect(manager.active).toBe(b);
    // independent locks: a busy board does not block the other
    let release!: () => void;
    const hold = a.withLoader(() => new Promise<void>((r) => (release = r)), { owner: 'flash' });
    await new Promise((r) => setTimeout(r, 0));
    expect(a.busy?.owner).toBe('flash');
    expect(b.busy).toBeUndefined();
    release();
    await hold;
    await manager.remove(b.id);
    expect(manager.sessions).toHaveLength(1);
    expect(manager.active).toBe(a);
    expect(events).toContain('sessions');
    expect(events).toContain('session');
  });
  it('flashes two boards in parallel', async () => {
    const manager = new SessionManager();
    const a = await manager.connectSimulated({ ...fast, chip: 'ESP32-C3' });
    const b = await manager.connectSimulated({ ...fast, chip: 'ESP32-C3' });
    const results = await Promise.all([a, b].map((s) => s.flash([part(50_000)], { eraseAll: false, baud: 460800 })));
    expect(results.every((r) => r.ok)).toBe(true);
  });
  it('keeps a board whose detection failed so the user can retry', async () => {
    const manager = new SessionManager();
    const s = await manager.connectSimulated({ ...fast, failure: 'connect' });
    expect(s.status).toBe('error');
    expect(manager.sessions).toContain(s);
  });
});

describe('demo helpers', () => {
  it('maps ?demo= values to chips', () => {
    expect(demoChipFromParam('esp32s3')).toBe('ESP32-S3');
    expect(demoChipFromParam('ESP32-C3')).toBe('ESP32-C3');
    expect(demoChipFromParam('s3')).toBe('ESP32-S3');
    expect(demoChipFromParam('esp32')).toBe('ESP32');
    expect(demoChipFromParam('nonsense')).toBeUndefined();
    expect(demoChipFromParam(null)).toBeUndefined();
  });
  it('evaluates only a tiny safe subset in the demo console', () => {
    expect(evalSimulatedLine('2+2')).toBe('4\r\n');
    expect(evalSimulatedLine('print("hi")')).toBe('hi\r\n');
    expect(evalSimulatedLine('__import__("os")')).toContain('SyntaxError');
    expect(evalSimulatedLine('foo')).toContain('NameError');
  });
  it('answers imports, division and raise like MicroPython', () => {
    expect(evalSimulatedLine('import machine')).toBe('');
    expect(evalSimulatedLine('from machine import Pin, I2C')).toBe('');
    expect(evalSimulatedLine('import ssd1306')).toBe(
      'Traceback (most recent call last):\r\n  File "<stdin>", line 1, in <module>\r\nImportError: no module named \'ssd1306\'\r\n',
    );
    expect(evalSimulatedLine('from umqtt.simple import MQTTClient')).toContain("no module named 'umqtt'");
    expect(evalSimulatedLine('1/0')).toContain('ZeroDivisionError: divide by zero');
    expect(evalSimulatedLine('7/2')).toBe('3.5\r\n');
    expect(evalSimulatedLine('4/2')).toBe('2.0\r\n');
    expect(evalSimulatedLine('7//2')).toBe('3\r\n');
    expect(evalSimulatedLine('-7%3')).toBe('2\r\n');
    expect(evalSimulatedLine("raise OSError('[Errno 19] ENODEV')")).toContain('OSError: [Errno 19] ENODEV');
    expect(evalSimulatedLine('raise OSError(116)')).toContain('OSError: 116');
    expect(evalSimulatedLine('raise KeyboardInterrupt')).toContain('\r\nKeyboardInterrupt\r\n');
    expect(evalSimulatedLine('import os; os.remove("x")')).toContain('SyntaxError');
  });
});

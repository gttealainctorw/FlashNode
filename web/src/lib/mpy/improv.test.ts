import { describe, expect, it } from 'vitest';
import type { ByteChannel } from '../contracts';
import { concatBytes } from './bytes';
import {
  encodeErrorPacket,
  encodePacket,
  encodeRequestScan,
  encodeRequestState,
  encodeRpcResult,
  encodeStatePacket,
  encodeWifiSettings,
  ImprovClient,
  ImprovCommandId,
  ImprovError,
  ImprovErrorCode,
  ImprovParser,
  improvChecksum,
  improvProvision,
  ImprovState,
  ImprovType,
  type ImprovPacket,
} from './improv';

const enc = (s: string): number[] => [...new TextEncoder().encode(s)];
const sum = (bytes: number[]): number => bytes.reduce((a, b) => (a + b) & 0xff, 0);

/** A packet assembled by hand from the spec (independent of the encoder). */
function specPacket(type: number, data: number[]): Uint8Array {
  const body = [...enc('IMPROV'), 0x01, type, data.length, ...data];
  return new Uint8Array([...body, sum(body)]);
}

describe('Improv encoding (hand-built from the spec)', () => {
  it('header, version, type, length, data, checksum', () => {
    const p = encodePacket(ImprovType.currentState, new Uint8Array([0x02]));
    expect([...p]).toEqual([0x49, 0x4d, 0x50, 0x52, 0x4f, 0x56, 0x01, 0x01, 0x01, 0x02, sum([0x49, 0x4d, 0x50, 0x52, 0x4f, 0x56, 0x01, 0x01, 0x01, 0x02])]);
  });

  it('checksum is the byte-sum of everything before it, modulo 256', () => {
    expect(improvChecksum(new Uint8Array([0xff, 0x02]))).toBe(0x01);
    expect(improvChecksum(specPacket(1, [2]).subarray(0, -1))).toBe(specPacket(1, [2])[10]);
  });

  it('wifi settings match the example in the spec (SSID MyWirelessAP, password mysecurepassword)', () => {
    const data = [0x01, 0x1e, 0x0c, ...enc('MyWirelessAP'), 0x10, ...enc('mysecurepassword')];
    expect(data[1]).toBe(1 + 12 + 1 + 16);
    expect([...encodeWifiSettings('MyWirelessAP', 'mysecurepassword')]).toEqual([...specPacket(ImprovType.rpcCommand, data)]);
  });

  it('request packets have an empty payload', () => {
    expect([...encodeRequestState()]).toEqual([...specPacket(3, [0x02, 0x00])]);
    expect([...encodeRequestScan()]).toEqual([...specPacket(3, [0x04, 0x00])]);
  });

  it('RPC result is [command, length, (len, string)*]', () => {
    const p = encodeRpcResult(ImprovCommandId.getDeviceInfo, ['ESPHome', '2024.1', 'ESP32', 'x']);
    expect([...p]).toEqual([...specPacket(4, [0x03, 4 + 7 + 6 + 5 + 1, 7, ...enc('ESPHome'), 6, ...enc('2024.1'), 5, ...enc('ESP32'), 1, ...enc('x')])]);
  });

  it('validates sizes before touching the line', () => {
    expect(() => encodeWifiSettings('', 'x')).toThrow(RangeError);
    expect(() => encodeWifiSettings('a'.repeat(200), 'b'.repeat(100))).toThrow(RangeError);
    expect(() => encodeWifiSettings('a'.repeat(256), '')).toThrow(RangeError);
    expect(() => encodePacket(1, new Uint8Array(256))).toThrow(RangeError);
  });

  it('uses UTF-8 byte lengths', () => {
    const p = encodeWifiSettings('Café', 'ñ');
    expect(p[9]).toBe(1); // command
    expect(p[11]).toBe(5); // "Café" is 5 bytes
  });
});

describe('ImprovParser', () => {
  it('parses each packet type', () => {
    const parser = new ImprovParser();
    const out = parser.push(
      concatBytes([
        encodeStatePacket(ImprovState.authorized),
        encodeErrorPacket(ImprovErrorCode.unableToConnect),
        encodeRpcResult(ImprovCommandId.wifiSettings, ['http://192.168.1.5']),
        encodePacket(0x7f, new Uint8Array([1, 2])),
      ]),
    );
    expect(out).toEqual<ImprovPacket[]>([
      { kind: 'state', state: 2 },
      { kind: 'error', error: 3 },
      { kind: 'rpc-result', command: 1, strings: ['http://192.168.1.5'] },
      { kind: 'unknown', type: 0x7f, data: new Uint8Array([1, 2]) },
    ]);
  });

  it('finds packets inside log noise and across arbitrary chunk boundaries', () => {
    const parser = new ImprovParser();
    const stream = concatBytes([
      new TextEncoder().encode('[I][wifi] connecting...\r\nIMPR garbage IMPROV\x02 oops\r\n'),
      encodeStatePacket(ImprovState.provisioned),
      new TextEncoder().encode('more log\r\n'),
      encodeRpcResult(4, ['Home', '-50', 'YES']),
    ]);
    const got: ImprovPacket[] = [];
    for (let i = 0; i < stream.length; i += 3) got.push(...parser.push(stream.subarray(i, i + 3)));
    expect(got).toEqual<ImprovPacket[]>([
      { kind: 'state', state: 4 },
      { kind: 'rpc-result', command: 4, strings: ['Home', '-50', 'YES'] },
    ]);
  });

  it('drops packets with a bad checksum or version and resyncs', () => {
    const good = encodeStatePacket(2);
    const badSum = good.slice();
    badSum[badSum.length - 1] = (badSum[badSum.length - 1] as number) ^ 1;
    const badVersion = good.slice();
    badVersion[6] = 2;
    const parser = new ImprovParser();
    expect(parser.push(concatBytes([badSum, badVersion, good]))).toEqual([{ kind: 'state', state: 2 }]);
  });

  it('ignores malformed RPC result data', () => {
    const parser = new ImprovParser();
    // string length byte points past the end
    expect(parser.push(encodePacket(4, new Uint8Array([1, 3, 9, 65, 66])))).toEqual([]);
    // data length does not match
    expect(parser.push(encodePacket(4, new Uint8Array([1, 5, 1, 65])))).toEqual([]);
  });

  it('does not grow without bound on junk', () => {
    const parser = new ImprovParser();
    for (let i = 0; i < 100; i++) parser.push(new Uint8Array(1000).fill(0x49));
    expect(parser.push(encodeStatePacket(2))).toEqual([{ kind: 'state', state: 2 }]);
  });
});

/** Fake Improv device behind a ByteChannel. */
class FakeDevice implements ByteChannel {
  readonly signal = new AbortController().signal;
  state: number = ImprovState.authorized;
  failProvision: number | undefined;
  silent = false;
  noUrl = false;
  readonly received: ImprovPacket[] = [];
  private readonly parser = new ImprovParser();
  private readonly queue: Uint8Array[] = [];
  private waiter: ((c: Uint8Array | null) => void) | undefined;
  networks: Array<[string, string, string]> = [['Casa', '-48', 'YES'], ['Cafe', '-71', 'NO'], ['Far', '-85', 'YES']];

  private emit(...packets: Uint8Array[]): void {
    for (const p of packets) {
      this.queue.push(p);
    }
    if (this.waiter && this.queue.length) this.waiter(this.queue.shift() as Uint8Array);
  }

  async write(data: Uint8Array): Promise<void> {
    for (const p of this.parser.push(data)) {
      this.received.push(p);
      if (this.silent || p.kind !== 'rpc-command') continue;
      this.handle(p.command, p.payload);
    }
  }

  private handle(command: number, payload: Uint8Array): void {
    switch (command) {
      case ImprovCommandId.getCurrentState:
        this.emit(encodeStatePacket(this.state));
        break;
      case ImprovCommandId.getDeviceInfo:
        this.emit(encodeRpcResult(command, ['ESPHome', '2024.6.1', 'ESP32-S3', 'kitchen-light']));
        break;
      case ImprovCommandId.getWifiNetworks:
        for (const n of this.networks) this.emit(encodeRpcResult(command, n));
        this.emit(encodeRpcResult(command, []));
        break;
      case ImprovCommandId.wifiSettings: {
        const ssidLen = payload[0] as number;
        const ssid = new TextDecoder().decode(payload.subarray(1, 1 + ssidLen));
        if (this.failProvision !== undefined) {
          this.emit(encodeErrorPacket(this.failProvision));
          return;
        }
        this.emit(encodeErrorPacket(0), encodeStatePacket(ImprovState.provisioning), encodeStatePacket(ImprovState.provisioned));
        if (!this.noUrl) this.emit(encodeRpcResult(command, [`http://${ssid}.local`]));
        break;
      }
    }
  }

  read(timeoutMs: number): Promise<Uint8Array | null> {
    const q = this.queue.shift();
    if (q) return Promise.resolve(q);
    return new Promise((resolve) => {
      const t = setTimeout(() => {
        this.waiter = undefined;
        resolve(null);
      }, timeoutMs);
      this.waiter = (c) => {
        clearTimeout(t);
        this.waiter = undefined;
        resolve(c);
      };
    });
  }
}

describe('ImprovClient', () => {
  it('detects the protocol and reports the state', async () => {
    const dev = new FakeDevice();
    expect(await new ImprovClient(dev).detect({ timeoutMs: 200 })).toBe(ImprovState.authorized);
  });

  it('returns null when the board does not speak Improv (and retries)', async () => {
    const dev = new FakeDevice();
    dev.silent = true;
    const r = await new ImprovClient(dev).detect({ attempts: 2, timeoutMs: 30 });
    expect(r).toBeNull();
    expect(dev.received.filter((p) => p.kind === 'rpc-command')).toHaveLength(2);
  });

  it('reads device info and scans networks (strongest first, YES/NO -> secure)', async () => {
    const client = new ImprovClient(new FakeDevice());
    expect(await client.getDeviceInfo(500)).toEqual({ firmwareName: 'ESPHome', firmwareVersion: '2024.6.1', chipFamily: 'ESP32-S3', deviceName: 'kitchen-light' });
    expect(await client.scan(500)).toEqual([
      { ssid: 'Casa', rssi: -48, secure: true },
      { ssid: 'Cafe', rssi: -71, secure: false },
      { ssid: 'Far', rssi: -85, secure: true },
    ]);
  });

  it('provisions: sends credentials, follows the states and returns the URL', async () => {
    const dev = new FakeDevice();
    const states: number[] = [];
    const r = await new ImprovClient(dev).provision('Casa', 'secret-pass', { onState: (s) => states.push(s), timeoutMs: 500 });
    expect(r.url).toBe('http://Casa.local');
    expect(states).toEqual([ImprovState.provisioning, ImprovState.provisioned]);
    const cmd = dev.received.find((p) => p.kind === 'rpc-command' && p.command === ImprovCommandId.wifiSettings);
    expect(cmd).toBeDefined();
  });

  it('succeeds without a URL when the device only reports "provisioned"', async () => {
    const dev = new FakeDevice();
    dev.noUrl = true;
    const started = Date.now();
    const r = await new ImprovClient(dev).provision('Casa', 'pw', { timeoutMs: 5000 });
    expect(r.url).toBeUndefined();
    expect(Date.now() - started).toBeLessThan(4500);
  });

  it('maps device errors', async () => {
    const dev = new FakeDevice();
    dev.failProvision = ImprovErrorCode.unableToConnect;
    const err = await new ImprovClient(dev).provision('Casa', 'bad', { timeoutMs: 300 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ImprovError);
    expect((err as ImprovError).reason).toBe('unable-to-connect');
  });

  it('times out if the device never answers', async () => {
    const dev = new FakeDevice();
    dev.silent = true;
    const err = await new ImprovClient(dev).provision('Casa', 'pw', { timeoutMs: 60 }).catch((e: unknown) => e);
    expect((err as ImprovError).reason).toBe('timeout');
  });

  it('waits for physical authorization when the device asks for it', async () => {
    const dev = new FakeDevice();
    dev.state = ImprovState.awaitingAuthorization;
    const client = new ImprovClient(dev);
    expect(await client.detect({ timeoutMs: 100 })).toBe(ImprovState.awaitingAuthorization);
    const states: number[] = [];
    const p = client.provision('Casa', 'pw', { authorizeTimeoutMs: 1000, timeoutMs: 1000, onState: (s) => states.push(s) });
    setTimeout(() => (dev as unknown as { emit(...p: Uint8Array[]): void }).emit(encodeStatePacket(ImprovState.authorized)), 30);
    await p;
    expect(states[0]).toBe(ImprovState.awaitingAuthorization);
    // not authorised in time -> not-authorized
    const dev2 = new FakeDevice();
    dev2.state = ImprovState.awaitingAuthorization;
    const c2 = new ImprovClient(dev2);
    await c2.detect({ timeoutMs: 100 });
    const err = await c2.provision('Casa', 'pw', { authorizeTimeoutMs: 50 }).catch((e: unknown) => e);
    expect((err as ImprovError).reason).toBe('not-authorized');
  });

  it('improvProvision runs the whole flow', async () => {
    const r = await improvProvision(new FakeDevice(), { ssid: 'Casa', password: 'pw' }, { timeoutMs: 500, detectTimeoutMs: 200 });
    expect(r.url).toBe('http://Casa.local');
    expect(r.info?.firmwareName).toBe('ESPHome');
    const mute = new FakeDevice();
    mute.silent = true;
    await expect(improvProvision(mute, { ssid: 'a', password: 'b' }, { detectTimeoutMs: 20 })).rejects.toMatchObject({ reason: 'not-detected' });
  });
});

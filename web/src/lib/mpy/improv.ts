/**
 * Improv Wi-Fi over serial (https://www.improv-wifi.com/serial/), used by ESPHome, WLED and other firmwares to
 * receive Wi-Fi credentials without MicroPython.
 *
 * Packet (all multi-byte fields are single bytes):
 *   "IMPROV" | version=0x01 | type | length | data[length] | checksum
 *   checksum = (sum of every previous byte of the packet, header included) & 0xFF   (as in improv-wifi/sdk-cpp)
 *   type: 0x01 current state, 0x02 error state, 0x03 RPC command, 0x04 RPC result
 * RPC command data:  command | dataLength | payload
 * RPC result data:   command | dataLength | (stringLength | string)*   (UTF-8)
 *
 * The device interleaves these packets with its normal log output, so the parser scans for the header.
 */
import type { ByteChannel } from '../contracts';
import { concatBytes } from './bytes';
import { ReplAbortedError } from './errors';

const HEADER = new TextEncoder().encode('IMPROV');
export const IMPROV_VERSION = 1;

export const ImprovType = { currentState: 0x01, errorState: 0x02, rpcCommand: 0x03, rpcResult: 0x04 } as const;
export const ImprovCommandId = {
  wifiSettings: 0x01,
  /** Also "identify" on some firmwares (same id in the SDK). */
  getCurrentState: 0x02,
  getDeviceInfo: 0x03,
  getWifiNetworks: 0x04,
  hostname: 0x05,
  deviceName: 0x06,
  getNetworkState: 0x07,
} as const;

export const ImprovState = { stopped: 0x00, awaitingAuthorization: 0x01, authorized: 0x02, provisioning: 0x03, provisioned: 0x04 } as const;
export type ImprovStateValue = (typeof ImprovState)[keyof typeof ImprovState];

export const ImprovErrorCode = {
  none: 0x00,
  invalidRpc: 0x01,
  unknownRpc: 0x02,
  unableToConnect: 0x03,
  notAuthorized: 0x04,
  badHostname: 0x05,
  unknown: 0xff,
} as const;

// ---- encoding ------------------------------------------------------------------------------------------------

export function improvChecksum(bytes: Uint8Array): number {
  let sum = 0;
  for (const b of bytes) sum = (sum + b) & 0xff;
  return sum;
}

export function encodePacket(type: number, data: Uint8Array): Uint8Array {
  if (data.length > 255) throw new RangeError('Improv packet data is limited to 255 bytes');
  const body = concatBytes([HEADER, new Uint8Array([IMPROV_VERSION, type, data.length]), data]);
  return concatBytes([body, new Uint8Array([improvChecksum(body)])]);
}

export function encodeRpc(command: number, payload: Uint8Array = new Uint8Array(0)): Uint8Array {
  if (payload.length > 253) throw new RangeError('Improv RPC payload is too long');
  return encodePacket(ImprovType.rpcCommand, concatBytes([new Uint8Array([command, payload.length]), payload]));
}

const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);

export function encodeWifiSettings(ssid: string, password: string): Uint8Array {
  const s = utf8(ssid);
  const p = utf8(password);
  if (s.length === 0) throw new RangeError('The SSID is empty');
  if (s.length > 255 || p.length > 255 || s.length + p.length + 2 > 253) throw new RangeError('SSID and password are too long for Improv');
  return encodeRpc(ImprovCommandId.wifiSettings, concatBytes([new Uint8Array([s.length]), s, new Uint8Array([p.length]), p]));
}

export const encodeRequestState = (): Uint8Array => encodeRpc(ImprovCommandId.getCurrentState);
export const encodeRequestDeviceInfo = (): Uint8Array => encodeRpc(ImprovCommandId.getDeviceInfo);
export const encodeRequestScan = (): Uint8Array => encodeRpc(ImprovCommandId.getWifiNetworks);

/** Builds an RPC result packet (device side; used by tests and the simulator). */
export function encodeRpcResult(command: number, strings: readonly string[]): Uint8Array {
  const parts: Uint8Array[] = [];
  for (const s of strings) {
    const b = utf8(s);
    if (b.length > 255) throw new RangeError('Improv strings are limited to 255 bytes');
    parts.push(new Uint8Array([b.length]), b);
  }
  const payload = concatBytes(parts);
  if (payload.length > 255) throw new RangeError('Improv RPC result is too long');
  return encodePacket(ImprovType.rpcResult, concatBytes([new Uint8Array([command, payload.length]), payload]));
}

export const encodeStatePacket = (state: number): Uint8Array => encodePacket(ImprovType.currentState, new Uint8Array([state]));
export const encodeErrorPacket = (error: number): Uint8Array => encodePacket(ImprovType.errorState, new Uint8Array([error]));

// ---- decoding ------------------------------------------------------------------------------------------------

export type ImprovPacket =
  | { readonly kind: 'state'; readonly state: number }
  | { readonly kind: 'error'; readonly error: number }
  | { readonly kind: 'rpc-result'; readonly command: number; readonly strings: readonly string[] }
  | { readonly kind: 'rpc-command'; readonly command: number; readonly payload: Uint8Array }
  | { readonly kind: 'unknown'; readonly type: number; readonly data: Uint8Array };

function decodeStrings(payload: Uint8Array): string[] | null {
  const out: string[] = [];
  let i = 0;
  while (i < payload.length) {
    const n = payload[i++] as number;
    if (i + n > payload.length) return null;
    out.push(new TextDecoder('utf-8').decode(payload.subarray(i, i + n)));
    i += n;
  }
  return out;
}

/** Decodes the `data` of a validated packet. null if the data is malformed. */
export function decodePacketData(type: number, data: Uint8Array): ImprovPacket | null {
  switch (type) {
    case ImprovType.currentState:
      return data.length === 1 ? { kind: 'state', state: data[0] as number } : null;
    case ImprovType.errorState:
      return data.length === 1 ? { kind: 'error', error: data[0] as number } : null;
    case ImprovType.rpcResult:
    case ImprovType.rpcCommand: {
      if (data.length < 2) return null;
      const command = data[0] as number;
      const len = data[1] as number;
      if (data.length !== 2 + len) return null;
      const payload = data.subarray(2);
      if (type === ImprovType.rpcCommand) return { kind: 'rpc-command', command, payload };
      const strings = decodeStrings(payload);
      return strings ? { kind: 'rpc-result', command, strings } : null;
    }
    default:
      return { kind: 'unknown', type, data };
  }
}

/** Streaming parser: feed it raw serial bytes, get packets back. Log text around the packets is ignored. */
export class ImprovParser {
  private buf: Uint8Array = new Uint8Array(0);

  push(chunk: Uint8Array): ImprovPacket[] {
    this.buf = concatBytes([this.buf, chunk]);
    const out: ImprovPacket[] = [];
    for (;;) {
      const start = this.findHeader();
      if (start < 0) {
        // keep a possible partial header at the end
        this.buf = this.buf.subarray(Math.max(0, this.buf.length - (HEADER.length - 1)));
        break;
      }
      if (start > 0) this.buf = this.buf.subarray(start);
      if (this.buf.length < 9) break; // need header + version + type + length
      const version = this.buf[6] as number;
      const type = this.buf[7] as number;
      const len = this.buf[8] as number;
      if (version !== IMPROV_VERSION) {
        this.buf = this.buf.subarray(1);
        continue;
      }
      const total = 9 + len + 1;
      if (this.buf.length < total) break;
      const checksum = this.buf[total - 1] as number;
      if (checksum !== improvChecksum(this.buf.subarray(0, total - 1))) {
        this.buf = this.buf.subarray(1); // false header inside log text: resync
        continue;
      }
      const decoded = decodePacketData(type, this.buf.slice(9, 9 + len));
      if (decoded) out.push(decoded);
      this.buf = this.buf.subarray(total);
    }
    if (this.buf.length > 4096) this.buf = this.buf.subarray(this.buf.length - 512);
    return out;
  }

  reset(): void {
    this.buf = new Uint8Array(0);
  }

  private findHeader(): number {
    outer: for (let i = 0; i + HEADER.length <= this.buf.length; i++) {
      for (let j = 0; j < HEADER.length; j++) if (this.buf[i + j] !== HEADER[j]) continue outer;
      return i;
    }
    return -1;
  }
}

// ---- client --------------------------------------------------------------------------------------------------

export type ImprovFailure =
  | 'not-detected'
  | 'timeout'
  | 'aborted'
  | 'invalid-rpc'
  | 'unknown-rpc'
  | 'unable-to-connect'
  | 'not-authorized'
  | 'bad-hostname'
  | 'unknown';

const ERROR_NAMES: Record<number, ImprovFailure> = {
  [ImprovErrorCode.invalidRpc]: 'invalid-rpc',
  [ImprovErrorCode.unknownRpc]: 'unknown-rpc',
  [ImprovErrorCode.unableToConnect]: 'unable-to-connect',
  [ImprovErrorCode.notAuthorized]: 'not-authorized',
  [ImprovErrorCode.badHostname]: 'bad-hostname',
};

export class ImprovError extends Error {
  override name = 'ImprovError';
  readonly reason: ImprovFailure;
  constructor(reason: ImprovFailure, message?: string) {
    super(message ?? `Improv: ${reason}`);
    this.reason = reason;
  }
}

export interface ImprovDeviceInfo {
  readonly firmwareName: string;
  readonly firmwareVersion: string;
  readonly chipFamily: string;
  readonly deviceName: string;
}

export interface ImprovNetwork {
  readonly ssid: string;
  readonly rssi: number;
  readonly secure: boolean;
}

export interface ImprovProvisionOptions {
  /** Max time from sending the credentials until success (ms). Default 30000. */
  timeoutMs?: number;
  /** Wait this long for the user to authorize on the device (button) when it asks. Default 30000. */
  authorizeTimeoutMs?: number;
  onState?: (state: number) => void;
}

export interface ImprovProvisionResult {
  /** Redirect URL reported by the device (e.g. its web page), if any. */
  readonly url: string | undefined;
}

export class ImprovClient {
  private readonly parser = new ImprovParser();
  private readonly pending: ImprovPacket[] = [];
  /** Last state reported by the device. */
  state: number | undefined;

  constructor(private readonly channel: ByteChannel) {}

  private async next(deadline: number): Promise<ImprovPacket | null> {
    for (;;) {
      const queued = this.pending.shift();
      if (queued) return queued;
      if (this.channel.signal.aborted) throw new ReplAbortedError();
      const left = deadline - Date.now();
      if (left <= 0) return null;
      const chunk = await this.channel.read(left);
      if (this.channel.signal.aborted) throw new ReplAbortedError();
      if (!chunk) continue;
      for (const p of this.parser.push(chunk)) {
        if (p.kind === 'state') this.state = p.state;
        this.pending.push(p);
      }
    }
  }

  /** Waits for a packet matching `pick` (others are dropped, state is still tracked). */
  private async waitFor<T>(timeoutMs: number, pick: (p: ImprovPacket) => T | undefined): Promise<T | null> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const p = await this.next(deadline);
      if (!p) return null;
      const r = pick(p);
      if (r !== undefined) return r;
    }
  }

  /**
   * Asks for the current state. Returns it when the device speaks Improv, null if nothing answered
   * (the board runs something else, or is still booting: the caller may retry).
   */
  async detect(options: { attempts?: number; timeoutMs?: number } = {}): Promise<number | null> {
    const attempts = options.attempts ?? 3;
    for (let i = 0; i < attempts; i++) {
      await this.channel.write(encodeRequestState());
      const s = await this.waitFor(options.timeoutMs ?? 1500, (p) => (p.kind === 'state' ? p.state : undefined));
      if (s !== null) return s;
    }
    return null;
  }

  async getDeviceInfo(timeoutMs = 4000): Promise<ImprovDeviceInfo> {
    await this.channel.write(encodeRequestDeviceInfo());
    const strings = await this.waitFor(timeoutMs, (p) => this.resultFor(p, ImprovCommandId.getDeviceInfo));
    if (!strings) throw new ImprovError('timeout');
    return {
      firmwareName: strings[0] ?? '',
      firmwareVersion: strings[1] ?? '',
      chipFamily: strings[2] ?? '',
      deviceName: strings[3] ?? '',
    };
  }

  /** Networks seen by the device (the list ends with an empty result). */
  async scan(timeoutMs = 20000): Promise<ImprovNetwork[]> {
    await this.channel.write(encodeRequestScan());
    const out: ImprovNetwork[] = [];
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const strings = await this.waitFor(Math.max(1, deadline - Date.now()), (p) => this.resultFor(p, ImprovCommandId.getWifiNetworks));
      if (!strings) throw new ImprovError('timeout');
      if (strings.length === 0) break;
      out.push({ ssid: strings[0] ?? '', rssi: Number(strings[1] ?? 0), secure: (strings[2] ?? '').toUpperCase() === 'YES' });
    }
    return out.sort((a, b) => b.rssi - a.rssi);
  }

  private resultFor(p: ImprovPacket, command: number): readonly string[] | undefined {
    if (p.kind === 'rpc-result' && p.command === command) return p.strings;
    if (p.kind === 'error' && p.error !== ImprovErrorCode.none) {
      throw new ImprovError(ERROR_NAMES[p.error] ?? 'unknown');
    }
    return undefined;
  }

  /** Sends the credentials and waits until the device is provisioned. Throws ImprovError on failure. */
  async provision(ssid: string, password: string, options: ImprovProvisionOptions = {}): Promise<ImprovProvisionResult> {
    const packet = encodeWifiSettings(ssid, password); // validates lengths before touching the line
    if (this.state === ImprovState.awaitingAuthorization) {
      options.onState?.(this.state);
      const ok = await this.waitFor(options.authorizeTimeoutMs ?? 30000, (p) => (p.kind === 'state' && p.state === ImprovState.authorized ? true : undefined));
      if (!ok) throw new ImprovError('not-authorized');
    }
    await this.channel.write(packet);
    const deadline = Date.now() + (options.timeoutMs ?? 30000);
    let provisionedAt: number | undefined;
    for (;;) {
      const limit = provisionedAt !== undefined ? Math.min(deadline, provisionedAt + 3000) : deadline;
      const p = await this.next(limit);
      if (!p) {
        if (provisionedAt !== undefined) return { url: undefined };
        throw new ImprovError('timeout');
      }
      if (p.kind === 'state') {
        options.onState?.(p.state);
        if (p.state === ImprovState.provisioned) provisionedAt = Date.now();
      } else if (p.kind === 'error' && p.error !== ImprovErrorCode.none) {
        throw new ImprovError(ERROR_NAMES[p.error] ?? 'unknown');
      } else if (p.kind === 'rpc-result' && p.command === ImprovCommandId.wifiSettings) {
        const url = (p.strings[0] ?? '').trim();
        return { url: url === '' ? undefined : url };
      }
    }
  }
}

/** Convenience: detect -> (optional info) -> provision. */
export async function improvProvision(
  channel: ByteChannel,
  creds: { ssid: string; password: string },
  options: ImprovProvisionOptions & { detectTimeoutMs?: number } = {},
): Promise<ImprovProvisionResult & { info: ImprovDeviceInfo | undefined }> {
  const client = new ImprovClient(channel);
  const state = await client.detect(options.detectTimeoutMs !== undefined ? { timeoutMs: options.detectTimeoutMs } : {});
  if (state === null) throw new ImprovError('not-detected', 'The board did not answer to Improv');
  if (state === ImprovState.stopped) throw new ImprovError('unknown', 'Improv is stopped on this device');
  const info = await client.getDeviceInfo().catch(() => undefined);
  const result = await client.provision(creds.ssid, creds.password, options);
  return { ...result, info };
}

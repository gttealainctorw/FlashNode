/** Reads what firmware is running on the board (for the Files header, package installs and error hints). */
import { fnSnippet } from './pyLiteral';
import type { RawRepl } from './rawRepl';

export const INFO_FN = 'info';

export const infoCode = (): string =>
  fnSnippet(
    INFO_FN,
    [],
    `import sys,os,gc,json
u=os.uname()
i=sys.implementation
m=getattr(i,'_mpy',0)
print(json.dumps({'impl':i.name,'ver':'.'.join(str(x) for x in i.version[:3]),'machine':u.machine,'release':u.release,'mpy':m&255,'free':gc.mem_free()}))`,
  );

export interface DeviceInfo {
  /** 'micropython' | 'circuitpython' | ... (sys.implementation.name) */
  readonly implementation: string;
  /** e.g. "1.24.1" */
  readonly version: string;
  /** os.uname().machine, e.g. "ESP32S3 module with ESP32S3" */
  readonly machine: string;
  readonly release: string;
  /** .mpy bytecode version (sys.implementation._mpy & 0xFF); undefined when the firmware has none. */
  readonly mpyVersion: number | undefined;
  readonly memFree: number;
  /** Chip family guessed from `machine` ("ESP32-S3"), when recognisable. */
  readonly chip: string | undefined;
}

/** "Generic ESP32S3 module with ESP32S3" -> "ESP32-S3". */
export function chipFromMachine(machine: string): string | undefined {
  const m = /(?:with|module)\s+(ESP32(?:-?(?:S2|S3|C2|C3|C5|C6|H2|P4))?)/i.exec(machine) ?? /\b(ESP32(?:-?(?:S2|S3|C2|C3|C5|C6|H2|P4))?)\b/i.exec(machine);
  if (!m) return undefined;
  const raw = (m[1] ?? '').toUpperCase().replace('ESP32-', 'ESP32');
  return raw === 'ESP32' ? 'ESP32' : raw.replace(/^ESP32/, 'ESP32-');
}

export async function readDeviceInfo(repl: RawRepl): Promise<DeviceInfo> {
  const r = await repl.execJson<{ impl: string; ver: string; machine: string; release: string; mpy: number; free: number }>(infoCode());
  return {
    implementation: r.impl,
    version: r.ver,
    machine: r.machine,
    release: r.release,
    mpyVersion: r.mpy > 0 ? r.mpy : undefined,
    memFree: r.free,
    chip: chipFromMachine(r.machine),
  };
}

/**
 * Offline fixtures for the demo mode (`?demo=esp32s3`): two small "projects" that exercise the whole Project panel
 * without any network request. Nothing here is fetched from anywhere; the firmware image is synthesized (it is
 * valid enough for lib/image to inspect, and the simulated board accepts it).
 */
import type { ReleaseAsset, RepoFile, RepoSnapshot } from '../contracts';
import { chipByName } from '../chips';
import { sha256Hex } from '../hash';
import { makeMerged } from '../testImages';

export type DemoKind = 'mpy' | 'release';
export const DEMO_KINDS: readonly DemoKind[] = ['mpy', 'release'];

const enc = new TextEncoder();

function text(path: string, content: string): RepoFile {
  const bytes = enc.encode(content);
  return { path, size: bytes.length, text: content, load: async () => bytes };
}

const MAIN_PY = `# Estación meteorológica de demostración
import time
import config
from machine import Pin, I2C

led = Pin(config.LED_PIN, Pin.OUT)
buzzer = Pin(config.BUZZER_PIN, Pin.OUT)
i2c = I2C(0, sda=Pin(config.SDA_PIN), scl=Pin(config.SCL_PIN))

print("Conectando a", config.WIFI_SSID)
while True:
    led.value(not led.value())
    time.sleep(1)
`;

const CONFIG_PY = `# Ajustes del proyecto
WIFI_SSID = "TuRed"
WIFI_PASSWORD = "cambia-esto"
MQTT_BROKER = "broker.hivemq.com"
MQTT_PORT = 1883

LED_PIN = 2
BUZZER_PIN = 26
SDA_PIN = 8
SCL_PIN = 9
`;

/** A small MicroPython app: Wi-Fi settings to fill in, a few pins (one of them is wrong on most chips). */
export function demoMicroPython(): RepoSnapshot {
  return {
    source: { type: 'folder', name: 'demo-estacion-micropython' },
    files: [
      text('main.py', MAIN_PY),
      text('boot.py', '# boot.py\nimport gc\ngc.collect()\n'),
      text('config.py', CONFIG_PY),
      text('lib/helpers.py', 'def clamp(x, lo, hi):\n    return max(lo, min(hi, x))\n'),
      text('README.md', '# Estación de demostración\n\nProyecto de ejemplo para FlashNode. Edita config.py con tu Wi-Fi.\n'),
    ],
    readme: '# Estación de demostración\n\nProyecto de ejemplo para FlashNode.',
  };
}

export interface DemoRelease {
  readonly snapshot: RepoSnapshot;
  /** Replaces the network: returns the synthesized bytes of the demo release asset. */
  readonly fetchAsset: (asset: ReleaseAsset) => Promise<Uint8Array>;
}

/** A project whose release carries a ready-to-flash merged image for the given chip. */
export async function demoRelease(chip: string): Promise<DemoRelease> {
  const info = chipByName(chip) ?? chipByName('ESP32-S3')!;
  const slug = info.name.toLowerCase().replace(/-/g, '');
  const name = `blink-demo-${slug}-merged.bin`;
  const data = makeMerged(info.imageChipId ?? 9, info.bootloaderOffset);
  const sha256 = await sha256Hex(data);
  const asset: ReleaseAsset = {
    name,
    size: data.length,
    downloadUrl: `https://github.com/flashnode-demo/blink/releases/download/v1.0.0/${name}`,
    sha256,
  };
  return {
    snapshot: {
      source: { type: 'folder', name: 'demo-firmware-con-release' },
      files: [text('README.md', '# Blink demo\n\nFirmware de demostración con una release lista para grabar.\n')],
      readme: '# Blink demo',
      releases: [{ tag: 'v1.0.0', name: 'v1.0.0', prerelease: false, assets: [asset] }],
    },
    fetchAsset: async (a) => {
      if (a.name !== name) throw new Error('unknown demo asset');
      return data;
    },
  };
}

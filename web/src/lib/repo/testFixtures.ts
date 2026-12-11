/** Fixture builders for repo tests (not shipped: only imported by *.test.ts). */
import type { ReleaseAsset, ReleaseInfo, RepoFile, RepoSnapshot } from '../contracts';

const enc = new TextEncoder();

export function file(path: string, text: string): RepoFile {
  const bytes = enc.encode(text);
  return { path, size: bytes.length, text, load: async () => bytes };
}

export function binFile(path: string, data: Uint8Array): RepoFile {
  return { path, size: data.length, load: async () => data };
}

export function snap(files: RepoFile[], extra: Partial<RepoSnapshot> = {}): RepoSnapshot {
  return { source: { type: 'folder', name: 'fixture' }, files, ...extra };
}

export function asset(name: string, size = 1_500_000, extra: Partial<ReleaseAsset> = {}): ReleaseAsset {
  return { name, size, downloadUrl: `https://github.com/o/r/releases/download/v1.0.0/${encodeURIComponent(name)}`, ...extra };
}

export function release(tag: string, assets: ReleaseAsset[], extra: Partial<ReleaseInfo> = {}): ReleaseInfo {
  return { tag, name: tag, prerelease: false, assets, ...extra };
}

export const PIO_MULTI = `; PlatformIO Project Configuration File
[platformio]
default_envs = esp32-s3
extra_scripts = pre:tools/patch.py

[env]
framework = arduino
monitor_speed = 115200
lib_deps =
    bblanchon/ArduinoJson @ ^7
    adafruit/Adafruit NeoPixel

[env:esp32-s3]
platform = espressif32
board = esp32-s3-devkitc-1
board_build.partitions = huge_app.csv
build_flags = -DCORE_DEBUG_LEVEL=3 ; debug
  -DLED_PIN=48

[env:c3]
platform = espressif32
board = esp32-c3-devkitm-1
extends = env
upload_speed = 460800

[env:classic]
platform = espressif32
board = esp32dev
board_build.mcu = esp32

[env:esp8266]
platform = espressif8266
board = nodemcuv2
`;

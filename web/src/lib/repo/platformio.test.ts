import { describe, expect, it } from 'vitest';
import { chipForPioEnv, parsePlatformio, pickEnv } from './platformio';
import { PIO_MULTI } from './testFixtures';

describe('parsePlatformio', () => {
  const cfg = parsePlatformio(PIO_MULTI);

  it('lists envs, default_envs and resolves [env] + extends', () => {
    expect(cfg.envs.map((e) => e.name)).toEqual(['esp32-s3', 'c3', 'classic', 'esp8266']);
    expect(cfg.defaultEnvs).toEqual(['esp32-s3']);
    const s3 = cfg.envs[0]!;
    expect(s3.board).toBe('esp32-s3-devkitc-1');
    expect(s3.platform).toBe('espressif32');
    expect(s3.framework).toEqual(['arduino']); // inherited from [env]
    expect(s3.boardBuild['partitions']).toBe('huge_app.csv');
    expect(s3.buildFlags).toEqual(['-DCORE_DEBUG_LEVEL=3', '-DLED_PIN=48']);
    expect(s3.libDeps).toEqual(['bblanchon/ArduinoJson @ ^7', 'adafruit/Adafruit NeoPixel']);
    expect(s3.monitorSpeed).toBe('115200');
    const c3 = cfg.envs[1]!;
    expect(c3.uploadSpeed).toBe('460800');
    expect(c3.framework).toEqual(['arduino']);
  });

  it('flags extra_scripts as a security concern', () => {
    expect(cfg.hasExtraScripts).toBe(true);
    expect(cfg.extraScripts).toEqual(['pre:tools/patch.py']);
    const envScripts = parsePlatformio('[env:a]\nplatform=espressif32\nboard=esp32dev\nextra_scripts =\n  pre:a.py\n  post:b.py\n');
    expect(envScripts.hasExtraScripts).toBe(true);
    expect(envScripts.envs[0]!.extraScripts).toEqual(['pre:a.py', 'post:b.py']);
    expect(parsePlatformio('[env:a]\nboard=esp32dev\n').hasExtraScripts).toBe(false);
  });

  it('copes with comments, CRLF, BOM, colons and odd spacing', () => {
    const text = '﻿; comment\r\n# other\r\n[env:a]\r\nboard : esp32dev ; trailing\r\nframework=arduino\r\n\r\n[env:b]\r\nboard=esp32-c6-devkitc-1\r\n';
    const c = parsePlatformio(text);
    expect(c.envs.map((e) => [e.name, e.board])).toEqual([
      ['a', 'esp32dev'],
      ['b', 'esp32-c6-devkitc-1'],
    ]);
  });

  it('survives garbage, empty input and extends loops', () => {
    expect(parsePlatformio('').envs).toEqual([]);
    expect(parsePlatformio('not ini at all\n\x00\x01').envs).toEqual([]);
    const loop = parsePlatformio('[env:a]\nextends = env:b\nboard=x\n[env:b]\nextends = env:a\nplatform=espressif32\n');
    expect(loop.envs).toHaveLength(2);
  });
});

describe('chip inference', () => {
  const cfg = parsePlatformio(PIO_MULTI);
  it('maps boards to chips', () => {
    expect(cfg.envs.map(chipForPioEnv)).toEqual(['ESP32-S3', 'ESP32-C3', 'ESP32', 'ESP8266']);
  });
  it.each([
    ['esp32-s2-saola-1', 'ESP32-S2'],
    ['esp32-c6-devkitc-1', 'ESP32-C6'],
    ['seeed_xiao_esp32s3', 'ESP32-S3'],
    ['m5stack-atoms3', 'ESP32-S3'],
    ['lolin_c3_mini', 'ESP32-C3'],
    ['esp32doit-devkit-v1', 'ESP32'],
    ['nodemcu-32s', 'ESP32'],
    ['esp32-h2-devkitm-1', 'ESP32-H2'],
  ])('board %s -> %s', (board, chip) => {
    const c = parsePlatformio(`[env:x]\nplatform = espressif32\nboard = ${board}\n`);
    expect(chipForPioEnv(c.envs[0]!)).toBe(chip);
  });
  it('board_build.mcu wins over the board name', () => {
    const c = parsePlatformio('[env:x]\nplatform = espressif32\nboard = custom\nboard_build.mcu = esp32s3\n');
    expect(chipForPioEnv(c.envs[0]!)).toBe('ESP32-S3');
  });
  it('picks the env for a chip, falling back to default_envs', () => {
    expect(pickEnv(cfg, 'ESP32-C3')!.name).toBe('c3');
    expect(pickEnv(cfg, 'ESP32-C6')).toBeUndefined();
    expect(pickEnv(cfg)!.name).toBe('esp32-s3');
    expect(pickEnv(parsePlatformio(''))).toBeUndefined();
  });
});

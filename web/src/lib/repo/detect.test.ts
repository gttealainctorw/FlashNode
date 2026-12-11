import { describe, expect, it } from 'vitest';
import { detectProject } from './detect';
import { asset, file, PIO_MULTI, release, snap } from './testFixtures';

const manifest = JSON.stringify({ name: 'x', builds: [{ chipFamily: 'ESP32', parts: [{ path: 'fw.bin', offset: 0 }] }] });

describe('detectProject', () => {
  it('PlatformIO: envs, evidence, extra_scripts warning data, needsCompile', () => {
    const d = detectProject(snap([file('platformio.ini', PIO_MULTI), file('src/main.cpp', '#include <Arduino.h>\nvoid setup(){}\nvoid loop(){}')]));
    expect(d.primary).toBe('platformio');
    expect(d.kinds).toContain('platformio');
    expect(d.platformioEnvs).toEqual(['esp32-s3', 'c3', 'classic', 'esp8266']);
    expect(d.needsCompile).toBe(true);
    expect(d.extraScripts).toEqual(['pre:tools/patch.py']);
    expect(d.evidence.join(' ')).toContain('platformio.ini con entornos: esp32-s3, c3, classic, esp8266');
    expect(d.entryFiles).toContain('platformio.ini');
  });

  it('evidence is available in English', () => {
    const d = detectProject(snap([file('platformio.ini', '[env:a]\nboard=esp32dev\n')]), { lang: 'en' });
    expect(d.evidence[0]).toBe('platformio.ini with environments: a');
  });

  it('platformio.ini in a sub folder is found, deep ones are not', () => {
    expect(detectProject(snap([file('firmware/platformio.ini', '[env:a]\nboard=esp32dev')])).primary).toBe('platformio');
    expect(detectProject(snap([file('a/b/c/d/platformio.ini', '[env:a]\nboard=esp32dev')])).primary).toBe('unknown');
  });

  it('ESP-IDF via CMakeLists, sdkconfig or idf_component_register', () => {
    const top = file('CMakeLists.txt', 'cmake_minimum_required(VERSION 3.16)\ninclude($ENV{IDF_PATH}/tools/cmake/project.cmake)\nproject(blink)');
    expect(detectProject(snap([top, file('main/main.c', 'void app_main(){}')])).primary).toBe('esp-idf');
    const comp = file('main/CMakeLists.txt', 'idf_component_register(SRCS "a.c")');
    expect(detectProject(snap([comp])).kinds).toContain('esp-idf');
    expect(detectProject(snap([file('CMakeLists.txt', 'project(foo)\nadd_executable(foo a.c)')])).primary).toBe('unknown');
    expect(detectProject(snap([file('sdkconfig.defaults', 'CONFIG_X=y'), file('main/CMakeLists.txt', 'x')])).primary).toBe('esp-idf');
  });

  it('Arduino sketch', () => {
    const d = detectProject(snap([file('blink/blink.ino', 'void setup(){}\nvoid loop(){}'), file('blink/config.h', '#define X 1')]));
    expect(d.primary).toBe('arduino');
    expect(d.sketchFiles).toEqual(['blink/blink.ino']);
    expect(d.needsCompile).toBe(true);
  });

  it('MicroPython by imports, boot.py and lib/', () => {
    const a = detectProject(snap([file('main.py', 'import machine\nfrom machine import Pin\n')]));
    expect(a.primary).toBe('micropython');
    expect(a.needsCompile).toBe(false);
    expect(a.pythonRoot).toBe('');
    expect(detectProject(snap([file('boot.py', 'import esp\n'), file('main.py', 'print(1)')])).primary).toBe('micropython');
    expect(detectProject(snap([file('main.py', 'print(1)'), file('lib/x.py', 'x=1')])).primary).toBe('micropython');
    expect(detectProject(snap([file('src/main.py', 'import network')])).pythonRoot).toBe('src');
  });

  it('plain Python scripts are not MicroPython', () => {
    expect(detectProject(snap([file('main.py', 'import os\nprint(os.getcwd())\n')])).primary).toBe('unknown');
  });

  it('CircuitPython by code.py and board imports', () => {
    const d = detectProject(snap([file('code.py', 'import board\nimport digitalio\n'), file('lib/adafruit_x.mpy', '')]));
    expect(d.primary).toBe('circuitpython');
    expect(d.entryFiles).toContain('code.py');
    expect(detectProject(snap([file('main.py', 'import board, neopixel')])).primary).toBe('circuitpython');
  });

  it('ESP Web Tools manifest and flasher_args.json', () => {
    const m = detectProject(snap([file('manifest.json', manifest), file('fw.bin', '')]));
    expect(m.primary).toBe('esp-web-tools-manifest');
    expect(m.manifestPaths).toEqual(['manifest.json']);
    expect(detectProject(snap([file('manifest.json', '{"name":"npm"}')])).primary).toBe('unknown');
    const f = detectProject(snap([file('build/flasher_args.json', JSON.stringify({ flash_files: { '0x1000': 'bootloader/bootloader.bin' } }))]));
    expect(f.primary).toBe('flasher-args');
    expect(f.flasherArgsPaths).toEqual(['build/flasher_args.json']);
    expect(detectProject(snap([file('flasher_args.json', '{"nope":1}')])).primary).toBe('unknown');
  });

  it('release binaries, alone or alongside source', () => {
    const rels = [release('v1.0.0', [asset('fw-esp32.bin'), asset('notes.txt', 3)])];
    const only = detectProject(snap([file('README.md', 'hi')], { releases: rels }));
    expect(only.primary).toBe('release-binaries');
    expect(only.needsCompile).toBe(false);
    const both = detectProject(snap([file('platformio.ini', '[env:a]\nboard=esp32dev')], { releases: rels }));
    expect(both.primary).toBe('platformio');
    expect(both.kinds).toEqual(['platformio', 'release-binaries']);
    expect(detectProject(snap([], { releases: [release('v1', [asset('notes.txt')])] })).primary).toBe('unknown');
  });

  it('a PlatformIO repo with a helper main.py is not MicroPython', () => {
    const d = detectProject(snap([file('platformio.ini', '[env:a]\nboard=esp32dev'), file('main.py', 'print(1)'), file('src/main.cpp', 'x')]));
    expect(d.primary).toBe('platformio');
    expect(d.kinds).not.toContain('micropython');
  });

  it('unknown projects and truncated snapshots say so', () => {
    const d = detectProject(snap([file('notes.txt', 'x')], { truncated: true }));
    expect(d.primary).toBe('unknown');
    expect(d.kinds).toEqual(['unknown']);
    expect(d.evidence.length).toBe(2);
  });
});

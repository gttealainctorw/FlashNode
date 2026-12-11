import { describe, expect, it } from 'vitest';
import { TEST_ORDER, TEST_SUMMARY_KEYS } from '../lib/mpy/boardtest';
import { PROBLEM_KEYS } from '../lib/mpy/problem';
import { mpyEn, mpyEs } from './mpy';

const has = (key: string): boolean => key in mpyEn && key in mpyEs;

describe('mpy translations', () => {
  it('translate every message the board test can produce', () => {
    expect(TEST_SUMMARY_KEYS.filter((k) => !has(k))).toEqual([]);
  });

  it('translate every problem the error mapper can return', () => {
    expect(PROBLEM_KEYS.filter((k) => !has(k))).toEqual([]);
  });

  it('name every test and every status the UI builds keys from', () => {
    const dynamic = [
      ...TEST_ORDER.map((id) => `mpy.test.name.${id}`),
      ...['ok', 'warn', 'fail', 'skip'].map((s) => `mpy.test.status.${s}`),
      ...['pass', 'warn', 'fail'].map((s) => `mpy.test.overall.${s}`),
      ...['closed', 'opening', 'open'].map((s) => `mpy.conn.state.${s}`),
      ...['wrong-password', 'no-ap', 'fail', 'timeout'].map((s) => `mpy.wifi.fail.${s}`),
      ...['strong', 'good', 'weak'].map((s) => `mpy.wifi.signal.${s}`),
      ...['consistent', 'smaller', 'larger', 'unknown', 'no-response'].flatMap((v) => [`mpy.flash.verdict.${v}`, `mpy.flash.verdict_text.${v}`]),
      ...['unknown-manufacturer', 'uncertain-manufacturer', 'unusual-memory-type'].map((f) => `mpy.flash.flag.${f}`),
      ...['starting', 'backup', 'write-pattern', 'check-mirror', 'restore'].map((s) => `mpy.flash.step.${s}`),
      ...['genuine', 'smaller', 'unreliable'].map((v) => `mpy.flash.deep.${v}`),
      ...['backup-unstable', 'readback-mismatch', 'inconsistent-mirrors'].map((r) => `mpy.flash.deep_text.unreliable.${r}`),
      'mpy.flash.deep_text.smaller_atmost',
      'mpy.pkg.spec_http',
    ];
    expect(dynamic.filter((k) => !has(k))).toEqual([]);
  });

  it('keep the same placeholders in Spanish and English', () => {
    const ph = (s: string): string[] => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();
    for (const key of Object.keys(mpyEn) as (keyof typeof mpyEn)[]) expect(ph(mpyEs[key]), key).toEqual(ph(mpyEn[key]));
  });
});

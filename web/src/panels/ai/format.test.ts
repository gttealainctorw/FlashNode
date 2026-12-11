import { describe, expect, it } from 'vitest';
import { AuthError, NetworkError, QuotaError, RateLimitError, RefusalError, SchemaError, SecretLeakError, UnsupportedError } from '../../lib/ai';
import { confidenceLabel, errorView, parseDiff, pct, tail } from './format';

describe('errorView', () => {
  it('maps every typed error to an actionable message', () => {
    expect(errorView(new QuotaError('x'), 'Groq')).toMatchObject({ kind: 'quota', key: 'ai.err.quota', action: 'provider', params: { name: 'Groq' } });
    expect(errorView(new AuthError('x'), 'Groq')).toMatchObject({ kind: 'auth', action: 'settings' });
    expect(errorView(new RefusalError('x'), 'Groq')).toMatchObject({ kind: 'refusal', action: 'retry' });
    expect(errorView(new SchemaError('x', []), 'Groq')).toMatchObject({ kind: 'schema', action: 'retry' });
    expect(errorView(new NetworkError('x'), 'Groq')).toMatchObject({ kind: 'network', action: 'retry' });
    expect(errorView(new SecretLeakError('x'), 'Groq')).toMatchObject({ kind: 'leak', action: 'none' });
    expect(errorView(new UnsupportedError('too big'), 'Groq')).toMatchObject({ kind: 'unsupported' });
  });
  it('gives rate limits a bounded countdown', () => {
    expect(errorView(new RateLimitError('x', 'groq', 12), 'G')).toMatchObject({ kind: 'rate_limit', retryAfterSec: 12, params: { s: 12 } });
    expect(errorView(new RateLimitError('x', 'groq'), 'G').retryAfterSec).toBe(20);
    expect(errorView(new RateLimitError('x', 'groq', 99999), 'G').retryAfterSec).toBe(600);
  });
  it('never shows a key inside an unknown error', () => {
    const v = errorView(new Error('boom ' + ['sk-ant-', 'api03-', 'ABCDEFGHIJKLMNOPQRSTUVWX'].join('')), 'X');
    expect(v.kind).toBe('other');
    expect(JSON.stringify(v)).not.toContain('ABCDEFGHIJKLMNOPQRSTUVWX');
  });
});

describe('parseDiff', () => {
  it('splits a unified diff into typed rows and counts changes', () => {
    const d = parseDiff('--- a/f.py\n+++ b/f.py\n@@ -1,3 +1,3 @@\n a\n-b\n+B\n c');
    expect(d.rows.map((r) => r.kind)).toEqual(['file', 'file', 'hunk', 'ctx', 'del', 'add', 'ctx']);
    expect(d.rows[4]).toEqual({ kind: 'del', text: 'b' });
    expect([d.added, d.removed]).toEqual([1, 1]);
  });
  it('keeps text exactly (nothing is interpreted as markup)', () => {
    expect(parseDiff('+<img src=x onerror=alert(1)>').rows[0]).toEqual({ kind: 'add', text: '<img src=x onerror=alert(1)>' });
  });
});

describe('small helpers', () => {
  it('confidence labels and percentages', () => {
    expect([0.9, 0.5, 0.1].map(confidenceLabel)).toEqual(['high', 'medium', 'low']);
    expect([pct(0.856), pct(2), pct(-1)]).toEqual([86, 100, 0]);
  });
  it('tail keeps the end of a long buffer', () => {
    expect(tail('abc', 10)).toBe('abc');
    expect(tail('x'.repeat(20) + 'END', 5)).toBe('…xxEND');
  });
});

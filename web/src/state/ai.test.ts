import { describe, expect, it } from 'vitest';
import { createFakeProvider } from '../lib/ai';
import { ai, getGithubToken } from './ai.svelte';

describe('AI state', () => {
  it('is not ready until a provider is chosen and its privacy notice accepted', () => {
    expect(ai.configured).toBe(false);
    ai.setProvider('free');
    expect(ai.configured).toBe(true); // the keyless endpoint needs no key
    expect(ai.ready).toBe(false);
    ai.acknowledge('free');
    expect(ai.ready).toBe(true);
    expect(ai.name.length).toBeGreaterThan(0);
  });

  it('the AI-off switch wins over everything', async () => {
    ai.setOff(true);
    expect(ai.ready).toBe(false);
    expect(await ai.createContext()).toBeUndefined();
    ai.setOff(false);
    expect(ai.ready).toBe(true);
  });

  it('needs a key for providers that require one, and keeps it masked', async () => {
    ai.setProvider('groq');
    ai.acknowledge('groq');
    expect(ai.configured).toBe(false);
    expect(await ai.createContext()).toBeUndefined();
    await ai.saveKey('groq', '  gsk_DUMMY_test_key_1234567890  ', false);
    expect(ai.hasKey('groq')).toBe(true);
    expect(ai.maskedKey('groq')).toBe('gsk_…7890');
    expect(ai.maskedKey('groq')).not.toContain('DUMMY');
    expect(ai.isRemembered('groq')).toBe(false);
    expect(await ai.getKey('groq')).toBe('gsk_DUMMY_test_key_1234567890');
    expect(ai.ready).toBe(true);
    await ai.forgetKey('groq');
    expect(ai.hasKey('groq')).toBe(false);
    expect(ai.ready).toBe(false);
  });

  it('refuses to remember when the browser has no encrypted storage (node)', async () => {
    await expect(ai.saveKey('groq', 'gsk_DUMMY_x_1234567890', true)).rejects.toThrow();
  });

  it('exposes the GitHub token for the repository client', async () => {
    expect(await getGithubToken()).toBeUndefined();
    await ai.saveKey('github', 'github_pat_DUMMY123456', false);
    expect(await getGithubToken()).toBe('github_pat_DUMMY123456');
    await ai.forgetAllKeys();
    expect(await getGithubToken()).toBeUndefined();
  });

  it('builds a task context bound to a test sender, with secrets redacted before sending', async () => {
    const fake = createFakeProvider(['ok']);
    ai.useTestSender(fake.send, 'free');
    const ctx = await ai.createContext({ secrets: [{ name: 'WIFI_PASSWORD', value: 'my-wifi-pass-99' }] });
    expect(ctx).toBeDefined();
    await ctx!.chat({ messages: [{ role: 'user', content: 'pw=my-wifi-pass-99' }] });
    expect(JSON.stringify(fake.calls)).not.toContain('my-wifi-pass-99');
    ai.useTestSender(undefined);
  });
});

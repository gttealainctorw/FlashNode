import { describe, expect, it } from 'vitest';
import { GITHUB_SLOT, KeyStore, KeyStoreError, MemoryKeyStorage, maskKey } from './keystore';

const KEY = ['sk-ant-', 'api03-', 'SUPER-SECRET-VALUE-1234567890'].join(''); // fake, assembled so scanners do not flag it

describe('KeyStore', () => {
  it('is memory-only by default: nothing is persisted', async () => {
    const storage = new MemoryKeyStorage();
    const ks = new KeyStore(storage);
    await ks.set('anthropic', KEY);
    expect(await ks.get('anthropic')).toBe(KEY);
    expect(await storage.listCiphers()).toEqual([]);
    expect(await storage.getCryptoKey()).toBeUndefined();
    // a new store over the same storage (page reload) does not see it
    expect(await new KeyStore(storage).get('anthropic')).toBeUndefined();
  });

  it('works without any storage backend (memory only) and refuses to remember', async () => {
    const ks = new KeyStore(undefined);
    expect(ks.canRemember).toBe(false);
    await ks.set('groq', 'gsk_abc');
    expect(await ks.get('groq')).toBe('gsk_abc');
    await expect(ks.set('groq', 'x', { remember: true })).rejects.toBeInstanceOf(KeyStoreError);
  });

  it('remembers: encrypts with a non-extractable AES-GCM key, ciphertext does not contain the key', async () => {
    const storage = new MemoryKeyStorage();
    const ks = new KeyStore(storage);
    await ks.set('anthropic', KEY, { remember: true });
    const ck = await storage.getCryptoKey();
    expect(ck).toBeDefined();
    expect(ck!.extractable).toBe(false);
    expect(ck!.algorithm).toMatchObject({ name: 'AES-GCM', length: 256 });
    await expect(crypto.subtle.exportKey('raw', ck!)).rejects.toThrow();
    const cipher = (await storage.getCipher('anthropic'))!;
    expect(cipher.iv.byteLength).toBe(12);
    const asText = new TextDecoder().decode(cipher.data);
    expect(asText).not.toContain('SUPER-SECRET');
    expect(cipher.data.byteLength).toBeGreaterThan(KEY.length); // + 16 byte tag

    // fresh store (reload) can decrypt it
    const reloaded = new KeyStore(storage);
    expect(reloaded.has('anthropic')).toBe(false);
    expect(await reloaded.get('anthropic')).toBe(KEY);
    expect(reloaded.has('anthropic')).toBe(true);
    expect(await reloaded.isRemembered('anthropic')).toBe(true);
  });

  it('uses a fresh IV every time', async () => {
    const storage = new MemoryKeyStorage();
    const ks = new KeyStore(storage);
    await ks.set('groq', 'same-value-123', { remember: true });
    const a = (await storage.getCipher('groq'))!;
    await ks.set('groq', 'same-value-123', { remember: true });
    const b = (await storage.getCipher('groq'))!;
    expect([...a.iv]).not.toEqual([...b.iv]);
    expect([...a.data]).not.toEqual([...b.data]);
  });

  it('keeps slots separate and binds ciphertext to its slot (AAD)', async () => {
    const storage = new MemoryKeyStorage();
    const ks = new KeyStore(storage);
    await ks.set('groq', 'groq-key-value', { remember: true });
    await ks.set(GITHUB_SLOT, 'ghp_token_value_1234', { remember: true });
    expect((await storage.listCiphers()).sort()).toEqual(['github', 'groq']);
    // copy the groq ciphertext into the github slot: must not decrypt
    await storage.putCipher('github', (await storage.getCipher('groq'))!);
    expect(await new KeyStore(storage).get('github')).toBeUndefined();
    expect(await storage.getCipher('github')).toBeUndefined(); // dropped
    expect(await new KeyStore(storage).get('groq')).toBe('groq-key-value');
  });

  it('treats tampered ciphertext as absent', async () => {
    const storage = new MemoryKeyStorage();
    const ks = new KeyStore(storage);
    await ks.set('mistral', 'mistral-key-value', { remember: true });
    const c = (await storage.getCipher('mistral'))!;
    const data = new Uint8Array(c.data);
    data[0] = data[0]! ^ 0xff;
    await storage.putCipher('mistral', { iv: c.iv, data });
    expect(await new KeyStore(storage).get('mistral')).toBeUndefined();
  });

  it('forget removes memory and device copy; forgetAll removes the CryptoKey too', async () => {
    const storage = new MemoryKeyStorage();
    const ks = new KeyStore(storage);
    await ks.set('groq', 'groq-key-value', { remember: true });
    await ks.set('mistral', 'mistral-key-value', { remember: true });
    await ks.forget('groq');
    expect(await ks.get('groq')).toBeUndefined();
    expect(await storage.listCiphers()).toEqual(['mistral']);
    await ks.forgetAll();
    expect(await ks.get('mistral')).toBeUndefined();
    expect(await storage.listCiphers()).toEqual([]);
    expect(await storage.getCryptoKey()).toBeUndefined();
  });

  it('can remember a key that was entered first without remembering', async () => {
    const storage = new MemoryKeyStorage();
    const ks = new KeyStore(storage);
    await ks.set('deepseek', 'sk-deepseek-value');
    expect(await ks.isRemembered('deepseek')).toBe(false);
    await ks.remember('deepseek');
    expect(await ks.isRemembered('deepseek')).toBe(true);
    await expect(ks.remember('groq')).rejects.toBeInstanceOf(KeyStoreError);
  });

  it('rejects empty keys, trims whitespace and never logs', async () => {
    const logs: unknown[][] = [];
    const orig = { log: console.log, warn: console.warn, error: console.error };
    console.log = (...a: unknown[]) => logs.push(a);
    console.warn = (...a: unknown[]) => logs.push(a);
    console.error = (...a: unknown[]) => logs.push(a);
    try {
      const ks = new KeyStore(new MemoryKeyStorage());
      await expect(ks.set('groq', '   ')).rejects.toBeInstanceOf(KeyStoreError);
      await ks.set('groq', '  padded-key-value  ', { remember: true });
      expect(await ks.get('groq')).toBe('padded-key-value');
      await ks.forgetAll();
    } finally {
      Object.assign(console, orig);
    }
    expect(JSON.stringify(logs)).not.toContain('padded-key-value');
    expect(logs).toEqual([]);
  });

  it('maskKey hides the middle', () => {
    expect(maskKey(KEY)).toBe('sk-a…7890');
    expect(maskKey('short')).toBe('••••');
    expect(maskKey(KEY)).not.toContain('SECRET');
  });
});

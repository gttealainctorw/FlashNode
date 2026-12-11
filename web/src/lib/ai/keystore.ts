/**
 * API-key storage.
 *  - Default: memory only (gone when the tab closes).
 *  - "Remember on this device": the key is encrypted with AES-GCM using a NON-extractable CryptoKey kept in IndexedDB.
 *    The CryptoKey and the ciphertext live in separate object stores, so a copy of the ciphertext alone is useless,
 *    and the CryptoKey cannot be exported (JavaScript can only use it, not read it).
 *  - One slot per provider plus a `github` slot for the GitHub API client (lib/repo).
 * Nothing here logs, and nothing is written to localStorage/sessionStorage. Honest limit: code running on this origin
 * (an XSS) could still call `get()`; that is why the CSP is strict and the key is only ever sent to its provider.
 */
import type { ProviderId } from './types';

export type KeySlot = ProviderId | 'github';
export const GITHUB_SLOT = 'github' as const;

export interface Cipher {
  readonly iv: Uint8Array;
  readonly data: Uint8Array;
}

/** Persistent backend. IndexedDB in the browser, a Map in tests. */
export interface KeyStorage {
  getCryptoKey(): Promise<CryptoKey | undefined>;
  putCryptoKey(key: CryptoKey): Promise<void>;
  getCipher(slot: string): Promise<Cipher | undefined>;
  putCipher(slot: string, cipher: Cipher): Promise<void>;
  deleteCipher(slot: string): Promise<void>;
  listCiphers(): Promise<string[]>;
  /** Removes the CryptoKey and every ciphertext. */
  clearAll(): Promise<void>;
}

export class MemoryKeyStorage implements KeyStorage {
  private key: CryptoKey | undefined;
  private readonly ciphers = new Map<string, Cipher>();
  getCryptoKey(): Promise<CryptoKey | undefined> {
    return Promise.resolve(this.key);
  }
  putCryptoKey(key: CryptoKey): Promise<void> {
    this.key = key;
    return Promise.resolve();
  }
  getCipher(slot: string): Promise<Cipher | undefined> {
    return Promise.resolve(this.ciphers.get(slot));
  }
  putCipher(slot: string, cipher: Cipher): Promise<void> {
    this.ciphers.set(slot, cipher);
    return Promise.resolve();
  }
  deleteCipher(slot: string): Promise<void> {
    this.ciphers.delete(slot);
    return Promise.resolve();
  }
  listCiphers(): Promise<string[]> {
    return Promise.resolve([...this.ciphers.keys()]);
  }
  clearAll(): Promise<void> {
    this.key = undefined;
    this.ciphers.clear();
    return Promise.resolve();
  }
  /** Test helper: what an attacker with a copy of the stored bytes would see. */
  snapshotCiphers(): Map<string, Cipher> {
    return new Map(this.ciphers);
  }
}

const DB_NAME = 'flashnode-ai-keys';
const STORE_KEY = 'crypto-key';
const STORE_CIPHER = 'ciphertext';
const KEY_ID = 'aes-gcm-v1';

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('IndexedDB request failed'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export class IndexedDbKeyStorage implements KeyStorage {
  private dbPromise: Promise<IDBDatabase> | undefined;
  constructor(private readonly factory: IDBFactory = globalThis.indexedDB) {}

  private db(): Promise<IDBDatabase> {
    this.dbPromise ??= new Promise((resolve, reject) => {
      const open = this.factory.open(DB_NAME, 1);
      open.onupgradeneeded = () => {
        const db = open.result;
        if (!db.objectStoreNames.contains(STORE_KEY)) db.createObjectStore(STORE_KEY);
        if (!db.objectStoreNames.contains(STORE_CIPHER)) db.createObjectStore(STORE_CIPHER);
      };
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error ?? new Error('Could not open IndexedDB'));
    });
    return this.dbPromise;
  }

  async getCryptoKey(): Promise<CryptoKey | undefined> {
    const db = await this.db();
    const v = (await req(db.transaction(STORE_KEY, 'readonly').objectStore(STORE_KEY).get(KEY_ID))) as CryptoKey | undefined;
    return v;
  }
  async putCryptoKey(key: CryptoKey): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(STORE_KEY, 'readwrite');
    tx.objectStore(STORE_KEY).put(key, KEY_ID);
    await txDone(tx);
  }
  async getCipher(slot: string): Promise<Cipher | undefined> {
    const db = await this.db();
    return (await req(db.transaction(STORE_CIPHER, 'readonly').objectStore(STORE_CIPHER).get(slot))) as Cipher | undefined;
  }
  async putCipher(slot: string, cipher: Cipher): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(STORE_CIPHER, 'readwrite');
    tx.objectStore(STORE_CIPHER).put(cipher, slot);
    await txDone(tx);
  }
  async deleteCipher(slot: string): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(STORE_CIPHER, 'readwrite');
    tx.objectStore(STORE_CIPHER).delete(slot);
    await txDone(tx);
  }
  async listCiphers(): Promise<string[]> {
    const db = await this.db();
    return (await req(db.transaction(STORE_CIPHER, 'readonly').objectStore(STORE_CIPHER).getAllKeys())).map(String);
  }
  async clearAll(): Promise<void> {
    const db = await this.db();
    const tx = db.transaction([STORE_KEY, STORE_CIPHER], 'readwrite');
    tx.objectStore(STORE_KEY).clear();
    tx.objectStore(STORE_CIPHER).clear();
    await txDone(tx);
  }
}

export class KeyStoreError extends Error {
  override name = 'KeyStoreError';
}

const enc = new TextEncoder();
const dec = new TextDecoder();

export class KeyStore {
  private readonly memory = new Map<string, string>();
  private cryptoKey: CryptoKey | undefined;

  /**
   * @param storage persistent backend; omit for memory-only (then `remember` is refused).
   * @param subtle  WebCrypto SubtleCrypto (defaults to the global one).
   */
  constructor(
    private readonly storage?: KeyStorage,
    private readonly cryptoImpl: Crypto = globalThis.crypto,
  ) {}

  /** True when "remember on this device" is possible (a persistent backend exists). */
  get canRemember(): boolean {
    return !!this.storage && !!this.cryptoImpl?.subtle;
  }

  /** Stores the key in memory; with `remember` it is also encrypted and persisted. */
  async set(slot: KeySlot, secret: string, opts: { remember?: boolean } = {}): Promise<void> {
    const value = secret.trim();
    if (!value) throw new KeyStoreError('The key is empty.');
    if (opts.remember) {
      if (!this.canRemember) throw new KeyStoreError('This browser cannot keep the key on this device.');
      await this.persist(slot, value);
    }
    this.memory.set(slot, value);
  }

  /** Returns the key (memory first; otherwise decrypts the remembered one and caches it in memory). */
  async get(slot: KeySlot): Promise<string | undefined> {
    const inMemory = this.memory.get(slot);
    if (inMemory !== undefined) return inMemory;
    if (!this.canRemember) return undefined;
    const cipher = await this.storage!.getCipher(slot);
    if (!cipher) return undefined;
    const key = await this.storage!.getCryptoKey();
    if (!key) return undefined;
    try {
      const plain = await this.cryptoImpl.subtle.decrypt({ name: 'AES-GCM', iv: toBuf(cipher.iv), additionalData: toBuf(enc.encode(aad(slot))) }, key, toBuf(cipher.data));
      const value = dec.decode(plain);
      this.memory.set(slot, value);
      return value;
    } catch {
      // Tampered or foreign ciphertext: treat as absent and drop it.
      await this.storage!.deleteCipher(slot).catch(() => undefined);
      return undefined;
    }
  }

  has(slot: KeySlot): boolean {
    return this.memory.has(slot);
  }

  /** Whether an encrypted copy of this slot is stored on the device. */
  async isRemembered(slot: KeySlot): Promise<boolean> {
    if (!this.storage) return false;
    return (await this.storage.getCipher(slot)) !== undefined;
  }

  async rememberedSlots(): Promise<string[]> {
    return this.storage ? this.storage.listCiphers() : [];
  }

  /** Persists a key that is already in memory (the "remember" checkbox toggled after entering it). */
  async remember(slot: KeySlot): Promise<void> {
    const value = this.memory.get(slot);
    if (value === undefined) throw new KeyStoreError('There is no key to remember.');
    if (!this.canRemember) throw new KeyStoreError('This browser cannot keep the key on this device.');
    await this.persist(slot, value);
  }

  /** Removes the key from memory AND from the device. */
  async forget(slot: KeySlot): Promise<void> {
    this.memory.delete(slot);
    if (this.storage) await this.storage.deleteCipher(slot);
  }

  /** Removes every key, the encryption key and the stored ciphertexts. */
  async forgetAll(): Promise<void> {
    this.memory.clear();
    this.cryptoKey = undefined;
    if (this.storage) await this.storage.clearAll();
  }

  private async persist(slot: string, value: string): Promise<void> {
    const key = await this.ensureCryptoKey();
    const iv = this.cryptoImpl.getRandomValues(new Uint8Array(12));
    const data = new Uint8Array(await this.cryptoImpl.subtle.encrypt({ name: 'AES-GCM', iv: toBuf(iv), additionalData: toBuf(enc.encode(aad(slot))) }, key, toBuf(enc.encode(value))));
    await this.storage!.putCipher(slot, { iv, data });
  }

  private async ensureCryptoKey(): Promise<CryptoKey> {
    if (this.cryptoKey) return this.cryptoKey;
    let key = await this.storage!.getCryptoKey();
    if (!key) {
      // extractable: false -> the raw key material can never be read back by JavaScript.
      key = await this.cryptoImpl.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      await this.storage!.putCryptoKey(key);
    }
    this.cryptoKey = key;
    return key;
  }
}

/** The slot name is authenticated data: a ciphertext copied into another slot will not decrypt. */
function aad(slot: string): string {
  return `flashnode-ai-key:${slot}`;
}

function toBuf(u: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(u.byteLength);
  copy.set(u);
  return copy.buffer;
}

/** `sk-ant-…wxyz`: safe to show in the UI, never the full key. */
export function maskKey(key: string): string {
  if (key.length <= 8) return '••••';
  return `${key.slice(0, 4)}…${key.slice(-4)}`;
}

let shared: KeyStore | undefined;

/** App-wide key store: IndexedDB-backed when available, memory-only otherwise. */
export function getKeyStore(): KeyStore {
  if (!shared) {
    const hasIdb = typeof indexedDB !== 'undefined' && typeof crypto !== 'undefined' && !!crypto.subtle;
    shared = new KeyStore(hasIdb ? new IndexedDbKeyStorage() : undefined);
  }
  return shared;
}

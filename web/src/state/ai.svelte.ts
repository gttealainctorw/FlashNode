/**
 * AI settings state (owner: agent D2). Reactive facade over `lib/ai`: the chosen provider/model/effort, the AI-off
 * switch, the per-provider privacy acknowledgement and the key store.
 *
 * What is persisted in localStorage: preferences and the acknowledgement flags only. API keys and the GitHub token
 * live in memory; only when the user ticks "remember on this device" an AES-GCM encrypted copy is kept in IndexedDB
 * (see `lib/ai/keystore.ts`). Nothing secret ever touches localStorage.
 */
import { bindChat, createTaskContext, getKeyStore, getProvider, isProviderId, maskKey, GITHUB_SLOT } from '../lib/ai';
import type { ChatFn, Effort, KeySlot, KeyStore, ProviderId, ProviderInfo, SecretInput, TaskContext } from '../lib/ai';
import { i18n, t } from './i18n.svelte';

const PREFS_KEY = 'flashnode.ai.prefs';
const ACK_KEY = 'flashnode.ai.ack';

export const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

interface Prefs {
  provider?: ProviderId;
  models: Partial<Record<ProviderId, string>>;
  baseUrls: Partial<Record<ProviderId, string>>;
  effort: Effort;
  off: boolean;
}

function readJson<T>(key: string): T | undefined {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : undefined;
  } catch {
    return undefined;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable: the choice just lasts until the tab closes */
  }
}

function loadPrefs(): Prefs {
  const saved = readJson<Partial<Prefs>>(PREFS_KEY) ?? {};
  const provider = typeof saved.provider === 'string' && isProviderId(saved.provider) ? saved.provider : undefined;
  const effort = EFFORTS.includes(saved.effort as Effort) ? (saved.effort as Effort) : 'medium';
  return { provider, models: { ...(saved.models ?? {}) }, baseUrls: { ...(saved.baseUrls ?? {}) }, effort, off: saved.off === true };
}

function loadAcks(): Partial<Record<ProviderId, boolean>> {
  const saved = readJson<Record<string, unknown>>(ACK_KEY) ?? {};
  const out: Partial<Record<ProviderId, boolean>> = {};
  for (const [k, v] of Object.entries(saved)) if (isProviderId(k) && v === true) out[k] = true;
  return out;
}

const initial = loadPrefs();
let provider = $state<ProviderId | undefined>(initial.provider);
let models = $state<Partial<Record<ProviderId, string>>>(initial.models);
let baseUrls = $state<Partial<Record<ProviderId, string>>>(initial.baseUrls);
let effort = $state<Effort>(initial.effort);
let off = $state<boolean>(initial.off);
let acks = $state<Partial<Record<ProviderId, boolean>>>(loadAcks());
/** slot -> masked key (`sk-a…wxyz`), present only while the key is in memory. */
let masked = $state<Partial<Record<KeySlot, string>>>({});
/** slots whose encrypted copy is stored on this device. */
let remembered = $state<Partial<Record<KeySlot, boolean>>>({});
let loaded = $state(false);

let store: KeyStore | undefined;
let testSender: ChatFn | undefined;
let loading: Promise<void> | undefined;

function keys(): KeyStore {
  store ??= getKeyStore();
  return store;
}

function savePrefs(): void {
  writeJson(PREFS_KEY, { provider, models, baseUrls, effort, off } satisfies Prefs);
}

async function refreshSlot(slot: KeySlot): Promise<void> {
  const k = await keys().get(slot);
  masked = { ...masked, [slot]: k ? maskKey(k) : undefined };
  remembered = { ...remembered, [slot]: await keys().isRemembered(slot) };
}

export const ai = {
  /** Selected provider (undefined until the user picks one). */
  get provider(): ProviderId | undefined {
    return provider;
  },
  get info(): ProviderInfo | undefined {
    return provider ? getProvider(provider) : undefined;
  },
  /** Display name of the selected provider in the UI language (the keyless endpoint is shown as an action). */
  get name(): string {
    const p = provider ? getProvider(provider) : undefined;
    return !p ? '' : p.id === 'free' ? t('ai.card.free_name') : p.name;
  },
  get effort(): Effort {
    return effort;
  },
  /** The user switched the AI off: nothing is ever sent anywhere. */
  get off(): boolean {
    return off;
  },
  /** True once the remembered keys were read from the device. */
  get loaded(): boolean {
    return loaded;
  },
  get canRemember(): boolean {
    return keys().canRemember;
  },

  setProvider(id: ProviderId): void {
    provider = id;
    savePrefs();
  },
  /** Model override for a provider ('' = the provider default). */
  modelFor(id: ProviderId): string {
    return models[id] ?? '';
  },
  setModel(id: ProviderId, model: string): void {
    const m = model.trim();
    models = { ...models, [id]: m || undefined };
    savePrefs();
  },
  baseUrlFor(id: ProviderId): string {
    return baseUrls[id] ?? '';
  },
  setBaseUrl(id: ProviderId, url: string): void {
    baseUrls = { ...baseUrls, [id]: url.trim() || undefined };
    savePrefs();
  },
  setEffort(next: Effort): void {
    effort = next;
    savePrefs();
  },
  setOff(next: boolean): void {
    off = next;
    savePrefs();
  },

  /** The privacy notice of this provider was read and accepted (the flag only, never keys). */
  isAcknowledged(id: ProviderId): boolean {
    return acks[id] === true;
  },
  acknowledge(id: ProviderId): void {
    acks = { ...acks, [id]: true };
    writeJson(ACK_KEY, acks);
  },
  revokeAcknowledgement(id: ProviderId): void {
    const { [id]: _gone, ...rest } = acks;
    acks = rest;
    writeJson(ACK_KEY, acks);
  },

  /** Masked key of a slot while it is in memory. */
  maskedKey(slot: KeySlot): string | undefined {
    return masked[slot];
  },
  hasKey(slot: KeySlot): boolean {
    return masked[slot] !== undefined;
  },
  isRemembered(slot: KeySlot): boolean {
    return remembered[slot] === true;
  },

  /** Loads the keys remembered on this device (decrypts them into memory). Safe to call many times. */
  load(): Promise<void> {
    loading ??= (async () => {
      try {
        const slots = (await keys().rememberedSlots()) as KeySlot[];
        for (const s of slots) await refreshSlot(s);
      } catch {
        /* IndexedDB blocked (private mode): memory-only is fine */
      } finally {
        loaded = true;
      }
    })();
    return loading;
  },
  async saveKey(slot: KeySlot, secret: string, remember: boolean): Promise<void> {
    await keys().set(slot, secret, { remember });
    await refreshSlot(slot);
  },
  async rememberKey(slot: KeySlot): Promise<void> {
    await keys().remember(slot);
    await refreshSlot(slot);
  },
  async forgetKey(slot: KeySlot): Promise<void> {
    await keys().forget(slot);
    await refreshSlot(slot);
  },
  async forgetAllKeys(): Promise<void> {
    await keys().forgetAll();
    masked = {};
    remembered = {};
  },
  /** The raw key of a slot (used to call the provider; never rendered). */
  getKey(slot: KeySlot): Promise<string | undefined> {
    return keys().get(slot);
  },

  /** Provider chosen, not switched off, key present when one is needed. */
  get configured(): boolean {
    if (off || !provider) return false;
    const info = getProvider(provider);
    return !info.requiresKey || masked[provider] !== undefined;
  },
  /** Configured AND the privacy notice was accepted: the assistant may send data. */
  get ready(): boolean {
    return this.configured && provider !== undefined && acks[provider] === true;
  },
  get supportsVision(): boolean {
    return provider ? getProvider(provider).supportsVision : false;
  },

  /**
   * Builds the context the tasks run in (provider, model and key bound; secrets redacted before sending).
   * Returns undefined when the AI is off or not configured.
   */
  async createContext(opts: { signal?: AbortSignal; onToken?: (delta: string) => void; secrets?: readonly SecretInput[] } = {}): Promise<TaskContext | undefined> {
    if (off || !provider) return undefined;
    const info = getProvider(provider);
    let send: ChatFn;
    if (testSender) {
      send = testSender;
    } else {
      const apiKey = info.requiresKey ? await keys().get(provider) : undefined;
      if (info.requiresKey && !apiKey) return undefined;
      const model = models[provider]?.trim() || undefined;
      send = bindChat({
        provider,
        model,
        apiKey,
        baseUrl: info.baseUrlEditable ? baseUrls[provider] || undefined : undefined,
        effort: info.protocol === 'anthropic' ? effort : undefined,
      });
    }
    return createTaskContext({
      send,
      lang: i18n.lang,
      signal: opts.signal,
      onToken: opts.onToken,
      secrets: opts.secrets,
      supportsVision: info.supportsVision,
      effort: info.protocol === 'anthropic' ? effort : undefined,
    });
  },

  /** Development and tests only: route every request to a fake provider (no network). Pass undefined to undo. */
  useTestSender(send: ChatFn | undefined, asProvider?: ProviderId): void {
    testSender = send;
    if (send && asProvider) {
      provider = asProvider;
      off = false;
      acks = { ...acks, [asProvider]: true };
      masked = { ...masked, [asProvider]: '••••' };
    }
  },
};

/** GitHub token for the repository API client (agent D1). Undefined when the user did not enter one. */
export function getGithubToken(): Promise<string | undefined> {
  return ai.getKey(GITHUB_SLOT);
}

/**
 * Provider catalog (spec 4.3). Order = order suggested to the user: Z.ai GLM-4.7-Flash first (recommended),
 * "Probar sin clave" (our /api/ai/free) next to it, then the other free tiers, paid ones, and local models.
 *
 * Facts come from the planner's measurements of 2026-12-10 (CORS) and from the vendor docs listed in `sources`.
 * Anything not confirmed is marked `verified: false` / `// VERIFY:` and every model id is editable by the user.
 * `needsCard: undefined` means "unknown": never guess it in the UI.
 */
import type { Bilingual, Effort, ProviderId } from './types';

export type Cors = 'direct' | 'relay' | 'local';
export type Protocol = 'openai' | 'anthropic' | 'free';
export type JsonMode = 'json_schema' | 'json_object' | 'none';
export type PriceKind = 'free' | 'free-quota' | 'paid' | 'local';

export interface ModelInfo {
  readonly id: string;
  readonly label: string;
  readonly vision?: boolean;
  /** True when the id appears in the vendor's official docs/catalog fetched on 2026-12-10. */
  readonly verified: boolean;
  readonly free?: boolean;
  readonly note?: Bilingual;
}

export interface ProviderInfo {
  readonly id: ProviderId;
  readonly name: string;
  readonly recommended?: boolean;
  readonly group: 'cloud' | 'local' | 'free-endpoint';
  /** Company and country: where the prompts end up. */
  readonly company: string;
  readonly country: Bilingual;
  readonly price: { readonly kind: PriceKind; readonly note: Bilingual };
  /** `undefined` = unknown (never guess). */
  readonly needsCard?: boolean;
  readonly needsIdVerification?: boolean;
  readonly requiresKey: boolean;
  /** Where the user creates the key. */
  readonly keyUrl?: string;
  readonly docsUrl: string;
  /** Base URL (chat endpoint = base + `/chat/completions` for protocol 'openai'). */
  readonly baseUrl: string;
  /** Only local providers allow a user-edited base URL, and only to localhost. */
  readonly baseUrlEditable: boolean;
  readonly protocol: Protocol;
  readonly cors: Cors;
  readonly models: readonly ModelInfo[];
  readonly defaultModel: string;
  /** Model used automatically when an image is attached and the default model has no vision. */
  readonly visionModel?: string;
  readonly supportsVision: boolean;
  readonly supportsStreaming: boolean;
  readonly jsonMode: JsonMode;
  /** Privacy notice shown before the user sends anything. */
  readonly privacy: Bilingual;
  readonly notes?: Bilingual;
  /** Placeholder shown in the key field (never a real key). */
  readonly keyHint?: string;
  readonly defaultEffort?: Effort;
  /** Sends `stream_options.include_usage` when streaming (only providers known to accept it). */
  readonly streamUsage?: boolean;
  /** Where the facts above came from. */
  readonly sources: readonly string[];
}

const T = (es: string, en: string): Bilingual => ({ es, en });

export const PROVIDERS: readonly ProviderInfo[] = [
  {
    id: 'zai',
    name: 'Z.ai GLM-4.7-Flash',
    recommended: true,
    group: 'cloud',
    company: 'Z.ai (Zhipu AI)',
    country: T('China / Singapur', 'China / Singapore'),
    price: { kind: 'free', note: T('Gratis: GLM-4.7-Flash, GLM-4.5-Flash y GLM-4.6V-Flash (visión)', 'Free: GLM-4.7-Flash, GLM-4.5-Flash and GLM-4.6V-Flash (vision)') },
    needsCard: undefined, // VERIFY: Z.ai sign-up requirements not confirmed
    requiresKey: true,
    keyUrl: 'https://z.ai/manage-apikey/apikey-list',
    docsUrl: 'https://docs.z.ai/guides/overview/pricing',
    baseUrl: 'https://api.z.ai/api/paas/v4',
    baseUrlEditable: false,
    protocol: 'openai',
    cors: 'relay',
    models: [
      // VERIFY: docs.z.ai pricing page lists the three names as free; the lowercase API ids below were not found in the API reference enum.
      { id: 'glm-4.7-flash', label: 'GLM-4.7-Flash', verified: false, free: true, note: T('Texto. Recomendado.', 'Text. Recommended.') },
      { id: 'glm-4.5-flash', label: 'GLM-4.5-Flash', verified: false, free: true },
      { id: 'glm-4.6v-flash', label: 'GLM-4.6V-Flash', vision: true, verified: false, free: true, note: T('Visión (fotos de placas).', 'Vision (board photos).') },
    ],
    defaultModel: 'glm-4.7-flash',
    visionModel: 'glm-4.6v-flash',
    supportsVision: true,
    supportsStreaming: true,
    jsonMode: 'json_object',
    privacy: T(
      'Tu texto y tu clave pasan por el relé de FlashNode (api/ai/relay), que no guarda ni registra tu clave ni tus mensajes, y llegan a los servidores de Z.ai (China/Singapur).',
      'Your text and key go through the FlashNode relay (api/ai/relay), which neither stores nor logs your key or messages, and reach Z.ai servers (China/Singapore).',
    ),
    notes: T(
      'Z.ai no permite llamadas directas desde el navegador (CORS), por eso se usa el relé. Los ids de modelo se pueden editar.',
      'Z.ai does not allow direct browser calls (CORS), so the relay is used. Model ids are editable.',
    ),
    keyHint: 'xxxxxxxx.xxxxxxxx',
    sources: ['https://docs.z.ai/guides/overview/pricing', 'https://docs.z.ai/api-reference/introduction'],
  },
  {
    id: 'free',
    name: 'Probar sin clave',
    group: 'free-endpoint',
    company: 'Cloudflare Workers AI (GLM-4.7-Flash)',
    country: T('Cloudflare (red global)', 'Cloudflare (global network)'),
    price: { kind: 'free', note: T('Gratis para ti: cupo diario compartido entre todos los usuarios', 'Free for you: daily quota shared by all users') },
    needsCard: false,
    requiresKey: false,
    docsUrl: 'https://developers.cloudflare.com/workers-ai/',
    baseUrl: '/api/ai/free',
    baseUrlEditable: false,
    protocol: 'free',
    cors: 'direct',
    models: [
      { id: '@cf/zai-org/glm-4.7-flash', label: 'GLM-4.7-Flash (Workers AI)', verified: true, free: true, note: T('Texto, 131k de contexto.', 'Text, 131k context.') },
      { id: '@cf/qwen/qwen3.8-27b', label: 'Qwen3.8-27B (Workers AI)', vision: true, verified: true, free: true, note: T('Visión.', 'Vision.') },
    ],
    defaultModel: '@cf/zai-org/glm-4.7-flash',
    visionModel: '@cf/qwen/qwen3.8-27b',
    supportsVision: true,
    supportsStreaming: true,
    jsonMode: 'none',
    privacy: T(
      'Tu texto se envía a FlashNode (Cloudflare Pages Function) y de ahí a Workers AI. No hace falta clave. Hay un límite por IP y un cupo diario; no uses datos privados.',
      'Your text goes to FlashNode (a Cloudflare Pages Function) and then to Workers AI. No key needed. There is a per-IP limit and a daily quota; do not use private data.',
    ),
    notes: T(
      'El servidor elige el modelo; el cliente no lo envía. Si se acaba el cupo diario verás un aviso claro.',
      'The server picks the model; the client does not send it. If the daily quota runs out you get a clear message.',
    ),
    sources: ['docs/PROMPT_FlashNode_3.0.md section 4.3 (Workers AI catalog checked by the planner on 2026-12-10)'],
  },
  {
    id: 'siliconflow',
    name: 'SiliconFlow',
    group: 'cloud',
    company: 'SiliconFlow',
    country: T('China', 'China'),
    price: { kind: 'free-quota', note: T('Gratis en modelos pequeños (Qwen3-8B, GLM-4-9B…)', 'Free on small models (Qwen3-8B, GLM-4-9B…)') },
    needsCard: undefined,
    needsIdVerification: true,
    requiresKey: true,
    keyUrl: 'https://cloud.siliconflow.com/account/ak',
    docsUrl: 'https://docs.siliconflow.com/en/userguide/capabilities/text-generation',
    baseUrl: 'https://api.siliconflow.com/v1',
    baseUrlEditable: false,
    protocol: 'openai',
    cors: 'direct',
    models: [
      // VERIFY: ids follow SiliconFlow's `Org/Model` naming but were not confirmed as currently free.
      { id: 'Qwen/Qwen3-8B', label: 'Qwen3-8B', verified: false, free: true },
      { id: 'THUDM/GLM-4-9B-0414', label: 'GLM-4-9B', verified: false, free: true },
      { id: 'Qwen/Qwen2.5-VL-7B-Instruct', label: 'Qwen2.5-VL-7B', vision: true, verified: false },
    ],
    defaultModel: 'Qwen/Qwen3-8B',
    visionModel: 'Qwen/Qwen2.5-VL-7B-Instruct',
    supportsVision: true,
    supportsStreaming: true,
    jsonMode: 'json_object',
    privacy: T('Tu texto y tu clave van directo del navegador a SiliconFlow (China).', 'Your text and key go straight from the browser to SiliconFlow (China).'),
    notes: T('Pide verificación de identidad.', 'Requires identity verification.'),
    sources: ['https://docs.siliconflow.com/en/userguide/capabilities/text-generation'],
  },
  {
    id: 'alibaba',
    name: 'Alibaba Model Studio (Qwen)',
    group: 'cloud',
    company: 'Alibaba Cloud',
    country: T('Singapur (región internacional)', 'Singapore (international region)'),
    price: { kind: 'free-quota', note: T('1 M de tokens por modelo durante 90 días (cuenta nueva)', '1M tokens per model for 90 days (new account)') },
    needsCard: undefined,
    needsIdVerification: true,
    requiresKey: true,
    keyUrl: 'https://modelstudio.console.alibabacloud.com/',
    docsUrl: 'https://www.alibabacloud.com/help/en/model-studio/',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    baseUrlEditable: false,
    protocol: 'openai',
    cors: 'direct',
    models: [
      // VERIFY: model ids not checked against the current Model Studio catalog.
      { id: 'qwen-plus', label: 'Qwen-Plus', verified: false },
      { id: 'qwen-flash', label: 'Qwen-Flash', verified: false },
      { id: 'qwen3-vl-plus', label: 'Qwen3-VL-Plus', vision: true, verified: false },
    ],
    defaultModel: 'qwen-plus',
    visionModel: 'qwen3-vl-plus',
    supportsVision: true,
    supportsStreaming: true,
    jsonMode: 'json_object',
    privacy: T('Tu texto y tu clave van directo del navegador a Alibaba Cloud (Singapur).', 'Your text and key go straight from the browser to Alibaba Cloud (Singapore).'),
    notes: T('Cuenta nueva: cupo gratis por tiempo limitado; pide verificación de identidad.', 'New account: free quota for a limited time; requires identity verification.'),
    sources: ['docs/PROMPT_FlashNode_3.0.md section 4.3'],
  },
  {
    id: 'openrouter',
    name: 'OpenRouter (modelos :free)',
    group: 'cloud',
    company: 'OpenRouter',
    country: T('EE. UU. (reenvía a varios proveedores)', 'USA (routes to several providers)'),
    price: { kind: 'free-quota', note: T('Gratis en modelos `:free`, unas 50 peticiones al día', 'Free on `:free` models, about 50 requests per day') },
    needsCard: false,
    requiresKey: true,
    keyUrl: 'https://openrouter.ai/settings/keys',
    docsUrl: 'https://openrouter.ai/docs/api-reference/overview',
    baseUrl: 'https://openrouter.ai/api/v1',
    baseUrlEditable: false,
    protocol: 'openai',
    cors: 'direct',
    models: [
      // VERIFY: the free catalog changes often; use "listModels" (GET /models) in the UI to refresh and keep the field editable.
      { id: 'qwen/qwen3-coder:free', label: 'Qwen3 Coder (free)', verified: false, free: true },
      { id: 'z-ai/glm-4.5-air:free', label: 'GLM-4.5-Air (free)', verified: false, free: true },
    ],
    defaultModel: 'qwen/qwen3-coder:free',
    supportsVision: false,
    supportsStreaming: true,
    jsonMode: 'json_object',
    privacy: T(
      'Tu texto va a OpenRouter y de ahí a un proveedor que ellos eligen; los modelos gratis pueden registrar tus prompts.',
      'Your text goes to OpenRouter and then to a provider they choose; free models may log your prompts.',
    ),
    sources: ['docs/PROMPT_FlashNode_3.0.md section 4.3', 'https://openrouter.ai/docs/api-reference/overview'],
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    group: 'cloud',
    company: 'Google',
    country: T('EE. UU.', 'USA'),
    price: { kind: 'free-quota', note: T('Nivel gratis con límites', 'Free tier with limits') },
    needsCard: false,
    requiresKey: true,
    keyUrl: 'https://aistudio.google.com/apikey',
    docsUrl: 'https://aistudio.google.com/docs/openai',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    baseUrlEditable: false,
    protocol: 'openai',
    cors: 'direct',
    models: [
      // VERIFY: ids taken from the examples of the official OpenAI-compatibility page (checked 2026-12-10); confirm with GET /models.
      { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', vision: true, verified: true, free: true },
      { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', vision: true, verified: true },
    ],
    defaultModel: 'gemini-3.8-flash',
    visionModel: 'gemini-3.8-flash',
    supportsVision: true,
    supportsStreaming: true,
    jsonMode: 'json_object',
    privacy: T(
      'En el nivel gratis Google puede usar lo que envíes para mejorar sus productos. No envíes datos privados.',
      'On the free tier Google may use what you send to improve its products. Do not send private data.',
    ),
    keyHint: 'AIza…',
    sources: ['https://aistudio.google.com/docs/openai'],
  },
  {
    id: 'groq',
    name: 'Groq',
    group: 'cloud',
    company: 'Groq',
    country: T('EE. UU.', 'USA'),
    price: { kind: 'free-quota', note: T('Nivel gratis con límites por minuto y día', 'Free tier with per-minute and daily limits') },
    needsCard: false,
    requiresKey: true,
    keyUrl: 'https://console.groq.com/keys',
    docsUrl: 'https://console.groq.com/docs/models',
    baseUrl: 'https://api.groq.com/openai/v1',
    baseUrlEditable: false,
    protocol: 'openai',
    cors: 'direct',
    models: [
      { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B', verified: true, free: true },
      { id: 'openai/gpt-oss-120b', label: 'GPT-OSS 120B', verified: true, free: true },
      { id: 'openai/gpt-oss-20b', label: 'GPT-OSS 20B', verified: true, free: true },
      { id: 'llama-3.1-8b-instant', label: 'Llama 3.1 8B', verified: true, free: true },
    ],
    defaultModel: 'llama-3.3-70b-versatile',
    supportsVision: false,
    supportsStreaming: true,
    jsonMode: 'json_object',
    privacy: T('Tu texto y tu clave van directo del navegador a Groq (EE. UU.).', 'Your text and key go straight from the browser to Groq (USA).'),
    keyHint: 'gsk_…',
    sources: ['https://console.groq.com/docs/models'],
  },
  {
    id: 'cerebras',
    name: 'Cerebras',
    group: 'cloud',
    company: 'Cerebras',
    country: T('EE. UU.', 'USA'),
    price: { kind: 'free-quota', note: T('Nivel gratis con límites', 'Free tier with limits') },
    needsCard: undefined,
    requiresKey: true,
    keyUrl: 'https://cloud.cerebras.ai/',
    docsUrl: 'https://inference-docs.cerebras.ai/models/overview',
    baseUrl: 'https://api.cerebras.ai/v1',
    baseUrlEditable: false,
    protocol: 'openai',
    cors: 'direct',
    models: [
      { id: 'gpt-oss-120b', label: 'GPT-OSS 120B', verified: true, free: true, note: T('Contexto reducido (65k) en el nivel gratis.', 'Reduced context (65k) on the free tier.') },
      { id: 'qwen-3.8-27b', label: 'Qwen 3.8 27B', verified: true, free: true },
    ],
    defaultModel: 'gpt-oss-120b',
    supportsVision: false,
    supportsStreaming: true,
    jsonMode: 'json_object',
    privacy: T('Tu texto y tu clave van directo del navegador a Cerebras (EE. UU.).', 'Your text and key go straight from the browser to Cerebras (USA).'),
    keyHint: 'csk-…',
    sources: ['https://inference-docs.cerebras.ai/models/overview'],
  },
  {
    id: 'mistral',
    name: 'Mistral',
    group: 'cloud',
    company: 'Mistral AI',
    country: T('Francia (UE)', 'France (EU)'),
    price: { kind: 'free-quota', note: T('Nivel gratis con límites', 'Free tier with limits') },
    needsCard: undefined,
    requiresKey: true,
    keyUrl: 'https://console.mistral.ai/api-keys',
    docsUrl: 'https://docs.mistral.ai/getting-started/models/models_overview/',
    baseUrl: 'https://api.mistral.ai/v1',
    baseUrlEditable: false,
    protocol: 'openai',
    cors: 'direct',
    models: [
      { id: 'mistral-medium-latest', label: 'Mistral Medium (latest)', vision: true, verified: true },
      // VERIFY: current "small" alias not shown in the docs fetched on 2026-12-10.
      { id: 'mistral-small-latest', label: 'Mistral Small (latest)', vision: true, verified: false, free: true },
    ],
    defaultModel: 'mistral-small-latest',
    visionModel: 'mistral-medium-latest',
    supportsVision: true,
    supportsStreaming: true,
    jsonMode: 'json_object',
    privacy: T('Tu texto y tu clave van directo del navegador a Mistral (UE). En el nivel gratis pueden usar los datos para entrenar.', 'Your text and key go straight from the browser to Mistral (EU). On the free tier they may use data for training.'),
    sources: ['https://docs.mistral.ai/getting-started/models/models_overview/'],
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    group: 'cloud',
    company: 'DeepSeek',
    country: T('China', 'China'),
    price: { kind: 'paid', note: T('Muy barato, no es gratis', 'Very cheap, not free') },
    needsCard: undefined,
    requiresKey: true,
    keyUrl: 'https://platform.deepseek.com/api_keys',
    docsUrl: 'https://api-docs.deepseek.com/',
    baseUrl: 'https://api.deepseek.com',
    baseUrlEditable: false,
    protocol: 'openai',
    cors: 'direct',
    models: [
      { id: 'deepseek-flash', label: 'DeepSeek Flash', verified: true },
      { id: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro', verified: true },
    ],
    defaultModel: 'deepseek-flash',
    supportsVision: false,
    supportsStreaming: true,
    jsonMode: 'json_object',
    privacy: T('Tu texto y tu clave van directo del navegador a DeepSeek (China).', 'Your text and key go straight from the browser to DeepSeek (China).'),
    keyHint: 'sk-…',
    sources: ['https://api-docs.deepseek.com/'],
  },
  {
    id: 'anthropic',
    name: 'Anthropic Claude',
    group: 'cloud',
    company: 'Anthropic',
    country: T('EE. UU.', 'USA'),
    price: { kind: 'paid', note: T('De pago; la mejor calidad', 'Paid; best quality') },
    needsCard: true,
    requiresKey: true,
    keyUrl: 'https://platform.claude.com/settings/keys',
    docsUrl: 'https://platform.claude.com/docs',
    baseUrl: 'https://api.anthropic.com',
    baseUrlEditable: false,
    protocol: 'anthropic',
    cors: 'direct',
    models: [
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', vision: true, verified: true, note: T('Mejor calidad. Esfuerzo medio por defecto.', 'Best quality. Medium effort by default.') },
      { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', vision: true, verified: true },
      { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', vision: true, verified: true, note: T('Rápido y barato; sin fallback del servidor.', 'Fast and cheap; no server-side fallback.') },
    ],
    defaultModel: 'claude-opus-5-5',
    visionModel: 'claude-opus-5-5',
    supportsVision: true,
    supportsStreaming: true,
    jsonMode: 'json_schema',
    privacy: T(
      'Tu texto y tu clave van directo del navegador a Anthropic (EE. UU.). Se activa el fallback del servidor: si el modelo se niega por una política de seguridad, Anthropic reintenta con otro modelo.',
      'Your text and key go straight from the browser to Anthropic (USA). Server-side fallback is on: if the model declines for a safety policy, Anthropic retries on another model.',
    ),
    defaultEffort: 'medium',
    keyHint: 'sk-ant-…',
    sources: [
      'claude-api skill: shared/model-migration.md (Claude Opus 5.5 / Sonnet 5.5 / Haiku 5.5)',
      'claude-api skill: typescript/claude-api/README.md and streaming.md',
    ],
  },
  {
    id: 'ollama',
    name: 'Ollama (local)',
    group: 'local',
    company: 'Ollama',
    country: T('Tu equipo (nada sale de tu red)', 'Your machine (nothing leaves your network)'),
    price: { kind: 'local', note: T('Gratis y privado', 'Free and private') },
    needsCard: false,
    requiresKey: false,
    docsUrl: 'https://github.com/ollama/ollama/blob/main/docs/faq.md',
    baseUrl: 'http://localhost:11434/v1',
    baseUrlEditable: true,
    protocol: 'openai',
    cors: 'local',
    models: [
      // VERIFY: local model names depend on what the user pulled; the UI should list GET /models.
      { id: 'qwen3:8b', label: 'qwen3:8b', verified: false },
    ],
    defaultModel: 'qwen3:8b',
    supportsVision: false,
    supportsStreaming: true,
    jsonMode: 'json_object',
    privacy: T('Todo se queda en tu equipo.', 'Everything stays on your machine.'),
    notes: T(
      'Para que el navegador pueda hablar con Ollama, arráncalo con la variable OLLAMA_ORIGINS con el origen de FlashNode, por ejemplo OLLAMA_ORIGINS=https://flashnode.pages.dev (reinicia Ollama después).',
      'For the browser to talk to Ollama, start it with the OLLAMA_ORIGINS variable set to the FlashNode origin, e.g. OLLAMA_ORIGINS=https://flashnode.pages.dev (restart Ollama afterwards).',
    ),
    sources: ['https://github.com/ollama/ollama/blob/main/docs/faq.md'],
  },
  {
    id: 'lmstudio',
    name: 'LM Studio (local)',
    group: 'local',
    company: 'LM Studio',
    country: T('Tu equipo (nada sale de tu red)', 'Your machine (nothing leaves your network)'),
    price: { kind: 'local', note: T('Gratis y privado', 'Free and private') },
    needsCard: false,
    requiresKey: false,
    docsUrl: 'https://lmstudio.ai/docs/app/api',
    baseUrl: 'http://localhost:1234/v1',
    baseUrlEditable: true,
    protocol: 'openai',
    cors: 'local',
    models: [{ id: 'local-model', label: 'local-model', verified: false }],
    defaultModel: 'local-model',
    supportsVision: false,
    supportsStreaming: true,
    jsonMode: 'json_object',
    privacy: T('Todo se queda en tu equipo.', 'Everything stays on your machine.'),
    notes: T(
      'En LM Studio activa "Enable CORS" en el servidor local y carga un modelo; el id del modelo es el que muestra el servidor.',
      'In LM Studio enable "Enable CORS" on the local server and load a model; the model id is the one the server shows.',
    ),
    sources: ['https://lmstudio.ai/docs/app/api'],
  },
];

const BY_ID = new Map<ProviderId, ProviderInfo>(PROVIDERS.map((p) => [p.id, p]));

export function getProvider(id: ProviderId): ProviderInfo {
  const p = BY_ID.get(id);
  if (!p) throw new Error(`Unknown AI provider: ${String(id)}`);
  return p;
}

export function isProviderId(id: string): id is ProviderId {
  return BY_ID.has(id as ProviderId);
}

/** Resolves the model to use: explicit > vision model (when an image is attached and the default has no vision) > default. */
export function resolveModel(p: ProviderInfo, requested: string | undefined, wantsVision: boolean): string {
  if (requested && requested.trim()) return requested.trim();
  if (wantsVision) {
    const def = p.models.find((m) => m.id === p.defaultModel);
    if (!def?.vision && p.visionModel) return p.visionModel;
  }
  return p.defaultModel;
}

/** Local endpoints only: the web build never talks to arbitrary URLs (spec 7.1). */
export function isLocalUrl(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    return u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]' || u.hostname.endsWith('.localhost');
  } catch {
    return false;
  }
}

/** Hosts that may receive prompts (used to build/verify the CSP `connect-src`). Relay-only hosts are listed separately. */
export function connectHosts(): { direct: string[]; relay: string[] } {
  const direct = new Set<string>();
  const relay = new Set<string>();
  for (const p of PROVIDERS) {
    if (p.protocol === 'free' || p.cors === 'local') continue;
    const host = new URL(p.baseUrl).origin;
    (p.cors === 'relay' ? relay : direct).add(host);
  }
  return { direct: [...direct].sort(), relay: [...relay].sort() };
}

/** Recommended order for the picker: as listed, recommended first. */
export function providersForPicker(): readonly ProviderInfo[] {
  return PROVIDERS;
}

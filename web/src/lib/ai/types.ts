/** Shared types of the AI layer (providers, chat interface, task context). No runtime code here. */

export type Lang = 'es' | 'en';
export interface Bilingual {
  readonly es: string;
  readonly en: string;
}

export type ProviderId =
  | 'zai'
  | 'free'
  | 'siliconflow'
  | 'alibaba'
  | 'openrouter'
  | 'gemini'
  | 'groq'
  | 'cerebras'
  | 'mistral'
  | 'deepseek'
  | 'anthropic'
  | 'ollama'
  | 'lmstudio';

/** Reasoning depth for providers that expose it (Anthropic `output_config.effort`). */
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface ChatMessage {
  readonly role: 'user' | 'assistant';
  readonly content: string;
}

export interface ChatImage {
  readonly mime: string;
  /** Raw base64 (no `data:` prefix). */
  readonly base64: string;
}

/** The JSON-schema subset understood by lib/ai/schema.ts (also what is sent to providers as structured output). */
export type JsonSchema =
  | {
      readonly type: 'object';
      readonly properties: Readonly<Record<string, JsonSchema>>;
      readonly required?: readonly string[];
      readonly additionalProperties: false;
      readonly description?: string;
    }
  | {
      readonly type: 'array';
      readonly items: JsonSchema;
      readonly maxItems?: number;
      readonly minItems?: number;
      readonly description?: string;
    }
  | {
      readonly type: 'string';
      readonly enum?: readonly string[];
      readonly maxLength?: number;
      readonly minLength?: number;
      readonly description?: string;
    }
  | {
      readonly type: 'number' | 'integer';
      readonly minimum?: number;
      readonly maximum?: number;
      readonly enum?: readonly number[];
      readonly description?: string;
    }
  | { readonly type: 'boolean'; readonly description?: string };

export interface ChatParams {
  readonly provider: ProviderId;
  /** Defaults to the provider's default model (or its vision model when an image is attached). */
  readonly model?: string;
  readonly apiKey?: string;
  readonly system?: string;
  readonly messages: readonly ChatMessage[];
  /** Ask for a JSON answer matching this schema (native structured output when the provider has it). */
  readonly schema?: JsonSchema;
  readonly schemaName?: string;
  /** Attached to the LAST user message. */
  readonly image?: ChatImage;
  readonly signal?: AbortSignal;
  /** Receives text deltas; presence turns streaming on. */
  readonly onToken?: (delta: string) => void;
  readonly effort?: Effort;
  readonly maxTokens?: number;
  readonly temperature?: number;
  /** Only honoured for local providers (Ollama / LM Studio) and only for localhost URLs. */
  readonly baseUrl?: string;
}

/** What a task passes to its context: provider, model and key are already bound. */
export type ChatRequest = Omit<ChatParams, 'provider' | 'model' | 'apiKey' | 'baseUrl'>;

export type StopReason = 'end' | 'length' | 'refusal' | 'other';

export interface ServedBy {
  readonly provider: ProviderId;
  /** Model that actually produced the answer (can differ from the requested one after a server-side fallback). */
  readonly model: string;
  /** direct = browser to provider; relay = through /api/ai/relay; free = our /api/ai/free; local = localhost. */
  readonly via: 'direct' | 'relay' | 'free' | 'local';
  /** True when the provider re-ran the request on another model (Anthropic server-side fallback). */
  readonly fallback?: boolean;
}

export interface Usage {
  readonly inputTokens?: number;
  readonly outputTokens?: number;
}

export interface ChatResult {
  readonly text: string;
  /** Parsed JSON when `schema` was requested and a JSON value could be extracted (NOT yet validated). */
  readonly json?: unknown;
  readonly usage?: Usage;
  readonly stopReason: StopReason;
  readonly servedBy: ServedBy;
  /** Refusal category (Anthropic `stop_details.category`) when stopReason is 'refusal'. */
  readonly refusalCategory?: string | null;
}

export type ChatFn = (req: ChatRequest) => Promise<ChatResult>;

/** Injectable I/O so everything is testable without network. */
export interface ChatDeps {
  readonly fetch?: typeof fetch;
  /** Default `/api/ai/relay`. */
  readonly relayUrl?: string;
  /** Default `/api/ai/free`. */
  readonly freeUrl?: string;
}

import type { ProviderId } from './types';

/** Base class of every error thrown by lib/ai. Messages never contain API keys (see `scrubMessage`). */
export class AiError extends Error {
  override name = 'AiError';
  readonly provider?: ProviderId;
  constructor(message: string, provider?: ProviderId) {
    super(message);
    this.provider = provider;
  }
}

/** The key is missing, wrong or not allowed (HTTP 401/403). */
export class AuthError extends AiError {
  override name = 'AuthError';
}

/** Credit / daily quota exhausted (HTTP 402, "insufficient quota", `quota_exhausted` from our free endpoint). */
export class QuotaError extends AiError {
  override name = 'QuotaError';
}

/** Too many requests right now (HTTP 429). */
export class RateLimitError extends AiError {
  override name = 'RateLimitError';
  readonly retryAfterSec?: number;
  constructor(message: string, provider?: ProviderId, retryAfterSec?: number) {
    super(message, provider);
    this.retryAfterSec = retryAfterSec;
  }
}

/** The request never got an answer (offline, CORS blocked, DNS, connection reset, server 5xx). */
export class NetworkError extends AiError {
  override name = 'NetworkError';
  readonly status?: number;
  constructor(message: string, provider?: ProviderId, status?: number) {
    super(message, provider);
    this.status = status;
  }
}

/** The model declined (Anthropic `stop_reason: "refusal"`). */
export class RefusalError extends AiError {
  override name = 'RefusalError';
  readonly category?: string | null;
  constructor(message: string, provider?: ProviderId, category?: string | null) {
    super(message, provider);
    this.category = category;
  }
}

export interface SchemaIssue {
  readonly path: string;
  readonly message: string;
}

/** The model answered but the output does not satisfy the task schema (after the repair attempt). */
export class SchemaError extends AiError {
  override name = 'SchemaError';
  readonly issues: readonly SchemaIssue[];
  /** Raw model output, kept for diagnostics (already redacted by the task layer). */
  readonly raw?: string;
  constructor(message: string, issues: readonly SchemaIssue[], raw?: string) {
    super(message);
    this.issues = issues;
    this.raw = raw;
  }
}

/** Other HTTP errors (400 bad request, 404 unknown model, ...). */
export class ProviderError extends AiError {
  override name = 'ProviderError';
  readonly status?: number;
  constructor(message: string, provider?: ProviderId, status?: number) {
    super(message, provider);
    this.status = status;
  }
}

/** The chosen provider/model cannot do what the task needs (e.g. no vision). */
export class UnsupportedError extends AiError {
  override name = 'UnsupportedError';
}

/** A secret literal survived redaction: the request is aborted before anything leaves the browser. */
export class SecretLeakError extends AiError {
  override name = 'SecretLeakError';
}

export function isAbortError(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { name?: unknown }).name === 'AbortError';
}

/** Makes a DOMException-like AbortError (same shape `lib/errors.ts` recognises). */
export function abortError(message = 'Cancelled'): Error {
  const e = new Error(message);
  e.name = 'AbortError';
  return e;
}

const KEYISH: readonly RegExp[] = [
  /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\bsk-[A-Za-z0-9_-]{10,}/g,
  /\bAIza[0-9A-Za-z_-]{20,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{8,}/g,
];

/** Provider error text may echo (part of) the key: never show it. */
export function scrubMessage(text: string, apiKey?: string): string {
  let out = text;
  if (apiKey && apiKey.length >= 6) out = out.split(apiKey).join('***');
  for (const re of KEYISH) out = out.replace(re, '***');
  return out.slice(0, 600);
}

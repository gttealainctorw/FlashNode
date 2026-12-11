/** Typed errors of the repo analysis layer. The UI maps `code` to translated text; `message` is for logs. */

export type RepoErrorCode =
  | 'bad_url' // not parseable at all
  | 'not_github' // a URL, but not github.com
  | 'not_found' // 404: repo/ref/path does not exist or is private
  | 'rate_limited' // GitHub API quota used up (see RateLimitError.resetAt)
  | 'bad_token' // 401 with a token
  | 'too_large' // size limit exceeded
  | 'network' // fetch failed / offline
  | 'http' // unexpected HTTP status
  | 'bad_response' // JSON of an unexpected shape
  | 'zip_invalid' // not a zip / corrupt / unsupported
  | 'zip_limits' // too many entries / too big
  | 'proxy_blocked' // the proxy refused the URL
  | 'hash_mismatch' // downloaded bytes do not match the published SHA-256
  | 'aborted';

export class RepoError extends Error {
  readonly code: RepoErrorCode;
  readonly params: Readonly<Record<string, string | number>> | undefined;
  constructor(code: RepoErrorCode, message: string, params?: Record<string, string | number>) {
    super(message);
    this.name = 'RepoError';
    this.code = code;
    this.params = params;
  }
}

export class RateLimitError extends RepoError {
  /** When the quota resets (epoch ms), if GitHub told us. */
  readonly resetAt: number | undefined;
  readonly authenticated: boolean;
  constructor(resetAt: number | undefined, authenticated: boolean) {
    super('rate_limited', 'GitHub API rate limit reached', resetAt !== undefined ? { resetAt } : undefined);
    this.name = 'RateLimitError';
    this.resetAt = resetAt;
    this.authenticated = authenticated;
  }
}

export type Lang = 'es' | 'en';

/** Structured note: stable code + params so the UI can translate; `text()` gives ready-made es/en text. */
export interface PlanNote {
  readonly severity: 'info' | 'warning' | 'error';
  readonly code: string;
  readonly params?: Readonly<Record<string, string | number>>;
}

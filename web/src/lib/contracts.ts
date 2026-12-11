/**
 * Shared contracts between FlashNode 3.0 modules (see docs/PROMPT_FlashNode_3.0.md).
 * Owned by the planner (Opus). Agents program against these types; change them only through the planner.
 */

// ---------------------------------------------------------------------------------------------
// Serial byte channel: what a MicroPython REPL (lib/mpy) or Improv client needs from a session.
// SessionManager.withRaw(fn) hands out an object implementing this while it holds the port lock.
// ---------------------------------------------------------------------------------------------

export interface ByteChannel {
  /** Writes all bytes (resolves once handed to the port). */
  write(data: Uint8Array): Promise<void>;
  /** Next chunk of received bytes, or null if nothing arrived within `timeoutMs`. Never throws on timeout. */
  read(timeoutMs: number): Promise<Uint8Array | null>;
  /** Pulses the reset line (EN) into normal boot, if the transport supports it. */
  hardReset?(): Promise<void>;
  /** Aborts pending reads (e.g. user pressed Stop). */
  readonly signal: AbortSignal;
}

// ---------------------------------------------------------------------------------------------
// Repository / project analysis (lib/repo produces, lib/ai consumes and enriches).
// ---------------------------------------------------------------------------------------------

export type ProjectKind =
  | 'release-binaries'
  | 'esp-web-tools-manifest'
  | 'flasher-args'
  | 'micropython'
  | 'circuitpython'
  | 'arduino'
  | 'platformio'
  | 'esp-idf'
  | 'unknown';

export interface RepoRef {
  readonly owner: string;
  readonly repo: string;
  /** Branch, tag or commit; undefined = default branch. */
  readonly ref?: string;
  /** Sub-folder inside the repo, without leading/trailing slashes. */
  readonly path?: string;
  /** Release tag when the URL pointed at a release. */
  readonly release?: string;
}

export type SnapshotSource =
  | { readonly type: 'github'; readonly ref: RepoRef }
  | { readonly type: 'zip'; readonly name: string }
  | { readonly type: 'folder'; readonly name: string }
  | { readonly type: 'paste'; readonly language: 'python' | 'arduino' | 'unknown' };

export interface RepoFile {
  /** POSIX path relative to the project root, never starting with '/' and never containing '..'. */
  readonly path: string;
  readonly size: number;
  /** Text content, loaded only for small text files (configs, sources, README). */
  readonly text?: string;
  /** Lazily loads the raw bytes (binary files, large files). */
  readonly load?: () => Promise<Uint8Array>;
}

export interface ReleaseAsset {
  readonly name: string;
  readonly size: number;
  /** Original GitHub browser_download_url (fetched through /api/gh in the web app). */
  readonly downloadUrl: string;
  /** SHA-256 hex if GitHub reports a digest for the asset. */
  readonly sha256?: string;
}

export interface ReleaseInfo {
  readonly tag: string;
  readonly name: string;
  readonly prerelease: boolean;
  readonly publishedAt?: string;
  readonly assets: readonly ReleaseAsset[];
}

export interface RepoSnapshot {
  readonly source: SnapshotSource;
  readonly files: readonly RepoFile[];
  readonly readme?: string;
  readonly releases?: readonly ReleaseInfo[];
  /** True when the file list was truncated (huge repo); analysis must say so. */
  readonly truncated?: boolean;
}

export interface Detection {
  readonly primary: ProjectKind;
  readonly kinds: readonly ProjectKind[];
  /** Human-readable reasons, e.g. "platformio.ini with env:esp32-s3-devkitc-1". */
  readonly evidence: readonly string[];
  readonly entryFiles: readonly string[];
  readonly platformioEnvs?: readonly string[];
  readonly needsCompile: boolean;
}

/** A value the user must provide before the project can run (Wi-Fi, tokens, pins...). */
export interface ConfigField {
  readonly key: string;
  readonly label: string;
  readonly description: string;
  /** Secrets are NEVER sent to an AI provider; they are substituted locally via {{KEY}} placeholders. */
  readonly secret: boolean;
  readonly default?: string;
  /** File where the value is used. */
  readonly file: string;
  /** Optional validation regex source. */
  readonly pattern?: string;
}

export interface PinUse {
  readonly file: string;
  readonly line: number;
  readonly gpio: number;
  readonly purpose?: string;
}

/** What will be written/uploaded; always re-validated by lib/image before flashing. */
export interface ProjectPlan {
  readonly detection: Detection;
  /** Raw flash writes (release binaries, manifests, flasher_args). */
  readonly flashParts: readonly { readonly offset: number; readonly name: string; readonly load: () => Promise<Uint8Array>; readonly sha256?: string }[];
  /** Files copied to a MicroPython/CircuitPython filesystem. */
  readonly uploads: readonly { readonly devicePath: string; readonly file: RepoFile }[];
  /** Firmware the board needs first (e.g. MicroPython) when uploading files. */
  readonly requiresRuntime?: 'micropython' | 'circuitpython';
  readonly config: readonly ConfigField[];
  readonly pins: readonly PinUse[];
  readonly warnings: readonly string[];
}

// ---------------------------------------------------------------------------------------------
// Multi-board orchestration (lib/fleet) — implemented on top of SessionManager by the shell.
// ---------------------------------------------------------------------------------------------

export interface FlashTarget {
  readonly id: string;
  readonly label: string;
  readonly chip: string | undefined;
  readonly mac: string | undefined;
}

export type TargetOutcome =
  | { readonly status: 'ok'; readonly durationMs: number }
  | { readonly status: 'failed'; readonly error: string }
  | { readonly status: 'skipped'; readonly reason: string }
  | { readonly status: 'cancelled' };

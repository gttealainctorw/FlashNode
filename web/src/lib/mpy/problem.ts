/**
 * Turns any error thrown by the MicroPython layer (REPL, files, Wi-Fi, Improv, packages, board test, flash
 * checks, session lock) into a translatable message: `{ key, params }`. The UI renders `t(key, params)`; the raw
 * English `message` is only offered as a "details" disclosure. Pure: no DOM, no Svelte.
 */
import { FlashCheckError } from '../flashcheck/deep';
import { BoardTestError } from './boardtest';
import { NoReplError, RemoteError, ReplError, type NoReplReason } from './errors';
import { FileOpError } from './files';
import { ImprovError } from './improv';
import { PackageError } from './packages';
import { PathError } from './paths';

export interface MpyProblem {
  /** i18n key, always under `mpy.err.` or `mpy.norepl.`. */
  readonly key: string;
  readonly params: Readonly<Record<string, string | number>>;
  /** Set when the board does not run MicroPython: the UI offers "Install MicroPython". */
  readonly noRepl?: { readonly reason: NoReplReason; readonly sample: string };
  /** English technical text for the details disclosure (never contains secrets: none are ever put in errors). */
  readonly detail?: string;
}

export const NOREPL_REASONS: readonly NoReplReason[] = ['rom-download', 'empty-flash', 'crash-loop', 'other-firmware', 'unresponsive', 'silent'];
export const FILE_ERROR_CODES = ['not-found', 'exists', 'not-dir', 'is-dir', 'no-space', 'denied', 'io', 'not-empty', 'protected', 'invalid-path', 'verify-failed', 'unknown'] as const;
export const PACKAGE_ERROR_CODES = ['bad-spec', 'not-found', 'network', 'invalid-package', 'hash-mismatch', 'conflict', 'limit', 'aborted'] as const;
export const IMPROV_REASONS = ['not-detected', 'timeout', 'aborted', 'invalid-rpc', 'unknown-rpc', 'unable-to-connect', 'not-authorized', 'bad-hostname', 'unknown'] as const;
export const FLASHCHECK_CODES = ['unsupported-size', 'io-failed', 'cancelled', 'stub-required'] as const;

/** Every key `describeMpyError` can return (keeps the translation files honest). */
export const PROBLEM_KEYS: readonly string[] = [
  ...NOREPL_REASONS.map((r) => `mpy.norepl.${r}`),
  ...FILE_ERROR_CODES.map((c) => `mpy.err.file.${c}`),
  ...PACKAGE_ERROR_CODES.map((c) => `mpy.err.pkg.${c}`),
  ...IMPROV_REASONS.map((r) => `mpy.err.improv.${r}`),
  ...FLASHCHECK_CODES.map((c) => `mpy.err.flashcheck.${c}`),
  'mpy.err.timeout',
  'mpy.err.aborted',
  'mpy.err.protocol',
  'mpy.err.busy',
  'mpy.err.remote',
  'mpy.err.path',
  'mpy.err.session_busy',
  'mpy.err.session_closed',
  'mpy.err.not_open',
  'mpy.err.test.no_output',
  'mpy.err.test.bad_output',
  'mpy.err.unknown',
];

const nameOf = (e: unknown): string => (e !== null && typeof e === 'object' ? String((e as { name?: unknown }).name ?? '') : '');
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function describeMpyError(e: unknown): MpyProblem {
  if (e instanceof NoReplError) {
    return { key: `mpy.norepl.${e.reason}`, params: {}, noRepl: { reason: e.reason, sample: e.sample }, detail: e.sample };
  }
  if (e instanceof FileOpError) {
    return { key: `mpy.err.file.${e.code}`, params: { path: e.path ?? '' }, detail: e.message };
  }
  if (e instanceof PathError) return { key: 'mpy.err.path', params: {}, detail: e.message };
  if (e instanceof PackageError) {
    return { key: `mpy.err.pkg.${e.code}`, params: { subject: e.subject }, detail: e.message };
  }
  if (e instanceof ImprovError) return { key: `mpy.err.improv.${e.reason}`, params: {}, detail: e.message };
  if (e instanceof BoardTestError) {
    return { key: e.reason === 'no-output' ? 'mpy.err.test.no_output' : 'mpy.err.test.bad_output', params: {}, detail: e.sample };
  }
  if (e instanceof FlashCheckError) return { key: `mpy.err.flashcheck.${e.code}`, params: {}, detail: e.message };
  if (e instanceof RemoteError) {
    return { key: 'mpy.err.remote', params: { type: e.type || 'Error', message: e.remoteMessage }, detail: e.traceback };
  }
  if (e instanceof ReplError) {
    const key = `mpy.err.${e.code === 'no-repl' ? 'protocol' : e.code}`;
    return { key, params: {}, detail: e.message };
  }
  // Session layer errors are recognised by name so this module does not depend on lib/session.
  const name = nameOf(e);
  if (name === 'BusyError') {
    const owner = (e as { holder?: { owner?: string } }).holder?.owner ?? 'task';
    return { key: 'mpy.err.session_busy', params: { owner }, detail: messageOf(e) };
  }
  if (name === 'LockClosedError' || (name === 'SessionError' && (e as { code?: string }).code === 'closed')) {
    return { key: 'mpy.err.session_closed', params: {}, detail: messageOf(e) };
  }
  if (name === 'AbortError') return { key: 'mpy.err.aborted', params: {}, detail: messageOf(e) };
  return { key: 'mpy.err.unknown', params: { error: messageOf(e) }, detail: messageOf(e) };
}

/** True when the user (or a preempting task) cancelled: callers usually stay silent instead of showing an error. */
export const isAbort = (e: unknown): boolean => nameOf(e) === 'AbortError' || (e instanceof FlashCheckError && e.code === 'cancelled');

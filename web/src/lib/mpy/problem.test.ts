import { describe, expect, it } from 'vitest';
import { FlashCheckError } from '../flashcheck/deep';
import { BoardTestError } from './boardtest';
import { NoReplError, RemoteError, ReplAbortedError, ReplProtocolError, ReplTimeoutError } from './errors';
import { FileOpError } from './files';
import { ImprovError } from './improv';
import { PackageError } from './packages';
import { PathError } from './paths';
import { describeMpyError, FILE_ERROR_CODES, IMPROV_REASONS, isAbort, NOREPL_REASONS, PACKAGE_ERROR_CODES, PROBLEM_KEYS } from './problem';

describe('describeMpyError', () => {
  it('flags a board without MicroPython so the UI can offer the installer', () => {
    const p = describeMpyError(new NoReplError('empty-flash', 'invalid header'));
    expect(p.key).toBe('mpy.norepl.empty-flash');
    expect(p.noRepl).toEqual({ reason: 'empty-flash', sample: 'invalid header' });
  });

  it('maps every error family to a key that is listed in PROBLEM_KEYS', () => {
    const errors: unknown[] = [
      ...NOREPL_REASONS.map((r) => new NoReplError(r)),
      ...FILE_ERROR_CODES.map((c) => new FileOpError(c, 'x', '/a')),
      ...PACKAGE_ERROR_CODES.map((c) => new PackageError(c, 'pkg')),
      ...IMPROV_REASONS.map((r) => new ImprovError(r)),
      new FlashCheckError('io-failed', 'x'),
      new FlashCheckError('stub-required', 'x'),
      new ReplTimeoutError('stdout'),
      new ReplAbortedError(),
      new ReplProtocolError('x'),
      new RemoteError('Traceback (most recent call last):\n  File "<stdin>", line 1\nValueError: nope'),
      new PathError('bad'),
      new BoardTestError('no-output', ''),
      new BoardTestError('bad-output', 'x'),
      Object.assign(new Error('busy'), { name: 'BusyError', holder: { owner: 'flash' } }),
      Object.assign(new Error('closed'), { name: 'LockClosedError' }),
      new Error('something else'),
    ];
    for (const e of errors) expect(PROBLEM_KEYS, String(e)).toContain(describeMpyError(e).key);
  });

  it('keeps the Python exception type and message for remote errors', () => {
    const p = describeMpyError(new RemoteError('Traceback (most recent call last):\n  File "<stdin>", line 1\nValueError: nope'));
    expect(p.key).toBe('mpy.err.remote');
    expect(p.params).toMatchObject({ type: 'ValueError', message: 'nope' });
  });

  it('reports who holds the board', () => {
    const p = describeMpyError(Object.assign(new Error('busy'), { name: 'BusyError', holder: { owner: 'flash' } }));
    expect(p).toMatchObject({ key: 'mpy.err.session_busy', params: { owner: 'flash' } });
  });

  it('recognises cancellation', () => {
    expect(isAbort(new ReplAbortedError())).toBe(true);
    expect(isAbort(new FlashCheckError('cancelled', 'x'))).toBe(true);
    expect(isAbort(new Error('x'))).toBe(false);
  });
});

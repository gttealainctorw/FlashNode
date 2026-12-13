/**
 * "What's new" card shown once after an update.
 *
 * The last version the user has seen is kept in localStorage. A first visit only records the version (new users have
 * nothing to compare with). A returning user without a record (everyone coming from 3.0, which did not keep one) is
 * recognised by an existing service worker or FlashNode preferences, and sees the notes of the current minor version.
 */

export const SEEN_KEY = 'flashnode.seen_version';

/** i18n keys of the notes, by minor version. Add an entry for each release that should announce itself. */
export const NOTES: Readonly<Record<string, readonly string[]>> = {
  '3.1': ['whatsnew.3_1.editor', 'whatsnew.3_1.problems', 'whatsnew.3_1.open'],
  '3.2': ['whatsnew.3_2.look', 'whatsnew.3_2.link', 'whatsnew.3_2.board'],
};

export function parseVersion(text: string | null | undefined): number[] | undefined {
  if (typeof text !== 'string' || !/^\d+(\.\d+){0,3}$/.test(text.trim())) return undefined;
  return text.trim().split('.').map(Number);
}

/** Negative when a < b, 0 when equal, positive when a > b. Missing parts count as 0. */
export function compareVersions(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** '3.1.4' -> '3.1'. */
export function minorOf(version: string): string | undefined {
  const v = parseVersion(version);
  return v ? `${v[0]}.${v[1] ?? 0}` : undefined;
}

export function notesFor(version: string): readonly string[] {
  const minor = minorOf(version);
  return (minor && NOTES[minor]) || [];
}

/**
 * The minor version whose notes should be shown now, or undefined.
 * `seen`: the stored version (null when none); `returning`: the user has used FlashNode before on this browser.
 */
export function whatsNewFor(current: string, seen: string | null, returning: boolean): string | undefined {
  const minor = minorOf(current);
  if (!minor || notesFor(current).length === 0) return undefined;
  const last = parseVersion(seen);
  if (!last) return returning ? minor : undefined;
  const lastMinor = last.slice(0, 2);
  return compareVersions(lastMinor, parseVersion(minor)!) < 0 ? minor : undefined;
}

/** True when this browser has FlashNode preferences (theme, language, AI, editor draft...) from an earlier visit. */
export function hasEarlierPrefs(storage: Pick<Storage, 'length' | 'key'> | undefined): boolean {
  if (!storage) return false;
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key && key.startsWith('flashnode.') && key !== SEEN_KEY) return true;
  }
  return false;
}

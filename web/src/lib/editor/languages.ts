/** Which editor language a file gets, by extension, and how it is indented. */
import { extname } from '../repo/snapshot';

export type EditorLang = 'python' | 'cpp' | 'text';

const PY = new Set(['py', 'pyi']);
const CPP = new Set(['ino', 'pde', 'c', 'cc', 'cpp', 'cxx', 'h', 'hh', 'hpp', 'hxx']);

export function languageOf(path: string): EditorLang {
  const ext = extname(path);
  if (PY.has(ext)) return 'python';
  if (CPP.has(ext)) return 'cpp';
  return 'text';
}

/** Spaces per indent level: PEP 8 for Python, the Arduino IDE's 2 for C/C++. */
export function indentSize(lang: EditorLang): number {
  return lang === 'cpp' ? 2 : 4;
}

/** i18n key of the language name shown in the status bar. */
export function languageKey(lang: EditorLang): string {
  return `editor.lang.${lang}`;
}

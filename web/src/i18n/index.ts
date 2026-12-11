/**
 * All user-visible strings, Spanish (default) and English, merged from one file per area:
 * `core.ts` (shell, flashing, settings), `mpy.ts` (MicroPython), `repo.ts` (Project panel), `ai.ts` (AI), `fleet.ts` (multi-board).
 * `{name}` placeholders are replaced by `t(key, { name })`.
 */
import { en as coreEn, es as coreEs } from './core';
import { aiEn, aiEs } from './ai';
import { fleetEn, fleetEs } from './fleet';
import { mpyEn, mpyEs } from './mpy';
import { repoEn, repoEs } from './repo';

export type Lang = 'es' | 'en';
export const LANGS: readonly Lang[] = ['es', 'en'];

export const en = { ...coreEn, ...mpyEn, ...repoEn, ...aiEn, ...fleetEn } as const;
export type Key = keyof typeof en;
export const es: Record<Key, string> = { ...coreEs, ...mpyEs, ...repoEs, ...aiEs, ...fleetEs };

export const messages: Record<Lang, Record<string, string>> = { en, es };

/** A saved choice wins; otherwise English for `en*` browsers and Spanish (the default) for everything else. */
export function detectLang(navigatorLanguage: string | undefined, saved: string | null): Lang {
  if (saved === 'es' || saved === 'en') return saved;
  return (navigatorLanguage ?? '').toLowerCase().startsWith('en') ? 'en' : 'es';
}

export function translate(lang: Lang, key: string, params?: Readonly<Record<string, string | number>>): string {
  const template = messages[lang][key] ?? messages.es[key] ?? key;
  return template.replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? ''));
}

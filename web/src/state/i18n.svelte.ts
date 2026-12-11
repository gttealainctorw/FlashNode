/** Reactive language + `t()`. Reading `t(...)` inside a template or `$derived` re-renders when the language changes. */
import { detectLang, translate, type Lang } from '../i18n';

const KEY = 'flashnode.lang';

function initial(): Lang {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(KEY);
  } catch {
    /* storage unavailable */
  }
  let fromUrl: string | null = null;
  if (typeof location !== 'undefined') fromUrl = new URLSearchParams(location.search).get('lang');
  return detectLang(typeof navigator === 'undefined' ? undefined : navigator.language, fromUrl === 'es' || fromUrl === 'en' ? fromUrl : saved);
}

let current = $state<Lang>(initial());

export const i18n = {
  get lang(): Lang {
    return current;
  },
  set(lang: Lang): void {
    current = lang;
    if (typeof document !== 'undefined') document.documentElement.lang = lang;
    try {
      localStorage.setItem(KEY, lang);
    } catch {
      /* storage unavailable */
    }
  },
  toggle(): void {
    i18n.set(current === 'es' ? 'en' : 'es');
  },
};

export function t(key: string, params?: Readonly<Record<string, string | number>>): string {
  return translate(current, key, params);
}

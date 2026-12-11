/** Theme preference: `dark` (graphite, default), `light` (technical sheet) or `system`. */
export type ThemePref = 'dark' | 'light' | 'system';
export type Theme = 'dark' | 'light';

const KEY = 'flashnode.theme';

function stored(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'dark' || v === 'light' || v === 'system') return v;
  } catch {
    /* storage unavailable */
  }
  return 'dark';
}

const query = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: light)') : undefined;

let pref = $state<ThemePref>(stored());
let systemLight = $state(query?.matches ?? false);
query?.addEventListener('change', (e) => {
  systemLight = e.matches;
  apply();
});

const resolved = (): Theme => (pref === 'system' ? (systemLight ? 'light' : 'dark') : pref);

function apply(): void {
  if (typeof document === 'undefined') return;
  const theme = resolved();
  document.documentElement.setAttribute('data-theme', theme);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#F4F1EA' : '#0B0D10');
}

export const theme = {
  get pref(): ThemePref {
    return pref;
  },
  /** The theme actually shown. */
  get current(): Theme {
    return resolved();
  },
  set(next: ThemePref): void {
    pref = next;
    try {
      localStorage.setItem(KEY, next);
    } catch {
      /* storage unavailable */
    }
    apply();
  },
  toggle(): void {
    theme.set(resolved() === 'dark' ? 'light' : 'dark');
  },
  init(): void {
    apply();
  },
};

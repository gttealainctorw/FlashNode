/**
 * Hash router. `#/grabar` (Spanish slug) and its English alias (`#/flash`) map to a tab. Anything else under `#/`
 * (for example `#/r/<recipe>`) is exposed through `segments` so other modules can handle it.
 * The old `#catalog=<id>` deep link still opens the flashing tab.
 */
import { PANELS, type PanelId } from '../panels';

export interface RouteState {
  /** Tab to show; `undefined` for the home / landing screen. */
  readonly id: PanelId | undefined;
  readonly segments: readonly string[];
  readonly query: URLSearchParams;
}

export function parseHash(hash: string): RouteState {
  const raw = hash.replace(/^#/, '');
  if (raw.startsWith('catalog=')) return { id: 'flash', segments: [], query: new URLSearchParams() };
  const [path = '', queryText = ''] = raw.split('?');
  const segments = path.split('/').filter(Boolean).map(decodeURIComponentSafe);
  const first = segments[0]?.toLowerCase();
  const panel = PANELS.find((p) => p.slug === first || p.aliases.includes(first ?? ''));
  return { id: panel?.id, segments, query: new URLSearchParams(queryText) };
}

function decodeURIComponentSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

let current = $state<RouteState>(parseHash(typeof location === 'undefined' ? '' : location.hash));

if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', () => {
    current = parseHash(location.hash);
  });
}

export const router = {
  get route(): RouteState {
    return current;
  },
  get id(): PanelId | undefined {
    return current.id;
  },
  go(id: PanelId | 'home'): void {
    const slug = id === 'home' ? '' : PANELS.find((p) => p.id === id)?.slug;
    const next = id === 'home' ? '#/' : `#/${slug}`;
    if (location.hash === next) return;
    location.hash = next;
  },
};

export const hrefFor = (id: PanelId): string => `#/${PANELS.find((p) => p.id === id)?.slug ?? ''}`;

import './design/fonts.css';
import './design/tokens.css';
import './design/base.css';
import { mount } from 'svelte';
import App from './app/App.svelte';
import { manager } from './state/sessions.svelte';
import { theme } from './state/theme.svelte';
import { initWhatsNew, startUpdates } from './state/update.svelte';

// Before theme.init() or anything else writes preferences: it tells a returning user from a first visit.
initWhatsNew(__APP_VERSION__, typeof navigator !== 'undefined' && !!navigator.serviceWorker?.controller);
theme.init();

const target = document.getElementById('app');
if (!target) throw new Error('#app missing');
mount(App, { target });

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => void startUpdates());
}

if (import.meta.env.DEV) {
  // Development-only hook for manual checks (removed from production builds).
  (window as unknown as Record<string, unknown>)['__flashnode'] = { manager };
}

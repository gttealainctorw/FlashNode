import './style.css';
import { handlePortLost, initCatalog } from './actions';
import { initLang, onLangChange, t } from './i18n';
import { emit, log, on, state } from './store';
import { mountLiveRegion } from './ui/announce';
import { mountBoard } from './ui/board';
import { h } from './ui/dom';
import { mountFirmware } from './ui/firmware';
import { mountFlash } from './ui/flash';
import { mountFooter } from './ui/footer';
import { mountHeader } from './ui/header';
import { mountHero } from './ui/hero';
import { mountMonitor } from './ui/monitor';
import { mountStepper } from './ui/stepper';
import { initTheme } from './ui/theme';

initTheme();
initLang();

const app = document.getElementById('app');
if (!app) throw new Error('#app missing');

const skip = h('a', { class: 'skip-link', href: '#main' }, t('header.skip'));
const header = h('header', { class: 'site-header' });
const hero = h('section', { class: 'hero', 'aria-labelledby': 'hero-title' });
const stepper = h('nav', { class: 'stepper', 'aria-label': 'Progress' });
const cardBoard = h('section', { class: 'card', id: 'card-board', 'aria-label': 'Board' });
const cardFirmware = h('section', { class: 'card', id: 'card-firmware' });
const cardFlash = h('section', { class: 'card', id: 'card-flash' });
const cardMonitor = h('section', { class: 'card', id: 'card-monitor' });
const workspace = h('div', { class: 'workspace' }, stepper, cardBoard, cardFirmware, cardFlash, cardMonitor);
const main = h('main', { id: 'main', tabindex: '-1' }, h('div', { class: 'container' }, hero, workspace));
const footer = h('footer', { class: 'site-footer' }, h('div', { class: 'container', id: 'footer-inner' }));

app.append(skip, header, main, footer);
mountLiveRegion(app);

mountHeader(header);
mountHero(hero);
mountStepper(stepper);
mountBoard(cardBoard);
mountFirmware(cardFirmware);
mountFlash(cardFlash);
mountMonitor(cardMonitor);
mountFooter(footer.querySelector('#footer-inner') as HTMLElement);

hero.querySelector('h1')?.setAttribute('id', 'hero-title');

const syncWorkspace = (): void => {
  workspace.hidden = !state.device;
  hero.querySelector('h1')?.setAttribute('id', 'hero-title');
  stepper.setAttribute('aria-label', t('app.name'));
};
on(['board', 'monitor', 'lang'], syncWorkspace);
syncWorkspace();

const syncTitle = (): void => {
  document.title = `${t('app.name')} — ${t('app.tagline')}`;
  skip.textContent = t('header.skip');
};
onLangChange(() => {
  syncTitle();
  emit('lang');
});
syncTitle();

if (state.supported) {
  navigator.serial.addEventListener('disconnect', (event) => handlePortLost(event.target));
}

void initCatalog();
log.info(`FlashNode Web ${__APP_VERSION__} ready`);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((e) => log.debug(`Service worker not registered: ${String(e)}`));
  });
}

if (import.meta.env.DEV) {
  // Development-only hook for manual UI checks without hardware (removed from production builds).
  void import('./actions').then((actions) => {
    (window as unknown as Record<string, unknown>)['__flashnode'] = { state, emit, actions };
  });
}

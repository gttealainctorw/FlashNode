import { getLang, setLang, t } from '../i18n';
import { on } from '../store';
import { clear, h } from './dom';
import { icon, logo } from './icons';
import { currentTheme, toggleTheme } from './theme';

export function mountHeader(root: HTMLElement): void {
  const render = (): void => {
    clear(root);
    const dark = currentTheme() === 'dark';
    root.append(
      h('div', { class: 'header-inner' },
        h('div', { class: 'brand' }, logo(), h('div', {}, t('app.name'), h('small', {}, t('app.tagline')))),
        h('div', { class: 'header-controls' },
          h('button', { class: 'btn btn-sm', type: 'button', lang: getLang() === 'es' ? 'en' : 'es', 'aria-label': t('header.lang_label'), onclick: () => setLang(getLang() === 'es' ? 'en' : 'es') },
            icon('globe'), h('span', {}, t('header.lang'))),
          h('button', { class: 'btn btn-sm icon-btn', type: 'button', 'aria-label': dark ? t('header.theme_to_light') : t('header.theme_to_dark'), onclick: () => { toggleTheme(); render(); } },
            icon(dark ? 'sun' : 'moon')),
        ),
      ),
    );
  };
  on('lang', render);
  render();
}

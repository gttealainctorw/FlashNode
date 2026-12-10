import { connectBoard, openMonitor } from '../actions';
import { t } from '../i18n';
import { on, state } from '../store';
import { clear, h } from './dom';
import { icon } from './icons';
import { problemText } from './format';

/** Landing section: one-line pitch, the big Connect button and the browser-support checks. */
export function mountHero(root: HTMLElement): void {
  const render = (): void => {
    clear(root);
    root.hidden = state.device !== undefined || state.connecting;
    if (root.hidden) return;

    const usable = state.supported && state.secure;
    const connect = h(
      'button',
      { class: 'btn btn-primary btn-xl', type: 'button', disabled: !usable, onclick: () => void connectBoard() },
      icon('plug'),
      t('hero.connect'),
    );

    root.append(
      h('div', { class: 'hero-copy' },
        h('p', { class: 'eyebrow' }, t('hero.eyebrow')),
        h('h1', {}, t('hero.title')),
        h('p', { class: 'lead' }, t('hero.lead')),
      ),
      h('div', { class: 'hero-actions' }, connect, h('button', { class: 'btn btn-ghost', type: 'button', disabled: !usable, onclick: () => void openMonitor(true) }, icon('terminal'), t('hero.monitor_only')), h('p', { class: 'hint' }, t('hero.https'))),
    );

    if (!state.supported) {
      root.append(
        h('div', { class: 'card card-warn', role: 'alert' },
          h('h2', {}, icon('warn'), t('support.title')),
          h('p', {}, t('support.body')),
          h('p', { class: 'hint' }, t('support.detail')),
        ),
      );
    }
    if (!state.secure) {
      root.append(h('div', { class: 'card card-warn', role: 'alert' }, h('h2', {}, icon('warn'), t('secure.title')), h('p', {}, t('secure.body'))));
    }
    if (state.connectError) {
      root.append(
        h('div', { class: 'card card-error', role: 'alert' },
          h('h2', {}, icon('error'), t('error.title')),
          h('p', {}, problemText(state.connectError)),
          h('p', { class: 'hint' }, t('error.help')),
        ),
      );
    }

    root.append(
      h('ul', { class: 'features' },
        feature('chip', t('hero.f1.title'), t('hero.f1.body')),
        feature('shield', t('hero.f2.title'), t('hero.f2.body')),
        feature('terminal', t('hero.f3.title'), t('hero.f3.body')),
      ),
      h('details', { class: 'help' },
        h('summary', {}, t('hero.help.title')),
        h('ul', {}, h('li', {}, t('hero.help.1')), h('li', {}, t('hero.help.2')), h('li', {}, t('hero.help.3')), h('li', {}, t('hero.help.4'))),
      ),
    );
  };
  on(['support', 'board', 'lang'], render);
  render();
}

function feature(name: Parameters<typeof icon>[0], title: string, body: string): HTMLElement {
  return h('li', {}, icon(name, 'icon-lg'), h('div', {}, h('strong', {}, title), h('span', {}, body)));
}

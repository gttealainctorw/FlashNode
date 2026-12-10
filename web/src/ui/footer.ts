import { t } from '../i18n';
import { on } from '../store';
import { clear, h } from './dom';
import { icon } from './icons';

const REPO = 'https://github.com/gttealainctorw/FlashNode';

const link = (href: string, text: string, withIcon?: Node): HTMLElement =>
  h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, withIcon ?? null, text);

export function mountFooter(root: HTMLElement): void {
  const render = (): void => {
    clear(root);
    root.append(
      h('p', { class: 'privacy' }, icon('shield'), t('footer.privacy')),
      h('nav', { class: 'footer-links', 'aria-label': t('footer.nav') },
        link(REPO, 'GitHub', icon('github')),
        link(`${REPO}/blob/main/LICENSE.txt`, t('footer.license')),
        link(`${REPO}/releases/latest`, t('footer.desktop')),
        link(`${REPO}/issues`, t('footer.issues')),
      ),
      h('p', { class: 'hint' }, t('footer.credits')),
    );
  };
  on('lang', render);
  render();
}

import { connectBoard, connectExisting, disconnectBoard } from '../actions';
import { t } from '../i18n';
import { formatBytes } from '../lib/offsets';
import { on, state } from '../store';
import { add, clear, h } from './dom';
import { problemText } from './format';
import { icon } from './icons';

const hex4 = (n: number | undefined): string => (n === undefined ? '?' : n.toString(16).padStart(4, '0').toUpperCase());

/** Step 1: board card (chip, revision, features, MAC, flash, crystal, USB bridge). */
export function mountBoard(root: HTMLElement): void {
  const render = (): void => {
    clear(root);
    const info = state.info;
    root.hidden = !state.device;
    if (root.hidden) return;
    root.setAttribute('aria-busy', String(state.connecting));

    root.append(h('h2', { class: 'card-title' }, h('span', { class: 'num', 'aria-hidden': 'true' }, '1'), t('board.title')));

    if (state.connecting) {
      root.append(h('p', { class: 'status', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), t('board.connecting')), h('p', { class: 'hint' }, t('board.connecting_hint')));
      return;
    }
    if (!info) {
      if (state.connectError) root.append(h('p', { class: 'msg msg-error', role: 'alert' }, icon('error'), problemText(state.connectError)));
      else root.append(h('p', { class: 'hint' }, t('board.not_connected')));
      root.append(
        h('div', { class: 'actions' },
          state.device ? h('button', { class: 'btn btn-primary', type: 'button', onclick: () => void connectExisting() }, icon('reset'), state.connectError ? t('board.retry') : t('board.detect')) : null,
          h('button', { class: 'btn', type: 'button', onclick: () => void connectBoard() }, icon('plug'), t('board.other')),
        ),
      );
      return;
    }

    const bridge = info.usb.bridge ?? t('board.usb.unknown');
    const vidpid = info.usb.vendorId !== undefined ? ` (${hex4(info.usb.vendorId)}:${hex4(info.usb.productId)})` : '';
    // No separate revision row: esptool-js encodes getChipRevision() differently per chip
    // (ESP32: major only, newer chips: major*100+minor), while the description already
    // carries the correctly formatted "(revision vX.Y)".
    const rows: [string, Node | string][] = [
      [t('board.features'), info.features.length ? h('span', { class: 'badges' }, ...info.features.map((f) => h('span', { class: 'badge' }, f))) : t('board.unknown')],
      [t('board.mac'), info.mac ? h('code', {}, info.mac) : t('board.unknown')],
      [t('board.flash'), info.flashBytes ? formatBytes(info.flashBytes) : t('board.unknown')],
      [t('board.crystal'), info.crystalMHz !== undefined ? `${info.crystalMHz} MHz` : t('board.unknown')],
      [t('board.usb'), bridge + vidpid],
    ];
    const dl = h('dl', { class: 'facts' });
    for (const [k, v] of rows) dl.append(h('div', {}, h('dt', {}, k), h('dd', {}, v)));

    add(
      root,
      h('div', { class: 'board-head' },
        h('span', { class: 'chip-icon', 'aria-hidden': 'true' }, icon('chip', 'icon-lg')),
        h('div', {}, h('p', { class: 'chip-name' }, info.chipName), h('p', { class: 'chip-desc' }, info.description)),
        h('span', { class: 'pill pill-ok' }, icon('check'), t('board.connected')),
      ),
      dl,
      info.secureDownload ? h('p', { class: 'msg msg-warn', role: 'status' }, icon('warn'), t('board.secure_download')) : null,
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', disabled: state.flash.running, onclick: () => void disconnectBoard() }, t('board.disconnect'))),
    );
  };
  on(['board', 'flash', 'lang'], render);
  render();
}

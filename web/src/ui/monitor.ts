import { closeMonitor, openMonitor, resetFromMonitor, sendToMonitor } from '../actions';
import { t } from '../i18n';
import { on, state, term } from '../store';
import { add, clear, h } from './dom';
import { problemText } from './format';
import { icon } from './icons';

/** Step 4: serial monitor / MicroPython REPL. Output is rendered strictly as text. */
export function mountMonitor(root: HTMLElement): void {
  const screen = h('pre', { class: 'term', tabindex: '0', role: 'log', 'aria-label': t('monitor.screen') });
  const head = h('div', { class: 'monitor-head' });
  const controls = h('div', { class: 'monitor-controls' });
  const history: string[] = [];
  let historyIndex = -1;
  let scheduled = false;
  let wasOpen = false;

  const drawScreen = (): void => {
    scheduled = false;
    const nearBottom = screen.scrollHeight - screen.scrollTop - screen.clientHeight < 40;
    screen.textContent = term.text();
    if (nearBottom) screen.scrollTop = screen.scrollHeight;
  };
  const scheduleDraw = (): void => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(drawScreen);
  };

  const input = h('input', {
    class: 'input term-input',
    type: 'text',
    autocomplete: 'off',
    spellcheck: 'false',
    placeholder: t('monitor.placeholder'),
    'aria-label': t('monitor.input'),
  });
  const sendLine = (): void => {
    const text = input.value;
    if (text.length > 0 && history[history.length - 1] !== text) history.push(text);
    historyIndex = -1;
    input.value = '';
    void sendToMonitor(text + '\r');
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      sendLine();
    } else if (e.key === 'ArrowUp' && history.length) {
      e.preventDefault();
      historyIndex = historyIndex < 0 ? history.length - 1 : Math.max(0, historyIndex - 1);
      input.value = history[historyIndex] ?? '';
    } else if (e.key === 'ArrowDown' && historyIndex >= 0) {
      e.preventDefault();
      historyIndex = historyIndex + 1;
      input.value = historyIndex >= history.length ? '' : (history[historyIndex] ?? '');
      if (historyIndex >= history.length) historyIndex = -1;
    } else if (e.ctrlKey && e.key.toLowerCase() === 'c' && input.selectionStart === input.selectionEnd) {
      e.preventDefault();
      void sendToMonitor('\x03');
    } else if (e.ctrlKey && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      void sendToMonitor('\x04');
    }
  });

  const render = (): void => {
    clear(head);
    clear(controls);
    const { status, error } = state.monitor;
    const open = status === 'open';
    root.classList.toggle('is-locked', state.flash.running);
    if (state.flash.running) root.setAttribute('inert', '');
    else root.removeAttribute('inert');

    head.append(
      h('h2', { class: 'card-title' }, h('span', { class: 'num', 'aria-hidden': 'true' }, '4'), t('monitor.title')),
      h('span', { class: 'pill' + (open ? ' pill-ok' : '') }, t(`monitor.status.${status}`)),
    );
    add(
      controls,
      open
        ? h('button', { class: 'btn', type: 'button', onclick: () => void closeMonitor() }, t('monitor.close'))
        : h('button', { class: 'btn btn-primary', type: 'button', disabled: status === 'opening', onclick: () => void openMonitor() }, icon('terminal'), t('monitor.open')),
      open ? h('button', { class: 'btn', type: 'button', onclick: () => void sendToMonitor('\x03') }, 'Ctrl-C') : null,
      open ? h('button', { class: 'btn', type: 'button', onclick: () => void sendToMonitor('\x04') }, 'Ctrl-D') : null,
      open ? h('button', { class: 'btn', type: 'button', onclick: () => void resetFromMonitor() }, icon('reset'), t('monitor.reset')) : null,
      h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { term.clear(); drawScreen(); } }, icon('trash'), t('monitor.clear')),
    );
    const parts: Node[] = [head, controls];
    if (error) {
      parts.push(
        h('p', { class: 'msg msg-error', role: 'alert' }, icon('error'), problemText(error)),
        h('button', { class: 'btn', type: 'button', onclick: () => void openMonitor(true) }, icon('plug'), t('monitor.choose_port')),
      );
    }
    parts.push(
      screen,
      h('div', { class: 'term-send' }, input, h('button', { class: 'btn', type: 'button', disabled: !open, onclick: sendLine }, icon('send'), t('monitor.send'))),
      h('p', { class: 'hint' }, t('monitor.hint')),
    );
    input.disabled = !open;
    root.replaceChildren(...parts);
    drawScreen();
    screen.scrollTop = screen.scrollHeight;
    if (open && !wasOpen) input.focus();
    wasOpen = open;
  };

  on(['monitor', 'flash', 'lang'], render);
  on('monitor-data', scheduleDraw);
  render();
}

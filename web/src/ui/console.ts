import { t } from '../i18n';
import { formatTime, type LogLine } from '../lib/log';
import { log } from '../store';
import { h } from './dom';
import { icon } from './icons';

/** Live log console (monospace, timestamps) with copy / download / clear. */
export function createConsole(): HTMLElement {
  const pre = h('div', { class: 'console', role: 'log', tabindex: '0', 'aria-label': t('console.label') });
  const append = (line: LogLine): void => {
    const nearBottom = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 40;
    pre.append(
      h('div', { class: `log-line log-${line.level}` }, h('span', { class: 'log-time' }, formatTime(line.time)), ' ', line.text),
    );
    while (pre.childElementCount > 1500) pre.firstElementChild?.remove();
    if (nearBottom) pre.scrollTop = pre.scrollHeight;
  };
  for (const line of log.lines) append(line);
  log.subscribe((line) => {
    if (line === null) pre.replaceChildren();
    else append(line);
  });

  const status = h('span', { class: 'hint', role: 'status' });
  const flashStatus = (msg: string): void => {
    status.textContent = msg;
    setTimeout(() => {
      if (status.textContent === msg) status.textContent = '';
    }, 2500);
  };

  const copy = (): void => {
    navigator.clipboard.writeText(log.toText()).then(
      () => flashStatus(t('console.copied')),
      () => flashStatus(t('console.copy_failed')),
    );
  };
  const download = (): void => {
    const blob = new Blob([log.toText()], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: `flashnode-log-${new Date().toISOString().replace(/[:.]/g, '-')}.txt` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  return h('div', { class: 'console-wrap' },
    h('div', { class: 'console-bar' },
      h('h3', {}, t('console.title')),
      h('div', { class: 'actions' },
        status,
        h('button', { class: 'btn btn-sm', type: 'button', onclick: copy }, icon('copy'), t('console.copy')),
        h('button', { class: 'btn btn-sm', type: 'button', onclick: download }, icon('download'), t('console.download')),
        h('button', { class: 'btn btn-sm btn-ghost', type: 'button', onclick: () => log.clear() }, icon('trash'), t('console.clear')),
      ),
    ),
    pre,
  );
}

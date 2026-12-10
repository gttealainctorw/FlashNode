import { openMonitor, setBaud, setEraseAll, startFlash } from '../actions';
import { t } from '../i18n';
import { BAUD_RATES } from '../lib/device';
import { formatOffset } from '../lib/offsets';
import { on, state } from '../store';
import { announce } from './announce';
import { createConsole } from './console';
import { clear, h, setVar } from './dom';
import { problemText } from './format';
import { icon } from './icons';

const pct = (f: number): number => Math.max(0, Math.min(100, Math.round(f * 100)));

function bar(label: string): { el: HTMLElement; set: (fraction: number) => void } {
  const fill = h('span', { class: 'bar-fill' });
  const el = h('div', { class: 'bar', role: 'progressbar', 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': 0 }, fill);
  return {
    el,
    set(fraction: number) {
      setVar(el, '--p', String(Math.max(0, Math.min(1, fraction))));
      el.setAttribute('aria-valuenow', String(pct(fraction)));
    },
  };
}

/** Step 3: options, flash button, progress, success/error screens and the live console. */
export function mountFlash(root: HTMLElement): void {
  const console_ = createConsole();
  const content = h('div', { class: 'flash-content' });
  root.append(content, console_);
  let overallBar: ReturnType<typeof bar> | undefined;
  let partBars: ReturnType<typeof bar>[] = [];
  let phaseText: HTMLElement | undefined;
  let lastAnnounced = -1;
  let lastPhase = '';

  const render = (): void => {
    clear(content);
    overallBar = undefined;
    partBars = [];
    const locked = !state.plan.ready && !state.flash.running && !state.flash.done && !state.flash.error;
    content.classList.toggle('is-locked', locked);
    if (locked) content.setAttribute('inert', '');
    else content.removeAttribute('inert');
    const f = state.flash;

    content.append(h('h2', { class: 'card-title' }, h('span', { class: 'num', 'aria-hidden': 'true' }, '3'), t('flash.title')));

    const erase = h('input', { type: 'checkbox', id: 'opt-erase', disabled: f.running, onchange: () => setEraseAll(erase.checked) });
    erase.checked = state.options.eraseAll;
    const baud = h('select', { id: 'opt-baud', class: 'input', disabled: f.running, onchange: () => setBaud(Number(baud.value)) },
      ...BAUD_RATES.map((b) => h('option', { value: b }, `${b}${b === 115200 ? ' · ' + t('flash.baud.safe') : b === 460800 ? ' · ' + t('flash.baud.recommended') : ' · ' + t('flash.baud.fast')}`)),
    );
    baud.value = String(state.options.baud);

    content.append(
      h('div', { class: 'options' },
        h('label', { class: 'check', for: 'opt-erase' }, erase, h('span', {}, h('strong', {}, t('flash.erase')), h('span', { class: 'hint' }, state.options.eraseAll ? t('flash.erase_on') : t('flash.erase_off')))),
        h('div', { class: 'field' }, h('label', { class: 'field-label', for: 'opt-baud' }, t('flash.baud')), baud, h('span', { class: 'hint' }, t('flash.baud_hint'))),
      ),
    );

    if (state.plan.ready && !f.running) {
      content.append(
        h('p', { class: 'hint plan-summary' }, t('flash.summary', { parts: state.plan.parts.map((p) => `${p.name} → ${formatOffset(p.offset)}`).join(', ') })),
      );
    }

    content.append(
      h('div', { class: 'actions' },
        h('button', { class: 'btn btn-primary btn-lg', type: 'button', disabled: !state.plan.ready || f.running || state.connecting, onclick: () => void startFlash() },
          icon('bolt'), f.running ? t('flash.running') : f.done ? t('flash.again') : t('flash.start')),
      ),
    );

    if (f.running) {
      phaseText = h('p', { class: 'phase' });
      overallBar = bar(t('flash.overall'));
      content.append(h('div', { class: 'progress-block' }, phaseText, h('div', { class: 'progress-row' }, h('span', {}, t('flash.overall')), overallBar.el)));
      state.plan.parts.forEach((p, i) => {
        const b = bar(p.name);
        partBars.push(b);
        content.append(h('div', { class: 'progress-row part' }, h('span', { class: 'part-name' }, `${p.name} @ ${formatOffset(p.offset)}`), b.el));
        b.set(f.parts[i] ?? 0);
      });
      updateProgress();
    }

    if (f.error) {
      content.append(
        h('div', { class: 'card card-error', role: 'alert' },
          h('h3', {}, icon('error'), t('flash.failed')),
          h('p', {}, problemText(f.error)),
          h('p', { class: 'hint' }, t('flash.failed_help')),
        ),
      );
    }
    if (f.done) {
      content.append(
        h('div', { class: 'card card-success', role: 'status' },
          h('h3', {}, icon('check'), t('flash.done.title')),
          h('p', {}, f.doneKind === 'catalog' ? t('flash.done.catalog') : t('flash.done.custom')),
          h('div', { class: 'actions' },
            state.monitor.status === 'closed' ? h('button', { class: 'btn btn-primary', type: 'button', onclick: () => void openMonitor() }, icon('terminal'), t('flash.done.open')) : null,
          ),
        ),
      );
    }
  };

  const updateProgress = (): void => {
    const f = state.flash;
    if (!f.running || !overallBar) return;
    overallBar.set(f.overall);
    f.parts.forEach((v, i) => partBars[i]?.set(v));
    if (phaseText) phaseText.textContent = `${t(`flash.phase.${f.phase}`)} — ${pct(f.overall)}%`;
    if (f.phase !== lastPhase) {
      lastPhase = f.phase;
      announce(t(`flash.phase.${f.phase}`));
    }
    const bucket = Math.floor(pct(f.overall) / 25);
    if (f.phase === 'write' && bucket !== lastAnnounced) {
      lastAnnounced = bucket;
      announce(`${pct(f.overall)}%`);
    }
  };

  let wasRunning = false;
  on('flash', () => {
    // Avoid rebuilding while typing/selecting is irrelevant here: options are plain controls.
    if (state.flash.running && !wasRunning) lastAnnounced = -1;
    if (!state.flash.running && wasRunning) {
      if (state.flash.done) announce(t('flash.done.title'));
      else if (state.flash.error) announce(t('flash.failed'));
    }
    wasRunning = state.flash.running;
    render();
  });
  on('lang', render);
  on('progress', updateProgress);
  on('plan', () => {
    if (!state.flash.running) render();
  });
  render();
}

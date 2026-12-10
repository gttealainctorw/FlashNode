import { t } from '../i18n';
import { on, state } from '../store';
import { clear, h } from './dom';
import { icon } from './icons';

const STEPS = ['connect', 'firmware', 'flash', 'monitor'] as const;

export function currentStep(): number {
  if (!state.info) return 0;
  if (!state.plan.ready && !state.flash.done) return 1;
  if (!state.flash.done) return 2;
  return 3;
}

export function mountStepper(root: HTMLElement): void {
  const render = (): void => {
    clear(root);
    const current = currentStep();
    const list = h('ol', { class: 'stepper-list' });
    STEPS.forEach((step, i) => {
      const done = i < current || (i === 3 && state.monitor.status === 'open') || (i === 2 && state.flash.done);
      const cls = 'step' + (done ? ' is-done' : '') + (i === current ? ' is-current' : '');
      list.append(
        h('li', { class: cls, ...(i === current ? { 'aria-current': 'step' } : {}) },
          h('span', { class: 'step-dot', 'aria-hidden': 'true' }, done ? icon('check') : String(i + 1)),
          h('span', { class: 'step-label' }, t(`step.${step}`)),
          done ? h('span', { class: 'visually-hidden' }, t('step.done')) : null,
        ),
      );
    });
    root.append(list);
  };
  on(['board', 'plan', 'flash', 'monitor', 'lang'], render);
  render();
}

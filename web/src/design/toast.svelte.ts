import type { Tone } from './types';

export interface ToastItem {
  readonly id: number;
  readonly tone: Tone;
  readonly text: string;
}

let seq = 0;
let items = $state<ToastItem[]>([]);

export const toasts = {
  get items(): readonly ToastItem[] {
    return items;
  },
  /** Shows a short message for `ms` milliseconds (errors stay longer). Returns the toast id. */
  push(text: string, tone: Tone = 'neutral', ms = tone === 'err' ? 9000 : 4500): number {
    const id = ++seq;
    items = [...items.slice(-3), { id, tone, text }];
    setTimeout(() => toasts.dismiss(id), ms);
    return id;
  },
  dismiss(id: number): void {
    items = items.filter((t) => t.id !== id);
  },
};

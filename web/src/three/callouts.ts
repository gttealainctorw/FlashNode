// HTML callouts positioned over the canvas. Only DOM + pure layout; no three.js.
import './callouts.css';
import { estimateLabelWidth, layoutCallouts, type CalloutInput, type CalloutPlacement } from './projection';
import type { CalloutAnchor, CalloutTone, StageCallout } from './types';

interface Entry {
  data: StageCallout;
  el: HTMLElement;
  label: HTMLElement;
  line: HTMLElement;
  width: number;
  shown: boolean;
  tone: CalloutTone;
}

const TONES: readonly CalloutTone[] = ['info', 'ok', 'warn', 'err'];
const ANCHORS: readonly CalloutAnchor[] = ['module', 'flash', 'usb', 'led', 'antenna', 'pins', 'boot'];

export function sanitizeCallouts(list: StageCallout[]): StageCallout[] {
  const seen = new Set<string>();
  const out: StageCallout[] = [];
  for (const c of list ?? []) {
    if (!c || typeof c.id !== 'string' || typeof c.text !== 'string' || !ANCHORS.includes(c.anchor) || seen.has(c.id)) continue;
    seen.add(c.id);
    out.push({ id: c.id, anchor: c.anchor, text: c.text.slice(0, 80), tone: c.tone && TONES.includes(c.tone) ? c.tone : 'info' });
  }
  return out;
}

export class CalloutLayer {
  readonly root: HTMLElement;
  private entries = new Map<string, Entry>();
  private ownsPosition = false;
  private overlay: HTMLElement;
  /** Anchor name -> callouts that want it (for the engine to project). */
  private order: string[] = [];

  constructor(overlay: HTMLElement) {
    this.overlay = overlay;
    const doc = overlay.ownerDocument;
    this.root = doc.createElement('div');
    this.root.className = 'fn-callouts';
    this.root.setAttribute('aria-hidden', 'true');
    overlay.appendChild(this.root);
    try {
      if (overlay.ownerDocument.defaultView?.getComputedStyle(overlay).position === 'static') {
        overlay.style.position = 'relative';
        this.ownsPosition = true;
      }
    } catch {
      /* jsdom without layout */
    }
  }

  setTheme(theme: 'dark' | 'light'): void {
    this.root.dataset.fnTheme = theme;
  }

  get items(): StageCallout[] {
    return this.order.map((id) => (this.entries.get(id) as Entry).data);
  }

  set(list: StageCallout[]): void {
    const clean = sanitizeCallouts(list);
    const keep = new Set(clean.map((c) => c.id));
    for (const [id, e] of this.entries) {
      if (!keep.has(id)) {
        e.el.remove();
        this.entries.delete(id);
      }
    }
    this.order = clean.map((c) => c.id);
    clean.forEach((c, i) => {
      let e = this.entries.get(c.id);
      if (!e) {
        e = this.create(c);
        this.entries.set(c.id, e);
        this.root.appendChild(e.el);
      }
      if (e.data.text !== c.text) {
        e.label.textContent = c.text;
        e.width = 0;
      }
      if (e.tone !== c.tone) {
        e.el.classList.remove(`fn-callout--${e.tone}`);
        e.tone = c.tone ?? 'info';
        e.el.classList.add(`fn-callout--${e.tone}`);
      }
      e.data = c;
      e.el.style.setProperty('--fn-delay', `${i * 70}ms`);
    });
  }

  private create(c: StageCallout): Entry {
    const doc = this.root.ownerDocument;
    const tone: CalloutTone = c.tone ?? 'info';
    const el = doc.createElement('div');
    el.className = `fn-callout fn-callout--${tone}`;
    el.dataset.anchor = c.anchor;
    const dot = doc.createElement('span');
    dot.className = 'fn-callout__dot';
    const line = doc.createElement('span');
    line.className = 'fn-callout__line';
    const label = doc.createElement('span');
    label.className = 'fn-callout__label';
    label.textContent = c.text;
    el.append(line, dot, label);
    return { data: c, el, label, line, width: 0, shown: false, tone };
  }

  /** Measures label widths lazily (cached until the text changes). */
  private measure(e: Entry): number {
    if (!e.width) {
      const w = e.label.offsetWidth;
      e.width = w > 0 ? w : estimateLabelWidth(e.data.text);
    }
    return e.width;
  }

  /**
   * Applies positions. `project` returns the pixel position of an anchor (or null when unavailable);
   * `visible` tells whether it is in view and faces the camera.
   */
  update(project: (anchor: CalloutAnchor) => { x: number; y: number; visible: boolean } | null, width: number, height: number): void {
    const inputs: CalloutInput[] = [];
    for (const id of this.order) {
      const e = this.entries.get(id) as Entry;
      const p = project(e.data.anchor);
      inputs.push({ id, ax: p?.x ?? 0, ay: p?.y ?? 0, labelW: this.measure(e), visible: !!p && p.visible });
    }
    const placed = layoutCallouts(inputs, width, height);
    for (const pl of placed) this.apply(pl);
  }

  private apply(p: CalloutPlacement): void {
    const e = this.entries.get(p.id);
    if (!e) return;
    if (p.visible !== e.shown) {
      e.shown = p.visible;
      e.el.classList.toggle('is-visible', p.visible);
    }
    if (!p.visible) return;
    const len = Math.hypot(p.dx, p.dy);
    const ang = Math.atan2(p.dy, p.dx);
    e.el.style.transform = `translate3d(${p.ax.toFixed(1)}px, ${p.ay.toFixed(1)}px, 0)`;
    e.line.style.width = `${len.toFixed(1)}px`;
    e.line.style.transform = `rotate(${ang.toFixed(4)}rad)`;
    e.el.classList.toggle('fn-callout--left', p.side === 'left');
    e.label.style.transform =
      p.side === 'right' ? `translate(${p.dx}px, ${p.dy}px) translateY(-50%)` : `translate(${p.dx}px, ${p.dy}px) translate(-100%, -50%)`;
  }

  get hasItems(): boolean {
    return this.order.length > 0;
  }

  dispose(): void {
    this.root.remove();
    this.entries.clear();
    this.order = [];
    if (this.ownsPosition) this.overlay.style.position = '';
  }
}

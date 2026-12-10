/**
 * Minimal DOM helpers. Text always goes through text nodes / `textContent`; there is no `innerHTML`,
 * and the `style` attribute is refused (the CSP forbids inline styles: use classes or CSS custom properties).
 */
export type Child = Node | string | number | null | undefined | false;
export type Props = Record<string, string | number | boolean | EventListener | null | undefined>;

const SVG_NS = 'http://www.w3.org/2000/svg';

function applyProps(el: Element, props: Props): void {
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'style' || key.toLowerCase() === 'innerhtml') throw new Error(`dom: "${key}" is not allowed`);
    if (key.startsWith('on') && typeof value === 'function') {
      el.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === 'class') {
      el.setAttribute('class', String(value));
    } else {
      el.setAttribute(key, value === true ? '' : String(value));
    }
  }
}

/** Appends children, skipping null / undefined / false. */
export function add(el: Element, ...children: Child[]): void {
  append(el, children);
}

function append(el: Element, children: Child[]): void {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
}

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  applyProps(el, props);
  append(el, children);
  return el;
}

export function svg(tag: string, props: Props = {}, ...children: Child[]): SVGElement {
  const el = document.createElementNS(SVG_NS, tag);
  applyProps(el, props);
  append(el, children);
  return el;
}

export function clear(el: Element): void {
  el.replaceChildren();
}

/** Sets a CSS custom property (allowed under a strict CSP, unlike a `style` attribute). */
export function setVar(el: HTMLElement, name: string, value: string): void {
  el.style.setProperty(name, value);
}

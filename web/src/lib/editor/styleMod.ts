/**
 * CSP-friendly replacement for `style-mod`, the tiny CSS-in-JS library CodeMirror uses for its base theme.
 *
 * Upstream mounts its rules in a `<style>` element, which `style-src 'self'` (our production CSP) blocks. This
 * module keeps the same API (`vite.config.ts` aliases the bare `style-mod` import here) but mounts the rules in a
 * constructable stylesheet adopted by the document, which the CSP allows. The rules go inside a cascade layer so,
 * like upstream's `<style>` at the top of `<head>`, every unlayered rule of the app (src/panels/editor/editor.css)
 * wins over CodeMirror's defaults whatever its specificity.
 *
 * Without `adoptedStyleSheets` / `replaceSync` (old browsers, some test DOMs) it falls back to upstream.
 */
import { StyleModule as Upstream } from 'style-mod-upstream';

export const LAYER = 'codemirror';

interface Mounted {
  readonly sheet: CSSStyleSheet;
  readonly modules: StyleModule[];
}

const mounted = new WeakMap<object, Mounted>();

type Root = Document | ShadowRoot | DocumentOrShadowRoot;

function constructable(root: Root): CSSStyleSheet | undefined {
  const doc = (root as Node).ownerDocument ?? (root as Document);
  const win = doc?.defaultView;
  if (!win || !('adoptedStyleSheets' in root) || typeof win.CSSStyleSheet !== 'function') return undefined;
  const sheet = new win.CSSStyleSheet();
  return typeof sheet.replaceSync === 'function' ? sheet : undefined;
}

/**
 * Inserts `incoming` into `current` keeping upstream's ordering rule: modules later in `incoming` take precedence,
 * and a module already mounted out of order is moved. Returns whether anything changed. Exported for tests.
 */
export function mergeModules<T>(current: T[], incoming: readonly T[]): boolean {
  let changed = false;
  let j = 0;
  for (const mod of incoming) {
    let index = current.indexOf(mod);
    if (index > -1 && index < j) {
      current.splice(index, 1);
      j--;
      index = -1;
      changed = true;
    }
    if (index === -1) {
      current.splice(j++, 0, mod);
      changed = true;
    } else {
      j = index + 1;
    }
  }
  return changed;
}

/** The CSS text of the mounted modules, wrapped in the `codemirror` cascade layer. Exported for tests. */
export function layeredCss(modules: readonly { getRules(): string }[]): string {
  return `@layer ${LAYER} {\n${modules.map((m) => m.getRules()).join('\n')}\n}`;
}

export class StyleModule extends Upstream {
  static override mount(root: Root, modules: StyleModule | readonly StyleModule[], options?: { nonce?: string }): void {
    const list = Array.isArray(modules) ? (modules as readonly StyleModule[]) : [modules as StyleModule];
    let entry = mounted.get(root);
    if (!entry) {
      const sheet = constructable(root);
      if (!sheet) {
        Upstream.mount(root, list, options);
        return;
      }
      entry = { sheet, modules: [] };
      mounted.set(root, entry);
    }
    if (mergeModules(entry.modules, list)) entry.sheet.replaceSync(layeredCss(entry.modules));
    const host = root as DocumentOrShadowRoot;
    if (!host.adoptedStyleSheets.includes(entry.sheet)) host.adoptedStyleSheets = [entry.sheet, ...host.adoptedStyleSheets];
  }
}

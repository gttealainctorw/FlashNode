<script lang="ts">
  /**
   * VS Code-like code editor (CodeMirror 6, loaded on demand). Until CodeMirror is loaded, or if it cannot be,
   * a plain monospace <textarea> holds the same text, so nothing typed is ever lost.
   *
   * The parent owns the text: `onchange(path, text)` reports edits and new `text` / `path` / `lang` props are shown.
   * One undo history per path is kept while the component lives. Call `rename()` before changing `path` for a
   * renamed file so its history follows it.
   */
  import { onMount, untrack } from 'svelte';
  import type { Problem, ProblemKind } from '../../lib/editor/diagnostics';
  import type { EditorLang } from '../../lib/editor/languages';
  import { normalizeEol } from '../../lib/editor/workspace';
  import type { CursorInfo, EditorHandle } from '../../lib/editor/setup';
  import { i18n, t } from '../../state/i18n.svelte';
  import './editor.css';

  interface Props {
    path: string;
    text: string;
    lang: EditorLang;
    /** Accessible name. */
    label: string;
    readOnly?: boolean;
    onchange: (path: string, text: string) => void;
    oncursor?: (info: CursorInfo) => void;
    onproblems?: (path: string, problems: readonly Problem[]) => void;
    onsave?: () => void;
  }

  let { path, text, lang, label, readOnly = false, onchange, oncursor, onproblems, onsave }: Props = $props();

  let host: HTMLDivElement | undefined = $state();
  let handle = $state.raw<EditorHandle | undefined>(undefined);
  let failed = $state(false);
  let wantFocus = false;
  let phrasesEs: Readonly<Record<string, string>> = {};

  const phrases = (): Readonly<Record<string, string>> => (i18n.lang === 'es' ? phrasesEs : {});
  const messages = (): Record<ProblemKind, string> => ({ syntax: t('editor.problem.syntax'), unclosed: t('editor.problem.unclosed'), unmatched: t('editor.problem.unmatched') });

  onMount(() => {
    let alive = true;
    let made: EditorHandle | undefined;
    import('../../lib/editor/setup')
      .then((m) => {
        if (!alive || !host) return;
        phrasesEs = m.PHRASES_ES;
        made = m.createEditor(host, {
          label,
          phrases: phrases(),
          problemMessages: messages(),
          readOnly,
          onChange: (p, value) => onchange(p, value),
          onCursor: (info) => oncursor?.(info),
          onProblems: (p, found) => onproblems?.(p, found),
          onSave: () => onsave?.(),
        });
        made.show(path, normalizeEol(text), lang);
        handle = made;
        if (wantFocus) made.focus();
      })
      .catch(() => {
        failed = true;
      });
    return () => {
      alive = false;
      made?.destroy();
      handle = undefined;
    };
  });

  // New props from the parent (another tab, an outside edit, a renamed file).
  $effect(() => {
    const h = handle;
    const p = path;
    const value = normalizeEol(text);
    const l = lang;
    if (h) untrack(() => h.show(p, value, l));
  });

  $effect(() => {
    const h = handle;
    const ro = readOnly;
    if (h) untrack(() => h.setReadOnly(ro));
  });

  $effect(() => {
    const h = handle;
    const name = label;
    if (h) untrack(() => h.setLabel(name));
  });

  $effect(() => {
    const h = handle;
    void i18n.lang;
    if (h) untrack(() => h.setLocale(phrases(), messages()));
  });

  export function rename(from: string, to: string, newLang: EditorLang): void {
    handle?.rename(from, to, newLang);
  }
  export function forget(paths: readonly string[]): void {
    handle?.forget(paths);
  }
  /** Focuses the editor, or the fallback text area while CodeMirror is loading (and CodeMirror once it is ready). */
  export function focus(): void {
    if (handle) {
      handle.focus();
      return;
    }
    wantFocus = true;
    host?.parentElement?.querySelector<HTMLTextAreaElement>('textarea.fallback')?.focus();
  }
  export function gotoLine(line: number, col?: number): void {
    handle?.gotoLine(line, col);
  }
  export function openSearch(): void {
    handle?.openSearch();
  }

  function fallbackKey(event: KeyboardEvent): void {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      onsave?.();
    }
  }
</script>

<div class="ce" class:ready={handle !== undefined}>
  <div class="host" bind:this={host}></div>
  {#if !handle}
    <textarea
      class="fallback mono"
      aria-label={label}
      value={text}
      readonly={readOnly}
      spellcheck={false}
      autocapitalize="off"
      autocomplete="off"
      wrap="off"
      oninput={(e) => onchange(path, e.currentTarget.value)}
      onkeydown={fallbackKey}
    ></textarea>
    <p class="note" role="status">{failed ? t('editor.fallback') : t('editor.loading')}</p>
  {/if}
</div>

<style>
  .ce {
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    background: var(--ed-bg);
  }
  .host {
    flex: 1 1 auto;
    min-height: 0;
    display: none;
  }
  .ready .host {
    display: block;
  }
  .host :global(.cm-editor) {
    height: 100%;
  }
  .fallback {
    flex: 1 1 auto;
    width: 100%;
    min-height: 0;
    padding: var(--s-2) var(--s-3);
    border: 0;
    background: var(--ed-bg);
    color: var(--text);
    font-size: 13px;
    line-height: 1.6;
    tab-size: 4;
    resize: none;
    white-space: pre;
    overflow: auto;
  }
  .fallback:focus-visible {
    outline: none;
  }
  .note {
    position: absolute;
    right: var(--s-2);
    bottom: var(--s-1);
    font-size: var(--fs-label);
    color: var(--text-2);
    pointer-events: none;
  }
</style>

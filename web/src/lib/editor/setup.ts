/**
 * CodeMirror 6 configured like VS Code: line numbers, folding, active line, bracket matching and auto-closing,
 * multiple cursors, search and replace, autocompletion, syntax problems and VS Code's shortcuts.
 *
 * Loaded with `import()` by src/panels/editor/CodeEditor.svelte, so CodeMirror never weighs on the first paint.
 * Styles: the base theme goes through the CSP-safe `style-mod` replacement (./styleMod.ts); colours come from the
 * static src/panels/editor/editor.css via `classHighlighter` (`tok-*` classes) and the design tokens.
 *
 * One `EditorState` is kept per file, so switching tabs keeps each file's undo history, cursor and scroll.
 */
import { autocompletion, closeBrackets, closeBracketsKeymap, completeAnyWord, completeFromList, completionKeymap, type Completion, type CompletionSource } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { cpp, cppLanguage } from '@codemirror/lang-cpp';
import { python, pythonLanguage } from '@codemirror/lang-python';
import { bracketMatching, foldGutter, foldKeymap, indentOnInput, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { linter, lintGutter, lintKeymap, type Diagnostic } from '@codemirror/lint';
import { gotoLine, highlightSelectionMatches, openSearchPanel, search, searchKeymap } from '@codemirror/search';
import { Annotation, Compartment, EditorSelection, EditorState, type Extension } from '@codemirror/state';
import { crosshairCursor, drawSelection, dropCursor, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers, rectangularSelection, scrollPastEnd } from '@codemirror/view';
import { classHighlighter } from '@lezer/highlight';
import { apiWords, type ApiWord } from './completions';
import { syntaxProblems, type Problem, type ProblemKind } from './diagnostics';
import { indentSize, type EditorLang } from './languages';

export interface CursorInfo {
  readonly line: number;
  readonly col: number;
  /** Characters selected over all ranges. */
  readonly selected: number;
  readonly cursors: number;
  readonly lines: number;
}

export interface EditorCallbacks {
  onChange(path: string, text: string): void;
  onCursor?(info: CursorInfo): void;
  onProblems?(path: string, problems: readonly Problem[]): void;
  /** Ctrl+S / Cmd+S. */
  onSave?(): void;
}

export interface EditorConfig extends EditorCallbacks {
  /** Accessible name of the text area. */
  readonly label: string;
  /** CodeMirror UI strings (search panel, folding, lint), in the app's language. */
  readonly phrases: Readonly<Record<string, string>>;
  /** Message shown for each kind of syntax problem. */
  readonly problemMessages: Readonly<Record<ProblemKind, string>>;
  readonly readOnly?: boolean;
}

export interface EditorHandle {
  /** Shows `path`. Its saved state is reused; `text` only seeds a file shown for the first time, or replaces a stale one. */
  show(path: string, text: string, lang: EditorLang): void;
  /** The file was renamed: keep its history under the new name (and new language). */
  rename(from: string, to: string, lang: EditorLang): void;
  /** Drop the saved state of files that are gone. */
  forget(paths: readonly string[]): void;
  setReadOnly(readOnly: boolean): void;
  setLabel(label: string): void;
  /** The app's language changed. */
  setLocale(phrases: Readonly<Record<string, string>>, problemMessages: Readonly<Record<ProblemKind, string>>): void;
  focus(): void;
  gotoLine(line: number, col?: number): void;
  openSearch(): void;
  text(): string;
  destroy(): void;
}

/** Marks changes that come from outside (new props), so they are not reported back through `onChange`. */
const External = Annotation.define<boolean>();

const KIND: Record<ApiWord['kind'], Completion['type']> = { module: 'namespace', class: 'class', function: 'function', constant: 'constant', keyword: 'keyword' };

function apiSource(lang: EditorLang): CompletionSource {
  const options: Completion[] = apiWords(lang).map((w) => ({ label: w.label, type: KIND[w.kind], ...(w.detail ? { detail: w.detail } : {}) }));
  return completeFromList(options);
}

const pythonApi = pythonLanguage.data.of({ autocomplete: apiSource('python') });
const cppApi = cppLanguage.data.of({ autocomplete: apiSource('cpp') });
const cppWords = cppLanguage.data.of({ autocomplete: completeAnyWord });

function languageExtension(lang: EditorLang): Extension {
  const size = indentSize(lang);
  const indent = [indentUnit.of(' '.repeat(size)), EditorState.tabSize.of(size)];
  if (lang === 'python') return [python(), pythonApi, indent];
  if (lang === 'cpp') return [cpp(), cppApi, cppWords, indent];
  return [EditorState.languageData.of(() => [{ autocomplete: completeAnyWord }]), indent];
}

function cursorInfo(state: EditorState): CursorInfo {
  const main = state.selection.main;
  const line = state.doc.lineAt(main.head);
  const selected = state.selection.ranges.reduce((n, r) => n + (r.to - r.from), 0);
  return { line: line.number, col: main.head - line.from + 1, selected, cursors: state.selection.ranges.length, lines: state.doc.lines };
}

export function createEditor(parent: HTMLElement, config: EditorConfig): EditorHandle {
  const language = new Compartment();
  const readOnly = new Compartment();
  const label = new Compartment();
  const phrases = new Compartment();
  const states = new Map<string, EditorState>();
  const langs = new Map<string, EditorLang>();
  let current = '';
  let cb: EditorConfig = config;

  const problemsLinter = linter(
    (view) => {
      const path = current;
      const lang = langs.get(path) ?? 'text';
      const found = syntaxProblems(view.state.doc.toString(), lang);
      cb.onProblems?.(path, found);
      return found.map((p): Diagnostic => ({ from: p.from, to: p.to, severity: 'error', message: cb.problemMessages[p.kind], source: 'Python' }));
    },
    { delay: 350 },
  );

  const shortcuts = keymap.of([
    { key: 'Mod-s', preventDefault: true, run: () => (cb.onSave?.(), true) },
    // VS Code: Ctrl+G goes to a line, Ctrl+H opens find & replace (CodeMirror's panel has both fields).
    { key: 'Mod-g', preventDefault: true, run: gotoLine },
    { key: 'Mod-h', preventDefault: true, run: openSearchPanel },
  ]);

  const base: Extension = [
    lineNumbers(),
    highlightActiveLineGutter(),
    foldGutter(),
    lintGutter(),
    highlightSpecialChars(),
    history(),
    drawSelection(),
    dropCursor(),
    EditorState.allowMultipleSelections.of(true),
    // Hook for src/panels/editor/editor.css. CodeMirror owns the class list of its root, so it must come from here.
    EditorView.editorAttributes.of({ class: 'fn-cm' }),
    indentOnInput(),
    syntaxHighlighting(classHighlighter),
    bracketMatching(),
    closeBrackets(),
    autocompletion({ activateOnTyping: true, maxRenderedOptions: 60, icons: true }),
    rectangularSelection(),
    crosshairCursor(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    search({ top: true }),
    scrollPastEnd(),
    problemsLinter,
    shortcuts,
    keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...completionKeymap, ...lintKeymap, indentWithTab]),
    phrases.of(EditorState.phrases.of(config.phrases)),
    readOnly.of(EditorState.readOnly.of(config.readOnly === true)),
    label.of(EditorView.contentAttributes.of({ 'aria-label': config.label })),
    EditorView.updateListener.of((u) => {
      if (u.docChanged && !u.transactions.some((tr) => tr.annotation(External))) cb.onChange(current, u.state.doc.toString());
      if (u.docChanged || u.selectionSet) cb.onCursor?.(cursorInfo(u.state));
    }),
  ];

  const makeState = (text: string, lang: EditorLang): EditorState => EditorState.create({ doc: text, extensions: [base, language.of(languageExtension(lang))] });

  const view = new EditorView({ parent, state: makeState('', 'text') });

  let shared = { readOnly: config.readOnly === true, label: config.label, phrases: config.phrases };

  /** Saved states keep the compartment values they were created with; bring the shared ones up to date. */
  function syncShared(state: EditorState): EditorState {
    return state.update({
      effects: [
        readOnly.reconfigure(EditorState.readOnly.of(shared.readOnly)),
        label.reconfigure(EditorView.contentAttributes.of({ 'aria-label': shared.label })),
        phrases.reconfigure(EditorState.phrases.of(shared.phrases)),
      ],
    }).state;
  }

  const handle: EditorHandle = {
    show(path, text, lang) {
      if (path === current) {
        // Same file: apply an outside change (AI edit, import) as one undoable step, keeping the cursor.
        const effects = langs.get(path) !== lang ? language.reconfigure(languageExtension(lang)) : undefined;
        const doc = view.state.doc.toString();
        if (doc === text && !effects) return;
        langs.set(path, lang);
        view.dispatch({
          ...(doc !== text ? { changes: { from: 0, to: doc.length, insert: text } } : {}),
          ...(effects ? { effects } : {}),
          annotations: External.of(true),
        });
        return;
      }
      if (current) states.set(current, view.state);
      let state = states.get(path);
      if (!state || state.doc.toString() !== text) {
        // First time shown, or its text changed while it was in the background: start from the given text.
        const head = state ? Math.min(state.selection.main.head, text.length) : 0;
        state = makeState(text, lang);
        if (head) state = state.update({ selection: EditorSelection.cursor(head) }).state;
      } else if (langs.get(path) !== lang) {
        state = state.update({ effects: language.reconfigure(languageExtension(lang)) }).state;
      }
      langs.set(path, lang);
      current = path;
      view.setState(syncShared(state));
      cb.onCursor?.(cursorInfo(view.state));
    },
    rename(from, to, lang) {
      const state = from === current ? view.state : states.get(from);
      states.delete(from);
      langs.delete(from);
      if (from === current) current = to;
      if (!state) return;
      langs.set(to, lang);
      if (to === current) view.dispatch({ effects: language.reconfigure(languageExtension(lang)) });
      else states.set(to, state.update({ effects: language.reconfigure(languageExtension(lang)) }).state);
    },
    forget(paths) {
      for (const p of paths) {
        states.delete(p);
        langs.delete(p);
      }
      // The view may still show a deleted file until the next show(): do not save its state back then.
      if (paths.includes(current)) current = '';
    },
    setReadOnly(value) {
      shared = { ...shared, readOnly: value };
      view.dispatch({ effects: readOnly.reconfigure(EditorState.readOnly.of(value)) });
    },
    setLabel(text) {
      shared = { ...shared, label: text };
      view.dispatch({ effects: label.reconfigure(EditorView.contentAttributes.of({ 'aria-label': text })) });
    },
    setLocale(next, problemMessages) {
      shared = { ...shared, phrases: next };
      cb = { ...cb, problemMessages };
      view.dispatch({ effects: phrases.reconfigure(EditorState.phrases.of(next)) });
    },
    focus() {
      view.focus();
    },
    gotoLine(line, col = 1) {
      const doc = view.state.doc;
      const l = doc.line(Math.min(Math.max(1, line), doc.lines));
      const pos = Math.min(l.from + Math.max(0, col - 1), l.to);
      view.dispatch({ selection: EditorSelection.cursor(pos), effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
      view.focus();
    },
    openSearch() {
      openSearchPanel(view);
    },
    text() {
      return view.state.doc.toString();
    },
    destroy() {
      cb = { ...cb, onChange: () => undefined, onCursor: () => undefined, onProblems: () => undefined };
      view.destroy();
      states.clear();
    },
  };
  return handle;
}

/** CodeMirror's UI strings in Spanish (English is CodeMirror's own). */
export const PHRASES_ES: Readonly<Record<string, string>> = {
  Find: 'Buscar',
  Replace: 'Reemplazar',
  next: 'siguiente',
  previous: 'anterior',
  all: 'todas',
  'match case': 'mayúsculas',
  regexp: 'expresión regular',
  'by word': 'palabra completa',
  replace: 'reemplazar',
  'replace all': 'reemplazar todo',
  close: 'cerrar',
  'current match': 'coincidencia actual',
  'on line': 'en la línea',
  'replaced match on line $': 'reemplazada la coincidencia de la línea $',
  'replaced $ matches': '$ coincidencias reemplazadas',
  'Go to line': 'Ir a la línea',
  go: 'ir',
  'Folded lines': 'Líneas plegadas',
  'Unfolded lines': 'Líneas desplegadas',
  to: 'a',
  'folded code': 'código plegado',
  unfold: 'desplegar',
  'Fold line': 'Plegar línea',
  'Unfold line': 'Desplegar línea',
  Diagnostics: 'Problemas',
  'No diagnostics': 'Sin problemas',
  Completions: 'Sugerencias',
  'Selection deleted': 'Selección borrada',
  'Control character': 'Carácter de control',
};

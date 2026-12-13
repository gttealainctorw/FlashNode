<script lang="ts">
  /**
   * Project > Editor: a small VS Code-like workspace. Explorer (tree, new / rename / delete, open files from the
   * computer, drag & drop), tabs, the CodeMirror editor, a Problems panel and a status bar. State lives in
   * `state/editor.svelte.ts` (draft saved in this browser); "Analyse" hands the files to the Project pipeline.
   */
  import { onMount, tick } from 'svelte';
  import Button from '../../design/Button.svelte';
  import Icon from '../../design/Icon.svelte';
  import Kbd from '../../design/Kbd.svelte';
  import type { Problem } from '../../lib/editor/diagnostics';
  import { indentSize, languageKey, languageOf } from '../../lib/editor/languages';
  import type { CursorInfo } from '../../lib/editor/setup';
  import { buildTree, byteLength, entryPath, hasContent, isPristine, pathsUnder, totalBytes, WS_LIMITS, type TemplateKind, type TreeNode, type WsFile } from '../../lib/editor/workspace';
  import { formatBytes } from '../../lib/offsets';
  import { decodeText } from '../../lib/repo/snapshot';
  import { clearWorkspace, close, editor, editText, importLocal, newFile, open, remove, rename, saveDraft, setRemember, useTemplate } from '../../state/editor.svelte';
  import { i18n, t } from '../../state/i18n.svelte';
  import { loadWorkspace, proj } from '../../state/project.svelte';
  import { dialogs } from '../files/dialogs.svelte';
  import CodeEditor from './CodeEditor.svelte';

  let code: CodeEditor | undefined = $state();
  let fileInput: HTMLInputElement | undefined = $state();
  let nameInput: HTMLInputElement | undefined = $state();

  let showExplorer = $state(true);
  let maximized = $state(false);
  let dragging = $state(0);
  let showProblems = $state(true);
  let templateOpen = $state(false);
  let cursor = $state<CursorInfo>({ line: 1, col: 1, selected: 0, cursors: 1, lines: 1 });
  let problems = $state.raw<{ path: string; list: readonly Problem[] }>({ path: '', list: [] });
  let collapsed = $state<Record<string, boolean>>({});
  /** Inline name box of the explorer: creating a file or renaming `path`. */
  let naming = $state<{ mode: 'new' } | { mode: 'rename'; path: string } | undefined>(undefined);
  let nameValue = $state('');

  const ws = $derived(editor.ws);
  const loading = $derived(proj.phase === 'loading');
  const active = $derived(ws.active !== undefined ? ws.files.find((f) => f.path === ws.active) : undefined);
  const lang = $derived(active ? languageOf(active.path) : 'text');
  const tree = $derived(buildTree(ws.files.map((f) => f.path)));
  const entry = $derived(entryPath(ws.files));
  const total = $derived(totalBytes(ws.files));
  const activeProblems = $derived(active && problems.path === active.path ? problems.list : []);
  const canAnalyze = $derived(!loading && hasContent(ws));

  onMount(() => {
    if (typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 640px)').matches) showExplorer = false;
  });

  const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

  /* -------------------------------------------------------------------------------- editing */

  function onchange(path: string, text: string): void {
    const next = editText(path, text);
    // A lone unnamed file took its name from its content (main.py <-> sketch/sketch.ino): keep its history.
    if (next !== path) code?.rename(path, next, languageOf(next));
  }

  /** Applies a rename in the store and moves the editor histories of every renamed file. */
  function doRename(from: string, to: string): boolean {
    const before = editor.ws.files.map((f) => f.path);
    if (!rename(from, to)) return false;
    const after = editor.ws.files.map((f) => f.path);
    before.forEach((p, i) => {
      const q = after[i];
      if (q !== undefined && q !== p) code?.rename(p, q, languageOf(q));
    });
    return true;
  }

  async function startNaming(mode: 'new' | 'rename', path?: string): Promise<void> {
    showExplorer = true;
    naming = mode === 'new' ? { mode } : { mode, path: path! };
    nameValue = mode === 'rename' ? path! : '';
    editor.problem = undefined;
    await tick();
    nameInput?.focus();
    if (mode === 'rename' && nameInput) {
      const dot = nameValue.lastIndexOf('.');
      const slash = nameValue.lastIndexOf('/');
      nameInput.setSelectionRange(slash + 1, dot > slash + 1 ? dot : nameValue.length);
    }
  }

  async function submitName(event?: SubmitEvent): Promise<void> {
    event?.preventDefault();
    const n = naming;
    if (!n) return;
    const ok = n.mode === 'new' ? newFile(nameValue) : doRename(n.path, nameValue);
    if (!ok) return;
    naming = undefined;
    await tick();
    code?.focus();
  }

  function cancelNaming(): void {
    naming = undefined;
    editor.problem = undefined;
  }

  async function askDelete(path: string): Promise<void> {
    const items = pathsUnder(ws, path);
    const ok = await dialogs.confirm({
      title: t('editor.delete.title', { name: nameOf(path) }),
      body: t('editor.delete.body'),
      items,
      confirmLabel: t('editor.delete'),
      danger: true,
    });
    if (!ok) return;
    remove(path);
    code?.forget(items);
  }

  async function askClear(): Promise<void> {
    const ok = await dialogs.confirm({
      title: t('editor.clear.title'),
      body: t('editor.clear.body'),
      items: ws.files.map((f) => f.path).slice(0, 12),
      confirmLabel: t('editor.clear'),
      danger: true,
    });
    if (ok) clearWorkspace();
  }

  function pickTemplate(kind: TemplateKind): void {
    templateOpen = false;
    useTemplate(kind, i18n.lang);
  }

  /* ---------------------------------------------------------------------- local files / drop */

  async function readLocal(list: readonly File[]): Promise<void> {
    const files: WsFile[] = [];
    let rejected = 0;
    for (const f of list.slice(0, WS_LIMITS.maxFiles)) {
      if (f.size > WS_LIMITS.maxFileBytes) {
        rejected++;
        continue;
      }
      const text = decodeText(new Uint8Array(await f.arrayBuffer()));
      if (text === undefined) {
        rejected++;
        continue;
      }
      files.push({ path: f.webkitRelativePath || f.name, text });
    }
    rejected += Math.max(0, list.length - WS_LIMITS.maxFiles);
    const r = importLocal(files);
    if (rejected > 0 && r.rejected === 0) editor.problem = 'editor.problem.import_some';
  }

  const hasFiles = (e: DragEvent): boolean => Array.from(e.dataTransfer?.types ?? []).includes('Files');

  function ondragenter(e: DragEvent): void {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragging++;
  }
  function ondragover(e: DragEvent): void {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  }
  function ondragleave(e: DragEvent): void {
    if (hasFiles(e)) dragging = Math.max(0, dragging - 1);
  }
  function ondrop(e: DragEvent): void {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragging = 0;
    void readLocal(Array.from(e.dataTransfer?.files ?? []));
  }

  /* --------------------------------------------------------------------------------- explorer */

  function onRowKey(event: KeyboardEvent, path: string): void {
    if (event.key === 'F2') {
      event.preventDefault();
      void startNaming('rename', path);
    } else if (event.key === 'Delete') {
      event.preventDefault();
      void askDelete(path);
    }
  }

  function onTabAux(event: MouseEvent, path: string): void {
    if (event.button === 1) {
      event.preventDefault();
      close(path);
    }
  }

  function onSave(): void {
    saveDraft();
  }

  function analyze(): void {
    saveDraft();
    void loadWorkspace(editor.ws);
  }

  function onWindowKey(event: KeyboardEvent): void {
    if (maximized && event.key === 'Escape' && !event.defaultPrevented && !(event.target instanceof HTMLElement && event.target.closest('.cm-editor, input, dialog'))) {
      maximized = false;
    }
  }

  const SHORTCUTS: readonly [string, string][] = [
    ['Ctrl F', 'editor.key.find'],
    ['Ctrl H', 'editor.key.replace'],
    ['Ctrl G', 'editor.key.goto'],
    ['Ctrl D', 'editor.key.next'],
    ['Ctrl Shift L', 'editor.key.all'],
    ['Ctrl /', 'editor.key.comment'],
    ['Alt ↑ ↓', 'editor.key.move'],
    ['Shift Alt ↑ ↓', 'editor.key.copy'],
    ['Ctrl Shift K', 'editor.key.delete'],
    ['Tab · Shift Tab', 'editor.key.indent'],
    ['Ctrl Space', 'editor.key.complete'],
    ['Ctrl S', 'editor.key.save'],
    ['Esc, Tab', 'editor.key.escape'],
  ];

  const badge = (path: string): string => {
    const l = languageOf(path);
    return l === 'python' ? 'PY' : l === 'cpp' ? (/\.ino$/i.test(path) ? 'INO' : 'C++') : (path.split('.').pop() ?? '').slice(0, 4).toUpperCase() || 'TXT';
  };
</script>

<svelte:window onkeydown={onWindowKey} />

{#snippet node(n: TreeNode, depth: number)}
  {#if n.kind === 'dir'}
    <li>
      <div class="row dir" style:--depth={depth}>
        <button type="button" class="rowmain" aria-expanded={!collapsed[n.path]} onclick={() => (collapsed[n.path] = !collapsed[n.path])} onkeydown={(e) => onRowKey(e, n.path)}>
          <span class="chev" class:closed={collapsed[n.path]} aria-hidden="true">›</span>
          <span class="nm">{n.name}</span>
        </button>
        <span class="acts">
          <button type="button" class="act" title={t('editor.rename')} aria-label="{t('editor.rename')}: {n.path}" onclick={() => void startNaming('rename', n.path)}><Icon name="edit" size={14} /></button>
          <button type="button" class="act" title={t('editor.delete')} aria-label="{t('editor.delete')}: {n.path}" onclick={() => void askDelete(n.path)}><Icon name="trash" size={14} /></button>
        </span>
      </div>
      {#if !collapsed[n.path]}
        <ul>
          {#each n.children as c (c.path)}{@render node(c, depth + 1)}{/each}
        </ul>
      {/if}
    </li>
  {:else}
    <li>
      {#if naming?.mode === 'rename' && naming.path === n.path}
        {@render nameBox(depth)}
      {:else}
        <div class="row file" class:current={ws.active === n.path} style:--depth={depth}>
          <button type="button" class="rowmain" aria-current={ws.active === n.path ? 'true' : undefined} onclick={() => open(n.path)} onkeydown={(e) => onRowKey(e, n.path)}>
            <span class="ft ft-{languageOf(n.path)}" aria-hidden="true">{badge(n.path)}</span>
            <span class="nm">{n.name}</span>
            {#if entry === n.path}<span class="entry" title={t('editor.entry')}><Icon name="play" size={12} /><span class="sr-only">{t('editor.entry')}</span></span>{/if}
          </button>
          <span class="acts">
            <button type="button" class="act" title="{t('editor.rename')} (F2)" aria-label="{t('editor.rename')}: {n.path}" onclick={() => void startNaming('rename', n.path)}><Icon name="edit" size={14} /></button>
            <button type="button" class="act" title="{t('editor.delete')} (Supr)" aria-label="{t('editor.delete')}: {n.path}" onclick={() => void askDelete(n.path)}><Icon name="trash" size={14} /></button>
          </span>
        </div>
      {/if}
    </li>
  {/if}
{/snippet}

{#snippet nameBox(depth: number)}
  <form class="namebox" style:--depth={depth} onsubmit={(e) => void submitName(e)}>
    <input
      bind:this={nameInput}
      bind:value={nameValue}
      class="mono"
      aria-label={naming?.mode === 'rename' ? t('editor.rename.label', { name: naming.path }) : t('editor.new_file.label')}
      aria-invalid={editor.problem ? 'true' : undefined}
      aria-describedby={editor.problem ? 'ed-name-err' : undefined}
      placeholder={naming?.mode === 'new' ? 'lib/sensor.py' : ''}
      autocomplete="off"
      spellcheck={false}
      onkeydown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          cancelNaming();
        }
      }}
      onblur={() => {
        if (!nameValue.trim()) cancelNaming();
      }}
    />
  </form>
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<section class="ws" class:max={maximized} class:dragging={dragging > 0} aria-label={t('editor.region')} {ondragenter} {ondragover} {ondragleave} {ondrop}>
  <div class="bar">
    <Button size="sm" variant="ghost" icon="menu" aria-pressed={showExplorer} aria-label={t('editor.explorer.toggle')} title={t('editor.explorer.toggle')} onclick={() => (showExplorer = !showExplorer)} />
    <Button size="sm" icon="plus" disabled={loading} onclick={() => void startNaming('new')}>{t('editor.new_file')}</Button>
    <Button size="sm" icon="upload" disabled={loading} aria-label={t('editor.open_files')} title={t('editor.open_files')} onclick={() => fileInput?.click()}>{t('editor.open')}</Button>
    <details class="menu" bind:open={templateOpen}>
      <summary class="sumbtn"><Icon name="book" size={16} /><span>{t('editor.template')}</span></summary>
      <div class="pop">
        <button type="button" class="item" onclick={() => pickTemplate('micropython')}>{t('editor.template.micropython')}</button>
        <button type="button" class="item" onclick={() => pickTemplate('arduino')}>{t('editor.template.arduino')}</button>
      </div>
    </details>
    <details class="menu">
      <summary class="sumbtn"><Icon name="help" size={16} /><span>{t('editor.shortcuts')}</span></summary>
      <div class="pop keys">
        <dl>
          {#each SHORTCUTS as [keys, label] (label)}
            <dt>{#each keys.split(' ') as k, i (i)}<Kbd>{k}</Kbd>{/each}</dt>
            <dd>{t(label)}</dd>
          {/each}
        </dl>
      </div>
    </details>
    <span class="grow"></span>
    <Button size="sm" variant="ghost" icon="trash" disabled={loading || isPristine(ws)} aria-label={t('editor.clear')} title={t('editor.clear')} onclick={() => void askClear()} />
    <Button size="sm" variant="ghost" icon={maximized ? 'x' : 'eye'} aria-pressed={maximized} aria-label={t('editor.maximize')} title={t('editor.maximize')} onclick={() => (maximized = !maximized)} />
    <Button size="sm" variant="primary" icon="search" disabled={!canAnalyze} onclick={analyze}>{t('project.analyze')}</Button>
    <input
      bind:this={fileInput}
      class="sr-only"
      type="file"
      multiple
      tabindex="-1"
      aria-label={t('editor.open_files')}
      onchange={(e) => {
        const list = e.currentTarget.files;
        if (list && list.length > 0) void readLocal(Array.from(list));
        e.currentTarget.value = '';
      }}
    />
  </div>

  <div class="body" class:noexp={!showExplorer}>
    {#if showExplorer}
      <nav class="explorer" aria-label={t('editor.explorer')}>
        <h4 class="label head">{t('editor.explorer')}</h4>
        {#if naming?.mode === 'new'}{@render nameBox(0)}{/if}
        {#if editor.problem}<p id="ed-name-err" class="perr" role="alert">{t(editor.problem)}</p>{/if}
        <ul class="tree">
          {#each tree as n (n.path)}{@render node(n, 0)}{/each}
        </ul>
      </nav>
    {/if}

    <div class="main">
      {#if ws.open.length > 0}
        <nav class="tabs" aria-label={t('editor.tabs')}>
          <ul>
            {#each ws.open as p (p)}
              <li class="tab" class:on={ws.active === p}>
                <button type="button" class="tabmain" aria-current={ws.active === p ? 'true' : undefined} title={p} onclick={() => open(p)} onauxclick={(e) => onTabAux(e, p)}>
                  <span class="ft ft-{languageOf(p)}" aria-hidden="true">{badge(p)}</span>{nameOf(p)}
                </button>
                <button type="button" class="tabx" aria-label={t('editor.close_tab', { name: p })} title={t('editor.close_tab', { name: p })} onclick={() => close(p)}><Icon name="x" size={14} /></button>
              </li>
            {/each}
          </ul>
        </nav>
      {/if}

      <div class="edbox">
        {#if active}
          {#key editor.revision}
            <CodeEditor
              bind:this={code}
              path={active.path}
              text={active.text}
              {lang}
              label={t('editor.label', { name: active.path })}
              readOnly={loading}
              {onchange}
              oncursor={(c) => (cursor = c)}
              onproblems={(path, list) => (problems = { path, list })}
              onsave={onSave}
            />
          {/key}
        {:else}
          <div class="empty">
            <Icon name="files" size={28} />
            <strong>{t('editor.empty.title')}</strong>
            <p>{t('editor.empty.body')}</p>
            <div class="emptyacts">
              <Button size="sm" icon="plus" onclick={() => void startNaming('new')}>{t('editor.new_file')}</Button>
              <Button size="sm" onclick={() => pickTemplate('micropython')}>{t('editor.template.micropython')}</Button>
              <Button size="sm" onclick={() => pickTemplate('arduino')}>{t('editor.template.arduino')}</Button>
            </div>
          </div>
        {/if}
        {#if dragging > 0}
          <div class="dropzone" aria-hidden="true"><Icon name="upload" size={28} /><strong>{t('editor.drop')}</strong></div>
        {/if}
      </div>

      {#if active && lang === 'python'}
        <section class="problems" aria-label={t('editor.problems')}>
          <button type="button" class="phead label" aria-expanded={showProblems} onclick={() => (showProblems = !showProblems)}>
            <span class="chev" class:closed={!showProblems} aria-hidden="true">›</span>
            {t('editor.problems')}
            <span class="count" class:bad={activeProblems.length > 0}>{activeProblems.length}</span>
          </button>
          {#if showProblems}
            {#if activeProblems.length === 0}
              <p class="pnone">{t('editor.problems.none')}</p>
            {:else}
              <ul class="plist">
                {#each activeProblems as p (p.from)}
                  <li>
                    <button type="button" class="pitem" onclick={() => code?.gotoLine(p.line, p.col)}>
                      <Icon name="alert" size={14} />
                      <span>{t(`editor.problem.${p.kind}`)}</span>
                      <span class="ploc mono">{t('editor.problems.at', { line: p.line, col: p.col })}</span>
                    </button>
                  </li>
                {/each}
              </ul>
            {/if}
          {/if}
        </section>
      {/if}
    </div>
  </div>

  <footer class="status mono tnum" aria-label={t('editor.region')}>
    {#if active}
      <span>{t('editor.status.position', { line: cursor.line, col: cursor.col })}{#if cursor.selected > 0}&nbsp;({t('editor.status.selected', { n: cursor.selected })}){/if}</span>
      {#if cursor.cursors > 1}<span>{t('editor.status.cursors', { n: cursor.cursors })}</span>{/if}
      <span>{t(languageKey(lang))}</span>
      <span>{t('editor.status.spaces', { n: indentSize(lang) })}</span>
      <span>UTF-8</span>
      <span>LF</span>
      <span>{formatBytes(byteLength(active.text))}</span>
      {#if lang === 'python'}<span class:bad={activeProblems.length > 0}>{t('editor.status.problems', { n: activeProblems.length })}</span>{/if}
    {/if}
    <span class="grow"></span>
    <span>{t(ws.files.length === 1 ? 'editor.status.file' : 'editor.status.files', { n: ws.files.length, size: formatBytes(total) })}</span>
    <span class="draft" class:bad={editor.draft === 'failed'} role="status">
      {#if editor.draft === 'saved'}<Icon name="check" size={12} />{/if}
      {t(`editor.status.${editor.draft}`)}
    </span>
    <button
      type="button"
      class="remember"
      aria-pressed={editor.remember}
      title={t(editor.remember ? 'editor.remember.on_hint' : 'editor.remember.off_hint')}
      onclick={() => setRemember(!editor.remember)}
    >
      <Icon name={editor.remember ? 'save' : 'shield'} size={12} />
      {t(editor.remember ? 'editor.remember.on' : 'editor.remember.off')}
    </button>
  </footer>
  <p class="hint">{t('editor.analyze_hint')}</p>
</section>

<style>
  .ws {
    position: relative;
    display: flex;
    flex-direction: column;
    border: 1px solid var(--border-strong);
    border-radius: var(--r-2);
    background: var(--surface-1);
    overflow: hidden;
  }
  .ws.max {
    position: fixed;
    inset: var(--s-2);
    z-index: 50;
    box-shadow: var(--shadow-2);
  }
  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-2);
    padding: var(--s-2);
    border-bottom: 1px solid var(--border);
    background: var(--surface-2);
  }
  .grow {
    flex: 1 1 auto;
  }
  .menu {
    position: relative;
  }
  .sumbtn {
    display: inline-flex;
    align-items: center;
    gap: var(--s-2);
    min-height: 32px;
    padding: 0 var(--s-3);
    border: 1px solid var(--control-border);
    border-radius: var(--r-1);
    background: var(--surface-2);
    font-size: var(--fs-sm);
    font-weight: 500;
    cursor: pointer;
    list-style: none;
    user-select: none;
  }
  .sumbtn::-webkit-details-marker {
    display: none;
  }
  .menu[open] > .sumbtn {
    border-color: var(--accent);
  }
  .pop {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    z-index: 20;
    display: flex;
    flex-direction: column;
    min-width: 240px;
    padding: var(--s-1);
    border: 1px solid var(--border-strong);
    border-radius: var(--r-1);
    background: var(--surface-2);
    box-shadow: var(--shadow-2);
  }
  .item {
    padding: var(--s-2) var(--s-3);
    border: 0;
    border-radius: var(--r-1);
    background: transparent;
    text-align: left;
    font-size: var(--fs-sm);
  }
  .item:hover {
    background: color-mix(in srgb, var(--accent) 12%, transparent);
  }
  .keys {
    min-width: 320px;
    padding: var(--s-3);
  }
  .keys dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: var(--s-1) var(--s-3);
    align-items: center;
    margin: 0;
    font-size: var(--fs-sm);
  }
  .keys dt {
    display: flex;
    gap: 2px;
    justify-content: flex-end;
    white-space: nowrap;
  }
  .keys dd {
    margin: 0;
    color: var(--text-2);
  }

  .body {
    display: grid;
    grid-template-columns: minmax(170px, 220px) minmax(0, 1fr);
    height: clamp(380px, 62vh, 720px);
    min-height: 0;
  }
  .ws.max .body {
    height: auto;
    flex: 1 1 auto;
  }
  .body.noexp {
    grid-template-columns: minmax(0, 1fr);
  }
  @media (max-width: 640px) {
    .body {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto minmax(0, 1fr);
      height: clamp(420px, 75vh, 720px);
    }
    .explorer {
      max-height: 34vh;
      border-right: 0;
      border-bottom: 1px solid var(--border);
    }
  }

  .explorer {
    min-height: 0;
    overflow: auto;
    border-right: 1px solid var(--border);
    background: var(--surface-1);
    padding-bottom: var(--s-2);
  }
  .head {
    padding: var(--s-2) var(--s-3) var(--s-1);
  }
  .tree,
  .tree :global(ul) {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .row {
    --depth: 0;
    display: flex;
    align-items: center;
    min-height: 26px;
  }
  .row:hover,
  .row:focus-within {
    background: color-mix(in srgb, var(--text) 5%, transparent);
  }
  .row.current {
    background: color-mix(in srgb, var(--accent) 14%, transparent);
  }
  .rowmain {
    flex: 1 1 auto;
    display: flex;
    align-items: center;
    gap: var(--s-2);
    min-width: 0;
    padding: 2px var(--s-2) 2px calc(var(--s-3) + var(--depth) * 14px);
    border: 0;
    background: transparent;
    font-size: var(--fs-sm);
    text-align: left;
  }
  .rowmain:focus-visible {
    outline-offset: -2px;
  }
  .nm {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .chev {
    display: inline-block;
    width: 10px;
    color: var(--text-2);
    transform: rotate(90deg);
    transition: transform var(--dur) var(--ease);
  }
  .chev.closed {
    transform: none;
  }
  .entry {
    display: inline-flex;
    color: var(--ok);
  }
  .acts {
    display: flex;
    opacity: 0;
    padding-right: var(--s-1);
  }
  .row:hover .acts,
  .row:focus-within .acts {
    opacity: 1;
  }
  @media (hover: none) {
    .acts {
      opacity: 1;
    }
  }
  .act {
    display: inline-flex;
    padding: 4px;
    border: 0;
    border-radius: var(--r-1);
    background: transparent;
    color: var(--text-2);
  }
  .act:hover {
    color: var(--text);
    background: color-mix(in srgb, var(--text) 10%, transparent);
  }
  .ft {
    flex: none;
    min-width: 26px;
    padding: 0 3px;
    border-radius: 3px;
    font-family: var(--font-mono);
    font-size: 9px;
    font-weight: 600;
    line-height: 15px;
    text-align: center;
    color: var(--text-2);
    background: color-mix(in srgb, var(--text) 8%, transparent);
  }
  .ft-python {
    color: var(--syn-def);
  }
  .ft-cpp {
    color: var(--syn-type);
  }
  .namebox {
    --depth: 0;
    padding: 2px var(--s-2) 2px calc(var(--s-3) + var(--depth) * 14px);
  }
  .namebox input {
    width: 100%;
    padding: 2px var(--s-2);
    border: 1px solid var(--accent);
    border-radius: var(--r-1);
    background: var(--ed-bg);
    font-size: var(--fs-sm);
  }
  .namebox input[aria-invalid='true'] {
    border-color: var(--err);
  }
  .perr {
    margin: var(--s-1) var(--s-3);
    color: var(--err);
    font-size: var(--fs-label);
    line-height: 1.4;
  }

  .main {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }
  .tabs {
    flex: none;
    border-bottom: 1px solid var(--border);
    background: var(--surface-1);
    overflow-x: auto;
  }
  .tabs ul {
    display: flex;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .tab {
    display: flex;
    align-items: center;
    border-right: 1px solid var(--border);
    border-top: 2px solid transparent;
    color: var(--text-2);
  }
  .tab.on {
    border-top-color: var(--accent);
    background: var(--ed-bg);
    color: var(--text);
  }
  .tabmain {
    display: flex;
    align-items: center;
    gap: var(--s-2);
    padding: var(--s-1) var(--s-1) var(--s-1) var(--s-3);
    border: 0;
    background: transparent;
    color: inherit;
    font-size: var(--fs-sm);
    white-space: nowrap;
  }
  .tabmain:focus-visible,
  .tabx:focus-visible {
    outline-offset: -2px;
  }
  .tabx {
    display: inline-flex;
    margin-right: var(--s-1);
    padding: 3px;
    border: 0;
    border-radius: var(--r-1);
    background: transparent;
    color: var(--text-2);
  }
  .tabx:hover {
    color: var(--text);
    background: color-mix(in srgb, var(--text) 10%, transparent);
  }
  .edbox {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
    background: var(--ed-bg);
  }
  .empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--s-2);
    height: 100%;
    padding: var(--s-4);
    text-align: center;
    color: var(--text-2);
  }
  .empty strong {
    color: var(--text);
  }
  .empty p {
    max-width: 46ch;
    font-size: var(--fs-sm);
  }
  .emptyacts {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: var(--s-2);
    margin-top: var(--s-2);
  }
  .dropzone {
    position: absolute;
    inset: var(--s-2);
    z-index: 5;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--s-2);
    border: 2px dashed var(--accent);
    border-radius: var(--r-2);
    background: color-mix(in srgb, var(--accent) 10%, var(--ed-bg));
    color: var(--text);
    pointer-events: none;
  }

  .problems {
    flex: none;
    max-height: 30%;
    overflow: auto;
    border-top: 1px solid var(--border);
    background: var(--surface-1);
  }
  .phead {
    display: flex;
    align-items: center;
    gap: var(--s-2);
    width: 100%;
    padding: var(--s-1) var(--s-3);
    border: 0;
    background: transparent;
    text-align: left;
  }
  .count {
    min-width: 18px;
    padding: 0 5px;
    border-radius: 9px;
    background: color-mix(in srgb, var(--text) 10%, transparent);
    color: var(--text);
    text-align: center;
  }
  .count.bad {
    background: var(--err);
    color: var(--on-status);
  }
  .pnone {
    padding: 0 var(--s-3) var(--s-2);
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  .plist {
    list-style: none;
    margin: 0;
    padding: 0 0 var(--s-1);
  }
  .pitem {
    display: flex;
    align-items: center;
    gap: var(--s-2);
    width: 100%;
    padding: 2px var(--s-3);
    border: 0;
    background: transparent;
    color: var(--text);
    font-size: var(--fs-sm);
    text-align: left;
  }
  .pitem :global(svg) {
    color: var(--err);
  }
  .pitem:hover {
    background: color-mix(in srgb, var(--text) 6%, transparent);
  }
  .ploc {
    color: var(--text-2);
    font-size: var(--fs-label);
  }

  .status {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px var(--s-4);
    padding: 3px var(--s-3);
    border-top: 1px solid var(--border-strong);
    background: var(--surface-2);
    color: var(--text-2);
    font-size: var(--fs-label);
  }
  .status .bad,
  .draft.bad {
    color: var(--err);
  }
  .draft {
    display: inline-flex;
    align-items: center;
    gap: var(--s-1);
  }
  .remember {
    display: inline-flex;
    align-items: center;
    gap: var(--s-1);
    padding: 0 var(--s-1);
    border: 1px solid var(--border-strong);
    border-radius: var(--r-1);
    background: transparent;
    color: var(--text-2);
    font: inherit;
  }
  .remember:hover {
    color: var(--text);
    border-color: var(--accent);
  }
  .hint {
    padding: var(--s-2) var(--s-3);
    border-top: 1px solid var(--border);
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .ws.max .hint {
    display: none;
  }
</style>

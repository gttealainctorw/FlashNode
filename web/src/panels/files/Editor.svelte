<script lang="ts">
  /** Text editor in a modal: a monospace textarea, save = writeFile (verified), Ctrl+S, discard confirmation. */
  import Button from '../../design/Button.svelte';
  import Dialog from '../../design/Dialog.svelte';
  import Icon from '../../design/Icon.svelte';
  import { formatBytes } from '../../lib/offsets';
  import { t } from '../../state/i18n.svelte';
  import type { FilesModel } from './filesModel.svelte';
  import { dialogs } from './dialogs.svelte';
  import type { RunnerModel } from './runnerModel.svelte';

  let { model, runner }: { model: FilesModel; runner: RunnerModel } = $props();

  let open = $state(false);
  const ed = $derived(model.editor);
  const dirty = $derived(ed !== undefined && ed.text !== ed.original);
  const isPy = $derived(ed !== undefined && /\.py$/i.test(ed.path));
  const bytes = $derived(ed ? new TextEncoder().encode(ed.text).length : 0);

  $effect(() => {
    open = model.editor !== undefined;
  });

  async function requestClose(): Promise<void> {
    if (dirty) {
      const discard = await dialogs.confirm({
        title: t('mpy.editor.discard_title'),
        body: t('mpy.editor.discard_body'),
        items: ed ? [ed.path] : [],
        confirmLabel: t('mpy.editor.discard_confirm'),
        danger: true,
      });
      if (!discard) {
        open = true;
        return;
      }
    }
    model.closeEditor();
  }

  function onkeydown(event: KeyboardEvent): void {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      void model.saveEditor();
    }
  }

  async function saveAndRun(): Promise<void> {
    const path = ed?.path;
    if (!path || !(await model.saveEditor())) return;
    model.closeEditor();
    void runner.runPath(path, path);
  }
</script>

<Dialog bind:open title={ed?.path ?? ''} closeLabel={t('mpy.common.close')} size="lg" onclose={() => void requestClose()}>
  {#if ed}
    <div class="ed">
      {#if model.problem}
        <p class="err" role="alert"><Icon name="alert" size={16} /> {t(model.problem.key, model.problem.params)}</p>
      {/if}
      <label class="sr-only" for="mpy-editor">{t('mpy.editor.label', { name: ed.path })}</label>
      <textarea
        id="mpy-editor"
        class="area mono"
        bind:value={ed.text}
        spellcheck={false}
        autocapitalize="off"
        autocomplete="off"
        wrap="off"
        {onkeydown}
        disabled={ed.saving}
      ></textarea>
      <p class="meta mono tnum" aria-live="polite">
        {formatBytes(bytes)}{dirty ? ` · ${t('mpy.editor.unsaved')}` : ` · ${t('mpy.editor.saved')}`}
      </p>
    </div>
  {/if}
  {#snippet footer()}
    <Button variant="ghost" onclick={() => void requestClose()}>{t('mpy.common.close')}</Button>
    {#if isPy}
      <Button icon="play" disabled={!ed || ed.saving || runner.busy} onclick={() => void saveAndRun()}>{t('mpy.editor.save_run')}</Button>
    {/if}
    <Button variant="primary" icon="save" kbd="Ctrl S" loading={ed?.saving ?? false} disabled={!dirty} onclick={() => void model.saveEditor()}>{t('mpy.editor.save')}</Button>
  {/snippet}
</Dialog>

<style>
  .ed {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
  }
  .area {
    width: 100%;
    min-height: min(52vh, 480px);
    padding: var(--s-3);
    border: 1px solid var(--control-border);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
    box-shadow: var(--shadow-inset);
    color: var(--text);
    font-size: 13px;
    line-height: 1.5;
    tab-size: 4;
    resize: vertical;
    white-space: pre;
    overflow: auto;
  }
  .meta {
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  .err {
    display: flex;
    gap: var(--s-2);
    color: var(--err);
    font-size: var(--fs-sm);
  }
</style>

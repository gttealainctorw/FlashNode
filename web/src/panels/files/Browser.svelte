<script lang="ts">
  /** File browser: breadcrumb, free-space bar, list with actions, drag and drop (files and folders) with progress. */
  import Button from '../../design/Button.svelte';
  import Card from '../../design/Card.svelte';
  import Icon from '../../design/Icon.svelte';
  import Progress from '../../design/Progress.svelte';
  import { canPickDirectory, collectDropped, fromFileList, pickDirectory } from '../../lib/drop';
  import type { DirEntry } from '../../lib/mpy';
  import { formatBytes } from '../../lib/offsets';
  import { t } from '../../state/i18n.svelte';
  import type { FilesModel } from './filesModel.svelte';
  import type { RunnerModel } from './runnerModel.svelte';

  let { model, runner }: { model: FilesModel; runner: RunnerModel } = $props();

  let over = $state(false);
  let filesInput: HTMLInputElement | undefined = $state();
  let folderInput: HTMLInputElement | undefined = $state();

  const used = $derived(model.usage ? model.usage.used / Math.max(1, model.usage.total) : 0);
  const lowSpace = $derived(model.usage ? model.usage.free < Math.max(16 * 1024, model.usage.total * 0.05) : false);
  const locked = $derived(model.busy || runner.busy);
  const t_ = $derived(model.transfer);

  async function onDrop(event: DragEvent): Promise<void> {
    event.preventDefault();
    over = false;
    if (!event.dataTransfer || locked) return;
    await model.upload(await collectDropped(event.dataTransfer));
  }

  async function chooseFolder(): Promise<void> {
    if (canPickDirectory()) {
      try {
        await model.upload(await pickDirectory());
      } catch (e) {
        if ((e as { name?: string }).name !== 'AbortError') throw e;
      }
    } else {
      folderInput?.click();
    }
  }

  const isPython = (e: DirEntry): boolean => e.type === 'file' && /\.py$/i.test(e.name);

  function onkey(event: KeyboardEvent, entry: DirEntry): void {
    if (event.key === 'Delete' && !locked) {
      event.preventDefault();
      void model.remove(entry);
    } else if (event.key === 'F2' && !locked) {
      event.preventDefault();
      void model.rename(entry);
    }
  }
</script>

<Card eyebrow={t('mpy.files.eyebrow')} title={t('mpy.files.title')}>
  {#snippet actions()}
    <Button size="sm" icon="refresh" disabled={model.listing || model.busy} aria-label={t('mpy.files.refresh')} title={t('mpy.files.refresh')} onclick={() => void model.refresh()} />
    <Button size="sm" icon="plus" disabled={locked} onclick={() => void model.createFile()}>{t('mpy.files.new_file')}</Button>
    <Button size="sm" icon="project" disabled={locked} onclick={() => void model.mkdir()}>{t('mpy.files.new_folder')}</Button>
  {/snippet}

  <nav class="crumbs" aria-label={t('mpy.files.path')}>
    <ol>
      {#each model.crumbs as c, i (c.path)}
        <li>
          {#if i > 1}<span class="sep" aria-hidden="true">/</span>{/if}
          {#if i === model.crumbs.length - 1}
            <span class="here mono" aria-current="page">{c.name}</span>
          {:else}
            <button type="button" class="crumb mono" disabled={locked} onclick={() => void model.go(c.path)}>{c.name}</button>
          {/if}
        </li>
      {/each}
    </ol>
    {#if model.cwd !== '/'}
      <Button size="sm" variant="ghost" icon="chevron-right" disabled={locked} onclick={() => void model.up()}>{t('mpy.files.up')}</Button>
    {/if}
  </nav>

  {#if model.usage}
    <Progress label={t('mpy.files.space')} fraction={used} tone={lowSpace ? 'err' : 'accent'}>
      <span class="space mono tnum">{t('mpy.files.space_detail', { free: formatBytes(model.usage.free), total: formatBytes(model.usage.total) })}</span>
    </Progress>
    {#if lowSpace}<p class="warn" role="status"><Icon name="alert" size={16} /> {t('mpy.files.space_low')}</p>{/if}
  {/if}

  {#if model.problem}
    <p class="err" role="alert"><Icon name="alert" size={16} /> {t(model.problem.key, model.problem.params)}</p>
  {/if}

  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="zone"
    class:over
    ondragover={(e) => {
      e.preventDefault();
      if (!locked) over = true;
    }}
    ondragleave={() => (over = false)}
    ondrop={(e) => void onDrop(e)}
  >
    {#if t_}
      <div class="transfer" aria-live="polite">
        <p class="sr-only">{t(t_.kind === 'upload' ? 'mpy.files.uploading' : 'mpy.files.downloading', { i: t_.index + 1, n: t_.count, name: t_.path })}</p>
        <Progress label={t(t_.kind === 'upload' ? 'mpy.files.uploading' : 'mpy.files.downloading', { i: t_.index + 1, n: t_.count, name: t_.path })} fraction={t_.bytesTotal > 0 ? t_.bytesDone / t_.bytesTotal : 0}>
          <span class="space mono tnum">{formatBytes(t_.bytesDone)} / {formatBytes(t_.bytesTotal)}</span>
        </Progress>
        <Button size="sm" variant="danger" icon="x" onclick={() => model.cancelTransfer()}>{t('mpy.common.cancel')}</Button>
      </div>
    {/if}

    {#if model.listing && !model.loadedOnce}
      <p class="muted" role="status">{t('mpy.files.loading')}</p>
    {:else if model.entries.length === 0}
      <div class="empty">
        <Icon name="upload" size={24} />
        <strong>{t('mpy.files.empty')}</strong>
        <span class="muted">{t('mpy.files.drop_hint')}</span>
      </div>
    {:else}
      <ul class="list" aria-label={t('mpy.files.list_label', { path: model.cwd })}>
        {#each model.entries as entry (entry.path)}
          <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
          <li class="row" onkeydown={(e) => onkey(e, entry)}>
            <button type="button" class="name" disabled={locked && entry.type === 'dir'} onclick={() => (entry.type === 'dir' ? void model.go(entry.path) : void model.edit(entry))} aria-label={entry.type === 'dir' ? t('mpy.files.open_dir', { name: entry.name }) : t('mpy.files.edit_file', { name: entry.name })}>
              <Icon name={entry.type === 'dir' ? 'project' : 'files'} size={16} />
              <span class="fname mono">{entry.name}{entry.type === 'dir' ? '/' : ''}</span>
              {#if entry.type === 'file'}<span class="fsize mono tnum">{formatBytes(entry.size)}</span>{/if}
            </button>
            <span class="acts">
              {#if isPython(entry)}
                <Button size="sm" variant="ghost" icon="play" disabled={locked} aria-label={t('mpy.files.run_named', { name: entry.name })} title={t('mpy.files.run')} onclick={() => void runner.runPath(entry.path, entry.path)} />
              {/if}
              {#if entry.type === 'file'}
                <Button size="sm" variant="ghost" icon="download" disabled={locked} aria-label={t('mpy.files.download_named', { name: entry.name })} title={t('mpy.files.download')} onclick={() => void model.download(entry)} />
              {/if}
              <Button size="sm" variant="ghost" icon="edit" disabled={locked} aria-label={t('mpy.files.rename_named', { name: entry.name })} title={t('mpy.files.rename')} onclick={() => void model.rename(entry)} />
              <Button size="sm" variant="ghost" icon="trash" disabled={locked} aria-label={t('mpy.files.delete_named', { name: entry.name })} title={t('mpy.files.delete')} onclick={() => void model.remove(entry)} />
            </span>
          </li>
        {/each}
      </ul>
    {/if}

    <div class="upload">
      <Button size="sm" icon="upload" disabled={locked} onclick={() => filesInput?.click()}>{t('mpy.files.upload_files')}</Button>
      <Button size="sm" icon="project" disabled={locked} onclick={() => void chooseFolder()}>{t('mpy.files.upload_folder')}</Button>
      <span class="muted hint">{t('mpy.files.drop_into', { path: model.cwd })}</span>
      <input bind:this={filesInput} class="sr-only" type="file" multiple tabindex="-1" aria-label={t('mpy.files.upload_files')} onchange={(e) => { void model.upload(fromFileList(e.currentTarget.files)); e.currentTarget.value = ''; }} />
      <input bind:this={folderInput} class="sr-only" type="file" multiple tabindex="-1" aria-label={t('mpy.files.upload_folder')} {...{ webkitdirectory: true }} onchange={(e) => { void model.upload(fromFileList(e.currentTarget.files)); e.currentTarget.value = ''; }} />
    </div>
  </div>
</Card>

<style>
  .crumbs {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--s-2);
  }
  ol {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-1);
    font-size: var(--fs-sm);
  }
  li {
    display: inline-flex;
    align-items: center;
    gap: var(--s-1);
  }
  .crumb {
    padding: 2px var(--s-1);
    border: 0;
    border-radius: var(--r-1);
    background: none;
    color: var(--accent-text);
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .crumb:disabled {
    color: var(--text-2);
    cursor: default;
  }
  .here {
    padding: 2px var(--s-1);
    font-weight: 600;
  }
  .sep {
    color: var(--text-2);
  }
  .space {
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  .muted,
  .hint {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .warn,
  .err {
    display: flex;
    gap: var(--s-2);
    align-items: flex-start;
    font-size: var(--fs-sm);
  }
  .warn {
    color: var(--warn);
  }
  .err {
    color: var(--err);
  }
  .zone {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
    padding: var(--s-3);
    border: 1.5px dashed var(--border-strong);
    border-radius: var(--r-2);
    background: var(--surface-sunken);
    transition: border-color var(--dur) var(--ease);
  }
  .zone.over {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 8%, var(--surface-sunken));
  }
  .transfer {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
    align-items: flex-start;
  }
  .transfer :global(.prog) {
    width: 100%;
  }
  .empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--s-1);
    padding: var(--s-5) var(--s-3);
    text-align: center;
    color: var(--text-2);
  }
  .empty strong {
    color: var(--text);
  }
  .list {
    display: flex;
    flex-direction: column;
    border: 1px solid var(--border);
    border-radius: var(--r-1);
    background: var(--surface-1);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--s-1) var(--s-2);
    padding: var(--s-1) var(--s-2);
    border-bottom: 1px solid var(--border);
  }
  .row:last-child {
    border-bottom: 0;
  }
  .name {
    display: flex;
    flex: 1 1 14ch;
    align-items: center;
    gap: var(--s-2);
    min-width: 0;
    min-height: 36px;
    padding: 0 var(--s-1);
    border: 0;
    border-radius: var(--r-1);
    background: none;
    color: var(--text);
    text-align: left;
  }
  .name:hover:not(:disabled) {
    background: var(--surface-2);
  }
  .fname {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--fs-sm);
  }
  .fsize {
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  .acts {
    display: inline-flex;
    gap: 0;
    margin-left: auto;
  }
  .upload {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-2);
  }
</style>

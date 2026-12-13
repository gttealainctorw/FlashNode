<script lang="ts">
  /** Step 1: where the project comes from (GitHub URL, ZIP, folder, the code editor) plus examples and the offline demo. */
  import Button from '../../design/Button.svelte';
  import Card from '../../design/Card.svelte';
  import Field from '../../design/Field.svelte';
  import Icon from '../../design/Icon.svelte';
  import Input from '../../design/Input.svelte';
  import Progress from '../../design/Progress.svelte';
  import Segmented from '../../design/Segmented.svelte';
  import type { SegmentOption } from '../../design/types';
  import { REPO_EXAMPLES } from '../../lib/repo';
  import { i18n, t } from '../../state/i18n.svelte';
  import { hasContent } from '../../lib/editor/workspace';
  import { editor, openSnapshot } from '../../state/editor.svelte';
  import DialogHost from '../files/DialogHost.svelte';
  import { dialogs } from '../files/dialogs.svelte';
  import { cancelLoad, loadDemo, loadFolder, loadGithub, loadZip, proj, type SourceKind } from '../../state/project.svelte';
  import Workspace from '../editor/Workspace.svelte';
  import { hrefFor } from '../../state/router.svelte';
  import { board } from '../../state/sessions.svelte';
  import { problemMsg } from './format';

  let over = $state(false);
  let zipInput: HTMLInputElement | undefined = $state();
  let folderInput: HTMLInputElement | undefined = $state();

  const loading = $derived(proj.phase === 'loading');
  const demoMode = $derived(board.info?.simulated === true || (typeof location !== 'undefined' && new URLSearchParams(location.search).has('demo')));
  const options = $derived<SegmentOption<string>[]>([
    { value: 'github', label: t('project.source.github'), icon: 'repo' },
    { value: 'zip', label: t('project.source.zip'), icon: 'download' },
    { value: 'folder', label: t('project.source.folder'), icon: 'files' },
    { value: 'editor', label: t('project.source.editor'), icon: 'edit' },
  ]);
  const resetTime = $derived(proj.rate?.resetAt !== undefined ? new Date(proj.rate.resetAt).toLocaleTimeString(i18n.lang, { hour: '2-digit', minute: '2-digit' }) : undefined);

  function submitUrl(event: SubmitEvent): void {
    event.preventDefault();
    void loadGithub(proj.url);
  }

  function openExample(url: string): void {
    proj.source = 'github';
    proj.url = url;
    void loadGithub(url);
  }

  function onDrop(event: DragEvent): void {
    event.preventDefault();
    over = false;
    const file = Array.from(event.dataTransfer?.files ?? []).find((f) => /\.zip$/i.test(f.name));
    if (file) void loadZip(file);
  }

  const exampleLabel = (id: string): string => t(`project.example.${id}`);

  // "Edit in the editor": a project loaded from GitHub / ZIP / folder / a demo, opened as text files.
  const canEdit = $derived(proj.snapshot !== undefined && proj.snapshot.source.type !== 'paste' && !loading);
  let opened = $state<{ files: number; skipped: number } | undefined>(undefined);

  // A message about the previous project would be stale once another one is loaded.
  $effect(() => {
    void proj.snapshot;
    opened = undefined;
  });

  async function editInEditor(): Promise<void> {
    const snapshot = proj.snapshot;
    if (!snapshot) return;
    // Never drop the user's own code silently: the editor holds one workspace.
    if (hasContent(editor.ws)) {
      const ok = await dialogs.confirm({
        title: t('project.open_in_editor.replace_title'),
        body: t('project.open_in_editor.replace_body'),
        items: editor.ws.files.map((f) => f.path).slice(0, 12),
        confirmLabel: t('project.open_in_editor'),
        danger: true,
      });
      if (!ok) return;
    }
    const result = await openSnapshot(snapshot);
    opened = result;
    if (result.files > 0) proj.source = 'editor';
  }
</script>

<Card eyebrow={t('project.source.eyebrow')} title={t('project.source.title')}>
  <div class="src">
    <Segmented label={t('project.source.label')} value={proj.source} {options} disabled={loading} onchange={(v) => (proj.source = v as SourceKind)} />

    {#if proj.source === 'github'}
      <form class="url" onsubmit={submitUrl}>
        <Field label={t('project.url.label')} hint={t('project.url.hint')}>
          {#snippet children({ id, describedby })}
            <div class="urlrow">
              <Input {id} mono bind:value={proj.url} placeholder="https://github.com/usuario/repositorio" autocomplete="off" spellcheck={false} disabled={loading} aria-describedby={describedby} />
              <Button type="submit" variant="primary" icon="search" disabled={loading || !proj.url.trim()}>{t('project.analyze')}</Button>
            </div>
          {/snippet}
        </Field>
      </form>
      <p class="muted token">
        <Icon name="info" size={16} />
        <span>{t('project.token.note')} <a href={hrefFor('settings')}>{t('project.token.link')}</a></span>
      </p>
    {:else if proj.source === 'zip'}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class="drop"
        class:over
        ondragover={(e) => {
          e.preventDefault();
          over = true;
        }}
        ondragleave={() => (over = false)}
        ondrop={onDrop}
      >
        <Icon name="upload" size={24} />
        <strong>{t('project.zip.drop')}</strong>
        <span class="muted">{t('project.zip.hint')}</span>
        <Button size="sm" icon="files" disabled={loading} onclick={() => zipInput?.click()}>{t('project.zip.choose')}</Button>
        <input
          bind:this={zipInput}
          class="sr-only"
          type="file"
          accept=".zip,application/zip"
          tabindex="-1"
          aria-label={t('project.zip.choose')}
          onchange={(e) => {
            const f = e.currentTarget.files?.[0];
            if (f) void loadZip(f);
            e.currentTarget.value = '';
          }}
        />
      </div>
    {:else if proj.source === 'folder'}
      <div class="drop">
        <Icon name="files" size={24} />
        <strong>{t('project.folder.title')}</strong>
        <span class="muted">{t('project.folder.hint')}</span>
        <Button size="sm" icon="files" disabled={loading} onclick={() => folderInput?.click()}>{t('project.folder.choose')}</Button>
        <input
          bind:this={folderInput}
          class="sr-only"
          type="file"
          multiple
          tabindex="-1"
          aria-label={t('project.folder.choose')}
          {...{ webkitdirectory: true }}
          onchange={(e) => {
            const list = e.currentTarget.files;
            if (list && list.length > 0) void loadFolder(list);
            e.currentTarget.value = '';
          }}
        />
      </div>
    {:else}
      <Workspace />
    {/if}

    {#if canEdit}
      <div class="row">
        <Button size="sm" icon="edit" onclick={() => void editInEditor()}>{t('project.open_in_editor')}</Button>
      </div>
    {/if}
    {#if opened && opened.files > 0 && proj.source === 'editor'}
      <p class="muted" role="status">
        {t('project.open_in_editor.done', { n: opened.files })}{opened.skipped > 0 ? ' ' + t('project.open_in_editor.skipped', { n: opened.skipped }) : ''}
      </p>
    {:else if opened && opened.files === 0 && canEdit}
      <p class="muted" role="status">{t('project.open_in_editor.none')}</p>
    {/if}

    {#if loading}
      <div class="status" role="status">
        <Progress label={t(proj.stage)} fraction={0} indeterminate />
        <Button size="sm" variant="ghost" icon="x" onclick={cancelLoad}>{t('project.cancel')}</Button>
      </div>
    {/if}

    {#if proj.phase === 'error' && proj.error}
      <p class="err" role="alert"><Icon name="alert" size={18} /> <span>{problemMsg(proj.error)}</span></p>
    {/if}

    {#if proj.source === 'github' && proj.rate && proj.rate.remaining !== undefined && proj.rate.remaining < 15}
      <p class="muted" role="note">
        <Icon name="info" size={16} />
        {proj.rate.remaining === 0 ? t('project.rate.empty', { time: resetTime ?? '?' }) : t('project.rate.low', { n: proj.rate.remaining })}
      </p>
    {/if}

    <section class="examples" aria-label={t('project.examples.title')}>
      <h4 class="label">{t('project.examples.title')}</h4>
      <ul class="exlist">
        {#each REPO_EXAMPLES as ex (ex.id)}
          <li>
            <button type="button" class="ex" disabled={loading} onclick={() => openExample(ex.url)}>
              <span class="exname mono">{exampleLabel(ex.id)}</span>
              <span class="exdesc">{t(`project.example.${ex.id}.desc`)}</span>
            </button>
          </li>
        {/each}
        <li>
          <button type="button" class="ex demo" class:primary={demoMode} disabled={loading} onclick={() => void loadDemo('release')}>
            <span class="exname">{t('project.demo.release')}</span>
            <span class="exdesc">{t('project.demo.release.desc')}</span>
          </button>
        </li>
        <li>
          <button type="button" class="ex demo" class:primary={demoMode} disabled={loading} onclick={() => void loadDemo('mpy')}>
            <span class="exname">{t('project.demo.mpy')}</span>
            <span class="exdesc">{t('project.demo.mpy.desc')}</span>
          </button>
        </li>
      </ul>
    </section>
  </div>
</Card>

<DialogHost />

<style>
  .src {
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
  }
  .urlrow {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: var(--s-2);
    align-items: start;
  }
  @media (max-width: 480px) {
    .urlrow {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .muted {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .token {
    display: flex;
    gap: var(--s-2);
    align-items: flex-start;
  }
  .drop {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--s-2);
    padding: var(--s-6) var(--s-4);
    border: 1px dashed var(--control-border);
    border-radius: var(--r-2);
    background: var(--surface-sunken);
    text-align: center;
  }
  .drop.over {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 6%, var(--surface-sunken));
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-3);
    align-items: center;
  }
  .status {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
    align-items: flex-start;
  }
  .status :global(.prog) {
    align-self: stretch;
  }
  .err {
    display: flex;
    gap: var(--s-2);
    color: var(--err);
    font-size: var(--fs-sm);
  }
  .exlist {
    list-style: none;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
    gap: var(--s-2);
  }
  .ex {
    display: flex;
    flex-direction: column;
    gap: 2px;
    width: 100%;
    height: 100%;
    padding: var(--s-2) var(--s-3);
    border: 1px solid var(--border-strong);
    border-radius: var(--r-1);
    background: var(--surface-2);
    color: var(--text);
    text-align: left;
  }
  .ex:hover:not(:disabled) {
    border-color: var(--accent);
  }
  .ex:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .ex.primary {
    border-color: var(--accent);
  }
  .exname {
    font-size: var(--fs-sm);
    font-weight: 400;
    overflow-wrap: anywhere;
  }
  .exdesc {
    color: var(--text-2);
    font-size: var(--fs-label);
    line-height: 1.35;
  }
  .examples {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
  }
</style>

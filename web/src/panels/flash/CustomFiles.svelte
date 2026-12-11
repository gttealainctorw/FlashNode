<script lang="ts">
  import Button from '../../design/Button.svelte';
  import Icon from '../../design/Icon.svelte';
  import Input from '../../design/Input.svelte';
  import { canPickDirectory, collectDropped, fromFileList, pickDirectory } from '../../lib/drop';
  import { suggestedOffsets } from '../../lib/image';
  import { formatBytes, formatOffset } from '../../lib/offsets';
  import { addEmptyRow, addFiles, clearRows, fw, MAX_ROWS, removeRow, setRowFile, setRowOffset } from '../../state/flash.svelte';
  import { t } from '../../state/i18n.svelte';
  import { board } from '../../state/sessions.svelte';
  import { problemText, shortHash } from './format';

  let over = $state(false);
  let filesInput: HTMLInputElement | undefined = $state();
  let folderInput: HTMLInputElement | undefined = $state();
  const target = $derived(board.info?.target);
  const suggestions = $derived(target ? suggestedOffsets(target) : []);

  async function onDrop(event: DragEvent): Promise<void> {
    event.preventDefault();
    over = false;
    if (!event.dataTransfer) return;
    await addFiles(await collectDropped(event.dataTransfer));
  }

  async function chooseFolder(): Promise<void> {
    if (canPickDirectory()) {
      try {
        await addFiles(await pickDirectory());
      } catch (e) {
        if ((e as { name?: string }).name !== 'AbortError') throw e;
      }
    } else {
      folderInput?.click();
    }
  }

  const roleLabel = (role: string): string => t(`custom.role.${role}`);
</script>

<div class="custom">
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="drop"
    class:over
    ondragover={(e) => {
      e.preventDefault();
      over = true;
    }}
    ondragleave={() => (over = false)}
    ondrop={(e) => void onDrop(e)}
  >
    <Icon name="upload" size={24} />
    <strong>{t('custom.drop')}</strong>
    <span class="hint">{t('custom.drop_hint')}</span>
    <div class="btns">
      <Button size="sm" icon="files" onclick={() => filesInput?.click()}>{t('custom.choose_files')}</Button>
      <Button size="sm" icon="project" onclick={() => void chooseFolder()}>{t('custom.choose_folder')}</Button>
    </div>
    <input bind:this={filesInput} class="sr-only" type="file" multiple tabindex="-1" aria-label={t('custom.choose_files')} onchange={(e) => { void addFiles(fromFileList(e.currentTarget.files)); e.currentTarget.value = ''; }} />
    <input bind:this={folderInput} class="sr-only" type="file" multiple tabindex="-1" aria-label={t('custom.choose_folder')} {...{ webkitdirectory: true }} onchange={(e) => { void addFiles(fromFileList(e.currentTarget.files)); e.currentTarget.value = ''; }} />
  </div>

  {#if fw.notices.length > 0}
    <ul class="notices" role="status">
      {#each fw.notices as n, i (i)}<li><Icon name="info" size={16} /> {problemText(n)}</li>{/each}
    </ul>
  {/if}

  {#if fw.rows.length === 0}
    <p class="empty">{t('custom.empty')}</p>
  {:else}
    <ul class="rows">
      {#each fw.rows as row (row.id)}
        <li class="row">
          <div class="rhead">
            <Icon name="files" size={16} />
            <span class="rname mono" title={row.name}>{row.name || t('custom.no_file')}</span>
            {#if row.size}<span class="rsize mono tnum">{formatBytes(row.size)}</span>{/if}
            <label class="pick">
              <span class="sr-only">{row.data ? t('custom.replace') : t('custom.choose')}</span>
              <Icon name="upload" size={16} />
              <input class="sr-only" type="file" onchange={(e) => { const f = e.currentTarget.files?.[0]; if (f) void setRowFile(row.id, f); e.currentTarget.value = ''; }} />
            </label>
            <Button variant="ghost" size="sm" icon="trash" aria-label={t('custom.remove_named', { name: row.name || '?' })} title={t('custom.remove_named', { name: row.name || '?' })} onclick={() => removeRow(row.id)} />
          </div>
          <div class="roff">
            <label class="label" for="off-{row.id}">{t('custom.offset')}</label>
            <Input id="off-{row.id}" mono placeholder="0x0" aria-label={t('custom.offset_for', { name: row.name || '?' })} value={row.offsetText} oninput={(e) => setRowOffset(row.id, e.currentTarget.value)} />
          </div>
          <div class="sugs" role="group" aria-label={t('custom.suggestions')}>
            {#each suggestions as s (s.offset)}
              <button type="button" class="sug" class:on={row.offsetText.trim().toLowerCase() === formatOffset(s.offset).toLowerCase()} onclick={() => setRowOffset(row.id, formatOffset(s.offset))}>
                <span class="mono">{formatOffset(s.offset)}</span> {roleLabel(s.role)}
              </button>
            {/each}
          </div>
          {#if row.loading}<p class="muted" role="status">{t('custom.reading')}</p>{/if}
          {#if row.problem}<p class="bad" role="alert">{problemText({ key: row.problem.key, params: { name: row.name || '?', ...(row.problem.params ?? {}) } })}</p>{/if}
          {#if row.missingPath && !row.problem}<p class="bad" role="alert">{t('row.missing', { name: row.missingPath })}</p>{/if}
          {#if row.sha256}<p class="hash mono" title={row.sha256}>SHA-256 {shortHash(row.sha256)}</p>{/if}
        </li>
      {/each}
    </ul>
    <div class="btns">
      <Button size="sm" icon="plus" disabled={fw.rows.length >= MAX_ROWS} onclick={addEmptyRow}>{t('custom.add_part')}</Button>
      <Button size="sm" variant="ghost" icon="trash" onclick={clearRows}>{t('custom.clear')}</Button>
    </div>
  {/if}
</div>

<style>
  .custom {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
  }
  .drop {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--s-2);
    padding: var(--s-5) var(--s-4);
    border: 1.5px dashed var(--control-border);
    border-radius: var(--r-2);
    background: var(--surface-sunken);
    text-align: center;
    color: var(--text-2);
    transition: border-color var(--dur) var(--ease);
  }
  .drop strong {
    color: var(--text);
  }
  .drop.over {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 8%, var(--surface-sunken));
  }
  .hint,
  .muted,
  .empty,
  .hash {
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  .btns {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
    justify-content: center;
  }
  .notices {
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  .notices li {
    display: flex;
    gap: var(--s-2);
    align-items: center;
  }
  .rows {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
  }
  .row {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
    padding: var(--s-3);
    border: 1px solid var(--border-strong);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
  }
  .rhead {
    display: flex;
    align-items: center;
    gap: var(--s-2);
    min-width: 0;
  }
  .rname {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--fs-sm);
  }
  .rsize {
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  .pick {
    position: relative;
    display: inline-flex;
    padding: var(--s-1);
    color: var(--text-2);
    cursor: pointer;
  }
  .pick:has(input:focus-visible) {
    outline: 2px solid var(--accent);
    border-radius: var(--r-1);
  }
  .roff {
    display: grid;
    grid-template-columns: auto minmax(0, 14ch);
    align-items: center;
    gap: var(--s-3);
  }
  .sugs {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-1);
  }
  .sug {
    padding: 0 var(--s-2);
    min-height: 24px;
    border: 1px solid var(--border-strong);
    border-radius: var(--r-1);
    background: transparent;
    color: var(--text-2);
    font-size: var(--fs-label);
  }
  .sug:hover,
  .sug.on {
    border-color: var(--accent);
    color: var(--text);
  }
  .bad {
    color: var(--err);
    font-size: var(--fs-sm);
  }
</style>

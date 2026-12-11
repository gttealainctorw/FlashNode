<script lang="ts">
  /** One board of the classroom: stage, progress, elapsed time, error, rename, notes and per-board actions. */
  import Badge from '../../design/Badge.svelte';
  import Button from '../../design/Button.svelte';
  import Input from '../../design/Input.svelte';
  import Progress from '../../design/Progress.svelte';
  import { fleet, reasonText, removeBoard, renameBoard, retryBoard, setBoardNotes, stopBoard, type BoardView } from '../../state/fleet.svelte';
  import { t } from '../../state/i18n.svelte';
  import { formatDuration, stageLabel, stepLabel } from './format';

  let { view }: { view: BoardView } = $props();
  const board = $derived(view.board);
  const uid = $props.id();

  let editing = $state(false);
  let draft = $state('');
  let notesOpen = $state(false);
  let notes = $state('');

  const active = $derived(board.stage === 'flashing' || board.stage === 'wifi' || board.stage === 'testing');
  const tone = $derived(board.stage === 'done' ? 'ok' : board.stage === 'failed' ? 'err' : active ? 'accent' : 'neutral');

  function startEdit(): void {
    draft = board.label;
    editing = true;
  }
  function commit(): void {
    if (editing) renameBoard(board.id, draft);
    editing = false;
  }
  function toggleNotes(): void {
    if (!notesOpen) notes = board.notes ?? '';
    else setBoardNotes(board.id, notes);
    notesOpen = !notesOpen;
  }
  function focusOnMount(node: HTMLElement): void {
    node.querySelector('input')?.focus();
  }
</script>

<li class="card" class:stuck={view.stuck} class:failed={board.stage === 'failed'} class:done={board.stage === 'done'}>
  <div class="top">
    {#if editing}
      <div class="rename" use:focusOnMount>
        <Input
          aria-label={t('fleet.board.rename')}
          maxlength={80}
          bind:value={draft}
          onblur={commit}
          onkeydown={(e) => {
            if (e.key === 'Enter') commit();
            else if (e.key === 'Escape') editing = false;
          }}
        />
      </div>
    {:else}
      <h4 class="name">{board.label}</h4>
      <Button size="sm" variant="ghost" icon="edit" aria-label={t('fleet.board.rename_named', { name: board.label })} onclick={startEdit} />
    {/if}
    <span class="stage"><Badge {tone}>{stageLabel(board.stage)}</Badge></span>
  </div>

  <p class="meta mono tnum">
    {board.chip ?? '-'}
    {#if board.mac}<span class="mac">{board.mac}</span>{/if}
  </p>

  {#if active}
    <Progress fraction={view.fraction} label={view.step ? stepLabel(view.step) : stageLabel(board.stage)} indeterminate={view.fraction === 0} />
  {/if}

  <p class="time tnum">
    {t('fleet.board.elapsed')}: <strong class="mono">{formatDuration(view.elapsedMs)}</strong>
    {#if view.stuck}<span class="stuck-note" role="status">{t('fleet.board.stuck')}</span>{/if}
  </p>

  {#if board.stage === 'failed' && board.error}
    <p class="err" role="alert">{reasonText(board.error)}</p>
  {/if}
  {#if board.testSummary}
    <p class="test">{t('fleet.board.tests', { passed: board.testSummary.passed, failed: board.testSummary.failed })}</p>
  {/if}
  {#if !view.connected && board.stage !== 'done'}
    <p class="warn">{t('fleet.board.disconnected')}</p>
  {/if}

  {#if notesOpen}
    <label class="label" for="{uid}-notes">{t('fleet.board.notes')}</label>
    <textarea id="{uid}-notes" class="notes" rows="2" maxlength="1000" bind:value={notes}></textarea>
  {:else if board.notes}
    <p class="note-text">{board.notes}</p>
  {/if}

  <div class="actions">
    {#if board.stage === 'failed' && view.connected && !fleet.running}
      <Button size="sm" icon="refresh" onclick={() => retryBoard(board.id)}>{t('fleet.board.retry')}</Button>
    {/if}
    {#if active}
      <Button size="sm" icon="stop" onclick={() => stopBoard(board.id)}>{t('fleet.board.stop')}</Button>
    {/if}
    <Button size="sm" variant="ghost" icon="edit" onclick={toggleNotes} aria-expanded={notesOpen}>{notesOpen ? t('fleet.board.notes_save') : t('fleet.board.notes_btn')}</Button>
    <Button size="sm" variant="ghost" icon="trash" disabled={active} aria-label={t('fleet.board.remove_named', { name: board.label })} onclick={() => void removeBoard(board.id)} />
  </div>
</li>

<style>
  .card {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
    padding: var(--s-3);
    border: 1px solid var(--border);
    border-radius: var(--r-1);
    background: var(--surface-1);
    min-width: 0;
  }
  .card.done {
    border-left: 3px solid var(--ok);
  }
  .card.failed {
    border-left: 3px solid var(--err);
  }
  .card.stuck {
    border-color: var(--warn);
    outline: 2px solid var(--warn);
    outline-offset: -2px;
  }
  .top {
    display: flex;
    align-items: center;
    gap: var(--s-2);
  }
  .name {
    flex: 0 1 auto;
    font-size: var(--fs-base);
    overflow-wrap: anywhere;
  }
  .rename {
    flex: 1;
  }
  .stage {
    margin-left: auto;
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .time {
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  .time strong {
    color: var(--text);
    font-weight: 500;
  }
  .stuck-note {
    margin-left: var(--s-2);
    color: var(--warn);
    font-weight: 500;
  }
  .err {
    color: var(--err);
    font-size: var(--fs-sm);
    overflow-wrap: anywhere;
  }
  .warn {
    color: var(--warn);
    font-size: var(--fs-sm);
  }
  .test,
  .note-text {
    font-size: var(--fs-sm);
    color: var(--text-2);
    overflow-wrap: anywhere;
  }
  .notes {
    width: 100%;
    padding: var(--s-2);
    border: 1px solid var(--control-border);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
    color: var(--text);
    font-size: var(--fs-sm);
    resize: vertical;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
    margin-top: auto;
  }
</style>

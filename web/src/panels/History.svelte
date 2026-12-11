<script lang="ts">
  /** History tab: every flash made in this browser, searchable, exportable and restorable. */
  import { onMount } from 'svelte';
  import Badge from '../design/Badge.svelte';
  import Button from '../design/Button.svelte';
  import Card from '../design/Card.svelte';
  import DataRow from '../design/DataRow.svelte';
  import Dialog from '../design/Dialog.svelte';
  import Field from '../design/Field.svelte';
  import Icon from '../design/Icon.svelte';
  import Input from '../design/Input.svelte';
  import Select from '../design/Select.svelte';
  import { toasts } from '../design/toast.svelte';
  import { filterRecords, HISTORY_OUTCOMES, type HistoryOutcome, type HistoryQuery, type HistoryRecord } from '../lib/fleet';
  import { reasonText } from '../state/fleet.svelte';
  import { deleteAll, deleteMatching, deleteRecord, exportHistoryCsv, exportHistoryJson, hist, importHistoryJson, initHistory, saveNotes } from '../state/history.svelte';
  import { t } from '../state/i18n.svelte';
  import { dayStart, formatDateTime, formatDuration, outcomeLabel } from './fleet/format';
  import Labels from './fleet/Labels.svelte';
  import RestoreBackup from './fleet/RestoreBackup.svelte';

  const PAGE = 100;
  let text = $state('');
  let outcome = $state('all');
  let from = $state('');
  let to = $state('');
  let limit = $state(PAGE);
  let selectedId = $state<string | undefined>();
  let notes = $state('');
  let importer: HTMLInputElement | undefined = $state();
  let confirm = $state<'matching' | 'all' | undefined>();
  let confirmOpen = $state(false);
  let showLabels = $state(false);

  onMount(() => void initHistory());

  const query = $derived<HistoryQuery>({
    ...(text.trim() ? { text: text.trim() } : {}),
    ...(outcome !== 'all' ? { outcome: outcome as HistoryOutcome } : {}),
    ...(dayStart(from) !== undefined ? { from: dayStart(from)! } : {}),
    ...(dayStart(to, true) !== undefined ? { to: dayStart(to, true)! } : {}),
  });
  const filtered = $derived(filterRecords(hist.records, query));
  const shown = $derived(filtered.slice(0, limit));
  const filtering = $derived(Object.keys(query).length > 0);
  const selected = $derived(filtered.find((r) => r.id === selectedId));
  const outcomeOptions = $derived([{ value: 'all', label: t('fleet.history.outcome_all') }, ...HISTORY_OUTCOMES.map((o) => ({ value: o, label: outcomeLabel(o) }))]);
  const labelItems = $derived(
    filtered
      .filter((r) => r.mac)
      .slice(0, 200)
      .map((r) => ({ mac: r.mac, chip: r.chip, firmware: r.firmwareName, date: new Date(r.startedAt).toISOString().slice(0, 10) })),
  );

  const tone = (o: HistoryOutcome): 'ok' | 'err' | 'warn' | 'neutral' => (o === 'ok' ? 'ok' : o === 'failed' ? 'err' : o === 'cancelled' ? 'warn' : 'neutral');

  function select(r: HistoryRecord): void {
    selectedId = r.id;
    notes = r.notes ?? '';
  }

  async function saveSelected(): Promise<void> {
    if (!selected) return;
    await saveNotes(selected.id, notes);
    toasts.push(t('fleet.history.notes_saved'), 'ok');
  }

  async function removeSelected(): Promise<void> {
    if (!selected) return;
    await deleteRecord(selected.id);
    selectedId = undefined;
  }

  async function runConfirmed(): Promise<void> {
    if (confirm === 'all') await deleteAll();
    else if (confirm === 'matching') await deleteMatching(query);
    confirmOpen = false;
    confirm = undefined;
    selectedId = undefined;
  }

  function ask(kind: 'matching' | 'all'): void {
    confirm = kind;
    confirmOpen = true;
  }

  async function onImport(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      const { added, skipped } = await importHistoryJson(await file.text());
      toasts.push(t('fleet.history.imported', { added, skipped }), 'ok');
    } catch {
      toasts.push(t('fleet.history.import_failed'), 'err');
    }
  }
</script>

<div class="history">
  <Card title={t('fleet.history.title')} eyebrow={t('tab.history')}>
    <p class="notice"><Icon name="shield" size={16} /> {t('fleet.history.local_notice')}</p>
    {#if hist.memoryOnly}
      <p class="notice warn" role="alert"><Icon name="alert" size={16} /> {t('fleet.history.memory_notice')}</p>
    {/if}
    {#if hist.error}<p class="notice warn" role="alert">{hist.error}</p>{/if}

    <div class="filters">
      <Field label={t('fleet.history.search')}>
        {#snippet children({ id })}
          <Input {id} type="search" autocomplete="off" placeholder={t('fleet.history.search_placeholder')} bind:value={text} oninput={() => (limit = PAGE)} />
        {/snippet}
      </Field>
      <Field label={t('fleet.history.outcome')}>
        {#snippet children({ id })}
          <Select {id} bind:value={outcome} options={outcomeOptions} />
        {/snippet}
      </Field>
      <Field label={t('fleet.history.from')}>
        {#snippet children({ id })}
          <Input {id} type="date" bind:value={from} />
        {/snippet}
      </Field>
      <Field label={t('fleet.history.to')}>
        {#snippet children({ id })}
          <Input {id} type="date" bind:value={to} />
        {/snippet}
      </Field>
    </div>

    <div class="bar">
      <p class="count tnum" role="status">{t('fleet.history.count', { shown: filtered.length, total: hist.records.length })}</p>
      <div class="actions">
        <Button size="sm" icon="download" disabled={filtered.length === 0} onclick={() => void exportHistoryCsv(query)}>{t('fleet.history.export_csv')}</Button>
        <Button size="sm" icon="save" disabled={filtered.length === 0} onclick={() => void exportHistoryJson(query)}>{t('fleet.history.export_json')}</Button>
        <Button size="sm" icon="upload" onclick={() => importer?.click()}>{t('fleet.history.import')}</Button>
        <input bind:this={importer} class="hidden-input" type="file" accept=".json,application/json" tabindex="-1" aria-label={t('fleet.history.import')} onchange={(e) => void onImport(e)} />
        <Button size="sm" variant="ghost" icon="trash" disabled={!filtering || filtered.length === 0} onclick={() => ask('matching')}>{t('fleet.history.delete_matching')}</Button>
        <Button size="sm" variant="ghost" icon="trash" disabled={hist.records.length === 0} onclick={() => ask('all')}>{t('fleet.history.delete_all')}</Button>
      </div>
    </div>

    {#if !hist.ready}
      <p class="empty">{t('fleet.history.loading')}</p>
    {:else if hist.records.length === 0}
      <p class="empty">{t('fleet.history.empty')}</p>
    {:else if filtered.length === 0}
      <p class="empty">{t('fleet.history.no_match')}</p>
    {:else}
      <ul class="list" aria-label={t('fleet.history.title')}>
        {#each shown as r (r.id)}
          <li>
            <button class="row" class:on={r.id === selectedId} aria-pressed={r.id === selectedId} onclick={() => select(r)}>
              <span class="when tnum">{formatDateTime(r.startedAt)}</span>
              <span class="mac mono tnum">{r.mac || '-'}</span>
              <span class="chip">{r.chip || '-'}</span>
              <span class="fw">{r.firmwareName || '-'}</span>
              <span class="out"><Badge tone={tone(r.outcome)}>{outcomeLabel(r.outcome)}</Badge></span>
            </button>
          </li>
        {/each}
      </ul>
      {#if filtered.length > shown.length}
        <div><Button size="sm" onclick={() => (limit += PAGE)}>{t('fleet.history.more', { n: filtered.length - shown.length })}</Button></div>
      {/if}
    {/if}
  </Card>

  {#if selected}
    <Card title={t('fleet.history.detail')} eyebrow={selected.mac || t('fleet.history.no_mac')}>
      <dl class="detail">
        <DataRow label={t('fleet.history.when')} value={formatDateTime(selected.startedAt)} mono={false} />
        <DataRow label={t('fleet.history.duration')} value={formatDuration(selected.durationMs)} />
        <DataRow label={t('fleet.labels.chip')} value={selected.chip} mono={false} />
        <DataRow label={t('fleet.history.firmware')} value={selected.firmwareName} mono={false} />
        <DataRow label="SHA-256" value={selected.firmwareSha256} />
        <DataRow label={t('fleet.history.source')} value={t(`fleet.source.${selected.source}`)} mono={false} />
        <DataRow label={t('fleet.fingerprint')} value={selected.recipeFingerprint?.slice(0, 16)} />
        <DataRow label={t('fleet.history.outcome')} value={outcomeLabel(selected.outcome)} mono={false} />
        {#if selected.testSummary}
          <DataRow label={t('fleet.history.tests')} value={t('fleet.board.tests', { passed: selected.testSummary.passed, failed: selected.testSummary.failed })} mono={false} />
        {/if}
        {#if selected.error}<DataRow label={t('fleet.history.error')} value={reasonText(selected.error)} mono={false} />{/if}
      </dl>
      <Field label={t('fleet.board.notes')}>
        {#snippet children({ id })}
          <textarea {id} class="area" rows="3" maxlength="2000" bind:value={notes}></textarea>
        {/snippet}
      </Field>
      <div class="actions">
        <Button size="sm" variant="primary" icon="save" onclick={() => void saveSelected()}>{t('fleet.history.save_notes')}</Button>
        <Button size="sm" variant="ghost" icon="trash" onclick={() => void removeSelected()}>{t('fleet.history.delete_one')}</Button>
      </div>
    </Card>
  {/if}

  <Card title={t('fleet.labels.title')} eyebrow={t('fleet.labels.eyebrow')}>
    <Button size="sm" icon="book" aria-expanded={showLabels} onclick={() => (showLabels = !showLabels)}>{showLabels ? t('fleet.labels.hide') : t('fleet.history.labels_for', { n: labelItems.length })}</Button>
    {#if showLabels}<Labels items={labelItems} />{/if}
  </Card>

  <RestoreBackup />
</div>

<Dialog bind:open={confirmOpen} title={t('fleet.history.confirm_title')} closeLabel={t('dialog.close')} size="sm">
  <p>{confirm === 'all' ? t('fleet.history.confirm_all', { n: hist.records.length }) : t('fleet.history.confirm_matching', { n: filtered.length })}</p>
  <p class="notice warn">{t('fleet.history.confirm_irreversible')}</p>
  {#snippet footer()}
    <Button onclick={() => (confirmOpen = false)}>{t('dialog.cancel')}</Button>
    <Button variant="danger" icon="trash" onclick={() => void runConfirmed()}>{t('fleet.history.confirm_delete')}</Button>
  {/snippet}
</Dialog>

<style>
  .history {
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
    max-width: 1000px;
  }
  .notice {
    display: flex;
    gap: var(--s-2);
    align-items: flex-start;
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .notice :global(svg) {
    flex: none;
    margin-top: 2px;
  }
  .notice.warn {
    color: var(--warn);
  }
  .filters {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
    gap: var(--s-3);
  }
  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--s-3);
  }
  .count {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
  }
  .empty {
    padding: var(--s-6);
    border: 1px dashed var(--border-strong);
    border-radius: var(--r-1);
    text-align: center;
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .list {
    container-type: inline-size;
    display: flex;
    flex-direction: column;
    border: 1px solid var(--border);
    border-radius: var(--r-1);
    overflow: hidden;
  }
  .list li + li {
    border-top: 1px solid var(--border);
  }
  .row {
    display: grid;
    grid-template-columns: 150px 150px 90px minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--s-3);
    width: 100%;
    min-height: 40px;
    padding: var(--s-2) var(--s-3);
    border: 0;
    background: var(--surface-1);
    color: var(--text);
    font-size: var(--fs-sm);
    text-align: left;
    cursor: pointer;
  }
  .row:hover {
    background: var(--surface-2);
  }
  .row.on {
    background: var(--surface-2);
    box-shadow: inset 3px 0 0 var(--accent);
  }
  .fw,
  .chip {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .detail {
    display: grid;
    gap: var(--s-1);
    margin-bottom: var(--s-3);
  }
  .area {
    width: 100%;
    padding: var(--s-2);
    border: 1px solid var(--control-border);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
    color: var(--text);
    font-size: var(--fs-sm);
    resize: vertical;
  }
  .hidden-input {
    position: absolute;
    width: 1px;
    height: 1px;
    opacity: 0;
    pointer-events: none;
  }
  @container (max-width: 640px) {
    .row {
      grid-template-columns: 1fr auto;
      grid-template-areas:
        'when out'
        'mac chip'
        'fw fw';
    }
    .when {
      grid-area: when;
    }
    .mac {
      grid-area: mac;
    }
    .chip {
      grid-area: chip;
    }
    .fw {
      grid-area: fw;
    }
    .out {
      grid-area: out;
    }
  }
</style>

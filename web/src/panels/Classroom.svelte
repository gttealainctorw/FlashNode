<script lang="ts">
  /** Classroom tab: one recipe, many boards, one screen. */
  import { onMount } from 'svelte';
  import Badge from '../design/Badge.svelte';
  import Button from '../design/Button.svelte';
  import Card from '../design/Card.svelte';
  import DataRow from '../design/DataRow.svelte';
  import Dialog from '../design/Dialog.svelte';
  import Field from '../design/Field.svelte';
  import Icon from '../design/Icon.svelte';
  import Input from '../design/Input.svelte';
  import Progress from '../design/Progress.svelte';
  import Select from '../design/Select.svelte';
  import Switch from '../design/Switch.svelte';
  import { buildTrustSummary, shortFingerprint } from '../lib/fleet';
  import { DEMO_CHIP_NAMES } from '../lib/session';
  import {
    addBoard,
    addDemoBoards,
    boardViews,
    canFlashAll,
    classroomName,
    classroomStats,
    clearRecipe,
    confirmPending,
    discardPending,
    dismissFailure,
    exportCsv,
    exportSession,
    failedCount,
    fleet,
    flashAll,
    importSession,
    initFleet,
    labelRows,
    renameClassroom,
    resetClassroom,
    retryFailed,
    setConcurrency,
    setWifi,
    startFleetClock,
    stopAll,
  } from '../state/fleet.svelte';
  import { t } from '../state/i18n.svelte';
  import { webSerialSupported, secureContext } from '../state/sessions.svelte';
  import BoardCard from './fleet/BoardCard.svelte';
  import { formatDuration } from './fleet/format';
  import Labels from './fleet/Labels.svelte';
  import RecipeFailure from './fleet/RecipeFailure.svelte';
  import RecipeLoader from './fleet/RecipeLoader.svelte';
  import RecipeReview from './fleet/RecipeReview.svelte';
  import ShareRecipe from './fleet/ShareRecipe.svelte';
  import TrustSummary from './fleet/TrustSummary.svelte';

  const uid = $props.id();
  onMount(() => {
    initFleet();
    return startFleetClock();
  });

  let showDetail = $state(false);
  let showShare = $state(false);
  let showLabels = $state(false);
  let demoOpen = $state(false);
  let demoChip = $state('ESP32-S3');
  let demoCount = $state('3');
  let demoFail = $state(false);
  let demoBusy = $state(false);
  let resetOpen = $state(false);
  let sessionPicker: HTMLInputElement | undefined = $state();
  let ssid = $state('');
  let password = $state('');

  const views = $derived(boardViews());
  const stats = $derived(classroomStats());
  const name = $derived(classroomName());
  const canUsb = $derived(webSerialSupported && secureContext);
  const summary = $derived(fleet.recipe ? buildTrustSummary(fleet.recipe) : undefined);
  const concurrencyOptions = [1, 2, 3, 4, 6, 8].map((n) => ({ value: String(n), label: String(n) }));
  const countOptions = [2, 3, 4, 5, 6, 8].map((n) => ({ value: String(n), label: String(n) }));
  const live = $derived(t('fleet.stats.live', { done: stats.byStage.done, failed: stats.byStage.failed, total: stats.total }));

  async function startDemo(): Promise<void> {
    demoBusy = true;
    try {
      await addDemoBoards({ chip: demoChip, count: Number(demoCount), failLast: demoFail });
      demoOpen = false;
    } finally {
      demoBusy = false;
    }
  }

  async function pickSession(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.size > 5_000_000) return;
    await importSession(await file.text());
  }
</script>

<div class="classroom">
  <Card title={t('fleet.recipe.title')} eyebrow="1">
    {#if fleet.failure}
      <RecipeFailure failure={fleet.failure} ondismiss={dismissFailure} />
    {/if}
    {#if fleet.pending}
      <RecipeReview pending={fleet.pending} onconfirm={confirmPending} oncancel={discardPending} />
    {:else if fleet.recipe && summary && fleet.fingerprint}
      <div class="recipe">
        <div class="recipe-head">
          <h4 class="rname">{fleet.recipe.name}</h4>
          <Badge tone={summary.risk === 'high' ? 'err' : summary.risk === 'medium' ? 'warn' : 'ok'}>{t(`fleet.risk.${summary.risk}`)}</Badge>
          {#if fleet.confirmed}<Badge tone="ok">{t('fleet.recipe.confirmed')}</Badge>{/if}
        </div>
        <dl class="facts">
          <DataRow label={t('fleet.fingerprint')} value={shortFingerprint(fleet.fingerprint)} />
          <DataRow label={t('fleet.recipe.chips')} value={fleet.recipe.chips?.join(', ') ?? t('fleet.recipe.any_chip')} mono={false} />
        </dl>
        {#if fleet.recipe.wifi === 'ask'}
          <div class="wifi">
            <p class="hint">{t('fleet.wifi.hint')}</p>
            <div class="wifi-fields">
              <Field label={t('fleet.wifi.ssid')}>
                {#snippet children({ id })}
                  <Input {id} autocomplete="off" maxlength={32} bind:value={ssid} oninput={() => setWifi(ssid, password)} />
                {/snippet}
              </Field>
              <Field label={t('fleet.wifi.password')} hint={t('fleet.wifi.password_hint')}>
                {#snippet children({ id })}
                  <Input {id} type="password" autocomplete="new-password" maxlength={63} bind:value={password} oninput={() => setWifi(ssid, password)} />
                {/snippet}
              </Field>
            </div>
          </div>
        {/if}
        <div class="row">
          <Button size="sm" icon="eye" aria-expanded={showDetail} onclick={() => (showDetail = !showDetail)}>{showDetail ? t('fleet.recipe.hide_detail') : t('fleet.recipe.show_detail')}</Button>
          <Button size="sm" icon="link" aria-expanded={showShare} onclick={() => (showShare = !showShare)}>{t('fleet.recipe.share')}</Button>
          <Button size="sm" variant="ghost" icon="x" disabled={fleet.running} onclick={clearRecipe}>{t('fleet.recipe.change')}</Button>
        </div>
        {#if showDetail}<TrustSummary {summary} fingerprint={fleet.fingerprint} />{/if}
      </div>
    {:else}
      <p class="lead">{t('fleet.recipe.lead')}</p>
      <RecipeLoader />
      <div class="row">
        <Button icon="edit" aria-expanded={showShare} onclick={() => (showShare = !showShare)}>{t('fleet.recipe.create')}</Button>
        <Button icon="play" onclick={() => (demoOpen = true)}>{t('fleet.demo.open')}</Button>
      </div>
    {/if}
  </Card>

  <Card title={t('fleet.room.title')} eyebrow="2">
    <div class="name-row">
      <Field label={t('fleet.room.name')}>
        {#snippet children({ id })}
          <Input {id} maxlength={80} value={name} onchange={(e) => renameClassroom((e.currentTarget as HTMLInputElement).value)} />
        {/snippet}
      </Field>
    </div>

    <div class="stats" role="group" aria-label={t('fleet.stats.title')}>
      <div class="stat"><span class="label">{t('fleet.stats.total')}</span><strong class="mono tnum">{stats.total}</strong></div>
      <div class="stat ok"><span class="label">{t('fleet.stage.done')}</span><strong class="mono tnum">{stats.byStage.done}</strong></div>
      <div class="stat"><span class="label">{t('fleet.stats.active')}</span><strong class="mono tnum">{stats.active}</strong></div>
      <div class="stat" class:bad={stats.byStage.failed > 0}><span class="label">{t('fleet.stage.failed')}</span><strong class="mono tnum">{stats.byStage.failed}</strong></div>
      <div class="stat"><span class="label">{t('fleet.stats.avg')}</span><strong class="mono tnum">{formatDuration(stats.avgDurationMs)}</strong></div>
    </div>
    <Progress fraction={stats.progress} label={t('fleet.stats.progress')} tone={stats.byStage.failed > 0 ? 'err' : stats.complete ? 'ok' : 'accent'} />
    <p class="sr-only" role="status" aria-live="polite">{live}</p>

    <div class="controls">
      <Button variant="primary" icon="flash" disabled={!canFlashAll()} onclick={flashAll}>{t('fleet.run.all')}</Button>
      <Button icon="refresh" disabled={fleet.running || failedCount() === 0} onclick={retryFailed}>{t('fleet.run.retry_failed')}</Button>
      <Button variant="danger" icon="stop" disabled={!fleet.running} onclick={stopAll}>{t('fleet.run.stop')}</Button>
      <Field label={t('fleet.run.concurrency')}>
        {#snippet children({ id })}
          <Select {id} value={String(fleet.concurrency)} options={concurrencyOptions} onchange={(e) => setConcurrency(Number((e.currentTarget as HTMLSelectElement).value))} />
        {/snippet}
      </Field>
    </div>
    {#if !fleet.confirmed}<p class="hint">{t('fleet.run.needs_recipe')}</p>{/if}

    <div class="controls">
      <Button icon="usb" disabled={!canUsb} onclick={() => void addBoard()}>{t('fleet.board.add')}</Button>
      <Button icon="play" onclick={() => (demoOpen = true)}>{t('fleet.demo.open')}</Button>
      {#if !canUsb}<span class="hint">{webSerialSupported ? t('secure.body') : t('support.body')}</span>{/if}
    </div>

    <p class="names-note"><Icon name="info" size={16} /> {t('fleet.names_notice')}</p>

    {#if views.length === 0}
      <p class="empty">{t('fleet.room.empty')}</p>
    {:else}
      <ul class="boards" aria-label={t('fleet.room.boards')}>
        {#each views as view (view.board.id)}
          <BoardCard {view} />
        {/each}
      </ul>
    {/if}

    <div class="controls export">
      <Button size="sm" icon="download" disabled={stats.total === 0} onclick={exportCsv}>{t('fleet.export.csv')}</Button>
      <Button size="sm" icon="save" disabled={stats.total === 0} onclick={exportSession}>{t('fleet.export.session')}</Button>
      <Button size="sm" icon="upload" disabled={fleet.running} onclick={() => sessionPicker?.click()}>{t('fleet.import.session')}</Button>
      <input bind:this={sessionPicker} id="{uid}-session" class="hidden-input" type="file" accept=".json,application/json" tabindex="-1" aria-label={t('fleet.import.session')} onchange={(e) => void pickSession(e)} />
      <Button size="sm" variant="ghost" icon="trash" disabled={fleet.running || stats.total === 0} onclick={() => (resetOpen = true)}>{t('fleet.room.reset')}</Button>
    </div>
  </Card>

  {#if showShare}
    <Card title={t('fleet.share.title')} eyebrow="3">
      <ShareRecipe initial={fleet.recipe} />
    </Card>
  {/if}

  <Card title={t('fleet.labels.title')} eyebrow={t('fleet.labels.eyebrow')}>
    <Button size="sm" icon="book" aria-expanded={showLabels} onclick={() => (showLabels = !showLabels)}>{showLabels ? t('fleet.labels.hide') : t('fleet.labels.show')}</Button>
    {#if showLabels}<Labels items={labelRows()} />{/if}
  </Card>
</div>

<Dialog bind:open={demoOpen} title={t('fleet.demo.title')} closeLabel={t('dialog.close')} size="sm">
  <div class="stack">
    <p class="hint">{t('fleet.demo.body')}</p>
    <Field label={t('demo.chip')}>
      {#snippet children({ id })}
        <Select {id} bind:value={demoChip} options={DEMO_CHIP_NAMES.map((n) => ({ value: n, label: n }))} />
      {/snippet}
    </Field>
    <Field label={t('fleet.demo.count')}>
      {#snippet children({ id })}
        <Select {id} bind:value={demoCount} options={countOptions} />
      {/snippet}
    </Field>
    <Switch bind:checked={demoFail} label={t('fleet.demo.fail')} hint={t('fleet.demo.fail_hint')} />
  </div>
  {#snippet footer()}
    <Button onclick={() => (demoOpen = false)}>{t('dialog.cancel')}</Button>
    <Button variant="primary" icon="play" loading={demoBusy} onclick={() => void startDemo()}>{t('demo.start')}</Button>
  {/snippet}
</Dialog>

<Dialog bind:open={resetOpen} title={t('fleet.room.reset_title')} closeLabel={t('dialog.close')} size="sm">
  <p>{t('fleet.room.reset_body')}</p>
  {#snippet footer()}
    <Button onclick={() => (resetOpen = false)}>{t('dialog.cancel')}</Button>
    <Button
      variant="danger"
      icon="trash"
      onclick={() => {
        resetClassroom();
        resetOpen = false;
      }}>{t('fleet.room.reset_confirm')}</Button
    >
  {/snippet}
</Dialog>

<style>
  .classroom {
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
    max-width: 1000px;
  }
  .lead,
  .hint {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .recipe,
  .stack {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
  }
  .recipe-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-3);
  }
  .rname {
    font-size: var(--fs-lg);
    overflow-wrap: anywhere;
  }
  .facts {
    display: grid;
    gap: var(--s-1);
  }
  .row,
  .controls {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: var(--s-3);
  }
  .controls.export {
    align-items: center;
    padding-top: var(--s-3);
    border-top: 1px solid var(--border);
  }
  .wifi {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
  }
  .wifi-fields {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
    gap: var(--s-3);
  }
  .name-row {
    max-width: 360px;
  }
  .stats {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(96px, 1fr));
    gap: var(--s-3);
  }
  .stat {
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
    padding: var(--s-2) var(--s-3);
    border: 1px solid var(--border);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
  }
  .stat strong {
    font-size: var(--fs-xl);
    font-weight: 500;
  }
  .stat.ok strong {
    color: var(--ok);
  }
  .stat.bad strong {
    color: var(--err);
  }
  .names-note {
    display: flex;
    gap: var(--s-2);
    align-items: flex-start;
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .names-note :global(svg) {
    flex: none;
    margin-top: 2px;
  }
  .empty {
    padding: var(--s-6);
    border: 1px dashed var(--border-strong);
    border-radius: var(--r-1);
    text-align: center;
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .boards {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr));
    gap: var(--s-3);
  }
  .hidden-input {
    position: absolute;
    width: 1px;
    height: 1px;
    opacity: 0;
    pointer-events: none;
  }
</style>

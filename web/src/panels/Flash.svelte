<script lang="ts">
  /** Flash tab: connection state, firmware choice, validation, options, run, log, workshop mode and reports. */
  import Button from '../design/Button.svelte';
  import Card from '../design/Card.svelte';
  import Icon from '../design/Icon.svelte';
  import Progress from '../design/Progress.svelte';
  import Segmented from '../design/Segmented.svelte';
  import Switch from '../design/Switch.svelte';
  import { connectBoard, exportReport, fw, problemFromError, setSource, setWorkshop } from '../state/flash.svelte';
  import { t } from '../state/i18n.svelte';
  import { board, secureContext, webSerialSupported } from '../state/sessions.svelte';
  import { ui } from '../state/ui.svelte';
  import CatalogList from './flash/CatalogList.svelte';
  import CustomFiles from './flash/CustomFiles.svelte';
  import FlashControls from './flash/FlashControls.svelte';
  import { problemText } from './flash/format';
  import LogConsole from './flash/LogConsole.svelte';
  import ValidationReport from './flash/ValidationReport.svelte';

  const session = $derived(board.active);
  const supported = $derived(webSerialSupported && secureContext);
  const failure = $derived(board.status === 'error' ? problemFromError(board.error, 'error.connect') : undefined);
  const sourceOptions = $derived([
    { value: 'catalog', label: t('firmware.catalog'), icon: 'chip' as const },
    { value: 'custom', label: t('firmware.custom'), icon: 'files' as const },
  ]);
</script>

<div class="flash">
  {#if !session}
    <Card title={t('flash.connect_title')} eyebrow={t('step.connect')}>
      <p class="lead">{t('flash.connect_body')}</p>
      {#if !supported}
        <p class="warn"><Icon name="alert" size={18} /> {webSerialSupported ? t('secure.body') : t('support.body')}</p>
      {/if}
      {#if fw.connectProblem}
        <p class="err" role="alert"><Icon name="alert" size={18} /> {problemText(fw.connectProblem)}</p>
      {/if}
      <div class="row">
        <Button variant="primary" icon="usb" kbd="D" disabled={!supported} onclick={() => void connectBoard()}>{t('landing.connect')}</Button>
        <Button icon="play" onclick={() => (ui.demo = true)}>{t('landing.demo')}</Button>
        <Button variant="ghost" icon="help" onclick={() => (ui.guides = true)}>{t('guide.notfound.title')}</Button>
      </div>
    </Card>
  {:else if board.status === 'connecting'}
    <Card title={t('board.connecting')} eyebrow={t('step.connect')}>
      <Progress label={t('board.connecting')} fraction={0} indeterminate />
      <p class="muted">{t('board.connecting_hint')}</p>
    </Card>
  {:else if board.status === 'error' || board.status === 'lost'}
    <Card title={board.status === 'lost' ? t('error.lost') : t('error.title')} eyebrow={t('step.connect')}>
      {#if failure}<p class="err" role="alert"><Icon name="alert" size={18} /> {problemText(failure)}</p>{/if}
      <p class="muted">{t('error.help')}</p>
      <div class="row">
        {#if board.status === 'error'}
          <Button variant="primary" icon="refresh" kbd="D" onclick={() => void session.detect().catch(() => undefined)}>{t('board.retry')}</Button>
        {/if}
        <Button icon="usb" onclick={() => void connectBoard()}>{t('board.other')}</Button>
        <Button variant="ghost" icon="help" onclick={() => (ui.guides = true)}>{t('guide.notfound.title')}</Button>
      </div>
    </Card>
  {:else}
    {#if board.simulated}
      <p class="simnote" role="note"><Icon name="info" size={16} /> {t('board.simulated')}</p>
    {/if}

    <Card title={t('firmware.title')} eyebrow="1">
      <Segmented label={t('firmware.source')} value={fw.source} options={sourceOptions} onchange={(v) => setSource(v as 'catalog' | 'custom')} />
      {#if fw.source === 'catalog'}<CatalogList />{:else}<CustomFiles />{/if}
    </Card>

    <Card title={t('report.title')} eyebrow="2">
      <ValidationReport />
    </Card>

    <Card title={t('flash.title')} eyebrow="3">
      <FlashControls {session} />
    </Card>

    <Card title={t('console.title')} eyebrow="LOG">
      <LogConsole {session} />
    </Card>

    <Card title={t('workshop.title')} eyebrow={t('workshop.eyebrow')}>
      <Switch checked={fw.workshop} label={t('workshop.label')} hint={t('workshop.hint')} onchange={(v) => setWorkshop(v)} />
      {#if fw.workshop}
        <p class="muted mono tnum">{t('workshop.count', { n: fw.workshopCount })}</p>
        <div class="row">
          <Button icon="usb" onclick={() => void connectBoard()}>{t('workshop.next')}</Button>
        </div>
      {/if}
      <div class="row">
        <Button size="sm" icon="download" disabled={fw.jobs.length === 0} onclick={exportReport}>{t('report.csv')}</Button>
        <span class="muted">{t('report.csv_hint', { n: fw.jobs.length })}</span>
      </div>
    </Card>
  {/if}
</div>

<style>
  .flash {
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
    max-width: 880px;
  }
  .lead {
    font-size: var(--fs-base);
  }
  .muted {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .warn {
    display: flex;
    gap: var(--s-2);
    color: var(--warn);
    font-size: var(--fs-sm);
  }
  .err {
    display: flex;
    gap: var(--s-2);
    color: var(--err);
    font-size: var(--fs-sm);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-3);
  }
  .simnote {
    display: flex;
    gap: var(--s-2);
    align-items: center;
    padding: var(--s-2) var(--s-3);
    border: 1px solid var(--warn);
    border-radius: var(--r-1);
    background: color-mix(in srgb, var(--warn) 8%, transparent);
    color: var(--text);
    font-size: var(--fs-sm);
  }
</style>

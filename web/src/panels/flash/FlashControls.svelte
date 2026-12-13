<script lang="ts">
  import Button from '../../design/Button.svelte';
  import DataRow from '../../design/DataRow.svelte';
  import Field from '../../design/Field.svelte';
  import Icon from '../../design/Icon.svelte';
  import Progress from '../../design/Progress.svelte';
  import Select from '../../design/Select.svelte';
  import Switch from '../../design/Switch.svelte';
  import { BAUD_RATES } from '../../lib/baud';
  import { formatBytes, formatOffset } from '../../lib/offsets';
  import { formatEta, formatSpeed } from '../../lib/session';
  import type { Session } from '../../lib/session';
  import { cancelFlash, clearRun, fw, setBackup, setBaud, setEraseAll, startFlash } from '../../state/flash.svelte';
  import { t } from '../../state/i18n.svelte';
  import { monitorFor } from '../../state/monitor.svelte';
  import { router } from '../../state/router.svelte';
  import { board } from '../../state/sessions.svelte';
  import { problemText } from './format';

  let { session }: { session: Session } = $props();

  const progress = $derived(board.progress);
  const running = $derived(board.busy?.owner === 'flash');
  const blockedBy = $derived(board.busy && board.busy.owner !== 'flash' && !board.busy.preemptible ? board.busy.owner : undefined);
  const run = $derived(fw.runs[session.id]);
  const baudOptions = $derived(
    BAUD_RATES.map((b) => ({ value: b, label: `${b}${b === 115200 ? ` (${t('flash.baud.safe')})` : b === 460800 ? ` (${t('flash.baud.recommended')})` : ` (${t('flash.baud.fast')})`}` })),
  );
  const summary = $derived(fw.plan.parts.map((p) => `${p.name} @ ${formatOffset(p.offset)}`).join(', '));
  const indeterminate = $derived(!progress || progress.step === 'connect' || progress.step === 'erase' || progress.step === 'reset');
  const stepFraction = $derived(progress ? progress.fraction : 0);

  function openMonitor(): void {
    router.go('monitor');
    void monitorFor(session).open();
  }
</script>

<div class="ctl">
  <div class="opts">
    <Field label={t('flash.baud')} hint={t('flash.baud_hint')}>
      {#snippet children({ id, describedby })}
        <Select {id} aria-describedby={describedby} value={fw.options.baud} options={baudOptions} disabled={running} onchange={(e) => setBaud(Number(e.currentTarget.value))} />
      {/snippet}
    </Field>
    <div class="switches">
      <Switch checked={fw.options.eraseAll} label={t('flash.erase')} hint={fw.options.eraseAll ? t('flash.erase_on') : t('flash.erase_off')} disabled={running} onchange={(v) => setEraseAll(v)} />
      <Switch checked={fw.options.backup} label={t('backup.label')} hint={board.info?.flashBytes ? t('backup.hint', { size: formatBytes(board.info.flashBytes) }) : t('backup.size_unknown')} disabled={running || !board.info?.flashBytes} onchange={(v) => setBackup(v)} />
    </div>
  </div>

  {#if fw.plan.ready}<p class="sum mono">{t('flash.summary', { parts: summary })}</p>{/if}

  <div class="actions">
    {#if running}
      <Button variant="danger" icon="stop" kbd="Esc" onclick={() => cancelFlash(session)}>{t('flash.stop')}</Button>
    {:else}
      <Button variant="primary" icon="flash" kbd="F" disabled={!fw.plan.ready || !!blockedBy || board.status !== 'connected'} onclick={() => void startFlash(session)}>
        {run?.ok ? t('flash.again') : t('flash.start')}
      </Button>
    {/if}
    {#if blockedBy}<span class="busy">{t('board.busy', { who: t(`owner.${blockedBy}`) })}</span>{/if}
  </div>

  {#if running && progress}
    <div class="run" role="group" aria-label={t('flash.overall')}>
      <Progress label={t(`flash.step.${progress.step}`)} fraction={stepFraction} {indeterminate}>
        <dl class="readouts">
          <DataRow label="BYTES" value={progress.step === 'write' ? `${formatBytes(progress.bytes)} / ${formatBytes(progress.totalBytes)}` : undefined} />
          <DataRow label={t('flash.speed')} value={progress.step === 'write' && progress.bytesPerSec > 0 ? formatSpeed(progress.bytesPerSec) : undefined} />
          <DataRow label="ETA" value={progress.step === 'write' ? formatEta(progress.etaSec) : undefined} />
          <DataRow label="BAUD" value={board.baud} />
        </dl>
      </Progress>
      <p class="warnrun"><Icon name="alert" size={16} /> {t('flash.running')}</p>
    </div>
  {/if}

  {#if run && !running}
    {#if run.ok}
      <div class="result ok" role="status">
        <Icon name="check" size={20} />
        <div>
          <strong>{t('flash.done.title')}</strong>
          <p>{t(run.kind === 'catalog' ? 'flash.done.catalog' : 'flash.done.custom')}</p>
          {#if run.baud !== fw.options.baud}<p class="muted">{t('flash.fallback_used', { baud: run.baud })}</p>{/if}
          {#if run.backupBytes}<p class="muted">{t('backup.saved')}</p>{/if}
          <div class="row">
            <Button size="sm" icon="monitor" onclick={openMonitor}>{t('flash.done.open')}</Button>
            <Button size="sm" variant="ghost" icon="x" onclick={() => clearRun(session.id)}>{t('dialog.close')}</Button>
          </div>
        </div>
      </div>
    {:else if run.cancelled}
      <div class="result warn" role="status">
        <Icon name="stop" size={20} />
        <div>
          <strong>{t('flash.cancelled')}</strong>
          <p>{t('flash.cancelled_help')}</p>
        </div>
      </div>
    {:else}
      <div class="result err" role="alert">
        <Icon name="alert" size={20} />
        <div>
          <strong>{t('flash.failed')}</strong>
          {#if run.error}<p>{problemText(run.error)}</p>{/if}
          <p class="muted">{t('flash.failed_help')}</p>
        </div>
      </div>
    {/if}
  {/if}
</div>

<style>
  .ctl {
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
  }
  .opts {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--s-4);
  }
  @media (min-width: 1100px) {
    .opts {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr);
    }
  }
  .switches {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
  }
  .sum {
    font-size: var(--fs-sm);
    color: var(--text-2);
    overflow-wrap: anywhere;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-3);
  }
  .busy {
    color: var(--warn);
    font-size: var(--fs-sm);
  }
  .run {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
    padding: var(--s-4);
    border: 1px solid var(--accent);
    border-radius: var(--r-2);
    background: var(--surface-sunken);
  }
  .readouts {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2) var(--s-6);
    margin: 0;
  }
  .warnrun {
    display: flex;
    gap: var(--s-2);
    font-size: var(--fs-sm);
    color: var(--warn);
  }
  /* Results are silkscreen boxes: the tone colours the outline, never fills the box. */
  .result {
    --tone: var(--silk);
    display: flex;
    gap: var(--s-3);
    padding: var(--s-4);
    border: 1px solid color-mix(in srgb, var(--tone) 65%, transparent);
    border-radius: 0;
    background: var(--surface-sunken);
    font-size: var(--fs-sm);
  }
  .result strong {
    font-weight: 400;
    font-size: var(--fs-base);
  }
  .result.ok {
    --tone: var(--ok);
  }
  .result.ok strong {
    color: var(--ok);
  }
  .result.ok :global(.icon) {
    color: var(--ok);
  }
  .result.warn {
    --tone: var(--warn);
  }
  .result.err {
    --tone: var(--err);
  }
  .result.err :global(.icon) {
    color: var(--err);
  }
  .result p {
    margin-top: var(--s-1);
  }
  .muted {
    color: var(--text-2);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
    margin-top: var(--s-3);
  }
</style>

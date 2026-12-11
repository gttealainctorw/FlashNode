<script lang="ts">
  /** Flash authenticity: quick JEDEC verdict and an optional deep test behind a strong confirmation. */
  import Badge from '../../design/Badge.svelte';
  import Button from '../../design/Button.svelte';
  import Card from '../../design/Card.svelte';
  import DataRow from '../../design/DataRow.svelte';
  import Dialog from '../../design/Dialog.svelte';
  import Icon from '../../design/Icon.svelte';
  import Progress from '../../design/Progress.svelte';
  import Switch from '../../design/Switch.svelte';
  import type { Tone } from '../../design/types';
  import type { QuickVerdict } from '../../lib/flashcheck';
  import { formatBytes } from '../../lib/offsets';
  import { t } from '../../state/i18n.svelte';
  import type { FlashAuthModel } from './flashAuthModel.svelte';

  let { model }: { model: FlashAuthModel } = $props();

  let confirmOpen = $state(false);
  let understood = $state(false);
  let backup = $state(true);

  const quick = $derived(model.quick);
  const result = $derived(model.result);
  const tone: Record<QuickVerdict, Tone> = { consistent: 'ok', larger: 'info', unknown: 'warn', smaller: 'err', 'no-response': 'err' };

  function openConfirm(): void {
    understood = false;
    backup = true;
    confirmOpen = true;
  }

  function start(): void {
    confirmOpen = false;
    void model.runDeep({ backup });
  }

  const stepText = $derived.by(() => {
    const s = model.step;
    if (!s) return t('mpy.flash.step.starting');
    return t(`mpy.flash.step.${s.step}`);
  });
</script>

<Card eyebrow={t('mpy.flash.eyebrow')} title={t('mpy.flash.title')}>
  <p class="lead">{t('mpy.flash.lead')}</p>
  {#if model.session.simulated}
    <p class="note" role="note"><Icon name="info" size={16} /> {t('mpy.flash.demo_note')}</p>
  {/if}

  <div class="row">
    <Button icon="search" loading={model.quickRunning} disabled={model.busy} onclick={() => void model.runQuick()}>{t('mpy.flash.quick')}</Button>
  </div>

  {#if quick}
    <div class="verdict {quick.assessment.verdict}" role="status" aria-live="polite">
      <Badge tone={tone[quick.assessment.verdict]}>{t(`mpy.flash.verdict.${quick.assessment.verdict}`)}</Badge>
      <p>{t(`mpy.flash.verdict_text.${quick.assessment.verdict}`)}</p>
      <dl class="facts">
        <DataRow label={t('mpy.flash.jedec')} value={quick.idText} />
        <DataRow label={t('mpy.flash.maker')} value={quick.assessment.jedec.manufacturer} placeholder={t('mpy.flash.unknown')} />
        <DataRow label={t('mpy.flash.advertised')} value={quick.assessment.jedec.capacityBytes === undefined ? undefined : formatBytes(quick.assessment.jedec.capacityBytes)} placeholder={t('mpy.flash.unknown')} />
        <DataRow label={t('mpy.flash.claimed')} value={formatBytes(quick.assessment.claimedBytes)} />
      </dl>
      {#each quick.assessment.flags as flag (flag)}
        <p class="flag"><Icon name="alert" size={14} /> {t(`mpy.flash.flag.${flag}`)}</p>
      {/each}
      {#if quick.simulated}<p class="muted">{t('mpy.flash.simulated_id')}</p>{/if}
      <p class="muted">{t('mpy.flash.quick_caveat')}</p>
    </div>

    {#if quick.assessment.recommendDeepTest && model.deepSupported && model.deepPhase === 'idle'}
      <p class="muted">{t('mpy.flash.deep_recommended')}</p>
    {/if}
  {/if}

  <div class="deep">
    <h4>{t('mpy.flash.deep_title')}</h4>
    <p class="muted">{t('mpy.flash.deep_lead')}</p>
    {#if !model.deepSupported}
      <p class="muted">{t('mpy.flash.deep_unsupported', { size: formatBytes(model.claimedBytes) })}</p>
    {/if}
    <div class="row">
      <Button variant="danger" icon="flask" disabled={model.busy || !model.deepSupported} onclick={openConfirm}>{t('mpy.flash.deep_start')}</Button>
      {#if model.deepPhase === 'backup' || model.deepPhase === 'test'}
        <Button variant="ghost" icon="x" onclick={() => model.cancel()}>{t('mpy.common.cancel')}</Button>
      {/if}
    </div>

    <div aria-live="polite">
      {#if model.deepPhase === 'backup'}
        <Progress label={t('mpy.flash.backing_up')} fraction={model.backupFraction} />
      {:else if model.deepPhase === 'test'}
        <Progress label={stepText} fraction={0} indeterminate />
      {/if}
    </div>

    {#if result}
      <div class="verdict {result.verdict}" role="status">
        <Badge tone={result.verdict === 'genuine' ? 'ok' : 'err'}>{t(`mpy.flash.deep.${result.verdict}`)}</Badge>
        <p>
          {#if result.verdict === 'smaller'}
            {t(result.atMost ? 'mpy.flash.deep_text.smaller_atmost' : 'mpy.flash.deep_text.smaller', { real: formatBytes(result.realBytes ?? 0), claimed: formatBytes(model.claimedBytes) })}
          {:else if result.verdict === 'unreliable'}
            {t(`mpy.flash.deep_text.unreliable.${result.reason ?? 'readback-mismatch'}`)}
          {:else}
            {t('mpy.flash.deep_text.genuine', { claimed: formatBytes(model.claimedBytes) })}
          {/if}
        </p>
        <p class={result.restored ? 'okline' : 'bad'}>
          <Icon name={result.restored ? 'check' : 'alert'} size={16} />
          {result.restored ? t('mpy.flash.restored_yes') : t('mpy.flash.restored_no')}
        </p>
        <p class="muted">{t('mpy.flash.deep_caveat')}</p>
      </div>
    {/if}

    {#if model.failure}
      <div class="verdict unreliable" role="alert">
        <p class="bad"><Icon name="alert" size={16} /> {t(model.failure.problem.key, model.failure.problem.params)}</p>
        <p class={model.failure.restored ? 'okline' : 'bad'}>
          <Icon name={model.failure.restored ? 'check' : 'alert'} size={16} />
          {model.failure.restored ? t('mpy.flash.restored_yes') : t('mpy.flash.restored_no')}
        </p>
      </div>
    {/if}
  </div>

  {#if model.problem}
    <p class="bad" role="alert"><Icon name="alert" size={16} /> {t(model.problem.key, model.problem.params)}</p>
  {/if}
</Card>

<Dialog bind:open={confirmOpen} title={t('mpy.flash.confirm_title')} closeLabel={t('mpy.common.close')} size="md">
  <div class="confirm">
    <p>{t('mpy.flash.confirm_body', { size: formatBytes(model.claimedBytes) })}</p>
    <ul class="risks">
      <li>{t('mpy.flash.risk_1')}</li>
      <li>{t('mpy.flash.risk_2')}</li>
      <li>{t('mpy.flash.risk_3')}</li>
    </ul>
    <Switch bind:checked={backup} label={t('mpy.flash.backup_first')} hint={t('mpy.flash.backup_hint', { size: formatBytes(model.claimedBytes) })} />
    <Switch bind:checked={understood} label={t('mpy.flash.understand')} />
  </div>
  {#snippet footer()}
    <Button variant="ghost" onclick={() => (confirmOpen = false)}>{t('mpy.common.cancel')}</Button>
    <Button variant="danger" icon="flask" disabled={!understood} onclick={start}>{t('mpy.flash.confirm_go')}</Button>
  {/snippet}
</Dialog>

<style>
  .lead,
  .muted {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .note,
  .flag,
  .bad,
  .okline {
    display: flex;
    gap: var(--s-2);
    align-items: flex-start;
    font-size: var(--fs-sm);
  }
  .flag {
    color: var(--warn);
  }
  .bad {
    color: var(--err);
  }
  .okline {
    color: var(--ok);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
  }
  .verdict {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--s-2);
    padding: var(--s-3);
    border: 1px solid var(--border-strong);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
    font-size: var(--fs-sm);
  }
  .facts {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    gap: var(--s-1) var(--s-4);
    width: 100%;
    margin: 0;
  }
  .deep {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
    padding-top: var(--s-3);
    border-top: 1px solid var(--border);
  }
  h4 {
    font-size: var(--fs-base);
    font-weight: 600;
  }
  .confirm {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
  }
  .risks {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
    padding: var(--s-3);
    border: 1px solid var(--err);
    border-radius: var(--r-1);
    background: color-mix(in srgb, var(--err) 8%, transparent);
    font-size: var(--fs-sm);
    list-style: disc inside;
  }
</style>

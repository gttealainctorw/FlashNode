<script lang="ts">
  /**
   * REPL connection status shared by the Files and Test panels: MicroPython version, memory, why it closed, and
   * the NoRepl experience (clear message + "Install MicroPython" action that opens the flashing tab).
   */
  import Badge from '../../design/Badge.svelte';
  import Button from '../../design/Button.svelte';
  import Card from '../../design/Card.svelte';
  import DataRow from '../../design/DataRow.svelte';
  import Icon from '../../design/Icon.svelte';
  import Progress from '../../design/Progress.svelte';
  import StatusLed from '../../design/StatusLed.svelte';
  import { formatBytes } from '../../lib/offsets';
  import { t } from '../../state/i18n.svelte';
  import { installMicroPython, type MpyController } from '../../state/mpy.svelte';
  import { board } from '../../state/sessions.svelte';

  let { mpy }: { mpy: MpyController } = $props();

  const info = $derived(mpy.info);
  const holder = $derived(board.busy && board.busy.owner !== 'repl' ? t(`owner.${board.busy.owner}`) : undefined);
  const norepl = $derived(mpy.problem?.noRepl);
  const led = $derived(mpy.status === 'open' ? 'ok' : mpy.status === 'opening' ? 'busy' : mpy.problem ? 'err' : 'off');
  const closedText = $derived.by(() => {
    switch (mpy.closedBy) {
      case 'preempted':
        return t('mpy.conn.preempted');
      case 'lost':
        return t('mpy.conn.lost');
      case 'user':
        return t('mpy.conn.closed');
      default:
        return undefined;
    }
  });
</script>

<Card eyebrow="MicroPython" title={t('mpy.conn.title')}>
  {#snippet actions()}
    {#if mpy.status === 'closed'}
      <Button size="sm" icon="refresh" variant={norepl ? 'secondary' : 'primary'} onclick={() => void mpy.open().catch(() => undefined)}>
        {mpy.problem ? t('mpy.conn.retry') : t('mpy.conn.connect')}
      </Button>
    {:else if mpy.status === 'open'}
      <Button size="sm" variant="ghost" onclick={() => void mpy.close()}>{t('mpy.conn.release')}</Button>
    {/if}
  {/snippet}

  <div class="status" role="status" aria-live="polite">
    <StatusLed state={led} label={t(`mpy.conn.state.${mpy.status}`)} />
    {#if mpy.status === 'open' && mpy.mode === 'repl'}
      <span>{t('mpy.conn.open_repl')}</span>
      {#if info}<Badge tone="ok">{info.implementation} {info.version}</Badge>{/if}
    {:else if mpy.status === 'open' && mpy.mode === 'improv'}
      <span>{t('mpy.conn.open_improv')}</span>
      <Badge tone="info">Improv</Badge>
    {:else if mpy.status === 'opening'}
      <span>{holder ? t('mpy.conn.waiting', { owner: holder }) : t('mpy.conn.opening')}</span>
    {:else if mpy.problem}
      <span class="bad"><Icon name="alert" size={16} /> {t(mpy.problem.key, mpy.problem.params)}</span>
    {:else}
      <span class="muted">{closedText ?? t('mpy.conn.idle')}</span>
    {/if}
  </div>

  {#if mpy.status === 'opening'}
    <Progress label={t('mpy.conn.opening')} fraction={0} indeterminate />
  {/if}

  {#if mpy.status === 'open' && mpy.mode === 'repl' && info}
    <dl class="facts">
      <DataRow label={t('mpy.conn.machine')} value={info.machine} />
      <DataRow label={t('mpy.conn.ram_free')} value={formatBytes(info.memFree)} />
      <DataRow label={t('mpy.conn.mpy_format')} value={info.mpyVersion === undefined ? undefined : `v${info.mpyVersion}`} placeholder={t('mpy.conn.unknown')} />
    </dl>
  {/if}

  {#if mpy.status === 'open' && mpy.mode === 'improv' && mpy.improvInfo?.device}
    <dl class="facts">
      <DataRow label={t('mpy.conn.improv_fw')} value={`${mpy.improvInfo.device.firmwareName} ${mpy.improvInfo.device.firmwareVersion}`.trim()} />
      <DataRow label={t('mpy.conn.improv_chip')} value={mpy.improvInfo.device.chipFamily} />
    </dl>
  {/if}

  {#if norepl}
    <div class="norepl" role="alert">
      <p>{t('mpy.norepl.hint')}</p>
      <div class="row">
        <Button variant="primary" icon="flash" onclick={installMicroPython}>{t('mpy.norepl.install')}</Button>
        <Button icon="refresh" onclick={() => void mpy.open().catch(() => undefined)}>{t('mpy.conn.retry')}</Button>
      </div>
      {#if norepl.sample.trim() !== ''}
        <details>
          <summary>{t('mpy.norepl.what_board_said')}</summary>
          <pre class="mono sample">{norepl.sample}</pre>
        </details>
      {/if}
    </div>
  {:else if mpy.problem?.detail && mpy.status === 'closed'}
    <details>
      <summary>{t('mpy.common.details')}</summary>
      <pre class="mono sample">{mpy.problem.detail}</pre>
    </details>
  {/if}
</Card>

<style>
  .status {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-2);
    font-size: var(--fs-sm);
  }
  .bad {
    display: inline-flex;
    gap: var(--s-2);
    align-items: center;
    color: var(--err);
  }
  .muted {
    color: var(--text-2);
  }
  .facts {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
    gap: var(--s-2) var(--s-4);
    margin: 0;
  }
  .norepl {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
    padding: var(--s-3);
    border: 1px solid var(--warn);
    border-radius: var(--r-1);
    background: color-mix(in srgb, var(--warn) 8%, transparent);
    font-size: var(--fs-sm);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
  }
  summary {
    cursor: pointer;
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .sample {
    margin: var(--s-2) 0 0;
    padding: var(--s-2) var(--s-3);
    max-height: 160px;
    overflow: auto;
    border: 1px solid var(--border-strong);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
    font-size: 12px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
</style>

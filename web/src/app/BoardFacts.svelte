<script lang="ts">
  import Badge from '../design/Badge.svelte';
  import Button from '../design/Button.svelte';
  import DataRow from '../design/DataRow.svelte';
  import DotText from '../design/DotText.svelte';
  import { formatBytes } from '../lib/offsets';
  import Icon from '../design/Icon.svelte';
  import { t } from '../state/i18n.svelte';
  import { media } from '../state/media.svelte';
  import { router } from '../state/router.svelte';
  import { board } from '../state/sessions.svelte';

  const info = $derived(board.info);
  const session = $derived(board.active);
  const phaseText = $derived(t(`stage.phase.${board.phase}`));
  const usbText = $derived(info ? (info.usb.bridge ?? t('board.usb.unknown')) + (info.usb.vendorId !== undefined ? ` (${info.usb.vendorId.toString(16).toUpperCase().padStart(4, '0')}:${(info.usb.productId ?? 0).toString(16).toUpperCase().padStart(4, '0')})` : '') : undefined);
  /** Phones: a one-line strip (chip, flash, MAC) that expands on tap. */
  let expanded = $state(false);
  // Collapse again when the user goes to another task.
  let lastRoute: string | undefined;
  $effect(() => {
    const id = router.id;
    if (id !== lastRoute) {
      lastRoute = id;
      expanded = false;
    }
  });
  const compact = $derived(media.narrow);
  const showDetails = $derived(!compact || expanded);
  const summary = $derived([info?.chipName ?? info?.description, info?.flashBytes ? formatBytes(info.flashBytes) : undefined, info?.mac].filter(Boolean).join(' · '));
  // Unknown owners (a new lock name without a translation) fall back to "another task" instead of showing the raw key.
  const ownerText = (owner: string): string => {
    const key = `owner.${owner}`;
    const text = t(key);
    return text === key ? t('owner.task') : text;
  };
  const busyText = $derived(board.busy ? t('board.busy', { who: ownerText(board.busy.owner) }) : undefined);
</script>

{#if board.count === 0}
  <section class="facts empty" aria-label={t('facts.empty.title')}>
    <h2 class="label">{t('facts.empty.title')}</h2>
    <ul class="tips">
      <li><Icon name="chip" size={16} /> {t('facts.empty.compat')}</li>
      <li><Icon name="monitor" size={16} /> {t('facts.empty.browser')}</li>
      <li><Icon name="shield" size={16} /> {t('facts.empty.private')}</li>
    </ul>
  </section>
{:else}
  <section class="facts" class:compact aria-label={t('board.title')}>
    {#if compact}
      <button type="button" class="strip" aria-expanded={expanded} aria-controls="board-details" aria-label={expanded ? t('facts.collapse') : t('facts.expand')} onclick={() => (expanded = !expanded)}>
        <span class="phase" role="status">{phaseText}</span>
        <span class="sum mono">{summary || '-'}</span>
        <span class="chev" class:open={expanded}><Icon name="chevron-right" size={16} /></span>
      </button>
    {:else}
      <header class="head">
        <h2 class="label">{t('board.title')}</h2>
        <span class="phase" role="status">{phaseText}</span>
      </header>
    {/if}
    <div id="board-details" class="details" hidden={!showDetails}>
      <dl class="grid">
        <DataRow label="CHIP" value={info?.description} />
        <DataRow label="MAC" value={info?.mac} />
        <DataRow label="FLASH" value={info?.flashBytes ? formatBytes(info.flashBytes) : undefined}>
          {#if info?.flashBytes}<span class="big"><DotText text={formatBytes(info.flashBytes)} size={18} /></span>{:else}-{/if}
        </DataRow>
        <DataRow label="PSRAM" value={info ? (info.psramMB ? `${info.psramMB} MiB` : t('board.none')) : undefined} />
        <DataRow label={t('board.revision')} value={info?.revision !== undefined ? `v${info.revision}` : undefined} />
        <DataRow label={t('board.crystal')} value={info?.crystalMHz ? `${info.crystalMHz} MHz` : undefined} />
        <DataRow label="USB" value={usbText} mono={false} />
      </dl>
      {#if info && info.features.length > 0}
        <div class="feat">
          <span class="label">{t('board.features')}</span>
          <ul class="chips">
            {#each info.features as f (f)}<li><Badge>{f}</Badge></li>{/each}
          </ul>
        </div>
      {/if}
      {#if info?.secureDownload}<p class="note">{t('board.secure_download')}</p>{/if}
    </div>
    {#if board.simulated && !compact}<p class="note sim">{t('board.simulated')}</p>{/if}
    {#if busyText}<p class="note busy" role="status">{busyText}</p>{/if}
    {#if session && board.status === 'error'}
      <Button size="sm" icon="refresh" onclick={() => void session.detect().catch(() => undefined)}>{t('board.retry')}</Button>
    {/if}
  </section>
{/if}

<style>
  .facts {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
    padding: var(--s-4);
    border-top: 1px solid var(--border);
    background: var(--surface-1);
    min-height: 0;
    overflow-y: auto;
  }
  .head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
  }
  .empty .tips {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
    margin: 0;
    padding: 0;
    list-style: none;
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .empty .tips li {
    display: flex;
    align-items: center;
    gap: var(--s-2);
  }
  .facts.compact {
    gap: var(--s-2);
    padding: var(--s-2) var(--s-3);
  }
  .strip {
    display: flex;
    align-items: center;
    gap: var(--s-3);
    width: 100%;
    min-height: 40px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--text);
    text-align: left;
  }
  .sum {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--fs-sm);
  }
  .chev {
    display: inline-flex;
    color: var(--text-2);
    transition: transform var(--dur) var(--ease);
  }
  .chev.open {
    transform: rotate(90deg);
  }
  .details {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
  }
  .details[hidden] {
    display: none;
  }
  .phase {
    font-size: var(--fs-sm);
    color: var(--accent-text);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
    gap: var(--s-3) var(--s-4);
    margin: 0;
  }
  .big {
    display: block;
    padding-top: 3px;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-1);
    margin-top: var(--s-1);
  }
  .note {
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  .note.sim,
  .note.busy {
    color: var(--warn);
  }
</style>

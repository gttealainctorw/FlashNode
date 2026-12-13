<script lang="ts">
  import Seal from '../../design/Seal.svelte';
  import Button from '../../design/Button.svelte';
  import DataRow from '../../design/DataRow.svelte';
  import Progress from '../../design/Progress.svelte';
  import { entriesForChip } from '../../lib/catalog';
  import { formatBytes, formatOffset } from '../../lib/offsets';
  import { fw, selectCatalog, setSource } from '../../state/flash.svelte';
  import { t } from '../../state/i18n.svelte';
  import { board } from '../../state/sessions.svelte';
  import { problemText, shortHash } from './format';

  const chip = $derived(board.info?.chipName ?? '');
  const entries = $derived(entriesForChip(fw.catalog, chip));
  const image = $derived(fw.catalogImage);
  const selected = $derived(fw.catalog.find((e) => e.source.id === fw.catalogId));

  function reasonOf(e: (typeof entries)[number]): string | undefined {
    if (e.status === 'not_bundled') return t('catalog.reason.not_bundled');
    if (e.status === 'invalid') return t('catalog.reason.invalid');
    return undefined;
  }
</script>

<div class="cat">
  <p class="intro">{t('catalog.intro')}</p>
  {#if !fw.catalogLoaded}
    <p class="muted" role="status">{t('app.loading')}</p>
  {:else if entries.length === 0}
    <div class="empty">
      <p>{t('catalog.no_match', { chip })}</p>
      <Button size="sm" onclick={() => setSource('custom')}>{t('catalog.use_custom')}</Button>
    </div>
  {:else}
    <ul class="list" role="radiogroup" aria-label={t('catalog.list')}>
      {#each entries as e (e.source.id)}
        {@const ok = e.status === 'ready'}
        <li>
          <label class="item" class:on={fw.catalogId === e.source.id} class:off={!ok}>
            <input
              type="radio"
              class="sr-only"
              name="fw-catalog"
              value={e.source.id}
              checked={fw.catalogId === e.source.id}
              disabled={!ok}
              onchange={() => void selectCatalog(e.source.id)}
            />
            <span class="dot" aria-hidden="true"></span>
            <span class="txt">
              <strong>{e.source.label}</strong>
              <span class="meta mono tnum">{e.source.version} · {t('catalog.offset')} {formatOffset(e.source.offset)}{e.built ? ` · ${formatBytes(e.built.size)}` : ''}</span>
              {#if reasonOf(e)}<span class="why">{reasonOf(e)}</span>{/if}
            </span>
            {#if fw.catalogId === e.source.id && image?.status === 'verified'}<Seal size="sm" label={t('catalog.verified')} hash={image.sha256} />{/if}
          </label>
        </li>
      {/each}
    </ul>

    {#if selected && image}
      {#if image.status === 'loading'}
        <Progress label={t('catalog.verifying')} fraction={image.total > 0 ? image.received / image.total : 0}>
          <dl class="ro"><DataRow label="BYTES" value="{formatBytes(image.received)} / {formatBytes(image.total)}" /></dl>
        </Progress>
      {:else if image.status === 'verified' && image.sha256}
        <dl class="ro">
          <DataRow label="SHA-256" value={shortHash(image.sha256)} />
        </dl>
        <p class="full mono" title={image.sha256}>{image.sha256}</p>
      {:else if image.status === 'failed' && image.failure}
        <p class="bad" role="alert">{problemText(image.failure)}</p>
      {/if}
    {/if}
  {/if}
</div>

<style>
  .cat {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
  }
  .intro,
  .muted {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .empty {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--s-2);
    font-size: var(--fs-sm);
  }
  .list {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
  }
  .item {
    display: flex;
    align-items: center;
    gap: var(--s-3);
    padding: var(--s-3);
    border: 1px solid var(--border-strong);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
    cursor: pointer;
  }
  .item.on {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 8%, var(--surface-sunken));
  }
  .item.off {
    opacity: 0.6;
    cursor: not-allowed;
  }
  .item:has(input:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .dot {
    flex: none;
    width: 14px;
    height: 14px;
    border: 2px solid var(--control-border);
    border-radius: 50%;
  }
  .on .dot {
    border-color: var(--accent);
    background: radial-gradient(circle, var(--accent) 0 40%, transparent 45%);
  }
  .txt {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
  }
  .meta {
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  .why {
    font-size: var(--fs-sm);
    color: var(--warn);
  }
  .ro {
    margin: 0;
    display: flex;
    gap: var(--s-6);
  }
  .full {
    font-size: var(--fs-label);
    color: var(--text-2);
    overflow-wrap: anywhere;
  }
  .bad {
    color: var(--err);
    font-size: var(--fs-sm);
  }
</style>

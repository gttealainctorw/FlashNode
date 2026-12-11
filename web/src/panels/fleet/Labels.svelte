<script lang="ts">
  /** Printable labels (QR + MAC + chip + firmware): preset picker, live preview and `window.print()`. */
  import { onMount } from 'svelte';
  import Button from '../../design/Button.svelte';
  import Field from '../../design/Field.svelte';
  import Input from '../../design/Input.svelte';
  import Select from '../../design/Select.svelte';
  import Switch from '../../design/Switch.svelte';
  import { getLabelPreset, LABEL_PRESET_IDS, labelDate, layoutLabels, MAX_LABELS, normalizeMac, type LabelData, type LabelPresetId } from '../../lib/fleet';
  import { t } from '../../state/i18n.svelte';
  import { svgDataUri } from './svg';

  interface Props {
    /** Labels that come from the classroom or the history. */
    items: readonly LabelData[];
  }
  let { items }: Props = $props();

  let presetId = $state<LabelPresetId>('a4-3x8');
  let skip = $state('0');
  let guides = $state(true);
  let landscape = $state(false);
  let length = $state('40');
  let link = $state('');
  let manual = $state<LabelData[]>([]);
  let mMac = $state('');
  let mChip = $state('');
  let mFirmware = $state('');
  let macError = $state<string | undefined>();
  let printHost: HTMLDivElement | undefined = $state();
  let pageIndex = $state(0);

  const preset = $derived(getLabelPreset(presetId)!);
  const all = $derived<LabelData[]>(
    [...items, ...manual].slice(0, MAX_LABELS).map((i) => ({ ...i, ...(link.trim() ? { link: link.trim() } : {}) })),
  );
  const sheet = $derived(
    layoutLabels(all, presetId, {
      skip: Number(skip) || 0,
      guides,
      landscape,
      ...(preset.kind === 'continuous' ? { lengthMm: Number(length) || 40 } : {}),
    }),
  );
  const pages = $derived(sheet.pages.map((p) => ({ ...p, src: svgDataUri(p.svg) })));
  const shown = $derived(pages[Math.min(pageIndex, Math.max(0, pages.length - 1))]);
  const presetOptions = $derived(LABEL_PRESET_IDS.map((id) => ({ value: id, label: t(`fleet.labels.preset.${id}`) })));
  const skipOptions = $derived(Array.from({ length: sheet.labelsPerPage }, (_, i) => ({ value: String(i), label: String(i) })));

  function addManual(): void {
    macError = undefined;
    const mac = mMac.trim() ? normalizeMac(mMac) : undefined;
    if (mMac.trim() && !mac) {
      macError = t('fleet.labels.bad_mac');
      return;
    }
    if (!mac && !mChip.trim() && !mFirmware.trim()) return;
    manual = [...manual, { ...(mac ? { mac } : {}), ...(mChip.trim() ? { chip: mChip.trim() } : {}), ...(mFirmware.trim() ? { firmware: mFirmware.trim() } : {}), date: labelDate(Date.now()) }];
    mMac = '';
    mChip = '';
    mFirmware = '';
  }

  // The page size of a sheet is only known at print time and the CSP forbids inline <style>, so the `@page` rule goes
  // into a constructed stylesheet that exists only while the print dialog is open.
  function print(): void {
    const first = sheet.pages[0];
    if (!first) return;
    const root = document.documentElement;
    let pageSheet: CSSStyleSheet | undefined;
    if (typeof CSSStyleSheet === 'function' && 'adoptedStyleSheets' in document) {
      pageSheet = new CSSStyleSheet();
      pageSheet.replaceSync(`@page { size: ${first.cssPageSize}; margin: 0; }`);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, pageSheet];
    }
    root.classList.add('printing-labels');
    const done = (): void => {
      root.classList.remove('printing-labels');
      if (pageSheet) document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== pageSheet);
      window.removeEventListener('afterprint', done);
    };
    window.addEventListener('afterprint', done);
    window.print();
  }

  onMount(() => {
    // Moved to <body> so the print CSS can hide the whole app and show only the sheet.
    const node = printHost;
    if (node) document.body.append(node);
    return () => node?.remove();
  });
</script>

<div class="labels">
  <p class="hint">{t('fleet.labels.lead')}</p>
  <div class="grid">
    <Field label={t('fleet.labels.preset')}>
      {#snippet children({ id })}
        <Select {id} bind:value={presetId} options={presetOptions} />
      {/snippet}
    </Field>
    {#if preset.kind === 'sheet'}
      <Field label={t('fleet.labels.skip')} hint={t('fleet.labels.skip_hint')}>
        {#snippet children({ id })}
          <Select {id} bind:value={skip} options={skipOptions} />
        {/snippet}
      </Field>
    {/if}
    {#if preset.kind === 'continuous'}
      <Field label={t('fleet.labels.length')}>
        {#snippet children({ id })}
          <Input {id} type="number" min="20" max="200" bind:value={length} />
        {/snippet}
      </Field>
    {/if}
    <Field label={t('fleet.labels.link')} hint={t('fleet.labels.link_hint')}>
      {#snippet children({ id })}
        <Input {id} autocomplete="off" maxlength={500} bind:value={link} />
      {/snippet}
    </Field>
  </div>
  <div class="switches">
    <Switch bind:checked={guides} label={t('fleet.labels.guides')} hint={t('fleet.labels.guides_hint')} />
    {#if preset.kind !== 'sheet'}<Switch bind:checked={landscape} label={t('fleet.labels.landscape')} />{/if}
  </div>

  <fieldset class="manual">
    <legend class="label">{t('fleet.labels.manual')}</legend>
    <div class="grid">
      <Field label={t('fleet.labels.mac')} error={macError}>
        {#snippet children({ id, describedby, invalid })}
          <Input {id} mono aria-describedby={describedby} {invalid} autocomplete="off" placeholder="aa:bb:cc:dd:ee:ff" bind:value={mMac} />
        {/snippet}
      </Field>
      <Field label={t('fleet.labels.chip')}>
        {#snippet children({ id })}
          <Input {id} autocomplete="off" maxlength={24} bind:value={mChip} />
        {/snippet}
      </Field>
      <Field label={t('fleet.labels.firmware')}>
        {#snippet children({ id })}
          <Input {id} autocomplete="off" maxlength={60} bind:value={mFirmware} />
        {/snippet}
      </Field>
    </div>
    <div class="row">
      <Button size="sm" icon="plus" onclick={addManual}>{t('fleet.labels.add')}</Button>
      {#if manual.length > 0}<Button size="sm" variant="ghost" icon="trash" onclick={() => (manual = [])}>{t('fleet.labels.clear_manual')}</Button>{/if}
    </div>
  </fieldset>

  {#if all.length === 0}
    <p class="empty">{t('fleet.labels.empty')}</p>
  {:else}
    <p class="count tnum" role="status">{t('fleet.labels.count', { n: all.length, pages: pages.length })}</p>
    {#each sheet.warnings.slice(0, 1) as w (w.index)}
      <p class="warn" role="alert">{t(`fleet.labels.warn.${w.code}`)}</p>
    {/each}
    {#if shown}
      <div class="preview" aria-label={t('fleet.labels.preview')}>
        <img class="page" src={shown.src} alt={t('fleet.labels.preview_alt', { n: shown.index + 1, total: pages.length })} width={shown.widthMm * 3.78} height={shown.heightMm * 3.78} />
      </div>
      {#if pages.length > 1}
        <div class="row">
          <Button size="sm" disabled={pageIndex === 0} onclick={() => (pageIndex = Math.max(0, pageIndex - 1))}>{t('fleet.labels.prev')}</Button>
          <span class="tnum">{pageIndex + 1} / {pages.length}</span>
          <Button size="sm" disabled={pageIndex >= pages.length - 1} onclick={() => (pageIndex = Math.min(pages.length - 1, pageIndex + 1))}>{t('fleet.labels.next')}</Button>
        </div>
      {/if}
    {/if}
    <div class="row">
      <Button variant="primary" icon="send" onclick={print}>{t('fleet.labels.print')}</Button>
      <span class="hint">{t('fleet.labels.print_hint')}</span>
    </div>
  {/if}
</div>

<div class="print-host" bind:this={printHost} aria-hidden="true">
  {#each pages as page (page.index)}
    <img class="print-page" src={page.src} alt="" />
  {/each}
</div>

<style>
  .labels {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
    margin-top: var(--s-3);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
    gap: var(--s-3);
  }
  .switches,
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-4);
  }
  .hint,
  .count {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .warn {
    color: var(--warn);
    font-size: var(--fs-sm);
  }
  .empty {
    padding: var(--s-4);
    border: 1px dashed var(--border-strong);
    border-radius: var(--r-1);
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .manual {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
    margin: 0;
    padding: var(--s-3);
    border: 1px solid var(--border);
    border-radius: var(--r-1);
    min-width: 0;
  }
  .preview {
    max-width: 100%;
    overflow: auto;
    padding: var(--s-3);
    border: 1px solid var(--border);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
  }
  .page {
    display: block;
    max-width: 100%;
    height: auto;
    background: #fff;
    box-shadow: var(--shadow-1);
  }
  .print-host {
    display: none;
  }
  @media print {
    :global(html.printing-labels body > *:not(.print-host)) {
      display: none !important;
    }
    :global(html.printing-labels body) {
      background: #fff;
    }
    :global(html.printing-labels .print-host) {
      display: block !important;
    }
    .print-page {
      display: block;
      max-width: none;
      margin: 0;
      break-after: page;
      page-break-after: always;
    }
    .print-page:last-child {
      break-after: auto;
      page-break-after: auto;
    }
  }
</style>

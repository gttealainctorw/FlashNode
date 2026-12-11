<script lang="ts">
  /** Package installer: search the micropython-lib index, resolve in the browser, upload to /lib over serial. */
  import { untrack } from 'svelte';
  import Badge from '../../design/Badge.svelte';
  import Button from '../../design/Button.svelte';
  import Card from '../../design/Card.svelte';
  import Field from '../../design/Field.svelte';
  import Icon from '../../design/Icon.svelte';
  import Input from '../../design/Input.svelte';
  import Progress from '../../design/Progress.svelte';
  import { formatBytes } from '../../lib/offsets';
  import { t } from '../../state/i18n.svelte';
  import { MAX_SPECS, type PackagesModel } from './packagesModel.svelte';

  let { model, locked }: { model: PackagesModel; locked: boolean } = $props();

  const plan = $derived(model.plan);
  const unverified = $derived(plan?.unverified ?? []);
  const prog = $derived(model.installProgress);
  const disabled = $derived(locked || model.busy);

  // Once per mount, and untracked: loadIndex reads and writes its own state, which would re-trigger this effect forever.
  $effect(() => {
    untrack(() => void model.loadIndex());
  });
</script>

<Card eyebrow={t('mpy.pkg.eyebrow')} title={t('mpy.pkg.title')}>
  <p class="lead">{t('mpy.pkg.lead')}</p>

  <form
    class="search"
    role="search"
    onsubmit={(e) => {
      e.preventDefault();
    }}
  >
    <Field label={t('mpy.pkg.search')} hint={model.index ? t('mpy.pkg.index_count', { n: model.index.length }) : model.loadingIndex ? t('mpy.pkg.index_loading') : ''}>
      {#snippet children({ id, describedby })}
        <Input {id} type="search" bind:value={model.query} placeholder={t('mpy.pkg.search_placeholder')} autocomplete="off" spellcheck={false} aria-describedby={describedby} />
      {/snippet}
    </Field>
  </form>

  {#if model.index}
    <ul class="results" aria-label={t('mpy.pkg.results')}>
      {#each model.results as entry (entry.name)}
        <li class="res">
          <div class="info">
            <span class="pname mono">{entry.name}</span>
            {#if entry.version}<span class="pver mono">{entry.version}</span>{/if}
            {#if entry.description}<span class="pdesc">{entry.description}</span>{/if}
          </div>
          <Button size="sm" icon="plus" disabled={disabled || model.specs.includes(entry.name)} aria-label={t('mpy.pkg.add_named', { name: entry.name })} onclick={() => model.add(entry.name)}>{t('mpy.pkg.add')}</Button>
        </li>
      {:else}
        <li class="muted">{t('mpy.pkg.no_results')}</li>
      {/each}
    </ul>
  {/if}

  <form
    class="typed"
    onsubmit={(e) => {
      e.preventDefault();
      model.addTyped();
    }}
  >
    <Field label={t('mpy.pkg.spec_label')} hint={t('mpy.pkg.spec_hint')}>
      {#snippet children({ id, describedby })}
        <div class="line">
          <Input {id} mono bind:value={model.specInput} placeholder="umqtt.simple, aioble@0.4, github:org/repo/dir" autocomplete="off" spellcheck={false} autocapitalize="off" aria-describedby={describedby} />
          <Button type="submit" icon="plus" disabled={disabled || model.specInput.trim() === ''}>{t('mpy.pkg.add')}</Button>
        </div>
      {/snippet}
    </Field>
  </form>

  {#if model.specs.length > 0}
    <div class="queue">
      <span class="label">{t('mpy.pkg.queue', { n: model.specs.length, max: MAX_SPECS })}</span>
      <ul class="chips">
        {#each model.specs as spec (spec)}
          <li class="chip mono">
            {spec}
            <button type="button" class="x" disabled={disabled} aria-label={t('mpy.pkg.remove_named', { name: spec })} onclick={() => model.remove(spec)}><Icon name="x" size={14} /></button>
          </li>
        {/each}
      </ul>
      <div class="row">
        <Button icon="download" loading={model.resolving} disabled={disabled} onclick={() => void model.prepare()}>{t('mpy.pkg.prepare')}</Button>
        {#if model.resolving}<Button variant="danger" icon="x" onclick={() => model.cancel()}>{t('mpy.common.cancel')}</Button>{/if}
      </div>
    </div>
  {/if}

  {#if model.resolving}
    <Progress label={t('mpy.pkg.resolving')} fraction={0} indeterminate />
  {/if}

  {#if model.problem}
    <p class="err" role="alert"><Icon name="alert" size={16} /> {t(model.problem.key, model.problem.params)}</p>
  {/if}

  {#if plan}
    <div class="plan" aria-live="polite">
      <h4>{t('mpy.pkg.plan_title')}</h4>
      <ul class="plist">
        {#each plan.packages as p (p.name)}
          <li><span class="mono">{p.name}</span> <span class="mono pver">{p.version}</span>{#if p.requestedBy} <span class="muted">{t('mpy.pkg.dep_of', { name: p.requestedBy })}</span>{/if}</li>
        {/each}
      </ul>
      <p class="muted mono tnum">{t('mpy.pkg.plan_summary', { files: plan.files.length, bytes: formatBytes(plan.totalBytes) })}</p>
      {#if unverified.length > 0}
        <div class="unverified" role="note">
          <Badge tone="warn">{t('mpy.pkg.unverified')}</Badge>
          <p>{t('mpy.pkg.unverified_body', { n: unverified.length })}</p>
          <ul class="mono small">
            {#each unverified.slice(0, 6) as note (note)}<li>{note}</li>{/each}
          </ul>
        </div>
      {:else}
        <p class="okline"><Icon name="shield" size={16} /> {t('mpy.pkg.verified')}</p>
      {/if}
      <ul class="files mono small">
        {#each plan.files.slice(0, 12) as f (f.devicePath)}<li>{f.devicePath} <span class="muted">{formatBytes(f.bytes.length)}</span></li>{/each}
        {#if plan.files.length > 12}<li class="muted">{t('mpy.common.and_more', { n: plan.files.length - 12 })}</li>{/if}
      </ul>
      <div class="row">
        <Button variant="primary" icon="upload" loading={model.installing} disabled={disabled} onclick={() => void model.install()}>{t('mpy.pkg.install')}</Button>
        {#if model.installing}<Button variant="danger" icon="x" onclick={() => model.cancel()}>{t('mpy.common.cancel')}</Button>{/if}
      </div>
    </div>
  {/if}

  {#if prog}
    <div aria-live="polite">
      <p class="sr-only">{t('mpy.files.uploading', { i: prog.index + 1, n: prog.count, name: prog.path })}</p>
      <Progress label={t('mpy.files.uploading', { i: prog.index + 1, n: prog.count, name: prog.path })} fraction={prog.bytesTotal > 0 ? prog.bytesDone / prog.bytesTotal : 0} />
    </div>
  {/if}

  {#if model.installed.length > 0 && !plan}
    <p class="okline" role="status"><Icon name="check" size={16} /> {t('mpy.pkg.done', { list: model.installed.join(', ') })}</p>
  {/if}
</Card>

<style>
  .lead,
  .muted {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .search :global(input),
  .line :global(input) {
    min-width: 0;
  }
  .line {
    display: flex;
    gap: var(--s-2);
    align-items: center;
  }
  .line :global(input) {
    flex: 1;
  }
  .results {
    display: flex;
    flex-direction: column;
    max-height: 260px;
    overflow: auto;
    border: 1px solid var(--border);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
  }
  .res {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--s-2);
    padding: var(--s-2) var(--s-3);
    border-bottom: 1px solid var(--border);
  }
  .res:last-child {
    border-bottom: 0;
  }
  .info {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--s-1) var(--s-2);
    min-width: 0;
  }
  .pname {
    font-size: var(--fs-sm);
    font-weight: 600;
  }
  .pver {
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  .pdesc {
    flex-basis: 100%;
    font-size: var(--fs-sm);
    color: var(--text-2);
    overflow-wrap: anywhere;
  }
  .queue,
  .plan {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: var(--s-1);
    padding: 2px var(--s-1) 2px var(--s-2);
    border: 1px solid var(--border-strong);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
    font-size: var(--fs-sm);
    overflow-wrap: anywhere;
  }
  .x {
    display: inline-grid;
    place-items: center;
    width: 24px;
    height: 24px;
    border: 0;
    border-radius: var(--r-1);
    background: none;
    color: var(--text-2);
  }
  .x:hover:not(:disabled) {
    color: var(--text);
    background: var(--surface-2);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
  }
  .err {
    display: flex;
    gap: var(--s-2);
    color: var(--err);
    font-size: var(--fs-sm);
  }
  .okline {
    display: flex;
    gap: var(--s-2);
    align-items: center;
    color: var(--ok);
    font-size: var(--fs-sm);
  }
  h4 {
    font-size: var(--fs-base);
    font-weight: 600;
  }
  .plist {
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
    font-size: var(--fs-sm);
  }
  .unverified {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--s-2);
    padding: var(--s-3);
    border: 1px solid var(--warn);
    border-radius: var(--r-1);
    background: color-mix(in srgb, var(--warn) 8%, transparent);
    font-size: var(--fs-sm);
  }
  .small {
    font-size: 12px;
  }
  .files {
    display: flex;
    flex-direction: column;
    gap: 2px;
    overflow-wrap: anywhere;
  }
</style>

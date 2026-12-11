<script lang="ts">
  /** The source must be compiled; the browser cannot do that. Offer the honest alternatives. */
  import Badge from '../../design/Badge.svelte';
  import Button from '../../design/Button.svelte';
  import Icon from '../../design/Icon.svelte';
  import { formatBytes } from '../../lib/offsets';
  import { t } from '../../state/i18n.svelte';
  import { proj } from '../../state/project.svelte';
  import { router } from '../../state/router.svelte';

  const result = $derived(proj.result && !proj.result.ok && proj.result.reason === 'needs_compile' ? proj.result : undefined);
  const env = $derived(result?.suggestedEnv);
  const primary = $derived(result?.detection.primary);
  const options = $derived(result?.options ?? []);
  const command = $derived(primary === 'platformio' ? (env ? `pio run -e ${env}` : 'pio run') : primary === 'esp-idf' ? 'idf.py build' : '');
  const where = $derived(primary === 'platformio' ? (env ? `.pio/build/${env}/` : '.pio/build/') : primary === 'esp-idf' ? 'build/' : '');

  function toAssistant(): void {
    document.getElementById('project-assistant')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
</script>

<div class="co">
  <p class="lead"><Icon name="info" size={18} /> <span>{t('project.compile.lead')}</span></p>

  {#each options as o, i (i)}
    {#if o.kind === 'use-release'}
      <section class="opt">
        <h4><Badge tone="ok">{t('project.compile.release.badge')}</Badge> {t('project.compile.release.title')}</h4>
        <p>{t('project.compile.release.body', { tag: o.releaseTag })}</p>
        {#if o.candidates.length === 0 && !proj.chip}<p class="muted">{t('project.flash.nochip')}</p>{/if}
        <ul class="cands">
          {#each o.candidates.filter((c) => !c.excluded).slice(0, 4) as c (c.asset.name)}
            <li><span class="mono">{c.asset.name}</span> <span class="muted mono tnum">{formatBytes(c.asset.size)}</span></li>
          {/each}
        </ul>
      </section>
    {:else if o.kind === 'convert-micropython'}
      <section class="opt">
        <h4><Badge tone="info">{t('project.compile.convert.badge')}</Badge> {t('project.compile.convert.title')}</h4>
        <p>{t('project.compile.convert.body', { lines: o.lines, n: o.sketchFiles.length })}</p>
        <div class="row"><Button size="sm" icon="refresh" onclick={toAssistant}>{t('project.compile.convert.go')}</Button></div>
      </section>
    {:else}
      <section class="opt">
        <h4><Badge>{t('project.compile.desktop.badge')}</Badge> {t('project.compile.desktop.title')}</h4>
        <p>{t(`project.compile.desktop.${o.why}`)}</p>
        {#if command}
          <p class="cmd"><span class="label">{t('project.compile.command')}</span> <code class="mono">{command}</code></p>
          <p class="muted">{t('project.compile.output', { where })}</p>
        {/if}
        <div class="row"><Button size="sm" icon="flash" onclick={() => router.go('flash')}>{t('project.compile.goflash')}</Button></div>
      </section>
    {/if}
  {/each}
</div>

<style>
  .co {
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
  }
  .lead {
    display: flex;
    gap: var(--s-2);
    font-size: var(--fs-base);
  }
  .lead :global(svg) {
    flex: none;
    margin-top: 2px;
    color: var(--info);
  }
  .opt {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
    padding: var(--s-3);
    border: 1px solid var(--border);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
    font-size: var(--fs-sm);
  }
  .opt h4 {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
    align-items: center;
    font-size: var(--fs-base);
  }
  .muted {
    color: var(--text-2);
  }
  .cands {
    list-style: none;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .cmd {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
    align-items: center;
  }
  code {
    padding: 2px var(--s-2);
    border: 1px solid var(--border-strong);
    border-radius: var(--r-1);
    background: var(--surface-2);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-3);
  }
</style>

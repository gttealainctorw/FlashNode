<script lang="ts">
  /** Flow 5: convert a simple Arduino sketch to MicroPython. Always experimental; the includes table is computed locally. */
  import { analyzeSketch, convertArduinoToMicroPython, type ConvertResult } from '../../lib/ai';
  import Badge from '../../design/Badge.svelte';
  import Button from '../../design/Button.svelte';
  import Icon from '../../design/Icon.svelte';
  import { ai } from '../../state/ai.svelte';
  import { i18n, t } from '../../state/i18n.svelte';
  import AiErrorNotice from './AiErrorNotice.svelte';
  import AiGate from './AiGate.svelte';
  import CodeBlock from './CodeBlock.svelte';
  import { sketchFiles } from './files';
  import type { FlowProps } from './flowTypes';
  import ResultMeta from './ResultMeta.svelte';
  import { TaskRunner } from './runner.svelte';
  import StreamBox from './StreamBox.svelte';

  let { snapshot, chip, validatePin, secrets, onApplyEdits }: FlowProps = $props();
  const runner = new TaskRunner(() => secrets);
  let result = $state<ConvertResult | undefined>(undefined);
  let applied = $state(false);

  const files = $derived(sketchFiles(snapshot));
  const analysis = $derived(analyzeSketch(files, i18n.lang));
  const tone = { builtin: 'ok', library: 'info', unsupported: 'err', unknown: 'warn' } as const;

  async function run(): Promise<void> {
    applied = false;
    result = await runner.run((ctx) => convertArduinoToMicroPython(ctx, { files, chip: chip ?? 'ESP32', validatePin }));
  }

  function apply(): void {
    if (!result) return;
    const ctx = runner.ctx;
    onApplyEdits?.(result.files.map((f) => ({ path: f.path, content: ctx ? ctx.restore(f.content) : f.content })));
    applied = true;
  }
</script>

<div class="flow">
  <p class="banner" role="note"><Icon name="flask" size={16} /> <span><strong>{t('ai.conv.experimental')}</strong> {t('ai.conv.experimental_body')}</span></p>

  {#if !files.length}
    <p class="muted">{t('ai.conv.nofiles')}</p>
  {:else}
    <section aria-label={t('ai.conv.includes')}>
      <h5>{t('ai.conv.includes')}</h5>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div class="scroll" tabindex="0" role="region" aria-label={t('ai.conv.includes')}>
        <table>
          <thead>
            <tr><th scope="col">{t('ai.conv.col.include')}</th><th scope="col">{t('ai.conv.col.status')}</th><th scope="col">{t('ai.conv.col.micropython')}</th></tr>
          </thead>
          <tbody>
            {#each analysis.includes as i (i.include)}
              <tr>
                <td class="mono">{i.include}</td>
                <td><Badge tone={tone[i.status]}>{t(`ai.conv.status.${i.status}`)}</Badge>{#if i.blocking}<span class="sr-only"> {t('ai.conv.blocking')}</span>{/if}</td>
                <td><span class="mono">{i.micropython ?? "—"}</span>{#if i.note}<div class="note">{i.note}</div>{/if}</td>
              </tr>
            {:else}
              <tr><td colspan="3" class="muted">{t('ai.conv.noincludes')}</td></tr>
            {/each}
          </tbody>
        </table>
      </div>
      {#if !analysis.feasible}
        <ul class="reasons">{#each analysis.reasons as r (r)}<li><Icon name="alert" size={14} /> {r}</li>{/each}</ul>
      {/if}
    </section>
  {/if}

  <AiGate>
    <div class="row"><Button variant="primary" icon="refresh" loading={runner.busy} disabled={!files.length || !analysis.feasible} onclick={() => void run()}>{t('ai.conv.run')}</Button></div>
    <StreamBox busy={runner.busy} text={runner.stream} onCancel={() => runner.cancel()} />
    {#if runner.cancelled}<p class="muted" role="status">{t('ai.cancelled')}</p>{/if}
    {#if runner.error}<AiErrorNotice error={runner.error} providerName={ai.name} onRetry={() => void run()} />{/if}

    {#if result}
      <section class="res" aria-label={t('ai.conv.result')}>
        {#if result.explanation}<p>{result.explanation}</p>{/if}
        <ResultMeta confidence={result.confidence} meta={result.meta} warnings={result.warnings} />
        {#each result.files as f, i (f.path)}<CodeBlock path={f.path} content={f.content} open={i === 0} />{/each}
        {#if result.mapping.length}
          <details>
            <summary>{t('ai.conv.mapping')}</summary>
            <ul class="map mono">{#each result.mapping as m (m.arduino + m.micropython)}<li>{m.arduino} → {m.micropython}</li>{/each}</ul>
          </details>
        {/if}
        {#if result.untranslated.length}
          <h5>{t('ai.conv.untranslated')}</h5>
          <ul class="untr">{#each result.untranslated as u (u)}<li>{u}</li>{/each}</ul>
        {/if}
        {#if applied}
          <p class="ok">{t('ai.done_item')}</p>
        {:else if result.files.length}
          <div class="row">
            <Button variant="primary" icon="check" disabled={!onApplyEdits} onclick={apply}>{t('ai.gen.apply')}</Button>
            <Button variant="ghost" icon="x" onclick={() => (result = undefined)}>{t('ai.discard')}</Button>
          </div>
        {/if}
      </section>
    {/if}
  </AiGate>
</div>

<style>
  .flow,
  .res {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
    min-width: 0;
  }
  .banner {
    display: flex;
    gap: var(--s-2);
    align-items: flex-start;
    padding: var(--s-3);
    border: 1px solid color-mix(in srgb, var(--warn) 55%, transparent);
    border-left: 3px solid var(--warn);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
    font-size: var(--fs-sm);
  }
  .banner :global(svg) {
    color: var(--warn);
    margin-top: 2px;
  }
  .muted,
  .note {
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  h5 {
    font-size: var(--fs-sm);
    margin: 0 0 var(--s-2);
  }
  .scroll {
    overflow-x: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--fs-sm);
  }
  th,
  td {
    padding: var(--s-2) var(--s-3);
    border-bottom: 1px solid var(--border);
    text-align: left;
    vertical-align: top;
  }
  th {
    font-size: var(--fs-label);
    letter-spacing: var(--tracking-label);
    text-transform: uppercase;
    color: var(--text-2);
    font-weight: 500;
  }
  .reasons {
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
    margin-top: var(--s-2);
    font-size: var(--fs-sm);
    color: var(--warn);
  }
  .untr {
    padding-left: var(--s-5);
    list-style: disc;
    font-size: var(--fs-sm);
  }
  .map {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin-top: var(--s-2);
    font-size: 12.5px;
    overflow-wrap: anywhere;
  }
  .ok {
    color: var(--ok);
    font-size: var(--fs-sm);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
  }
</style>

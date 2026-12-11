<script lang="ts">
  /** Flow 3: write a small MicroPython program from a description. Output is reviewed, linted and pin-checked locally. */
  import { generateMicroPython, type GenerateMicroPythonResult } from '../../lib/ai';
  import Button from '../../design/Button.svelte';
  import Field from '../../design/Field.svelte';
  import Switch from '../../design/Switch.svelte';
  import { ai } from '../../state/ai.svelte';
  import { t } from '../../state/i18n.svelte';
  import AiErrorNotice from './AiErrorNotice.svelte';
  import AiGate from './AiGate.svelte';
  import CodeBlock from './CodeBlock.svelte';
  import type { FlowProps } from './flowTypes';
  import ResultMeta from './ResultMeta.svelte';
  import { TaskRunner } from './runner.svelte';
  import StreamBox from './StreamBox.svelte';

  let { chip, validatePin, secrets, onApplyEdits }: FlowProps = $props();
  const runner = new TaskRunner(() => secrets);
  let description = $state('');
  let wifi = $state(false);
  let result = $state<GenerateMicroPythonResult | undefined>(undefined);
  let applied = $state(false);

  async function run(): Promise<void> {
    applied = false;
    const text = description.trim();
    if (!text) return;
    result = await runner.run((ctx) => generateMicroPython(ctx, { description: text, chip: chip ?? 'ESP32', constraints: { wifi }, validatePin }));
  }

  function apply(): void {
    if (!result) return;
    const ctx = runner.ctx;
    onApplyEdits?.(result.files.map((f) => ({ path: f.path, content: ctx ? ctx.restore(f.content) : f.content })));
    applied = true;
  }
</script>

<div class="flow">
  <p class="desc">{t('ai.gen.desc')}</p>
  <AiGate>
    <Field label={t('ai.gen.label')} hint={t('ai.gen.hint')}>
      {#snippet children({ id, describedby })}
        <textarea {id} class="ta" aria-describedby={describedby} rows="4" maxlength="2000" bind:value={description} placeholder={t('ai.gen.placeholder')}></textarea>
      {/snippet}
    </Field>
    <Switch bind:checked={wifi} label={t('ai.gen.wifi')} hint={t('ai.gen.wifi_hint')} />
    <div class="row"><Button variant="primary" icon="edit" loading={runner.busy} disabled={!description.trim()} onclick={() => void run()}>{t('ai.gen.run')}</Button></div>
    <StreamBox busy={runner.busy} text={runner.stream} onCancel={() => runner.cancel()} />
    {#if runner.cancelled}<p class="muted" role="status">{t('ai.cancelled')}</p>{/if}
    {#if runner.error}<AiErrorNotice error={runner.error} providerName={ai.name} onRetry={() => void run()} />{/if}

    {#if result}
      <section class="res" aria-label={t('ai.gen.result')}>
        <p>{result.explanation}</p>
        <ResultMeta confidence={result.confidence} meta={result.meta} warnings={result.warnings} dropped={result.dropped} />
        {#each result.files as f, i (f.path)}<CodeBlock path={f.path} content={f.content} open={i === 0} />{/each}
        {#if result.pinsUsed.length}
          <p class="muted mono">{result.pinsUsed.map((p) => `GPIO${p.gpio}${p.purpose ? ' ' + p.purpose : ''}${p.check.level !== 'ok' ? ' ⚠' : ''}`).join(' · ')}</p>
        {/if}
        {#if result.libsNeeded.length}<p class="muted">{t('ai.gen.libs', { libs: result.libsNeeded.join(', ') })}</p>{/if}
        {#if applied}
          <p class="ok">{t('ai.done_item')}</p>
        {:else}
          <div class="row">
            <Button variant="primary" icon="check" disabled={!onApplyEdits || !result.files.length} onclick={apply}>{t('ai.gen.apply')}</Button>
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
  .desc,
  .muted {
    font-size: var(--fs-sm);
    color: var(--text-2);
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
  .ta {
    width: 100%;
    padding: var(--s-2) var(--s-3);
    border: 1px solid var(--control-border);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
    box-shadow: var(--shadow-inset);
    color: var(--text);
    font-size: var(--fs-sm);
    resize: vertical;
    min-height: 88px;
  }
  .ta::placeholder {
    color: var(--text-2);
    opacity: 0.8;
  }
</style>

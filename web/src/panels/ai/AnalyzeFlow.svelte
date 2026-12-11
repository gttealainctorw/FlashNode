<script lang="ts">
  /** Flow 1: analyze the repository. The deterministic detection stays in charge; the AI adds a summary and suggestions. */
  import { analyzeRepo, type AnalyzeRepoResult } from '../../lib/ai';
  import type { ConfigField } from '../../lib/contracts';
  import Badge from '../../design/Badge.svelte';
  import Button from '../../design/Button.svelte';
  import { ai } from '../../state/ai.svelte';
  import { t } from '../../state/i18n.svelte';
  import AiErrorNotice from './AiErrorNotice.svelte';
  import AiGate from './AiGate.svelte';
  import type { FlowProps } from './flowTypes';
  import ResultMeta from './ResultMeta.svelte';
  import { TaskRunner } from './runner.svelte';
  import StreamBox from './StreamBox.svelte';

  let { snapshot, detection, plan, secrets, onConfigFields }: FlowProps = $props();
  const runner = new TaskRunner(() => secrets);
  let result = $state<AnalyzeRepoResult | undefined>(undefined);
  let accepted = $state<ReadonlySet<string>>(new Set());

  async function run(): Promise<void> {
    accepted = new Set();
    result = await runner.run((ctx) => analyzeRepo(ctx, snapshot, detection, { configFields: plan?.config, pinUses: plan?.pins, warnings: plan?.warnings }));
  }

  function accept(fields: readonly ConfigField[]): void {
    if (!fields.length) return;
    onConfigFields?.([...fields]);
    accepted = new Set([...accepted, ...fields.map((f) => f.key)]);
  }
  const pending = $derived((result?.configFields ?? []).filter((f) => !accepted.has(f.key)));
</script>

<div class="flow">
  <p class="desc">{t('ai.analyze.desc')}</p>
  <AiGate>
    <div class="row"><Button variant="primary" icon="search" loading={runner.busy} onclick={() => void run()}>{t('ai.analyze.run')}</Button></div>
    <StreamBox busy={runner.busy} text={runner.stream} onCancel={() => runner.cancel()} />
    {#if runner.cancelled}<p class="muted" role="status">{t('ai.cancelled')}</p>{/if}
    {#if runner.error}<AiErrorNotice error={runner.error} providerName={ai.name} onRetry={() => void run()} />{/if}

    {#if result}
      <section class="res" aria-label={t('ai.analyze.result')}>
        <p class="summary">{result.summary}</p>
        <ResultMeta confidence={result.confidence} meta={result.meta} warnings={result.warnings} dropped={result.dropped} />

        {#if result.steps.length}
          <h5>{t('ai.analyze.steps')}</h5>
          <ol class="steps">{#each result.steps as s (s)}<li>{s}</li>{/each}</ol>
        {/if}

        {#if result.configFields.length}
          <div class="fh">
            <h5>{t('ai.analyze.fields')}</h5>
            {#if pending.length > 1}<Button size="sm" icon="check" onclick={() => accept(pending)}>{t('ai.analyze.accept_all', { n: pending.length })}</Button>{/if}
          </div>
          <ul class="fields">
            {#each result.configFields as f (f.key)}
              <li class="field">
                <div class="fname">
                  <code class="mono">{f.key}</code>
                  {#if f.secret}<Badge tone="warn">{t('ai.analyze.secret')}</Badge>{/if}
                  <span class="muted mono">{f.file}</span>
                </div>
                <p>{f.label}{f.description ? ' — ' + f.description : ''}</p>
                {#if f.default !== undefined && !f.secret}<p class="muted">{t('ai.analyze.default', { value: f.default })}</p>{/if}
                {#if accepted.has(f.key)}
                  <span class="ok">{t('ai.accepted')}</span>
                {:else}
                  <Button size="sm" icon="plus" onclick={() => accept([f])}>{t('ai.analyze.accept')}</Button>
                {/if}
              </li>
            {/each}
          </ul>
        {/if}

        {#if result.pinUses.length}
          <h5>{t('ai.analyze.pins')}</h5>
          <ul class="pins mono">
            {#each result.pinUses as p (`${p.file}:${p.line}:${p.gpio}`)}
              <li>{p.file}:{p.line} · GPIO{p.gpio}{p.purpose ? ' · ' + p.purpose : ''}</li>
            {/each}
          </ul>
        {/if}
      </section>
    {/if}
  </AiGate>
</div>

<style>
  h5 {
    margin: 0;
  }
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
  .row,
  .fh {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
    align-items: center;
    justify-content: space-between;
  }
  .row {
    justify-content: flex-start;
  }
  .summary {
    font-size: var(--fs-base);
  }
  h5 {
    font-size: var(--fs-sm);
  }
  .steps {
    padding-left: var(--s-5);
    list-style: decimal;
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
    font-size: var(--fs-sm);
  }
  .fields {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
  }
  .field {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--s-1);
    padding: var(--s-3);
    border: 1px solid var(--border);
    border-radius: var(--r-1);
    background: var(--surface-2);
    font-size: var(--fs-sm);
  }
  .fname {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-2);
  }
  .ok {
    color: var(--ok);
    font-size: var(--fs-sm);
  }
  .pins {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 12.5px;
    color: var(--text-2);
    overflow-wrap: anywhere;
  }
</style>

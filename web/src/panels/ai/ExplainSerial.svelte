<script lang="ts">
  /**
   * Serial-log diagnosis card (owner: agent D2), embedded by the Monitor panel. Contract (planner-owned):
   * - `log`: the recent monitor output (plain text, newest last).
   * Shows the deterministic local diagnosis first (no AI, no network); "Explain with AI" is optional and only offered
   * when an AI provider is set up. Optional extra prop: `chip` (a hint for the AI).
   */
  import { classifySerialLog, explainSerialError, type ExplainResult } from '../../lib/ai';
  import Badge from '../../design/Badge.svelte';
  import Button from '../../design/Button.svelte';
  import Card from '../../design/Card.svelte';
  import Icon from '../../design/Icon.svelte';
  import { ai } from '../../state/ai.svelte';
  import { i18n, t } from '../../state/i18n.svelte';
  import AiErrorNotice from './AiErrorNotice.svelte';
  import AiGate from './AiGate.svelte';
  import ResultMeta from './ResultMeta.svelte';
  import { TaskRunner } from './runner.svelte';
  import StreamBox from './StreamBox.svelte';

  let { log, chip }: { log: string; chip?: string } = $props();

  const WINDOW = 20000;
  // The monitor can emit many chunks per second: analyse at most ~3 times a second.
  let settled = $state('');
  $effect(() => {
    const current = log;
    const id = setTimeout(() => (settled = current.slice(-WINDOW)), settled === '' ? 0 : 300);
    return () => clearTimeout(id);
  });
  const analysis = $derived(classifySerialLog(settled, i18n.lang));
  const primary = $derived(analysis.primary);
  const others = $derived(analysis.diagnoses.filter((d) => d.id !== primary?.id));

  const runner = new TaskRunner();
  let result = $state<ExplainResult | undefined>(undefined);
  let forLog = $state('');

  async function explain(): Promise<void> {
    forLog = settled;
    const r = await runner.run((ctx) => explainSerialError(ctx, settled, { chip, lang: i18n.lang }));
    result = r;
  }
  const stale = $derived(result !== undefined && forLog !== settled);
  const tone = (s: 'error' | 'warn' | 'info'): 'err' | 'warn' | 'info' => (s === 'error' ? 'err' : s);
</script>

<Card title={t('ai.explain.title')} eyebrow="AI">
  {#snippet actions()}
    {#if analysis.resets > 1}<Badge tone="warn">{t('ai.explain.resets', { n: analysis.resets })}</Badge>{/if}
  {/snippet}

  <div class="ex">
    <section aria-label={t('ai.explain.local')} aria-live="polite">
      <h4 class="label">{t('ai.explain.local')}</h4>
      {#if !settled.trim()}
        <p class="muted">{t('ai.explain.empty')}</p>
      {:else if !primary}
        <p class="muted"><Icon name="check" size={16} /> {t('ai.explain.nothing')}</p>
      {:else}
        <article class="diag">
          <div class="dh"><Badge tone={tone(primary.severity)}>{t(`ai.sev.${primary.severity}`)}</Badge><h5>{primary.title}</h5></div>
          <p>{primary.body}</p>
          {#if primary.fixes.length}
            <h6 class="label">{t('ai.explain.try')}</h6>
            <ol class="fixes">{#each primary.fixes as f (f)}<li>{f}</li>{/each}</ol>
          {/if}
          {#if primary.evidence.length}
            <details>
              <summary>{t('ai.explain.evidence')}</summary>
              <pre class="mono ev">{primary.evidence.join('\n')}</pre>
            </details>
          {/if}
        </article>
        {#each others as d (d.id)}
          <details class="other">
            <summary><Badge tone={tone(d.severity)}>{t(`ai.sev.${d.severity}`)}</Badge> {d.title}</summary>
            <p>{d.body}</p>
            {#if d.fixes.length}<ol class="fixes">{#each d.fixes as f (f)}<li>{f}</li>{/each}</ol>{/if}
          </details>
        {/each}
        <p class="muted small">{t('ai.explain.local_note')}</p>
      {/if}
    </section>

    {#if settled.trim()}
      <AiGate>
        <div class="row">
          <Button variant="primary" icon="flask" loading={runner.busy} onclick={() => void explain()}>{t('ai.explain.button')}</Button>
          {#if stale}<span class="muted small">{t('ai.explain.stale')}</span>{/if}
        </div>
        <StreamBox busy={runner.busy} text={runner.stream} onCancel={() => runner.cancel()} />
        {#if runner.cancelled}<p class="muted" role="status">{t('ai.cancelled')}</p>{/if}
        {#if runner.error}<AiErrorNotice error={runner.error} providerName={ai.name} onRetry={() => void explain()} />{/if}
        {#if result}
          <section class="ai" aria-label={t('ai.explain.ai_title')}>
            <h4 class="label">{t('ai.explain.ai_title')}</h4>
            {#if result.ai}
              <p>{result.ai.explanation}</p>
              {#if result.ai.likelyCauses.length}
                <h6 class="label">{t('ai.explain.causes')}</h6>
                <ul class="list">{#each result.ai.likelyCauses as c (c)}<li>{c}</li>{/each}</ul>
              {/if}
              {#if result.ai.steps.length}
                <h6 class="label">{t('ai.explain.try')}</h6>
                <ol class="fixes">{#each result.ai.steps as s (s)}<li>{s}</li>{/each}</ol>
              {/if}
              <ResultMeta confidence={result.ai.confidence} meta={result.ai.meta} warnings={result.warnings} review={false} />
            {:else}
              <p class="muted">{t('ai.explain.ai_failed')}</p>
            {/if}
          </section>
        {/if}
      </AiGate>
    {/if}
  </div>
</Card>

<style>
  h4,
  h5,
  h6 {
    margin: 0;
  }
  .ex,
  .diag,
  .ai {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
    min-width: 0;
  }
  .muted {
    display: flex;
    gap: var(--s-2);
    align-items: center;
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  .small {
    font-size: 12px;
  }
  .diag {
    padding: var(--s-3) var(--s-4);
    border: 1px solid var(--border-strong);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
    font-size: var(--fs-sm);
  }
  .dh {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
    align-items: center;
  }
  h5 {
    font-size: var(--fs-base);
  }
  .fixes {
    padding-left: var(--s-5);
    list-style: decimal;
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
  }
  .list {
    padding-left: var(--s-5);
    list-style: disc;
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
    font-size: var(--fs-sm);
  }
  .ev {
    margin: var(--s-2) 0 0;
    max-height: 160px;
    overflow: auto;
    font-size: 12px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    color: var(--text-2);
  }
  summary {
    cursor: pointer;
    font-size: var(--fs-sm);
  }
  .other {
    font-size: var(--fs-sm);
    padding: var(--s-2) var(--s-3);
    border: 1px solid var(--border);
    border-radius: var(--r-1);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-3);
    align-items: center;
  }
  .ai {
    padding-top: var(--s-2);
    border-top: 1px solid var(--border);
    font-size: var(--fs-sm);
  }
</style>

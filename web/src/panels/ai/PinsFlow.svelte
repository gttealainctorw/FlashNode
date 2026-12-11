<script lang="ts">
  /** Flow 2: adapt pins. The local scan of risky pins is always shown; the AI only proposes line edits to fix them. */
  import { adaptPins, collectPinIssues, type AdaptPinsResult } from '../../lib/ai';
  import Badge from '../../design/Badge.svelte';
  import Button from '../../design/Button.svelte';
  import Field from '../../design/Field.svelte';
  import Icon from '../../design/Icon.svelte';
  import Input from '../../design/Input.svelte';
  import { ai } from '../../state/ai.svelte';
  import { t } from '../../state/i18n.svelte';
  import AiErrorNotice from './AiErrorNotice.svelte';
  import AiGate from './AiGate.svelte';
  import DiffView from './DiffView.svelte';
  import { codeFiles } from './files';
  import type { FlowProps } from './flowTypes';
  import ResultMeta from './ResultMeta.svelte';
  import { TaskRunner } from './runner.svelte';
  import StreamBox from './StreamBox.svelte';

  let { snapshot, chip, validatePin, secrets, onApplyEdits }: FlowProps = $props();
  const runner = new TaskRunner(() => secrets);
  let goal = $state('');
  let result = $state<AdaptPinsResult | undefined>(undefined);
  let done = $state<ReadonlySet<string>>(new Set());

  const files = $derived(codeFiles(snapshot));
  const issues = $derived(collectPinIssues(files, validatePin));

  async function run(): Promise<void> {
    done = new Set();
    result = await runner.run((ctx) => adaptPins(ctx, { files, chip: chip ?? 'ESP32', issues, goal: goal.trim() || undefined, validatePin }));
  }

  function apply(file: string, newText: string): void {
    const content = runner.ctx ? runner.ctx.restore(newText) : newText;
    onApplyEdits?.([{ path: file, content }]);
    done = new Set([...done, file]);
  }
  const discard = (file: string): void => {
    done = new Set([...done, file]);
  };
</script>

<div class="flow">
  <p class="desc">{t('ai.pins.desc')}</p>

  <section aria-label={t('ai.pins.local')}>
    <h5>{t('ai.pins.local')}</h5>
    {#if !files.length}
      <p class="muted">{t('ai.pins.nofiles')}</p>
    {:else if !issues.length}
      <p class="ok"><Icon name="check" size={16} /> {t('ai.pins.none')}</p>
    {:else}
      <ul class="issues">
        {#each issues as i (`${i.file}:${i.line}:${i.gpio}`)}
          <li><Badge tone={i.level === 'error' ? 'err' : 'warn'}>{i.level === 'error' ? t('ai.pins.error') : t('ai.pins.warn')}</Badge> <span class="mono">{i.file}:{i.line} · GPIO{i.gpio}</span> <span>{i.message}</span></li>
        {/each}
      </ul>
    {/if}
  </section>

  <AiGate>
    <Field label={t('ai.pins.goal')} hint={t('ai.pins.goal_hint')}>
      {#snippet children({ id, describedby })}
        <Input {id} aria-describedby={describedby} bind:value={goal} maxlength={300} autocomplete="off" />
      {/snippet}
    </Field>
    <div class="row"><Button variant="primary" icon="chip" loading={runner.busy} disabled={!files.length} onclick={() => void run()}>{t('ai.pins.run')}</Button></div>
    <StreamBox busy={runner.busy} text={runner.stream} onCancel={() => runner.cancel()} />
    {#if runner.cancelled}<p class="muted" role="status">{t('ai.cancelled')}</p>{/if}
    {#if runner.error}<AiErrorNotice error={runner.error} providerName={ai.name} onRetry={() => void run()} />{/if}

    {#if result}
      <section class="res" aria-label={t('ai.pins.result')}>
        {#if result.skipped}
          <p class="ok"><Icon name="check" size={16} /> {t('ai.pins.skipped')}</p>
        {:else}
          <ResultMeta confidence={result.confidence} meta={result.meta} warnings={result.warnings} dropped={result.dropped} />
          {#each result.notes as n (n)}<p class="muted">{n}</p>{/each}
          {#if !result.edits.length}<p class="muted">{t('ai.pins.noedits')}</p>{/if}
          {#each result.edits as e (e.file)}
            <article class="edit">
              <p class="why">{e.rationale}</p>
              <DiffView diff={e.diff} file={e.file} />
              {#each e.flags as f (f)}<p class="flag"><Icon name="alert" size={14} /> {f}</p>{/each}
              {#if e.newPins.length}
                <p class="muted mono">{e.newPins.map((p) => `GPIO${p.gpio}${p.purpose ? ' ' + p.purpose : ''}`).join(' · ')}</p>
              {/if}
              {#if done.has(e.file)}
                <p class="ok"><Icon name="check" size={16} /> {t('ai.done_item')}</p>
              {:else}
                <div class="row">
                  <Button variant="primary" icon="check" disabled={!onApplyEdits} onclick={() => apply(e.file, e.newText)}>{t('ai.apply')}</Button>
                  <Button variant="ghost" icon="x" onclick={() => discard(e.file)}>{t('ai.discard')}</Button>
                </div>
              {/if}
            </article>
          {/each}
          {#if result.remainingIssues.length}
            <p class="muted">{t('ai.pins.remaining', { n: result.remainingIssues.length })}</p>
          {/if}
        {/if}
      </section>
    {/if}
  </AiGate>
</div>

<style>
  .flow,
  .res,
  .edit {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
    min-width: 0;
  }
  .edit {
    padding: var(--s-3);
    border: 1px solid var(--border);
    border-radius: var(--r-1);
    background: var(--surface-2);
  }
  .desc,
  .muted,
  .why {
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  h5 {
    font-size: var(--fs-sm);
    margin: 0 0 var(--s-2);
  }
  .issues {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
    font-size: var(--fs-sm);
  }
  .issues li {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
    align-items: center;
  }
  .ok {
    display: flex;
    gap: var(--s-2);
    align-items: center;
    color: var(--ok);
    font-size: var(--fs-sm);
  }
  .flag {
    display: flex;
    gap: var(--s-2);
    align-items: center;
    font-size: var(--fs-sm);
    color: var(--warn);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
  }
</style>

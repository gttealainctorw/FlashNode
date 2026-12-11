<script lang="ts">
  /**
   * Flow 4: fix a MicroPython error. One proposal per round, at most 3 rounds. Nothing is applied until the user
   * presses Apply; after applying, run the program yourself and paste the new error for the next round.
   */
  import { MAX_FIX_ITERATIONS, fixFromTraceback, parseTraceback, type FixProposal } from '../../lib/ai';
  import Badge from '../../design/Badge.svelte';
  import Button from '../../design/Button.svelte';
  import Field from '../../design/Field.svelte';
  import Icon from '../../design/Icon.svelte';
  import { ai } from '../../state/ai.svelte';
  import { t } from '../../state/i18n.svelte';
  import AiErrorNotice from './AiErrorNotice.svelte';
  import AiGate from './AiGate.svelte';
  import CodeBlock from './CodeBlock.svelte';
  import DiffView from './DiffView.svelte';
  import { pythonFiles } from './files';
  import type { FlowProps } from './flowTypes';
  import ResultMeta from './ResultMeta.svelte';
  import { TaskRunner } from './runner.svelte';
  import StreamBox from './StreamBox.svelte';

  let { snapshot, validatePin, secrets, onApplyEdits, traceback: initialTraceback = '' }: FlowProps & { traceback?: string } = $props();
  const runner = new TaskRunner(() => secrets);
  // svelte-ignore state_referenced_locally
  let traceback = $state(initialTraceback);
  let round = $state(1);
  let previous = $state<string[]>([]);
  /** Real (restored) text of the files the user already applied in earlier rounds. */
  let overlay = $state<ReadonlyMap<string, string>>(new Map());
  let proposal = $state<FixProposal | undefined>(undefined);
  let applied = $state(false);

  const files = $derived(pythonFiles(snapshot, overlay));
  const parsed = $derived(parseTraceback(traceback));
  const exhausted = $derived(round > MAX_FIX_ITERATIONS);

  async function run(): Promise<void> {
    if (exhausted || !traceback.trim()) return;
    applied = false;
    proposal = await runner.run((ctx) => fixFromTraceback(ctx, { files, traceback, iteration: round, previous, validatePin }));
  }

  function apply(): void {
    if (!proposal) return;
    const ctx = runner.ctx;
    const restore = (s: string): string => (ctx ? ctx.restore(s) : s);
    const out = [...proposal.edits.map((e) => ({ path: e.file, content: restore(e.newText) })), ...proposal.newFiles.map((f) => ({ path: f.path, content: restore(f.text) }))];
    onApplyEdits?.(out);
    overlay = new Map([...overlay, ...out.map((o) => [o.path, o.content] as const)]);
    previous = [...previous, proposal.explanation];
    applied = true;
    round += 1;
  }

  function discard(): void {
    if (proposal) previous = [...previous, proposal.explanation];
    proposal = undefined;
    round += 1;
  }

  function restart(): void {
    round = 1;
    previous = [];
    proposal = undefined;
    applied = false;
    runner.clear();
  }
</script>

<div class="flow">
  <p class="desc">{t('ai.fix.desc')}</p>
  <Field label={t('ai.fix.label')} hint={t('ai.fix.hint')}>
    {#snippet children({ id, describedby })}
      <textarea {id} class="ta mono" aria-describedby={describedby} rows="6" maxlength="6000" spellcheck="false" bind:value={traceback} placeholder="Traceback (most recent call last):"></textarea>
    {/snippet}
  </Field>
  {#if parsed}
    <p class="parsed mono"><Badge tone="err">{parsed.errorType}</Badge> {parsed.userFrame ? `${parsed.userFrame.file}:${parsed.userFrame.line}` : ''} {parsed.message}</p>
  {/if}

  <AiGate>
    <p class="round" role="status"><Badge tone={exhausted ? 'warn' : 'accent'}>{t('ai.fix.round', { n: Math.min(round, MAX_FIX_ITERATIONS), max: MAX_FIX_ITERATIONS })}</Badge></p>
    {#if exhausted}
      <p class="muted">{t('ai.fix.limit')}</p>
      <div><Button icon="reset" onclick={restart}>{t('ai.fix.restart')}</Button></div>
    {:else}
      <div class="row"><Button variant="primary" icon="flask" loading={runner.busy} disabled={!traceback.trim() || !files.length} onclick={() => void run()}>{t('ai.fix.run')}</Button></div>
    {/if}
    {#if !files.length}<p class="muted">{t('ai.fix.nofiles')}</p>{/if}
    <StreamBox busy={runner.busy} text={runner.stream} onCancel={() => runner.cancel()} />
    {#if runner.cancelled}<p class="muted" role="status">{t('ai.cancelled')}</p>{/if}
    {#if runner.error}<AiErrorNotice error={runner.error} providerName={ai.name} onRetry={() => void run()} />{/if}

    {#if proposal}
      <section class="res" aria-label={t('ai.fix.result')}>
        <p>{proposal.explanation}</p>
        <ResultMeta confidence={proposal.confidence} meta={proposal.meta} warnings={proposal.warnings} dropped={proposal.dropped} />
        {#each proposal.edits as e (e.file)}
          <p class="why">{e.rationale}</p>
          <DiffView diff={e.diff} file={e.file} />
        {/each}
        {#each proposal.newFiles as f (f.path)}<CodeBlock path={f.path} content={f.text} open />{/each}
        {#if applied}
          <p class="ok"><Icon name="check" size={16} /> {t('ai.fix.applied')}</p>
        {:else if proposal.edits.length || proposal.newFiles.length}
          <p class="muted">{t('ai.fix.manual')}</p>
          <div class="row">
            <Button variant="primary" icon="check" disabled={!onApplyEdits} onclick={apply}>{t('ai.fix.apply')}</Button>
            <Button variant="ghost" icon="x" onclick={discard}>{t('ai.fix.cancel')}</Button>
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
  .muted,
  .why {
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  .ok {
    display: flex;
    gap: var(--s-2);
    align-items: center;
    color: var(--ok);
    font-size: var(--fs-sm);
  }
  .parsed {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
    align-items: center;
    font-size: 12.5px;
    overflow-wrap: anywhere;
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
    font-size: 12.5px;
    resize: vertical;
    min-height: 100px;
  }
</style>

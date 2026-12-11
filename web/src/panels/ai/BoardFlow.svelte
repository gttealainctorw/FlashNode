<script lang="ts">
  /** Flow 6: identify the board from a photo. Vision providers only. Candidates are suggestions; the user confirms. */
  import { describeDestination, identifyBoardFromPhoto, type IdentifyBoardResult } from '../../lib/ai';
  import Badge from '../../design/Badge.svelte';
  import Button from '../../design/Button.svelte';
  import Field from '../../design/Field.svelte';
  import Icon from '../../design/Icon.svelte';
  import { ai } from '../../state/ai.svelte';
  import { t } from '../../state/i18n.svelte';
  import AiErrorNotice from './AiErrorNotice.svelte';
  import AiGate from './AiGate.svelte';
  import { fileToBase64 } from './files';
  import type { FlowProps } from './flowTypes';
  import { confidenceLabel, pct } from './format';
  import ResultMeta from './ResultMeta.svelte';
  import { TaskRunner } from './runner.svelte';
  import StreamBox from './StreamBox.svelte';

  let { chip, secrets, onChipConfirmed }: FlowProps & { onChipConfirmed?: (chip: string, boardName: string) => void } = $props();
  const runner = new TaskRunner(() => secrets);
  let file = $state<File | undefined>(undefined);
  let preview = $state<string | undefined>(undefined);
  let fileError = $state('');
  let result = $state<IdentifyBoardResult | undefined>(undefined);
  let confirmed = $state<string | undefined>(undefined);

  const dest = $derived(ai.provider ? describeDestination(ai.provider) : undefined);

  $effect(() => {
    const f = file;
    if (!f) {
      preview = undefined;
      return;
    }
    const url = URL.createObjectURL(f);
    preview = url;
    return () => URL.revokeObjectURL(url);
  });

  function pick(e: Event & { currentTarget: HTMLInputElement }): void {
    fileError = '';
    result = undefined;
    confirmed = undefined;
    const f = e.currentTarget.files?.[0];
    if (!f) {
      file = undefined;
      return;
    }
    if (!/^image\/(png|jpeg|webp)$/.test(f.type)) {
      fileError = t('ai.board.badtype');
      file = undefined;
      return;
    }
    if (f.size > 4 * 1024 * 1024) {
      fileError = t('ai.board.toobig');
      file = undefined;
      return;
    }
    file = f;
  }

  async function run(): Promise<void> {
    const f = file;
    if (!f) return;
    confirmed = undefined;
    const image = await fileToBase64(f);
    result = await runner.run((ctx) => identifyBoardFromPhoto(ctx, image, { detectedChip: chip }));
  }
</script>

<div class="flow">
  <p class="desc">{t('ai.board.desc')}</p>
  {#if !ai.supportsVision && ai.provider && !ai.off}
    <p class="warn" role="note"><Icon name="alert" size={16} /> {t('ai.board.novision')}</p>
  {/if}
  <AiGate>
    {#if ai.supportsVision}
      <Field label={t('ai.board.photo')} hint={t('ai.board.hint')} error={fileError || undefined}>
        {#snippet children({ id, describedby, invalid })}
          <input {id} class="file" type="file" accept="image/png,image/jpeg,image/webp" aria-describedby={describedby} aria-invalid={invalid || undefined} onchange={pick} />
        {/snippet}
      </Field>
      {#if preview}<img class="prev" src={preview} alt={t('ai.board.preview')} />{/if}
      {#if dest}<p class="muted">{t('ai.board.sent_to', { host: dest.host })}</p>{/if}
      <div class="row"><Button variant="primary" icon="eye" loading={runner.busy} disabled={!file} onclick={() => void run()}>{t('ai.board.run')}</Button></div>
      <StreamBox busy={runner.busy} text={runner.stream} onCancel={() => runner.cancel()} />
      {#if runner.cancelled}<p class="muted" role="status">{t('ai.cancelled')}</p>{/if}
      {#if runner.error}<AiErrorNotice error={runner.error} providerName={ai.name} onRetry={() => void run()} />{/if}

      {#if result}
        <section class="res" aria-label={t('ai.board.result')}>
          <ResultMeta meta={result.meta} warnings={result.warnings} />
          {#if !result.candidates.length}<p class="muted">{t('ai.board.none')}</p>{/if}
          <ul class="cands">
            {#each result.candidates as c (c.boardName)}
              {@const lbl = confidenceLabel(c.confidence)}
              <li class="cand">
                <div class="ch">
                  <strong>{c.boardName}</strong>
                  <Badge tone={lbl === 'high' ? 'ok' : lbl === 'medium' ? 'warn' : 'err'}>{t('ai.confidence', { pct: pct(c.confidence) })}</Badge>
                  {#if c.chip}<Badge tone="neutral">{c.chip}</Badge>{/if}
                </div>
                {#if c.evidence.length}<ul class="ev">{#each c.evidence as ev (ev)}<li>{ev}</li>{/each}</ul>{/if}
                {#if c.pinLabels.length}<p class="muted mono">{c.pinLabels.join(' · ')}</p>{/if}
                {#if confirmed === c.boardName}
                  <p class="ok"><Icon name="check" size={16} /> {t('ai.board.confirmed')}</p>
                {:else}
                  <Button size="sm" icon="check" onclick={() => { confirmed = c.boardName; if (c.chip) onChipConfirmed?.(c.chip, c.boardName); }}>{t('ai.board.confirm')}</Button>
                {/if}
              </li>
            {/each}
          </ul>
          {#if result.visibleText.length}<p class="muted mono">{t('ai.board.text')}: {result.visibleText.join(' · ')}</p>{/if}
        </section>
      {/if}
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
  .warn {
    display: flex;
    gap: var(--s-2);
    align-items: flex-start;
    font-size: var(--fs-sm);
    color: var(--warn);
  }
  .file {
    width: 100%;
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  .file::file-selector-button {
    min-height: 36px;
    margin-right: var(--s-3);
    padding: 0 var(--s-4);
    border: 1px solid var(--control-border);
    border-radius: var(--r-1);
    background: var(--surface-2);
    color: var(--text);
    font: inherit;
    font-weight: 500;
    cursor: pointer;
  }
  .prev {
    max-width: min(100%, 320px);
    max-height: 220px;
    object-fit: contain;
    border: 1px solid var(--border-strong);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
  }
  .row {
    display: flex;
    gap: var(--s-2);
  }
  .cands {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
  }
  .cand {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--s-2);
    padding: var(--s-3);
    border: 1px solid var(--border);
    border-radius: var(--r-1);
    background: var(--surface-2);
    font-size: var(--fs-sm);
  }
  .ch {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
    align-items: center;
  }
  .ev {
    padding-left: var(--s-4);
    list-style: disc;
    color: var(--text-2);
  }
  .ok {
    display: flex;
    gap: var(--s-2);
    align-items: center;
    color: var(--ok);
  }
</style>

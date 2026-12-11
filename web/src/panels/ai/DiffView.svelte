<script lang="ts">
  /**
   * Unified diff viewer. Every line is rendered as plain text (never HTML). Added and removed lines are told apart by
   * colour AND by a visible +/- sign AND by hidden text for screen readers, so colour is never the only signal.
   */
  import { t } from '../../state/i18n.svelte';
  import { parseDiff } from './format';

  let { diff, file = '' }: { diff: string; file?: string } = $props();
  const parsed = $derived(parseDiff(diff));
  const summary = $derived(t('ai.diff.summary', { add: parsed.added, del: parsed.removed }));
</script>

<figure class="diff" aria-label={t('ai.diff.label', { file: file || '—' })}>
  <figcaption class="cap">
    <span class="fname mono">{file || t('ai.diff.title')}</span>
    <span class="sum mono tnum"><span class="plus">+{parsed.added}</span> <span class="minus">−{parsed.removed}</span></span>
  </figcaption>
  <p class="sr-only">{summary}</p>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div class="scroll" tabindex="0" role="region" aria-label={t('ai.diff.scroll')}>
    <ul class="rows mono">
      {#each parsed.rows as row, i (i)}
        <li class="row {row.kind}">
          <span class="sign" aria-hidden="true">{row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ' '}</span>
          {#if row.kind === 'add'}<span class="sr-only">{t('ai.diff.added')}: </span>{:else if row.kind === 'del'}<span class="sr-only">{t('ai.diff.removed')}: </span>{/if}
          <span class="code">{row.text}</span>
        </li>
      {/each}
    </ul>
  </div>
</figure>

<style>
  .diff {
    margin: 0;
    border: 1px solid var(--control-border);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
    min-width: 0;
  }
  .cap {
    display: flex;
    justify-content: space-between;
    gap: var(--s-3);
    padding: var(--s-2) var(--s-3);
    border-bottom: 1px solid var(--border);
    min-width: 0;
  }
  .fname {
    font-size: var(--fs-sm);
    overflow-wrap: anywhere;
  }
  .sum {
    font-size: var(--fs-sm);
    white-space: nowrap;
  }
  .plus {
    color: var(--ok);
  }
  .minus {
    color: var(--err);
  }
  .scroll {
    max-height: 320px;
    overflow: auto;
  }
  .rows {
    margin: 0;
    padding: var(--s-1) 0;
    font-size: 12.5px;
    line-height: 1.5;
    min-width: max-content;
  }
  .row {
    display: flex;
    gap: var(--s-2);
    padding: 0 var(--s-3);
    white-space: pre;
  }
  .sign {
    flex: none;
    width: 1ch;
    color: var(--text-2);
  }
  .add {
    background: color-mix(in srgb, var(--ok) 14%, transparent);
  }
  .add .sign {
    color: var(--ok);
  }
  .del {
    background: color-mix(in srgb, var(--err) 14%, transparent);
  }
  .del .sign {
    color: var(--err);
  }
  .hunk {
    color: var(--info);
    background: color-mix(in srgb, var(--info) 10%, transparent);
  }
  .file {
    color: var(--text-2);
  }
</style>

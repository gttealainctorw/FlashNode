<script lang="ts">
  /** Progress line + raw streaming text of a running task, with a Cancel button. Plain text only. */
  import Button from '../../design/Button.svelte';
  import Progress from '../../design/Progress.svelte';
  import { t } from '../../state/i18n.svelte';

  interface Props {
    busy: boolean;
    text: string;
    onCancel: () => void;
    label?: string;
  }
  let { busy, text, onCancel, label }: Props = $props();
  let box: HTMLPreElement | undefined = $state();
  $effect(() => {
    void text;
    if (box) box.scrollTop = box.scrollHeight;
  });
</script>

{#if busy}
  <div class="stream" role="status" aria-live="polite">
    <Progress fraction={0} indeterminate label={label ?? t('ai.working')} />
    {#if text}
      <details class="raw" open>
        <summary>{t('ai.raw')}</summary>
        <pre class="mono" bind:this={box} aria-hidden="true">{text}</pre>
      </details>
    {/if}
    <div><Button size="sm" icon="stop" onclick={onCancel}>{t('ai.cancel')}</Button></div>
  </div>
{/if}

<style>
  .stream {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
    padding: var(--s-3);
    border: 1px solid var(--border-strong);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
  }
  .raw summary {
    cursor: pointer;
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  pre {
    margin: var(--s-2) 0 0;
    max-height: 140px;
    overflow: auto;
    font-size: 12px;
    line-height: 1.45;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    color: var(--text-2);
  }
</style>

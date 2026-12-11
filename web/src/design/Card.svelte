<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    title?: string;
    /** Small technical label above the title (e.g. `FIRMWARE`). */
    eyebrow?: string;
    actions?: Snippet;
    children: Snippet;
    /** Sunken (inset) instead of raised. */
    sunken?: boolean;
    class?: string;
  }

  let { title, eyebrow, actions, children, sunken = false, class: klass = '' }: Props = $props();
</script>

<section class="card {klass}" class:sunken>
  {#if title || actions}
    <header class="head">
      <div class="titles">
        {#if eyebrow}<span class="label">{eyebrow}</span>{/if}
        {#if title}<h3>{title}</h3>{/if}
      </div>
      {#if actions}<div class="actions">{@render actions()}</div>{/if}
    </header>
  {/if}
  <div class="body">{@render children()}</div>
</section>

<style>
  .card {
    border: 1px solid var(--border);
    border-radius: var(--r-2);
    background: var(--surface-1);
    box-shadow: var(--shadow-1);
    min-width: 0;
  }
  .sunken {
    background: var(--surface-sunken);
    box-shadow: var(--shadow-inset);
  }
  .head {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: var(--s-3);
    padding: var(--s-3) var(--s-4);
    border-bottom: 1px solid var(--border);
  }
  .titles {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  h3 {
    font-size: var(--fs-base);
  }
  .actions {
    display: flex;
    gap: var(--s-2);
    flex-wrap: wrap;
    justify-content: flex-end;
  }
  .body {
    padding: var(--s-4);
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
  }
</style>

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
        {#if eyebrow}<span class="ref">{eyebrow}</span>{/if}
        {#if title}<h3>{title}</h3>{/if}
      </div>
      {#if actions}<div class="actions">{@render actions()}</div>{/if}
    </header>
  {/if}
  <div class="body">{@render children()}</div>
</section>

<style>
  /* A docked panel: header bar lit from above, the eyebrow printed as a silkscreen designator. */
  .card {
    border-radius: var(--r-2);
    background: var(--surface-1);
    box-shadow:
      inset 0 0 0 1px var(--border),
      inset 0 1px 0 var(--hl),
      0 1px 2px rgb(0 0 0 / 0.2);
    min-width: 0;
  }
  .sunken {
    background: var(--surface-sunken);
    box-shadow:
      inset 0 0 0 1px var(--border),
      var(--shadow-inset);
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--s-3);
    min-height: 38px;
    padding: var(--s-1) var(--s-3) var(--s-1) var(--s-4);
    border-bottom: 1px solid var(--border);
    border-radius: var(--r-2) var(--r-2) 0 0;
    background: linear-gradient(var(--surface-2), var(--surface-1));
  }
  .titles {
    display: flex;
    align-items: center;
    gap: var(--s-2);
    min-width: 0;
  }
  .ref {
    flex: none;
    height: 17px;
    padding: 0 5px;
    font: 400 10.5px/17px var(--font-mono);
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--text-2);
    box-shadow: inset 0 0 0 1px var(--silk);
    white-space: nowrap;
  }
  h3 {
    font-size: var(--fs-sm);
    font-weight: 400;
    letter-spacing: 0;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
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

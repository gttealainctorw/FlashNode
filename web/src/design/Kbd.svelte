<script lang="ts">
  import type { Snippet } from 'svelte';
  let { children }: { children: Snippet } = $props();
</script>

<kbd class="kbd">{@render children()}</kbd>

<style>
  .kbd {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 20px;
    height: 20px;
    padding: 0 var(--s-1);
    border: 1px solid var(--border-strong);
    border-bottom-width: 2px;
    border-radius: var(--r-1);
    background: var(--surface-sunken);
    color: var(--text-2);
    font-family: var(--font-mono);
    font-size: var(--fs-label);
    font-weight: 500;
    line-height: 1;
  }
</style>

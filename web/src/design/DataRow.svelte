<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    label: string;
    /** Plain value (rendered with `textContent`, never as HTML). */
    value?: string | number | undefined;
    mono?: boolean;
    /** Value shown when `value` is empty. */
    placeholder?: string;
    children?: Snippet;
  }

  let { label, value, mono = true, placeholder = '-', children }: Props = $props();
</script>

<div class="row">
  <dt class="label">{label}</dt>
  <dd class:mono class:tnum={mono}>
    {#if children}{@render children()}{:else if value !== undefined && value !== ''}{value}{:else}<span class="ph">{placeholder}</span>{/if}
  </dd>
</div>

<style>
  .row {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  dd {
    margin: 0;
    font-size: var(--fs-sm);
    color: var(--text);
    overflow-wrap: anywhere;
  }
  .ph {
    color: var(--text-2);
  }
</style>

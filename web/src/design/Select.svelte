<script lang="ts">
  import type { HTMLSelectAttributes } from 'svelte/elements';
  import Icon from './Icon.svelte';
  import type { SelectOption } from './types';

  interface Props extends Omit<HTMLSelectAttributes, 'value' | 'children'> {
    value?: string | number;
    options: readonly SelectOption[];
  }

  let { value = $bindable(), options, class: klass = '', ...rest }: Props = $props();
</script>

<span class="wrap {klass}">
  <select class="select" bind:value {...rest}>
    {#each options as o (o.value)}
      <option value={o.value} disabled={o.disabled}>{o.label}</option>
    {/each}
  </select>
  <span class="chev"><Icon name="chevron-down" size={16} /></span>
</span>

<style>
  .wrap {
    position: relative;
    display: block;
    min-width: 0;
  }
  .select {
    appearance: none;
    width: 100%;
    min-height: 36px;
    padding: 0 var(--s-8) 0 var(--s-3);
    border: 1px solid var(--control-border);
    border-radius: var(--r-1);
    background: var(--surface-2);
    box-shadow: var(--shadow-1);
    color: var(--text);
    font-size: var(--fs-sm);
    text-overflow: ellipsis;
  }
  .select:hover:not(:disabled) {
    border-color: var(--text-2);
  }
  .select:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .chev {
    position: absolute;
    right: var(--s-2);
    top: 50%;
    transform: translateY(-50%);
    pointer-events: none;
    color: var(--text-2);
    display: inline-flex;
  }
</style>

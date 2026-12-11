<script lang="ts">
  import Icon from './Icon.svelte';
  import type { SegmentOption } from './types';

  interface Props {
    value: string | number;
    options: readonly SegmentOption<string | number>[];
    label: string;
    name?: string;
    onchange?: (value: string | number) => void;
    disabled?: boolean;
  }

  const uid = $props.id();
  let { value = $bindable(), options, label, name = `seg-${uid}`, onchange, disabled = false }: Props = $props();
</script>

<div class="seg" role="radiogroup" aria-label={label}>
  {#each options as o (o.value)}
    <label class="opt" class:on={value === o.value} class:off={disabled || o.disabled}>
      <input
        class="sr-only"
        type="radio"
        {name}
        value={o.value}
        checked={value === o.value}
        disabled={disabled || o.disabled}
        onchange={() => {
          value = o.value;
          onchange?.(o.value);
        }}
      />
      {#if o.icon}<Icon name={o.icon} size={16} />{/if}
      <span>{o.label}</span>
    </label>
  {/each}
</div>

<style>
  .seg {
    display: inline-flex;
    max-width: 100%;
    padding: 2px;
    gap: 2px;
    border: 1px solid var(--control-border);
    border-radius: var(--r-2);
    background: var(--surface-sunken);
    box-shadow: var(--shadow-inset);
  }
  .opt {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--s-2);
    flex: 0 1 auto;
    min-width: 0;
    min-height: 30px;
    padding: var(--s-1) var(--s-3);
    text-align: center;
    border-radius: var(--r-1);
    color: var(--text-2);
    font-size: var(--fs-sm);
    font-weight: 500;
    cursor: pointer;
    line-height: 1.2;
    transition: background var(--dur) var(--ease);
  }
  .opt:hover:not(.off):not(.on) {
    color: var(--text);
  }
  .opt.on {
    background: var(--surface-2);
    color: var(--text);
    box-shadow: var(--shadow-1);
  }
  .opt.off {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .opt:has(input:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
</style>

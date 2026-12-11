<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    checked: boolean;
    label: string;
    hint?: string;
    disabled?: boolean;
    onchange?: (checked: boolean) => void;
    children?: Snippet;
  }

  const uid = $props.id();
  let { checked = $bindable(), label, hint, disabled = false, onchange, children }: Props = $props();
</script>

<div class="sw" class:disabled>
  <label class="row">
    <input
      type="checkbox"
      role="switch"
      class="sr-only"
      bind:checked
      {disabled}
      aria-describedby={hint ? `sw-${uid}-hint` : undefined}
      onchange={() => onchange?.(checked)}
    />
    <span class="track" aria-hidden="true"><span class="thumb"></span></span>
    <span class="text">{label}</span>
  </label>
  {#if hint}<p class="hint" id="sw-{uid}-hint">{hint}</p>{/if}
  {#if children}<div class="extra">{@render children()}</div>{/if}
</div>

<style>
  .sw {
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
  }
  .row {
    display: inline-flex;
    align-items: center;
    gap: var(--s-3);
    cursor: pointer;
    min-height: 28px;
  }
  .disabled .row {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .track {
    position: relative;
    flex: none;
    width: 36px;
    height: 20px;
    border: 1px solid var(--control-border);
    border-radius: var(--r-2);
    background: var(--surface-sunken);
    box-shadow: var(--shadow-inset);
    transition: background var(--dur) var(--ease);
  }
  .thumb {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 14px;
    height: 14px;
    border-radius: var(--r-1);
    background: var(--text-2);
    transition:
      transform var(--dur) var(--ease),
      background var(--dur) var(--ease);
  }
  input:checked + .track {
    background: color-mix(in srgb, var(--accent) 28%, var(--surface-sunken));
    border-color: var(--accent);
  }
  input:checked + .track .thumb {
    transform: translateX(16px);
    background: var(--accent);
  }
  .row:has(input:focus-visible) .track {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .text {
    font-size: var(--fs-sm);
    font-weight: 500;
  }
  .hint {
    margin-left: calc(36px + var(--s-3));
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  .extra {
    margin-left: calc(36px + var(--s-3));
  }
</style>

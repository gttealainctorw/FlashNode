<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import Icon from './Icon.svelte';
  import type { IconName } from './icons';
  import Kbd from './Kbd.svelte';

  interface Props extends Omit<HTMLButtonAttributes, 'children'> {
    variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
    size?: 'md' | 'sm';
    icon?: IconName;
    /** Keyboard shortcut hint shown inside the button (visual only; the shortcut itself lives in the shell). */
    kbd?: string;
    loading?: boolean;
    block?: boolean;
    children?: Snippet;
  }

  let { variant = 'secondary', size = 'md', icon, kbd, loading = false, block = false, type = 'button', disabled = false, children, class: klass = '', ...rest }: Props = $props();
</script>

<button class="btn {variant} {size} {klass}" class:block class:icon-only={icon && !children} {type} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
  {#if icon}<Icon name={icon} size={size === 'sm' ? 16 : 18} />{/if}
  {#if children}<span class="text">{@render children()}</span>{/if}
  {#if kbd}<span class="kbd-hint" aria-hidden="true"><Kbd>{kbd}</Kbd></span>{/if}
</button>

<style>
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--s-2);
    min-height: 36px;
    padding: 0 var(--s-4);
    border: 1px solid var(--control-border);
    border-radius: var(--r-1);
    background: var(--surface-2);
    color: var(--text);
    font-size: var(--fs-sm);
    font-weight: 500;
    line-height: 1.2;
    box-shadow: var(--shadow-1);
    transition:
      background var(--dur) var(--ease),
      border-color var(--dur) var(--ease),
      transform var(--dur) var(--ease);
    white-space: nowrap;
    user-select: none;
  }
  .btn.sm {
    min-height: 28px;
    padding: 0 var(--s-3);
  }
  .btn.icon-only {
    padding: 0;
    min-width: 36px;
  }
  .btn.icon-only.sm {
    min-width: 32px;
    min-height: 32px;
  }
  .btn:hover:not(:disabled) {
    border-color: var(--text-2);
    background: color-mix(in srgb, var(--surface-2) 88%, var(--text) 12%);
  }
  .btn:active:not(:disabled) {
    transform: translateY(1px);
    box-shadow: none;
  }
  .btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
    box-shadow: none;
  }
  .btn[aria-busy='true'] {
    cursor: progress;
  }
  .block {
    display: flex;
    width: 100%;
  }
  .primary {
    background: var(--accent-strong);
    border-color: var(--accent-strong);
    color: var(--on-accent);
    font-weight: 600;
  }
  .primary:hover:not(:disabled) {
    background: var(--accent-hover);
    border-color: var(--accent-hover);
  }
  .ghost {
    background: transparent;
    border-color: transparent;
    box-shadow: none;
    color: var(--text-2);
  }
  .ghost:hover:not(:disabled) {
    background: var(--surface-2);
    border-color: var(--border-strong);
    color: var(--text);
  }
  .danger {
    background: transparent;
    border-color: var(--err);
    color: var(--err);
  }
  .danger:hover:not(:disabled) {
    background: color-mix(in srgb, var(--err) 14%, transparent);
    border-color: var(--err);
  }
  .text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .kbd-hint {
    display: inline-flex;
    margin-right: calc(var(--s-1) * -1);
  }
  .primary .kbd-hint :global(.kbd) {
    background: color-mix(in srgb, var(--on-accent) 16%, transparent);
    border-color: color-mix(in srgb, var(--on-accent) 40%, transparent);
    color: var(--on-accent);
  }
  @media (max-width: 900px), (pointer: coarse) {
    .kbd-hint {
      display: none;
    }
  }
</style>

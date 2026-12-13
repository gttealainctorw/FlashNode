<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import Icon from './Icon.svelte';
  import type { IconName } from './icons';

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
  {#if kbd}<span class="legend" aria-hidden="true">{kbd}</span>{/if}
</button>

<style>
  /* Keycaps: a lit top edge, a 1px rim and a hard drop shadow. The shortcut sits as a legend in the corner. */
  .btn {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--s-2);
    min-height: 34px;
    padding: 0 var(--s-3);
    border: 0;
    border-radius: var(--r-1);
    background: linear-gradient(color-mix(in srgb, var(--surface-2) 86%, #fff), var(--surface-2) 60%);
    color: var(--text);
    font-size: var(--fs-sm);
    font-weight: 400;
    line-height: 1.2;
    box-shadow:
      inset 0 1px 0 var(--hl),
      inset 0 0 0 1px var(--control-border),
      0 1px 0 rgb(0 0 0 / 0.35);
    transition:
      background var(--dur) var(--ease),
      box-shadow var(--dur) var(--ease),
      transform var(--dur) var(--ease);
    white-space: nowrap;
    user-select: none;
  }
  :global([data-theme='light']) .btn {
    background: linear-gradient(#fff, #f1f0ec);
    box-shadow:
      inset 0 1px 0 #fff,
      inset 0 0 0 1px var(--control-border),
      0 1px 0 rgb(40 36 28 / 0.18);
  }
  .btn:has(.legend) {
    padding-right: 26px;
  }
  .btn.sm {
    min-height: 28px;
    padding: 0 var(--s-3);
  }
  .btn.icon-only {
    padding: 0;
    min-width: 34px;
  }
  .btn.icon-only.sm {
    min-width: 30px;
    min-height: 30px;
  }
  .btn:hover:not(:disabled) {
    background: color-mix(in srgb, var(--surface-2) 80%, var(--text) 20%);
  }
  :global([data-theme='light']) .btn:hover:not(:disabled) {
    background: #fff;
  }
  .btn:active:not(:disabled) {
    transform: translateY(1px);
    box-shadow:
      inset 0 0 0 1px var(--control-border),
      inset 0 1px 2px rgb(0 0 0 / 0.3);
  }
  .btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .btn[aria-busy='true'] {
    cursor: progress;
  }
  .block {
    display: flex;
    width: 100%;
  }
  .primary,
  :global([data-theme='light']) .primary {
    background: linear-gradient(color-mix(in srgb, var(--accent-strong) 86%, #fff), var(--accent-strong) 55%);
    color: var(--on-accent);
    font-weight: 700;
    box-shadow:
      inset 0 1px 0 rgb(255 255 255 / 0.35),
      inset 0 0 0 1px color-mix(in srgb, var(--accent-strong) 70%, #000),
      0 1px 0 color-mix(in srgb, var(--accent-strong) 45%, #000),
      0 4px 10px -4px color-mix(in srgb, var(--accent-strong) 60%, transparent);
  }
  .primary:hover:not(:disabled),
  :global([data-theme='light']) .primary:hover:not(:disabled) {
    background: var(--accent-hover);
  }
  .ghost,
  :global([data-theme='light']) .ghost {
    background: transparent;
    box-shadow: none;
    color: var(--text-2);
  }
  .ghost:hover:not(:disabled),
  :global([data-theme='light']) .ghost:hover:not(:disabled) {
    background: var(--surface-2);
    box-shadow: inset 0 0 0 1px var(--border-strong);
    color: var(--text);
  }
  .danger,
  :global([data-theme='light']) .danger {
    background: transparent;
    color: var(--err);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--err) 65%, transparent);
  }
  .danger:hover:not(:disabled),
  :global([data-theme='light']) .danger:hover:not(:disabled) {
    background: color-mix(in srgb, var(--err) 12%, transparent);
  }
  .text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .legend {
    position: absolute;
    top: 4px;
    right: 6px;
    font: 400 9.5px/1 var(--font-mono);
    opacity: 0.7;
  }
  @media (max-width: 900px), (pointer: coarse) {
    .legend {
      display: none;
    }
    .btn:has(.legend) {
      padding-right: var(--s-3);
    }
  }
</style>

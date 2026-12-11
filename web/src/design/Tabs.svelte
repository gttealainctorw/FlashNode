<script lang="ts">
  import Icon from './Icon.svelte';
  import type { TabItem } from './types';

  interface Props {
    tabs: readonly TabItem[];
    active: string;
    label: string;
    /** `top`: text tabs. `bottom`: icon + caption bar fixed to the screen bottom (mobile). */
    variant?: 'top' | 'bottom';
    idPrefix?: string;
    onselect: (id: string) => void;
  }

  let { tabs, active, label, variant = 'top', idPrefix = 'tab', onselect }: Props = $props();

  function onkeydown(event: KeyboardEvent): void {
    const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    const enabled = tabs.filter((t) => !t.disabled);
    const i = enabled.findIndex((t) => t.id === active);
    let next = i;
    if (event.key === 'ArrowRight') next = (i + 1) % enabled.length;
    else if (event.key === 'ArrowLeft') next = (i - 1 + enabled.length) % enabled.length;
    else if (event.key === 'Home') next = 0;
    else next = enabled.length - 1;
    const target = enabled[next];
    if (!target) return;
    event.preventDefault();
    onselect(target.id);
    queueMicrotask(() => document.getElementById(`${idPrefix}-${target.id}`)?.focus());
  }
</script>

<div class="tabs {variant}" role="tablist" aria-label={label} tabindex="-1" {onkeydown}>
  {#each tabs as t (t.id)}
    <button
      type="button"
      role="tab"
      id="{idPrefix}-{t.id}"
      class="tab"
      class:on={t.id === active}
      aria-selected={t.id === active}
      aria-controls="{idPrefix}panel"
      tabindex={t.id === active ? 0 : -1}
      disabled={t.disabled}
      onclick={() => onselect(t.id)}
    >
      {#if t.icon}<Icon name={t.icon} size={variant === 'bottom' ? 20 : 16} />{/if}
      <span class="cap">{t.label}</span>
      {#if t.badge}<span class="badge">{t.badge}</span>{/if}
    </button>
  {/each}
</div>

<style>
  .tabs {
    display: flex;
    gap: 2px;
  }
  .tab {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: var(--s-2);
    padding: 0 var(--s-3);
    min-height: 40px;
    border: 0;
    border-bottom: 2px solid transparent;
    background: transparent;
    color: var(--text-2);
    font-size: var(--fs-sm);
    font-weight: 500;
    white-space: nowrap;
    transition: color var(--dur) var(--ease);
  }
  .tab:hover:not(:disabled) {
    color: var(--text);
  }
  .tab.on {
    color: var(--text);
    border-bottom-color: var(--accent);
  }
  .tab:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .tab:focus-visible {
    outline-offset: -2px;
  }
  .badge {
    padding: 0 var(--s-1);
    border: 1px solid var(--border-strong);
    border-radius: var(--r-1);
    font-size: 10px;
    line-height: 14px;
    letter-spacing: var(--tracking-label);
    text-transform: uppercase;
    color: var(--text-2);
  }
  .top {
    overflow-x: auto;
    scrollbar-width: none;
  }

  /* bottom bar (mobile) */
  .bottom {
    position: fixed;
    inset: auto 0 0 0;
    z-index: 30;
    height: var(--tabbar-h);
    padding-bottom: env(safe-area-inset-bottom);
    border-top: 1px solid var(--border);
    background: var(--surface-1);
    box-shadow: 0 -4px 12px -6px rgb(0 0 0 / 0.4);
    overflow-x: auto;
    gap: 0;
  }
  .bottom .tab {
    flex: 1 0 56px;
    flex-direction: column;
    justify-content: center;
    gap: 2px;
    min-height: var(--tabbar-h);
    padding: 0 var(--s-1);
    border-bottom: 0;
    border-top: 2px solid transparent;
    font-size: 10px;
  }
  .bottom .tab.on {
    border-top-color: var(--accent);
    color: var(--accent-text);
  }
  .bottom .badge {
    display: none;
  }
</style>

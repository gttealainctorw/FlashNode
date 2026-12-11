<script lang="ts">
  import Icon from './Icon.svelte';
  import type { IconName } from './icons';
  import { toasts } from './toast.svelte';

  let { dismissLabel }: { dismissLabel: string } = $props();
  const ICON: Record<string, IconName> = { ok: 'check', err: 'alert', warn: 'alert', info: 'info', accent: 'info', neutral: 'info' };
</script>

<div class="host" role="region" aria-live="polite" aria-atomic="false">
  {#each toasts.items as t (t.id)}
    <div class="toast {t.tone}" role={t.tone === 'err' ? 'alert' : 'status'}>
      <Icon name={ICON[t.tone] ?? 'info'} size={18} />
      <span class="txt">{t.text}</span>
      <button class="x" type="button" aria-label={dismissLabel} onclick={() => toasts.dismiss(t.id)}><Icon name="x" size={14} /></button>
    </div>
  {/each}
</div>

<style>
  .host {
    position: fixed;
    right: var(--s-4);
    bottom: var(--s-4);
    z-index: 60;
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
    width: min(360px, calc(100vw - var(--s-8)));
    pointer-events: none;
  }
  .toast {
    pointer-events: auto;
    display: flex;
    align-items: flex-start;
    gap: var(--s-3);
    padding: var(--s-3);
    border: 1px solid var(--border-strong);
    border-left-width: 3px;
    border-radius: var(--r-1);
    background: var(--surface-2);
    box-shadow: var(--shadow-2);
    font-size: var(--fs-sm);
  }
  .toast.ok {
    border-left-color: var(--ok);
  }
  .toast.err {
    border-left-color: var(--err);
  }
  .toast.warn,
  .toast.accent {
    border-left-color: var(--warn);
  }
  .toast.info {
    border-left-color: var(--info);
  }
  .txt {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .x {
    border: 0;
    background: transparent;
    color: var(--text-2);
    padding: 2px;
    display: inline-flex;
  }
  .x:hover {
    color: var(--text);
  }
  @media (max-width: 900px) {
    .host {
      bottom: calc(var(--tabbar-h) + var(--s-3));
      right: var(--s-3);
    }
  }
</style>

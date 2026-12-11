<script lang="ts">
  /** Friendly, actionable message for any AI failure. Quota -> other provider, rate limit -> countdown, auth -> settings. */
  import Button from '../../design/Button.svelte';
  import Icon from '../../design/Icon.svelte';
  import { router } from '../../state/router.svelte';
  import { t } from '../../state/i18n.svelte';
  import { errorView } from './format';

  interface Props {
    error: unknown;
    providerName: string;
    onRetry?: () => void;
  }
  let { error, providerName, onRetry }: Props = $props();
  const view = $derived(errorView(error, providerName));

  let left = $state(0);
  $effect(() => {
    left = view.retryAfterSec ?? 0;
    if (left <= 0) return;
    const id = setInterval(() => {
      left = Math.max(0, left - 1);
      if (left === 0) clearInterval(id);
    }, 1000);
    return () => clearInterval(id);
  });
</script>

<div class="err" role="alert">
  <p class="msg"><Icon name="alert" size={16} /> <span>{t(view.key, view.params)}</span></p>
  <div class="actions">
    {#if view.action === 'provider'}
      <Button size="sm" icon="settings" onclick={() => router.go('settings')}>{t('ai.err.change_provider')}</Button>
    {:else if view.action === 'settings'}
      <Button size="sm" icon="settings" onclick={() => router.go('settings')}>{t('ai.err.check_key')}</Button>
    {/if}
    {#if view.action === 'retry' && onRetry}
      <Button size="sm" icon="refresh" disabled={left > 0} onclick={onRetry}>
        {left > 0 ? t('ai.err.retry_in', { s: left }) : t('ai.retry')}
      </Button>
    {/if}
  </div>
</div>

<style>
  .err {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
    padding: var(--s-3) var(--s-4);
    border: 1px solid color-mix(in srgb, var(--err) 55%, transparent);
    border-left: 3px solid var(--err);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
  }
  .msg {
    display: flex;
    gap: var(--s-2);
    align-items: flex-start;
    font-size: var(--fs-sm);
    color: var(--text);
  }
  .msg :global(svg) {
    color: var(--err);
    margin-top: 2px;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
  }
</style>

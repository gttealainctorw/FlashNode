<script lang="ts">
  /**
   * Shows the AI actions only when the AI is switched on, a provider with its key is chosen and its privacy notice was
   * accepted. Otherwise a short call to action leads to Settings. Deterministic results live outside the gate.
   */
  import type { Snippet } from 'svelte';
  import { onMount } from 'svelte';
  import Button from '../../design/Button.svelte';
  import Icon from '../../design/Icon.svelte';
  import { ai } from '../../state/ai.svelte';
  import { t } from '../../state/i18n.svelte';
  import { router } from '../../state/router.svelte';
  import PrivacyNotice from './PrivacyNotice.svelte';

  let { children }: { children: Snippet } = $props();
  onMount(() => void ai.load());
  const info = $derived(ai.info);
  const why = $derived(ai.off ? 'off' : !info ? 'none' : info.requiresKey && !ai.hasKey(info.id) ? 'nokey' : 'ok');
</script>

{#if why !== 'ok'}
  <div class="cta">
    <p>
      <Icon name="info" size={16} />
      {#if why === 'off'}{t('ai.cta.off')}{:else if why === 'none'}{t('ai.cta.none')}{:else}{t('ai.cta.nokey', { name: ai.name })}{/if}
    </p>
    <Button size="sm" icon="settings" onclick={() => router.go('settings')}>{t('ai.cta.settings')}</Button>
  </div>
{:else if info && !ai.isAcknowledged(info.id)}
  <PrivacyNotice provider={info.id} />
{:else}
  {@render children()}
{/if}

<style>
  .cta {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-3);
    align-items: center;
    justify-content: space-between;
    padding: var(--s-3) var(--s-4);
    border: 1px dashed var(--border-strong);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
  }
  p {
    display: flex;
    gap: var(--s-2);
    align-items: center;
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
</style>

<script lang="ts">
  /** What leaves the browser when this provider is used, and the one-time acknowledgement. */
  import { describeDestination, getProvider, type ProviderId } from '../../lib/ai';
  import Button from '../../design/Button.svelte';
  import Icon from '../../design/Icon.svelte';
  import { ai } from '../../state/ai.svelte';
  import { i18n, t } from '../../state/i18n.svelte';

  let { provider, compact = false }: { provider: ProviderId; compact?: boolean } = $props();
  const info = $derived(getProvider(provider));
  const dest = $derived(describeDestination(provider));
  const acked = $derived(ai.isAcknowledged(provider));
</script>

<section class="privacy" class:compact aria-label={t('ai.privacy.title')}>
  <h4 class="head"><Icon name="shield" size={16} /> {t('ai.privacy.title')}</h4>
  <p class="main">{info.privacy[i18n.lang]}</p>
  <ul class="facts">
    <li>{t('ai.privacy.dest', { host: dest.host })}{#if dest.viaRelay} · {t('ai.privacy.relay')}{/if}</li>
    <li>{t('ai.privacy.company', { company: info.company, country: info.country[i18n.lang] })}</li>
    <li>{t('ai.privacy.sent')}</li>
  </ul>
  {#if acked}
    <p class="ok"><Icon name="check" size={16} /> {t('ai.privacy.acked')}</p>
  {:else}
    <Button variant="primary" icon="check" onclick={() => ai.acknowledge(provider)}>{t('ai.privacy.ack')}</Button>
  {/if}
</section>

<style>
  h4 {
    margin: 0;
  }
  .privacy {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
    padding: var(--s-3) var(--s-4);
    border: 1px solid var(--border-strong);
    border-left: 3px solid var(--info);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
    align-items: flex-start;
  }
  .head {
    display: inline-flex;
    align-items: center;
    gap: var(--s-2);
    font-size: var(--fs-sm);
    color: var(--info);
  }
  .main {
    font-size: var(--fs-sm);
  }
  .facts {
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
    padding-left: var(--s-4);
    list-style: disc;
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  .ok {
    display: inline-flex;
    align-items: center;
    gap: var(--s-1);
    color: var(--ok);
    font-size: var(--fs-sm);
  }
  .compact .facts {
    display: none;
  }
</style>

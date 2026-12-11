<script lang="ts">
  /** Confirmation of a recipe that came from outside: summary, fingerprint and an explicit "I reviewed it". */
  import Button from '../../design/Button.svelte';
  import Switch from '../../design/Switch.svelte';
  import type { PendingRecipe } from '../../state/fleet.svelte';
  import { t } from '../../state/i18n.svelte';
  import TrustSummary from './TrustSummary.svelte';

  interface Props {
    pending: PendingRecipe;
    confirmLabel?: string;
    onconfirm: () => void;
    oncancel: () => void;
  }
  let { pending, confirmLabel, onconfirm, oncancel }: Props = $props();
  let reviewed = $state(false);
  // A different recipe needs its own review.
  $effect(() => {
    void pending.fingerprint;
    reviewed = false;
  });
</script>

<div class="review">
  <p class="origin">{t(`fleet.origin.${pending.origin}`)}</p>
  <h4 class="name">{pending.recipe.name}</h4>
  {#if pending.recipe.description}<p class="desc">{pending.recipe.description}</p>{/if}
  <TrustSummary summary={pending.summary} fingerprint={pending.fingerprint} />
  <Switch bind:checked={reviewed} label={t('fleet.review.confirm_label')} hint={t('fleet.review.confirm_hint')} />
  <div class="row">
    <Button variant="primary" icon="check" disabled={!reviewed} onclick={onconfirm}>{confirmLabel ?? t('fleet.review.confirm')}</Button>
    <Button variant="ghost" onclick={oncancel}>{t('dialog.cancel')}</Button>
  </div>
</div>

<style>
  .review {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
  }
  .origin {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .name {
    font-size: var(--fs-lg);
    overflow-wrap: anywhere;
  }
  .desc {
    color: var(--text-2);
    font-size: var(--fs-sm);
    overflow-wrap: anywhere;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-3);
  }
</style>

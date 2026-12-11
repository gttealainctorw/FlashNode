<script lang="ts">
  /** Why a recipe, link or session file could not be used. */
  import Button from '../../design/Button.svelte';
  import Icon from '../../design/Icon.svelte';
  import type { LoadFailure } from '../../state/fleet.svelte';
  import { t } from '../../state/i18n.svelte';
  import { issueMessage } from './format';

  interface Props {
    failure: LoadFailure;
    ondismiss?: () => void;
  }
  let { failure, ondismiss }: Props = $props();
</script>

<div class="fail" role="alert">
  <p class="head"><Icon name="alert" size={18} /> <strong>{t('fleet.failure.title')}</strong></p>
  {#if failure.kind === 'issues'}
    <ul class="list">
      {#each failure.issues as issue, i (i)}
        <li>
          {#if issue.path}<code class="mono path">{issue.path}</code>{/if}
          <span>{issueMessage(issue)}</span>
        </li>
      {/each}
    </ul>
  {:else if failure.kind === 'payload'}
    <p>{t(`fleet.payload.${failure.reason}`)}</p>
  {:else if failure.kind === 'fetch'}
    <p>{t(`fleet.fw.${failure.code}`)}</p>
  {:else}
    <p>{t(`fleet.session.${failure.reason}`)}</p>
  {/if}
  {#if ondismiss}<div><Button size="sm" variant="ghost" onclick={ondismiss}>{t('dialog.close')}</Button></div>{/if}
</div>

<style>
  .fail {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
    padding: var(--s-3);
    border: 1px solid var(--err);
    border-radius: var(--r-1);
    background: color-mix(in srgb, var(--err) 8%, transparent);
    font-size: var(--fs-sm);
  }
  .head {
    display: flex;
    align-items: center;
    gap: var(--s-2);
    color: var(--err);
  }
  .list {
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
    max-height: 220px;
    overflow: auto;
  }
  .list li {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
    overflow-wrap: anywhere;
  }
  .path {
    color: var(--text-2);
  }
</style>

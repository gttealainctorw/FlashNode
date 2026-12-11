<script lang="ts">
  /** Placeholder shown by the panels that are not built yet. Panel owners replace their panel file entirely. */
  import Icon from '../design/Icon.svelte';
  import type { IconName } from '../design/icons';
  import { t } from '../state/i18n.svelte';

  let { icon, title, body }: { icon: IconName; title: string; body: string } = $props();
</script>

<div class="soon">
  <div class="art"><Icon name={icon} size={28} /></div>
  <span class="label">{t('soon.badge')}</span>
  <h2>{title}</h2>
  <p>{body}</p>
</div>

<style>
  .soon {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--s-3);
    max-width: 52ch;
    padding: var(--s-8) var(--s-2);
  }
  .art {
    display: grid;
    place-items: center;
    width: 56px;
    height: 56px;
    border: 1px dashed var(--control-border);
    border-radius: var(--r-2);
    color: var(--accent-text);
    background: var(--surface-sunken);
  }
  p {
    color: var(--text-2);
  }
</style>

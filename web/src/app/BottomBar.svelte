<script lang="ts">
  /**
   * Phone navigation: the three main tasks plus a "More" button that opens the rest in a modal list.
   * Plain buttons in a <nav> (`aria-current`), because "More" is a menu, not a tab.
   */
  import Dialog from '../design/Dialog.svelte';
  import Icon from '../design/Icon.svelte';
  import type { TabItem } from '../design/types';
  import { t } from '../state/i18n.svelte';

  interface Props {
    tabs: readonly TabItem[];
    active: string;
    onselect: (id: string) => void;
  }
  let { tabs, active, onselect }: Props = $props();

  const PRIMARY = ['flash', 'project', 'monitor'];
  const primary = $derived(PRIMARY.map((id) => tabs.find((x) => x.id === id)).filter((x): x is TabItem => !!x));
  const more = $derived(tabs.filter((x) => !PRIMARY.includes(x.id)));
  const moreActive = $derived(more.some((x) => x.id === active));
  let open = $state(false);

  function choose(id: string): void {
    open = false;
    onselect(id);
  }
</script>

<nav class="bar" aria-label={t('app.tasks')}>
  {#each primary as tab (tab.id)}
    <button type="button" class="item" class:on={tab.id === active} aria-current={tab.id === active ? 'page' : undefined} onclick={() => onselect(tab.id)}>
      {#if tab.icon}<Icon name={tab.icon} size={20} />{/if}
      <span class="cap">{tab.label}</span>
    </button>
  {/each}
  <button type="button" class="item" class:on={moreActive} aria-haspopup="dialog" aria-expanded={open} onclick={() => (open = true)}>
    <Icon name="menu" size={20} />
    <span class="cap">{t('tab.more')}</span>
  </button>
</nav>

<Dialog bind:open title={t('tab.more.title')} closeLabel={t('dialog.close')} size="sm">
  <ul class="list">
    {#each more as tab (tab.id)}
      <li>
        <button type="button" class="row" class:on={tab.id === active} aria-current={tab.id === active ? 'page' : undefined} onclick={() => choose(tab.id)}>
          {#if tab.icon}<Icon name={tab.icon} size={20} />{/if}
          <span>{tab.label}</span>
        </button>
      </li>
    {/each}
  </ul>
</Dialog>

<style>
  .bar {
    position: fixed;
    inset: auto 0 0 0;
    z-index: 30;
    display: flex;
    height: calc(var(--tabbar-h) + env(safe-area-inset-bottom));
    padding-bottom: env(safe-area-inset-bottom);
    border-top: 1px solid var(--border);
    background: var(--surface-1);
    box-shadow: 0 -4px 12px -6px rgb(0 0 0 / 0.4);
  }
  .item {
    display: flex;
    flex: 1 1 0;
    min-width: 0;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    padding: 0 var(--s-1);
    border: 0;
    border-top: 2px solid transparent;
    background: transparent;
    color: var(--text-2);
    font-size: 11px;
    font-weight: 500;
  }
  .item.on {
    border-top-color: var(--accent);
    color: var(--accent-text);
  }
  .cap {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .list {
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--s-3);
    width: 100%;
    min-height: 48px;
    padding: 0 var(--s-3);
    border: 1px solid var(--border);
    border-radius: var(--r-1);
    background: var(--surface-2);
    color: var(--text);
    font-size: var(--fs-base);
    text-align: left;
  }
  .row.on {
    border-color: var(--accent);
    color: var(--accent-text);
  }
</style>

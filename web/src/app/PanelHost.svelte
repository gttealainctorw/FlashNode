<script lang="ts">
  import { PANELS, type PanelId } from '../panels';
  import { t } from '../state/i18n.svelte';

  let { id }: { id: PanelId } = $props();

  const RELOAD_KEY = 'fn-stale-reload';
  /**
   * A tab left open across a deploy still points at the previous build's chunk names, which no longer exist.
   * Reload once (guarded for a minute so a real outage cannot cause a reload loop) to pick up the new build.
   */
  function loadPanel(panelId: PanelId): Promise<{ default: import('svelte').Component }> {
    return PANELS.find((p) => p.id === panelId)!.load().catch((err: unknown) => {
      try {
        const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? '0');
        if (Date.now() - last > 60_000) {
          sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
          location.reload();
        }
      } catch {
        /* storage blocked: fall through to the message */
      }
      throw err;
    });
  }
  const loader = $derived(loadPanel(id));
</script>

{#await loader}
  <p class="loading" role="status">{t('app.loading')}</p>
{:then mod}
  {@const Panel = mod.default}
  <Panel />
{:catch}
  <p class="loading err" role="alert">
    {t('app.panel_failed')}
    <button type="button" class="reload" onclick={() => location.reload()}>{t('app.reload')}</button>
  </p>
{/await}

<style>
  .loading {
    padding: var(--s-6);
    color: var(--text-2);
  }
  .err {
    color: var(--err);
  }
  .reload {
    margin-left: var(--s-2);
    padding: 2px var(--s-2);
    border: 1px solid var(--border-strong);
    border-radius: var(--r-1);
    background: var(--surface-2);
    color: var(--text);
    font: inherit;
    cursor: pointer;
  }
</style>

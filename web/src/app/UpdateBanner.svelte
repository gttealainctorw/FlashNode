<script lang="ts">
  import Button from '../design/Button.svelte';
  import Icon from '../design/Icon.svelte';
  import { notesFor } from '../lib/pwa/whatsNew';
  import { t } from '../state/i18n.svelte';
  import { router } from '../state/router.svelte';
  import { applyUpdate, appUpdate, dismissWhatsNew, postponeUpdate } from '../state/update.svelte';

  const notes = $derived(appUpdate.whatsNew ? notesFor(appUpdate.whatsNew) : []);

  function done(): void {
    dismissWhatsNew(__APP_VERSION__);
  }

  async function tryEditor(): Promise<void> {
    done();
    // Loaded on demand: the project store is part of the Project panel, not of the first page load.
    const { proj } = await import('../state/project.svelte');
    proj.source = 'editor';
    router.go('project');
  }
</script>

{#if appUpdate.waiting}
  <section class="banner update" aria-label={t('update.region')}>
    <Icon name="refresh" size={18} />
    <div class="txt">
      <p>{t('update.available')}</p>
      {#if appUpdate.busy}<p class="muted">{t('update.busy')}</p>{/if}
    </div>
    <div class="actions">
      <Button size="sm" variant="ghost" onclick={postponeUpdate}>{t('update.later')}</Button>
      <Button size="sm" variant="primary" icon="refresh" disabled={appUpdate.busy} onclick={() => applyUpdate()}>{t('update.reload')}</Button>
    </div>
  </section>
{/if}

{#if appUpdate.whatsNew && notes.length}
  <section class="banner news" aria-labelledby="whatsnew-title">
    <Icon name="info" size={18} />
    <div class="txt">
      <h2 id="whatsnew-title">{t('whatsnew.title', { version: appUpdate.whatsNew })}</h2>
      <ul>
        {#each notes as key (key)}<li>{t(key)}</li>{/each}
      </ul>
    </div>
    <div class="actions">
      <Button size="sm" variant="ghost" onclick={done}>{t('whatsnew.close')}</Button>
      {#if appUpdate.whatsNew === '3.1'}<Button size="sm" variant="primary" icon="edit" onclick={() => void tryEditor()}>{t('whatsnew.try')}</Button>{/if}
    </div>
  </section>
{/if}

<style>
  .banner {
    display: flex;
    align-items: flex-start;
    gap: var(--s-3);
    margin: var(--s-3) var(--s-4) 0;
    padding: var(--s-3);
    border: 1px solid var(--border-strong);
    border-left-width: 3px;
    border-radius: var(--r-1);
    background: var(--surface-2);
    font-size: var(--fs-sm);
  }
  .banner > :global(svg) {
    flex: none;
    margin-top: 2px;
  }
  .update {
    border-left-color: var(--accent);
  }
  .news {
    border-left-color: var(--info);
  }
  .txt {
    flex: 1;
    min-width: 0;
  }
  p,
  ul {
    margin: 0;
  }
  .muted {
    color: var(--text-2);
    margin-top: var(--s-1);
  }
  h2 {
    margin: 0 0 var(--s-1);
    font-size: var(--fs-base);
  }
  ul {
    padding-left: var(--s-5);
    list-style: disc;
    display: grid;
    gap: var(--s-1);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
    justify-content: flex-end;
  }
  @media (max-width: 640px) {
    .banner {
      flex-wrap: wrap;
      margin: var(--s-2) var(--s-2) 0;
    }
    .actions {
      width: 100%;
    }
  }
</style>

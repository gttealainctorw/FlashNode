<script lang="ts">
  import Button from '../design/Button.svelte';
  import Dialog from '../design/Dialog.svelte';
  import { t } from '../state/i18n.svelte';
  import { ui } from '../state/ui.svelte';
</script>

<Dialog bind:open={ui.guides} title={t('guides.title')} closeLabel={t('dialog.close')} size="lg">
  <div class="guides">
    <section>
      <h3>{t('guide.notfound.title')}</h3>
      <ol>
        <li>{t('guide.notfound.1')}</li>
        <li>{t('guide.notfound.2')}</li>
        <li>{t('guide.notfound.3')}</li>
        <li>{t('guide.notfound.4')}</li>
        <li>{t('guide.notfound.5')}</li>
      </ol>
    </section>
    <section>
      <h3>{t('guide.boot.title')}</h3>
      <p>{t('guide.boot.intro')}</p>
      <ol>
        <li>{t('guide.boot.1')}</li>
        <li>{t('guide.boot.2')}</li>
        <li>{t('guide.boot.3')}</li>
        <li>{t('guide.boot.4')}</li>
      </ol>
      <p class="note">{t('guide.boot.note')}</p>
    </section>
  </div>
  {#snippet footer()}
    <Button variant="primary" onclick={() => (ui.guides = false)}>{t('dialog.close')}</Button>
  {/snippet}
</Dialog>

<style>
  .guides {
    display: flex;
    flex-direction: column;
    gap: var(--s-6);
  }
  section {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
  }
  ol {
    padding-left: var(--s-5);
    list-style: decimal;
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
    font-size: var(--fs-sm);
  }
  .note {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  p {
    font-size: var(--fs-sm);
  }
</style>

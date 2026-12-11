<script lang="ts">
  /** Last step: what happens with the project (flash binaries / upload files / compile elsewhere). */
  import Card from '../../design/Card.svelte';
  import Icon from '../../design/Icon.svelte';
  import { t } from '../../state/i18n.svelte';
  import { proj } from '../../state/project.svelte';
  import CompileOptions from './CompileOptions.svelte';
  import InstallFlash from './InstallFlash.svelte';
  import InstallUpload from './InstallUpload.svelte';

  const result = $derived(proj.result);
  const mode = $derived.by(() => {
    if (!result) return 'none';
    if (result.ok) return result.plan.uploads.length > 0 ? 'upload' : 'flash';
    return result.reason;
  });
</script>

{#if result}
  <Card eyebrow={t('project.install.eyebrow')} title={mode === 'upload' ? t('project.install.upload') : mode === 'flash' ? t('project.install.flash') : t('project.install.other')}>
    {#if mode === 'upload'}
      <InstallUpload />
    {:else if mode === 'flash'}
      <InstallFlash />
    {:else if mode === 'needs_compile'}
      <CompileOptions />
    {:else if mode === 'chip_required'}
      <p class="msg"><Icon name="info" size={18} /> {t('project.install.chip_required')}</p>
    {:else}
      <p class="msg"><Icon name="alert" size={18} /> {t('project.install.nothing')}</p>
    {/if}
  </Card>
{/if}

<style>
  .msg {
    display: flex;
    gap: var(--s-2);
    font-size: var(--fs-base);
  }
  .msg :global(svg) {
    flex: none;
    margin-top: 2px;
  }
</style>

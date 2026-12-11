<script lang="ts">
  /** Settings: appearance, language, serial defaults and the AI section (agent D fills `settings/AiSettings.svelte`). */
  import Card from '../design/Card.svelte';
  import DataRow from '../design/DataRow.svelte';
  import Field from '../design/Field.svelte';
  import Segmented from '../design/Segmented.svelte';
  import Select from '../design/Select.svelte';
  import { BAUD_RATES } from '../lib/baud';
  import { fw, setBaud } from '../state/flash.svelte';
  import { i18n, t } from '../state/i18n.svelte';
  import { theme, type ThemePref } from '../state/theme.svelte';
  import AiSettings from './settings/AiSettings.svelte';

  const themeOptions = $derived([
    { value: 'dark', label: t('settings.theme.dark'), icon: 'moon' as const },
    { value: 'light', label: t('settings.theme.light'), icon: 'sun' as const },
    { value: 'system', label: t('settings.theme.system'), icon: 'settings' as const },
  ]);
  const langOptions = [
    { value: 'es', label: 'Español' },
    { value: 'en', label: 'English' },
  ];
  const baudOptions = BAUD_RATES.map((b) => ({ value: b, label: String(b) }));
</script>

<div class="set">
  <Card title={t('settings.appearance')} eyebrow={t('settings.eyebrow.interface')}>
    <Field label={t('settings.theme')}>
      {#snippet children()}
        <Segmented label={t('settings.theme')} value={theme.pref} options={themeOptions} onchange={(v) => theme.set(v as ThemePref)} />
      {/snippet}
    </Field>
    <Field label={t('settings.language')}>
      {#snippet children()}
        <Segmented label={t('settings.language')} value={i18n.lang} options={langOptions} onchange={(v) => i18n.set(v as 'es' | 'en')} />
      {/snippet}
    </Field>
  </Card>

  <Card title={t('settings.serial')} eyebrow="UART">
    <Field label={t('flash.baud')} hint={t('flash.baud_hint')}>
      {#snippet children({ id, describedby })}
        <Select {id} aria-describedby={describedby} value={fw.options.baud} options={baudOptions} onchange={(e) => setBaud(Number(e.currentTarget.value))} />
      {/snippet}
    </Field>
  </Card>

  <Card title={t('settings.ai')} eyebrow="AI">
    <AiSettings />
  </Card>

  <Card title={t('settings.about')} eyebrow={t('settings.eyebrow.about')}>
    <dl class="about">
      <DataRow label={t('settings.version')} value={__APP_VERSION__} />
      <DataRow label={t('settings.license')} value="MIT" />
      <DataRow label={t('settings.privacy')} value={t('footer.privacy')} mono={false} />
    </dl>
    <p class="links">
      <a href="https://github.com/gttealainctorw/FlashNode" target="_blank" rel="noopener noreferrer">{t('footer.desktop')}</a>
      <a href="https://github.com/gttealainctorw/FlashNode/issues" target="_blank" rel="noopener noreferrer">{t('footer.issues')}</a>
    </p>
    <p class="credits">{t('footer.credits')}</p>
  </Card>
</div>

<style>
  .set {
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
    max-width: 720px;
  }
  .about {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
    gap: var(--s-3);
    margin: 0;
  }
  .links {
    display: flex;
    gap: var(--s-5);
    font-size: var(--fs-sm);
  }
  .credits {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
</style>

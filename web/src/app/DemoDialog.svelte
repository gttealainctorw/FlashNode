<script lang="ts">
  import Button from '../design/Button.svelte';
  import Dialog from '../design/Dialog.svelte';
  import Field from '../design/Field.svelte';
  import Select from '../design/Select.svelte';
  import { DEMO_CHIP_NAMES } from '../lib/session';
  import { connectDemo } from '../state/flash.svelte';
  import { t } from '../state/i18n.svelte';
  import { router } from '../state/router.svelte';
  import { ui } from '../state/ui.svelte';

  let chip = $state('ESP32-S3');
  let scenario = $state('none');
  let busy = $state(false);

  const scenarios = $derived([
    { value: 'none', label: t('demo.scenario.none') },
    { value: 'connect', label: t('demo.scenario.connect') },
    { value: 'midway', label: t('demo.scenario.midway') },
    { value: 'verify', label: t('demo.scenario.verify') },
    { value: 'fast-baud', label: t('demo.scenario.fast_baud') },
  ]);

  async function start(): Promise<void> {
    busy = true;
    try {
      await connectDemo({ chip, failure: scenario as 'none' | 'connect' | 'midway' | 'verify' | 'fast-baud' });
      ui.demo = false;
      router.go('flash');
    } finally {
      busy = false;
    }
  }
</script>

<Dialog bind:open={ui.demo} title={t('demo.title')} closeLabel={t('dialog.close')} size="sm">
  <div class="stack">
    <p class="sim">{t('demo.body')}</p>
    <Field label={t('demo.chip')}>
      {#snippet children({ id })}
        <Select {id} bind:value={chip} options={DEMO_CHIP_NAMES.map((n) => ({ value: n, label: n }))} />
      {/snippet}
    </Field>
    <Field label={t('demo.scenario')} hint={t('demo.scenario_hint')}>
      {#snippet children({ id })}
        <Select {id} bind:value={scenario} options={scenarios} />
      {/snippet}
    </Field>
  </div>
  {#snippet footer()}
    <Button onclick={() => (ui.demo = false)}>{t('dialog.cancel')}</Button>
    <Button variant="primary" icon="play" loading={busy} onclick={() => void start()}>{t('demo.start')}</Button>
  {/snippet}
</Dialog>

<style>
  .stack {
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
  }
  .sim {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
</style>

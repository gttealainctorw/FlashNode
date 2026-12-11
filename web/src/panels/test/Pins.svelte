<script lang="ts">
  /** Pins form: I2C scan pins and LED, with per-chip defaults from lib/pins and VERIFY badges. */
  import Badge from '../../design/Badge.svelte';
  import Button from '../../design/Button.svelte';
  import Card from '../../design/Card.svelte';
  import Field from '../../design/Field.svelte';
  import Input from '../../design/Input.svelte';
  import Progress from '../../design/Progress.svelte';
  import Segmented from '../../design/Segmented.svelte';
  import Select from '../../design/Select.svelte';
  import Switch from '../../design/Switch.svelte';
  import { pinValidatorFor } from '../../lib/pins';
  import { i18n, t } from '../../state/i18n.svelte';
  import { CUSTOM_LED, NO_LED } from './defaults';
  import type { TestModel } from './testModel.svelte';

  let { model, ready }: { model: TestModel; ready: boolean } = $props();

  const presetOptions = $derived(
    model.presetList.map((p) => ({
      value: p.id,
      label: p.id === NO_LED.id ? t('mpy.test.led_none') : p.id === CUSTOM_LED.id ? t('mpy.test.led_custom') : `${p.name} (GPIO${p.pin})`,
    })),
  );
  const preset = $derived(model.currentPreset);
  const isCustom = $derived(model.preset === CUSTOM_LED.id);
  const noLed = $derived(model.preset === NO_LED.id);
  const kindOptions = $derived([
    { value: 'gpio', label: t('mpy.test.led_kind_gpio') },
    { value: 'neopixel', label: t('mpy.test.led_kind_rgb') },
  ]);
  // Non-blocking advice from lib/pins (strapping pins, flash pins, UART0...). The user keeps the last word.
  const pinNotes = $derived.by(() => {
    const chip = model.defaults.chip;
    if (!chip) return [] as { pin: number; message: string }[];
    const check = pinValidatorFor(chip, { lang: i18n.lang });
    const used = [model.sdaPin, model.sclPin, model.ledGpio].filter((n): n is number => n !== undefined);
    return [...new Set(used)].flatMap((pin) => {
      const v = check(pin);
      return v.level === 'ok' || !v.message ? [] : [{ pin, message: v.message }];
    });
  });
  const pinProblem = $derived(t('mpy.test.pin_invalid', { max: 48 }));
</script>

<Card eyebrow={t('mpy.test.eyebrow_pins')} title={t('mpy.test.pins_title')}>
  <p class="lead">{t('mpy.test.pins_lead')}</p>

  <fieldset class="group">
    <legend class="label">{t('mpy.test.i2c')}</legend>
    <div class="two">
      <Field label="SDA" error={model.sdaError ? pinProblem : ''}>
        {#snippet children({ id, describedby, invalid })}
          <Input {id} mono inputmode="numeric" bind:value={model.sda} placeholder={t('mpy.test.pin_off')} {invalid} aria-describedby={describedby} autocomplete="off" disabled={model.running} />
        {/snippet}
      </Field>
      <Field label="SCL" error={model.sclError ? pinProblem : ''}>
        {#snippet children({ id, describedby, invalid })}
          <Input {id} mono inputmode="numeric" bind:value={model.scl} placeholder={t('mpy.test.pin_off')} {invalid} aria-describedby={describedby} autocomplete="off" disabled={model.running} />
        {/snippet}
      </Field>
    </div>
    <p class="hint">
      {model.defaults.chip ? t('mpy.test.i2c_default', { chip: model.defaults.chip }) : t('mpy.test.chip_unknown')}
      {#if model.defaults.chip && model.defaults.i2cVerify}<Badge tone="warn">{t('mpy.test.verify')}</Badge>{/if}
    </p>
  </fieldset>

  <fieldset class="group">
    <legend class="label">LED</legend>
    <Field label={t('mpy.test.led_board')}>
      {#snippet children({ id, describedby })}
        <Select {id} value={model.preset} options={presetOptions} aria-describedby={describedby} disabled={model.running} onchange={(e) => model.choosePreset(e.currentTarget.value)} />
      {/snippet}
    </Field>
    {#if !noLed}
      <div class="two">
        <Field label={t('mpy.test.led_pin')} error={model.ledError ? pinProblem : ''}>
          {#snippet children({ id, describedby, invalid })}
            <Input
              {id}
              mono
              inputmode="numeric"
              bind:value={model.ledPin}
              {invalid}
              aria-describedby={describedby}
              autocomplete="off"
              disabled={model.running}
              oninput={() => {
                if (!isCustom) model.preset = CUSTOM_LED.id;
              }}
            />
          {/snippet}
        </Field>
        <Segmented label={t('mpy.test.led_kind')} value={model.ledKind} options={kindOptions} disabled={model.running} onchange={(v) => (model.ledKind = v as 'gpio' | 'neopixel')} />
      </div>
      {#if model.ledKind === 'gpio'}
        <Switch bind:checked={model.activeLow} label={t('mpy.test.led_active_low')} hint={t('mpy.test.led_active_low_hint')} disabled={model.running} />
      {/if}
      {#if preset.verify && !isCustom}
        <p class="hint"><Badge tone="warn">{t('mpy.test.verify')}</Badge> {t('mpy.test.led_verify')}</p>
      {/if}
    {:else}
      <p class="hint">{t('mpy.test.led_off_hint')}</p>
    {/if}
  </fieldset>

  <div class="radio">
    <Switch bind:checked={model.wifi} label={t('mpy.test.opt_wifi')} disabled={model.running} />
    <Switch bind:checked={model.ble} label={t('mpy.test.opt_ble')} disabled={model.running} />
  </div>

  <div class="row">
    <Button variant="primary" icon="play" loading={model.running} disabled={!ready || !model.valid} onclick={() => void model.run()}>{t('mpy.test.run')}</Button>
    {#if model.report}<Button variant="ghost" icon="trash" disabled={model.running} onclick={() => model.reset()}>{t('mpy.test.clear')}</Button>{/if}
  </div>
  {#if model.running}
    <div role="status" aria-live="polite"><Progress label={t('mpy.test.running')} fraction={0} indeterminate /></div>
  {/if}
  {#if pinNotes.length}
    <ul class="notes" aria-label={t('mpy.test.pin_notes')}>
      {#each pinNotes as n (n.pin)}<li>{n.message}</li>{/each}
    </ul>
  {/if}

  {#if model.problem}
    <p class="bad" role="alert">{t(model.problem.key, model.problem.params)}</p>
  {/if}
</Card>

<style>
  .lead,
  .hint {
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  .notes {
    margin: 0;
    padding-left: var(--s-5);
    font-size: var(--fs-sm);
    color: var(--warn);
  }
  .hint {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-2);
  }
  .group {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
    min-width: 0;
    margin: 0;
    padding: var(--s-3);
    border: 1px solid var(--border);
    border-radius: var(--r-1);
  }
  legend {
    padding: 0 var(--s-1);
  }
  .two {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
    gap: var(--s-3);
    align-items: start;
  }
  .radio {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2) var(--s-6);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
  }
  .bad {
    color: var(--err);
    font-size: var(--fs-sm);
  }
</style>

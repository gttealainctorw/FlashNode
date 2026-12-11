<script lang="ts">
  /** Wi-Fi card: scan, pick a network, test, save. Uses Improv when the board speaks it instead of MicroPython. */
  import { untrack } from 'svelte';
  import Badge from '../../design/Badge.svelte';
  import Button from '../../design/Button.svelte';
  import Card from '../../design/Card.svelte';
  import Field from '../../design/Field.svelte';
  import Icon from '../../design/Icon.svelte';
  import Input from '../../design/Input.svelte';
  import Progress from '../../design/Progress.svelte';
  import Switch from '../../design/Switch.svelte';
  import { t } from '../../state/i18n.svelte';
  import { WIFI_FILES, type WifiModel } from './wifiModel.svelte';

  let { model, locked }: { model: WifiModel; locked: boolean } = $props();

  const disabled = $derived(locked || model.busy);
  const test = $derived(model.test);
  const signal = (rssi: number): string => (rssi >= -55 ? 'strong' : rssi >= -70 ? 'good' : 'weak');

  $effect(() => {
    untrack(() => void model.loadSaved());
    return () => model.forgetPassword();
  });
</script>

<Card eyebrow="Wi-Fi" title={t('mpy.wifi.title')}>
  {#if model.viaImprov}
    <p class="note" role="note"><Icon name="info" size={16} /> {t('mpy.wifi.improv_note')}</p>
  {:else}
    <p class="lead">{t('mpy.wifi.lead')}</p>
  {/if}

  {#if model.savedSsid}
    <div class="saved">
      <Badge tone="ok">{t('mpy.wifi.saved_badge')}</Badge>
      <span class="mono">{model.savedSsid}</span>
      <Button size="sm" variant="ghost" icon="trash" disabled={disabled} onclick={() => void model.forget()}>{t('mpy.wifi.forget')}</Button>
    </div>
  {/if}

  <div class="row">
    <Button icon="refresh" loading={model.scanning} disabled={locked || (model.busy && !model.scanning)} onclick={() => void model.scan()}>{model.scanned ? t('mpy.wifi.rescan') : t('mpy.wifi.scan')}</Button>
  </div>

  {#if model.scanning}
    <Progress label={t('mpy.wifi.scanning')} fraction={0} indeterminate />
  {/if}

  {#if model.scanned}
    <ul class="nets" aria-label={t('mpy.wifi.networks')}>
      {#each model.networks as n (n.ssid)}
        <li>
          <button type="button" class="net" aria-pressed={model.ssid === n.ssid} disabled={disabled} onclick={() => model.select(n.ssid)}>
            <Icon name={n.secure ? 'shield' : 'globe'} size={16} />
            <span class="ssid mono">{n.ssid}</span>
            <span class="meta mono tnum">{t(`mpy.wifi.signal.${signal(n.rssi)}`)} · {n.rssi} dBm</span>
            {#if !n.secure}<Badge tone="warn">{t('mpy.wifi.open')}</Badge>{/if}
          </button>
        </li>
      {:else}
        <li class="muted">{t('mpy.wifi.none_found')}</li>
      {/each}
    </ul>
  {/if}

  <form
    class="form"
    autocomplete="off"
    onsubmit={(e) => {
      e.preventDefault();
      void model.save();
    }}
  >
    <Field label={t('mpy.wifi.ssid')} hint={t('mpy.wifi.ssid_hint')}>
      {#snippet children({ id, describedby })}
        <Input {id} mono bind:value={model.ssid} autocomplete="off" spellcheck={false} autocapitalize="off" maxlength={32} disabled={disabled} aria-describedby={describedby} />
      {/snippet}
    </Field>
    <Field label={t('mpy.wifi.password')} hint={model.secure ? t('mpy.wifi.password_hint') : t('mpy.wifi.password_open')}>
      {#snippet children({ id, describedby })}
        <Input {id} type="password" bind:value={model.password} autocomplete="new-password" spellcheck={false} autocapitalize="off" maxlength={64} disabled={disabled || !model.secure} aria-describedby={describedby} />
      {/snippet}
    </Field>
    {#if !model.viaImprov}
      <Switch bind:checked={model.autoConnect} label={t('mpy.wifi.auto')} hint={t('mpy.wifi.auto_hint', { files: WIFI_FILES })} disabled={disabled} />
    {/if}
    <div class="row">
      {#if !model.viaImprov}
        <Button icon="link" loading={test.state === 'running'} disabled={!model.canTest || locked} onclick={() => void model.runTest()}>{t('mpy.wifi.test')}</Button>
      {/if}
      <Button type="submit" variant="primary" icon="save" loading={model.saving} disabled={!model.canTest || locked}>{model.viaImprov ? t('mpy.wifi.send_improv') : t('mpy.wifi.save')}</Button>
    </div>
    {#if !model.viaImprov}<p class="warn"><Icon name="alert" size={16} /> {t('mpy.wifi.plain_warning')}</p>{/if}
  </form>

  <div class="results" aria-live="polite">
    {#if test.state === 'running'}
      <Progress label={t('mpy.wifi.testing')} fraction={0} indeterminate />
    {:else if test.state === 'done'}
      {#if test.result.ok}
        <p class="ok"><Icon name="check" size={16} /> {t('mpy.wifi.test_ok', { ip: test.result.ip, rssi: test.result.rssi ?? '?' })}</p>
      {:else}
        <p class="bad"><Icon name="alert" size={16} /> {t(`mpy.wifi.fail.${test.result.reason}`)}</p>
      {/if}
    {/if}
    {#if model.improvDone}
      <p class="ok"><Icon name="check" size={16} /> {t('mpy.wifi.improv_done')}{#if model.improvUrl} <span class="mono url">{model.improvUrl}</span>{/if}</p>
    {/if}
  </div>

  {#if model.problem}
    <p class="bad" role="alert"><Icon name="alert" size={16} /> {t(model.problem.key, model.problem.params)}</p>
  {/if}
</Card>

<style>
  .lead,
  .muted {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .note,
  .warn,
  .ok,
  .bad {
    display: flex;
    gap: var(--s-2);
    align-items: flex-start;
    font-size: var(--fs-sm);
  }
  .warn {
    color: var(--warn);
  }
  .ok {
    color: var(--ok);
  }
  .bad {
    color: var(--err);
  }
  .url {
    overflow-wrap: anywhere;
  }
  .saved {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-2);
    font-size: var(--fs-sm);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
  }
  .nets {
    display: flex;
    flex-direction: column;
    max-height: 240px;
    overflow: auto;
    border: 1px solid var(--border);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
  }
  .net {
    display: flex;
    align-items: center;
    gap: var(--s-2);
    width: 100%;
    min-height: 40px;
    padding: var(--s-1) var(--s-3);
    border: 0;
    border-bottom: 1px solid var(--border);
    background: none;
    color: var(--text);
    text-align: left;
    flex-wrap: wrap;
  }
  .net:hover:not(:disabled) {
    background: var(--surface-2);
  }
  .net[aria-pressed='true'] {
    background: color-mix(in srgb, var(--accent) 12%, var(--surface-sunken));
    box-shadow: inset 3px 0 0 var(--accent);
  }
  .ssid {
    flex: 1;
    min-width: 8ch;
    font-size: var(--fs-sm);
    overflow-wrap: anywhere;
  }
  .meta {
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  .form {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
  }
</style>

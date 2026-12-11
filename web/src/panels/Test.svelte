<script lang="ts">
  /**
   * Test tab: board self-test over the MicroPython REPL (chip, memory, Wi-Fi, BLE, I2C, LED), a certificate with a QR
   * code, and a flash authenticity check (quick JEDEC verdict + optional deep test).
   */
  import { untrack } from 'svelte';
  import Button from '../design/Button.svelte';
  import Card from '../design/Card.svelte';
  import Icon from '../design/Icon.svelte';
  import { connectBoard } from '../state/flash.svelte';
  import { t } from '../state/i18n.svelte';
  import { mpyFor } from '../state/mpy.svelte';
  import { board, secureContext, webSerialSupported } from '../state/sessions.svelte';
  import { ui } from '../state/ui.svelte';
  import Connection from './files/Connection.svelte';
  import Certificate from './test/Certificate.svelte';
  import { flashAuthFor } from './test/flashAuthModel.svelte';
  import FlashAuth from './test/FlashAuth.svelte';
  import Pins from './test/Pins.svelte';
  import Results from './test/Results.svelte';
  import { testFor } from './test/testModel.svelte';

  const session = $derived(board.active);
  const usable = $derived(session !== undefined && board.status === 'connected');
  const supported = $derived(webSerialSupported && secureContext);
  const mpy = $derived(session ? mpyFor(session) : undefined);
  const model = $derived(mpy ? testFor(mpy) : undefined);
  const flash = $derived(session ? flashAuthFor(session) : undefined);
  const replReady = $derived(mpy?.status === 'open' && mpy.mode === 'repl');

  $effect(() => {
    const chip = board.info?.chipName;
    if (model && usable) untrack(() => model.initFor(chip));
  });

  // The flash checks take the board away from the REPL (esptool loader); take it back when they finish.
  let wasBusy = false;
  $effect(() => {
    const busy = flash?.busy ?? false;
    if (wasBusy && !busy && mpy && mpy.status === 'closed' && mpy.closedBy === 'preempted') void mpy.open().catch(() => undefined);
    wasBusy = busy;
  });

  // Same rule as the Files tab: try the REPL once each time the tab is shown for a board.
  const tried = new WeakSet<object>();
  $effect(() => {
    const m = mpy;
    if (!m || !usable || tried.has(m)) return;
    tried.add(m);
    if (m.status === 'closed' && m.closedBy !== 'user') void m.open().catch(() => undefined);
  });
</script>

<div class="test">
  {#if !session}
    <Card title={t('mpy.test.gate_title')} eyebrow={t('mpy.test.eyebrow')}>
      <p class="lead">{t('mpy.test.gate_body')}</p>
      {#if !supported}
        <p class="warn"><Icon name="alert" size={18} /> {webSerialSupported ? t('secure.body') : t('support.body')}</p>
      {/if}
      <div class="row">
        <Button variant="primary" icon="usb" disabled={!supported} onclick={() => void connectBoard()}>{t('landing.connect')}</Button>
        <Button icon="play" onclick={() => (ui.demo = true)}>{t('landing.demo')}</Button>
      </div>
    </Card>
  {:else if !usable}
    <Card title={t('mpy.gate.not_ready_title')} eyebrow={t('mpy.test.eyebrow')}>
      <p class="lead">{board.status === 'connecting' ? t('board.connecting') : t('mpy.gate.not_ready_body')}</p>
    </Card>
  {:else if mpy && model && flash}
    {#if board.simulated}
      <p class="simnote" role="note"><Icon name="info" size={16} /> {t('mpy.demo_note')}</p>
    {/if}

    <Connection {mpy} />

    {#if !mpy.problem?.noRepl}
      <Pins {model} ready={replReady && !flash.busy} />
      <Results {model} />
      {#if model.certificate && !model.ledPending}
        <Certificate cert={model.certificate} />
      {/if}
    {/if}

    <FlashAuth model={flash} />
  {/if}
</div>

<style>
  .test {
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
    max-width: 880px;
  }
  .lead {
    font-size: var(--fs-base);
  }
  .warn {
    display: flex;
    gap: var(--s-2);
    color: var(--warn);
    font-size: var(--fs-sm);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-3);
  }
  .simnote {
    display: flex;
    gap: var(--s-2);
    align-items: center;
    padding: var(--s-2) var(--s-3);
    border: 1px solid var(--warn);
    border-radius: var(--r-1);
    background: color-mix(in srgb, var(--warn) 8%, transparent);
    font-size: var(--fs-sm);
  }
</style>

<script lang="ts">
  /**
   * Files tab (MicroPython): browse / upload / edit / run the board's files, install packages from micropython-lib
   * and configure Wi-Fi. Everything goes through the board's REPL held by `state/mpy.svelte.ts` (preemptible, so a
   * flash or the serial monitor can take the board away at any time).
   */
  import { untrack } from 'svelte';
  import Button from '../design/Button.svelte';
  import Card from '../design/Card.svelte';
  import Icon from '../design/Icon.svelte';
  import Tabs from '../design/Tabs.svelte';
  import type { TabItem } from '../design/types';
  import { connectBoard } from '../state/flash.svelte';
  import { t } from '../state/i18n.svelte';
  import { mpyFor } from '../state/mpy.svelte';
  import { board, secureContext, webSerialSupported } from '../state/sessions.svelte';
  import { ui } from '../state/ui.svelte';
  import Browser from './files/Browser.svelte';
  import { filesFor } from './files/filesModel.svelte';
  import Connection from './files/Connection.svelte';
  import Console from './files/Console.svelte';
  import DialogHost from './files/DialogHost.svelte';
  import Editor from './files/Editor.svelte';
  import Packages from './files/Packages.svelte';
  import { packagesFor } from './files/packagesModel.svelte';
  import { runnerFor } from './files/runnerModel.svelte';
  import Wifi from './files/Wifi.svelte';
  import { wifiFor } from './files/wifiModel.svelte';

  const session = $derived(board.active);
  const usable = $derived(session !== undefined && board.status === 'connected');
  const supported = $derived(webSerialSupported && secureContext);
  const mpy = $derived(session ? mpyFor(session) : undefined);
  const files = $derived(mpy ? filesFor(mpy) : undefined);
  const runner = $derived(mpy ? runnerFor(mpy) : undefined);
  const packages = $derived(mpy && files ? packagesFor(mpy, files) : undefined);
  const wifi = $derived(mpy ? wifiFor(mpy) : undefined);

  let tab = $state<'files' | 'packages' | 'wifi'>('files');
  const isRepl = $derived(mpy?.mode === 'repl');
  const isImprov = $derived(mpy?.mode === 'improv');
  const tabs = $derived<TabItem[]>([
    { id: 'files', label: t('mpy.tab.files'), icon: 'files', disabled: !isRepl },
    { id: 'packages', label: t('mpy.tab.packages'), icon: 'download', disabled: !isRepl },
    { id: 'wifi', label: t('mpy.tab.wifi'), icon: 'globe', disabled: !isRepl && !isImprov },
  ]);
  const activeTab = $derived(isImprov ? 'wifi' : tab);

  // Open the REPL once each time the tab is shown for a board (a stale failure, e.g. "no MicroPython", is retried:
  // the user may just have installed it). A release by the user is respected; failures never loop.
  const tried = new WeakSet<object>();
  $effect(() => {
    const m = mpy;
    if (!m || !usable || tried.has(m)) return;
    tried.add(m);
    if (m.status === 'closed' && m.closedBy !== 'user') void m.open().catch(() => undefined);
  });

  // Every time the REPL becomes available, load the listing.
  $effect(() => {
    if (mpy?.status === 'open' && mpy.mode === 'repl' && files) {
      const f = files;
      untrack(() => void f.refresh(f.cwd));
    }
  });
</script>

<div class="files">
  {#if !session}
    <Card title={t('mpy.gate.title')} eyebrow="MicroPython">
      <p class="lead">{t('mpy.gate.body')}</p>
      {#if !supported}
        <p class="warn"><Icon name="alert" size={18} /> {webSerialSupported ? t('secure.body') : t('support.body')}</p>
      {/if}
      <div class="row">
        <Button variant="primary" icon="usb" disabled={!supported} onclick={() => void connectBoard()}>{t('landing.connect')}</Button>
        <Button icon="play" onclick={() => (ui.demo = true)}>{t('landing.demo')}</Button>
      </div>
    </Card>
  {:else if !usable}
    <Card title={t('mpy.gate.not_ready_title')} eyebrow="MicroPython">
      <p class="lead">{board.status === 'connecting' ? t('board.connecting') : t('mpy.gate.not_ready_body')}</p>
    </Card>
  {:else if mpy && files && runner && packages && wifi}
    {#if board.simulated}
      <p class="simnote" role="note"><Icon name="info" size={16} /> {t('mpy.demo_note')}</p>
    {/if}

    <Connection {mpy} />

    {#if mpy.status === 'open'}
      <Tabs {tabs} active={activeTab} label={t('mpy.tabs_label')} idPrefix="mpyf" onselect={(id) => (tab = id as typeof tab)} />
      <div class="tabpanel" role="tabpanel" id="mpyfpanel" aria-labelledby="mpyf-{activeTab}">
        {#if activeTab === 'files' && isRepl}
          <Browser model={files} {runner} />
          <Console {runner} filesBusy={files.busy} />
        {:else if activeTab === 'packages' && isRepl}
          <Packages model={packages} locked={files.busy || runner.busy} />
        {:else if activeTab === 'wifi'}
          <Wifi model={wifi} locked={files.busy || runner.busy} />
        {/if}
      </div>
    {/if}

    <Editor model={files} {runner} />
  {/if}
</div>

<DialogHost />

<style>
  .files {
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
    max-width: 880px;
  }
  .tabpanel {
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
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

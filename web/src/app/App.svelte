<script lang="ts">
  import { onMount } from 'svelte';
  import Kbd from '../design/Kbd.svelte';
  import Tabs from '../design/Tabs.svelte';
  import ToastHost from '../design/ToastHost.svelte';
  import { demoChipFromParam } from '../lib/session';
  import { PANELS } from '../panels';
  import { announcer } from '../state/announce.svelte';
  import { cancelFlash, connectBoard, connectDemo, initCatalog, startFlash } from '../state/flash.svelte';
  import { i18n, t } from '../state/i18n.svelte';
  import { media } from '../state/media.svelte';
  import { router } from '../state/router.svelte';
  import { board, webSerialSupported } from '../state/sessions.svelte';
  import { ui } from '../state/ui.svelte';
  import BoardFacts from './BoardFacts.svelte';
  import BoardStage from './BoardStage.svelte';
  import BottomBar from './BottomBar.svelte';
  import DemoDialog from './DemoDialog.svelte';
  import GuidesDialog from './GuidesDialog.svelte';
  import Landing from './Landing.svelte';
  import PanelHost from './PanelHost.svelte';
  import StatusBar from './StatusBar.svelte';
  import UpdateBanner from './UpdateBanner.svelte';
  import { stageView } from './stageState.svelte';

  const tabs = $derived(PANELS.map((p) => ({ id: p.id, label: t(p.labelKey), icon: p.icon })));
  const panelLabel = $derived(router.id === undefined ? t('app.home') : media.narrow ? tabs.find((x) => x.id === router.id)?.label : undefined);
  const isHome = $derived(router.id === undefined);
  const showLanding = $derived(isHome && board.count === 0 && router.route.segments.length === 0);

  onMount(() => {
    void initCatalog();
    // `?demo=esp32s3` starts the simulated board right away.
    const params = new URLSearchParams(location.search);
    const demo = params.get('demo');
    if (demo !== null) {
      // Keep an explicit task in the link (`?demo=esp32s3#/proyecto`); otherwise land on flashing.
      const explicit = router.id !== undefined;
      void connectDemo({ chip: demoChipFromParam(demo) ?? 'ESP32-S3' }).then(() => {
        if (!explicit) router.go('flash');
      });
    }
  });

  // Once a board exists the home screen has nothing to say: go to flashing.
  $effect(() => {
    if (board.count > 0 && isHome && router.route.segments.length === 0) router.go('flash');
  });

  // Keep <html lang>, the title and the description in step with the language.
  $effect(() => {
    document.documentElement.lang = i18n.lang;
    document.title = `FlashNode Web: ${t('app.tagline')}`;
    document.querySelector('meta[name="description"]')?.setAttribute('content', t('app.description'));
  });

  function editable(target: EventTarget | null): boolean {
    return target instanceof HTMLElement && !!target.closest('input, textarea, select, [contenteditable="true"], [role="textbox"]');
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
    if (document.querySelector('dialog[open]') || editable(event.target)) return;
    const key = event.key.toLowerCase();
    const session = board.active;
    if (key === 'd') {
      event.preventDefault();
      if (!session) {
        if (webSerialSupported) void connectBoard();
        else ui.demo = true;
      } else if (!session.busy) {
        void session.detect().catch(() => undefined);
      }
    } else if (key === 'f') {
      event.preventDefault();
      router.go('flash');
      void startFlash();
    } else if (event.key === 'Escape' && session?.busy && !session.busy.preemptible) {
      event.preventDefault();
      cancelFlash(session);
    }
  }

  function addBoard(): void {
    if (webSerialSupported) void connectBoard();
    else ui.demo = true;
  }

  function focusMain(event: MouseEvent): void {
    event.preventDefault();
    document.getElementById('main')?.focus();
  }
</script>

<svelte:window {onkeydown} />

<a class="skip-link" href="#main" onclick={focusMain}>{t('header.skip')}</a>

<div class="shell">
  <StatusBar onguides={() => (ui.guides = true)} onconnect={addBoard} />

  <div class="main">
    <aside class="left" aria-label={t('app.board_area')}>
      <div class="stagebox">
        <BoardStage
          phase={stageView.phase}
          chip={stageView.chip}
          progress={stageView.progress}
          flashSizeMB={stageView.flashSizeMB}
          psramMB={stageView.psramMB}
          callouts={stageView.callouts}
        />
      </div>
      {#if !media.narrow || board.count > 0}<BoardFacts />{/if}
    </aside>

    <main id="main" class="right" tabindex="-1">
      {#if !media.narrow}
        <div class="tabbar">
          <Tabs {tabs} active={router.id ?? ''} label={t('app.tasks')} onselect={(id) => router.go(id as never)} />
        </div>
      {/if}
      <UpdateBanner />
      <div id="tabpanel" class="panel" role="tabpanel" aria-label={panelLabel} aria-labelledby={!media.narrow && router.id ? `tab-${router.id}` : undefined}>
        {#if showLanding}
          <Landing />
        {:else if router.id}
          {#key router.id}<PanelHost id={router.id} />{/key}
        {:else}
          <PanelHost id="flash" />
        {/if}
      </div>
      {#if !media.narrow}
        <footer class="keys">
          <span><Kbd>D</Kbd> {t('shortcut.detect')}</span>
          <span><Kbd>F</Kbd> {t('shortcut.flash')}</span>
          <span><Kbd>Esc</Kbd> {t('shortcut.stop')}</span>
          <span class="ver">v{__APP_VERSION__}</span>
        </footer>
      {/if}
    </main>
  </div>

  {#if media.narrow}
    <BottomBar {tabs} active={router.id ?? 'flash'} onselect={(id) => router.go(id as never)} />
  {/if}
</div>

<GuidesDialog />
<DemoDialog />
<ToastHost dismissLabel={t('dialog.close')} />
{#await import('../panels/fleet/IncomingLink.svelte') then m}<m.default />{/await}
<div class="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcer.message}</div>

<style>
  .shell {
    display: flex;
    flex-direction: column;
    height: 100dvh;
    min-height: 0;
  }
  .main {
    display: grid;
    grid-template-columns: minmax(340px, 5fr) minmax(0, 7fr);
    flex: 1;
    min-height: 0;
  }
  .left {
    display: flex;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
    border-right: 1px solid var(--border);
    background: var(--surface-sunken);
  }
  .stagebox {
    flex: 1 1 55%;
    min-height: 240px;
    position: relative;
  }
  .right {
    display: flex;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
    outline: none;
  }
  .tabbar {
    border-bottom: 1px solid var(--border);
    background: var(--surface-1);
    padding: 0 var(--s-2);
  }
  .panel {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: var(--s-4);
  }
  .keys {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2) var(--s-5);
    padding: var(--s-2) var(--s-4);
    border-top: 1px solid var(--border);
    background: var(--surface-1);
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .keys span {
    display: inline-flex;
    align-items: center;
    gap: var(--s-2);
  }
  .ver {
    margin-left: auto;
    font-family: var(--font-mono);
  }

  @media (max-width: 900px) {
    .shell {
      height: auto;
      min-height: 100dvh;
      padding-bottom: calc(var(--tabbar-h) + env(safe-area-inset-bottom));
    }
    .main {
      display: flex;
      flex-direction: column;
    }
    .left {
      border-right: 0;
      border-bottom: 1px solid var(--border);
    }
    .stagebox {
      flex: none;
      height: clamp(180px, 38vh, 320px);
      min-height: 0;
    }
    .panel {
      overflow: visible;
      padding: var(--s-3);
    }
  }
</style>

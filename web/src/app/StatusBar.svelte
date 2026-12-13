<script lang="ts">
  import Button from '../design/Button.svelte';
  import Select from '../design/Select.svelte';
  import SerialLink from '../design/SerialLink.svelte';
  import { connectBoard } from '../state/flash.svelte';
  import { i18n, t } from '../state/i18n.svelte';
  import { router } from '../state/router.svelte';
  import { board, manager, webSerialSupported } from '../state/sessions.svelte';
  import { theme } from '../state/theme.svelte';

  let { onguides, onconnect }: { onguides: () => void; onconnect: () => void } = $props();

  const session = $derived(board.active);
  const info = $derived(board.info);
  const linkState = $derived.by(() => {
    const s = board.status;
    if (!s) return 'off' as const;
    if (s === 'error' || s === 'lost') return 'err' as const;
    if (s === 'connecting') return 'connecting' as const;
    if (board.busy) return 'busy' as const;
    return 'idle' as const;
  });
  const ledLabel = $derived.by(() => {
    const s = board.status;
    if (!s) return t('bar.led.off');
    if (s === 'error') return t('bar.led.error');
    if (s === 'lost') return t('bar.led.lost');
    if (s === 'connecting') return t('bar.led.connecting');
    return t('bar.led.connected');
  });
  const options = $derived(
    board.sessions.map((s) => ({ value: s.id, label: `${s.info?.chipName ?? '...'} ${s.simulated ? '(sim) ' : ''}${s.info?.mac?.slice(-5) ?? s.portLabel}` })),
  );
  let selected = $state('');
  $effect(() => {
    selected = board.active?.id ?? '';
  });
</script>

<header class="bar">
  <a class="brand" href="#/" aria-label={t('bar.home')} onclick={() => router.go('home')}>
    <svg class="logo" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect x="7" y="7" width="18" height="18" rx="4.5" fill="none" stroke="currentColor" stroke-width="1.6" />
      <path d="M11.5 3.5v3.5M16 3.5v3.5M20.5 3.5v3.5M11.5 25v3.5M16 25v3.5M20.5 25v3.5M3.5 11.5H7M3.5 16H7M3.5 20.5H7M25 11.5h3.5M25 16h3.5M25 20.5h3.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" fill="none" />
      <path d="M17.6 10.2 12.2 17.3h3.3l-1 4.5 5.4-7.2h-3.3z" fill="currentColor" />
    </svg>
    <span class="name">FlashNode</span>
    {#if board.simulated}<span class="sim">{t('bar.sim')}</span>{/if}
  </a>

  <div class="status" role="group" aria-label={t('bar.status')}>
    <span class="conn">
      <SerialLink state={linkState} label={ledLabel} />
    </span>
    <dl class="readouts">
      <div class="ro"><dt class="label">PORT</dt><dd class="mono">{session?.portLabel ?? '-'}</dd></div>
      <div class="ro"><dt class="label">CHIP</dt><dd class="mono">{info?.chipName ?? '-'}</dd></div>
      <div class="ro hide-sm"><dt class="label">BAUD</dt><dd class="mono tnum">{board.baud ?? '-'}</dd></div>
      <div class="ro hide-sm"><dt class="label">{t('bar.boards')}</dt><dd class="mono tnum">{board.count}</dd></div>
    </dl>
  </div>

  <div class="tools">
    {#if board.count > 1}
      <div class="switch">
        <Select
          bind:value={selected}
          {options}
          aria-label={t('bar.switch_board')}
          onchange={() => manager.setActive(selected)}
        />
      </div>
    {/if}
    {#if board.count > 0}
      <Button variant="ghost" size="sm" icon="plus" aria-label={t('bar.add_board')} title={t('bar.add_board')} onclick={onconnect} />
      {#if session}
        <Button variant="ghost" size="sm" icon="plug" aria-label={t('board.disconnect')} title={t('board.disconnect')} onclick={() => void manager.remove(session.id)} />
      {/if}
    {:else if webSerialSupported}
      <Button size="sm" icon="usb" onclick={() => void connectBoard()}>{t('landing.connect')}</Button>
    {/if}
    <Button variant="ghost" size="sm" icon="help" aria-label={t('guides.open')} title={t('guides.open')} onclick={onguides} />
    <Button variant="ghost" size="sm" icon="globe" aria-label={t('header.lang_label')} title={t('header.lang_label')} onclick={() => i18n.toggle()}>
      {i18n.lang === 'es' ? 'EN' : 'ES'}
    </Button>
    <Button
      variant="ghost"
      size="sm"
      icon={theme.current === 'dark' ? 'sun' : 'moon'}
      aria-label={theme.current === 'dark' ? t('header.theme_to_light') : t('header.theme_to_dark')}
      title={theme.current === 'dark' ? t('header.theme_to_light') : t('header.theme_to_dark')}
      onclick={() => theme.toggle()}
    />
  </div>
</header>

<style>
  .bar {
    display: flex;
    align-items: center;
    gap: var(--s-4);
    min-height: var(--bar-h);
    padding: 0 var(--s-4);
    border-bottom: 1px solid var(--border);
    background: var(--surface-1);
    box-shadow: var(--shadow-1);
    position: relative;
    z-index: 20;
  }
  .brand {
    display: inline-flex;
    align-items: center;
    gap: var(--s-2);
    color: var(--text);
    text-decoration: none;
    font-weight: 400;
    letter-spacing: -0.01em;
  }
  .logo {
    width: 24px;
    height: 24px;
    color: var(--accent);
  }
  .sim {
    padding: 0 var(--s-2);
    border: 1px solid var(--warn);
    border-radius: var(--r-1);
    color: var(--warn);
    font-size: var(--fs-label);
    letter-spacing: var(--tracking-label);
    text-transform: uppercase;
    font-weight: 400;
  }
  .status {
    display: flex;
    align-items: center;
    gap: var(--s-5);
    flex: 1;
    min-width: 0;
  }
  .conn {
    display: inline-flex;
    align-items: center;
    gap: var(--s-2);
    font-size: var(--fs-sm);
    white-space: nowrap;
  }
  .readouts {
    display: flex;
    gap: var(--s-5);
    margin: 0;
    min-width: 0;
  }
  .ro {
    display: flex;
    flex-direction: column;
    min-width: 0;
    line-height: 1.15;
  }
  .ro dd {
    margin: 0;
    font-size: var(--fs-sm);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .tools {
    display: flex;
    align-items: center;
    gap: var(--s-1);
    margin-left: auto;
  }
  .switch {
    width: 200px;
    margin-right: var(--s-2);
  }
  @media (max-width: 900px) {
    .bar {
      gap: var(--s-3);
      padding: 0 var(--s-3);
    }
    .hide-sm,
    .name {
      display: none;
    }
    .conn :global(.txt) {
      display: none;
    }
    .readouts {
      gap: var(--s-3);
    }
  }
  @media (max-width: 520px) {
    .readouts .ro:first-child {
      display: none;
    }
    .readouts {
      display: none;
    }
    .status {
      flex: 0 0 auto;
    }
    .switch {
      width: 120px;
    }
  }
  @media (max-width: 420px) {
    .bar {
      gap: var(--s-2);
      padding: 0 var(--s-2);
    }
    .sim {
      padding: 0 var(--s-1);
      font-size: 10px;
    }
    .tools {
      flex-shrink: 0;
    }
  }
</style>

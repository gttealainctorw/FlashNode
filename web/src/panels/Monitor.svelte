<script lang="ts">
  /** Serial monitor: output is plain text only (see `lib/term.ts`), never HTML. */
  import Badge from '../design/Badge.svelte';
  import Button from '../design/Button.svelte';
  import Card from '../design/Card.svelte';
  import Icon from '../design/Icon.svelte';
  import Input from '../design/Input.svelte';
  import { t } from '../state/i18n.svelte';
  import { monitorFor } from '../state/monitor.svelte';
  import { board } from '../state/sessions.svelte';
  import ExplainSerial from './ai/ExplainSerial.svelte';
  import { problemText } from './flash/format';

  const session = $derived(board.active);
  const mon = $derived(session ? monitorFor(session) : undefined);
  const blockedBy = $derived(board.busy && board.busy.owner !== 'monitor' && !board.busy.preemptible ? board.busy.owner : undefined);

  let screen: HTMLPreElement | undefined = $state();
  let text = $state('');
  let line = $state('');
  let historyIndex = -1;
  let frame = 0;

  // Redraw at most once per animation frame, keeping the view pinned to the bottom unless the user scrolled up.
  $effect(() => {
    const m = mon;
    void m?.revision;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (!screen || !m) {
        text = '';
        return;
      }
      const nearBottom = screen.scrollHeight - screen.scrollTop - screen.clientHeight < 40;
      text = m.term.text();
      if (nearBottom) queueMicrotask(() => screen && (screen.scrollTop = screen.scrollHeight));
    });
    return () => cancelAnimationFrame(frame);
  });

  // Diagnosis: the last ~4 KB of output; it opens by itself when the log looks like a crash or a boot report.
  const CRASH = /Guru Meditation|Brownout|rst:|Traceback/;
  const recent = $derived(text.slice(-4096));
  const alarming = $derived(CRASH.test(recent));
  let diagChoice = $state<boolean | undefined>(undefined);
  const diagOpen = $derived(diagChoice ?? alarming);

  function sendLine(): void {
    if (!mon) return;
    if (line.length > 0 && mon.history[mon.history.length - 1] !== line) mon.history.push(line);
    historyIndex = -1;
    void mon.send(line + '\r');
    line = '';
  }

  function onkeydown(e: KeyboardEvent): void {
    const m = mon;
    if (!m) return;
    const input = e.currentTarget as HTMLInputElement;
    if (e.key === 'Enter') {
      e.preventDefault();
      sendLine();
    } else if (e.key === 'ArrowUp' && m.history.length) {
      e.preventDefault();
      historyIndex = historyIndex < 0 ? m.history.length - 1 : Math.max(0, historyIndex - 1);
      line = m.history[historyIndex] ?? '';
    } else if (e.key === 'ArrowDown' && historyIndex >= 0) {
      e.preventDefault();
      historyIndex += 1;
      line = historyIndex >= m.history.length ? '' : (m.history[historyIndex] ?? '');
      if (historyIndex >= m.history.length) historyIndex = -1;
    } else if (e.ctrlKey && e.key.toLowerCase() === 'c' && input.selectionStart === input.selectionEnd) {
      e.preventDefault();
      void m.send('\x03');
    } else if (e.ctrlKey && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      void m.send('\x04');
    }
  }
</script>

<div class="mon">
  {#if !session || !mon}
    <Card title={t('monitor.title')}>
      <p class="muted">{t('monitor.no_board')}</p>
    </Card>
  {:else}
    <Card title={t('monitor.title')} eyebrow="115200 8N1">
      {#snippet actions()}
        <Badge tone={mon.status === 'open' ? 'ok' : 'neutral'}>{t(`monitor.status.${mon.status}`)}</Badge>
      {/snippet}

      <div class="controls">
        {#if mon.status === 'open'}
          <Button icon="stop" onclick={() => void mon.close()}>{t('monitor.close')}</Button>
          <Button onclick={() => void mon.send('\x03')}>Ctrl-C</Button>
          <Button onclick={() => void mon.send('\x04')}>Ctrl-D</Button>
          <Button icon="reset" onclick={() => void mon.reset()}>{t('monitor.reset')}</Button>
        {:else}
          <Button variant="primary" icon="monitor" disabled={mon.status === 'opening' || !!blockedBy || board.status !== 'connected'} onclick={() => void mon.open()}>{t('monitor.open')}</Button>
        {/if}
        <Button variant="ghost" icon="trash" onclick={() => mon.clear()}>{t('monitor.clear')}</Button>
      </div>
      {#if blockedBy}<p class="warn">{t('board.busy', { who: t(`owner.${blockedBy}`) })}</p>{/if}
      {#if mon.error}<p class="err" role="alert"><Icon name="alert" size={16} /> {problemText(mon.error)}</p>{/if}

      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <pre class="term mono" bind:this={screen} tabindex="0" role="log" aria-label={t('monitor.screen')}>{text}</pre>

      <form class="send" onsubmit={(e) => { e.preventDefault(); sendLine(); }}>
        <Input bind:value={line} mono autocomplete="off" spellcheck={false} disabled={mon.status !== 'open'} placeholder={t('monitor.placeholder')} aria-label={t('monitor.input')} {onkeydown} />
        <Button type="submit" icon="send" disabled={mon.status !== 'open'}>{t('monitor.send')}</Button>
      </form>
      <p class="muted">{t('monitor.hint')}</p>
    </Card>

    <section class="diag" aria-label={t('diag.title')}>
      <button type="button" class="dtoggle" aria-expanded={diagOpen} aria-controls="diag-body" onclick={() => (diagChoice = !diagOpen)}>
        <Icon name="chevron-right" size={16} />
        <span>{t('diag.title')}</span>
        {#if alarming && !diagOpen}<Badge tone="warn">{t('diag.alert')}</Badge>{/if}
      </button>
      {#if diagOpen}
        <div id="diag-body"><ExplainSerial log={recent} /></div>
      {/if}
    </section>
  {/if}
</div>

<style>
  .mon {
    max-width: 880px;
  }
  .controls {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
  }
  .term {
    margin: 0;
    height: min(46vh, 420px);
    min-height: 200px;
    overflow: auto;
    padding: var(--s-3);
    border: 1px solid var(--control-border);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
    box-shadow: var(--shadow-inset);
    font-size: 13px;
    line-height: 1.45;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    tab-size: 4;
  }
  .diag {
    margin-top: var(--s-3);
  }
  .dtoggle {
    display: inline-flex;
    align-items: center;
    gap: var(--s-2);
    min-height: 36px;
    padding: 0 var(--s-2);
    border: 0;
    background: none;
    color: var(--text);
    font-size: var(--fs-sm);
    font-weight: 500;
  }
  .dtoggle[aria-expanded='true'] :global(.icon) {
    transform: rotate(90deg);
  }
  .send {
    display: flex;
    gap: var(--s-2);
  }
  .muted {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .warn {
    color: var(--warn);
    font-size: var(--fs-sm);
  }
  .err {
    display: flex;
    gap: var(--s-2);
    color: var(--err);
    font-size: var(--fs-sm);
  }
</style>

<script lang="ts">
  import Button from '../../design/Button.svelte';
  import { formatTime, type LogLine } from '../../lib/log';
  import type { Session } from '../../lib/session';
  import { toasts } from '../../design/toast.svelte';
  import { exportLog } from '../../state/flash.svelte';
  import { t } from '../../state/i18n.svelte';

  let { session }: { session: Session } = $props();

  const MAX_VISIBLE = 400;
  let lines = $state<LogLine[]>([]);
  let screen: HTMLPreElement | undefined = $state();
  let scheduled = false;

  function refresh(): void {
    scheduled = false;
    lines = session.log.lines.slice(-MAX_VISIBLE);
    queueMicrotask(() => {
      if (screen) screen.scrollTop = screen.scrollHeight;
    });
  }

  $effect(() => {
    refresh();
    const off = session.log.subscribe(() => {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(refresh);
    });
    return off;
  });

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(session.log.toText());
      toasts.push(t('console.copied'), 'ok');
    } catch {
      toasts.push(t('console.copy_failed'), 'err');
    }
  }
</script>

<div class="console">
  <div class="tools">
    <Button size="sm" icon="copy" onclick={() => void copy()}>{t('console.copy')}</Button>
    <Button size="sm" icon="download" onclick={() => exportLog(session)}>{t('console.download')}</Button>
    <Button size="sm" variant="ghost" icon="trash" onclick={() => session.log.clear()}>{t('console.clear')}</Button>
  </div>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <pre class="log mono" bind:this={screen} tabindex="0" role="log" aria-label={t('console.label')}>{#each lines as l, i (i)}<span class="ln {l.level}">[{formatTime(l.time)}] {l.text}
</span>{/each}</pre>
</div>

<style>
  .console {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
  }
  .tools {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
  }
  .log {
    margin: 0;
    height: 200px;
    overflow: auto;
    padding: var(--s-3);
    border: 1px solid var(--control-border);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
    box-shadow: var(--shadow-inset);
    font-size: 12px;
    line-height: 1.5;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .ln.error {
    color: var(--err);
  }
  .ln.warn {
    color: var(--warn);
  }
  .ln.ok {
    color: var(--ok);
  }
  .ln.debug {
    color: var(--text-2);
  }
</style>

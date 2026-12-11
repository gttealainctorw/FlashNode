<script lang="ts">
  /** MicroPython / CircuitPython project: write the files to the board's filesystem over the REPL. */
  import Badge from '../../design/Badge.svelte';
  import Button from '../../design/Button.svelte';
  import Icon from '../../design/Icon.svelte';
  import Progress from '../../design/Progress.svelte';
  import { formatBytes } from '../../lib/offsets';
  import { t } from '../../state/i18n.svelte';
  import { installMicroPython } from '../../state/mpy.svelte';
  import { cancelUpload, missingFields, proj, uploadProject } from '../../state/project.svelte';
  import { router } from '../../state/router.svelte';
  import { board } from '../../state/sessions.svelte';
  import { problemMsg } from './format';

  const plan = $derived(proj.plan);
  const uploads = $derived(plan?.uploads ?? []);
  const session = $derived(board.active);
  const up = $derived(proj.upload);
  const total = $derived(uploads.reduce((n, u) => n + u.file.size, 0));
  const missing = $derived(missingFields());
  const runtime = $derived(plan?.requiresRuntime);
  const connected = $derived(!!session && board.status === 'connected');
  const busyOther = $derived(session?.busy && session.busy.owner !== 'repl' ? session.busy.owner : undefined);
  const shown = $derived(uploads.slice(0, 14));
</script>

<div class="up">
  <div class="head">
    {#if runtime}<Badge tone="info">{runtime === 'circuitpython' ? 'CircuitPython' : 'MicroPython'}</Badge>{/if}
    <span class="muted mono tnum">{t('project.up.summary', { n: uploads.length, size: formatBytes(total) })}</span>
  </div>

  <details class="files" open={uploads.length <= 6}>
    <summary>{t('project.up.files')}</summary>
    <ul class="list">
      {#each shown as u (u.devicePath)}
        <li><span class="mono dpath">{u.devicePath}</span> <span class="mono tnum size">{formatBytes(u.file.size)}</span></li>
      {/each}
      {#if uploads.length > shown.length}<li class="muted">{t('project.up.more', { n: uploads.length - shown.length })}</li>{/if}
    </ul>
  </details>

  {#if runtime === 'circuitpython'}
    <p class="warn" role="note"><Icon name="alert" size={16} /> {t('project.up.circuitpython')}</p>
  {/if}

  {#if missing.length > 0}
    <p class="warn" role="note"><Icon name="alert" size={16} /> {t('project.up.missing', { keys: missing.join(', ') })}</p>
  {/if}

  {#if !connected}
    <p class="muted"><Icon name="info" size={16} /> {t('project.up.noboard')}</p>
    <div class="row">
      <Button icon="usb" onclick={() => router.go('flash')}>{t('project.up.connect')}</Button>
    </div>
  {:else}
    <div class="row">
      <Button variant="primary" icon="upload" disabled={up.busy || !!busyOther} loading={up.busy} onclick={() => void uploadProject()}>{t('project.up.start')}</Button>
      {#if up.busy}<Button variant="ghost" icon="stop" onclick={cancelUpload}>{t('project.cancel')}</Button>{/if}
      {#if runtime}
        <Button variant="ghost" icon="flash" onclick={() => installMicroPython()}>{t('project.up.install_first')}</Button>
      {/if}
    </div>
    {#if busyOther}<p class="muted">{t('board.busy', { who: t(`owner.${busyOther}`) })}</p>{/if}
  {/if}

  {#if up.busy}
    <Progress
      label={t('project.up.progress', { i: up.index, n: up.count })}
      fraction={up.bytesTotal ? up.bytesDone / up.bytesTotal : 0}
      indeterminate={up.bytesTotal === 0}
    />
    <p class="muted mono">{up.path}</p>
  {/if}

  {#if up.outcome}
    {@const o = up.outcome}
    {#if o.ok}
      <div class="result ok" role="status">
        <Icon name="check" size={20} />
        <div>
          <strong>{t('project.up.done')}</strong>
          <p>{t('project.up.done_body', { n: o.files, size: formatBytes(o.bytes) })}</p>
          <div class="row">
            <Button size="sm" icon="monitor" onclick={() => router.go('monitor')}>{t('flash.done.open')}</Button>
            <Button size="sm" icon="files" onclick={() => router.go('files')}>{t('project.up.open_files')}</Button>
          </div>
        </div>
      </div>
    {:else if o.cancelled}
      <p class="warn" role="status"><Icon name="stop" size={16} /> {t('project.up.cancelled')}</p>
    {:else}
      <div class="result err" role="alert">
        <Icon name="alert" size={20} />
        <div>
          <strong>{t('project.up.failed')}</strong>
          {#if o.error}<p>{problemMsg(o.error)}</p>{/if}
          {#if o.noRuntime}
            <p class="muted">{t('project.up.noruntime')}</p>
            <div class="row"><Button size="sm" variant="primary" icon="flash" onclick={() => installMicroPython()}>{t('project.up.install_first')}</Button></div>
          {/if}
        </div>
      </div>
    {/if}
  {/if}
</div>

<style>
  .up {
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-3);
    align-items: center;
  }
  .muted {
    display: flex;
    gap: var(--s-2);
    color: var(--text-2);
    font-size: var(--fs-sm);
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
    gap: var(--s-3);
    align-items: center;
  }
  .files summary {
    cursor: pointer;
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .list {
    list-style: none;
    padding: 0;
    margin-top: var(--s-2);
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: var(--fs-sm);
  }
  .list li {
    display: flex;
    justify-content: space-between;
    gap: var(--s-3);
    padding: 2px var(--s-2);
    border-bottom: 1px solid var(--border);
  }
  .dpath {
    overflow-wrap: anywhere;
  }
  .size {
    color: var(--text-2);
    white-space: nowrap;
  }
  .result {
    display: flex;
    gap: var(--s-3);
    padding: var(--s-3);
    border: 1px solid var(--border-strong);
    border-radius: var(--r-1);
    font-size: var(--fs-sm);
  }
  .result.ok {
    border-color: color-mix(in srgb, var(--ok) 55%, transparent);
  }
  .result.ok > :global(svg) {
    color: var(--ok);
  }
  .result.err {
    border-color: color-mix(in srgb, var(--err) 55%, transparent);
  }
  .result.err > :global(svg) {
    color: var(--err);
  }
  .result > :global(svg) {
    flex: none;
  }
  .result p {
    margin-top: var(--s-1);
  }
  .result .row {
    margin-top: var(--s-2);
  }
</style>

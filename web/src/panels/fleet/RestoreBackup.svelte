<script lang="ts">
  /**
   * Restore a full-flash backup (`backup_<mac>_<date>.bin`) to a connected board. Everything is checked first
   * (`validateRestore`), problems that can be overridden need an explicit switch, and nothing is written until the
   * person confirms in a dialog that spells out what will be erased.
   */
  import Badge from '../../design/Badge.svelte';
  import Button from '../../design/Button.svelte';
  import Card from '../../design/Card.svelte';
  import Dialog from '../../design/Dialog.svelte';
  import Field from '../../design/Field.svelte';
  import Icon from '../../design/Icon.svelte';
  import Progress from '../../design/Progress.svelte';
  import Select from '../../design/Select.svelte';
  import Switch from '../../design/Switch.svelte';
  import { toasts } from '../../design/toast.svelte';
  import { sha256Hex } from '../../lib/hash';
  import { MAX_IMAGE_BYTES } from '../../lib/image';
  import { formatBytes, formatOffset } from '../../lib/offsets';
  import { validateRestore, type RestoreIssue } from '../../lib/fleet';
  import type { Session } from '../../lib/session';
  import { fleet, errorText } from '../../state/fleet.svelte';
  import { recordHistory } from '../../state/history.svelte';
  import { t } from '../../state/i18n.svelte';
  import { board } from '../../state/sessions.svelte';
  import { issueText } from '../flash/format';
  import { params } from './format';

  const uid = $props.id();
  let bytes = $state.raw<Uint8Array | undefined>();
  let fileName = $state('');
  let boardId = $state('');
  let allowMac = $state(false);
  let allowSize = $state(false);
  let confirmOpen = $state(false);
  let understood = $state(false);
  let running = $state(false);
  let fraction = $state(0);
  let loadError = $state<string | undefined>();

  const sessions = $derived(board.sessions.filter((s) => s.info && s.status === 'connected'));
  const session = $derived<Session | undefined>(sessions.find((s) => s.id === boardId) ?? sessions[0]);
  const options = $derived(sessions.map((s) => ({ value: s.id, label: `${s.info?.chipName ?? '?'} - ${s.info?.mac ?? s.portLabel}` })));
  const check = $derived(
    bytes && session?.info
      ? validateRestore({
          bytes,
          fileName,
          board: { chip: session.info.chipName, mac: session.info.mac, flashBytes: session.info.flashBytes },
          allowMacMismatch: allowMac,
          allowSizeMismatch: allowSize,
        })
      : undefined,
  );

  function issueParams(issue: RestoreIssue): Record<string, string> {
    const out = params(issue.params);
    for (const [k, v] of Object.entries(issue.params ?? {})) {
      if (typeof v !== 'number') continue;
      if (['size', 'flash', 'max'].includes(k)) out[k] = formatBytes(v);
      else if (k === 'address') out[k] = formatOffset(v);
    }
    return out;
  }

  async function pick(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    loadError = undefined;
    allowMac = false;
    allowSize = false;
    if (!file) return;
    if (file.size > MAX_IMAGE_BYTES) {
      loadError = t('issue.too_large', { max: formatBytes(MAX_IMAGE_BYTES) });
      bytes = undefined;
      return;
    }
    fileName = file.name;
    bytes = new Uint8Array(await file.arrayBuffer());
  }

  function openConfirm(): void {
    understood = false;
    confirmOpen = true;
  }

  async function restore(): Promise<void> {
    const s = session;
    if (!s?.info || !check?.ok || !check.plan || s.busy) return;
    const plan = check.plan;
    const startedAt = Date.now();
    const sha = bytes ? await sha256Hex(bytes) : undefined;
    confirmOpen = false;
    running = true;
    fraction = 0;
    const off = s.subscribe((e) => {
      if (e.type === 'progress' && e.progress) fraction = e.progress.step === 'write' ? e.progress.fraction : 0;
    });
    let outcome: 'ok' | 'failed' | 'cancelled' = 'failed';
    let error: string | undefined;
    try {
      const result = await s.flash(plan, { eraseAll: true, baud: fleet.baud });
      outcome = result.ok ? 'ok' : result.cancelled ? 'cancelled' : 'failed';
      if (!result.ok && !result.cancelled) error = errorText(result.error);
    } catch (e) {
      error = errorText(e);
    } finally {
      off();
      running = false;
    }
    toasts.push(outcome === 'ok' ? t('fleet.restore.done') : outcome === 'cancelled' ? t('flash.cancelled') : (error ?? t('flash.failed')), outcome === 'ok' ? 'ok' : outcome === 'cancelled' ? 'warn' : 'err');
    void recordHistory({
      mac: s.info.mac,
      chip: s.info.chipName,
      firmwareName: `${t('fleet.restore.history_prefix')} ${fileName}`,
      ...(sha ? { firmwareSha256: sha } : {}),
      source: 'file',
      startedAt,
      durationMs: Date.now() - startedAt,
      outcome,
      ...(error ? { error } : {}),
    });
  }
</script>

<Card title={t('fleet.restore.title')} eyebrow={t('fleet.restore.eyebrow')}>
  <div class="restore">
    <p class="warn"><Icon name="alert" size={16} /> {t('fleet.restore.warning')}</p>

    <label class="label" for="{uid}-file">{t('fleet.restore.file')}</label>
    <input id="{uid}-file" class="file" type="file" accept=".bin,application/octet-stream" onchange={(e) => void pick(e)} />
    {#if loadError}<p class="err" role="alert">{loadError}</p>{/if}

    {#if sessions.length === 0}
      <p class="hint">{t('fleet.restore.no_board')}</p>
    {:else}
      <Field label={t('fleet.restore.board')}>
        {#snippet children({ id })}
          <Select {id} value={session?.id ?? ''} {options} onchange={(e) => (boardId = (e.currentTarget as HTMLSelectElement).value)} />
        {/snippet}
      </Field>
    {/if}

    {#if bytes}
      <p class="hint tnum">{fileName} - {formatBytes(bytes.length)}</p>
    {/if}

    {#if check}
      <ul class="issues" aria-label={t('fleet.restore.checks')}>
        {#each check.issues as issue, i (i)}
          <li class={issue.severity}>
            <Icon name={issue.severity === 'error' ? 'x' : 'alert'} size={16} />
            <span>{t(`fleet.restore.${issue.code}`, issueParams(issue))}</span>
          </li>
        {/each}
        {#each check.imageIssues.filter((i) => i.severity !== 'info') as issue, i (i)}
          <li class={issue.severity}>
            <Icon name={issue.severity === 'error' ? 'x' : 'alert'} size={16} />
            <span>{issueText(issue)}</span>
          </li>
        {/each}
        {#if check.ok && check.issues.length === 0}
          <li class="ok"><Icon name="check" size={16} /> <span>{t('fleet.restore.all_ok')}</span></li>
        {/if}
      </ul>

      {#if check.requiredOverrides.includes('mac') || allowMac}
        <Switch bind:checked={allowMac} label={t('fleet.restore.allow_mac')} hint={t('fleet.restore.allow_mac_hint')} />
      {/if}
      {#if check.requiredOverrides.includes('size') || allowSize}
        <Switch bind:checked={allowSize} label={t('fleet.restore.allow_size')} hint={t('fleet.restore.allow_size_hint')} />
      {/if}

      <div class="row">
        <Button variant="danger" icon="upload" disabled={!check.ok || running || !!session?.busy} onclick={openConfirm}>{t('fleet.restore.start')}</Button>
        {#if check.ok}<Badge tone="ok">{t('fleet.restore.ready')}</Badge>{:else}<Badge tone="err">{t('fleet.restore.blocked')}</Badge>{/if}
      </div>
    {/if}

    {#if running}
      <Progress fraction={fraction} label={t('fleet.restore.running')} indeterminate={fraction === 0} />
    {/if}
  </div>
</Card>

<Dialog bind:open={confirmOpen} title={t('fleet.restore.confirm_title')} closeLabel={t('dialog.close')} size="md">
  <div class="stack">
    <p>{t('fleet.restore.confirm_body', { file: fileName, size: formatBytes(bytes?.length ?? 0), chip: session?.info?.chipName ?? '', mac: session?.info?.mac ?? '' })}</p>
    <p class="warn"><Icon name="alert" size={16} /> {t('fleet.restore.confirm_erase')}</p>
    <Switch bind:checked={understood} label={t('fleet.restore.confirm_check')} />
  </div>
  {#snippet footer()}
    <Button onclick={() => (confirmOpen = false)}>{t('dialog.cancel')}</Button>
    <Button variant="danger" icon="upload" disabled={!understood} onclick={() => void restore()}>{t('fleet.restore.confirm_go')}</Button>
  {/snippet}
</Dialog>

<style>
  .restore,
  .stack {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
  }
  .warn {
    display: flex;
    gap: var(--s-2);
    align-items: flex-start;
    color: var(--warn);
    font-size: var(--fs-sm);
  }
  .warn :global(svg) {
    flex: none;
    margin-top: 2px;
  }
  .hint {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .err {
    color: var(--err);
    font-size: var(--fs-sm);
  }
  .file {
    max-width: 100%;
    font-size: var(--fs-sm);
  }
  .issues {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
  }
  .issues li {
    display: flex;
    gap: var(--s-2);
    align-items: flex-start;
    padding: var(--s-2) var(--s-3);
    border: 1px solid var(--border);
    border-left-width: 3px;
    border-radius: var(--r-1);
    font-size: var(--fs-sm);
    overflow-wrap: anywhere;
  }
  .issues li :global(svg) {
    flex: none;
    margin-top: 2px;
  }
  .issues .error {
    border-left-color: var(--err);
  }
  .issues .warning {
    border-left-color: var(--warn);
  }
  .issues .ok {
    border-left-color: var(--ok);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-3);
  }
</style>

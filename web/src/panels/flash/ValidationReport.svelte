<script lang="ts">
  import Badge from '../../design/Badge.svelte';
  import Icon from '../../design/Icon.svelte';
  import type { IconName } from '../../design/icons';
  import type { Severity } from '../../lib/image';
  import { formatBytes, formatOffset } from '../../lib/offsets';
  import { fw } from '../../state/flash.svelte';
  import { t } from '../../state/i18n.svelte';
  import { issueText, kindText, problemText } from './format';

  const ICON: Record<Severity, IconName> = { error: 'alert', warning: 'alert', info: 'info' };
  const report = $derived(fw.plan.report);
  const pending = $derived(fw.plan.parts.length === 0 && fw.plan.problems.length === 0 && (fw.catalogImage?.status === 'loading' || fw.rows.some((r) => r.loading)));
</script>

<div class="rep" aria-live="polite">
  {#if fw.plan.problems.length > 0}
    <ul class="issues">
      {#each fw.plan.problems as p, i (i)}
        <li class="issue error"><Icon name="alert" size={16} /> <span>{problemText(p)}</span></li>
      {/each}
    </ul>
  {/if}

  {#if pending}
    <p class="muted">{t('report.checking')}</p>
  {:else if !report}
    {#if fw.plan.problems.length === 0}<p class="muted">{t('report.empty')}</p>{/if}
  {:else}
    {#each report.parts as part, i (i)}
      <div class="part">
        <div class="phead">
          <span class="pname mono">{part.name}</span>
          <span class="pmeta mono tnum">{t('report.at')} {formatOffset(part.offset)} · {formatBytes(part.size)}</span>
          <Badge tone={part.ok ? 'ok' : 'err'}>{kindText(part.kind)}</Badge>
        </div>
        {#if part.issues.length > 0}
          <ul class="issues">
            {#each part.issues as issue, k (k)}
              <li class="issue {issue.severity}"><Icon name={ICON[issue.severity]} size={16} /> <span>{issueText(issue)}</span></li>
            {/each}
          </ul>
        {/if}
      </div>
    {/each}
    {#if report.issues.length > 0}
      <ul class="issues">
        {#each report.issues as issue, k (k)}
          <li class="issue {issue.severity}"><Icon name={ICON[issue.severity]} size={16} /> <span>{issueText(issue)}</span></li>
        {/each}
      </ul>
    {/if}
    <p class="verdict" class:ok={fw.plan.ready} class:bad={!report.ok}>
      <Icon name={fw.plan.ready ? 'check' : 'alert'} size={16} />
      {fw.plan.ready ? t('report.ok') : report.ok ? t('report.checking') : t('report.blocked')}
    </p>
  {/if}
</div>

<style>
  .rep {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
  }
  .muted {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .part {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
    padding: var(--s-3);
    border: 1px solid var(--border);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
  }
  .phead {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-2) var(--s-3);
  }
  .pname {
    font-size: var(--fs-sm);
    font-weight: 500;
    overflow-wrap: anywhere;
  }
  .pmeta {
    margin-left: auto;
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  .issues {
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
  }
  .issue {
    display: flex;
    align-items: flex-start;
    gap: var(--s-2);
    font-size: var(--fs-sm);
  }
  .issue :global(.icon) {
    margin-top: 2px;
  }
  .issue.error {
    color: var(--err);
  }
  .issue.warning {
    color: var(--warn);
  }
  .issue.info {
    color: var(--text-2);
  }
  .verdict {
    display: flex;
    align-items: center;
    gap: var(--s-2);
    font-size: var(--fs-sm);
    font-weight: 500;
  }
  .verdict.ok {
    color: var(--ok);
  }
  .verdict.bad {
    color: var(--err);
  }
</style>

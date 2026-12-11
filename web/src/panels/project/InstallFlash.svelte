<script lang="ts">
  /** The project ships flashable binaries: download, check hashes, validate, then hand over to the Flash tab. */
  import Badge from '../../design/Badge.svelte';
  import Button from '../../design/Button.svelte';
  import Icon from '../../design/Icon.svelte';
  import Progress from '../../design/Progress.svelte';
  import type { IconName } from '../../design/icons';
  import type { Severity } from '../../lib/image';
  import { formatBytes, formatOffset } from '../../lib/offsets';
  import { i18n, t } from '../../state/i18n.svelte';
  import { prepareFlash, preparedIsGood, proj, replan, sendToFlash } from '../../state/project.svelte';
  import { shortHash, issueText, kindText } from '../flash/format';
  import { describeNote } from '../../lib/repo';
  import { problemMsg } from './format';

  const ICON: Record<Severity, IconName> = { error: 'alert', warning: 'alert', info: 'info' };
  const plan = $derived(proj.plan);
  const prepared = $derived(proj.prepared);
  const good = $derived(preparedIsGood(prepared));
  const candidates = $derived(proj.result?.ok ? (proj.result.candidates ?? []).filter((c) => !c.excluded).slice(0, 6) : []);
  const needDownload = $derived(proj.result?.notes.some((n) => n.code === 'release_download_needed') ?? false);
  const parts = $derived(plan?.flashParts ?? []);
  const hashLabel = (h: 'verified' | 'computed' | 'mismatch'): string => t(`project.hash.${h}`);
  const hashTone = (h: 'verified' | 'computed' | 'mismatch'): 'ok' | 'warn' | 'err' => (h === 'verified' ? 'ok' : h === 'computed' ? 'warn' : 'err');
  const lang = $derived(i18n.lang);
</script>

<div class="fl">
  {#if parts.length === 0}
    <p class="muted"><Icon name="info" size={16} /> {t('project.flash.noparts')}</p>
    {#if needDownload}
      <Button icon="download" disabled={proj.planning} onclick={() => void replan({ download: true })}>{t('project.flash.download_decide')}</Button>
    {/if}
  {:else}
    <section aria-label={t('project.flash.parts')}>
      <h4 class="label">{t('project.flash.parts')}</h4>
      <ul class="parts">
        {#each parts as p, i (p.name + p.offset)}
          {@const done = prepared?.parts[i]}
          <li class="part">
            <span class="pname mono">{p.name}</span>
            <span class="pmeta mono tnum">{t('report.at')} {formatOffset(p.offset)}{done ? ` · ${formatBytes(done.data.length)}` : ''}</span>
            {#if done}
              <Badge tone={hashTone(done.hash)}>{hashLabel(done.hash)}</Badge>
            {:else if p.sha256}
              <Badge tone="info">{t('project.hash.published')}</Badge>
            {:else}
              <Badge>{t('project.hash.unpublished')}</Badge>
            {/if}
            {#if done}<span class="hash mono" title={done.sha256}>SHA-256 {shortHash(done.sha256)}</span>{/if}
          </li>
        {/each}
      </ul>
    </section>

    {#if candidates.length > 1}
      <details class="cands">
        <summary>{t('project.flash.candidates', { n: candidates.length })}</summary>
        <ul class="parts">
          {#each candidates as c (c.asset.name + c.release.tag)}
            <li class="cand">
              <span class="pname mono">{c.asset.name}</span>
              <span class="pmeta mono tnum">{c.release.tag} · {formatBytes(c.asset.size)}</span>
              <span class="why">
                {#each c.reasons as r (r)}{t(`project.reason.${r}`)}. {/each}
                {#each c.warnings as w (w)}<span class="warnt">{t(`project.reasonwarn.${w}`)}. </span>{/each}
              </span>
            </li>
          {/each}
        </ul>
      </details>
    {/if}

    {#if !proj.chip}
      <p class="warn" role="note"><Icon name="alert" size={16} /> {t('project.flash.nochip')}</p>
    {/if}

    <div class="row">
      <Button variant={prepared ? 'secondary' : 'primary'} icon="download" disabled={!proj.chip || proj.prep.busy} loading={proj.prep.busy} onclick={() => void prepareFlash()}>
        {prepared ? t('project.flash.recheck') : t('project.flash.prepare')}
      </Button>
      {#if prepared}
        <Button variant="primary" icon="flash" disabled={!good} onclick={() => void sendToFlash()}>{t('project.flash.send')}</Button>
      {/if}
    </div>

    {#if proj.prep.busy}
      <Progress label={t('project.flash.downloading', { done: proj.prep.done, total: proj.prep.total })} fraction={proj.prep.total ? proj.prep.done / proj.prep.total : 0} indeterminate={proj.prep.done === 0} />
    {/if}
    {#if proj.prep.problem}
      <p class="bad" role="alert"><Icon name="alert" size={16} /> {problemMsg(proj.prep.problem)}</p>
      {#if proj.prep.problem.key === 'project.err.network' || proj.prep.problem.key === 'project.err.http' || proj.prep.problem.key === 'project.err.not_found'}
        <p class="muted">{t('project.flash.dl_help')}</p>
      {/if}
    {/if}

    {#if prepared}
      <section class="report" aria-live="polite" aria-label={t('report.title')}>
        <h4 class="label">{t('report.title')}</h4>
        {#each prepared.report.parts as part, i (i)}
          <div class="vpart">
            <div class="vhead">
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
        {#if prepared.report.issues.length > 0}
          <ul class="issues">
            {#each prepared.report.issues as issue, k (k)}
              <li class="issue {issue.severity}"><Icon name={ICON[issue.severity]} size={16} /> <span>{issueText(issue)}</span></li>
            {/each}
          </ul>
        {/if}
        {#if prepared.parts.some((x) => x.hash === 'mismatch')}
          <p class="bad" role="alert"><Icon name="alert" size={16} /> {t('project.hash.mismatch_help')}</p>
        {/if}
        <p class="verdict" class:ok={good} class:bad={!good}>
          <Icon name={good ? 'check' : 'alert'} size={16} />
          {good ? t('project.flash.ok') : t('project.flash.blocked')}
        </p>
        {#if prepared.parts.some((x) => x.hash === 'computed')}
          <p class="muted">{describeNote({ severity: 'info', code: 'release_hash_missing' }, lang)}</p>
        {/if}
      </section>
    {/if}
  {/if}
</div>

<style>
  .fl {
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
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
  .bad {
    display: flex;
    gap: var(--s-2);
    color: var(--err);
    font-size: var(--fs-sm);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-3);
    align-items: center;
  }
  .parts {
    list-style: none;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
    margin-top: var(--s-2);
  }
  .part,
  .cand {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-1) var(--s-3);
    padding: var(--s-2) var(--s-3);
    border: 1px solid var(--border);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
  }
  .pname {
    font-size: var(--fs-sm);
    font-weight: 500;
    overflow-wrap: anywhere;
  }
  .pmeta {
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  .hash {
    flex-basis: 100%;
    font-size: var(--fs-label);
    color: var(--text-2);
    overflow-wrap: anywhere;
  }
  .why {
    flex-basis: 100%;
    font-size: var(--fs-label);
    color: var(--text-2);
  }
  .warnt {
    color: var(--warn);
  }
  .cands summary {
    cursor: pointer;
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .report {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
  }
  .vpart {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
    padding: var(--s-3);
    border: 1px solid var(--border);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
  }
  .vhead {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-2) var(--s-3);
  }
  .issues {
    list-style: none;
    padding: 0;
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
  .issue :global(svg) {
    flex: none;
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

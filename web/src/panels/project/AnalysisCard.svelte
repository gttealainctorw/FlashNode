<script lang="ts">
  /** Step 2: what the deterministic analysis found: project type, evidence, notes, chip, environment and release choice. */
  import Badge from '../../design/Badge.svelte';
  import Button from '../../design/Button.svelte';
  import Card from '../../design/Card.svelte';
  import DataRow from '../../design/DataRow.svelte';
  import Field from '../../design/Field.svelte';
  import Icon from '../../design/Icon.svelte';
  import Select from '../../design/Select.svelte';
  import type { SelectOption } from '../../design/types';
  import { PIN_CHIPS } from '../../lib/pins';
  import { describeNote } from '../../lib/repo';
  import type { DetectionDetail } from '../../lib/repo';
  import { i18n, t } from '../../state/i18n.svelte';
  import { proj, resetProject } from '../../state/project.svelte';
  import { board } from '../../state/sessions.svelte';

  const result = $derived(proj.result);
  const detection = $derived<DetectionDetail | undefined>(result?.detection);
  const lang = $derived(i18n.lang);
  const notes = $derived(result?.notes ?? []);
  const loud = $derived(notes.filter((n) => n.severity !== 'info'));
  const quiet = $derived(notes.filter((n) => n.severity === 'info'));
  const fileCount = $derived(proj.snapshot?.files.length ?? 0);

  const chipOptions = $derived<SelectOption[]>([
    { value: '', label: board.info ? t('project.chip.board', { chip: board.info.chipName }) : t('project.chip.pick') },
    ...PIN_CHIPS.filter((c) => c !== board.info?.chipName).map((c) => ({ value: c, label: c })),
  ]);
  const envOptions = $derived<SelectOption[]>([
    { value: '', label: t('project.env.auto') },
    ...(detection?.pio?.envs ?? []).map((e) => ({ value: e.name, label: e.name })),
  ]);
  const releaseTags = $derived(
    (proj.snapshot?.releases ?? [])
      .filter((r) => r.assets.some((a) => /\.bin$/i.test(a.name)))
      .slice(0, 12)
      .map((r) => r.tag),
  );
  const releaseOptions = $derived<SelectOption[]>([{ value: '', label: t('project.release.auto') }, ...releaseTags.map((tag) => ({ value: tag, label: tag }))]);
  const showEnv = $derived((detection?.pio?.envs.length ?? 0) > 1);
  const showRelease = $derived(releaseTags.length > 1 && (detection?.kinds.includes('release-binaries') ?? false));
  // A repo with a PlatformIO/IDF source tree AND a release is shown by what the plan will actually use.
  const shownKind = $derived(detection ? (result?.ok && result.plan.flashParts.length > 0 && detection.kinds.includes('release-binaries') ? 'release-binaries' : detection.primary) : undefined);
  const isKnownKind = $derived(shownKind ? t(`project.kind.${shownKind}`) : '');
</script>

<Card eyebrow={t('project.analysis.eyebrow')} title={t('project.analysis.title')}>
  {#snippet actions()}
    <Button size="sm" variant="ghost" icon="x" onclick={resetProject}>{t('project.close')}</Button>
  {/snippet}

  <div class="an" aria-live="polite">
    <dl class="facts">
      <DataRow label={t('project.fact.source')} value={proj.label} />
      <DataRow label={t('project.fact.type')}>
        {#if detection}<Badge tone="accent">{isKnownKind}</Badge>{:else if proj.planning}<span class="ph">{t('project.analyzing')}</span>{/if}
      </DataRow>
      <DataRow label={t('project.fact.files')} value={fileCount} />
      {#if proj.edited.length > 0}<DataRow label={t('project.fact.edited')} value={proj.edited.join(', ')} />{/if}
    </dl>

    {#if detection && detection.evidence.length > 0}
      <ul class="evidence">
        {#each detection.evidence as e (e)}<li><Icon name="check" size={14} /> <span>{e}</span></li>{/each}
      </ul>
    {/if}

    {#if proj.snapshot?.truncated}
      <p class="note warn" role="note"><Icon name="alert" size={16} /> {t('project.truncated')}</p>
    {/if}
    {#if proj.skipped.length > 0}
      <p class="muted">{t('project.skipped', { n: proj.skipped.length })}</p>
    {/if}

    {#if loud.length > 0}
      <ul class="notes" role="status">
        {#each loud as n, i (i)}
          <li class="note {n.severity === 'error' ? 'bad' : 'warn'}"><Icon name="alert" size={16} /> <span>{describeNote(n, lang)}</span></li>
        {/each}
      </ul>
    {/if}
    {#if quiet.length > 0}
      <ul class="notes quiet">
        {#each quiet as n, i (i)}
          <li class="note"><Icon name="info" size={16} /> <span>{describeNote(n, lang)}</span></li>
        {/each}
      </ul>
    {/if}

    <div class="selects">
      <Field label={t('project.chip.label')} hint={proj.chip ? undefined : t('project.chip.hint')}>
        {#snippet children({ id, describedby })}
          <Select {id} aria-describedby={describedby} bind:value={proj.chipChoice} options={chipOptions} />
        {/snippet}
      </Field>
      {#if showEnv}
        <Field label={t('project.env.label')} hint={t('project.env.hint')}>
          {#snippet children({ id, describedby })}
            <Select {id} aria-describedby={describedby} bind:value={proj.env} options={envOptions} />
          {/snippet}
        </Field>
      {/if}
      {#if showRelease}
        <Field label={t('project.release.label')}>
          {#snippet children({ id, describedby })}
            <Select {id} aria-describedby={describedby} bind:value={proj.releaseTag} options={releaseOptions} />
          {/snippet}
        </Field>
      {/if}
    </div>
  </div>
</Card>

<style>
  .an {
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
  }
  .facts {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
    gap: var(--s-3);
  }
  .ph {
    color: var(--text-2);
  }
  .muted {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .evidence,
  .notes {
    list-style: none;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
    font-size: var(--fs-sm);
  }
  .evidence li {
    display: flex;
    gap: var(--s-2);
    align-items: flex-start;
    color: var(--text-2);
    overflow-wrap: anywhere;
  }
  .evidence :global(svg) {
    flex: none;
    margin-top: 2px;
    color: var(--ok);
  }
  .note {
    display: flex;
    gap: var(--s-2);
    align-items: flex-start;
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .note :global(svg) {
    flex: none;
    margin-top: 1px;
  }
  .note.warn {
    color: var(--warn);
  }
  .note.bad {
    color: var(--err);
  }
  .quiet .note {
    color: var(--text-2);
  }
  .selects {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: var(--s-4);
  }
</style>

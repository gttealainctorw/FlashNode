<script lang="ts">
  /** GPIO numbers found in the code, checked against the chip's knowledge base (flash/PSRAM/strapping/USB/input-only...). */
  import Badge from '../../design/Badge.svelte';
  import Card from '../../design/Card.svelte';
  import Field from '../../design/Field.svelte';
  import Icon from '../../design/Icon.svelte';
  import Select from '../../design/Select.svelte';
  import type { SelectOption } from '../../design/types';
  import { boardsFor, describePinIssue, normalizePinChip, pinPurposeFor, suggestAlternatives, validatePins } from '../../lib/pins';
  import type { PinContext, PinIssue } from '../../lib/pins';
  import { i18n, t } from '../../state/i18n.svelte';
  import { proj } from '../../state/project.svelte';

  const MAX_SHOWN = 40;
  const chip = $derived(proj.chip ? normalizePinChip(proj.chip) : undefined);
  const pins = $derived(proj.plan?.pins ?? []);
  const ctx = $derived<PinContext>({
    ...(proj.psram !== 'unknown' ? { psram: proj.psram } : {}),
    ...(proj.pinBoard ? { board: proj.pinBoard } : {}),
  });
  const issues = $derived(chip ? validatePins(chip, pins, ctx) : []);
  const allProblems = $derived(issues.filter((i) => i.severity !== 'info'));
  const problems = $derived(allProblems.slice(0, MAX_SHOWN));
  const infos = $derived(issues.filter((i) => i.severity === 'info'));
  const hasPsramPins = $derived(chip === 'ESP32' || chip === 'ESP32-S3');
  const psramOptions = $derived<SelectOption[]>([
    { value: 'unknown', label: t('project.pins.psram.unknown') },
    { value: 'none', label: t('project.pins.psram.none') },
    { value: 'quad', label: t('project.pins.psram.quad') },
    { value: 'octal', label: t('project.pins.psram.octal') },
  ]);
  const boardOptions = $derived<SelectOption[]>([{ value: '', label: t('project.pins.board.none') }, ...(chip ? boardsFor(chip).map((b) => ({ value: b.id, label: b.name })) : [])]);

  const alternatives = (issue: PinIssue): string => {
    if (!chip || issue.severity !== 'error') return '';
    const used = new Set(pins.map((p) => p.gpio));
    return suggestAlternatives(chip, pinPurposeFor(issue.purpose), ctx, { exclude: [...used], limit: 4 })
      .map((s) => `GPIO${s.gpio}`)
      .join(', ');
  };
  const text = (issue: PinIssue): string => describePinIssue(issue, i18n.lang);
</script>

<Card eyebrow={t('project.pins.eyebrow')} title={t('project.pins.title')}>
  <div class="pins" aria-live="polite">
    {#if !chip}
      <p class="muted"><Icon name="info" size={16} /> {t('project.pins.nochip', { n: pins.length })}</p>
    {:else}
      <div class="ctx">
        {#if hasPsramPins}
          <Field label={t('project.pins.psram')}>
            {#snippet children({ id })}<Select {id} bind:value={proj.psram} options={psramOptions} />{/snippet}
          </Field>
        {/if}
        <Field label={t('project.pins.board')}>
          {#snippet children({ id })}<Select {id} bind:value={proj.pinBoard} options={boardOptions} />{/snippet}
        </Field>
      </div>

      <p class="sum">
        {#if allProblems.length === 0}
          <Badge tone="ok">{t('project.pins.ok')}</Badge> <span class="muted">{t('project.pins.found', { n: pins.length, chip })}</span>
        {:else}
          <Badge tone={allProblems.some((i) => i.severity === 'error') ? 'err' : 'warn'}>{t('project.pins.issues', { n: allProblems.length })}</Badge>
          <span class="muted">{t('project.pins.found', { n: pins.length, chip })}</span>
        {/if}
      </p>

      {#if problems.length > 0}
        <ul class="issues">
          {#each problems as issue, i (i)}
            {@const alt = alternatives(issue)}
            <li class="issue {issue.severity}">
              <Icon name="alert" size={16} />
              <div>
                <span class="where mono">{issue.file}:{issue.line}</span>
                <p>{text(issue)}</p>
                {#if alt}<p class="alt">{t('project.pins.alternatives')} <span class="mono">{alt}</span></p>{/if}
              </div>
            </li>
          {/each}
        </ul>
      {/if}
      {#if allProblems.length > problems.length}
        <p class="muted">{t('project.pins.more', { n: allProblems.length - problems.length })}</p>
      {/if}
      {#if infos.length > 0}
        <details class="more">
          <summary>{t('project.pins.infos', { n: infos.length })}</summary>
          <ul class="issues">
            {#each infos as issue, i (i)}
              <li class="issue info">
                <Icon name="info" size={16} />
                <div>
                  <span class="where mono">{issue.file}:{issue.line}</span>
                  <p>{text(issue)}</p>
                </div>
              </li>
            {/each}
          </ul>
        </details>
      {/if}
    {/if}
  </div>
</Card>

<style>
  .pins {
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
  }
  .muted {
    display: inline-flex;
    gap: var(--s-2);
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .ctx {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: var(--s-4);
  }
  .sum {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
    align-items: center;
  }
  .issues {
    list-style: none;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
  }
  .issue {
    display: flex;
    gap: var(--s-2);
    align-items: flex-start;
    padding: var(--s-2) var(--s-3);
    border: 1px solid var(--border-strong);
    border-radius: var(--r-1);
    font-size: var(--fs-sm);
    background: var(--surface-sunken);
  }
  .issue :global(svg) {
    flex: none;
    margin-top: 2px;
  }
  .issue.error {
    border-color: color-mix(in srgb, var(--err) 55%, transparent);
  }
  .issue.error :global(svg) {
    color: var(--err);
  }
  .issue.warn {
    border-color: color-mix(in srgb, var(--warn) 55%, transparent);
  }
  .issue.warn :global(svg) {
    color: var(--warn);
  }
  .issue.info :global(svg) {
    color: var(--info);
  }
  .where {
    color: var(--text-2);
    font-size: var(--fs-label);
    overflow-wrap: anywhere;
  }
  .alt {
    color: var(--text-2);
  }
  .more summary {
    cursor: pointer;
    color: var(--text-2);
    font-size: var(--fs-sm);
    margin-bottom: var(--s-2);
  }
</style>

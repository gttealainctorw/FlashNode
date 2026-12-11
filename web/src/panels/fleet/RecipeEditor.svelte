<script lang="ts">
  /** Visual recipe editor with live validation: every problem is shown next to the field that caused it. */
  import Button from '../../design/Button.svelte';
  import Field from '../../design/Field.svelte';
  import Input from '../../design/Input.svelte';
  import Segmented from '../../design/Segmented.svelte';
  import Select from '../../design/Select.svelte';
  import Switch from '../../design/Switch.svelte';
  import { SOURCES } from '../../lib/catalog';
  import { CHIPS } from '../../lib/chips';
  import { MAX_DESCRIPTION, MAX_FILES, MAX_NAME, MAX_NOTES, MAX_PARTS, validateRecipe, type Recipe, type RecipeIssue } from '../../lib/fleet';
  import { t } from '../../state/i18n.svelte';
  import { blankDraft, draftFromRecipe, draftToObject, fieldErrors, type Draft, type FirmwareKind } from './draft';
  import { issueMessage } from './format';

  interface Props {
    initial?: Recipe | undefined;
    /** Called with the validated recipe, or undefined while the draft has problems. */
    onrecipe: (recipe: Recipe | undefined) => void;
  }
  let { initial, onrecipe }: Props = $props();

  const uid = $props.id();
  // The draft starts from `initial` once; later edits belong to the editor.
  // svelte-ignore state_referenced_locally
  let draft = $state<Draft>(initial ? draftFromRecipe(initial) : blankDraft(SOURCES[0]?.id ?? ''));
  // svelte-ignore state_referenced_locally
  let touched = $state(initial !== undefined);

  const result = $derived(validateRecipe(draftToObject(draft)));
  const errors = $derived(fieldErrors(result.ok ? [] : result.issues));
  const issueCount = $derived(result.ok ? 0 : result.issues.length);
  const generalIssues = $derived((result.ok ? [] : result.issues).filter((i: RecipeIssue) => i.path === '' || i.path === 'firmware' || i.path === 'firmware.parts' || i.path === 'chips'));

  $effect(() => {
    onrecipe(result.ok ? result.recipe : undefined);
  });

  const err = (path: string): string | undefined => {
    if (!touched) return undefined;
    const issue = errors.get(path);
    return issue ? issueMessage(issue) : undefined;
  };

  const kinds = $derived([
    { value: 'catalog', label: t('fleet.editor.kind.catalog') },
    { value: 'url', label: t('fleet.editor.kind.url') },
    { value: 'github', label: t('fleet.editor.kind.github') },
    { value: 'parts', label: t('fleet.editor.kind.parts') },
  ]);
  const catalogOptions = SOURCES.map((s) => ({ value: s.id, label: `${s.label} (${s.chip})` }));

  function toggleChip(name: string, on: boolean): void {
    draft.chips = on ? [...draft.chips, name] : draft.chips.filter((c) => c !== name);
  }
</script>

<form class="editor" onsubmit={(e) => e.preventDefault()} oninput={() => (touched = true)} onchange={() => (touched = true)} novalidate>
  <p class="status" role="status" aria-live="polite">
    {#if result.ok}
      {t('fleet.editor.valid')}
    {:else if touched}
      {t('fleet.editor.problems', { n: issueCount })}
    {:else}
      {t('fleet.editor.start')}
    {/if}
  </p>

  <div class="grid">
    <Field label={t('fleet.editor.name')} error={err('name')}>
      {#snippet children({ id, describedby, invalid })}
        <Input {id} aria-describedby={describedby} {invalid} maxlength={MAX_NAME} autocomplete="off" bind:value={draft.name} />
      {/snippet}
    </Field>
    <Field label={t('fleet.editor.author')} error={err('author')}>
      {#snippet children({ id, describedby, invalid })}
        <Input {id} aria-describedby={describedby} {invalid} maxlength={80} autocomplete="off" bind:value={draft.author} />
      {/snippet}
    </Field>
  </div>
  <Field label={t('fleet.editor.description')} error={err('description')}>
    {#snippet children({ id, describedby, invalid })}
      <Input {id} aria-describedby={describedby} {invalid} maxlength={MAX_DESCRIPTION} autocomplete="off" bind:value={draft.description} />
    {/snippet}
  </Field>

  <fieldset class="group">
    <legend class="label">{t('fleet.editor.firmware')}</legend>
    <Segmented label={t('fleet.editor.firmware')} value={draft.kind} options={kinds} onchange={(v) => (draft.kind = v as FirmwareKind)} />
    {#each generalIssues.filter((i) => i.path.startsWith('firmware')) as issue, i (i)}
      {#if touched}<p class="fielderr" role="alert">{issueMessage(issue)}</p>{/if}
    {/each}

    {#if draft.kind === 'catalog'}
      <Field label={t('fleet.editor.catalog')} error={err('firmware.catalog')}>
        {#snippet children({ id })}
          <Select {id} bind:value={draft.catalogId} options={catalogOptions} />
        {/snippet}
      </Field>
    {:else if draft.kind === 'url'}
      <Field label={t('fleet.editor.url')} hint={t('fleet.editor.url_hint')} error={err('firmware.url')}>
        {#snippet children({ id, describedby, invalid })}
          <Input {id} aria-describedby={describedby} {invalid} maxlength={2048} autocomplete="off" spellcheck="false" bind:value={draft.url} />
        {/snippet}
      </Field>
      <Field label={t('fleet.editor.sha256')} hint={t('fleet.editor.sha256_hint')} error={err('firmware.sha256')}>
        {#snippet children({ id, describedby, invalid })}
          <Input {id} mono aria-describedby={describedby} {invalid} maxlength={64} autocomplete="off" spellcheck="false" bind:value={draft.sha256} />
        {/snippet}
      </Field>
    {:else if draft.kind === 'github'}
      <div class="grid">
        <Field label={t('fleet.editor.gh_owner')} error={err('firmware.github.owner')}>
          {#snippet children({ id, describedby, invalid })}
            <Input {id} aria-describedby={describedby} {invalid} autocomplete="off" bind:value={draft.ghOwner} />
          {/snippet}
        </Field>
        <Field label={t('fleet.editor.gh_repo')} error={err('firmware.github.repo')}>
          {#snippet children({ id, describedby, invalid })}
            <Input {id} aria-describedby={describedby} {invalid} autocomplete="off" bind:value={draft.ghRepo} />
          {/snippet}
        </Field>
        <Field label={t('fleet.editor.gh_tag')} error={err('firmware.github.tag')}>
          {#snippet children({ id, describedby, invalid })}
            <Input {id} aria-describedby={describedby} {invalid} autocomplete="off" bind:value={draft.ghTag} />
          {/snippet}
        </Field>
        <Field label={t('fleet.editor.gh_asset')} error={err('firmware.github.asset')}>
          {#snippet children({ id, describedby, invalid })}
            <Input {id} aria-describedby={describedby} {invalid} autocomplete="off" bind:value={draft.ghAsset} />
          {/snippet}
        </Field>
      </div>
      <Field label={t('fleet.editor.sha256')} hint={t('fleet.editor.sha256_hint')} error={err('firmware.sha256')}>
        {#snippet children({ id, describedby, invalid })}
          <Input {id} mono aria-describedby={describedby} {invalid} maxlength={64} autocomplete="off" spellcheck="false" bind:value={draft.sha256} />
        {/snippet}
      </Field>
    {:else}
      {#each draft.parts as part, i (i)}
        <div class="item" role="group" aria-label={t('fleet.editor.part_n', { n: i + 1 })}>
          <Field label={t('fleet.editor.part_offset')} error={err(`firmware.parts[${i}].offset`)}>
            {#snippet children({ id, describedby, invalid })}
              <Input {id} mono aria-describedby={describedby} {invalid} autocomplete="off" placeholder="0x10000" bind:value={part.offset} />
            {/snippet}
          </Field>
          <Field label={t('fleet.editor.url')} error={err(`firmware.parts[${i}].url`)}>
            {#snippet children({ id, describedby, invalid })}
              <Input {id} aria-describedby={describedby} {invalid} maxlength={2048} autocomplete="off" spellcheck="false" bind:value={part.url} />
            {/snippet}
          </Field>
          <Field label={t('fleet.editor.sha256')} error={err(`firmware.parts[${i}].sha256`)}>
            {#snippet children({ id, describedby, invalid })}
              <Input {id} mono aria-describedby={describedby} {invalid} maxlength={64} autocomplete="off" spellcheck="false" bind:value={part.sha256} />
            {/snippet}
          </Field>
          <Button size="sm" variant="ghost" icon="trash" disabled={draft.parts.length <= 1} aria-label={t('fleet.editor.remove_part', { n: i + 1 })} onclick={() => (draft.parts = draft.parts.filter((_, k) => k !== i))} />
        </div>
      {/each}
      <div>
        <Button size="sm" icon="plus" disabled={draft.parts.length >= MAX_PARTS} onclick={() => (draft.parts = [...draft.parts, { offset: '', url: '', sha256: '' }])}>{t('fleet.editor.add_part')}</Button>
      </div>
    {/if}
  </fieldset>

  <fieldset class="group">
    <legend class="label">{t('fleet.editor.chips')}</legend>
    <p class="hint">{t('fleet.editor.chips_hint')}</p>
    <div class="chips">
      {#each CHIPS as chip (chip.name)}
        <label class="chip">
          <input type="checkbox" checked={draft.chips.includes(chip.name)} onchange={(e) => toggleChip(chip.name, (e.currentTarget as HTMLInputElement).checked)} />
          <span>{chip.name}</span>
        </label>
      {/each}
    </div>
    {#if touched && errors.get('chips')}<p class="fielderr" role="alert">{issueMessage(errors.get('chips')!)}</p>{/if}
  </fieldset>

  <div class="switches">
    <Switch bind:checked={draft.erase} label={t('fleet.editor.erase')} hint={t('fleet.editor.erase_hint')} />
    <Switch bind:checked={draft.wifi} label={t('fleet.editor.wifi')} hint={t('fleet.editor.wifi_hint')} />
    <Switch bind:checked={draft.test} label={t('fleet.editor.test')} hint={t('fleet.editor.test_hint')} />
  </div>
  {#if draft.test}
    <div class="grid">
      <Field label={t('fleet.editor.sda')} error={err('test.i2c.sda') ?? err('test.i2c')}>
        {#snippet children({ id, describedby, invalid })}
          <Input {id} mono inputmode="numeric" aria-describedby={describedby} {invalid} bind:value={draft.sda} />
        {/snippet}
      </Field>
      <Field label={t('fleet.editor.scl')} error={err('test.i2c.scl')}>
        {#snippet children({ id, describedby, invalid })}
          <Input {id} mono inputmode="numeric" aria-describedby={describedby} {invalid} bind:value={draft.scl} />
        {/snippet}
      </Field>
      <Field label={t('fleet.editor.led')} error={err('test.led')}>
        {#snippet children({ id, describedby, invalid })}
          <Input {id} mono inputmode="numeric" aria-describedby={describedby} {invalid} bind:value={draft.led} />
        {/snippet}
      </Field>
    </div>
  {/if}

  <fieldset class="group">
    <legend class="label">{t('fleet.editor.files')}</legend>
    <p class="hint">{t('fleet.editor.files_hint')}</p>
    {#each draft.files as file, i (i)}
      <div class="item" role="group" aria-label={t('fleet.editor.file_n', { n: i + 1 })}>
        <Field label={t('fleet.editor.file_path')} error={err(`files[${i}].devicePath`)}>
          {#snippet children({ id, describedby, invalid })}
            <Input {id} mono aria-describedby={describedby} {invalid} autocomplete="off" placeholder="/main.py" bind:value={file.devicePath} />
          {/snippet}
        </Field>
        <Field label={t('fleet.editor.url')} error={err(`files[${i}].url`)}>
          {#snippet children({ id, describedby, invalid })}
            <Input {id} aria-describedby={describedby} {invalid} maxlength={2048} autocomplete="off" spellcheck="false" bind:value={file.url} />
          {/snippet}
        </Field>
        <Field label={t('fleet.editor.sha256')} error={err(`files[${i}].sha256`)}>
          {#snippet children({ id, describedby, invalid })}
            <Input {id} mono aria-describedby={describedby} {invalid} maxlength={64} autocomplete="off" spellcheck="false" bind:value={file.sha256} />
          {/snippet}
        </Field>
        <Button size="sm" variant="ghost" icon="trash" aria-label={t('fleet.editor.remove_file', { n: i + 1 })} onclick={() => (draft.files = draft.files.filter((_, k) => k !== i))} />
      </div>
    {/each}
    <div>
      <Button size="sm" icon="plus" disabled={draft.files.length >= MAX_FILES} onclick={() => (draft.files = [...draft.files, { devicePath: '', url: '', sha256: '' }])}>{t('fleet.editor.add_file')}</Button>
    </div>
  </fieldset>

  <div class="field-notes">
    <label class="label" for="{uid}-notes">{t('fleet.editor.notes')}</label>
    <textarea id="{uid}-notes" class="area" rows="3" maxlength={MAX_NOTES} bind:value={draft.notes}></textarea>
    {#if err('notes')}<p class="fielderr" role="alert">{err('notes')}</p>{/if}
  </div>
</form>

<style>
  .editor {
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
  }
  .status {
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
    gap: var(--s-3);
  }
  .group {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
    margin: 0;
    padding: var(--s-3);
    border: 1px solid var(--border);
    border-radius: var(--r-1);
    min-width: 0;
  }
  .item {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)) auto;
    align-items: start;
    gap: var(--s-3);
    padding: var(--s-3);
    border: 1px solid var(--border);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2) var(--s-4);
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: var(--s-2);
    font-size: var(--fs-sm);
    min-height: 28px;
  }
  .chip input {
    accent-color: var(--accent);
    width: 16px;
    height: 16px;
  }
  .switches {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
  }
  .hint {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .fielderr {
    color: var(--err);
    font-size: var(--fs-sm);
  }
  .field-notes {
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
  }
  .area {
    width: 100%;
    padding: var(--s-2) var(--s-3);
    border: 1px solid var(--control-border);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
    box-shadow: var(--shadow-inset);
    color: var(--text);
    font-size: var(--fs-sm);
    resize: vertical;
  }
</style>

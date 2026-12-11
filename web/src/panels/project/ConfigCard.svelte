<script lang="ts">
  /** The values the project needs (Wi-Fi, tokens...). They stay in this tab's memory and are written into the files only on upload. */
  import Button from '../../design/Button.svelte';
  import Card from '../../design/Card.svelte';
  import Field from '../../design/Field.svelte';
  import Icon from '../../design/Icon.svelte';
  import Input from '../../design/Input.svelte';
  import { isSafeConfigValue } from '../../lib/repo';
  import { t } from '../../state/i18n.svelte';
  import { proj } from '../../state/project.svelte';

  let shown = $state<Record<string, boolean>>({});

  const fields = $derived(proj.fields);
  const patternError = (key: string, pattern: string | undefined): boolean => {
    const v = proj.values[key] ?? '';
    if (v === '') return false;
    if (!isSafeConfigValue(v)) return true;
    if (!pattern) return false;
    try {
      return !new RegExp(pattern).test(v);
    } catch {
      return false;
    }
  };
</script>

<Card eyebrow={t('project.config.eyebrow')} title={t('project.config.title')}>
  <div class="cfg">
    <p class="privacy"><Icon name="shield" size={16} /> {t('project.config.privacy')}</p>
    <div class="fields">
      {#each fields as f (f.key)}
        <Field
          label={f.label}
          hint={f.secret ? t('project.config.secret', { file: f.file }) : f.default !== undefined ? t('project.config.default', { value: f.default }) : f.description}
          error={patternError(f.key, f.pattern) ? t('project.config.invalid') : undefined}
        >
          {#snippet children({ id, describedby, invalid })}
            <div class="inrow">
              <Input
                {id}
                mono
                {invalid}
                type={f.secret && !shown[f.key] ? 'password' : 'text'}
                autocomplete="off"
                spellcheck={false}
                placeholder={f.secret ? '' : (f.default ?? '')}
                aria-describedby={describedby}
                bind:value={proj.values[f.key]}
              />
              {#if f.secret}
                <Button
                  variant="ghost"
                  size="sm"
                  icon="eye"
                  aria-pressed={!!shown[f.key]}
                  aria-label={shown[f.key] ? t('project.config.hide', { name: f.label }) : t('project.config.show', { name: f.label })}
                  title={shown[f.key] ? t('project.config.hide', { name: f.label }) : t('project.config.show', { name: f.label })}
                  onclick={() => (shown[f.key] = !shown[f.key])}
                />
              {/if}
            </div>
          {/snippet}
        </Field>
      {/each}
    </div>
  </div>
</Card>

<style>
  .cfg {
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
  }
  .privacy {
    display: flex;
    gap: var(--s-2);
    align-items: flex-start;
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .privacy :global(svg) {
    flex: none;
    margin-top: 1px;
    color: var(--ok);
  }
  .fields {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    gap: var(--s-4);
  }
  .inrow {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: var(--s-1);
    align-items: center;
  }
  .inrow:not(:has(button)) {
    grid-template-columns: minmax(0, 1fr);
  }
</style>

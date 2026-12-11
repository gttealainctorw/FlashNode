<script lang="ts">
  /** "Flash with FlashNode" button for a README: Markdown / HTML / reStructuredText plus a preview. */
  import Button from '../../design/Button.svelte';
  import Field from '../../design/Field.svelte';
  import Input from '../../design/Input.svelte';
  import Segmented from '../../design/Segmented.svelte';
  import Select from '../../design/Select.svelte';
  import { toasts } from '../../design/toast.svelte';
  import { badgeSnippets, badgeSvg, normalizeBase, type BadgeTarget } from '../../lib/fleet';
  import { DEMO_CHIP_NAMES } from '../../lib/session';
  import { i18n, t } from '../../state/i18n.svelte';
  import { copyText, svgDataUri } from './svg';

  interface Props {
    /** Base URL where FlashNode is hosted (the links point there). */
    base: string;
  }
  let { base }: Props = $props();

  type Kind = 'repo' | 'recipe' | 'demo';
  let kind = $state<Kind>('repo');
  let repo = $state('');
  let recipeUrl = $state('');
  let chip = $state('ESP32-S3');
  let lang = $state<'es' | 'en'>(i18n.lang);

  const kinds = $derived([
    { value: 'repo', label: t('fleet.badge.kind.repo') },
    { value: 'recipe', label: t('fleet.badge.kind.recipe') },
    { value: 'demo', label: t('fleet.badge.kind.demo') },
  ]);
  const target = $derived<BadgeTarget | undefined>(
    kind === 'repo' ? (repo.trim() ? { repo: repo.trim() } : undefined) : kind === 'recipe' ? (recipeUrl.trim() ? { recipeUrl: recipeUrl.trim() } : undefined) : { demo: chip },
  );
  const snippets = $derived(target ? badgeSnippets(target, { base: normalizeBase(base) ?? base, lang }) : undefined);
  const invalid = $derived(target !== undefined && snippets === undefined);
  const previews = $derived([
    { theme: 'dark' as const, src: svgDataUri(badgeSvg({ theme: 'dark', lang })) },
    { theme: 'light' as const, src: svgDataUri(badgeSvg({ theme: 'light', lang })) },
  ]);
  const outputs = $derived(
    snippets
      ? [
          { id: 'markdown', label: 'Markdown', text: snippets.markdown },
          { id: 'html', label: 'HTML', text: snippets.html },
          { id: 'themed', label: t('fleet.badge.html_themed'), text: snippets.htmlThemed },
          { id: 'rst', label: 'reStructuredText', text: snippets.rst },
        ]
      : [],
  );

  async function copy(text: string): Promise<void> {
    const ok = await copyText(text);
    toasts.push(ok ? t('fleet.copied') : t('fleet.copy_failed'), ok ? 'ok' : 'err');
  }
</script>

<div class="badge">
  <p class="hint">{t('fleet.badge.lead')}</p>
  <Segmented label={t('fleet.badge.kind')} value={kind} options={kinds} onchange={(v) => (kind = v as Kind)} />
  {#if kind === 'repo'}
    <Field label={t('fleet.badge.repo')} hint={t('fleet.badge.repo_hint')} error={invalid ? t('fleet.badge.invalid') : undefined}>
      {#snippet children({ id, describedby, invalid: bad })}
        <Input {id} aria-describedby={describedby} invalid={bad} autocomplete="off" spellcheck="false" placeholder="owner/repo" bind:value={repo} />
      {/snippet}
    </Field>
  {:else if kind === 'recipe'}
    <Field label={t('fleet.badge.recipe_url')} hint={t('fleet.badge.recipe_url_hint')} error={invalid ? t('fleet.badge.invalid') : undefined}>
      {#snippet children({ id, describedby, invalid: bad })}
        <Input {id} aria-describedby={describedby} invalid={bad} autocomplete="off" spellcheck="false" bind:value={recipeUrl} />
      {/snippet}
    </Field>
  {:else}
    <Field label={t('demo.chip')}>
      {#snippet children({ id })}
        <Select {id} bind:value={chip} options={DEMO_CHIP_NAMES.map((n) => ({ value: n, label: n }))} />
      {/snippet}
    </Field>
  {/if}
  <Segmented
    label={t('fleet.badge.lang')}
    value={lang}
    options={[
      { value: 'es', label: 'Español' },
      { value: 'en', label: 'English' },
    ]}
    onchange={(v) => (lang = v as 'es' | 'en')}
  />

  <div class="previews" aria-label={t('fleet.badge.preview')}>
    {#each previews as p (p.theme)}
      <span class="pv {p.theme}"><img src={p.src} alt={t(`fleet.badge.preview_${p.theme}`)} height="20" /></span>
    {/each}
  </div>

  {#if snippets}
    <div class="outputs">
      {#each outputs as o (o.id)}
        <div class="out">
          <div class="out-head">
            <span class="label">{o.label}</span>
            <Button size="sm" icon="copy" onclick={() => void copy(o.text)}>{t('fleet.copy')}</Button>
          </div>
          <pre class="code mono">{o.text}</pre>
        </div>
      {/each}
    </div>
  {/if}
</div>

<style>
  .badge {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
  }
  .hint {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .previews {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-3);
  }
  .pv {
    display: inline-flex;
    padding: var(--s-3);
    border: 1px solid var(--border);
    border-radius: var(--r-1);
  }
  .pv.dark {
    background: #0d1117;
  }
  .pv.light {
    background: #ffffff;
  }
  .outputs {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
  }
  .out-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--s-3);
    margin-bottom: var(--s-1);
  }
  .code {
    margin: 0;
    padding: var(--s-2) var(--s-3);
    border: 1px solid var(--border);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
    font-size: var(--fs-sm);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
</style>

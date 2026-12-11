<script lang="ts">
  /** Create a recipe, then share it: link + copy, QR (SVG / PNG), file download and the README badge. */
  import Button from '../../design/Button.svelte';
  import Field from '../../design/Field.svelte';
  import Input from '../../design/Input.svelte';
  import { toasts } from '../../design/toast.svelte';
  import { downloadBlob, downloadText } from '../../lib/download';
  import { buildRecipeUrlLink, encodeRecipeLink, normalizeBase, qrToPngBlob, qrToSvg, serializeRecipe, type Recipe } from '../../lib/fleet';
  import { proposeRecipe } from '../../state/fleet.svelte';
  import { t } from '../../state/i18n.svelte';
  import BadgeGenerator from './BadgeGenerator.svelte';
  import RecipeEditor from './RecipeEditor.svelte';
  import { copyText, svgDataUri } from './svg';

  interface Props {
    initial?: Recipe | undefined;
  }
  let { initial }: Props = $props();

  // svelte-ignore state_referenced_locally
  let recipe = $state<Recipe | undefined>(initial);
  let base = $state(typeof location === 'undefined' ? '' : `${location.origin}${location.pathname}`);
  let hostedUrl = $state('');
  let showBadge = $state(false);
  let usedNote = $state(false);

  const normalizedBase = $derived(normalizeBase(base));
  const encoded = $derived(recipe ? encodeRecipeLink(recipe, normalizedBase ? { base: normalizedBase } : {}) : undefined);
  const link = $derived(encoded?.ok ? encoded.link : undefined);
  const qr = $derived.by(() => {
    if (!link) return undefined;
    try {
      return svgDataUri(qrToSvg(link, { title: t('fleet.share.qr_title'), description: link, idPrefix: 'share-qr' }));
    } catch {
      return undefined;
    }
  });
  const urlLink = $derived(hostedUrl.trim() ? buildRecipeUrlLink(hostedUrl.trim(), normalizedBase) : undefined);
  const fileName = $derived(`${(recipe?.name ?? 'recipe').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'recipe'}.flashnode.json`);

  async function copy(text: string): Promise<void> {
    const ok = await copyText(text);
    toasts.push(ok ? t('fleet.copied') : t('fleet.copy_failed'), ok ? 'ok' : 'err');
  }

  async function downloadPng(): Promise<void> {
    if (!link) return;
    try {
      downloadBlob(await qrToPngBlob(link, { sizePx: 768 }), 'flashnode-receta-qr.png');
    } catch {
      toasts.push(t('fleet.share.png_failed'), 'err');
    }
  }

  async function useHere(): Promise<void> {
    if (recipe && (await proposeRecipe(recipe, 'editor'))) usedNote = true;
  }
</script>

<div class="share">
  <RecipeEditor {initial} onrecipe={(r) => (recipe = r)} />

  <section class="out" aria-labelledby="share-out-title">
    <h4 id="share-out-title">{t('fleet.share.output')}</h4>
    {#if !recipe}
      <p class="hint">{t('fleet.share.need_valid')}</p>
    {:else}
      <div class="row">
        <Button icon="download" onclick={() => downloadText(serializeRecipe(recipe!), fileName, 'application/json')}>{t('fleet.share.download_file')}</Button>
        <Button variant="primary" icon="check" onclick={() => void useHere()}>{t('fleet.share.use_here')}</Button>
      </div>
      {#if usedNote}<p class="hint" role="status">{t('fleet.share.used_note')}</p>{/if}

      <Field label={t('fleet.share.base')} hint={t('fleet.share.base_hint')}>
        {#snippet children({ id })}
          <Input {id} autocomplete="off" spellcheck="false" bind:value={base} />
        {/snippet}
      </Field>

      {#if encoded?.ok}
        <Field label={t('fleet.share.link')} hint={t('fleet.share.link_hint', { n: encoded.length })}>
          {#snippet children({ id, describedby })}
            <div class="linkrow">
              <Input {id} mono readonly aria-describedby={describedby} value={encoded.link} onfocus={(e) => (e.currentTarget as HTMLInputElement).select()} />
              <Button icon="copy" onclick={() => void copy(encoded.link)}>{t('fleet.copy')}</Button>
            </div>
          {/snippet}
        </Field>
        {#if qr}
          <div class="qr">
            <img class="qr-img" src={qr} alt={t('fleet.share.qr_alt')} width="220" height="220" />
            <div class="qr-actions">
              <p class="hint">{t('fleet.share.qr_hint')}</p>
              <Button size="sm" icon="download" onclick={() => void downloadPng()}>{t('fleet.share.qr_png')}</Button>
              <Button size="sm" icon="download" onclick={() => downloadText(qrToSvg(encoded.link, { title: t('fleet.share.qr_title') }), 'flashnode-receta-qr.svg', 'image/svg+xml')}>{t('fleet.share.qr_svg')}</Button>
            </div>
          </div>
        {/if}
      {:else if encoded}
        <div class="toolong" role="alert">
          <p><strong>{t('fleet.share.too_long_title')}</strong></p>
          <p>{t('fleet.share.too_long_body', { n: encoded.length, max: encoded.max })}</p>
          <Field label={t('fleet.share.hosted')} hint={t('fleet.share.hosted_hint')}>
            {#snippet children({ id, describedby })}
              <Input {id} aria-describedby={describedby} autocomplete="off" spellcheck="false" bind:value={hostedUrl} />
            {/snippet}
          </Field>
          {#if urlLink}
            <div class="linkrow">
              <Input mono readonly aria-label={t('fleet.share.link')} value={urlLink} onfocus={(e) => (e.currentTarget as HTMLInputElement).select()} />
              <Button icon="copy" onclick={() => void copy(urlLink)}>{t('fleet.copy')}</Button>
            </div>
          {:else if hostedUrl.trim()}
            <p class="fielderr" role="alert">{t('fleet.share.hosted_invalid')}</p>
          {/if}
        </div>
      {/if}
    {/if}
  </section>

  <section class="out" aria-labelledby="share-badge-title">
    <h4 id="share-badge-title">{t('fleet.badge.title')}</h4>
    <div>
      <Button size="sm" icon="shield" aria-expanded={showBadge} onclick={() => (showBadge = !showBadge)}>{showBadge ? t('fleet.badge.hide') : t('fleet.badge.show')}</Button>
    </div>
    {#if showBadge}<BadgeGenerator base={base} />{/if}
  </section>
</div>

<style>
  .share {
    display: flex;
    flex-direction: column;
    gap: var(--s-5);
  }
  .out {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
    padding-top: var(--s-4);
    border-top: 1px solid var(--border);
  }
  h4 {
    font-size: var(--fs-base);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-3);
  }
  .linkrow {
    display: flex;
    gap: var(--s-2);
    align-items: stretch;
  }
  .qr {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-4);
    align-items: flex-start;
  }
  .qr-img {
    flex: none;
    max-width: 100%;
    height: auto;
    padding: var(--s-2);
    background: #fff;
    border: 1px solid var(--border);
    border-radius: var(--r-1);
  }
  .qr-actions {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--s-2);
    max-width: 280px;
  }
  .toolong {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
    padding: var(--s-3);
    border: 1px solid var(--warn);
    border-radius: var(--r-1);
    font-size: var(--fs-sm);
  }
  .hint {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .fielderr {
    color: var(--err);
    font-size: var(--fs-sm);
  }
</style>

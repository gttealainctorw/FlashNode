<script lang="ts">
  /** Ways to bring a recipe in: choose a file, drop it, or paste its JSON / a FlashNode link. Nothing runs from here. */
  import Button from '../../design/Button.svelte';
  import { MAX_RECIPE_BYTES, parseIncomingLink } from '../../lib/fleet';
  import { fleet, proposeFailure, proposeRecipe, proposeRecipeText, proposeRecipeUrl } from '../../state/fleet.svelte';
  import { t } from '../../state/i18n.svelte';

  interface Props {
    /** Called after a recipe was proposed (so a parent can close helpers). */
    onproposed?: () => void;
  }
  let { onproposed }: Props = $props();

  const uid = $props.id();
  let over = $state(false);
  let pasted = $state('');
  let busy = $state(false);

  async function fromFile(file: File | undefined): Promise<void> {
    if (!file) return;
    if (file.size > MAX_RECIPE_BYTES) {
      proposeFailure({ kind: 'issues', issues: [{ path: '', code: 'too_large' }] });
      return;
    }
    busy = true;
    try {
      if (await proposeRecipeText(await file.text(), 'file')) onproposed?.();
    } finally {
      busy = false;
    }
  }

  function pick(event: Event): void {
    const input = event.currentTarget as HTMLInputElement;
    void fromFile(input.files?.[0]);
    input.value = '';
  }

  function drop(event: DragEvent): void {
    event.preventDefault();
    over = false;
    void fromFile(event.dataTransfer?.files[0]);
  }

  async function fromPaste(): Promise<void> {
    const text = pasted.trim();
    if (!text) return;
    busy = true;
    try {
      let ok = false;
      if (text.startsWith('{')) ok = await proposeRecipeText(text, 'paste');
      else {
        const link = parseIncomingLink(text);
        if (link.kind === 'recipe-inline') {
          if (link.result.ok) ok = await proposeRecipe(link.result.recipe, 'link');
          else if ('payloadError' in link.result) proposeFailure({ kind: 'payload', reason: link.result.payloadError });
          else proposeFailure({ kind: 'issues', issues: link.result.issues });
        } else if (link.kind === 'recipe-url') ok = await proposeRecipeUrl(link.url);
        else proposeFailure({ kind: 'payload', reason: 'not_recipe' });
      }
      if (ok) {
        pasted = '';
        onproposed?.();
      }
    } finally {
      busy = false;
    }
  }
</script>

<div class="loader">
  <div
    class="drop"
    class:over
    role="group"
    aria-label={t('fleet.load.drop_label')}
    ondragover={(e) => {
      e.preventDefault();
      over = true;
    }}
    ondragleave={() => (over = false)}
    ondrop={drop}
  >
    <p>{t('fleet.load.drop')}</p>
    <label class="pick" for="{uid}-file">
      <input id="{uid}-file" class="sr-only-input" type="file" accept=".json,application/json" onchange={pick} />
      <span class="btn-like">{t('fleet.load.choose')}</span>
    </label>
  </div>

  <div class="paste">
    <label class="label" for="{uid}-paste">{t('fleet.load.paste_label')}</label>
    <textarea id="{uid}-paste" class="area mono" rows="3" spellcheck="false" autocomplete="off" placeholder={t('fleet.load.paste_placeholder')} bind:value={pasted}></textarea>
    <div class="row">
      <Button icon="check" disabled={pasted.trim() === '' || busy || fleet.loading} loading={busy || fleet.loading} onclick={() => void fromPaste()}>{t('fleet.load.use_pasted')}</Button>
    </div>
  </div>
</div>

<style>
  .loader {
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
  }
  .drop {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--s-3);
    padding: var(--s-4);
    border: 1px dashed var(--border-strong);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .drop.over {
    border-color: var(--accent);
    color: var(--text);
  }
  .pick {
    position: relative;
    display: inline-flex;
  }
  .sr-only-input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    opacity: 0;
    cursor: pointer;
  }
  .btn-like {
    display: inline-flex;
    align-items: center;
    min-height: 36px;
    padding: 0 var(--s-4);
    border: 1px solid var(--control-border);
    border-radius: var(--r-1);
    background: var(--surface-2);
    color: var(--text);
    font-size: var(--fs-sm);
    font-weight: 500;
  }
  .pick:focus-within .btn-like {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .paste {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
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
  .row {
    display: flex;
    gap: var(--s-3);
  }
</style>

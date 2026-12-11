<script lang="ts">
  /** Renders the pending confirm / prompt of `dialogs` in one modal. */
  import Button from '../../design/Button.svelte';
  import Dialog from '../../design/Dialog.svelte';
  import Field from '../../design/Field.svelte';
  import Input from '../../design/Input.svelte';
  import { t } from '../../state/i18n.svelte';
  import { dialogs } from './dialogs.svelte';

  const request = $derived(dialogs.pending);
  let open = $state(false);
  let value = $state('');
  let touched = $state(false);

  $effect(() => {
    const r = request;
    open = r !== undefined;
    if (r?.kind === 'prompt') {
      value = r.initial;
      touched = false;
    }
  });

  const error = $derived(request?.kind === 'prompt' && touched ? request.validate?.(value.trim()) : undefined);
  const invalidNow = $derived(request?.kind === 'prompt' ? (request.validate?.(value.trim()) ?? '') !== '' || value.trim() === '' : false);

  function submit(): void {
    if (!request) return;
    if (request.kind === 'prompt') {
      touched = true;
      if (invalidNow) return;
      dialogs.settle(value.trim());
    } else {
      dialogs.settle(true);
    }
  }
</script>

<Dialog bind:open title={request?.title ?? ''} closeLabel={t('mpy.common.close')} size="sm" onclose={() => dialogs.settle(request?.kind === 'confirm' ? false : undefined)}>
  {#if request?.kind === 'confirm'}
    <p class="body">{request.body}</p>
    {#if request.items && request.items.length > 0}
      <ul class="items mono">
        {#each request.items.slice(0, 8) as item (item)}<li>{item}</li>{/each}
        {#if request.items.length > 8}<li class="more">{t('mpy.common.and_more', { n: request.items.length - 8 })}</li>{/if}
      </ul>
    {/if}
  {:else if request?.kind === 'prompt'}
    <form
      onsubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {#if request.body}<p class="body">{request.body}</p>{/if}
      <Field label={request.label} error={error ?? ''}>
        {#snippet children({ id, describedby, invalid })}
          <Input {id} mono bind:value aria-describedby={describedby} aria-invalid={invalid || undefined} autocomplete="off" spellcheck={false} oninput={() => (touched = true)} />
        {/snippet}
      </Field>
    </form>
  {/if}
  {#snippet footer()}
    <Button variant="ghost" onclick={() => dialogs.settle(request?.kind === 'confirm' ? false : undefined)}>{t('mpy.common.cancel')}</Button>
    <Button variant={request?.kind === 'confirm' && request.danger ? 'danger' : 'primary'} onclick={submit}>{request?.confirmLabel ?? ''}</Button>
  {/snippet}
</Dialog>

<style>
  .body {
    color: var(--text);
  }
  .items {
    margin-top: var(--s-3);
    padding: var(--s-2) var(--s-3);
    border: 1px solid var(--border-strong);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
    font-size: var(--fs-sm);
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
    overflow-wrap: anywhere;
  }
  .more {
    color: var(--text-2);
  }
  form {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
  }
</style>

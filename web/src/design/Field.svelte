<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    label: string;
    hint?: string;
    error?: string;
    /** Forces the id (default: generated). */
    id?: string;
    children: Snippet<[{ id: string; describedby: string | undefined; invalid: boolean }]>;
  }

  const uid = $props.id();
  let { label, hint, error, id = `f-${uid}`, children }: Props = $props();
  const hintId = $derived(`${id}-hint`);
  const errId = $derived(`${id}-err`);
  const describedby = $derived([hint ? hintId : '', error ? errId : ''].filter(Boolean).join(' ') || undefined);
</script>

<div class="field">
  <label class="label" for={id}>{label}</label>
  {@render children({ id, describedby, invalid: !!error })}
  {#if error}<p class="msg err" id={errId} role="alert">{error}</p>{/if}
  {#if hint}<p class="msg" id={hintId}>{hint}</p>{/if}
</div>

<style>
  .field {
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
    min-width: 0;
  }
  .msg {
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  .msg.err {
    color: var(--err);
  }
</style>

<script lang="ts">
  import type { Snippet } from 'svelte';
  import Button from './Button.svelte';

  interface Props {
    open: boolean;
    title: string;
    /** Text for the close button (also its accessible name). */
    closeLabel: string;
    onclose?: () => void;
    size?: 'sm' | 'md' | 'lg';
    children: Snippet;
    footer?: Snippet;
  }

  const uid = $props.id();
  let { open = $bindable(), title, closeLabel, onclose, size = 'md', children, footer }: Props = $props();
  let dialog: HTMLDialogElement | undefined = $state();

  // The native <dialog> gives a real modal: focus is trapped inside, the page behind is inert, Esc closes it
  // and focus returns to the opener.
  $effect(() => {
    if (!dialog) return;
    if (open && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    } else if (!open && dialog.open) {
      dialog.close();
    }
  });

  function handleClose(): void {
    if (open) {
      open = false;
      onclose?.();
    }
  }

  function onclick(event: MouseEvent): void {
    // a click on the backdrop lands on the <dialog> element itself
    if (event.target === dialog) dialog?.close();
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={dialog} class="dlg {size}" aria-labelledby="dlg-{uid}-t" onclose={handleClose} {onclick}>
  <div class="box">
    <header class="head">
      <h2 id="dlg-{uid}-t">{title}</h2>
      <Button variant="ghost" size="sm" icon="x" aria-label={closeLabel} title={closeLabel} onclick={() => dialog?.close()} />
    </header>
    <div class="body">{@render children()}</div>
    {#if footer}<footer class="foot">{@render footer()}</footer>{/if}
  </div>
</dialog>

<style>
  .dlg {
    padding: 0;
    border: 1px solid var(--border-strong);
    border-radius: var(--r-2);
    background: var(--surface-1);
    color: var(--text);
    box-shadow: var(--shadow-2);
    width: min(calc(100vw - var(--s-6)), 520px);
    max-height: calc(100dvh - var(--s-8));
    overflow: hidden;
  }
  .dlg.sm {
    width: min(calc(100vw - var(--s-6)), 400px);
  }
  .dlg.lg {
    width: min(calc(100vw - var(--s-6)), 760px);
  }
  .dlg::backdrop {
    background: var(--scrim);
  }
  .dlg[open] {
    display: flex;
  }
  .box {
    display: flex;
    flex-direction: column;
    width: 100%;
    min-height: 0;
    max-height: calc(100dvh - var(--s-8));
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--s-3);
    padding: var(--s-2) var(--s-3) var(--s-2) var(--s-5);
    border-bottom: 1px solid var(--border);
    background: linear-gradient(var(--surface-2), var(--surface-1));
  }
  h2 {
    font-size: var(--fs-base);
  }
  .body {
    padding: var(--s-5);
    overflow-y: auto;
    min-height: 0;
  }
  .foot {
    display: flex;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: var(--s-2);
    padding: var(--s-3) var(--s-5);
    border-top: 1px solid var(--border);
    background: var(--surface-2);
  }
</style>

<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements';

  interface Props extends HTMLInputAttributes {
    value?: string | number | null;
    mono?: boolean;
    invalid?: boolean;
  }

  let { value = $bindable(''), mono = false, invalid = false, class: klass = '', ...rest }: Props = $props();
</script>

<input class="input {klass}" class:mono class:invalid aria-invalid={invalid || undefined} bind:value {...rest} />

<style>
  .input {
    width: 100%;
    min-height: 36px;
    padding: 0 var(--s-3);
    border: 1px solid var(--control-border);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
    box-shadow: var(--shadow-inset);
    color: var(--text);
    font-size: var(--fs-sm);
  }
  .input.mono {
    font-family: var(--font-mono);
    font-variant-numeric: tabular-nums;
  }
  .input::placeholder {
    color: var(--text-2);
    opacity: 0.8;
  }
  .input:hover:not(:disabled) {
    border-color: var(--text-2);
  }
  .input:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .invalid {
    border-color: var(--err);
  }
</style>

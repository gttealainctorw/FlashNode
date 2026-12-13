<script lang="ts">
  /** "Verified" as a gold seal (ENIG pad colour) with the fingerprint that was checked, instead of green text. */
  interface Props {
    label: string;
    /** Full SHA-256; shown shortened, full in the tooltip. */
    hash?: string;
    size?: 'sm' | 'md';
  }
  let { label, hash, size = 'md' }: Props = $props();
  const short = $derived(hash && hash.length > 12 ? `${hash.slice(0, 4)}…${hash.slice(-4)}` : hash);
</script>

<span class="seal {size}" title={hash}>
  <svg viewBox="0 0 14 14" aria-hidden="true" focusable="false">
    <circle cx="7" cy="7" r="6.2" fill="none" stroke="currentColor" stroke-width="1" />
    <path d="M4.2 7.2l1.9 1.9 3.8-4" fill="none" stroke="currentColor" stroke-width="1.3" />
  </svg>
  <span>{label}</span>
  {#if short}<span class="h">{short}</span>{/if}
</span>

<style>
  .seal {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    color: var(--ok);
    font-size: var(--fs-sm);
    white-space: nowrap;
  }
  .seal.sm {
    font-size: 12px;
    gap: 5px;
  }
  svg {
    flex: none;
    width: 1.05em;
    height: 1.05em;
  }
  .h {
    font: 400 11.5px/1 var(--font-mono);
    color: var(--text-2);
  }
</style>

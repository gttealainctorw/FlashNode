<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    /** 0..1; ignored when `indeterminate`. */
    fraction: number;
    label: string;
    indeterminate?: boolean;
    tone?: 'accent' | 'ok' | 'err';
    /** Readouts under the bar (bytes, speed, ETA) as `DataRow`s. */
    children?: Snippet;
  }

  let { fraction, label, indeterminate = false, tone = 'accent', children }: Props = $props();
  const pct = $derived(Math.round(Math.min(1, Math.max(0, fraction)) * 100));
</script>

<div class="prog">
  <div class="line">
    <span class="label">{label}</span>
    {#if !indeterminate}<span class="pct mono tnum">{pct}%</span>{/if}
  </div>
  <div
    class="bar {tone}"
    class:indeterminate
    role="progressbar"
    aria-label={label}
    aria-valuemin="0"
    aria-valuemax="100"
    aria-valuenow={indeterminate ? undefined : pct}
  >
    <div class="fill" style:width={indeterminate ? undefined : `${pct}%`}></div>
  </div>
  {#if children}<div class="readouts">{@render children()}</div>{/if}
</div>

<style>
  .prog {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
  }
  .line {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: var(--s-3);
  }
  .pct {
    font-size: var(--fs-sm);
    color: var(--text);
  }
  .bar {
    position: relative;
    height: 10px;
    border: 1px solid var(--control-border);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
    box-shadow: var(--shadow-inset);
    overflow: hidden;
  }
  .fill {
    height: 100%;
    background: var(--accent);
    box-shadow: 0 0 12px color-mix(in srgb, var(--accent) 55%, transparent);
    transition: width 120ms linear;
  }
  .ok .fill {
    background: var(--ok);
    box-shadow: none;
  }
  .err .fill {
    background: var(--err);
    box-shadow: none;
  }
  .indeterminate .fill {
    width: 35%;
    animation: slide 1.2s var(--ease) infinite;
  }
  @keyframes slide {
    from {
      transform: translateX(-100%);
    }
    to {
      transform: translateX(300%);
    }
  }
  .readouts {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2) var(--s-6);
  }
</style>

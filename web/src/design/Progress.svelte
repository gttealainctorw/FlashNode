<script lang="ts">
  import type { Snippet } from 'svelte';
  import DotText from './DotText.svelte';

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
    {#if !indeterminate}<span class="pct" aria-hidden="true"><DotText text="{pct}%" size={15} tone={tone === 'accent' ? 'text' : tone} /></span>{/if}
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
    font-size: var(--fs-lg);
    line-height: 1;
    color: var(--text);
  }
  /* A level meter: the fill is cut into segments by a mask, so it reads like an LED bar. */
  .bar {
    position: relative;
    height: 12px;
    background: repeating-linear-gradient(90deg, var(--border) 0 6px, transparent 6px 9px);
    overflow: hidden;
  }
  .fill {
    height: 100%;
    background: var(--accent);
    -webkit-mask: repeating-linear-gradient(90deg, #000 0 6px, transparent 6px 9px);
    mask: repeating-linear-gradient(90deg, #000 0 6px, transparent 6px 9px);
    filter: drop-shadow(0 0 4px color-mix(in srgb, var(--accent) 50%, transparent));
    transition: width 120ms linear;
  }
  .ok .fill {
    background: var(--ok);
    filter: none;
  }
  .err .fill {
    background: var(--err);
    filter: none;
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

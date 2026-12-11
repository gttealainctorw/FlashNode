<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Tone } from './types';

  let { tone = 'neutral', children }: { tone?: Tone; children: Snippet } = $props();
</script>

<span class="badge {tone}">{@render children()}</span>

<style>
  .badge {
    display: inline-flex;
    align-items: center;
    gap: var(--s-1);
    padding: 1px var(--s-2);
    border: 1px solid var(--border-strong);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
    color: var(--text-2);
    font-size: var(--fs-label);
    font-weight: 500;
    letter-spacing: var(--tracking-label);
    text-transform: uppercase;
    line-height: 16px;
    white-space: nowrap;
  }
  .ok {
    color: var(--ok);
    border-color: color-mix(in srgb, var(--ok) 50%, transparent);
  }
  .err {
    color: var(--err);
    border-color: color-mix(in srgb, var(--err) 50%, transparent);
  }
  .info {
    color: var(--info);
    border-color: color-mix(in srgb, var(--info) 50%, transparent);
  }
  .warn {
    color: var(--warn);
    border-color: color-mix(in srgb, var(--warn) 50%, transparent);
  }
  .accent {
    color: var(--accent-text);
    border-color: color-mix(in srgb, var(--accent) 55%, transparent);
  }
</style>

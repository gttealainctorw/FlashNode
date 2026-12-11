<script lang="ts">
  interface Props {
    state: 'off' | 'ok' | 'busy' | 'err' | 'info';
    /** Text for screen readers (the LED itself is decorative). */
    label?: string;
    size?: number;
  }
  let { state, label, size = 10 }: Props = $props();
</script>

<span class="led {state}" style:width="{size}px" style:height="{size}px" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : 'true'}></span>

<style>
  .led {
    display: inline-block;
    flex: none;
    border-radius: 50%;
    background: radial-gradient(circle at 35% 30%, color-mix(in srgb, var(--c) 40%, #fff) 0%, var(--c) 55%, color-mix(in srgb, var(--c) 70%, #000) 100%);
    box-shadow:
      inset 0 0 0 1px rgb(0 0 0 / 0.35),
      0 0 0 1px var(--border-strong);
    --c: var(--border-strong);
  }
  .ok {
    --c: var(--ok);
    box-shadow:
      inset 0 0 0 1px rgb(0 0 0 / 0.25),
      0 0 8px color-mix(in srgb, var(--ok) 70%, transparent);
  }
  .err {
    --c: var(--err);
    box-shadow:
      inset 0 0 0 1px rgb(0 0 0 / 0.25),
      0 0 8px color-mix(in srgb, var(--err) 70%, transparent);
  }
  .info {
    --c: var(--info);
  }
  .busy {
    --c: var(--accent);
    animation: blink 0.9s steps(2, jump-none) infinite;
    box-shadow:
      inset 0 0 0 1px rgb(0 0 0 / 0.25),
      0 0 8px color-mix(in srgb, var(--accent) 70%, transparent);
  }
  @keyframes blink {
    50% {
      opacity: 0.35;
    }
  }
</style>

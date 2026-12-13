<script lang="ts">
  /**
   * Wrapper around the lazy 3D stage (`three/stage.ts`). It loads Three.js after the first paint, maps the
   * session state to `setState` / `setCallouts`, follows the theme and `prefers-reduced-motion`, and falls back
   * to the isometric SVG board when WebGL is unavailable or the module fails to load. Decorative: `aria-hidden`;
   * the same information is shown as text in the board facts.
   */
  import { onMount } from 'svelte';
  import BoardIllustration from '../design/BoardIllustration.svelte';
  import type { BoardStage as Stage, FormFactor, StageCallout, StagePhase } from '../three/stage';
  import { theme } from '../state/theme.svelte';

  interface Props {
    phase?: StagePhase;
    chip?: string | undefined;
    formFactor?: FormFactor | undefined;
    progress?: number | undefined;
    flashSizeMB?: number | undefined;
    psramMB?: number | undefined;
    callouts?: StageCallout[];
  }

  let { phase = 'idle', chip, formFactor, progress, flashSizeMB, psramMB, callouts = [] }: Props = $props();

  let host: HTMLDivElement | undefined = $state();
  let canvas: HTMLCanvasElement | undefined = $state();
  let overlay: HTMLDivElement | undefined = $state();
  let stage: Stage | undefined = $state();
  let fallback = $state(false);

  const reducedMotion = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /** Cheap check on a throw-away canvas, so Three.js is not even downloaded when there is no WebGL. */
  function webglProbe(): boolean {
    try {
      const probe = document.createElement('canvas');
      return !!(probe.getContext('webgl2') || probe.getContext('webgl'));
    } catch {
      return false;
    }
  }

  onMount(() => {
    let disposed = false;
    let observer: ResizeObserver | undefined;
    // First paint first: the page works without the 3D module.
    const start = (): void => {
      void (async () => {
        try {
          if (!webglProbe()) throw new Error('no webgl');
          const mod = await import('../three/stage');
          if (disposed || !canvas || !overlay) return;
          if (!mod.isWebGLAvailable()) throw new Error('no webgl');
          stage = mod.createBoardStage(canvas, overlay, { reducedMotion, theme: theme.current });
          if (host && typeof ResizeObserver !== 'undefined') {
            observer = new ResizeObserver(() => stage?.resize());
            observer.observe(host);
          }
        } catch {
          if (!disposed) fallback = true;
        }
      })();
    };
    const idle = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    const handle = idle ? idle(start, { timeout: 600 }) : window.setTimeout(start, 50);
    return () => {
      disposed = true;
      observer?.disconnect();
      if (!idle) clearTimeout(handle);
      stage?.dispose();
      stage = undefined;
    };
  });

  $effect(() => {
    stage?.setState({
      phase,
      ...(chip ? { chip } : {}),
      ...(formFactor ? { formFactor } : {}),
      progress: progress ?? 0,
      ...(flashSizeMB !== undefined ? { flashSizeMB } : {}),
      ...(psramMB !== undefined ? { psramMB } : {}),
    });
  });
  $effect(() => {
    stage?.setCallouts(callouts);
  });
  $effect(() => {
    stage?.setTheme(theme.current);
  });
</script>

<div class="stage" bind:this={host} aria-hidden="true">
  {#if fallback}
    <div class="fallback">
      <BoardIllustration {chip} {...formFactor ? { formFactor } : {}} {phase} progress={progress ?? 0} />
      {#if callouts.length > 0}
        <ul class="tags">
          {#each callouts as c (c.id)}
            <li class="tag {c.tone ?? 'info'}">{c.text}</li>
          {/each}
        </ul>
      {/if}
    </div>
  {:else}
    <canvas bind:this={canvas} class="canvas"></canvas>
    <div bind:this={overlay} class="overlay"></div>
    {#if !stage}
      <div class="placeholder"><BoardIllustration {chip} {...formFactor ? { formFactor } : {}} {phase} progress={progress ?? 0} /></div>
    {/if}
  {/if}
</div>

<style>
  .stage {
    position: relative;
    width: 100%;
    height: 100%;
    min-height: 0;
    overflow: hidden;
    background: var(--stage-bg);
    /* The 3D engine and its callouts read these. */
    --fn-accent: var(--accent);
    --fn-ok: var(--ok);
    --fn-err: var(--err);
    --fn-info: var(--info);
    --fn-warn: var(--warn);
    --fn-text: var(--text);
    --fn-surface-2: var(--surface-2);
    --fn-border: var(--border-strong);
    --fn-font-mono: var(--font-mono);
  }
  .canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    display: block;
  }
  .overlay {
    position: absolute;
    inset: 0;
    pointer-events: none;
    overflow: hidden;
  }
  .placeholder,
  .fallback {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: var(--s-4);
  }
  .placeholder {
    opacity: 0.55;
  }
  .tags {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: var(--s-2);
    margin-top: var(--s-2);
  }
  .tag {
    padding: 2px var(--s-2);
    border: 1px solid var(--border-strong);
    border-radius: var(--r-1);
    background: var(--surface-1);
    font-family: var(--font-mono);
    font-size: var(--fs-label);
    color: var(--text);
  }
  .tag.ok {
    border-color: var(--ok);
  }
  .tag.err {
    border-color: var(--err);
  }
  .tag.warn {
    border-color: var(--warn);
  }
</style>

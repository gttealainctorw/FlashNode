<script lang="ts">
  /** Dev-only page used by ai-demo.html. Not imported by the app. */
  import type { Component } from 'svelte';
  import type { Detection, RepoSnapshot } from '../../lib/contracts';
  import ExplainSerial from './ExplainSerial.svelte';
  import ProjectAssistant from './ProjectAssistant.svelte';

  interface Props {
    view: string;
    flow: string;
    snapshot: RepoSnapshot;
    detection: Detection;
    trace: string;
    serial: string;
    settings: Component;
  }
  let { view, snapshot, detection, trace, serial, settings: Settings }: Props = $props();
  let applied = $state<string[]>([]);
</script>

<main class="demo">
  {#if view === 'settings' || view === 'all'}<div class="box"><Settings /></div>{/if}
  {#if view === 'serial' || view === 'all'}<ExplainSerial log={serial} chip="ESP32" />{/if}
  {#if view === 'assistant' || view === 'all'}
    <ProjectAssistant {snapshot} {detection} chip="ESP32" traceback={trace} onApplyEdits={(f) => (applied = [...applied, ...f.map((x) => x.path)])} onConfigFields={(f) => (applied = [...applied, ...f.map((x) => 'field:' + x.key)])} />
    <p class="log mono" data-testid="applied">applied: {applied.join(', ')}</p>
  {/if}
</main>

<style>
  .demo {
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
    max-width: 880px;
    margin: 0 auto;
    padding: var(--s-4);
  }
  .box {
    padding: var(--s-4);
    border: 1px solid var(--border);
    border-radius: var(--r-2);
    background: var(--surface-1);
  }
  .log {
    font-size: 12px;
    color: var(--text-2);
  }
</style>

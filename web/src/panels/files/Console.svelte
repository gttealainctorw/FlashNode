<script lang="ts">
  /** Run console: streaming output (role=log), Stop, soft reset and a one-line REPL input. */
  import Button from '../../design/Button.svelte';
  import Card from '../../design/Card.svelte';
  import Icon from '../../design/Icon.svelte';
  import Input from '../../design/Input.svelte';
  import StatusLed from '../../design/StatusLed.svelte';
  import { t } from '../../state/i18n.svelte';
  import type { RunnerModel } from './runnerModel.svelte';

  let { runner, filesBusy }: { runner: RunnerModel; filesBusy: boolean } = $props();

  let screen: HTMLPreElement | undefined = $state();
  let code = $state('');
  let stick = true;

  $effect(() => {
    void runner.chunks;
    const el = screen;
    if (el && stick) queueMicrotask(() => (el.scrollTop = el.scrollHeight));
  });

  function onscroll(): void {
    if (!screen) return;
    stick = screen.scrollHeight - screen.scrollTop - screen.clientHeight < 24;
  }

  async function submit(): Promise<void> {
    const text = code;
    if (text.trim() === '' || runner.busy || filesBusy) return;
    code = '';
    await runner.runSnippet(text);
  }
</script>

<Card eyebrow={t('mpy.run.eyebrow')} title={t('mpy.run.title')}>
  {#snippet actions()}
    {#if runner.running}
      <Button size="sm" variant="danger" icon="stop" loading={runner.stopping} onclick={() => void runner.stop()}>{t('mpy.run.stop')}</Button>
    {/if}
    <Button size="sm" icon="reset" disabled={runner.busy || filesBusy} onclick={() => void runner.softReset()}>{t('mpy.run.soft_reset')}</Button>
    <Button size="sm" variant="ghost" icon="trash" disabled={runner.chunks.length === 0} onclick={() => runner.clear()}>{t('mpy.run.clear')}</Button>
  {/snippet}

  <p class="state" role="status">
    <StatusLed state={runner.running ? 'busy' : 'off'} label={runner.running ? t('mpy.run.running') : t('mpy.run.idle')} />
    {#if runner.running}
      <span>{runner.running === '<code>' ? t('mpy.run.running_code') : t('mpy.run.running_named', { name: runner.running })}</span>
    {:else}
      <span class="muted">{t('mpy.run.idle')}</span>
    {/if}
  </p>

  {#if runner.problem}
    <p class="err" role="alert"><Icon name="alert" size={16} /> {t(runner.problem.key, runner.problem.params)}</p>
  {/if}

  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <pre class="screen mono" bind:this={screen} tabindex="0" role="log" aria-label={t('mpy.run.log_label')} {onscroll}>{#each runner.chunks as c (c.id)}<span class={c.kind}>{c.text}</span>{/each}{#if runner.chunks.length === 0}<span class="info">{t('mpy.run.empty')}</span>{/if}</pre>

  <form
    class="input"
    onsubmit={(e) => {
      e.preventDefault();
      void submit();
    }}
  >
    <label class="label" for="mpy-snippet">{t('mpy.run.snippet')}</label>
    <div class="line">
      <span class="prompt mono" aria-hidden="true">&gt;&gt;&gt;</span>
      <Input id="mpy-snippet" mono bind:value={code} placeholder={t('mpy.run.snippet_placeholder')} autocomplete="off" spellcheck={false} autocapitalize="off" disabled={runner.busy || filesBusy} />
      <Button type="submit" icon="play" disabled={runner.busy || filesBusy || code.trim() === ''}>{t('mpy.run.send')}</Button>
    </div>
  </form>
</Card>

<style>
  .state {
    display: flex;
    align-items: center;
    gap: var(--s-2);
    font-size: var(--fs-sm);
  }
  .muted {
    color: var(--text-2);
  }
  .err {
    display: flex;
    gap: var(--s-2);
    color: var(--err);
    font-size: var(--fs-sm);
  }
  .screen {
    margin: 0;
    height: 220px;
    overflow: auto;
    padding: var(--s-3);
    border: 1px solid var(--control-border);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
    box-shadow: var(--shadow-inset);
    font-size: 12px;
    line-height: 1.5;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .screen :global(.err) {
    color: var(--err);
  }
  .screen :global(.info) {
    color: var(--text-2);
  }
  .input {
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
  }
  .line {
    display: flex;
    align-items: center;
    gap: var(--s-2);
  }
  .line :global(input) {
    flex: 1;
    min-width: 0;
  }
  .prompt {
    color: var(--accent-text);
  }
</style>

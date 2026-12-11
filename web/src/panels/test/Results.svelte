<script lang="ts">
  /** Test results (ok / warn / fail / skip with tokens) and the "did the LED blink?" confirmation. */
  import Badge from '../../design/Badge.svelte';
  import Button from '../../design/Button.svelte';
  import Card from '../../design/Card.svelte';
  import Icon from '../../design/Icon.svelte';
  import type { IconName } from '../../design/icons';
  import type { Tone } from '../../design/types';
  import type { TestStatus } from '../../lib/mpy';
  import { t } from '../../state/i18n.svelte';
  import type { TestModel } from './testModel.svelte';

  let { model }: { model: TestModel } = $props();

  const report = $derived(model.report);
  const tone: Record<TestStatus, Tone> = { ok: 'ok', warn: 'warn', fail: 'err', skip: 'neutral' };
  const icon: Record<TestStatus, IconName> = { ok: 'check', warn: 'alert', fail: 'x', skip: 'info' };
  const ledRow = $derived(report?.results.find((r) => r.needsConfirmation));
</script>

{#if report}
  <Card eyebrow={t('mpy.test.eyebrow_results')} title={t('mpy.test.results_title')}>
    <div class="summary {report.overall}" role="status" aria-live="polite">
      <Icon name={report.overall === 'pass' ? 'check' : report.overall === 'warn' ? 'alert' : 'x'} size={20} />
      <div>
        <strong>{t(`mpy.test.overall.${report.overall}`)}</strong>
        <span class="counts mono tnum">{t('mpy.test.counts', { ok: report.counts.ok, warn: report.counts.warn, fail: report.counts.fail, skip: report.counts.skip })}</span>
      </div>
    </div>

    <ul class="list">
      {#each report.results as r (r.id)}
        <li class="item {r.status}">
          <span class="ico {r.status}"><Icon name={icon[r.status]} size={16} /></span>
          <div class="txt">
            <span class="name">{t(`mpy.test.name.${r.id}`)}</span>
            <span class="msg">{t(r.summaryKey, r.params)}</span>
            {#if r.detail}
              <details>
                <summary>{t('mpy.common.details')}</summary>
                <pre class="mono detail">{r.detail}</pre>
              </details>
            {/if}
          </div>
          <Badge tone={tone[r.status]}>{t(`mpy.test.status.${r.status}`)}</Badge>
        </li>
      {/each}
    </ul>

    {#if ledRow}
      <div class="ask" role="group" aria-labelledby="mpy-led-q">
        <p id="mpy-led-q"><strong>{t('mpy.test.led_question', { pin: ledRow.params['pin'] ?? '' })}</strong></p>
        <p class="hint">{t('mpy.test.led_question_hint')}</p>
        <div class="row">
          <Button variant="primary" icon="check" onclick={() => model.answerLed('yes')}>{t('mpy.test.led_yes')}</Button>
          <Button icon="x" onclick={() => model.answerLed('no')}>{t('mpy.test.led_no')}</Button>
          <Button variant="ghost" onclick={() => model.answerLed('skip')}>{t('mpy.test.led_skip')}</Button>
        </div>
      </div>
    {/if}
  </Card>
{/if}

<style>
  .summary {
    display: flex;
    align-items: center;
    gap: var(--s-3);
    padding: var(--s-3);
    border: 1px solid var(--border-strong);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
  }
  .summary > div {
    display: flex;
    flex-direction: column;
  }
  .summary.pass {
    border-color: var(--ok);
    color: var(--ok);
  }
  .summary.warn {
    border-color: var(--warn);
    color: var(--warn);
  }
  .summary.fail {
    border-color: var(--err);
    color: var(--err);
  }
  .counts {
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  .list {
    display: flex;
    flex-direction: column;
    border: 1px solid var(--border);
    border-radius: var(--r-1);
  }
  .item {
    display: flex;
    align-items: flex-start;
    gap: var(--s-3);
    padding: var(--s-2) var(--s-3);
    border-bottom: 1px solid var(--border);
  }
  .item:last-child {
    border-bottom: 0;
  }
  .ico {
    display: grid;
    place-items: center;
    flex: none;
    width: 24px;
    height: 24px;
    margin-top: 1px;
    color: var(--text-2);
  }
  .ico.ok {
    color: var(--ok);
  }
  .ico.warn {
    color: var(--warn);
  }
  .ico.fail {
    color: var(--err);
  }
  .txt {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .name {
    font-weight: 600;
    font-size: var(--fs-sm);
  }
  .msg {
    font-size: var(--fs-sm);
    color: var(--text-2);
    overflow-wrap: anywhere;
  }
  summary {
    cursor: pointer;
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  .detail {
    margin: var(--s-1) 0 0;
    padding: var(--s-2);
    max-height: 140px;
    overflow: auto;
    border: 1px solid var(--border-strong);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
    font-size: 12px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .ask {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
    padding: var(--s-3);
    border: 1px solid var(--accent);
    border-radius: var(--r-1);
    background: color-mix(in srgb, var(--accent) 8%, transparent);
  }
  .hint {
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
  }
</style>

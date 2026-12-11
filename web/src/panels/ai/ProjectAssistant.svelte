<script lang="ts">
  /**
   * AI assistant for the Project panel (owner: agent D2). Contract (planner-owned; keep these props):
   * - `snapshot`, `detection`, `plan?`, `chip?`: the deterministic analysis done by the Project panel (agent D1).
   * - `onApplyEdits(files)`: the user accepted AI-proposed file changes (secrets already restored locally).
   * - `onConfigFields(fields)`: the user accepted AI-suggested configuration fields.
   * Optional extras: `validatePin` (the real validator from lib/pins; a conservative fallback is used otherwise),
   * `secrets` (values to hide from the AI), `traceback` (prefills the "fix error" flow), `onChipConfirmed`.
   * The local, deterministic results are always visible; the AI flows sit behind `AiGate`.
   */
  import { basicPinValidator, type PinValidator, type SecretInput } from '../../lib/ai';
  import type { ConfigField, Detection, ProjectPlan, RepoSnapshot } from '../../lib/contracts';
  import Badge from '../../design/Badge.svelte';
  import Card from '../../design/Card.svelte';
  import DataRow from '../../design/DataRow.svelte';
  import Tabs from '../../design/Tabs.svelte';
  import type { TabItem } from '../../design/types';
  import { ai } from '../../state/ai.svelte';
  import { i18n, t } from '../../state/i18n.svelte';
  import AnalyzeFlow from './AnalyzeFlow.svelte';
  import BoardFlow from './BoardFlow.svelte';
  import ConvertFlow from './ConvertFlow.svelte';
  import FixFlow from './FixFlow.svelte';
  import GenerateFlow from './GenerateFlow.svelte';
  import PinsFlow from './PinsFlow.svelte';

  interface Props {
    snapshot: RepoSnapshot;
    detection: Detection;
    plan?: ProjectPlan;
    chip?: string;
    onApplyEdits?: (files: { path: string; content: string }[]) => void;
    onConfigFields?: (fields: ConfigField[]) => void;
    validatePin?: PinValidator;
    secrets?: readonly SecretInput[];
    traceback?: string;
    onChipConfirmed?: (chip: string, boardName: string) => void;
  }
  let { snapshot, detection, plan, chip, onApplyEdits, onConfigFields, validatePin, secrets, traceback, onChipConfirmed }: Props = $props();

  type FlowId = 'analyze' | 'pins' | 'generate' | 'fix' | 'convert' | 'board';
  let active = $state<FlowId>('analyze');
  const tabs = $derived<TabItem[]>([
    { id: 'analyze', label: t('ai.flow.analyze'), icon: 'search' },
    { id: 'pins', label: t('ai.flow.pins'), icon: 'chip' },
    { id: 'generate', label: t('ai.flow.generate'), icon: 'edit' },
    { id: 'fix', label: t('ai.flow.fix'), icon: 'flask' },
    { id: 'convert', label: t('ai.flow.convert'), icon: 'refresh' },
    { id: 'board', label: t('ai.flow.board'), icon: 'eye' },
  ]);
  const pins = $derived(validatePin ?? basicPinValidator(chip, i18n.lang));
  const flowProps = $derived({ snapshot, detection, plan, chip, validatePin: pins, secrets, onApplyEdits, onConfigFields });
  const status = $derived(ai.off ? t('ai.status.off') : ai.info ? ai.name : t('ai.status.none'));
</script>

<Card title={t('ai.assist.title')} eyebrow="AI">
  {#snippet actions()}
    <Badge tone={ai.ready ? 'ok' : 'neutral'}>{status}</Badge>
  {/snippet}

  <div class="assist">
    <section class="local" aria-label={t('ai.det.title')}>
      <h4 class="label">{t('ai.det.title')}</h4>
      <dl class="facts">
        <DataRow label={t('ai.det.kind')} value={detection.primary} />
        <DataRow label={t('ai.det.chip')} value={chip} />
        <DataRow label={t('ai.det.fields')} value={plan?.config.length ?? 0} />
        <DataRow label={t('ai.det.pins')} value={plan?.pins.length ?? 0} />
      </dl>
      {#if detection.evidence.length}
        <ul class="ev">{#each detection.evidence.slice(0, 4) as e (e)}<li>{e}</li>{/each}</ul>
      {/if}
      {#if plan?.warnings.length}
        <ul class="ev warn">{#each plan.warnings as w (w)}<li>{w}</li>{/each}</ul>
      {/if}
      <p class="note">{t('ai.det.note')}</p>
    </section>

    <div class="tabwrap">
      <Tabs {tabs} {active} label={t('ai.assist.flows')} idPrefix="aitab" onselect={(id) => (active = id as FlowId)} />
    </div>
    <div id="aitabpanel" role="tabpanel" aria-labelledby="aitab-{active}" class="panel">
      {#if active === 'analyze'}
        <AnalyzeFlow {...flowProps} />
      {:else if active === 'pins'}
        <PinsFlow {...flowProps} />
      {:else if active === 'generate'}
        <GenerateFlow {...flowProps} />
      {:else if active === 'fix'}
        <FixFlow {...flowProps} {traceback} />
      {:else if active === 'convert'}
        <ConvertFlow {...flowProps} />
      {:else}
        <BoardFlow {...flowProps} {onChipConfirmed} />
      {/if}
    </div>
  </div>
</Card>

<style>
  h4 {
    margin: 0;
  }
  .assist {
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
    min-width: 0;
  }
  .local {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
    padding: var(--s-3) var(--s-4);
    border: 1px solid var(--border);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
  }
  .facts {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
    gap: var(--s-3);
    margin: 0;
  }
  .ev {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding-left: var(--s-4);
    list-style: disc;
    font-size: var(--fs-sm);
    color: var(--text-2);
    overflow-wrap: anywhere;
  }
  .ev.warn {
    color: var(--warn);
  }
  .note {
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  .tabwrap {
    overflow-x: auto;
    margin: 0 calc(var(--s-1) * -1);
  }
  .panel {
    min-width: 0;
  }
</style>

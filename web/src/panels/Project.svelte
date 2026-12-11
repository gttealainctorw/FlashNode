<script lang="ts">
  /**
   * Project tab: from "a repository / zip / folder / pasted code" to a validated plan, then flash the binaries or
   * upload the MicroPython files. The analysis is deterministic and works with the AI off; the assistant at the end
   * is optional. State and actions live in `state/project.svelte.ts`.
   */
  import { untrack } from 'svelte';
  import { secretsFromConfig } from '../lib/ai';
  import { normalizePinChip, pinValidatorFor } from '../lib/pins';
  import { specToUrl } from '../lib/repo';
  import { i18n } from '../state/i18n.svelte';
  import { applyEdits, loadGithub, mergeConfigFields, proj, replan, takeRequest, projectRequest } from '../state/project.svelte';
  import { board } from '../state/sessions.svelte';
  import ProjectAssistant from './ai/ProjectAssistant.svelte';
  import AnalysisCard from './project/AnalysisCard.svelte';
  import ConfigCard from './project/ConfigCard.svelte';
  import InstallCard from './project/InstallCard.svelte';
  import PinsCard from './project/PinsCard.svelte';
  import SourceCard from './project/SourceCard.svelte';

  // A `?repo=` link (or any "open in Project" action) asks for a repository through `requestRepo`.
  $effect(() => {
    void projectRequest.seq;
    const spec = untrack(() => takeRequest());
    if (spec) {
      proj.source = 'github';
      proj.url = specToUrl(spec);
      untrack(() => void loadGithub(proj.url));
    }
  });

  // Redo the (cheap, offline) plan when something it depends on changes: chip, environment, release, language, flash size.
  $effect(() => {
    void [proj.chip, proj.env, proj.releaseTag, i18n.lang, board.info?.flashBytes];
    untrack(() => void replan());
  });

  const result = $derived(proj.result);
  const plan = $derived(proj.plan);
  const chipForPins = $derived(proj.chip ? normalizePinChip(proj.chip) : undefined);
  const validatePin = $derived(chipForPins ? pinValidatorFor(chipForPins, { lang: i18n.lang }) : undefined);
  const secrets = $derived(secretsFromConfig(proj.fields, proj.values));
  const showConfig = $derived((plan?.uploads.length ?? 0) > 0 && proj.fields.length > 0);
  // Pins only matter for files that run on the board; firmware from a release has nothing to adapt.
  const showPins = $derived((plan?.pins.length ?? 0) > 0 && (plan?.uploads.length ?? 0) > 0);
</script>

<div class="project">
  <SourceCard />

  {#if proj.snapshot}
    <AnalysisCard />
    {#if result}
      {#if showConfig}<ConfigCard />{/if}
      {#if showPins}<PinsCard />{/if}
      <InstallCard />
      <div id="project-assistant" class="assist">
        <ProjectAssistant
          snapshot={proj.snapshot}
          detection={result.detection}
          {...plan ? { plan } : {}}
          {...proj.chip ? { chip: proj.chip } : {}}
          {...validatePin ? { validatePin } : {}}
          {secrets}
          onApplyEdits={applyEdits}
          onConfigFields={mergeConfigFields}
        />
      </div>
    {/if}
  {/if}
</div>

<style>
  .project {
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
    max-width: 880px;
  }
  .assist {
    scroll-margin-top: var(--s-4);
  }
</style>

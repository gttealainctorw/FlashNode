<script lang="ts">
  /**
   * Mounted ONCE by the shell. Handles shared links:
   * - `#/r/<recipe>` and `?recipe=<https url>`: shows the trust summary + fingerprint and asks for confirmation; only
   *   then opens the Classroom with the recipe (nothing runs by itself).
   * - `?repo=owner/name[&ref=..&path=..]`: hands the spec to the Project tab (`requestRepo`) and opens it.
   * - `?demo=` is handled by the shell itself.
   * It also starts the flash-history recorder. Everything heavy is loaded only when a link needs it.
   */
  import { onMount } from 'svelte';
  import type { Component } from 'svelte';
  import Dialog from '../../design/Dialog.svelte';
  import { t } from '../../state/i18n.svelte';
  import { router } from '../../state/router.svelte';

  type FleetModule = typeof import('../../state/fleet.svelte');
  let mod = $state.raw<FleetModule | undefined>();
  let Review = $state.raw<Component<any> | undefined>();
  let Failure = $state.raw<Component<any> | undefined>();
  let open = $state(false);

  const pending = $derived(mod?.fleet.pending);
  const failure = $derived(mod?.fleet.failure);
  const busy = $derived(mod?.fleet.loading === true);

  const looksLikeLink = (): boolean => /[?&](recipe|repo)=/.test(location.search) || location.hash.startsWith('#/r/');

  function clean(): void {
    try {
      history.replaceState(null, '', location.pathname);
    } catch {
      /* ignore */
    }
  }

  async function handle(): Promise<void> {
    if (!looksLikeLink()) return;
    const [{ parseIncomingLink }, fleetMod] = await Promise.all([import('../../lib/fleet/share'), import('../../state/fleet.svelte')]);
    const link = parseIncomingLink(location);
    if (link.kind === 'none' || link.kind === 'demo') return;
    mod = fleetMod;
    if (link.kind === 'repo') {
      const { requestRepo } = await import('../../state/project.svelte');
      const { owner, repo, ref, path } = link.spec;
      requestRepo(`${owner}/${repo}${ref ? `@${ref}` : ''}${path ? `/${path}` : ''}`);
      clean();
      router.go('project');
      return;
    }
    [{ default: Review }, { default: Failure }] = await Promise.all([import('./RecipeReview.svelte'), import('./RecipeFailure.svelte')]);
    open = true;
    if (link.kind === 'invalid') fleetMod.proposeFailure({ kind: 'payload', reason: `link_${link.param}` });
    else if (link.kind === 'recipe-url') await fleetMod.proposeRecipeUrl(link.url);
    else if (link.result.ok) await fleetMod.proposeRecipe(link.result.recipe, 'link');
    else if ('payloadError' in link.result) fleetMod.proposeFailure({ kind: 'payload', reason: link.result.payloadError });
    else fleetMod.proposeFailure({ kind: 'issues', issues: link.result.issues });
  }

  function confirm(): void {
    mod?.confirmPending();
    open = false;
    clean();
    router.go('classroom');
  }

  function cancel(): void {
    mod?.discardPending();
    mod?.dismissFailure();
    open = false;
    clean();
  }

  onMount(() => {
    const onHash = (): void => void handle();
    window.addEventListener('hashchange', onHash);
    void handle();
    const timer = setTimeout(() => void import('../../state/history.svelte').then((m) => m.startHistoryRecorder()), 800);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('hashchange', onHash);
    };
  });
</script>

<Dialog bind:open title={t('fleet.incoming.title')} closeLabel={t('dialog.close')} onclose={cancel} size="lg">
  {#if failure && Failure}
    <Failure {failure} ondismiss={cancel} />
  {:else if pending && Review}
    <Review {pending} confirmLabel={t('fleet.incoming.confirm')} onconfirm={confirm} oncancel={cancel} />
  {:else if busy}
    <p class="note" role="status">{t('fleet.incoming.loading')}</p>
  {/if}
</Dialog>

<style>
  .note {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
</style>

<script lang="ts">
  /**
   * AI settings (owner: agent D2): provider cards, model/effort, API key (memory by default, optional encrypted copy
   * on this device), connection test, GitHub token, privacy notice and the AI-off switch.
   * Keys are only ever rendered masked; nothing here is stored in localStorage except the non-secret preferences.
   */
  import { onMount } from 'svelte';
  import { describeDestination, providersForPicker, testConnection, type Effort, type ProviderId, type ProviderInfo, type TestResult } from '../../lib/ai';
  import Badge from '../../design/Badge.svelte';
  import Button from '../../design/Button.svelte';
  import Field from '../../design/Field.svelte';
  import Icon from '../../design/Icon.svelte';
  import Input from '../../design/Input.svelte';
  import Select from '../../design/Select.svelte';
  import Switch from '../../design/Switch.svelte';
  import { toasts } from '../../design/toast.svelte';
  import PrivacyNotice from '../ai/PrivacyNotice.svelte';
  import { ai, EFFORTS } from '../../state/ai.svelte';
  import { i18n, t } from '../../state/i18n.svelte';

  const providers = providersForPicker();
  const CUSTOM = '__custom__';

  const info = $derived<ProviderInfo | undefined>(ai.info);
  const lang = $derived(i18n.lang);
  const providerName = (p: ProviderInfo): string => (p.id === 'free' ? t('ai.card.free_name') : p.name);

  // ---- model ----
  const savedModel = $derived(info ? ai.modelFor(info.id) : '');
  let customMode = $state(false);
  const modelIsCustom = $derived(customMode || (savedModel !== '' && !info?.models.some((m) => m.id === savedModel)));
  const modelOptions = $derived(
    info
      ? [
          { value: '', label: t('ai.model.default', { name: info.models.find((m) => m.id === info.defaultModel)?.label ?? info.defaultModel }) },
          ...info.models.map((m) => ({ value: m.id, label: m.label + (m.vision ? ' · ' + t('ai.badge.vision') : '') + (m.verified ? '' : ' *') })),
          ...(info.protocol === 'free' ? [] : [{ value: CUSTOM, label: t('ai.model.custom') }]),
        ]
      : [],
  );
  const modelSelectValue = $derived(modelIsCustom ? CUSTOM : savedModel);
  const unverified = $derived(info ? (modelIsCustom ? savedModel !== '' : !(info.models.find((m) => m.id === (savedModel || info.defaultModel))?.verified ?? true)) : false);

  function onModelSelect(value: string): void {
    if (!info) return;
    if (value === CUSTOM) {
      customMode = true;
      return;
    }
    customMode = false;
    ai.setModel(info.id, value);
  }

  // ---- key ----
  let draft = $state('');
  let remember = $state(false);
  let saving = $state(false);
  let keyError = $state('');
  const slotKey = $derived(info?.id);
  const masked = $derived(slotKey ? ai.maskedKey(slotKey) : undefined);
  const stored = $derived(slotKey ? ai.isRemembered(slotKey) : false);

  async function saveKey(): Promise<void> {
    if (!slotKey) return;
    keyError = '';
    if (!draft.trim()) {
      keyError = t('ai.key.empty');
      return;
    }
    saving = true;
    try {
      await ai.saveKey(slotKey, draft, remember && ai.canRemember);
      draft = '';
      toasts.push(t('ai.key.saved'), 'ok');
    } catch (e) {
      keyError = e instanceof Error ? e.message : String(e);
    } finally {
      saving = false;
    }
  }

  async function forget(): Promise<void> {
    if (!slotKey) return;
    await ai.forgetKey(slotKey);
    toasts.push(t('ai.key.forgotten'), 'ok');
  }

  // ---- test ----
  let testing = $state(false);
  let result = $state<TestResult | undefined>(undefined);
  let testedFor: ProviderId | undefined;
  $effect(() => {
    if (testedFor !== info?.id) {
      result = undefined;
      testedFor = info?.id;
    }
  });

  async function runTest(): Promise<void> {
    if (!info) return;
    testing = true;
    result = undefined;
    const key = info.requiresKey ? await ai.getKey(info.id) : undefined;
    const model = ai.modelFor(info.id) || undefined;
    result = await testConnection(info.id, key, { model, baseUrl: info.baseUrlEditable ? ai.baseUrlFor(info.id) || undefined : undefined });
    testing = false;
  }

  const failText = (r: Extract<TestResult, { ok: false }>): string => {
    if (info?.id === 'free' && (r.kind === 'network' || r.kind === 'other')) return t('ai.test.free_unavailable');
    return t(`ai.test.fail.${r.kind}`, { detail: r.message, s: r.retryAfterSec ?? 20, name: info ? providerName(info) : '' });
  };
  const viaText = (via: string): string => t(`ai.via.${via}`);

  // ---- GitHub token ----
  let ghDraft = $state('');
  let ghRemember = $state(false);
  let ghError = $state('');
  const ghMasked = $derived(ai.maskedKey('github'));
  async function saveGithub(): Promise<void> {
    ghError = '';
    if (!ghDraft.trim()) {
      ghError = t('ai.key.empty');
      return;
    }
    try {
      await ai.saveKey('github', ghDraft, ghRemember && ai.canRemember);
      ghDraft = '';
      toasts.push(t('ai.key.saved'), 'ok');
    } catch (e) {
      ghError = e instanceof Error ? e.message : String(e);
    }
  }

  async function forgetAll(): Promise<void> {
    await ai.forgetAllKeys();
    toasts.push(t('ai.key.forgotten_all'), 'ok');
  }

  const anyKey = $derived(providers.some((p) => ai.hasKey(p.id)) || ghMasked !== undefined);
  const effortOptions = $derived(EFFORTS.map((e) => ({ value: e, label: t(`ai.effort.${e}`) })));
  const priceBadge = (p: ProviderInfo): { tone: 'ok' | 'info' | 'neutral'; label: string } =>
    p.price.kind === 'free' ? { tone: 'ok', label: t('ai.badge.free') } : p.price.kind === 'free-quota' ? { tone: 'ok', label: t('ai.badge.freequota') } : p.price.kind === 'local' ? { tone: 'info', label: t('ai.badge.local') } : { tone: 'neutral', label: t('ai.badge.paid') };

  onMount(() => void ai.load());
</script>

<div class="ai">
  <p class="intro">{t('ai.settings.intro')}</p>

  <Switch checked={ai.off} label={t('ai.off.label')} hint={t('ai.off.hint')} onchange={(v) => ai.setOff(v)} />

  <div class="providers" class:dim={ai.off}>
    <h4 id="ai-providers" class="label">{t('ai.providers')}</h4>
    <ul class="cards" aria-labelledby="ai-providers">
      {#each providers as p (p.id)}
        {@const chosen = ai.provider === p.id}
        {@const price = priceBadge(p)}
        <li class="card" class:chosen>
          <div class="top">
            <h5>{providerName(p)}</h5>
            <div class="badges">
              {#if p.recommended}<Badge tone="accent">{t('ai.badge.recommended')}</Badge>{/if}
              {#if !p.requiresKey && p.group !== 'local'}<Badge tone="ok">{t('ai.badge.nokey')}</Badge>{/if}
              {#if !p.recommended && p.group !== 'local'}<Badge tone={price.tone}>{price.label}</Badge>{/if}
              {#if p.group === 'local'}<Badge tone="info">{t('ai.badge.local')}</Badge>{/if}
              {#if p.supportsVision}<Badge tone="neutral"><Icon name="eye" size={12} /> {t('ai.badge.vision')}</Badge>{/if}
              {#if p.cors === 'relay'}<Badge tone="neutral">{t('ai.badge.relay')}</Badge>{/if}
            </div>
          </div>
          <p class="price">{p.price.note[lang]}</p>
          <p class="meta">
            {#if p.needsCard === true}{t('ai.card.card_yes')}{:else if p.needsCard === false}{t('ai.card.card_no')}{:else}{t('ai.card.card_unknown')}{/if}
          </p>
          <div class="foot">
            <Button
              size="sm"
              variant={chosen ? 'primary' : 'secondary'}
              aria-pressed={chosen}
              icon={chosen ? 'check' : undefined}
              onclick={() => ai.setProvider(p.id)}
            >
              {chosen ? t('ai.card.chosen') : p.id === 'free' ? t('ai.card.free_name') : t('ai.card.choose')}
            </Button>
            <span class="links">
              {#if p.keyUrl && p.requiresKey}<a href={p.keyUrl} target="_blank" rel="noopener noreferrer">{t('ai.card.getkey')}</a>{/if}
              <a href={p.docsUrl} target="_blank" rel="noopener noreferrer">{t('ai.card.docs')}</a>
            </span>
          </div>
        </li>
      {/each}
    </ul>
  </div>

  {#if info}
    {@const p = info}
    {@const dest = describeDestination(p.id, p.baseUrlEditable ? ai.baseUrlFor(p.id) || undefined : undefined)}
    <section class="detail" aria-label={providerName(p)}>
      <h4>{providerName(p)}</h4>

      <PrivacyNotice provider={p.id} />

      {#if p.protocol !== 'free'}
        <Field label={t('ai.model.label')} hint={p.models.some((m) => !m.verified) ? t('ai.model.hint') : undefined}>
          {#snippet children({ id, describedby })}
            <Select {id} aria-describedby={describedby} value={modelSelectValue} options={modelOptions} onchange={(e) => onModelSelect(e.currentTarget.value)} />
          {/snippet}
        </Field>
        {#if modelIsCustom}
          <Field label={t('ai.model.custom_label')}>
            {#snippet children({ id })}
              <Input {id} mono value={savedModel} placeholder={p.defaultModel} spellcheck={false} autocomplete="off" oninput={(e) => ai.setModel(p.id, e.currentTarget.value)} />
            {/snippet}
          </Field>
        {/if}
        {#if unverified}<p class="warn"><Icon name="alert" size={14} /> {t('ai.model.unverified')}</p>{/if}
      {:else}
        <p class="muted">{t('ai.model.free_server')}</p>
      {/if}

      {#if p.baseUrlEditable}
        <Field label={t('ai.baseurl.label')} hint={t('ai.baseurl.hint')}>
          {#snippet children({ id, describedby })}
            <Input {id} mono aria-describedby={describedby} value={ai.baseUrlFor(p.id)} placeholder={p.baseUrl} spellcheck={false} autocomplete="off" oninput={(e) => ai.setBaseUrl(p.id, e.currentTarget.value)} />
          {/snippet}
        </Field>
      {/if}

      {#if p.protocol === 'anthropic'}
        <Field label={t('ai.effort.label')} hint={t('ai.effort.hint')}>
          {#snippet children({ id, describedby })}
            <Select {id} aria-describedby={describedby} value={ai.effort} options={effortOptions} onchange={(e) => ai.setEffort(e.currentTarget.value as Effort)} />
          {/snippet}
        </Field>
        {#if p.models.some((m) => m.id === (savedModel || p.defaultModel) && /opus|sonnet/.test(m.id)) || !savedModel}
          <p class="note"><Icon name="info" size={14} /> {t('ai.fallback.note')}</p>
        {/if}
      {/if}

      {#if p.requiresKey}
        <div class="key">
          <h5>{t('ai.key.label')}</h5>
          {#if masked}
            <p class="chip">
              <Icon name="check" size={16} />
              <span>{t('ai.key.chip')}</span> <code class="mono">{masked}</code>
              {#if stored}<Badge tone="info">{t('ai.remember.stored')}</Badge>{/if}
            </p>
            <div class="row">
              {#if !stored && ai.canRemember}
                <Button size="sm" icon="save" onclick={() => slotKey && void ai.rememberKey(slotKey)}>{t('ai.remember.now')}</Button>
              {/if}
              <Button size="sm" variant="danger" icon="trash" onclick={() => void forget()}>{t('ai.key.forget')}</Button>
            </div>
          {:else}
            <form
              class="keyform"
              onsubmit={(e) => {
                e.preventDefault();
                void saveKey();
              }}
            >
              <Field label={t('ai.key.field')} error={keyError || undefined} hint={t('ai.key.hint')}>
                {#snippet children({ id, describedby, invalid })}
                  <Input {id} type="password" mono bind:value={draft} {invalid} aria-describedby={describedby} placeholder={p.keyHint ?? ''} autocomplete="off" autocapitalize="off" spellcheck={false} />
                {/snippet}
              </Field>
              <Switch bind:checked={remember} label={t('ai.remember.label')} disabled={!ai.canRemember} hint={ai.canRemember ? t('ai.remember.hint') : t('ai.remember.unavailable')} />
              <div><Button type="submit" variant="primary" icon="save" loading={saving}>{t('ai.key.save')}</Button></div>
            </form>
          {/if}
        </div>
      {/if}

      <div class="test">
        <Button icon="plug" loading={testing} disabled={p.requiresKey && !masked} onclick={() => void runTest()}>
          {testing ? t('ai.test.running') : t('ai.test.button')}
        </Button>
        <span class="dest muted">{t('ai.privacy.dest', { host: dest.host })}</span>
        <div class="result" role="status" aria-live="polite">
          {#if result?.ok}
            <p class="okmsg"><Icon name="check" size={16} /> {t('ai.test.ok')} <span class="mono tnum">{t('ai.test.ok_detail', { model: result.model, ms: result.latencyMs, via: viaText(result.via) })}</span></p>
          {:else if result}
            <p class="errmsg"><Icon name="alert" size={16} /> {failText(result)}</p>
          {/if}
        </div>
      </div>
    </section>
  {/if}

  <section class="gh" aria-labelledby="ai-gh">
    <h4 id="ai-gh">{t('ai.github.title')}</h4>
    <p class="muted">{t('ai.github.hint')}</p>
    {#if ghMasked}
      <p class="chip"><Icon name="check" size={16} /> <span>{t('ai.key.chip')}</span> <code class="mono">{ghMasked}</code></p>
      <div class="row"><Button size="sm" variant="danger" icon="trash" onclick={() => void ai.forgetKey('github')}>{t('ai.key.forget')}</Button></div>
    {:else}
      <form
        class="keyform"
        onsubmit={(e) => {
          e.preventDefault();
          void saveGithub();
        }}
      >
        <Field label={t('ai.github.field')} error={ghError || undefined}>
          {#snippet children({ id, describedby, invalid })}
            <Input {id} type="password" mono bind:value={ghDraft} {invalid} aria-describedby={describedby} placeholder="github_pat_…" autocomplete="off" spellcheck={false} />
          {/snippet}
        </Field>
        <Switch bind:checked={ghRemember} label={t('ai.remember.label')} disabled={!ai.canRemember} />
        <div><Button type="submit" icon="save">{t('ai.key.save')}</Button></div>
      </form>
    {/if}
  </section>

  {#if anyKey}
    <div class="row"><Button variant="danger" icon="trash" onclick={() => void forgetAll()}>{t('ai.key.forget_all')}</Button></div>
  {/if}
</div>

<style>
  h4,
  h5 {
    margin: 0;
  }
  .ai {
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
    min-width: 0;
  }
  .intro,
  .muted {
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  .dim {
    opacity: 0.55;
  }
  .providers {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
  }
  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 250px), 1fr));
    gap: var(--s-3);
  }
  .card {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
    padding: var(--s-3) var(--s-4);
    border: 1px solid var(--border);
    border-radius: var(--r-2);
    background: var(--surface-2);
    box-shadow: var(--shadow-1);
    min-width: 0;
  }
  .card.chosen {
    border-color: var(--accent);
    box-shadow: 0 0 0 1px var(--accent);
  }
  .top {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
  }
  h5 {
    font-size: var(--fs-base);
    overflow-wrap: anywhere;
  }
  .badges {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-1);
  }
  .price {
    font-size: var(--fs-sm);
  }
  .meta {
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  .foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--s-2);
    margin-top: auto;
    padding-top: var(--s-2);
  }
  .links {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-3);
    font-size: var(--fs-sm);
  }
  .detail,
  .gh {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
    padding: var(--s-4);
    border: 1px solid var(--border);
    border-radius: var(--r-2);
    background: var(--surface-1);
    min-width: 0;
  }
  .detail > h4,
  .gh > h4 {
    font-size: var(--fs-lg);
  }
  .key {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
  }
  .keyform {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
    max-width: 480px;
  }
  .chip {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-2);
    font-size: var(--fs-sm);
  }
  .chip :global(svg) {
    color: var(--ok);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
  }
  .test {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-3);
  }
  .dest {
    overflow-wrap: anywhere;
  }
  .result {
    flex-basis: 100%;
    min-height: 1px;
  }
  .okmsg,
  .errmsg,
  .warn,
  .note {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-2);
    font-size: var(--fs-sm);
  }
  .okmsg {
    color: var(--ok);
  }
  .errmsg {
    color: var(--err);
  }
  .warn {
    color: var(--warn);
  }
  .note {
    color: var(--text-2);
    align-items: flex-start;
  }
</style>

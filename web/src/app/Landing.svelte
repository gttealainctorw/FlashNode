<script lang="ts">
  import Button from '../design/Button.svelte';
  import Icon from '../design/Icon.svelte';
  import type { IconName } from '../design/icons';
  import { connectBoard, fw, type Intent } from '../state/flash.svelte';
  import { t } from '../state/i18n.svelte';
  import { router } from '../state/router.svelte';
  import { secureContext, webSerialSupported } from '../state/sessions.svelte';
  import { ui } from '../state/ui.svelte';

  const supported = $derived(webSerialSupported && secureContext);

  async function go(intent: Intent): Promise<void> {
    if (!supported) {
      ui.demo = true;
      return;
    }
    fw.intent = intent;
    const session = await connectBoard();
    if (session) router.go('flash');
  }

  const paths: { id: Intent | 'repo'; icon: IconName; title: string; body: string }[] = $derived([
    { id: 'mpy', icon: 'chip', title: t('landing.path.mpy.title'), body: t('landing.path.mpy.body') },
    { id: 'custom', icon: 'files', title: t('landing.path.custom.title'), body: t('landing.path.custom.body') },
    { id: 'repo', icon: 'repo', title: t('landing.path.repo.title'), body: t('landing.path.repo.body') },
  ]);
</script>

<div class="landing">
  <span class="label">FlashNode Web</span>
  <h1>{t('landing.title')}</h1>
  <p class="lead">{t('landing.lead')}</p>

  {#if !supported}
    <div class="notice" role="note">
      <Icon name="alert" size={20} />
      <div>
        <strong>{webSerialSupported ? t('secure.title') : t('support.title')}</strong>
        <p>{webSerialSupported ? t('secure.body') : t('support.body')}</p>
        <p>{t('support.detail')}</p>
      </div>
    </div>
  {/if}

  {#if fw.connectProblem}
    <p class="problem" role="alert"><Icon name="alert" size={18} /> {t(fw.connectProblem.key, { error: String(fw.connectProblem.params?.['error'] ?? '') })}</p>
  {/if}

  <ul class="paths">
    {#each paths as p (p.id)}
      <li>
        <button
          type="button"
          class="path"
          onclick={() => (p.id === 'repo' ? router.go('project') : void go(p.id === 'mpy' ? 'mpy' : 'custom'))}
        >
          <span class="pic"><Icon name={p.icon} size={22} /></span>
          <span class="ptxt">
            <strong>{p.title}</strong>
            <span>{p.body}</span>
          </span>
          <Icon name="chevron-right" size={18} />
        </button>
      </li>
    {/each}
  </ul>

  <div class="cta">
    <Button variant="primary" icon="usb" kbd="D" disabled={!supported} onclick={() => void go(undefined)}>{t('landing.connect')}</Button>
    <Button icon="play" onclick={() => (ui.demo = true)}>{t('landing.demo')}</Button>
  </div>
  <p class="hint">{t('landing.demo_hint')}</p>

  <div class="help">
    <span class="label">{t('landing.help')}</span>
    <button type="button" class="link" onclick={() => (ui.guides = true)}>{t('guide.notfound.title')}</button>
    <button type="button" class="link" onclick={() => (ui.guides = true)}>{t('guide.boot.title')}</button>
  </div>

  <p class="privacy"><Icon name="shield" size={16} /> {t('footer.privacy')}</p>
</div>

<style>
  .landing {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--s-4);
    max-width: 60ch;
    padding: var(--s-8) var(--s-6);
  }
  h1 {
    font-size: var(--fs-hero);
    letter-spacing: -0.02em;
    line-height: 1.1;
  }
  .lead {
    color: var(--text-2);
    font-size: var(--fs-lg);
  }
  .notice {
    display: flex;
    gap: var(--s-3);
    padding: var(--s-4);
    border: 1px solid var(--warn);
    border-radius: var(--r-2);
    background: color-mix(in srgb, var(--warn) 10%, var(--surface-1));
    font-size: var(--fs-sm);
    color: var(--text);
  }
  .notice p {
    color: var(--text-2);
  }
  .problem {
    display: flex;
    gap: var(--s-2);
    color: var(--err);
    font-size: var(--fs-sm);
  }
  .paths {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
    width: 100%;
  }
  .path {
    display: flex;
    align-items: center;
    gap: var(--s-4);
    width: 100%;
    padding: var(--s-3) var(--s-4);
    border: 1px solid var(--border-strong);
    border-radius: var(--r-2);
    background: var(--surface-1);
    box-shadow: var(--shadow-1);
    color: var(--text);
    text-align: left;
    transition:
      border-color var(--dur) var(--ease),
      transform var(--dur) var(--ease);
  }
  .path:hover {
    border-color: var(--accent);
    transform: translateY(-1px);
  }
  .pic {
    display: grid;
    place-items: center;
    flex: none;
    width: 40px;
    height: 40px;
    border: 1px solid var(--border-strong);
    border-radius: var(--r-1);
    background: var(--surface-sunken);
    color: var(--accent-text);
  }
  .ptxt {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
  }
  .ptxt span {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .cta {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-3);
  }
  .hint {
    color: var(--text-2);
    font-size: var(--fs-sm);
    margin-top: calc(var(--s-2) * -1);
  }
  .help {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-2) var(--s-4);
  }
  .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent-text);
    font-size: var(--fs-sm);
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .privacy {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--s-2);
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  @media (max-width: 900px) {
    .landing {
      padding: var(--s-5) var(--s-4);
    }
  }
</style>

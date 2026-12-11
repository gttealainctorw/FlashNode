<script lang="ts">
  /** Plain-language list of everything a recipe will do, plus its fingerprint. Used before any recipe is accepted. */
  import Badge from '../../design/Badge.svelte';
  import Icon from '../../design/Icon.svelte';
  import { shortFingerprint, type TrustSummary } from '../../lib/fleet';
  import { t } from '../../state/i18n.svelte';
  import { params } from './format';

  interface Props {
    summary: TrustSummary;
    fingerprint: string;
  }
  let { summary, fingerprint }: Props = $props();

  const tone = { info: 'info', caution: 'warn', danger: 'err' } as const;
  const icon = { info: 'info', caution: 'alert', danger: 'alert' } as const;
</script>

<div class="trust">
  <p class="risk">
    <Badge tone={summary.risk === 'high' ? 'err' : summary.risk === 'medium' ? 'warn' : 'ok'}>{t(`fleet.risk.${summary.risk}`)}</Badge>
    <span>{t(`fleet.risk.${summary.risk}.hint`)}</span>
  </p>

  <ul class="items" aria-label={t('fleet.trust.title')}>
    {#each summary.items as item (item.id)}
      <li class="item {item.level}">
        <Icon name={icon[item.level]} size={16} />
        <span class="text">
          <span class="lvl"><Badge tone={tone[item.level]}>{t(`fleet.level.${item.level}`)}</Badge></span>
          {t(item.key, item.id === 'about' && !item.params['author'] ? { ...params(item.params), author: t('fleet.trust.no_author') } : params(item.params))}
        </span>
      </li>
    {/each}
  </ul>

  <dl class="fp">
    <dt class="label">{t('fleet.fingerprint')}</dt>
    <dd>
      <code class="mono tnum" title={fingerprint}>{shortFingerprint(fingerprint)}</code>
      <span class="hint">{t('fleet.fingerprint.hint')}</span>
    </dd>
  </dl>
  <details class="full">
    <summary>{t('fleet.fingerprint.full')}</summary>
    <code class="mono tnum wrap">{fingerprint}</code>
  </details>
</div>

<style>
  .trust {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
  }
  .risk {
    display: flex;
    align-items: center;
    gap: var(--s-3);
    flex-wrap: wrap;
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  .items {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
  }
  .item {
    display: flex;
    gap: var(--s-2);
    align-items: flex-start;
    padding: var(--s-2) var(--s-3);
    border: 1px solid var(--border);
    border-left-width: 3px;
    border-radius: var(--r-1);
    background: var(--surface-sunken);
    font-size: var(--fs-sm);
    overflow-wrap: anywhere;
  }
  .item.info {
    border-left-color: var(--info);
  }
  .item.caution {
    border-left-color: var(--warn);
  }
  .item.danger {
    border-left-color: var(--err);
  }
  .item :global(svg) {
    flex: none;
    margin-top: 2px;
  }
  .lvl {
    margin-right: var(--s-2);
  }
  .fp {
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
  }
  .fp dd {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--s-3);
  }
  .fp code {
    font-size: var(--fs-base);
    color: var(--text);
  }
  .hint {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .full summary {
    cursor: pointer;
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .full code.wrap {
    display: block;
    margin-top: var(--s-2);
    overflow-wrap: anywhere;
    font-size: var(--fs-sm);
  }
</style>

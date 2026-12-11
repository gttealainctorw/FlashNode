<script lang="ts">
  /**
   * Test certificate: data, QR (an <img> with a data: URL, never injected markup), PNG / JSON download and a
   * printable sheet. The QR text is the compact `FLASHNODE-CERT/1` string; nothing is sent anywhere.
   */
  import Badge from '../../design/Badge.svelte';
  import Button from '../../design/Button.svelte';
  import Card from '../../design/Card.svelte';
  import DataRow from '../../design/DataRow.svelte';
  import Dialog from '../../design/Dialog.svelte';
  import { toasts } from '../../design/toast.svelte';
  import { downloadBlob, downloadText } from '../../lib/download';
  import { qrToPngBlob, qrToSvg } from '../../lib/fleet/qr';
  import { toBase64, utf8 } from '../../lib/mpy/bytes';
  import { certificateQrText, type TestCertificate } from '../../lib/mpy';
  import { t } from '../../state/i18n.svelte';

  let { cert }: { cert: TestCertificate } = $props();

  let printOpen = $state(false);
  const qrText = $derived(certificateQrText(cert));
  const qrSrc = $derived.by(() => {
    try {
      const svg = qrToSvg(qrText, { title: t('mpy.cert.qr_title', { id: cert.id }), ecc: 'M' });
      return `data:image/svg+xml;base64,${toBase64(utf8(svg))}`;
    } catch {
      return undefined;
    }
  });
  const date = $derived(new Date(cert.issuedAt).toLocaleString());

  async function savePng(): Promise<void> {
    try {
      downloadBlob(await qrToPngBlob(qrText, { sizePx: 640, ecc: 'M' }), `flashnode-${cert.id}.png`);
    } catch {
      toasts.push(t('mpy.cert.png_failed'), 'err');
    }
  }

  function saveJson(): void {
    downloadText(JSON.stringify(cert, null, 2), `flashnode-${cert.id}.json`, 'application/json');
  }

  async function copyId(): Promise<void> {
    try {
      await navigator.clipboard.writeText(cert.id);
      toasts.push(t('mpy.cert.copied'), 'ok');
    } catch {
      toasts.push(t('console.copy_failed'), 'err');
    }
  }

  function print(): void {
    const root = document.documentElement;
    root.classList.add('fn-printing');
    const done = (): void => {
      root.classList.remove('fn-printing');
      window.removeEventListener('afterprint', done);
    };
    window.addEventListener('afterprint', done);
    window.print();
  }
</script>

<Card eyebrow={t('mpy.cert.eyebrow')} title={t('mpy.cert.title')}>
  <div class="cert">
    <div class="qr">
      {#if qrSrc}
        <img src={qrSrc} alt={t('mpy.cert.qr_alt', { id: cert.id })} width="168" height="168" />
      {:else}
        <p class="muted">{t('mpy.cert.qr_failed')}</p>
      {/if}
    </div>
    <dl class="data">
      <DataRow label={t('mpy.cert.id')} value={cert.id} />
      <DataRow label={t('mpy.cert.date')} value={date} mono={false} />
      <DataRow label={t('mpy.cert.chip')} value={cert.chip} />
      <DataRow label="MAC" value={cert.mac} placeholder={t('mpy.cert.unknown')} />
      <DataRow label={t('mpy.cert.flash')} value={cert.flashMb === undefined ? undefined : `${cert.flashMb} MB`} placeholder={t('mpy.cert.unknown')} />
      <DataRow label={t('mpy.cert.firmware')} value={cert.firmware} placeholder={t('mpy.cert.unknown')} />
      <DataRow label={t('mpy.cert.result')}>
        <Badge tone={cert.overall === 'pass' ? 'ok' : cert.overall === 'warn' ? 'warn' : 'err'}>{t(`mpy.test.overall.${cert.overall}`)}</Badge>
      </DataRow>
    </dl>
  </div>
  <p class="muted note">{t('mpy.cert.note')}</p>
  <div class="row">
    <Button icon="download" onclick={() => void savePng()}>{t('mpy.cert.png')}</Button>
    <Button icon="save" onclick={saveJson}>{t('mpy.cert.json')}</Button>
    <Button icon="copy" onclick={() => void copyId()}>{t('mpy.cert.copy_id')}</Button>
    <Button variant="primary" icon="eye" onclick={() => (printOpen = true)}>{t('mpy.cert.print_view')}</Button>
  </div>
</Card>

<Dialog bind:open={printOpen} title={t('mpy.cert.print_title')} closeLabel={t('mpy.common.close')} size="lg">
  <article class="sheet">
    <header>
      <h2>{t('mpy.cert.sheet_title')}</h2>
      <p class="sid">{cert.id}</p>
    </header>
    <div class="top">
      {#if qrSrc}<img src={qrSrc} alt={t('mpy.cert.qr_alt', { id: cert.id })} width="150" height="150" />{/if}
      <table class="facts">
        <tbody>
          <tr><th scope="row">{t('mpy.cert.date')}</th><td>{date}</td></tr>
          <tr><th scope="row">{t('mpy.cert.chip')}</th><td>{cert.chip}</td></tr>
          <tr><th scope="row">MAC</th><td class="mono">{cert.mac ?? t('mpy.cert.unknown')}</td></tr>
          <tr><th scope="row">{t('mpy.cert.flash')}</th><td>{cert.flashMb === undefined ? t('mpy.cert.unknown') : `${cert.flashMb} MB`}</td></tr>
          <tr><th scope="row">{t('mpy.cert.firmware')}</th><td>{cert.firmware ?? t('mpy.cert.unknown')}</td></tr>
          <tr><th scope="row">{t('mpy.cert.result')}</th><td><strong>{t(`mpy.test.overall.${cert.overall}`)}</strong></td></tr>
        </tbody>
      </table>
    </div>
    <table class="res">
      <thead><tr><th scope="col">{t('mpy.cert.check')}</th><th scope="col">{t('mpy.cert.status')}</th><th scope="col">{t('mpy.cert.detail')}</th></tr></thead>
      <tbody>
        {#each cert.results as r (r.id)}
          <tr>
            <td>{t(`mpy.test.name.${r.id}`)}</td>
            <td>{t(`mpy.test.status.${r.status}`)}</td>
            <td>{t(r.summaryKey, r.params)}</td>
          </tr>
        {/each}
      </tbody>
    </table>
    <footer>{t('mpy.cert.sheet_footer')}</footer>
  </article>
  {#snippet footer()}
    <Button variant="ghost" onclick={() => (printOpen = false)}>{t('mpy.common.close')}</Button>
    <Button variant="primary" icon="send" onclick={print}>{t('mpy.cert.print')}</Button>
  {/snippet}
</Dialog>

<style>
  .cert {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-4);
    align-items: flex-start;
  }
  .qr {
    flex: none;
    padding: var(--s-2);
    border: 1px solid var(--border-strong);
    border-radius: var(--r-1);
    line-height: 0;
  }
  .qr img {
    display: block;
    image-rendering: pixelated;
  }
  .data {
    flex: 1 1 220px;
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
    margin: 0;
    min-width: 0;
  }
  .muted {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }
  .note {
    max-width: 60ch;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
  }

  /* The printable sheet looks like paper: system colours in a light scheme, independent of the app theme. */
  .sheet {
    color-scheme: light;
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
    padding: var(--s-5);
    border: 1px solid GrayText;
    border-radius: var(--r-1);
    background: Canvas;
    color: CanvasText;
    font-size: var(--fs-sm);
  }
  .sheet h2 {
    font-size: var(--fs-lg);
  }
  .sid {
    font-family: var(--font-mono);
    color: GrayText;
  }
  .top {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-5);
    align-items: flex-start;
  }
  .sheet table {
    border-collapse: collapse;
  }
  .facts th {
    padding: 2px var(--s-3) 2px 0;
    text-align: left;
    font-weight: 500;
    color: GrayText;
  }
  .res {
    width: 100%;
  }
  .res th,
  .res td {
    padding: var(--s-1) var(--s-2);
    border-bottom: 1px solid GrayText;
    text-align: left;
    vertical-align: top;
  }
  .sheet footer {
    color: GrayText;
    font-size: var(--fs-label);
  }

  @media print {
    :global(html.fn-printing body *) {
      visibility: hidden !important;
    }
    :global(html.fn-printing dialog) {
      position: static !important;
      max-height: none !important;
      overflow: visible !important;
      border: 0 !important;
      box-shadow: none !important;
      background: none !important;
    }
    :global(html.fn-printing .sheet),
    :global(html.fn-printing .sheet *) {
      visibility: visible !important;
    }
    :global(html.fn-printing .sheet) {
      position: absolute;
      inset: 0 0 auto 0;
      border: 0;
    }
  }
</style>

<script lang="ts">
  /**
   * The serial link to a board, drawn like the TX/RX LEDs of a USB-serial adapter instead of a generic status dot.
   * off: no board. idle: linked, RX lit. connecting: TX blinks. busy: TX and RX alternate (data moving). err: coral plug.
   */
  interface Props {
    state: 'off' | 'idle' | 'connecting' | 'busy' | 'err';
    /** Visible text, e.g. "Conectada". Also the accessible name. */
    label: string;
    /** Secondary readout, e.g. the chip or the port. */
    detail?: string;
    /** Hide the text on narrow layouts (it stays available to screen readers). */
    compact?: boolean;
  }
  let { state, label, detail, compact = false }: Props = $props();
</script>

<span class="link {state}" class:compact role="img" aria-label={detail ? `${label}, ${detail}` : label}>
  <span class="plug" aria-hidden="true"></span>
  <span class="txt" aria-hidden="true">{label}</span>
  {#if detail}<span class="detail" aria-hidden="true">{detail}</span>{/if}
  <span class="trx" aria-hidden="true"><i class="tx"></i>TX<i class="rx"></i>RX</span>
</span>

<style>
  .link {
    display: inline-flex;
    align-items: center;
    gap: var(--s-2);
    height: 30px;
    padding: 0 var(--s-2) 0 9px;
    border-radius: var(--r-1);
    background: var(--surface-sunken);
    box-shadow: inset 0 0 0 1px var(--border-strong);
    font-size: var(--fs-sm);
    color: var(--text);
    white-space: nowrap;
  }
  .plug {
    position: relative;
    flex: none;
    width: 18px;
    height: 9px;
    border-radius: 4px;
    box-shadow: inset 0 0 0 1.3px var(--text-2);
  }
  .plug::after {
    content: '';
    position: absolute;
    left: 5px;
    right: 5px;
    top: 3.5px;
    height: 2px;
    border-radius: 1px;
    background: var(--text-2);
  }
  .detail {
    font: 400 var(--fs-label) / 1 var(--font-mono);
    color: var(--text-2);
  }
  .trx {
    display: inline-grid;
    grid-template-columns: auto auto;
    gap: 1px 4px;
    align-items: center;
    padding-left: var(--s-2);
    border-left: 1px solid var(--border);
    font: 400 8.5px/1 var(--font-mono);
    color: var(--text-2);
  }
  .trx i {
    width: 5px;
    height: 5px;
    border-radius: 1px;
    background: var(--border-strong);
  }
  .off {
    background: transparent;
    color: var(--text-2);
  }
  .off .plug {
    opacity: 0.6;
  }
  .idle .rx {
    background: var(--ok);
    box-shadow: 0 0 6px var(--ok);
  }
  .connecting .tx {
    background: var(--accent);
    box-shadow: 0 0 6px var(--accent);
    animation: blink 0.8s steps(2, jump-none) infinite;
  }
  .busy .tx,
  .busy .rx {
    animation: blink 0.24s steps(2, jump-none) infinite;
  }
  .busy .tx {
    background: var(--accent);
    box-shadow: 0 0 6px var(--accent);
  }
  .busy .rx {
    background: var(--ok);
    box-shadow: 0 0 6px var(--ok);
    animation-delay: 0.12s;
  }
  .err {
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--err) 65%, transparent);
    color: var(--err);
  }
  .err .plug {
    box-shadow: inset 0 0 0 1.3px var(--err);
  }
  .err .plug::after {
    background: var(--err);
  }
  .compact .txt,
  .compact .detail {
    display: none;
  }
  @keyframes blink {
    50% {
      opacity: 0.25;
      box-shadow: none;
    }
  }
</style>

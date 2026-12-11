<script lang="ts">
  /**
   * Isometric SVG board used when WebGL is not available (or the 3D module fails to load). Drawn from boxes
   * projected with a plain isometric transform; the LED and the progress strip follow the session phase.
   */
  interface Props {
    chip?: string | undefined;
    formFactor?: 'devkit-wide' | 'devkit-narrow' | 'mini';
    phase?: 'idle' | 'connecting' | 'detected' | 'flashing' | 'verifying' | 'done' | 'error';
    /** 0..1 */
    progress?: number;
  }

  let { chip, formFactor = 'devkit-narrow', phase = 'idle', progress = 0 }: Props = $props();

  type Pt = [number, number, number];
  const C = Math.cos(Math.PI / 6);
  const S = 0.5;
  const OX = 250;
  const OY = 70;

  const dims = $derived(formFactor === 'devkit-wide' ? { L: 230, W: 112 } : formFactor === 'mini' ? { L: 150, W: 70 } : { L: 230, W: 84 });
  const T = 6;

  const P = (x: number, y: number, z = 0): string => `${(OX + (x - y) * C).toFixed(1)},${(OY + (x + y) * S - z).toFixed(1)}`;
  const poly = (pts: Pt[]): string => pts.map((p) => P(...p)).join(' ');

  interface Box {
    top: string;
    left: string;
    right: string;
  }
  function box(x: number, y: number, w: number, d: number, h: number, z0 = 0): Box {
    const z1 = z0 + h;
    return {
      top: poly([[x, y, z1], [x + w, y, z1], [x + w, y + d, z1], [x, y + d, z1]]),
      left: poly([[x, y + d, z0], [x + w, y + d, z0], [x + w, y + d, z1], [x, y + d, z1]]),
      right: poly([[x + w, y, z0], [x + w, y + d, z0], [x + w, y + d, z1], [x + w, y, z1]]),
    };
  }

  const pcb = $derived(box(0, 0, dims.L, dims.W, T));
  const shield = $derived(box(dims.L * 0.4, dims.W * 0.18, dims.L * 0.42, dims.W * 0.64, 7, T));
  const usb = $derived(box(-8, dims.W / 2 - 11, 22, 22, 8, T));
  const buttons = $derived([box(dims.L * 0.18, 5, 10, 8, 3, T), box(dims.L * 0.18, dims.W - 13, 10, 8, 3, T)]);
  const pinCount = $derived(Math.floor((dims.L - 40) / 9));
  const pinsA = $derived(Array.from({ length: pinCount }, (_, i) => box(24 + i * 9, 2.5, 5, 5, 6, T)));
  const pinsB = $derived(Array.from({ length: pinCount }, (_, i) => box(24 + i * 9, dims.W - 7.5, 5, 5, 6, T)));
  const antenna = $derived(
    `M${P(dims.L * 0.86, dims.W * 0.2, T + 0.5)} L${P(dims.L - 6, dims.W * 0.2, T + 0.5)} L${P(dims.L - 6, dims.W * 0.38, T + 0.5)} L${P(dims.L * 0.9, dims.W * 0.38, T + 0.5)} L${P(dims.L * 0.9, dims.W * 0.56, T + 0.5)} L${P(dims.L - 6, dims.W * 0.56, T + 0.5)} L${P(dims.L - 6, dims.W * 0.74, T + 0.5)} L${P(dims.L * 0.86, dims.W * 0.74, T + 0.5)}`,
  );
  const traces = $derived(
    [
      [14, dims.W / 2 - 5, dims.L * 0.4, dims.W / 2 - 5],
      [14, dims.W / 2 + 5, dims.L * 0.3, dims.W / 2 + 5],
      [dims.L * 0.3, dims.W / 2 + 5, dims.L * 0.3, dims.W * 0.8],
      [dims.L * 0.3, dims.W * 0.8, dims.L * 0.4, dims.W * 0.8],
    ].map(([x1, y1, x2, y2]) => `M${P(x1!, y1!, T + 0.4)} L${P(x2!, y2!, T + 0.4)}`).join(' '),
  );
  const ledPos = $derived(P(dims.L * 0.3, dims.W * 0.18, T + 1.5));
  const progressPath = $derived(`M${P(0, dims.W + 8, T)} L${P(dims.L * Math.min(1, Math.max(0, progress)), dims.W + 8, T)}`);
  const trackPath = $derived(`M${P(0, dims.W + 8, T)} L${P(dims.L, dims.W + 8, T)}`);
  const labelTransform = $derived(`matrix(${C} ${S} ${-C} ${S} ${OX + (dims.L * 0.44 - dims.W * 0.5) * C} ${OY + (dims.L * 0.44 + dims.W * 0.5) * S - T - 7})`);
  const ledState = $derived(phase === 'done' ? 'ok' : phase === 'error' ? 'err' : phase === 'flashing' || phase === 'verifying' || phase === 'connecting' ? 'busy' : 'off');
  const showProgress = $derived(phase === 'flashing' || phase === 'verifying');
</script>

<svg class="ill" viewBox="0 0 500 300" aria-hidden="true" focusable="false">
  <ellipse class="shadow" cx={OX + (dims.L - dims.W) * C * 0.5} cy={OY + (dims.L + dims.W) * S * 0.5 + 12} rx={(dims.L + dims.W) * 0.62} ry={(dims.L + dims.W) * 0.2} />
  <!-- PCB -->
  <polygon class="pcb-r" points={pcb.right} />
  <polygon class="pcb-l" points={pcb.left} />
  <polygon class="pcb-t" points={pcb.top} />
  <path class="trace" d={traces} />
  <path class="trace ant" d={antenna} />
  {#each pinsA as p, i (i)}
    <polygon class="gold-l" points={p.left} />
    <polygon class="gold-r" points={p.right} />
    <polygon class="gold-t" points={p.top} />
  {/each}
  {#each buttons as b, i (i)}
    <polygon class="btn-l" points={b.left} />
    <polygon class="btn-r" points={b.right} />
    <polygon class="btn-t" points={b.top} />
  {/each}
  <!-- USB-C -->
  <polygon class="metal-l" points={usb.left} />
  <polygon class="metal-r" points={usb.right} />
  <polygon class="metal-t" points={usb.top} />
  <!-- module -->
  <polygon class="metal-r" points={shield.right} />
  <polygon class="metal-l" points={shield.left} />
  <polygon class="metal-t" points={shield.top} />
  {#if chip}
    <text class="chiptext" transform={labelTransform} font-size="9.5">{chip}</text>
  {/if}
  <!-- LED -->
  <circle class="led {ledState}" cx={ledPos.split(',')[0]} cy={ledPos.split(',')[1]} r="3" />
  <!-- front pin row drawn last so it overlaps the PCB edge -->
  {#each pinsB as p, i (i)}
    <polygon class="gold-l" points={p.left} />
    <polygon class="gold-r" points={p.right} />
    <polygon class="gold-t" points={p.top} />
  {/each}
  {#if showProgress}
    <path class="track" d={trackPath} />
    <path class="fill" d={progressPath} />
  {/if}
</svg>

<style>
  .ill {
    width: 100%;
    height: 100%;
    max-height: 100%;
  }
  .shadow {
    fill: rgb(0 0 0 / 0.35);
  }
  .pcb-t {
    fill: #1b3a32;
    stroke: #254b41;
    stroke-width: 0.6;
  }
  .pcb-l {
    fill: #0f241e;
  }
  .pcb-r {
    fill: #0a1914;
  }
  .trace {
    fill: none;
    stroke: #3f8070;
    stroke-width: 1.2;
    stroke-linejoin: round;
    opacity: 0.8;
  }
  .ant {
    stroke: #4f9b86;
  }
  .gold-t {
    fill: #e2b447;
  }
  .gold-l {
    fill: #a8812a;
  }
  .gold-r {
    fill: #86651d;
  }
  .metal-t {
    fill: #b9c1c9;
    stroke: #d4dae0;
    stroke-width: 0.5;
  }
  .metal-l {
    fill: #8a939c;
  }
  .metal-r {
    fill: #6b747d;
  }
  .btn-t {
    fill: #2a2f35;
  }
  .btn-l {
    fill: #1b1f24;
  }
  .btn-r {
    fill: #14171b;
  }
  .chiptext {
    fill: #3b434b;
    font-family: var(--font-mono);
    font-weight: 500;
    letter-spacing: 0.04em;
  }
  .led {
    fill: #394a45;
    stroke: rgb(0 0 0 / 0.4);
    stroke-width: 0.6;
  }
  .led.ok {
    fill: var(--ok);
  }
  .led.err {
    fill: var(--err);
  }
  .led.busy {
    fill: var(--accent);
    animation: blink 0.9s steps(2, jump-none) infinite;
  }
  .track {
    fill: none;
    stroke: var(--border-strong);
    stroke-width: 5;
    stroke-linecap: round;
  }
  .fill {
    fill: none;
    stroke: var(--accent);
    stroke-width: 5;
    stroke-linecap: round;
  }
  @keyframes blink {
    50% {
      opacity: 0.35;
    }
  }
</style>

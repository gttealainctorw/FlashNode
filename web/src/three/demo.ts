// Dev-only demo: drives every state, chip, form factor, theme and option of the 3D stage.
import '@fontsource/ibm-plex-mono/500.css';
import '@fontsource/ibm-plex-mono/600.css';
import '@fontsource/ibm-plex-mono/700.css';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/600.css';
import './demo.css';
import { createBoardStage, formFactorForChip, isWebGLAvailable, type BoardStage, type FormFactor, type StageCallout, type StagePhase } from './stage';

const PHASES: StagePhase[] = ['idle', 'connecting', 'detected', 'flashing', 'verifying', 'done', 'error'];
const CHIPS = ['ESP32-D0WD-V3 (revision v3.1)', 'ESP32-S2', 'ESP32-S3 (QFN56) (revision v0.2)', 'ESP32-C3 (QFN32) (revision v0.4)', 'ESP32-C6', 'ESP32-H2', 'ESP32-C5', 'ESP32-P4', 'ESP8266'];
const FORMS: Array<FormFactor | 'auto'> = ['auto', 'devkit-wide', 'devkit-narrow', 'mini'];

const params = new URLSearchParams(location.search);
const root = document.getElementById('demo') as HTMLElement;
const qs = (k: string, d: string): string => params.get(k) ?? d;

let theme: 'dark' | 'light' = qs('theme', 'dark') === 'light' ? 'light' : 'dark';
let reduced = qs('reduced', '0') === '1';
let chip = qs('chip', CHIPS[2] as string);
let form: FormFactor | 'auto' = (qs('form', 'auto') as FormFactor | 'auto');
let phase = qs('phase', 'idle') as StagePhase;
let progress = Number(qs('progress', '0.6'));
let flashMB = Number(qs('flash', '8'));
let psramMB = Number(qs('psram', '2'));
let showCallouts = qs('callouts', '0') === '1';
let stage: BoardStage | undefined;
let timer = 0;

document.documentElement.dataset.theme = theme;

root.innerHTML = `
<div class="demo">
  <div class="demo__stage" id="stage"><canvas id="cv" aria-hidden="true"></canvas><div class="demo__overlay" id="ov"></div></div>
  <aside class="demo__panel" id="panel"></aside>
</div>`;
const stageEl = document.getElementById('stage') as HTMLElement;
const panel = document.getElementById('panel') as HTMLElement;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  const { class: cls, ...rest } = props as Record<string, unknown>;
  if (cls) e.className = String(cls);
  Object.assign(e, rest);
  e.append(...kids);
  return e;
}
function h2(text: string): HTMLElement {
  return el('h2', {}, text);
}

const status = el('div', { class: 'demo__status' });
const snapImg = el('img', { class: 'demo__snap', alt: 'snapshot' });
snapImg.hidden = true;
const phaseButtons = new Map<StagePhase, HTMLButtonElement>();

function calloutList(): StageCallout[] {
  const out: StageCallout[] = [
    { id: 'chip', anchor: 'module', text: `Chip ${chip.split(' ')[0]}`, tone: 'info' },
    { id: 'flash', anchor: 'flash', text: `Flash ${flashMB} MB`, tone: 'ok' },
    { id: 'usb', anchor: 'usb', text: 'USB nativo', tone: 'info' },
    { id: 'boot', anchor: 'boot', text: 'Botón BOOT', tone: 'warn' },
    { id: 'led', anchor: 'led', text: 'LED de usuario', tone: 'info' },
  ];
  if (phase === 'error') out.push({ id: 'err', anchor: 'module', text: 'Error al grabar', tone: 'err' });
  return out;
}

function pushState(): void {
  stage?.setState({ phase, chip, formFactor: form === 'auto' ? undefined : form, progress, flashSizeMB: flashMB, psramMB });
  stage?.setCallouts(showCallouts ? calloutList() : []);
  phaseButtons.forEach((b, p) => b.classList.toggle('on', p === phase));
  status.textContent = `phase  ${phase}\nchip   ${chip}\nform   ${form} -> ${form === 'auto' ? formFactorForChip(chip) : form}\nprogress ${progress.toFixed(2)}\nflash ${flashMB} MB  psram ${psramMB} MB\ntheme ${theme}  reduced ${reduced}`;
}

function mount(): void {
  stage?.dispose();
  const canvas = document.getElementById('cv') as HTMLCanvasElement;
  const overlay = document.getElementById('ov') as HTMLElement;
  stage = createBoardStage(canvas, overlay, { reducedMotion: reduced, theme });
  pushState();
}

function setPhase(p: StagePhase): void {
  phase = p;
  if (p === 'flashing' || p === 'verifying') progress = p === 'flashing' ? 0 : 0;
  pushState();
}

function play(): void {
  window.clearInterval(timer);
  showCallouts = false;
  setPhase('idle');
  const steps: Array<[number, () => void]> = [
    [800, () => setPhase('connecting')],
    [2600, () => { showCallouts = true; setPhase('detected'); }],
    [4800, () => { setPhase('flashing'); }],
    [13000, () => { progress = 0; setPhase('verifying'); }],
    [17000, () => setPhase('done')],
  ];
  steps.forEach(([ms, fn]) => window.setTimeout(fn, ms));
  let k = 0;
  timer = window.setInterval(() => {
    k += 1;
    if (phase === 'flashing') { progress = Math.min(1, k / 80); pushState(); }
    if (phase === 'verifying') { progress = Math.min(1, (k - 80) / 40); pushState(); }
  }, 100);
}

// ---- controls ---------------------------------------------------------------------
panel.append(h2('Fase'));
const phaseRow = el('div', { class: 'row' });
for (const p of PHASES) {
  const b = el('button', { type: 'button', textContent: p, onclick: () => setPhase(p) });
  phaseButtons.set(p, b);
  phaseRow.append(b);
}
panel.append(phaseRow, el('div', { class: 'row' }, el('button', { type: 'button', textContent: 'Reproducir flujo completo', onclick: play })));

const prog = el('input', { type: 'range', min: '0', max: '1', step: '0.01', value: String(progress), oninput: () => { progress = Number(prog.value); pushState(); } });
panel.append(h2('Progreso'), prog);

const chipSel = el('select', { onchange: () => { chip = chipSel.value; pushState(); } });
for (const c of CHIPS) chipSel.append(el('option', { value: c, textContent: c, selected: c === chip }));
const formSel = el('select', { onchange: () => { form = formSel.value as FormFactor | 'auto'; pushState(); } });
for (const f of FORMS) formSel.append(el('option', { value: f, textContent: f, selected: f === form }));
panel.append(h2('Chip'), chipSel, h2('Formato'), formSel);

const flashSel = el('select', { onchange: () => { flashMB = Number(flashSel.value); pushState(); } });
for (const v of [0, 2, 4, 8, 16, 32]) flashSel.append(el('option', { value: String(v), textContent: v ? `${v} MB` : 'sin dato', selected: v === flashMB }));
const psramSel = el('select', { onchange: () => { psramMB = Number(psramSel.value); pushState(); } });
for (const v of [0, 2, 8]) psramSel.append(el('option', { value: String(v), textContent: v ? `${v} MB` : 'sin PSRAM', selected: v === psramMB }));
panel.append(h2('Flash / PSRAM'), el('div', { class: 'row' }, flashSel, psramSel));

const cbCall = el('input', { type: 'checkbox', checked: showCallouts, onchange: () => { showCallouts = cbCall.checked; pushState(); } });
const cbRed = el('input', { type: 'checkbox', checked: reduced, onchange: () => { reduced = cbRed.checked; mount(); } });
panel.append(h2('Opciones'), el('label', {}, cbCall, 'Llamadas'), el('label', {}, cbRed, 'Movimiento reducido'));
const themeBtn = el('button', { type: 'button', textContent: 'Cambiar tema', onclick: () => {
  theme = theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  stage?.setTheme(theme);
  pushState();
} });
const snapBtn = el('button', { type: 'button', textContent: 'Snapshot PNG', onclick: async () => {
  try {
    const blob = await stage?.snapshot(1200, 800);
    if (!blob) return;
    snapImg.src = URL.createObjectURL(blob);
    snapImg.hidden = false;
    status.textContent += `\nsnapshot ${blob.size} bytes ${blob.type}`;
  } catch (e) { status.textContent += `\nsnapshot error: ${String(e)}`; }
} });
const remount = el('button', { type: 'button', textContent: 'Montar/desmontar x10', onclick: async () => {
  for (let i = 0; i < 10; i++) { mount(); await new Promise((r) => setTimeout(r, 120)); }
} });
panel.append(el('div', { class: 'row' }, themeBtn, snapBtn, remount), h2('Estado'), status, snapImg);

if (!isWebGLAvailable()) {
  status.textContent = 'WebGL no disponible';
}
new ResizeObserver(() => stage?.resize()).observe(stageEl);
mount();
if (params.get('play') === '1') play();
(window as unknown as { __stage: () => BoardStage | undefined; __set: (p: Record<string, unknown>) => void }).__stage = () => stage;
(window as unknown as { __set: (p: Record<string, unknown>) => void }).__set = (p) => {
  if (typeof p.phase === 'string') phase = p.phase as StagePhase;
  if (typeof p.chip === 'string') chip = p.chip;
  if (typeof p.form === 'string') form = p.form as FormFactor | 'auto';
  if (typeof p.progress === 'number') progress = p.progress;
  if (typeof p.callouts === 'boolean') showCallouts = p.callouts;
  if (typeof p.flash === 'number') flashMB = p.flash;
  if (typeof p.psram === 'number') psramMB = p.psram;
  pushState();
};

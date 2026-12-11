/** Maps the active session to what the 3D stage (or its SVG fallback) shows. */
import type { StageCallout, StagePhase } from '../three/stage';
import { board } from '../state/sessions.svelte';
import { t } from '../state/i18n.svelte';

export const stageView = {
  get phase(): StagePhase {
    return board.phase;
  },
  get chip(): string | undefined {
    return board.info?.chipName;
  },
  get progress(): number | undefined {
    const p = board.progress;
    return p && p.step === 'write' ? p.fraction : undefined;
  },
  get flashSizeMB(): number | undefined {
    const b = board.info?.flashBytes;
    return b ? Math.round(b / (1024 * 1024)) : undefined;
  },
  get psramMB(): number | undefined {
    return board.info?.psramMB;
  },
  get callouts(): StageCallout[] {
    const info = board.info;
    const phase = board.phase;
    if (!info) return [];
    const list: StageCallout[] = [];
    if (phase === 'detected' || phase === 'flashing' || phase === 'verifying' || phase === 'done') {
      if (info.flashBytes) list.push({ id: 'flash', anchor: 'flash', text: t('stage.callout.flash', { mb: Math.round(info.flashBytes / (1024 * 1024)) }), tone: 'info' });
      if (info.usb.bridge && /native/i.test(info.usb.bridge)) list.push({ id: 'usb', anchor: 'usb', text: t('stage.callout.native_usb'), tone: 'info' });
      if (info.psramMB) list.push({ id: 'psram', anchor: 'module', text: t('stage.callout.psram', { mb: info.psramMB }), tone: 'info' });
    }
    if (phase === 'done') list.push({ id: 'led', anchor: 'led', text: t('stage.callout.done'), tone: 'ok' });
    if (phase === 'error') list.push({ id: 'led', anchor: 'led', text: t('stage.callout.error'), tone: 'err' });
    return list;
  },
};

import { describe, expect, it } from 'vitest';
import { Eased, angleDiff, damp, easeOutCubic, wrapAngle } from './anim';
import { formFactorForChip, formatLabelLines, formatMB, parseChip } from './chips';
import { PCB_T, anchorPoints, boardSpec, footprints, pathLength, pinLayout, rectsOverlap, rectLeft, scatterPassives, tracePaths } from './layout';
import { StageModel, deriveTargets, ledLevel } from './model';
import { facesCamera, fitDistance, isInView, layoutCallouts, projectPoint, projectedHalfExtents } from './projection';
import { appendRibbon, emptyRibbon, roundedRectPath } from './ribbon';
import type { FormFactor } from './types';

describe('formFactorForChip', () => {
  it.each([
    ['ESP32', 'devkit-wide'],
    ['esp32', 'devkit-wide'],
    ['ESP32-D0WD-V3 (revision v3.1)', 'devkit-wide'],
    ['ESP32-S2', 'devkit-wide'],
    ['ESP32-S3', 'devkit-narrow'],
    ['ESP32-S3 (QFN56) (revision v0.2)', 'devkit-narrow'],
    ['ESP32-C3', 'mini'],
    ['esp32-c3 (qfn32)', 'mini'],
    ['ESP32-C6', 'devkit-narrow'],
    ['ESP32-H2', 'devkit-narrow'],
    ['ESP32-C5', 'devkit-narrow'],
    ['ESP32-P4', 'devkit-narrow'],
    ['ESP8266', 'devkit-narrow'],
    ['', 'devkit-narrow'],
    ['something else', 'devkit-narrow'],
  ] as [string, FormFactor][])('%s -> %s', (chip, ff) => {
    expect(formFactorForChip(chip)).toBe(ff);
  });
});

describe('chip label text', () => {
  it('parses loader descriptions', () => {
    expect(parseChip('ESP32-S3 (QFN56) (revision v0.2)')).toEqual({ family: 'ESP32-S3', variant: undefined, pkg: 'QFN56', revision: 'v0.2' });
    expect(parseChip('ESP32-D0WD-V3 (revision v3.1)')).toMatchObject({ family: 'ESP32', variant: 'D0WD-V3', revision: 'v3.1' });
    expect(parseChip('ESP32-C3')).toMatchObject({ family: 'ESP32-C3' });
    expect(parseChip(undefined)).toBeUndefined();
    expect(parseChip('  ')).toBeUndefined();
  });
  it('formats lines and memory', () => {
    const l = formatLabelLines('ESP32-S3 (QFN56) (revision v0.2)', 8, 2);
    expect(l).toEqual({ title: 'ESP32-S3', detail: 'QFN56', revision: 'REV v0.2', memory: 'FLASH 8 MB \u00B7 PSRAM 2 MB' });
    expect(formatLabelLines(undefined).title).toBe('ESP32');
    expect(formatMB(0.5)).toBe('512 KB');
    expect(formatMB(0)).toBeUndefined();
    expect(formatMB(NaN)).toBeUndefined();
    expect(formatMB(16)).toBe('16 MB');
  });
});

describe('StageModel', () => {
  it('derives the form factor from the chip unless one is forced', () => {
    const m = new StageModel();
    expect(m.state.formFactor).toBe('devkit-narrow');
    m.apply({ chip: 'ESP32-C3' });
    expect(m.state.formFactor).toBe('mini');
    m.apply({ formFactor: 'devkit-wide' });
    expect(m.state.formFactor).toBe('devkit-wide');
    m.apply({ chip: 'ESP32-S3' });
    expect(m.state.formFactor).toBe('devkit-wide');
    m.apply({ formFactor: undefined });
    expect(m.state.formFactor).toBe('devkit-narrow');
  });
  it('reports precise diffs and sanitises input', () => {
    const m = new StageModel();
    const d1 = m.apply({ phase: 'flashing', progress: 1.7 });
    expect(m.state.progress).toBe(1);
    expect(d1.phase && d1.progress).toBe(true);
    const d2 = m.apply({ progress: 1 });
    expect(d2.any).toBe(false);
    m.apply({ progress: NaN });
    expect(m.state.progress).toBe(0);
    m.apply({ flashSizeMB: -4, psramMB: 2 });
    expect(m.state.flashSizeMB).toBeUndefined();
    expect(m.state.psramMB).toBe(2);
    // @ts-expect-error invalid phase is ignored at runtime
    m.apply({ phase: 'nope' });
    expect(m.state.phase).toBe('flashing');
  });
  it('resets progress when a new task starts and completes it on done', () => {
    const m = new StageModel();
    m.apply({ phase: 'flashing', progress: 0.6 });
    m.apply({ phase: 'done' });
    expect(m.state.progress).toBe(1);
    m.apply({ phase: 'connecting' });
    expect(m.state.progress).toBe(0);
  });
});

describe('phase targets', () => {
  it('matches the spec table', () => {
    expect(deriveTargets('idle')).toMatchObject({ spin: true, cablePlugged: false, flow: 0, ring: 0 });
    expect(deriveTargets('connecting').cablePlugged).toBe(true);
    expect(deriveTargets('flashing')).toMatchObject({ flow: 1, ring: 1, flowDir: 1 });
    expect(deriveTargets('flashing').userLed.mode).toBe('blink');
    expect(deriveTargets('verifying')).toMatchObject({ sweep: 1, flowDir: -1 });
    expect(deriveTargets('done').userLed).toMatchObject({ mode: 'steady', tone: 'ok' });
    expect(deriveTargets('error').userLed).toMatchObject({ mode: 'steady', tone: 'err' });
    expect(deriveTargets('error').spin).toBe(false);
  });
  it('LED levels stay in range and blink', () => {
    const led = deriveTargets('flashing').userLed;
    const values = Array.from({ length: 200 }, (_, i) => ledLevel(led, i / 100));
    expect(Math.min(...values)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...values)).toBeLessThanOrEqual(1);
    expect(Math.max(...values)).toBeGreaterThan(0.9);
    expect(Math.min(...values)).toBeLessThan(0.1);
    expect(ledLevel(deriveTargets('done').userLed, 3.3)).toBe(1);
    expect(ledLevel(deriveTargets('idle').userLed, 1)).toBe(0);
  });
});

describe('animation helpers', () => {
  it('Eased reaches its target and can be retargeted mid-flight', () => {
    const e = new Eased(0);
    e.set(1, 500, easeOutCubic);
    expect(e.active).toBe(true);
    e.update(0.25);
    const mid = e.value;
    expect(mid).toBeGreaterThan(0.5);
    e.set(0, 400);
    expect(e.value).toBe(mid);
    while (e.update(0.05));
    expect(e.value).toBe(0);
    expect(e.active).toBe(false);
  });
  it('zero duration snaps', () => {
    const e = new Eased(0);
    e.set(1, 0);
    expect(e.value).toBe(1);
    expect(e.active).toBe(false);
  });
  it('damp converges and angles wrap', () => {
    let v = 0;
    for (let i = 0; i < 120; i++) v = damp(v, 1, 0.2, 1 / 60);
    expect(v).toBeGreaterThan(0.99);
    expect(wrapAngle(3 * Math.PI)).toBeCloseTo(Math.PI);
    expect(angleDiff(0.1, Math.PI * 2 - 0.1)).toBeCloseTo(0.2);
  });
});

describe('board layout', () => {
  const ffs: FormFactor[] = ['devkit-wide', 'devkit-narrow', 'mini'];
  it('pin layout follows the 2.54 mm pitch with the expected counts', () => {
    expect(pinLayout(boardSpec('devkit-wide'))).toHaveLength(2 * 19);
    expect(pinLayout(boardSpec('devkit-narrow'))).toHaveLength(2 * 22);
    expect(pinLayout(boardSpec('mini'))).toHaveLength(2 * 8);
    for (const ff of ffs) {
      const spec = boardSpec(ff);
      const row = pinLayout(spec).filter((p) => p.row === 0);
      for (let i = 1; i < row.length; i++) expect((row[i]?.x ?? 0) - (row[i - 1]?.x ?? 0)).toBeCloseTo(2.54, 3);
      // rows are centred and inside the board
      expect(row[0]?.x).toBeCloseTo(-(row[row.length - 1]?.x ?? 0), 3);
      expect(Math.abs(row[row.length - 1]?.x ?? 0)).toBeLessThan(spec.length / 2);
      expect(spec.pins.rowZ + 1.27).toBeLessThanOrEqual(spec.width / 2 + 0.01);
    }
  });
  it('large parts never overlap each other', () => {
    for (const ff of ffs) {
      const fp = footprints(boardSpec(ff));
      const names = Object.keys(fp);
      for (let i = 0; i < names.length; i++) {
        for (let j = i + 1; j < names.length; j++) {
          const a = fp[names[i] as string];
          const b = fp[names[j] as string];
          if (!a || !b) continue;
          // USB shells legitimately sit under the first millimetres of nothing; compare on the PCB only.
          expect(rectsOverlap(a, b), `${ff}: ${names[i]} vs ${names[j]}`).toBe(false);
        }
      }
    }
  });
  it('the module keeps its antenna past the shield and the board is symmetric in z', () => {
    for (const ff of ffs) {
      const s = boardSpec(ff);
      expect(s.module.antennaW).toBeGreaterThan(2.5);
      expect(s.module.shieldW + s.module.antennaW).toBeLessThan(s.module.w);
      expect(s.module.z).toBe(0);
      expect(s.module.x + s.module.w / 2).toBeLessThanOrEqual(s.length / 2 + s.overhang + 0.001);
      expect(s.module.x + s.module.w / 2).toBeGreaterThan(s.length / 2 - 1);
    }
  });
  it('passives are deterministic and keep clear of big parts', () => {
    for (const ff of ffs) {
      const spec = boardSpec(ff);
      const a = scatterPassives(spec);
      const b = scatterPassives(spec);
      expect(a).toEqual(b);
      expect(a.length).toBeGreaterThan(ff === 'mini' ? 2 : 12);
      const fps = Object.values(footprints(spec));
      for (const p of a) {
        const r = { x: p.x, z: p.z, w: p.rot ? 0.9 : 1.7, d: p.rot ? 1.7 : 0.9 };
        expect(fps.some((f) => rectsOverlap(r, f))).toBe(false);
      }
    }
  });
  it('trace paths run from the USB end to the module', () => {
    for (const ff of ffs) {
      const spec = boardSpec(ff);
      const paths = tracePaths(spec);
      const primary = paths.filter((p) => p.kind === 0);
      expect(primary).toHaveLength(4);
      for (const p of primary) {
        const first = p.points[0];
        const last = p.points[p.points.length - 1];
        expect(first?.[0]).toBeCloseTo(spec.usb.backX, 3);
        expect(last?.[0]).toBeCloseTo(rectLeft(spec.module), 3);
        expect(pathLength(p.points)).toBeGreaterThan(3);
      }
      expect(paths.some((p) => p.kind === 1)).toBe(true);
    }
  });
  it('anchors exist for every callout target and sit above the PCB', () => {
    for (const ff of ffs) {
      const a = anchorPoints(boardSpec(ff));
      for (const k of ['module', 'flash', 'usb', 'led', 'antenna', 'pins', 'boot'] as const) {
        expect(a[k].y).toBeGreaterThan(PCB_T);
      }
    }
  });
});

describe('projection math', () => {
  // Orthographic-style matrix: x' = x/10, y' = y/10, w = 1
  const m = [0.1, 0, 0, 0, 0, 0.1, 0, 0, 0, 0, 0.1, 0, 0, 0, 0, 1];
  it('maps NDC to pixels with y flipped', () => {
    const p = projectPoint(m, 0, 0, 0, 800, 400);
    expect(p.x).toBeCloseTo(400);
    expect(p.y).toBeCloseTo(200);
    const q = projectPoint(m, 10, 10, 0, 800, 400);
    expect(q.x).toBeCloseTo(800);
    expect(q.y).toBeCloseTo(0);
  });
  it('detects off-screen and behind-camera points', () => {
    expect(isInView(projectPoint(m, 0, 0, 0, 800, 400), 800, 400)).toBe(true);
    expect(isInView(projectPoint(m, 30, 0, 0, 800, 400), 800, 400)).toBe(false);
    expect(isInView({ x: 10, y: 10, w: -1, depth: 0.5 }, 800, 400)).toBe(false);
  });
  it('culls surfaces facing away', () => {
    expect(facesCamera([0, 0, 0], [0, 1, 0], [0, 10, 5])).toBe(true);
    expect(facesCamera([0, 0, 0], [0, -1, 0], [0, 10, 5])).toBe(false);
    expect(facesCamera([0, 0, 0], [-1, 0, 0], [10, 3, 0])).toBe(false);
  });
  it('fitDistance grows for wide content and narrow viewports', () => {
    const fov = (30 * Math.PI) / 180;
    const wide = fitDistance(40, 10, fov, 1.6);
    const narrow = fitDistance(40, 10, fov, 0.6);
    expect(narrow).toBeGreaterThan(wide);
    const ext = projectedHalfExtents(35, 12, 0, 0.6, 6);
    expect(ext.hx).toBeCloseTo(35);
    const rot = projectedHalfExtents(35, 12, Math.PI / 2, 0.6, 6);
    expect(rot.hx).toBeCloseTo(12);
  });
  it('lays out callouts inside the viewport without label overlaps', () => {
    const items = [
      { id: 'a', ax: 200, ay: 100, labelW: 90, visible: true },
      { id: 'b', ax: 210, ay: 104, labelW: 90, visible: true },
      { id: 'c', ax: 600, ay: 20, labelW: 120, visible: true },
      { id: 'd', ax: 400, ay: 200, labelW: 50, visible: false },
    ];
    const out = layoutCallouts(items, 800, 400);
    expect(out.map((o) => o.id)).toEqual(['a', 'b', 'c', 'd']);
    const a = out[0];
    const b = out[1];
    expect(a && b && Math.abs(a.ay + a.dy - (b.ay + b.dy))).toBeGreaterThanOrEqual(27.9);
    for (const o of out.filter((x) => x.visible)) {
      expect(o.ay + o.dy).toBeGreaterThanOrEqual(0);
      expect(o.ay + o.dy).toBeLessThanOrEqual(400);
    }
    expect(out[0]?.side).toBe('left');
    expect(out[2]?.side).toBe('right');
  });
  it('flips a label to the side with room', () => {
    const [p] = layoutCallouts([{ id: 'x', ax: 20, ay: 200, labelW: 150, visible: true }], 400, 300);
    expect(p?.side).toBe('right');
  });
});

describe('ribbon geometry', () => {
  it('builds a mitred strip with consistent attributes', () => {
    const r = emptyRibbon();
    const len = appendRibbon(r, [[0, 0], [10, 0], [10, 10]], 1, 0.1, 0, 0.5);
    expect(len).toBeCloseTo(20);
    expect(r.positions.length / 3).toBe(6);
    expect(r.s.length).toBe(6);
    expect(r.indices.length).toBe(12);
    expect(Math.max(...r.s)).toBeCloseTo(20);
    expect(r.sr[0]).toBeCloseTo(20);
    // corner vertices are pushed outwards by the mitre (width 1 -> offset > 0.5)
    expect(Math.hypot((r.positions[6] ?? 0) - 10, (r.positions[8] ?? 0) - 0)).toBeGreaterThan(0.5);
  });
  it('closed rounded rectangles start at the top centre', () => {
    const p = roundedRectPath(5, 5, 20, 10, 2);
    expect(p[0]).toEqual([5, 0]);
    expect(p[p.length - 1]).toEqual([5, 0]);
    const r = emptyRibbon();
    const len = appendRibbon(r, p, 0.4, 0, 2, 0);
    expect(len).toBeGreaterThan(55);
    expect(len).toBeLessThan(60);
  });
});

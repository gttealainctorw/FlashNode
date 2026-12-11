import { describe, expect, it, vi } from 'vitest';
import type { EngineApi } from './engine';
import { createBoardStageWith, formFactorForChip, isWebGLAvailable, type EngineLoader } from './stage';

function fakeEngine(): EngineApi & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    apply: (s) => void calls.push(`apply:${s.phase}:${s.formFactor}`),
    setCallouts: (c) => void calls.push(`callouts:${c.length}`),
    setTheme: (t) => void calls.push(`theme:${t}`),
    resize: () => void calls.push('resize'),
    snapshot: () => Promise.resolve(new Blob(['x'], { type: 'image/png' })),
    dispose: () => void calls.push('dispose'),
  };
}
const canvas = () => ({ dataset: {} as Record<string, string>, dispatchEvent: () => true }) as unknown as HTMLCanvasElement;
const overlay = {} as HTMLElement;
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('createBoardStage facade', () => {
  it('never throws without a DOM and reports no WebGL', () => {
    expect(isWebGLAvailable()).toBe(false);
    expect(formFactorForChip('ESP32-C3')).toBe('mini');
  });

  it('queues updates made before the engine is ready and replays them', async () => {
    const engine = fakeEngine();
    const loader: EngineLoader = () => Promise.resolve(engine);
    const stage = createBoardStageWith(loader, canvas(), overlay, { reducedMotion: true });
    stage.setState({ phase: 'detected', chip: 'ESP32-C3' });
    stage.setCallouts([{ id: 'a', anchor: 'usb', text: 'USB' }]);
    stage.setTheme('light');
    await flush();
    expect(engine.calls).toEqual(['theme:light', 'callouts:1', 'apply:detected:mini']);
    stage.setState({ phase: 'flashing', progress: 0.5 });
    stage.setState({ progress: 0.5 }); // no change -> no call
    expect(engine.calls.at(-1)).toBe('apply:flashing:mini');
    expect(engine.calls.filter((c) => c.startsWith('apply:flashing'))).toHaveLength(1);
  });

  it('disposes the engine, also when disposed before it finished loading', async () => {
    const engine = fakeEngine();
    let release!: (e: EngineApi) => void;
    const loader: EngineLoader = () => new Promise((r) => (release = r));
    const stage = createBoardStageWith(loader, canvas(), overlay, { reducedMotion: true });
    stage.dispose();
    stage.dispose();
    await flush();
    release(engine);
    await flush();
    expect(engine.calls).toEqual(['dispose']);
    stage.setState({ phase: 'done' }); // ignored after dispose
    await expect(stage.snapshot()).rejects.toThrow();
  });

  it('stays inert and flags the canvas when the engine cannot start', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const cv = canvas();
    const stage = createBoardStageWith(() => Promise.reject(new Error('no webgl')), cv, overlay, { reducedMotion: true });
    await flush();
    expect(cv.dataset.stage).toBe('unavailable');
    expect(() => stage.setState({ phase: 'flashing' })).not.toThrow();
    await expect(stage.snapshot()).rejects.toThrow('unavailable');
    stage.dispose();
    warn.mockRestore();
  });

  it('snapshot is forwarded with clamped sizes', async () => {
    const engine = fakeEngine();
    const spy = vi.spyOn(engine, 'snapshot');
    const stage = createBoardStageWith(() => Promise.resolve(engine), canvas(), overlay, { reducedMotion: true });
    const blob = await stage.snapshot(100000, 2);
    expect(blob.type).toBe('image/png');
    expect(spy).toHaveBeenCalledWith(4096, 16);
  });
});

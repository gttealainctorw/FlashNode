// Public contract of the 3D stage (spec 2.2). Re-exported from ./stage.
export type StagePhase = 'idle' | 'connecting' | 'detected' | 'flashing' | 'verifying' | 'done' | 'error';
export type FormFactor = 'devkit-wide' | 'devkit-narrow' | 'mini';

export interface StageState {
  phase: StagePhase;
  /** Chip as reported by the loader, e.g. "ESP32-S3". */
  chip?: string;
  /** Defaults to the form factor that matches the chip. */
  formFactor?: FormFactor;
  /** 0..1 (flashing / verifying). */
  progress?: number;
  flashSizeMB?: number;
  psramMB?: number;
}

export type CalloutAnchor = 'module' | 'flash' | 'usb' | 'led' | 'antenna' | 'pins' | 'boot';
export type CalloutTone = 'info' | 'ok' | 'warn' | 'err';

export interface StageCallout {
  id: string;
  anchor: CalloutAnchor;
  text: string;
  tone?: CalloutTone;
}

export type StageTheme = 'dark' | 'light';

export interface StageOptions {
  reducedMotion?: boolean;
  theme?: StageTheme;
}

export interface BoardStage {
  setState(s: Partial<StageState>): void;
  setCallouts(c: StageCallout[]): void;
  setTheme(t: StageTheme): void;
  resize(): void;
  /** PNG for labels / sharing. */
  snapshot(width?: number, height?: number): Promise<Blob>;
  dispose(): void;
}

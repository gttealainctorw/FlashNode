// Camera rig: product-shot framing, pose per phase, mouse parallax.
import { PerspectiveCamera, Vector3 } from 'three';
import { clamp, damp, lerp } from './anim';
import type { Pose } from './model';
import { fitDistance, projectedHalfExtents } from './projection';

export const FOV_DEG = 26;
export const BASE_YAW = 0.42;

const POSE_ELEV: Record<Pose, number> = { idle: 0.6, work: 0.67, settled: 0.55 };
const POSE_ZOOM: Record<Pose, number> = { idle: 1, work: 1, settled: 0.97 };

export interface RigDims {
  halfL: number;
  halfW: number;
  height: number;
}

export interface RigInput {
  pose: Pose;
  /** 1 while the turntable spins, 0 when the board holds a fixed pose. */
  spinWeight: number;
  yaw: number;
  aspect: number;
  /** Jump straight to the target (resize, reduced motion, first frame). */
  snap: boolean;
}

export class CameraRig {
  readonly camera = new PerspectiveCamera(FOV_DEG, 1, 5, 1500);
  /** Normalised pointer position -1..1 (set by the engine). */
  parallax = { x: 0, y: 0 };
  dims: RigDims = { halfL: 35, halfW: 13, height: 12 };
  private elev = POSE_ELEV.idle;
  private zoom = 1;
  private dist = 140;
  private px = 0;
  private py = 0;
  private readonly target = new Vector3(0, 0.8, 0);

  /** Advances the rig and updates the camera. Returns true while it is still moving. */
  update(dt: number, input: RigInput): boolean {
    const { pose, spinWeight, yaw, aspect, snap } = input;
    const tau = snap ? 0 : 0.45;
    const before = this.dist + this.elev * 100 + this.zoom * 100 + this.px * 100 + this.py * 100;
    this.elev = damp(this.elev, POSE_ELEV[pose], tau, dt);
    this.zoom = damp(this.zoom, POSE_ZOOM[pose], tau, dt);
    this.px = damp(this.px, clamp(this.parallax.x, -1, 1), snap ? 0 : 0.3, dt);
    this.py = damp(this.py, clamp(this.parallax.y, -1, 1), snap ? 0 : 0.3, dt);

    const { halfL, halfW, height } = this.dims;
    const R = Math.hypot(halfL, halfW);
    const spin = { hx: R, hy: R * Math.sin(this.elev) + height * Math.cos(this.elev) };
    const work = projectedHalfExtents(halfL, halfW, yaw, this.elev, height);
    const wantDist =
      fitDistance(lerp(work.hx, spin.hx, spinWeight), lerp(work.hy, spin.hy, spinWeight), (FOV_DEG * Math.PI) / 180, aspect, 1.2) *
      this.zoom;
    this.dist = damp(this.dist, wantDist, snap ? 0 : 0.5, dt);

    const az = this.px * 0.1;
    const el = this.elev + this.py * 0.05;
    const c = Math.cos(el);
    this.camera.position.set(Math.sin(az) * c * this.dist, Math.sin(el) * this.dist + this.target.y, Math.cos(az) * c * this.dist);
    this.camera.aspect = aspect;
    this.camera.near = Math.max(5, this.dist * 0.2);
    this.camera.far = this.dist * 6 + 400;
    this.camera.lookAt(this.target);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    const after = this.dist + this.elev * 100 + this.zoom * 100 + this.px * 100 + this.py * 100;
    return Math.abs(after - before) > 0.002 || Math.abs(this.dist - wantDist) > 0.05;
  }
}

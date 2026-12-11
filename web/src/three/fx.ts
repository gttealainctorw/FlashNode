// Light effects: pulses travelling along the traces (custom GLSL), progress ring, verify sweep and LED glow.
import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  type Texture,
  Uint32BufferAttribute,
} from 'three';
import { PCB_T, tracePaths, type BoardSpec } from './layout';
import type { Resources } from './resources';
import { appendRibbon, emptyRibbon, roundedRectPath, type RibbonArrays } from './ribbon';

function ribbonGeometry(r: RibbonArrays, extra: Record<string, number[]>): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(r.positions, 3));
  for (const [k, v] of Object.entries(extra)) g.setAttribute(k, new Float32BufferAttribute(v, 1));
  g.setIndex(new Uint32BufferAttribute(r.indices, 1));
  return g;
}

// ---------------------------------------------------------------------------------------------
// Pulses along the traces
// ---------------------------------------------------------------------------------------------

const TRACE_VERT = /* glsl */ `
attribute float aS;
attribute float aSr;
attribute float aKind;
attribute float aSeed;
varying float vS;
varying float vSr;
varying float vKind;
varying float vSeed;
void main() {
  vS = aS; vSr = aSr; vKind = aKind; vSeed = aSeed;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const TRACE_FRAG = /* glsl */ `
uniform float uPhase;   // mm travelled by the pulse train
uniform float uDir;     // +1: usb -> module, -1: module -> usb
uniform float uFlow;    // pulse energy 0..1
uniform float uBase;    // constant glow of energised traces
uniform float uSpacing; // mm between pulses
uniform vec3 uColor;
varying float vS;
varying float vSr;
varying float vKind;
varying float vSeed;
void main() {
  float u = uDir > 0.0 ? vS : vSr;
  // Fan-out lines start later than the main lanes, as if the signal reached them after the module.
  float off = vKind > 0.5 ? 9.0 + vSeed * 6.0 : vSeed * 2.5;
  float q = fract((uPhase - u - off) / uSpacing);
  float head = smoothstep(0.0, 0.035, q);
  float trail = exp(-q * 5.5) * head;
  float k = vKind > 0.5 ? 0.55 : 1.0;
  float glow = uBase * (vKind > 0.5 ? 0.35 : 1.0) + uFlow * trail * k;
  // Soften the first and last millimetres so pulses appear to emerge from the pads.
  float edge = smoothstep(0.0, 1.2, u) ;
  gl_FragColor = vec4(uColor, min(1.0, glow * 1.6) * (0.35 + 0.65 * edge));
  #include <colorspace_fragment>
}
`;

export interface TraceFx {
  mesh: Mesh;
  material: ShaderMaterial;
  /** Advances the pulse train and sets intensities. */
  update(dt: number, flow: number, dir: 1 | -1, speed: number, base: number, color: Color): void;
}

export function createTraceFx(spec: BoardSpec, res: Resources): TraceFx {
  const arr = emptyRibbon();
  tracePaths(spec).forEach((p, i) => {
    appendRibbon(arr, p.points, p.width * 1.15, PCB_T + 0.04, p.kind, ((i * 37) % 11) / 11);
  });
  const geometry = res.track(ribbonGeometry(arr, { aS: arr.s, aSr: arr.sr, aKind: arr.kind, aSeed: arr.seed }));
  const material = res.track(
    new ShaderMaterial({
      vertexShader: TRACE_VERT,
      fragmentShader: TRACE_FRAG,
      uniforms: {
        uPhase: { value: 0 },
        uDir: { value: 1 },
        uFlow: { value: 0 },
        uBase: { value: 0 },
        uSpacing: { value: 11 },
        uColor: { value: new Color('#FFB020') },
      },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
  );
  const mesh = new Mesh(geometry, material);
  mesh.renderOrder = 2;
  mesh.frustumCulled = false;
  const u = material.uniforms as Record<string, { value: unknown }>;
  return {
    mesh,
    material,
    update(dt, flow, dir, speed, base, color) {
      u.uPhase!.value = (u.uPhase!.value as number) + dt * speed;
      u.uDir!.value = dir;
      u.uFlow!.value = flow;
      u.uBase!.value = base;
      (u.uColor!.value as Color).copy(color);
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Progress ring
// ---------------------------------------------------------------------------------------------

const RING_VERT = /* glsl */ `
attribute float aS;
attribute float aSr;
varying float vF;
void main() {
  vF = aS / (aS + aSr);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const RING_FRAG = /* glsl */ `
uniform float uProgress;
uniform float uShow;
uniform float uTime;
uniform vec3 uColor;
varying float vF;
void main() {
  float lit = 1.0 - smoothstep(uProgress - 0.004, uProgress + 0.004, vF);
  float d = vF - uProgress;
  float head = exp(-abs(d) * 90.0) * step(0.001, uProgress) * (0.55 + 0.45 * sin(uTime * 8.0));
  float shimmer = 0.88 + 0.12 * sin(vF * 150.0 - uTime * 6.0);
  float a = (0.16 + lit * 0.84 * shimmer + head * 0.9) * uShow;
  gl_FragColor = vec4(uColor, a);
  #include <colorspace_fragment>
}
`;

export interface RingFx {
  mesh: Mesh;
  material: ShaderMaterial;
  update(time: number, progress: number, show: number, color: Color): void;
}

export function createRingFx(cx: number, cz: number, w: number, d: number, res: Resources): RingFx {
  const arr = emptyRibbon();
  appendRibbon(arr, roundedRectPath(cx, cz, w, d, 1.8, 10), 0.34, PCB_T + 0.06, 2, 0);
  const geometry = res.track(ribbonGeometry(arr, { aS: arr.s, aSr: arr.sr }));
  const material = res.track(
    new ShaderMaterial({
      vertexShader: RING_VERT,
      fragmentShader: RING_FRAG,
      uniforms: {
        uProgress: { value: 0 },
        uShow: { value: 0 },
        uTime: { value: 0 },
        uColor: { value: new Color('#FFB020') },
      },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    }),
  );
  const mesh = new Mesh(geometry, material);
  mesh.renderOrder = 3;
  mesh.frustumCulled = false;
  const u = material.uniforms as Record<string, { value: unknown }>;
  return {
    mesh,
    material,
    update(time, progress, show, color) {
      u.uTime!.value = time;
      u.uProgress!.value = progress;
      u.uShow!.value = show;
      (u.uColor!.value as Color).copy(color);
      mesh.visible = show > 0.003;
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Verify sweep (light band running over the shield)
// ---------------------------------------------------------------------------------------------

const SWEEP_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SWEEP_FRAG = /* glsl */ `
uniform float uPos;
uniform float uAmp;
uniform vec3 uColor;
varying vec2 vUv;
void main() {
  float x = vUv.x + (vUv.y - 0.5) * 0.35;
  float band = exp(-pow((x - uPos) * 5.5, 2.0));
  float core = exp(-pow((x - uPos) * 16.0, 2.0));
  float a = (band * 0.42 + core * 0.55) * uAmp;
  gl_FragColor = vec4(uColor, a);
  #include <colorspace_fragment>
}
`;

export interface SweepFx {
  mesh: Mesh;
  material: ShaderMaterial;
  update(pos: number, amp: number, color: Color): void;
}

export function createSweepFx(w: number, d: number, res: Resources): SweepFx {
  const geometry = res.track(new PlaneGeometry(w, d));
  geometry.rotateX(-Math.PI / 2);
  const material = res.track(
    new ShaderMaterial({
      vertexShader: SWEEP_VERT,
      fragmentShader: SWEEP_FRAG,
      uniforms: { uPos: { value: -1 }, uAmp: { value: 0 }, uColor: { value: new Color('#ffffff') } },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    }),
  );
  const mesh = new Mesh(geometry, material);
  mesh.renderOrder = 4;
  mesh.visible = false;
  const u = material.uniforms as Record<string, { value: unknown }>;
  return {
    mesh,
    material,
    update(pos, amp, color) {
      u.uPos!.value = pos;
      u.uAmp!.value = amp;
      (u.uColor!.value as Color).copy(color);
      mesh.visible = amp > 0.003;
    },
  };
}

// ---------------------------------------------------------------------------------------------
// LED glow sprite
// ---------------------------------------------------------------------------------------------

export interface GlowSprite {
  sprite: Sprite;
  set(color: Color, level: number, size: number): void;
}

export function createGlowSprite(map: Texture, res: Resources): GlowSprite {
  const material = res.track(
    new SpriteMaterial({ map, color: 0xffffff, transparent: true, depthWrite: false, blending: AdditiveBlending, opacity: 0 }),
  );
  const sprite = new Sprite(material);
  sprite.renderOrder = 5;
  sprite.visible = false;
  return {
    sprite,
    set(color, level, size) {
      material.color.copy(color);
      material.opacity = Math.min(1, level);
      sprite.scale.setScalar(size);
      sprite.visible = level > 0.01;
    },
  };
}

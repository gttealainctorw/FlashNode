// Studio lighting: PMREM room reflections, key/rim lights, floor light pool. Theme-aware.
import {
  AmbientLight,
  Color,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  PCFShadowMap,
  PMREMGenerator,
  PlaneGeometry,
  type Scene,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { lerp } from './anim';
import { FLOOR_OFFSET } from './board';
import type { Resources } from './resources';

interface ThemeLook {
  env: number;
  key: number;
  keyColor: string;
  rim: number;
  rimColor: string;
  hemi: number;
  exposure: number;
    pool: number;
}

const DARK: ThemeLook = { env: 1.0, key: 2.6, keyColor: '#ffffff', rim: 2.4, rimColor: '#e4ebf5', hemi: 0.15, exposure: 1.05, pool: 0.07 };
const LIGHT: ThemeLook = { env: 1.1, key: 2.3, keyColor: '#ffffff', rim: 1.2, rimColor: '#ffffff', hemi: 0.4, exposure: 0.98, pool: 0 };

export interface Studio {
  setThemeMix(mix: number): void;
  dispose(): void;
}

export function createStudio(renderer: WebGLRenderer, scene: Scene, glow: Texture, res: Resources): Studio {
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  const pmrem = new PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const envRT = pmrem.fromScene(room, 0.035);
  scene.environment = envRT.texture;
  room.dispose();
  pmrem.dispose();
  res.track({ dispose: () => envRT.dispose() });

  const key = new DirectionalLight(0xffffff, 2.5);
  key.position.set(-46, 88, 58);
  key.castShadow = true;
  key.shadow.mapSize.set(1536, 1536);
  const sc = key.shadow.camera;
  sc.left = -62;
  sc.right = 62;
  sc.top = 48;
  sc.bottom = -48;
  sc.near = 20;
  sc.far = 260;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.06;
  key.shadow.radius = 3;
  key.target.position.set(0, 0, 0);
  scene.add(key, key.target);
  res.track({ dispose: () => key.shadow.dispose() });

  const rim = new DirectionalLight(0xffffff, 3);
  rim.position.set(62, 34, -70);
  scene.add(rim);

  const hemi = new HemisphereLight(0xdfe8ff, 0x1a1c20, 0.2);
  scene.add(hemi);
  const amb = new AmbientLight(0xffffff, 0.0);
  scene.add(amb);

  // Soft pool of light on the "bench" so the dark board separates from a dark page.
  const poolGeo = res.track(new PlaneGeometry(1, 1));
  poolGeo.rotateX(-Math.PI / 2);
  const poolMat = res.track(new MeshBasicMaterial({ map: glow, color: 0xdfe6ee, transparent: true, opacity: 0.1, depthWrite: false }));
  const pool = new Mesh(poolGeo, poolMat);
  pool.scale.set(190, 1, 150);
  pool.position.y = -FLOOR_OFFSET - 0.1;
  pool.renderOrder = -3;
  scene.add(pool);

  const keyC = new Color();
  const rimC = new Color();

  return {
    setThemeMix(mix) {
      const m = Math.min(1, Math.max(0, mix));
      scene.environmentIntensity = lerp(DARK.env, LIGHT.env, m);
      key.intensity = lerp(DARK.key, LIGHT.key, m);
      rim.intensity = lerp(DARK.rim, LIGHT.rim, m);
      hemi.intensity = lerp(DARK.hemi, LIGHT.hemi, m);
      keyC.set(DARK.keyColor).lerp(new Color(LIGHT.keyColor), m);
      rimC.set(DARK.rimColor).lerp(new Color(LIGHT.rimColor), m);
      key.color.copy(keyC);
      rim.color.copy(rimC);
      renderer.toneMappingExposure = lerp(DARK.exposure, LIGHT.exposure, m);
      poolMat.opacity = lerp(DARK.pool, LIGHT.pool, m);
    },
    dispose() {
      scene.remove(key, key.target, rim, hemi, amb, pool);
    },
  };
}

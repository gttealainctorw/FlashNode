// PBR materials shared by the whole board.
import { Color, DoubleSide, MeshPhysicalMaterial, MeshStandardMaterial, type Texture } from 'three';
import type { Resources } from './resources';

export interface BoardMaterials {
  pcbSide: MeshStandardMaterial;
  gold: MeshStandardMaterial;
  steel: MeshPhysicalMaterial;
  steelDark: MeshStandardMaterial;
  plasticBlack: MeshStandardMaterial;
  rubber: MeshStandardMaterial;
  ceramic: MeshStandardMaterial;
  icBody: MeshStandardMaterial;
  capTan: MeshStandardMaterial;
  resistor: MeshStandardMaterial;
  solder: MeshStandardMaterial;
  moduleSub: MeshStandardMaterial;
  button: MeshStandardMaterial;
  buttonCap: MeshStandardMaterial;
}

export function createMaterials(res: Resources, brushed: Texture): BoardMaterials {
  const t = <M extends { dispose(): void }>(m: M): M => res.track(m);
  return {
    pcbSide: t(new MeshStandardMaterial({ color: new Color('#5a5a49'), roughness: 0.72, metalness: 0 })),
    gold: t(new MeshStandardMaterial({ color: new Color('#e0b050'), roughness: 0.24, metalness: 1 })),
    steel: t(
      new MeshPhysicalMaterial({
        color: new Color('#8d949c'),
        roughness: 0.42,
        metalness: 1,
        anisotropy: 0.55,
        roughnessMap: brushed,
      }),
    ),
    steelDark: t(new MeshStandardMaterial({ color: new Color('#5d636a'), roughness: 0.5, metalness: 1 })),
    plasticBlack: t(new MeshStandardMaterial({ color: new Color('#0f1113'), roughness: 0.52, metalness: 0 })),
    rubber: t(new MeshStandardMaterial({ color: new Color('#08090a'), roughness: 0.94, metalness: 0, envMapIntensity: 0.35 })),
    ceramic: t(new MeshStandardMaterial({ color: new Color('#d8d6cd'), roughness: 0.6, metalness: 0 })),
    icBody: t(new MeshStandardMaterial({ color: new Color('#15181b'), roughness: 0.46, metalness: 0.05 })),
    capTan: t(new MeshStandardMaterial({ color: new Color('#a07d55'), roughness: 0.55, metalness: 0 })),
    resistor: t(new MeshStandardMaterial({ color: new Color('#0b0c0d'), roughness: 0.4, metalness: 0 })),
    solder: t(new MeshStandardMaterial({ color: new Color('#b9bdc2'), roughness: 0.3, metalness: 1 })),
    moduleSub: t(new MeshStandardMaterial({ color: new Color('#ffffff'), roughness: 0.5, metalness: 0, side: DoubleSide })),
    button: t(new MeshStandardMaterial({ color: new Color('#b6bcc3'), roughness: 0.35, metalness: 1 })),
    buttonCap: t(new MeshStandardMaterial({ color: new Color('#101214'), roughness: 0.38, metalness: 0 })),
  };
}

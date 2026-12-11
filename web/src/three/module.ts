// ESP RF module: substrate with antenna meander, metal shield with live engraved label.
import { CanvasTexture, Group, Mesh, MeshPhysicalMaterial, MeshStandardMaterial, NoColorSpace, PlaneGeometry, RepeatWrapping, SRGBColorSpace, type Texture } from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { LabelLines } from './chips';
import type { ModuleSpec } from './layout';
import { PCB_T } from './layout';
import type { BoardMaterials } from './materials';
import type { Resources } from './resources';
import { createSlab } from './slab';
import { drawModuleSubstrate, drawShieldLabel, shieldTextures } from './textures';

export interface ModulePart {
  group: Group;
  /** Height of the shield top above the PCB surface. */
  topY: number;
  setLabel(lines: LabelLines): void;
}

export function buildModule(
  m: ModuleSpec,
  mats: BoardMaterials,
  brushed: Texture,
  aniso: number,
  res: Resources,
): ModulePart {
  const group = new Group();
  group.name = 'esp-module';
  group.position.set(m.x, PCB_T, m.z);

  // Substrate: dark mask with exposed antenna meander and castellated pads.
  const subGeo = res.track(createSlab(m.w, m.d, m.subH, 0.5, 0.08));
  const subColor = res.track(new CanvasTexture(drawModuleSubstrate(m, 'color')));
  subColor.colorSpace = SRGBColorSpace;
  subColor.anisotropy = aniso;
  const subBump = res.track(new CanvasTexture(drawModuleSubstrate(m, 'bump')));
  subBump.colorSpace = NoColorSpace;
  const capMat = res.track(
    new MeshStandardMaterial({ map: subColor, bumpMap: subBump, bumpScale: 0.6, roughness: 0.42, metalness: 0.0 }),
  );
  const sub = new Mesh(subGeo, [capMat, mats.pcbSide]);
  sub.castShadow = true;
  sub.receiveShadow = true;
  group.add(sub);

  // Shield body.
  const shieldGeo = res.track(new RoundedBoxGeometry(m.shieldW, m.shieldH, m.shieldD, 4, 0.34));
  const shield = new Mesh(shieldGeo, mats.steel);
  shield.position.set(m.shieldDX, m.subH + m.shieldH / 2, 0);
  shield.castShadow = true;
  shield.receiveShadow = true;
  group.add(shield);

  // Engraved label plane on top.
  const labelGeo = res.track(new PlaneGeometry(m.shieldW - 0.7, m.shieldD - 0.7));
  labelGeo.rotateX(-Math.PI / 2);
  const brush = brushed.clone();
  brush.wrapS = brush.wrapT = RepeatWrapping;
  brush.repeat.set(2, 2);
  brush.needsUpdate = true;
  res.track(brush);
  const labelMat = res.track(
    new MeshPhysicalMaterial({
      color: 0xffffff,
      metalness: 1,
      roughness: 0.42,
      roughnessMap: brush,
      anisotropy: 0.5,
      bumpScale: 1.6,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );
  const label = new Mesh(labelGeo, labelMat);
  label.position.set(m.shieldDX, m.subH + m.shieldH + 0.004, 0);
  label.receiveShadow = true;
  group.add(label);

  const aspect = (m.shieldD - 0.7) / (m.shieldW - 0.7);
  const setLabel = (lines: LabelLines): void => {
    const art = drawShieldLabel(lines, aspect);
    const t = shieldTextures(art, aniso);
    if (labelMat.map) res.release(labelMat.map);
    if (labelMat.bumpMap) res.release(labelMat.bumpMap);
    labelMat.map = res.track(t.map);
    labelMat.bumpMap = res.track(t.bump);
    labelMat.needsUpdate = true;
  };

  return { group, topY: PCB_T + m.subH + m.shieldH, setLabel };
}

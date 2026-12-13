// Assembles the whole board for one form factor.
import {
  Color,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  Object3D,
  PlaneGeometry,
  type Texture,
} from 'three';
import { formatMB, type LabelLines } from './chips';
import { createGlowSprite, createRingFx, createSweepFx, createTraceFx, type GlowSprite, type RingFx, type SweepFx, type TraceFx } from './fx';
import {
  PCB_T,
  anchorPoints,
  boardExtents,
  boardSpec,
  scatterPassives,
  type BoardSpec,
} from './layout';
import type { BoardMaterials } from './materials';
import { buildModule, type ModulePart } from './module';
import {
  USB_CENTER_Y,
  buildButton,
  buildHeaders,
  buildLed,
  buildPassives,
  buildQfn,
  buildSoic,
  buildUsbCable,
  buildUsbReceptacle,
  type IcPart,
  type LedPart,
} from './parts';
import { Resources } from './resources';
import { createSlab } from './slab';
import { pcbTexture, shadowTexture, textureAspect } from './textures';
import type { CalloutAnchor, FormFactor } from './types';

export interface BoardContext {
  res: Resources;
  mats: BoardMaterials;
  brushed: Texture;
  glow: Texture;
  aniso: number;
}

/** Distance from the pivot to the floor (pin tips). */
export const FLOOR_OFFSET = 4.8;

export interface BoardModel {
  ff: FormFactor;
  spec: BoardSpec;
  /** Pivot: rotate `yaw` here. Its origin is the centre of the assembly, floor at y = -FLOOR_OFFSET. */
  root: Group;
  anchors: Record<CalloutAnchor, Object3D>;
  halfL: number;
  halfW: number;
  height: number;
  trace: TraceFx;
  ring: RingFx;
  sweep: SweepFx;
  setLabel(lines: LabelLines): void;
  setMemory(flashMB: number | undefined, psramMB: number | undefined): void;
  /** `slide` mm along x (0 = fully plugged, negative = withdrawn), `lift` mm above the port axis. */
  setCable(slide: number, lift: number): void;
  setLeds(power: number, user: number, userColor: Color, powerColor: Color): void;
  setExplode(k: number): void;
  setShadowOpacity(v: number): void;
  /** Releases everything this board created. */
  dispose(): void;
}

const CABLE_HIDE_AT = -62;

export function buildBoard(ff: FormFactor, ctx: BoardContext): BoardModel {
  const spec = boardSpec(ff);
  // Everything this board creates is tracked in its own bucket so it can be swapped for another form factor.
  const res = new Resources();
  const { mats } = ctx;
  const ext = boardExtents(spec);
  const root = new Group();
  root.name = `board-${ff}`;
  const content = new Group();
  content.position.set(-ext.centerX, 0, 0);
  root.add(content);

  // PCB.
  const pcbGeo = res.track(createSlab(spec.length, spec.width, PCB_T, spec.corner, 0.14));
  const color = res.track(pcbTexture(spec, 'color', ctx.aniso));
  const bump = res.track(pcbTexture(spec, 'bump', ctx.aniso));
  const pcbMat = res.track(
    new MeshPhysicalMaterial({
      map: color,
      bumpMap: bump,
      bumpScale: 1.4,
      roughness: 0.58,
      metalness: 0,
      clearcoat: 0.2,
      clearcoatRoughness: 0.5,
    }),
  );
  const pcb = new Mesh(pcbGeo, [pcbMat, mats.pcbSide]);
  pcb.receiveShadow = true;
  pcb.castShadow = true;
  pcb.name = 'pcb';
  content.add(pcb);

  // Light-weight shadow blob under the whole assembly (contact shadow).
  const shadowTex = res.track(shadowTexture(textureAspect(spec) * 0.92, 0.7));
  const shadowGeo = res.track(new PlaneGeometry(spec.length + 8 + spec.overhang * 1.2, spec.width + 8));
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = res.track(new MeshBasicMaterial({ map: shadowTex, transparent: true, opacity: 0.55, depthWrite: false, color: 0x000000 }));
  const shadow = new Mesh(shadowGeo, shadowMat);
  shadow.position.set(spec.overhang * 0.4, -FLOOR_OFFSET + 0.05, 0);
  shadow.renderOrder = -1;
  shadow.name = 'contact-shadow';
  content.add(shadow);

  // Exploded view: each layer lifts (or drops) by its own distance.
  const layers: { o: Object3D; dy: number; y0: number }[] = [];
  const layer = (o: Object3D, dy: number): Object3D => {
    layers.push({ o, dy, y0: o.position.y });
    return o;
  };
  let explodeK = 0;
  content.add(layer(buildHeaders(spec, mats, res), -11));
  content.add(layer(buildPassives(scatterPassives(spec), mats, res), 6));

  // USB receptacles.
  const usbDepth = spec.usb.backX - spec.usb.frontX;
  for (const z of spec.usb.zs) {
    const r = buildUsbReceptacle(usbDepth, mats, res);
    r.position.set(spec.usb.frontX, USB_CENTER_Y, z);
    content.add(layer(r, 8));
  }

  // USB-UART bridge and external memories.
  const flashLines = (flashMB: number | undefined): string[] => ['SPI FLASH', formatMB(flashMB)?.replace(' ', '') ?? 'FLASH'];
  let bridge: IcPart | undefined;
  if (spec.bridge) {
    bridge = buildQfn(spec.bridge.w, ['USB', 'UART'], mats, res);
    bridge.group.position.set(spec.bridge.x, 0, spec.bridge.z);
    content.add(layer(bridge.group, 10));
  }
  let flash: IcPart | undefined;
  let psram: IcPart | undefined;
  if (spec.flash) {
    flash = buildSoic(spec.flash.w, spec.flash.d, flashLines(undefined), mats, res);
    flash.group.position.set(spec.flash.x, 0, spec.flash.z);
    content.add(layer(flash.group, 10));
  }
  if (spec.psram) {
    psram = buildSoic(spec.psram.w, spec.psram.d, ['PSRAM'], mats, res);
    psram.group.position.set(spec.psram.x, 0, spec.psram.z);
    psram.group.visible = false;
    content.add(layer(psram.group, 10));
  }

  // Buttons and LEDs.
  const boot = buildButton(spec.button.w, spec.button.d, mats, res);
  boot.position.set(spec.button.boot.x, 0, spec.button.boot.z);
  const en = buildButton(spec.button.w, spec.button.d, mats, res);
  en.position.set(spec.button.en.x, 0, spec.button.en.z);
  content.add(layer(boot, 8), layer(en, 8));

  const powerLed: LedPart = buildLed(res, mats, new Color('#ff3b30'));
  powerLed.group.position.set(spec.led.power.x, 0, spec.led.power.z);
  const userLed: LedPart = buildLed(res, mats, new Color('#ffffff'));
  userLed.group.position.set(spec.led.user.x, 0, spec.led.user.z);
  content.add(layer(powerLed.group, 7), layer(userLed.group, 7));
  const powerGlow: GlowSprite = createGlowSprite(ctx.glow, res);
  const userGlow: GlowSprite = createGlowSprite(ctx.glow, res);
  powerGlow.sprite.position.set(spec.led.power.x, PCB_T + 1.0, spec.led.power.z);
  userGlow.sprite.position.set(spec.led.user.x, PCB_T + 1.0, spec.led.user.z);
  content.add(layer(powerGlow.sprite, 7), layer(userGlow.sprite, 7));

  // Module + FX that live on top of it.
  const module: ModulePart = buildModule(spec.module, mats, ctx.brushed, ctx.aniso, res);
  content.add(layer(module.group, 20));
  const m = spec.module;
  const sweep = createSweepFx(m.shieldW - 0.7, m.shieldD - 0.7, res);
  sweep.mesh.position.set(m.shieldDX, m.subH + m.shieldH + 0.02, 0);
  module.group.add(sweep.mesh);

  const ringInset = spec.ff === 'mini' ? 0.5 : 0.75;
  const ring = createRingFx(m.x, m.z, m.w + ringInset * 2, m.d + ringInset * 2, res);
  content.add(ring.mesh);

  const trace = createTraceFx(spec, res);
  content.add(trace.mesh);

  // Cable.
  const cable = buildUsbCable(mats, res);
  cable.group.position.set(spec.usb.frontX - 80, USB_CENTER_Y, spec.usb.zs[spec.usb.plugIndex] ?? 0);
  content.add(cable.group);

  // Callout anchors.
  const pts = anchorPoints(spec);
  const anchors = {} as Record<CalloutAnchor, Object3D>;
  for (const key of Object.keys(pts) as CalloutAnchor[]) {
    const o = new Object3D();
    o.name = `anchor-${key}`;
    o.position.set(pts[key].x, pts[key].y, pts[key].z);
    content.add(o);
    anchors[key] = o;
  }

  const setMemory = (flashMB: number | undefined, psramMB: number | undefined): void => {
    flash?.setMarking(flashLines(flashMB));
    if (psram) {
      psram.group.visible = !!psramMB;
      psram.setMarking(['PSRAM', formatMB(psramMB)?.replace(' ', '') ?? '']);
    }
  };

  const plugX = spec.usb.frontX;
  const setCable = (slide: number, lift: number): void => {
    cable.group.position.x = plugX + slide;
    cable.group.position.y = USB_CENTER_Y + lift + 8 * explodeK;
    cable.group.visible = slide > CABLE_HIDE_AT;
  };
  setCable(CABLE_HIDE_AT - 1, 0);

  const setLeds = (power: number, user: number, userColor: Color, powerColor: Color): void => {
    powerLed.material.emissive.copy(powerColor);
    powerLed.material.emissiveIntensity = power * 2.6;
    powerLed.material.color.copy(powerColor).multiplyScalar(0.25 + 0.5 * power);
    powerGlow.set(powerColor, power * 0.85, 5.5);
    userLed.material.emissive.copy(userColor);
    userLed.material.emissiveIntensity = user * 3.2;
    userLed.material.color.copy(userColor).multiplyScalar(0.22 + 0.5 * user);
    userGlow.set(userColor, user * 0.95, 7);
  };

  const height = module.topY + 4;
  return {
    ff,
    spec,
    root,
    anchors,
    halfL: ext.halfL,
    halfW: ext.halfW,
    height,
    trace,
    ring,
    sweep,
    setLabel: module.setLabel,
    setMemory,
    setCable,
    setLeds,
    setExplode: (k: number) => {
      explodeK = k;
      for (const l of layers) l.o.position.y = l.y0 + l.dy * k;
      ring.mesh.visible = k < 0.02;
      shadowMat.opacity = shadowMat.opacity;
    },
    setShadowOpacity: (v) => {
      shadowMat.opacity = v;
    },
    dispose: () => {
      root.removeFromParent();
      res.dispose();
    },
  };
}


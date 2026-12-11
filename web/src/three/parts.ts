// Small electronic parts: USB-C receptacle + cable plug, tact buttons, LEDs, IC packages, headers, passives.
import {
  BoxGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  Shape,
  TubeGeometry,
  Vector3,
  type BufferGeometry,
  type Material,
  type Texture,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { PCB_T, PITCH, type BoardSpec, type Passive } from './layout';
import type { BoardMaterials } from './materials';
import type { Resources } from './resources';
import { drawChipMarking } from './textures';

type Tracker = Resources;

function box(res: Tracker, w: number, h: number, d: number, r = 0.08, seg = 2): BufferGeometry {
  return res.track(r > 0 ? new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001)) : new BoxGeometry(w, h, d));
}

function mesh(geo: BufferGeometry, mat: Material, cast = true, receive = false): Mesh {
  const m = new Mesh(geo, mat);
  m.castShadow = cast;
  m.receiveShadow = receive;
  return m;
}

// ---------------------------------------------------------------------------------------------
// Pin headers
// ---------------------------------------------------------------------------------------------

export function buildHeaders(spec: BoardSpec, mats: BoardMaterials, res: Tracker): Group {
  const g = new Group();
  g.name = 'headers';
  const count = spec.pins.xs.length * 2;
  const plasticH = spec.pins.plastic ? 2.5 : 0;
  const below = 4.6;
  const above = spec.pins.plastic ? 2.9 : 2.6;
  const pinGeo = res.track(new BoxGeometry(0.64, below + PCB_T + plasticH + above, 0.64));
  const pins = new InstancedMesh(pinGeo, mats.gold, count);
  pins.castShadow = true;
  const m4 = new Matrix4();
  const y = -below + (below + PCB_T + plasticH + above) / 2;
  let i = 0;
  for (const sign of [-1, 1]) {
    for (const x of spec.pins.xs) {
      m4.makeTranslation(x, y, sign * spec.pins.rowZ);
      pins.setMatrixAt(i++, m4);
    }
  }
  pins.instanceMatrix.needsUpdate = true;
  g.add(pins);
  if (spec.pins.plastic) {
    const blockGeo = box(res, PITCH - 0.04, plasticH, PITCH - 0.04, 0.12, 2);
    const blocks = new InstancedMesh(blockGeo, mats.plasticBlack, count);
    blocks.castShadow = true;
    blocks.receiveShadow = true;
    i = 0;
    for (const sign of [-1, 1]) {
      for (const x of spec.pins.xs) {
        m4.makeTranslation(x, PCB_T + plasticH / 2, sign * spec.pins.rowZ);
        blocks.setMatrixAt(i++, m4);
      }
    }
    blocks.instanceMatrix.needsUpdate = true;
    g.add(blocks);
  } else {
    // Solder fillets on the bare pins.
    const cone = res.track(new CylinderGeometry(0.42, 0.95, 0.5, 14));
    const fillets = new InstancedMesh(cone, mats.solder, count);
    i = 0;
    for (const sign of [-1, 1]) {
      for (const x of spec.pins.xs) {
        m4.makeTranslation(x, PCB_T + 0.2, sign * spec.pins.rowZ);
        fillets.setMatrixAt(i++, m4);
      }
    }
    fillets.instanceMatrix.needsUpdate = true;
    g.add(fillets);
  }
  return g;
}

// ---------------------------------------------------------------------------------------------
// USB-C
// ---------------------------------------------------------------------------------------------

function stadium(w: number, h: number): Shape {
  const r = h / 2;
  const s = new Shape();
  s.moveTo(-w / 2 + r, -h / 2);
  s.lineTo(w / 2 - r, -h / 2);
  s.absarc(w / 2 - r, 0, r, -Math.PI / 2, Math.PI / 2, false);
  s.lineTo(-w / 2 + r, h / 2);
  s.absarc(-w / 2 + r, 0, r, Math.PI / 2, (Math.PI * 3) / 2, false);
  return s;
}

function stadiumTube(res: Tracker, w: number, h: number, wall: number, depth: number): BufferGeometry {
  const outer = stadium(w, h);
  outer.holes.push(stadium(w - wall * 2, h - wall * 2));
  const geo = new ExtrudeGeometry(outer, { depth, bevelEnabled: false, curveSegments: 14 });
  geo.rotateY(Math.PI / 2); // extrusion +z -> +x, shape x -> -z
  return res.track(geo);
}

function stadiumSolid(res: Tracker, w: number, h: number, depth: number): BufferGeometry {
  const geo = new ExtrudeGeometry(stadium(w, h), { depth, bevelEnabled: false, curveSegments: 14 });
  geo.rotateY(Math.PI / 2);
  return res.track(geo);
}

export const USB_CENTER_Y = PCB_T + 1.63;

/** Receptacle with its open end at x = 0 (facing -x), extruding along +x. Position it at `usb.frontX`. */
export function buildUsbReceptacle(depth: number, mats: BoardMaterials, res: Tracker): Group {
  const g = new Group();
  g.name = 'usb-receptacle';
  const shell = mesh(stadiumTube(res, 8.94, 3.26, 0.28, depth - 0.4), mats.steelDark, true, true);
  g.add(shell);
  const back = mesh(stadiumSolid(res, 8.94, 3.26, 0.4), mats.steelDark);
  back.position.x = depth - 0.4;
  g.add(back);
  // Contact tongue and gold contacts.
  const tongue = mesh(box(res, depth - 1.4, 0.7, 6.9, 0.05, 1), mats.plasticBlack, false);
  tongue.position.set((depth - 1.4) / 2 + 1.1, 0, 0);
  g.add(tongue);
  const contactGeo = res.track(new BoxGeometry(depth - 2.6, 0.06, 0.2));
  const contacts = new InstancedMesh(contactGeo, mats.gold, 24);
  const m4 = new Matrix4();
  let i = 0;
  for (const y of [0.36, -0.36]) {
    for (let k = 0; k < 12; k++) {
      m4.makeTranslation(1.6 + (depth - 2.6) / 2, y, -3.05 + k * 0.555);
      contacts.setMatrixAt(i++, m4);
    }
  }
  contacts.instanceMatrix.needsUpdate = true;
  g.add(contacts);
  // Board tabs.
  for (const z of [-3.6, 3.6]) {
    const tab = mesh(box(res, 1.6, 0.35, 0.9, 0, 1), mats.steelDark);
    tab.position.set(depth - 1.2, -1.63 + 0.17, z);
    g.add(tab);
  }
  return g;
}

export interface CableRig {
  /** Group whose origin is the junction between plug shell and overmold; slide it along x. */
  group: Group;
  /** Length of the plug shell (mm) inserted into the receptacle. */
  shellLength: number;
}

/** USB-C plug with overmold, strain relief and a cable that leaves the frame. +x points into the receptacle. */
export function buildUsbCable(mats: BoardMaterials, res: Tracker): CableRig {
  const g = new Group();
  g.name = 'usb-cable';
  const shellLength = 6.6;
  const shell = mesh(stadiumTube(res, 8.2, 2.42, 0.26, shellLength), mats.steel);
  g.add(shell);
  const core = mesh(box(res, shellLength - 1, 0.9, 6.6, 0.05, 1), mats.plasticBlack, false);
  core.position.set(shellLength / 2 + 0.4, 0, 0);
  g.add(core);
  // Matte dark overmold, kept short: the cable turns away from the camera right behind the plug.
  const mold = mesh(box(res, 11, 4.4, 9.2, 1.4, 4), mats.rubber);
  mold.position.set(-5.5, 0, 0);
  g.add(mold);
  const relief = new CylinderGeometry(1.7, 2.4, 5, 20, 1, false);
  relief.rotateZ(Math.PI / 2);
  const reliefMesh = mesh(res.track(relief), mats.rubber);
  reliefMesh.position.set(-13.5, 0, 0);
  g.add(reliefMesh);
  // Leaves towards the back (-z) and up, so it never crosses the module or its label.
  const curve = new CatmullRomCurve3(
    [
      new Vector3(-15, 0, 0),
      new Vector3(-21, 0, -1.5),
      new Vector3(-25, 1.5, -8),
      new Vector3(-27, 5, -19),
      new Vector3(-28, 12, -36),
      new Vector3(-30, 26, -64),
      new Vector3(-32, 44, -105),
    ],
    false,
    'catmullrom',
    0.5,
  );
  const tube = res.track(new TubeGeometry(curve, 70, 1.55, 14, false));
  g.add(mesh(tube, mats.rubber));
  return { group: g, shellLength };
}

// ---------------------------------------------------------------------------------------------
// Buttons, LEDs
// ---------------------------------------------------------------------------------------------

export function buildButton(w: number, d: number, mats: BoardMaterials, res: Tracker): Group {
  const g = new Group();
  const body = mesh(box(res, w, 1.0, d, 0.1, 2), mats.button, true, true);
  body.position.y = PCB_T + 0.5;
  g.add(body);
  const rad = Math.min(w, d) * 0.34;
  const capGeo = res.track(new CylinderGeometry(rad, rad * 1.04, 0.85, 28));
  const cap = mesh(capGeo, mats.buttonCap);
  cap.position.y = PCB_T + 1.0 + 0.4;
  g.add(cap);
  // Terminals.
  for (const s of [-1, 1]) {
    const t = mesh(box(res, 0.5, 0.3, d * 0.8, 0, 1), mats.solder, false);
    t.position.set(s * (w / 2 + 0.1), PCB_T + 0.15, 0);
    g.add(t);
  }
  return g;
}

export interface LedPart {
  group: Group;
  material: MeshStandardMaterial;
  worldGlowAnchor: Vector3;
}

export function buildLed(res: Tracker, mats: BoardMaterials, base: Color): LedPart {
  const g = new Group();
  const body = mesh(box(res, 2.0, 0.55, 1.25, 0.06, 1), mats.ceramic, true, true);
  body.position.y = PCB_T + 0.275;
  g.add(body);
  const material = res.track(
    new MeshStandardMaterial({ color: base.clone().multiplyScalar(0.25), emissive: base.clone(), emissiveIntensity: 0, roughness: 0.25, metalness: 0 }),
  );
  const lens = mesh(box(res, 1.2, 0.34, 0.85, 0.14, 2), material, false);
  lens.position.y = PCB_T + 0.55 + 0.1;
  g.add(lens);
  return { group: g, material, worldGlowAnchor: new Vector3(0, PCB_T + 0.9, 0) };
}

// ---------------------------------------------------------------------------------------------
// ICs
// ---------------------------------------------------------------------------------------------

export interface IcPart {
  group: Group;
  top: Mesh;
  setMarking(lines: string[]): void;
}

function markingMaterial(res: Tracker): MeshStandardMaterial {
  return res.track(new MeshStandardMaterial({ color: 0xffffff, roughness: 0.46, metalness: 0.05, bumpScale: -1.2 }));
}

function applyMarking(m: MeshStandardMaterial, lines: string[], w: number, d: number, res: Tracker, dot: boolean): void {
  const art = drawChipMarking(lines, w, d, dot);
  const next = new CanvasTexture(art.color);
  const bump = new CanvasTexture(art.bump);
  next.colorSpace = 'srgb';
  next.anisotropy = 4;
  bump.anisotropy = 4;
  for (const old of [m.map, m.bumpMap]) if (old) res.release(old as Texture);
  m.map = res.track(next);
  m.bumpMap = res.track(bump);
  m.needsUpdate = true;
}

/** SOIC-8 style package (flash / PSRAM). */
export function buildSoic(w: number, d: number, lines: string[], mats: BoardMaterials, res: Tracker): IcPart {
  const g = new Group();
  const bw = w - 0.4;
  const bd = d - 0.1;
  const body = mesh(box(res, bw, 1.4, bd, 0.07, 1), mats.icBody, true, true);
  body.position.y = PCB_T + 0.2 + 0.7;
  g.add(body);
  const topMat = markingMaterial(res);
  applyMarking(topMat, lines, bw * 0.96, bd * 0.96, res, true);
  const top = mesh(res.track(new PlaneGeometry(bw * 0.96, bd * 0.96)), topMat, false);
  top.rotation.x = -Math.PI / 2;
  top.position.y = PCB_T + 0.2 + 1.4 + 0.005;
  g.add(top);
  // Gull-wing leads.
  const lead = res.track(new BoxGeometry(0.5, 0.18, 0.5));
  const leads = new InstancedMesh(lead, mats.solder, 8);
  const m4 = new Matrix4();
  let i = 0;
  for (const side of [-1, 1]) {
    for (let k = 0; k < 4; k++) {
      m4.makeTranslation(-1.905 + k * 1.27 + 0.0, PCB_T + 0.09, side * (bd / 2 + 0.2));
      leads.setMatrixAt(i++, m4);
    }
  }
  leads.instanceMatrix.needsUpdate = true;
  g.add(leads);
  return {
    group: g,
    top,
    setMarking(next) {
      applyMarking(topMat, next, bw * 0.96, bd * 0.96, res, true);
    },
  };
}

/** QFN package with a marking (USB-UART bridge). */
export function buildQfn(size: number, lines: string[], mats: BoardMaterials, res: Tracker): IcPart {
  const g = new Group();
  const body = mesh(box(res, size, 0.85, size, 0.06, 1), mats.icBody, true, true);
  body.position.y = PCB_T + 0.45;
  g.add(body);
  const topMat = markingMaterial(res);
  applyMarking(topMat, lines, size * 0.92, size * 0.92, res, true);
  const top = mesh(res.track(new PlaneGeometry(size * 0.92, size * 0.92)), topMat, false);
  top.rotation.x = -Math.PI / 2;
  top.position.y = PCB_T + 0.45 + 0.43;
  g.add(top);
  return {
    group: g,
    top,
    setMarking(next) {
      applyMarking(topMat, next, size * 0.92, size * 0.92, res, true);
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Passives
// ---------------------------------------------------------------------------------------------

export function buildPassives(items: Passive[], mats: BoardMaterials, res: Tracker): Group {
  const g = new Group();
  const caps = items.filter((p) => p.kind === 0);
  const resis = items.filter((p) => p.kind === 1);
  const make = (list: Passive[], mat: Material): void => {
    if (!list.length) return;
    const geo = box(res, 1.6, 0.5, 0.8, 0.05, 1);
    const inst = new InstancedMesh(geo, mat, list.length);
    inst.castShadow = true;
    const m4 = new Matrix4();
    list.forEach((p, i) => {
      m4.makeRotationY(p.rot ? Math.PI / 2 : 0);
      m4.setPosition(p.x, PCB_T + 0.25, p.z);
      inst.setMatrixAt(i, m4);
    });
    inst.instanceMatrix.needsUpdate = true;
    g.add(inst);
  };
  make(caps, mats.capTan);
  make(resis, mats.resistor);
  // End terminations as one merged instanced set.
  const endGeo = box(res, 0.32, 0.52, 0.82, 0.03, 1);
  const ends = new InstancedMesh(endGeo, mats.solder, items.length * 2);
  const m4 = new Matrix4();
  const off = new Matrix4();
  items.forEach((p, i) => {
    for (const s of [-1, 1]) {
      m4.makeRotationY(p.rot ? Math.PI / 2 : 0);
      m4.setPosition(p.x, PCB_T + 0.26, p.z);
      off.makeTranslation(s * 0.64, 0, 0);
      m4.multiply(off);
      ends.setMatrixAt(i * 2 + (s < 0 ? 0 : 1), m4);
    }
  });
  ends.instanceMatrix.needsUpdate = true;
  g.add(ends);
  return g;
}

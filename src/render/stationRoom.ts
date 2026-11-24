// Sala de mando de una estación: un interior que se dibuja en la capa de la cabina (encima del exterior, como la cabina
// de la nave), en el marco de la estación. Por sus ventanas se ve el exterior real: la Luna, la Tierra, la nave
// acoplada y la estructura.
//
// Realismo: el recinto es la sección de un módulo verdadero, no un prisma de cartón.
//   · Selene (laboratorio): sección octogonal irregular como la de los módulos de la Estación Espacial Internacional:
//     piso, techo y dos paredes de bastidores de ≈ 1 × 2 m, y en las cuatro esquinas canales de servicio con mazos de
//     cables y ductos detrás de tapas. «Arriba» es perpendicular al eje del módulo: la sala es un recinto largo con una
//     escotilla en cada extremo (la del nodo, abierta). La consola está en la pared delantera, bajo dos ventanas.
//   · Umbral (cubo): sala circular de diez caras con cubierta y techo, las diez ventanas del cubo a la altura de los ojos.
//   · Texturas PBR procedurales (roomTextures.ts): cajones con manijas, aviónica con conectores y cables, armarios,
//     soporte vital, guantera, rejillas, distribución de potencia, rótulos chicos y desgaste.
//   · Luz: luminarias de panel (luces de área), el sol real por las ventanas (con sombras) y un mapa de entorno
//     capturado de la propia sala: la luz rebota en los bastidores blancos y los metales y vidrios la reflejan.
//
// Interacción: la consola es de verdad. Tres pantallas multifunción con teclas a los costados (izquierda: página;
// derecha: las acciones que la página rotula), anunciadores con prueba de lámparas y un panel de interruptores: luces
// de la sala (perilla de tres posiciones), focos del puerto y trasvases de propulsante con tapas de protección. Las
// órdenes van a la operación de la estación (sim/stationOps.ts): se guardan con la partida y las ve el modelo exterior.
import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { COCKPIT_LAYER } from './cockpit/cockpit.ts';
import { canvas, rng } from './exterior.ts';
import { mergeStatic } from './merge.ts';
import { rackAtlas, atlasRect, RACK, paintSet, fabricSet, deckSet } from './roomTextures.ts';
import type { Simulation } from '../sim/simulation.ts';
import { STATIONS } from '../universe/stations.ts';
import { stationOps, setStationOp, thrustLevel, FEED, DEPOT, SAR_PASS } from '../sim/stationOps.ts';
import type { StationOps } from '../sim/stationOps.ts';
import type { TipInfo } from '../ui/tooltips.ts';
import { SHIP } from '../ship/config.ts';
import { sub, len, cross, dot, scale } from '../core/vec3.ts';
import { fmtDuration } from '../core/units.ts';
import { orbitSummary } from '../physics/kepler.ts';

type V = THREE.Vector3;
const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const Z = V3(0, 0, 1);

import { ROOMS, SA, SB, SZ0, SZ1, SL, SZC, SELENE_WINDOWS_Z, SWIN, UN, UA0, UZ0, UZ1, UWZ } from './roomSpecs.ts';
import type { RoomSpec } from './roomSpecs.ts';
export { ROOMS };
export type { RoomSpec };

export interface StationRoom {
  group: THREE.Group;
  spec: RoomSpec;
  /** Marco de la mirada (marco de la estación): +X hacia la consola, +Z arriba. */
  frame: THREE.Quaternion;
  update(sim: Simulation, stationId: string, now: number): void;
  /** Mallas que recibe el rayo del puntero. */
  pickables: THREE.Object3D[];
  controlAt(o: THREE.Object3D | null): string | null;
  hover(id: string | null): void;
  tip(id: string): TipInfo | null;
  /** Opera el control; devuelve el sonido que corresponde. */
  press(id: string): 'key' | 'switch' | null;
  /** Hay que (re)capturar el mapa de entorno: la sala recién armada, cambió la luz o pasó un rato (el sol se mueve). */
  envDirty: boolean;
  captureEnv(renderer: THREE.WebGLRenderer, scene: THREE.Scene, pmrem: THREE.PMREMGenerator): void;
}

interface Face { k: number; t: V; n: V; c: V; len: number; R: number }
interface Ctl {
  mesh: THREE.Mesh;
  hits: THREE.Object3D[];
  sound: 'key' | 'switch';
  setHover(on: boolean): void;
  tip(sim: Simulation, id: string): TipInfo | null;
  press(sim: Simulation, id: string, now: number): void;
}
type AddFn = (g: THREE.BufferGeometry, m: THREE.Material, shadow?: boolean, parent?: THREE.Object3D) => THREE.Mesh;
const basis = (x: V, y: V, zz: V, p: V) => new THREE.Matrix4().makeBasis(x, y, zz).setPosition(p);
let ltcReady = false;

export function buildStationRoom(id: string): StationRoom {
  if (!ltcReady) { RectAreaLightUniformsLib.init(); ltcReady = true; }
  const spec = ROOMS[id] ?? ROOMS.selene, sci = spec.kind === 'sci';
  const { poly, z0, z1 } = spec;
  const group = new THREE.Group(); group.name = `sala-${id}`;
  const ctlGroup = new THREE.Group(); group.add(ctlGroup);
  const R = rng(sci ? 2718 : 3141);
  const allMats: THREE.MeshStandardMaterial[] = [];
  const std = (o: THREE.MeshStandardMaterialParameters) => { const m = new THREE.MeshStandardMaterial(o); allMats.push(m); return m; };

  // ── materiales ──
  const atlas = rackAtlas(), paintL = paintSet('#c3c5c2', 11), paintD = paintSet('#4f565f', 12), fab = fabricSet(), dk = deckSet();
  for (const t of [dk.map, dk.normalMap, dk.roughnessMap]) t.repeat.set(0.5, 0.5);
  const M = {
    rack: std({ ...atlas, emissive: 0xffffff, emissiveIntensity: 1.2, roughness: 1, metalness: 0.06 }),
    back: std({ color: 0x1b1d20, roughness: 0.85, metalness: 0.2 }),
    trim: std({ color: 0x8e949b, roughness: 0.42, metalness: 0.65 }),
    well: std({ map: paintL.map, normalMap: paintL.normalMap, roughnessMap: paintL.roughnessMap, color: 0x9da1a5, roughness: 1, metalness: 0.05 }),
    bulk: std({ map: paintL.map, normalMap: paintL.normalMap, roughnessMap: paintL.roughnessMap, roughness: 1, metalness: 0.05 }),
    console: std({ map: paintD.map, normalMap: paintD.normalMap, roughnessMap: paintD.roughnessMap, roughness: 1, metalness: 0.15 }),
    bezel: std({ color: 0x222428, roughness: 0.48, metalness: 0.3 }),
    rail: std({ color: 0x74879b, roughness: 0.32, metalness: 0.7 }),
    fabric: std({ map: fab.map, normalMap: fab.normalMap, roughnessMap: fab.roughnessMap, roughness: 1, metalness: 0 }),
    strap: std({ color: 0x2f3c57, roughness: 0.9 }),
    hatch: std({ color: 0xb9bdc1, roughness: 0.38, metalness: 0.7 }),
    glass: std({ color: 0x05080a, roughness: 0.06, metalness: 0.2 }),
    lum: std({ color: 0xf4f2ec, emissive: 0xfff3e2, emissiveIntensity: 1.4, roughness: 0.5 }),
    deck: std({ map: dk.map, normalMap: dk.normalMap, roughnessMap: dk.roughnessMap, roughness: 1, metalness: 0.4 }),
  };
  const cables = [0x1c1d20, 0x2b2f36, 0xd8d4c6, 0x3a4a66, 0x7a5a2a].map(c => std({ color: c, roughness: 0.6, metalness: 0.05 }));
  const voidMat = new THREE.MeshBasicMaterial({ color: 0x060708 });
  const add: AddFn = (g, m, shadow = true, parent = group) => {
    const mesh = new THREE.Mesh(g, m); mesh.castShadow = shadow; mesh.receiveShadow = true; parent.add(mesh); return mesh;
  };

  // ── caras de la sección ──
  const faces: Face[] = poly.map((a, k) => {
    const b = poly[(k + 1) % poly.length], t = V3(b[0] - a[0], b[1] - a[1], 0), L = t.length(); t.normalize();
    const n = V3(t.y, -t.x, 0), c = V3((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0);
    return { k, t, n, c, len: L, R: c.dot(n) };
  });
  /** Punto de la cara: s a lo largo de la tangente desde su centro, a la altura z, d metros hacia adentro. */
  const at = (f: Face, s: number, z: number, d = 0) => f.c.clone().addScaledVector(f.t, s).addScaledVector(f.n, -d).setZ(z);
  /** Forma plana en las coordenadas (s, z) de una cara, mirando hacia adentro. */
  const faceShape = (f: Face, sh: THREE.Shape, d: number, uvK = 0) => {
    const g = new THREE.ShapeGeometry(sh, 4), p = g.attributes.position, uv = g.attributes.uv, out = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) { const q = at(f, p.getX(i), p.getY(i), d); out[i * 3] = q.x; out[i * 3 + 1] = q.y; out[i * 3 + 2] = q.z; if (uvK) uv.setXY(i, p.getY(i) * uvK, p.getX(i) * uvK); }
    g.setAttribute('position', new THREE.BufferAttribute(out, 3));
    g.setIndex(Array.from(g.index!.array).reverse()); g.computeVertexNormals();
    return g;
  };
  const rectPath = (p: THREE.Path, s0: number, s1: number, za: number, zb: number) => { p.moveTo(s0, za); p.lineTo(s0, zb); p.lineTo(s1, zb); p.lineTo(s1, za); p.lineTo(s0, za); return p; };
  type Hole = { s: number; z: number; w: number; h: number };
  const withHoles = (sh: THREE.Shape, holes: Hole[]) => { for (const o of holes) sh.holes.push(rectPath(new THREE.Path(), o.s - o.w / 2, o.s + o.w / 2, o.z - o.h / 2, o.z + o.h / 2)); return sh; };
  /** Fondo oscuro de una cara (se ve en las juntas entre bastidores), con las aberturas de las ventanas. */
  const backing = (f: Face, holes: Hole[], depth: number) => {
    const hw = f.len / 2, sh = new THREE.Shape(); sh.moveTo(-hw, z0); sh.lineTo(hw, z0); sh.lineTo(hw, z1); sh.lineTo(-hw, z1); sh.lineTo(-hw, z0);
    add(faceShape(f, withHoles(sh, holes), -depth), M.back);
  };

  /**
   * Frente de bastidor (caja con el frente en el plano de la cara): u «arriba» de la textura (a lo largo de la cara ±t
   * o de Z); el frente toma un rectángulo del atlas a escala física, con un desplazamiento al azar.
   */
  const rack = (f: Face, s0: number, s1: number, za: number, zb: number, cell: number, up: 't' | '-t' | 'z', depth = 0.05, inset = 0) => {
    const u = up === 'z' ? Z.clone() : up === 't' ? f.t.clone() : f.t.clone().negate();
    const inward = f.n.clone().negate(), r = u.clone().cross(inward);
    const gap = 0.012, ws = s1 - s0 - gap, hz = zb - za - gap;
    const [w, h] = up === 'z' ? [ws, hz] : [hz, ws];
    const g = new THREE.BoxGeometry(w, h, depth);
    const [u0, v0, u1, v1] = atlasRect(cell, w, h, R() * 40, R() * 120), uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      const fu = uv.getX(i), fv = uv.getY(i);
      if (i >= 16 && i < 20) uv.setXY(i, u0 + fu * (u1 - u0), v0 + fv * (v1 - v0));
      else uv.setXY(i, u0 + 0.0015, v0 + fv * (v1 - v0));          // cantos: la franja del marco anodizado
    }
    g.applyMatrix4(basis(r, u, inward, at(f, (s0 + s1) / 2, (za + zb) / 2, inset - depth / 2)));
    return add(g, M.rack);
  };

  /** Pasamanos de aluminio anodizado sobre dos (o tres) patas, a 6,5 cm de la superficie; outN: normal hacia afuera. */
  const handrail = (a: V, b: V, outN: V) => {
    const off = outN.clone().multiplyScalar(-0.065), a2 = a.clone().add(off), b2 = b.clone().add(off), d = b2.clone().sub(a2);
    const bar = new THREE.CylinderGeometry(0.016, 0.016, d.length(), 12);
    bar.applyMatrix4(new THREE.Matrix4().compose(a2.clone().addScaledVector(d, 0.5), new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), d.clone().normalize()), V3(1, 1, 1)));
    add(bar, M.rail);
    for (const p of d.length() > 1.2 ? [a, a.clone().lerp(b, 0.5), b] : [a, b]) {
      const leg = new THREE.CylinderGeometry(0.014, 0.02, 0.065, 10);
      leg.applyMatrix4(new THREE.Matrix4().compose(p.clone().addScaledVector(off, 0.5), new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), outN.clone().negate()), V3(1, 1, 1)));
      add(leg, M.rail, false);
      add(new THREE.CylinderGeometry(0.03, 0.03, 0.008, 12).applyMatrix4(new THREE.Matrix4().compose(p.clone().addScaledVector(outN, -0.004), new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), outN), V3(1, 1, 1))), M.trim, false);
    }
    for (const p of [a2, b2]) add(new THREE.SphereGeometry(0.016, 10, 8).translate(p.x, p.y, p.z), M.rail, false);
  };

  /** Rectángulo con esquinas redondeadas centrado. */
  const rr = <T extends THREE.Path>(p: T, W: number, H: number, rc: number) => {
    p.moveTo(-W / 2 + rc, -H / 2); p.lineTo(W / 2 - rc, -H / 2); p.quadraticCurveTo(W / 2, -H / 2, W / 2, -H / 2 + rc); p.lineTo(W / 2, H / 2 - rc); p.quadraticCurveTo(W / 2, H / 2, W / 2 - rc, H / 2);
    p.lineTo(-W / 2 + rc, H / 2); p.quadraticCurveTo(-W / 2, H / 2, -W / 2, H / 2 - rc); p.lineTo(-W / 2, -H / 2 + rc); p.quadraticCurveTo(-W / 2, -H / 2, -W / 2 + rc, -H / 2); return p;
  };
  /** Ventana: abertura en la cara con su pozo hasta el casco y un marco con bisel. w a lo largo de t, h a lo largo de Z. */
  const windowAt = (f: Face, s: number, z: number, w: number, h: number) => {
    const c = at(f, s, z), depth = spec.hull - f.R + 0.05;
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(f.t, Z, f.n));
    for (const [dx, dy, sx, sy] of [[-w / 2 - 0.01, 0, 0.02, h + 0.04], [w / 2 + 0.01, 0, 0.02, h + 0.04], [0, -h / 2 - 0.01, w + 0.04, 0.02], [0, h / 2 + 0.01, w + 0.04, 0.02]] as [number, number, number, number][]) {
      const b = new THREE.BoxGeometry(sx, sy, depth); b.applyMatrix4(new THREE.Matrix4().compose(c.clone().addScaledVector(f.t, dx).setZ(z + dy).addScaledVector(f.n, depth / 2), q, V3(1, 1, 1))); add(b, M.well);
    }
    const fs = rr(new THREE.Shape(), w + 0.16, h + 0.16, 0.09); fs.holes.push(rr(new THREE.Path(), w, h, 0.04));
    const fg = new THREE.ExtrudeGeometry(fs, { depth: 0.03, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 2, curveSegments: 6 });
    fg.applyMatrix4(basis(f.t.clone().negate(), Z, f.n.clone().negate(), c.clone().addScaledVector(f.n, 0.012)));   // sobresale hacia adentro
    add(fg, M.trim);
  };

  /** Bolsa de carga (tela con forma de almohada) sujeta con un elástico. r, u en el plano de apoyo. */
  const bag = (c: V, r: V, u: V, w: number, h: number, d: number) => {
    const inward = r.clone().cross(u), g = new THREE.BoxGeometry(w, h, d, 6, 6, 3), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), zz = p.getZ(i), kx = 1 - (2 * x / w) ** 2, ky = 1 - (2 * y / h) ** 2, kz = 1 - (2 * zz / d) ** 2;
      p.setXYZ(i, x * (1 + 0.06 * ky * kz), y * (1 + 0.05 * kx * kz), zz * (1 + 0.22 * kx * ky) + (R() - 0.5) * 0.004);
    }
    g.computeVertexNormals(); g.applyMatrix4(basis(r, u, inward, c.clone().addScaledVector(inward, d / 2 + 0.005))); add(g, M.fabric);
    const st = new THREE.CylinderGeometry(0.007, 0.007, w * 1.25, 8); st.rotateZ(Math.PI / 2);
    st.applyMatrix4(basis(r, u, inward, c.clone().addScaledVector(inward, d * 1.08 + 0.005).addScaledVector(u, h * 0.18))); add(st, M.strap, false);
  };
  /** Estribo de tela para los pies: un lazo que se levanta del piso. */
  const footLoop = (c: V, across: V, up: V) => {
    const g = new THREE.TorusGeometry(0.1, 0.018, 6, 20, Math.PI); g.scale(1.3, 0.6, 1);
    g.applyMatrix4(basis(across, up, across.clone().cross(up), c)); add(g, M.strap, false);
  };

  /** Mazo de cables a lo largo de un canal, con abrazaderas cada ≈ 0,6 m. */
  const bundle = (from: V, to: V, out: V, side: V, n: number) => {
    const d = to.clone().sub(from), L = d.length(), segs = Math.max(2, Math.round(L / 0.6)), dn = d.clone().normalize();
    for (let i = 0; i < n; i++) {
      const o = side.clone().multiplyScalar((i - (n - 1) / 2) * 0.03), pts: V[] = [];
      for (let k = 0; k <= segs * 2; k++) pts.push(from.clone().addScaledVector(d, k / (segs * 2)).add(o).addScaledVector(out, k % 2 ? 0.02 + 0.01 * (i % 2) : 0));
      add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), segs * 8, 0.009 + (i % 3) * 0.003, 6), cables[i % cables.length], false);
    }
    for (let k = 0; k <= segs; k++) {
      const g = new THREE.BoxGeometry(0.04, n * 0.03 + 0.04, 0.035);
      g.applyMatrix4(basis(dn, side, dn.clone().cross(side), from.clone().addScaledVector(d, k / segs))); add(g, M.trim, false);
    }
  };

  // ── luces: luminarias de panel con su luz de área ──
  const lights: THREE.RectAreaLight[] = [];
  const areaLight = (pos: V, emit: V, wDir: V, w: number, h: number) => {
    const l = new THREE.RectAreaLight(0xfff1e0, 0, w, h);
    const zz = emit.clone().negate(), xx = wDir.clone().normalize(), yy = zz.clone().cross(xx);
    l.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xx, yy, zz)); l.position.copy(pos);
    group.add(l); lights.push(l);
  };
  const lumPanel = (c: V, wDir: V, inward: V, w: number, h: number) => {
    const x = wDir.clone().normalize(), y = inward.clone().cross(x);    // x × y = inward
    const fr = new THREE.BoxGeometry(w + 0.06, h + 0.06, 0.035); fr.applyMatrix4(basis(x, y, inward, c)); add(fr, M.trim, false);
    const df = new THREE.PlaneGeometry(w, h); df.applyMatrix4(basis(x, y, inward, c.clone().addScaledVector(inward, 0.0185))); add(df, M.lum, false);
    areaLight(c.clone().addScaledVector(inward, 0.03), inward, x, w, h);
  };

  // ── recinto ──
  const holesOf: Record<number, Hole[]> = {};
  const winList: (Hole & { f: number })[] = [];
  if (sci) for (const zc of SELENE_WINDOWS_Z) winList.push({ f: 0, s: (SWIN.s0 + SWIN.s1) / 2, z: zc, w: SWIN.s1 - SWIN.s0, h: SWIN.w });
  else for (let k = 0; k < UN; k++) winList.push({ f: k, s: 0, z: UWZ, w: 0.72, h: 0.4 });
  for (const w of winList) (holesOf[w.f] ??= []).push(w);

  let cons: { origin: V; r: V; u: V; inward: V; width: number };
  if (sci) {
    const [F0, F1, F2, F3, F4, F5, F6, F7] = faces;
    for (const f of [F0, F2, F4, F6]) backing(f, holesOf[f.k] ?? [], 0.07);
    const slot = (j: number) => [SZ0 + j * SL, SZ0 + (j + 1) * SL] as const;
    const hw = SB;
    // paredes, techo y piso: bastidores en siete ranuras; la consola ocupa las ranuras 4 y 5 de la pared delantera
    [RACK.DRAWERS, RACK.POWER, RACK.AVIONICS, RACK.LOCKERS].forEach((c, j) => rack(F0, -hw, hw, ...slot(j), c, 't'));
    rack(F0, -hw, hw, ...slot(6), RACK.ECLSS, 't');
    [RACK.LOCKERS, RACK.ECLSS, RACK.GLOVEBOX, RACK.AVIONICS, RACK.DRAWERS, RACK.LOCKERS, RACK.POWER].forEach((c, j) => rack(F4, -hw, hw, ...slot(j), c, '-t'));
    [RACK.CLOSEOUT, RACK.GRILLE, RACK.CLOSEOUT, RACK.GRILLE, RACK.CLOSEOUT, RACK.GRILLE, RACK.CLOSEOUT].forEach((c, j) => rack(F2, -hw, hw, ...slot(j), c, '-t'));
    [RACK.DRAWERS, RACK.LOCKERS, RACK.CLOSEOUT, RACK.DRAWERS, RACK.CLOSEOUT, RACK.CLOSEOUT, RACK.LOCKERS].forEach((c, j) => rack(F6, -hw, hw, ...slot(j), c, 't'));
    for (const j of [1, 3, 5]) lumPanel(at(F2, 0, SZ0 + (j + 0.5) * SL, 0.03), V3(1, 0, 0), V3(0, -1, 0), 0.95, 0.3);
    // esquinas: canales de servicio hundidos con mazos de cables, ductos de aire y tapas alternadas
    for (const f of [F1, F3, F5, F7]) {
      backing(f, [], 0.16);
      bundle(at(f, -0.08, SZ0 + 0.1, -0.11), at(f, -0.08, SZ1 - 0.1, -0.11), f.n.clone().negate(), f.t, 5);
      for (const j of [0, 2, 4, 6]) rack(f, -f.len / 2, f.len / 2, ...slot(j), RACK.CLOSEOUT, 't', 0.03, -0.01);
      if (f === F1 || f === F3) { const g = new THREE.CylinderGeometry(0.09, 0.09, SZ1 - SZ0 - 0.2, 20); g.rotateX(Math.PI / 2); const p = at(f, 0.12, (SZ0 + SZ1) / 2, -0.1); g.translate(p.x, p.y, p.z); add(g, M.well); }
    }
    // alrededor de la consola: ventanas, panel claro con sus aberturas y zócalo
    const zA = SZ0 + 4 * SL, zB = SZ0 + 6 * SL;
    for (const w of winList) windowAt(F0, w.s, w.z, w.w, w.h);
    add(faceShape(F0, withHoles(rectPath(new THREE.Shape(), -0.02, hw, zA + 0.006, zB - 0.006) as THREE.Shape, winList), 0, 0.7), M.bulk);
    rack(F0, -hw, -0.95, zA, zB, RACK.CLOSEOUT, 't', 0.03);
    cons = { origin: V3(SA, -SA, SZC), r: Z.clone(), u: V3(0, 1, 0), inward: V3(-1, 0, 0), width: 2.0 };
    // pasamanos: a los lados de la consola, en la pared de atrás y en el techo
    for (const zz of [zA - 0.09, zB + 0.09]) handrail(at(F0, -0.55, zz), at(F0, 0.55, zz), F0.n);
    for (const [za, zb] of [[42.0, 43.5], [45.2, 46.7]]) handrail(at(F4, -0.25, za), at(F4, -0.25, zb), F4.n);
    for (const s of [-0.75, 0.75]) handrail(at(F2, s, 42.2), at(F2, s, 47.8), F2.n);
    // rieles del piso y estribos frente a la consola
    for (const s of [0.4, -0.4]) { const g = new THREE.BoxGeometry(0.045, 0.02, SZ1 - SZ0 - 0.4); const p = at(F6, s, (SZ0 + SZ1) / 2, 0.01); g.translate(p.x, p.y, p.z); add(g, M.trim, false); }
    for (const dz of [-0.24, 0.24]) footLoop(at(F6, 0.4, SZC + dz, 0.02), Z.clone(), V3(0, 1, 0));
    // bolsas de carga sujetas a los bastidores
    bag(at(F4, 0.35, 42.0), V3(0, 0, -1), V3(0, 1, 0), 0.55, 0.38, 0.32);
    bag(at(F4, -0.6, 47.6), V3(0, 0, -1), V3(0, 1, 0), 0.45, 0.32, 0.26);
    bag(at(F2, 0.1, 43.8), V3(0, 0, 1), V3(-1, 0, 0), 0.5, 0.36, 0.28);
    bag(at(F6, -0.5, 42.4), V3(0, 0, 1), V3(1, 0, 0), 0.6, 0.4, 0.34);
  } else {
    // Umbral: diez caras en tres columnas (bastidores abajo, banda de la ventana, tapas arriba), cubierta y techo
    const cw = faces[0].len / 3, cells = [RACK.LOCKERS, RACK.DRAWERS, RACK.AVIONICS, RACK.POWER, RACK.ECLSS, RACK.GRILLE];
    for (const f of faces) {
      backing(f, holesOf[f.k] ?? [], 0.07);
      for (const w of holesOf[f.k] ?? []) windowAt(f, w.s, w.z, w.w, w.h);
      if (f.k === 0) continue;
      for (let c = 0; c < 3; c++) {
        const s0 = -f.len / 2 + c * cw, s1 = s0 + cw;
        if (c === 1) {
          rack(f, s0, s1, UZ0, 16.95, cells[(f.k + c) % cells.length], 'z');
          rack(f, s0, s1, 17.85, UZ1, RACK.CLOSEOUT, 'z');
          rack(f, s0, -0.43, 16.95, 17.85, RACK.CLOSEOUT, 'z', 0.04); rack(f, 0.43, s1, 16.95, 17.85, RACK.CLOSEOUT, 'z', 0.04);
          rack(f, -0.43, 0.43, 16.95, 17.11, RACK.CLOSEOUT, 'z', 0.04); rack(f, -0.43, 0.43, 17.65, 17.85, RACK.CLOSEOUT, 'z', 0.04);
        } else {
          rack(f, s0, s1, UZ0, UZ0 + 2.05, cells[(f.k * 2 + c) % cells.length], 'z');
          rack(f, s0, s1, UZ0 + 2.05, UZ1, RACK.CLOSEOUT, 'z');
        }
      }
      if (f.k % 2) handrail(at(f, -1.0, 16.75), at(f, 1.0, 16.75), f.n);
    }
    const f0 = faces[0];
    for (const [s0, s1] of [[-f0.len / 2, -0.95], [0.95, f0.len / 2]] as [number, number][]) { rack(f0, s0, s1, UZ0, UZ0 + 2.05, RACK.POWER, 'z'); rack(f0, s0, s1, UZ0 + 2.05, UZ1, RACK.CLOSEOUT, 'z'); }
    rack(f0, -0.95, 0.95, UZ0, UZ0 + 0.55, RACK.CLOSEOUT, 'z', 0.03);
    rack(f0, -0.95, 0.95, UZ0 + 1.5, 17.11, RACK.CLOSEOUT, 'z', 0.03); rack(f0, -0.95, 0.95, 17.65, UZ1, RACK.CLOSEOUT, 'z', 0.03);
    rack(f0, -0.95, -0.43, 17.11, 17.65, RACK.CLOSEOUT, 'z', 0.03); rack(f0, 0.43, 0.95, 17.11, 17.65, RACK.CLOSEOUT, 'z', 0.03);
    const inw = f0.n.clone().negate();
    cons = { origin: at(f0, 0, UZ0), r: f0.n.clone().cross(Z), u: Z.clone(), inward: inw, width: 1.9 };
    for (let i = 0; i < 5; i++) {
      const a = UA0 + (i / 5) * Math.PI * 2 + 0.3;
      lumPanel(V3(Math.cos(a) * 3.1, Math.sin(a) * 3.1, UZ1 - 0.03), V3(-Math.sin(a), Math.cos(a), 0), Z.clone().negate(), 1.0, 0.3);
    }
    bag(at(faces[5], 0.6, UZ0 + 0.3), faces[5].n.clone().cross(Z), Z.clone(), 0.6, 0.42, 0.36);
    bag(at(faces[5], 0.6, UZ0 + 0.78), faces[5].n.clone().cross(Z), Z.clone(), 0.55, 0.36, 0.3);
    bag(at(faces[6], -0.4, UZ0 + 0.3), faces[6].n.clone().cross(Z), Z.clone(), 0.5, 0.38, 0.34);
    for (const d of [0.4, 1.4]) { const g = new THREE.BoxGeometry(1.8, 0.045, 0.02); g.applyMatrix4(basis(cons.r, inw.clone().negate(), Z, at(f0, 0, UZ0 + 0.012, d))); add(g, M.trim, false); }
    for (const ds of [-0.24, 0.24]) footLoop(at(f0, ds, UZ0 + 0.02, 1.1), inw.clone(), Z.clone());
  }

  // ── mamparos (Selene) o cubierta y techo (Umbral), con escotillas ──
  const endCap = (z: number, open: boolean, floor: boolean) => {
    const dir = z > (z0 + z1) / 2 ? -1 : 1;   // hacia adentro de la sala
    const sh = new THREE.Shape(); poly.forEach(([x, y], i) => (i ? sh.lineTo(x, y) : sh.moveTo(x, y)));
    const S = sci ? 1.05 : 1.1, rc = sci ? 0.2 : 0.5;
    sh.holes.push(rr(new THREE.Path(), S, S, rc));
    const g = new THREE.ShapeGeometry(sh, 12), uv = g.attributes.uv, p = g.attributes.position;
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) * (floor ? 1 : 0.6), p.getY(i) * (floor ? 1 : 0.6));
    g.translate(0, 0, z); if (dir < 0) g.setIndex(Array.from(g.index!.array).reverse());
    g.computeVertexNormals(); add(g, floor ? M.deck : M.bulk);
    // marco de la escotilla
    const ring = rr(new THREE.Shape(), S + 0.22, S + 0.22, rc + 0.11); ring.holes.push(rr(new THREE.Path(), S, S, rc));
    const rg = new THREE.ExtrudeGeometry(ring, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 2, curveSegments: 10 });
    if (dir < 0) rg.rotateY(Math.PI);
    rg.translate(0, 0, z); add(rg, M.hatch);
    if (open) {
      // túnel corto hacia el nodo, oscuro al fondo, con una tira de luz arriba
      const T = 1.3, tb = new THREE.BoxGeometry(S, S, T); tb.translate(0, 0, z - dir * T / 2);
      const tm = M.well.clone(); tm.side = THREE.BackSide; allMats.push(tm); add(tb, tm);
      const vp = new THREE.PlaneGeometry(S, S); if (dir < 0) vp.rotateY(Math.PI); vp.translate(0, 0, z - dir * (T - 0.01)); add(vp, voidMat, false);
      const st = new THREE.PlaneGeometry(0.06, T * 0.8); st.rotateX(Math.PI / 2).translate(0, S / 2 - 0.005, z - dir * T / 2); add(st, M.lum, false);
      // tapa de la escotilla abierta 90° hacia adentro, sujeta junto al marco
      const lid = new THREE.BoxGeometry(S - 0.02, S - 0.02, 0.07); lid.translate(S / 2, 0, 0).rotateY(-dir * Math.PI / 2).translate(-S / 2 - 0.05, 0, z + dir * 0.06); add(lid, M.hatch);
    } else {
      add(new THREE.BoxGeometry(S - 0.02, S - 0.02, 0.07).translate(0, 0, z + dir * 0.02), M.hatch);
      const win = new THREE.CircleGeometry(0.09, 24); if (dir < 0) win.rotateY(Math.PI); win.translate(0, S * 0.25, z + dir * 0.056); add(win, M.glass, false);
      add(new THREE.TorusGeometry(0.1, 0.015, 8, 24).translate(0, S * 0.25, z + dir * 0.056), M.trim, false);
      add(new THREE.BoxGeometry(0.36, 0.04, 0.05).translate(0, -S * 0.12, z + dir * 0.085), M.trim, false);
      for (const sx of [-0.15, 0.15]) add(new THREE.BoxGeometry(0.03, 0.03, 0.06).translate(sx, -S * 0.12, z + dir * 0.06), M.trim, false);
    }
    if (sci) for (const sx of [-S / 2 - 0.25, S / 2 + 0.25]) handrail(V3(sx, -0.45, z), V3(sx, 0.45, z), V3(0, 0, -dir));
  };
  endCap(z0, false, !sci); endCap(z1, true, false);

  // ── consola de mando ──
  const ctls = new Map<string, Ctl>();
  const ui = buildConsole(cons, M, add, ctlGroup, ctls, sci, std, m => { allMats.push(m); return m; });

  // ── computadora portátil en un brazo, a la izquierda de la consola, girada hacia el observador ──
  const laptop = (() => {
    const { origin, r, u, inward, width } = cons;
    const base = origin.clone().addScaledVector(r, -width / 2 - 0.3).addScaledVector(u, 1.3);
    const p1 = base.clone().addScaledVector(inward, 0.08), p2 = base.clone().addScaledVector(inward, 0.5).addScaledVector(r, 0.22);
    for (const [a, b] of [[base, p1], [p1, p2]]) { const d = b.clone().sub(a), g = new THREE.CylinderGeometry(0.014, 0.014, d.length(), 10); g.applyMatrix4(new THREE.Matrix4().compose(a.clone().addScaledVector(d, 0.5), new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), d.clone().normalize()), V3(1, 1, 1))); add(g, M.trim, false); }
    for (const p of [base, p1, p2]) add(new THREE.SphereGeometry(0.024, 12, 10).translate(p.x, p.y, p.z), M.bezel, false);
    const eye = spec.eye.clone(), toEye = eye.sub(p2); toEye.addScaledVector(u, -toEye.dot(u));
    const fw = toEye.normalize().negate(), rgt = fw.clone().cross(u).normalize();      // mirada del observador al portátil
    add(new THREE.BoxGeometry(0.33, 0.022, 0.24).applyMatrix4(basis(rgt, u, fw.clone().negate(), p2.clone().addScaledVector(u, 0.02))), M.bezel, false);
    const su = u.clone().multiplyScalar(Math.cos(0.26)).addScaledVector(fw, Math.sin(0.26)), sz = rgt.clone().cross(su);
    const hinge = p2.clone().addScaledVector(u, 0.031).addScaledVector(fw, 0.12);
    add(new THREE.BoxGeometry(0.33, 0.22, 0.012).applyMatrix4(basis(rgt, su, sz, hinge.clone().addScaledVector(su, 0.11))), M.bezel, false);
    const cv = canvas(640, 400), tex = new THREE.CanvasTexture(cv.c); tex.colorSpace = THREE.SRGBColorSpace;
    const mat = std({ color: 0x000000, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 1.05, roughness: 0.2, metalness: 0 });
    add(new THREE.PlaneGeometry(0.3, 0.19).applyMatrix4(basis(rgt, su, sz, hinge.clone().addScaledVector(su, 0.11).addScaledVector(sz, 0.0065))), mat, false, ctlGroup);
    return { cv, tex };
  })();

  group.traverse(o => o.layers.set(COCKPIT_LAYER));
  mergeStatic(group, new Set([ctlGroup]));
  group.traverse(o => o.layers.set(COCKPIT_LAYER));
  group.visible = false;

  // ── estado, pantallas y respuesta de los controles ──
  let sim: Simulation | null = null, stId = id, lastNow = 0, lastDraw = -1, lastLap = -1, hovered: string | null = null;
  let lightK = 1, lightMode = -1, envT = -1e9, lampTest = 0, reportT = -1e9;
  let envTex: THREE.WebGLRenderTarget | null = null;
  const room: StationRoom = {
    group, spec,
    frame: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(spec.fwd, spec.up.clone().cross(spec.fwd), spec.up)),
    pickables: [...ctls.values()].flatMap(c => c.hits),
    envDirty: true,
    controlAt(o) { for (let n: THREE.Object3D | null = o; n; n = n.parent) if (n.userData.roomCtl) return n.userData.roomCtl as string; return null; },
    hover(cid) {
      if (cid === hovered) return;
      for (const c of [hovered, cid]) { const k = c ? ctls.get(c) : null; if (k) k.setHover(c === cid); }
      hovered = cid;
    },
    tip(cid) { const c = ctls.get(cid); return c && sim ? c.tip(sim, stId) : null; },
    press(cid) {
      const c = ctls.get(cid); if (!c || !sim) return null;
      c.press(sim, stId, lastNow);
      if (cid === 'prueba') lampTest = lastNow + 2.5;
      if (/^mfd\d:R2$/.test(cid) && ui.pageOf(cid) === 'enl') reportT = lastNow;
      lastDraw = -1;
      return c.sound;
    },
    update(s, sid, now) {
      sim = s; stId = sid; const dt = Math.min(0.1, Math.max(0, now - lastNow)); lastNow = now;
      const o = stationOps(s, sid);
      // luces de la sala: día, tenue o noche (rojas), con transición; el entorno se recaptura al terminar
      const want = o.lights === 2 ? 1 : o.lights === 1 ? 0.32 : 0.14;
      if (o.lights !== lightMode) { lightMode = o.lights; M.lum.emissive.set(o.lights ? 0xfff3e2 : 0xff3020); for (const L of lights) L.color.set(o.lights ? 0xfff1e0 : 0xff2a1a); }
      const prev = lightK; lightK += (want - lightK) * Math.min(1, dt * 5);
      for (const L of lights) L.intensity = (sci ? 9 : 18) * lightK;
      M.lum.emissiveIntensity = 1.6 * lightK;
      if (Math.abs(prev - want) > 0.01 && Math.abs(lightK - want) <= 0.01) room.envDirty = true;
      if (now - envT > 20) room.envDirty = true;
      ui.animate(o, now, dt, hovered);
      if (now - lastDraw > 0.25) { lastDraw = now; ui.draw(s, sid, o, now - reportT < 6, now < lampTest); }
      if (now - lastLap > 1) { lastLap = now; drawLaptop(laptop.cv.x, s, sid, o); laptop.tex.needsUpdate = true; }
    },
    captureEnv(renderer, scene, pmrem) {
      room.envDirty = false; envT = lastNow;
      const rt = new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType });
      const cc = new THREE.CubeCamera(0.05, 40, rt);
      for (const c of cc.children) c.layers.set(COCKPIT_LAYER);
      cc.position.copy(spec.eye).applyQuaternion(group.quaternion).add(group.position);
      scene.add(cc); cc.updateMatrixWorld(true);
      const ac = renderer.autoClear; renderer.autoClear = true;
      cc.update(renderer, scene);
      renderer.autoClear = ac; scene.remove(cc);
      const env = pmrem.fromCubemap(rt.texture); rt.dispose();
      const old = envTex; envTex = env;
      for (const m of allMats) { const first = !m.envMap; m.envMap = env.texture; m.envMapIntensity = 0.85; if (first) m.needsUpdate = true; }
      old?.dispose();
    },
  };
  return room;
}

// ── consola ─────────────────────────────────────────────────────────────────────
type Page = 'orb' | 'prop' | 'nave' | 'cien' | 'enl';
const PAGES: Page[] = ['orb', 'prop', 'nave', 'cien', 'enl'];
interface Act { label: string; on: (o: StationOps) => boolean; tip: TipInfo; run: (sim: Simulation, id: string, o: StationOps) => void }

function pageName(p: Page, sci: boolean) { return { orb: 'ÓRBITA', prop: sci ? 'PROPULS' : 'ANILLO', nave: 'NAVE', cien: sci ? 'CIENCIA' : 'TRÁFICO', enl: 'ENLACE' }[p]; }

/** Trasvase: con los chequeos de lo que lo impide (nave en otro lado, tanques llenos, depósito vacío). */
function toggleFeed(sim: Simulation, id: string, o: StationOps, what: 'lh2' | 'n2h4') {
  const f = what === 'lh2' ? 'feedLH2' : 'feedN2H4', on = what === 'lh2' ? o.feedLH2 : o.feedN2H4, name = what === 'lh2' ? 'LH₂' : 'hidracina';
  if (on) { setStationOp(sim, id, f, false); sim.say('info', `Trasvase de ${name} detenido.`); return; }
  const s = sim.ship, full = what === 'lh2' ? SHIP.lh2Max - s.lh2 < 0.5 : SHIP.hydrazineMax - s.n2h4 < 0.05, empty = (what === 'lh2' ? o.lh2 : o.n2h4) < 0.5;
  if (s.docked !== id) { sim.say('aviso', `Trasvase de ${name}: no hay ninguna nave en el puerto.`); return; }
  if (full) { sim.say('info', `Trasvase de ${name}: los tanques de la Golondrina ya están llenos.`); return; }
  if (empty) { sim.say('aviso', `Trasvase de ${name}: el depósito de ${STATIONS[id].short} está vacío.`); return; }
  setStationOp(sim, id, f, true);
  const rate = what === 'lh2' ? FEED.lh2 : FEED.n2h4, need = what === 'lh2' ? SHIP.lh2Max - s.lh2 : SHIP.hydrazineMax - s.n2h4;
  sim.say('info', `Trasvase de ${name} desde ${STATIONS[id].short}: ${rate.toLocaleString('es-AR')} kg/s, ${fmtDuration(need / rate)} hasta llenar.`);
}

function actionsOf(p: Page, sci: boolean): Act[] {
  const T = (title: string, body: string): TipInfo => ({ title, body });
  if (p === 'prop' && sci) return [
    { label: 'AUTO', on: o => o.thr === 'auto', tip: T('Propulsión · automático', 'Arcos de mantenimiento de órbita: los seis propulsores Hall empujan ≈ 25 % del tiempo, en ciclos de 90 min.'), run: (s, id) => { setStationOp(s, id, 'thr', 'auto'); s.say('info', 'Propulsión eléctrica en automático (arcos de mantenimiento de órbita).'); } },
    { label: 'ENCEND', on: o => o.thr === 'on', tip: T('Propulsión · encender', 'Arco manual continuo: 120 N con 2 MWe del reactor. Los radiadores se calientan.'), run: (s, id) => { setStationOp(s, id, 'thr', 'on'); s.say('info', 'Propulsores Hall encendidos a mano: 120 N.'); } },
    { label: 'APAGAR', on: o => o.thr === 'off', tip: T('Propulsión · apagar', 'Sin empuje: la órbita queda libre (deriva lenta por las perturbaciones de la Tierra y el Sol).'), run: (s, id) => { setStationOp(s, id, 'thr', 'off'); s.say('info', 'Propulsores Hall apagados.'); } },
  ];
  if (p === 'nave') return [
    { label: 'LH₂', on: o => o.feedLH2, tip: T('Trasvase de LH₂', `Llena los tanques de la Golondrina desde el depósito de la estación por la línea criogénica del puerto (${FEED.lh2.toLocaleString('es-AR')} kg/s).`), run: (s, id, o) => toggleFeed(s, id, o, 'lh2') },
    { label: 'N₂H₄', on: o => o.feedN2H4, tip: T('Trasvase de hidracina', `Propulsante de los propulsores de actitud (${FEED.n2h4.toLocaleString('es-AR')} kg/s).`), run: (s, id, o) => toggleFeed(s, id, o, 'n2h4') },
  ];
  if (p === 'cien' && sci) return [
    { label: 'PASADA', on: o => o.sarT > 0, tip: T('Radar · pasada', `Una pasada de imágenes del radar de apertura sintética sobre la superficie lunar (${SAR_PASS / 60} min).`), run: (s, id, o) => {
      if (o.sarT > 0) { s.say('info', 'Radar: ya hay una pasada en curso.'); return; }
      setStationOp(s, id, 'sarT', s.t + SAR_PASS); s.say('info', `Radar de apertura sintética: pasada iniciada (${SAR_PASS / 60} min).`);
    } },
  ];
  if (p === 'enl') return [
    { label: 'SEGUIR', on: o => o.hga, tip: T('Antena · seguir', 'La antena de alta ganancia sigue a la Tierra: enlace en banda Ka.'), run: (s, id) => { setStationOp(s, id, 'hga', true); s.say('info', 'Antena de alta ganancia: siguiendo a la Tierra.'); } },
    { label: 'PLEGAR', on: o => !o.hga, tip: T('Antena · plegar', 'Plegada (por ejemplo, para una maniobra): sólo queda el enlace de baja ganancia.'), run: (s, id) => { setStationOp(s, id, 'hga', false); s.say('info', 'Antena de alta ganancia plegada: enlace de baja ganancia.'); } },
    { label: 'INFORME', on: () => false, tip: T('Enviar informe', 'Informe de situación de la estación y de la nave acoplada al centro de control.'), run: (s, id, o) => {
      const st = STATIONS[id], sys = s.u.sys(st.systemId);
      if (id === 'selene' && sys.byId.has('sol-d')) { const d = len(sub(sys.posOf('sol-d', s.t), sys.posOf(id, s.t))) / 299792458; s.say('info', `${st.name}: informe de situación enviado a la Tierra por ${o.hga ? 'la antena de alta ganancia' : 'baja ganancia'}; llega en ${d.toLocaleString('es-AR', { maximumFractionDigits: 2 })} s.`); }
      else s.say('info', `${st.name}: informe de situación enviado por la red de balizas.`);
    } },
  ];
  return [];
}

interface ConsoleUI {
  animate(o: StationOps, now: number, dt: number, hovered: string | null): void;
  draw(sim: Simulation, id: string, o: StationOps, reported: boolean, lampTest: boolean): void;
  pageOf(ctlId: string): Page;
}

function buildConsole(
  cons: { origin: V; r: V; u: V; inward: V; width: number },
  M: { console: THREE.Material; bezel: THREE.Material; rail: THREE.Material; trim: THREE.Material; hatch: THREE.Material },
  add: AddFn, ctlGroup: THREE.Group, ctls: Map<string, Ctl>, sci: boolean,
  std: (o: THREE.MeshStandardMaterialParameters) => THREE.MeshStandardMaterial,
  track: (m: THREE.MeshStandardMaterial) => THREE.MeshStandardMaterial,
): ConsoleUI {
  const { origin, r, u, inward, width } = cons;
  /** Punto de la consola: d hacia adentro desde la pared, h sobre el piso, x a lo ancho (hacia la derecha). */
  const P = (d: number, h: number, x: number) => origin.clone().addScaledVector(inward, d).addScaledVector(u, h).addScaledVector(r, x);
  // cuerpo: perfil extruido a lo ancho (abierto abajo para los pies, frente, escritorio, plano inclinado de pantallas)
  const prof: [number, number][] = [[0, 0.55], [0.40, 0.55], [0.46, 0.61], [0.46, 0.86], [0.43, 0.92], [0.19, 0.945], [0.13, 0.99], [0.035, 1.47], [0, 1.49]];
  const sh = new THREE.Shape(); prof.forEach(([d, h], i) => (i ? sh.lineTo(d, h) : sh.moveTo(d, h)));
  const body = new THREE.ExtrudeGeometry(sh, { depth: width, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.01, bevelSegments: 3, curveSegments: 4 });
  { const p = body.attributes.position, uv = body.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getZ(i) + p.getX(i)) * 0.8, p.getY(i) * 0.8); }
  body.applyMatrix4(basis(inward, u, r.clone().negate(), origin.clone().addScaledVector(r, width / 2)));
  add(body, M.console);
  // pasamanos al frente del escritorio
  {
    const a = P(0.53, 0.76, -width / 2 + 0.12), b = P(0.53, 0.76, width / 2 - 0.12), d = b.clone().sub(a);
    add(new THREE.CylinderGeometry(0.015, 0.015, d.length(), 12).applyMatrix4(new THREE.Matrix4().compose(a.clone().addScaledVector(d, 0.5), new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), d.clone().normalize()), V3(1, 1, 1))), M.rail, false);
    for (const x of [-width / 2 + 0.12, 0, width / 2 - 0.12]) add(new THREE.CylinderGeometry(0.012, 0.012, 0.075, 8).applyMatrix4(new THREE.Matrix4().compose(P(0.495, 0.76, x), new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), inward), V3(1, 1, 1))), M.rail, false);
  }
  // plano inclinado: x a lo ancho, y hacia arriba del plano, z hacia el observador
  const sd = V3(0.035 - 0.13, 1.47 - 0.99, 0).normalize();
  const slopeY = inward.clone().multiplyScalar(sd.x).addScaledVector(u, sd.y).normalize(), slopeZ = r.clone().cross(slopeY).normalize();
  const onSlope = (x: number, y: number, z: number) => P(0.0825, 1.23, x).addScaledVector(slopeY, y).addScaledVector(slopeZ, z);
  const slopeBox = (w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material, parent?: THREE.Object3D) =>
    add(new THREE.BoxGeometry(w, h, d).applyMatrix4(basis(r, slopeY, slopeZ, onSlope(x, y, z))), m, false, parent);
  const keyMat = std({ color: 0x3b3f45, roughness: 0.55, metalness: 0.2 });
  const mkCtl = (id: string, mesh: THREE.Mesh, sound: 'key' | 'switch', tip: Ctl['tip'], press: Ctl['press'], hits: THREE.Object3D[] = [mesh], glow = true): Ctl => {
    mesh.castShadow = false; for (const h of hits) h.userData.roomCtl = id;
    let setHover = (_on: boolean) => { /* sin resaltado */ };
    if (glow) {
      const m = track((mesh.material as THREE.MeshStandardMaterial).clone()); mesh.material = m;
      setHover = on => { m.emissive.set(on ? 0x2a4a66 : 0x000000); m.emissiveIntensity = on ? 0.7 : 0; };
    }
    const c: Ctl = { mesh, hits, sound, tip, press, setHover };
    ctls.set(id, c); return c;
  };

  // ── tres pantallas multifunción con cinco teclas a cada lado ──
  const pages: Page[] = ['orb', 'prop', 'nave'];
  const screens: { cv: ReturnType<typeof canvas>; tex: THREE.CanvasTexture }[] = [];
  const keyRest = new Map<string, V>(), keyPush = new Map<string, number>();
  [-0.5, 0, 0.5].forEach((x, m) => {
    slopeBox(0.44, 0.40, 0.03, x, 0, 0.015, M.bezel);
    const cv = canvas(640, 512), tex = new THREE.CanvasTexture(cv.c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    const sm = std({ color: 0x020304, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 1.15, roughness: 0.12, metalness: 0 });
    const scr = add(new THREE.PlaneGeometry(0.30, 0.24).applyMatrix4(basis(r, slopeY, slopeZ, onSlope(x, 0, 0.0305))), sm, false, ctlGroup);
    mkCtl(`mfd${m}`, scr, 'key', () => ({ title: `Pantalla multifunción ${m + 1}`, body: 'Las teclas de la izquierda eligen la página; las de la derecha, las acciones que la página rotula a su lado.' }), () => { /* la pantalla en sí no se opera */ }, [scr], false);
    screens.push({ cv, tex });
    for (const side of [-1, 1]) for (let j = 0; j < 5; j++) {
      const id = `mfd${m}:${side < 0 ? 'L' : 'R'}${j}`;
      const k = slopeBox(0.034, 0.024, 0.012, x + side * 0.188, 0.1 - j * 0.05, 0.036, keyMat, ctlGroup);
      keyRest.set(id, k.position.clone());
      mkCtl(id, k, 'key', (sim, sid) => {
        if (side < 0) { const p = PAGES[j]; return { title: `Página ${pageName(p, sci)}`, body: `Muestra la página ${pageName(p, sci)} en la pantalla ${m + 1}.` }; }
        const a = actionsOf(pages[m], sci)[j]; if (!a) return { title: 'Tecla sin función', body: `La página ${pageName(pages[m], sci)} no usa esta tecla.` };
        return { ...a.tip, body: `${a.tip.body}${a.on(stationOps(sim, sid)) ? ' (activo)' : ''}` };
      }, (sim, sid, now) => {
        keyPush.set(id, now);
        if (side < 0) { pages[m] = PAGES[j]; return; }
        const a = actionsOf(pages[m], sci)[j]; if (a) a.run(sim, sid, stationOps(sim, sid));
      });
    }
  });
  // ── anunciadores (izquierda) con prueba de lámparas ──
  const anCv = canvas(256, 384), anTex = new THREE.CanvasTexture(anCv.c); anTex.colorSpace = THREE.SRGBColorSpace;
  const anX = -width / 2 + 0.16;
  slopeBox(0.25, 0.42, 0.02, anX, 0, 0.01, M.bezel);
  add(new THREE.PlaneGeometry(0.2, 0.3).applyMatrix4(basis(r, slopeY, slopeZ, onSlope(anX, 0.04, 0.0205))), std({ color: 0x050505, emissive: 0xffffff, emissiveMap: anTex, emissiveIntensity: 1.0, roughness: 0.3 }), false, ctlGroup);
  { const k = slopeBox(0.05, 0.03, 0.016, anX, -0.155, 0.026, keyMat, ctlGroup); keyRest.set('prueba', k.position.clone());
    mkCtl('prueba', k, 'key', () => ({ title: 'Prueba de lámparas', body: 'Enciende todos los anunciadores 2 s para verificar que ninguna lámpara esté quemada.' }), (_s, _id, now) => { keyPush.set('prueba', now); }); }
  // ── interruptores (derecha): luces, focos y trasvases con tapa de protección ──
  const swX = width / 2 - 0.16;
  slopeBox(0.25, 0.42, 0.02, swX, 0, 0.01, M.bezel);
  const plCv = canvas(256, 432), plTex = new THREE.CanvasTexture(plCv.c); plTex.colorSpace = THREE.SRGBColorSpace; plTex.anisotropy = 8;
  { const x = plCv.x; x.fillStyle = '#26292e'; x.fillRect(0, 0, 256, 432); x.fillStyle = '#e8e4d8'; x.textAlign = 'center';
    x.font = '700 15px Arial'; x.fillText('LUCES DE LA SALA', 128, 26);
    x.font = '600 12px Arial'; x.fillText('NOCHE', 58, 112); x.fillText('TENUE', 128, 52); x.fillText('DÍA', 198, 112);
    x.font = '700 15px Arial'; x.fillText('FOCOS DEL PUERTO', 128, 152); x.font = '600 12px Arial'; x.fillText('ENC', 196, 186); x.fillText('APAG', 196, 222);
    x.font = '700 14px Arial'; x.fillText('TRASVASE LH₂', 128, 258); x.fillText('TRASVASE N₂H₄', 128, 348);
    x.strokeStyle = '#d9b02b'; x.lineWidth = 3; for (const y0 of [236, 326]) x.strokeRect(26, y0, 204, 92);
    for (let i = 0; i < 8; i++) { x.fillStyle = i % 2 ? '#d9b02b' : '#1b1b1b'; x.fillRect(26 + i * 25.5, 236, 25.5, 6); x.fillRect(26 + i * 25.5, 326, 25.5, 6); } }
  add(new THREE.PlaneGeometry(0.22, 0.38).applyMatrix4(basis(r, slopeY, slopeZ, onSlope(swX, 0, 0.0205))), std({ map: plTex, roughness: 0.6, metalness: 0.1 }), false);
  /** Posición en la placa (px de 256 × 432 → m de 0,22 × 0,38). */
  const plate = (px: number, py: number, z: number) => onSlope(swX + (px / 256 - 0.5) * 0.22, (0.5 - py / 432) * 0.38, z);
  const pivots = new Map<string, { g: THREE.Group; target: number }>();
  const lever = (id: string, px: number, py: number, rotary: boolean) => {
    const g = new THREE.Group(); g.position.copy(plate(px, py, 0.022)); g.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(r, slopeY, slopeZ)); ctlGroup.add(g);
    add(new THREE.CylinderGeometry(rotary ? 0.024 : 0.011, rotary ? 0.024 : 0.011, 0.006, 20).rotateX(Math.PI / 2).translate(0, 0, 0.003), M.trim, false, g);
    const pv = new THREE.Group(); g.add(pv);
    let mesh: THREE.Mesh;
    if (rotary) {
      mesh = add(new THREE.CylinderGeometry(0.017, 0.019, 0.02, 24).rotateX(Math.PI / 2).translate(0, 0, 0.016), keyMat, false, pv);
      add(new THREE.BoxGeometry(0.005, 0.02, 0.004).translate(0, 0.006, 0.027), M.trim, false, pv);
    } else {
      mesh = add(new THREE.CylinderGeometry(0.0045, 0.0035, 0.03, 10).translate(0, 0.015, 0).rotateX(Math.PI / 2).translate(0, 0, 0.004), M.hatch, false, pv);
      add(new THREE.SphereGeometry(0.006, 10, 8).translate(0, 0, 0.034), M.hatch, false, pv);
    }
    // objetivo invisible más grande que la palanca para el puntero
    const hit = new THREE.Mesh(new THREE.BoxGeometry(rotary ? 0.05 : 0.034, rotary ? 0.05 : 0.04, 0.045).translate(0, 0, 0.02), new THREE.MeshBasicMaterial({ visible: false })); g.add(hit);
    pivots.set(id, { g: pv, target: 0 });
    return { mesh, hits: [mesh, hit] };
  };
  { const l = lever('luces', 128, 96, true);
    mkCtl('luces', l.mesh, 'switch', (sim, sid) => ({ title: 'Luces de la sala', body: `Perilla de tres posiciones: noche (rojas, para ver afuera sin reflejos), tenue y día. Ahora: ${['noche', 'tenue', 'día'][stationOps(sim, sid).lights]}.` }),
      (sim, sid) => { const o = stationOps(sim, sid); setStationOp(sim, sid, 'lights', ((o.lights + 1) % 3) as 0 | 1 | 2); }, l.hits); }
  { const l = lever('focos', 128, 204, false);
    mkCtl('focos', l.mesh, 'switch', (sim, sid) => ({ title: 'Focos del puerto', body: `Iluminan el puerto y la nave acoplada desde afuera. Ahora: ${stationOps(sim, sid).floods ? 'encendidos' : 'apagados'}.` }),
      (sim, sid) => { const o = stationOps(sim, sid); setStationOp(sim, sid, 'floods', !o.floods); sim.say('info', `Focos del puerto ${o.floods ? 'apagados' : 'encendidos'}.`); }, l.hits); }
  const guards = new Map<string, { g: THREE.Group; open: number }>();
  const guardMat = std({ color: 0xb3261e, roughness: 0.25, metalness: 0, transparent: true, opacity: 0.62 });
  for (const [id, py, what] of [['feedLH2', 290, 'lh2'], ['feedN2H4', 380, 'n2h4']] as [string, number, 'lh2' | 'n2h4'][]) {
    const l = lever(id, 128, py, false);
    mkCtl(id, l.mesh, 'switch', (sim, sid) => {
      const o = stationOps(sim, sid), on = what === 'lh2' ? o.feedLH2 : o.feedN2H4;
      return { title: what === 'lh2' ? 'Trasvase de LH₂' : 'Trasvase de hidracina', body: `Interruptor con tapa: abre la línea de ${what === 'lh2' ? 'hidrógeno líquido' : 'hidracina'} del depósito de la estación a la nave acoplada. ${on ? 'Trasvasando.' : 'Cerrada.'}` };
    }, (sim, sid) => toggleFeed(sim, sid, stationOps(sim, sid), what), l.hits);
    // tapa de protección (roja translúcida) con bisagra arriba: se levanta con el puntero encima o con la línea abierta
    const gg = new THREE.Group(); gg.position.copy(plate(128, py - 24, 0.024)); gg.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(r, slopeY, slopeZ)); ctlGroup.add(gg);
    add(new THREE.BoxGeometry(0.05, 0.058, 0.04).translate(0, -0.03, 0.02), guardMat, false, gg);
    guards.set(id, { g: gg, open: 0 });
  }
  // ── teclado y bola de seguimiento sobre el escritorio ──
  {
    const top = P(0.31, 0.935, -0.12), tY = inward.clone().multiplyScalar(-0.24).addScaledVector(u, 0.025).normalize(), tZ = r.clone().cross(tY).normalize();
    add(new THREE.BoxGeometry(0.44, 0.15, 0.018).applyMatrix4(basis(r, tY, tZ, top.clone().addScaledVector(tZ, 0.009))), M.bezel, false);
    const im = new THREE.InstancedMesh(new THREE.BoxGeometry(0.0235, 0.0235, 0.008), std({ color: 0x2c2f34, roughness: 0.6 }), 15 * 5 + 1);
    const mtx = new THREE.Matrix4(), keyAt = (i: number, j: number) => top.clone().addScaledVector(r, -0.196 + i * 0.028).addScaledVector(tY, 0.056 - j * 0.028).addScaledVector(tZ, 0.022);
    let n = 0;
    for (let j = 0; j < 5; j++) for (let i = 0; i < 15; i++) { if (j === 4 && i >= 4 && i <= 10) continue; im.setMatrixAt(n++, mtx.copy(basis(r, tY, tZ, keyAt(i, j)))); }
    im.setMatrixAt(n++, mtx.copy(basis(r, tY, tZ, keyAt(7, 4))).multiply(new THREE.Matrix4().makeScale(7.6, 1, 1)));
    im.count = n; ctlGroup.add(im);
    const tb = P(0.31, 0.95, 0.3);
    add(new THREE.CylinderGeometry(0.035, 0.04, 0.02, 24).applyMatrix4(basis(r, tZ, tY.clone().negate(), tb)), M.bezel, false);
    add(new THREE.SphereGeometry(0.022, 20, 14).translate(tb.x + tZ.x * 0.012, tb.y + tZ.y * 0.012, tb.z + tZ.z * 0.012), std({ color: 0x8a96a6, roughness: 0.15, metalness: 0.1 }), false);
  }

  // ── anunciadores ──
  const lamps = (sim: Simulation, id: string, o: StationOps, test: boolean) => {
    const s = sim.ship, t = sim.t;
    const L: [string, string, boolean, string][] = [
      ['PUERTO', 'OCUPADO', s.docked === id, '#3ddc84'], ['TRASVASE', 'LH₂', o.feedLH2, '#4fd1e8'], ['TRASVASE', 'N₂H₄', o.feedN2H4, '#4fd1e8'],
      ['PROPULSIÓN', sci ? 'HALL' : 'ANILLO', sci ? thrustLevel(o, t) > 0.3 : true, '#4fd1e8'], ['ENLACE', o.hga ? 'BANDA Ka' : 'BAJA GAN.', true, o.hga ? '#3ddc84' : '#ffb020'],
      ['RADAR', 'PASADA', o.sarT > t, '#4fd1e8'], ['DEPÓSITO', 'LH₂ BAJO', o.lh2 < 0.15 * (DEPOT[id]?.lh2 ?? 1), '#ffb020'], ['FOCOS', 'PUERTO', o.floods, '#3ddc84'],
    ];
    return L.map(([a, b, on, col]) => ({ a, b, on: test || on, col }));
  };
  let annKey = '';
  const drawAnn = (ls: ReturnType<typeof lamps>) => {
    const x = anCv.x; x.fillStyle = '#0a0b0c'; x.fillRect(0, 0, 256, 384);
    ls.forEach((l, i) => {
      const cx = (i % 2) * 128 + 6, cy = Math.floor(i / 2) * 96 + 6;
      x.fillStyle = l.on ? l.col : '#15171a'; x.fillRect(cx, cy, 116, 84);
      x.fillStyle = l.on ? '#0b0c0d' : '#3d4148'; x.textAlign = 'center'; x.font = '700 16px Arial'; x.fillText(l.a, cx + 58, cy + 36); x.font = '700 14px Arial'; x.fillText(l.b, cx + 58, cy + 60); x.textAlign = 'left';
    });
    anTex.needsUpdate = true;
  };
  return {
    pageOf: cid => pages[+cid[3]],
    animate(o, now, dt, hovered) {
      for (const [id, t0] of keyPush) { const c = ctls.get(id)!, rest = keyRest.get(id)!, k = now - t0 < 0.12 ? 1 : 0; c.mesh.position.copy(rest).addScaledVector(slopeZ, -0.004 * k); if (!k) keyPush.delete(id); }
      const tgt: Record<string, number> = { luces: [-0.8, 0, 0.8][o.lights], focos: o.floods ? 0.45 : -0.45, feedLH2: o.feedLH2 ? 0.45 : -0.45, feedN2H4: o.feedN2H4 ? 0.45 : -0.45 };
      for (const [id, p] of pivots) {
        p.target = tgt[id] ?? 0;
        if (id === 'luces') p.g.rotation.z += (-p.target - p.g.rotation.z) * Math.min(1, dt * 14);
        else p.g.rotation.x += (-p.target - p.g.rotation.x) * Math.min(1, dt * 18);
      }
      for (const [id, gd] of guards) { const want = hovered === id || (id === 'feedLH2' ? o.feedLH2 : o.feedN2H4) ? 1 : 0; gd.open += (want - gd.open) * Math.min(1, dt * 8); gd.g.rotation.x = -1.9 * gd.open; }
    },
    draw(sim, id, o, reported, lampTest) {
      screens.forEach((sc, m) => { drawMfd(sc.cv.x, sim, id, o, pages[m], sci, reported); sc.tex.needsUpdate = true; });
      const ls = lamps(sim, id, o, lampTest), k = ls.map(l => +l.on).join('');
      if (k !== annKey) { annKey = k; drawAnn(ls); }
    },
  };
}

// ── páginas de las pantallas multifunción (640 × 512) ───────────────────────────
const C = { w: '#e6edf2', g: '#3ddc84', c: '#4fd1e8', a: '#ffb020', m: '#e070ff', d: '#6a7682', bg: '#030507' };
const fmtN = (v: number, d = 0) => v.toLocaleString('es-AR', { maximumFractionDigits: d, minimumFractionDigits: d });

function drawMfd(x: CanvasRenderingContext2D, sim: Simulation, id: string, o: StationOps, page: Page, sci: boolean, reported: boolean) {
  const W = 640, H = 512, ky = [42, 149, 256, 363, 469];
  x.fillStyle = C.bg; x.fillRect(0, 0, W, H);
  // rótulos de las teclas: páginas a la izquierda, acciones a la derecha, a la altura de cada tecla
  x.font = '700 19px Consolas, monospace'; x.textBaseline = 'middle';
  PAGES.forEach((p, j) => {
    const sel = p === page;
    if (sel) { x.fillStyle = C.w; x.fillRect(4, ky[j] - 15, 96, 30); }
    x.fillStyle = sel ? C.bg : C.w; x.textAlign = 'left'; x.fillText(pageName(p, sci), 10, ky[j]);
  });
  actionsOf(page, sci).forEach((a, j) => {
    const on = a.on(o);
    x.strokeStyle = on ? C.g : C.d; x.lineWidth = 2; x.strokeRect(W - 104, ky[j] - 15, 100, 30);
    if (on) { x.fillStyle = 'rgba(61,220,132,0.18)'; x.fillRect(W - 104, ky[j] - 15, 100, 30); }
    x.fillStyle = on ? C.g : C.c; x.textAlign = 'right'; x.fillText(a.label, W - 10, ky[j]);
  });
  x.textAlign = 'left'; x.textBaseline = 'alphabetic';
  const X0 = 112, X1 = 528;
  x.strokeStyle = '#1b2733'; x.lineWidth = 1; x.strokeRect(X0 - 4, 6, X1 - X0 + 8, H - 12);
  const st = STATIONS[id], sys = sim.u.sys(st.systemId), t = sim.t;
  const title = (s: string) => { x.fillStyle = C.w; x.font = '700 22px Consolas, monospace'; x.textAlign = 'center'; x.fillText(s, (X0 + X1) / 2, 34); x.textAlign = 'left'; x.fillStyle = '#1b2733'; x.fillRect(X0, 44, X1 - X0, 2); };
  const row = (i: number, k: string, v: string, col = C.g, y0 = 78) => { x.font = '18px Consolas, monospace'; x.fillStyle = C.d; x.fillText(k, X0 + 6, y0 + i * 27); x.fillStyle = col; x.textAlign = 'right'; x.fillText(v, X1 - 6, y0 + i * 27); x.textAlign = 'left'; };
  const bar = (yy: number, label: string, f: number, txt: string, col = C.g) => {
    x.font = '16px Consolas, monospace'; x.fillStyle = C.d; x.fillText(label, X0 + 6, yy - 6);
    x.fillStyle = C.w; x.textAlign = 'right'; x.fillText(txt, X1 - 6, yy - 6); x.textAlign = 'left';
    x.strokeStyle = C.d; x.strokeRect(X0 + 6, yy, X1 - X0 - 12, 16); x.fillStyle = col; x.fillRect(X0 + 8, yy + 2, Math.max(0, Math.min(1, f)) * (X1 - X0 - 16), 12);
  };
  const S = sys.stateOf(id, t), Pst = sys.stateOf(st.parent, t), par = sys.byId.get(st.parent)!;
  const rel = { r: sub(S.r, Pst.r), v: sub(S.v, Pst.v) }, mu = 6.674e-11 * par.mass, sum = orbitSummary(rel, mu);
  const tk = thrustLevel(o, t);
  if (page === 'orb') {
    title(`ÓRBITA · ${st.short.toUpperCase()}`);
    // esquema en el plano de la órbita: el cuerpo en el foco, el periastro y la estación
    const rr = len(rel.r), vv = len(rel.v), ev = sub(scale(rel.r, vv * vv - mu / rr), scale(rel.v, dot(rel.r, rel.v)));
    const e = Math.max(1e-6, sum.e), h = cross(rel.r, rel.v), ex = scale(ev, 1 / Math.max(1e-30, len(ev))), ey = cross(scale(h, 1 / len(h)), ex);
    const a = sum.a, b = a * Math.sqrt(1 - Math.min(0.99, e * e)), cx = (X0 + X1) / 2, cy = 172, k = 112 / Math.max(a * (1 + e), par.radius * 1.2);
    x.strokeStyle = '#173024'; x.lineWidth = 1; x.beginPath(); x.moveTo(X0, cy); x.lineTo(X1, cy); x.stroke();
    x.fillStyle = '#2a343e'; x.beginPath(); x.arc(cx, cy, par.radius * k, 0, Math.PI * 2); x.fill();
    x.strokeStyle = C.g; x.lineWidth = 2; x.beginPath(); x.ellipse(cx - a * e * k, cy, a * k, b * k, 0, 0, Math.PI * 2); x.stroke();
    x.fillStyle = C.c; x.beginPath(); x.arc(cx + a * (1 - e) * k, cy, 3.5, 0, Math.PI * 2); x.fill(); x.font = '14px Consolas, monospace'; x.fillText('Pe', cx + a * (1 - e) * k + 6, cy - 6);
    x.fillStyle = C.m; x.beginPath(); x.arc(cx + dot(rel.r, ex) * k, cy - dot(rel.r, ey) * k, 6, 0, Math.PI * 2); x.fill();
    const inc = Math.acos(Math.max(-1, Math.min(1, h.z / len(h)))) * 57.2958;
    row(0, 'altura', `${fmtN((rr - par.radius) / 1e3, 0)} km`, C.g, 318); row(1, 'velocidad', `${fmtN(vv, 0)} m/s`, C.g, 318); row(2, 'período', fmtDuration(sum.T), C.g, 318);
    row(3, 'excentricidad', fmtN(sum.e, 4), C.g, 318); row(4, 'inclinación', `${fmtN(inc, 1)}°`, C.g, 318); row(5, 'cuerpo central', par.name, C.w, 318);
    row(6, 'hora de misión', fmtDuration(t), C.c, 318);
  } else if (page === 'prop' && sci) {
    title('PROPULSIÓN ELÉCTRICA');
    const p = 0.9 + 1.1 * tk;
    bar(84, 'REACTOR · POTENCIA ELÉCTRICA', p / 2.2, `${fmtN(p, 2)} MWe`, tk > 0.3 ? C.c : C.g);
    bar(134, 'RADIADORES · LADO CALIENTE', (220 + 150 * tk) / 500, `${fmtN(720 + 150 * tk, 0)} K`, tk > 0.6 ? C.a : C.g);
    bar(184, 'XENÓN', 0.82, '41 t · 82 %');
    for (let i = 0; i < 6; i++) {
      const cx = X0 + 50 + i * 64, cy = 252; x.strokeStyle = C.w; x.lineWidth = 2; x.beginPath(); x.arc(cx, cy, 20, 0, Math.PI * 2); x.stroke();
      if (tk > 0.05) { x.fillStyle = `rgba(79,209,232,${0.25 + 0.7 * tk})`; x.beginPath(); x.arc(cx, cy, 15, 0, Math.PI * 2); x.fill(); }
      x.fillStyle = C.d; x.font = '13px Consolas, monospace'; x.textAlign = 'center'; x.fillText(`H${i + 1}`, cx, cy + 38); x.textAlign = 'left';
    }
    row(0, 'modo', o.thr === 'auto' ? 'AUTOMÁTICO' : o.thr === 'on' ? 'MANUAL · ENCENDIDO' : 'MANUAL · APAGADO', o.thr === 'auto' ? C.g : C.a, 328);
    row(1, 'empuje', `${fmtN(120 * tk, 0)} N`, tk > 0.05 ? C.c : C.g, 328);
    if (o.thr === 'auto') {
      let dtn = 0; const burning = tk > 0.3;
      for (let i = 1; i < 600; i++) { if ((thrustLevel(o, t + i * 10) > 0.3) !== burning) { dtn = i * 10; break; } }
      row(2, burning ? 'fin del arco en' : 'próximo arco en', fmtDuration(dtn), C.w, 328);
    }
    row(3, 'reubicación a LEO', 'Δv 7,6 km/s · 15 meses', C.w, 328);
    row(4, 'consumo de xenón', `${fmtN(tk * 4.6, 1)} mg/s`, C.g, 328);
  } else if (page === 'prop') {
    title('ANILLO · POTENCIA');
    bar(84, 'ANILLO · GIRO', 0.8, '2,4 rpm · 0,28 g'); bar(134, 'ALAS SOLARES', 0.78, '310 kW'); bar(184, 'RESERVA DE AGUA', 0.94, '94 %');
    row(0, 'cojinete', 'NOMINAL', C.g, 250); row(1, 'tripulación', '46', C.w, 250); row(2, 'radiación (día)', '0,32 mSv', C.g, 250); row(3, 'temperatura', '21,4 °C', C.g, 250);
  } else if (page === 'nave') {
    title('NAVE ACOPLADA');
    const s = sim.ship, ours = s.docked === id, dep = DEPOT[id] ?? DEPOT.umbral;
    row(0, 'Golondrina', ours ? 'PUERTO CENITAL' : s.systemId === st.systemId ? `a ${fmtN(len(sub(s.r, S.r)) / 1e3, 1)} km` : 'FUERA DEL SISTEMA', ours ? C.g : C.a);
    bar(124, `LH₂${o.feedLH2 ? '  ◄ TRASVASE' : ''}`, s.lh2 / SHIP.lh2Max, `${fmtN(s.lh2 / 1e3, 2)} / ${SHIP.lh2Max / 1e3} t`, o.feedLH2 ? C.c : C.g);
    bar(176, `N₂H₄${o.feedN2H4 ? '  ◄ TRASVASE' : ''}`, s.n2h4 / SHIP.hydrazineMax, `${fmtN(s.n2h4, 0)} / ${SHIP.hydrazineMax} kg`, o.feedN2H4 ? C.c : C.g);
    row(0, 'depósito LH₂', `${fmtN(o.lh2 / 1e3, 1)} de ${dep.lh2 / 1e3} t`, o.lh2 < 0.15 * dep.lh2 ? C.a : C.w, 230);
    row(1, 'depósito N₂H₄', `${fmtN(o.n2h4, 0)} kg`, C.w, 230);
    row(2, 'llenado de LH₂ en', o.feedLH2 ? fmtDuration((SHIP.lh2Max - s.lh2) / FEED.lh2) : '—', C.c, 230);
    row(3, 'umbilical', ours ? '500 kW · 300 kW frío' : 'DESCONECTADO', ours ? C.g : C.d, 230);
    row(4, 'acumulador', `${fmtN(s.accumulator / 1e9, 2)} GJ`, C.g, 230);
    row(5, 'reactor', `${fmtN(s.reactorSet * 100, 0)} %`, C.g, 230);
  } else if (page === 'cien' && sci) {
    title('CIENCIA');
    const left = o.sarT - t;
    bar(84, 'RADAR SAR · PASADA', left > 0 ? 1 - left / SAR_PASS : 0, left > 0 ? `${fmtDuration(left)} restante` : 'EN ESPERA', left > 0 ? C.c : C.d);
    x.font = '16px Consolas, monospace'; x.fillStyle = C.d; x.fillText('MAGNETÓMETRO (nT)', X0 + 6, 140);
    x.strokeStyle = '#1b2733'; x.strokeRect(X0 + 6, 148, X1 - X0 - 12, 90);
    x.strokeStyle = C.g; x.lineWidth = 1.5; x.beginPath();
    for (let i = 0; i <= 200; i++) { const tt = t - (200 - i) * 6, v = 3.1 + Math.sin(tt / 900) * 0.6 + Math.sin(tt / 97) * 0.15 + Math.sin(tt / 13.7) * 0.05, px = X0 + 6 + (i / 200) * (X1 - X0 - 12), py = 238 - ((v - 2.2) / 1.8) * 90; if (i) x.lineTo(px, py); else x.moveTo(px, py); }
    x.stroke();
    row(0, 'telescopio', 'CAMPO PROFUNDO · 4 h', C.w, 282); row(1, 'espectrómetro γ', `${fmtN(410 + Math.sin(t / 77) * 25, 0)} cps`, C.g, 282);
    row(2, 'muestras lunares', '214 en cuarentena', C.w, 282); row(3, 'guantera', 'NIVEL 2 · ESTANCA', C.g, 282);
    row(4, 'datos a bajar', `${fmtN(18.4 + ((t / 600) % 30), 1)} GB`, C.c, 282);
  } else if (page === 'cien') {
    title('TRÁFICO');
    row(0, 'GJ 784', 'EXPEDICIÓN EN CURSO', C.c); row(1, 'Petrel', 'SIN SEÑAL · 3,2 a', C.a); row(2, 'Ceniza', 'DESCENSOS: 2/semana', C.w); row(3, 'Albatros', 'PUERTO +Y · DESCARGA', C.g);
  } else {
    title('ENLACE');
    const earth = id === 'selene' && sys.byId.has('sol-d') ? len(sub(sys.posOf('sol-d', t), S.r)) : 0;
    const cx = X0 + 92, cy = 166; x.strokeStyle = C.d; x.lineWidth = 1;
    for (const rr of [30, 60, 90]) { x.beginPath(); x.arc(cx, cy, rr, 0, Math.PI * 2); x.stroke(); }
    x.beginPath(); x.moveTo(cx - 90, cy); x.lineTo(cx + 90, cy); x.moveTo(cx, cy - 90); x.lineTo(cx, cy + 90); x.stroke();
    if (o.hga) { const a = (t / 3e4) % (Math.PI * 2); x.fillStyle = C.c; x.beginPath(); x.arc(cx + Math.cos(a) * 52, cy + Math.sin(a) * 52, 7, 0, Math.PI * 2); x.fill(); }
    else { x.fillStyle = C.a; x.font = '700 16px Consolas, monospace'; x.textAlign = 'center'; x.fillText('PLEGADA', cx, cy + 6); x.textAlign = 'left'; }
    x.font = '16px Consolas, monospace'; x.fillStyle = C.d; x.fillText('ANTENA ALTA GANANCIA', X0 + 200, 92);
    x.fillStyle = o.hga ? C.g : C.a; x.font = '700 18px Consolas, monospace'; x.fillText(o.hga ? 'SIGUIENDO' : 'PLEGADA', X0 + 200, 118);
    bar(300, 'MARGEN DEL ENLACE', o.hga ? 0.72 : 0.18, o.hga ? '+7,2 dB' : '+1,8 dB', o.hga ? C.g : C.a);
    row(0, 'banda', o.hga ? 'Ka · 26 GHz' : 'S · 2,2 GHz', C.w, 350);
    row(1, 'tasa de datos', o.hga ? '620 Mbit/s' : '64 kbit/s', o.hga ? C.g : C.a, 350);
    row(2, 'destino', earth ? 'Tierra · control' : 'red de balizas', C.w, 350);
    if (earth) row(3, 'retardo de la luz', `${fmtN(earth / 299792458, 3)} s`, C.c, 350);
    if (reported) { x.fillStyle = C.g; x.font = '700 18px Consolas, monospace'; x.textAlign = 'center'; x.fillText('INFORME ENVIADO', (X0 + X1) / 2, 478); x.textAlign = 'left'; }
  }
}

/** Portátil: el cronograma de a bordo del día, con la actividad en curso resaltada. */
function drawLaptop(x: CanvasRenderingContext2D, sim: Simulation, id: string, o: StationOps) {
  x.fillStyle = '#e9edf1'; x.fillRect(0, 0, 640, 400);
  x.fillStyle = '#1f3b63'; x.fillRect(0, 0, 640, 40); x.fillStyle = '#fff'; x.font = '700 19px Arial'; x.fillText(`CRONOGRAMA DE A BORDO · ${STATIONS[id].short.toUpperCase()}`, 14, 27);
  const day = Math.floor(sim.t / 86400), hr = (sim.t % 86400) / 3600;
  x.font = '600 15px Arial'; x.textAlign = 'right'; x.fillText(`DÍA ${day + 1} · ${String(Math.floor(hr)).padStart(2, '0')}:${String(Math.floor((hr % 1) * 60)).padStart(2, '0')}`, 626, 27); x.textAlign = 'left';
  const plan: [number, number, string][] = [[6, 7, 'Despertar · higiene · desayuno'], [7, 8, 'Conferencia con el centro de control'], [8, 11, 'Guantera: muestras de regolito'], [11, 12.5, 'Ejercicio (cinta y bicicleta)'], [12.5, 13.5, 'Almuerzo'],
    [13.5, 16, o.feedLH2 ? 'Trasvase de LH₂ a la Golondrina' : 'Mantenimiento: filtros del soporte vital'], [16, 17.5, 'Radar: pasadas sobre el polo sur'], [17.5, 19, 'Ejercicio'], [19, 21, 'Cena · tiempo libre'], [21, 30, 'Sueño']];
  plan.forEach(([a, b, s], i) => {
    const y = 56 + i * 33, cur = (hr >= a && hr < b) || (a > 20 && (hr >= a || hr < 6));
    if (cur) { x.fillStyle = '#ffd86b'; x.fillRect(8, y - 4, 624, 30); }
    x.fillStyle = '#5a6470'; x.font = '15px Consolas, monospace'; x.fillText(`${String(Math.floor(a % 24)).padStart(2, '0')}:${a % 1 ? '30' : '00'}`, 16, y + 16);
    x.fillStyle = '#1b2430'; x.font = `${cur ? 700 : 500} 16px Arial`; x.fillText(s, 90, y + 16);
  });
}

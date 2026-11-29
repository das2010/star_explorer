// Depósito de combustible automático en un punto de Lagrange (vista exterior). Marco propio: +Z = eje del puerto de
// acople (el plano de acople a 45 m del centro, como StationDef.port). Una celosía central de 80 m, tres anillos de
// seis tanques desmontables de 40 t (cilindros de 2,6 m de radio y 24 m con aislamiento multicapa), dos alas de paneles
// solares para los criocoolers, el brazo robótico que cambia los tanques y una baliza que destella.
import * as THREE from 'three';
import type { StationModel } from './station.ts';
import { mliTextures } from './exterior.ts';
import { mliColor } from './exteriorFx.ts';

export const DEPOT_PORT_Z = 45;

export function buildDepotModel(): StationModel {
  const group = new THREE.Group();
  group.name = 'depot';
  const mliT = mliTextures(11), mliC = mliColor(11);
  mliT.bump.repeat.set(4, 2); mliT.rough.repeat.set(4, 2); mliC.repeat.set(4, 2);
  const M = {
    mli: new THREE.MeshStandardMaterial({ color: 0xe2e4e6, map: mliC, bumpMap: mliT.bump, bumpScale: 2, roughnessMap: mliT.rough, roughness: 0.5, metalness: 0.45 }),
    truss: new THREE.MeshStandardMaterial({ color: 0x9aa0a8, roughness: 0.45, metalness: 0.7 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x3a3f46, roughness: 0.5, metalness: 0.6 }),
    alu: new THREE.MeshStandardMaterial({ color: 0xc4c9cf, roughness: 0.35, metalness: 0.85 }),
    solar: new THREE.MeshStandardMaterial({ color: 0x1b2a55, roughness: 0.3, metalness: 0.4, side: THREE.DoubleSide }),
    yellow: new THREE.MeshStandardMaterial({ color: 0xe8b41c, roughness: 0.55 }),
    beacon: new THREE.MeshBasicMaterial({ color: 0xff3b30 }),
  };
  const add = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); group.add(o); return o; };
  // celosía central (cuatro largueros y marcos cada 8 m)
  for (const [x, y] of [[1.4, 1.4], [-1.4, 1.4], [1.4, -1.4], [-1.4, -1.4]]) add(new THREE.BoxGeometry(0.25, 0.25, 84), M.truss, x, y, 0);
  for (let z = -40; z <= 40; z += 8) { add(new THREE.BoxGeometry(3.05, 0.18, 0.18), M.truss, 0, 1.4, z); add(new THREE.BoxGeometry(3.05, 0.18, 0.18), M.truss, 0, -1.4, z); add(new THREE.BoxGeometry(0.18, 3.05, 0.18), M.truss, 1.4, 0, z); add(new THREE.BoxGeometry(0.18, 3.05, 0.18), M.truss, -1.4, 0, z); }
  // puerto de acople: módulo cilíndrico con el anillo de captura en el plano de acople
  const mod = add(new THREE.CylinderGeometry(2.0, 2.0, 5, 32), M.alu, 0, 0, DEPOT_PORT_Z - 3.5); mod.rotation.x = Math.PI / 2;
  const ring = add(new THREE.TorusGeometry(1.1, 0.12, 12, 40), M.dark, 0, 0, DEPOT_PORT_Z - 0.4); ring.rotation.set(0, 0, 0);
  const adapter = add(new THREE.CylinderGeometry(1.0, 1.3, 1.2, 32), M.alu, 0, 0, DEPOT_PORT_Z - 0.8); adapter.rotation.x = Math.PI / 2;
  // tanques desmontables: tres anillos de seis alrededor de la celosía
  const tankG = new THREE.CapsuleGeometry(2.6, 18.8, 8, 28);
  const tanks: THREE.Mesh[] = [];
  for (const [ringI, z] of [-28, -4, 20].entries()) for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + (ringI % 2) * (Math.PI / 6);
    const t = add(tankG, M.mli, Math.cos(a) * 7.4, Math.sin(a) * 7.4, z);
    t.rotation.x = Math.PI / 2;
    tanks.push(t);
    // brazo de sujeción a la celosía
    const arm = add(new THREE.BoxGeometry(4.8, 0.22, 0.22), M.truss, Math.cos(a) * 3.9, Math.sin(a) * 3.9, z);
    arm.rotation.z = a;
  }
  // bandas amarillas de las asas de agarre del brazo
  for (const t of tanks) { const b = new THREE.Mesh(new THREE.CylinderGeometry(2.66, 2.66, 0.6, 28, 1, true), M.yellow); b.rotation.x = Math.PI / 2; b.position.copy(t.position); group.add(b); }
  // paneles solares de los criocoolers
  for (const sgn of [1, -1]) {
    add(new THREE.BoxGeometry(0.3, 0.3, 14), M.truss, sgn * 9, 0, -38).rotation.set(0, Math.PI / 2, 0);
    const p = add(new THREE.BoxGeometry(26, 0.08, 9), M.solar, sgn * 30, 0, -38);
    p.rotation.set(0, 0, 0);
  }
  // brazo robótico (dos tramos) junto al puerto
  add(new THREE.CylinderGeometry(0.35, 0.35, 14, 12), M.alu, 3.2, 0, 34).rotation.set(0, 0, Math.PI / 2.6);
  add(new THREE.CylinderGeometry(0.3, 0.3, 12, 12), M.alu, 8.5, 2.5, 30).rotation.set(0.6, 0, 0.3);
  // baliza
  const beacon = add(new THREE.SphereGeometry(0.35, 12, 8), M.beacon, 0, 2.2, DEPOT_PORT_Z - 6);
  const allMats = Object.values(M).filter((m): m is THREE.MeshStandardMaterial => m instanceof THREE.MeshStandardMaterial);
  return {
    group,
    update(_t: number, now: number) { beacon.visible = (now % 1.5) < 0.18; },
    setEnv(env: THREE.Texture, k: number) { for (const m of allMats) { m.envMap = env; m.envMapIntensity = k; m.needsUpdate = true; } },
    setNear() { /* sin focos */ },
    setDocked() { /* sin escotilla */ },
    setViewer() { /* sin piezas finas */ },
  };
}

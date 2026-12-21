import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { Simulation, WARP_LEVELS } from '../src/sim/simulation.ts';
import { WARP } from '../src/ship/config.ts';
import { formationLeft, FOLD_VISUAL_S } from '../src/ship/warp.ts';
import { FOLD_U, foldDir } from '../src/render/foldSpace.ts';
import type { Catalog } from '../src/universe/universe.ts';

const catalog = JSON.parse(readFileSync(new URL('../src/data/catalog.json', import.meta.url), 'utf8')) as Catalog;

test('Plegado: en los últimos 15 s de la formación la aceleración temporal queda en ×1 (antes, ×10)', () => {
  const sim = new Simulation(catalog, 5);
  sim.ship.docked = null;
  sim.warp.phase = 'forming';
  sim.warp.plan = { destSystem: 'gj784', exit: { x: 0, y: 0, z: 0 }, vEffC: 400 };
  const paidFor = (left: number) => (1 - left / WARP.formationTime) * WARP.formationEnergy;
  sim.warp.formEnergyPaid = paidFor(40);
  assert.ok(Math.abs(formationLeft(sim.warp) - 40) < 1e-6);
  assert.equal(WARP_LEVELS[sim.maxWarpIdx()], 10);
  sim.warp.formEnergyPaid = paidFor(FOLD_VISUAL_S - 1);
  assert.equal(WARP_LEVELS[sim.maxWarpIdx()], 1);
  assert.match(sim.warpLimit().why, /plegando/);
  sim.warp.phase = 'idle';
  assert.equal(formationLeft(sim.warp), Infinity);
});

test('Plegado: la deformación del cielo es la aberración (hacia la proa, más brillante adelante) y nula sin plegado', () => {
  const U = FOLD_U;
  U.uFoldAxis.value.set(1, 0, 0); U.uFoldTwist.value = 0; U.uFoldRipple.value = 0;
  U.uFoldOn.value = 1; U.uFoldEta.value = 0;
  const d0 = new THREE.Vector3(0, 1, 0);
  assert.equal(foldDir(d0), 1);
  assert.ok(d0.distanceTo(new THREE.Vector3(0, 1, 0)) < 1e-12);
  U.uFoldEta.value = 2;
  const b = Math.tanh(2);
  // una dirección a 90° de la proa se ve a θ' con cos θ' = β, y su factor Doppler es γ
  const d = new THREE.Vector3(0, 1, 0), D = foldDir(d);
  assert.ok(Math.abs(d.x - b) < 1e-9, `cos θ' = ${d.x}`);
  assert.ok(Math.abs(D - Math.cosh(2)) < 1e-9);
  // lo de atrás (a 150°) también se corre hacia adelante, pero queda tenue (D < 1)
  const back = new THREE.Vector3(Math.cos(150 * Math.PI / 180), Math.sin(150 * Math.PI / 180), 0), Db = foldDir(back);
  assert.ok(back.x > Math.cos(150 * Math.PI / 180) && Db < 1);
  assert.ok(Math.abs(back.length() - 1) < 1e-9);
  U.uFoldEta.value = 0; U.uFoldOn.value = 0;
});

test('Plegado: en el tránsito la deformación envuelve la nave (sombras a proa y a popa, pliegues a los costados)', () => {
  const U = FOLD_U, set = (o: Partial<Record<keyof typeof U, number>>) => { for (const [k, v] of Object.entries(o)) (U[k as keyof typeof U] as { value: number }).value = v; };
  U.uFoldAxis.value.set(1, 0, 0);
  set({ uFoldOn: 1, uFoldEta: 0, uFoldTwist: 0, uFoldRipple: 0, uFoldFore: Math.tan(0.065), uFoldAft: Math.tan(0.25), uFoldWave: 0 });
  const seen = (deg: number) => { const r = deg * Math.PI / 180, d = new THREE.Vector3(Math.cos(r), Math.sin(r), 0); foldDir(d); assert.ok(Math.abs(d.length() - 1) < 1e-9); return Math.acos(Math.max(-1, Math.min(1, d.x))); };
  let last = 0;
  for (let g = 0; g <= 180; g += 5) { const th = seen(g); assert.ok(th >= 0.13 - 2e-3 && th <= Math.PI - 0.5 + 1e-6, `${g}° cae en una sombra`); assert.ok(th >= last, 'conserva el orden'); last = th; }
  // los pliegues mueven el cielo en todas las direcciones, no sólo adelante
  set({ uFoldFore: 0, uFoldAft: 0, uFoldWave: 0.085 });
  for (const v of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
    let max = 0;
    for (let t = 0; t < 8; t += 0.5) { U.uFoldTime.value = t; const o = new THREE.Vector3(...v as [number, number, number]), d = o.clone(); foldDir(d); max = Math.max(max, d.angleTo(o)); }
    assert.ok(max > 0.04 && max < 0.35, `${v}: ${max}`);
  }
  // desde afuera, nada (en su imagen principal) queda dentro del contorno de la burbuja
  U.uFoldExtAxis.value.set(0, 0, 1); set({ uFoldWave: 0, uFoldExt: 0.2 });
  const d = new THREE.Vector3(0.01, 0, 1).normalize(); foldDir(d);
  assert.ok(Math.acos(d.z) >= 2 * Math.atan(0.2) - 1e-9);
  set({ uFoldOn: 0, uFoldExt: 0, uFoldTime: 0 });
});

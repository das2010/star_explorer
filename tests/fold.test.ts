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
  U.uFoldEta.value = 0;
  const d0 = new THREE.Vector3(0, 1, 0);
  assert.equal(foldDir(d0), 1);
  assert.deepEqual(d0.toArray(), [0, 1, 0]);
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
  U.uFoldEta.value = 0;
});

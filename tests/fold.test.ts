import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { Simulation, WARP_LEVELS } from '../src/sim/simulation.ts';
import { WARP } from '../src/ship/config.ts';
import { formationLeft, FOLD_VISUAL_S } from '../src/ship/warp.ts';
import { FOLD_U, foldDir } from '../src/render/foldSpace.ts';
import { WarpFold } from '../src/render/warpFold.ts';
import type { WarpState } from '../src/ship/warp.ts';
import { skipHint, skipTarget } from '../src/sim/timeskip.ts';
import type { Catalog } from '../src/universe/universe.ts';

const catalog = JSON.parse(readFileSync(new URL('../src/data/catalog.json', import.meta.url), 'utf8')) as Catalog;

test('Plegado: la formación dura a lo sumo 15 s y va entera a ×1', () => {
  assert.ok(WARP.formationTime <= 15);
  assert.ok(FOLD_VISUAL_S >= WARP.formationTime);
  const sim = new Simulation(catalog, 5);
  sim.ship.docked = null;
  sim.warp.phase = 'forming';
  sim.warp.plan = { destSystem: 'gj784', exit: { x: 0, y: 0, z: 0 }, vEffC: 400 };
  for (const left of [WARP.formationTime, WARP.formationTime / 2, 1]) {
    sim.warp.formEnergyPaid = (1 - left / WARP.formationTime) * WARP.formationEnergy;
    assert.ok(Math.abs(formationLeft(sim.warp) - left) < 1e-6);
    assert.equal(WARP_LEVELS[sim.maxWarpIdx()], 1);
  }
  assert.match(sim.warpLimit().why, /plegando/);
  sim.warp.phase = 'idle';
  assert.equal(formationLeft(sim.warp), Infinity);
});

test('Plegado: un solo movimiento, sin escalones, de la formación al tránsito y a la llegada', () => {
  const fold = new WarpFold(), q = new THREE.Quaternion(), ax = new THREE.Vector3(1, 0, 0), dt = 1 / 60;
  const w = { phase: 'forming', plan: null, transit: null, formEnergyPaid: 0, log: [] } as unknown as WarpState;
  let amp = 0, mix = 0, step = 0;
  const run = (sec: number, up: boolean, each?: (t: number) => void) => {
    for (let t = 0; t < sec; t += dt) {
      each?.(t); fold.update(w, dt, q, ax, null, 0.8, 0);
      step = Math.max(step, Math.abs(fold.lensAmp - amp), Math.abs(fold.lensMix - mix) / 4);
      if (up) assert.ok(fold.lensAmp >= amp - 1e-9);   // nunca retrocede
      if (fold.lensAmp > 0.03) assert.ok(fold.lensMix > 0.9);   // no se curva hasta que la óptica reemplazó al cielo normal
      amp = fold.lensAmp; mix = fold.lensMix;
    }
  };
  run(WARP.formationTime, true, t => { w.formEnergyPaid = WARP.formationEnergy * t / WARP.formationTime; });
  assert.ok(amp > 0.8 && amp < 1);
  w.phase = 'transit'; run(6, true);
  assert.equal(fold.k, 1);
  w.phase = 'idle'; run(7, false);
  assert.equal(fold.k, 0); assert.equal(fold.lensMix, 0);
  assert.ok(step < 0.012, `escalón de ${step.toFixed(4)} por cuadro`);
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

test('Tránsito: el adelanto llega a 15 s de la salida, con sus consumos, y esos segundos van a ×1', () => {
  const sim = new Simulation(catalog, 5);
  sim.ship.docked = null; sim.ship.accumulator = 8e9; sim.ship.reactorSet = 1; sim.ship.radDeployed = true;
  const DAY = 86400, t0 = sim.t;
  const exit = { x: 3e11, y: 1e11, z: 2e10 };
  sim.warp.plan = { destSystem: 'gj784', exit, vEffC: 400 };
  sim.warp.transit = { fromSystem: sim.ship.systemId, fromPos: { ...sim.ship.r }, plan: sim.warp.plan, usingAlt: false, phiEntry: 0, vRelEntry: { x: 0, y: 0, z: 0 }, entryRef: 'ceniza',
    tFormStart: t0 - 90, tStart: t0, tArrive: t0 + 3 * DAY, distance: 3e16, sigma: 1e6, dispersion: { x: 0, y: 0, z: 0 }, aborted: false };
  sim.warp.phase = 'transit'; sim.ship.systemId = 'transito';
  const sup = sim.ship.supplies, wall = performance.now();
  assert.match(skipHint(sim) ?? '', /⏩ Saltar .*15 s antes de salir del pliegue.*PLIEGUE \[1\]/);
  // las alarmas que piden decidir lo detienen una vez cada una; otro clic sigue
  for (let i = 0; i < 8 && skipTarget(sim); i++) { const tg = skipTarget(sim)!; sim.timeSkip(tg.t, tg.what); }
  assert.ok(performance.now() - wall < 5000, 'el adelanto es corto');
  assert.equal(sim.warp.phase, 'transit', sim.log.slice(-3).map(l => l.text).join(' | '));
  assert.ok(Math.abs(t0 + 3 * DAY - sim.t - 15) < 0.01, `faltan ${t0 + 3 * DAY - sim.t} s: ${sim.log.slice(-6).map(l => l.text).join(" | ")}`);
  assert.ok(sup - sim.ship.supplies > 2.5, 'consumió los suministros del viaje');
  sim.setWarp(8); assert.equal(sim.warpLevel, 1); assert.match(sim.warpLimit().why, /por salir del pliegue/);
  // acelerando sin adelantar, un cuadro largo tampoco se pasa de largo
  sim.warp.transit!.tArrive = sim.t + 500; sim.warpIdx = 8; sim.advance(0.1);
  assert.ok(Math.abs(sim.warp.transit!.tArrive - sim.t - 15) < 0.2, `faltan ${sim.warp.transit!.tArrive - sim.t} s`);
  sim.advance(0.1); assert.equal(sim.warpLevel, 1);
});

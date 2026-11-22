import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Simulation } from '../src/sim/simulation.ts';
import { solveWarp, localDir, planRendezvous } from '../src/nav/planner.ts';
import { isoOnRay } from '../src/ship/warp.ts';
import { lambert } from '../src/physics/lambert.ts';
import { propagate } from '../src/physics/kepler.ts';
import { shipMass } from '../src/ship/ship.ts';
import { v3, add, sub, len, scale, norm, cross } from '../src/core/vec3.ts';
import { qLookAt } from '../src/core/quat.ts';
import { Rng } from '../src/core/rng.ts';

test('isoOnRay devuelve el primer cruce del nivel, no uno cualquiera', () => {
  // Φ(r) = −1/r − 0,01·r sobre el rayo: el nivel −0,3 se cruza cerca (r≈3,6) y lejos (r≈26)
  const phi = (x: { x: number }) => -1 / x.x - 0.01 * x.x;
  const r = isoOnRay(phi as never, v3(), v3(1, 0, 0), -0.3, 1, 1e4);
  assert.ok(r !== null && r > 3 && r < 4.5, `r = ${r}`);
});

test('Lambert: la cónica resuelta une r1 y r2 en el tiempo pedido', () => {
  const mu = 4.4e13, rng = new Rng(5);
  for (let k = 0; k < 20; k++) {
    const r1 = scale(norm(v3(rng.gauss(), rng.gauss(), 0.2 * rng.gauss())), 2e7 + 1.5e8 * rng.next());
    const r2 = scale(norm(v3(rng.gauss(), rng.gauss(), 0.2 * rng.gauss())), 2e7 + 1.5e8 * rng.next());
    const tof = 3600 * (2 + 60 * rng.next());
    const sol = lambert(r1, r2, tof, mu, v3(0, 0, 1));
    if (!sol) continue;
    const end = propagate({ r: r1, v: sol.v1 }, mu, tof);
    assert.ok(len(sub(end.r, r2)) < 1e-6 * len(r2) + 1, `error ${len(sub(end.r, r2)).toFixed(1)} m`);
    assert.ok(cross(r1, sol.v1).z > 0, 'sentido de giro pedido');
  }
});

/** Nave libre cerca de Ceniza, quieta respecto de la estrella (como tras un salto largo de regreso). */
function nearCeniza(seed: number) {
  const sim = new Simulation(null, seed);
  const home = sim.u.sys('hr7703');
  const c = home.stateOf('ceniza', 0);
  sim.ship.docked = null; sim.ship.radDeployed = true; sim.ship.reactorSet = 0.6; sim.ship.accumulator = 10e9;
  sim.ship.r = add(c.r, v3(0, 700_000e3, 0)); sim.ship.v = v3();
  sim.ap.point = 'killrot';
  sim.navFix();
  return { sim, home };
}

test('Regreso: un salto corto lleva a la esfera de Ceniza casi en reposo respecto de ella (R5)', () => {
  const { sim, home } = nearCeniza(31);
  const est = sim.shipEst();
  const cp = sim.kb.predict('ceniza', sim.t)!;
  const nrm = sim.kb.planeNormal.get('hr7703')!;
  let best: ReturnType<typeof solveWarp> | null = null, bestD = Infinity;
  for (let az = 0; az < 360; az += 10) for (const el of [0, 30, -30]) {
    const s = solveWarp(sim.kb, sim.navInfo('hr7703'), est.r, est.v, sim.t, sim.navInfo('hr7703'), 'ceniza', localDir(cp.r, az, el, nrm), 400, shipMass(sim.ship), false);
    if (!s.ok || s.refId !== 'ceniza') continue;
    const d = len(sub(s.exit, sim.kb.predict('ceniza', s.tArrive)!.r));
    if (d < bestD) { bestD = d; best = s; }
  }
  assert.ok(best, 'debe existir una salida dentro de la esfera de Ceniza');
  sim.armWarp({ destSystem: 'hr7703', exit: best!.exit, vEffC: 400 }, best!.exit, best!.sigmaTotal);
  assert.equal(sim.formWarp(), true);
  for (let k = 0; k < 2000 && (sim.warp.phase !== 'idle'); k++) { sim.warpIdx = 3; sim.advance(0.1); }
  const cz = home.stateOf('ceniza', sim.t);
  const d = len(sub(sim.ship.r, cz.r)), vr = len(sub(sim.ship.v, cz.v));
  assert.ok(d < 380_000e3 && d > 96_000e3, `distancia a Ceniza ${(d / 1e3).toFixed(0)} km`);
  assert.ok(vr < 100, `velocidad relativa a Ceniza ${vr.toFixed(1)} m/s (antes del salto: ~28 km/s)`);
  // y desde ahí el encuentro con Umbral es asequible
  sim.navFix();
  const e2 = sim.shipEst();
  const p = planRendezvous(sim.kb, 'hr7703', 'umbral', e2.r, e2.v, sim.t);
  assert.ok(p.ok, p.reason);
  assert.ok(p.dvTotal < 1500, `Δv del encuentro ${p.dvTotal.toFixed(0)} m/s`);
});

test('Aproximación: desde 3 km acopla en el puerto sin agotar la hidracina', () => {
  const sim = new Simulation(null, 12);
  const home = sim.u.sys('hr7703');
  const um = home.stateOf('umbral', 0), cz = home.stateOf('ceniza', 0);
  const along = norm(sub(um.v, cz.v)), up = norm(sub(um.r, cz.r));
  sim.ship.docked = null; sim.ship.radDeployed = true; sim.ship.reactorSet = 0.6;
  // 3 km detrás en la órbita y 500 m por debajo (lado de Ceniza: hay que rodear la estación), casi en reposo relativo
  sim.ship.r = add(um.r, add(scale(along, -3000), scale(up, -500)));
  sim.ship.v = add(um.v, scale(along, 0.1));
  sim.ship.q = qLookAt(along, up);
  sim.navFix();
  sim.targetId = 'umbral'; sim.ship.instruments.lidar = true;
  sim.ap.point = 'target'; sim.ap.holdQ = null; sim.ap.trans = 'approach';
  const n0 = sim.ship.n2h4;
  let docked = false;
  for (let k = 0; k < 60_000 && !docked; k++) { sim.warpIdx = 3; sim.advance(0.1); docked = sim.tryDock(); assert.ok(!sim.flags.crashed); }
  assert.ok(docked, `no acopló: ${sim.ap.status}`);
  const used = n0 - sim.ship.n2h4;
  assert.ok(used < 250, `hidracina usada ${used.toFixed(0)} kg`);
  if (process.env.VERBOSE) console.log(`acople en ${(sim.t / 60).toFixed(0)} min, hidracina ${used.toFixed(0)} kg`);
});

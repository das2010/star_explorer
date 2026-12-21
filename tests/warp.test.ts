import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Universe } from '../src/universe/universe.ts';
import { buildScenario, DEST_STAR_MASS } from '../src/universe/scenario.ts';
import { newShip } from '../src/ship/ship.ts';
import { newWarpState, beginFormation, stepFormation, resolveExit, localEnergy, formationBlockers, isoSlide, refFrame } from '../src/ship/warp.ts';
import { WARP } from '../src/ship/config.ts';
import { Rng } from '../src/core/rng.ts';
import { v3, add, scale, len, sub, norm, cross } from '../src/core/vec3.ts';
import { AU, G, M_SUN } from '../src/core/units.ts';
import { Simulation } from '../src/sim/simulation.ts';

const sc = buildScenario();
const u = new Universe([sc.home, sc.dest]);

function transit(ship: ReturnType<typeof newShip>, dest: string, exit: ReturnType<typeof v3>, t: number, rng: Rng) {
  const w = newWarpState();
  w.plan = { destSystem: dest, exit, vEffC: 400 };
  beginFormation(w, u, ship, t);
  for (let k = 0; k < 100 && w.phase === 'forming'; k++) stepFormation(w, u, ship, t, 1, false, rng);
  assert.equal(w.phase, 'transit');
  const tArrive = w.transit!.tArrive;
  return { res: resolveExit(w, u, ship, tArrive, rng), tArrive };
}

test('Pliegue: la energía mecánica local ε se conserva (salvo la nivelación pagada) y el acumulador sólo baja', () => {
  const rng = new Rng(1);
  for (let k = 0; k < 12; k++) {
    const t = k * 37_000;
    // nave en espacio heliocéntrico de HR 7703, lejos de planetas
    const r = scale(norm(v3(rng.gauss(), rng.gauss(), rng.gauss() * 0.2)), (1.4 + rng.next()) * AU);
    const vc = Math.sqrt((G * sc.home.bodies[0].mass) / len(r));
    const v = scale(norm(cross(r, v3(0, 0, 1))), vc * (0.6 + 0.8 * rng.next()));
    const ship = newShip('hr7703', r, v, t);
    ship.accumulator = 10e9;
    const e0 = localEnergy(u, 'hr7703', r, v, t);
    const acc0 = ship.accumulator;
    // salida en una dirección aleatoria del sistema destino (el motor desliza al nivel)
    const exitGuess = scale(norm(v3(rng.gauss(), rng.gauss(), rng.gauss() * 0.2)), 0.9 * AU);
    const { res, tArrive } = transit(ship, 'gj784', exitGuess, t, rng);
    const e1 = localEnergy(u, res.sysId, ship.r, ship.v, tArrive);
    assert.ok(Math.abs(e1 - e0) <= WARP.phiTolerance + 1e3, `ε: Δ = ${(e1 - e0).toFixed(0)} J/kg`);
    assert.ok(ship.accumulator < acc0, 'el acumulador debe disminuir');
  }
});

test('Pliegue: ciclo ida y vuelta no crea energía (ε final ≤ ε inicial + tolerancia)', () => {
  const rng = new Rng(42);
  const t0 = 50_000;
  const r = v3(1.6 * AU, 0.2 * AU, 0.05 * AU);
  const vc = Math.sqrt((G * sc.home.bodies[0].mass) / len(r));
  const ship = newShip('hr7703', r, scale(norm(cross(r, v3(0, 0, 1))), vc), t0);
  ship.accumulator = 10e9;
  const e0 = localEnergy(u, 'hr7703', ship.r, ship.v, t0);
  // ida
  const w1 = newWarpState(); w1.plan = { destSystem: 'gj784', exit: v3(0.8 * AU, 0, 0), vEffC: 400 };
  beginFormation(w1, u, ship, t0);
  for (let k = 0; k < 100 && w1.phase === 'forming'; k++) stepFormation(w1, u, ship, t0, 1, false, rng);
  const tA = w1.transit!.tArrive;
  const phiIn = w1.transit!.phiEntry;
  resolveExit(w1, u, ship, tA, rng);
  const eMid = localEnergy(u, 'gj784', ship.r, ship.v, tA);
  assert.ok(Math.abs(eMid - e0) <= WARP.phiTolerance + 1e3, `ε ida: Δ=${eMid - e0}`);
  assert.ok(Math.abs(u.phi('gj784', ship.r, tA) - phiIn) <= WARP.phiTolerance + 1, 'salida isopotencial');
  // vuelta inmediata
  ship.accumulator = 10e9;
  const w2 = newWarpState(); w2.plan = { destSystem: 'hr7703', exit: r, vEffC: 400 };
  beginFormation(w2, u, ship, tA);
  for (let k = 0; k < 100 && w2.phase === 'forming'; k++) stepFormation(w2, u, ship, tA, 1, false, rng);
  const tB = w2.transit!.tArrive;
  resolveExit(w2, u, ship, tB, rng);
  const e2 = localEnergy(u, 'hr7703', ship.r, ship.v, tB);
  assert.ok(e2 - e0 <= 2 * WARP.phiTolerance + 1e3, `ciclo: Δε = ${e2 - e0} J/kg`);
});

test('Pliegue: bloqueado dentro de la zona de marea de Ceniza y libre fuera', () => {
  const home = u.sys('hr7703');
  const c = home.posOf('ceniza', 0);
  const inside = newShip('hr7703', add(c, v3(20_000e3, 0, 0)), v3(), 0);
  inside.accumulator = 10e9;
  const plan = { destSystem: 'gj784', exit: v3(0.7 * AU, 0, 0), vEffC: 400 };
  assert.ok(formationBlockers(u, inside, plan, 0, { mainOn: false }).some(b => b.includes('marea')));
  const outside = newShip('hr7703', add(c, v3(150_000e3, 0, 0)), v3(), 0);
  outside.accumulator = 10e9;
  assert.deepEqual(formationBlockers(u, outside, plan, 0, { mainOn: false }), []);
});

test('Pliegue: la deriva isopotencial revela la masa real de la estrella', () => {
  const sim = new Simulation(null, 99);
  // ubicar la nave fuera de la zona de marea de Ceniza
  const home = sim.u.sys('hr7703');
  const c = home.stateOf('ceniza', 0);
  sim.ship.docked = null;
  sim.ship.r = add(c.r, v3(0, 160_000e3, 0)); sim.ship.v = c.v; sim.ship.accumulator = 10e9;
  sim.ship.radDeployed = true;
  sim.kb.ship.err = v3(); sim.kb.ship.sigR = 10;
  // plan con el modelo previo (0,60 M☉): salida a lo largo del eje +X desde la estrella destino
  const phiDep = sim.u.phi('hr7703', sim.ship.r, 0);
  const muPrior = G * 0.60 * M_SUN;
  const rPred = muPrior / Math.abs(phiDep + 3.17e7); // aproximación de planificación
  sim.armWarp({ destSystem: 'gj784', exit: v3(rPred, 0, 0), vEffC: 400 }, v3(rPred, 0, 0), 1e9);
  assert.equal(sim.formWarp(), true);
  // (los últimos 15 s del tránsito van a ×1: 150 cuadros más)
  for (let k = 0; k < 600 && sim.ship.systemId !== 'gj784'; k++) { sim.warpIdx = k < 20 ? 3 : 8; sim.advance(0.1); }
  assert.equal(sim.ship.systemId, 'gj784');
  const m = sim.kb.starMass.get('gj784')!;
  assert.ok(Math.abs(m.v / DEST_STAR_MASS - 1) < 0.01, `masa medida ${(m.v / M_SUN).toFixed(4)} vs verdadera ${(DEST_STAR_MASS / M_SUN).toFixed(4)}`);
  // salimos más adentro de lo planeado porque la estrella es menos masiva
  assert.ok(len(sim.ship.r) < rPred);
  void isoSlide; void refFrame; void sub;
});

test('Pliegue: con una deriva isopotencial enorme la salida sigue siendo isopotencial (ε conservada)', () => {
  const rng = new Rng(77);
  const t = 300_000;
  const dsys = u.sys('gj784');
  const cz = dsys.stateOf('cierzo', t);
  // nave hondo en el pozo de Cierzo, fuera de su zona de marea, rápida
  const r = add(cz.r, v3(1.3e9, 0, 0));
  const ship = newShip('gj784', r, add(cz.v, v3(0, 3000, 0)), t);
  ship.accumulator = 10e9;
  const e0 = localEnergy(u, 'gj784', ship.r, ship.v, t);
  const home = u.sys('hr7703');
  const { res, tArrive } = transit(ship, 'hr7703', home.posOf('ceniza', t), t, rng);
  const e1 = localEnergy(u, res.sysId, ship.r, ship.v, tArrive);
  assert.ok(res.slide > 1e8, `deriva ${(res.slide / 1e3).toFixed(0)} km`);
  assert.ok(Math.abs(e1 - e0) <= WARP.phiTolerance + 1e3, `Δε = ${(e1 - e0).toFixed(0)} J/kg`);
});

// Coherencia entre la nave y las estaciones sobre rieles: junto a una estación libre (Selene, Umbral) las mareas se
// miden respecto de ella, y el giro libre sin asistente sigue integrándose durante el salto de tiempo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { v3, len, sub, add, scale, norm, cross } from '../src/core/vec3.ts';
import type { Vec3 } from '../src/core/vec3.ts';
import { qRotate } from '../src/core/quat.ts';
import { G } from '../src/core/units.ts';
import { Simulation } from '../src/sim/simulation.ts';
import { propagateShipArc, freeStations, STATION_FADE } from '../src/sim/shiparc.ts';
import { inertia } from '../src/ship/ship.ts';
import { SOL_SERVICE, serviceId } from '../src/universe/serviceStations.ts';
import type { ShipState } from '../src/ship/ship.ts';
import type { Catalog } from '../src/universe/universe.ts';

const catalog = JSON.parse(readFileSync(new URL('../src/data/catalog.json', import.meta.url), 'utf8')) as Catalog;
const DAY = 86400;

/** 24 h de arcos de 300 s (los subpasos de ×100 000) desde un estado, respecto de la Luna. */
function arcs(sim: Simulation, r: Vec3, v: Vec3, t0: number, n: number, stationFrame = true, H = 300) {
  const sys = sim.u.sys('sol');
  let t = t0;
  for (let k = 0; k < n; k++) { const o = propagateShipArc(sys, 'luna', r, v, t, t + H, { stationFrame }); r = o.r; v = o.v; t += H; }
  return { r, v, t };
}

test('Estaciones libres: sólo las que van sobre una cónica (los depósitos sostienen su punto de Lagrange con propulsores)', () => {
  const sim = new Simulation(catalog, 41, 'selene');
  // Selene y las estaciones de servicio en órbita de los planetas y las lunas (serviceStations.ts)
  assert.deepEqual(freeStations(sim.u.sys('sol')).map(b => b.id), ['selene', ...SOL_SERVICE.map(([b]) => serviceId(b))]);
});

for (const id of ['srv-sol-e', 'srv-mimas']) test(`${id}: una nave puesta en el estado de la estación de servicio la acompaña 24 h en la simulación`, () => {
  // a 400 km de Marte (órbita de 2 h) y a 20 km de Mimas (dentro de 0,43 radios de Hill, con la marea de Saturno)
  const sim = new Simulation(catalog, 41, 'selene'), sys = sim.u.sys('sol');
  sim.ship.radDeployed = true; sim.undock();
  assert.equal(sim.ship.docked, null, 'desacoplada');
  const s0 = sys.stateOf(id, sim.t);
  sim.ship.r = s0.r; sim.ship.v = s0.v;
  sim.ap.point = 'hold'; sim.ap.holdQ = null;
  const step = (sim as unknown as { step(h: number): void }).step.bind(sim);
  let worst = 0;
  for (let k = 0; k < 1440; k++) { step(60); worst = Math.max(worst, len(sub(sim.ship.r, sys.stateOf(id, sim.t).r))); }
  assert.ok(worst < 100, `separación máxima en 24 h: ${worst.toFixed(2)} m`);
});

test('Selene: una nave puesta en el estado de la estación la acompaña 24 h (antes se separaba 22 km por la marea terrestre)', () => {
  const sim = new Simulation(catalog, 41, 'selene'), sys = sim.u.sys('sol'), t0 = sim.t;
  const s0 = sys.stateOf('selene', t0);
  const on = arcs(sim, s0.r, s0.v, t0, 288), off = arcs(sim, s0.r, s0.v, t0, 288, false);
  const st = sys.stateOf('selene', on.t);
  const d = len(sub(on.r, st.r)), dOff = len(sub(off.r, st.r));
  assert.ok(d < 1, `separación con la corrección local: ${d.toFixed(3)} m`);
  assert.ok(dOff > 10e3, `sin ella (la marea que la estación no siente): ${(dOff / 1e3).toFixed(1)} km`);
});

test('Selene: lo mismo en la simulación (desacoplada, mantener actitud, pasos de 300 s)', () => {
  const sim = new Simulation(catalog, 41, 'selene'), sys = sim.u.sys('sol');
  sim.ship.radDeployed = true; sim.undock();
  assert.equal(sim.ship.docked, null, 'desacoplada (sin radiadores la estación no la suelta)');
  const s0 = sys.stateOf('selene', sim.t);
  sim.ship.r = s0.r; sim.ship.v = s0.v;
  sim.ap.point = 'hold'; sim.ap.holdQ = null;
  const step = (sim as unknown as { step(h: number): void }).step.bind(sim);
  let worst = 0;
  for (let k = 0; k < 288; k++) { step(300); worst = Math.max(worst, len(sub(sim.ship.r, sys.stateOf('selene', sim.t).r))); }
  assert.ok(worst < 100, `separación máxima en 24 h: ${worst.toFixed(2)} m`);
});

test('Selene: el movimiento relativo cerca de la estación es el real (las dos con las mareas), no el de rieles', () => {
  // verdad: estación y nave integradas con las mareas enteras; la nave arranca 200 m más afuera, con la velocidad de la
  // estación (deriva de Clohessy-Wiltshire de ≈ 11 km por día hacia atrás, dentro de STATION_FULL). Con la corrección
  // local, la separación respecto de la estación sobre rieles sigue a la verdadera; lo que queda (≈ 1 %) es que la
  // órbita de la estación sobre rieles no es la que seguiría con las mareas (22 km por día de diferencia, ≈ 0,3° de fase)
  const sim = new Simulation(catalog, 41, 'selene'), sys = sim.u.sys('sol'), t0 = sim.t;
  const s0 = sys.stateOf('selene', t0), m0 = sys.stateOf('luna', t0);
  const up = norm(sub(s0.r, m0.r)), r1 = add(s0.r, scale(up, 200));
  const trueS = arcs(sim, s0.r, s0.v, t0, 288, false), trueN = arcs(sim, r1, s0.v, t0, 288, false);
  const game = arcs(sim, r1, s0.v, t0, 288), before = arcs(sim, r1, s0.v, t0, 288, false);
  const relTrue = sub(trueN.r, trueS.r), st = sys.stateOf('selene', game.t).r;
  const err = len(sub(sub(game.r, st), relTrue)), errBefore = len(sub(sub(before.r, st), relTrue));
  assert.ok(len(relTrue) > 5e3, `la deriva es real: ${(len(relTrue) / 1e3).toFixed(1)} km`);
  assert.ok(err < 0.02 * len(relTrue), `error del movimiento relativo: ${err.toFixed(1)} m de ${(len(relTrue) / 1e3).toFixed(1)} km`);
  assert.ok(errBefore > 50 * err, `sin la corrección local: ${(errBefore / 1e3).toFixed(1)} km`);
});

test('Selene: lejos de la estación la dinámica no cambia (mareas reales respecto de la Luna)', () => {
  const sim = new Simulation(catalog, 41, 'selene'), sys = sim.u.sys('sol'), t0 = sim.t;
  const s0 = sys.stateOf('selene', t0), m0 = sys.stateOf('luna', t0);
  // otra órbita circular, 2000 km más afuera: nunca se acerca a menos de STATION_FADE de la estación
  const rr = sub(s0.r, m0.r), up = norm(rr), h = norm(cross(rr, sub(s0.v, m0.v))), R = len(rr) + 2000e3;
  const r = add(m0.r, scale(up, R)), v = add(m0.v, scale(norm(cross(h, up)), Math.sqrt((G * 7.342e22) / R)));
  const a = arcs(sim, r, v, t0, 48), b = arcs(sim, r, v, t0, 48, false);
  assert.ok(len(sub(a.r, sys.stateOf('selene', a.t).r)) > STATION_FADE);
  assert.equal(len(sub(a.r, b.r)), 0);
});

// ── Giro libre en el salto de tiempo ──

const Lin = (s: ShipState) => { const I = inertia(s); return qRotate(s.q, add(v3(I.x * s.w.x, I.y * s.w.y, I.z * s.w.z), s.hw)); };

function leo(seed = 41) {
  const sim = new Simulation(catalog, seed, 'selene');
  assert.ok(sim.startInOrbit('sol-d'));
  sim.ap.point = 'off'; sim.ap.trans = 'off';
  sim.ship.w = v3();
  return sim;
}

test('Salto sin asistente en órbita baja: se puede (sin umbral inercial) y el giro con el gradiente sigue, no se borra', () => {
  const sim = leo();
  assert.equal(sim.skipBlocker(sim.t + 30 * DAY), null, 'una nave quieta o estabilizada por gradiente puede saltar');
  sim.ship.w = v3(0.0011, 0.0004, -0.0007);   // ω del orden de n: antes, «la nave gira sin asistente»
  assert.equal(sim.skipBlocker(sim.t + 30 * DAY), null);
  const t0 = performance.now();
  assert.equal(sim.timeSkip(sim.t + 30 * DAY, 'prueba'), true, sim.log.at(-1)?.text);
  const ms = performance.now() - t0;
  const w = len(sim.ship.w);
  assert.ok(w > 1e-5, `|ω| al final: ${w.toExponential(2)} rad/s (antes, 0)`);
  // la energía de la libración está acotada: el gradiente no la bombea (|ω| del orden de n, no un tumbo inventado)
  assert.ok(w < 0.02, `|ω| ${w.toExponential(2)}`);
  assert.ok(ms < 5000, `${ms.toFixed(0)} ms`);
});

test('Salto sin asistente: los 2 días sobre rieles dan la misma actitud que simularlos enteros (pasos de 300 s)', () => {
  const a = leo(), b = leo();
  const w0 = v3(0.0006, -0.0009, 0.0012);
  a.ship.w = w0; b.ship.w = w0;
  assert.equal(a.timeSkip(a.t + 2 * DAY, 'prueba'), true, a.log.at(-1)?.text);
  const step = (b as unknown as { step(h: number): void }).step.bind(b);
  b.warpIdx = 0;
  while (b.t < a.t - 1e-6) step(Math.min(300, a.t - b.t));
  // el mismo instante; la órbita sobre rieles se separa un poco de la integrada (sin las mareas), la actitud no debería
  const ex = (s: ShipState) => qRotate(s.q, v3(1, 0, 0)), ey = (s: ShipState) => qRotate(s.q, v3(0, 1, 0));
  const ang = (p: Vec3, q: Vec3) => Math.acos(Math.max(-1, Math.min(1, p.x * q.x + p.y * q.y + p.z * q.z))) * 180 / Math.PI;
  const dx = ang(ex(a.ship), ex(b.ship)), dy = ang(ey(a.ship), ey(b.ship));
  const dL = len(sub(Lin(a.ship), Lin(b.ship))) / len(Lin(b.ship));
  assert.ok(dx < 2 && dy < 2, `diferencia de actitud: ${dx.toFixed(2)}°, ${dy.toFixed(2)}°`);
  assert.ok(dL < 0.02, `diferencia de momento angular: ${(dL * 100).toFixed(2)} %`);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Simulation } from '../src/sim/simulation.ts';
import { measure, INSTRUMENTS } from '../src/sensors/instruments.ts';
import { qLookAt } from '../src/core/quat.ts';
import { v3, sub, len, norm, add } from '../src/core/vec3.ts';
import { C } from '../src/core/units.ts';
import { Rng } from '../src/core/rng.ts';

function freeSim(seed = 3) {
  const sim = new Simulation(null, seed);
  const home = sim.u.sys('hr7703');
  const c = home.stateOf('ceniza', 0);
  sim.ship.docked = null; sim.ship.radDeployed = true;
  sim.ship.r = add(c.r, v3(0, 160_000e3, 0));
  sim.ship.v = add(c.v, v3(-160, 0, 0));
  sim.ap.point = 'off';
  return sim;
}

test('Instrumentos: tiempo de luz (la medición corresponde a la posición emitida d/c antes)', () => {
  const sim = freeSim();
  const sys = sim.u.sys('hr7703');
  const target = sys.posOf('bruma', 0);
  sim.ship.q = qLookAt(norm(sub(target, sim.ship.r)), v3(0, 0, 1));
  const m = measure(sim.u, sim.ship, 'cam', 'bruma', 60, 0, new Rng(1));
  assert.ok(m.ok, m.reason);
  const d = len(sub(sys.posOf('bruma', m.tEmit), sim.ship.r));
  assert.ok(Math.abs((0 - m.tEmit) - d / C) < 1e-3, 'tEmit = tRecv − d/c');
});

test('Instrumentos: la incertidumbre astrométrica cae como 1/√t (régimen limitado por señal)', () => {
  const sim = freeSim();
  const sys = sim.u.sys('hr7703');
  sim.ship.q = qLookAt(norm(sub(sys.posOf('ascua', 0), sim.ship.r)), v3(0, 0, 1));
  const a = measure(sim.u, sim.ship, 'cam', 'ascua', 20, 0, new Rng(1));
  const b = measure(sim.u, sim.ship, 'cam', 'ascua', 80, 0, new Rng(1));
  assert.ok(a.ok && b.ok);
  const floor = INSTRUMENTS.cam.resolution * 0.05;
  if (a.sigAng! > floor * 1.5) assert.ok(Math.abs(a.sigAng! / b.sigAng! - 2) < 0.2, `razón ${a.sigAng! / b.sigAng!}`);
});

test('Aceleración temporal: crucero a ×1000 coincide con ×10', () => {
  const s1 = freeSim(), s2 = freeSim();
  s1.warpIdx = 3; s2.warpIdx = 6; // ×10 y ×1000
  const T = 6000;
  while (s1.t < T) s1.advance(Math.min(0.1, (T - s1.t) / 10));
  while (s2.t < T) s2.advance(Math.min(0.1, (T - s2.t) / 1000));
  assert.ok(Math.abs(s1.t - s2.t) < 1e-6);
  const dr = len(sub(s1.ship.r, s2.ship.r));
  assert.ok(dr < 50, `diferencia de posición ${dr.toFixed(2)} m`);
});

test('Guardado: guardar → cargar → avanzar es idéntico a avanzar sin guardar', () => {
  const a = freeSim(11);
  a.warpIdx = 6;
  for (let k = 0; k < 20; k++) a.advance(0.1);
  const json = a.save();
  const b = Simulation.load(json);
  for (let k = 0; k < 30; k++) { a.advance(0.1); b.advance(0.1); }
  assert.equal(a.t, b.t);
  assert.ok(len(sub(a.ship.r, b.ship.r)) < 1e-6, 'posición idéntica');
  assert.equal(a.ship.lh2, b.ship.lh2);
  assert.equal(a.ship.tPrimary, b.ship.tPrimary);
});

test('Separación verdad/modelo: el modelo del destino arranca inferido y con incertidumbre grande', () => {
  const sim = new Simulation(null, 5);
  const p = sim.kb.predict('cierzo', 0)!;
  assert.equal(sim.kb.tracks.get('cierzo')!.status, 'inferido');
  assert.ok(p.sigma > 1e9, `σ inicial ${p.sigma}`);
  assert.equal(sim.kb.tracks.has('tizon'), false, 'el planeta interior no está en el modelo hasta descubrirlo');
});

test('Desacople y maniobra con asistente: el encendido consume LH₂ y cambia la órbita', () => {
  const sim = new Simulation(null, 8);
  sim.ship.radDeployed = true; sim.ship.reactorSet = 0.6;
  sim.undock();
  const lh0 = sim.ship.lh2;
  const m = sim.addManeuver(sim.t + 400, v3(300, 0, 0), 'ceniza');
  sim.armBurn(m);
  sim.targetId = null;
  for (let k = 0; k < 20_000 && sim.ap.burn?.active; k++) { sim.warpIdx = 3; sim.advance(0.1); }
  assert.ok(!sim.ap.burn?.active, 'la maniobra terminó');
  const used = lh0 - sim.ship.lh2;
  assert.ok(used > 1500 && used < 3000, `LH₂ usado ${used.toFixed(0)} kg`);
});

test('Actitud: mantener orientación varias horas no agota la hidracina (banda muerta + desaturación)', () => {
  const sim = freeSim(21);
  sim.ap.point = 'prograde';
  const n0 = sim.ship.n2h4;
  for (let k = 0; k < 2000; k++) { sim.warpIdx = 5; sim.advance(0.1); } // ×100 durante ~5,5 h
  const used = n0 - sim.ship.n2h4;
  assert.ok(used < 15, `hidracina usada ${used.toFixed(2)} kg`);
  assert.ok(sim.ship.tel.wheelSat < 0.95, 'ruedas no saturadas');
});

test('Entorno: cerca de Ámbar (luna con océano) el campo magnético inducido se calcula sin fallar', () => {
  const sim = new Simulation(null, 9);
  const sys = sim.u.sys('gj784');
  const a = sys.stateOf('ambar', 0);
  sim.ship.systemId = 'gj784'; sim.ship.docked = null; sim.ship.radDeployed = true;
  sim.ship.r = add(a.r, v3(0, 3 * 410e3, 0)); sim.ship.v = { ...a.v };
  for (let k = 0; k < 20; k++) sim.advance(0.1);
  assert.ok(Number.isFinite(sim.ship.r.x));
});

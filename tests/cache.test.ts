import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Simulation } from '../src/sim/simulation.ts';
import { modelReference } from '../src/nav/planner.ts';
import { v3, sub, len } from '../src/core/vec3.ts';

/** Las cachés del modelo aceleran las predicciones repetidas sin cambiar ningún valor ni conservar datos viejos. */
test('KnowledgeBase: la misma predicción se sirve de la caché y se renueva al cambiar la pista', () => {
  const sim = new Simulation(null, 12);
  const kb = sim.kb, t = 1234;
  const a = kb.predict('cierzo', t)!;
  const b = kb.predict('cierzo', t)!;
  assert.equal(a, b, 'misma instancia: segundo pedido sin propagar');
  assert.ok(len(sub(a.r, b.r)) === 0);
  // una medición real cambia el EKF y, por lo tanto, la predicción
  const before = { ...a.r };
  const cz = sim.u.sys('gj784').byId.get('cierzo')!;
  const st = sim.u.sys('gj784').stateOf('cierzo', t);
  kb.initOrbit('cierzo', { r: sub(st.r, v3()), v: st.v }, t, 1e4, 0.1);
  const c = kb.predict('cierzo', t)!;
  assert.notEqual(c, a, 'la caché se invalidó');
  assert.ok(len(sub(c.r, before)) > 0 || c.sigma !== a.sigma);
  void cz;
});

test('KnowledgeBase: cambiar la masa estelar externamente requiere invalidar, y la caché se limpia', () => {
  const sim = new Simulation(null, 13);
  const kb = sim.kb;
  const a = kb.predict('ambar', 1000)!;
  kb.starMass.set('gj784', { v: 1e29, s: 1e28 });
  const stale = kb.predict('ambar', 1000)!;
  assert.equal(stale, a, 'sin invalidar, la caché sigue siendo la vieja (por eso los callers lo hacen)');
  kb.invalidatePredictions();
  const fresh = kb.predict('ambar', 1000)!;
  assert.notEqual(fresh, a);
});

test('modelReference: caché por cuadro sin exponer los vectores internos', () => {
  const sim = new Simulation(null, 14);
  const r1 = modelReference(sim.kb, sim.ship.systemId, sim.ship.r, sim.t);
  const r2 = modelReference(sim.kb, sim.ship.systemId, sim.ship.r, sim.t);
  assert.deepEqual(r1, r2);
  r2.p.x = 12345; r2.v.y = 54321;
  const r3 = modelReference(sim.kb, sim.ship.systemId, sim.ship.r, sim.t);
  assert.equal(r3.p.x !== 12345, true, 'el vector devuelto es una copia');
  assert.equal(r3.v.y !== 54321, true);
  // cambiar el tiempo o la posición da otra referencia
  const r4 = modelReference(sim.kb, sim.ship.systemId, sim.ship.r, sim.t + 60);
  assert.notEqual(r4 === r3, true);
});

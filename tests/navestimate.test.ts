// Herramientas de la consola NAV: estimación de viaje de la ficha del objetivo (Hohmann con escape y captura) y
// pronóstico de la trayectoria del mapa.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Simulation } from '../src/sim/simulation.ts';
import { tripEstimate } from '../src/nav/tripEstimate.ts';
import { predictTrajectory } from '../src/nav/planner.ts';
import { sub, add, scale, norm, cross, v3, len } from '../src/core/vec3.ts';
import { DAY } from '../src/core/units.ts';
import type { Catalog } from '../src/universe/universe.ts';

const catalog = JSON.parse(readFileSync(new URL('../src/data/catalog.json', import.meta.url), 'utf8')) as Catalog;
const G = 6.674e-11;

/** La nave en órbita circular de `altKm` alrededor de un cuerpo del Sistema Solar, en el plano de su órbita. */
function parkAround(sim: Simulation, id: string, altKm: number) {
  const sys = sim.u.sys('sol'), b = sys.byId.get(id)!, st = sys.stateOf(id, sim.t), par = sys.stateOf(b.parent!, sim.t);
  const n = norm(cross(sub(st.r, par.r), sub(st.v, par.v))), r = b.radius + altKm * 1e3, mu = G * b.mass;
  const x = norm(cross(n, v3(1, 0, 0))), y = norm(cross(n, x));
  sim.ship.docked = null; sim.ship.radDeployed = true;
  sim.ship.r = add(st.r, scale(x, r)); sim.ship.v = add(st.v, scale(y, Math.sqrt(mu / r)));
}

test('Estimación de viaje desde una órbita terrestre: Luna ≈ 3,2 km/s y 5 d; Marte ≈ 5 km/s y 8 meses; la Tierra, ya estás', () => {
  const sim = new Simulation(catalog, 41, 'selene');
  parkAround(sim, 'sol-d', 4000);
  const moon = tripEstimate(sim, 'luna');
  assert.ok(moon && !('here' in moon), 'hay estimación a la Luna');
  if (moon && !('here' in moon)) {
    assert.equal(moon.around, 'Tierra');
    assert.ok(moon.dv > 2800 && moon.dv < 3800, `Δv a la Luna ${moon.dv.toFixed(0)} m/s`);
    assert.ok(moon.tof > 4.5 * DAY && moon.tof < 6 * DAY, `viaje a la Luna ${(moon.tof / DAY).toFixed(1)} d`);
    assert.ok(moon.wait !== null && moon.wait >= 0 && moon.wait < 4 * 3600, 'la ventana a la Luna vuelve en cada vuelta de la órbita');
  }
  const mars = tripEstimate(sim, 'sol-e');
  assert.ok(mars && !('here' in mars), 'hay estimación a Marte');
  if (mars && !('here' in mars)) {
    assert.equal(mars.around, 'Sol');
    assert.ok(mars.dvDep > 2500 && mars.dvDep < 4500, `salida a Marte ${mars.dvDep.toFixed(0)} m/s`);
    assert.ok(mars.dvArr > 1500 && mars.dvArr < 3000, `captura en Marte ${mars.dvArr.toFixed(0)} m/s`);
    assert.ok(mars.tof > 230 * DAY && mars.tof < 290 * DAY, `viaje a Marte ${(mars.tof / DAY).toFixed(0)} d`);
    assert.ok(mars.wait !== null && mars.wait < 2.2 * 365.25 * DAY, 'la ventana a Marte se repite cada período sinódico (≈ 2,1 años)');
  }
  const earth = tripEstimate(sim, 'sol-d');
  assert.ok(earth && 'here' in earth, 'en órbita de la Tierra no hay viaje a la Tierra');
});

test('Pronóstico del mapa NAV: una órbita terrestre baja se mantiene cerrada (el modelo carga los cuerpos desde el primer paso)', () => {
  const sim = new Simulation(catalog, 41, 'selene');
  parkAround(sim, 'sol-d', 4000);
  const r0 = len(sub(sim.ship.r, sim.u.sys('sol').stateOf('sol-d', sim.t).r));
  const tj = predictTrajectory(sim.kb, 'sol', sim.ship.r, sim.ship.v, sim.t, 3 * 3600, [], { samples: 120 });
  for (const p of tj.pts) {
    const e = sim.kb.predict('sol-d', p.t)!;
    const r = len(sub(p.r, e.r));
    assert.ok(Math.abs(r - r0) < 0.01 * r0, `a t+${(p.t - sim.t).toFixed(0)} s la nave está a ${(r / 1e3).toFixed(0)} km del centro (empezó a ${(r0 / 1e3).toFixed(0)})`);
  }
});

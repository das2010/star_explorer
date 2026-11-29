// Asistencias gravitatorias: el sobrevuelo propulsado, la búsqueda de rutas y dos misiones que sólo alcanzan con una.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Simulation } from '../src/sim/simulation.ts';
import { engageAi } from '../src/sim/aipilot.ts';
import { skipTarget } from '../src/sim/timeskip.ts';
import { flybyCost } from '../src/sim/flyby.ts';
import { dvAvailable } from '../src/sim/orbiter.ts';
import { orbitSummary } from '../src/physics/kepler.ts';
import { sub } from '../src/core/vec3.ts';
import { SHIP } from '../src/ship/config.ts';
import type { Catalog } from '../src/universe/universe.ts';

const catalog = JSON.parse(readFileSync(new URL('../src/data/catalog.json', import.meta.url), 'utf8')) as Catalog;
const G = 6.674e-11, DAY = 86400;

test('Sobrevuelo: mismo módulo y giro alcanzable → gratis; distinto módulo → encendido en el periastro; giro imposible → ∞', () => {
  const mu = 3.986e14, rpMin = 7.3e6;
  const free = flybyCost(5000, 5000, 0.5, mu, rpMin);
  assert.ok(free.dv < 1e-6 && free.rp > rpMin, `${free.dv} m/s, rp ${free.rp}`);
  const pow = flybyCost(5000, 5600, 0.5, mu, rpMin);
  assert.ok(pow.dv > 100 && pow.dv < 600, `${pow.dv.toFixed(0)} m/s`);
  assert.equal(flybyCost(20000, 20000, 2.5, mu, rpMin).dv, Infinity);
});

/** LH₂ para que el Δv disponible sea `dv`. */
function setDv(sim: Simulation, dv: number) {
  let lo = 0, hi: number = SHIP.lh2Max;
  for (let k = 0; k < 50; k++) { const m = (lo + hi) / 2; sim.ship.lh2 = m; if (dvAvailable(sim) < dv) lo = m; else hi = m; }
}

test('De Europa a Calisto con 3 km/s: el directo no alcanza; con una asistencia de Ganimedes, sí, hasta la órbita de Calisto', () => {
  const sim = new Simulation(catalog, 41, 'selene');
  sim.startInOrbit('europa');
  setDv(sim, 3000);
  sim.setTarget('calisto'); engageAi(sim, 'goto');
  const t0 = sim.t;
  let frames = 0;
  while (sim.ai.active && sim.t - t0 < 200 * DAY && frames < 20000) {
    const tg = skipTarget(sim);
    if (tg && !sim.skipBlocker(tg.t) && sim.timeSkip(tg.t, tg.what)) continue;
    sim.warpIdx = sim.maxWarpIdx(); sim.advance(0.1); frames++;
    assert.ok(!sim.flags.crashed, 'la nave se estrelló');
  }
  const all = sim.log.map(l => l.text).join(' | ');
  assert.match(all, /el viaje directo a Calisto pide ≈ [\d.]+ km\/s y no alcanza; con una asistencia gravitatoria de Ganimedes, sí/);
  assert.match(all, /asistencia de Ganimedes hecha/);
  assert.ok(all.includes('en órbita de Calisto'), all.slice(-500));
  // después del sobrevuelo, las correcciones son chicas (la salida de Ganimedes quedó bien)
  const tcm = [...all.matchAll(/corrección de trayectoria hacia Calisto: ([\d.]+) m\/s/g)].map(m => Number(m[1]));
  assert.ok(tcm.length > 0 && Math.max(...tcm) < 150, `correcciones ${tcm.join(', ')}`);
  const sys = sim.u.sys('sol'), st = sys.stateOf('calisto', sim.t);
  assert.ok(orbitSummary({ r: sub(sim.ship.r, st.r), v: sub(sim.ship.v, st.v) }, G * sys.byId.get('calisto')!.mass).bound);
});

test('De Selene a Júpiter: con una vuelta resonante por la Tierra (la ruta de Juno) alcanza el Δv; con 900 días de soporte vital, no se intenta', () => {
  // con soporte vital de sobra (se amplía a propósito) la asistencia se encuentra y alcanza el Δv
  {
    const sim = new Simulation(catalog, 41, 'selene');
    const sup0 = SHIP.life.supplyDays;
    SHIP.life.supplyDays = 3000;
    try {
      sim.settings.aiUndock = true;
      sim.setTarget('sol-f'); engageAi(sim, 'goto');
      for (let i = 0; i < 30 && sim.ai.active; i++) { sim.warpIdx = 8; sim.advance(0.1); }
      const all = sim.log.map(l => l.text).join(' | ');
      const m = /con una asistencia gravitatoria de Tierra \(vuelta resonante.*Total ≈ (\d+\.\d) km\/s de (\d+\.\d)/.exec(all);
      assert.ok(m, all.slice(-600));
      assert.ok(Number(m![1]) <= Number(m![2]), `${m![1]} de ${m![2]} km/s`);
      assert.equal(sim.ai.orbit?.flyby?.via, 'sol-d');
    } finally { SHIP.life.supplyDays = sup0; }
  }
  // con los 900 días de la Golondrina, el viaje de 4,6 años no se planifica
  {
    const sim = new Simulation(catalog, 41, 'selene');
    sim.settings.aiUndock = true;
    sim.setTarget('sol-f'); engageAi(sim, 'goto');
    for (let i = 0; i < 30 && sim.ai.active; i++) { sim.warpIdx = 8; sim.advance(0.1); }
    assert.equal(sim.ai.active, false);
  }
});

test('Con las asistencias apagadas, el mismo viaje a Júpiter se rechaza', () => {
  const sim = new Simulation(catalog, 41, 'selene');
  sim.settings.aiUndock = true; sim.settings.aiFlyby = false;
  sim.setTarget('sol-f'); engageAi(sim, 'goto');
  for (let i = 0; i < 30 && sim.ai.active; i++) { sim.warpIdx = 8; sim.advance(0.1); }
  assert.equal(sim.ai.active, false);
});

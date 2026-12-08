// Atajos de rendimiento de la simulación: dan exactamente los mismos números que el cálculo completo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Simulation } from '../src/sim/simulation.ts';
import { StarSystem } from '../src/universe/system.ts';
import { stateAt } from '../src/physics/kepler.ts';
import type { Catalog } from '../src/universe/universe.ts';

const catalog = JSON.parse(readFileSync(new URL('../src/data/catalog.json', import.meta.url), 'utf8')) as Catalog;

test('Estados perezosos: cada cuerpo pedido solo (con sus ancestros) es idéntico al cálculo de todos, también los de Lagrange', () => {
  const sim = new Simulation(catalog, 7703, 'selene');
  const def = sim.u.sys('sol').def;
  for (const t of [0, 1234.5, 86400 * 37.25, 3.1e8]) {
    const full = new StarSystem(def).states(t);
    const lazy = new StarSystem(def);
    // en orden inverso: primero lunas y estaciones (arrastran a sus padres), después el resto
    for (const b of [...def.bodies].reverse()) assert.deepEqual(lazy.stateOf(b.id, t), full.get(b.id), `${b.id} en t=${t}`);
    // y el mapa completo después de los pedidos sueltos: mismo contenido y el orden topológico de siempre
    const again = lazy.states(t);
    assert.deepEqual([...again.keys()], [...full.keys()]);
    for (const [id, s] of full) assert.deepEqual(again.get(id), s, id);
  }
});

test('predictRV: la misma posición y velocidad que predict (sin la covarianza) para todas las pistas, de Lagrange e inferidas incluidas', () => {
  for (const home of ['umbral', 'selene'] as const) {
    const sim = new Simulation(catalog, 7703, home);
    for (const t of [sim.t, sim.t + 3600, sim.t + 86400 * 20]) {
      let n = 0;
      for (const tr of sim.kb.tracks.values()) {
        const p = sim.kb.predict(tr.id, t), q = sim.kb.predictRV(tr.id, t);
        if (!p) { assert.equal(q, null, tr.id); continue; }
        assert.ok(q, tr.id);
        assert.deepEqual(q!.r, p.r, `${tr.id} r`); assert.deepEqual(q!.v, p.v, `${tr.id} v`);
        n++;
      }
      assert.ok(n > 5, `${n} pistas comparadas`);
    }
  }
});

test('Rotación perifocal cacheada: si cambian los ángulos de los elementos, el estado sigue a los nuevos', () => {
  const el = { a: 7e6, e: 0.1, i: 0.3, raan: 1.1, argp: 0.4, M0: 0.2, epoch: 0, mu: 3.986e14 };
  const a = stateAt(el, 500);
  el.i = 0.9; el.raan = 2.0; el.argp = 1.3;
  const b = stateAt(el, 500), fresh = stateAt({ ...el }, 500);
  assert.notDeepEqual(b.r, a.r);
  assert.deepEqual(b, fresh, 'igual que con un objeto de elementos nuevo');
});

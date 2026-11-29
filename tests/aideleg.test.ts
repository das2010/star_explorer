// Delegación completa en el piloto IA (opcional, Ajustes → Juego): desacople automático, inserción en órbita de
// planetas y lunas, y destino compuesto (estrella del catálogo + objetivo dentro de su sistema).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Simulation } from '../src/sim/simulation.ts';
import { engageAi } from '../src/sim/aipilot.ts';
import { engageVoyage } from '../src/sim/voyage.ts';
import { orbitSummary } from '../src/physics/kepler.ts';
import { sub, add, scale, norm, cross, v3 } from '../src/core/vec3.ts';
import { DAY } from '../src/core/units.ts';
import type { Catalog } from '../src/universe/universe.ts';

const catalog = JSON.parse(readFileSync(new URL('../src/data/catalog.json', import.meta.url), 'utf8')) as Catalog;
const G = 6.674e-11;

/** Órbita real (no la del modelo) de la nave alrededor de un cuerpo del sistema actual. */
function trueOrbit(sim: Simulation, id: string) {
  const sys = sim.u.sys(sim.ship.systemId), b = sys.stateOf(id, sim.t), def = sys.byId.get(id)!;
  return { ...orbitSummary({ r: sub(sim.ship.r, b.r), v: sub(sim.ship.v, b.v) }, G * def.mass), R: def.radius };
}

function run(sim: Simulation, maxT: number) {
  const t0 = sim.t, phases = new Set<string>();
  while (sim.ai.active && sim.t - t0 < maxT) {
    sim.warpIdx = 8; sim.advance(0.1);
    phases.add(`${sim.ai.goal}:${sim.ai.phase}`);
    assert.ok(!sim.flags.crashed, 'la nave se estrelló');
  }
  return phases;
}

test('Ajustes por defecto: sin desacople automático la IA no parte acoplada; sin inserción en órbita no toma un planeta', () => {
  const sim = new Simulation(catalog, 31);
  assert.ok(sim.ship.docked, 'el escenario empieza acoplado');
  assert.equal(sim.settings.aiUndock, false);
  sim.setTarget('ceniza'); engageAi(sim, 'goto');
  assert.equal(sim.ai.active, false);
  assert.ok(sim.ship.docked, 'sigue acoplada');
  sim.settings.aiUndock = true; sim.settings.aiOrbitInsert = false;
  engageAi(sim, 'goto');
  assert.equal(sim.ai.active, false, 'inserción desactivada: no hay piloto IA hacia un planeta');
});

test('Desacople automático e inserción en órbita de Ceniza desde la estación', () => {
  const sim = new Simulation(catalog, 32);
  sim.settings.aiUndock = true;
  const lh0 = sim.ship.lh2;
  sim.setTarget('ceniza'); engageAi(sim, 'goto');
  assert.equal(sim.ai.active, true);
  assert.equal(sim.ai.goal, 'orbit');
  assert.equal(sim.ship.docked, null, 'desacopló sola');
  const phases = run(sim, 4 * DAY);
  assert.equal(sim.ai.active, false, `sigue activa: ${sim.ai.note}; fases ${[...phases].join(', ')}`);
  assert.ok(sim.log.some(l => l.text.includes('en órbita de Ceniza')), 'anuncia la órbita');
  const o = trueOrbit(sim, 'ceniza');
  assert.ok(o.bound && o.rp > 1.02 * o.R, `periastro real ${(o.rp / 1e3).toFixed(0)} km`);
  assert.ok(o.ra < 4 * (1.6 * o.R + 200e3), `apoastro real ${(o.ra / 1e3).toFixed(0)} km`);
  assert.ok(lh0 - sim.ship.lh2 < 12000,   // Hohmann de 20 000 a 5 640 km: ≈ 1,2 km/s
    `LH₂ gastado ${((lh0 - sim.ship.lh2) / 1e3).toFixed(1)} t`);
});

test('De Selene a la órbita de la Tierra: salida contra el movimiento de la Luna y frenado en el perigeo, en ≈ una semana', () => {
  const sim = new Simulation(catalog, 41, 'selene');
  sim.settings.aiUndock = true;
  const lh0 = sim.ship.lh2;
  sim.setTarget('sol-d'); engageAi(sim, 'goto');
  assert.equal(sim.ai.goal, 'orbit');
  const phases = run(sim, 20 * DAY);
  assert.equal(sim.ai.active, false, `sigue activa: ${sim.ai.note}; fases ${[...phases].join(', ')}`);
  assert.ok(sim.t < 10 * DAY, `tardó ${(sim.t / DAY).toFixed(1)} d (antes, con la salida prógrada, 80–150 d)`);
  assert.ok(sim.log.some(l => l.text.includes('contra su movimiento')), 'salida dirigida de la Luna');
  const o = trueOrbit(sim, 'sol-d');
  assert.ok(o.bound && o.rp > 1.1 * o.R, `perigeo real ${((o.rp - o.R) / 1e3).toFixed(0)} km de altitud`);
  assert.ok(o.ra < 4 * (1.6 * o.R + 200e3), `apogeo real ${((o.ra - o.R) / 1e3).toFixed(0)} km de altitud`);
  assert.ok(lh0 - sim.ship.lh2 < 27000, `LH₂ gastado ${((lh0 - sim.ship.lh2) / 1e3).toFixed(1)} t`);
});

test('Destino compuesto: GJ 784 y la órbita de Cierzo, todo con la IA (salto, observación, salto corto y captura)', () => {
  const sim = new Simulation(catalog, 22);
  sim.settings.aiUndock = true; sim.settings.aiWarpConfirm = false;
  const lh0 = sim.ship.lh2;
  engageVoyage(sim, 'hd-191849', 'cierzo');
  assert.equal(sim.ai.goal, 'voyage');
  const phases = run(sim, 30 * DAY);
  assert.equal(sim.ship.systemId, 'gj784');
  assert.equal(sim.ai.active, false, `sigue activa: ${sim.ai.note}`);
  assert.ok(phases.has('orbit:observar'), `observa Cierzo antes de planificar: ${[...phases].join(', ')}`);
  assert.ok(sim.log.some(l => l.text.includes('en órbita de Cierzo')), 'anuncia la órbita');
  const o = trueOrbit(sim, 'cierzo');
  assert.ok(o.bound && o.rp > 1.05 * o.R, `periastro real ${(o.rp / 1e3).toFixed(0)} km`);
  // buscado ≈ 3 R; si bajarlo cuesta más que capturar donde quedó, la IA acepta un periastro algo más alto
  assert.ok(o.rp < 8 * o.R, `periastro real ${(o.rp / 1e3).toFixed(0)} km (${(o.rp / o.R).toFixed(1)} R)`);
  assert.ok(lh0 - sim.ship.lh2 < 10000, `LH₂ gastado ${((lh0 - sim.ship.lh2) / 1e3).toFixed(1)} t`);
});

/** La nave en órbita circular de `altKm` alrededor de un cuerpo del Sistema Solar, en el plano de su órbita. */
function parkAround(sim: Simulation, id: string, altKm: number) {
  const sys = sim.u.sys('sol'), b = sys.byId.get(id)!, st = sys.stateOf(id, sim.t), par = sys.stateOf(b.parent!, sim.t);
  const n = norm(cross(sub(st.r, par.r), sub(st.v, par.v))), r = b.radius + altKm * 1e3, mu = G * b.mass;
  const x = norm(cross(n, v3(1, 0, 0))), y = norm(cross(n, x));
  sim.ship.docked = null; sim.ship.radDeployed = true;
  sim.ship.r = add(st.r, scale(x, r)); sim.ship.v = add(st.v, scale(y, Math.sqrt(mu / r)));
}

test('De una órbita terrestre a la Luna: inyección guiada, una corrección chica y captura en el perilunio', () => {
  const sim = new Simulation(catalog, 41, 'selene');
  parkAround(sim, 'sol-d', 4000);
  const lh0 = sim.ship.lh2;
  sim.setTarget('luna'); engageAi(sim, 'goto');
  run(sim, 15 * DAY);
  assert.equal(sim.ai.active, false, `sigue activa: ${sim.ai.note}`);
  assert.ok(sim.t < 8 * DAY, `tardó ${(sim.t / DAY).toFixed(1)} d (Hohmann ≈ 5 d)`);
  const tcm = sim.log.filter(l => l.text.includes('corrección de trayectoria hacia Luna')).map(l => Number(/([\d.]+) m\/s/.exec(l.text)?.[1] ?? 0));
  assert.ok(tcm.every(v => v < 150), `correcciones ${tcm.join(', ')} m/s (con un vector fijo la primera pedía 1 338)`);
  const o = trueOrbit(sim, 'luna');
  assert.ok(o.bound && o.rp > 1.1 * o.R && o.ra < 3 * o.R, `órbita lunar ${((o.rp - o.R) / 1e3).toFixed(0)} × ${((o.ra - o.R) / 1e3).toFixed(0)} km`);
  assert.ok(lh0 - sim.ship.lh2 < 25000, `LH₂ gastado ${((lh0 - sim.ship.lh2) / 1e3).toFixed(1)} t`);
});

test('De una órbita terrestre a Mercurio: un vuelo directo pide ≈ 14 km/s y la IA lo rechaza sin gastar nada', () => {
  const sim = new Simulation(catalog, 41, 'selene');
  parkAround(sim, 'sol-d', 4000);
  const lh0 = sim.ship.lh2;
  sim.setTarget('sol-b'); engageAi(sim, 'goto');
  for (let i = 0; i < 20 && sim.ai.active; i++) { sim.warpIdx = 8; sim.advance(0.1); }
  assert.equal(sim.ai.active, false);
  const why = sim.log.find(l => /Mercurio pide|hacia Mercurio pide/.test(l.text))?.text ?? '';
  const kms = Number(/≈ ([\d.]+) km\/s/.exec(why)?.[1] ?? 0);
  assert.ok(kms > 12 && kms < 17, `pide ${kms} km/s: «${why.slice(0, 160)}»`);
  assert.equal(sim.ship.lh2, lh0);
});

test('De Selene a Marte con las órbitas reales: ruta por el perigeo terrestre, espera acoplada sin gastar nada', () => {
  // (Venus ya no: en el crucero hacia el Sol el LH₂ hierve; ver boiloff.test.ts)
  for (const [to, name] of [['sol-e', 'Marte']] as const) {
    const sim = new Simulation(catalog, 41, 'selene');
    sim.settings.aiUndock = true;
    const lh0 = sim.ship.lh2;
    sim.setTarget(to); engageAi(sim, 'goto');
    for (let i = 0; i < 30 && sim.ai.active; i++) { sim.warpIdx = 8; sim.advance(0.1); }
    assert.equal(sim.ai.active, true, `${name}: ${sim.log.slice(-2).map(l => l.text).join(' | ')}`);
    const plan = sim.log.find(l => l.text.includes(`ruta a ${name} por el perigeo`))?.text ?? '';
    const total = Number(/Total ≈ ([\d.]+) km\/s/.exec(plan)?.[1] ?? 99);
    assert.ok(total < 3.5, `${name}: ${plan.slice(0, 200)}`);
    // la ventana está lejos: la espera es acoplada a Selene, que abastece a la tripulación (ver timeskip.test.ts)
    assert.ok(sim.ship.docked && sim.ai.note.includes('Acoplada a Selene, esperando'), sim.ai.note);
    assert.equal(sim.ship.lh2, lh0, `${name}: no gasta LH₂ mientras espera`);
  }
});

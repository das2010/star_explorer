import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Simulation } from '../src/sim/simulation.ts';
import { engageVoyage, confirmVoyageWarp } from '../src/sim/voyage.ts';
import { planRoute, HOP_MAX_LY } from '../src/nav/route.ts';
import { systemFromCatalog, sysIdForStar } from '../src/universe/procedural.ts';
import type { Catalog } from '../src/universe/universe.ts';
import { qLookAt } from '../src/core/quat.ts';
import { sub, norm, add, scale, len } from '../src/core/vec3.ts';
import { DAY } from '../src/core/units.ts';
import { levelReaches } from '../src/sim/carry.ts';

const catalog = JSON.parse(readFileSync(new URL('../src/data/catalog.json', import.meta.url), 'utf8')) as Catalog;
const HOME = 'hd-191408';
const d = (a: string, b: string) => { const sa = catalog.stars.find(s => s.id === a)!, sb = catalog.stars.find(s => s.id === b)!; return Math.hypot(sa.p[0] - sb.p[0], sa.p[1] - sb.p[1], sa.p[2] - sb.p[2]); };
/** Estrella del catálogo más cercana a casa que no tiene sistema del escenario (se genera). */
const nearGenerated = catalog.stars.filter(s => s.id !== HOME && s.id !== 'hd-191849').sort((a, b) => d(HOME, a.id) - d(HOME, b.id))[0];

/** Nave libre en la órbita de Umbral, 3 km detrás de la estación, con radiadores desplegados. */
function freeNearUmbral(seed: number) {
  const sim = new Simulation(catalog, seed);
  const home = sim.u.sys('hr7703');
  const um = home.stateOf('umbral', 0), cz = home.stateOf('ceniza', 0);
  const along = norm(sub(um.v, cz.v)), up = norm(sub(um.r, cz.r));
  sim.ship.docked = null; sim.ship.radDeployed = true;
  sim.ship.r = add(um.r, scale(along, -3000)); sim.ship.v = um.v;
  sim.ship.q = qLookAt(scale(up, -1), along);
  sim.navFix();
  return sim;
}

test('Ruta: GJ 784 en un salto; el Sol (≈ 20 ly) con una escala; ningún tramo supera el alcance', () => {
  const r1 = planRoute(catalog, HOME, 'hd-191849')!;
  assert.equal(r1.legs.length, 1);
  const r2 = planRoute(catalog, HOME, 'sol')!;
  assert.ok(r2.legs.length >= 2, `${r2.legs.length} saltos`);
  assert.equal(r2.legs.at(-1)!.starId, 'sol');
  for (const l of r2.legs) assert.ok(l.dLy <= HOP_MAX_LY + 1e-9, `tramo de ${l.dLy.toFixed(2)} ly`);
});

test('Sistemas generados: deterministas por estrella; el Sol con sus planetas reales', () => {
  const a = systemFromCatalog(nearGenerated), b = systemFromCatalog(nearGenerated);
  assert.deepEqual(a.bodies.map(x => [x.id, x.mass]), b.bodies.map(x => [x.id, x.mass]));
  assert.equal(a.bodies[0].kind, 'star');
  const sol = systemFromCatalog(catalog.stars.find(s => s.id === 'sol')!);
  assert.deepEqual(sol.bodies.filter(x => x.kind === 'planet').map(x => x.name), ['Mercurio', 'Venus', 'Tierra', 'Marte', 'Júpiter', 'Saturno', 'Urano', 'Neptuno']);
  const luna = sol.bodies.find(x => x.id === 'luna')!;
  assert.equal(luna.parent, sol.bodies.find(x => x.name === 'Tierra')!.id);
  assert.equal(sol.bodies.find(x => x.id === 'selene')!.parent, 'luna');
});

test('Viaje: con confirmación, la IA prepara el salto y no forma el campo hasta que el piloto confirma; guardar y cargar conserva el sistema generado', () => {
  const sim = freeNearUmbral(11);
  sim.settings.aiWarpConfirm = true;
  engageVoyage(sim, nearGenerated.id);
  assert.equal(sim.ai.active, true);
  const sid = sysIdForStar(nearGenerated.id);
  assert.ok(sim.u.systems.has(sid) && sim.kb.starMass.has(sid), 'sistema y conocimiento de catálogo');
  // guardar y cargar a mitad de la preparación
  const re = Simulation.load(sim.save(), catalog);
  assert.ok(re.u.systems.has(sid) && re.kb.tracks.has(sid), 'el sistema generado sobrevive a guardar y cargar');
  const t0 = sim.t;
  while (sim.ai.phase !== 'confirmar' && sim.t - t0 < 4 * DAY && sim.ai.active) { sim.warpIdx = 8; sim.advance(0.1); }
  assert.equal(sim.ai.phase, 'confirmar', `fase ${sim.ai.phase}: ${sim.ai.note}`);
  for (let k = 0; k < 200; k++) { sim.warpIdx = 8; sim.advance(0.1); }
  assert.equal(sim.warp.phase, 'idle', 'sin confirmación no forma el campo');
  confirmVoyageWarp(sim);
  assert.equal(sim.warp.phase, 'forming');
});

test('Viaje automático a una estrella generada: sale de la marea, carga, salta y llega', () => {
  const sim = freeNearUmbral(12);
  sim.settings.aiWarpConfirm = false;
  engageVoyage(sim, nearGenerated.id);
  const sid = sysIdForStar(nearGenerated.id);
  const t0 = sim.t;
  const phases = new Set<string>();
  while (sim.ai.active && sim.t - t0 < 40 * DAY) {
    sim.warpIdx = 8; sim.advance(0.1);
    phases.add(sim.ai.phase);
    assert.ok(!sim.flags.crashed, 'la nave se estrelló');
  }
  assert.equal(sim.ship.systemId, sid, `quedó en ${sim.ship.systemId}; fases: ${[...phases].join(', ')}; ${sim.ai.note}`);
  assert.ok(phases.has('escape') && phases.has('transito'), `fases: ${[...phases].join(', ')}`);
  assert.ok(sim.log.some(l => l.text.includes('llegamos a')), 'anuncia la llegada');
});

test('Aspecto: cada planeta generado tiene clase visual, temperatura y semilla deterministas; los del Sol, su aspecto y sus anillos', () => {
  const a = systemFromCatalog(nearGenerated), b = systemFromCatalog(nearGenerated);
  for (const [x, y] of a.bodies.slice(1).map((p, i) => [p, b.bodies[i + 1]] as const)) {
    assert.ok(x.look && x.look.teq! > 0, `${x.id} sin aspecto`);
    assert.deepEqual(x.look, y.look);
  }
  const sol = systemFromCatalog(catalog.stars.find(s => s.id === 'sol')!);
  assert.deepEqual(sol.bodies.filter(p => p.kind === 'planet').map(p => p.look!.type), ['mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune']);
  assert.equal(sol.bodies.find(p => p.id === 'luna')!.look!.type, 'moon');
  assert.ok(sol.bodies.find(p => p.name === 'Saturno')!.surface.rings && sol.bodies.find(p => p.name === 'Urano')!.surface.rings);
  const earth = sol.bodies.find(p => p.name === 'Tierra')!;
  assert.ok(Math.abs(earth.look!.teq! - 255) < 3, `Tierra: ${earth.look!.teq} K`);
});

test('Sol: efemérides de sus planetas en el modelo desde el principio (la Tierra se puede elegir en la CARTA) y se conservan al cargar', () => {
  const sim = new Simulation(catalog, 5);
  const earth = sim.kb.tracks.get('sol-d');
  assert.ok(earth, 'la Tierra está en el modelo');
  assert.equal(earth!.kind, 'planet');
  const p = sim.kb.predict('sol-d', 0)!, truth = sim.u.sys('sol').stateOf('sol-d', 0);
  assert.ok(len(sub(p.r, truth.r)) < 1e7, 'posición de la Tierra dentro de 10 000 km');
  const re = Simulation.load(sim.save(), catalog);
  assert.ok(re.kb.tracks.get('sol-d')?.x, 'la órbita sigue en el modelo al cargar');
});

test('Viaje a la Tierra desde HR 7703: otro nivel de energía, la IA lleva la velocidad orbital (sale primero de la esfera de Ceniza)', () => {
  const sim = new Simulation(catalog, 5);
  sim.settings.aiUndock = true; sim.settings.aiWarpConfirm = false;
  assert.ok(!levelReaches(sim, 'sol', 'sol-d'), 'el nivel de partida no llega a la esfera de la Tierra');
  engageVoyage(sim, 'sol', 'sol-d');
  assert.equal(sim.ai.voyage?.carry?.stage, 'escape');
  assert.equal(sim.ai.voyage?.carry?.planet, 'sol-d');
  // sin objetivo final no hace falta
  const s2 = new Simulation(catalog, 5);
  engageVoyage(s2, 'sol');
  assert.ok(!s2.ai.voyage?.carry);
});

test('Partida desde Selene (órbita lunar): acoplada al puerto, balizas propias, guardar y cargar conserva la estación de partida', () => {
  const sim = new Simulation(catalog, 7, 'selene');
  assert.equal(sim.homeId, 'selene');
  assert.equal(sim.ship.systemId, 'sol');
  assert.equal(sim.ship.docked, 'selene');
  assert.ok(len(sub(sim.shipNose(), sim.portPos(0))) < 1, 'la nariz en el plano de acople');
  const sys = sim.u.sys('sol');
  assert.ok(Math.abs(len(sub(sys.stateOf('selene', 0).r, sys.stateOf('luna', 0).r)) - 5_000e3) < 50e3, 'Selene a ≈ 5 000 km del centro de la Luna');
  for (let i = 0; i < 100; i++) sim.advance(0.1);
  assert.equal(sim.ship.docked, 'selene', 'sigue acoplada');
  sim.ship.radDeployed = true; sim.undock();
  for (let i = 0; i < 300; i++) sim.advance(0.1);
  assert.ok(len(sub(sim.shipNose(), sim.portPos(sim.t, 'selene'))) > 5, 'se separa con los resortes');
  sim.navFix();
  assert.match(sim.log.at(-1)!.text, /balizas de Selene/);
  const re = Simulation.load(sim.save(), catalog);
  assert.equal(re.homeId, 'selene');
  assert.ok(re.kb.tracks.has('luna') && re.kb.tracks.has('selene'));
  // la partida por omisión sigue siendo Umbral
  assert.equal(new Simulation(catalog, 7).homeId, 'umbral');
});

test('Planetas del Sol con órbitas reales; una partida guardada con las órbitas viejas se traslada con la Tierra', async () => {
  const { legacySolElements } = await import('../src/universe/procedural.ts');
  const { stateAt, orbitSummary } = await import('../src/physics/kepler.ts');
  const { qRotate } = await import('../src/core/quat.ts');
  const sim = new Simulation(catalog, 7, 'selene');
  const sys = sim.u.sys('sol');
  // inclinación real de Marte respecto de la Tierra: 1,85°
  const h = (id: string) => { const e = stateAt(sys.byId.get(id)!.elements!, 0); return norm({ x: e.r.y * e.v.z - e.r.z * e.v.y, y: e.r.z * e.v.x - e.r.x * e.v.z, z: e.r.x * e.v.y - e.r.y * e.v.x }); };
  const hm = h('sol-e'), he = h('sol-d');
  assert.ok(Math.abs(Math.acos(hm.x * he.x + hm.y * he.y + hm.z * he.z) * 57.2958 - 1.85) < 0.05, 'Marte, 1,85° de la eclíptica');
  // nave en órbita terrestre de 10 000 km de radio, guardada como si fuera de antes, con la Tierra en su órbita vieja
  const E = sys.stateOf('sol-d', sim.t), r = 1e7, mu = 6.674e-11 * sys.byId.get('sol-d')!.mass;
  sim.ship.docked = null; sim.ship.radDeployed = true;
  sim.ship.r = add(E.r, { x: r, y: 0, z: 0 }); sim.ship.v = add(E.v, { x: 0, y: Math.sqrt(mu / r), z: 0 });
  const oldE = stateAt(legacySolElements(sys.def).get('sol-d')!, sim.t);
  const oR = qRotate(sys.def.plane, oldE.r), oV = qRotate(sys.def.plane, oldE.v);
  const d = JSON.parse(sim.save());
  d.v = 1;
  d.ship.r = add(oR, sub(sim.ship.r, E.r)); d.ship.v = add(oV, sub(sim.ship.v, E.v));
  const back = Simulation.load(JSON.stringify(d), catalog);
  const E2 = back.u.sys('sol').stateOf('sol-d', back.t);
  const o = orbitSummary({ r: sub(back.ship.r, E2.r), v: sub(back.ship.v, E2.v) }, mu);
  assert.ok(Math.abs(o.rp - r) < 1 && Math.abs(o.ra - r) < 1, `la órbita terrestre se conserva: ${(o.rp / 1e3).toFixed(1)} × ${(o.ra / 1e3).toFixed(1)} km`);
  // y el modelo predice la Tierra nueva
  const p = back.kb.predict('sol-d', back.t)!;
  assert.ok(len(sub(p.r, E2.r)) < 1e3, 'el modelo de navegación tiene la Tierra en su lugar');
  assert.ok(back.log.some(l => l.text.includes('órbitas reales')), 'avisa del cambio');
});

test('Viaje libre: partir en órbita de un planeta o una luna real del sistema solar', async () => {
  const { orbitSummary } = await import('../src/physics/kepler.ts');
  const sim = new Simulation(catalog, 7, 'selene');
  const sys = sim.u.sys('sol');
  const moons = sys.order.filter(b => b.kind === 'moon').map(b => b.name);
  for (const m of ['Luna', 'Fobos', 'Ío', 'Europa', 'Ganimedes', 'Calisto', 'Titán', 'Encélado', 'Titania', 'Tritón']) assert.ok(moons.includes(m), `falta ${m}`);
  // Urano gira de costado (y al revés): sus lunas a ≈ 98° de la eclíptica; Tritón, retrógrada
  assert.ok(Math.abs(sys.byId.get('titania')!.elements!.i * 57.2958 - 97.8) < 1.5, 'Titania a 98°');
  assert.ok(sys.byId.get('triton')!.elements!.i * 57.2958 > 120, 'Tritón retrógrada');
  // Fobos: esfera de Hill de unos km, sin órbita estable
  assert.equal(sim.startInOrbit('fobos'), false);
  assert.ok(sim.startInOrbit('titan'));
  assert.equal(sim.ship.docked, null);
  assert.equal(sim.mission.free, 'Titán');
  const T = sys.stateOf('titan', sim.t), b = sys.byId.get('titan')!;
  const o = orbitSummary({ r: sub(sim.ship.r, T.r), v: sub(sim.ship.v, T.v) }, 6.674e-11 * b.mass);
  assert.ok(o.e < 1e-3 && Math.abs((o.rp - b.radius) / 1e3 - 1645) < 5, `órbita de ${((o.rp - b.radius) / 1e3).toFixed(0)} km`);
  // se guarda y se carga como viaje libre, y la órbita sigue estable un día
  const back = Simulation.load(sim.save(), catalog);
  assert.equal(back.mission.free, 'Titán');
  for (let i = 0; i < 20; i++) { back.warpIdx = 6; back.advance(0.1); }
  const T2 = sys.stateOf('titan', back.t), o2 = orbitSummary({ r: sub(back.ship.r, T2.r), v: sub(back.ship.v, T2.v) }, 6.674e-11 * b.mass);
  assert.ok(Math.abs(o2.rp - o.rp) < 50e3, `perigeo estable tras ${(back.t / 3600).toFixed(1)} h: ${((o2.rp - b.radius) / 1e3).toFixed(0)} km`);
});

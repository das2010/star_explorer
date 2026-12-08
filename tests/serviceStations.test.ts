// Estaciones de servicio del Sistema Solar: una en órbita de cada planeta y luna principal (salvo la Luna, que tiene a
// Selene, y Fobos y Deimos, que no tienen dónde orbitarlas), con órbitas físicamente posibles, en el modelo de navegación,
// con acople, trasvase y precios propios, y sin tablón de contratos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Simulation } from '../src/sim/simulation.ts';
import type { Catalog } from '../src/universe/universe.ts';
import { systemFromCatalog } from '../src/universe/procedural.ts';
import { SOL_SERVICE, serviceId, hillRadius, serviceOrbitRadius, HILL_FRAC } from '../src/universe/serviceStations.ts';
import { STATIONS } from '../src/universe/stations.ts';
import { atmosphereOf, atmoTop } from '../src/universe/atmosphere.ts';
import { econTick, econDocked } from '../src/economy/economy.ts';
import { boardFor } from '../src/economy/contracts.ts';
import { pricesAt, priceClass } from '../src/economy/prices.ts';
import { stationService, toggleStationFeed, stationOps } from '../src/sim/stationOps.ts';
import { qFromAxisAngle, qLookAt } from '../src/core/quat.ts';
import { engageAi } from '../src/sim/aipilot.ts';
import { add, sub, scale, cross, norm, len, dot, v3 } from '../src/core/vec3.ts';
import { SHIP } from '../src/ship/config.ts';

const catalog = JSON.parse(readFileSync(new URL('../src/data/catalog.json', import.meta.url), 'utf8')) as Catalog;
const sol = systemFromCatalog(catalog.stars.find(s => s.id === 'sol')!);
const byId = new Map(sol.bodies.map(b => [b.id, b]));

test('Una estación de servicio en órbita de cada planeta y luna principal; la Luna tiene a Selene y Fobos y Deimos no admiten órbitas', () => {
  const planets = sol.bodies.filter(b => b.kind === 'planet'), moons = sol.bodies.filter(b => b.kind === 'moon');
  for (const b of [...planets, ...moons]) {
    const st = byId.get(serviceId(b.id));
    if (b.id === 'luna') { assert.equal(st, undefined); assert.equal(byId.get('selene')?.parent, 'luna', 'Selene orbita la Luna'); continue; }
    if (b.id === 'fobos' || b.id === 'deimos') {
      assert.equal(st, undefined, `${b.name} sin estación`);
      assert.equal(serviceOrbitRadius(b, byId.get(b.parent!)!), null);
      // la órbita más baja posible (20 km sobre la superficie) ya no entra en la zona estable de su esfera de Hill
      const rH = hillRadius(b, byId.get(b.parent!)!);
      assert.ok(b.radius + 20e3 > HILL_FRAC * rH, `${b.name}: radio de Hill ${(rH / 1e3).toFixed(1)} km`);
      continue;
    }
    assert.ok(st, `${b.name} tiene estación`);
    assert.equal(st!.kind, 'station');
    assert.equal(st!.parent, b.id);
  }
  assert.equal(sol.bodies.filter(b => b.id.startsWith('srv-')).length, SOL_SERVICE.length);
  assert.equal(SOL_SERVICE.length, 26);
});

test('Órbitas posibles: sobre la superficie y la alta atmósfera, dentro de la esfera de Hill de las lunas y de la de influencia de los planetas', () => {
  for (const [body] of SOL_SERVICE) {
    const st = byId.get(serviceId(body))!, b = byId.get(body)!, p = byId.get(b.parent!)!;
    const r = st.elements!.a, alt = r - b.radius;
    assert.ok(st.elements!.e < 0.001, `${st.name}: circular`);
    assert.ok(alt >= 20e3, `${st.name}: ${(alt / 1e3).toFixed(0)} km de altitud`);
    const atm = atmosphereOf(b);
    if (atm) assert.ok(alt > atmoTop(atm) + 100e3, `${st.name}: sobre la alta atmósfera (${(atmoTop(atm) / 1e3).toFixed(0)} km)`);
    if (b.kind === 'moon') assert.ok(r <= HILL_FRAC * hillRadius(b, p) + 1, `${st.name}: r/rH ${(r / hillRadius(b, p)).toFixed(2)}`);
    else {
      const soi = b.elements!.a * Math.pow(b.mass / p.mass, 0.4);   // esfera de influencia de Laplace
      assert.ok(r < 0.2 * soi, `${st.name}: a ${(r / soi).toFixed(3)} de la esfera de influencia`);
    }
    // velocidad circular coherente con la masa del cuerpo
    const v = Math.sqrt(st.elements!.mu / r);
    assert.ok(Math.abs(v - Math.sqrt(6.674e-11 * b.mass / r)) / v < 1e-3);
  }
  // Titán: por encima de su atmósfera extendida (≈ 1 200 km)
  assert.ok(byId.get('srv-titan')!.elements!.a - byId.get('titan')!.radius > 1_300e3);
  // gigantes: por fuera de las lunas grandes (Calisto, Titán, Oberón, Tritón)
  for (const [g, m] of [['sol-f', 'calisto'], ['sol-g', 'titan'], ['sol-h', 'oberon'], ['sol-i', 'triton']]) {
    assert.ok(byId.get(serviceId(g))!.elements!.a > byId.get(m)!.elements!.a, `${g} fuera de ${m}`);
  }
});

test('Tabla de estaciones: cada cuerpo de estación tiene su ficha, con puerto y servicios de depósito', () => {
  const ids = Object.values(STATIONS).filter(d => d.service).map(d => d.id).sort();
  assert.deepEqual(ids, sol.bodies.filter(b => b.id.startsWith('srv-')).map(b => b.id).sort());
  for (const id of ids) {
    const d = STATIONS[id];
    assert.equal(d.systemId, 'sol');
    assert.equal(d.depot, true);
    assert.equal(d.crewed, false);
    assert.equal(d.parent, byId.get(id)!.parent);
    assert.equal(priceClass(id), 'servicio');
  }
  assert.equal(STATIONS['srv-sol-d'].name, 'Estación de servicio Tierra');
  assert.equal(STATIONS['srv-sol-d'].place, 'órbita de la Tierra (Sistema Solar)');
});

test('Modelo de navegación: las estaciones entran con las efemérides del Sol, también al cargar una partida de antes', () => {
  const sim = new Simulation(catalog, 7703);
  for (const [body] of SOL_SERVICE) assert.equal(sim.kb.tracks.get(serviceId(body))?.status, 'observado', serviceId(body));
  // partida guardada antes de las estaciones: sin sus pistas
  const d = JSON.parse(sim.save());
  d.kb.tracks = d.kb.tracks.filter((t: { id: string }) => !t.id.startsWith('srv-'));
  const s2 = Simulation.load(JSON.stringify(d), catalog);
  for (const [body] of SOL_SERVICE) assert.ok(s2.kb.tracks.has(serviceId(body)), `${serviceId(body)} al cargar`);
  const p = s2.kb.predict('srv-sol-e', s2.t)!, truth = s2.u.sys('sol').posOf('srv-sol-e', s2.t);
  assert.ok(len(sub(p.r, truth)) < 2e3, `posición del modelo a ${len(sub(p.r, truth)).toFixed(0)} m`);
});

/** Nave quieta respecto de la estación, con la nariz a `gap` m del plano del puerto y apuntando a él. */
function atPort(sim: Simulation, id: string, gap: number) {
  const sys = sim.u.sys('sol'), st = sys.stateOf(id, sim.t), axis = sim.portAxis(sim.t, id);
  const want = scale(axis, -1), x = v3(1, 0, 0), c = cross(x, want);
  const ang = Math.acos(Math.max(-1, Math.min(1, dot(x, want))));
  sim.ship.q = len(c) < 1e-9 ? qFromAxisAngle(v3(0, 0, 1), ang > 1 ? Math.PI : 0) : qFromAxisAngle(norm(c), ang);
  sim.ship.r = add(sim.portPos(sim.t, id), scale(axis, gap + SHIP.length / 2));
  sim.ship.v = st.v; sim.ship.w = v3();
}

test('Acople en la estación de servicio de Marte: el puerto, la cuenta de puerto y el LH₂ al precio de la estación', () => {
  const sim = new Simulation(catalog, 7703);
  sim.ship.docked = null; econTick(sim);
  sim.u.ensureCatalogSystem('sol');
  sim.ship.systemId = 'sol';
  const id = 'srv-sol-e';
  atPort(sim, id, 20);
  assert.equal(sim.stationHere(), id, 'la estación más cercana');
  assert.equal(sim.tryDock(), false, 'a 20 m todavía no');
  atPort(sim, id, 0.2);
  assert.equal(sim.tryDock(), true, 'contacto y captura');
  assert.equal(sim.ship.docked, id);
  econTick(sim);
  assert.equal(sim.economy.port?.station, id, 'cuenta de puerto abierta');
  // trasvase de LH₂ al precio de la estación de servicio
  const p = pricesAt(id).lh2;
  assert.ok(p > pricesAt('dep-marte').lh2 && p < pricesAt('umbral').lh2, 'más caro que un depósito, más barato que la frontera');
  sim.ship.lh2 = SHIP.lh2Max - 2_000;
  toggleStationFeed(sim, id, 'lh2');
  for (let k = 0; k < 40 && stationOps(sim, id).feedLH2; k++) stationService(sim, 100);
  const buy = sim.economy.ledger.entries.filter(e => e.kind === 'compra');
  assert.equal(buy.length, 1);
  assert.equal(buy[0].amount, -Math.round(2_000 * p));
  assert.equal(stationOps(sim, id).tanks, 0, 'sin tanques desmontables');
  // estación automática: sin tablón de contratos
  assert.deepEqual(boardFor(sim, id), []);
  econDocked(sim, id);
});

// Marte: órbita de 2 h a 400 km, el corredor del puerto gira 0,9 m/s a 1 km (guiado en el marco rotante). Mimas: 20 km
// sobre una luna de 107 m/s de velocidad orbital, con la marea de Saturno
for (const [id, body, name, back] of [['srv-sol-e', 'sol-e', 'Marte', 30_000], ['srv-mimas', 'mimas', 'Mimas', 5_000]] as const)
test(`Piloto IA · ir a la estación de servicio de ${name} desde ${back / 1e3} km detrás en la órbita: encuentro y acople`, () => {
  const sim = new Simulation(catalog, 41, 'selene');
  const sys = sim.u.sys('sol');
  const st = sys.stateOf(id, sim.t), pl = sys.stateOf(body, sim.t);
  const along = norm(sub(st.v, pl.v)), up = norm(sub(st.r, pl.r));
  sim.ship.docked = null; econTick(sim);
  sim.ship.radDeployed = true; sim.ship.reactorSet = 0.6;
  sim.ship.r = add(st.r, add(scale(along, -back), scale(up, -back / 30)));
  sim.ship.v = st.v;
  sim.ship.q = qLookAt(scale(up, -1), along);
  sim.navFix();
  sim.ship.instruments.lidar = true;
  sim.setTarget(id);
  engageAi(sim, 'goto');
  let docked = false;
  while (!docked && sim.t < 30 * 3600 && sim.ai.active) {
    sim.warpIdx = 3; sim.advance(0.1); docked = sim.tryDock();
    assert.ok(!sim.flags.crashed, 'la nave se estrelló');
  }
  const said = sim.log.filter(l => l.text.startsWith('Piloto IA')).map(l => l.text);
  assert.ok(docked, `no acopló: fase ${sim.ai.phase} · ${sim.ai.note}\n${said.join('\n')}`);
  assert.equal(sim.ship.docked, id);
  // como en los depósitos, el piloto IA pide el servicio al acoplar
  assert.ok(said.some(t => t.includes(`acoplados en Estación de servicio ${name}`)), said.join('\n'));
});

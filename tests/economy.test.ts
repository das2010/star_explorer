import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Simulation } from '../src/sim/simulation.ts';
import type { Catalog } from '../src/universe/universe.ts';
import { acceptContract, econTick, econDocked, econUndocked, econTugArrived, transmitData, transmitQuote, contractById, startInstall, acceptOffer, boardOffers, liquidation, defFor } from '../src/economy/economy.ts';
import { tugRequested, repairComponent, buyCoolant, droneParts } from '../src/economy/costs.ts';
import { defOf, golondrinaSpec, generateBoard, totalPay, isMultiple } from '../src/economy/contracts.ts';
import { sysIdForStar } from '../src/universe/procedural.ts';
import type { ContractSpec } from '../src/economy/contracts.ts';
import { credit, newLedger, schedule, settleDue, sumEntries } from '../src/economy/ledger.ts';
import { ECON, pricesAt } from '../src/economy/prices.ts';
import { upgradePrice } from '../src/economy/upgrades.ts';
import { stationService, toggleStationFeed, stationOps } from '../src/sim/stationOps.ts';
import { SHIP } from '../src/ship/config.ts';
import { fuelState, fsDv, inertia } from '../src/ship/ship.ts';
import { sub, add, len, v3 } from '../src/core/vec3.ts';
import { qIdentity } from '../src/core/quat.ts';
import { Rng } from '../src/core/rng.ts';
import { measure } from '../src/sensors/instruments.ts';
import { DAY, YEAR, LY, C } from '../src/core/units.ts';
import { addCatalogPriors } from '../src/sim/priors.ts';

const catalog = JSON.parse(readFileSync(new URL('../src/data/catalog.json', import.meta.url), 'utf8')) as Catalog;

/** El saldo es la suma de los asientos: ningún crédito aparece ni desaparece sin su comprobante. */
const books = (sim: Simulation) => assert.equal(sim.economy.ledger.balance, sumEntries(sim.economy.ledger), 'saldo = suma de los asientos');
const entries = (sim: Simulation, kind: string, ref?: string) => sim.economy.ledger.entries.filter(e => e.kind === kind && (ref === undefined || e.ref === ref));
/** Avance de la economía sola (la física no cambia): MT + dt y un tick. */
const tick = (sim: Simulation, dt = 61) => { sim.t += dt; econTick(sim); };
const G = () => ECON.golondrina;

/** Deja cumplidas en el modelo las condiciones de los hitos de datos de la expedición (estado armado a mano). */
function armGolondrina(sim: Simulation, opts: { petrel?: boolean } = {}) {
  sim.ship.docked = null; econTick(sim);
  sim.ship.systemId = 'gj784';
  const m = sim.kb.starMass.get('gj784')!;
  sim.kb.starMass.set('gj784', { v: m.v, s: m.v * 0.001 });
  const sys = sim.u.sys('gj784'), cz = sys.stateOf('cierzo', sim.t), st = sys.stateOf('gj784', sim.t);
  sim.kb.initOrbit('cierzo', { r: sub(cz.r, st.r), v: sub(cz.v, st.v) }, sim.t, 1e6, 0.5);
  sim.kb.tracks.get('cierzo')!.status = 'observado';
  const H = sim.science.hypotheses;
  H[0].status = 'descartada'; H[1].status = 'descartada'; H[2].status = 'fuertemente apoyada'; H[3].status = 'fuertemente apoyada';
  for (const [i, inst] of ['IR (eclipse)', 'Espectrómetro', 'Sonda de muestreo'].entries()) sim.science.evidence.push({ id: `e${i}`, t: sim.t, instrument: inst, text: '', effects: {}, value: 10 });
  if (opts.petrel) { sim.petrelRecovered = true; sim.ship.cargo += 1150; }
}
const dockHome = (sim: Simulation) => { sim.ship.systemId = 'hr7703'; sim.ship.docked = 'umbral'; econDocked(sim, 'umbral'); };

test('Libro: asientos enteros, saldo = suma, un cobro pendiente se acredita una sola vez al llegar su señal', () => {
  const l = newLedger();
  credit(l, 0, 1000.4, 'hito', 'a');
  schedule(l, { tArrive: 100, amount: 500, concept: 'p', contractId: 'x', kind: 'hito', tSent: 0 });
  assert.equal(l.balance, 1000);
  assert.equal(settleDue(l, 99).length, 0);
  assert.equal(settleDue(l, 1e9).length, 1, 'un salto enorme lo acredita');
  assert.equal(settleDue(l, 2e9).length, 0, 'y no otra vez');
  assert.equal(l.balance, 1500); assert.equal(l.balance, sumEntries(l));
  assert.equal(l.entries.at(-1)!.t, 100, 'asentado a la hora de llegada');
});

test('Partida nueva: saldo de apertura y la Expedición Golondrina aceptada con su anticipo; la cuenta de Umbral abierta', () => {
  const sim = new Simulation(null, 3);
  const c = contractById(sim.economy, 'golondrina')!;
  assert.equal(c.status, 'aceptado');
  assert.equal(entries(sim, 'anticipo', 'golondrina')[0].amount, G().advance);
  assert.equal(sim.economy.ledger.balance, ECON.openingBalance + G().advance);
  assert.equal(sim.economy.port?.station, 'umbral');
  books(sim);
});

test('Hitos: cada condición se cumple con el estado armado y no sin él; los datos viajan a bordo y se pagan una vez al entregarlos', () => {
  const sim = new Simulation(null, 4);
  const d = defOf(golondrinaSpec(sim, 0)), c = contractById(sim.economy, 'golondrina')!;
  for (const m of d.ms) assert.equal(m.cond(sim, c), false, `${m.id} no se cumple de entrada`);
  armGolondrina(sim, { petrel: true });
  for (const m of d.ms.filter(x => x.id !== 'regreso')) assert.equal(m.cond(sim, c), true, `${m.id} se cumple armado`);
  tick(sim);
  assert.deepEqual(Object.keys(c.aboard).sort(), ['ambar', 'cierzo', 'masa', 'petrel', 'transito']);
  assert.equal(entries(sim, 'hito', 'golondrina').length, 0, 'nada se cobra antes de entregar');
  assert.ok(c.aboard.cierzo.q > 0, 'prima por calidad registrada');
  // entrega en Umbral: regreso + datos + salvamento, una vez
  const bal0 = sim.economy.ledger.balance, cargo0 = sim.ship.cargo;
  dockHome(sim);
  assert.equal(c.status, 'cumplido');
  assert.equal(entries(sim, 'hito', 'golondrina').length, 5);
  assert.equal(entries(sim, 'salvamento', 'golondrina').length, 1);
  assert.equal(sim.ship.cargo, cargo0 - 1150, 'la Petrel se entrega');
  const paid = sim.economy.ledger.balance - bal0;
  const P = G().pays, base = P.transito + P.masa + P.cierzo + P.ambar + P.regreso + G().petrelValue * G().salvageFrac;
  assert.ok(paid >= base && paid <= base + (P.cierzo + P.ambar) * G().primeCap + 1, `cobrado ${paid}`);
  // ni otra revisión ni guardar y cargar lo pagan dos veces
  tick(sim); tick(sim);
  const b = Simulation.load(sim.save());
  b.t += 120; econTick(b); econDocked(b, 'umbral');
  assert.equal(entries(b, 'hito', 'golondrina').length, 5);
  assert.equal(b.economy.ledger.balance, sim.economy.ledger.balance);
  books(sim); books(b);
});

test('Transmisión desde GJ 784: el cobro queda pendiente d/c (≈ 3,22 años) y vale el factor de transmisión', () => {
  const sim = new Simulation(null, 6);
  armGolondrina(sim);
  tick(sim);
  const c = contractById(sim.economy, 'golondrina')!;
  const q = transmitQuote(sim, c);
  assert.equal(q.why, null);
  const yrs = q.delay / YEAR;
  assert.ok(Math.abs(yrs - 3.22) < 0.05, `demora ${yrs.toFixed(3)} años`);
  const expect = (['transito', 'masa', 'cierzo', 'ambar'] as const).reduce((a, id) => {
    const m = defFor(c).ms.find(x => x.id === id)!;
    return a + Math.round(m.pay * (1 + (m.prime ? c.aboard[id].q : 0)) * G().transmitFactor);
  }, 0);
  const bal0 = sim.economy.ledger.balance;
  assert.ok(transmitData(sim, 'golondrina'));
  const pend = sim.economy.ledger.pending.filter(p => p.contractId === 'golondrina');
  assert.equal(pend.length, 4);
  assert.equal(pend.reduce((a, p) => a + p.amount, 0), expect);
  assert.equal(sim.economy.ledger.balance, bal0, 'nada cobrado al transmitir');
  const tA = pend[0].tArrive;
  sim.t = tA - DAY; econTick(sim);
  assert.equal(entries(sim, 'hito', 'golondrina').length, 0, 'la señal todavía viaja');
  // salto grande, más allá de la llegada: una sola vez
  sim.t = tA + 30 * DAY; econTick(sim); econTick(sim);
  assert.equal(entries(sim, 'hito', 'golondrina').length, 4);
  assert.equal(entries(sim, 'hito', 'golondrina').reduce((a, e) => a + e.amount, 0), expect);
  assert.ok(entries(sim, 'multa', 'golondrina').length >= 1, 'llegó después del plazo: multa (con tope)');
  assert.ok(-entries(sim, 'multa', 'golondrina').reduce((a, e) => a + e.amount, 0) <= G().lateFee.cap);
  books(sim);
});

test('Cobro pendiente con un salto de tiempo real (acoplada, años): se acredita exactamente una vez', () => {
  const sim = new Simulation(null, 7);
  schedule(sim.economy.ledger, { tArrive: sim.t + 400 * DAY, amount: 12_345, concept: 'regalía de prueba', contractId: 'golondrina', kind: 'regalía', tSent: sim.t });
  assert.ok(sim.timeSkip(sim.t + 2 * YEAR, 'prueba'));
  econTick(sim);
  assert.equal(entries(sim, 'regalía').length, 1);
  assert.equal(entries(sim, 'regalía')[0].t, 400 * DAY);
  books(sim);
});

test('Compras: trasvasar N kg cobra N × precio de la estación; cortar a mitad cobra sólo lo transferido', () => {
  const sim = new Simulation(null, 8);
  const p = pricesAt('umbral').lh2;
  sim.ship.lh2 = 10_000;
  toggleStationFeed(sim, 'umbral', 'lh2');
  for (let k = 0; k < 50; k++) stationService(sim, 100);
  toggleStationFeed(sim, 'umbral', 'lh2');
  stationService(sim, 1);
  const kg1 = sim.ship.lh2 - 10_000;
  assert.ok(Math.abs(kg1 - 4000) < 1e-6, `${kg1} kg`);
  const e1 = entries(sim, 'compra');
  assert.equal(e1.length, 1);
  assert.equal(e1[0].amount, -Math.round(kg1 * p));
  // hasta llenar: el resto
  toggleStationFeed(sim, 'umbral', 'lh2');
  for (let k = 0; k < 400 && stationOps(sim, 'umbral').feedLH2; k++) stationService(sim, 100);
  assert.equal(sim.ship.lh2, SHIP.lh2Max);
  const e2 = entries(sim, 'compra');
  assert.equal(e2.length, 2);
  assert.equal(e2[1].amount, -Math.round((SHIP.lh2Max - 10_000 - kg1) * p));
  // al desacoplar, la tasa de puerto por los días acoplada (MT corrido a mano)
  sim.t += 2 * DAY; sim.ship.radDeployed = true; sim.undock();
  assert.equal(entries(sim, 'tasa')[0].amount, -Math.round(2 * pricesAt('umbral').portDay));
  books(sim);
});

test('Remolque: requestTug y stepTug facturan según la distancia y las horas; los datos a bordo se cobran igual', () => {
  const sim = new Simulation(null, 31);
  const home = sim.u.sys('hr7703'), cz = home.stateOf('ceniza', 0);
  sim.ship.docked = null; sim.ship.radDeployed = true; sim.ship.reactorSet = 0.6;
  sim.ship.r = add(cz.r, v3(0, 700_000e3, 0)); sim.ship.v = { ...cz.v };
  sim.ap.point = 'killrot';
  econTick(sim);
  const c = contractById(sim.economy, 'golondrina')!;
  c.met.transito = 0; c.aboard.transito = { t: 0, q: 0 };
  const d = len(sub(sim.ship.r, sim.portPos(sim.t, 'umbral'))), t0 = sim.t;
  sim.requestTug();
  for (let k = 0; k < 5000 && !sim.ship.docked; k++) { sim.warpIdx = 6; sim.advance(0.1); }
  assert.equal(sim.ship.docked, 'umbral');
  assert.ok(sim.flags.towed);
  const T = pricesAt('umbral').tow;
  const tug = entries(sim, 'remolque');
  assert.equal(tug.length, 1);
  const tDock = sim.economy.port!.t0, expect = Math.round(T.fixed + T.perHour * (tDock - t0) / 3600 + T.perKm * d / 1e3);
  assert.equal(tug[0].amount, -expect);
  assert.ok(entries(sim, 'hito', 'golondrina').some(e => e.concept.includes('Tránsito')), 'el tránsito se cobró al llegar remolcada');
  assert.ok(entries(sim, 'hito', 'golondrina').some(e => e.concept.includes('Regreso')), 'el regreso también: los datos llegaron');
  assert.equal(sim.economy.record.filter(r => r.outcome === 'remolque').length, 1, 'antecedente del remolque');
  books(sim);
});

test('Tablón: determinista por estación y período (dos partidas nuevas y después de cargar); 3 a 5 ofertas', () => {
  const a = new Simulation(catalog, 7703), b = new Simulation(catalog, 7703);
  for (const k of [0, 1, 5]) {
    const ga = generateBoard(a, 'umbral', k, 'golondrina'), gb = generateBoard(b, 'umbral', k, 'golondrina');
    assert.deepEqual(ga, gb);
    assert.ok(ga.length >= 3 && ga.length <= 5, `${ga.length} ofertas`);
  }
  const c = Simulation.load(a.save(), catalog);
  assert.deepEqual(generateBoard(c, 'umbral', 0, 'golondrina'), generateBoard(a, 'umbral', 0, 'golondrina'));
  assert.notDeepEqual(generateBoard(a, 'umbral', 0, 'golondrina').map(o => o.id + o.title), generateBoard(a, 'umbral', 1, 'golondrina').map(o => o.id + o.title), 'se renueva con el período');
});

test('Tablón: sin masa ni corredor para estrellas múltiples (el generador modela una sola estrella); siguen 3 a 5 ofertas', () => {
  const sim = new Simulation(catalog, 7703);
  const byName = new Map(catalog.stars.map(s => [sysIdForStar(s.id), s]));
  assert.ok(isMultiple(catalog.stars.find(s => /36 OPH/i.test(s.name))), '36 Ophiuchi (K2V+K1V+K5V) es múltiple');
  let survey = 0;
  for (const sid of ['umbral', 'selene', 'dep-tierra']) for (let k = 0; k < 24; k++) {
    const g = generateBoard(sim, sid, k, 'golondrina');
    if (sid === 'umbral') assert.ok(g.length >= 3 && g.length <= 5, `${sid} ${k}: ${g.length} ofertas`);
    for (const o of g) if (o.type === 'masa' || o.type === 'corredor') {
      survey++;
      assert.ok(!isMultiple(byName.get(o.system)), `${o.title}: estrella múltiple`);
    }
  }
  assert.ok(survey > 0, 'hay ofertas de masa y de corredor');
});

test('Radio estelar: hace falta apuntar la cámara a la estrella (σ < 1 %); la salida del pliegue sola no lo mide', () => {
  const sim = new Simulation(catalog, 7703);
  const sys = sim.u.sys('gj784'), star = sys.posOf('gj784', sim.t), rng = new Rng(11);
  const shoot = (dist: number) => {
    sim.ship.docked = null; sim.ship.systemId = 'gj784';
    sim.ship.r = add(star, v3(-dist, 0, 0)); sim.ship.q = qIdentity();   // la proa (+X) mira a la estrella
    return measure(sim.u, sim.ship, 'cam', 'gj784', 60, sim.t, rng);
  };
  const r0 = sim.kb.tracks.get('gj784')!.radius!;
  assert.ok(r0.s / r0.v >= 0.05, 'el catálogo da el radio con 10 %');
  const m = shoot(1.5e12);   // a 10 UA el disco de la enana roja mide ≈ 0,55 mrad: la resolución es 1,2 µrad
  assert.ok(m.ok && m.angDiam, `medición: ${m.reason ?? 'ok'}`);
  sim.ingest(m, true);
  const r1 = sim.kb.tracks.get('gj784')!.radius!;
  assert.ok(r1.s / r1.v < 0.01, `radio medido ±${(100 * r1.s / r1.v).toFixed(2)} %`);
  assert.ok(Math.abs(r1.v / sys.star.radius - 1) < 0.03, 'cerca del radio verdadero');
});

test('Regalías: se programan una sola vez por contrato, aunque se entreguen varios hitos de datos', () => {
  const sim = new Simulation(catalog, 7703);
  const co = sampleOffers(sim).find(o => o.type === 'corredor')!;
  const R = co.p.royalty!;
  // un corredor con dos hitos de datos, entregados en el puerto en dos acoples distintos
  const two: ContractSpec = { ...co, id: 'corredor-doble', offeredAt: undefined, station: 'umbral',
    milestones: [{ ...co.milestones[0], id: 'a', pay: 1000 }, { ...co.milestones[0], id: 'b', pay: 1000 }] };
  const c = acceptContract(sim, two, false);
  c.met.a = c.met.b = sim.t; c.aboard.a = { t: sim.t, q: 0 };
  econDocked(sim, 'umbral');
  c.aboard.b = { t: sim.t, q: 0 };
  sim.ship.docked = null; econTick(sim); sim.ship.docked = 'umbral'; econDocked(sim, 'umbral');
  assert.ok(c.delivered.a && c.delivered.b, 'los dos hitos entregados');
  const roy = sim.economy.ledger.pending.filter(p => p.contractId === two.id && p.kind === 'regalía');
  assert.equal(roy.length, R.count, `${roy.length} regalías programadas, tope ${R.count}`);
  // también con la transmisión: la primera entrega las programa; la segunda no agrega
  const s2 = new Simulation(catalog, 7703), c2 = acceptContract(s2, { ...two, id: 'corredor-tx' }, false);
  s2.ship.docked = null; econTick(s2);
  c2.met.a = s2.t; c2.aboard.a = { t: s2.t, q: 0 };
  assert.ok(transmitData(s2, 'corredor-tx'));
  c2.met.b = s2.t; c2.aboard.b = { t: s2.t, q: 0 };
  assert.ok(transmitData(s2, 'corredor-tx'));
  assert.equal(s2.economy.ledger.pending.filter(p => p.contractId === 'corredor-tx' && p.kind === 'regalía').length, R.count);
  books(sim); books(s2);
});

/** Ofertas de varios períodos y estaciones, para encontrar cada tipo. */
function sampleOffers(sim: Simulation): ContractSpec[] {
  const out: ContractSpec[] = [];
  for (const sid of ['umbral', 'selene', 'dep-tierra']) for (let k = 0; k < 24; k++) out.push(...generateBoard(sim, sid, k, sim.ship.model ?? 'golondrina'));
  return out;
}

test('Contratos generados: efemerides, masa, corredor y transporte, cada uno verificable con el estado de la simulación', () => {
  const sim = new Simulation(catalog, 7703);
  const all = sampleOffers(sim);
  for (const ty of ['efemerides', 'masa', 'corredor', 'transporte']) assert.ok(all.some(o => o.type === ty), `hay ofertas de ${ty}`);
  const fake = (spec: ContractSpec) => ({ spec, status: 'aceptado' as const, tAccept: 0, met: {}, aboard: {}, delivered: {}, insured: false, lateCharged: 0 });
  // masa y radio: la σ del modelo de la estrella decide. La masa sola (la que mide cualquier salida del pliegue, también
  // la de una escala de paso) no alcanza: hace falta el radio medido con la cámara
  const ms = all.find(o => o.type === 'masa')!, mDef = defOf(ms), sidM = ms.system;
  assert.equal(ms.p.radiusFrac, 0.01, 'pide el radio');
  sim.u.ensureCatalogSystem(sidM === 'gj784' ? 'hd-191849' : sidM);
  addCatalogPriors(sim.kb, sim.u, sidM, 0, 'hr7703');
  sim.kb.starMass.set(sidM, { v: 1e30, s: 1e29 });
  assert.equal(mDef.ms[0].cond(sim, fake(ms)), false);
  sim.kb.starMass.set(sidM, { v: 1e30, s: 1e27 });
  assert.equal(mDef.ms[0].cond(sim, fake(ms)), false, 'con la masa sola, el radio del catálogo (10–15 %) no alcanza');
  const rad = sim.kb.tracks.get(sidM)!.radius!;
  assert.ok(rad.s / rad.v > 0.05, `radio del catálogo ±${(100 * rad.s / rad.v).toFixed(0)} %`);
  sim.kb.tracks.get(sidM)!.radius = { v: rad.v, s: rad.v * 1e-4 };   // diámetro aparente con la cámara
  assert.equal(mDef.ms[0].cond(sim, fake(ms)), true);
  // un contrato de masa guardado antes de pedir el radio se sigue cumpliendo con la masa sola
  const { radiusFrac: _r, ...pOld } = ms.p, old = defOf({ ...ms, p: pOld });
  sim.kb.tracks.get(sidM)!.radius = rad;
  assert.equal(old.ms[0].cond(sim, fake(ms)), true);
  // efemérides de un cuerpo con nombre o de N planetas
  const ef = all.find(o => o.type === 'efemerides')!, eDef = defOf(ef);
  assert.equal(eDef.ms[0].cond(sim, fake(ef)), false);
  const sidE = ef.system;
  sim.u.ensureCatalogSystem(sidE === 'gj784' ? 'hd-191849' : sidE === 'hr7703' ? 'hd-191408' : sidE);
  const sysE = sim.u.sys(sidE), planets = sysE.def.bodies.filter(b => b.kind === 'planet');
  const want = ef.p.body ? [sysE.byId.get(ef.p.body)!] : planets.slice(0, ef.p.n ?? 1);
  addCatalogPriors(sim.kb, sim.u, sidE, 0, 'hr7703');   // lo que el viaje agrega al elegir la estrella
  for (const b of want) {
    if (!sim.kb.tracks.has(b.id)) sim.kb.addTrack({ id: b.id, name: b.name, kind: b.kind, parent: b.parent, systemId: sidE });
    const s = sysE.stateOf(b.id, 0), p = sysE.stateOf(b.parent!, 0);
    sim.kb.initOrbit(b.id, { r: sub(s.r, p.r), v: sub(s.v, p.v) }, 0, 1e3, 1e-3);
    sim.kb.tracks.get(b.id)!.status = 'observado';
  }
  assert.equal(eDef.ms[0].cond(sim, fake(ef)), true, `efemérides de ${ef.title}`);
  // corredor: masa ≤ 0,3 % y todos los planetas conocidos dentro del umbral
  const co = all.find(o => o.type === 'corredor')!, cDef = defOf(co);
  assert.equal(cDef.ms[0].cond(sim, fake(co)), false);
  assert.ok(co.p.royalty && co.p.royalty.count > 0, 'regalía con tope');
  // transporte: aceptado acoplada en el origen, la carga sube; se paga al entregarla en el destino
  const tr = all.find(o => o.type === 'transporte' && o.offeredAt === 'umbral') ?? all.find(o => o.type === 'transporte')!;
  const s2 = new Simulation(catalog, 7703, tr.offeredAt!);
  credit(s2.economy.ledger, s2.t, 500_000, 'hito', 'antecedente de prueba');
  s2.economy.record.push({ t: 0, contractId: 'x', title: 'x', type: 'masa', outcome: 'cumplido', onTime: true }, { t: 0, contractId: 'y', title: 'y', type: 'masa', outcome: 'cumplido', onTime: true });
  s2.t = tr.period! * ECON.board.periodDays * DAY + 1;
  const offer = boardOffers(s2, tr.offeredAt!).find(o => o.id === tr.id)!;
  assert.ok(offer, 'la oferta está en el tablón');
  const cargo0 = s2.ship.cargo;
  assert.ok(acceptOffer(s2, tr.id, false));
  assert.equal(s2.ship.cargo, cargo0 + tr.p.kg!);
  s2.ship.docked = null; econTick(s2);
  s2.ship.docked = tr.p.dest!; econDocked(s2, tr.p.dest!);
  const c2 = contractById(s2.economy, tr.id)!;
  assert.equal(c2.status, 'cumplido');
  assert.equal(s2.ship.cargo, cargo0);
  assert.equal(entries(s2, 'hito', tr.id)[0].amount, tr.milestones[0].pay);
  books(s2);
});

test('Migración: una partida v 2 carga con la economía inicial y los hitos de mission.done acreditados una sola vez', () => {
  const a = new Simulation(null, 5);
  a.ship.docked = null; a.ship.systemId = 'gj784';
  a.mission.done.transit = 3600; a.mission.done.model = 7200; a.mission.idx = 5;
  const d = JSON.parse(a.save());
  delete d.economy; d.v = 2;
  const b = Simulation.load(JSON.stringify(d));
  const count = (s: Simulation) => ({ ap: entries(s, 'apertura').length, an: entries(s, 'anticipo').length, h: entries(s, 'hito', 'golondrina').length });
  assert.deepEqual(count(b), { ap: 1, an: 1, h: 3 }, 'tránsito, masa y Cierzo');
  tick(b); tick(b);
  const c = Simulation.load(b.save());
  tick(c);
  assert.deepEqual(count(c), { ap: 1, an: 1, h: 3 });
  assert.equal(c.economy.ledger.balance, ECON.openingBalance + G().advance + G().pays.transito + G().pays.masa + G().pays.cierzo);
  books(c);
});

test('Mejoras: el tanque ampliado cambia lh2Max, la masa seca, la inercia y el Δv; retiene la nave y persiste al cargar', () => {
  const sim = new Simulation(null, 3);
  credit(sim.economy.ledger, sim.t, 300_000, 'hito', 'saldo de prueba');
  const lh0 = SHIP.lh2Max, dry0 = SHIP.dryMass, I0 = inertia(sim.ship), dv0 = fsDv(fuelState(sim.ship));
  assert.ok(startInstall(sim, 'tanque'));
  assert.equal(entries(sim, 'mejora')[0].amount, -upgradePrice('tanque'));
  sim.ship.radDeployed = true; sim.undock();
  assert.equal(sim.ship.docked, 'umbral', 'la instalación retiene la nave');
  assert.ok(sim.timeSkip(sim.economy.install!.tEnd + 600, 'el fin de la instalación'));
  assert.equal(sim.economy.install, null);
  assert.equal(SHIP.lh2Max, lh0 + 6000);
  assert.equal(SHIP.dryMass, dry0 + 900);
  const dvSame = fsDv(fuelState(sim.ship));
  assert.ok(dvSame < dv0, `con la misma carga, menos Δv (${dvSame.toFixed(0)} < ${dv0.toFixed(0)})`);
  sim.ship.lh2 = SHIP.lh2Max;
  const dvFull = fsDv(fuelState(sim.ship)), I1 = inertia(sim.ship);
  assert.ok(dvFull > dv0 + 300, `lleno, más Δv (${dvFull.toFixed(0)} > ${dv0.toFixed(0)})`);
  assert.ok(I1.y > I0.y && I1.x > I0.x, 'la inercia crece');
  const b = Simulation.load(sim.save());
  assert.equal(SHIP.lh2Max, lh0 + 6000);
  assert.deepEqual(inertia(b.ship), I1);
  assert.equal(fsDv(fuelState(b.ship)), dvFull);
  new Simulation(null, 3);
  assert.equal(SHIP.lh2Max, lh0, 'una partida nueva vuelve a la nave de serie');
  books(sim);
});

test('Reparaciones, repuestos del dron y licencia médica: se cobran al pedirlos; con dosis alta no se aceptan contratos', () => {
  const sim = new Simulation(catalog, 7703);
  sim.ship.docked = null; econTick(sim);
  sim.ship.components.rad_p1.status = 'degradado'; sim.ship.components.rad_p1.health = 0.7;
  droneParts(sim, 'rad_p1');
  sim.ship.coolantReserve = 0.3; sim.ship.dose = 0.31;
  sim.ship.docked = 'umbral'; econDocked(sim, 'umbral');
  assert.equal(entries(sim, 'reparación').length, 1, 'repuestos del dron repuestos al llegar');
  assert.ok(repairComponent(sim, 'rad_p1'));
  assert.equal(sim.ship.components.rad_p1.status, 'ok');
  assert.ok(buyCoolant(sim));
  assert.ok(sim.economy.medical && sim.economy.medical.until > sim.t, 'licencia médica');
  const off = boardOffers(sim, 'umbral')[0];
  if (off) assert.equal(acceptOffer(sim, off.id, false), false);
  books(sim);
});

test('Albatros: el viaje a Neptuno y vuelta es un contrato de transporte, con sus entregas en cada depósito', () => {
  const sim = new Simulation(catalog, 7703, 'dep-tierra', 'albatros');
  const c = contractById(sim.economy, 'albatros')!;
  assert.ok(c && c.status === 'aceptado');
  sim.ship.docked = null; econTick(sim);
  sim.flags['alb:neptuno'] = sim.t; sim.ship.docked = 'dep-neptuno'; econDocked(sim, 'dep-neptuno');
  assert.equal(entries(sim, 'hito', 'albatros').length, 1);
  sim.ship.docked = null; econTick(sim);
  sim.flags['alb:vuelta'] = sim.t; sim.ship.docked = 'dep-tierra'; econDocked(sim, 'dep-tierra');
  assert.equal(c.status, 'cumplido');
  books(sim);
});

/**
 * Recorrido de referencia de la Expedición Golondrina (docs/DESIGN.md §9.1) con estados sintéticos: consumos del
 * recorrido verificado (≈ 26 t de LH₂ con el encuentro de regreso, ≈ 300 kg de hidracina, ≈ 40 días), un radiador
 * perforado y parchado por el dron, y la reposición completa en Umbral al volver.
 */
function referenceRun(towed: boolean) {
  const sim = new Simulation(null, 77);
  sim.ship.radDeployed = true; sim.undock(); econTick(sim);
  armGolondrina(sim, { petrel: true });
  tick(sim);
  sim.t = 38 * DAY;
  sim.ship.lh2 = SHIP.lh2Max - (towed ? 19_000 : 26_000);   // sin el encuentro con Umbral (≈ 7 t) si lo remolcan
  sim.ship.n2h4 = SHIP.hydrazineMax - (towed ? 120 : 300);
  sim.ship.supplies -= 40;
  sim.ship.components.rad_p1.status = 'degradado'; sim.ship.components.rad_p1.health = 0.7;
  droneParts(sim, 'rad_p1');
  sim.ship.coolantReserve = 0.5;
  sim.ship.systemId = 'hr7703';
  if (towed) {
    tugRequested(sim, 700_000e3, 'umbral');
    sim.t += 9.2 * 3600; sim.flags.towed = true;
    sim.ship.docked = 'umbral'; econTugArrived(sim, 'umbral');
  } else { sim.t += 2 * DAY; dockHome(sim); }
  // reposición: LH₂ e hidracina hasta llenar, reparación, refrigerante, dos días de puerto
  toggleStationFeed(sim, 'umbral', 'lh2'); toggleStationFeed(sim, 'umbral', 'n2h4');
  for (let k = 0; k < 2000 && (stationOps(sim, 'umbral').feedLH2 || stationOps(sim, 'umbral').feedN2H4); k++) { stationService(sim, 120); sim.t += 120; }
  repairComponent(sim, 'rad_p1'); buyCoolant(sim);
  sim.t += 2 * DAY; econUndocked(sim);
  books(sim);
  return { sim, net: sim.economy.ledger.balance - ECON.openingBalance };
}

test('Calibración: expedición limpia con ganancia (alcanza para una mejora intermedia); remolcada, claramente menos sin ruina', () => {
  const clean = referenceRun(false), towed = referenceRun(true);
  const mid = Math.min(upgradePrice('radiadores'), upgradePrice('ir'));
  if (process.env.VERBOSE) console.log(`neto limpio ${clean.net}, remolcada ${towed.net}`, liquidation(clean.sim, 'golondrina'));
  assert.ok(clean.net > 0, `ganancia neta ${clean.net}`);
  assert.ok(clean.net >= upgradePrice('radiadores'), `alcanza para una mejora intermedia (${mid}): ${clean.net}`);
  assert.ok(towed.net < 0.85 * clean.net, `remolcada gana claramente menos: ${towed.net} contra ${clean.net}`);
  assert.ok(towed.net > 0.3 * clean.net, `pero no es ruinosa: ${towed.net}`);
  // llenar los 30 t de LH₂ en Umbral: una parte significativa del pago del contrato
  const pay = totalPay(golondrinaSpec(clean.sim, 0));
  const frac = SHIP.lh2Max * pricesAt('umbral').lh2 / pay;
  assert.ok(frac >= 0.15 && frac <= 0.35, `llenar el tanque = ${(frac * 100).toFixed(1)} % del contrato`);
});

test('Calibración: transmitir los datos de GJ 784 paga mucho menos y años más tarde que traerlos', () => {
  const s = new Simulation(null, 12);
  armGolondrina(s); tick(s);
  const c = contractById(s.economy, 'golondrina')!;
  const port = (['transito', 'masa', 'cierzo', 'ambar'] as const).reduce((a, id) => { const m = defFor(c).ms.find(x => x.id === id)!; return a + m.pay * (1 + (m.prime ? c.aboard[id].q : 0)); }, 0);
  const q = transmitQuote(s, c);
  assert.ok(q.amount < 0.5 * port, `transmitido ${q.amount} contra ${Math.round(port)} en el puerto`);
  assert.ok(q.delay > 3 * YEAR, `llega ${(q.delay / YEAR).toFixed(2)} años después`);
  assert.ok(Math.abs(q.delay - 3.22 * LY / C) / (3.22 * LY / C) < 0.02);
});

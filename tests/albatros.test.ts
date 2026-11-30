// La Albatros (nave de larga distancia con tanques desmontables), los depósitos de los puntos de Lagrange y el viaje a
// Neptuno. El viaje entero (≈ 9 años de ida y ≈ 10 de vuelta, con saltos de tiempo) tarda minutos: corre sólo con
// STAR_LONG=1 (npm test lo salta).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Simulation } from '../src/sim/simulation.ts';
import { engageAi } from '../src/sim/aipilot.ts';
import { skipTarget } from '../src/sim/timeskip.ts';
import { dvAvailable } from '../src/sim/orbiter.ts';
import { startDepotSwap, setStationOp, stationOps } from '../src/sim/stationOps.ts';
import { shipMass, lh2Total, fuelState, fsBurn, fsDv, fsLH2, inertia } from '../src/ship/ship.ts';
import { SHIP, WARP } from '../src/ship/config.ts';
import { qLookAt } from '../src/core/quat.ts';
import { vEffPowered, formationBlockers } from '../src/ship/warp.ts';
import { startTankRelease, emptyCount, releasable, pairIdx } from '../src/sim/tankRelease.ts';
import { depotSwapStep } from '../src/sim/stationOps.ts';
import { STATIONS } from '../src/universe/stations.ts';
import { add, sub, len, scale, norm, cross, v3 } from '../src/core/vec3.ts';
import type { Catalog } from '../src/universe/universe.ts';

const catalog = JSON.parse(readFileSync(new URL('../src/data/catalog.json', import.meta.url), 'utf8')) as Catalog;
const DAY = 86400;

test('Albatros: ≈ 900 t cargada, ≈ 17 km/s por etapas con doce tanques desmontables; la Golondrina sigue en ≈ 4 km/s', () => {
  const a = new Simulation(catalog, 41, 'selene', 'albatros');
  assert.equal(a.ship.model, 'albatros');
  assert.equal(a.ship.tanks?.length, 12);
  const m = shipMass(a.ship) / 1e3, dv = dvAvailable(a) / 1e3;
  assert.ok(m > 880 && m < 920, `${m.toFixed(0)} t`);
  assert.ok(dv > 16.5 && dv < 17.5, `${dv.toFixed(2)} km/s`);
  // por etapas rinde más que el mismo LH₂ en un solo tanque (los vacíos se sueltan)
  const f = fuelState(a.ship), single = { base: f.base + f.tanks.length * SHIP.dropTank.dry, core: fsLH2(f), tanks: [] };
  assert.ok(fsDv(f, 0) > fsDv(single, 0) + 500, 'las etapas suman');
  // un encendido de la mitad del Δv deja la otra mitad
  const half = fsBurn(f, fsDv(f) / 2, SHIP.reserveFrac * f.core)!;
  assert.ok(half && Math.abs(fsDv(half, 0) - (fsDv(f, 0) - fsDv(f) / 2)) < 50);
  const g = new Simulation(catalog, 41, 'selene');
  assert.equal(g.ship.model, 'golondrina');
  assert.ok(Math.abs(dvAvailable(g) / 1e3 - 4.1) < 0.1);
  assert.equal(SHIP.warp, true);
});

test('Albatros: la inercia sale de la geometría; los desmontables, a 10,5 m del eje, dominan el rolido', () => {
  const sim = new Simulation(catalog, 41, 'selene', 'albatros');
  const full = inertia(sim.ship);
  // suma de Steiner desde la geometría del modelo exterior (render/albatros.ts), no un intervalo arbitrario:
  //  · núcleo sin anillo: 1,9·10⁶ de rolido y 6,5·10⁷ transversal;
  //  · anillo de pliegue: aro de 15 t de 12 m de radio a 16 m del centro de masa → m·r², m·(r²/2 + d²);
  //  · cada desmontable lleno (46 t + 5,52 t): cilindro de 2,57 m × 32 m, centro a 10,5 m del eje y 1 m adelante
  //    → m·(R² + a²/2) de rolido; promediado sobre la cuna, m·(L²/12 + a²/4 + R²/2 + x²) transversal;
  //  · LH₂ del tanque central lleno: 1,8·10⁶ y 1,3·10⁷.
  const ring = { x: 15e3 * 12 ** 2, y: 15e3 * (12 ** 2 / 2 + 16 ** 2) };
  const mt = SHIP.dropTank.lh2 + SHIP.dropTank.dry, tank = { x: mt * (10.5 ** 2 + 2.57 ** 2 / 2), y: mt * (32 ** 2 / 12 + 2.57 ** 2 / 4 + 10.5 ** 2 / 2 + 1 ** 2) };
  const geo = { x: 1.9e6 + ring.x + 1.8e6 + 12 * tank.x, y: 6.5e7 + ring.y + 1.3e7 + 12 * tank.y };
  assert.ok(Math.abs(full.x / geo.x - 1) < 0.01, `rolido cargada ${full.x.toExponential(3)} contra ${geo.x.toExponential(3)}`);
  assert.ok(Math.abs(full.y / geo.y - 1) < 0.01 && Math.abs(full.z / geo.y - 1) < 0.01, `cabeceo cargada ${full.y.toExponential(3)} contra ${geo.y.toExponential(3)}`);
  // el anillo de pliegue suma ≈ 5·10⁶ transversal (sobre todo por estar 16 m detrás del centro de masa)
  assert.ok(Math.abs(ring.y / 4.92e6 - 1) < 1e-3);
  sim.ship.tanks = [46000, 46000];   // quedan dos (un par opuesto)
  const two = inertia(sim.ship);
  sim.ship.tanks = [];
  const none = inertia(sim.ship);
  assert.ok(none.x < 8e6 && two.x > none.x + 8e6, `rolido sin tanques ${none.x.toExponential(2)}, con dos ${two.x.toExponential(2)}`);
});

test('Albatros: un encendido vacía los tanques de afuera para adentro; quedan acoplados hasta soltarlos a mano, de a pares', () => {
  const sim = new Simulation(catalog, 41, 'selene', 'albatros');
  sim.settings.aiReleaseTanks = false;
  sim.startInOrbit('sol-d');
  const e = sim.u.sys('sol').stateOf('sol-d', sim.t);
  sim.ap.burn = { active: true, dvRemaining: scale(norm(sub(sim.ship.v, e.v)), 2500), tStart: sim.t + 300, label: 'prueba' };
  let t0 = sim.t;
  // con el motor encendido no se puede soltar ni armar
  while (sim.t - t0 < 3600) { sim.warpIdx = 3; sim.advance(0.1); if (sim.lastAct?.thrustMain) assert.ok(startTankRelease(sim), 'con el motor encendido no se suelta'); }
  const empty = emptyCount(sim.ship);
  assert.ok(empty >= 2, `${empty} vacíos`);
  assert.equal(sim.ship.tanks?.length, 12, 'no se sueltan solos');
  assert.equal(sim.ship.lh2, SHIP.lh2Max, 'el tanque central, intacto');
  assert.equal(SHIP.warp, true, 'con motor de pliegue');
  // a mano: la secuencia dura ≈ 45 s y suelta los pares completos (un vacío suelto espera a su par)
  const n = releasable(sim), m0 = shipMass(sim.ship);
  assert.equal(startTankRelease(sim), null);
  assert.ok(sim.ship.tankRelease, 'secuencia en curso');
  assert.match(sim.skipBlocker(sim.t + 86400) ?? '', /soltando tanques/);
  t0 = sim.t;
  while (sim.t - t0 < 60) { sim.warpIdx = 0; sim.advance(0.5); }
  assert.equal(sim.ship.tankRelease, null);
  assert.equal(sim.ship.tanks?.length, 12 - n);
  assert.ok(n % 2 === 0 && n >= 2, `${n} soltados`);
  assert.ok(Math.abs(m0 - shipMass(sim.ship) - n * SHIP.dropTank.dry) < 1, 'se va la estructura de los vacíos');
  for (const txt of [/cierro sus válvulas/, /Acoples de las líneas/, /Cierres de las bandas/, /Separación: los resortes/]) assert.ok(sim.log.some(l => txt.test(l.text)), String(txt));
  assert.equal(sim.ship.jettisoned?.length, n, 'se dibujan alejándose');
  // los soltados son cuerpos libres: si la nave enciende, acelera y ellos quedan atrás (≈ ½·a·t², contra el empuje)
  const e2 = sim.u.sys('sol').stateOf('sol-d', sim.t), dir = norm(sub(sim.ship.v, e2.v));
  sim.ship.q = qLookAt(dir, v3(0, 0, 1)); sim.ship.w = v3();   // ya apuntada: enciende enseguida
  sim.ap.burn = { active: true, dvRemaining: scale(dir, 60), tStart: sim.t + 1, label: 'prueba 2' };
  t0 = sim.t;
  while (sim.t - t0 < 300 && sim.ap.burn?.active) { sim.warpIdx = 0; sim.advance(0.5); }
  const j = sim.ship.jettisoned![0], back = -(j.dp.x * dir.x + j.dp.y * dir.y + j.dp.z * dir.z);
  assert.ok(back > 5, `quedaron ${back.toFixed(1)} m atrás`);
  assert.ok(sim.ship.jettisoned!.length === n || sim.t - j.t >= 900, 'siguen a la vista');
});

test('Albatros: el piloto IA suelta los pares vacíos lejos de los encendidos (si los ajustes lo permiten)', () => {
  const sim = new Simulation(catalog, 41, 'selene', 'albatros');
  sim.startInOrbit('sol-d');
  sim.ship.tanks = [46000, 46000, 30000, 0, 0, 0];
  sim.ai.active = true; sim.settings.aiReleaseTanks = false;
  sim.advance(0.1);
  assert.equal(sim.ship.tankRelease ?? null, null, 'sin permiso no suelta');
  sim.settings.aiReleaseTanks = true;
  sim.advance(0.1);
  assert.equal(sim.ship.tankRelease?.slots.length, 2, 'suelta el par completo; el tercer vacío espera a su par');
  assert.deepEqual(sim.ship.tankRelease?.slots, [4, 5]);
  sim.ai.active = false;
});

test('Albatros: el piloto puede soltar un par con LH₂ (se pierde); los demás tanques no cambian de puesto y el depósito llena los huecos', () => {
  const sim = new Simulation(catalog, 41, 'selene', 'albatros');
  sim.settings.aiReleaseTanks = false;
  sim.startInOrbit('sol-d');
  const lh0 = lh2Total(sim.ship);
  sim.tankSel = 2;                                       // par 3: puestos 4 y 5, llenos
  assert.match(startTankRelease(sim) ?? 'ok', /ok/);
  assert.equal(sim.ship.tankRelease?.lh2, 2 * SHIP.dropTank.lh2);
  assert.ok(sim.log.some(l => /el par 3 \(2 tanques con 92,0 t de LH₂, que se pierden\)/.test(l.text)), sim.log.slice(-2).map(l => l.text).join(' | '));
  const t0 = sim.t;
  while (sim.t - t0 < 60) { sim.warpIdx = 0; sim.advance(0.5); }
  assert.equal(sim.ship.tanks?.length, 10);
  assert.deepEqual(sim.ship.tankSlots, [0, 1, 2, 3, 6, 7, 8, 9, 10, 11], 'los demás siguen en su puesto');
  assert.ok(Math.abs(lh0 - lh2Total(sim.ship) - 2 * SHIP.dropTank.lh2) < 1, 'el LH₂ del par se fue con él');
  assert.equal(pairIdx(sim.ship, 2).length, 0);
  // en un depósito, el brazo acopla los nuevos en los puestos libres (y completa el par)
  const d = new Simulation(catalog, 41, 'dep-tierra', 'albatros');
  d.ship.tanks = [46000, 46000, 46000, 46000]; d.ship.tankSlots = [0, 1, 6, 7];
  depotSwapStep(d, 'dep-tierra'); depotSwapStep(d, 'dep-tierra');
  assert.equal(d.ship.tanks?.length, 6);
  assert.deepEqual([...(d.ship.tankSlots ?? [])].sort((a, b) => a - b), [0, 1, 2, 3, 6, 7]);
});

test('Albatros con pliegue: burbuja 12 veces la de la Golondrina (R12) y ≈ 200 c sin vaciar el acumulador', () => {
  const a = new Simulation(catalog, 41, 'umbral', 'albatros');
  assert.equal(a.ship.systemId, 'hr7703', 'parte de Umbral');
  assert.equal(WARP.formationEnergy, 48e9);
  assert.equal(WARP.pRef, 3e6);
  assert.equal(WARP.phiTolerance, 2e4, 'la nivelación no escala con el volumen (escala sola con la masa)');
  const v = vEffPowered();
  assert.ok(v > 190 && v < 230, `${v.toFixed(0)} c`);
  assert.ok(a.ship.accumulator > 2 * WARP.formationEnergy, 'arranca con energía para formar y abortar');
  assert.ok(!formationBlockers(a.u, a.ship, null, a.t, { mainOn: false }).some(b => /no tiene motor de pliegue/.test(b)));
  assert.notEqual(a.mission.free, 'Umbral', 'desde Umbral hace la expedición');
  const g = new Simulation(catalog, 41, 'umbral');
  assert.equal(WARP.formationEnergy, 4e9, 'la Golondrina vuelve a sus números');
  void g;
});

test('Sin suministros la tripulación aguanta 60 días; el salto no deja pasar más', () => {
  const sim = new Simulation(catalog, 41, 'selene', 'albatros');
  sim.startInOrbit('sol-d');
  sim.ship.supplies = 2;
  assert.match(sim.skipBlocker(sim.t + 120 * DAY) ?? '', /no sobreviviría/);
  const t0 = sim.t;
  let warned = false;
  while (sim.t - t0 < 70 * DAY && !sim.flags.crashed) { sim.warpIdx = 8; sim.advance(0.1); warned ||= sim.log.slice(-20).some(l => /Suministros agotados/.test(l.text)); }
  assert.equal(sim.flags.crewLost, true);
  assert.ok(warned, 'avisa al agotarse');
  assert.ok(sim.log.some(l => /no sobrevivió: \d+ días sin suministros/.test(l.text)));
});

test('Depósitos: en el L1 de cada par planeta–luna, con baliza (el modelo los predice) y sin sala de mando', () => {
  const sim = new Simulation(catalog, 41, 'selene', 'albatros'), sys = sim.u.sys('sol');
  const exp: Record<string, [number, number]> = { 'dep-tierra': [55e6, 65e6], 'dep-neptuno': [13e6, 16e6], 'dep-saturno': [45e6, 55e6], 'dep-marte': [0.9e9, 1.2e9] };
  for (const [id, [lo, hi]] of Object.entries(exp)) {
    const b = sys.byId.get(id)!, st = sys.stateOf(id, sim.t), s2 = sys.stateOf(b.lagrange!.secondary, sim.t);
    const d = len(sub(st.r, s2.r));
    assert.ok(d > lo && d < hi, `${id}: ${(d / 1e3).toFixed(0)} km del secundario`);
    const p = sim.kb.predict(id, sim.t)!;
    assert.ok(len(sub(p.r, st.r)) < 5e3, `${id}: el modelo lo predice`);
    assert.equal(STATIONS[id].crewed, false);
  }
});

test('Depósito: el brazo robótico cambia los tanques, se carga el central y los suministros', () => {
  const sim = new Simulation(catalog, 41, 'dep-tierra', 'albatros');
  assert.equal(sim.ship.docked, 'dep-tierra');
  sim.ship.tanks = [46000, 12000, 3000]; sim.ship.lh2 = 50_000; sim.ship.supplies = 100;
  const t0Tanks = stationOps(sim, 'dep-tierra').tanks;
  startDepotSwap(sim, 'dep-tierra'); setStationOp(sim, 'dep-tierra', 'feedLH2', true);
  const t0 = sim.t;
  while (sim.t - t0 < 3 * DAY) { sim.warpIdx = 7; sim.advance(0.1); }
  assert.equal(sim.ship.tanks?.length, 12);
  assert.ok(sim.ship.tanks!.every(t => t >= 0.98 * SHIP.dropTank.lh2));
  assert.equal(Math.round(sim.ship.lh2), SHIP.lh2Max);
  assert.equal(Math.round(sim.ship.supplies), SHIP.life.supplyDays);
  assert.equal(stationOps(sim, 'dep-tierra').tanks, t0Tanks - 11, 'nueve nuevos y dos cambiados');
  assert.ok(lh2Total(sim.ship) > 600_000);
});

test('Encuentro con un depósito desde 40 km: saltos por disparo numérico (la luna incluida) y acople', () => {
  for (const dep of ['dep-tierra', 'dep-neptuno']) {
    const sim = new Simulation(catalog, 41, dep, 'albatros');
    sim.settings.aiUndock = true;
    sim.ship.radDeployed = true; sim.undock();
    const st = sim.u.sys('sol').stateOf(dep, sim.t), side = norm(cross(sim.portAxis(sim.t, dep), v3(0, 0, 1)));
    sim.ship.r = add(st.r, scale(side, 40e3)); sim.ship.v = { ...st.v };
    sim.kb.ship.err = v3(); sim.kb.ship.errV = v3();
    sim.setTarget(dep); engageAi(sim, 'goto');
    const t0 = sim.t;
    while (sim.t - t0 < 12 * 3600 && !sim.ship.docked) { sim.warpIdx = sim.ai.phase === 'aproximacion' ? 3 : 6; sim.advance(0.1); sim.tryDock(); }
    assert.equal(sim.ship.docked, dep, `${dep}: ${sim.log.slice(-2).map(l => l.text).join(' | ')}`);
    assert.ok(sim.log.some(l => /Pido el cambio de tanques|Pido la carga|Pido la hidracina/.test(l.text)), 'pide la recarga sola');
  }
});

test('Del depósito Tierra–Luna a Neptuno: espera acoplada, con la bajada del periastro y un vuelo dentro del soporte vital', () => {
  const sim = new Simulation(catalog, 41, 'dep-tierra', 'albatros');
  sim.settings.aiUndock = true;
  sim.setTarget('dep-neptuno'); engageAi(sim, 'goto');
  for (let i = 0; i < 10 && sim.ai.active && !sim.ai.orbit?.depLeave; i++) { sim.warpIdx = 6; sim.advance(0.1); }
  const all = sim.log.map(l => l.text).join(' | ');
  assert.equal(sim.ai.active, true, all.slice(-500));
  assert.equal(sim.ship.docked, 'dep-tierra', 'espera acoplada');
  assert.match(all, /primero entro en órbita de Neptuno, después el encuentro/);
  assert.match(all, /conviene bajar primero el periastro/);
  const yrs = Number(/vuelo de ([\d,]+) años/.exec(all)?.[1].replace(',', '.') ?? 99);
  assert.ok(yrs < SHIP.life.supplyDays / 365.25, `vuelo de ${yrs} años`);
  assert.ok(sim.ai.orbit?.lower, 'con bajada del periastro');
});

test('Ida y vuelta a Neptuno con depósitos (largo: STAR_LONG=1)', { skip: !process.env.STAR_LONG }, () => {
  const sim = new Simulation(catalog, 41, 'dep-tierra', 'albatros');
  sim.settings.aiUndock = true;
  const leg = (to: string) => {
    sim.setTarget(to); engageAi(sim, 'goto');
    const t0 = sim.t;
    let frames = 0;
    while (sim.ai.active && sim.t - t0 < 13 * 365.25 * DAY && frames < 60000 && !sim.flags.crashed) {
      const tg = skipTarget(sim);
      if (tg && !sim.skipBlocker(tg.t) && sim.timeSkip(tg.t, tg.what)) continue;
      sim.warpIdx = Math.min(sim.maxWarpIdx(), sim.ai.phase === 'aproximacion' ? 3 : 8); sim.advance(0.1); sim.tryDock(); frames++;
    }
    assert.equal(sim.ship.docked, to, sim.log.slice(-3).map(l => l.text).join(' | '));
  };
  leg('dep-neptuno');
  leg('dep-tierra');
  assert.ok(!sim.flags.crashed);
});

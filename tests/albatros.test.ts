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
import { vEffPowered, formationBlockers } from '../src/ship/warp.ts';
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
  assert.ok(full.x > 7e7 && full.x < 8.5e7, `rolido cargada ${full.x.toExponential(2)}`);
  assert.ok(full.y > 1.4e8 && full.y < 1.8e8, `cabeceo cargada ${full.y.toExponential(2)}`);
  sim.ship.tanks = [46000, 46000];   // quedan dos (un par opuesto)
  const two = inertia(sim.ship);
  sim.ship.tanks = [];
  const none = inertia(sim.ship);
  assert.ok(none.x < 8e6 && two.x > none.x + 8e6, `rolido sin tanques ${none.x.toExponential(2)}, con dos ${two.x.toExponential(2)}`);
});

test('Albatros: un encendido vacía los tanques desmontables de afuera para adentro y los suelta', () => {
  const sim = new Simulation(catalog, 41, 'selene', 'albatros');
  sim.startInOrbit('sol-d');
  const e = sim.u.sys('sol').stateOf('sol-d', sim.t);
  sim.ap.burn = { active: true, dvRemaining: scale(norm(sub(sim.ship.v, e.v)), 2500), tStart: sim.t + 300, label: 'prueba' };
  const t0 = sim.t;
  while (sim.t - t0 < 3600) { sim.warpIdx = 3; sim.advance(0.1); }
  const dropped = sim.log.filter(l => /Tanque desmontable vacío soltado/.test(l.text)).length;
  assert.ok(dropped >= 2, `${dropped} soltados`);
  assert.equal(sim.ship.tanks?.length, 12 - dropped);
  assert.equal(sim.ship.lh2, SHIP.lh2Max, 'el tanque central, intacto');
  assert.equal(SHIP.warp, true, 'con motor de pliegue');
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

// Aerofrenado: atmósferas, arrastre y calor en la simulación, plan de campaña y una misión entera hasta la órbita
// circular baja de Marte (con los saltos de tiempo).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Simulation } from '../src/sim/simulation.ts';
import { engageAi } from '../src/sim/aipilot.ts';
import { skipTarget } from '../src/sim/timeskip.ts';
import { atmosphereOf, density, atmoTop } from '../src/universe/atmosphere.ts';
import { aeroPlan, captureDv, passDv, shipBeta, campaign, corridorRp } from '../src/sim/aerobrake.ts';
import { orbitRadiusFor } from '../src/sim/orbiter.ts';
import { orbitSummary } from '../src/physics/kepler.ts';
import { sub, add, scale, norm, cross, v3 } from '../src/core/vec3.ts';
import { shipMass } from '../src/ship/ship.ts';
import type { Catalog } from '../src/universe/universe.ts';

const catalog = JSON.parse(readFileSync(new URL('../src/data/catalog.json', import.meta.url), 'utf8')) as Catalog;
const G = 6.674e-11, DAY = 86400;

function relOrbit(sim: Simulation, id: string) {
  const sys = sim.u.sys(sim.ship.systemId), st = sys.stateOf(id, sim.t), b = sys.byId.get(id)!;
  return { ...orbitSummary({ r: sub(sim.ship.r, st.r), v: sub(sim.ship.v, st.v) }, G * b.mass), R: b.radius };
}

/** Pone la nave en una órbita (periastro y apoastro de altitud dados) alrededor de un cuerpo, en el apoastro. */
function placeOrbit(sim: Simulation, id: string, hp: number, ha: number) {
  sim.startInOrbit(id);
  const sys = sim.u.sys(sim.ship.systemId), b = sys.byId.get(id)!, st = sys.stateOf(id, sim.t), mu = G * b.mass;
  const rp = b.radius + hp, ra = b.radius + ha, rel = sub(sim.ship.r, st.r), n = norm(cross(rel, sub(sim.ship.v, st.v)));
  const x = norm(rel), y = norm(cross(n, x));
  sim.ship.r = add(st.r, scale(x, ra));
  sim.ship.v = add(st.v, scale(y, Math.sqrt((2 * mu * rp) / (ra * (ra + rp)))));
  sim.kb.ship.err = v3(); sim.kb.ship.errV = v3();
}

test('Atmósferas: densidades de la franja de aerofrenado y techos razonables', () => {
  const sim = new Simulation(catalog, 41, 'selene'), sys = sim.u.sys('sol');
  const earth = atmosphereOf(sys.byId.get('sol-d'))!, mars = atmosphereOf(sys.byId.get('sol-e'))!, venus = atmosphereOf(sys.byId.get('sol-c'))!;
  assert.ok(Math.abs(density(earth, 100e3) / 5.6e-7 - 1) < 0.01);
  assert.ok(density(mars, 120e3) < 1e-8 && density(mars, 120e3) > 1e-10, `Marte a 120 km: ${density(mars, 120e3)}`);
  for (const a of [earth, mars, venus]) { const top = atmoTop(a) / 1e3; assert.ok(top > 150 && top < 200, `techo ${top.toFixed(0)} km`); }
  assert.equal(atmosphereOf(sys.byId.get('luna')), null, 'la Luna no tiene');
  assert.ok(atmosphereOf(sys.byId.get('titan')), 'Titán sí');
});

test('Plan de campaña: en Marte ahorra cientos de m/s frente a la captura circular y entra en el plazo; con anillos no hay plan', () => {
  const sim = new Simulation(catalog, 41, 'selene');
  const p = aeroPlan(sim, 'sol-e', 50_000)!;
  assert.ok(p, 'hay plan en Marte');
  assert.ok(p.time <= 120 * DAY, `${(p.time / DAY).toFixed(0)} d`);
  const tr = sim.kb.tracks.get('sol-e')!, mu = G * tr.mass!.v, rT = orbitRadiusFor(sim, 'sol-e');
  const circ = captureDv(mu, 3000, rT, rT), aero = captureDv(mu, 3000, p.rpCap, p.raCap) + p.dvAfter;
  assert.ok(circ - aero > 300, `ahorro ${(circ - aero).toFixed(0)} m/s`);
  assert.equal(aeroPlan(sim, 'sol-g'), null, 'Saturno: los anillos');
  // el corredor: el calor en el periastro es el buscado
  const atm = atmosphereOf(sim.u.sys('sol').byId.get('sol-e'))!, R = tr.radius!.v;
  const rp = corridorRp(atm, R, mu, R + 5000e3), vp = Math.sqrt((2 * mu * (R + 5000e3)) / (rp * (rp + R + 5000e3)));
  assert.ok(Math.abs(0.5 * density(atm, rp - R) * vp ** 3 / 2500 - 1) < 0.02);
  // la campaña converge
  const c = campaign(atm, R, mu, rp, R + 5000e3, p.rFinal, shipBeta(50_000));
  assert.ok(c.passes > 100 && Number.isFinite(c.time));
});

test('Arrastre en la simulación: una pasada por la alta atmósfera de Marte baja el apoastro como dice el modelo analítico', () => {
  const sim = new Simulation(catalog, 41, 'selene');
  placeOrbit(sim, 'sol-e', 100e3, 3000e3);
  const o0 = relOrbit(sim, 'sol-e'), mu = G * sim.u.sys('sol').byId.get('sol-e')!.mass;
  const atm = atmosphereOf(sim.u.sys('sol').byId.get('sol-e'))!;
  const dvA = passDv(atm, o0.R, mu, o0.rp, o0.ra, shipBeta(shipMass(sim.ship)));
  let qMax = 0;
  const tEnd = sim.t + 0.9 * o0.T;   // de apoastro a casi el siguiente: una pasada por el periastro
  while (sim.t < tEnd) { sim.warpIdx = 5; sim.advance(0.1); qMax = Math.max(qMax, sim.ship.tel.aeroQ); }
  const o1 = relOrbit(sim, 'sol-e');
  const vp0 = Math.sqrt((2 * mu * o0.ra) / (o0.rp * (o0.ra + o0.rp)));
  const dEps = ((o1.energy - o0.energy));
  const dvSim = -dEps / vp0;
  assert.ok(dvSim > 0, 'perdió energía');
  assert.ok(Math.abs(dvSim / dvA - 1) < 0.35, `Δv simulado ${dvSim.toFixed(2)} m/s, modelo ${dvA.toFixed(2)} m/s`);
  assert.ok(qMax > 500 && qMax < 20_000, `calor máximo ${qMax.toFixed(0)} W/m²`);
});

test('Demasiado hondo: a 40 km de Marte la nave no sobrevive (no tiene escudo térmico)', () => {
  const sim = new Simulation(catalog, 41, 'selene');
  placeOrbit(sim, 'sol-e', 40e3, 3000e3);
  for (let i = 0; i < 600 && !sim.flags.crashed; i++) { sim.warpIdx = 5; sim.advance(0.1); }
  assert.equal(sim.flags.crashed, true);
  assert.ok(sim.log.some(l => /se desintegró en la atmósfera de Marte/.test(l.text)), sim.log.slice(-2).map(l => l.text).join(' | '));
});

test('De Selene a Marte con aerofrenado: captura alargada, semanas de pasadas (saltadas) y órbita circular baja', () => {
  const sim = new Simulation(catalog, 41, 'selene');
  sim.settings.aiUndock = true;
  sim.setTarget('sol-e'); engageAi(sim, 'goto');
  const t0 = sim.t, kinds: string[] = [];
  let frames = 0;
  while (sim.ai.active && sim.t - t0 < 5 * 365.25 * DAY && frames < 20000) {
    const tg = skipTarget(sim);
    if (tg && !sim.skipBlocker(tg.t) && sim.timeSkip(tg.t, tg.what)) { kinds.push(tg.what); continue; }
    sim.setWarp(8); sim.advance(0.1); frames++;
    assert.ok(!sim.flags.crashed, `la nave se estrelló: ${sim.log.slice(-2).map(l => l.text).join(' | ')}`);
  }
  const all = sim.log.map(l => l.text).join(' | ');
  assert.equal(sim.ai.active, false, `sigue activa: ${sim.ai.note}`);
  assert.match(all, /en Marte voy a aerofrenar/);
  assert.match(all, /fin del aerofrenado en Marte tras \d+ pasadas/);
  assert.ok(kinds.some(k => k.includes('aerofrenado')), `saltos: ${kinds.join(' · ')}`);
  assert.doesNotMatch(all, /se están dañando|desintegró/);
  const o = relOrbit(sim, 'sol-e');
  assert.ok(o.bound && o.rp - o.R > 200e3 && o.ra - o.R < 700e3, `órbita final ${((o.rp - o.R) / 1e3).toFixed(0)} × ${((o.ra - o.R) / 1e3).toFixed(0)} km`);
  assert.ok(frames < 4000, `cuadros simulados enteros: ${frames}`);
});

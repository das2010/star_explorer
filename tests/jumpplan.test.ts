import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Simulation } from '../src/sim/simulation.ts';
import { voyagePreview, engageVoyage, tickVoyage } from '../src/sim/voyage.ts';
import { planJumps, climbTime, jumpEnergyNeed } from '../src/nav/jumpPlan.ts';
import { HOP_MAX_LY, minLongestHopLy } from '../src/nav/route.ts';
import { WARP } from '../src/ship/config.ts';
import { YEAR } from '../src/core/units.ts';
import { add, scale, norm } from '../src/core/vec3.ts';
import type { Catalog } from '../src/universe/universe.ts';

const catalog = JSON.parse(readFileSync(new URL('../src/data/catalog.json', import.meta.url), 'utf8')) as Catalog;

test('Plan de saltos: tránsito, energía y preparación por tramo con las reglas del pliegue', () => {
  const m = 72_000;
  const p = planJumps({
    legs: [{ starId: 'a', name: 'A', dLy: 10 }, { starId: 'b', name: 'B', dLy: 8 }], fromName: 'Casa', vEffC: 400, mass: m,
    accumulator: 2e9, chargeRate: 414_000, exhaustV: 9000, escape: { body: 'X', rTidal: 1e8, dv: 470, t: 10 * 3600 }, supplies: 900,
  });
  assert.equal(p.hops, 2);
  assert.deepEqual(p.stops, ['A']);
  assert.equal(p.maxLegLy, 10);
  // R1: t = D / v_ef (más la formación)
  assert.ok(Math.abs(p.legs[0].tTransit - (10 / 400 * YEAR + WARP.formationTime)) < 1);
  // la primera carga va en paralelo con la salida de la marea: manda la más larga
  const charge0 = (jumpEnergyNeed(m) - 2e9) / 414_000;
  assert.ok(Math.abs(p.legs[0].prep - Math.max(charge0, 36_000)) < 1);
  // en la escala se repone lo gastado (formación y nivelación), no la reserva para abortar
  assert.ok(Math.abs(p.legs[1].prep - (WARP.formationEnergy + 5.6e3 * m) / 414_000) < 1);
  assert.ok(p.lh2 > 3000 && p.lh2 < 4000, `${p.lh2} kg`);
  assert.ok(p.suppliesOk);
  assert.equal(p.legs[1].from, 'A');
});

test('Subida por una elipse: de periastro a apoastro es medio período', () => {
  const mu = 3.986e14, rp = 7e6, ra = 4.2e7, a = (rp + ra) / 2;
  const half = Math.PI * Math.sqrt(a ** 3 / mu);
  assert.ok(Math.abs(climbTime(mu, rp, ra, rp, ra) - half) < 1);
  assert.ok(climbTime(mu, rp, ra, rp, 2e7) < half);
});

test('CARTA: al elegir el Sol desde Umbral el plan sale solo (2 saltos, salida de la marea de Ceniza) y coincide con lo que hace el piloto IA', () => {
  const sim = new Simulation(catalog, 3);
  const pv = voyagePreview(sim, 'sol');
  assert.ok(pv.plan, pv.why ?? '');
  const p = pv.plan!;
  assert.equal(p.hops, 2);
  assert.equal(p.legs.at(-1)!.to, 'Sol');
  for (const l of p.legs) assert.ok(l.dLy <= HOP_MAX_LY);
  // acoplada en Umbral, dentro de la zona de marea: el plan pide el mismo encendido que arma el piloto IA
  assert.ok(p.escape, 'salida de la marea');
  assert.ok(p.escape!.dv > 300 && p.escape!.dv < 700, `${p.escape!.dv} m/s`);
  assert.ok(p.escape!.t > 3 * 3600 && p.escape!.t < 24 * 3600, `${p.escape!.t / 3600} h`);
  // libre, 3 km detrás de Umbral: el plan y el encendido que arma el piloto IA salen del mismo estado
  const home = sim.u.sys('hr7703'), um = home.stateOf('umbral', sim.t);
  sim.ship.docked = null; sim.ship.radDeployed = true;
  sim.ship.r = add(um.r, scale(norm(um.v), -3000)); sim.ship.v = um.v; sim.navFix();
  const p2 = voyagePreview(sim, 'sol').plan!;
  sim.settings.aiWarpConfirm = true;
  engageVoyage(sim, 'sol');
  for (let i = 0; i < 600 && !sim.ap.burn; i++) { sim.warpIdx = 2; sim.advance(0.1); tickVoyage(sim, true); }
  assert.ok(sim.ap.burn, 'el piloto IA arma la salida de la marea');
  const dvAi = Math.hypot(sim.ap.burn!.dvRemaining.x, sim.ap.burn!.dvRemaining.y, sim.ap.burn!.dvRemaining.z);
  assert.ok(Math.abs(dvAi - p2.escape!.dv) < 0.1 * p2.escape!.dv, `plan ${p2.escape!.dv.toFixed(0)} m/s, IA ${dvAi.toFixed(0)} m/s`);
});

test('CARTA: un destino inalcanzable explica por qué (el salto mínimo necesario supera el alcance)', () => {
  const sim = new Simulation(catalog, 3);
  const pv = voyagePreview(sim, 'pleione');
  assert.equal(pv.plan, null);
  assert.ok(minLongestHopLy(catalog, 'hd-191408', 'pleione') > HOP_MAX_LY);
  assert.match(pv.why ?? '', /No se puede llegar.*al menos un salto de \d+,\d ly/);
  assert.equal(voyagePreview(sim, 'hd-191408').why, 'Ya estás en ese sistema.');
});

// Ebullición del LH₂ cerca del Sol, la sombra del tanque (popa al Sol) y los viajes a Venus que destraba.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Simulation } from '../src/sim/simulation.ts';
import { engageAi } from '../src/sim/aipilot.ts';
import { tankBoilRate, tankSunExposure, SHADE_EXPOSURE } from '../src/ship/ship.ts';
import { boilRateHere, fuelPlan } from '../src/sim/orbiter.ts';
import { qLookAt } from '../src/core/quat.ts';
import { v3 } from '../src/core/vec3.ts';
import type { Catalog } from '../src/universe/universe.ts';

const catalog = JSON.parse(readFileSync(new URL('../src/data/catalog.json', import.meta.url), 'utf8')) as Catalog;

test('Exposición del tanque según la actitud: de costado 100 %, popa al Sol ≈ 22 %, proa al Sol ≈ 19 %, a 10° ≈ 39 %', () => {
  const sun = v3(1, 0, 0);
  const at = (deg: number) => tankSunExposure(qLookAt(v3(Math.cos(deg * Math.PI / 180), Math.sin(deg * Math.PI / 180), 0), v3(0, 0, 1)), sun);
  assert.ok(Math.abs(at(90) - 1) < 1e-6, `de costado ${at(90)}`);
  assert.ok(Math.abs(at(180) - 0.216) < 0.01, `popa al Sol ${at(180).toFixed(3)}`);
  assert.ok(Math.abs(at(0) - 0.19) < 0.01, `proa al Sol ${at(0).toFixed(3)}`);
  assert.ok(at(170) > 0.35 && at(170) < 0.42, `a 10° ${at(170).toFixed(3)}`);
  assert.ok(SHADE_EXPOSURE > 0.22 && SHADE_EXPOSURE < 0.28);
});

test('Ebullición: nada a 1 UA; en Venus ≈ 250 kg/día de costado y nada con la sombra', () => {
  const sim = new Simulation(catalog, 7703, 'selene');
  assert.equal(tankBoilRate(sim.ship, 1361, 1, true), 0);
  const v = tankBoilRate(sim.ship, 2601, 1, true) * 86400;
  assert.ok(v > 200 && v < 300, `${v.toFixed(0)} kg/día`);
  assert.equal(tankBoilRate(sim.ship, 2601, 1, true, SHADE_EXPOSURE), 0, 'con la popa al Sol el criocooler da abasto');
  assert.ok(tankBoilRate(sim.ship, 1361, 1, false) > 0, 'sin criocooler hierve también a 1 UA');
  sim.startInOrbit('sol-c');
  sim.settings.aiShade = false;
  const here = boilRateHere(sim) * 86400;
  assert.ok(here > 30 && here < v, `en órbita de Venus, sin sombra, ${here.toFixed(0)} kg/día`);
  // un crucero de 166 días hacia Venus pierde toneladas sin la sombra
  const fp = fuelPlan(sim, sim.t, 166 * 86400, 0, 0, 1.5e11, 1.08e11, true);
  assert.ok(fp.boilCruise > 5000, `crucero ${fp.boilCruise.toFixed(0)} kg`);
  sim.settings.aiShade = true;
  assert.equal(boilRateHere(sim), 0, 'con la sombra no hierve');
  assert.equal(fuelPlan(sim, sim.t, 166 * 86400, 0, 0, 1.5e11, 1.08e11, true).boilCruise, 0);
});

test('La simulación aplica la exposición: con la actitud SOMBRA el tanque recibe ≈ 22 % de la luz y deja de hervir en Venus', () => {
  const sim = new Simulation(catalog, 7703, 'selene');
  sim.startInOrbit('sol-c');
  sim.ap.point = 'sombra';
  for (let i = 0; i < 40; i++) { sim.warpIdx = 6; sim.advance(0.1); }
  const t = sim.ship.tel;
  assert.ok(t.illuminated < 0.5 || t.tankExposure < 0.3, `exposición ${t.tankExposure.toFixed(2)}`);
  const b0 = sim.ship.boiloff;
  for (let i = 0; i < 40; i++) { sim.warpIdx = 6; sim.advance(0.1); }
  assert.ok(sim.ship.boiloff - b0 < 1, `hirvieron ${(sim.ship.boiloff - b0).toFixed(1)} kg`);
});

test('De Selene a Venus: sin la sombra el piloto IA no parte (hierve el LH₂ del crucero); con ella, planifica la ruta', () => {
  {
    const sim = new Simulation(catalog, 41, 'selene');
    sim.settings.aiUndock = true; sim.settings.aiShade = false;
    const lh0 = sim.ship.lh2;
    sim.setTarget('sol-c'); engageAi(sim, 'goto');
    for (let i = 0; i < 30 && sim.ai.active; i++) { sim.warpIdx = 8; sim.advance(0.1); }
    assert.equal(sim.ai.active, false);
    const why = sim.log.find(l => l.text.includes('hierven'))?.text ?? '';
    assert.match(why, /en el crucero de .* hierven ≈ [\d.]+ t de LH₂/, sim.log.slice(-2).map(l => l.text).join(' | '));
    assert.equal(sim.ship.lh2, lh0, 'no gastó nada');
    assert.ok(sim.aiNotice?.text.includes('hierven'), 'el aviso queda para la consola y el HUD');
  }
  {
    const sim = new Simulation(catalog, 41, 'selene');
    sim.settings.aiUndock = true;
    sim.setTarget('sol-c'); engageAi(sim, 'goto');
    for (let i = 0; i < 30 && sim.ai.active; i++) { sim.warpIdx = 8; sim.advance(0.1); }
    assert.equal(sim.ai.active, true, sim.log.slice(-2).map(l => l.text).join(' | '));
    assert.ok(sim.log.some(l => /ruta a Venus por el perigeo/.test(l.text)), 'ruta planificada');
  }
});

test('Desde la órbita de Venus hacia la Tierra: sin la sombra, el rechazo dice cuánto hierve; con ella, el límite pasa a ser los suministros', () => {
  {
    const sim = new Simulation(catalog, 7703, 'selene');
    sim.settings.aiShade = false;
    sim.startInOrbit('sol-c');
    sim.setTarget('sol-d'); engageAi(sim, 'goto');
    for (let i = 0; i < 30 && sim.ai.active; i++) { sim.warpIdx = 8; sim.advance(0.1); }
    assert.equal(sim.ai.active, false);
    const msgs = sim.log.map(l => l.text).join(' | ');
    assert.match(msgs, /Acá el LH₂ hierve a ≈ \d+ kg\/día/, msgs.slice(-400));
  }
  {
    const sim = new Simulation(catalog, 7703, 'selene');
    sim.startInOrbit('sol-c');
    sim.setTarget('sol-d'); engageAi(sim, 'goto');
    for (let i = 0; i < 30 && sim.ai.active; i++) { sim.warpIdx = 8; sim.advance(0.1); }
    // con la sombra el LH₂ ya no es el problema: la ventana (a 2,4 años) se encuentra; esperarla en órbita de Venus, sin
    // una estación que reponga suministros, deja a la tripulación sin ellos para el viaje
    const all = sim.log.map(l => l.text).join(' | ');
    assert.match(all, /ventana hacia Tierra: salida en/, all.slice(-400));
    assert.doesNotMatch(all, /hierve/);
    assert.match(all, /los suministros alcanzan para \d+ días/);
  }
});

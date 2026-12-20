// La Hornero (ECM-4, carguero mediano): los números de la ficha (docs/DESIGN.md §6.2) tienen que cerrar con la física
// del juego: Δv con y sin carga, el reactor a pleno contra las alas de radiadores y la burbuja de pliegue chica.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Simulation } from '../src/sim/simulation.ts';
import { dvAvailable } from '../src/sim/orbiter.ts';
import { newShip, actuate, stepSystems, shipMass, zeroControls } from '../src/ship/ship.ts';
import type { Environment } from '../src/ship/ship.ts';
import { SHIP, WARP, MAIN_VE, selectShip } from '../src/ship/config.ts';
import { vEffPowered } from '../src/ship/warp.ts';
import { v3 } from '../src/core/vec3.ts';
import type { Catalog } from '../src/universe/universe.ts';

const catalog = JSON.parse(readFileSync(new URL('../src/data/catalog.json', import.meta.url), 'utf8')) as Catalog;
const darkEnv = (): Environment => ({ irradiance: 0, starDir: v3(1, 0, 0), illuminated: 0, planetIR: 0, doseRateExt: 0, dustDensity: 0, dustRelSpeed: 0, bField: v3(), particleBase: 0 });

test('Hornero: ≈ 107 t con el tanque lleno, ≈ 4,4 km/s vacía y ≈ 3,7 km/s con 15 t de carga', () => {
  const sim = new Simulation(catalog, 41, 'selene', 'hornero');
  assert.equal(sim.ship.model, 'hornero');
  assert.equal(SHIP.name, 'Hornero');
  assert.equal(sim.ship.tanks?.length ?? 0, 0);
  const m = shipMass(sim.ship) / 1e3;
  assert.ok(m > 105 && m < 109, `${m.toFixed(1)} t`);
  const full = MAIN_VE * Math.log(shipMass(sim.ship) / (shipMass(sim.ship) - SHIP.lh2Max));
  assert.ok(full > 4300 && full < 4500, `${full.toFixed(0)} m/s`);
  sim.ship.cargo = 15_000;
  const loaded = MAIN_VE * Math.log(shipMass(sim.ship) / (shipMass(sim.ship) - SHIP.lh2Max));
  assert.ok(loaded > 3600 && loaded < 3800, `${loaded.toFixed(0)} m/s`);
  // el piloto IA planifica sin la reserva del 10 %
  const dv = dvAvailable(sim) / 1e3;
  assert.ok(dv > 3.0 && dv < loaded / 1e3, `${dv.toFixed(2)} km/s`);
});

test('Hornero: con el reactor a pleno y las alas desplegadas, el primario se estabiliza por debajo del corte', () => {
  selectShip('hornero');
  try {
    const s = newShip('x', v3(), v3(), 0);
    s.radDeployed = true; s.reactorSet = 1; s.cryo = false; s.tRing = 300;
    for (const k of Object.keys(s.instruments) as (keyof typeof s.instruments)[]) s.instruments[k] = false;
    const c = zeroControls();
    for (let k = 0; k < 40_000; k++) stepSystems(s, darkEnv(), { act: actuate(s, c), warpPowerDraw: 0, warpHeatToRing: 0, stationUmbilical: false }, 2, () => 0.5);
    assert.ok(s.tPrimary < SHIP.thermal.primaryTrip, `${s.tPrimary.toFixed(0)} K`);
    assert.ok(s.tPrimary > 560, `${s.tPrimary.toFixed(0)} K (los radiadores no sobran)`);
    // con las alas plegadas contra la celosía (8 %) no alcanzan: el reactor se recorta solo
    const t = newShip('x', v3(), v3(), 0);
    t.radDeployed = false; t.reactorSet = 1; t.cryo = false; t.tRing = 300;
    for (let k = 0; k < 40_000; k++) stepSystems(t, darkEnv(), { act: actuate(t, c), warpPowerDraw: 0, warpHeatToRing: 0, stationUmbilical: false }, 2, () => 0.5);
    assert.ok(t.tPrimary > SHIP.thermal.primaryTrip, `${t.tPrimary.toFixed(0)} K`);
  } finally { selectShip('golondrina'); }
});

test('Hornero: burbuja de 0,5 veces la de la Golondrina (2 GJ) y ≈ 635 c con el reactor solo', () => {
  selectShip('hornero');
  try {
    assert.ok(Math.abs(WARP.formationEnergy - 2.0e9) < 1e7, `${(WARP.formationEnergy / 1e9).toFixed(2)} GJ`);
    assert.ok(SHIP.accumulator.capacity > 2 * WARP.formationEnergy, 'el acumulador alcanza para formar y para una salida');
    const v = vEffPowered();
    assert.ok(v > 600 && v < 670, `${v.toFixed(0)} c`);
  } finally { selectShip('golondrina'); }
});

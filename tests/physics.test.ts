import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stateAt, elementsFromState, propagate, orbitSummary } from '../src/physics/kepler.ts';
import { dopri5Integrate } from '../src/physics/integrators.ts';
import type { Deriv } from '../src/physics/integrators.ts';
import { v3, len, sub, dot, cross } from '../src/core/vec3.ts';
import { G, M_SUN, AU, SIGMA_SB } from '../src/core/units.ts';
import { newShip, actuate, stepSystems, shipMass, zeroControls, primaryRadArea } from '../src/ship/ship.ts';
import type { Environment } from '../src/ship/ship.ts';
import { SHIP, MAIN_VE } from '../src/ship/config.ts';

const mu = G * M_SUN;

test('Kepler: elementos ↔ estado ↔ propagación son consistentes', () => {
  const el = { a: 1.3 * AU, e: 0.31, i: 0.4, raan: 1.1, argp: 2.2, M0: 0.7, epoch: 0, mu };
  const s0 = stateAt(el, 0);
  const back = elementsFromState(s0, mu, 0);
  assert.ok(Math.abs(back.a / el.a - 1) < 1e-10);
  assert.ok(Math.abs(back.e - el.e) < 1e-10);
  const dt = 4.3e6;
  const a = stateAt(el, dt), b = propagate(s0, mu, dt);
  assert.ok(len(sub(a.r, b.r)) / len(a.r) < 1e-9, 'propagación universal = solución de Kepler');
  // hiperbólica
  const h = propagate({ r: v3(AU, 0, 0), v: v3(0, 60e3, 0) }, mu, 1e6);
  const e0 = 0.5 * 60e3 ** 2 - mu / AU, e1 = 0.5 * len(h.v) ** 2 - mu / len(h.r);
  assert.ok(Math.abs(e1 / e0 - 1) < 1e-9);
});

test('DOPRI5: deriva de energía y momento angular < 1e-7 en 100 órbitas', () => {
  const f: Deriv = (_t, y, o) => {
    const r = Math.hypot(y[0], y[1], y[2]), k = -mu / (r * r * r);
    o[0] = y[3]; o[1] = y[4]; o[2] = y[5]; o[3] = k * y[0]; o[4] = k * y[1]; o[5] = k * y[2];
  };
  const r0 = AU, v0 = Math.sqrt(mu / r0) * 1.2; // excéntrica
  const y0 = Float64Array.from([r0, 0, 0, 0, v0, 0]);
  const T = orbitSummary({ r: v3(r0, 0, 0), v: v3(0, v0, 0) }, mu).T;
  const res = dopri5Integrate(f, 0, y0, 100 * T, { atol: Float64Array.from([1e-2, 1e-2, 1e-2, 1e-6, 1e-6, 1e-6]), rtol: 1e-11, hInit: 1000, hMax: T / 20, maxSteps: 1e6 });
  const y = res.y;
  const E = (yy: Float64Array) => 0.5 * (yy[3] ** 2 + yy[4] ** 2 + yy[5] ** 2) - mu / Math.hypot(yy[0], yy[1], yy[2]);
  const H = (yy: Float64Array) => len(cross(v3(yy[0], yy[1], yy[2]), v3(yy[3], yy[4], yy[5])));
  assert.ok(Math.abs(E(y) / E(y0) - 1) < 1e-7, `energía: ${E(y) / E(y0) - 1}`);
  assert.ok(Math.abs(H(y) / H(y0) - 1) < 1e-7, `momento angular: ${H(y) / H(y0) - 1}`);
});

const darkEnv = (): Environment => ({ irradiance: 0, starDir: v3(1, 0, 0), illuminated: 0, planetIR: 0, doseRateExt: 0, dustDensity: 0, dustRelSpeed: 0, bField: v3(), particleBase: 0 });

test('Propulsante: el Δv integrado coincide con Tsiolkovsky', () => {
  const s = newShip('x', v3(), v3(), 0);
  s.radDeployed = true; s.reactorSet = 0;
  const m0 = shipMass(s);
  let v = 0;
  const c = { ...zeroControls(), throttle: 1 };
  const dt = 0.05;
  for (let k = 0; k < 20 * 60 * 10; k++) { // 10 min
    const act = actuate(s, c);
    v += (act.forceBody.x / shipMass(s)) * dt;
    stepSystems(s, darkEnv(), { act, warpPowerDraw: 0, warpHeatToRing: 0, stationUmbilical: false }, dt, () => 0.5);
  }
  const m1 = shipMass(s) + s.boiloff; // la ebullición no aporta empuje: se excluye
  const dvT = MAIN_VE * Math.log(m0 / m1);
  assert.ok(Math.abs(v / dvT - 1) < 2e-3, `integrado ${v.toFixed(2)} vs Tsiolkovsky ${dvT.toFixed(2)}`);
});

test('Térmico: equilibrio radiativo del circuito primario', () => {
  const s = newShip('x', v3(), v3(), 0);
  s.radDeployed = true; s.reactorSet = 0.5; s.cryo = false; s.tRing = 300;
  for (const k of Object.keys(s.instruments) as (keyof typeof s.instruments)[]) s.instruments[k] = false;
  const c = zeroControls();
  for (let k = 0; k < 40_000; k++) {
    s.tRing = s.tPrimary; // aísla el anillo para comparar con la solución analítica
    stepSystems(s, darkEnv(), { act: actuate(s, c), warpPowerDraw: 0, warpHeatToRing: 0, stationUmbilical: false }, 2, () => 0.5);
  }
  const pE = SHIP.reactor.maxElectric * 0.5;
  const waste = (pE / SHIP.reactor.efficiency) * (1 - SHIP.reactor.efficiency) + SHIP.loads.pumps;
  const A = primaryRadArea(s);
  const Teq = Math.pow(waste / (SHIP.thermal.radPrimaryEps * SIGMA_SB * 2 * A) + 4 ** 4, 0.25);
  assert.ok(Math.abs(s.tPrimary - Teq) < 1.0, `simulado ${s.tPrimary.toFixed(2)} K vs analítico ${Teq.toFixed(2)} K`);
});

test('Térmico: un radiador perdido sube la temperatura de equilibrio (y es lo que se espera)', () => {
  const s = newShip('x', v3(), v3(), 0);
  s.radDeployed = true;
  const a0 = primaryRadArea(s);
  s.components.rad_p1.status = 'aislado';
  assert.ok(Math.abs(primaryRadArea(s) / a0 - 0.75) < 1e-9);
  void dot;
});

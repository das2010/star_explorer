// Auditoría de la física de vuelo: propagación kepleriana larga en hipérbolas y conservación en la dinámica de actitud.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { propagate, orbitSummary } from '../src/physics/kepler.ts';
import { dopri5Integrate } from '../src/physics/integrators.ts';
import type { Deriv } from '../src/physics/integrators.ts';
import { v3, len, sub, add } from '../src/core/vec3.ts';
import type { Vec3 } from '../src/core/vec3.ts';
import { qRotate } from '../src/core/quat.ts';
import { G, M_SUN, AU } from '../src/core/units.ts';
import { newShip, actuate, stepAttitude, inertia } from '../src/ship/ship.ts';
import type { ShipState, Actuation } from '../src/ship/ship.ts';
import { SHIP } from '../src/ship/config.ts';

const MU_EARTH = 3.986004418e14;

/** Referencia: dos cuerpos integrados con DOPRI5 a tolerancia muy fina. */
function integrated(mu: number, r: Vec3, v: Vec3, dt: number): Vec3 {
  const f: Deriv = (_t, y, o) => {
    const rr = Math.hypot(y[0], y[1], y[2]), k = -mu / (rr * rr * rr);
    o[0] = y[3]; o[1] = y[4]; o[2] = y[5]; o[3] = k * y[0]; o[4] = k * y[1]; o[5] = k * y[2];
  };
  // hacia atrás: se invierte la velocidad (dos cuerpos es reversible) y se integra hacia adelante
  const sg = Math.sign(dt);
  const y0 = Float64Array.from([r.x, r.y, r.z, sg * v.x, sg * v.y, sg * v.z]);
  const y = dopri5Integrate(f, 0, y0, Math.abs(dt), { atol: 1e-6, rtol: 1e-13, hInit: 1, hMax: 1e9, maxSteps: 5e6 }).y;
  return v3(y[0], y[1], y[2]);
}

test('Kepler: la propagación de hipérbolas de días y años (sobrevuelos, escapes) coincide con la integración', () => {
  // con Newton sin salvaguarda, desde un día de propagación estas órbitas daban NaN o posiciones de 10¹⁰⁰ m
  const cases: { mu: number; r: Vec3; v: Vec3; dt: number }[] = [
    { mu: MU_EARTH, r: v3(7e6, 0, 0), v: v3(0, 15e3, 0), dt: 1e5 },         // escape con v∞ ≈ 10 km/s, un día
    { mu: MU_EARTH, r: v3(7e6, 0, 0), v: v3(0, 15e3, 0), dt: 1e6 },
    { mu: MU_EARTH, r: v3(7e6, 0, 0), v: v3(0, 30e3, 0), dt: 3e5 },
    { mu: MU_EARTH, r: v3(7e6, 0, 0), v: v3(0, 11.5e3, 0), dt: -3e5 },      // hacia atrás
    { mu: MU_EARTH, r: v3(-5e8, 7e6, 1e6), v: v3(3e3, 0, 50), dt: 3e5 },     // llegada desde la esfera de influencia
    { mu: G * M_SUN, r: v3(AU, 0, 0), v: v3(0, 45e3, 2e3), dt: 3e8 },       // escape del Sol, ≈ 10 años
  ];
  for (const c of cases) {
    assert.ok(orbitSummary({ r: c.r, v: c.v }, c.mu).e > 1, 'el caso es hiperbólico');
    const p = propagate({ r: c.r, v: c.v }, c.mu, c.dt).r, ref = integrated(c.mu, c.r, c.v, c.dt);
    const err = len(sub(p, ref)) / len(ref);
    assert.ok(Number.isFinite(err) && err < 1e-8, `dt ${c.dt.toExponential(1)} s: error relativo ${err.toExponential(2)}`);
  }
});

test('Kepler: elipse muy excéntrica a muchas vueltas y órbita de Neptuno siguen bien con el nuevo solucionador', () => {
  const r = v3(7e6, 0, 0), v = v3(0, Math.sqrt((MU_EARTH / 7e6) * 1.9), 0); // e = 0,9
  const T = orbitSummary({ r, v }, MU_EARTH).T;
  const back = propagate({ r, v }, MU_EARTH, 10 * T);
  assert.ok(len(sub(back.r, r)) < 1e-3, `diez vueltas: ${len(sub(back.r, r)).toExponential(2)} m`);
  // Neptuno: α = 1/a ≈ 2·10⁻¹³ m⁻¹, que el umbral dimensional de antes (1e-12) trataba como hipérbola
  const rN = v3(30.07 * AU, 0, 0), vN = v3(0, Math.sqrt((G * M_SUN) / (30.07 * AU)), 0);
  const TN = orbitSummary({ r: rN, v: vN }, G * M_SUN).T;
  const half = propagate({ r: rN, v: vN }, G * M_SUN, TN / 2);
  assert.ok(len(add(half.r, rN)) / len(rN) < 1e-9, 'media vuelta de Neptuno');
});

const noAct = (): Actuation => ({ forceBody: v3(), torqueRcs: v3(), torqueWheel: v3(), mdotMain: 0, mdotRcs: 0, thrustMain: 0 });
/** Momento angular total (casco + ruedas) en el marco inercial. */
const Ltot = (s: ShipState) => { const I = inertia(s); return qRotate(s.q, add(v3(I.x * s.w.x, I.y * s.w.y, I.z * s.w.z), s.hw)); };
const Erot = (s: ShipState) => { const I = inertia(s); return 0.5 * (I.x * s.w.x ** 2 + I.y * s.w.y ** 2 + I.z * s.w.z ** 2); };

test('Actitud: una nave que tumba libre conserva el momento angular y la energía de rotación', () => {
  // ≈ 1 °/s alrededor de un eje cualquiera (el rolido, con poca inercia, acopla fuerte con cabeceo y guiñada)
  const s = newShip('x', v3(), v3(), 0);
  s.w = v3(0.01, 0.02, 0.005);
  const L0 = Ltot(s), E0 = Erot(s);
  for (let k = 0; k < 4 * 3600 * 4; k++) stepAttitude(s, noAct(), 0.25); // 4 h a pasos de 0,25 s
  // el Euler explícito de antes ganaba un 12 % de energía y desviaba L un 6 %
  assert.ok(len(sub(Ltot(s), L0)) / len(L0) < 1e-9, `L: ${(len(sub(Ltot(s), L0)) / len(L0)).toExponential(2)}`);
  assert.ok(Math.abs(Erot(s) / E0 - 1) < 1e-5, `energía: ${(Erot(s) / E0 - 1).toExponential(2)}`);
});

test('Actitud: las ruedas sólo pasan momento al casco; al saturarse no crean momento angular', () => {
  const s = newShip('x', v3(), v3(), 0);
  s.components.rcs.status = 'falla'; // sin torque externo: el total no puede cambiar
  const L0 = Ltot(s);
  // 0,07 s por paso: 800 N·m × 0,035 s no divide 25 000 N·m·s, así que la rueda llega al tope a mitad de un subpaso
  for (let k = 0; k < 2000; k++) stepAttitude(s, actuate(s, { rot: v3(0.3, 1, -0.6), trans: v3(), throttle: 0 }), 0.07);
  // envolvente esférica: el conjunto llega a |h| = hMax (no a hMax por eje, que en diagonal daba hasta √3·hMax)
  assert.ok(Math.abs(len(s.hw) - SHIP.wheels.hMax) < 1e-6, `|h| = ${len(s.hw).toFixed(3)} N·m·s`);
  const dL = len(sub(Ltot(s), L0));
  assert.ok(dL < 1e-6, `momento angular creado: ${dL.toExponential(2)} N·m·s`);
  // y el casco gira con lo que la rueda le dio: |I·ω| = |h_ruedas| por eje
  const I = inertia(s);
  assert.ok(Math.abs(I.y * s.w.y + s.hw.y) < 1e-6);
});

test('Actitud: el RCS cambia el momento angular exactamente por su impulso angular', () => {
  const s = newShip('x', v3(), v3(), 0);
  s.components.wheels.status = 'falla';
  const act = actuate(s, { rot: v3(0, 1, 0), trans: v3(), throttle: 0 });
  assert.ok(act.torqueRcs.y > 0);
  for (let k = 0; k < 40; k++) stepAttitude(s, act, 0.25); // 10 s de cabeceo a pleno
  const I = inertia(s);
  assert.ok(Math.abs(I.y * s.w.y / (act.torqueRcs.y * 10) - 1) < 1e-9, 'Δ(Iω) = τ·t en un eje principal');
});

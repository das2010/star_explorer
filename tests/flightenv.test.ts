// Física de vuelo en el entorno: gradiente gravitatorio sobre la actitud, giro libre a gran aceleración temporal,
// desaturación de las ruedas sobre rieles y traslación por Encke relativa al cuerpo de referencia.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { orbitSummary } from '../src/physics/kepler.ts';
import { dopri5Integrate } from '../src/physics/integrators.ts';
import type { Deriv } from '../src/physics/integrators.ts';
import { v3, len, sub, add, norm, cross } from '../src/core/vec3.ts';
import type { Vec3 } from '../src/core/vec3.ts';
import { qRotate, qMul, qFromAxisAngle, qLookAt } from '../src/core/quat.ts';
import { G } from '../src/core/units.ts';
import { newShip, stepAttitude, inertia, gravityGradientTorque } from '../src/ship/ship.ts';
import type { ShipState, Actuation } from '../src/ship/ship.ts';
import { SHIP } from '../src/ship/config.ts';
import { Simulation } from '../src/sim/simulation.ts';
import { propagateShipArc } from '../src/sim/shiparc.ts';
import { gravAccel } from '../src/universe/system.ts';
import type { Catalog } from '../src/universe/universe.ts';

const MU_EARTH = 3.986004418e14;
const catalog = JSON.parse(readFileSync(new URL('../src/data/catalog.json', import.meta.url), 'utf8')) as Catalog;
const noAct = (): Actuation => ({ forceBody: v3(), torqueRcs: v3(), torqueWheel: v3(), mdotMain: 0, mdotRcs: 0, thrustMain: 0 });
const Ltot = (s: ShipState) => { const I = inertia(s); return qRotate(s.q, add(v3(I.x * s.w.x, I.y * s.w.y, I.z * s.w.z), s.hw)); };

// ── Gradiente gravitatorio ──

test('Actitud: el torque de gradiente gravitatorio vale 3μ/r³·(I_y − I_x)·sen θ·cos θ (de 6 a 9 N·m en órbita baja a 45°)', () => {
  const s = newShip('x', v3(), v3(), 0);
  const I = inertia(s), r = 6.771e6, th = Math.PI / 4;
  // el eje x de la nave a 45° de la vertical, en el plano xy
  const tau = gravityGradientTorque(qFromAxisAngle(v3(0, 0, 1), th), I, [{ mu: MU_EARTH, r0: v3(r, 0, 0), r1: v3(r, 0, 0) }]);
  const want = (3 * MU_EARTH / r ** 3) * (I.y - I.x) * Math.sin(th) * Math.cos(th);
  assert.ok(Math.abs(Math.abs(tau.z) / want - 1) < 1e-12 && Math.abs(tau.x) < 1e-9 && Math.abs(tau.y) < 1e-9, `τ ${JSON.stringify(tau)}`);
  assert.ok(want > 5 && want < 10, `${want.toFixed(2)} N·m`);   // seca ≈ 6, con el LH₂ ≈ 9
  // lleva el eje de menor inercia hacia la vertical: con x girado +θ alrededor de z, τ_z < 0
  assert.ok(tau.z < 0);
});

/** Nave en órbita circular en el plano XY con el eje x (menor inercia) a 5° de la vertical: período de libración medido. */
function libration(dt: number, free: boolean, periods: number) {
  const s = newShip('x', v3(), v3(), 0);
  const I = inertia(s), R = 6.771e6, n = Math.sqrt(MU_EARTH / R ** 3), th0 = 5 * Math.PI / 180;
  s.q = qFromAxisAngle(v3(0, 0, 1), th0);
  s.w = v3(0, 0, n);                                  // gira con la vertical local
  const wLib = n * Math.sqrt((3 * (I.y - I.x)) / I.z); // ≈ √3·n para una nave alargada
  const pos = (t: number) => v3(R * Math.cos(n * t), R * Math.sin(n * t), 0);
  const ang = (t: number) => {
    const bx = qRotate(s.q, v3(1, 0, 0)), c = Math.cos(n * t), sn = Math.sin(n * t);
    return Math.atan2(-bx.x * sn + bx.y * c, bx.x * c + bx.y * sn);
  };
  const T = (2 * Math.PI) / wLib, zeros: number[] = [];
  let t = 0, prev = ang(0), maxA = 0;
  while (t < periods * T) {
    stepAttitude(s, noAct(), dt, { tidal: [{ mu: MU_EARTH, r0: pos(t), r1: pos(t + dt) }], free });
    t += dt;
    const a = ang(t);
    maxA = Math.max(maxA, Math.abs(a));
    if (prev > 0 && a <= 0) zeros.push(t - dt * (a / (a - prev)));   // cruce descendente por cero, interpolado
    prev = a;
  }
  const Tm = (zeros[zeros.length - 1] - zeros[0]) / (zeros.length - 1);
  return { Tm, T, maxA, th0, n };
}

test('Actitud: en órbita baja la nave libra alrededor de la vertical con el período analítico (≈ √3·n)', () => {
  const a = libration(1, false, 3);
  assert.ok(Math.abs(a.Tm / a.T - 1) < 0.01, `período ${a.Tm.toFixed(0)} s, analítico ${a.T.toFixed(0)} s`);
  assert.ok(Math.abs((a.T * a.n * Math.sqrt(3)) / (2 * Math.PI) - 1) < 0.05, 'cerca de √3·n');
  assert.ok(a.maxA < a.th0 * 1.05, `libración estable: ${((a.maxA * 180) / Math.PI).toFixed(2)}°`);
  // a gran aceleración temporal (pasos de 300 s, subpasos adaptativos) da lo mismo
  const b = libration(300, true, 3);
  assert.ok(Math.abs(b.Tm / b.T - 1) < 0.01 && b.maxA < b.th0 * 1.05, `con pasos de 300 s: ${b.Tm.toFixed(0)} s (analítico ${b.T.toFixed(0)} s), ${((b.maxA * 180) / Math.PI).toFixed(2)}°`);
});

// ── Actitud y ruedas a gran aceleración temporal ──

/** Simulación con la nave en crucero heliocéntrico, lejos de todo (sin marea apreciable ni topes de aceleración temporal). */
function cruising() {
  const sim = new Simulation(catalog, 41, 'selene');
  const e = sim.u.sys('sol').stateOf('sol-d', sim.t);
  sim.ship.docked = null;
  sim.ship.r = add(e.r, v3(4e9, 0, 0)); sim.ship.v = e.v;
  return sim;
}

test('Actitud: sin asistente, la nave sigue girando a ×10 000 (antes quedaba congelada por encima de ×100)', () => {
  const sim = cruising(), s = sim.ship;
  sim.ap.point = 'off';
  s.w = v3(0, 0, 0.01);                               // eje de mayor inercia: giro estable
  const q0 = s.q, L0 = len(Ltot(s)), t0 = sim.t;
  while (sim.t - t0 < 3000 - 1e-6) { sim.warpIdx = 7; sim.advance(Math.min(0.3, (3000 - (sim.t - t0)) / sim.warpLevel)); }
  assert.equal(sim.warpLevel, 10_000);
  const dt = sim.t - t0;
  const want = qRotate(qMul(q0, qFromAxisAngle(v3(0, 0, 1), 0.01 * dt)), v3(1, 0, 0)), got = qRotate(s.q, v3(1, 0, 0));
  assert.ok(len(sub(want, got)) < 1e-6, `orientación: ${len(sub(want, got)).toExponential(2)}`);
  assert.ok(Math.abs(len(Ltot(s)) / L0 - 1) < 1e-9 && Math.abs(s.w.z - 0.01) < 1e-9, 'sigue girando con el mismo momento angular');
});

test('Ruedas: a gran aceleración temporal la desaturación descarga las ruedas y cobra sólo esa hidracina', () => {
  // antes se cobraba la desaturación en cada paso sin descargar las ruedas: ≈ 500 kg de hidracina por día
  for (const point of ['off', 'hold'] as const) {
    const sim = cruising(), s = sim.ship;
    sim.ap.point = point;
    s.hw = v3(0, 0.9 * SHIP.wheels.hMax, 0);
    const n0 = s.n2h4, t0 = sim.t;
    while (sim.t - t0 < 86400) { sim.warpIdx = 8; sim.advance(0.5); }
    // devolver 0,1·hMax con el par de brazo 12 m: Δh / brazo / v_e
    const want = (0.1 * SHIP.wheels.hMax) / SHIP.rcs.armPitchYaw / (SHIP.rcs.isp * 9.80665);
    assert.ok(Math.abs(len(s.hw) - 0.8 * SHIP.wheels.hMax) < 1, `${point}: |h| ${len(s.hw).toFixed(1)}`);
    assert.ok(Math.abs((n0 - s.n2h4) / want - 1) < 0.01, `${point}: hidracina ${(n0 - s.n2h4).toFixed(3)} kg (esperado ${want.toFixed(3)})`);
  }
});

test('Ruedas: sosteniendo la actitud en órbita baja, el gradiente gravitatorio las carga', () => {
  const sim = new Simulation(catalog, 41, 'selene');
  assert.ok(sim.startInOrbit('sol-d'));
  const s = sim.ship;
  sim.ap.point = 'hold';
  // eje x a 45° de la vertical, en el plano de la órbita: el torque es máximo
  const hN = norm(cross(s.r, s.v)), up = norm(sub(s.r, sim.u.sys('sol').stateOf('sol-d', sim.t).r));
  s.q = qLookAt(norm(add(up, cross(hN, up))), hN); s.w = v3(); s.hw = v3();
  const t0 = sim.t;
  while (sim.t - t0 < 600) { sim.warpIdx = 3; sim.advance(0.5); }
  // ≈ 1,5·n²·ΔI ≈ 6 N·m durante 10 min (menos a medida que la órbita gira la vertical): miles de N·m·s
  assert.ok(len(s.hw) > 1000 && len(s.hw) < 5000, `|h| tras 10 min: ${len(s.hw).toFixed(0)} N·m·s`);
});

// ── Traslación: método de Encke relativo al cuerpo de referencia ──

/** Referencia independiente: ρ̈ = g_R(ρ) + Σ mareas, integrada sin Encke con DOPRI5 muy fino. */
function fineRelative(sim: Simulation, refId: string, r: Vec3, v: Vec3, t0: number, T: number) {
  const sys = sim.u.sys('sol'), bodies = sys.gravList;
  const f: Deriv = (tt, y, o) => {
    const st = sys.states(tt), pR = st.get(refId)!.r;
    let ax = 0, ay = 0, az = 0;
    for (const b of bodies) {
      const mu = G * b.mass;
      if (b.id === refId) { const rr = Math.hypot(y[0], y[1], y[2]), k = -mu / rr ** 3; ax += k * y[0]; ay += k * y[1]; az += k * y[2]; continue; }
      const d = sub(st.get(b.id)!.r, pR), e = v3(d.x - y[0], d.y - y[1], d.z - y[2]);
      const kd = mu / len(d) ** 3, ke = mu / len(e) ** 3;
      ax += ke * e.x - kd * d.x; ay += ke * e.y - kd * d.y; az += ke * e.z - kd * d.z;
    }
    o[0] = y[3]; o[1] = y[4]; o[2] = y[5]; o[3] = ax; o[4] = ay; o[5] = az;
  };
  const s0 = sys.stateOf(refId, t0);
  const y0 = Float64Array.from([r.x - s0.r.x, r.y - s0.r.y, r.z - s0.r.z, v.x - s0.v.x, v.y - s0.v.y, v.z - s0.v.z]);
  const y = dopri5Integrate(f, t0, y0, t0 + T, { atol: 1e-8, rtol: 1e-14, hInit: 1, hMax: 15, maxSteps: 1e7 }).y;
  return { r: v3(y[0], y[1], y[2]), v: v3(y[3], y[4], y[5]) };
}

test('Traslación: una órbita de 2100 km sobre la Tierra a ×100 000 sigue a la referencia fina en metros, no en cientos', () => {
  const sim = new Simulation(catalog, 41, 'selene'), sys = sim.u.sys('sol');
  const b = sys.byId.get('sol-d')!, mu = G * b.mass, t0 = sim.t, st = sys.stateOf('sol-d', t0), R = b.radius + 2.1e6;
  const x0 = add(st.r, v3(R, 0, 0)), v0 = add(st.v, v3(0, Math.sqrt(mu / R) * 0.98, 300));
  const T = 4 * 86400, H = 300;
  const ref = fineRelative(sim, 'sol-d', x0, v0, t0, T);
  // como antes: coordenadas absolutas con la corrección del marco, tolerancia relativa a la posición heliocéntrica
  const f: Deriv = (tt, y, o) => {
    const g = gravAccel(v3(y[0], y[1], y[2]), sys.gravBodies(tt)), c = sys.frameAccel('sol-d', tt);
    o[0] = y[3]; o[1] = y[4]; o[2] = y[5]; o[3] = g.x + c.x; o[4] = g.y + c.y; o[5] = g.z + c.z;
  };
  let y: Float64Array = Float64Array.from([x0.x, x0.y, x0.z, v0.x, v0.y, v0.z]), hI = 10, r = x0, v = v0, hN = 10;
  for (let t = t0; t < t0 + T - 1e-6; t += H) {
    const res = dopri5Integrate(f, t, y, t + H, { atol: Float64Array.from([1e-2, 1e-2, 1e-2, 1e-6, 1e-6, 1e-6]), rtol: 1e-11, hInit: hI, hMax: H, hMin: 1e-3 });
    y = res.y; hI = res.h;
    const o = propagateShipArc(sys, 'sol-d', r, v, t, t + H, { hInit: hN });
    r = o.r; v = o.v; hN = o.h;
  }
  const s1 = sys.stateOf('sol-d', t0 + T);
  const old = { r: sub(v3(y[0], y[1], y[2]), s1.r), v: sub(v3(y[3], y[4], y[5]), s1.v) }, now = { r: sub(r, s1.r), v: sub(v, s1.v) };
  const eOld = len(sub(old.r, ref.r)), eNew = len(sub(now.r, ref.r));
  const daNew = Math.abs(orbitSummary(now, mu).a - orbitSummary(ref, mu).a);
  assert.ok(eNew < 2 && daNew < 0.01, `Encke: ${eNew.toFixed(3)} m, Δa ${daNew.toFixed(4)} m`);
  assert.ok(eOld > 50 * eNew, `antes: ${eOld.toFixed(1)} m, ahora ${eNew.toFixed(3)} m`);
});

test('Traslación: un subpaso que cruza el borde de la esfera de influencia se corta en el cruce', () => {
  const sim = new Simulation(catalog, 41, 'selene'), sys = sim.u.sys('sol'), s = sim.ship;
  const t0 = sim.t, e = sys.stateOf('sol-d', t0), soi = sys.soiRadius('sol-d');
  // saliendo de la esfera de la Tierra a 2 km/s (casi en reposo respecto de ella): cruza el borde a mitad del subpaso
  s.docked = null; sim.ap.point = 'off';
  s.r = add(e.r, v3(soi - 300e3, 0, 0)); s.v = add(e.v, v3(2000, 0, 0));
  const r0 = s.r, v0 = s.v;
  while (sim.t - t0 < 300 - 1e-6) { sim.warpIdx = 8; sim.advance(Math.min(0.5, (300 - (sim.t - t0)) / sim.warpLevel)); }
  assert.ok(Math.abs(sim.t - t0 - 300) < 1e-6);
  // referencia: subpasos de 1 s, cada uno con la referencia del momento
  let r = r0, v = v0;
  for (let k = 0; k < 300; k++) { const o = propagateShipArc(sys, sys.referenceBody(r, t0 + k).id, r, v, t0 + k, t0 + k + 1); r = o.r; v = o.v; }
  // con la Tierra de referencia los 300 s (lo de antes), el marco equivocado del otro lado suma ≈ ½·3·10⁻⁵·150² m
  const fixed = propagateShipArc(sys, 'sol-d', r0, v0, t0, t0 + 300);
  const eNow = len(sub(s.r, r)), eFixed = len(sub(fixed.r, r));
  assert.ok(eNow < 0.05, `cortado en el cruce: ${eNow.toFixed(4)} m`);
  assert.ok(eFixed > 10 * eNow, `con la referencia fija: ${eFixed.toFixed(3)} m`);
});

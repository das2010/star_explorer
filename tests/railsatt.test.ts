// Actitud a gran aceleración temporal: giro libre que conserva energía y momento angular (partición de Lie–Poisson),
// convergencia real del asistente antes de ir sobre rieles, momento angular que pasa a las ruedas en vez de borrarse, y
// actitudes LVLH sostenidas con la navegación de cada subpaso (sin el cuadro de atraso que creaba torque).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { v3, len, sub, add, norm, dot } from '../src/core/vec3.ts';
import type { Vec3 } from '../src/core/vec3.ts';
import { qRotate } from '../src/core/quat.ts';
import type { Quat } from '../src/core/quat.ts';
import { G } from '../src/core/units.ts';
import { stepAttitude, inertia, newShip } from '../src/ship/ship.ts';
import type { ShipState, Actuation } from '../src/ship/ship.ts';
import { SHIP, RCS_VE } from '../src/ship/config.ts';
import { Simulation, WARP_LEVELS } from '../src/sim/simulation.ts';
import type { Catalog } from '../src/universe/universe.ts';

const catalog = JSON.parse(readFileSync(new URL('../src/data/catalog.json', import.meta.url), 'utf8')) as Catalog;
const noAct = (): Actuation => ({ forceBody: v3(), torqueRcs: v3(), torqueWheel: v3(), mdotMain: 0, mdotRcs: 0, thrustMain: 0 });
const Ltot = (s: ShipState) => { const I = inertia(s); return qRotate(s.q, add(v3(I.x * s.w.x, I.y * s.w.y, I.z * s.w.z), s.hw)); };
const Erot = (s: ShipState) => { const I = inertia(s); return 0.5 * (I.x * s.w.x ** 2 + I.y * s.w.y ** 2 + I.z * s.w.z ** 2); };
const DAY = 86400;
const X = (w: number) => WARP_LEVELS.indexOf(w);

// ── Giro libre ──

test('Giro libre: un tumbo cerca del eje intermedio o en un eje cualquiera conserva la energía 10 días a ×10 000 y ×100 000', () => {
  // con el punto medio de antes y subpasos de 0,05 rad: +42 % de energía en un día y ×3 en diez
  for (const w0 of [v3(0.001, 0.05, 0.001), v3(0.03, -0.02, 0.04)]) {
    for (const H of [60, 300]) {
      const s = newShip('x', v3(), v3(), 0);
      s.w = w0;
      const E0 = Erot(s), L0 = Ltot(s);
      let maxE = 0;
      for (let t = 0; t < 10 * DAY; t += H) { stepAttitude(s, noAct(), H, { free: true }); maxE = Math.max(maxE, Math.abs(Erot(s) / E0 - 1)); }
      const dL = len(sub(Ltot(s), L0)) / len(L0);
      assert.ok(maxE < 1e-5, `ω₀ ${JSON.stringify(w0)}, pasos de ${H} s: |ΔE/E| hasta ${maxE.toExponential(2)}`);
      assert.ok(dL < 1e-9, `|ΔL/L| ${dL.toExponential(2)}`);
    }
  }
});

/** K(k) por la media aritmético-geométrica. */
function ellipticK(k2: number): number {
  let a = 1, b = Math.sqrt(1 - k2);
  for (let i = 0; i < 40; i++) { const an = (a + b) / 2; b = Math.sqrt(a * b); a = an; }
  return Math.PI / (2 * a);
}

test('Giro libre: efecto Dzhanibekov con el período analítico (funciones elípticas de Jacobi)', () => {
  const s = newShip('x', v3(), v3(), 0);
  const I = inertia(s);
  // I₁ < I₂ < I₃ = x < y < z: el giro alrededor de y (intermedio) se da vuelta periódicamente
  assert.ok(I.x < I.y && I.y < I.z);
  s.w = v3(0.002, 0.05, 0.0005);
  const Ls = (I.x * s.w.x) ** 2 + (I.y * s.w.y) ** 2 + (I.z * s.w.z) ** 2, E2 = 2 * Erot(s);
  // Landau y Lifshitz, Mecánica §37: con L² > 2E·I₂, ω₂ ∝ sn(τ, k); con L² < 2E·I₂, se intercambian I₁ e I₃
  let [I1, I3] = [I.x, I.z];
  if (Ls < E2 * I.y) [I1, I3] = [I3, I1];
  const lam = Math.sqrt(Math.abs(((I3 - I.y) * (Ls - E2 * I1)) / (I1 * I.y * I3)));
  const k2 = ((I.y - I1) * (E2 * I3 - Ls)) / ((I3 - I.y) * (Ls - E2 * I1));
  const halfT = (2 * ellipticK(k2)) / lam;          // ω_y cambia de signo cada 2K/λ
  const zeros: number[] = [];
  let prev = s.w.y, t = 0;
  const H = 10;                                      // pasos externos cortos sólo para ubicar bien los cruces
  while (zeros.length < 41 && t < 40 * DAY) {
    stepAttitude(s, noAct(), H, { free: true }); t += H;
    if (Math.sign(s.w.y) !== Math.sign(prev)) zeros.push(t - H * (s.w.y / (s.w.y - prev)));
    prev = s.w.y;
  }
  assert.ok(zeros.length >= 41, `vueltas: ${zeros.length}`);
  const Tm = (zeros[zeros.length - 1] - zeros[0]) / (zeros.length - 1);
  assert.ok(Math.abs(Tm / halfT - 1) < 5e-4, `medio período ${Tm.toFixed(1)} s, analítico ${halfT.toFixed(1)} s`);
});

// ── Asistentes sobre rieles ──

/** Simulación con la nave en crucero heliocéntrico, lejos de todo. */
function cruising() {
  const sim = new Simulation(catalog, 41, 'selene');
  const e = sim.u.sys('sol').stateOf('sol-d', sim.t);
  sim.ship.docked = null;
  sim.ship.r = add(e.r, v3(4e9, 0, 0)); sim.ship.v = e.v;
  return sim;
}

test('Rieles: una nave que gira a 0,02 rad/s no pierde su momento angular gratis al pedir ×1000 con un asistente', () => {
  // antes, en un paso a ×1000 el casco quedaba quieto: 96 000 N·m·s (3,8 veces el máximo de las ruedas) sin hidracina
  for (const point of ['killrot', 'hold', 'prograde'] as const) {
    const sim = cruising(), s = sim.ship;
    sim.ap.point = point; sim.ap.holdQ = null;
    s.w = v3(0, 0.02, 0);
    const L0 = len(Ltot(s)), n0 = s.n2h4, t0 = sim.t;
    assert.ok(L0 > 3 * SHIP.wheels.hMax);
    assert.ok(sim.warpLimit().idx <= X(100), `${point}: se permitía ×${WARP_LEVELS[sim.warpLimit().idx]} con la nave girando`);
    assert.match(sim.warpLimit().why, /actitud/);
    sim.warpIdx = X(1000); sim.advance(0.01);
    assert.ok(sim.warpLevel <= 100, `${point}: aceleración temporal ×${sim.warpLevel} con la nave girando`);
    while (sim.t - t0 < 1000) { sim.warpIdx = X(1000); sim.advance(0.1); }
    // lo que ya no está en el casco ni en las ruedas lo sacó el RCS, y cuesta al menos |ΔL| / (brazo mayor · v_e)
    const lost = L0 - len(Ltot(s)), paid = n0 - s.n2h4;
    const minFuel = lost / (Math.max(SHIP.rcs.armPitchYaw, SHIP.rcs.armRoll) * RCS_VE);
    assert.ok(paid >= 0.99 * minFuel, `${point}: ${lost.toFixed(0)} N·m·s quitados con ${paid.toFixed(2)} kg de hidracina (mínimo ${minFuel.toFixed(2)})`);
    assert.ok(len(s.w) < 1e-3, `${point}: el asistente terminó convergiendo (${len(s.w).toExponential(2)} rad/s)`);
  }
});

test('Rieles: el giro residual al entrar en rieles pasa a las ruedas (el momento angular total no cambia)', () => {
  for (const point of ['killrot', 'hold'] as const) {
    const sim = cruising(), s = sim.ship;
    sim.ap.point = point;
    s.w = v3(0, 4e-4, -3e-4);                         // debajo del umbral de convergencia
    if (point === 'hold') sim.ap.holdQ = { ...s.q };
    s.hw = v3(500, 0, 0);
    const L0 = Ltot(s);
    sim.warpIdx = X(100_000); sim.advance(0.05);
    assert.equal(sim.warpLevel, 100_000);
    const dL = len(sub(Ltot(s), L0));
    assert.ok(dL < 1e-5 * len(L0), `${point}: ΔL ${dL.toExponential(2)} N·m·s de ${len(L0).toFixed(0)}`);
    assert.ok(len(s.w) < 1e-12 && len(s.hw) > 500, `${point}: casco quieto, |h| ${len(s.hw).toFixed(0)} N·m·s`);
  }
});

/** Nave en órbita circular de 10 394 km de radio alrededor de la Tierra con un asistente LVLH, ya convergido. */
function lvlh(point: 'radialin' | 'prograde') {
  const sim = new Simulation(catalog, 41, 'selene'), sys = sim.u.sys('sol'), s = sim.ship;
  const b = sys.byId.get('sol-d')!, st = sys.stateOf('sol-d', sim.t), R = 10_394e3, mu = G * b.mass;
  s.docked = null;
  s.r = add(st.r, v3(R, 0, 0)); s.v = add(st.v, v3(0, Math.sqrt(mu / R), 0));
  sim.ap.point = point;
  const tg = (sim as unknown as { railsTarget(t: number): { q: Quat; w: Vec3 } }).railsTarget(sim.t);
  s.q = tg.q; s.w = tg.w; s.hw = v3();
  return { sim, n: Math.sqrt(mu / R ** 3) };
}

test('Rieles: radial adentro y prógrado en órbita circular no cargan las ruedas, a 10 o a 60 cuadros por segundo', () => {
  // antes la actitud iba un cuadro atrasada: 260 N·m·s a 60 FPS y 1555 a 10 FPS en 3 h a ×1000
  for (const point of ['radialin', 'prograde'] as const) {
    for (const fps of [10, 60]) {
      const { sim, n } = lvlh(point), s = sim.ship, t0 = sim.t;
      assert.equal(sim.attitudeUnsettled(), null);
      // la velocidad angular del blanco es la del marco orbital, n alrededor de la normal (eje z de la nave)
      assert.ok(Math.abs(s.w.z / n - 1) < 1e-3 && Math.hypot(s.w.x, s.w.y) < 1e-3 * n, `ω ${JSON.stringify(s.w)}, n ${n.toExponential(3)}`);
      while (sim.t - t0 < 3 * 3600) { sim.warpIdx = X(1000); sim.advance(1 / fps); }
      assert.equal(sim.warpLevel, 1000);
      assert.ok(len(s.hw) < 20, `${point} a ${fps} FPS: |h| ${len(s.hw).toFixed(1)} N·m·s`);
    }
  }
});

test('Rieles: manteniendo una actitud inclinada, las ruedas se cargan sobre rieles igual que integrando a ×100', () => {
  // la vertical a 45° del eje x en el plano de la órbita: el gradiente gravitatorio es máximo y la órbita lo hace variar
  const hw: number[] = [];
  for (const w of [100, 1000]) {
    const { sim } = lvlh('radialin'), s = sim.ship, t0 = sim.t;
    const rq = (q: Quat, a: number): Quat => ({ w: q.w * Math.cos(a / 2) - q.z * Math.sin(a / 2), x: q.x * Math.cos(a / 2) + q.y * Math.sin(a / 2), y: q.y * Math.cos(a / 2) - q.x * Math.sin(a / 2), z: q.w * Math.sin(a / 2) + q.z * Math.cos(a / 2) });
    s.q = rq(s.q, Math.PI / 4); s.w = v3();
    sim.ap.point = 'hold'; sim.ap.holdQ = { ...s.q };
    while (sim.t - t0 < 1200 - 1e-6) { sim.warpIdx = X(w); sim.advance(Math.min(0.1, (1200 - (sim.t - t0)) / w)); }
    assert.equal(sim.warpLevel, w);
    hw.push(len(s.hw));
  }
  assert.ok(hw[0] > 1000 && Math.abs(hw[1] / hw[0] - 1) < 0.03, `|h| integrado ${hw[0].toFixed(0)} N·m·s, sobre rieles ${hw[1].toFixed(0)}`);
});

test('Rieles: en la muestra del salto de tiempo (pasos de 300 s) radial adentro apunta al centro, y al final del salto también', () => {
  const { sim } = lvlh('radialin'), s = sim.ship;
  const earth = () => sim.u.sys('sol').stateOf('sol-d', sim.t).r;
  const errDeg = () => Math.acos(Math.min(1, dot(qRotate(s.q, v3(1, 0, 0)), norm(sub(earth(), s.r))))) * 180 / Math.PI;
  let worst = 0;
  const step = (sim as unknown as { step(h: number): void }).step.bind(sim);
  for (let k = 0; k < 72; k++) { step(300); worst = Math.max(worst, errDeg()); }
  assert.ok(worst < 1, `error de apuntado en la muestra: hasta ${worst.toFixed(2)}° (antes, más de 10°)`);
  assert.ok(len(s.hw) < 50, `|h| ${len(s.hw).toFixed(1)} N·m·s`);
  assert.equal(sim.timeSkip(sim.t + 5 * DAY, 'prueba'), true, sim.log.at(-1)?.text);
  assert.ok(errDeg() < 1, `al final del salto: ${errDeg().toFixed(2)}°`);
});

test('Rieles: sin ruedas ni RCS la actitud no se sostiene gratis; el asistente se desconecta y la nave gira libre', () => {
  const { sim } = lvlh('radialin'), s = sim.ship;
  s.components.wheels.status = 'falla'; s.components.rcs.status = 'falla';
  const L0 = Ltot(s);
  const step = (sim as unknown as { step(h: number): void }).step.bind(sim);
  step(10);
  // en el equilibrio el torque es nulo: el casco lleva el momento angular del marco orbital y la actitud se sostiene
  assert.ok(len(sub(Ltot(s), L0)) < 1e-6 * len(L0));
  assert.equal(sim.ap.point, 'radialin');
  // con un giro de más que nada puede absorber, el momento angular queda en el casco y el asistente se desconecta
  s.w = add(s.w, v3(0, 0.003, 0));
  const L1 = Ltot(s);
  step(10);
  assert.ok(len(sub(Ltot(s), L1)) < 1e-6 * len(L1), 'el momento angular no se borra');
  assert.ok(Math.abs(s.w.y - 0.003) < 1e-4, `sigue girando: ${JSON.stringify(s.w)}`);
  assert.equal(sim.ap.point, 'off');
  assert.ok(sim.log.some(l => /queda girando libre/.test(l.text)));
  // y la aceleración temporal no queda trabada esperando una convergencia imposible
  assert.equal(sim.attitudeUnsettled(), null);
});

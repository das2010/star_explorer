// Tensor de inercia de la Albatros con la cuna incompleta: cada desmontable en su puesto (no el promedio axisimétrico),
// ejes principales y la dinámica del giro con productos de inercia.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { v3, len, sub, add, scale, dot } from '../src/core/vec3.ts';
import type { Vec3 } from '../src/core/vec3.ts';
import { qRotate } from '../src/core/quat.ts';
import { Simulation } from '../src/sim/simulation.ts';
import { inertia, inertiaMul, inertiaSolve, principalAxes, stepAttitude } from '../src/ship/ship.ts';
import type { ShipState, Actuation } from '../src/ship/ship.ts';
import { SHIP } from '../src/ship/config.ts';
import type { Catalog } from '../src/universe/universe.ts';

const catalog = JSON.parse(readFileSync(new URL('../src/data/catalog.json', import.meta.url), 'utf8')) as Catalog;
const noAct = (): Actuation => ({ forceBody: v3(), torqueRcs: v3(), torqueWheel: v3(), mdotMain: 0, mdotRcs: 0, thrustMain: 0 });
const Lin = (s: ShipState) => qRotate(s.q, add(inertiaMul(inertia(s), s.w), s.hw));
const Erot = (s: ShipState) => 0.5 * dot(s.w, inertiaMul(inertia(s), s.w));

/** Albatros con los tanques llenos de los puestos dados. */
function albatros(slots: number[]) {
  const sim = new Simulation(catalog, 41, 'selene', 'albatros');
  sim.ship.tanks = slots.map(() => SHIP.dropTank.lh2);
  sim.ship.tankSlots = slots.slice();
  return sim.ship;
}

test('Inercia: con la cuna llena o vacía es axisimétrica; con un par, el tensor de Steiner de ese par (no el promedio)', () => {
  const full = inertia(albatros([...Array(12).keys()])), none = inertia(albatros([]));
  assert.ok(Math.abs(full.y / full.z - 1) < 1e-12 && Math.abs(full.yz) < 1e-6 * full.y, 'cuna llena');
  assert.ok(none.y === none.z && none.yz === 0, 'sin tanques');
  // un par opuesto (puestos 0 y 1: rayos 0 y 6, a 15° y 195°): geometría directa de los dos cilindros
  const two = inertia(albatros([0, 1]));
  const m = SHIP.dropTank.lh2 + SHIP.dropTank.dry, R = 10.5, a = 2.57, Lc = 32, x = 1, ang = 15 * Math.PI / 180;
  const own = { roll: m * a * a / 2, tr: m * (Lc * Lc / 12 + a * a / 4) };
  const yT = R * Math.cos(ang), zT = R * Math.sin(ang);
  const geo = {
    x: none.x + 2 * (own.roll + m * R * R),
    y: none.y + 2 * (own.tr + m * (x * x + zT * zT)),
    z: none.z + 2 * (own.tr + m * (x * x + yT * yT)),
    yz: -2 * m * yT * zT,
  };
  for (const k of ['x', 'y', 'z', 'yz'] as const) assert.ok(Math.abs(two[k] - geo[k]) < 1e-9 * Math.abs(geo.x), `${k}: ${two[k].toExponential(4)} contra ${geo[k].toExponential(4)}`);
  // ≈ 11 % de diferencia entre los dos momentos transversales principales (antes, iguales)
  const P = principalAxes(two);
  assert.ok(Math.abs(P.I.y - P.I.z) / Math.max(P.I.y, P.I.z) > 0.1, `momentos principales transversales ${P.I.y.toExponential(3)} y ${P.I.z.toExponential(3)}`);
});

test('Inercia: ejes principales e inversa del tensor', () => {
  const I = inertia(albatros([2, 3, 6, 7]));   // dos pares: rayos 3/9 y 4/10
  assert.ok(I.yz !== 0);
  const P = principalAxes(I);
  // e_y' = (0, c, s) y e_z' = (0, −s, c) son autovectores con los momentos principales
  for (const [e, l] of [[v3(0, P.c, P.s), P.I.y], [v3(0, -P.s, P.c), P.I.z]] as [Vec3, number][]) {
    const Je = inertiaMul(I, e);
    assert.ok(len(sub(Je, scale(e, l))) < 1e-9 * l, `autovector: ${len(sub(Je, scale(e, l))).toExponential(2)}`);
  }
  const L = v3(3e5, -2e5, 7e5), w = inertiaSolve(I, L);
  assert.ok(len(sub(inertiaMul(I, w), L)) < 1e-9 * len(L));
});

test('Giro con productos de inercia: alrededor de un eje principal es estacionario; alrededor del eje y de la nave, no', () => {
  const s = albatros([0, 1]), I = inertia(s), P = principalAxes(I);
  const e = v3(0, P.c, P.s);      // eje principal transversal (girado ≈ 15° del eje y de la nave)
  s.w = scale(e, 0.01);
  for (let k = 0; k < 100; k++) stepAttitude(s, noAct(), 10);
  assert.ok(len(sub(s.w, scale(e, 0.01))) < 1e-9, `ω en ejes nave se mantiene: ${JSON.stringify(s.w)}`);
  const q = albatros([0, 1]);
  q.w = v3(0, 0.01, 0);
  const L0 = Lin(q), E0 = Erot(q);
  let wob = 0;
  for (let k = 0; k < 2000; k++) { stepAttitude(q, noAct(), 1); wob = Math.max(wob, len(sub(q.w, v3(0, 0.01, 0)))); }
  // con el promedio de antes (I diagonal), ω = 0,01·y era estacionario: ahora el eje de giro bambolea alrededor de L
  assert.ok(wob > 1e-4, `bamboleo de ω: ${wob.toExponential(2)} rad/s`);
  assert.ok(len(sub(Lin(q), L0)) < 1e-9 * len(L0), 'conserva el momento angular inercial (con el tensor completo)');
  assert.ok(Math.abs(Erot(q) / E0 - 1) < 1e-6, `y la energía: ${(Erot(q) / E0 - 1).toExponential(2)}`);
});

test('Giro libre con productos de inercia a paso largo: |L| exacto y energía acotada', () => {
  const s = albatros([4, 5]);
  s.w = v3(0.002, 0.01, -0.004);
  const L0 = Lin(s), E0 = Erot(s);
  let maxE = 0;
  for (let t = 0; t < 2 * 86400; t += 300) { stepAttitude(s, noAct(), 300, { free: true }); maxE = Math.max(maxE, Math.abs(Erot(s) / E0 - 1)); }
  assert.ok(len(sub(Lin(s), L0)) < 1e-9 * len(L0));
  assert.ok(maxE < 1e-5, `|ΔE/E| hasta ${maxE.toExponential(2)}`);
});

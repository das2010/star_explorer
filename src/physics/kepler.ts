// Mecánica kepleriana: elementos ↔ estado y propagación (variables universales).
import type { Vec3 } from '../core/vec3.ts';
import { v3, add, sub, scale, dot, cross, len, norm } from '../core/vec3.ts';

export interface Elements {
  a: number;      // semieje mayor (m); negativo para hiperbólicas
  e: number;      // excentricidad
  i: number;      // inclinación (rad) respecto del plano de referencia
  raan: number;   // longitud del nodo ascendente (rad)
  argp: number;   // argumento del periapsis (rad)
  M0: number;     // anomalía media en la época (rad)
  epoch: number;  // s (tiempo MT)
  mu: number;     // G(M_padre + m) (m³/s²)
}

export interface State { r: Vec3; v: Vec3 }

const TWO_PI = Math.PI * 2;
export const wrapAngle = (a: number) => ((a % TWO_PI) + TWO_PI) % TWO_PI;

/** Resuelve la ecuación de Kepler M = E − e sin E (elíptica). */
export function solveKeplerE(M: number, e: number): number {
  M = wrapAngle(M);
  let E = e < 0.8 ? M : Math.PI;
  for (let k = 0; k < 50; k++) {
    const f = E - e * Math.sin(E) - M;
    const fp = 1 - e * Math.cos(E);
    const dE = -f / fp;
    E += dE;
    if (Math.abs(dE) < 1e-14) break;
  }
  return E;
}

/** Rota un vector del plano orbital (perifocal) al marco de referencia. */
function perifocalToRef(x: number, y: number, el: Elements): Vec3 {
  const cO = Math.cos(el.raan), sO = Math.sin(el.raan);
  const cw = Math.cos(el.argp), sw = Math.sin(el.argp);
  const ci = Math.cos(el.i), si = Math.sin(el.i);
  const r11 = cO * cw - sO * sw * ci, r12 = -cO * sw - sO * cw * ci;
  const r21 = sO * cw + cO * sw * ci, r22 = -sO * sw + cO * cw * ci;
  const r31 = sw * si, r32 = cw * si;
  return v3(r11 * x + r12 * y, r21 * x + r22 * y, r31 * x + r32 * y);
}

export const meanMotion = (el: Elements) => Math.sqrt(el.mu / Math.abs(el.a * el.a * el.a));
export const period = (el: Elements) => (el.a > 0 ? TWO_PI / meanMotion(el) : Infinity);

/** Estado relativo al padre en el tiempo t (sólo órbitas elípticas: cuerpos sobre rieles). */
export function stateAt(el: Elements, t: number): State {
  const n = meanMotion(el);
  const M = el.M0 + n * (t - el.epoch);
  const E = solveKeplerE(M, el.e);
  const cE = Math.cos(E), sE = Math.sin(E);
  const b = el.a * Math.sqrt(1 - el.e * el.e);
  const x = el.a * (cE - el.e);
  const y = b * sE;
  const rr = el.a * (1 - el.e * cE);
  const vx = (-el.a * n * sE * el.a) / rr;
  const vy = (b * n * cE * el.a) / rr;
  return { r: perifocalToRef(x, y, el), v: perifocalToRef(vx, vy, el) };
}

export const positionAt = (el: Elements, t: number): Vec3 => stateAt(el, t).r;

/** Elementos osculadores desde un estado (sirve para elípticas e hiperbólicas). */
export function elementsFromState(s: State, mu: number, epoch: number): Elements {
  const r = s.r, v = s.v;
  const rl = len(r);
  const h = cross(r, v);
  const hl = len(h);
  const nvec = v3(-h.y, h.x, 0);
  const nl = len(nvec);
  const evec = sub(scale(cross(v, h), 1 / mu), scale(r, 1 / rl));
  const e = len(evec);
  const energy = dot(v, v) / 2 - mu / rl;
  const a = Math.abs(energy) > 1e-30 ? -mu / (2 * energy) : Infinity;
  const i = hl > 0 ? Math.acos(Math.max(-1, Math.min(1, h.z / hl))) : 0;
  let raan = nl > 1e-12 ? Math.acos(Math.max(-1, Math.min(1, nvec.x / nl))) : 0;
  if (nvec.y < 0) raan = TWO_PI - raan;
  let argp: number;
  if (nl > 1e-12 && e > 1e-10) {
    argp = Math.acos(Math.max(-1, Math.min(1, dot(nvec, evec) / (nl * e))));
    if (evec.z < 0) argp = TWO_PI - argp;
  } else if (e > 1e-10) {
    argp = Math.atan2(evec.y, evec.x);
    if (h.z < 0) argp = TWO_PI - argp;
  } else argp = 0;
  // anomalía verdadera
  let nu: number;
  if (e > 1e-10) {
    nu = Math.acos(Math.max(-1, Math.min(1, dot(evec, r) / (e * rl))));
    if (dot(r, v) < 0) nu = TWO_PI - nu;
  } else {
    const ref = nl > 1e-12 ? norm(nvec) : v3(1, 0, 0);
    nu = Math.acos(Math.max(-1, Math.min(1, dot(ref, r) / rl)));
    if (dot(cross(ref, r), h) < 0) nu = TWO_PI - nu;
  }
  let M0: number;
  if (e < 1) {
    const E = 2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(nu / 2), Math.sqrt(1 + e) * Math.cos(nu / 2));
    M0 = wrapAngle(E - e * Math.sin(E));
  } else {
    const H = 2 * Math.atanh(Math.sqrt((e - 1) / (e + 1)) * Math.tan(nu / 2));
    M0 = e * Math.sinh(H) - H;
  }
  return { a, e, i, raan: wrapAngle(raan), argp: wrapAngle(argp), M0, epoch, mu };
}

/** Funciones de Stumpff. */
function stumpC(z: number) {
  if (z > 1e-6) return (1 - Math.cos(Math.sqrt(z))) / z;
  if (z < -1e-6) return (Math.cosh(Math.sqrt(-z)) - 1) / -z;
  return 1 / 2 - z / 24 + (z * z) / 720;
}
function stumpS(z: number) {
  if (z > 1e-6) { const s = Math.sqrt(z); return (s - Math.sin(s)) / (s * s * s); }
  if (z < -1e-6) { const s = Math.sqrt(-z); return (Math.sinh(s) - s) / (s * s * s); }
  return 1 / 6 - z / 120 + (z * z) / 5040;
}

/** Propaga un estado kepleriano dt segundos (cualquier cónica). */
export function propagate(s: State, mu: number, dt: number): State {
  if (dt === 0) return { r: { ...s.r }, v: { ...s.v } };
  const r0 = len(s.r), v0 = len(s.v);
  const vr0 = dot(s.r, s.v) / r0;
  const alpha = 2 / r0 - (v0 * v0) / mu;
  const sqmu = Math.sqrt(mu);
  let x = alpha > 1e-12 ? sqmu * dt * alpha : Math.sign(dt) * Math.sqrt(Math.abs(alpha) > 1e-12 ? -1 / alpha : r0) * 0.5;
  if (!Number.isFinite(x)) x = sqmu * Math.abs(alpha) * dt;
  for (let k = 0; k < 100; k++) {
    const z = alpha * x * x;
    const C = stumpC(z), S = stumpS(z);
    const F = (r0 * vr0 / sqmu) * x * x * C + (1 - alpha * r0) * x * x * x * S + r0 * x - sqmu * dt;
    const dF = (r0 * vr0 / sqmu) * x * (1 - alpha * x * x * S) + (1 - alpha * r0) * x * x * C + r0;
    const dx = F / dF;
    x -= dx;
    if (Math.abs(dx) < 1e-9 * Math.max(1, Math.abs(x))) break;
  }
  const z = alpha * x * x;
  const C = stumpC(z), S = stumpS(z);
  const f = 1 - (x * x / r0) * C;
  const g = dt - (x * x * x / sqmu) * S;
  const r = add(scale(s.r, f), scale(s.v, g));
  const rl = len(r);
  const fd = (sqmu / (rl * r0)) * (alpha * x * x * x * S - x);
  const gd = 1 - (x * x / rl) * C;
  const v = add(scale(s.r, fd), scale(s.v, gd));
  return { r, v };
}

/** Parámetros útiles de una órbita relativa a un cuerpo. */
export function orbitSummary(s: State, mu: number) {
  const rl = len(s.r);
  const energy = dot(s.v, s.v) / 2 - mu / rl;
  const h = cross(s.r, s.v);
  const hl = len(h);
  const e = Math.sqrt(Math.max(0, 1 + (2 * energy * hl * hl) / (mu * mu)));
  const a = -mu / (2 * energy);
  const p = (hl * hl) / mu;
  const rp = p / (1 + e);
  const ra = e < 1 ? p / (1 - e) : Infinity;
  const T = e < 1 ? TWO_PI * Math.sqrt(a * a * a / mu) : Infinity;
  return { energy, a, e, rp, ra, T, h: hl, bound: energy < 0 };
}

/** Tiempo hasta la próxima anomalía verdadera nu (elíptica), desde el estado s. */
export function timeToTrueAnomaly(s: State, mu: number, nuTarget: number): number {
  const el = elementsFromState(s, mu, 0);
  if (el.e >= 1) return Infinity;
  const e = el.e;
  const E = 2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(nuTarget / 2), Math.sqrt(1 + e) * Math.cos(nuTarget / 2));
  const Mt = wrapAngle(E - e * Math.sin(E));
  const n = meanMotion(el);
  return wrapAngle(Mt - el.M0) / n;
}

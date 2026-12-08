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

/** Matriz perifocal → referencia de unos elementos, con los ángulos con que se calculó. */
type PeriRot = { i: number; raan: number; argp: number; r11: number; r12: number; r21: number; r22: number; r31: number; r32: number };
const periCache = new WeakMap<Elements, PeriRot>();

/**
 * Rota un vector del plano orbital (perifocal) al marco de referencia. Los cuerpos sobre rieles piden su estado decenas
 * de veces por cuadro con los mismos elementos: la matriz (seis senos y cosenos) se guarda por objeto de elementos y se
 * rehace si cambió alguno de sus tres ángulos. Los coeficientes son los mismos números: el resultado no cambia.
 */
function perifocalToRef(x: number, y: number, el: Elements): Vec3 {
  let m = periCache.get(el);
  if (!m || m.i !== el.i || m.raan !== el.raan || m.argp !== el.argp) {
    const cO = Math.cos(el.raan), sO = Math.sin(el.raan);
    const cw = Math.cos(el.argp), sw = Math.sin(el.argp);
    const ci = Math.cos(el.i), si = Math.sin(el.i);
    m = {
      i: el.i, raan: el.raan, argp: el.argp,
      r11: cO * cw - sO * sw * ci, r12: -cO * sw - sO * cw * ci,
      r21: sO * cw + cO * sw * ci, r22: -sO * sw + cO * cw * ci,
      r31: sw * si, r32: cw * si,
    };
    periCache.set(el, m);
  }
  return v3(m.r11 * x + m.r12 * y, m.r21 * x + m.r22 * y, m.r31 * x + m.r32 * y);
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

/**
 * Anomalía universal x de la ecuación de Kepler universal F(x) = 0 tras dt segundos. F crece monótonamente con x
 * (dF/dx = r > 0) y F(0) = −√μ·dt: la raíz tiene el signo de dt y se puede encerrar. Newton con salvaguarda de
 * bisección: el Newton puro divergía en hipérbolas de más de un día (sobrevuelos, escapes) y devolvía NaN o 10¹⁰⁰ m.
 */
function universalAnomaly(r0: number, vr0: number, alpha: number, mu: number, dt: number): number {
  const sqmu = Math.sqrt(mu), k0 = (r0 * vr0) / sqmu, k1 = 1 - alpha * r0;
  const F = (x: number) => {
    const z = alpha * x * x, f = k0 * x * x * stumpC(z) + k1 * x * x * x * stumpS(z) + r0 * x - sqmu * dt;
    // el desborde (cosh de más de 710) sólo ocurre muy pasada la raíz: del lado de x, F es positiva si x > 0
    return Number.isFinite(f) ? f : (x > 0 ? Infinity : -Infinity);
  };
  const dF = (x: number) => { const z = alpha * x * x; return k0 * x * (1 - z * stumpS(z)) + k1 * x * x * stumpC(z) + r0; };
  const sg = Math.sign(dt);
  // primera estimación (Vallado): elíptica, hiperbólica o, cerca de la parábola, la de tiempo corto
  let x = sqmu * dt / r0;
  if (alpha * r0 > 1e-9) x = sqmu * dt * alpha;
  else if (alpha * r0 < -1e-9) {
    const a = 1 / alpha;
    const xh = sg * Math.sqrt(-a) * Math.log((-2 * mu * alpha * dt) / (r0 * vr0 + sg * Math.sqrt(-mu * a) * (1 - r0 * alpha)));
    if (Number.isFinite(xh) && xh * sg > 0) x = xh;
  }
  // intervalo [lo, hi] que encierra la raíz
  let lo = sg > 0 ? 0 : x, hi = sg > 0 ? x : 0;
  if (sg > 0) { for (let k = 0; k < 400 && F(hi) < 0; k++) { lo = hi; hi *= 2; } }
  else { for (let k = 0; k < 400 && F(lo) > 0; k++) { hi = lo; lo *= 2; } }
  if (!(x > lo && x < hi)) x = 0.5 * (lo + hi);
  for (let k = 0; k < 200; k++) {
    const f = F(x);
    if (f === 0) return x;
    if (f < 0) lo = x; else hi = x;
    let xn = x - f / dF(x);
    if (!(xn > lo && xn < hi)) xn = 0.5 * (lo + hi);
    const dx = xn - x;
    x = xn;
    if (Math.abs(dx) <= 1e-13 * Math.max(1, Math.abs(x)) || hi - lo <= 1e-13 * Math.max(1, Math.abs(x))) break;
  }
  return x;
}

/** Propaga un estado kepleriano dt segundos (cualquier cónica). */
export function propagate(s: State, mu: number, dt: number): State {
  if (dt === 0) return { r: { ...s.r }, v: { ...s.v } };
  const r0 = len(s.r), v0 = len(s.v);
  const vr0 = dot(s.r, s.v) / r0;
  const alpha = 2 / r0 - (v0 * v0) / mu;
  const sqmu = Math.sqrt(mu);
  const x = universalAnomaly(r0, vr0, alpha, mu, dt);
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

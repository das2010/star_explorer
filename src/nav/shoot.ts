// Saltos cortos por disparo numérico (para llegar a un depósito en un punto de Lagrange). Cerca del L1 de un par
// planeta–luna la gravedad de la luna pesa tanto como la marea del planeta: ni un arco kepleriano alrededor del planeta
// ni las ecuaciones de Clohessy-Wiltshire (que suponen al objetivo en una órbita kepleriana) sirven a esa escala. Acá se
// integra el movimiento relativo a un cuerpo R con el modelo de navegación, como lo hace la simulación (la atracción de R
// más las mareas reales de los demás cuerpos), y se ajusta la velocidad de salida por Newton hasta caer en el punto
// buscado a la hora buscada.
import type { Vec3 } from '../core/vec3.ts';
import { v3, add, sub, len, cross, dot, scale } from '../core/vec3.ts';
import { dopri5Integrate } from '../physics/integrators.ts';
import type { Deriv } from '../physics/integrators.ts';
import { lambert } from '../physics/lambert.ts';
import type { KnowledgeBase } from './knowledge.ts';
import { modelBodies } from './planner.ts';
import { G } from '../core/units.ts';

/** Referencia de un cuerpo cualquiera (posición, velocidad y μ según el modelo). */
export function bodyRef(kb: KnowledgeBase, sid: string, id: string, t: number): { id: string; name: string; p: Vec3; v: Vec3; mu: number } | null {
  const tr = kb.tracks.get(id), p = kb.predict(id, t);
  if (!tr || !p) return null;
  const mu = tr.kind === 'star' ? G * (kb.starMass.get(sid)?.v ?? 0) : G * (tr.mass?.v ?? 0);
  return { id, name: tr.name, p: p.r, v: p.v, mu };
}

/**
 * Derivada del movimiento relativo a R (cuerpo `refId`) con el modelo: atracción de R y mareas reales de los demás (como
 * la simulación). Sólo los cuerpos con marea apreciable sobre R (para la Tierra, el Sol y la Luna: Júpiter suma 10⁻¹⁰
 * m/s²), leídos cada 10 min y extrapolados con su velocidad (la Luna se aparta ≈ 100 m en ese lapso). `tide` escala las
 * mareas (para la continuación del disparo).
 */
export function relDeriv(kb: KnowledgeBase, sid: string, refId: string, t0: number, tide = 1): Deriv {
  const all0 = modelBodies(kb, sid, t0), R0 = all0.find(x => x.id === refId);
  const keep = all0.filter(b => b.id === refId || (R0 && (2 * b.mu * 1e8) / len(sub(b.p, R0.p)) ** 3 > 1e-8)).map(b => ({ id: b.id, mu: b.mu }));
  let cache: { t: number; b: { id: string; mu: number; p: Vec3; v: Vec3 }[]; R: { p: Vec3; v: Vec3 } | undefined } = { t: NaN, b: [], R: undefined };
  const bodies = (tt: number) => {
    if (!(Math.abs(tt - cache.t) <= 600)) {
      const b = keep.map(k => { const p = kb.predict(k.id, tt); return p ? { id: k.id, mu: k.mu, p: p.r, v: p.v } : null; }).filter((x): x is { id: string; mu: number; p: Vec3; v: Vec3 } => !!x);
      cache = { t: tt, b, R: b.find(x => x.id === refId) };
    }
    return cache;
  };
  return (tt, y, out) => {
    const c = bodies(tt), dt = tt - c.t, R = c.R;
    const Rx = R ? R.p.x + R.v.x * dt : 0, Ry = R ? R.p.y + R.v.y * dt : 0, Rz = R ? R.p.z + R.v.z * dt : 0;
    const x = y[0] + Rx, yy = y[1] + Ry, z = y[2] + Rz;
    let ax = 0, ay = 0, az = 0;
    for (const b of c.b) {
      const bx = b.p.x + b.v.x * dt, by = b.p.y + b.v.y * dt, bz = b.p.z + b.v.z * dt;
      const w = b.id === refId ? 1 : tide;
      const dx = bx - x, dy = by - yy, dz = bz - z, r2 = dx * dx + dy * dy + dz * dz, k = (w * b.mu) / (r2 * Math.sqrt(r2));
      ax += dx * k; ay += dy * k; az += dz * k;
      if (b.id !== refId) {
        // marea: menos lo que esa misma atracción le da a R
        const ex = bx - Rx, ey = by - Ry, ez = bz - Rz, e2 = ex * ex + ey * ey + ez * ez, kr = (w * b.mu) / (e2 * Math.sqrt(e2));
        ax -= ex * kr; ay -= ey * kr; az -= ez * kr;
      }
    }
    out[0] = y[3]; out[1] = y[4]; out[2] = y[5]; out[3] = ax; out[4] = ay; out[5] = az;
  };
}

const OPTS = (span: number) => ({ atol: Float64Array.from([0.5, 0.5, 0.5, 1e-5, 1e-5, 1e-5]), rtol: 1e-9, hInit: 30, hMax: Math.max(60, Math.abs(span) / 40), hMin: 1e-3 });
const toY = (s: { r: Vec3; v: Vec3 }) => Float64Array.from([s.r.x, s.r.y, s.r.z, s.v.x, s.v.y, s.v.z]);
const fromY = (y: Float64Array) => ({ r: v3(y[0], y[1], y[2]), v: v3(y[3], y[4], y[5]) });

/** Propagación del estado relativo a R con el modelo (ver `relDeriv`). */
export function propagateRel(kb: KnowledgeBase, sid: string, refId: string, y0: { r: Vec3; v: Vec3 }, t0: number, t1: number, tide = 1): { r: Vec3; v: Vec3 } {
  if (t1 === t0) return y0;
  return fromY(dopri5Integrate(relDeriv(kb, sid, refId, t0, tide), t0, toY(y0), t1, OPTS(t1 - t0)).y);
}

/**
 * Caída hasta el próximo periastro con el modelo: integra por tramos de 30 min hasta que la distancia deja de bajar y
 * afina la hora (±30 s). Null si no llega antes de tMax.
 */
export function fallPeri(kb: KnowledgeBase, sid: string, refId: string, y0: { r: Vec3; v: Vec3 }, t0: number, tMax: number): { t: number; r: Vec3; v: Vec3; rp: number } | null {
  const f = relDeriv(kb, sid, refId, t0);
  let y: Float64Array = toY(y0), t = t0;
  const rv = (yy: Float64Array) => yy[0] * yy[3] + yy[1] * yy[4] + yy[2] * yy[5];
  let falling = rv(y) < 0;
  while (t < tMax) {
    const h = Math.min(1800, tMax - t), yn = dopri5Integrate(f, t, y, t + h, OPTS(h)).y;
    if (falling && rv(yn) >= 0) {
      // el periastro quedó en este tramo: bisección
      let lo = 0, hi = h, ylo: Float64Array = y;
      while (hi - lo > 30) {
        const m = (lo + hi) / 2, ym = dopri5Integrate(f, t + lo, ylo, t + m, OPTS(m - lo)).y;
        if (rv(ym) < 0) { lo = m; ylo = ym; } else hi = m;
      }
      const st = fromY(ylo);
      return { t: t + lo, r: st.r, v: st.v, rp: len(st.r) };
    }
    if (rv(yn) < 0) falling = true;
    y = yn; t += h;
  }
  return null;
}

/**
 * Bajada del periastro desde una órbita alta junto a una luna (salir de un depósito en su L1): para cada hora de encendido
 * candidata se simula la caída con el modelo (la luna desvía decenas de grados la línea de ápsides) y se ajusta el
 * encendido tangencial para que el periastro real quede a rpL; se elige la hora cuyo periastro queda a ν∞ antes de la
 * asíntota de salida `sh` (en el plano que la contiene). `stateAt(t)`: estado de la nave relativo a R a esa hora.
 */
export function designFall(kb: KnowledgeBase, sid: string, refId: string, mu: number, stateAt: (t: number) => { r: Vec3; v: Vec3 } | null, tLs: number[], rpL: number, sh: Vec3, nuInf: number): { tL: number; dv: Vec3; tPeri: number; pDir: Vec3; rp: number; err: number } | null {
  let best: { tL: number; dv: Vec3; tPeri: number; pDir: Vec3; rp: number; err: number } | null = null;
  for (const tL of tLs) {
    const s0 = stateAt(tL);
    if (!s0) continue;
    const r = len(s0.r), rh = scale(s0.r, 1 / r), n0 = cross(scale(rh, -1), sh);
    const n = len(n0) > 0.05 ? scale(n0, 1 / len(n0)) : scale(cross(s0.r, s0.v), 1 / len(cross(s0.r, s0.v)));
    const th = cross(n, rh);
    const halfT = Math.PI * Math.sqrt(((rpL + r) / 2) ** 3 / mu);
    let vt = Math.sqrt((2 * mu * rpL) / (r * (r + rpL)));
    let pts: { vt: number; rp: number }[] = [], fin: ReturnType<typeof fallPeri> = null;
    for (let it = 0; it < 4; it++) {
      fin = fallPeri(kb, sid, refId, { r: s0.r, v: scale(th, vt) }, tL, tL + 1.6 * halfT);
      if (!fin) break;
      pts.push({ vt, rp: fin.rp });
      if (Math.abs(fin.rp - rpL) < 0.03 * rpL) break;
      // secante sobre la velocidad tangencial (rp crece con ella)
      if (pts.length < 2) vt *= fin.rp > rpL ? 0.97 : 1.03;
      else { const [a, b] = pts.slice(-2); vt = b.vt + ((rpL - b.rp) * (b.vt - a.vt)) / ((b.rp - a.rp) || 1); }
      if (!(vt > 0)) break;
    }
    if (!fin) continue;
    const pDir = scale(fin.r, 1 / fin.rp);
    const err = Math.abs(Math.acos(Math.max(-1, Math.min(1, dot(pDir, sh)))) - nuInf) + Math.abs(fin.rp - rpL) / rpL;
    if (!best || err < best.err) best = { tL, dv: sub(scale(th, vt), s0.v), tPeri: fin.t, pDir, rp: fin.rp, err };
    pts = [];
  }
  return best;
}

/**
 * Salto de `ship` (estado relativo a R en tB, ya después de la deriva hasta el encendido) al punto `target(t)` (relativo
 * a R) en tArr. Devuelve la velocidad que hace falta en tB, la de llegada y el error final (m), o null si no converge.
 * Arranca del arco de Lambert alrededor de R.
 */
export function shootHop(kb: KnowledgeBase, sid: string, refId: string, mu: number, ship: { r: Vec3; v: Vec3 }, tB: number, tArr: number, target: (t: number) => Vec3, normal?: Vec3): { v1: Vec3; vArr: Vec3; miss: number } | null {
  const goal = target(tArr), tol = Math.max(50, 1e-4 * len(sub(goal, ship.r)));
  const lam = lambert(ship.r, goal, tArr - tB, mu, normal ?? cross(ship.r, ship.v));
  /** Newton con las mareas al `tide` de su valor, desde v0: la velocidad, la de llegada y el error. */
  const newton = (v0: Vec3, tide: number): { v: Vec3; res: { r: Vec3; v: Vec3 }; err: number } => {
    let v = v0;
    const run = (vv: Vec3) => propagateRel(kb, sid, refId, { r: ship.r, v: vv }, tB, tArr, tide);
    let res = run(v), err = sub(res.r, goal);
    for (let it = 0; it < 30 && len(err) > 2; it++) {
      // jacobiano por diferencias finitas
      const h = 0.05, J: number[][] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
      for (let j = 0; j < 3; j++) {
        const dv = v3(j === 0 ? h : 0, j === 1 ? h : 0, j === 2 ? h : 0), r2 = run(add(v, dv)).r;
        J[0][j] = (r2.x - res.r.x) / h; J[1][j] = (r2.y - res.r.y) / h; J[2][j] = (r2.z - res.r.z) / h;
      }
      const d = solve3(J, [-err.x, -err.y, -err.z]);
      if (!d) break;
      // paso amortiguado si el error crece
      let step = 1, ok = false;
      for (let k = 0; k < 10; k++) {
        const vn = add(v, v3(d[0] * step, d[1] * step, d[2] * step)), rn = run(vn), en = sub(rn.r, goal);
        if (len(en) < len(err)) { v = vn; res = rn; err = en; ok = true; break; }
        step /= 2;
      }
      if (!ok) break;
    }
    return { v, res, err: len(err) };
  };
  const v0 = lam ? lam.v1 : ship.v;
  let sol = newton(v0, 1);
  // sin converger (cerca de una luna la trayectoria depende mucho de cómo se pasa junto a ella): continuación, con las
  // mareas creciendo de a poco desde cero (el arco kepleriano) y cada solución como punto de partida de la siguiente
  if (sol.err > tol) {
    let v = v0;
    for (const k of [0.15, 0.3, 0.5, 0.7, 0.85, 1]) { const st = newton(v, k); v = st.v; sol = st; }
  }
  return sol.err < tol ? { v1: sol.v, vArr: sol.res.v, miss: sol.err } : null;
}

function solve3(A: number[][], b: number[]): number[] | null {
  const m = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < 3; c++) {
    let p = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    if (Math.abs(m[p][c]) < 1e-12) return null;
    [m[c], m[p]] = [m[p], m[c]];
    for (let r = 0; r < 3; r++) if (r !== c) { const f = m[r][c] / m[c][c]; for (let k = c; k < 4; k++) m[r][k] -= f * m[c][k]; }
  }
  return [m[0][3] / m[0][0], m[1][3] / m[1][1], m[2][3] / m[2][2]];
}

/**
 * Caída a un periastro: llegar al punto `pPoint` (relativo a R) justo en el periastro (sin velocidad radial), eligiendo
 * también la hora de llegada (secante sobre la velocidad radial al llegar). Fijar sólo la posición dejaba pasar por el
 * punto todavía cayendo, con el periastro real mucho más abajo (hasta bajo la superficie).
 */
export function shootPeri(kb: KnowledgeBase, sid: string, refId: string, mu: number, ship: { r: Vec3; v: Vec3 }, tB: number, tGuess: number, pPoint: Vec3, normal?: Vec3): { v1: Vec3; vArr: Vec3; miss: number; tArr: number } | null {
  let t = tGuess, tPrev = NaN, fPrev = NaN;
  let best: { v1: Vec3; vArr: Vec3; miss: number; tArr: number; f: number } | null = null;
  const u = scale(pPoint, 1 / len(pPoint)), span = tGuess - tB;
  for (let k = 0; k < 8; k++) {
    const sh = shootHop(kb, sid, refId, mu, ship, tB, t, () => pPoint, normal);
    if (!sh) break;
    const f = dot(u, sh.vArr);                       // velocidad radial al llegar (< 0: todavía cae)
    if (!best || Math.abs(f) < Math.abs(best.f)) best = { ...sh, tArr: t, f };
    if (Math.abs(f) < 3) break;
    let tn: number;
    if (Number.isNaN(fPrev) || f === fPrev) { const v = len(sh.vArr), r = len(pPoint); tn = t - f / Math.max(1e-4, v * v / r - mu / (r * r)); }
    else tn = t - (f * (t - tPrev)) / (f - fPrev);
    tPrev = t; fPrev = f;
    t = Math.max(t - 0.15 * span, Math.min(t + 0.15 * span, tn));
  }
  return best ? { v1: best.v1, vArr: best.vArr, miss: best.miss, tArr: best.tArr } : null;
}

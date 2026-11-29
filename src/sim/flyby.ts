// Asistencias gravitatorias (Ajustes → Juego): si el viaje directo entre dos cuerpos del mismo padre no alcanza, el
// piloto IA busca uno que pase cerca de un tercero (Venus camino a Marte, Ganimedes camino a Calisto…) o que vuelva a
// pasar por el de salida tras una o dos vueltas (la ruta de Juno a Júpiter), como Galileo, Cassini o MESSENGER. Al pasar,
// la gravedad del cuerpo gira la velocidad relativa a él sin cambiarle el módulo, así que respecto del padre la nave sale
// con otra velocidad, gratis.
//
// Cónicas encadenadas: el primer tramo sale con un exceso libre, vuela libre una fracción η y ahí una maniobra en el
// espacio profundo (DSM) lo lleva por un arco de Lambert hasta F; de F al destino, otro arco. En F la velocidad de llegada
// relativa (v∞⁻) y la de salida (v∞⁺) se unen por una hipérbola con periastro rp. El giro que da una hipérbola es
// δ = asin(1/(1 + rp·v∞⁻²/μ)) + asin(1/(1 + rp·v∞⁺²/μ)); si los módulos no coinciden, un encendido en el periastro pone la
// diferencia (sobrevuelo «propulsado»: Δv = |√(v∞⁺² + 2μ/rp) − √(v∞⁻² + 2μ/rp)|). El periastro no baja de 1,1 radios +
// 300 km (ni de la atmósfera): con el error de navegación de un crucero, más cerca es arriesgado.
//
// La búsqueda (formulación MGA-1DSM, la de los problemas de referencia de la ESA) usa evolución diferencial determinista
// sobre siete variables con efemérides tabuladas, y reevalúa el resultado con las del modelo.
import type { Vec3 } from '../core/vec3.ts';
import { v3, sub, add, scale, len, norm, cross, dot } from '../core/vec3.ts';
import { orbitSummary, propagate } from '../physics/kepler.ts';
import { lambert } from '../physics/lambert.ts';
import type { Simulation } from './simulation.ts';
import { fuelPlan, planExposure, boilCtx } from './orbiter.ts';
import { tankBoilRate } from '../ship/ship.ts';
import { atmoTop } from '../universe/atmosphere.ts';
import { bodyAtmo } from './aerobrake.ts';
import { SHIP } from '../ship/config.ts';

const G = 6.674e-11, YR = 365.25 * 86400;

export interface FlybyPlan {
  from: string; via: string; to: string;
  t1: number; tF: number; t2: number;       // salida, sobrevuelo y llegada
  vInf1: Vec3;                              // exceso de salida respecto de `from`
  /** Maniobra en el espacio profundo del primer tramo: hora, posición respecto del padre en ese momento y Δv. */
  tD: number; rD: Vec3; dsm: number;
  vInfIn: Vec3; vInfOut: Vec3;              // velocidad relativa a F al llegar y al salir
  rpF: number;                              // periastro del sobrevuelo
  dvF: number;                              // encendido en el periastro (sobrevuelo propulsado)
  vInf2: number;                            // velocidad de llegada al destino
  dep: number; cap: number;                 // Δv de salida y de captura
  /** Alcanza el LH₂ contando la ebullición de la espera y del crucero (el Δv lo compara quien llama). */
  fuelOk: boolean;
}

/** Δv total de un plan con sobrevuelo (salida, maniobra en el espacio profundo, sobrevuelo propulsado, captura). */
export const flybyTotal = (p: FlybyPlan) => p.dep + p.dsm + p.dvF + p.cap;

/** Periastro mínimo de un sobrevuelo: 1,1 radios + 300 km, y 150 km por encima del techo de la atmósfera. */
export function flybyMinRp(sim: Simulation, id: string): number {
  const R = sim.kb.tracks.get(id)?.radius?.v ?? 0, atm = bodyAtmo(sim, id);
  const rings = sim.u.sys(sim.ship.systemId).byId.get(id)?.surface.rings;
  return Math.max(1.1 * R + 300e3, atm ? R + atmoTop(atm) + 150e3 : 0, rings ? 1.05 * rings.outer : 0);
}

/** Sobrevuelo que empalma v∞⁻ (a) con v∞⁺ (b) girando δ: periastro y encendido en él. Infinity si no gira tanto. */
export function flybyCost(a: number, b: number, delta: number, mu: number, rpMin: number): { dv: number; rp: number } {
  const turn = (rp: number) => Math.asin(1 / (1 + (rp * a * a) / mu)) + Math.asin(1 / (1 + (rp * b * b) / mu));
  if (turn(rpMin) < delta) return { dv: Infinity, rp: rpMin };
  let lo = rpMin, hi = rpMin * 2;
  while (turn(hi) > delta && hi < rpMin * 1e6) { lo = hi; hi *= 2; }
  for (let k = 0; k < 50; k++) { const m = 0.5 * (lo + hi); if (turn(m) > delta) lo = m; else hi = m; }
  const rp = 0.5 * (lo + hi);
  return { dv: Math.abs(Math.sqrt(b * b + (2 * mu) / rp) - Math.sqrt(a * a + (2 * mu) / rp)), rp };
}

/** Efeméride tabulada (posición y velocidad respecto del padre) con interpolación de Hermite cúbica. */
function table(rel: (t: number) => { r: Vec3; v: Vec3 } | null, tA: number, tB: number, dt: number) {
  const n = Math.max(2, Math.ceil((tB - tA) / dt) + 1), R: Vec3[] = [], V: Vec3[] = [];
  for (let i = 0; i < n; i++) { const s = rel(tA + i * dt); if (!s) return null; R.push(s.r); V.push(s.v); }
  return (t: number) => {
    const x = Math.max(0, Math.min(n - 1.000001, (t - tA) / dt)), i = Math.floor(x), u = x - i, u2 = u * u, u3 = u2 * u;
    const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
    const d00 = 6 * u2 - 6 * u, d10 = 3 * u2 - 4 * u + 1, d01 = -6 * u2 + 6 * u, d11 = 3 * u2 - 2 * u;
    const p0 = R[i], p1 = R[i + 1], m0 = scale(V[i], dt), m1 = scale(V[i + 1], dt);
    const r = add(add(scale(p0, h00), scale(m0, h10)), add(scale(p1, h01), scale(m1, h11)));
    const v = scale(add(add(scale(p0, d00), scale(m0, d10)), add(scale(p1, d01), scale(m1, d11))), 1 / dt);
    return { r, v };
  };
}

/** Generador determinista (mulberry32) para la evolución diferencial. */
function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * La mejor ruta con un sobrevuelo (de otro hijo del mismo padre o del propio cuerpo de salida, de vuelta), de `from` (la
 * nave en la órbita de estacionamiento `park`, relativa a `from`) a `to` (captura en rT × rA). Devuelve la más barata,
 * aunque no alcance (para decir cuánto falta), o null. `extra`: Δv antes de la salida (para el balance de LH₂).
 */
export function flybyWindow(sim: Simulation, from: string, to: string, park: { r: Vec3; v: Vec3 }, rT: number, rA: number, extra = 0, onlyVia?: string): FlybyPlan | null {
  const kb = sim.kb, t0 = sim.t;
  const fT = kb.tracks.get(from), tT = kb.tracks.get(to), par = fT?.parent;
  if (!fT || !tT || !par || tT.parent !== par) return null;
  const pT = kb.tracks.get(par)!;
  const muPar = G * (pT.kind === 'star' ? kb.starMass.get(sim.ship.systemId)?.v ?? 0 : pT.mass?.v ?? 0);
  const muFrom = G * (fT.mass?.v ?? 0), muTo = G * (tT.mass?.v ?? 0);
  if (!(muPar > 0)) return null;
  const Rpar = pT.radius?.v ?? 0;
  const relAt = (id: string, tt: number) => { const a = kb.predict(id, tt), b = kb.predict(par, tt); return a && b ? { r: sub(a.r, b.r), v: sub(a.v, b.v) } : null; };
  const f0 = relAt(from, t0), g0 = relAt(to, t0);
  if (!f0 || !g0) return null;
  // costos en las puntas: como en transferWindow (salida desde la órbita de estacionamiento, con giro de plano)
  const ps = orbitSummary(park, muFrom), hPark = norm(cross(park.r, park.v));
  const rPark = ps.bound ? ps.rp : len(park.r), vPark = ps.bound ? Math.sqrt(muFrom * (2 / ps.rp - 1 / ps.a)) : len(park.v);
  const depCost = (vi: Vec3) => {
    const vp = Math.sqrt(dot(vi, vi) + (2 * muFrom) / rPark), sd = Math.min(1, Math.abs(dot(norm(vi), hPark)));
    return Math.sqrt(vp * vp + vPark * vPark - 2 * vp * vPark * Math.sqrt(1 - sd * sd));
  };
  const vCapT = Math.sqrt(muTo * (2 / rT - 2 / (rT + rA)));
  const capCost = (vi: number) => Math.sqrt(vi * vi + (2 * muTo) / rT) - vCapT;
  const normal = cross(f0.r, f0.v);
  const P = (s: { r: Vec3; v: Vec3 }) => orbitSummary(s, muPar).T;
  const hohmann = (ra: number, rb: number) => Math.PI * Math.sqrt(((ra + rb) / 2) ** 3 / muPar);
  const syn = (Ta: number, Tb: number) => Number.isFinite(Ta) && Number.isFinite(Tb) && Math.abs(1 / Ta - 1 / Tb) > 1e-14 ? 1 / Math.abs(1 / Ta - 1 / Tb) : YR;
  const r1 = len(f0.r), r2 = len(g0.r), Pf = P(f0), Pg = P(g0);
  const vH = Math.abs(Math.sqrt(muPar / r1) * (Math.sqrt((2 * r2) / (r1 + r2)) - 1));
  const vMax = Math.max(1.6 * vH, 0.3 * Math.sqrt(muPar / r1)), vMin = 0.05 * vMax;
  // cuerpos del sobrevuelo: los otros hijos del padre con masa que gire algo, y el propio de salida (vuelta resonante)
  // (con la órbita entre la mitad del radio menor y el doble del mayor: más afuera o más adentro no sirven y cuestan tiempo)
  const vias = [...kb.tracks.values()].filter(t => {
    if (t.parent !== par || t.id === to || t.systemId !== fT.systemId || (t.kind !== 'planet' && t.kind !== 'moon') || (t.mass?.v ?? 0) <= 1e21) return false;
    if (onlyVia) return t.id === onlyVia;
    const h = relAt(t.id, t0), rr = h ? len(h.r) : 0;
    return rr > 0.5 * Math.min(r1, r2) && rr < 2 * Math.max(r1, r2);
  });
  // ebullición: la de la espera acá y la del crucero, con la luz que crece hacia el Sol
  const bctx = boilCtx(sim), aroundStar = pT.kind === 'star';
  const hot = tankBoilRate(sim.ship, bctx.i0 * 4, 1, sim.ship.cryo, planExposure(sim, false)) > 0;
  // marco orbital de `from` para la dirección del exceso de salida
  const hF = norm(cross(f0.r, f0.v)), xF = norm(f0.v), yF = cross(hF, xF);
  type Cand = FlybyPlan & { cost: number };
  let best: Cand | null = null;
  for (const F of vias) {
    const self = F.id === from;
    const muF = G * (F.mass?.v ?? 0), rpMin = flybyMinRp(sim, F.id);
    const h0 = relAt(F.id, t0);
    if (!h0) continue;
    const TF = P(h0), rF = len(h0.r);
    const tH1 = self ? Pf : hohmann(r1, rF), tH2 = hohmann(rF, r2);
    const T1lo = self ? 0.9 * Pf : 0.3 * tH1, T1hi = self ? 2.6 * Pf : Math.max(1.7 * tH1, 1.2 * Pf);
    const T2lo = 0.35 * tH2, T2hi = 1.8 * tH2;
    const horizon = Math.min(Math.max(1.3 * syn(Pf, self ? Pg : TF), 1.3 * syn(TF, Pg), 2.2 * Math.max(Pf, Number.isFinite(TF) ? TF : 0)), 6 * YR);
    const tEnd = t0 + horizon + T1hi + T2hi + 86400;
    const dt = Math.max(1800, Math.min(2 * 86400, Math.min(Number.isFinite(TF) ? TF : YR, Pf, Pg) / 80));
    const eA = table(tt => relAt(from, tt), t0, tEnd, dt), eF = table(tt => relAt(F.id, tt), t0, tEnd, dt), eB = table(tt => relAt(to, tt), t0, tEnd, dt);
    if (!eA || !eF || !eB) continue;
    const decode = (x: number[]) => {
      const t1 = t0 + 3600 + x[0] * horizon, vi = vMin + x[1] * (vMax - vMin);
      const th = 2 * Math.PI * x[2], ph = Math.acos(1 - 2 * x[3]);
      const dir = add(scale(hF, Math.cos(ph)), scale(add(scale(xF, Math.cos(th)), scale(yF, Math.sin(th))), Math.sin(ph)));
      return { t1, vInf: scale(dir, vi), eta: 0.03 + 0.94 * x[4], T1: T1lo + x[5] * (T1hi - T1lo), T2: T2lo + x[6] * (T2hi - T2lo) };
    };
    const evalX = (x: number[], exact: boolean): Cand | null => {
      const { t1, vInf, eta, T1, T2 } = decode(x);
      // no más largo que los suministros al salir (acoplada se reponen hasta desacoplar), con 20 días de margen
      if (T1 + T2 > ((sim.ship.docked ? SHIP.life.supplyDays : sim.ship.supplies - (t1 - t0) / 86400) - 60) * 86400) return null;
      const A = exact ? relAt(from, t1) : eA(t1), Fm = exact ? relAt(F.id, t1 + T1) : eF(t1 + T1), B = exact ? relAt(to, t1 + T1 + T2) : eB(t1 + T1 + T2);
      if (!A || !Fm || !B) return null;
      const s0 = { r: A.r, v: add(A.v, vInf) };
      if (orbitSummary(s0, muPar).rp < Rpar * 1.15) return null;
      const sD = propagate(s0, muPar, eta * T1);
      const l1 = lambert(sD.r, Fm.r, (1 - eta) * T1, muPar, cross(sD.r, sD.v));
      if (!l1) return null;
      const l2 = lambert(Fm.r, B.r, T2, muPar, normal);
      if (!l2) return null;
      if (orbitSummary({ r: sD.r, v: l1.v1 }, muPar).rp < Rpar * 1.15 || orbitSummary({ r: Fm.r, v: l2.v1 }, muPar).rp < Rpar * 1.15) return null;
      const vIn = sub(l1.v2, Fm.v), vOut = sub(l2.v1, Fm.v), vi2 = len(sub(B.v, l2.v2));
      const a = len(vIn), b = len(vOut);
      const delta = Math.acos(Math.max(-1, Math.min(1, dot(vIn, vOut) / (a * b))));
      const fb = flybyCost(a, b, delta, muF, rpMin);
      if (!Number.isFinite(fb.dv)) return null;
      const dsm = len(sub(l1.v1, sD.v)), dep = depCost(vInf), cap = capCost(vi2);
      const cost = dep + dsm + fb.dv + cap + 1e-6 * (t1 + T1 + T2 - t0);
      return { from, via: F.id, to, t1, tF: t1 + T1, t2: t1 + T1 + T2, vInf1: vInf, tD: t1 + eta * T1, rD: sD.r, dsm, vInfIn: vIn, vInfOut: vOut, rpF: fb.rp, dvF: fb.dv, vInf2: vi2, dep, cap, fuelOk: true, cost };
    };
    // semillas: una grilla gruesa de sobrevuelos sin maniobra (el exceso de salida es el del arco de Lambert hasta F), así
    // la evolución nunca termina peor que la grilla; el resto de la población, al azar
    const encode = (t1: number, vInf: Vec3, T1: number, T2: number): number[] => {
      const vi = len(vInf), dir = scale(vInf, 1 / Math.max(1e-9, vi));
      const th = Math.atan2(dot(dir, yF), dot(dir, xF)), c = Math.max(-1, Math.min(1, dot(dir, hF)));
      const cl = (x: number) => Math.max(0, Math.min(1, x));
      return [cl((t1 - t0 - 3600) / horizon), cl((vi - vMin) / (vMax - vMin)), ((th / (2 * Math.PI)) % 1 + 1) % 1, cl((1 - c) / 2), 0.5, cl((T1 - T1lo) / (T1hi - T1lo)), cl((T2 - T2lo) / (T2hi - T2lo))];
    };
    const seeds: { x: number[]; c: number }[] = [];
    for (let i = 0; i <= 24; i++) for (let j = 0; j <= 7; j++) for (let k = 0; k <= 7; k++) {
      const t1 = t0 + 3600 + horizon * (i / 24), T1 = T1lo + (T1hi - T1lo) * (j / 7), T2 = T2lo + (T2hi - T2lo) * (k / 7);
      const A = eA(t1), Fm = eF(t1 + T1);
      if (self && Math.abs(((T1 / Pf) % 1) - 0.5) > 0.45) continue;      // vuelta casi entera: arco degenerado
      const l = lambert(A.r, Fm.r, T1, muPar, normal);
      if (!l) continue;
      const x = encode(t1, sub(l.v1, A.v), T1, T2), c = evalX(x, false);
      if (c) seeds.push({ x, c: c.cost });
    }
    seeds.sort((a, b) => a.c - b.c);
    // evolución diferencial (rand/1/bin) sobre [0, 1]⁷
    const rnd = rng(Math.floor(t0 / 60) ^ (F.id.charCodeAt(0) * 7919) ^ (to.charCodeAt(to.length - 1) * 104729));
    const D = 7, NP = 36, GEN = 170;
    const pop: number[][] = [], fit: number[] = [], cands: (Cand | null)[] = [];
    for (let i = 0; i < NP; i++) {
      const x = i < Math.min(12, seeds.length) ? seeds[i].x : Array.from({ length: D }, rnd);
      const c = evalX(x, false); pop.push(x); cands.push(c); fit.push(c ? c.cost : 1e12);
    }
    for (let g = 0; g < GEN; g++) {
      for (let i = 0; i < NP; i++) {
        let a = i, b = i, c = i;
        while (a === i) a = Math.floor(rnd() * NP);
        while (b === i || b === a) b = Math.floor(rnd() * NP);
        while (c === i || c === a || c === b) c = Math.floor(rnd() * NP);
        const jr = Math.floor(rnd() * D), Fw = 0.5 + 0.3 * rnd();
        const y = pop[i].map((xi, j) => {
          if (j !== jr && rnd() > 0.9) return xi;
          let v = pop[a][j] + Fw * (pop[b][j] - pop[c][j]);
          if (j === 2) v = ((v % 1) + 1) % 1;                    // ángulo: periódico
          return Math.max(0, Math.min(1, v));
        });
        const cy = evalX(y, false), fy = cy ? cy.cost : 1e12;
        if (fy <= fit[i]) { pop[i] = y; fit[i] = fy; cands[i] = cy; }
      }
    }
    let bi = 0;
    for (let i = 1; i < NP; i++) if (fit[i] < fit[bi]) bi = i;
    if (fit[bi] >= 1e12) continue;
    const cur = evalX(pop[bi], true) ?? cands[bi]!;
    // alcanza el LH₂ (con la ebullición de la espera y del crucero, si hace calor)?
    const okFuel = !hot || fuelPlan(sim, cur.t1, cur.t2 - cur.t1, cur.dep + cur.dsm + cur.dvF + extra, cur.cap, Math.min(r1, rF), r2, aroundStar, bctx).ok;
    const scored = { ...cur, fuelOk: okFuel, cost: cur.cost + (okFuel ? 0 : 1e6) };
    if (!best || scored.cost < best.cost) best = scored;
  }
  if (!best) return null;
  const { cost: _c, ...plan } = best;
  void _c;
  return plan;
}

/** Dirección del parámetro de impacto en F para que la hipérbola gire v∞⁻ hacia v∞⁺: perpendicular a v∞⁻, del lado
 *  opuesto al giro (la gravedad tira la trayectoria hacia el cuerpo). */
export function flybyAimDir(vIn: Vec3, vOut: Vec3): Vec3 {
  const si = norm(vIn), so = norm(vOut);
  const perp = sub(so, scale(si, dot(si, so)));
  return len(perp) > 1e-9 ? scale(norm(perp), -1) : norm(cross(si, Math.abs(si.z) < 0.9 ? v3(0, 0, 1) : v3(1, 0, 0)));
}

export interface FlybyReplan { dv1: Vec3; tF: number; t2: number; vInfIn: Vec3; vInfOut: Vec3; rpF: number; dvF: number; vInf2: number; cost: number }

/**
 * Replanificación del resto de una asistencia desde el estado real de la nave (relativo al padre, a la hora del encendido
 * tB): se vuelven a elegir la hora del sobrevuelo y la de llegada (cerca de las planificadas) para que el encendido de
 * ahora, el del periastro y la captura sumen lo menos posible. Así un error de la salida o de la maniobra en el espacio
 * profundo no se arrastra hasta un sobrevuelo que gire la velocidad hacia otro lado.
 */
export function replanFlyby(sim: Simulation, fb: FlybyPlan, ship: { r: Vec3; v: Vec3 }, tB: number, capCost: (vi: number) => number): FlybyReplan | null {
  const kb = sim.kb, F = kb.tracks.get(fb.via), par = F?.parent, pT = par ? kb.tracks.get(par) : undefined;
  if (!F || !par || !pT) return null;
  const muPar = G * (pT.kind === 'star' ? kb.starMass.get(sim.ship.systemId)?.v ?? 0 : pT.mass?.v ?? 0), muF = G * (F.mass?.v ?? 0);
  const rpMin = flybyMinRp(sim, fb.via);
  const relAt = (id: string, tt: number) => { const a = kb.predict(id, tt), b = kb.predict(par, tt); return a && b ? { r: sub(a.r, b.r), v: sub(a.v, b.v) } : null; };
  const evalT = (tF: number, t2: number): FlybyReplan | null => {
    if (tF < tB + 3600 || t2 < tF + 3600) return null;
    const Fm = relAt(fb.via, tF), B = relAt(fb.to, t2);
    if (!Fm || !B) return null;
    const l1 = lambert(ship.r, Fm.r, tF - tB, muPar, cross(ship.r, ship.v));
    const l2 = l1 ? lambert(Fm.r, B.r, t2 - tF, muPar, cross(Fm.r, Fm.v)) : null;
    if (!l1 || !l2) return null;
    const vIn = sub(l1.v2, Fm.v), vOut = sub(l2.v1, Fm.v), a = len(vIn), b = len(vOut);
    const fbc = flybyCost(a, b, Math.acos(Math.max(-1, Math.min(1, dot(vIn, vOut) / (a * b)))), muF, rpMin);
    if (!Number.isFinite(fbc.dv)) return null;
    const dv1 = sub(l1.v1, ship.v), vi2 = len(sub(B.v, l2.v2));
    return { dv1, tF, t2, vInfIn: vIn, vInfOut: vOut, rpF: fbc.rp, dvF: fbc.dv, vInf2: vi2, cost: len(dv1) + fbc.dv + capCost(vi2) + 1e-6 * (t2 - tB) };
  };
  const sF = 0.25 * Math.max(3600, fb.tF - tB), s2 = 0.25 * Math.max(3600, fb.t2 - fb.tF);
  let best: FlybyReplan | null = null;
  for (let i = -6; i <= 6; i++) for (let j = -6; j <= 6; j++) {
    const c = evalT(fb.tF + (i / 6) * sF, fb.t2 + (j / 6) * s2);
    if (c && (!best || c.cost < best.cost)) best = c;
  }
  if (!best) return null;
  let d1 = sF / 6, d2 = s2 / 6;
  for (let it = 0; it < 40 && (d1 > 60 || d2 > 60); it++) {
    const c0: FlybyReplan = best;
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const c = evalT(c0.tF + a * d1, c0.t2 + b * d2); if (c && c.cost < best.cost) best = c; }
    if (best === c0) { d1 /= 2; d2 /= 2; }
  }
  return best;
}

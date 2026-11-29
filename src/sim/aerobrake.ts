// Aerofrenado (Ajustes → Juego): en un cuerpo con atmósfera la captura deja una órbita alargada y la nave la achica
// pasando por la alta atmósfera en cada periastro, como Magellan en Venus o Mars Global Surveyor y MRO en Marte: cada
// pasada le quita unos décimos de m/s, que en el periastro bajan mucho el apoastro. El piloto IA mantiene el periastro en
// un «corredor» (el calor ½ρv³ cerca de 0,25 W/cm²), lo corrige en el apoastro cuando las pasadas pierden efecto
// («maniobras de aerofrenado») y al final sube el periastro fuera de la atmósfera, que deja la órbita circular.
//
// Modelo de cada pasada (analítico, para planificar y para el salto de tiempo): cerca del periastro r − rp ≈ e·s²/(2rp(1+e)),
// así que ∫ρ ds = ρp·√(2π·rp·H·(1+e)/e) y Δv = ρp·vp·L/(2β), con β = m/(Cd·A). La simulación integra el arrastre de
// verdad; el piloto IA vuelve a medir la órbita después de cada pasada.
//
// La Golondrina pesa ≈ 50 t: frena mucho menos que una sonda (β ≈ 150 kg/m² contra ≈ 30 de MRO). En Marte o Titán, unas
// semanas; en la Tierra o Venus (pozos hondos), desde una órbita muy alargada serían años: el piloto IA elige el apoastro
// de captura más alto que se aerofrena dentro del plazo (120 días) y sólo lo usa si ahorra Δv.
import type { Vec3 } from '../core/vec3.ts';
import { scale, len, norm } from '../core/vec3.ts';
import type { State } from '../physics/kepler.ts';
import { propagate, timeToTrueAnomaly, orbitSummary } from '../physics/kepler.ts';
import { atmosphereOf, atmoTop, density, altitudeFor } from '../universe/atmosphere.ts';
import type { Atmosphere } from '../universe/atmosphere.ts';
import { SHIP } from '../ship/config.ts';
import { shipMass } from '../ship/ship.ts';
import type { Simulation } from './simulation.ts';
import { modelSoi } from '../nav/planner.ts';

const TAU = 2 * Math.PI;
const AE = SHIP.aero;

/** Atmósfera de un cuerpo del sistema actual (la tripulación conoce las del Sistema Solar; de las demás, lo medido). */
export function bodyAtmo(sim: Simulation, id: string): Atmosphere | null {
  const sid = sim.ship.systemId;
  if (sid === 'transito') return null;
  return atmosphereOf(sim.u.sys(sid).byId.get(id));
}

/** Coeficiente balístico de la nave (kg/m²). */
export const shipBeta = (mass: number) => mass / AE.cdA;

const vApo = (mu: number, rp: number, ra: number) => Math.sqrt((2 * mu * rp) / (ra * (ra + rp)));
const vPeri = (mu: number, rp: number, ra: number) => Math.sqrt((2 * mu * ra) / (rp * (ra + rp)));

/** Longitud efectiva de una pasada (m): ∫ρ ds / ρp. */
function passLength(H: number, rp: number, e: number): number {
  return Math.min(TAU * rp, Math.sqrt((TAU * rp * H * (1 + e)) / Math.max(1e-6, e)));
}

/** Δv (m/s) que quita una pasada por el periastro rp de la órbita (rp, ra). */
export function passDv(atm: Atmosphere, R: number, mu: number, rp: number, ra: number, beta: number): number {
  const vp = vPeri(mu, rp, ra), e = (ra - rp) / (ra + rp);
  return (density(atm, rp - R) * vp * passLength(atm.H, rp, e)) / (2 * beta);
}

/** Calor en el periastro (W/m²) de la órbita (rp, ra). */
export const periHeat = (atm: Atmosphere, R: number, mu: number, rp: number, ra: number) => 0.5 * density(atm, rp - R) * vPeri(mu, rp, ra) ** 3;

/** Periastro del corredor: el que da el calor buscado qt en el periastro de una órbita con apoastro ra. */
export function corridorRp(atm: Atmosphere, R: number, mu: number, ra: number, qt = AE.qTarget): number {
  let rp = R + atm.h0;
  for (let k = 0; k < 6; k++) rp = R + altitudeFor(atm, (2 * qt) / vPeri(mu, rp, Math.max(ra, rp)) ** 3);
  return rp;
}

export interface Campaign {
  passes: number;     // pasadas hasta el apoastro final
  time: number;       // s
  abm: number;        // Δv de las maniobras en el apoastro que bajan el periastro al corredor (m/s)
  segs: number;       // cantidad de esas maniobras
  tSeg: number;       // s hasta la primera (o hasta el final, si no hace falta): hasta ahí se puede saltar el tiempo
  rpEnd: number;      // periastro de la última pasada
}

/**
 * Campaña de aerofrenado desde la órbita (rp, ra) hasta que el apoastro llegue a raEnd: pasada por pasada, con el
 * periastro fijo mientras el calor no baje de 55 % del buscado (al achicarse la órbita la nave pasa más lento); entonces
 * una maniobra en el apoastro lo baja otra vez al corredor. Corta en tMax (devuelve time = ∞).
 */
export function campaign(atm: Atmosphere, R: number, mu: number, rp0: number, ra0: number, raEnd: number, beta: number, tMax = Infinity, qt = AE.qTarget): Campaign {
  let rp = rp0, ra = ra0, t = 0, n = 0, abm = 0, segs = 0, tSeg = -1;
  for (let guard = 0; ra > raEnd && guard < 400_000; guard++) {
    if (periHeat(atm, R, mu, rp, ra) < 0.55 * qt) {
      const rp2 = corridorRp(atm, R, mu, ra, qt);
      if (tSeg < 0) tSeg = t;
      abm += Math.abs(vApo(mu, rp, ra) - vApo(mu, rp2, ra)); segs++;
      rp = rp2;
      continue;
    }
    const a = (rp + ra) / 2, T = TAU * Math.sqrt((a * a * a) / mu);
    const vp = vPeri(mu, rp, ra), dv = passDv(atm, R, mu, rp, ra, beta);
    const v2 = vp - dv, eps = (v2 * v2) / 2 - mu / rp;
    if (!(eps < 0)) break;
    ra = Math.max(rp, -mu / eps - rp);
    t += T; n++;
    if (t > tMax) return { passes: n, time: Infinity, abm, segs, tSeg: tSeg < 0 ? t : tSeg, rpEnd: rp };
  }
  return { passes: n, time: t, abm, segs, tSeg: tSeg < 0 ? t : tSeg, rpEnd: rp };
}

export interface AeroPlan {
  rpCap: number;      // periastro de la captura (por encima de la atmósfera)
  raCap: number;      // apoastro de la captura
  rFinal: number;     // órbita circular al terminar
  time: number; passes: number; segs: number;
  dvAfter: number;    // Δv después de la captura: bajar el periastro al corredor, mantenerlo y subirlo al final
  top: number;        // altitud del techo de la atmósfera
}

/** Δv de la captura en el periastro rp hacia el apoastro ra, llegando con exceso vInf. */
export const captureDv = (mu: number, vInf: number, rp: number, ra: number) => Math.sqrt(vInf * vInf + (2 * mu) / rp) - vPeri(mu, rp, ra);

/**
 * Plan de aerofrenado para entrar en órbita de un cuerpo: el apoastro de captura más alto que se aerofrena en el plazo
 * (120 días) hasta una órbita circular baja (10 % del radio o 200 km, y 100 km por encima del techo de la atmósfera).
 * Null si no tiene atmósfera, tiene anillos (el periastro pasaría por adentro), o no hay plan que entre en el plazo.
 */
export function aeroPlan(sim: Simulation, id: string, mass = shipMass(sim.ship)): AeroPlan | null {
  const kb = sim.kb, tr = kb.tracks.get(id), atm = bodyAtmo(sim, id);
  if (!tr || !atm || tr.kind === 'star' || tr.kind === 'station' || tr.kind === 'probe') return null;
  const def = sim.u.sys(sim.ship.systemId).byId.get(id);
  if (def?.surface.rings) return null;
  const R = tr.radius?.v ?? 0, mu = 6.674e-11 * (tr.mass?.v ?? 0);
  if (!(R > 0) || !(mu > 0)) return null;
  const top = atmoTop(atm);
  const rFinal = Math.max(1.1 * R, R + 200e3, R + top + 100e3);
  const rpCap = Math.max(1.1 * R + 20e3, R + top + 60e3);
  const soi = modelSoi(kb, tr, sim.t);
  const raMax = Math.min(0.3 * soi, 25 * Math.max(rFinal, 1.6 * R + 200e3));
  if (!(raMax > 1.3 * rFinal)) return null;
  const beta = shipBeta(mass), budget = AE.budgetDays * 86400;
  // de la más alargada a la menos: la primera que entra en el plazo (la captura más barata)
  const N = 28;
  for (let k = 0; k < N; k++) {
    const ra = raMax * Math.pow((1.3 * rFinal) / raMax, k / (N - 1));
    const rp = corridorRp(atm, R, mu, ra);
    if (rp > rpCap) continue;
    const c = campaign(atm, R, mu, rp, ra, rFinal, beta, budget);
    if (!Number.isFinite(c.time)) continue;
    const walkIn = Math.abs(vApo(mu, rpCap, ra) - vApo(mu, rp, ra));
    const walkOut = Math.sqrt(mu / rFinal) - vApo(mu, c.rpEnd, rFinal);
    return { rpCap, raCap: ra, rFinal, time: c.time, passes: c.passes, segs: c.segs, dvAfter: walkIn + c.abm + Math.max(0, walkOut), top };
  }
  return null;
}

/**
 * Órbita sobre rieles con aerofrenado, para el salto de tiempo: kepleriana entre periastros y, en cada uno, la pasada le
 * quita el Δv del modelo analítico (el periastro queda fijo; la simulación entera lo corrige en sus muestras).
 * Devuelve el estado relativo al cuerpo en t (llamadas con t creciente). Cuando el apoastro baja a raStop deja de
 * frenar y marca `done`: desde ahí la órbita casi circular dentro de la atmósfera caería en pocas vueltas, así que el
 * salto se corta y el piloto IA sube el periastro.
 */
export function aeroRails(rel0: State, mu: number, R: number, atm: Atmosphere, beta: number, t0: number, raStop: number): ((t: number) => State) & { done: boolean } {
  let st = rel0, ts = t0;
  const f = ((t: number) => {
    for (let guard = 0; guard < 200_000 && !f.done; guard++) {
      const sum = orbitSummary(st, mu);
      if (!sum.bound) break;
      if (sum.ra <= raStop) { f.done = true; break; }
      let tp = timeToTrueAnomaly(st, mu, 0);
      if (tp < 1) tp += sum.T;
      if (ts + tp > t) break;
      // a la pasada: se aplica el Δv contra la velocidad y se sigue un poco después del periastro
      const at = propagate(st, mu, tp), dv = passDv(atm, R, mu, sum.rp, sum.ra, beta), v = len(at.v);
      st = { r: at.r, v: scale(norm(at.v), Math.max(0, v - dv)) };
      ts += tp;
      const nudge = propagate(st, mu, 2);
      st = nudge; ts += 2;
    }
    const out = propagate(st, mu, t - ts);
    st = out; ts = t;
    return out;
  }) as ((t: number) => State) & { done: boolean };
  f.done = false;
  return f;
}

/** Apoastro hasta el que se puede saltar el tiempo en un aerofrenado: un poco por encima de la órbita final (las últimas
 *  pasadas, que achican rápido una órbita casi circular, se simulan enteras). */
export const aeroSkipRa = (rFinal: number, R: number) => rFinal + 0.3 * (rFinal - R);

/** ¿Pasa la órbita (relativa al cuerpo) por su atmósfera? */
export function dipsInto(atm: Atmosphere, R: number, rel: { r: Vec3; v: Vec3 }, mu: number): boolean {
  const s = orbitSummary(rel, mu);
  return s.rp - R < atmoTop(atm);
}

// Piloto IA — VIAJE CON VELOCIDAD ORBITAL hacia un planeta de otro nivel de energía.
//
// El pliegue sale sobre el mismo nivel Φ con que se formó (R4) y conserva la velocidad respecto del cuerpo de
// referencia (R5). Si el nivel con que la nave llega al sistema de destino no es el del entorno del planeta, no puede
// salir dentro de su esfera; y si llega casi quieta respecto de la estrella, alcanzar al planeta (que se mueve a decenas
// de km/s) es imposible con el motor. Pero ese mismo nivel tiene su propia velocidad orbital: una órbita circular en el
// nivel Φ va a v ≈ √|Φ★| (el teorema del virial), parecida a la del planeta si los niveles son parecidos. Así que:
//   1. en el origen, la nave sale de la esfera de su planeta antes del primer salto: lleva su velocidad orbital
//      alrededor de la estrella (≈ 28 km/s desde Ceniza), y el pliegue la conserva en cada salto;
//   2. en el salto a la última escala, la salida se elige del lado que hace que la órbita alrededor de esa estrella
//      contenga la dirección que va a hacer falta al llegar (la del movimiento del planeta);
//   3. en la última escala, la velocidad gira con la órbita: el último salto se forma cuando apunta a esa dirección;
//   4. el último salto sale sobre la esfera del nivel, unos grados delante del planeta: la nave queda en una órbita
//      alrededor de la estrella de destino casi igual a la del planeta, y una transferencia corta la lleva a él.
// Todo con el modelo de navegación: efemérides de los planetas y las órbitas propagadas.
import type { Vec3 } from '../core/vec3.ts';
import { v3, sub, add, scale, len, norm, cross, dot } from '../core/vec3.ts';
import { YEAR, fmtDuration } from '../core/units.ts';
import { modelBodies, modelPhi, modelSoi } from '../nav/planner.ts';
import { propagate, orbitSummary } from '../physics/kepler.ts';
import type { Simulation } from './simulation.ts';

const G = 6.674e-11;
/** La salida en el destino: unos grados delante del planeta sobre la esfera del nivel (la transferencia es más corta). */
const AHEAD = 7 * Math.PI / 180;

export interface CarryState {
  stage: 'escape' | 'cruise' | 'align' | 'done';
  planet: string;
  escFrom?: string;         // planeta de cuya esfera se sale en el origen
  stopDir?: Vec3;           // salida elegida en la última escala (dirección desde su estrella)
  tDepart?: number;         // momento del último salto (alineación)
  exitDir?: Vec3;           // salida en el destino (dirección desde su estrella)
  angle?: number;           // error de alineación previsto (rad)
  nextPlan?: number;
}

/** Planeta (no estrella) que contiene al objetivo: el propio objetivo si es un planeta o una luna de planeta. */
export function planetOf(sim: Simulation, id: string, destSys: string): string | null {
  let c: string | null = id;
  while (c && sim.kb.tracks.get(c)?.parent && sim.kb.tracks.get(c)!.parent !== destSys) c = sim.kb.tracks.get(c)!.parent;
  const tr = c ? sim.kb.tracks.get(c) : null;
  return tr && (tr.kind === 'planet' || tr.kind === 'moon') && tr.mass ? c : null;
}

/** Niveles Φ con que un salto sale dentro de la esfera del planeta: entre 0,9 de su esfera y 4 radios. */
export function planetWindow(sim: Simulation, destSys: string, planet: string) {
  const kb = sim.kb, info = sim.navInfo(destSys), t = sim.t;
  const tr = kb.tracks.get(planet)!, p = kb.predict(planet, t)!, soi = modelSoi(kb, tr, t);
  const bodies = modelBodies(kb, destSys, t);
  const star = kb.predict(destSys, t)?.r ?? v3();
  const side = norm(cross(norm(sub(p.r, star)), v3(0, 0, 1)));
  const at = (d: number) => modelPhi(kb, info, add(p.r, scale(side, d)), t, bodies);
  const R = tr.radius?.v ?? 6e6;
  return { hi: at(0.9 * soi), lo: at(Math.max(4 * R, 0.02 * soi)) };
}

/** ¿El nivel de partida actual deja salir dentro de la esfera del planeta? (si no, hace falta llevar la velocidad) */
export function levelReaches(sim: Simulation, destSys: string, planet: string): boolean {
  const sid = sim.ship.systemId, est = sim.shipEst();
  const ph = modelPhi(sim.kb, sim.navInfo(sid), est.r, sim.t, modelBodies(sim.kb, sid, sim.t));
  const w = planetWindow(sim, destSys, planet);
  return ph <= w.hi && ph >= w.lo;
}

/** Estado de la nave respecto de la estrella del sistema donde está (modelo) y su μ. */
function starFrame(sim: Simulation) {
  const kb = sim.kb, sid = sim.ship.systemId, est = sim.shipEst();
  const starId = [...kb.tracks.values()].find(tr => tr.systemId === sid && tr.kind === 'star')?.id ?? sid;
  const sp = kb.predict(starId, sim.t);
  return { rel: { r: sub(est.r, sp?.r ?? v3()), v: sub(est.v, sp?.v ?? v3()) }, mu: G * (kb.starMass.get(sid)?.v ?? 0), starId };
}

/**
 * Dirección de llegada que hace falta y dónde salir en el destino, si la llegada es en `tArr`: sobre la esfera del
 * nivel (a la distancia `rLevel` de la estrella), AHEAD delante del planeta, con la velocidad tangencial en su plano.
 */
export function arrivalGeometry(sim: Simulation, destSys: string, planet: string, tArr: number) {
  const kb = sim.kb;
  const p = kb.predict(planet, tArr), sp = kb.predict(destSys, tArr);
  if (!p) return null;
  const rel = sub(p.r, sp?.r ?? v3()), vr = sub(p.v, sp?.v ?? v3());
  const n = norm(cross(rel, vr)), rad = norm(rel), tng = norm(cross(n, rad));
  const exitDir = add(scale(rad, Math.cos(AHEAD)), scale(tng, Math.sin(AHEAD)));
  return { u: norm(cross(n, exitDir)), exitDir: norm(exitDir) };
}

/** Duración del tránsito entre dos sistemas a vEff c (más la formación). */
export function transitTime(sim: Simulation, fromSys: string, toSys: string, vEff = 400) {
  const a = sim.navInfo(fromSys).galPos, b = sim.navInfo(toSys).galPos;
  return (len(sub(a, b)) / vEff) * YEAR + 90;
}

/**
 * Salida en la última escala: del lado que hace que el plano de la órbita alrededor de su estrella contenga la
 * velocidad que lleva la nave y la dirección que va a hacer falta al llegar al destino. Itera porque esa dirección
 * depende de cuándo se haga el último salto.
 */
export function stopExitDir(sim: Simulation, stopSys: string, destSys: string, planet: string): Vec3 {
  const { rel } = starFrame(sim);
  const vh = norm(rel.v), speed = len(rel.v);
  // la escala: radio del nivel (aprox. GM/|Φ★|) y velocidad angular de una órbita a esa velocidad
  const mStop = sim.kb.starMass.get(stopSys)?.v ?? 2e30;
  const phiStar = speed * speed;   // en una órbita circular |Φ★| = v²
  const rStop = (G * mStop) / Math.max(1, phiStar);
  const omega = speed / Math.max(1, rStop);
  const t1 = sim.t + transitTime(sim, sim.ship.systemId, stopSys);
  let tDep = t1, u = vh;
  for (let k = 0; k < 5; k++) {
    const g = arrivalGeometry(sim, destSys, planet, tDep + transitTime(sim, stopSys, destSys));
    if (!g) break;
    u = g.u;
    const ang = Math.acos(Math.max(-1, Math.min(1, dot(vh, u))));
    tDep = t1 + 3600 + ang / Math.max(1e-12, omega);
  }
  const n = norm(cross(vh, u));
  return len(n) > 0.5 ? norm(cross(vh, n)) : norm(cross(vh, v3(0, 0, 1)));
}

/**
 * Mejor momento para el último salto: la velocidad (que gira con la órbita alrededor de la estrella de aquí) apunta a
 * la dirección que va a hacer falta al llegar. Busca en el próximo período (hasta `horizon`).
 */
export function bestDeparture(sim: Simulation, destSys: string, planet: string, horizon = 200 * 86400) {
  const { rel, mu } = starFrame(sim);
  const sum = orbitSummary(rel, mu);
  const span = Math.min(horizon, Number.isFinite(sum.T) ? sum.T : horizon);
  const T = transitTime(sim, sim.ship.systemId, destSys);
  let best = { dt: 0, ang: Math.PI, exitDir: v3(1, 0, 0) };
  const step = Math.max(600, span / 1500);
  for (let dt = 1800; dt < span; dt += step) {
    const st = propagate(rel, mu, dt);
    const g = arrivalGeometry(sim, destSys, planet, sim.t + dt + T);
    if (!g) continue;
    const ang = Math.acos(Math.max(-1, Math.min(1, dot(norm(st.v), g.u))));
    if (ang < best.ang) best = { dt, ang, exitDir: g.exitDir };
  }
  // afinado alrededor del mejor
  for (let dt = Math.max(1800, best.dt - step); dt < best.dt + step; dt += step / 40) {
    const st = propagate(rel, mu, dt), g = arrivalGeometry(sim, destSys, planet, sim.t + dt + T);
    if (!g) continue;
    const ang = Math.acos(Math.max(-1, Math.min(1, dot(norm(st.v), g.u))));
    if (ang < best.ang) best = { dt, ang, exitDir: g.exitDir };
  }
  return { tDepart: sim.t + best.dt, angle: best.ang, exitDir: best.exitDir, speed: len(rel.v) };
}

export function describeAlignment(b: { tDepart: number; angle: number }, t: number) {
  return `salto en ${fmtDuration(Math.max(0, b.tDepart - t))}, error de dirección previsto ${(b.angle * 180 / Math.PI).toFixed(1)}°`;
}

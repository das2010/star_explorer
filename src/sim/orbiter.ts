// Piloto IA — INSERCIÓN EN ÓRBITA de un planeta o una luna (opcional: Ajustes → Juego). Encadena:
//  · salida: si la nave orbita otro cuerpo que no está en el camino, encendido prógrado hasta escapar de su esfera;
//  · transferencia: arco de Lambert (modelo kepleriano del cuerpo padre) que apunta a un punto DESPLAZADO del objetivo,
//    a la distancia de impacto que da, con su gravedad, el periastro buscado y una órbita prógrada; correcciones a mitad;
//  · llegada: dentro de su esfera, si el periastro previsto se aparta, un encendido corto lo corrige;
//  · captura: frenado centrado en el periastro hasta la velocidad circular.
// Una luna se alcanza en dos etapas: primero órbita del planeta (a la altura de la luna) y desde ahí la luna.
// Como el resto del piloto IA: decide con la navegación ESTIMADA y paga con el motor real.
import type { Vec3 } from '../core/vec3.ts';
import { v3, sub, add, scale, len, norm, cross, dot } from '../core/vec3.ts';
import { fmtDuration } from '../core/units.ts';
import { planRendezvous, planIntercept, modelReference, modelSoi, inertialToOrbital, orbitalToInertial, solveWarp } from '../nav/planner.ts';
import { orbitSummary, propagate, timeToTrueAnomaly } from '../physics/kepler.ts';
import { lambert } from '../physics/lambert.ts';
import { burnDuration } from '../ship/autopilot.ts';
import { shipMass } from '../ship/ship.ts';
import { MAIN_VE } from '../ship/config.ts';
import type { Simulation } from './simulation.ts';
import { stationTooClose, engageAi } from './aipilot.ts';
import { foldStep } from './voyage.ts';
import type { FoldCtl } from './voyage.ts';
import { transitProgress } from '../ship/warp.ts';
import { fmtKm } from './simulation.ts';

export interface OrbitState {
  stage: string | null;     // cuerpo que se busca capturar en esta etapa
  rT: number;               // radio del periastro buscado alrededor de stage
  rA?: number;              // apoastro buscado: igual a rT (circular) salvo la captura elíptica en un gigante gaseoso
  fold?: FoldCtl | null;    // pliegue dentro del sistema hasta cerca del planeta (si está lejos)
  foldDone?: boolean;
  checked?: boolean;        // viabilidad (Δv contra el LH₂ a bordo) ya estimada
  ellip?: boolean;          // captura elíptica también en un planeta rocoso: la circular no alcanza con el LH₂ a bordo
  approachObs?: boolean;    // medición de la aproximación final (a 1–2 días del periastro) ya hecha
  obsCount?: number;        // observaciones hechas para determinar la órbita del cuerpo de la etapa
  burnSinceObs?: boolean;   // hubo un encendido dentro de la esfera desde la última verificación de la órbita
  then?: string;
  accepted?: boolean;       // periastro aceptado tal como quedó (corregirlo costaba demasiado): basta con que sea seguro            // objetivo para el encuentro una vez en órbita (sonda o estación de ese cuerpo)
  verifies?: number;        // verificaciones de la órbita final (observación del objetivo antes de dar por terminada)
  tArrive: number; tof: number; tcm: number;
  fixes: number;            // correcciones dentro de la esfera
  depPlan?: TransferWindow | null;   // ventana de salida planificada desde la órbita de estacionamiento
  depLeave?: number;                 // de una luna a otro planeta: hora de salida de la luna (perigeo alineado)
  nextT?: number;           // próxima decisión (cadencia adaptativa: en crucero no hace falta decidir cada segundo)
  /** Guiado del encendido en curso (los largos barren un buen arco de la órbita: un vector fijo erraría el blanco):
   *  lambert, rehace en cada decisión el arco hasta el mismo punto y la misma hora de llegada; hyper, la hipérbola de
   *  salida con el mismo exceso (vector) respecto de `body`. */
  guide?: { kind: 'lambert'; stage: string; tArrive: number; aim: Vec3 } | { kind: 'hyper'; body: string; mu: number; vInf: Vec3 }
    | { kind: 'energy'; body: string; mu: number; eps: number; dirO: Vec3; vInf?: Vec3; need0?: number } | null;
  /** Próximo hito previsto (llegada, apoastro o periastro donde enciende) para el ETA de los paneles. */
  etaT?: number; etaWhat?: string;
}

/** Radio de órbita para un cuerpo: lo bastante alto para su atmósfera o anillos, bajo para observarlo. */
export function orbitRadiusFor(sim: Simulation, id: string): number {
  const tr = sim.kb.tracks.get(id);
  const R = tr?.radius?.v ?? 1e6;
  const gas = (tr?.mass?.v ?? 0) > 5e25;
  const r = gas ? 3 * R : tr?.kind === 'moon' ? R * 1.6 + 100e3 : R * 1.6 + 200e3;
  // dentro de un tercio de la esfera de Hill: más afuera la marea del padre deforma la órbita en pocas vueltas (una luna
  // chica muy adentro del pozo de un gigante puede no tener ninguna órbita estable, como Fobos)
  const h = hillRadius(sim, id);
  return Number.isFinite(h) ? Math.min(r, 0.33 * h) : r;
}

/** Perigeo bajo para encender una salida con efecto Oberth: 1,1 radios + 300 km, y por fuera de los anillos si los tiene
 *  (los de Saturno llegan a 2,27 radios: pasar por adentro sería atravesarlos). */
export function lowPerigee(sim: Simulation, id: string): number {
  const R = sim.kb.tracks.get(id)?.radius?.v ?? 0, sid = sim.kb.tracks.get(id)?.systemId;
  const rings = sid ? sim.u.sys(sid).byId.get(id)?.surface.rings : undefined;
  return Math.max(1.1 * R + 300e3, rings ? 1.05 * rings.outer : 0);
}

/** Radio de la esfera de Hill de un cuerpo respecto de su padre (∞ si no se sabe o el padre es la estrella). */
export function hillRadius(sim: Simulation, id: string): number {
  const kb = sim.kb, tr = kb.tracks.get(id), par = tr?.parent ? kb.tracks.get(tr.parent) : null;
  if (!tr?.mass || !par || par.kind === 'star' || !par.mass) return Infinity;
  const p = kb.predict(id, sim.t), q = kb.predict(par.id, sim.t);
  return p && q ? len(sub(p.r, q.r)) * Math.cbrt(tr.mass.v / (3 * par.mass.v)) : Infinity;
}

/** Cadena de cuerpos desde el objetivo hasta la estrella: [objetivo, padre, abuelo…]. */
function chainOf(sim: Simulation, id: string): string[] {
  const out: string[] = [];
  for (let c: string | null = id; c; c = sim.kb.tracks.get(c)?.parent ?? null) { out.push(c); if (out.length > 6) break; }
  return out;
}

/** Parámetro de impacto que da un periastro rp con exceso hiperbólico vInf alrededor de mu. */
const impactParam = (rp: number, vInf: number, mu: number) => rp * Math.sqrt(1 + (2 * mu) / (rp * vInf * vInf));

/** ¿Hace falta observar el cuerpo antes de planificar con él? (órbita sin determinar o incierta frente a la buscada) */
function needsObs(sim: Simulation, id: string, rT: number): boolean {
  const tr = sim.kb.tracks.get(id);
  if (!tr || !tr.x) return true;
  const p = sim.kb.predict(id, sim.t);
  return !p || p.sigma > Math.max(2000, 0.08 * rT);
}

/**
 * Observar para determinar la órbita del cuerpo (como pide la misión al llegar a un sistema): sin órbita, barrido con
 * la cámara sobre su región inferida; con órbita, seguimiento (cámara y radar cada 20 min) o, si es una etapa
 * intermedia, mediciones con la proa hacia él. Devuelve la nota para el piloto.
 */
function observeStep(sim: Simulation, id: string, isGoal: boolean, o: OrbitState): string {
  const name = sim.kb.tracks.get(id)?.name ?? id;
  const p = sim.kb.predict(id, sim.t);
  if (sim.obs) {
    if (sim.obs.mode === 'medir' && p) { sim.ap.point = 'custom'; sim.ap.customDir = norm(sub(p.r, sim.shipEst().r)); }
    return `Observando ${name} para determinar su órbita (${p ? '±' + fmtKm(p.sigma) : 'sin órbita'}): ${sim.obs.status}.`;
  }
  o.obsCount = (o.obsCount ?? 0) + 1;
  for (const inst of ['cam', 'radar'] as const) if (!sim.ship.instruments[inst]) sim.setInstrument(inst, true);
  const tr = sim.kb.tracks.get(id);
  if (!tr?.x) { sim.startObservation('cam', id, 600, 'barrido'); return `Buscando ${name}: barrido con la cámara sobre su región inferida.`; }
  if (isGoal) { sim.startObservation('cam', id, 4 * 3600, 'seguir'); return `Siguiendo a ${name} con cámara y radar para afinar su órbita.`; }
  if (p) { sim.ap.point = 'custom'; sim.ap.customDir = norm(sub(p.r, sim.shipEst().r)); }
  sim.startObservation('cam', id, 300, 'medir');
  return `Midiendo a ${name} con la cámara.`;
}

/** Δv del motor con el LH₂ a bordo, dejando 10 % de reserva (ecuación del cohete). */
export function dvAvailable(sim: Simulation): number {
  const m0 = shipMass(sim.ship);
  return MAIN_VE * Math.log(m0 / (m0 - 0.9 * sim.ship.lh2));
}

/** Tiempo hasta el próximo periastro de la cónica relativa (0 si ya pasó en una hipérbola). */
export function timeToPeri(rel: { r: Vec3; v: Vec3 }, mu: number): number {
  if (orbitSummary(rel, mu).bound) return timeToTrueAnomaly(rel, mu, 0);
  if (dot(rel.r, rel.v) >= 0) return 0;
  const rv = (dt: number) => { const s = dt ? propagate(rel, mu, dt) : rel; return dot(s.r, s.v); };
  let lo = 0, hi = 60;
  while (rv(hi) < 0 && hi < 40 * 86400) { lo = hi; hi *= 2; }
  if (rv(hi) < 0) return Infinity;
  for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2; if (rv(m) < 0) lo = m; else hi = m; }
  return lo;
}

/**
 * Velocidad que hace falta en `rv` para salir por una hipérbola con exceso `vInf` (vector) alrededor de `mu`: la cónica
 * que pasa por rv y cuya asíntota de salida es vInf. Con θ el ángulo entre rv y la asíntota (lo que falta barrer hasta
 * ν∞) y k = √(e² − 1), la ecuación de la cónica queda (μ/v∞²)k² − r·sinθ·k − r(1 − cosθ) = 0. Null si rv y la
 * asíntota son paralelos (salida radial).
 */
export function hyperbolaThrough(rv: Vec3, vInf: Vec3, mu: number): Vec3 | null {
  const r = len(rv), vi = len(vInf);
  if (vi < 1 || r <= 0) return null;
  const rh = norm(rv), sh = norm(vInf);
  const cosT = Math.max(-1, Math.min(1, dot(rh, sh))), sinT = Math.sqrt(1 - cosT * cosT);
  if (sinT < 1e-3) return null;
  const th = norm(cross(cross(rh, sh), rh));        // en el plano (r, asíntota), hacia la asíntota
  const A = mu / (vi * vi), B = r * sinT, C = r * (1 - cosT);
  const k = (B + Math.sqrt(B * B + 4 * A * C)) / (2 * A);
  const e = Math.sqrt(1 + k * k), p = A * k * k;
  const nu = Math.acos(-1 / e) - Math.acos(cosT);
  const f = Math.sqrt(mu / p);
  return add(scale(rh, f * e * Math.sin(nu)), scale(th, f * (1 + e * Math.cos(nu))));
}

/**
 * Salida de una luna hacia la órbita de su planeta (como el encendido transterrestre de las Apollo): la velocidad con la
 * que la nave deja la esfera de la luna se suma a la de la luna, así que el exceso hiperbólico tiene que apuntar CONTRA
 * su movimiento para que la órbita alrededor del planeta caiga hasta el periastro buscado rTP (con un exceso prógrado
 * la nave sube a una órbita enorme, de semanas). Se elige, en la próxima vuelta, el instante de menor Δv.
 */
function moonDeparture(sim: Simulation, moonId: string, muMoon: number, planetId: string, rTP: number, rel: { r: Vec3; v: Vec3 }) {
  const kb = sim.kb, t0 = sim.t;
  const muP = 6.674e-11 * (kb.tracks.get(planetId)?.mass?.v ?? 0);
  const soi = modelSoi(kb, kb.tracks.get(moonId)!, t0);
  if (!(muP > 0) || !Number.isFinite(soi)) return null;
  // exceso necesario cuando la nave deje la esfera (la luna se movió para entonces)
  const vInfAt = (tb: number, guess: number): Vec3 | null => {
    const te = tb + soi / Math.max(300, guess);
    const pm = kb.predict(moonId, te), pp = kb.predict(planetId, te);
    if (!pm || !pp) return null;
    const R = sub(pm.r, pp.r), V = sub(pm.v, pp.v), Rl = len(R), rh = norm(R);
    const tHat = norm(sub(V, scale(rh, dot(V, rh))));
    const vDes = Math.sqrt(muP * (2 / Rl - 2 / (Rl + rTP)));     // en el ápside que queda a la distancia de la luna
    return sub(scale(tHat, vDes), V);
  };
  const Rm = kb.tracks.get(moonId)?.radius?.v ?? 0;
  const g0 = vInfAt(t0, 800);
  if (!g0) return null;
  const guess = len(g0);
  const sum = orbitSummary(rel, muMoon);
  const span = sum.bound && Number.isFinite(sum.T) ? Math.min(sum.T, 3 * 86400) : 6 * 3600;
  return bestHyperBurn(rel, muMoon, Rm, t0, t0 + 300, span, tb => vInfAt(tb, guess));
}

type HyperBurn = { tB: number; dv: Vec3; vInf: number; vInfVec: Vec3 };

/**
 * El instante (entre tFrom y tFrom + span, sobre la órbita actual propagada) en que un solo encendido deja la nave en la
 * hipérbola de salida con el exceso `vInfAt(t)`, con el menor Δv. Descarta hipérbolas que todavía tienen el periastro
 * por delante y pasan a menos de 1,08 radios del cuerpo.
 */
function bestHyperBurn(rel: { r: Vec3; v: Vec3 }, mu: number, R: number, t0: number, tFrom: number, span: number, vInfAt: (tb: number) => Vec3 | null): HyperBurn | null {
  let best: HyperBurn | null = null;
  const tryAt = (tb: number) => {
    const st = propagate(rel, mu, tb - t0), vi = vInfAt(tb);
    const vReq = vi ? hyperbolaThrough(st.r, vi, mu) : null;
    if (!vReq || !vi) return;
    if (dot(st.r, vReq) < 0 && orbitSummary({ r: st.r, v: vReq }, mu).rp < 1.08 * R + 20e3) return;
    const dv = sub(vReq, st.v);
    if (!best || len(dv) < len(best.dv)) best = { tB: tb, dv, vInf: len(vi), vInfVec: vi };
  };
  const N = 120, step = span / N;
  for (let i = 0; i <= N; i++) tryAt(tFrom + i * step);
  if (!best) return null;
  const c = (best as HyperBurn).tB;
  for (let i = -20; i <= 20; i++) tryAt(Math.max(tFrom, c + (i / 20) * step));
  return best;
}

export interface TransferWindow { from: string; to: string; t1: number; t2: number; vInf1: Vec3; vInf2: number; dep: number; cap: number }

/**
 * Ventana de transferencia entre dos cuerpos que orbitan el mismo padre (de la Tierra a Marte alrededor del Sol, de una
 * luna a otra alrededor de su planeta), como se planifica una misión real con cónicas encadenadas: arco de Lambert
 * entre las posiciones de los dos cuerpos, barriendo el día de salida (varias oportunidades, de tres a cinco años) y el tiempo de
 * vuelo, y el costo de cada punto del «porkchop» con el efecto Oberth en las dos puntas: salida con un encendido desde la
 * órbita de estacionamiento (√(v∞² + v_esc²) − v, más el giro de plano si la asíntota sale de ella) y captura en el
 * periastro buscado. Δv en m/s.
 */
export function transferWindow(sim: Simulation, from: string, to: string, park: { r: Vec3; v: Vec3 }, rT: number, rA: number): TransferWindow | null {
  const kb = sim.kb, t0 = sim.t;
  const fT = kb.tracks.get(from), tT = kb.tracks.get(to), par = fT?.parent;
  if (!fT || !tT || !par || tT.parent !== par) return null;
  const pT = kb.tracks.get(par)!;
  const muPar = 6.674e-11 * (pT.kind === 'star' ? kb.starMass.get(sim.ship.systemId)?.v ?? 0 : pT.mass?.v ?? 0);
  const muFrom = 6.674e-11 * (fT.mass?.v ?? 0), muTo = 6.674e-11 * (tT.mass?.v ?? 0);
  // en una órbita elíptica se enciende en el periastro, donde la nave va más rápido (efecto Oberth)
  const ps = orbitSummary(park, muFrom), hPark = norm(cross(park.r, park.v));
  const rPark = ps.bound ? ps.rp : len(park.r), vPark = ps.bound ? Math.sqrt(muFrom * (2 / ps.rp - 1 / ps.a)) : len(park.v);
  const relAt = (id: string, tt: number) => {
    const a = kb.predict(id, tt), b = kb.predict(par, tt);
    return a && b ? { r: sub(a.r, b.r), v: sub(a.v, b.v) } : null;
  };
  const f0 = relAt(from, t0), g0 = relAt(to, t0);
  if (!f0 || !g0 || !(muPar > 0)) return null;
  const P1 = orbitSummary(f0, muPar).T, P2 = orbitSummary(g0, muPar).T;
  const syn = Number.isFinite(P1) && Number.isFinite(P2) && Math.abs(1 / P1 - 1 / P2) > 1e-14 ? 1 / Math.abs(1 / P1 - 1 / P2) : 365.25 * 86400;
  // varias oportunidades: las ventanas cambian de una a otra (órbitas excéntricas e inclinadas; Venus repite cada 8
  // años); al menos tres años o un período sinódico y algo (Tierra–Marte: 2,1 años), con una penalización por esperar
  const YR = 365.25 * 86400, horizon = Math.min(Math.max(1.1 * syn, 3 * YR), 5 * YR);
  const aH = (len(f0.r) + len(g0.r)) / 2, tH = Math.PI * Math.sqrt(aH ** 3 / muPar);
  const Rpar = pT.radius?.v ?? 0;
  const vCapT = Math.sqrt(muTo * (2 / rT - 2 / (rT + rA)));
  // salida desde la órbita de estacionamiento: si la asíntota sale del plano de esa órbita (declinación δ), el encendido
  // también gira el plano (en una misión real se elige el plano al lanzar; acá la nave ya está en órbita)
  const depCost = (vi: Vec3) => {
    const vp = Math.sqrt(dot(vi, vi) + (2 * muFrom) / rPark), sd = Math.min(1, Math.abs(dot(norm(vi), hPark)));
    return Math.sqrt(vp * vp + vPark * vPark - 2 * vp * vPark * Math.sqrt(1 - sd * sd));
  };
  const capCost = (vi: number) => Math.sqrt(vi * vi + (2 * muTo) / rT) - vCapT;
  const normal = cross(f0.r, f0.v);
  let best: (TransferWindow & { cost: number }) | null = null;
  const tryOne = (t1: number, tof: number) => {
    if (tof <= 0) return;
    const a = relAt(from, t1), b = relAt(to, t1 + tof);
    if (!a || !b) return;
    const sol = lambert(a.r, b.r, tof, muPar, normal);
    if (!sol) return;
    if (orbitSummary({ r: a.r, v: sol.v1 }, muPar).rp < Rpar * 1.15) return;
    const vi1 = sub(sol.v1, a.v), vi2 = len(sub(b.v, sol.v2));
    const dep = depCost(vi1), cap = capCost(vi2);
    // penalización por duración (≈ 30 m/s por año de espera y de vuelo): una ventana más lejana sólo si ahorra de verdad
    const cost = dep + cap + 1e-6 * (t1 + tof - t0);
    if (!best || cost < best.cost) best = { from, to, t1, t2: t1 + tof, vInf1: vi1, vInf2: vi2, dep, cap, cost };
  };
  const NI = Math.ceil(horizon / (8 * 86400));   // un día de salida cada ~8 días: las ventanas duran semanas
  for (let i = 0; i <= NI; i++) for (let j = 0; j <= 40; j++) tryOne(t0 + 3600 + horizon * (i / NI), tH * (0.4 + 1.2 * (j / 40)));
  if (!best) return null;
  let st1 = horizon / NI, stof = (tH * 1.2) / 40;
  for (let it = 0; it < 40; it++) {
    const c = best as TransferWindow & { cost: number };
    for (const [d1, d2] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) tryOne(Math.max(t0 + 3600, c.t1 + d1 * st1), c.t2 - c.t1 + d2 * stof);
    if (best === c) { st1 /= 2; stof /= 2; }
  }
  return best;
}

/** Órbita buscada alrededor del cuerpo de una etapa: periastro rT y apoastro rA (elíptica en los gigantes). */
function stageOrbit(sim: Simulation, o: OrbitState, stage: string, goal: string): { rT: number; rA: number } {
  const kb = sim.kb;
  const pg = kb.predict(goal, sim.t), ps = kb.predict(stage, sim.t);
  const rT = stage === goal ? orbitRadiusFor(sim, goal) : Math.max(orbitRadiusFor(sim, stage), pg && ps ? 0.8 * len(sub(pg.r, ps.r)) : 0);
  const gasSt = (kb.tracks.get(stage)?.mass?.v ?? 0) > 5e25, soiSt = modelSoi(kb, kb.tracks.get(stage)!, sim.t);
  const rA = stage === goal && (gasSt || o.ellip) ? Math.max(rT, Math.min(0.3 * soiSt, 25 * rT)) : rT;
  return { rT, rA };
}

export function startOrbit(sim: Simulation) {
  sim.ai.orbit = { stage: null, rT: 0, tArrive: 0, tof: 0, tcm: 0, fixes: 0, fold: null, foldDone: false };
  sim.ai.phase = 'plan'; sim.ai.tPhase = sim.t;
}

function phase(sim: Simulation, p: typeof sim.ai.phase) { if (sim.ai.phase !== p) { sim.ai.phase = p; sim.ai.tPhase = sim.t; } }

export function tickOrbit(sim: Simulation) {
  const ai = sim.ai, o = ai.orbit;
  if (!o || !ai.targetId) return;
  const s = sim.ship, ap = sim.ap, kb = sim.kb, sid = s.systemId;
  const goal = ai.targetId, goalName = kb.tracks.get(goal)?.name ?? goal;
  // ── 0 · pliegue en curso (el propio, dentro del sistema): antes de cualquier espera, para no perder el tránsito ──
  if (sim.warp.phase === 'forming') { o.foldDone = true; phase(sim, 'formacion'); ap.point = 'killrot'; ai.note = 'Formando el campo para el salto dentro del sistema: nave quieta y motor apagado.'; return; }
  if (sim.warp.phase === 'transit' && sim.warp.transit) {
    o.foldDone = true; phase(sim, 'transito');
    ai.note = `Pliegue dentro del sistema: ${(transitProgress(sim.warp.transit, sim.t) * 100).toFixed(1)} %, salida en ${fmtDuration(Math.max(0, sim.warp.transit.tArrive - sim.t))}.`;
    return;
  }
  if (sid === 'transito') return;
  const est = sim.shipEst();
  const ref = modelReference(kb, sid, est.r, sim.t);
  const chain = chainOf(sim, goal);
  const burn = ap.burn?.active ? ap.burn : null;
  const burnNote = (what: string) => {
    if (!burn) return '';
    const dv = len(burn.dvRemaining);
    return sim.t < burn.tStart ? `Encendido de ${what} en ${fmtDuration(burn.tStart - sim.t)} (${dv.toFixed(0)} m/s).` : `Encendiendo (${what}): faltan ${dv.toFixed(0)} m/s, ≈ ${fmtDuration(burnDuration(s, dv))}.`;
  };
  if (burn) ap.point = sim.t > burn.tStart - 900 ? 'node' : 'hold';
  if (!burn) o.guide = null;
  else if (o.guide && sim.t >= burn.tStart) {
    // guiado en lazo cerrado: el Δv que falta es el de ahora hasta el mismo blanco, no el vector calculado antes
    const g = o.guide;
    let dv: Vec3 | null = null;
    if (g.kind === 'lambert') {
      const pi = planIntercept(kb, sid, g.stage, est.r, est.v, sim.t, sim.t, g.tArrive, g.aim);
      if (pi.ok) dv = pi.dv1;
    } else if (g.kind === 'energy') {
      // dirección fija en el marco orbital local (la del encendido planificado: prógrado, normal, radial) y corte al
      // llegar a la energía del arco: así se vuela un encendido largo centrado en su nodo
      const pb = kb.predict(g.body, sim.t);
      if (pb) {
        const rel = { r: sub(est.r, pb.r), v: sub(est.v, pb.v) }, v = len(rel.v), vT2 = 2 * (g.eps + g.mu / len(rel.r));
        const dir = norm(orbitalToInertial(g.dirO, rel.r, rel.v)), along = Math.max(0.3, dot(dir, norm(rel.v)));
        const need = vT2 > 0 ? Math.sqrt(vT2) - v : 0;
        dv = need > 0 ? scale(dir, need / along) : v3();
        // fase terminal de una salida hiperbólica: con la mitad de la energía ya ganada, el resto se guía en lazo cerrado
        // hacia la asíntota planificada (la hipérbola que pasa por acá con ese exceso), como el guiado terminal de un
        // lanzador; la dirección fija en el marco orbital sola deja la asíntota corrida varios grados si gira el plano
        g.need0 ??= need;
        if (g.vInf && need < 0.5 * g.need0) {
          const vh = hyperbolaThrough(rel.r, g.vInf, g.mu), d2 = vh ? sub(vh, rel.v) : null;
          if (d2 && len(d2) < (2 * Math.max(0, need)) / along + 30) dv = d2;
        }
      }
    } else {
      const pb = kb.predict(g.body, sim.t);
      const rel = pb ? { r: sub(est.r, pb.r), v: sub(est.v, pb.v) } : null;
      const vReq = rel ? hyperbolaThrough(rel.r, g.vInf, g.mu) : null;
      if (rel && vReq) dv = sub(vReq, rel.v);
    }
    if (dv) {
      // fin: lo que falta es poco o ya apunta para atrás respecto del empuje en curso
      if (len(dv) < 0.3 || dot(dv, burn.dvRemaining) <= 0) { burn.active = false; burn.dvRemaining = v3(); ap.point = 'hold'; ap.holdQ = null; o.guide = null; }
      else burn.dvRemaining = dv;
    }
  }
  if (!burn && sim.t < (o.nextT ?? 0)) return;
  const wait = (dt: number) => { o.nextT = sim.t + dt; };
  const near = !burn ? stationTooClose(sim) : null;
  if (near) { ap.point = 'hold'; ai.note = `Separándome de ${near.name}: ${near.d.toFixed(0)} m (el motor enciende a más de 500 m de la estación).`; return; }

  // ── 0b · planeta lejano: un salto de pliegue dentro del sistema hasta cerca de él, sobre el nivel isopotencial
  // (desde la esfera del cuerpo actual la velocidad relativa es chica y la captura, barata). Una transferencia con
  // el motor entre planetas pide decenas de km/s; la Golondrina lleva pocos. ──
  const planet = chain[chain.length - 2];
  const inPlanet = !!planet && chain.slice(0, chain.length - 1).includes(ref.id);
  const pP = planet ? kb.predict(planet, sim.t) : null;
  const soiP = planet ? modelSoi(kb, kb.tracks.get(planet)!, sim.t) : 0;
  const far = !!planet && !inPlanet && !!pP && len(sub(est.r, pP.r)) > 3 * Math.min(soiP, 1e12);
  // el pliegue sale sobre el nivel isopotencial de partida: sólo sirve si ese nivel pasa cerca del planeta (no cambia la
  // distancia a la estrella; la energía no es gratis). Se prueba una vez, rápido, antes de prepararlo.
  // un salto que apunta a un planeta mal conocido sale lejos de él: primero se determina su órbita desde donde estamos
  if (far && !o.foldDone && !burn && (sim.obs || needsObs(sim, planet!, orbitRadiusFor(sim, planet!)))) {
    if (!sim.obs && (o.obsCount ?? 0) > 40) { ai.active = false; ai.orbit = null; sim.say('aviso', `Piloto IA: después de 40 observaciones la órbita de ${kb.tracks.get(planet!)?.name} sigue incierta.`); return; }
    phase(sim, 'observar');
    ai.note = observeStep(sim, planet!, planet === goal, o);
    return;
  }
  if (far && !o.foldDone && !o.fold) {
    const sol = solveWarp(kb, sim.navInfo(sid), est.r, est.v, sim.t, sim.navInfo(sid), planet!, norm(sub(est.r, pP!.r)), 400, shipMass(s), true);
    const useful = (sol.ok || sol.problems.every(p => /energ|acumul/i.test(p))) && len(sub(sol.exit, est.r)) > 1e8 && len(sub(sol.exit, pP!.r)) < 3 * Math.min(soiP, 1e12);
    if (!useful) o.foldDone = true;
  }
  // viabilidad: salida del pozo actual + transferencia (tipo Hohmann alrededor de la estrella) + captura, contra el Δv a bordo
  if (far && !o.checked && (o.foldDone || !o.fold)) {
    o.checked = true;
    const star = chain[chain.length - 1], pS = kb.predict(star, sim.t), muS = 6.674e-11 * (kb.starMass.get(sid)?.v ?? 0);
    const r1 = pS ? len(sub(est.r, pS.r)) : 0, r2 = pS ? len(sub(pP!.r, pS.r)) : 0;
    if (muS > 0 && r1 > 0 && r2 > 0 && o.foldDone) {
      const vInf1 = Math.abs(Math.sqrt(muS / r1) * (Math.sqrt((2 * r2) / (r1 + r2)) - 1)), vInf2 = Math.abs(Math.sqrt(muS / r2) * (1 - Math.sqrt((2 * r1) / (r1 + r2))));
      const relR = sub(est.r, ref.p), relV = sub(est.v, ref.v);
      const dep = ref.id === star ? vInf1 : Math.max(0, Math.sqrt(vInf1 * vInf1 + (2 * ref.mu) / len(relR)) - len(relV));
      const muP = 6.674e-11 * (kb.tracks.get(planet!)?.mass?.v ?? 0), rTp = orbitRadiusFor(sim, planet!);
      const gasP = (kb.tracks.get(planet!)?.mass?.v ?? 0) > 5e25, rAe = Math.min(0.3 * soiP, 25 * rTp);
      const capTo = (rA: number) => Math.sqrt(vInf2 * vInf2 + (2 * muP) / rTp) - Math.sqrt(muP * (2 / rTp - 2 / (rTp + rA)));
      const m0 = shipMass(s), avail = MAIN_VE * Math.log(m0 / (m0 - 0.9 * s.lh2));
      let need = dep + capTo(gasP ? rAe : rTp);
      // un planeta rocoso: si la captura circular no alcanza, una elíptica (periastro bajo, apoastro lejano) cuesta una fracción
      if (!gasP && need > avail && dep + capTo(rAe) <= avail) {
        o.ellip = true; need = dep + capTo(rAe);
        sim.say('asistente', `Piloto IA: la órbita baja de ${goalName} pide más Δv del que hay a bordo; la captura va a ser elíptica (periastro ${fmtKm(rTp - (kb.tracks.get(planet!)?.radius?.v ?? 0))}, apoastro ${fmtKm(rAe - (kb.tracks.get(planet!)?.radius?.v ?? 0))} de altitud): ≈ ${(need / 1000).toFixed(1)} km/s de ${(avail / 1000).toFixed(1)}.`);
      }
      if (need > avail) {
        ai.active = false; ai.orbit = null; ap.burn = null; sim.maneuvers = [];
        sim.say('aviso', `Piloto IA: la órbita de ${goalName} pide ≈ ${(need / 1000).toFixed(1)} km/s con el motor (salida, transferencia y captura) y el LH₂ a bordo da ≈ ${(avail / 1000).toFixed(1)} km/s. Un pliegue no ayuda: sale al mismo nivel de potencial. Para planetas de otra órbita, conviene saltar desde otro sistema eligiendo «Salir cerca de» ese planeta.`);
        return;
      }
    }
  }
  if (far && !o.foldDone) {
    {
      o.fold ??= { vEff: 400, awaitConfirm: false, confirmed: false, fails: 0, quiet: true };
      if (o.fold.fails > 20) { o.foldDone = true; sim.say('asistente', `Piloto IA: no encuentro un pliegue útil hacia ${kb.tracks.get(planet)?.name ?? planet}; intento con el motor.`); }
      else { foldStep(sim, o.fold, sid, planet, norm(sub(est.r, pP.r)), kb.tracks.get(planet)?.name ?? planet, ' (dentro del sistema)'); if (sim.warp.phase !== 'idle') o.foldDone = true; return; }
    }
  }

  // ── 1 · salir de un cuerpo que no está en el camino ──
  if (!chain.includes(ref.id)) {
    phase(sim, 'salida');
    if (burn) { ai.note = burnNote(`salida de ${ref.name}`); return; }
    const rel = { r: sub(est.r, ref.p), v: sub(est.v, ref.v) }, r = len(rel.r), sum = orbitSummary(rel, ref.mu);
    const soi = modelSoi(kb, kb.tracks.get(ref.id)!, sim.t);
    if (!sum.bound || sum.ra > 1.2 * soi) { ai.note = `Saliendo de la esfera de ${ref.name}: ${fmtKm(r)} de ${fmtKm(soi)}.`; wait(120); return; }
    // hacia otro cuerpo del mismo padre (de la Tierra a Marte, de una luna a otra): ventana de transferencia y un solo
    // encendido desde la órbita de estacionamiento, en el punto que deja la asíntota de salida sobre el arco planificado
    const par = kb.tracks.get(ref.id)?.parent;
    const next = par && chain.includes(par) ? chain[chain.indexOf(par) - 1] : undefined;
    if (par && next) {
      const nextName = kb.tracks.get(next)?.name ?? next;
      const { rT: rTn, rA: rAn } = stageOrbit(sim, o, next, goal);
      if (!o.depPlan || o.depPlan.from !== ref.id || o.depPlan.to !== next || o.depPlan.t1 < sim.t - 6 * 3600) {
        const w = transferWindow(sim, ref.id, next, rel, rTn, rAn);
        if (!w) { ai.note = `Sin ventana de transferencia hacia ${nextName}.`; wait(3600); return; }
        if (w.dep + w.cap > dvAvailable(sim)) {
          ai.active = false; ai.orbit = null; ap.burn = null; sim.maneuvers = [];
          sim.say('aviso', `Piloto IA: la mejor ventana hacia ${nextName} pide ≈ ${((w.dep + w.cap) / 1000).toFixed(1)} km/s (salida ${(w.dep / 1000).toFixed(1)}, captura ${(w.cap / 1000).toFixed(1)}) y el LH₂ a bordo da ≈ ${(dvAvailable(sim) / 1000).toFixed(1)} km/s. No la intento.`);
          return;
        }
        o.depPlan = w;
        sim.say('asistente', `Piloto IA: ventana hacia ${nextName}: salida en ${fmtDuration(w.t1 - sim.t)}, vuelo de ${fmtDuration(w.t2 - w.t1)}. Encendido de ≈ ${w.dep.toFixed(0)} m/s desde la órbita de ${ref.name} (sale de su esfera a ${(len(w.vInf1) / 1000).toFixed(2)} km/s), llegada a ${(w.vInf2 / 1000).toFixed(2)} km/s y captura de ≈ ${w.cap.toFixed(0)} m/s.`);
      }
      const dp = o.depPlan, Tp = Number.isFinite(sum.T) ? sum.T : 6 * 3600;
      // órbita muy elíptica (recién llegada de la luna): el perigeo, donde se va a encender, se mueve miles de km con la
      // atracción de la luna que se aleja; mientras falta, se corrige con un encendido tangencial chico (cerca del apogeo
      // cuesta poco), como las correcciones de una misión real antes de una maniobra en el perigeo
      const Rb = kb.tracks.get(ref.id)?.radius?.v ?? 0, rpWant = lowPerigee(sim, ref.id);
      if (sum.bound && sum.e > 0.5 && dp.t1 - sim.t > 1.5 * 86400 && (sum.rp < 1.05 * Rb + 150e3 || Math.abs(sum.rp - rpWant) > 0.25 * rpWant)) {
        const rh = norm(rel.r), vr = dot(rel.v, rh), th = norm(cross(norm(cross(rel.r, rel.v)), rh));
        let lo = 0, hi = 2 * len(rel.v) + 100;
        for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if (orbitSummary({ r: rel.r, v: add(scale(rh, vr), scale(th, m)) }, ref.mu).rp < rpWant) lo = m; else hi = m; }
        const dvC = sub(add(scale(rh, vr), scale(th, (lo + hi) / 2)), rel.v);
        if (len(dvC) > 0.5 && len(dvC) < 400 && len(dvC) < dvAvailable(sim)) {
          ap.burn = { active: true, dvRemaining: dvC, tStart: sim.t + 120, label: `ajuste del perigeo de ${ref.name}` };
          o.guide = null;
          sim.say('asistente', `Piloto IA: el perigeo de ${ref.name} quedó a ${fmtKm(sum.rp - Rb)} de altitud (la gravedad de la luna al alejarse); lo llevo a ${fmtKm(rpWant - Rb)} con ${len(dvC).toFixed(1)} m/s antes de la salida hacia ${nextName}.`);
          return;
        }
      }
      if (dp.t1 - sim.t > Math.min(Tp + 1800, 1.5 * 86400)) {
        ap.point = 'hold';
        wait(Math.max(60, Math.min(6 * 3600, dp.t1 - sim.t - Math.min(Tp + 1800, 1.5 * 86400))));
        o.etaT = dp.t1; o.etaWhat = `ventana de salida hacia ${nextName}`;
        ai.note = `En órbita de ${ref.name}, esperando la ventana hacia ${nextName}: encendido en ${fmtDuration(dp.t1 - sim.t)}.`;
        return;
      }
      // cerca de la ventana: el exceso exacto con el modelo de ahora y el punto de la órbita donde encender
      const relAt = (id: string, tt: number) => { const a = kb.predict(id, tt), b = kb.predict(par, tt); return a && b ? { r: sub(a.r, b.r), v: sub(a.v, b.v) } : null; };
      const pt = kb.tracks.get(par)!, muPar = 6.674e-11 * (pt.kind === 'star' ? kb.starMass.get(sid)?.v ?? 0 : pt.mass?.v ?? 0);
      const a1 = relAt(ref.id, dp.t1), b2 = relAt(next, dp.t2);
      const sol = a1 && b2 ? lambert(a1.r, b2.r, dp.t2 - dp.t1, muPar, cross(a1.r, a1.v)) : null;
      const vInf = sol && a1 ? sub(sol.v1, a1.v) : dp.vInf1;
      const hb = bestHyperBurn(rel, ref.mu, kb.tracks.get(ref.id)?.radius?.v ?? 0, sim.t, Math.max(sim.t + 300, dp.t1 - Tp / 2), Tp, () => vInf);
      if (hb && len(hb.dv) <= dvAvailable(sim) && len(hb.dv) <= 1.3 * dp.dep + 150) {
        const dur = burnDuration(s, len(hb.dv));
        ap.burn = { active: true, dvRemaining: hb.dv, tStart: hb.tB - dur / 2, label: `salida de ${ref.name} hacia ${nextName}` };
        const st = propagate(rel, ref.mu, hb.tB - sim.t);
        const dirH = norm(inertialToOrbital(hb.dv, st.r, st.v));
        o.guide = dur > 120 && dirH.x > 0.8 ? { kind: 'energy', body: ref.id, mu: ref.mu, eps: len(vInf) ** 2 / 2, dirO: dirH, vInf } : { kind: 'hyper', body: ref.id, mu: ref.mu, vInf };
        o.etaT = hb.tB; o.etaWhat = `encendido de salida hacia ${nextName}`;
        sim.say('asistente', `Piloto IA: encendido de salida hacia ${nextName} en ${fmtDuration(hb.tB - sim.t)}: ${len(hb.dv).toFixed(0)} m/s (≈ ${fmtDuration(dur)} de motor, centrado en el punto de la órbita que deja la asíntota sobre el arco).`);
        return;
      }
      // sin un encendido posible desde esta órbita: no se sale a ciegas (una salida prógrada cualquiera gasta el LH₂
      // sin rumbo); se lo dice y se devuelve el mando
      ai.active = false; ai.orbit = null; ap.burn = null; sim.maneuvers = [];
      sim.say('aviso', `Piloto IA: desde esta órbita la salida hacia ${nextName} pide ${hb ? `${len(hb.dv).toFixed(0)} m/s (planificada: ${dp.dep.toFixed(0)})` : 'un encendido imposible'} y el LH₂ da ≈ ${dvAvailable(sim).toFixed(0)} m/s. No la intento.`);
      return;
    }
    // una luna del cuerpo buscado: salida dirigida, con el periastro alrededor del planeta donde se lo busca
    if (par && !next && chain.includes(par) && kb.tracks.get(par)?.kind !== 'star') {
      const pg = kb.predict(goal, sim.t), pp = kb.predict(par, sim.t);
      const rTP = par === goal ? orbitRadiusFor(sim, goal) : Math.max(orbitRadiusFor(sim, par), pg && pp ? 0.8 * len(sub(pg.r, pp.r)) : 0);
      const dep = moonDeparture(sim, ref.id, ref.mu, par, rTP, rel);
      if (dep && len(dep.dv) <= dvAvailable(sim)) {
        const dur = burnDuration(s, len(dep.dv));
        ap.burn = { active: true, dvRemaining: dep.dv, tStart: dep.tB - dur / 2, label: `salida de ${ref.name}` };
        const stD = propagate(rel, ref.mu, dep.tB - sim.t);
        const dirM = norm(inertialToOrbital(dep.dv, stD.r, stD.v));
        o.guide = dur > 120 && dirM.x > 0.8 ? { kind: 'energy', body: ref.id, mu: ref.mu, eps: dep.vInf ** 2 / 2, dirO: dirM, vInf: dep.vInfVec } : { kind: 'hyper', body: ref.id, mu: ref.mu, vInf: dep.vInfVec };
        o.etaT = dep.tB; o.etaWhat = `encendido de salida de ${ref.name}`;
        const parName = kb.tracks.get(par)?.name ?? par, parR = kb.tracks.get(par)?.radius?.v ?? 0;
        sim.say('asistente', `Piloto IA: salida de ${ref.name} hacia ${parName}: ${len(dep.dv).toFixed(0)} m/s en ${fmtDuration(dep.tB - sim.t)}, para dejar su esfera a ${dep.vInf.toFixed(0)} m/s contra su movimiento y caer hasta ${fmtKm(rTP - parR)} de altitud sobre ${parName}.`);
        return;
      }
    }
    // de una luna a otro planeta (de Selene a Venus): se sale de la luna hacia un perigeo bajo de su planeta y la salida
    // hacia el otro planeta se enciende en ese perigeo, a ~10 km/s: por el efecto Oberth unos cientos de m/s dan el
    // mismo exceso que kilómetros por segundo desde lejos (es la ruta que se estudia para salir de la órbita lunar).
    // La ventana se planifica antes y la salida de la luna se programa para pasar por el perigeo en ese momento.
    const gp = par ? kb.tracks.get(par)?.parent : undefined;
    const nextG = par && gp && chain.includes(gp) ? chain[chain.indexOf(gp) - 1] : undefined;
    if (par && nextG) {
      const parT = kb.tracks.get(par)!, muP = 6.674e-11 * (parT.mass?.v ?? 0), Rp = parT.radius?.v ?? 0;
      const pm = kb.predict(ref.id, sim.t), pp = kb.predict(par, sim.t);
      const nextName = kb.tracks.get(nextG)?.name ?? nextG, parName = parT.name;
      if (pm && pp && muP > 0) {
        const RM = sub(pm.r, pp.r), VM = sub(pm.v, pp.v), rM = len(RM), rpLow = lowPerigee(sim, par);
        const tH = norm(sub(VM, scale(norm(RM), dot(VM, norm(RM)))));
        const vpLow = Math.sqrt(muP * (2 * rM) / (rpLow * (rpLow + rM)));
        const halfT = Math.PI * Math.sqrt(((rpLow + rM) / 2) ** 3 / muP);
        if (!o.depPlan || o.depPlan.from !== par || o.depPlan.to !== nextG || (o.depPlan.t1 < sim.t + halfT && !o.depLeave)) {
          // órbita supuesta tras salir de la luna: apogeo a su distancia y perigeo bajo, en su plano
          const park = { r: scale(norm(RM), -rpLow), v: scale(tH, -vpLow) };
          const { rT: rTg, rA: rAg } = stageOrbit(sim, o, nextG, goal);
          const w = transferWindow(sim, par, nextG, park, rTg, rAg);
          const vApo = Math.sqrt(muP * (2 * rpLow) / (rM * (rpLow + rM)));
          const esc = Math.sqrt(Math.max(0, (len(VM) - vApo) ** 2 + (2 * ref.mu) / r)) - len(rel.v);
          if (!w || esc + w.dep + w.cap > dvAvailable(sim)) {
            ai.active = false; ai.orbit = null; ap.burn = null; sim.maneuvers = [];
            sim.say('aviso', w ? `Piloto IA: ir a ${nextName} desde ${ref.name} pide ≈ ${((esc + w.dep + w.cap) / 1000).toFixed(1)} km/s (salir de ${ref.name} hacia un perigeo bajo ${(esc / 1000).toFixed(2)}, salida hacia ${nextName} en ese perigeo ${(w.dep / 1000).toFixed(2)}, captura ${(w.cap / 1000).toFixed(2)}) y el LH₂ a bordo da ≈ ${(dvAvailable(sim) / 1000).toFixed(1)} km/s. No lo intento.` : `Piloto IA: no encuentro una ventana hacia ${nextName}.`);
            return;
          }
          o.depPlan = w;
          sim.say('asistente', `Piloto IA: ruta a ${nextName} por el perigeo de ${parName}: salgo de ${ref.name} (≈ ${esc.toFixed(0)} m/s) para pasar a ${fmtKm(rpLow - Rp)} de ${parName} en ${fmtDuration(w.t1 - sim.t)} y ahí enciendo ≈ ${w.dep.toFixed(0)} m/s hacia ${nextName} (vuelo de ${fmtDuration(w.t2 - w.t1)}, llegada a ${(w.vInf2 / 1000).toFixed(2)} km/s, captura de ≈ ${w.cap.toFixed(0)} m/s). Total ≈ ${((esc + w.dep + w.cap) / 1000).toFixed(1)} km/s de ${(dvAvailable(sim) / 1000).toFixed(1)}.`);
        }
        // la línea de ápsides queda fijada por dónde está la luna al salir (perigeo del lado opuesto); para que el encendido
        // en el perigeo deje la asíntota planificada, el perigeo tiene que estar ν∞ antes de ella (proyectada al plano de la
        // órbita de la luna). La luna da la vuelta en un mes: se elige el día, cerca de la ventana, en que se alinean.
        const dp = o.depPlan;
        if (!o.depLeave || Math.abs(o.depLeave - (dp.t1 - halfT)) > 20 * 86400) {
          const nM = norm(cross(RM, VM)), vi = len(dp.vInf1), sh = norm(dp.vInf1);
          const sp = norm(sub(sh, scale(nM, dot(sh, nM))));
          const nuInf = Math.acos(-1 / (1 + (rpLow * vi * vi) / muP));
          const pHat = sub(scale(sp, Math.cos(nuInf)), scale(cross(nM, sp), Math.sin(nuInf)));
          let bestL = dp.t1 - halfT, bestC = -2;
          for (let k = -96; k <= 96; k++) {
            const tl = dp.t1 - halfT + k * 6 * 3600;
            if (tl < sim.t + 3600) continue;
            const a = kb.predict(ref.id, tl), b = kb.predict(par, tl);
            if (!a || !b) continue;
            const c = dot(norm(sub(a.r, b.r)), scale(pHat, -1)) - Math.abs(k) * 1e-4;
            if (c > bestC) { bestC = c; bestL = tl; }
          }
          o.depLeave = bestL;
          // la ventana se corre a la nueva hora del perigeo (misma llegada): el exceso se recalcula al armar la salida
          o.depPlan = { ...dp, t1: bestL + halfT };
        }
        const leave = o.depLeave;
        if (leave - sim.t > Math.max(6 * 3600, sum.T)) {
          ap.point = 'hold';
          wait(Math.max(60, Math.min(6 * 3600, leave - sim.t - Math.max(6 * 3600, sum.T))));
          o.etaT = leave; o.etaWhat = `salida de ${ref.name} hacia el perigeo de ${parName}`;
          ai.note = `En órbita de ${ref.name}, esperando para salir hacia el perigeo de ${parName} (ventana a ${nextName}): en ${fmtDuration(leave - sim.t)}.`;
          return;
        }
        const dep = moonDeparture(sim, ref.id, ref.mu, par, rpLow, rel);
        if (dep && len(dep.dv) <= dvAvailable(sim)) {
          const dur = burnDuration(s, len(dep.dv)), stD = propagate(rel, ref.mu, dep.tB - sim.t);
          ap.burn = { active: true, dvRemaining: dep.dv, tStart: dep.tB - dur / 2, label: `salida de ${ref.name}` };
          const dirD = norm(inertialToOrbital(dep.dv, stD.r, stD.v));
          o.guide = dur > 120 && dirD.x > 0.8 ? { kind: 'energy', body: ref.id, mu: ref.mu, eps: dep.vInf ** 2 / 2, dirO: dirD, vInf: dep.vInfVec } : { kind: 'hyper', body: ref.id, mu: ref.mu, vInf: dep.vInfVec };
          o.etaT = dep.tB; o.etaWhat = `salida de ${ref.name} hacia el perigeo de ${parName}`;
          sim.say('asistente', `Piloto IA: salida de ${ref.name} hacia el perigeo de ${parName}: ${len(dep.dv).toFixed(0)} m/s en ${fmtDuration(dep.tB - sim.t)}.`);
          return;
        }
      }
    }
    const vNeed = 1.12 * Math.sqrt((2 * ref.mu) / r), dv = Math.max(5, vNeed - len(rel.v));
    ap.burn = { active: true, dvRemaining: scale(norm(rel.v), dv), tStart: sim.t + 120, label: `salida de ${ref.name}` };
    sim.say('asistente', `Piloto IA: para ir a ${goalName} primero salgo de la esfera de ${ref.name}: encendido prógrado de ${dv.toFixed(0)} m/s.`);
    return;
  }

  // ── etapa: el cuerpo del camino que es hijo directo de la referencia (o el objetivo si ya estamos en su esfera) ──
  const stage = ref.id === goal ? goal : chain[chain.indexOf(ref.id) - 1];
  if (o.stage !== stage) {
    o.stage = stage; o.tArrive = 0; o.tcm = 0; o.fixes = 0; o.approachObs = false;
    // etapa intermedia (el planeta de una luna): órbita a ≈ 0,8 de la distancia de la luna, para el encuentro después;
    // en un gigante gaseoso la captura es elíptica (periastro bajo, apoastro lejano), como las misiones reales:
    // circularizar alrededor de un gigante cuesta ~10 km/s; la elíptica, una fracción
    ({ rT: o.rT, rA: o.rA } = stageOrbit(sim, o, stage, goal));
    // recién salida de la órbita de estacionamiento por una ventana planificada: se sigue ese arco (con sus correcciones)
    const dp = o.depPlan;
    if (dp && dp.to === stage && dp.t2 > sim.t) { o.tArrive = dp.t2; o.tof = dp.t2 - dp.t1; o.etaT = dp.t2; o.etaWhat = `llegada a ${kb.tracks.get(stage)?.name ?? stage}`; }
  }
  const stName = kb.tracks.get(stage)?.name ?? stage;
  const stR = kb.tracks.get(stage)?.radius?.v ?? 0;
  // dentro de su esfera también se observa si el modelo envejeció (tras un pliegue, la órbita ajustada desde lejos se
  // degrada en días), salvo con el periastro encima: entonces se frena con lo que hay
  const relSt = ref.id === stage && !!kb.tracks.get(stage)?.x ? { r: sub(est.r, ref.p), v: sub(est.v, ref.v) } : null;
  const tpSt = relSt ? timeToPeri(relSt, ref.mu) : Infinity;
  const periSoon = tpSt < 8 * 3600;
  // aproximación final en hipérbola: la gravedad del cuerpo amplifica el error relativo del modelo (unos m/s de error en la
  // velocidad dan miles de km en el periastro), así que se mide otra vez a 1–2 días del periastro, con tiempo de corregir
  const approach = !!relSt && !o.approachObs && !orbitSummary(relSt, ref.mu).bound && tpSt > 8 * 3600 && tpSt < 48 * 3600;
  if (!burn && (sim.obs || ((needsObs(sim, stage, o.rT) || approach) && !periSoon))) {
    if (approach && !sim.obs) o.approachObs = true;
    if (!sim.obs && (o.obsCount ?? 0) > 40) { ai.active = false; ai.orbit = null; sim.say('aviso', `Piloto IA: después de 40 observaciones la órbita de ${stName} sigue incierta; no planifico la captura con ese modelo.`); return; }
    phase(sim, 'observar');
    ai.note = observeStep(sim, stage, stage === goal, o);
    return;
  }

  // ── 4/5 · dentro de la esfera del cuerpo de la etapa: corregir el periastro, capturar, terminar ──
  if (ref.id === stage) {
    const rel = { r: sub(est.r, ref.p), v: sub(est.v, ref.v) }, r = len(rel.r), sum = orbitSummary(rel, ref.mu);
    const rA = o.rA ?? o.rT;
    if (burn && burn.label.startsWith('circularización') && sim.t >= burn.tStart) {
      // frenado de captura guiado: con 60 kN contra ~70 t dura decenas de minutos y barre un buen arco del periastro;
      // un vector fijo frenaría cada vez más de costado. Se frena contra la velocidad del momento hasta la energía de la
      // órbita buscada (semieje (rT + rA)/2) y ahí se corta; lo que quede de excentricidad lo corrigen los ápsides.
      const vNew2 = 2 * (-ref.mu / (o.rT + rA) + ref.mu / r), v = len(rel.v);
      const dvLeft = vNew2 > 0 ? v - Math.sqrt(vNew2) : 0;
      // corte también si, frenando después del periastro, el periastro bajaría a la atmósfera o a la superficie
      const low = dot(rel.r, rel.v) > 0 && sum.rp < stR * 1.1;
      burn.dvRemaining = dvLeft > 0.2 && !low ? scale(norm(rel.v), -dvLeft) : v3();
      if (dvLeft <= 0.2 || low) { burn.active = false; ap.point = 'hold'; ap.holdQ = null; }
    }
    if (burn?.active) { const cap = burn.label.startsWith('circularización'); phase(sim, cap ? 'captura' : 'llegada'); ai.note = burnNote(cap ? `frenado de captura en ${stName}` : `ajuste del periastro en ${stName}`); return; }
    const soiSt = modelSoi(kb, kb.tracks.get(stage)!, sim.t);
    const rpSafe = sum.rp > stR * 1.08 && sum.rp < 0.3 * soiSt;
    if (sum.bound && sum.rp > stR * 1.05 && (o.accepted ? rpSafe : Math.abs(sum.rp - o.rT) < 0.35 * o.rT) && sum.ra < 1.35 * rA) {
      if (stage === goal && o.burnSinceObs && (o.verifies ?? 0) < 3) {
        // el modelo dice «en órbita»: se verifica observando el objetivo (el error del modelo pesa en el periastro)
        o.verifies = (o.verifies ?? 0) + 1; o.burnSinceObs = false;
        phase(sim, 'observar');
        ai.note = `Verificando la órbita de ${goalName} (periastro ${fmtKm(sum.rp - stR)} según el modelo): ${observeStep(sim, goal, true, o)}`;
        return;
      }
      if (stage === goal) {
        ai.active = false; ai.note = ''; ap.point = 'hold'; ap.holdQ = null; ai.orbit = null;
        const nx = o.then && kb.tracks.has(o.then) ? o.then : null;
        sim.say('asistente', `Piloto IA: en órbita de ${goalName}: periastro ${fmtKm(sum.rp - stR)}, apoastro ${fmtKm(sum.ra - stR)} de altitud, período ${fmtDuration(sum.T)}. ${nx ? `Sigo hacia ${kb.tracks.get(nx)!.name}.` : 'Mando devuelto al piloto.'}`);
        if (nx) { sim.setTarget(nx); engageAi(sim, 'goto'); }
        return;
      }
      sim.say('asistente', `Piloto IA: en órbita de ${stName} (${fmtKm(r - stR)} de altitud). Sigo hacia ${goalName}.`);
      o.stage = null;
      return;
    }
    const tp = timeToPeri(rel, ref.mu);
    const vAt = (rr: number) => Math.sqrt(ref.mu * (2 / rr - 2 / (rr + Math.max(rr, rA))));   // en el periastro de la órbita buscada
    const v = len(rel.v), eps = (v * v) / 2 - ref.mu / r;
    const rh = norm(rel.r), hv = cross(rel.r, rel.v);
    let nrm = len(hv) > 1e-6 * r * v ? norm(hv) : norm(cross(rh, Math.abs(rh.z) < 0.9 ? v3(0, 0, 1) : v3(1, 0, 0)));
    // con un encuentro después, la órbita gira en el mismo sentido que la del objetivo del encuentro (si no, el encuentro
    // cuesta el doble de su velocidad orbital)
    const pThen = o.then ? kb.predict(o.then, sim.t) : null;
    if (pThen) { const nT = norm(cross(sub(pThen.r, ref.p), sub(pThen.v, ref.v))); if (Math.abs(dot(nT, rh)) < 0.95) nrm = norm(cross(rh, cross(nT, rh))); }
    const prograde = !pThen || dot(nrm, norm(hv)) > 0;
    const th = norm(cross(nrm, rh));
    // periastro previsto lejos del buscado (o peligroso)
    const bad = o.accepted ? !rpSafe : Math.abs(sum.rp - o.rT) > 0.15 * o.rT || sum.rp < stR * 1.08 || !prograde;
    if (bad && o.fixes < 6 && o.burnSinceObs && tp > 8 * 3600 && !sim.obs) {
      // antes de otra corrección se vuelve a medir: el error del encendido y el del modelo pesan más que el ajuste fino
      o.burnSinceObs = false;
      phase(sim, 'observar');
      ai.note = `Midiendo de nuevo antes de corregir el periastro en ${stName}: ${observeStep(sim, stage, true, o)}`;
      return;
    }
    const avail = dvAvailable(sim);
    if (bad && o.fixes < 6) {
      // A · girar la velocidad (misma energía) para que el periastro quede en rT, y frenar allí
      const hStar = Math.sqrt(Math.max(0, ref.mu * o.rT * (2 + (2 * eps * o.rT) / ref.mu)));
      const sinP = Math.min(1, hStar / (r * v)), cosP = Math.sqrt(1 - sinP * sinP);
      const dvA = sub(scale(add(scale(rh, -cosP), scale(th, sinP)), v), rel.v);
      const capA = Math.abs(Math.sqrt(Math.max(0, 2 * (eps + ref.mu / o.rT))) - vAt(o.rT));
      const costA = tp > 2 * 3600 ? len(dvA) + capA : Infinity;
      // B · frenar ya a una órbita con un ápside acá y el otro en rT (barato si la nave llega lenta o lejos del cuerpo);
      // si el apoastro queda muy alto, se baja después en el periastro
      const wB = Math.sqrt((2 * ref.mu * o.rT) / (r * (r + o.rT)));
      const dvB = sub(scale(th, wB), rel.v);
      const costB = len(dvB) + (r > 1.35 * rA ? Math.sqrt(ref.mu * (2 / o.rT - 2 / (o.rT + r))) - vAt(o.rT) : 0);
      // B en el apoastro, si la órbita ya es cerrada y dentro de la esfera: el giro tangencial más barato
      if (sum.bound && Number.isFinite(sum.T) && sum.ra < 0.9 * modelSoi(kb, kb.tracks.get(stage)!, sim.t)) {
        const tApo = timeToTrueAnomaly(rel, ref.mu, Math.PI);
        const vApo = Math.sqrt(ref.mu * (2 / sum.ra - 1 / sum.a));
        // en el sentido de giro elegido (si hay que invertirlo, se suma la velocidad del apoastro)
        const wApo = Math.sqrt((2 * ref.mu * o.rT) / (sum.ra * (sum.ra + o.rT)));
        // más la captura en el periastro que deja (A y B ya la incluyen)
        const capApo = Math.abs(Math.sqrt(ref.mu * (2 / o.rT - 2 / (o.rT + sum.ra))) - vAt(o.rT));
        const costApo = (prograde ? Math.abs(wApo - vApo) : wApo + vApo) + capApo;
        // en el apoastro (o recién pasado: no se espera otra vuelta entera por unos minutos)
        const atApo = tApo < Math.max(400, 0.005 * sum.T) || tApo > sum.T - Math.max(900, 0.005 * sum.T);
        if (costApo < 0.75 * Math.min(costA, costB) && costApo < avail) {
          phase(sim, 'llegada'); ap.point = 'hold';
          o.etaT = sim.t + tApo; o.etaWhat = `apoastro de ${stName}: ajuste del periastro`;
          wait(Math.max(1, Math.min(900, (tApo - 120) / 20)));
          ai.note = `Hacia el apoastro de ${stName} (${fmtKm(sum.ra - stR)}) en ${fmtDuration(tApo)}: allí ${o.rT > sum.rp ? 'subo' : 'bajo'} el periastro a ${fmtKm(o.rT - stR)} con ≈ ${costApo.toFixed(0)} m/s.`;
          // en una órbita casi circular el apoastro del modelo salta con cada medición: se enciende también si recién pasó
          if (atApo) { o.fixes++; o.burnSinceObs = true; ap.burn = { active: true, dvRemaining: sub(scale(th, Math.sqrt((2 * ref.mu * o.rT) / (r * (r + o.rT)))), rel.v), tStart: sim.t + 60, label: `ajuste del periastro en ${stName}` }; }
          return;
        }
      }
      // periastro seguro pero más alto que el buscado y caro de bajar: se acepta (la órbita final queda más alta)
      const vpNow = Math.sqrt(Math.max(0, 2 * (eps + ref.mu / sum.rp)));
      const capNow = Math.abs(vpNow - Math.sqrt(ref.mu * (2 / sum.rp - 2 / (sum.rp + Math.max(sum.rp, rA)))));
      if (!o.accepted && (!sum.bound || sum.e > 0.5) && sum.rp > o.rT && sum.rp > stR * 1.08 && sum.rp < 0.3 * modelSoi(kb, kb.tracks.get(stage)!, sim.t) && Math.min(costA, costB) > Math.max(150, 0.3 * capNow) + capNow) {
        sim.say('asistente', `Piloto IA: el periastro en ${stName} queda a ${fmtKm(sum.rp - stR)} de altitud; bajarlo a ${fmtKm(o.rT - stR)} costaría ≈ ${Math.min(costA, costB).toFixed(0)} m/s contra ${capNow.toFixed(0)} m/s de captura ahí. Capturo en ese periastro.`);
        o.rT = sum.rp; o.rA = Math.max(o.rA ?? o.rT, o.rT); o.accepted = true;
        return;
      }
      const useB = costB < costA;
      if (!o.accepted && Math.min(costA, costB) > avail && sum.rp > stR * 1.08) {
        // no alcanza: se captura donde quede el periastro (seguro) en vez de gastar todo en corregirlo
        sim.say('asistente', `Piloto IA: corregir la llegada a ${stName}${o.then ? ` para el encuentro con ${kb.tracks.get(o.then)?.name ?? o.then}` : ''} costaría ≈ ${Math.min(costA, costB).toFixed(0)} m/s y el LH₂ da ≈ ${avail.toFixed(0)}; capturo en el periastro previsto (${fmtKm(sum.rp - stR)})${o.then ? ' y dejo el encuentro' : ''}.`);
        o.rT = sum.rp; o.rA = Math.max(o.rA ?? o.rT, o.rT); o.accepted = true; o.then = undefined;
        return;
      }
      const dv = useB ? dvB : dvA;
      if (Number.isFinite(Math.min(costA, costB)) && len(dv) > 0.5 && (len(dv) <= avail || sum.rp < stR * 1.08)) {
        phase(sim, 'llegada');
        o.fixes++;
        o.burnSinceObs = true; ap.burn = { active: true, dvRemaining: dv, tStart: sim.t + 120, label: `ajuste del periastro en ${stName}` };
        sim.say('asistente', useB
          ? `Piloto IA: freno ya hacia una órbita de ${stName} con periastro a ${fmtKm(o.rT - stR)} de altitud: ${len(dv).toFixed(0)} m/s (girar la llegada costaría ≈ ${Number.isFinite(costA) ? costA.toFixed(0) : '—'} m/s).`
          : `Piloto IA: el periastro previsto en ${stName} es ${fmtKm(sum.rp - stR)} de altitud; corrijo a ${fmtKm(o.rT - stR)} con ${len(dv).toFixed(0)} m/s.`);
        return;
      }
    }
    // frenado centrado en el periastro (o ya, si se pasó)
    const at = tp > 0 && Number.isFinite(tp) ? propagate(rel, ref.mu, tp) : rel;
    const rhat = norm(at.r), hv2 = cross(at.r, at.v), th2 = norm(cross(norm(hv2), rhat));
    const dvCap = sub(scale(th2, vAt(len(at.r))), at.v);
    const tBurn = burnDuration(s, len(dvCap));
    phase(sim, 'captura');
    // se arma con anticipación y hora de inicio: los subpasos se acortan solos al acercarse (a gran aceleración temporal
    // un subpaso de 5 min atrasaría el encendido)
    if (tp - tBurn / 2 < 1800) {
      // se arma con el estado actual: al encender, la proa sigue el vector restante
      // centrado en el periastro con el vector de allí (el del estado actual anularía la velocidad radial: mucho más caro);
      // si el periastro ya pasó, el del estado actual
      // contra la velocidad del momento: desde acá lo guía el lazo cerrado de arriba (frenado hasta la energía buscada)
      const lead = Math.max(0, tp - tBurn / 2);
      const now = scale(norm(propagate(rel, ref.mu, lead).v), -len(dvCap));
      o.burnSinceObs = true; ap.burn = { active: true, dvRemaining: now, tStart: sim.t + lead, label: `circularización en ${stName}` };
      sim.say('asistente', `Piloto IA: frenado de captura en ${stName}: ${len(now).toFixed(0)} m/s.`);
      return;
    }
    o.etaT = sim.t + tp; o.etaWhat = `periastro de ${stName}: frenado de captura`;
    ap.point = tp < tBurn / 2 + 900 ? 'custom' : 'hold';
    // la proa espera en la dirección retrógrada del instante en que empieza el frenado
    if (ap.point === 'custom') ap.customDir = scale(norm(propagate(rel, ref.mu, Math.max(0, tp - tBurn / 2)).v), -1);
    wait(Math.max(1, Math.min(900, (tp - tBurn / 2 - 30) / 20)));
    ai.note = `${rA > 1.5 * o.rT ? `Captura elíptica (apoastro ${fmtKm(rA - stR)}). ` : ''}Hacia el periastro de ${stName} (${fmtKm(sum.rp - stR)} de altitud) en ${fmtDuration(tp)}; frenado de ${len(dvCap).toFixed(0)} m/s (≈ ${fmtDuration(tBurn)}).`;
    return;
  }

  // ── 2/3 · transferencia hacia el cuerpo de la etapa (la referencia es su padre) ──
  const stTr = kb.tracks.get(stage);
  const muSt = 6.674e-11 * (stTr?.mass?.v ?? 0);
  if (burn) { ai.note = burnNote(`la transferencia a ${stName}`); return; }
  const aimFor = (vInf: Vec3) => {
    const pp = kb.predict(stage, sim.t), pr = kb.predict(ref.id, sim.t);
    const nrm = pp && pr ? norm(cross(sub(pp.r, pr.r), sub(pp.v, pr.v))) : v3(0, 0, 1);
    const b = impactParam(o.rT, Math.max(50, len(vInf)), muSt);
    return scale(norm(cross(vInf, nrm)), b);   // prógrada: el momento angular de la hipérbola sigue al del planeta
  };
  if (!o.tArrive || sim.t > o.tArrive + 6 * 3600) {
    phase(sim, 'plan');
    // ventana: un período sinódico entre la nave y el cuerpo (hasta 2 años), casi sin penalizar la duración: entre
    // planetas, esperar la alineación cuesta tiempo pero ahorra km/s
    const sh0 = { r: sub(est.r, ref.p), v: sub(est.v, ref.v) }, pB = kb.predict(stage, sim.t), pR = kb.predict(ref.id, sim.t);
    const P1 = orbitSummary(sh0, ref.mu).T, P2 = pB && pR ? orbitSummary({ r: sub(pB.r, pR.r), v: sub(pB.v, pR.v) }, ref.mu).T : P1;
    const syn = Number.isFinite(P1) && Number.isFinite(P2) && Math.abs(1 / P1 - 1 / P2) > 1e-12 ? 1 / Math.abs(1 / P1 - 1 / P2) : (Number.isFinite(P2) ? P2 : 86400 * 30);
    const p = planRendezvous(kb, sid, stage, est.r, est.v, sim.t, { horizon: Math.max(6 * 3600, Math.min(1.05 * syn, 2 * 365.25 * 86400)), timeCost: 2e-6 });
    if (!p.ok) { wait(600); ai.note = `Sin transferencia hacia ${stName}: ${p.reason}`; if (sim.t - ai.tPhase > 3600) { ai.active = false; sim.say('aviso', `Piloto IA: no encuentro una transferencia hacia ${stName} (${p.reason}).`); } return; }
    const vInf = scale(p.dv2, -1);
    const pi = planIntercept(kb, sid, stage, est.r, est.v, sim.t, p.t1, p.t2, aimFor(vInf));
    if (!pi.ok) { ai.note = `Sin arco hacia ${stName}: ${pi.reason}`; return; }
    const sh = sim.shipStateAt(pi.refId, p.t1);
    if (!sh) return;
    sim.maneuvers = [];
    sim.armBurn(sim.addManeuver(p.t1, inertialToOrbital(pi.dv1, sh.r, sh.v), pi.refId));
    // encendido largo y casi prógrado (salida de la órbita de estacionamiento): prógrado hasta la energía del arco, como
    // una inyección translunar real (la dirección fina la corrige la corrección a mitad de camino). Rehacer el arco de
    // Lambert en cada segundo también llega, pero dirige el empuje de costado y pierde ≈ 25 % contra ≈ 6 %.
    const longBurn = burnDuration(s, len(pi.dv1)) > 120 && norm(inertialToOrbital(pi.dv1, sh.r, sh.v)).x > 0.8;
    o.guide = longBurn
      ? { kind: 'energy', body: ref.id, mu: ref.mu, eps: len(add(sh.v, pi.dv1)) ** 2 / 2 - ref.mu / len(sh.r), dirO: norm(inertialToOrbital(pi.dv1, sh.r, sh.v)) }
      : { kind: 'lambert', stage, tArrive: p.t2, aim: aimFor(vInf) };
    o.tArrive = p.t2; o.tof = p.t2 - p.t1; o.tcm = 0; o.etaT = p.t2; o.etaWhat = `llegada a ${stName}`;
    const vPeri = Math.sqrt(len(vInf) ** 2 + (2 * muSt) / o.rT);
    // ¿alcanza el LH₂? (Δv disponible con la ecuación del cohete, dejando 10 % de reserva)
    const rA0 = o.rA ?? o.rT, vCap = Math.sqrt(muSt * (2 / o.rT - 2 / (o.rT + rA0)));
    const dvNeed = len(pi.dv1) + (vPeri - vCap), m0 = shipMass(s), dvAvail = MAIN_VE * Math.log(m0 / (m0 - 0.9 * s.lh2));
    if (dvNeed > dvAvail) {
      ai.active = false; ai.orbit = null; sim.maneuvers = []; ap.burn = null;
      sim.say('aviso', `Piloto IA: la órbita de ${stName} pide ≈ ${(dvNeed / 1000).toFixed(1)} km/s y el LH₂ a bordo da ≈ ${(dvAvail / 1000).toFixed(1)} km/s (con 10 % de reserva). No la intento.`);
      return;
    }
    sim.say('asistente', `Piloto IA: transferencia a ${stName}: encendido de ${len(pi.dv1).toFixed(0)} m/s en ${fmtDuration(p.t1 - sim.t)}, vuelo de ${fmtDuration(o.tof)}, llegada a ${(len(vInf) / 1000).toFixed(2)} km/s; captura ${rA0 > 1.5 * o.rT ? `elíptica (periastro ${fmtKm(o.rT - (stTr?.radius?.v ?? 0))}, apoastro ${fmtKm(rA0 - (stTr?.radius?.v ?? 0))})` : `a ${fmtKm(o.rT - (stTr?.radius?.v ?? 0))} de altitud`} con ≈ ${(vPeri - vCap).toFixed(0)} m/s.`);
    phase(sim, 'transferencia');
    return;
  }
  phase(sim, 'transferencia');
  const tRem = o.tArrive - sim.t;
  // correcciones a mitad de camino, con la misma llegada y el mismo apuntado (el error de encendido se acumula)
  // en los viajes largos, como las misiones reales, una primera corrección a los pocos días de la salida (el error del
  // encendido crece con la distancia) y después a mitad de camino y cerca de la llegada
  const tcmAt = o.tof > 20 * 86400 ? [0.95, 0.5, 0.15] : [0.5, 0.15];
  if (o.tcm < tcmAt.length && tRem < tcmAt[o.tcm] * o.tof && tRem > 2 * 3600) {
    o.tcm++;
    const pp = kb.predict(stage, o.tArrive), pr = kb.predict(ref.id, o.tArrive);
    const sh0 = { r: sub(est.r, ref.p), v: sub(est.v, ref.v) };
    const arr = propagate(sh0, ref.mu, tRem);
    const vInf = pp && pr ? sub(arr.v, sub(pp.v, pr.v)) : v3();
    const pi = planIntercept(kb, sid, stage, est.r, est.v, sim.t, sim.t + 300, o.tArrive, aimFor(vInf));
    if (pi.ok && len(pi.dv1) > 0.3) {
      const sh = sim.shipStateAt(pi.refId, sim.t + 300);
      if (sh) { sim.maneuvers = []; sim.armBurn(sim.addManeuver(sim.t + 300, inertialToOrbital(pi.dv1, sh.r, sh.v), pi.refId)); o.guide = { kind: 'lambert', stage, tArrive: o.tArrive, aim: aimFor(vInf) }; sim.say('asistente', `Piloto IA: corrección de trayectoria hacia ${stName}: ${len(pi.dv1).toFixed(1)} m/s.`); }
    }
    return;
  }
  ap.point = 'hold';
  wait(Math.max(5, Math.min(1800, tRem / 300)));
  o.etaT = o.tArrive; o.etaWhat = `llegada a ${stName}`;
  ai.note = `Crucero hacia ${stName}: llegada en ${fmtDuration(Math.max(0, tRem))}. Captura prevista a ${fmtKm(o.rT - stR)} de altitud.`;
}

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
import { shipMass, tankBoilRate, SHADE_EXPOSURE, lh2Total, fuelState, fsBoil, fsBurn, fsDv, fsLH2, fsMass } from '../ship/ship.ts';
import { computeEnvironment } from '../sensors/environment.ts';
import { MAIN_VE } from '../ship/config.ts';
import { SOL_EPHEMERIS } from '../nav/knowledge.ts';
import type { Simulation } from './simulation.ts';
import { stationTooClose, engageAi, autoUndock } from './aipilot.ts';
import { stationDef } from '../universe/stations.ts';
import { stationOps, depotAutoService } from './stationOps.ts';
import { foldStep } from './voyage.ts';
import type { FoldCtl } from './voyage.ts';
import { transitProgress } from '../ship/warp.ts';
import { aeroPlan, captureDv, corridorRp, periHeat, campaign, shipBeta, bodyAtmo, aeroSkipRa } from './aerobrake.ts';
import { atmoTop } from '../universe/atmosphere.ts';
import type { AeroPlan } from './aerobrake.ts';
import { flybyWindow, flybyTotal, flybyAimDir, flybyMinRp, replanFlyby } from './flyby.ts';
import { propagateRel, shootPeri, designFall } from '../nav/shoot.ts';
import type { FlybyPlan } from './flyby.ts';
import { SHIP } from '../ship/config.ts';
import { fmtKm } from './simulation.ts';

export interface OrbitState {
  stage: string | null;     // cuerpo que se busca capturar en esta etapa
  rT: number;               // radio del periastro buscado alrededor de stage
  rA?: number;              // apoastro buscado: igual a rT (circular) salvo la captura elíptica en un gigante gaseoso
  fold?: FoldCtl | null;    // pliegue dentro del sistema hasta cerca del planeta (si está lejos)
  foldDone?: boolean;
  checked?: boolean;        // viabilidad (Δv contra el LH₂ a bordo) ya estimada
  ellip?: boolean;          // captura elíptica también en un planeta rocoso: la circular no alcanza con el LH₂ a bordo
  lowCap?: boolean;         // y con el periastro bajo (1,1 radios + 300 km): el frenado aprovecha el efecto Oberth
  approachObs?: boolean;    // medición de la aproximación final (a 1–2 días del periastro) ya hecha
  obsCount?: number;        // observaciones hechas para determinar la órbita del cuerpo de la etapa
  burnSinceObs?: boolean;   // hubo un encendido dentro de la esfera desde la última verificación de la órbita
  then?: string;
  accepted?: boolean;       // periastro aceptado tal como quedó (corregirlo costaba demasiado): basta con que sea seguro            // objetivo para el encuentro una vez en órbita (sonda o estación de ese cuerpo)
  verifies?: number;        // verificaciones de la órbita final (observación del objetivo antes de dar por terminada)
  tArrive: number; tof: number; tcm: number;
  fixes: number;            // correcciones dentro de la esfera
  optNav?: boolean;         // navegación óptica de la aproximación final ya adquirida (en esta etapa)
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
  /** Esperando una ventana en la órbita de estacionamiento: hasta cuándo no hay nada que hacer (salto de tiempo). */
  waitUntil?: number;
  /** La ventana ya se calculó con la nave acoplada (si falta mucho, se espera en la estación). */
  dockPlanned?: boolean;
  /** Crucero de una transferencia: hasta cuándo no hay nada que hacer (la próxima corrección o el final del arco). */
  cruiseUntil?: number; cruiseWhat?: string;
  /** En un depósito: la recarga ya se pidió. */
  refuelAsked?: boolean;
  /** Qué espera `waitUntil` (si no es la ventana de `etaWhat`). */
  waitWhat?: string;
  /** Aerofrenado en el objetivo: el plan y en qué va (null: evaluado y no conviene; sin definir: todavía no). */
  aero?: (AeroPlan & { phase: 'cap' | 'walkin' | 'passes' | 'done'; n?: number; n0?: number; t0?: number }) | null;
  /** Salida desde una órbita alta (un depósito): primero se baja el periastro y la salida se enciende en él. */
  lower?: { rp: number; done?: boolean; target?: Vec3; tcm?: boolean } | null;
  /** Asistencia gravitatoria en curso: el plan, hacia qué cuerpo sigue después y en qué va. */
  flyby?: (FlybyPlan & { next: string; done?: boolean; dsmDone?: boolean; tcmD?: boolean; fbBurn?: boolean; fixes?: number }) | null;
}

/** Costo de la captura en un cuerpo (según la órbita buscada para esa etapa) en función de la velocidad de llegada. */
function captureCostFn(sim: Simulation, o: OrbitState, id: string, goal: string): (vi: number) => number {
  const { rT, rA } = stageOrbit(sim, o, id, goal), mu = 6.674e-11 * (sim.kb.tracks.get(id)?.mass?.v ?? 0);
  const vC = Math.sqrt(mu * (2 / rT - 2 / (rT + rA)));
  return (vi: number) => Math.sqrt(vi * vi + (2 * mu) / rT) - vC;
}

/** Actualiza una asistencia con su replanificación (hora del sobrevuelo y de llegada, velocidades, periastro). */
function applyReplan(o: OrbitState, fb: NonNullable<OrbitState['flyby']>, rp: { tF: number; t2: number; vInfIn: Vec3; vInfOut: Vec3; rpF: number; dvF: number; vInf2: number }) {
  fb.tF = rp.tF; fb.t2 = rp.t2; fb.vInfIn = rp.vInfIn; fb.vInfOut = rp.vInfOut; fb.rpF = rp.rpF; fb.dvF = rp.dvF; fb.vInf2 = rp.vInf2;
  o.rT = rp.rpF; o.rA = rp.rpF; o.tArrive = rp.tF;
}

/** Lo que el viaje planificado dura contra los suministros que va a haber al salir (acoplada, la estación o el depósito
 *  los repone hasta desacoplar). Si no alcanzan, desconecta el piloto IA con el motivo y devuelve false. */
function suppliesOk(sim: Simulation, o: OrbitState, goalName: string): boolean {
  const dp = o.depPlan;
  if (!dp) return true;
  const tEnd = (o.flyby && !o.flyby.done ? o.flyby.t2 : dp.t2) + (o.aero ? o.aero.time : 0);
  const s = sim.ship, days = (tEnd - Math.max(sim.t, dp.t1)) / 86400 + 20;
  const have = s.docked ? SHIP.life.supplyDays : s.supplies - Math.max(0, dp.t1 - sim.t) / 86400;
  if (days <= have) return true;
  sim.ai.active = false; sim.ai.orbit = null; sim.ap.burn = null; sim.maneuvers = [];
  sim.say('aviso', `Piloto IA: el viaje a ${goalName} dura ≈ ${fmtDuration((tEnd - Math.max(sim.t, dp.t1)))} desde la salida y los suministros alcanzan para ${Math.max(0, have).toFixed(0)} días (con 20 de margen): la tripulación no llegaría. ${s.docked ? `La ${SHIP.name} lleva ${SHIP.life.supplyDays} días de soporte vital.` : 'Conviene reponerlos antes en una estación o un depósito.'} No lo intento.`);
  return false;
}

/** ¿El objetivo final es un depósito en un punto de Lagrange de este cuerpo? */
function thenDepot(sim: Simulation, o: OrbitState, body: string): boolean {
  const t = o.then ? sim.kb.tracks.get(o.then) : undefined;
  return !!t?.lagrange && t.parent === body;
}

/** Δv para igualar al depósito desde el apoastro de la captura (velocidad del depósito menos la del apoastro). */
function thenDv(sim: Simulation, o: OrbitState, body: string): number {
  if (!thenDepot(sim, o, body)) return 0;
  const kb = sim.kb, pd = kb.predict(o.then!, sim.t), pB = kb.predict(body, sim.t), mu = 6.674e-11 * (kb.tracks.get(body)?.mass?.v ?? 0);
  if (!pd || !pB || !(mu > 0)) return 0;
  const ra = len(sub(pd.r, pB.r)), rp = lowPerigee(sim, body), vD = len(sub(pd.v, pB.v));
  return Math.max(0, vD - Math.sqrt((2 * mu * rp) / (ra * (ra + rp)))) + 150;
}

/** El primer tramo de una ruta con asistencia, como una ventana de salida (hacia el cuerpo del sobrevuelo). */
function flybyLeg(fb: FlybyPlan): TransferWindow {
  return { from: fb.from, to: fb.via, t1: fb.t1, t2: fb.tF, vInf1: fb.vInf1, vInf2: len(fb.vInfIn), dep: fb.dep, cap: fb.dsm + fb.dvF + fb.cap };
}

/** Adopta una ruta con asistencia gravitatoria y la anuncia. `extra`: lo que se gasta antes (salir de una luna). */
function startFlyby(sim: Simulation, o: OrbitState, fb: FlybyPlan, next: string, extra: number, why: string) {
  const kb = sim.kb, vn = kb.tracks.get(fb.via)?.name ?? fb.via, nn = kb.tracks.get(next)?.name ?? next, Rv = kb.tracks.get(fb.via)?.radius?.v ?? 0;
  o.flyby = { ...fb, next };
  o.depPlan = flybyLeg(fb);
  const self = fb.via === fb.from;
  sim.say('asistente', `Piloto IA: ${why}; con una asistencia gravitatoria de ${vn}${self ? ' (vuelta resonante: la nave sale y vuelve a pasar por ella)' : ''}, sí. Salida en ${fmtDuration(fb.t1 - sim.t)} (≈ ${fb.dep.toFixed(0)} m/s)${fb.dsm > 5 ? `, maniobra en el espacio profundo de ≈ ${fb.dsm.toFixed(0)} m/s a los ${fmtDuration(fb.tD - fb.t1)} de vuelo` : ''}, paso por ${vn} a ${fmtKm(fb.rpF - Rv)} de altitud dentro de ${fmtDuration(fb.tF - sim.t)}${fb.dvF > 2 ? ` con un encendido de ${fb.dvF.toFixed(0)} m/s en el periastro` : ''} y llegada a ${nn} en ${fmtDuration(fb.t2 - sim.t)} a ${(fb.vInf2 / 1000).toFixed(2)} km/s (captura de ≈ ${fb.cap.toFixed(0)} m/s). Total ≈ ${((flybyTotal(fb) + extra) / 1000).toFixed(1)} km/s de ${(dvAvailable(sim) / 1000).toFixed(1)}.`);
}

/** Lo que dice el rechazo cuando tampoco alcanza con una asistencia. */
function flybyMiss(sim: Simulation, fb: FlybyPlan | null, extra: number): string {
  if (sim.settings.aiFlyby === false) return '';
  if (!fb) return ' Tampoco encuentro una asistencia gravitatoria.';
  const vn = sim.kb.tracks.get(fb.via)?.name ?? fb.via;
  return ` Ni con una asistencia gravitatoria: la mejor (por ${vn}) pide ≈ ${((flybyTotal(fb) + extra) / 1000).toFixed(1)} km/s${fb.fuelOk ? '' : ' y en el crucero hierve demasiado LH₂'}.`;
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
  // los cuerpos del Sistema Solar tienen efemérides que se mantienen al día desde la Tierra (no envejecen con los años)
  if (tr.provenance === SOL_EPHEMERIS) return false;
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

/** Actitud en las esperas y los cruceros: popa al Sol (sombra del tanque) si está activada en Ajustes; si no, mantener. */
export function coastPoint(sim: Simulation): 'sombra' | 'hold' {
  return sim.settings.aiShade !== false && sim.ship.systemId !== 'transito' && !sim.ship.docked ? 'sombra' : 'hold';
}
/** Exposición del tanque que el piloto IA supone al planificar: con la sombra, ≈ 25 %; acoplada (la estación fija la
 *  actitud) o sin ella, de costado al Sol. */
export function planExposure(sim: Simulation, docked = !!sim.ship.docked): number {
  return sim.settings.aiShade !== false && !docked ? SHADE_EXPOSURE : 1;
}

/** Δv del motor con el LH₂ a bordo (ecuación del cohete por etapas: los tanques desmontables se sueltan al vaciarse),
 *  dejando 10 % del tanque central de reserva. */
export function dvAvailable(sim: Simulation): number {
  return fsDv(fuelState(sim.ship));
}

/**
 * Ebullición prevista del LH₂ mientras la nave espera donde está (kg/s): con la luz del sol de acá y la fracción de
 * cada vuelta que pasa al sol (la sombra del cuerpo que orbita, como un cilindro). Al elegir una ventana, el piloto IA la
 * descuenta: cerca del Sol el criocooler no da abasto y una espera de meses puede vaciar los tanques.
 */
export function boilRateHere(sim: Simulation): number {
  const s = sim.ship;
  if (s.systemId === 'transito') return 0;
  const est = sim.shipEst();
  const env = computeEnvironment(sim.u, s.systemId, est.r, est.v, sim.t);
  const ref = modelReference(sim.kb, s.systemId, est.r, sim.t), R = sim.kb.tracks.get(ref.id)?.radius?.v ?? 0, r = len(sub(est.r, ref.p));
  const sunlit = ref.id && sim.kb.tracks.get(ref.id)?.kind !== 'star' && r > R ? 1 - Math.asin(Math.min(1, R / r)) / Math.PI : 1;
  return tankBoilRate(s, env.irradiance, sunlit, s.cryo, planExposure(sim));
}

/** Balance de LH₂ de una ventana ya elegida (con un encendido previo `extra`, p. ej. salir de una luna). */
function windowFuel(sim: Simulation, w: TransferWindow, extra = 0): FuelPlan {
  const kb = sim.kb, par = kb.tracks.get(w.from)?.parent;
  const pa = kb.predict(w.from, w.t1), pb = kb.predict(w.to, w.t2), pp = par ? kb.predict(par, w.t1) : null, pp2 = par ? kb.predict(par, w.t2) : null;
  const star = !!par && kb.tracks.get(par)?.kind === 'star';
  const r1 = pa && pp ? len(sub(pa.r, pp.r)) : 0, r2 = pb && pp2 ? len(sub(pb.r, pp2.r)) : 0;
  return fuelPlan(sim, w.t1, w.t2 - w.t1, w.dep + extra, w.cap, r1, r2, star);
}

/** Δv disponible en t si hasta entonces la nave espera donde está (con la ebullición de `boilRateHere`). */
export function dvAvailableAt(sim: Simulation, t: number, rate = boilRateHere(sim)): number {
  const f = fuelState(sim.ship);
  return fsDv(fsBoil(f, Math.min(fsLH2(f), rate * Math.max(0, t - sim.t))));
}

/**
 * Balance de LH₂ de una transferencia: lo que hierve esperando la salida (acá), el encendido de salida, lo que hierve en
 * el crucero (la luz crece con 1/r² al acercarse al Sol: hacia Venus se pierden toneladas) y el de captura, con 10 % de
 * reserva como `dvAvailable`. Se aproxima la luz del crucero con el promedio de la partida, la llegada y el punto medio.
 */
export interface FuelPlan { ok: boolean; boilWait: number; boilCruise: number; lh2Arrive: number; capProp: number }
export function fuelPlan(sim: Simulation, t1: number, tof: number, dep: number, cap: number, rStart: number, rEnd: number, aroundStar: boolean, ctx?: { rate: number; i0: number; r0: number }): FuelPlan {
  const s = sim.ship, c = ctx ?? boilCtx(sim);
  // en el crucero la nave ya no está acoplada: popa al Sol si la sombra está activada
  const rateAt = (r: number) => tankBoilRate(s, aroundStar && r > 0 ? c.i0 * (c.r0 / r) ** 2 : c.i0, 1, s.cryo, planExposure(sim, false));
  // por etapas: los tanques desmontables se vacían primero y se sueltan; una fracción del central queda de reserva
  let f = fuelState(s);
  const boilWait = Math.min(fsLH2(f), c.rate * Math.max(0, t1 - sim.t));
  f = fsBoil(f, boilWait);
  const reserve = SHIP.reserveFrac * f.core;
  const f1 = fsBurn(f, dep, reserve);
  if (!f1) return { ok: false, boilWait, boilCruise: 0, lh2Arrive: 0, capProp: fsMass(f) * (1 - Math.exp(-cap / MAIN_VE)) };
  const boilCruise = Math.max(0, Math.min(fsLH2(f1), tof * (rateAt(rStart) + rateAt(rEnd) + rateAt((rStart + rEnd) / 2)) / 3));
  const f2 = fsBoil(f1, boilCruise);
  const f3 = fsBurn(f2, cap, reserve);
  const capProp = f3 ? fsLH2(f2) - fsLH2(f3) : fsMass(f2) * (1 - Math.exp(-cap / MAIN_VE));
  return { ok: !!f3, boilWait, boilCruise, lh2Arrive: fsLH2(f2), capProp };
}
export function boilCtx(sim: Simulation): { rate: number; i0: number; r0: number } {
  const s = sim.ship, est = sim.shipEst();
  if (s.systemId === 'transito') return { rate: 0, i0: 0, r0: 1 };
  const env = computeEnvironment(sim.u, s.systemId, est.r, est.v, sim.t);
  const star = [...sim.kb.tracks.values()].find(t => t.systemId === s.systemId && t.kind === 'star');
  const ps = star ? sim.kb.predict(star.id, sim.t)?.r ?? v3() : v3();
  return { rate: boilRateHere(sim), i0: env.irradiance, r0: Math.max(1, len(sub(est.r, ps))) };
}

/** «el LH₂ hierve a ≈ 250 kg/día acá: a la ventana (en 2 años) llegarían 0 t». Vacío si no hierve. */
function boilNote(sim: Simulation, t1: number): string {
  const rate = boilRateHere(sim);
  if (rate * 86400 < 1) return '';
  const left = Math.max(0, lh2Total(sim.ship) - rate * Math.max(0, t1 - sim.t));
  return ` Acá el LH₂ hierve a ≈ ${Math.round(rate * 86400)} kg/día (el criocooler no da abasto con esta luz solar): a la ventana, en ${fmtDuration(Math.max(0, t1 - sim.t))}, quedarían ${(left / 1000).toFixed(1)} t de ${(lh2Total(sim.ship) / 1000).toFixed(1)}.`;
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
/** Salida desde una órbita alta bajando antes el periastro (y girando el plano allá arriba, donde cuesta poco): la
 *  distancia y la velocidad de ahora (tangencial y radial), la normal de la órbita, el periastro bajo y cuánto antes de la
 *  salida hay que empezar (la caída hasta el periastro y el margen para elegir el punto del encendido). */
export interface LowFrom { r: number; vt: number; vr: number; h: Vec3; rp: number; lead: number }

/** Δv de bajar el periastro desde una órbita alta, girando el plano para que contenga la asíntota `vi`. */
export function lowerCost(L: LowFrom, mu: number, vi: Vec3): number {
  const vApo = Math.sqrt((2 * mu * L.rp) / (L.r * (L.r + L.rp))), dEl = Math.asin(Math.min(1, Math.abs(dot(norm(vi), L.h))));
  return Math.sqrt(L.vr * L.vr + L.vt * L.vt + vApo * vApo - 2 * L.vt * vApo * Math.cos(dEl));
}

export function transferWindow(sim: Simulation, from: string, to: string, park: { r: Vec3; v: Vec3 }, rT: number, rA: number, lowFrom?: LowFrom): TransferWindow | null {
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
    // bajando antes el periastro: ese encendido gira el plano y la salida en el periastro queda en el plano
    if (lowFrom) return lowerCost(lowFrom, muFrom, vi) + Math.sqrt(dot(vi, vi) + (2 * muFrom) / lowFrom.rp) - Math.sqrt((2 * muFrom * lowFrom.r) / (lowFrom.rp * (lowFrom.r + lowFrom.rp)));
    const vp = Math.sqrt(dot(vi, vi) + (2 * muFrom) / rPark), sd = Math.min(1, Math.abs(dot(norm(vi), hPark)));
    return Math.sqrt(vp * vp + vPark * vPark - 2 * vp * vPark * Math.sqrt(1 - sd * sd));
  };
  const capCost = (vi: number) => Math.sqrt(vi * vi + (2 * muTo) / rT) - vCapT;
  const normal = cross(f0.r, f0.v);
  // la espera hasta la salida y el crucero no son gratis: el LH₂ que hierve (cerca del Sol, cientos de kg por día)
  const bctx = boilCtx(sim), aroundStar = pT.kind === 'star';
  const hot = bctx.rate > 0 || tankBoilRate(sim.ship, bctx.i0 * 4, 1, sim.ship.cryo, planExposure(sim, false)) > 0;
  // el viaje no puede durar más que los suministros que va a haber al salir (acoplada, la estación o el depósito los
  // reponen hasta desacoplar), con 45 días de margen (la verificación usa 20: los días entre el desacople y la salida)
  const supSec = (t1: number) => ((sim.ship.docked ? SHIP.life.supplyDays : sim.ship.supplies - Math.max(0, t1 - t0) / 86400) - 60) * 86400;
  let best: (TransferWindow & { cost: number }) | null = null, bestAny: (TransferWindow & { cost: number }) | null = null;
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
    const cand = { from, to, t1, t2: t1 + tof, vInf1: vi1, vInf2: vi2, dep, cap, cost };
    if (!bestAny || cost < bestAny.cost) bestAny = cand;
    if (tof > supSec(t1)) return;
    if (hot && !fuelPlan(sim, t1, tof, dep, cap, len(a.r), len(b.r), aroundStar, bctx).ok) return;
    if (!best || cost < best.cost) best = cand;
  };
  const NI = Math.ceil(horizon / (8 * 86400));   // un día de salida cada ~8 días: las ventanas duran semanas
  // tiempos de vuelo: alrededor del de Hohmann, y más cortos si los suministros no dan para tanto (a Neptuno, Hohmann son 30 años)
  const tofHi = Math.min(1.6 * tH, Math.max(supSec(t0), 0.1 * tH)), tofLo = Math.min(0.4 * tH, 0.3 * tofHi);
  const tFirst = t0 + Math.max(3600, lowFrom?.lead ?? 0);
  for (let i = 0; i <= NI; i++) for (let j = 0; j <= 40; j++) tryOne(tFirst + horizon * (i / NI), tofLo + (tofHi - tofLo) * (j / 40));
  if (!best) best = bestAny;
  if (!best) return null;
  let st1 = horizon / NI, stof = (tH * 1.2) / 40;
  for (let it = 0; it < 40; it++) {
    const c = best as TransferWindow & { cost: number };
    for (const [d1, d2] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) tryOne(Math.max(tFirst, c.t1 + d1 * st1), c.t2 - c.t1 + d2 * stof);
    if (best === c) { st1 /= 2; stof /= 2; }
  }
  return best;
}

/** Órbita buscada alrededor del cuerpo de una etapa: periastro rT y apoastro rA (elíptica en los gigantes). */
function stageOrbit(sim: Simulation, o: OrbitState, stage: string, goal: string): { rT: number; rA: number } {
  const kb = sim.kb;
  const pg = kb.predict(goal, sim.t), ps = kb.predict(stage, sim.t);
  const rT0 = stage === goal ? orbitRadiusFor(sim, goal) : Math.max(orbitRadiusFor(sim, stage), pg && ps ? 0.8 * len(sub(pg.r, ps.r)) : 0);
  const gasSt = (kb.tracks.get(stage)?.mass?.v ?? 0) > 5e25, soiSt = modelSoi(kb, kb.tracks.get(stage)!, sim.t);
  const rA = stage === goal && (gasSt || o.ellip) ? Math.max(rT0, Math.min(0.3 * soiSt, 25 * rT0)) : rT0;
  const rT = stage === goal && o.lowCap ? Math.min(rT0, lowPerigee(sim, goal)) : rT0;
  // para ir a un depósito en el L1 de una luna: periastro bajo (el frenado rinde más) y apoastro a la distancia del
  // depósito, donde después se lo iguala (≈ 2,5 km/s en Neptuno, unos cientos de m/s en la Tierra)
  const thenT = o.then ? kb.tracks.get(o.then) : undefined;
  if (stage === goal && thenT?.lagrange && thenT.parent === goal) {
    const pd = kb.predict(thenT.id, sim.t), pG = kb.predict(goal, sim.t);
    o.aero = null;
    if (pd && pG) return { rT: lowPerigee(sim, goal), rA: len(sub(pd.r, pG.r)) };
  }
  // aerofrenado: captura alargada por encima de la atmósfera y semanas de pasadas hasta una órbita circular baja, si
  // ahorra Δv frente a la captura de siempre (en Marte o Titán; en la Tierra o Venus, con 50 t, llevaría años)
  if (stage === goal && o.lowCap) o.aero = null;
  if (stage === goal && !o.lowCap && sim.settings.aiAerobrake !== false) {
    if (o.aero === undefined) o.aero = chooseAero(sim, goal, rT0, gasSt ? rA : rT0);
    if (o.aero) return { rT: o.aero.rpCap, rA: o.aero.raCap };
  }
  return { rT, rA };
}

/** El plan de aerofrenado si ahorra al menos 100 m/s frente a la captura en la órbita buscada (rT, rA), con una llegada
 *  típica de 3 km/s. Si después no alcanza el LH₂, se lo deja (`dropAero`) y se vuelve a la captura de siempre o a la
 *  elíptica. */
function dropAero(sim: Simulation, o: OrbitState, why: string) {
  if (!o.aero) return;
  o.aero = null;
  sim.say('asistente', `Piloto IA: ${why}: sin aerofrenado, la captura vuelve a ser con el motor.`);
}

function chooseAero(sim: Simulation, goal: string, rT: number, rA: number): OrbitState['aero'] {
  const p = aeroPlan(sim, goal), tr = sim.kb.tracks.get(goal);
  if (!p || !tr) return null;
  // ya en órbita del objetivo (p. ej. acoplada a una estación suya): no hay captura que aprovechar; bajar el periastro
  // desde una órbita alta costaría más que el ahorro y las pasadas, meses
  const est = sim.shipEst(), pg = sim.kb.predict(goal, sim.t);
  if (pg && sim.ship.systemId !== 'transito' && orbitSummary({ r: sub(est.r, pg.r), v: sub(est.v, pg.v) }, 6.674e-11 * (tr.mass?.v ?? 0)).bound
    && len(sub(est.r, pg.r)) < modelSoi(sim.kb, tr, sim.t)) return null;
  const mu = 6.674e-11 * (tr.mass?.v ?? 0), R = tr.radius?.v ?? 0, VI = 3000;
  const plain = captureDv(mu, VI, rT, rA), withAero = captureDv(mu, VI, p.rpCap, p.raCap) + p.dvAfter;
  if (plain - withAero < 100) return null;
  sim.say('asistente', `Piloto IA: en ${tr.name} voy a aerofrenar: captura en una órbita de ${fmtKm(p.rpCap - R)} × ${fmtKm(p.raCap - R)} de altitud y ≈ ${p.passes} pasadas por la alta atmósfera (≈ ${fmtDuration(p.time)}, se pueden saltar) hasta una órbita circular de ${fmtKm(p.rFinal - R)}. Ahorra ≈ ${(plain - withAero).toFixed(0)} m/s frente a frenar con el motor.`);
  return { ...p, phase: 'cap' };
}

export function startOrbit(sim: Simulation) {
  sim.ai.orbit = { stage: null, rT: 0, tArrive: 0, tof: 0, tcm: 0, fixes: 0, fold: null, foldDone: false };
  sim.ai.phase = 'plan'; sim.ai.tPhase = sim.t;
}

function phase(sim: Simulation, p: typeof sim.ai.phase) { if (sim.ai.phase !== p) { sim.ai.phase = p; sim.ai.tPhase = sim.t; } }

/** Antes del final de la espera, la nave desacopla y queda en la órbita de la estación (2 días: tiempo de sobra para
 *  separarse, fijar la posición y que el piloto IA rehaga la ventana desde la órbita propia). */
export const DOCK_LEAD = 2 * 86400;

/**
 * Con la nave acoplada, la primera decisión se toma sin desacoplar (la órbita de la estación es la de la nave): si la
 * ventana está lejos, se la espera acoplada, con la tripulación abastecida por la estación (en la nave, los suministros
 * alcanzan para 140 días, y una ventana a Marte o a Venus puede estar a dos años). Cerca de la ventana, o si no hay que
 * esperar, desacopla y sigue desde su órbita.
 */
export function tickOrbit(sim: Simulation) {
  const ai = sim.ai, o = ai.orbit, s = sim.ship;
  if (!o || !ai.targetId || !s.docked) { tickOrbitFree(sim); return; }
  const name = stationDef(s.docked)?.short ?? 'la estación';
  // en un depósito, primero la recarga (tanques desmontables, tanque central, hidracina, suministros): la ventana se
  // planifica con la nave llena
  if (stationDef(s.docked)?.depot) {
    const so = stationOps(sim, s.docked), D = SHIP.dropTank;
    const fullT = (s.tanks ?? []).filter(x => x >= 0.98 * D.lh2).length;
    const pending = (D.slots > 0 && fullT < D.slots && so.tanks > 0) || (s.lh2 < SHIP.lh2Max - 1 && so.lh2 > 1) || s.supplies < SHIP.life.supplyDays - 1;
    if (pending) {
      if (!so.swap && !so.feedLH2 && !o.refuelAsked) { o.refuelAsked = true; const asked = depotAutoService(sim, s.docked); if (asked) sim.say('asistente', `Piloto IA: antes de planificar la salida, la recarga en ${name}.${asked}`); }
      ai.note = `Acoplada a ${name}: recarga en curso (${fullT} de ${D.slots} tanques llenos, central ${(s.lh2 / 1000).toFixed(0)} t, suministros ${s.supplies.toFixed(0)} días). Después planifico la salida.`;
      phase(sim, 'plan');
      return;
    }
  }
  const waiting = () => !!o.waitUntil && sim.t < o.waitUntil - DOCK_LEAD;
  if (!o.dockPlanned) {
    o.dockPlanned = true; o.nextT = 0;
    tickOrbitFree(sim);
    if (!ai.active) return;
    if (waiting()) {
      sim.ap.burn = null; sim.maneuvers = []; o.guide = null;
      sim.say('asistente', `Piloto IA: la ${o.etaWhat ?? 'ventana'} es dentro de ${fmtDuration(o.waitUntil! - sim.t)}. Espero acoplada a ${name}, que abastece a la tripulación, y desacoplo ${fmtDuration(DOCK_LEAD)} antes. Para no esperar: saltar el tiempo (Mayús + .).`);
    }
  }
  if (waiting()) {
    ai.note = `Acoplada a ${name}, esperando ${o.etaWhat ?? 'la ventana'}: en ${fmtDuration(Math.max(0, (o.etaT ?? o.waitUntil!) - sim.t))}. Desacoplo ${fmtDuration(DOCK_LEAD)} antes.`;
    return;
  }
  // hora de irse (o no había que esperar): desacople y se rehace la decisión desde la órbita propia
  autoUndock(sim);
  if (s.docked) return;
  o.waitUntil = undefined; o.nextT = 0;
  tickOrbitFree(sim);
}

function tickOrbitFree(sim: Simulation) {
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
  if (lh2Total(s) < 5 && !(ap.burn?.active)) {
    ai.active = false; ai.orbit = null; ap.burn = null; sim.maneuvers = []; ap.point = 'hold'; ap.holdQ = null;
    sim.say('aviso', `Piloto IA: sin LH₂ (${s.boiloff > 100 ? `${(s.boiloff / 1000).toFixed(1)} t perdidas por ebullición en total` : 'tanques vacíos'}): el motor principal no puede encender. La nave sigue en su trayectoria actual.`);
    return;
  }
  const est = sim.shipEst();
  let ref = modelReference(kb, sid, est.r, sim.t);
  // junto a un depósito en el L1 de una luna (más cerca de él que de la luna) la referencia es el planeta: el L1 Tierra–Luna
  // queda apenas dentro de la esfera de la Luna, pero lo que manda ahí es la Tierra
  {
    const trR = kb.tracks.get(ref.id);
    if (trR?.kind === 'moon' && trR.parent) {
      for (const d of kb.tracks.values()) {
        if (!d.lagrange || d.lagrange.secondary !== ref.id || d.systemId !== sid) continue;
        const pd = kb.predict(d.id, sim.t), pPl = kb.predict(trR.parent, sim.t), plT = kb.tracks.get(trR.parent);
        if (pd && pPl && plT && len(sub(est.r, pd.r)) < len(sub(est.r, ref.p))) { ref = { id: plT.id, name: plT.name, p: pPl.r, v: pPl.v, mu: 6.674e-11 * (plT.mass?.v ?? 0) }; break; }
      }
    }
  }
  const chain = chainOf(sim, goal);
  const burn = ap.burn?.active ? ap.burn : null;
  const burnNote = (what: string) => {
    if (!burn) return '';
    const dv = len(burn.dvRemaining);
    return sim.t < burn.tStart ? `Encendido de ${what} en ${fmtDuration(burn.tStart - sim.t)} (${dv.toFixed(0)} m/s).` : `Encendiendo (${what}): faltan ${dv.toFixed(0)} m/s, ≈ ${fmtDuration(burnDuration(s, dv))}.`;
  };
  if (burn) ap.point = sim.t > burn.tStart - 900 ? 'node' : coastPoint(sim);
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
  // terminado un encendido el asistente queda en «mantener» con la proa donde estaba: vuelve a la sombra enseguida (si no,
  // en un crucero cerca del Sol el tanque queda de costado hasta la próxima decisión, y un salto lo extrapola semanas)
  if (!burn && ap.point === 'hold' && !sim.obs) ap.point = coastPoint(sim);
  if (!burn && sim.t < (o.nextT ?? 0)) return;
  const wait = (dt: number) => { o.nextT = sim.t + dt; };
  o.waitUntil = undefined; o.cruiseUntil = undefined; o.waitWhat = undefined;   // lo vuelven a poner las ramas que esperan
  const near = !burn && !s.docked ? stationTooClose(sim) : null;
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
      const avail = dvAvailable(sim);
      let need = dep + capTo(gasP ? rAe : rTp);
      // un planeta rocoso: si la captura circular no alcanza, una elíptica (periastro bajo, apoastro lejano) cuesta una fracción
      if (!gasP && need > avail && dep + capTo(rAe) <= avail) {
        o.ellip = true; need = dep + capTo(rAe);
        sim.say('asistente', `Piloto IA: la órbita baja de ${goalName} pide más Δv del que hay a bordo; la captura va a ser elíptica (periastro ${fmtKm(rTp - (kb.tracks.get(planet!)?.radius?.v ?? 0))}, apoastro ${fmtKm(rAe - (kb.tracks.get(planet!)?.radius?.v ?? 0))} de altitud): ≈ ${(need / 1000).toFixed(1)} km/s de ${(avail / 1000).toFixed(1)}.`);
      }
      // y si tampoco, el frenado en un periastro bajo (efecto Oberth: cada m/s rinde más cuanto más rápido se va)
      const rpL = lowPerigee(sim, planet!);
      const capLow = Math.sqrt(vInf2 * vInf2 + (2 * muP) / rpL) - Math.sqrt(muP * (2 / rpL - 2 / (rpL + rAe)));
      if (need > avail && rpL < rTp && dep + capLow <= avail) {
        o.ellip = true; o.lowCap = true; need = dep + capLow;
        sim.say('asistente', `Piloto IA: la captura va a ser elíptica y con el periastro bajo (${fmtKm(rpL - (kb.tracks.get(planet!)?.radius?.v ?? 0))} × ${fmtKm(rAe - (kb.tracks.get(planet!)?.radius?.v ?? 0))} de altitud), donde el frenado rinde más: ≈ ${(need / 1000).toFixed(1)} km/s de ${(avail / 1000).toFixed(1)}.`);
      }
      // con asistencias gravitatorias activadas, la estimación de Hohmann no alcanza para descartar: decide la ventana real
      if (need > avail && sim.settings.aiFlyby === false) {
        ai.active = false; ai.orbit = null; ap.burn = null; sim.maneuvers = [];
        sim.say('aviso', `Piloto IA: la órbita de ${goalName} pide ≈ ${(need / 1000).toFixed(1)} km/s con el motor (salida, transferencia y captura) y el LH₂ a bordo da ≈ ${(avail / 1000).toFixed(1)} km/s. Faltan ≈ ${((need - avail) / 1000).toFixed(1)} km/s. Un pliegue no ayuda: une puntos del mismo nivel de potencial, y desde esta órbita ese nivel no pasa cerca de ${goalName} (ida y vuelta por otra estrella, se vuelve al mismo nivel).`);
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

  // ── asistencia gravitatoria: dentro de la esfera del cuerpo del sobrevuelo ──
  // (en una vuelta resonante el cuerpo del sobrevuelo es el de salida: recién se cuenta a la vuelta, no al salir)
  if (o.flyby && !o.flyby.done && ref.id === o.flyby.via && (o.flyby.via !== o.flyby.from || sim.t > o.flyby.t1 + 0.3 * (o.flyby.tF - o.flyby.t1))) {
    const fb = o.flyby, Fn = ref.name, nn = kb.tracks.get(fb.next)?.name ?? fb.next, RF = kb.tracks.get(ref.id)?.radius?.v ?? 0;
    phase(sim, 'sobrevuelo');
    if (burn) { ai.note = burnNote(`asistencia de ${Fn}`); return; }
    const rel = { r: sub(est.r, ref.p), v: sub(est.v, ref.v) }, sum = orbitSummary(rel, ref.mu);
    const tp = timeToPeri(rel, ref.mu);
    if (tp > 0 && Number.isFinite(tp)) {
      const rpMin = flybyMinRp(sim, ref.id);
      // periastro peligroso o muy corrido (el error acumulado en el crucero): se corrige girando la velocidad, lejos todavía
      if (tp > 3 * 3600 && (fb.fixes ?? 0) < 2 && (sum.rp < 0.97 * rpMin || Math.abs(sum.rp - fb.rpF) > 0.3 * fb.rpF)) {
        const r = len(rel.r), v = len(rel.v), eps = (v * v) / 2 - ref.mu / r, rTf = Math.max(fb.rpF, rpMin);
        const rh = norm(rel.r), th = norm(cross(norm(cross(rel.r, rel.v)), rh));
        const hStar = Math.sqrt(Math.max(0, ref.mu * rTf * (2 + (2 * eps * rTf) / ref.mu)));
        const sinP = Math.min(1, hStar / (r * v)), cosP = Math.sqrt(1 - sinP * sinP);
        const dvA = sub(scale(add(scale(rh, -cosP), scale(th, sinP)), v), rel.v);
        if (len(dvA) > 0.5 && len(dvA) < dvAvailable(sim)) {
          fb.fixes = (fb.fixes ?? 0) + 1; o.guide = null;
          ap.burn = { active: true, dvRemaining: dvA, tStart: sim.t + 120, label: `ajuste del periastro en ${Fn}` };
          sim.say('asistente', `Piloto IA: el paso por ${Fn} quedaría a ${fmtKm(sum.rp - RF)} de altitud (planificado: ${fmtKm(fb.rpF - RF)}); corrijo con ${len(dvA).toFixed(1)} m/s.`);
          return;
        }
      }
      // sobrevuelo propulsado: en el periastro, lo que falta para salir con el módulo planificado
      if (!fb.fbBurn && fb.dvF > 2) {
        const at = propagate(rel, ref.mu, tp), vOut = len(fb.vInfOut);
        const dvMag = Math.sqrt(vOut * vOut + (2 * ref.mu) / len(at.r)) - len(at.v), tB = burnDuration(s, Math.abs(dvMag));
        if (tp - tB / 2 < 1800) {
          const lead = Math.max(0, tp - tB / 2);
          fb.fbBurn = true; o.guide = null;
          ap.burn = { active: true, dvRemaining: scale(norm(propagate(rel, ref.mu, lead).v), dvMag), tStart: sim.t + lead, label: `asistencia de ${Fn}: encendido en el periastro` };
          sim.say('asistente', `Piloto IA: asistencia de ${Fn}: encendido de ${Math.abs(dvMag).toFixed(0)} m/s en el periastro (${dvMag > 0 ? 'prógrado' : 'retrógrado'}).`);
          return;
        }
      }
      o.etaT = sim.t + tp; o.etaWhat = `periastro de ${Fn} (asistencia)`;
      ap.point = coastPoint(sim);
      wait(Math.max(1, Math.min(900, (tp - 1800) / 20)));
      ai.note = `Asistencia gravitatoria de ${Fn}: paso a ${fmtKm(sum.rp - RF)} de altitud en ${fmtDuration(tp)}${fb.dvF > 2 ? ` (encendido de ${fb.dvF.toFixed(0)} m/s en el periastro)` : ''}; después, hacia ${nn}.`;
      return;
    }
    ap.point = coastPoint(sim); wait(300);
    ai.note = `Asistencia de ${Fn} hecha: saliendo de su esfera hacia ${nn} a ${(Math.sqrt(Math.max(0, 2 * sum.energy)) / 1000).toFixed(2)} km/s.`;
    return;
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
      let { rT: rTn, rA: rAn } = stageOrbit(sim, o, next, goal);
      if (!o.depPlan || o.depPlan.from !== ref.id || (o.depPlan.to !== next && o.depPlan.to !== o.flyby?.via) || o.depPlan.t1 < sim.t - 6 * 3600) {
        o.flyby = null; o.lower = null; o.depLeave = undefined;
        let ellipW = false;
        // órbita alta (un depósito en el L1 de una luna, a cientos de miles de km): salir de ahí no aprovecha el pozo; se
        // compara con bajar primero el periastro (encendido acá) y salir encendiendo en él (efecto Oberth)
        const rpLowR = lowPerigee(sim, ref.id), highNow = sum.rp > 3 * rpLowR && r > 3 * rpLowR;
        let park = rel, esc = 0, low: LowFrom | undefined;
        if (highNow) {
          const rh = norm(rel.r), vr = dot(rel.v, rh), tH = norm(sub(rel.v, scale(rh, vr))), vt = len(sub(rel.v, scale(rh, vr)));
          const lowPark = { r: scale(rh, -rpLowR), v: scale(tH, -Math.sqrt((2 * ref.mu * r) / (rpLowR * (rpLowR + r)))) };
          const Tnow = Number.isFinite(sum.T) ? sum.T : 10 * 86400;
          const lf: LowFrom = { r, vt, vr, h: norm(cross(rel.r, rel.v)), rp: rpLowR, lead: Math.PI * Math.sqrt(((rpLowR + r) / 2) ** 3 / ref.mu) + Math.min(Tnow, 10 * 86400) + 3 * 86400 };
          // (la salida del plan con la bajada ya incluye su Δv: `esc` queda en 0)
          const wD = transferWindow(sim, ref.id, next, rel, rTn, rAn), wL = transferWindow(sim, ref.id, next, lowPark, rTn, rAn, lf);
          if (wL && (!wD || wL.dep + wL.cap < wD.dep + wD.cap - 100)) { park = lowPark; low = lf; o.lower = { rp: rpLowR }; }
        }
        let w = transferWindow(sim, ref.id, next, park, rTn, rAn, low);
        if (!w) { ai.note = `Sin ventana de transferencia hacia ${nextName}.`; wait(3600); return; }
        // con aerofrenado y sus maniobras no alcanza: la captura de siempre (y, si tampoco, la elíptica de abajo)
        if (o.aero && next === goal && (esc + w.dep + w.cap + o.aero.dvAfter > dvAvailableAt(sim, w.t1) || !windowFuel(sim, w, esc + o.aero.dvAfter).ok)) {
          dropAero(sim, o, `con el aerofrenado el viaje a ${nextName} pide ≈ ${((esc + w.dep + w.cap + o.aero.dvAfter) / 1000).toFixed(1)} km/s`);
          ({ rT: rTn, rA: rAn } = stageOrbit(sim, o, next, goal));
          const w0 = transferWindow(sim, ref.id, next, park, rTn, rAn, low);
          if (!w0) { ai.note = `Sin ventana de transferencia hacia ${nextName}.`; wait(3600); return; }
          w = w0;
        }
        // no alcanza: la captura más barata que deja al objetivo en órbita (elíptica, con el periastro bajo)
        if (esc + w.dep + w.cap > dvAvailableAt(sim, w.t1) && next === goal && !o.lowCap && kb.tracks.get(next)?.kind !== 'station' && !thenDepot(sim, o, next)) {
          const rpL = lowPerigee(sim, next), soiN = modelSoi(kb, kb.tracks.get(next)!, sim.t);
          const rAL = Math.max(rpL, Math.min(0.3 * soiN, 25 * orbitRadiusFor(sim, next)));
          const w2 = rpL < rTn || rAL > rAn ? transferWindow(sim, ref.id, next, park, Math.min(rpL, rTn), rAL, low) : null;
          if (w2 && w2.dep + w2.cap < w.dep + w.cap) {
            const Rn = kb.tracks.get(next)?.radius?.v ?? 0;
            // la asistencia (si hace falta) se busca con esta misma captura, la más barata
            rTn = Math.min(rpL, rTn); rAn = rAL; ellipW = true;
            if (esc + w2.dep + w2.cap <= dvAvailableAt(sim, w2.t1)) {
              o.ellip = true; o.lowCap = true;
              sim.say('asistente', `Piloto IA: con una órbita de ${nextName} circular o poco excéntrica no alcanza el LH₂ (≈ ${((w.dep + w.cap) / 1000).toFixed(1)} km/s); la captura va a ser elíptica y con el periastro bajo (${fmtKm(Math.min(rpL, rTn) - Rn)} × ${fmtKm(rAL - Rn)} de altitud), donde el frenado rinde más: ≈ ${((w2.dep + w2.cap) / 1000).toFixed(1)} km/s.`);
            }
            w = w2;
          }
        }
        const aeroN = (o.aero && next === goal ? o.aero.dvAfter : 0) + esc + thenDv(sim, o, next);
        const fp = windowFuel(sim, w, aeroN);
        // el directo no alcanza: una asistencia gravitatoria (otro planeta o luna, o una vuelta por el de salida)
        const fbTry = !fp.ok && sim.settings.aiFlyby !== false ? flybyWindow(sim, ref.id, next, park, rTn, rAn, aeroN) : null;
        if (!fp.ok && fbTry && fbTry.fuelOk && flybyTotal(fbTry) + aeroN <= dvAvailableAt(sim, fbTry.t1)) {
          if (ellipW) { o.ellip = true; o.lowCap = true; o.aero = null; }
          startFlyby(sim, o, fbTry, next, aeroN, `el viaje directo a ${nextName} pide ≈ ${((w.dep + w.cap + aeroN) / 1000).toFixed(1)} km/s y no alcanza`);
        } else if (!fp.ok) {
          ai.active = false; ai.orbit = null; ap.burn = null; sim.maneuvers = [];
          const av1 = dvAvailableAt(sim, w.t1), miss = flybyMiss(sim, fbTry, aeroN);
          if (w.dep + w.cap <= av1) {
            sim.say('aviso', `Piloto IA: hacia ${nextName} alcanzaría (≈ ${((w.dep + w.cap) / 1000).toFixed(1)} km/s de ${(av1 / 1000).toFixed(1)}), pero en el crucero de ${fmtDuration(w.t2 - w.t1)} hierven ≈ ${(fp.boilCruise / 1000).toFixed(1)} t de LH₂ (la luz del Sol crece al acercarse y el criocooler no da abasto): al llegar quedarían ${(Math.max(0, fp.lh2Arrive) / 1000).toFixed(1)} t y la captura pide ${(fp.capProp / 1000).toFixed(1)} t.${miss} No la intento.`);
            return;
          }
          sim.say('aviso', `Piloto IA: la mejor ventana hacia ${nextName} pide ≈ ${((w.dep + w.cap) / 1000).toFixed(1)} km/s (salida ${(w.dep / 1000).toFixed(1)}, captura ${(w.cap / 1000).toFixed(1)}) y el LH₂ ${av1 < dvAvailable(sim) - 50 ? 'que quedaría para entonces' : 'a bordo'} da ≈ ${(av1 / 1000).toFixed(1)} km/s: faltan ≈ ${((w.dep + w.cap - av1) / 1000).toFixed(1)} km/s.${boilNote(sim, w.t1)}${miss} No la intento.`);
          return;
        } else {
        o.depPlan = w;
        if (o.lower && low) sim.say('asistente', `Piloto IA: desde esta órbita alta (${fmtKm(r - (kb.tracks.get(ref.id)?.radius?.v ?? 0))}) conviene bajar primero el periastro a ${fmtKm(o.lower.rp - (kb.tracks.get(ref.id)?.radius?.v ?? 0))} (≈ ${lowerCost(low, ref.mu, w.vInf1).toFixed(0)} m/s, girando de paso el plano de la órbita) y encender la salida en él, donde rinde más (el encendido de salida de abajo incluye esa bajada).`);
        sim.say('asistente', `Piloto IA: ventana hacia ${nextName}: salida en ${fmtDuration(w.t1 - sim.t)}, vuelo de ${fmtDuration(w.t2 - w.t1)}. Encendido de ≈ ${w.dep.toFixed(0)} m/s desde la órbita de ${ref.name} (sale de su esfera a ${(len(w.vInf1) / 1000).toFixed(2)} km/s), llegada a ${(w.vInf2 / 1000).toFixed(2)} km/s y captura de ≈ ${w.cap.toFixed(0)} m/s.`);
        }
      }
      if (!suppliesOk(sim, o, goalName)) return;
      const dp = o.depPlan;
      if (!dp) return;
      const Tp = Number.isFinite(sum.T) ? sum.T : 6 * 3600;
      // salida desde una órbita alta: el encendido que baja el periastro se elige en el punto de la órbita que deja el
      // periastro ν∞ antes de la asíntota de salida (el periastro queda del lado opuesto al encendido), cerca de la ventana
      if (o.lower && !o.lower.done) {
        const rpL = o.lower.rp, halfT = Math.PI * Math.sqrt(((rpL + r) / 2) ** 3 / ref.mu);
        // el encendido gira además el plano (allá arriba la nave va lenta y cuesta poco) para que la asíntota de salida quede
        // en la órbita nueva: el periastro (opuesto al encendido) tiene que estar a ν∞ de ella; la salida en el periastro
        // queda en el plano y prógrada, sin perder Δv en girarlo con el encendido grande
        const vi = len(dp.vInf1), sh = norm(dp.vInf1), nuInf = Math.acos(-1 / (1 + (rpL * vi * vi) / ref.mu));
        // estado de la nave a una hora futura: acoplada, el del depósito; libre, la caída con el modelo
        const stateAt = (tt: number) => {
          if (s.docked) { const a = kb.predict(s.docked, tt), q = kb.predict(ref.id, tt); return a && q ? { r: sub(a.r, q.r), v: sub(a.v, q.v) } : null; }
          return tt <= sim.t ? rel : propagateRel(kb, sid, ref.id, rel, sim.t, tt);
        };
        if (!o.depLeave) {
          // horas candidatas alrededor de la que daría el arco kepleriano; la caída real (con la luna) decide
          const tLs: number[] = [];
          for (let k = -6; k <= 18; k++) { const tt = dp.t1 - halfT - (k / 18) * 1.5 * Tp; if (tt > sim.t + 900) tLs.push(tt); }
          const des = designFall(kb, sid, ref.id, ref.mu, stateAt, tLs, rpL, sh, nuInf);
          if (des) {
            o.depLeave = des.tL; o.depPlan = { ...dp, t1: des.tPeri }; o.lower.target = scale(des.pDir, des.rp);
          } else { o.depLeave = Math.max(sim.t + 900, dp.t1 - halfT); o.depPlan = { ...dp, t1: o.depLeave + halfT }; }
        }
        const tl = o.depLeave;
        if (tl - sim.t > 600) {
          ap.point = coastPoint(sim);
          wait(Math.max(30, Math.min(6 * 3600, (tl - sim.t - 300) / 4)));
          o.etaT = tl; o.etaWhat = `bajada del periastro de ${ref.name} (salida hacia ${nextName})`;
          if (tl - 300 - sim.t > 6 * 3600) o.waitUntil = tl - 300;
          ai.note = `En órbita alta de ${ref.name}, esperando para bajar el periastro (salida hacia ${nextName}): en ${fmtDuration(tl - sim.t)}.`;
          return;
        }
        // el encendido, con la caída real simulada desde acá (el periastro a rpL, a ν∞ antes de la asíntota)
        const rh = norm(rel.r), nNew0 = cross(scale(rh, -1), sh), nNew = len(nNew0) > 0.05 ? norm(nNew0) : norm(cross(rel.r, rel.v));
        let dvL = sub(scale(norm(cross(nNew, rh)), Math.sqrt((2 * ref.mu * rpL) / (r * (r + rpL)))), rel.v);
        const tB = sim.t + 120, des = designFall(kb, sid, ref.id, ref.mu, tt => tt === tB ? propagateRel(kb, sid, ref.id, rel, sim.t, tB) : null, [tB], rpL, sh, nuInf);
        if (des) { dvL = des.dv; o.depPlan = { ...o.depPlan!, t1: des.tPeri }; o.lower.target = scale(des.pDir, des.rp); }
        (o.lower as { n?: Vec3 }).n = nNew;
        o.lower.done = true; o.guide = null;
        ap.burn = { active: true, dvRemaining: dvL, tStart: sim.t + 120, label: `bajada del periastro de ${ref.name}` };
        o.etaT = o.depPlan!.t1; o.etaWhat = `salida de ${ref.name} hacia ${nextName}`;
        sim.say('asistente', `Piloto IA: bajo el periastro de ${ref.name} a ${fmtKm(rpL - (kb.tracks.get(ref.id)?.radius?.v ?? 0))} con ${len(dvL).toFixed(0)} m/s; la salida hacia ${nextName} se enciende en él dentro de ${fmtDuration(o.depPlan!.t1 - sim.t)}.`);
        return;
      }
      // salida desde una órbita alta: a mitad de la caída, una corrección (disparo numérico) hacia el mismo periastro
      if (o.lower?.done && o.lower.target && !o.lower.tcm && o.depLeave && dp.t1 - sim.t < 0.5 * (dp.t1 - o.depLeave) && dp.t1 - sim.t > 6 * 3600) {
        o.lower.tcm = true;
        const tB = sim.t + 300, shipB = propagateRel(kb, sid, ref.id, rel, sim.t, tB), tg = o.lower.target;
        const shot = shootPeri(kb, sid, ref.id, ref.mu, shipB, tB, dp.t1, tg, (o.lower as { n?: Vec3 }).n);
        const dvC = shot ? sub(shot.v1, shipB.v) : null;
        if (shot) o.depPlan = { ...dp, t1: shot.tArr };
        if (dvC && len(dvC) > 0.5 && len(dvC) < 500) {
          ap.burn = { active: true, dvRemaining: dvC, tStart: tB, label: `corrección de la caída al periastro de ${ref.name}` }; o.guide = null;
          sim.say('asistente', `Piloto IA: corrección de la caída al periastro de ${ref.name}: ${len(dvC).toFixed(1)} m/s.`);
          return;
        }
      }
      // órbita muy elíptica (recién llegada de la luna): el perigeo, donde se va a encender, se mueve miles de km con la
      // atracción de la luna que se aleja; mientras falta, se corrige con un encendido tangencial chico (cerca del apogeo
      // cuesta poco), como las correcciones de una misión real antes de una maniobra en el perigeo
      const Rb = kb.tracks.get(ref.id)?.radius?.v ?? 0, rpWant = lowPerigee(sim, ref.id);
      if (!o.lower && sum.bound && sum.e > 0.5 && dp.t1 - sim.t > 1.5 * 86400 && (sum.rp < 1.05 * Rb + 150e3 || Math.abs(sum.rp - rpWant) > 0.25 * rpWant)) {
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
        ap.point = coastPoint(sim);
        wait(Math.max(60, Math.min(6 * 3600, dp.t1 - sim.t - Math.min(Tp + 1800, 1.5 * 86400))));
        o.etaT = dp.t1; o.etaWhat = `ventana de salida hacia ${nextName}`;
        o.waitUntil = dp.t1 - Math.min(Tp + 1800, 1.5 * 86400);
        ai.note = `En órbita de ${ref.name}, esperando la ventana hacia ${nextName}: encendido en ${fmtDuration(dp.t1 - sim.t)}.`;
        return;
      }
      // cerca de la ventana: el exceso exacto con el modelo de ahora y el punto de la órbita donde encender
      const relAt = (id: string, tt: number) => { const a = kb.predict(id, tt), b = kb.predict(par, tt); return a && b ? { r: sub(a.r, b.r), v: sub(a.v, b.v) } : null; };
      const pt = kb.tracks.get(par)!, muPar = 6.674e-11 * (pt.kind === 'star' ? kb.starMass.get(sid)?.v ?? 0 : pt.mass?.v ?? 0);
      const a1 = relAt(ref.id, dp.t1), b2 = relAt(next, dp.t2);
      const sol = a1 && b2 ? lambert(a1.r, b2.r, dp.t2 - dp.t1, muPar, cross(a1.r, a1.v)) : null;
      const fbDep = o.flyby && !o.flyby.done && dp.to === o.flyby.via ? o.flyby : null;
      // con asistencia, el arco de salida va al punto de la maniobra en el espacio profundo (o al cuerpo del sobrevuelo):
      // si la hora de salida se corrió (el perigeo se alinea con la luna), el exceso se recalcula para llegar igual
      let vInf = sol && a1 ? sub(sol.v1, a1.v) : dp.vInf1;
      if (fbDep && a1) {
        const fF = kb.predict(fbDep.via, fbDep.tF), fP = kb.predict(par, fbDep.tF);
        const tgt = fbDep.dsm >= 5 ? { r: fbDep.rD, t: fbDep.tD } : fF && fP ? { r: sub(fF.r, fP.r), t: fbDep.tF } : null;
        const ls = tgt && tgt.t > dp.t1 + 3600 ? lambert(a1.r, tgt.r, tgt.t - dp.t1, muPar, cross(a1.r, add(a1.v, fbDep.vInf1))) : null;
        vInf = ls ? sub(ls.v1, a1.v) : fbDep.vInf1;
      }
      const Rref = kb.tracks.get(ref.id)?.radius?.v ?? 0, tFrom = Math.max(sim.t + 300, dp.t1 - Tp / 2);
      let hb = bestHyperBurn(rel, ref.mu, Rref, sim.t, tFrom, Tp, () => vInf);
      // la órbita real (con la marea de la luna, el error del encendido anterior) no es exactamente la supuesta: se prueba
      // la llegada antes o después (otra asíntota) y se elige la que menos cuesta con la captura, sin pasar los suministros
      if (!fbDep && a1 && hb) {
        const capF = captureCostFn(sim, o, next, goal), tof0 = dp.t2 - dp.t1, maxTof = (s.supplies - 25) * 86400 - Math.max(0, dp.t1 - sim.t);
        const capOf = (t2: number, v2: Vec3) => { const b = relAt(next, t2); return b ? capF(len(sub(b.v, v2))) : Infinity; };
        let bestC = len(hb.dv) + (sol && b2 ? capOf(dp.t2, sol.v2) : 0), bestT2 = dp.t2;
        for (let k = -12; k <= 12; k++) {
          const t2 = dp.t2 + (k / 12) * 0.15 * tof0, b = relAt(next, t2);
          if (!k || !b || t2 - dp.t1 > maxTof || t2 - dp.t1 < 0.3 * tof0) continue;
          const l = lambert(a1.r, b.r, t2 - dp.t1, muPar, cross(a1.r, a1.v));
          if (!l) continue;
          const vK = sub(l.v1, a1.v), h2 = bestHyperBurn(rel, ref.mu, Rref, sim.t, tFrom, Tp, () => vK);
          if (!h2) continue;
          const c = len(h2.dv) + capOf(t2, l.v2);
          if (c < bestC - 20) { bestC = c; bestT2 = t2; hb = h2; vInf = vK; }
        }
        if (bestT2 !== dp.t2) o.depPlan = { ...dp, t2: bestT2 };
      }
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
        if (!o.depPlan || o.depPlan.from !== par || (o.depPlan.to !== nextG && o.depPlan.to !== o.flyby?.via) || (o.depPlan.t1 < sim.t + halfT && !o.depLeave)) {
          o.flyby = null;
          // órbita supuesta tras salir de la luna: apogeo a su distancia y perigeo bajo, en su plano
          const park = { r: scale(norm(RM), -rpLow), v: scale(tH, -vpLow) };
          let { rT: rTg, rA: rAg } = stageOrbit(sim, o, nextG, goal);
          let w = transferWindow(sim, par, nextG, park, rTg, rAg);
          const vApo = Math.sqrt(muP * (2 * rpLow) / (rM * (rpLow + rM)));
          const esc = Math.sqrt(Math.max(0, (len(VM) - vApo) ** 2 + (2 * ref.mu) / r)) - len(rel.v);
          if (w && o.aero && nextG === goal && (esc + w.dep + w.cap + o.aero.dvAfter > dvAvailableAt(sim, w.t1) || !windowFuel(sim, w, esc + o.aero.dvAfter).ok)) {
            dropAero(sim, o, `con el aerofrenado el viaje a ${nextName} pide ≈ ${((esc + w.dep + w.cap + o.aero.dvAfter) / 1000).toFixed(1)} km/s`);
            ({ rT: rTg, rA: rAg } = stageOrbit(sim, o, nextG, goal));
            w = transferWindow(sim, par, nextG, park, rTg, rAg);
          }
          let aeroAfter = o.aero && nextG === goal ? o.aero.dvAfter : 0;
          let fpM = w ? windowFuel(sim, w, esc + aeroAfter) : null;
          let directOk = !!w && !!fpM && fpM.ok && esc + w.dep + w.cap + aeroAfter <= dvAvailableAt(sim, w.t1);
          // no alcanza: la captura más barata que deja al objetivo en órbita (elíptica, con el periastro bajo)
          if (!directOk && nextG === goal && !o.lowCap && kb.tracks.get(nextG)?.kind !== 'station') {
            const rpL = lowPerigee(sim, nextG), soiN = modelSoi(kb, kb.tracks.get(nextG)!, sim.t);
            const rAL = Math.max(rpL, Math.min(0.3 * soiN, 25 * orbitRadiusFor(sim, nextG)));
            if (rpL < rTg || rAL > rAg) {
              o.ellip = true; o.lowCap = true; o.aero = null; aeroAfter = 0;
              rTg = Math.min(rpL, rTg); rAg = rAL;
              w = transferWindow(sim, par, nextG, park, rTg, rAg);
              fpM = w ? windowFuel(sim, w, esc) : null;
              directOk = !!w && !!fpM && fpM.ok && esc + w.dep + w.cap <= dvAvailableAt(sim, w.t1);
              if (directOk) sim.say('asistente', `Piloto IA: la captura en ${nextName} va a ser elíptica y con el periastro bajo, donde el frenado rinde más.`);
            }
          }
          const fbM = !directOk && sim.settings.aiFlyby !== false ? flybyWindow(sim, par, nextG, park, rTg, rAg, esc + aeroAfter) : null;
          const fbOk = !!fbM && fbM.fuelOk && esc + flybyTotal(fbM) + aeroAfter <= dvAvailableAt(sim, fbM.t1);
          if (fbOk) startFlyby(sim, o, fbM!, nextG, esc + aeroAfter, `ir a ${nextName} desde ${ref.name} por el perigeo de ${parName} pide ≈ ${w ? ((esc + w.dep + w.cap + aeroAfter) / 1000).toFixed(1) : '?'} km/s y no alcanza`);
          else if (w && fpM && !fpM.ok && esc + w.dep + w.cap + aeroAfter <= dvAvailableAt(sim, w.t1)) {
            ai.active = false; ai.orbit = null; ap.burn = null; sim.maneuvers = [];
            sim.say('aviso', `Piloto IA: ir a ${nextName} desde ${ref.name} alcanzaría en Δv (≈ ${((esc + w.dep + w.cap) / 1000).toFixed(1)} km/s), pero en el crucero de ${fmtDuration(w.t2 - w.t1)} hierven ≈ ${(fpM.boilCruise / 1000).toFixed(1)} t de LH₂ (la luz del Sol crece al acercarse y el criocooler no da abasto): al llegar quedarían ${(Math.max(0, fpM.lh2Arrive) / 1000).toFixed(1)} t y la captura pide ${(fpM.capProp / 1000).toFixed(1)} t.${flybyMiss(sim, fbM, esc + aeroAfter)} No lo intento.`);
            return;
          }
          if (!fbOk && (!w || esc + w.dep + w.cap + aeroAfter > dvAvailableAt(sim, w.t1))) {
            ai.active = false; ai.orbit = null; ap.burn = null; sim.maneuvers = [];
            sim.say('aviso', w ? `Piloto IA: ir a ${nextName} desde ${ref.name} pide ≈ ${((esc + w.dep + w.cap) / 1000).toFixed(1)} km/s (salir de ${ref.name} hacia un perigeo bajo ${(esc / 1000).toFixed(2)}, salida hacia ${nextName} en ese perigeo ${(w.dep / 1000).toFixed(2)}, captura ${(w.cap / 1000).toFixed(2)}) y el LH₂ da ≈ ${(dvAvailableAt(sim, w.t1) / 1000).toFixed(1)} km/s para entonces.${boilNote(sim, w.t1)}${flybyMiss(sim, fbM, esc + aeroAfter)} No lo intento.` : `Piloto IA: no encuentro una ventana hacia ${nextName}.`);
            return;
          }
          if (!fbOk && w) {
          o.depPlan = w;
          sim.say('asistente', `Piloto IA: ruta a ${nextName} por el perigeo de ${parName}: salgo de ${ref.name} (≈ ${esc.toFixed(0)} m/s) para pasar a ${fmtKm(rpLow - Rp)} de ${parName} en ${fmtDuration(w.t1 - sim.t)} y ahí enciendo ≈ ${w.dep.toFixed(0)} m/s hacia ${nextName} (vuelo de ${fmtDuration(w.t2 - w.t1)}, llegada a ${(w.vInf2 / 1000).toFixed(2)} km/s, captura de ≈ ${w.cap.toFixed(0)} m/s). Total ≈ ${((esc + w.dep + w.cap) / 1000).toFixed(1)} km/s de ${(dvAvailable(sim) / 1000).toFixed(1)}.`);
          }
        }
        // la línea de ápsides queda fijada por dónde está la luna al salir (perigeo del lado opuesto); para que el encendido
        // en el perigeo deje la asíntota planificada, el perigeo tiene que estar ν∞ antes de ella (proyectada al plano de la
        // órbita de la luna). La luna da la vuelta en un mes: se elige el día, cerca de la ventana, en que se alinean.
        if (!suppliesOk(sim, o, goalName)) return;
        const dp = o.depPlan;
        if (!dp) return;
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
          ap.point = coastPoint(sim);
          wait(Math.max(60, Math.min(6 * 3600, leave - sim.t - Math.max(6 * 3600, sum.T))));
          o.etaT = leave; o.etaWhat = `salida de ${ref.name} hacia el perigeo de ${parName}`;
          o.waitUntil = leave - Math.max(6 * 3600, sum.T);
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
  const fbA = o.flyby && !o.flyby.done ? o.flyby : null, viaPar = fbA ? kb.tracks.get(fbA.via)?.parent : undefined;
  if (fbA && ref.id === viaPar && sim.t > fbA.tF + 3600) {
    // pasado el sobrevuelo (o perdido): el segundo tramo, con sus correcciones desde ya
    fbA.done = true;
    o.depPlan = { from: fbA.via, to: fbA.next, t1: sim.t, t2: fbA.t2, vInf1: fbA.vInfOut, vInf2: fbA.vInf2, dep: 0, cap: fbA.cap };
    o.stage = null; o.tcm = 0;
    sim.say('asistente', `Piloto IA: asistencia de ${kb.tracks.get(fbA.via)?.name ?? fbA.via} hecha; sigo hacia ${kb.tracks.get(fbA.next)?.name ?? fbA.next}: llegada en ${fmtDuration(Math.max(0, fbA.t2 - sim.t))}.`);
  }
  const fbStage = o.flyby && !o.flyby.done && ref.id === viaPar ? o.flyby : null;
  const stage = fbStage ? fbStage.via : ref.id === goal ? goal : chain[chain.indexOf(ref.id) - 1];
  if (o.stage !== stage) {
    o.stage = stage; o.tArrive = 0; o.tcm = 0; o.fixes = 0; o.approachObs = false; o.optNav = false;
    // etapa intermedia (el planeta de una luna): órbita a ≈ 0,8 de la distancia de la luna, para el encuentro después;
    // en un gigante gaseoso la captura es elíptica (periastro bajo, apoastro lejano), como las misiones reales:
    // circularizar alrededor de un gigante cuesta ~10 km/s; la elíptica, una fracción
    ({ rT: o.rT, rA: o.rA } = fbStage ? { rT: fbStage.rpF, rA: fbStage.rpF } : stageOrbit(sim, o, stage, goal));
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
    // aerofrenando (y al terminar), el corredor tiene pocos km de alto: cada decisión parte de la órbita RELATIVA medida
    // (altimetría y Doppler); el rastreador estelar da la posición absoluta a cientos de km
    const aeroNav = stage === goal && !!o.aero && (!!o.aero.t0 || orbitSummary({ r: sub(est.r, ref.p), v: sub(est.v, ref.v) }, ref.mu).bound) && sim.relFix(stage);
    if (aeroNav && !sim.flags[`relnav:${stage}`]) { sim.flags[`relnav:${stage}`] = true; sim.say('info', `Navegación relativa a ${stName} (altimetría radar y Doppler): órbita medida a ±150 m.`); }
    // aproximación final a un cuerpo del Sistema Solar (a menos de 50 radios): navegación óptica (el limbo contra las
    // estrellas) y Doppler, como las sondas reales. Con el rastreador estelar solo, a la distancia de Neptuno el periastro
    // previsto salta miles de km entre mediciones y las correcciones se agotan persiguiendo ruido
    const optNav = !aeroNav && kb.tracks.get(stage)?.provenance === SOL_EPHEMERIS && sim.relFix(stage);
    if (optNav && !o.optNav) {
      o.optNav = true;
      // con la llegada medida en serio, vuelve a haber correcciones disponibles y no hace falta medir antes de la primera
      o.fixes = Math.min(o.fixes, 3); o.burnSinceObs = false;
      sim.say('info', `Navegación óptica relativa a ${stName} (limbo contra las estrellas y Doppler): llegada medida a ±150 m.`);
    }
    const estS = aeroNav || optNav ? sim.shipEst() : est;
    const rel = { r: sub(estS.r, ref.p), v: sub(estS.v, ref.v) }, r = len(rel.r), sum = orbitSummary(rel, ref.mu);
    const rA = o.rA ?? o.rT;
    if (burn && burn.label.startsWith('circularización') && sim.t >= burn.tStart) {
      // frenado de captura guiado: con 60 kN contra ~70 t dura decenas de minutos y barre un buen arco del periastro;
      // un vector fijo frenaría cada vez más de costado. Se frena contra la velocidad del momento hasta la energía de la
      // órbita buscada (semieje (rT + rA)/2) y ahí se corta; lo que quede de excentricidad lo corrigen los ápsides.
      const vNew2 = 2 * (-ref.mu / (o.rT + rA) + ref.mu / r), v = len(rel.v);
      const dvLeft = vNew2 > 0 ? v - Math.sqrt(vNew2) : 0;
      // corte también si, frenando después del periastro, el periastro bajaría a la atmósfera o a la superficie
      // (un piso fijo, 150 km sobre la superficie o 50 km sobre el techo de la atmósfera: atado al periastro buscado, con
      // una captura de periastro bajo cortaba cada frenado a la mitad y lo rearmaba en bucle)
      const atmS = bodyAtmo(sim, stage), floorR = stR + Math.max(150e3, atmS ? atmoTop(atmS) + 50e3 : 0);
      const low = dot(rel.r, rel.v) > 0 && sum.rp < Math.min(stR * 1.1, floorR);
      burn.dvRemaining = dvLeft > 0.2 && !low ? scale(norm(rel.v), -dvLeft) : v3();
      if (dvLeft <= 0.2 || low) { burn.active = false; ap.point = 'hold'; ap.holdQ = null; }
    }
    if (burn?.active) { const cap = burn.label.startsWith('circularización'); phase(sim, cap ? 'captura' : 'llegada'); ai.note = burnNote(cap ? `frenado de captura en ${stName}` : `ajuste del periastro en ${stName}`); return; }
    const soiSt = modelSoi(kb, kb.tracks.get(stage)!, sim.t);
    // ── aerofrenado: con la órbita ya cerrada, pasadas por la alta atmósfera hasta la órbita final ──
    if (stage === goal && o.aero && o.aero.phase !== 'done' && sum.bound && sum.ra < 0.9 * soiSt) {
      const A = o.aero, atm = bodyAtmo(sim, stage), mu = ref.mu, AE = SHIP.aero;
      if (!atm) { o.aero = null; return; }
      phase(sim, 'aerofrenado');
      A.t0 ??= sim.t;
      const T = sum.T, tApo = timeToTrueAnomaly(rel, mu, Math.PI), tPer = timeToTrueAnomaly(rel, mu, 0);
      const atApo = tApo < Math.max(400, 0.005 * T) || tApo > T - Math.max(900, 0.005 * T);
      const q = periHeat(atm, stR, mu, sum.rp, sum.ra);
      // pasadas hechas: las previstas al empezar menos las que faltan (con el salto de tiempo no se ven una por una)
      const cNow = campaign(atm, stR, mu, A.phase === 'passes' ? sum.rp : corridorRp(atm, stR, mu, sum.ra), sum.ra, A.rFinal, shipBeta(shipMass(s)));
      if (A.phase === 'passes') { A.n0 ??= cNow.passes; A.n = Math.max(A.n ?? 0, A.n0 - cNow.passes); }
      const rh = norm(rel.r), vr = dot(rel.v, rh), th = norm(cross(norm(cross(rel.r, rel.v)), rh));
      /** Encendido tangencial acá (en el apoastro) que deja el periastro en rpW. */
      const rpBurn = (rpW: number): Vec3 => {
        let lo = 0, hi = 2 * len(rel.v) + 100;
        for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if (orbitSummary({ r: rel.r, v: add(scale(rh, vr), scale(th, m)) }, mu).rp < rpW) lo = m; else hi = m; }
        return sub(add(scale(rh, vr), scale(th, (lo + hi) / 2)), rel.v);
      };
      const toApo = (why: string) => {
        o.etaT = sim.t + tApo; o.etaWhat = `apoastro de ${stName}: ${why}`;
        wait(Math.max(1, Math.min(1800, (tApo - 60) / 10)));
        ai.note = `Aerofrenado en ${stName}: hacia el apoastro (${fmtKm(sum.ra - stR)}) en ${fmtDuration(tApo)} para ${why}.`;
      };
      // fin: el apoastro ya llegó a la órbita final → en el apoastro, el periastro sube hasta ahí (órbita circular)
      if (sum.ra <= A.rFinal * 1.02) {
        if (!atApo) { ap.point = coastPoint(sim); toApo('subir el periastro fuera de la atmósfera'); return; }
        const rN = r, dv = sub(scale(th, Math.sqrt(mu / rN)), rel.v);
        A.phase = 'done'; o.rT = rN; o.rA = rN; o.accepted = false; o.fixes = 0; o.burnSinceObs = true;
        ap.burn = { active: true, dvRemaining: dv, tStart: sim.t + 60, label: `aerofrenado: elevación del periastro en ${stName}` }; o.guide = null;
        sim.say('asistente', `Piloto IA: fin del aerofrenado en ${stName} tras ${A.n ?? 0} pasadas en ${fmtDuration(sim.t - A.t0)}: subo el periastro fuera de la atmósfera con ${len(dv).toFixed(0)} m/s (órbita circular de ${fmtKm(rN - stR)}).`);
        return;
      }
      const rpW = corridorRp(atm, stR, mu, sum.ra);
      const danger = q > 1.8 * AE.qTarget, weak = q < 0.55 * AE.qTarget;
      // peligro con la pasada encima: se sube el periastro ya, donde esté la nave
      if (danger && q > AE.qWarn && !atApo && tPer > 300 && tPer < tApo) {
        const dv = rpBurn(rpW);
        ap.burn = { active: true, dvRemaining: dv, tStart: sim.t + 30, label: `aerofrenado: subir el periastro en ${stName}` }; o.guide = null;
        sim.say('asistente', `Piloto IA: la próxima pasada por ${stName} calentaría ${(q / 1e4).toFixed(2)} W/cm²: subo el periastro a ${fmtKm(rpW - stR)} ya, con ${len(dv).toFixed(1)} m/s.`);
        return;
      }
      if (A.phase === 'cap' || A.phase === 'walkin' || danger || weak) {
        if (A.phase === 'cap') { A.phase = 'walkin'; sim.say('asistente', `Piloto IA: capturado en ${stName}. En el apoastro bajo el periastro a la alta atmósfera (${fmtKm(rpW - stR)}) para empezar el aerofrenado.`); }
        if (!atApo) { ap.point = coastPoint(sim); toApo(A.phase === 'walkin' ? `bajar el periastro a ${fmtKm(rpW - stR)}` : `ajustar el periastro (${(q / 1e4).toFixed(2)} W/cm²)`); return; }
        const dv = rpBurn(rpW);
        A.phase = 'passes';
        if (len(dv) > 0.05) {
          ap.burn = { active: true, dvRemaining: dv, tStart: sim.t + 60, label: `aerofrenado: periastro a ${fmtKm(rpW - stR)} en ${stName}` }; o.guide = null;
          sim.say('asistente', `Piloto IA: aerofrenado en ${stName}: periastro a ${fmtKm(rpW - stR)} de altitud (≈ ${(AE.qTarget / 1e4).toFixed(2)} W/cm² por pasada) con ${len(dv).toFixed(1)} m/s.`);
          return;
        }
      }
      // pasadas: nada que hacer hasta la próxima maniobra en el apoastro (el salto de tiempo llega hasta un par de vueltas antes)
      const c = cNow;
      ap.point = coastPoint(sim);
      o.etaT = sim.t + c.time; o.etaWhat = `fin del aerofrenado en ${stName}`;
      // salto: hasta la próxima maniobra en el apoastro o hasta poco antes del final (las últimas pasadas, enteras)
      const raSkip = aeroSkipRa(A.rFinal, stR);
      if (sum.ra > raSkip) {
        const cs = campaign(atm, stR, mu, sum.rp, sum.ra, raSkip, shipBeta(shipMass(s)));
        const tS = Math.min(cs.tSeg, cs.time) - T;
        if (tS > 6 * 3600) { o.waitUntil = sim.t + tS; o.waitWhat = cs.segs && cs.tSeg < cs.time ? `la próxima maniobra del aerofrenado en ${stName}` : `las últimas pasadas del aerofrenado en ${stName}`; }
      }
      wait(Math.max(5, Math.min(1800, T / 8)));
      ai.note = `Aerofrenado en ${stName}: ${A.n ?? 0} pasadas · apoastro ${fmtKm(sum.ra - stR)} (meta ${fmtKm(A.rFinal - stR)}) · periastro ${fmtKm(sum.rp - stR)}, ${(q / 1e4).toFixed(2)} W/cm². Quedan ≈ ${c.passes} pasadas, ${fmtDuration(c.time)}.`;
      return;
    }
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
        ai.active = false; ai.note = ''; ap.holdQ = null; ai.orbit = null;
        const nx = o.then && kb.tracks.has(o.then) ? o.then : null;
        const br = boilRateHere(sim) * 86400;
        const brSide = tankBoilRate(s, computeEnvironment(sim.u, sid, est.r, est.v, sim.t).irradiance, 1, s.cryo) * 86400;
        const keepShade = coastPoint(sim) === 'sombra' && brSide >= 1 && !nx;
        ap.point = keepShade ? 'sombra' : 'hold';
        sim.say('asistente', `Piloto IA: en órbita de ${goalName}: periastro ${fmtKm(sum.rp - stR)}, apoastro ${fmtKm(sum.ra - stR)} de altitud, período ${fmtDuration(sum.T)}. ${nx ? `Sigo hacia ${kb.tracks.get(nx)!.name}.` : 'Mando devuelto al piloto.'}${br >= 1 ? ` Ojo: acá el LH₂ hierve a ≈ ${Math.round(br)} kg/día (quedan ${(lh2Total(s) / 1000).toFixed(1)} t, ≈ ${fmtDuration((lh2Total(s) / br) * 86400)}).` : ''}${keepShade ? ` Dejo la nave con la popa al Sol (sombra del tanque): de costado, el LH₂ herviría a ≈ ${Math.round(brSide)} kg/día.` : ''}`);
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
          phase(sim, 'llegada'); ap.point = coastPoint(sim);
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
    ap.point = tp < tBurn / 2 + 900 ? 'custom' : coastPoint(sim);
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
    // sobrevuelo: del lado que gira la velocidad hacia el destino, al parámetro de impacto del periastro planificado
    if (fbStage) return scale(flybyAimDir(vInf, fbStage.vInfOut), impactParam(fbStage.rpF, Math.max(50, len(vInf)), muSt));
    const pp = kb.predict(stage, sim.t), pr = kb.predict(ref.id, sim.t);
    const nrm = pp && pr ? norm(cross(sub(pp.r, pr.r), sub(pp.v, pr.v))) : v3(0, 0, 1);
    const b = impactParam(o.rT, Math.max(50, len(vInf)), muSt);
    return scale(norm(cross(vInf, nrm)), b);   // prógrada: el momento angular de la hipérbola sigue al del planeta
  };
  // primer tramo de una asistencia con maniobra en el espacio profundo: una corrección temprana hacia el punto de la
  // maniobra, y en él, el arco hasta el cuerpo del sobrevuelo con el apuntado que gira la velocidad hacia el destino
  if (fbStage && !fbStage.dsmDone) {
    if (fbStage.dsm < 5) fbStage.dsmDone = true;
    else {
      phase(sim, 'transferencia');
      if (sim.t < fbStage.tD - 1800) {
        const tTcm = fbStage.t1 + 0.05 * (fbStage.tD - fbStage.t1);
        if (!fbStage.tcmD && sim.t >= tTcm && fbStage.tD - sim.t > 2 * 86400) {
          fbStage.tcmD = true;
          const sh = sim.shipStateAt(ref.id, sim.t + 300);
          const lam = sh ? lambert(sh.r, fbStage.rD, fbStage.tD - sim.t - 300, ref.mu, cross(sh.r, sh.v)) : null;
          if (sh && lam && len(sub(lam.v1, sh.v)) > 0.3) {
            const dv = sub(lam.v1, sh.v);
            sim.maneuvers = []; sim.armBurn(sim.addManeuver(sim.t + 300, inertialToOrbital(dv, sh.r, sh.v), ref.id)); o.guide = null;
            sim.say('asistente', `Piloto IA: corrección de la salida hacia el punto de la maniobra en el espacio profundo: ${len(dv).toFixed(1)} m/s.`);
          }
          return;
        }
        const until = fbStage.tcmD ? fbStage.tD - 3600 : tTcm;
        ap.point = coastPoint(sim);
        o.cruiseUntil = until; o.cruiseWhat = fbStage.tcmD ? 'una hora antes de la maniobra en el espacio profundo' : 'la corrección de la salida';
        o.etaT = fbStage.tD; o.etaWhat = 'maniobra en el espacio profundo';
        wait(Math.max(5, Math.min(1800, (until - sim.t) / 300)));
        ai.note = `Crucero hacia la maniobra en el espacio profundo (≈ ${fbStage.dsm.toFixed(0)} m/s) en ${fmtDuration(Math.max(0, fbStage.tD - sim.t))}; después, hacia ${stName} para la asistencia.`;
        return;
      }
      fbStage.dsmDone = true;
      {
        const shD = sim.shipStateAt(ref.id, sim.t + 300);
        const rp = shD ? replanFlyby(sim, fbStage, shD, sim.t + 300, captureCostFn(sim, o, fbStage.next, goal)) : null;
        if (rp) applyReplan(o, fbStage, rp);
      }
      const aimD = aimFor(fbStage.vInfIn);
      const pi = planIntercept(kb, sid, stage, est.r, est.v, sim.t, sim.t + 300, fbStage.tF, aimD);
      const sh = pi.ok ? sim.shipStateAt(pi.refId, sim.t + 300) : null;
      if (pi.ok && sh) {
        sim.maneuvers = []; sim.armBurn(sim.addManeuver(sim.t + 300, inertialToOrbital(pi.dv1, sh.r, sh.v), pi.refId));
        o.guide = { kind: 'lambert', stage, tArrive: fbStage.tF, aim: aimD };
        sim.say('asistente', `Piloto IA: maniobra en el espacio profundo hacia ${stName}: ${len(pi.dv1).toFixed(0)} m/s (planificada: ${fbStage.dsm.toFixed(0)}).`);
      }
      o.tArrive = fbStage.tF; o.tof = fbStage.tF - sim.t; o.tcm = 0; o.etaT = fbStage.tF; o.etaWhat = `asistencia de ${stName}`;
      return;
    }
  }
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
    const dvNeed = len(pi.dv1) + (vPeri - vCap) + (o.aero && stage === goal ? o.aero.dvAfter : 0), dvAvail = dvAvailable(sim);
    if (dvNeed > dvAvail && o.aero && stage === goal) {
      dropAero(sim, o, `con el aerofrenado la órbita de ${stName} pide ≈ ${(dvNeed / 1000).toFixed(1)} km/s`);
      ({ rT: o.rT, rA: o.rA } = stageOrbit(sim, o, stage, goal)); o.tArrive = 0; sim.maneuvers = []; ap.burn = null;
      return;
    }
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
  // (los cruceros de años, como a Neptuno, suman dos correcciones al final: a meses y a semanas de llegar, los planetas
  // gigantes ya desviaron el arco que se apuntó con la del 15 %)
  const tcmAt = o.tof > 2 * 365.25 * 86400 ? [0.95, 0.5, 0.15, 0.06, 0.012] : o.tof > 20 * 86400 ? [0.95, 0.5, 0.15] : [0.5, 0.15];
  if (o.tcm < tcmAt.length && tRem < tcmAt[o.tcm] * o.tof && tRem > 2 * 3600) {
    o.tcm++;
    if (fbStage && o.tcm === 1) {
      const shR = sim.shipStateAt(ref.id, sim.t + 300);
      const rp = shR ? replanFlyby(sim, fbStage, shR, sim.t + 300, captureCostFn(sim, o, fbStage.next, goal)) : null;
      if (rp) applyReplan(o, fbStage, rp);
    }
    if (o.flyby?.done && stage === o.flyby.next && o.tcm === 1) {
      // tras un sobrevuelo la velocidad de salida nunca es exactamente la planificada: la llegada se corre a la hora que
      // menos cuesta (corrección + captura) en vez de forzar la planificada
      const cap = captureCostFn(sim, o, stage, goal), span = 0.3 * (o.tArrive - sim.t);
      let bestT = o.tArrive, bestC = Infinity;
      for (let k = -10; k <= 10; k++) {
        const tA = o.tArrive + (k / 10) * span;
        if (tA < sim.t + 6 * 3600) continue;
        const q = planIntercept(kb, sid, stage, est.r, est.v, sim.t, sim.t + 300, tA);
        const c = q.ok ? len(q.dv1) + cap(len(q.dv2)) : Infinity;
        if (c < bestC) { bestC = c; bestT = tA; }
      }
      o.tArrive = bestT; o.etaT = bestT;
    }
    const pp = kb.predict(stage, o.tArrive), pr = kb.predict(ref.id, o.tArrive);
    const sh0 = { r: sub(est.r, ref.p), v: sub(est.v, ref.v) };
    const arr = propagate(sh0, ref.mu, o.tArrive - sim.t);
    const vInf = fbStage ? fbStage.vInfIn : pp && pr ? sub(arr.v, sub(pp.v, pr.v)) : v3();
    const pi = planIntercept(kb, sid, stage, est.r, est.v, sim.t, sim.t + 300, o.tArrive, aimFor(vInf));
    if (pi.ok && len(pi.dv1) > 0.3) {
      const sh = sim.shipStateAt(pi.refId, sim.t + 300);
      if (sh) { sim.maneuvers = []; sim.armBurn(sim.addManeuver(sim.t + 300, inertialToOrbital(pi.dv1, sh.r, sh.v), pi.refId)); o.guide = { kind: 'lambert', stage, tArrive: o.tArrive, aim: aimFor(vInf) }; sim.say('asistente', `Piloto IA: corrección de trayectoria hacia ${stName}: ${len(pi.dv1).toFixed(1)} m/s.`); }
    }
    return;
  }
  ap.point = coastPoint(sim);
  wait(Math.max(5, Math.min(1800, tRem / 300)));
  o.etaT = o.tArrive; o.etaWhat = `llegada a ${stName}`;
  // salto de tiempo en el crucero: hasta la próxima corrección o, después de la última, hasta 3 días antes de la llegada
  // (el salto se detiene además antes de entrar en la esfera de cualquier cuerpo)
  if (o.tcm < tcmAt.length) { o.cruiseUntil = o.tArrive - tcmAt[o.tcm] * o.tof - 3600; o.cruiseWhat = `la corrección de trayectoria ${o.tcm + 1} de ${tcmAt.length} hacia ${stName}`; }
  else { o.cruiseUntil = o.tArrive - 3 * 86400; o.cruiseWhat = `3 días antes de la llegada a ${stName}`; }
  ai.note = `Crucero hacia ${stName}: llegada en ${fmtDuration(Math.max(0, tRem))}. Captura prevista a ${fmtKm(o.rT - stR)} de altitud.`;
}

// Estimación orientativa de un viaje al objetivo para la ficha de NAV: transferencia de Hohmann entre órbitas circulares
// y coplanares alrededor del ancestro común de la nave y del objetivo, con el escape del cuerpo de partida y la captura
// en el de llegada (cónicas empalmadas). Lee sólo el modelo de navegación. El piloto IA calcula la trayectoria real
// (ventana de lanzamiento, Lambert, correcciones); esto responde «¿cuánto cuesta y cuánto tarda, más o menos?».
import type { Vec3 } from '../core/vec3.ts';
import { v3, sub, len, cross, dot } from '../core/vec3.ts';
import { G } from '../core/units.ts';
import type { Simulation } from '../sim/simulation.ts';
import { modelReference, modelSoi } from './planner.ts';
import { aeroPlan, captureDv } from '../sim/aerobrake.ts';

export interface TripEstimate {
  /** Δv total, de partida y de llegada (m/s). */
  dv: number; dvDep: number; dvArr: number;
  /** Duración de la transferencia (s). */
  tof: number;
  /** Espera hasta la próxima ventana (s), o null si no hace falta esperar o no se puede estimar. */
  wait: number | null;
  /** Cuerpo alrededor del cual se hace la transferencia. */
  around: string;
  /** Aclaración (p. ej., una captura que la estimación no incluye). */
  note: string;
  /** Radios de partida y llegada alrededor del cuerpo de la transferencia, y si ese cuerpo es la estrella (para la
   *  ebullición del LH₂ en el crucero, que crece con la luz del Sol). */
  r1: number; r2: number; aroundStar: boolean;
  /** Con captura elíptica de periastro bajo (la más barata que deja en órbita, como hace el piloto IA si no alcanza). */
  dvEll?: number; dvArrEll?: number;
  /** Con aerofrenado (cuerpos con atmósfera): captura alargada y pasadas por la alta atmósfera hasta una órbita circular
   *  baja; la llegada incluye las maniobras después de la captura. */
  dvAero?: number; dvArrAero?: number; aeroTime?: number; aeroPasses?: number;
}

const TAU = 2 * Math.PI;

/** Órbita baja de referencia alrededor de un cuerpo: 10 % del radio o 200 km sobre la superficie (lo que sea mayor). */
export const lowOrbit = (R: number) => Math.max(R * 1.1, R + 200e3);

export function tripEstimate(sim: Simulation, id: string): TripEstimate | { here: string } | null {
  const kb = sim.kb, t = sim.t, sid = sim.ship.systemId;
  if (sid === 'transito') return null;
  const tr = kb.tracks.get(id);
  if (!tr || tr.systemId !== sid || tr.kind === 'star') return null;
  if (sim.ship.docked === id) return { here: 'Acoplada a él.' };
  const est = sim.shipEst();
  const ref = modelReference(kb, sid, est.r, t);
  if (ref.id === id) return { here: 'Ya estás dentro de su esfera de influencia.' };

  const parentOf = (x: string) => kb.tracks.get(x)?.parent ?? null;
  const chain = (x: string | null) => { const c: string[] = []; for (let i = 0; x && i < 8; i++) { c.push(x); x = parentOf(x); } return c; };
  const shipUp = ['ship', ...chain(ref.id)];          // la nave, su referencia, el padre de la referencia… la estrella
  const tgtUp = chain(id);                            // el objetivo, su padre… la estrella
  const C = shipUp.find(x => x !== 'ship' && tgtUp.includes(x));
  if (!C) return null;
  const A = shipUp[shipUp.indexOf(C) - 1];            // de qué se parte alrededor de C ('ship' = la nave misma)
  const B = C === id ? null : tgtUp[tgtUp.indexOf(C) - 1];   // a qué se llega alrededor de C (null: al propio C)

  const trC = kb.tracks.get(C);
  const muOf = (x: string) => { const k = kb.tracks.get(x); return k?.kind === 'star' ? G * (kb.starMass.get(sid)?.v ?? 0) : G * (k?.mass?.v ?? 0); };
  const posVel = (x: string): { r: Vec3; v: Vec3 } | null => {
    if (x === 'ship') return { r: est.r, v: est.v };
    if (kb.tracks.get(x)?.kind === 'star') return { r: v3(), v: v3() };
    const p = kb.predict(x, t); return p ? { r: p.r, v: p.v } : null;
  };
  const muC = muOf(C), pC = posVel(C);
  if (!(muC > 0) || !pC) return null;
  const pA = posVel(A), pB = B ? posVel(B) : null;
  if (!pA || (B && !pB)) return null;
  const rA = sub(pA.r, pC.r), vA = sub(pA.v, pC.v);
  const r1 = len(rA);
  const R_C = trC?.radius?.v ?? 0;
  const r2 = pB ? len(sub(pB.r, pC.r)) : lowOrbit(R_C);
  if (!(r1 > 0) || !(r2 > 0)) return null;

  // Hohmann alrededor de C
  const a = (r1 + r2) / 2;
  const vt1 = Math.sqrt(muC * (2 / r1 - 1 / a)), vt2 = Math.sqrt(muC * (2 / r2 - 1 / a));
  const vc1 = A === 'ship' ? len(vA) : Math.sqrt(muC / r1), vc2 = Math.sqrt(muC / r2);
  const dv1 = Math.abs(vt1 - vc1), dv2 = Math.abs(vc2 - vt2);
  const tof = Math.PI * Math.sqrt(a ** 3 / muC);

  // partida: escape del cuerpo A desde la posición y la velocidad actuales de la nave (efecto Oberth)
  let dvDep = dv1;
  if (A !== 'ship') {
    const muA = muOf(A), rs = len(sub(est.r, pA.r)), vs = len(sub(est.v, pA.v));
    if (muA > 0 && rs > 0) dvDep = Math.max(0, Math.sqrt(dv1 * dv1 + 2 * muA / rs) - vs);
  }
  // llegada: captura en órbita baja si el objetivo es un cuerpo masivo; igualar velocidad si es una estación o una sonda
  let dvArr = dv2, note = '', dvArrEll: number | undefined, aero: { dvArr: number; time: number; passes: number } | undefined;
  const massive = (x: string) => { const k = kb.tracks.get(x); return !!k && k.kind !== 'station' && k.kind !== 'probe' && (k.mass?.v ?? 0) > 1e15; };
  if (B && B === id && massive(id)) {
    const muB = muOf(B), RB = tr.radius?.v ?? 0, rp = lowOrbit(RB);
    if (muB > 0 && rp > 0) dvArr = Math.sqrt(dv2 * dv2 + 2 * muB / rp) - Math.sqrt(muB / rp);
    // elíptica con el periastro bajo (1,1 radios + 300 km) y el apoastro lejos (0,3 de la esfera de influencia)
    const rpL = 1.1 * RB + 300e3, raL = Math.max(rpL, Math.min(0.3 * modelSoi(kb, tr, t), 25 * (1.6 * RB + 200e3)));
    if (muB > 0 && rpL > 0) dvArrEll = Math.min(dvArr, Math.sqrt(dv2 * dv2 + 2 * muB / rpL) - Math.sqrt(muB * (2 / rpL - 2 / (rpL + raL))));
    const ap = sim.settings.aiAerobrake !== false && muB > 0 ? aeroPlan(sim, id) : null;
    if (ap) aero = { dvArr: captureDv(muB, dv2, ap.rpCap, ap.raCap) + ap.dvAfter, time: ap.time, passes: ap.passes };
  } else if (B && B !== id) {
    // el objetivo está dentro de la esfera de B (luna de otro planeta, estación lejana): captura a su distancia de B
    const muB = muOf(B), pT = posVel(id);
    const rT = pT && pB ? len(sub(pT.r, pB.r)) : 0;
    if (muB > 0 && rT > 0) dvArr = Math.sqrt(dv2 * dv2 + 2 * muB / rT) - Math.sqrt(muB / rT);
    note = massive(id) ? `más la captura en ${tr.name}` : '';
  }

  // ventana: el objetivo tiene que ir adelantado lo que recorre durante la transferencia
  let wait: number | null = null;
  if (pB) {
    const rB = sub(pB.r, pC.r), h = cross(rA, vA), hl = len(h);
    if (hl > 0) {
      const n = { x: h.x / hl, y: h.y / hl, z: h.z / hl };
      const wA = A === 'ship' ? hl / (r1 * r1) : Math.sqrt(muC / r1 ** 3), wB = Math.sqrt(muC / r2 ** 3);
      const phi = Math.atan2(dot(cross(rA, rB), n), dot(rA, rB));
      const need = Math.PI - wB * tof;
      const wr = wB - wA;
      if (Math.abs(wr) > 1e-12) {
        const d = (((need - phi) * Math.sign(wr)) % TAU + TAU) % TAU;
        wait = d / Math.abs(wr);
      }
    }
  }
  return { dv: dvDep + dvArr, dvDep, dvArr, tof, wait, around: trC?.name ?? C, note, r1, r2, aroundStar: trC?.kind === 'star', ...(dvArrEll !== undefined && dvArrEll < dvArr - 1 ? { dvEll: dvDep + dvArrEll, dvArrEll } : {}),
    ...(aero && aero.dvArr < dvArr - 50 ? { dvAero: dvDep + aero.dvArr, dvArrAero: aero.dvArr, aeroTime: aero.time, aeroPasses: aero.passes } : {}) };
}

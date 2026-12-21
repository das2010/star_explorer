// MOTOR DE PLIEGUE — implementación de los postulados ficticios R1–R12 (docs/DESIGN.md §5).
// Este módulo opera sobre la VERDAD: el campo "siente" el potencial real, no el modelado.
import type { Vec3 } from '../core/vec3.ts';
import { add, sub, scale, len, len2, norm, v3, dot } from '../core/vec3.ts';
import type { Universe } from '../universe/universe.ts';
import type { ShipState } from './ship.ts';
import { shipMass } from './ship.ts';
import { WARP, SHIP } from './config.ts';
import { C, LY, DEG } from '../core/units.ts';
import type { Rng } from '../core/rng.ts';

export interface WarpPlan {
  destSystem: string;
  exit: Vec3;              // punto de salida planificado (marco del sistema destino)
  altExit?: Vec3;          // salida alternativa preprogramada
  vEffC: number;           // velocidad efectiva en múltiplos de c
  label?: string;
}

export type WarpPhase = 'idle' | 'forming' | 'transit';

export interface Transit {
  fromSystem: string; fromPos: Vec3;
  plan: WarpPlan;
  usingAlt: boolean;
  phiEntry: number;
  vRelEntry: Vec3;
  entryRef: string;
  tFormStart: number; tStart: number; tArrive: number;
  distance: number;
  sigma: number;
  dispersion: Vec3;        // muestreada al formar (verdad oculta)
  aborted: boolean;
  tAbort?: number;
}

export interface WarpState {
  phase: WarpPhase;
  plan: WarpPlan | null;
  transit: Transit | null;
  formEnergyPaid: number;
  log: string[];
}

export const newWarpState = (): WarpState => ({ phase: 'idle', plan: null, transit: null, formEnergyPaid: 0, log: [] });

export const holdPower = (vEffC: number) => WARP.pRef * Math.pow(vEffC / WARP.vRefC, 2);
/** Potencia que el reactor puede dar al sostén del campo sin tocar el acumulador (≈ 70 % de su máximo eléctrico: el resto
 *  son las cargas de a bordo). La Golondrina: 420 kW; la Albatros: 840 kW. */
export const holdBudget = () => 0.7 * SHIP.reactor.maxElectric;
/** Velocidad efectiva más alta que el reactor sostiene solo (Golondrina ≈ 520 c, Albatros ≈ 210 c). */
export const vEffPowered = () => WARP.vRefC * Math.sqrt(holdBudget() / WARP.pRef);
export const exitSigma = (distance: number, vEffC: number) => WARP.precisionK * distance * Math.pow(vEffC / WARP.vRefC, 1.5);
export const transitTime = (distance: number, vEffC: number) => distance / (vEffC * C);

/** Condiciones de formación (R3). Devuelve la lista de condiciones incumplidas (vacía = se puede). */
export function formationBlockers(u: Universe, ship: ShipState, plan: WarpPlan | null, t: number, opts: { mainOn: boolean }): string[] {
  const out: string[] = [];
  if (ship.systemId === 'transito') { out.push('Ya en tránsito.'); return out; }
  if (!SHIP.warp) { out.push(`La ${SHIP.name} no tiene motor de pliegue: viaja con el motor dentro del sistema.`); return out; }
  if (ship.docked) out.push('Acoplada a la estación.');
  const tau = u.tau(ship.systemId, ship.r, t);
  if (tau >= WARP.tauMax) out.push(`Gradiente de marea ${tau.toExponential(1)} s⁻² ≥ ${WARP.tauMax.toExponential(0)} (alejarse de los cuerpos masivos).`);
  if (opts.mainOn) out.push('Motor principal encendido.');
  const wdeg = len(ship.w) / DEG;
  if (wdeg >= WARP.maxOmegaDeg) out.push(`Rotación ${wdeg.toFixed(2)} °/s ≥ ${WARP.maxOmegaDeg} °/s (cancelar rotación).`);
  if (ship.accumulator < WARP.formationEnergy) out.push(`Acumulador ${(ship.accumulator / 1e9).toFixed(2)} GJ < ${WARP.formationEnergy / 1e9} GJ.`);
  if (ship.tRing >= WARP.ringFormMaxT) out.push(`Anillo a ${ship.tRing.toFixed(0)} K ≥ ${WARP.ringFormMaxT} K.`);
  if (ship.components.ring.status === 'falla') out.push('Anillo de pliegue en falla.');
  if (!plan) out.push('Sin plan de salida cargado.');
  else {
    if (!u.systems.has(plan.destSystem)) out.push('Destino sin datos.');
    else {
      const D = u.distanceBetween(ship.systemId, ship.r, plan.destSystem, plan.exit);
      if (D > WARP.maxRangeLy * LY) out.push(`Tramo de ${(D / LY).toFixed(2)} ly > ${WARP.maxRangeLy} ly.`);
      if (D < WARP.minRange) out.push('Tramo demasiado corto para estabilizar el campo (< 100 000 km).');
    }
    if (plan.vEffC < WARP.vMinC || plan.vEffC > WARP.vMaxC) out.push('Velocidad efectiva fuera de rango.');
  }
  return out;
}

/** Cuerpo de referencia (R5) y su velocidad, en la verdad. */
export function refFrame(u: Universe, sid: string, x: Vec3, t: number): { id: string; v: Vec3; r: Vec3 } {
  const s = u.sys(sid);
  const b = s.referenceBody(x, t);
  const st = s.stateOf(b.id, t);
  return { id: b.id, v: st.v, r: st.r };
}

/** Desliza x a lo largo del gradiente hasta Φ = phiTarget (Newton sobre la dirección del gradiente). */
export function isoSlide(u: Universe, sid: string, x0: Vec3, phiTarget: number, t: number, maxIter = 400): Vec3 {
  let x = x0;
  for (let k = 0; k < maxIter; k++) {
    const dphi = u.phi(sid, x, t) - phiTarget;
    if (Math.abs(dphi) < 0.5) break;
    const g = u.negGradPhi(sid, x, t); // = −∇Φ
    const g2 = len2(g);
    if (g2 < 1e-30) break;
    // x ← x + ΔΦ·g/|g|² (paso de Newton), limitado al 30 % de la distancia al cuerpo más cercano
    let step = scale(g, dphi / g2);
    const lim = 0.5 * nearestBodyDistance(u, sid, x, t);
    const sl = len(step);
    if (sl > lim) step = scale(step, lim / sl);
    x = add(x, step);
  }
  return x;
}

function nearestBodyDistance(u: Universe, sid: string, x: Vec3, t: number): number {
  let d = Infinity;
  for (const b of u.sys(sid).gravBodies(t)) d = Math.min(d, len(sub(x, b.p)));
  return d;
}

/**
 * Primer punto isopotencial sobre un rayo desde el centro de un cuerpo, en [rMin, rMax].
 * Junto a un planeta el rayo puede cortar el nivel varias veces (pozo del planeta + gradiente de la estrella):
 * se devuelve el cruce más cercano al cuerpo, no uno cualquiera.
 */
export function isoOnRay(phiFn: (x: Vec3) => number, center: Vec3, dir: Vec3, phiTarget: number, rMin: number, rMax: number): number | null {
  const d = norm(dir);
  const f = (r: number) => phiFn(add(center, scale(d, r))) - phiTarget;
  let a = rMin, b = rMax;
  let fa = f(a);
  {
    // muestreo logarítmico desde rMin hasta el primer cambio de signo
    const n = 160;
    let prevR = a, prevF = fa, found = false;
    for (let i = 1; i <= n; i++) {
      const r = rMin * Math.pow(rMax / rMin, i / n);
      const fr = f(r);
      if (prevF * fr <= 0) { a = prevR; b = r; fa = prevF; found = true; break; }
      prevR = r; prevF = fr;
    }
    if (!found) return null;
  }
  for (let k = 0; k < 80; k++) {
    const m = 0.5 * (a + b);
    const fm = f(m);
    if (fa * fm <= 0) b = m; else { a = m; fa = fm; }
    if (b - a < 1) break;
  }
  return 0.5 * (a + b);
}

/** Si x cae en zona de marea, busca el punto isopotencial seguro más cercano alrededor del cuerpo dominante. */
export function nearestTidalSafeIso(u: Universe, sid: string, x: Vec3, phiTarget: number, t: number): Vec3 | null {
  const bodies = u.sys(sid).gravBodies(t);
  // cuerpo con mayor contribución de marea
  let dom = bodies[0], best = 0;
  for (const b of bodies) { const r = len(sub(x, b.p)); const c = 2 * b.mu / (r * r * r); if (c > best) { best = c; dom = b; } }
  const phiFn = (p: Vec3) => u.phi(sid, p, t);
  let bestPt: Vec3 | null = null, bestD = Infinity;
  for (let th = 0; th < 360; th += 12) for (let ph = -78; ph <= 78; ph += 13) {
    const dir = v3(Math.cos(th * DEG) * Math.cos(ph * DEG), Math.sin(th * DEG) * Math.cos(ph * DEG), Math.sin(ph * DEG));
    const rT = Math.cbrt((2 * dom.mu) / WARP.tauMax);
    const r = isoOnRay(phiFn, dom.p, dir, phiTarget, rT * 1.02, rT * 40);
    if (r === null) continue;
    const p = add(dom.p, scale(dir, r));
    if (u.tau(sid, p, t) >= WARP.tauMax) continue;
    const d = len(sub(p, x));
    if (d < bestD) { bestD = d; bestPt = p; }
  }
  return bestPt;
}

function randomUnit(rng: Rng): Vec3 {
  return norm(v3(rng.gauss(), rng.gauss(), rng.gauss()));
}

/** Últimos segundos de la formación en que se ve cómo se pliega el espacio (render/warpFold.ts): la aceleración
 *  temporal queda en ×1, así el plegado dura lo mismo en tiempo real a cualquier aceleración. */
export const FOLD_VISUAL_S = 15;
/** Últimos segundos del tránsito, siempre en tiempo real: la secuencia de salida se ve entera a cualquier aceleración, y
 *  hasta ahí llega el adelanto (Simulation.timeSkip). */
export const EXIT_VISUAL_S = 15;
/** Hora en que termina el tránsito: la llegada o, si se abortó, el regreso a la superficie de partida. */
export const transitEnd = (tr: Transit) => tr.aborted && tr.tAbort !== undefined ? 2 * tr.tAbort - tr.tStart : tr.tArrive;
/** Segundos de simulación que faltan para completar la formación (Infinity si no se está formando). */
export const formationLeft = (w: WarpState) => w.phase === 'forming' ? Math.max(0, 1 - w.formEnergyPaid / WARP.formationEnergy) * WARP.formationTime : Infinity;

/** Inicia la formación del campo. Precondición: formationBlockers vacío. */
export function beginFormation(w: WarpState, u: Universe, ship: ShipState, t: number) {
  w.phase = 'forming';
  w.formEnergyPaid = 0;
  w.transit = null;
  w.log.push(`Formación del campo iniciada (${WARP.formationTime} s).`);
  // calor inmediato de formación
  ship.tRing += (WARP.formationEnergy * WARP.formationHeatFrac) / SHIP.thermal.ringC;
  void u; void t;
}

/** Avanza la formación; si se completa, entra en tránsito. Devuelve mensajes. */
export function stepFormation(w: WarpState, u: Universe, ship: ShipState, t: number, dt: number, mainOn: boolean, rng: Rng): string[] {
  const msgs: string[] = [];
  if (w.phase !== 'forming' || !w.plan) return msgs;
  const rate = WARP.formationEnergy / WARP.formationTime;
  const pay = Math.min(rate * dt, WARP.formationEnergy - w.formEnergyPaid);
  ship.accumulator -= pay;
  w.formEnergyPaid += pay;
  const wdeg = len(ship.w) / DEG;
  if (mainOn || wdeg >= WARP.maxOmegaDeg || u.tau(ship.systemId, ship.r, t) >= WARP.tauMax || ship.accumulator <= 0) {
    w.phase = 'idle';
    msgs.push(`Formación abortada (${mainOn ? 'motor encendido' : wdeg >= WARP.maxOmegaDeg ? 'rotación excesiva' : 'condición perdida'}). Energía invertida perdida: ${(w.formEnergyPaid / 1e9).toFixed(2)} GJ.`);
    return msgs;
  }
  if (w.formEnergyPaid >= WARP.formationEnergy - 1) {
    const plan = w.plan;
    const ref = refFrame(u, ship.systemId, ship.r, t);
    const D = u.distanceBetween(ship.systemId, ship.r, plan.destSystem, plan.exit);
    const sigma = exitSigma(D, plan.vEffC);
    const disp = scale(randomUnit(rng), Math.abs(rng.gauss(0, 1)) * sigma * Math.sqrt(3));
    w.transit = {
      fromSystem: ship.systemId, fromPos: { ...ship.r }, plan, usingAlt: false,
      phiEntry: u.phi(ship.systemId, ship.r, t),
      vRelEntry: sub(ship.v, ref.v), entryRef: ref.id,
      tFormStart: t - WARP.formationTime, tStart: t, tArrive: t + transitTime(D, plan.vEffC),
      distance: D, sigma, dispersion: disp, aborted: false,
    };
    w.phase = 'transit';
    ship.systemId = 'transito';
    msgs.push(`Campo estable. Tránsito de ${(D / LY >= 0.01 ? (D / LY).toFixed(3) + ' ly' : (D / 1e3).toFixed(0) + ' km')} a ${plan.vEffC.toFixed(0)} c.`);
  }
  return msgs;
}

/** Progreso del tránsito 0…1. */
export function transitProgress(tr: Transit, t: number): number {
  if (tr.aborted && tr.tAbort !== undefined) {
    const out = (tr.tAbort - tr.tStart) / (tr.tArrive - tr.tStart);
    const back = (t - tr.tAbort) / (tr.tArrive - tr.tStart);
    return Math.max(0, out - back);
  }
  return Math.min(1, Math.max(0, (t - tr.tStart) / (tr.tArrive - tr.tStart)));
}

/** Lectura del sensor de tensión (R8): Φ y τ reales en la salida planificada, sólo en el último tramo. */
export function tensionReading(w: WarpState, u: Universe, t: number): { available: boolean; dPhi: number; tau: number } {
  const tr = w.transit;
  if (!tr || w.phase !== 'transit' || tr.aborted) return { available: false, dPhi: 0, tau: 0 };
  if (transitProgress(tr, t) < 1 - WARP.tensionSensingFrac) return { available: false, dPhi: 0, tau: 0 };
  const exit = tr.usingAlt && tr.plan.altExit ? tr.plan.altExit : tr.plan.exit;
  // el campo "palpa" la configuración del destino en el instante de llegada (los cuerpos se mueven durante el tramo)
  const ta = tr.tArrive;
  return { available: true, dPhi: u.phi(tr.plan.destSystem, exit, ta) - tr.phiEntry, tau: u.tau(tr.plan.destSystem, exit, ta) };
}

export interface ExitResult { messages: string[]; forced: boolean; sysId: string; r: Vec3; v: Vec3; refId: string; slide: number }

/** Resuelve la salida (R4, R5, R9, R10). Modifica la nave. */
export function resolveExit(w: WarpState, u: Universe, ship: ShipState, t: number, rng: Rng): ExitResult {
  const tr = w.transit!;
  const msgs: string[] = [];
  const m = shipMass(ship);
  let forced = false;
  let sid: string, x: Vec3;
  if (tr.aborted) {
    sid = tr.fromSystem;
    const traveled = tr.distance * ((tr.tAbort! - tr.tStart) / (tr.tArrive - tr.tStart));
    const s2 = exitSigma(Math.max(traveled * 2, WARP.minRange), tr.plan.vEffC);
    x = add(tr.fromPos, scale(randomUnit(rng), Math.abs(rng.gauss()) * s2 * Math.sqrt(3)));
    msgs.push('Retorno de aborto completado.');
  } else {
    sid = tr.plan.destSystem;
    const planned = tr.usingAlt && tr.plan.altExit ? tr.plan.altExit : tr.plan.exit;
    x = add(planned, tr.dispersion);
  }
  const planned = x;
  // R4: nivelación
  let dphi = u.phi(sid, x, t) - tr.phiEntry;
  const tol = WARP.phiTolerance;
  if (Math.abs(dphi) > tol) {
    // fuera de tolerancia: el campo se desliza hasta el nivel exacto (no se paga nivelación)
    x = isoSlide(u, sid, x, tr.phiEntry, t);
    dphi = u.phi(sid, x, t) - tr.phiEntry;
  }
  if (dphi > 0) ship.accumulator = Math.max(0, ship.accumulator - m * dphi);  // subir cuesta energía
  else ship.tRing += (m * -dphi) / SHIP.thermal.ringC;                                       // bajar descarga calor
  let slide = len(sub(x, planned));
  // R10: salida dentro de una zona de marea
  if (u.tau(sid, x, t) >= WARP.tauMax) {
    const safe = nearestTidalSafeIso(u, sid, x, u.phi(sid, x, t), t);
    forced = true;
    if (safe) {
      slide += len(sub(safe, x));
      x = safe;
      msgs.push('¡COLAPSO FORZADO! La salida real caía dentro de una zona de marea: el campo colapsó en la frontera isopotencial segura más cercana.');
    } else {
      sid = tr.fromSystem;
      x = add(tr.fromPos, scale(randomUnit(rng), exitSigma(tr.distance, tr.plan.vEffC) * WARP.forcedDispersionMul));
      x = isoSlide(u, sid, x, tr.phiEntry, t);
      msgs.push('¡COLAPSO FORZADO! No había salida segura en el destino: el campo rebotó al origen.');
    }
  }
  // R5: correspondencia de velocidad respecto del cuerpo de referencia
  const ref = refFrame(u, sid, x, t);
  const v = add(ref.v, tr.vRelEntry);
  ship.systemId = sid; ship.r = x; ship.v = v;
  ship.tRing += (forced ? WARP.forcedHeat : WARP.exitHeat) / SHIP.thermal.ringC;
  if (forced) {
    const ring = ship.components.ring;
    ring.health = Math.max(0, ring.health - WARP.forcedRingDamage);
    ring.status = ring.health < 0.3 ? 'falla' : 'degradado';
    ring.note = 'Daño por colapso forzado del campo.';
  }
  msgs.push(`Salida en ${u.sys(sid).def.name}. Referencia: ${u.sys(sid).byId.get(ref.id)!.name}. Deriva respecto del punto planificado: ${slide > 1e3 ? Math.round(slide / 1e3).toLocaleString('es-AR') + ' km' : slide.toFixed(0) + ' m'}.`);
  w.phase = 'idle';
  w.transit = null;
  return { messages: msgs, forced, sysId: sid, r: x, v, refId: ref.id, slide };
}

/** Potencia que el tránsito toma del bus y calor directo al anillo. */
export function transitLoads(w: WarpState): { power: number; heat: number } {
  if (w.phase !== 'transit' || !w.transit) return { power: 0, heat: 0 };
  const p = holdPower(w.transit.plan.vEffC);
  return { power: p, heat: 0 }; // el calor se contabiliza vía la carga (tipo 'ring') en stepSystems
}

/** Energía mecánica específica local ε = ½|v − v_ref|² + Φ (invariante del pliegue). */
export function localEnergy(u: Universe, sid: string, r: Vec3, v: Vec3, t: number): number {
  const ref = refFrame(u, sid, r, t);
  const vr = sub(v, ref.v);
  return 0.5 * dot(vr, vr) + u.phi(sid, r, t);
}

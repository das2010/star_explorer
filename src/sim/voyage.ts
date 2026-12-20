// Piloto IA — VIAJE entre sistemas: lleva la nave hasta una estrella del catálogo encadenando saltos de pliegue
// (≤ 12 ly cada uno) con escalas. Por etapa: sale de la zona de marea con el motor, despliega radiadores y carga el
// acumulador, espera que el anillo se enfríe, resuelve y carga el plan de salida con el MODELO, cancela la rotación y
// forma el campo (o espera la confirmación del piloto, según el ajuste); el tránsito y la salida los hace el motor.
// Sin trampas: el escape y el plan usan la navegación estimada; las condiciones de formación son las del panel PLIEGUE.
import type { Vec3 } from '../core/vec3.ts';
import { v3, sub, scale, len, norm, cross, dot } from '../core/vec3.ts';
import { fmtDuration, YEAR } from '../core/units.ts';
import { modelBodies, modelTau, solveWarp, modelReference, modelSoi } from '../nav/planner.ts';
import { planetOf, levelReaches, stopExitDir, bestDeparture, describeAlignment } from './carry.ts';
import type { CarryState } from './carry.ts';
import { planRoute, minLongestHopLy, HOP_MAX_LY } from '../nav/route.ts';
import { planJumps, jumpEnergyNeed, climbTime } from '../nav/jumpPlan.ts';
import type { JumpPlan, TidalEscape } from '../nav/jumpPlan.ts';
import { burnDuration } from '../ship/autopilot.ts';
import { orbitSummary as orbitSummaryV } from '../physics/kepler.ts';
import { shipMass } from '../ship/ship.ts';
import { SHIP, WARP, MAIN_VE } from '../ship/config.ts';
import { transitProgress, vEffPowered } from '../ship/warp.ts';
import { shipMass as massOf } from '../ship/ship.ts';
import { sysIdForStar, starIdForSys, displayName } from '../universe/procedural.ts';
import { addCatalogPriors } from './priors.ts';
import { newAiPilot, autoUndock, engageAi, stationTooClose } from './aipilot.ts';
import type { Simulation } from './simulation.ts';
import { fmtKm } from './simulation.ts';

export interface VoyageState extends FoldCtl {
  route: string[];          // estrellas del catálogo de cada etapa (la última es el destino)
  names: string[];
  leg: number;              // etapa en curso (índice en route)
  vEff: number;             // velocidad efectiva elegida para la etapa
  awaitConfirm: boolean;    // esperando la confirmación del piloto para formar el campo
  confirmed: boolean;
  fails: number;            // intentos fallidos de resolver el plan de esta etapa
  finalTarget?: string | null;   // opcional: objetivo dentro del sistema de destino (encuentro, acople u órbita al llegar)
  carry?: CarryState | null;     // viaje con velocidad orbital hacia un planeta de otro nivel de energía (carry.ts)
}

/** Velocidades efectivas que prueba, de la preferida (equilibrio tiempo / energía / dispersión) a las extremas. */
const VEFF_TRY = [400, 300, 600, 200, 800, 150, 1200, 100];
/** Energía que espera tener antes de formar: la formación, la reserva para abortar y la nivelación (nav/jumpPlan.ts).
 *  Depende de la nave activa (por eso no es una constante del módulo). */
const energyNeed = (s: Simulation['ship']) => jumpEnergyNeed(massOf(s));
/** Velocidad efectiva con que el piloto IA prueba primero cada salto: la más alta de su lista que el reactor sostiene solo
 *  (400 c la Golondrina, ≈ 200 c la Albatros). */
export const voyageVEff = () => VEFF_TRY.filter(v => v <= vEffPowered())[0] ?? VEFF_TRY[VEFF_TRY.length - 1];

/** Ruta desde el sistema actual a una estrella del catálogo (null si no hay, con el motivo). */
export function voyageRoute(sim: Simulation, destStarId: string): { route: ReturnType<typeof planRoute>; why: string | null } {
  const cat = sim.u.catalog;
  if (!cat) return { route: null, why: 'Catálogo no cargado.' };
  const sid = sim.ship.systemId === 'transito' ? sim.warp.transit!.plan.destSystem : sim.ship.systemId;
  const from = starIdForSys(sid);
  if (from === destStarId) return { route: null, why: 'Ya estás en ese sistema.' };
  const route = planRoute(cat, from, destStarId);
  if (!route) {
    const need = minLongestHopLy(cat, from, destStarId);
    return { route: null, why: `No se puede llegar: el motor salta como mucho ${HOP_MAX_LY.toFixed(1).replace('.', ',')} ly por tramo y, por cualquier cadena de escalas del catálogo, hace falta al menos un salto de ${Number.isFinite(need) ? need.toFixed(1).replace('.', ',') : '—'} ly (no hay estrellas intermedias más cerca).` };
  }
  return { route, why: null };
}

export interface VoyagePreview {
  route: ReturnType<typeof planRoute>;
  why: string | null;
  plan: JumpPlan | null;
  carry: boolean;          // planeta de otro nivel de energía: la IA lleva la velocidad orbital (suma meses)
}

/**
 * Plan de saltos al destino, tal como lo haría el piloto IA, calculado apenas se elige: ruta, salida de la zona de
 * marea (o de la esfera del planeta) con el modelo, carga del acumulador, tránsitos, dispersión y soporte vital.
 */
export function voyagePreview(sim: Simulation, destStarId: string, finalTarget: string | null = null, known?: { route: VoyagePreview['route']; why: string | null }): VoyagePreview {
  // la ruta (A* sobre el catálogo) se puede pasar ya calculada: el resto depende del estado de la nave y es barato
  const { route, why } = known ?? voyageRoute(sim, destStarId);
  if (!route || !route.legs.length) return { route, why, plan: null, carry: false };
  const s = sim.ship, inTransit = s.systemId === 'transito';
  const lastSys = sysIdForStar(route.legs[route.legs.length - 1].starId);
  const planet = finalTarget && sim.u.systems.has(lastSys) ? planetOf(sim, finalTarget, lastSys) : null;
  const pp = planet ? sim.kb.predict(planet, sim.t) : null;
  const carry = !inTransit && !!planet && !!pp && pp.sigma < 2e9 && !levelReaches(sim, lastSys, planet);
  let escape: TidalEscape | null = null;
  if (!inTransit) {
    const est = sim.shipEst();
    if (carry) {
      // sale de la esfera del planeta donde está, con 1,12 veces la de escape, y espera a 1,3 esferas
      const ref = modelReference(sim.kb, s.systemId, est.r, sim.t), refTr = sim.kb.tracks.get(ref.id);
      if (refTr && refTr.kind !== 'star') {
        const r = len(sub(est.r, ref.p)), vv = len(sub(est.v, ref.v)), vEsc = Math.sqrt((2 * ref.mu) / r);
        const soi = modelSoi(sim.kb, refTr, sim.t), vInf = vEsc * Math.sqrt(1.12 * 1.12 - 1);
        escape = { body: ref.name, rTidal: 1.3 * soi, dv: Math.max(5, 1.12 * vEsc - vv), t: 1.3 * soi / vInf, carry: true };
      }
    } else {
      const td = tidalBody(sim, est.r);
      if (td.body && td.tau > 0.7 * WARP.tauMax) {
        const b = td.body, rel = sub(est.r, b.p), vrel = sub(est.v, b.v), r = len(rel), vv = len(vrel);
        const sum = orbitSummaryV({ r: rel, v: vrel }, b.mu);
        if (sum.bound && sum.ra >= 1.25 * td.rT) escape = { body: b.name, rTidal: td.rT, dv: 0, t: climbTime(b.mu, sum.rp, sum.ra, r, td.rT) };
        else {
          // el mismo encendido prógrado que hace el piloto IA: apoastro a 2,2 radios de marea
          const ra = 2.2 * td.rT, aNew = (r + ra) / 2, vNeed = Math.sqrt(b.mu * (2 / r - 1 / aNew));
          const dv = Math.max(5, vNeed - vv);
          escape = { body: b.name, rTidal: td.rT, dv, t: 120 + burnDuration(s, dv) + climbTime(b.mu, r, ra, r, td.rT) };
        }
      }
    }
  }
  const here = sim.u.catalog?.stars.find(x => x.id === starIdForSys(inTransit ? sim.warp.transit!.plan.destSystem : s.systemId));
  const plan = planJumps({
    legs: route.legs.map(l => ({ ...l, name: displayName(l.name) })), fromName: here ? displayName(here.name) : 'aquí', vEffC: voyageVEff(), mass: massOf(s),
    accumulator: s.accumulator, chargeRate: SHIP.accumulator.maxCharge * SHIP.accumulator.chargeEfficiency,
    exhaustV: MAIN_VE, escape, supplies: s.supplies,
  });
  return { route, why, plan, carry };
}

export function engageVoyage(sim: Simulation, destStarId: string, finalTarget: string | null = null) {
  if (sim.ship.systemId === 'transito' || sim.warp.phase !== 'idle') { sim.say('aviso', 'Piloto IA: esperá a terminar el pliegue en curso para fijar un viaje.'); return; }
  const { route, why } = voyageRoute(sim, destStarId);
  if (!route || !route.legs.length) { sim.say('aviso', `Piloto IA: ${why ?? 'sin ruta.'}`); return; }
  const fromSid = sim.ship.systemId;
  // cada escala: su sistema (generado si hace falta) y lo que se sabe de su estrella por el catálogo
  for (const l of route.legs) {
    const sid = sim.u.ensureCatalogSystem(l.starId);
    if (!sid) { sim.say('aviso', `Piloto IA: ${l.name} no está en el catálogo.`); return; }
    addCatalogPriors(sim.kb, sim.u, sid, sim.t, fromSid);
  }
  const names = route.legs.map(l => displayName(l.name));
  // un planeta de otro nivel de energía: el salto no puede salir dentro de su esfera; se lleva la velocidad orbital
  let carry: CarryState | null = null;
  const lastSys = sysIdForStar(route.legs[route.legs.length - 1].starId);
  const planet = finalTarget ? planetOf(sim, finalTarget, lastSys) : null;
  const pp = planet ? sim.kb.predict(planet, sim.t) : null;
  if (planet && pp && pp.sigma < 2e9 && !levelReaches(sim, lastSys, planet)) carry = { stage: 'escape', planet };
  Object.assign(sim.ai, newAiPilot(), {
    active: true, goal: 'voyage', targetId: null, tPhase: sim.t,
    voyage: { route: route.legs.map(l => l.starId), names, leg: 0, vEff: 400, awaitConfirm: false, confirmed: false, fails: 0, finalTarget, carry } satisfies VoyageState,
  });
  sim.ap.holdQ = null;
  setVPhase(sim, 'ruta');
  const dest = names[names.length - 1];
  // a la velocidad que el reactor sostiene solo (la primera que prueba el plan de cada salto): 400 c la Golondrina, ≈ 200 c la Albatros
  const vTrip = voyageVEff();
  const tTransit = route.totalLy / vTrip * YEAR;
  sim.say('asistente', `Piloto IA: viaje a ${dest}, ${route.totalLy.toFixed(1)} ly en ${route.legs.length} ${route.legs.length === 1 ? 'salto' : 'saltos'}${route.legs.length > 1 ? ` (${names.join(' → ')})` : ''}. Tránsito ≈ ${fmtDuration(tTransit)} a ${vTrip} c, más la preparación de cada salto.`);
  if (finalTarget) sim.say('asistente', `Piloto IA: al llegar sigo hacia ${sim.kb.tracks.get(finalTarget)?.name ?? finalTarget}.`);
  if (carry) sim.say('asistente', `Piloto IA: ${sim.kb.tracks.get(carry.planet)?.name} está en otro nivel de energía que el de partida: el último salto no puede salir dentro de su esfera. Llevo la velocidad orbital: salgo de la esfera de este planeta antes del primer salto, en ${route.legs.length > 1 ? 'la última escala espero' : 'el origen espero'} a que esa velocidad apunte hacia donde se mueve ${sim.kb.tracks.get(carry.planet)?.name} y, al llegar, una transferencia con el motor me lleva a él. Suma meses al viaje.`);
  if (sim.ship.docked && !sim.settings.aiUndock) sim.say('asistente', 'Piloto IA: la nave está acoplada; desacoplá (pedestal DESACOPLE) para partir.');
  tickVoyage(sim, true);
}

/** El piloto confirma la formación del campo de la etapa en curso. */
export function confirmVoyageWarp(sim: Simulation) {
  const v = sim.ai.voyage ?? sim.ai.orbit?.fold ?? null;
  if (!sim.ai.active || !v?.awaitConfirm) return;
  v.awaitConfirm = false; v.confirmed = true;
  sim.say('asistente', 'Piloto IA: confirmado; formo el campo.');
  if (sim.ai.goal === 'voyage') tickVoyage(sim, true); else sim.ai.tTick = -1e9;
}

function setVPhase(sim: Simulation, p: typeof sim.ai.phase) { if (sim.ai.phase !== p) { sim.ai.phase = p; sim.ai.tPhase = sim.t; } }

/** Cuerpo cuya marea domina en la posición estimada, con su radio de marea (τ = límite con margen). */
function tidalBody(sim: Simulation, r: Vec3) {
  const bodies = modelBodies(sim.kb, sim.ship.systemId, sim.t);
  let best: (typeof bodies)[number] | null = null, bt = 0;
  for (const b of bodies) { const d = len(sub(r, b.p)); const tb = (2 * b.mu) / (d * d * d); if (tb > bt) { bt = tb; best = b; } }
  return { body: best, tau: modelTau(bodies, r), rT: best ? Math.cbrt((2 * best.mu) / (0.45 * WARP.tauMax)) : 0 };
}

export function tickVoyage(sim: Simulation, force = false) {
  const ai = sim.ai, v = ai.voyage;
  if (!ai.active || !v) return;
  if (!force && sim.t - ai.tTick < 1) return;
  ai.tTick = sim.t;
  const s = sim.ship, ap = sim.ap;
  const nLegs = v.route.length, legTxt = nLegs > 1 ? ` (etapa ${v.leg + 1}/${nLegs})` : '';
  const destName = v.names[v.leg] ?? '';

  // ── pliegue en curso: lo maneja el motor ──
  if (sim.warp.phase === 'transit' && sim.warp.transit) {
    const tr = sim.warp.transit;
    setVPhase(sim, 'transito');
    ai.note = `En tránsito hacia ${destName}${legTxt}: ${(transitProgress(tr, sim.t) * 100).toFixed(1)} %, llegada en ${fmtDuration(Math.max(0, tr.tArrive - sim.t))}.`;
    return;
  }
  if (sim.warp.phase === 'forming') {
    setVPhase(sim, 'formacion');
    ap.point = 'killrot';
    ai.note = `Formando el campo hacia ${destName}${legTxt}: nave quieta y motor apagado.`;
    return;
  }

  // ── llegada a la escala o al destino ──
  if (s.systemId === sysIdForStar(v.route[v.leg])) {
    v.leg++; v.fails = 0; v.confirmed = false; v.awaitConfirm = false;
    if (v.leg >= nLegs) {
      ai.active = false; ai.note = ''; ap.point = 'hold'; ap.holdQ = null; s.accChargeSet = 0;
      const ft = v.finalTarget;
      if (ft && sim.kb.tracks.has(ft)) {
        // destino compuesto: la misma orden que «Ir al objetivo» (encuentro y acople, estación junto a una sonda u órbita)
        sim.say('asistente', `Piloto IA: llegamos a ${destName}. Sigo hacia ${sim.kb.tracks.get(ft)!.name}.`);
        sim.setTarget(ft);
        engageAi(sim, 'goto');
        return;
      }
      const known = [...sim.kb.tracks.values()].filter(t => t.systemId === s.systemId && (t.kind === 'planet' || t.kind === 'moon')).length;
      sim.say('asistente', known
        ? `Piloto IA: llegamos a ${destName}. Hay ${known} cuerpos conocidos: elegí uno en la CARTA (o con Tab) y «Ir con la IA». Mando devuelto al piloto.`
        : `Piloto IA: llegamos a ${destName}. Sus planetas no se conocen todavía: para descubrirlos, CIENCIA → cámara, modo barrido. Mando devuelto al piloto.`);
      return;
    }
    sim.say('asistente', `Piloto IA: escala en ${destName}. Preparo el salto a ${v.names[v.leg]} (etapa ${v.leg + 1}/${nLegs}).`);
    setVPhase(sim, 'ruta');
    return;
  }

  if (s.docked) {
    if (sim.settings.aiUndock) { autoUndock(sim); if (!s.docked) return; }
    setVPhase(sim, 'ruta'); ai.note = 'Acoplada: desacoplá (pedestal DESACOPLE) para partir.'; return;
  }

  const destSys = sysIdForStar(v.route[v.leg]);
  const carry = v.carry;
  if (carry && carry.stage === 'escape') {
    // salir de la esfera del planeta donde está (la velocidad respecto de la estrella es la que el pliegue lleva)
    const est = sim.shipEst(), ref = modelReference(sim.kb, s.systemId, est.r, sim.t);
    const starHere = [...sim.kb.tracks.values()].find(tr => tr.systemId === s.systemId && tr.kind === 'star')?.id;
    const burn = ap.burn?.active ? ap.burn : null;
    setVPhase(sim, 'escape');
    if (burn) { ap.point = sim.t > burn.tStart - 600 ? 'node' : 'hold'; ai.note = `Saliendo de la esfera de ${ref.name}: encendido, faltan ${len(burn.dvRemaining).toFixed(0)} m/s.`; return; }
    // fuera de la esfera, con margen: el pliegue toma la velocidad respecto del cuerpo de referencia real, y en el borde
    // una diferencia chica entre el modelo y la realidad decide si es el planeta (llegaría casi quieta) o la estrella
    const fromTr = carry.escFrom ? sim.kb.tracks.get(carry.escFrom) : null, fromP = fromTr ? sim.kb.predict(fromTr.id, sim.t) : null;
    const dFrom = fromP ? len(sub(est.r, fromP.r)) : Infinity, soiFrom = fromTr ? modelSoi(sim.kb, fromTr, sim.t) : 0;
    if (ref.id === starHere && dFrom < 1.3 * soiFrom) { ap.point = 'hold'; ai.note = `Alejándome de ${fromTr!.name} antes del salto: ${fmtKm(dFrom)} de ${fmtKm(1.3 * soiFrom)}.`; return; }
    if (ref.id === starHere) { carry.stage = 'cruise'; sim.say('asistente', `Piloto IA: fuera de la esfera; llevo ${(len(sub(est.v, ref.v)) / 1000).toFixed(1)} km/s respecto de la estrella. Preparo el salto.`); }
    else {
      const near = stationTooClose(sim);
      if (near) { ap.point = 'hold'; ai.note = `Separándome de ${near.name}: ${near.d.toFixed(0)} m.`; return; }
      carry.escFrom = ref.id;
      const rel = { r: sub(est.r, ref.p), v: sub(est.v, ref.v) }, r = len(rel.r), sum = orbitSummaryV(rel, ref.mu);
      const soi = modelSoi(sim.kb, sim.kb.tracks.get(ref.id)!, sim.t);
      if (!sum.bound || sum.ra > 1.2 * soi) { ap.point = 'hold'; ai.note = `Saliendo de la esfera de ${ref.name}: ${fmtKm(r)} de ${fmtKm(soi)}.`; return; }
      const dv = Math.max(5, 1.12 * Math.sqrt((2 * ref.mu) / r) - len(rel.v));
      ap.burn = { active: true, dvRemaining: scale(norm(rel.v), dv), tStart: sim.t + 120, label: `salida de ${ref.name}` };
      sim.say('asistente', `Piloto IA: salgo de la esfera de ${ref.name} para llevar la velocidad orbital: encendido prógrado de ${dv.toFixed(0)} m/s.`);
      return;
    }
  }
  const from = sim.navInfo(s.systemId), dest = sim.navInfo(destSys);
  const g = sub(from.galPos, dest.galPos);
  // destino compuesto: el último salto sale cerca del planeta del objetivo (fuera de su zona de marea), no de la estrella
  let center = destSys;
  if (v.leg === nLegs - 1 && v.finalTarget && v.fails < 6) {
    let c: string | null = v.finalTarget;
    while (c && sim.kb.tracks.get(c)?.parent && sim.kb.tracks.get(c)!.parent !== destSys) c = sim.kb.tracks.get(c)!.parent;
    const pc = c ? sim.kb.predict(c, sim.t) : null;
    if (c && c !== destSys && sim.kb.tracks.get(c)?.kind !== 'station' && pc && pc.sigma < 2e9) center = c;
  }
  let dir = len(g) > 0 ? norm(g) : v3(1, 0, 0), notBefore: number | undefined;
  if (carry && carry.stage !== 'escape') {
    const lastSys = sysIdForStar(v.route[nLegs - 1]);
    center = destSys;
    if (v.leg === nLegs - 1) {
      // último salto: cuando la velocidad apunta hacia donde va el planeta; salida delante de él sobre la esfera del nivel
      if (carry.tDepart === undefined || sim.t > (carry.nextPlan ?? 0)) {
        const b = bestDeparture(sim, lastSys, carry.planet);
        const first = carry.tDepart === undefined;
        carry.tDepart = b.tDepart; carry.exitDir = b.exitDir; carry.angle = b.angle; carry.nextPlan = sim.t + 6 * 3600;
        if (first) sim.say('asistente', `Piloto IA: alineación para ${sim.kb.tracks.get(carry.planet)?.name}: ${describeAlignment(b, sim.t)}.`);
      }
      dir = carry.exitDir!; notBefore = carry.tDepart;
    } else if (v.leg === nLegs - 2) {
      // salto a la última escala: del lado que pone en su órbita la dirección que va a hacer falta
      carry.stopDir ??= stopExitDir(sim, destSys, lastSys, carry.planet);
      dir = carry.stopDir;
    }
  }
  foldStep(sim, v, destSys, center, dir, center === destSys ? destName : `${sim.kb.tracks.get(center)?.name ?? center} (${destName})`, legTxt, notBefore);
}

/** Control de un pliegue que prepara el piloto IA (viaje entre estrellas o salto dentro del sistema). */
export interface FoldCtl { vEff: number; awaitConfirm: boolean; confirmed: boolean; fails: number; quiet?: boolean }

/**
 * Prepara y forma un pliegue hacia `centerId` del sistema `destSys` (puede ser el mismo sistema): radiadores,
 * reactor y carga del acumulador; salida de la zona de marea con el motor; anillo frío; plan de salida con el modelo
 * (lado `dir` del cuerpo, sobre el nivel isopotencial); nave quieta; confirmación del piloto si el ajuste lo pide.
 */
export function foldStep(sim: Simulation, ctl: FoldCtl, destSys: string, centerId: string, dir: Vec3, destName: string, legTxt = '', notBefore?: number) {
  const ai = sim.ai, s = sim.ship, ap = sim.ap;
  const est = sim.shipEst();

  // ── energía (en paralelo con el resto): radiadores afuera, reactor arriba y carga del acumulador ──
  if (!s.radDeployed) { s.radDeployed = true; sim.say('asistente', 'Piloto IA: despliego los radiadores para subir la potencia del reactor.'); }
  const ENERGY_NEED = energyNeed(s);
  if (s.accumulator < ENERGY_NEED) { s.reactorSet = Math.max(s.reactorSet, 0.95); s.accChargeSet = SHIP.accumulator.maxCharge; }
  else if (s.accChargeSet > 0) s.accChargeSet = 0;

  // ── salir de la zona de marea (con el modelo; el campo no se forma donde τ supera el límite) ──
  const td = tidalBody(sim, est.r);
  const burn = ap.burn?.active ? ap.burn : null;
  if (td.body && td.tau > 0.7 * WARP.tauMax) {
    setVPhase(sim, 'escape');
    const b = td.body, rel = sub(est.r, b.p), vrel = sub(est.v, b.v), r = len(rel), vv = len(vrel);
    const eps = vv * vv / 2 - b.mu / r, hh = len(cross(rel, vrel));
    const apo = eps >= 0 ? Infinity : (-b.mu / (2 * eps)) * (1 + Math.sqrt(Math.max(0, 1 + (2 * eps * hh * hh) / (b.mu * b.mu))));
    if (burn) {
      ap.point = sim.t > burn.tStart - 600 ? 'node' : 'hold';
      const dv = len(burn.dvRemaining);
      ai.note = sim.t < burn.tStart ? `Encendido para salir de la zona de marea de ${b.name} en ${fmtDuration(burn.tStart - sim.t)} (${dv.toFixed(0)} m/s).` : `Encendiendo para salir de la zona de marea: faltan ${dv.toFixed(0)} m/s (≈ ${fmtDuration(burnDuration(s, dv))}).`;
      return;
    }
    const near = stationTooClose(sim);
    if (near && apo < 1.25 * td.rT) { ap.point = 'hold'; ai.note = `Separándome de ${near.name}: ${near.d.toFixed(0)} m (el motor enciende a más de 500 m de la estación).`; return; }
    if (apo < 1.25 * td.rT) {
      // encendido prógrado: el apoastro pasa a ≈ 2,2 veces el radio de marea (se cruza el límite en pocas horas)
      const aNew = (r + 2.2 * td.rT) / 2, vNeed = Math.sqrt(b.mu * (2 / r - 1 / aNew));
      const dv = Math.max(5, vNeed - Math.abs(dot(vrel, norm(vrel))));
      ap.burn = { active: true, dvRemaining: scale(norm(vrel), dv), tStart: sim.t + 120, label: 'salida de la zona de marea' };
      sim.say('asistente', `Piloto IA: zona de marea de ${b.name} hasta ≈ ${fmtKm(td.rT)}; encendido prógrado de ${dv.toFixed(0)} m/s para subir el apoastro a ${fmtKm(2.2 * td.rT)}.`);
      return;
    }
    ap.point = 'hold';
    ai.note = `Subiendo fuera de la zona de marea de ${b.name}: ${fmtKm(r)} (límite ≈ ${fmtKm(td.rT)}), τ = ${(td.tau / WARP.tauMax).toFixed(2)} del límite. Acumulador ${(s.accumulator / 1e9).toFixed(1)} GJ.`;
    return;
  }
  if (burn && burn.label === 'salida de la zona de marea') { ap.burn = null; }

  // ── anillo frío y acumulador cargado ──
  if (s.tRing >= WARP.ringFormMaxT - 3) { setVPhase(sim, 'carga'); ap.point = 'hold'; ai.note = `Enfriando el anillo: ${s.tRing.toFixed(0)} K (forma por debajo de ${WARP.ringFormMaxT} K).`; return; }
  if (s.accumulator < ENERGY_NEED) {
    setVPhase(sim, 'carga'); ap.point = 'hold';
    const rate = Math.max(1, Math.min(s.accChargeSet, s.tel.accChargeActual || s.accChargeSet) * SHIP.accumulator.chargeEfficiency);
    ai.note = `Cargando el acumulador para el salto a ${destName}${legTxt}: ${(s.accumulator / 1e9).toFixed(2)} de ${(ENERGY_NEED / 1e9).toFixed(1)} GJ, ≈ ${fmtDuration((ENERGY_NEED - s.accumulator) / rate)}.`;
    return;
  }

  // ── esperar el momento del salto (alineación de la velocidad): el plan se arma al final, con la posición de entonces ──
  if (notBefore !== undefined && sim.t < notBefore - 1800) {
    setVPhase(sim, 'armado'); ap.point = 'hold';
    ai.note = `Esperando la alineación para el salto a ${destName}${legTxt}: forma en ${fmtDuration(notBefore - sim.t)}. Acumulador ${(s.accumulator / 1e9).toFixed(1)} GJ.`;
    return;
  }
  // ── plan de salida (una vez por etapa): salida del lado de donde venimos, sobre el nivel isopotencial ──
  const label = `IA → ${destName}`;
  if (!sim.warp.plan || sim.warp.plan.destSystem !== destSys || sim.warp.plan.label !== label) {
    setVPhase(sim, 'armado');
    const from = sim.navInfo(s.systemId), dest = sim.navInfo(destSys);
    let sol = null as ReturnType<typeof solveWarp> | null, vEff = VEFF_TRY[0];
    // primero las velocidades que el reactor sostiene solo (la burbuja de la Albatros pide 12 veces más potencia)
    const vMaxP = vEffPowered(), tries = [...VEFF_TRY.filter(v => v <= vMaxP), ...VEFF_TRY.filter(v => v > vMaxP)];
    for (const ve of tries) { sol = solveWarp(sim.kb, from, est.r, est.v, sim.t, dest, centerId, dir, ve, shipMass(s), true); vEff = ve; if (sol.ok) break; }
    if (!sol?.ok) {
      ctl.fails++;
      ai.note = `Sin solución de pliegue hacia ${destName}: ${(sol?.problems ?? []).join(' ')}`;
      if (ctl.fails > 20 && !ctl.quiet) { ai.active = false; sim.say('aviso', `Piloto IA: no encuentro un plan de salida hacia ${destName} (${(sol?.problems ?? []).join(' ')}). Viaje cancelado.`); }
      return;
    }
    ctl.vEff = vEff;
    sim.armWarp({ destSystem: destSys, exit: sol.exit, vEffC: vEff, label }, sol.exit, sol.sigmaTotal);
  }

  // ── nave quieta, motor apagado, condiciones del panel PLIEGUE ──
  ap.burn = null; ap.trans = 'off'; ap.point = 'killrot';
  const bl = sim.warpBlockers();
  if (bl.length) { setVPhase(sim, 'armado'); ai.note = `Preparando el salto a ${destName}${legTxt}: ${bl.join(' ')}`; return; }

  if (sim.settings.aiWarpConfirm !== false && !ctl.confirmed) {
    if (!ctl.awaitConfirm) {
      ctl.awaitConfirm = true;
      sim.say('aviso', `Piloto IA: listo para formar el campo hacia ${destName}${legTxt} a ${ctl.vEff} c. Confirmá el pliegue (NAV o CARTA) o pulsá FORMAR.`);
    }
    setVPhase(sim, 'confirmar');
    ai.note = `Listo para saltar a ${destName}${legTxt} a ${ctl.vEff} c: esperando tu confirmación (consume ${WARP.formationEnergy / 1e9} GJ; desde ahí, sin vuelta atrás salvo abortar).`;
    return;
  }
  ctl.confirmed = false; ctl.awaitConfirm = false;
  if (sim.formWarp()) setVPhase(sim, 'formacion');
}

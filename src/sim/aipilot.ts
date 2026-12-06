// Piloto IA: encadena los asistentes reales de la nave (actitud, encendidos del motor principal, RCS) para cumplir
// una orden de alto nivel sobre el objetivo elegido. No hace trampa: decide con la navegación ESTIMADA (modelo),
// usa los mismos actuadores que el piloto y paga hidracina y LH₂. El piloto puede tomar el control en todo momento.
import type { Vec3 } from '../core/vec3.ts';
import { v3, add, sub, scale, len, norm, dot } from '../core/vec3.ts';
import { qRotate } from '../core/quat.ts';
import { fmt, fmtDuration, fmtSpeed, LY } from '../core/units.ts';
import { planIntercept, planHopCW, inertialToOrbital, modelReference, targetReference, modelSoi } from '../nav/planner.ts';
import { propagateRel, shootHop } from '../nav/shoot.ts';
import { depotAutoService } from './stationOps.ts';
import { transitProgress, transitTime } from '../ship/warp.ts';
import { starIdForSys } from '../universe/procedural.ts';
import { burnDuration, slewTime } from '../ship/autopilot.ts';
import type { Simulation } from './simulation.ts';
import { stationDef } from '../universe/stations.ts';
import { tickVoyage } from './voyage.ts';
import { tickOrbit, startOrbit, dvAvailable, hillRadius } from './orbiter.ts';
import type { OrbitState } from './orbiter.ts';
import type { VoyageState } from './voyage.ts';
import { fmtKm } from './simulation.ts';

/** orient: mantener la proa sobre el objetivo · goto: ir hasta él (encuentro, aproximación y acople o estación) ·
 *  voyage: viajar a otra estrella encadenando saltos de pliegue (ver voyage.ts). */
export type AiGoal = 'orient' | 'goto' | 'voyage' | 'orbit';
export type AiPhase = 'orientar' | 'plan' | 'transferencia' | 'igualar' | 'acercamiento' | 'aproximacion' | 'estacion'
  | 'ruta' | 'escape' | 'carga' | 'armado' | 'confirmar' | 'formacion' | 'transito' | 'salida' | 'llegada' | 'captura' | 'observar' | 'aerofrenado' | 'sobrevuelo';

export interface AiPilotState {
  active: boolean;
  goal: AiGoal;
  targetId: string | null;
  phase: AiPhase;
  tPhase: number;          // inicio de la fase
  tTick: number;           // última decisión
  tArrive: number;         // llegada prevista del arco en curso
  tof: number;             // duración del arco en curso
  tcm: number;             // correcciones de trayectoria hechas en este arco
  hops: number;            // saltos cortos de acercamiento
  note: string;            // qué está haciendo y por qué (una línea: HUD, pantallas, consola)
  voyage?: VoyageState | null;   // viaje entre sistemas en curso
  orbit?: OrbitState | null;     // inserción en órbita en curso
}

export const newAiPilot = (): AiPilotState => ({ active: false, goal: 'orient', targetId: null, phase: 'orientar', tPhase: 0, tTick: -1e9, tArrive: 0, tof: 0, tcm: 0, hops: 0, note: '' });

export const PHASE_LABEL: Record<AiPhase, string> = {
  orientar: 'ORIENTAR', plan: 'PLANIFICAR', transferencia: 'TRANSFERENCIA', igualar: 'IGUALAR VELOCIDAD',
  acercamiento: 'ACERCAMIENTO', aproximacion: 'APROXIMACIÓN FINAL', estacion: 'EN ESTACIÓN',
  ruta: 'VIAJE', escape: 'SALIR DE LA MAREA', carga: 'CARGA Y ENFRIADO', armado: 'ARMAR EL SALTO', confirmar: 'CONFIRMAR PLIEGUE', formacion: 'FORMACIÓN', transito: 'TRÁNSITO',
  salida: 'SALIR DE LA ESFERA', llegada: 'AJUSTE DE LLEGADA', captura: 'CAPTURA EN ÓRBITA', observar: 'OBSERVAR', aerofrenado: 'AEROFRENADO', sobrevuelo: 'ASISTENCIA GRAVITATORIA',
};

const NEAR = 25e3;          // m: por debajo, fase terminal (sin transferencia orbital)
const FAR = 150e3;          // m: por encima, hace falta una transferencia completa
const LEAD = 1500;          // s: antes de un encendido la proa pasa al vector de maniobra
const VMATCH = 2;           // m/s: por encima, la velocidad relativa se anula con el motor principal

/** ¿Puede el piloto IA llevar la nave hasta este objetivo? (sólo cuerpos sin pozo propio: estación y sondas) */
export function gotoBlocker(sim: Simulation, id: string | null): string | null {
  if (!id) return 'Elegí un objetivo (Tab o clic sobre él en el cielo).';
  const s = sim.ship;
  if (s.systemId === 'transito') return 'Dentro de la burbuja no hay navegación convencional.';
  const tr = sim.kb.tracks.get(id);
  if (!tr || tr.systemId !== s.systemId) return 'El objetivo no está en este sistema.';
  if (s.docked === id) return `Ya estás acoplada a ${tr.name}.`;
  if (s.docked && !sim.settings.aiUndock) return 'Desacoplá primero (pedestal: DESACOPLE), o activá el desacople automático en Ajustes → Juego.';
  if (tr.kind === 'star') return `${tr.name} es la estrella: el piloto puede orientarse hacia ella, no orbitarla de cerca.`;
  if (tr.kind !== 'station' && tr.kind !== 'probe') {
    if (sim.settings.aiOrbitInsert === false) return `${tr.name} es un cuerpo masivo: el piloto puede orientarse hacia él, pero la inserción en órbita se planifica en NAV (o activala para la IA en Ajustes → Juego).`;
    if (!tr.parent || !sim.kb.predict(id, sim.t)) return `${tr.name} todavía no tiene órbita en el modelo: observalo primero.`;
    const R = tr.radius?.v ?? 0, h = hillRadius(sim, id);
    if (R > 0 && 0.33 * h < 1.05 * R + 10e3) return `${tr.name} es chico y está muy adentro del pozo de ${sim.kb.tracks.get(tr.parent)?.name ?? 'su planeta'}: su esfera de Hill llega a ${fmtKm(h - R)} sobre la superficie y la marea no deja ninguna órbita estable a su alrededor (como Fobos). El piloto puede orientarse hacia él, no orbitarlo.`;
    return null;
  }
  if (!tr.parent || (!tr.x && !tr.lagrange)) return `${tr.name} todavía no tiene órbita determinada: observalo primero.`;
  return null;
}

export function engageAi(sim: Simulation, goal: AiGoal, then?: string) {
  const ai = sim.ai;
  const id = sim.targetId;
  const name = id ? sim.kb.tracks.get(id)?.name ?? id : '';
  if (!id || sim.ship.systemId === 'transito') { sim.say('aviso', `Piloto IA: ${gotoBlocker(sim, id)}`); return; }
  if (goal === 'goto') {
    const why = gotoBlocker(sim, id);
    if (why) {
      sim.say('aviso', `Piloto IA: ${why}`);
      if (sim.ship.docked) return;
      goal = 'orient';
    }
  }
  const tk = sim.kb.tracks.get(id);
  const massive = !!tk && tk.kind !== 'station' && tk.kind !== 'probe';
  // una sonda o estación que orbita un planeta lejano: el encuentro se planifica dentro de la esfera del planeta, así que
  // primero la órbita del planeta (si la inserción está habilitada) y después el encuentro
  if (goal === 'goto' && !massive && tk?.parent && sim.settings.aiOrbitInsert !== false) {
    const par = sim.kb.tracks.get(tk.parent), est = sim.shipEst();
    const ref = modelReference(sim.kb, sim.ship.systemId, est.r, sim.t);
    // (un depósito en un punto de Lagrange se planifica alrededor de su primario: alcanza con estar en su esfera, aunque
    // sea dentro de la de una de sus lunas)
    const inPar = ref.id === par?.id || (!!tk.lagrange && !!par && (sim.kb.tracks.get(ref.id)?.parent === par.id || ((pp) => !!pp && len(sub(est.r, pp.r)) < modelSoi(sim.kb, par, sim.t))(sim.kb.predict(par.id, sim.t))));
    if (par && par.kind !== 'star' && !inPar && sim.kb.predict(par.id, sim.t)) {
      sim.say('asistente', `Piloto IA: ${name} ${tk.lagrange ? `está en un punto de Lagrange de ${par.name}` : `orbita ${par.name}`} y estamos fuera de su esfera: primero entro en órbita de ${par.name}, después el encuentro.`);
      sim.setTarget(par.id);
      engageAi(sim, 'goto', id);
      return;
    }
  }
  // hacia un planeta o una luna, la ventana se calcula todavía acoplada (orbiter.tickOrbit): si está lejos, se la
  // espera en la estación; hacia una estación o una sonda, desacople enseguida
  if (goal === 'goto' && sim.ship.docked && sim.settings.aiUndock && !(massive && sim.settings.aiOrbitInsert !== false)) autoUndock(sim);
  if (goal === 'goto' && sim.ship.docked && !(massive && sim.settings.aiUndock && sim.settings.aiOrbitInsert !== false)) return;
  if (goal === 'goto' && massive) goal = 'orbit';
  Object.assign(ai, newAiPilot(), { active: true, goal, targetId: id, tPhase: sim.t });
  sim.ap.holdQ = null;
  if (goal === 'orbit') {
    startOrbit(sim);
    if (then && sim.ai.orbit) sim.ai.orbit.then = then;
    sim.say('asistente', `Piloto IA: rumbo a la órbita de ${name}. Planifico con el modelo de navegación.`);
  } else if (goal === 'orient') {
    ai.phase = 'orientar';
    sim.say('asistente', `Piloto IA: orientando la proa hacia ${name} y siguiéndolo.`);
  } else {
    setPhase(sim, 'plan');
    sim.say('asistente', `Piloto IA: rumbo a ${name}. Planifico el encuentro con el modelo de navegación.`);
  }
  tickAi(sim, true);
}

/** Desconecta el piloto IA. Con `keepAttitude` deja la actitud tal cual (el piloto acaba de elegir otro modo). */
export function disengageAi(sim: Simulation, why: string, keepAttitude = false) {
  const ai = sim.ai;
  if (!ai.active) return;
  ai.active = false;
  ai.note = '';
  if (ai.goal === 'goto' || ai.goal === 'voyage' || ai.goal === 'orbit') {
    sim.ap.trans = 'off';
    sim.ap.burn = null;
    sim.maneuvers = [];
  }
  ai.voyage = null; ai.orbit = null;
  if (!keepAttitude) { sim.ap.point = 'hold'; sim.ap.holdQ = null; }
  sim.say('asistente', `Piloto IA desconectado: ${why}`);
}

function setPhase(sim: Simulation, p: AiPhase) {
  // la aproximación final se hace con el lidar (distancia y velocidad relativa precisas): lo enciende si estaba apagado
  if (p === 'aproximacion' && !sim.ship.instruments.lidar) { sim.ship.instruments.lidar = true; sim.say('asistente', 'Piloto IA: enciendo el lidar para la aproximación final.'); }
  if (p !== 'aproximacion') sim.ap.retreat = false;
  sim.ai.phase = p; sim.ai.tPhase = sim.t;
  if (p === 'acercamiento') sim.ai.tArrive = 0; // 0 = salto todavía sin planificar
}

/** Una decisión por segundo de simulación (o por subpaso, a gran aceleración temporal). */
export function tickAi(sim: Simulation, force = false) {
  const ai = sim.ai;
  if (!ai.active) return;
  if (ai.goal === 'voyage') { tickVoyage(sim, force); return; }
  if (!force && sim.t - ai.tTick < 1) return;
  ai.tTick = sim.t;
  const s = sim.ship;
  // la órbita puede incluir su propio pliegue dentro del sistema: no se desconecta al entrar en la burbuja
  if (ai.goal === 'orbit') { if (sim.targetId !== ai.targetId && !sim.obs) { disengageAi(sim, sim.targetId ? 'objetivo cambiado.' : 'sin objetivo.'); return; } tickOrbit(sim); return; }
  if (s.systemId === 'transito') { disengageAi(sim, 'la nave entró en el pliegue.'); return; }
  if (sim.targetId !== ai.targetId) {
    if (!sim.targetId) { disengageAi(sim, 'sin objetivo.'); return; }
    // nuevo objetivo: se rehace la orden con él
    const g = ai.goal;
    ai.active = false;
    if (g === 'goto') { sim.ap.burn = null; sim.maneuvers = []; sim.ap.trans = 'off'; }
    engageAi(sim, g);
    return;
  }
  const id = ai.targetId!;
  const tr = sim.kb.tracks.get(id);
  const name = tr?.name ?? id;
  if (ai.goal === 'goto' && s.docked) {
    if (s.docked === id && stationDef(id)?.depot) { ai.active = false; ai.note = ''; sim.say('asistente', `Piloto IA: acoplados en ${name}.${depotAutoService(sim, id)} Mando devuelto al piloto.`); }
    else if (s.docked === id) { ai.active = false; ai.note = ''; sim.say('asistente', `Piloto IA: acoplados en ${name}. Mando devuelto al piloto.`); }
    else disengageAi(sim, 'nave acoplada.');
    return;
  }
  // hacia un depósito con baliza en alcance: navegación relativa a él (la absoluta, a la distancia de Neptuno, yerra miles de km)
  if (ai.goal === 'goto' && tr?.lagrange) sim.beaconFix(id);
  const nav = sim.computeNav();
  sim.navCtx = nav;
  const ap = sim.ap;
  if (!nav.target) {
    ap.point = 'hold';
    ai.note = `Sin predicción de ${name}: mantengo la actitud hasta tener datos.`;
    return;
  }
  const d = len(nav.target.rRel), vrel = len(nav.target.vRel);
  const fwd = qRotate(s.q, v3(1, 0, 0));
  const errDeg = Math.acos(Math.max(-1, Math.min(1, dot(fwd, norm(nav.target.rRel))))) * 57.2958;

  if (ai.goal === 'orient') {
    if (!ap.burn?.active) ap.point = 'target';
    ai.note = errDeg > 1 ? `Girando hacia ${name}: faltan ${errDeg.toFixed(1)}° (CMG, sin hidracina).` : `Proa sobre ${name} (${fmtKm(d)}), siguiéndolo.`;
    return;
  }

  // ── ir al objetivo ──
  const burn = ap.burn?.active ? ap.burn : null;
  // actitud: al vector de maniobra antes de cada encendido; el resto del tiempo, la proa (lidar y cámara) al objetivo
  ap.point = burn && sim.t > burn.tStart - LEAD ? 'node' : 'target';
  const est = sim.shipEst();
  const sid = s.systemId;
  const aimFor = (tArr: number, standoff: number): Vec3 => {
    const stD = stationDef(id);
    if (stD) return scale(sim.portAxis(tArr, id), stD.port + standoff);
    const p = sim.kb.predict(id, sim.t);
    return p ? scale(norm(sub(est.r, p.r)), standoff) : v3();
  };
  const brake = sim.maneuvers.find(m => m.auto && m.matchTarget && !m.armed);
  const isStation = tr?.kind === 'station';
  // un depósito en un punto de Lagrange: el arco de Lambert alrededor del planeta no ve a la luna, que en la última hora
  // desvía cientos de km; desde 3000 km se sigue con saltos por disparo numérico
  const FARt = tr?.lagrange ? 3_000e3 : FAR;
  const finalRange = isStation ? 3500 : 2500;
  /** Qué hace con un encendido: girando (grados y tiempo que faltan) o encendiendo (Δv y tiempo que faltan). */
  const burnNote = (b: { dvRemaining: Vec3; tStart: number }, what: string) => {
    const dv = len(b.dvRemaining), ang = Math.acos(Math.max(-1, Math.min(1, dot(fwd, norm(b.dvRemaining))))) * 57.2958;
    const tBurn = burnDuration(s, dv);
    if (sim.t < b.tStart) return `Encendido de ${what} en ${fmtDuration(b.tStart - sim.t)} (${dv.toFixed(1)} m/s).`;
    if (ang > 5) return `Girando la proa hacia el vector de ${what}: faltan ${ang.toFixed(0)}° (≈ ${fmtDuration(ang / 1.6 + 8)}); después, ${fmtDuration(tBurn)} de motor para ${dv.toFixed(0)} m/s. Mientras gira, la nave sigue derivando.`;
    return `Encendiendo el motor principal (${what}): faltan ${dv.toFixed(1)} m/s, ≈ ${fmtDuration(tBurn)}.`;
  };
  /** Salto corto (CW) desde el estado relativo medido; arma el encendido. Sin frenado programado: lo hace IGUALAR. */
  const est0 = est;
  const planHop = (tofWanted: number, tArrFixed?: number) => {
    // depósito en un punto de Lagrange: disparo numérico con el modelo (la luna pesa tanto como la marea del planeta)
    if (tr?.lagrange) {
      // la baliza del depósito da la posición relativa exacta: los saltos parten de ahí (no del error absoluto)
      const est = sim.beaconFix(id) ? sim.shipEst() : est0;
      const refB = targetReference(sim.kb, sid, tr, est.r, sim.t), stD = stationDef(id)!;
      const target = (tt: number) => { const p = sim.kb.predict(id, tt), q = sim.kb.predict(refB.id, tt); return p && q ? add(sub(p.r, q.r), scale(sim.portAxis(tt, id), stD.port + 1200)) : v3(); };
      // el encendido, con tiempo para girar la proa con los CMG (el giro urgente con el RCS gasta la hidracina de la
      // aproximación); la llegada no cambia
      let tB = sim.t + 120;
      const tArr = tArrFixed ?? tB + Math.max(900, Math.min(6 * 3600, Math.max(tofWanted, d / 140)));
      let shipB = propagateRel(sim.kb, sid, refB.id, { r: sub(est.r, refB.p), v: sub(est.v, refB.v) }, sim.t, tB);
      let sh = shootHop(sim.kb, sid, refB.id, refB.mu, shipB, tB, tArr, target);
      if (!sh) return null;
      const lead = slewTime(sim.ship, sub(sh.v1, shipB.v)) + 20;
      if (lead > 120 && tArr - sim.t - lead > 600) {
        tB = sim.t + lead;
        shipB = propagateRel(sim.kb, sid, refB.id, { r: sub(est.r, refB.p), v: sub(est.v, refB.v) }, sim.t, tB);
        sh = shootHop(sim.kb, sid, refB.id, refB.mu, shipB, tB, tArr, target);
        if (!sh) return null;
      }
      const dv1 = sub(sh.v1, shipB.v), pT = sim.kb.predict(id, tArr), qT = sim.kb.predict(refB.id, tArr);
      const dv2 = pT && qT ? len(sub(sh.vArr, sub(pT.v, qT.v))) : 0;
      sim.maneuvers = [];
      ap.burn = len(dv1) >= 0.3 ? { active: true, dvRemaining: dv1, tStart: tB, label: `salto corto hacia ${name}` } : null;
      return { dv1, dv2, period: Infinity, tArr };
    }
    const ref = modelReference(sim.kb, sid, est.r, sim.t);
    const tg = sim.targetStateEst(id);
    if (!tg) return null;
    let tB = sim.t + 120;
    const aim = isStation ? v3(60 + 1200, 0, 0) : v3(0, -300, 0);
    let tArr = tArrFixed ?? tB + Math.max(900, Math.min(4 * 3600, tofWanted));
    let h = planHopCW(est, tg, ref, sim.t, tB, tArr, aim);
    // tramos de más de ~1/3 de órbita amplifican cualquier error: se acortan
    if (h && !tArrFixed && tArr - tB > 0.35 * h.period) { tArr = tB + Math.max(900, 0.35 * h.period); h = planHopCW(est, tg, ref, sim.t, tB, tArr, aim); }
    // con tiempo para girar la proa con los CMG (la misma llegada)
    const lead = h ? slewTime(sim.ship, h.dv1) + 20 : 0;
    if (h && lead > 120 && tArr - sim.t - lead > 600) { tB = sim.t + lead; h = planHopCW(est, tg, ref, sim.t, tB, tArr, aim); }
    const sh = sim.shipStateAt(ref.id, tB);
    if (!h || !sh) return null;
    sim.maneuvers = [];
    if (len(h.dv1) >= 0.3) sim.armBurn(sim.addManeuver(tB, inertialToOrbital(h.dv1, sh.r, sh.v), ref.id));
    return { ...h, tArr };
  };
  /** Corrección de trayectoria: rehace el arco con la misma llegada (un encendido corto y el frenado al llegar). */
  const correct = (standoff: number, lead: number) => {
    ai.tcm++;
    const tB = sim.t + lead;
    // hacia un depósito: disparo numérico (el arco de Lambert alrededor del planeta no ve a la luna)
    if (tr?.lagrange) {
      const refB = targetReference(sim.kb, sid, tr, est.r, sim.t);
      const shipB = propagateRel(sim.kb, sid, refB.id, { r: sub(est.r, refB.p), v: sub(est.v, refB.v) }, sim.t, tB);
      const target = (tt: number) => { const p = sim.kb.predict(id, tt), q = sim.kb.predict(refB.id, tt); return p && q ? add(sub(p.r, q.r), aimFor(tt, standoff)) : v3(); };
      const sh = shootHop(sim.kb, sid, refB.id, refB.mu, shipB, tB, ai.tArrive, target);
      if (!sh || len(sub(sh.v1, shipB.v)) < 0.3) return;
      const dvC = sub(sh.v1, shipB.v);
      sim.maneuvers = sim.maneuvers.filter(m => m !== brake);
      ap.burn = { active: true, dvRemaining: dvC, tStart: tB, label: `corrección hacia ${name}` };
      const nb = sim.addManeuver(ai.tArrive, v3(), refB.id); nb.auto = true; nb.matchTarget = id;
      sim.say('asistente', `Piloto IA: corrección de trayectoria de ${len(dvC).toFixed(1)} m/s (con el modelo completo: la luna incluida); llegada en ${fmtDuration(ai.tArrive - sim.t)}.`);
      return;
    }
    const pl = planIntercept(sim.kb, sid, id, est.r, est.v, sim.t, tB, ai.tArrive, aimFor(ai.tArrive, standoff));
    if (!pl.ok || len(pl.dv1) < 0.3) return;
    const sh = sim.shipStateAt(pl.refId, tB);
    if (!sh) return;
    sim.maneuvers = sim.maneuvers.filter(m => m !== brake);
    const mc = sim.addManeuver(tB, inertialToOrbital(pl.dv1, sh.r, sh.v), pl.refId);
    const nb = sim.addManeuver(ai.tArrive, v3(), pl.refId); nb.auto = true; nb.matchTarget = id;
    sim.armBurn(mc);
    sim.say('asistente', `Piloto IA: corrección de trayectoria de ${len(pl.dv1).toFixed(1)} m/s (el error de apuntado del encendido y del modelo se acumula); llegada en ${fmtDuration(ai.tArrive - sim.t)}.`);
  };

  switch (ai.phase) {
    case 'plan': {
      if (d < FARt) { setPhase(sim, 'igualar'); break; }
      if (!sim.planRendezvous(dvAvailable(sim))) { disengageAi(sim, 'no hay una transferencia posible (ver el motivo en la bitácora).'); return; }
      const m2 = sim.maneuvers.find(m => m.auto && m.matchTarget);
      ai.tArrive = m2?.t ?? sim.t; ai.tof = ai.tArrive - sim.t; ai.tcm = 0;
      setPhase(sim, 'transferencia');
      break;
    }
    case 'transferencia': {
      const tRem = ai.tArrive - sim.t;
      if (!burn && !brake && tRem < 1800) {
        // frenado hecho (o llegada): fase terminal o, si quedó lejos, otra transferencia
        sim.say('asistente', `Piloto IA: fin de la transferencia a ${fmtKm(d)} de ${name}, ${fmtSpeed(vrel)} relativa.`);
        setPhase(sim, d > FARt ? 'plan' : 'igualar');
        break;
      }
      // correcciones a mitad de camino: rehacer el arco con la misma llegada y un punto de espera fuera del objetivo
      const due = !burn && brake && ((ai.tcm === 0 && tRem < 0.55 * ai.tof && tRem > 3600) || (ai.tcm === 1 && tRem < Math.max(0.2 * ai.tof, 5400) && tRem > 2700));
      if (due) correct(isStation ? 2500 : 1500, 300);
      ai.note = burn
        ? burnNote(burn, 'la transferencia')
        : `Crucero hacia ${name}: llegada en ${fmtDuration(tRem)}, ${fmtKm(d)}. Proa al objetivo para seguirlo con la cámara.`;
      break;
    }
    case 'igualar': {
      if (burn) { ai.note = burnNote(burn, 'frenado'); break; }
      if (vrel > VMATCH) {
        ap.burn = { active: true, dvRemaining: { ...nav.target.vRel }, tStart: sim.t, label: `igualar ${vrel.toFixed(1)} m/s` };
        ap.point = 'node';
        ai.note = burnNote(ap.burn, 'frenado');
        break;
      }
      if (d > FARt) { setPhase(sim, 'plan'); break; }
      if (d < finalRange) { setPhase(sim, 'aproximacion'); sim.say('asistente', `Piloto IA: aproximación final a ${name} con RCS y lidar.`); break; }
      // tras tres saltos se sigue con RCS sólo si ya está cerca; si quedó lejos (más allá de la fase terminal, donde la
      // aproximación lo devolvería acá en el segundo siguiente, sin fin) se planifica una nueva tanda de saltos
      if (ai.hops >= 3 && d <= NEAR) { setPhase(sim, 'aproximacion'); break; }
      if (ai.hops >= 3) { ai.hops = 0; sim.say('asistente', `Piloto IA: quedé a ${fmtKm(d)} después de tres saltos; planifico otra tanda.`); }
      setPhase(sim, 'acercamiento');
      break;
    }
    case 'acercamiento': {
      if (burn) { ai.note = burnNote(burn, 'salto corto'); break; }
      if (ai.tArrive === 0) {
        // salto corto (Clohessy-Wiltshire) hasta un punto de espera: 1,2 km sobre el eje cenital del puerto, o 300 m
        // detrás de la sonda sobre su órbita (aproximación por la "barra V", la clásica de los encuentros reales)
        const hop = planHop(d > 8000 ? d / 12 : d / 6);   // lejos, ≈ 12 m/s de crucero (frenado mayor al llegar); cerca, ≈ 6 m/s
        if (!hop) { sim.say('asistente', 'Piloto IA: sin salto posible desde acá; sigo con RCS.'); setPhase(sim, 'aproximacion'); break; }
        ai.hops++; ai.tArrive = hop.tArr; ai.tof = hop.tArr - sim.t; ai.tcm = 0;
        sim.say('asistente', `Piloto IA: salto corto de ${len(hop.dv1).toFixed(1)} m/s hacia ${name}, llegada en ${fmtDuration(ai.tof)}; frenado previsto ${hop.dv2.toFixed(1)} m/s.`);
        break;
      }
      const tRem = ai.tArrive - sim.t;
      // una corrección a mitad del salto: el motor enciende con ~5° de tolerancia de apuntado y eso son km en saltos largos
      if (ai.tcm === 0 && tRem < 0.5 * ai.tof && tRem > 900) {
        ai.tcm++;
        const c = planHop(tRem - 120, ai.tArrive);
        if (c && len(c.dv1) > 0.3) sim.say('asistente', `Piloto IA: corrección del salto de ${len(c.dv1).toFixed(1)} m/s.`);
        else sim.maneuvers = [];
        break;
      }
      // frenado al llegar: la proa se adelanta contra la velocidad relativa medida y el encendido queda centrado
      if (tRem < 900) { ap.customDir = norm(nav.target.vRel); ap.point = 'custom'; }
      if (tRem <= burnDuration(s, vrel) / 2 + 2) { setPhase(sim, 'igualar'); break; }
      ai.note = `Acercamiento a ${name}: ${fmtKm(d)}, frenado en ${fmtDuration(Math.max(0, tRem))}.`;
      break;
    }
    case 'aproximacion':
    case 'estacion': {
      if (burn) break;
      if (vrel > 3 || d > NEAR) { ap.trans = 'off'; setPhase(sim, 'igualar'); break; }
      ap.point = 'target';
      if (isStation) {
        ap.trans = 'approach';
        ai.note = `Aproximación final por el corredor del puerto: ${ap.status.split('· ')[1] ?? fmtKm(d)}`;
      } else {
        ap.trans = 'station';
        if (ai.phase === 'aproximacion' && d < 60 && vrel < 0.2) {
          setPhase(sim, 'estacion');
          sim.say('asistente', `Piloto IA: en estación a ${d.toFixed(0)} m de ${name}. Mantengo la posición${tr?.id === 'petrel' ? ': el dron puede salir a capturarla (CIENCIA)' : ''}.`);
        }
        ai.note = ai.phase === 'estacion' ? `Manteniendo la estación junto a ${name} (${d.toFixed(0)} m, ${vrel.toFixed(2)} m/s).` : `Aproximación a ${name}: ${fmtKm(d)}, ${vrel.toFixed(2)} m/s.`;
      }
      break;
    }
  }
}

/** Desacople automático (opcional, Ajustes → Juego): despliega los radiadores, que la nave exige, y desacopla. */
export function autoUndock(sim: Simulation) {
  if (!sim.ship.docked) return;
  if (!sim.ship.radDeployed) { sim.ship.radDeployed = true; sim.say('asistente', 'Piloto IA: despliego los radiadores para desacoplar.'); }
  sim.undock();
  if (!sim.ship.docked) sim.say('asistente', 'Piloto IA: desacople automático.');
}

/** Estación a menos de `minD` (modelo): el motor principal no enciende tan cerca (el chorro la golpearía). */
export function stationTooClose(sim: Simulation, minD = 500): { name: string; d: number } | null {
  if (sim.ship.systemId === 'transito') return null;
  const est = sim.shipEst();
  for (const tr of sim.kb.tracks.values()) {
    if (tr.systemId !== sim.ship.systemId || tr.kind !== 'station') continue;
    const p = sim.kb.predict(tr.id, sim.t);
    if (p) { const d = len(sub(p.r, est.r)); if (d < minD) return { name: tr.name, d }; }
  }
  return null;
}

/** Lo que falta del viaje que lleva el piloto IA. `eta`: segundos hasta `etaWhat` (null si todavía no se puede estimar). */
export interface AiTrip { name: string; dist: number; ly: boolean; eta: number | null; etaWhat: string }

/**
 * Distancia al objetivo que trazó el piloto IA (según el modelo de navegación, como todo lo que él decide) y tiempo que
 * falta: hasta el final del arco o del pliegue en curso, a la velocidad de cierre en la aproximación final, o la suma de
 * los tránsitos que quedan en un viaje entre estrellas (más las escalas, que dependen de la carga y del enfriado).
 */
export function aiTrip(sim: Simulation): AiTrip | null {
  const ai = sim.ai;
  if (!ai.active || ai.goal === 'orient') return null;
  const t = sim.t, tr = sim.warp.phase === 'transit' ? sim.warp.transit : null;
  const trRem = tr ? Math.max(0, tr.tArrive - t) : 0, trDist = tr ? tr.distance * (1 - transitProgress(tr, t)) : 0;

  if (ai.goal === 'voyage' && ai.voyage) {
    const v = ai.voyage, stars = sim.u.catalog?.stars ?? [];
    const pos = (id: string) => stars.find(s => s.id === id)?.p;
    const gap = (a?: number[], b?: number[]) => a && b ? Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * LY : 0;
    const vEff = v.vEff || 400;
    let d = 0, eta = 0;
    if (tr) { d += trDist; eta += trRem; } else { const g = gap(pos(starIdForSys(sim.ship.systemId)), pos(v.route[v.leg])); d += g; eta += transitTime(g, vEff); }
    for (let i = v.leg + 1; i < v.route.length; i++) { const g = gap(pos(v.route[i - 1]), pos(v.route[i])); d += g; eta += transitTime(g, vEff); }
    const preps = v.route.length - v.leg - (tr ? 1 : 0);
    return { name: v.names[v.names.length - 1], dist: d, ly: true, eta,
      etaWhat: preps > 0 ? `en tránsito, más ${preps === 1 ? 'la preparación del salto' : `${preps} preparaciones de salto`}` : 'llegada' };
  }

  const id = ai.targetId;
  if (!id) return null;
  const name = sim.kb.tracks.get(id)?.name ?? id;
  if (sim.ship.systemId === 'transito') return { name, dist: trDist, ly: false, eta: tr ? trRem : null, etaWhat: 'salida del pliegue' };
  // lo mismo que usa el piloto: la navegación del cuadro (con lidar o balizas en alcance) o, si no, el modelo
  const nt = sim.targetId === id ? sim.navCtx?.target : null;
  const est = sim.shipEst(), p = nt ? null : sim.kb.predict(id, t);
  if (!nt && !p) return { name, dist: NaN, ly: false, eta: null, etaWhat: 'sin predicción del objetivo' };
  const rRel = nt ? nt.rRel : sub(p!.r, est.r), vRel = nt ? nt.vRel : sub(p!.v, est.v), d = len(rRel);
  const closing = d > 0 ? -dot(vRel, rRel) / d : 0;   // > 0: acercándose
  const tArr = ai.tArrive;
  let eta: number | null = null, etaWhat = PHASE_LABEL[ai.phase].toLowerCase();
  if (tr) { eta = trRem; etaWhat = 'salida del pliegue'; }
  else if (ai.goal === 'orbit') {
    // el hito que el orbitador calculó en su última decisión, mientras siga siendo el de esta fase (o se esté midiendo)
    const o = ai.orbit, ph = ai.phase;
    if (o?.etaT && o.etaT > t && (ph === 'salida' || ph === 'transferencia' || ph === 'llegada' || ph === 'captura' || ph === 'observar')) { eta = o.etaT - t; etaWhat = o.etaWhat ?? etaWhat; }
  }
  else if ((ai.phase === 'transferencia' || ai.phase === 'acercamiento') && tArr > t) { eta = tArr - t; etaWhat = ai.phase === 'transferencia' ? 'llegada al final de la transferencia' : 'frenado al final del salto'; }
  else if (ai.phase === 'estacion') etaWhat = 'en estación';
  else if ((ai.phase === 'aproximacion' || ai.phase === 'igualar') && closing > 0.05) { eta = d / closing; etaWhat = 'a la velocidad de cierre actual'; }
  return { name, dist: d, ly: false, eta, etaWhat };
}

/** Las dos líneas del viaje del piloto IA para los paneles de navegación (vacío si no lleva la nave a ningún lado). */
export function aiTripLines(sim: Simulation): string[] {
  const a = aiTrip(sim);
  if (!a) return [];
  const ly = a.dist / LY;
  const dist = !Number.isFinite(a.dist) ? '—' : a.ly ? `${fmt(ly, ly < 10 ? 2 : 1)} ly` : fmtKm(a.dist);
  return [`OBJ IA ${a.name}: ${dist}`, `ETA ${a.eta == null ? '—' : fmtDuration(a.eta)} · ${a.etaWhat}`];
}

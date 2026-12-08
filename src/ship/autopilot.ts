// Asistentes de pilotaje. Usan los actuadores reales (consumen hidracina, potencia y LH₂) y la navegación ESTIMADA.
import type { Vec3 } from '../core/vec3.ts';
import { v3, sub, scale, len, norm, cross, dot, add } from '../core/vec3.ts';
import type { Quat } from '../core/quat.ts';
import { qErrorBody, qLookAt, qRotate, qRotateInv } from '../core/quat.ts';
import type { ShipState, Controls } from './ship.ts';
import { inertia, inertiaMul, shipMass } from './ship.ts';
import { SHIP } from './config.ts';
import { clamp } from '../core/units.ts';

export type PointMode = 'off' | 'hold' | 'killrot' | 'prograde' | 'retrograde' | 'normal' | 'antinormal' | 'radialout' | 'radialin' | 'target' | 'antitarget' | 'node' | 'custom' | 'sombra';
export type TransMode = 'off' | 'matchvel' | 'approach' | 'station';

export interface AutopilotState {
  point: PointMode;
  trans: TransMode;
  holdQ: Quat | null;
  customDir: Vec3 | null;
  /** Maniobra: `fired` = ya encendió (el residuo del final puede quedar fuera del eje). */
  burn: { active: boolean; dvRemaining: Vec3; tStart: number; label: string; fired?: boolean } | null;
  status: string;              // qué está haciendo (se muestra en la cabina)
  /** Aproximación sin captura: retrocede hasta pasar el punto de espera antes de volver a intentar. */
  retreat?: boolean;
}

export const newAutopilot = (): AutopilotState => ({ point: 'hold', trans: 'off', holdQ: null, customDir: null, burn: null, status: 'Mantener actitud' });

/** Contexto de navegación estimada que el asistente necesita (calculado por la simulación desde el MODELO). */
export interface NavContext {
  vRelRef: Vec3; rRelRef: Vec3;          // respecto del cuerpo de referencia elegido
  /** Objetivo relativo a la nave (estimado). En una estación: el eje del puerto, su velocidad angular inercial `omega`
   *  (el eje mira en sentido opuesto al cuerpo que orbita y gira con la órbita) y la distancia `arm` del centro al puerto. */
  target: { rRel: Vec3; vRel: Vec3; portAxis?: Vec3; omega?: Vec3; arm?: number } | null;
  nodeDir: Vec3 | null;                  // dirección inercial del Δv de la maniobra
  /** Unitario hacia la estrella (para la sombra del tanque); null en tránsito. */
  starDir?: Vec3 | null;
}

const LABEL: Record<PointMode, string> = {
  off: 'Manual', hold: 'Mantener actitud', killrot: 'Cancelar rotación', prograde: 'Prógrado', retrograde: 'Retrógrado',
  normal: 'Normal', antinormal: 'Antinormal', radialout: 'Radial afuera', radialin: 'Radial adentro', target: 'Hacia el objetivo',
  antitarget: 'Opuesto al objetivo', node: 'Vector de maniobra', custom: 'Dirección elegida', sombra: 'Sombra del tanque (popa al Sol)',
};

/** Ley de control de actitud: velocidad angular deseada limitada por la autoridad disponible. */
/** fast: giro urgente (encendido ya debido) con ayuda del RCS, hasta ≈ 2 °/s; si no, sólo CMG a ≈ 0,46 °/s. */
function attitudeTo(s: ShipState, target: Quat, fast = false): Vec3 {
  const e = qErrorBody(s.q, target);
  const I = inertia(s);
  const tauMax = v3(2 * SHIP.rcs.thrust * SHIP.rcs.armRoll + SHIP.wheels.torque, 2 * SHIP.rcs.thrust * SHIP.rcs.armPitchYaw + SHIP.wheels.torque, 2 * SHIP.rcs.thrust * SHIP.rcs.armPitchYaw + SHIP.wheels.torque);
  const out = v3();
  // prealimentación giroscópica: compensa ω × (Iω + h_ruedas) (acoplamiento con los CMG)
  const ff = cross(s.w, add(inertiaMul(I, s.w), s.hw));
  for (const ax of ['x', 'y', 'z'] as const) {
    const alpha = ((fast ? tauMax[ax] : SHIP.wheels.torque) / I[ax]) * (fast ? 0.4 : 0.6);
    const ang = e[ax];
    // perfil de velocidad de frenado óptimo: ω* = sign(e)·√(2α|e|), con banda lineal cerca de cero
    let wDes = Math.sign(ang) * Math.min(Math.sqrt(2 * alpha * Math.abs(ang)), Math.abs(ang) * 0.5);
    const wMax = fast ? 0.035 : 0.008;   // ≈2 °/s con RCS (urgente) · ≈0,46 °/s con CMG, sin hidracina
    wDes = clamp(wDes, -wMax, wMax);
    const err = wDes - s.w[ax];
    // banda muerta: las ruedas sostienen la actitud fina; evita el traqueteo del RCS
    if (Math.abs(ang) < 3e-4 && Math.abs(s.w[ax]) < 2e-5) { out[ax] = 0; continue; }
    // los asistentes giran con los CMG; el RCS sólo entra si la rotación es grande (|ω| > 0,6 °/s) o al desaturar
    const cap = fast || Math.abs(s.w[ax]) > 0.0105 ? tauMax[ax] : SHIP.wheels.torque * 0.95;
    const tauNeed = clamp((err * I[ax]) / 2.5 + ff[ax], -cap, cap);
    out[ax] = clamp(tauNeed / tauMax[ax], -1, 1);
  }
  return out;
}

/**
 * Tiempo (s) que tarda el asistente en llevar la proa hacia dir con los CMG, sin hidracina: el perfil de `attitudeTo`
 * (aceleración 0,6·τ/I alrededor del eje de mayor inercia, hasta ≈ 0,46 °/s), más medio minuto para asentarse. Para
 * armar un encendido con tiempo de girar: si no, el giro urgente con el RCS cuesta hidracina (en la Albatros, ≈ 200 kg
 * por media vuelta). Sobre rieles el giro ya no es gratis.
 */
export function slewTime(s: ShipState, dir: Vec3): number {
  if (!(len(dir) > 0)) return 0;
  const ang = Math.acos(clamp(dot(qRotate(s.q, v3(1, 0, 0)), norm(dir)), -1, 1));
  const I = inertia(s), alpha = (0.6 * SHIP.wheels.torque) / Math.max(I.y, I.z), wMax = 0.008;
  const tAcc = wMax / alpha;
  return (ang < wMax * tAcc ? 2 * Math.sqrt(ang / alpha) : ang / wMax + tAcc) + 30;
}

function killRotation(s: ShipState): Vec3 {
  const I = inertia(s);
  const tauMax = v3(2 * SHIP.rcs.thrust * SHIP.rcs.armRoll + SHIP.wheels.torque, 2 * SHIP.rcs.thrust * SHIP.rcs.armPitchYaw + SHIP.wheels.torque, 2 * SHIP.rcs.thrust * SHIP.rcs.armPitchYaw + SHIP.wheels.torque);
  const ff = cross(s.w, add(inertiaMul(I, s.w), s.hw));
  const k = (w: number, i: number, tm: number, f: number) => (Math.abs(w) < 1e-5 ? 0 : clamp((-w * i / 2 + f) / tm, -1, 1));
  return v3(k(s.w.x, I.x, tauMax.x, ff.x), k(s.w.y, I.y, tauMax.y, ff.y), k(s.w.z, I.z, tauMax.z, ff.z));
}

/** Dirección inercial a la que apunta la proa en cada asistente de apuntado (null si no tiene o no hay referencia). */
function pointDir(ap: AutopilotState, nav: NavContext): Vec3 | null {
  switch (ap.point) {
    case 'prograde': return nav.vRelRef;
    case 'retrograde': return scale(nav.vRelRef, -1);
    case 'normal': return cross(nav.rRelRef, nav.vRelRef);
    case 'antinormal': return scale(cross(nav.rRelRef, nav.vRelRef), -1);
    case 'radialout': return nav.rRelRef;
    case 'radialin': return scale(nav.rRelRef, -1);
    case 'target': return nav.target ? nav.target.rRel : null;
    case 'antitarget': return nav.target ? scale(nav.target.rRel, -1) : null;
    case 'node': return nav.nodeDir;
    case 'custom': return ap.customDir;
    case 'sombra': return nav.starDir ? scale(nav.starDir, -1) : null;
    default: return null;
  }
}

/**
 * Orientación que persigue el asistente de apuntado (la misma que `autopilotControls`, sin la alineación fina del
 * acople): la proa a la dirección pedida y +Z hacia la normal de la órbita; en «mantener», la orientación fijada. null si
 * el asistente no fija una orientación (anular la rotación, manual, sin referencia o «mantener» sin fijar todavía).
 */
export function pointTarget(ap: AutopilotState, nav: NavContext): Quat | null {
  const dir = pointDir(ap, nav);
  if (dir && len(dir) > 1e-9) {
    const up = norm(cross(nav.rRelRef, nav.vRelRef));
    return qLookAt(norm(dir), len(up) > 0.1 ? up : v3(0, 0, 1));
  }
  return ap.point === 'hold' ? ap.holdQ : null;
}

/** Combina la entrada del piloto con los asistentes. El piloto siempre puede intervenir. */
export function autopilotControls(ap: AutopilotState, s: ShipState, pilot: Controls, nav: NavContext, t: number, dt: number): Controls {
  const out: Controls = { rot: { ...pilot.rot }, trans: { ...pilot.trans }, throttle: pilot.throttle };
  const pilotRot = len(pilot.rot) > 0.01;
  let status = '';

  // ── actitud ──
  let dir = pointDir(ap, nav);
  const up = norm(cross(nav.rRelRef, nav.vRelRef));
  if (pilotRot) {
    ap.holdQ = null;
    status = 'Piloto en control de rotación';
  } else if (dir && len(dir) > 1e-9) {
    // aproximación al puerto: en los últimos 150 m la proa va paralela al eje del puerto (no apuntando al puerto) y con
    // el mismo balanceo que la nave acoplada; la traslación la hace el RCS (así la nariz no se desplaza al corregir)
    const dockAlign = ap.point === 'target' && ap.trans === 'approach' && !!nav.target?.portAxis && len(nav.target.rRel) < 150;
    if (dockAlign) dir = scale(norm(nav.target!.portAxis!), -1);
    const tq = dockAlign ? qLookAt(norm(dir), v3(0, 0, 1)) : qLookAt(norm(dir), len(up) > 0.1 ? up : v3(0, 0, 1));
    // encendido ya debido y la proa todavía lejos del vector: giro rápido con RCS (no se pierde tiempo derivando)
    const urgent = ap.point === 'node' && !!ap.burn?.active && t >= ap.burn.tStart - 20;
    out.rot = attitudeTo(s, tq, urgent);
    const errDeg = len(qErrorBody(s.q, tq)) * 57.3;
    status = `${LABEL[ap.point]} (error ${errDeg.toFixed(1)}°)`;
  } else if (ap.point === 'hold') {
    if (!ap.holdQ && len(s.w) < 0.002) ap.holdQ = { ...s.q };
    out.rot = ap.holdQ ? attitudeTo(s, ap.holdQ) : killRotation(s);
    status = ap.holdQ ? 'Mantener actitud' : 'Cancelando rotación para fijar actitud';
  } else if (ap.point === 'killrot') {
    out.rot = killRotation(s);
    status = len(s.w) < 1e-4 ? 'Rotación cancelada' : `Cancelando rotación (${(len(s.w) * 57.3).toFixed(2)} °/s)`;
  } else if (ap.point !== 'off') {
    out.rot = killRotation(s);
    status = `${LABEL[ap.point]}: sin referencia válida`;
  } else status = 'Manual';

  // ── traslación ──
  if (ap.trans !== 'off' && nav.target && len(pilot.trans) < 0.01) {
    const m = shipMass(s);
    const fMax = v3(SHIP.rcs.thrust * SHIP.rcs.perAxisFwd, SHIP.rcs.thrust * SHIP.rcs.perAxis, SHIP.rcs.thrust * SHIP.rcs.perAxis);
    let aWant = v3();
    if (ap.trans === 'matchvel') {
      // anular la velocidad relativa al objetivo (marco inercial → nave)
      aWant = scale(nav.target.vRel, 1 / 4); // constante de tiempo 4 s
      status += ` · Igualando velocidad (${len(nav.target.vRel).toFixed(2)} m/s)`;
    } else if (ap.trans === 'approach' || ap.trans === 'station') {
      const fwdNow = qRotate(s.q, v3(1, 0, 0));
      const alignErr = nav.target.portAxis ? Math.acos(clamp(-dot(fwdNow, norm(nav.target.portAxis)), -1, 1)) * 57.2958 : 0;
      const g = approachGuidance(nav.target.rRel, nav.target.vRel, nav.target.portAxis ?? null, ap.trans === 'station', alignErr, !!ap.retreat, nav.target.omega ?? null, nav.target.arm ?? 0);
      ap.retreat = g.retreat;
      aWant = g.aWant;
      status += ` · ${g.label}`;
    }
    const aBody = qRotateInv(s.q, aWant);
    out.trans = v3(clamp((aBody.x * m) / fMax.x, -1, 1), clamp((aBody.y * m) / fMax.y, -1, 1), clamp((aBody.z * m) / fMax.z, -1, 1));
    if (len(aWant) < 0.0005) out.trans = v3();
  }

  // ── ejecución de maniobra ──
  if (ap.burn?.active) {
    const dvLeft = ap.burn.dvRemaining;
    const fwd = qRotate(s.q, v3(1, 0, 0));
    const aligned = dot(norm(dvLeft), fwd);
    const m = shipMass(s);
    const aMax = SHIP.main.thrust / m;
    const remaining = len(dvLeft);
    if (t >= ap.burn.tStart && aligned > 0.996) {
      out.throttle = clamp(remaining / (aMax * Math.max(dt, 0.05)) , 0.02, 1);
      ap.burn.fired = true;
      if (remaining < 0.05) { ap.burn.active = false; out.throttle = 0; ap.point = 'hold'; ap.holdQ = null; status += ' · Maniobra completada'; }
      else status += ` · Encendido: faltan ${remaining.toFixed(1)} m/s`;
    } else if (t < ap.burn.tStart) {
      status += ` · Encendido en ${(ap.burn.tStart - t).toFixed(0)} s`;
    } else if (ap.burn.fired && ap.point !== 'node' && remaining < 2) {
      // sin un asistente que siga el vector, el residuo del final (el error de apuntado acumulado: 0,003° en 2,5 km/s
      // son 0,13 m/s de costado) queda fuera del eje y nada lo vuelve a alinear: antes la maniobra quedaba activa para
      // siempre, «alineando». Se da por terminada y se informa lo que falta
      status += ` · Maniobra completada (quedan ${remaining.toFixed(1)} m/s fuera del eje)`;
      ap.burn.active = false; ap.burn.dvRemaining = v3();
    } else status += ` · Alineando para encender (${(Math.acos(clamp(aligned, -1, 1)) * 57.3).toFixed(1)}°)`;
  }
  ap.status = status;
  return out;
}

/** Perfil de velocidad de cierre: ≤ 1 m/s lejos (cada m/s de RCS cuesta ~34 kg de hidracina), 0,1 m/s a 4 m. */
const closeSpeed = (d: number) => clamp(0.05 * Math.sqrt(Math.max(0, d)), 0.04, 1.0);
const CORRIDOR = 1000; // m: entrada del corredor sobre el eje del puerto
const HOLD = 12;       // m: punto de espera antes del contacto final

/**
 * Guiado de aproximación al puerto (o mantenimiento de estación a 30 m sobre su eje).
 * rRel: puerto − nariz; vRel: v_objetivo − v_nave; axis: eje del puerto hacia afuera.
 * Corredor cónico: fuera del cono la nave va primero a un punto de espera sobre el eje (sin cruzar la estación);
 * dentro, cierra a lo largo del eje corrigiendo la deriva lateral con una velocidad acotada.
 *
 * El corredor está fijo al eje del puerto, que gira con la órbita de la estación a `omega` (rad/s, inercial): las
 * velocidades se comparan en ese marco rotante. Un punto del eje a una distancia x del centro se mueve de costado a
 * ω·x: en Umbral (órbita de un día) son 0,07 m/s a 1 km, pero a 400 km de Marte (órbita de 2 h) son 0,9 m/s, tanto como
 * la velocidad de cierre: medida en el marco inercial, la nave no podía quedarse en el corredor. `arm` es la distancia
 * del centro de la estación al puerto (vRel es la del centro).
 */
export function approachGuidance(rRel: Vec3, vRel: Vec3, portAxis: Vec3 | null, station: boolean, alignErr = 0, retreating = false, omega: Vec3 | null = null, arm = 0): { aWant: Vec3; label: string; phase: string; retreat: boolean } {
  const axis = portAxis ? norm(portAxis) : norm(scale(rRel, -1));
  const p = scale(rRel, -1);                      // nave relativa al puerto
  const along = dot(p, axis);
  const lat = sub(p, scale(axis, along));
  const latD = len(lat);
  // velocidad de la nave relativa al punto del marco rotante donde está (sin rotación: relativa al objetivo)
  const vShip = omega ? sub(scale(vRel, -1), cross(omega, add(p, scale(axis, arm)))) : scale(vRel, -1);
  let vDes: Vec3, phase: string, retreat = retreating;
  if (station) {
    const e = sub(scale(axis, 30), p);
    vDes = scale(norm(e), closeSpeed(len(e)));
    phase = 'Estación a 30 m';
  } else if (along > -0.5 && along < CORRIDOR * 1.2 && latD < 0.25 * along + 3) {
    // en el corredor: cerrar sobre el eje, centrando el desvío lateral con más fuerza cerca del puerto
    const kLat = along < 30 ? 0.25 : 0.1;
    const latV = latD > 1e-6 ? scale(norm(lat), -Math.min(kLat * latD, 0.5)) : v3();
    // punto de espera a 12 m: no se entra hasta estar centrado (< 0,3 m) y alineado (< 2°); ya adentro se tolera un poco más
    const committed = along < HOLD - 1;
    const ready = committed ? latD < 0.6 && alignErr < 4 : latD < 0.3 && alignErr < 2;
    let vAx: number;
    // sin captura en el plano del puerto: retroceder hasta pasar el punto de espera (no sólo hasta 0,8 m, que dejaba a
    // la nave entrando y saliendo a centímetros del anillo sin fin) y desde ahí volver a intentar
    if (along < 0.15) retreat = true;   // llegó al anillo y no hubo captura (velocidad o ángulo fuera de tolerancia)
    if (retreat && along > HOLD + 1) retreat = false;
    if (retreat) { vAx = clamp(0.03 * (HOLD + 2 - along), 0.06, 0.15); phase = 'Sin captura: retroceso al punto de espera'; }
    else if (along < HOLD + 2 && !ready) { vAx = clamp((HOLD - along) * 0.05, -0.05, 0.05); phase = `Espera a ${HOLD} m: centrando y alineando (${alignErr.toFixed(1)}°)`; }
    else { vAx = -closeSpeed(along); phase = committed ? 'Contacto final' : 'En el corredor'; }
    vDes = add(scale(axis, vAx), latV);
  } else if (along < 100 && latD < 300) {
    // detrás o al costado de la estación: abrirse antes de subir al eje (no cruzar la estación)
    const wp = add(scale(latD > 1 ? norm(lat) : anyPerpTo(axis), 300), scale(axis, Math.max(along, 150)));
    const e = sub(wp, p);
    vDes = scale(norm(e), closeSpeed(len(e)));
    phase = 'Rodeando la estación';
  } else {
    // lejos: en línea recta a la entrada del corredor (sin frenar en ella)
    const entry = scale(axis, Math.min(CORRIDOR, Math.max(150, along)));
    const e = sub(entry, p);
    vDes = scale(norm(e), closeSpeed(len(e) + dot(entry, axis)));
    phase = 'Hacia el corredor';
  }
  if (station || along > CORRIDOR * 1.2) retreat = false;
  const aWant = scale(sub(vDes, vShip), 1 / 6);
  const label = `${phase}: ${len(rRel) < 1e4 ? len(rRel).toFixed(1) + ' m' : (len(rRel) / 1e3).toFixed(1) + ' km'}, eje ${along.toFixed(0)} m, lateral ${latD.toFixed(1)} m, v rel ${len(vShip).toFixed(2)} m/s`;
  return { aWant, label, phase, retreat };
}

function anyPerpTo(a: Vec3): Vec3 {
  const t = Math.abs(a.x) < 0.9 ? v3(1, 0, 0) : v3(0, 1, 0);
  return norm(cross(a, t));
}

/** Descuenta del Δv pendiente la aceleración propia medida (IMU) durante dt. */
export function consumeBurn(ap: AutopilotState, accelInertial: Vec3, dt: number) {
  if (!ap.burn?.active) return;
  const done = scale(accelInertial, dt);
  const left = sub(ap.burn.dvRemaining, done);
  // terminar cuando ya no queda Δv en la dirección del empuje (lo perpendicular residual no justifica girar)
  if (dot(left, accelInertial) <= 0 || len(left) < 0.2) { ap.burn.dvRemaining = v3(); ap.burn.active = false; ap.point = 'hold'; ap.holdQ = null; return; }
  ap.burn.dvRemaining = left;
}

/** Duración estimada de un encendido de Δv con el motor principal (Tsiolkovsky). */
export function burnDuration(s: ShipState, dv: number): number {
  const m0 = shipMass(s);
  const ve = SHIP.main.isp * 9.80665;
  const m1 = m0 * Math.exp(-dv / ve);
  return ((m0 - m1) * ve) / SHIP.main.thrust;
}

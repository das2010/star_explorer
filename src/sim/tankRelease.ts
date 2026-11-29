// Liberación de los tanques desmontables de la Albatros. No se sueltan solos al vaciarse: quedan acoplados (con su
// estructura como masa muerta) hasta que el piloto —o el piloto IA, si se lo permiten los ajustes— los suelta. También
// se puede soltar un par con LH₂ (su propulsante se va con él): se elige el par en el panel del techo o en SISTEMAS.
// La secuencia es la de una separación real de cargas o etapas, con piezas reutilizables (el brazo del depósito acopla
// tanques nuevos en los mismos puntos):
//   1 · cierre de las válvulas de aislamiento del tanque y purga de la línea (el gas residual se ventea) ........ 20 s
//   2 · desconexión de los acoples de la línea de LH₂ (de rotura seca: no derraman) ............................ 15 s
//   3 · apertura de los cierres motorizados de las bandas de los tres cuadros .................................. 10 s
//   4 · separación: resortes de empuje de cada cuadro dan ≈ 0,4 m/s hacia afuera y el tanque se aleja girando despacio
// Siempre de a pares opuestos (puestos 2j y 2j+1 de la cuna: el centro de masa no se corre del eje del empuje). Con el
// motor encendido no se puede (la aceleración traba los cierres y el tanque golpearía la cuna): si arranca a mitad de la
// secuencia, se interrumpe y los cierres vuelven a trabarse.
import type { Simulation } from './simulation.ts';
import type { ShipState } from '../ship/ship.ts';
import { SHIP } from '../ship/config.ts';
import { shipMass } from '../ship/ship.ts';
import { qRotate } from '../core/quat.ts';
import { add, scale, v3 } from '../core/vec3.ts';

/** Un tanque con menos que esto se considera vacío (gas residual que se ventea en la purga). */
export const TANK_RESIDUAL = 50;
/** Velocidad de separación que dan los resortes (m/s). */
export const SEPARATION_V = 0.4;
const STEPS = [
  { at: 0, text: (d: string) => `Liberación de ${d}: cierro sus válvulas de aislamiento y purgo las líneas (se ventea el gas residual).` },
  { at: 20, text: () => 'Acoples de las líneas de LH₂ desconectados (rotura seca, sin derrame).' },
  { at: 35, text: () => 'Cierres de las bandas abiertos en los tres cuadros.' },
  { at: 45, text: (d: string) => `Separación: los resortes de empuje alejan ${d} a ${SEPARATION_V.toFixed(1).replace('.', ',')} m/s. Centro de masa en el eje.` },
] as const;
export const RELEASE_DURATION = STEPS[STEPS.length - 1].at;

/** Puesto físico de la cuna (0…11) de cada tanque acoplado, en el orden de `tanks` (el motor vacía desde el final). */
export function tankSlotsOf(s: ShipState): number[] {
  const T = s.tanks ?? [];
  if (!s.tankSlots || s.tankSlots.length !== T.length) s.tankSlots = T.map((_, i) => i);
  return s.tankSlots;
}
/** Índices (en `tanks`) de los tanques acoplados del par j (puestos 2j y 2j+1). */
export function pairIdx(s: ShipState, j: number): number[] {
  const sl = tankSlotsOf(s), out: number[] = [];
  sl.forEach((p, i) => { if (p >> 1 === j) out.push(i); });
  return out;
}
const isEmpty = (s: ShipState, i: number) => (s.tanks ?? [])[i] <= TANK_RESIDUAL;
/** Pares completos con los dos tanques vacíos (los que suelta SOLTAR PAR sin elegir y el piloto IA). */
export function emptyPairs(s: ShipState): number[] {
  const out: number[] = [];
  for (let j = 0; j < SHIP.dropTank.slots / 2; j++) { const ix = pairIdx(s, j); if (ix.length === 2 && ix.every(i => isEmpty(s, i))) out.push(j); }
  return out;
}
/** Tanques vacíos acoplados. */
export const emptyCount = (s: ShipState) => (s.tanks ?? []).filter(t => t <= TANK_RESIDUAL).length;
/** Lo que se soltaría ahora: el par elegido (con o sin LH₂) o, sin elegir, los pares vacíos. */
export function releaseSet(sim: Simulation): { pairs: number[]; lh2: number } {
  const s = sim.ship, sel = sim.tankSel;
  const pairs = sel !== null && sel !== undefined && pairIdx(s, sel).length ? [sel] : emptyPairs(s);
  const lh2 = pairs.flatMap(j => pairIdx(s, j)).reduce((a, i) => a + (s.tanks ?? [])[i], 0);
  return { pairs, lh2 };
}
/** Cuántos tanques soltaría SOLTAR PAR ahora. */
export const releasable = (sim: Simulation) => releaseSet(sim).pairs.reduce((a, j) => a + pairIdx(sim.ship, j).length, 0);
/** Descripción para los mensajes: «el par 3 (con 46 t de LH₂)», «4 tanques vacíos (pares 5 y 6)». */
export function releaseText(sim: Simulation): string {
  const { pairs, lh2 } = releaseSet(sim), n = releasable(sim);
  const which = pairs.length === 1 ? `el par ${pairs[0] + 1}` : `los pares ${pairs.slice(0, -1).map(j => j + 1).join(', ')} y ${pairs[pairs.length - 1] + 1}`;
  return lh2 > TANK_RESIDUAL * n ? `${which} (${n} tanques con ${(lh2 / 1e3).toFixed(1).replace('.', ',')} t de LH₂, que se pierden)` : `${which} (${n} tanques vacíos)`;
}

/** Por qué no se pueden soltar ahora (o null). */
export function releaseBlocker(sim: Simulation): string | null {
  const s = sim.ship;
  if (!SHIP.dropTank.slots) return `la ${SHIP.name} no lleva tanques desmontables`;
  if (s.tankRelease) return 'ya hay una liberación en curso';
  if (!(s.tanks ?? []).length) return 'no quedan tanques acoplados';
  if (!releaseSet(sim).pairs.length) return emptyCount(s) ? 'ningún par está vacío del todo (un vacío espera a su par opuesto); para soltar uno con LH₂, elegí el par' : 'no hay tanques vacíos; para soltar un par con LH₂, elegilo';
  if (s.docked) return 'acoplada: el brazo del depósito cambia los tanques';
  if (s.systemId === 'transito' || sim.warp.phase !== 'idle') return 'el motor de pliegue está activo';
  if ((sim.lastAct?.thrustMain ?? 0) > 0) return 'el motor principal está encendido';
  if (sim.ap.burn?.active && sim.ap.burn.tStart - sim.t < RELEASE_DURATION + 60) return 'hay un encendido programado antes de que termine la secuencia';
  return null;
}

/** Empieza la secuencia (manual o del piloto IA). Devuelve el motivo si no se puede. */
export function startTankRelease(sim: Simulation, byAi = false): string | null {
  const why = releaseBlocker(sim);
  if (why) return why;
  const s = sim.ship, { pairs, lh2 } = releaseSet(sim), sl = tankSlotsOf(s);
  const slots = pairs.flatMap(j => pairIdx(s, j).map(i => sl[i]));
  const desc = releaseText(sim);
  s.tankRelease = { slots, t0: sim.t, step: 0, desc, lh2 };
  sim.tankSel = null;
  sim.say(lh2 > TANK_RESIDUAL * slots.length ? 'aviso' : 'info', `${byAi ? 'Piloto IA: ' : ''}${STEPS[0].text(desc)}`);
  return null;
}

/** Avanza la secuencia en curso y los tanques ya soltados (cada paso de la simulación, de h segundos). */
export function stepTankRelease(sim: Simulation, h = 0) {
  const s = sim.ship, r = s.tankRelease;
  if (s.jettisoned?.length) {
    s.jettisoned = s.jettisoned.filter(j => sim.t - j.t < 900);
    // un tanque suelto es un cuerpo libre: siente la misma gravedad que la nave (en unos km, la diferencia es despreciable)
    // pero no el empuje de ella. Lo que se aparta es la integral de la aceleración no gravitatoria de la nave, con signo
    // contrario: con los reactores encendidos, la nave acelera y los tanques quedan atrás
    const act = sim.lastAct, m = shipMass(s);
    const a = act && h > 0 ? qRotate(s.q, scale(act.forceBody, 1 / m)) : v3();
    for (const j of s.jettisoned) { j.dv = add(j.dv, scale(a, -h)); j.dp = add(j.dp, scale(j.dv, h)); }
  }
  if (!r) return;
  if ((sim.lastAct?.thrustMain ?? 0) > 0 || s.docked) {
    s.tankRelease = null;
    sim.say('aviso', 'Liberación de tanques interrumpida: el motor principal se encendió. Los cierres vuelven a trabarse y las válvulas se abren de nuevo.');
    return;
  }
  const el = sim.t - r.t0;
  while (r.step < STEPS.length - 1 && el >= STEPS[r.step + 1].at) {
    r.step++;
    if (r.step < STEPS.length - 1) sim.say('info', STEPS[r.step].text(r.desc));
  }
  if (r.step === STEPS.length - 1) {
    const T = s.tanks ?? [], sl = tankSlotsOf(s);
    const keep = sl.map((p, i) => [p, i] as const).filter(([p]) => !r.slots.includes(p));
    s.tanks = keep.map(([, i]) => T[i]); s.tankSlots = keep.map(([p]) => p);
    s.jettisoned = [...(s.jettisoned ?? []), ...r.slots.map(slot => ({ slot, t: sim.t, q0: { ...s.q }, dp: v3(), dv: v3() }))];
    s.tankRelease = null;
    sim.say('info', `${STEPS[STEPS.length - 1].text(r.slots.length === 2 ? 'los dos tanques' : `los ${r.slots.length} tanques`)} Quedan ${s.tanks.length} acoplados.`);
  }
}

/** El piloto IA suelta los pares vacíos cuando no hay un encendido cerca (si los ajustes se lo permiten). */
export function aiTankRelease(sim: Simulation) {
  if (sim.settings.aiReleaseTanks === false || !sim.ai.active || sim.ship.tankRelease || !emptyPairs(sim.ship).length) return;
  if (sim.ap.burn?.active && sim.ap.burn.tStart - sim.t < 900) return;
  const sel = sim.tankSel; sim.tankSel = null;          // la IA suelta sólo vacíos: no toca la elección del piloto
  startTankRelease(sim, true);
  sim.tankSel = sel !== null && sel !== undefined && pairIdx(sim.ship, sel).length ? sel : null;
}

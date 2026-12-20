// Plan de saltos de un viaje entre estrellas: lo que la CARTA muestra apenas se elige un destino, para que el piloto no
// tenga que calcularlo a mano. Por tramo: distancia, velocidad efectiva, tránsito (R1), dispersión de la salida (R7) y
// energía (R6, R11); antes del primer salto, la salida de la zona de marea (R3a) mientras se carga el acumulador.
// Es una ESTIMACIÓN con las mismas reglas que usa el piloto IA (sim/voyage.ts): el plan real de cada salto se resuelve
// con el modelo al armarlo (solveWarp), y el enfriado del anillo depende de la temperatura de entonces.
import { WARP } from '../ship/config.ts';
import { exitSigma } from '../ship/warp.ts';
import { YEAR, LY } from '../core/units.ts';
import type { RouteLeg } from './route.ts';

/** Nivelación típica que el piloto IA reserva para cada salto (≈ 5,6 kJ/kg: 0,4 GJ con las 72 t de la Golondrina). */
export const LEVELING_J_PER_KG = 5.6e3;
/** Energía que el piloto IA junta antes de formar: la formación, otra para poder abortar (R9) y la nivelación (R4). */
export const jumpEnergyNeed = (mass: number) => 2 * WARP.formationEnergy + LEVELING_J_PER_KG * mass;
/** Energía que se gasta en un salto sin abortar: la formación y la nivelación típica (se repone en la escala). */
export const jumpEnergyUsed = (mass: number) => WARP.formationEnergy + LEVELING_J_PER_KG * mass;

export interface TidalEscape {
  body: string;        // cuerpo cuya marea impide formar el campo
  rTidal: number;      // m: radio donde τ baja al límite (con el margen del piloto IA)
  dv: number;          // m/s del encendido prógrado (0 si la órbita ya sale sola)
  t: number;           // s hasta cruzar el límite (encendido y subida)
  carry?: boolean;     // en lugar de la marea, sale de la esfera del planeta (viaje con la velocidad orbital)
}

export interface JumpPlanInput {
  legs: RouteLeg[];
  fromName: string;
  vEffC: number;          // velocidad efectiva con que el piloto IA prueba primero (la que el reactor sostiene solo)
  mass: number;           // kg
  accumulator: number;    // J a bordo ahora
  chargeRate: number;     // W netos que entran al acumulador
  exhaustV: number;       // m/s del motor principal (para el LH₂ de la salida)
  escape: TidalEscape | null;
  supplies: number;       // días de soporte vital a bordo
}

export interface JumpLegPlan {
  from: string; to: string; starId: string;
  dLy: number; vEffC: number;
  tTransit: number;       // s, con la formación (90 s)
  sigma: number;          // m: dispersión de la salida por el campo (R7), sin el error del modelo
  prep: number;           // s de preparación antes de formar (salida de la marea y carga del acumulador)
}

export interface JumpPlan {
  legs: JumpLegPlan[];
  hops: number;
  stops: string[];         // escalas (sin el destino)
  totalLy: number;
  maxLegLy: number;
  rangeLy: number;         // alcance útil por tramo
  energyNeed: number;      // J que se cargan antes de cada salto
  energyUsed: number;      // J que se gastan en cada salto
  energyTotal: number;     // J gastados en todo el viaje (los genera el reactor: no consume propulsante)
  charge0: number;         // s para la primera carga, desde lo que hay a bordo
  escape: TidalEscape | null;
  lh2: number;             // kg de LH₂ para la salida de la marea
  tTransit: number;        // s en tránsito, sumados
  tPrep: number;           // s de preparación, sumados
  tTotal: number;          // s desde la orden hasta salir del último pliegue (sin enfriar el anillo)
  supplies: number;        // días a bordo
  suppliesOk: boolean;
}

export function planJumps(o: JumpPlanInput): JumpPlan {
  const need = jumpEnergyNeed(o.mass), used = jumpEnergyUsed(o.mass);
  const rate = Math.max(1, o.chargeRate);
  const charge0 = Math.max(0, need - o.accumulator) / rate;
  const recharge = Math.min(need, used) / rate;
  const legs: JumpLegPlan[] = [];
  let from = o.fromName, tTransit = 0, tPrep = 0, maxLeg = 0;
  o.legs.forEach((l, i) => {
    const d = l.dLy * LY, tt = l.dLy / o.vEffC * YEAR + WARP.formationTime;
    // el primer salto: la carga va en paralelo con la salida de la marea; en cada escala se repone lo gastado
    const prep = i === 0 ? Math.max(charge0, o.escape?.t ?? 0) : recharge;
    legs.push({ from, to: l.name, starId: l.starId, dLy: l.dLy, vEffC: o.vEffC, tTransit: tt, sigma: exitSigma(d, o.vEffC), prep });
    tTransit += tt; tPrep += prep; maxLeg = Math.max(maxLeg, l.dLy); from = l.name;
  });
  const dv = o.escape?.dv ?? 0;
  const lh2 = dv > 0 ? o.mass * (1 - Math.exp(-dv / o.exhaustV)) : 0;
  const tTotal = tTransit + tPrep;
  return {
    legs, hops: legs.length, stops: legs.slice(0, -1).map(l => l.to),
    totalLy: o.legs.reduce((a, l) => a + l.dLy, 0), maxLegLy: maxLeg, rangeLy: WARP.maxRangeLy * 0.96,
    energyNeed: need, energyUsed: used, energyTotal: used * legs.length, charge0,
    escape: o.escape, lh2, tTransit, tPrep, tTotal,
    supplies: o.supplies, suppliesOk: tTotal / 86_400 < o.supplies,
  };
}

/** Tiempo para subir de `r0` a `r1` por una órbita de periastro `rp` y apoastro `ra` (desde el periastro, cónica). */
export function climbTime(mu: number, rp: number, ra: number, r0: number, r1: number): number {
  if (!(ra > rp) || r1 > ra) return Infinity;
  const a = (rp + ra) / 2, e = (ra - rp) / (ra + rp), n = Math.sqrt(mu / (a * a * a));
  const tOf = (r: number) => { const E = Math.acos(Math.max(-1, Math.min(1, (1 - Math.min(r, ra) / a) / e))); return (E - e * Math.sin(E)) / n; };
  return Math.max(0, tOf(r1) - tOf(Math.max(rp, r0)));
}

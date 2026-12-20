// Operación de una estación desde su sala de mando: lo que la tripulación de la Golondrina puede ordenar en la consola
// (propulsores, antena, luces, focos, trasvase de propulsante, pasadas del radar). Vive en sim.flags, así que se guarda
// con la partida; el modelo de la estación, la sala y la simulación lo leen de acá.
import { SOL_SERVICE, serviceId } from '../universe/serviceStations.ts';
import { tankSlotsOf } from './tankRelease.ts';
import type { Simulation } from './simulation.ts';
import type { ShipState } from '../ship/ship.ts';
import { SHIP } from '../ship/config.ts';
import { STATIONS } from '../universe/stations.ts';
import { portFeed, portAfterService } from '../economy/costs.ts';
import { fmtDuration } from '../core/units.ts';

/** Propulsores eléctricos: arcos automáticos de mantenimiento de órbita, encendidos o apagados a mano. */
export type ThrMode = 'auto' | 'on' | 'off';
/** Luces de la sala: 0 noche (rojas, tenues), 1 tenue, 2 día. */
export type LightMode = 0 | 1 | 2;

export interface StationOps {
  thr: ThrMode;
  /** Antena de alta ganancia siguiendo a la Tierra (false: plegada, sin enlace). */
  hga: boolean;
  /** Focos exteriores del puerto. */
  floods: boolean;
  lights: LightMode;
  /** Trasvase desde el depósito de la estación a la nave acoplada. */
  feedLH2: boolean; feedN2H4: boolean;
  /** Fin de la pasada del radar en curso (tiempo de simulación, s; 0: ninguna). */
  sarT: number;
  /** Depósito de la estación (kg). */
  lh2: number; n2h4: number;
  /** Depósitos de combustible: tanques desmontables llenos disponibles y cambio de tanques en curso. */
  tanks: number; swap: boolean; swapT: number;
}

/** Depósitos: Selene produce LH₂ con el hielo de los cráteres polares (lo usa el módulo de descenso); Umbral es el
 *  depósito de la expedición. */
export const DEPOT: Record<string, { lh2: number; n2h4: number; tanks?: number }> = {
  selene: { lh2: 120_000, n2h4: 2_400 },
  umbral: { lh2: 400_000, n2h4: 8_000 },
  // depósitos de los puntos de Lagrange: tanques desmontables llenos y LH₂ para el tanque central
  'dep-tierra': { lh2: 1_500_000, n2h4: 20_000, tanks: 30 },
  'dep-marte': { lh2: 800_000, n2h4: 10_000, tanks: 20 },
  'dep-jupiter': { lh2: 800_000, n2h4: 10_000, tanks: 20 },
  'dep-saturno': { lh2: 800_000, n2h4: 10_000, tanks: 20 },
  'dep-urano': { lh2: 800_000, n2h4: 10_000, tanks: 20 },
  'dep-neptuno': { lh2: 1_000_000, n2h4: 12_000, tanks: 24 },
  // estaciones de servicio en órbita de los planetas y las lunas: LH₂ e hidracina, sin tanques desmontables
  ...Object.fromEntries(SOL_SERVICE.map(([b]) => [serviceId(b), { lh2: 300_000, n2h4: 5_000, tanks: 0 }])),
};
/** Brazo robótico de un depósito: un tanque desmontable cambiado o acoplado cada 30 min. */
export const SWAP_EACH = 1800;
/** Caudales del trasvase (kg/s): el LH₂ por la línea criogénica del puerto (≈ 10 h para llenar la nave), la hidracina
 *  por la de propulsante de actitud. */
export const FEED = { lh2: 0.8, n2h4: 0.02 };
/** Duración de una pasada del radar de apertura sintética (s). */
export const SAR_PASS = 1200;

const key = (id: string, f: string) => `op:${id}:${f}`;

export function stationOps(sim: Simulation, id: string): StationOps {
  const F = sim.flags, d = DEPOT[id] ?? DEPOT.umbral;
  const g = <T>(f: string, def: T): T => (F[key(id, f)] as T | undefined) ?? def;
  return {
    thr: g<ThrMode>('thr', 'auto'), hga: g('hga', true), floods: g('floods', true), lights: g<LightMode>('lights', 2),
    feedLH2: g('feedLH2', false), feedN2H4: g('feedN2H4', false), sarT: g('sarT', 0),
    lh2: g('lh2', d.lh2), n2h4: g('n2h4', d.n2h4),
    tanks: g('tanks', d.tanks ?? 0), swap: g('swap', false), swapT: g('swapT', 0),
  };
}

export function setStationOp<K extends keyof StationOps>(sim: Simulation, id: string, f: K, v: StationOps[K]) {
  sim.flags[key(id, f)] = v as boolean | number | string;
}

const smooth = (x: number, a: number, b: number) => { const k = Math.max(0, Math.min(1, (x - a) / (b - a))); return k * k * (3 - 2 * k); };

/** Empuje de los propulsores eléctricos (0…1): en automático, arcos de ≈ 25 % del tiempo en ciclos de 90 min. */
export function thrustLevel(o: StationOps, t: number): number {
  if (o.thr === 'on') return 1;
  if (o.thr === 'off') return 0;
  return smooth(Math.sin((t / 5400) * Math.PI * 2), 0.45, 0.7);
}

/**
 * Servicios del puerto en cada paso con la nave acoplada: trasvase de LH₂ e hidracina desde el depósito de la
 * estación, hasta llenar los tanques o vaciar el depósito (entonces se corta solo y lo avisa). Lo que pasa por las
 * líneas va a la cuenta de puerto (economy/costs.ts): se factura lo efectivamente transferido.
 */
export function stationService(sim: Simulation, dt: number) {
  const s = sim.ship, id = s.docked;
  if (!id || !STATIONS[id]) return;
  const o = stationOps(sim, id), name = STATIONS[id].short, isDepot = !!STATIONS[id].depot;
  // la estación abastece a la tripulación acoplada: los suministros se reponen (un día neto por día) hasta llenarse; un
  // depósito los carga en módulos (todo el soporte vital de la nave en dos días)
  if (s.supplies < SHIP.life.supplyDays) s.supplies = Math.min(SHIP.life.supplyDays, s.supplies + (isDepot ? (SHIP.life.supplyDays * dt) / (2 * 86400) : (2 * dt) / 86400));
  if (isDepot && o.swap && sim.t >= o.swapT) depotSwapStep(sim, id, o);
  if (o.sarT > 0 && sim.t >= o.sarT) {
    setStationOp(sim, id, 'sarT', 0);
    sim.say('info', `${name}: pasada del radar completa; ${(14 + Math.round((sim.t / 600) % 9))} GB de imágenes en cola para bajar a la Tierra.`);
  }
  if (o.feedLH2) {
    const q = Math.max(0, Math.min(FEED.lh2 * dt, SHIP.lh2Max - s.lh2, o.lh2));
    s.lh2 += q; setStationOp(sim, id, 'lh2', o.lh2 - q);
    portFeed(sim, 'lh2', q);
    if (SHIP.lh2Max - s.lh2 < 0.5 || o.lh2 - q < 0.5) {
      setStationOp(sim, id, 'feedLH2', false);
      sim.say('info', SHIP.lh2Max - s.lh2 < 0.5 ? `Trasvase de LH₂ desde ${name} completo: tanques llenos (${(s.lh2 / 1e3).toFixed(1)} t).` : `El depósito de LH₂ de ${name} se vació; trasvase detenido.`);
    }
  }
  if (o.feedN2H4) {
    const q = Math.max(0, Math.min(FEED.n2h4 * dt, SHIP.hydrazineMax - s.n2h4, o.n2h4));
    s.n2h4 += q; setStationOp(sim, id, 'n2h4', o.n2h4 - q);
    portFeed(sim, 'n2h4', q);
    if (SHIP.hydrazineMax - s.n2h4 < 0.05 || o.n2h4 - q < 0.05) {
      setStationOp(sim, id, 'feedN2H4', false);
      sim.say('info', SHIP.hydrazineMax - s.n2h4 < 0.05 ? `Trasvase de hidracina desde ${name} completo (${s.n2h4.toFixed(0)} kg).` : `El depósito de hidracina de ${name} se vació; trasvase detenido.`);
    }
  }
  // la cuenta de puerto: cotiza lo que empieza y factura lo que terminó
  const o2 = stationOps(sim, id);
  portAfterService(sim, id, o2.feedLH2, o2.feedN2H4, o2.swap);
}

/** Trasvase pedido desde la consola de la nave: empieza (con los chequeos de lo que lo impide) o se detiene. */
export function toggleStationFeed(sim: Simulation, id: string, what: 'lh2' | 'n2h4') {
  const o = stationOps(sim, id), f = what === 'lh2' ? 'feedLH2' : 'feedN2H4', on = what === 'lh2' ? o.feedLH2 : o.feedN2H4, name = what === 'lh2' ? 'LH₂' : 'hidracina';
  if (on) { setStationOp(sim, id, f, false); sim.say('info', `Trasvase de ${name} detenido.`); return; }
  const s = sim.ship, need = what === 'lh2' ? SHIP.lh2Max - s.lh2 : SHIP.hydrazineMax - s.n2h4, rate = what === 'lh2' ? FEED.lh2 : FEED.n2h4;
  if (s.docked !== id) { sim.say('aviso', `Trasvase de ${name}: la nave no está acoplada a ${STATIONS[id]?.short ?? id}.`); return; }
  if (need < (what === 'lh2' ? 0.5 : 0.05)) { sim.say('info', `Trasvase de ${name}: los tanques ya están llenos.`); return; }
  if ((what === 'lh2' ? o.lh2 : o.n2h4) < 0.5) { sim.say('aviso', `Trasvase de ${name}: el depósito de ${STATIONS[id].short} está vacío.`); return; }
  setStationOp(sim, id, f, true);
  sim.say('info', `Trasvase de ${name} desde ${STATIONS[id].short}: ${rate.toLocaleString('es-AR')} kg/s, ${fmtDuration(need / rate)} hasta llenar.`);
}

/**
 * Un paso del brazo robótico de un depósito: acopla un tanque lleno en un lugar libre o cambia uno a medio llenar por uno
 * lleno (el LH₂ que le quedaba vuelve al depósito). Cuando no hay nada más que hacer (o no quedan tanques llenos), para.
 */
export function depotSwapStep(sim: Simulation, id: string, o = stationOps(sim, id)) {
  const s = sim.ship, name = STATIONS[id].short, D = SHIP.dropTank;
  s.tanks ??= [];
  const done = (msg: string) => { setStationOp(sim, id, 'swap', false); sim.say('info', msg); };
  if (!D.slots) { done(`${name}: la ${SHIP.name} no lleva tanques desmontables.`); return; }
  if (o.tanks <= 0) { done(`${name}: no quedan tanques llenos (la nave tiene ${s.tanks.length} de ${D.slots}).`); return; }
  const partial = s.tanks.findIndex(t => t < 0.98 * D.lh2);
  const sl = tankSlotsOf(s);
  if (s.tanks.length < D.slots) {
    // los nuevos van adentro (se vacían últimos)
    const slot = depotSwapSlot(s)!;
    s.tanks.unshift(D.lh2); sl.unshift(slot);
    // un tanque nuevo: su estructura y su LH₂
    portFeed(sim, 'tanks', 1); portFeed(sim, 'tankLh2', D.lh2);
  }
  else if (partial >= 0) {
    // canje: el LH₂ que le quedaba vuelve al depósito; se paga la diferencia
    portFeed(sim, 'tankLh2', D.lh2 - s.tanks[partial]);
    setStationOp(sim, id, 'lh2', o.lh2 + s.tanks[partial]); s.tanks[partial] = D.lh2;
  }
  else { done(`${name}: los ${D.slots} tanques desmontables están llenos.`); return; }
  setStationOp(sim, id, 'tanks', o.tanks - 1);
  setStationOp(sim, id, 'swapT', sim.t + SWAP_EACH);
  const left = s.tanks.filter(t => t >= 0.98 * D.lh2).length;
  if (left >= D.slots) done(`${name}: cambio de tanques completo: ${D.slots} desmontables llenos acoplados (quedan ${o.tanks - 1} en el depósito).`);
}

/**
 * Puesto de la cuna donde trabaja el próximo paso del cambio de tanques (lo usa también el brazo del depósito): con
 * lugar libre, un puesto libre (primero el que completa un par); con la cuna llena, el del primer tanque a medio llenar.
 * null: no hay nada que cambiar.
 */
export function depotSwapSlot(s: ShipState): number | null {
  const D = SHIP.dropTank, T = s.tanks ?? [];
  if (!D.slots) return null;
  const sl = tankSlotsOf(s);
  if (T.length < D.slots) {
    const free = Array.from({ length: D.slots }, (_, p) => p).filter(p => !sl.includes(p));
    return free.find(p => sl.includes(p ^ 1)) ?? free[0] ?? null;
  }
  const partial = T.findIndex(t => t < 0.98 * D.lh2);
  return partial >= 0 ? sl[partial] : null;
}

/** Cambio de tanques en un depósito: empieza (un tanque cada 30 min) o se detiene. */
export function startDepotSwap(sim: Simulation, id: string, on = true) {
  setStationOp(sim, id, 'swap', on);
  if (on) { setStationOp(sim, id, 'swapT', sim.t + SWAP_EACH); sim.say('info', `${STATIONS[id].short}: el brazo robótico empieza a cambiar los tanques desmontables (uno cada ${SWAP_EACH / 60} min).`); }
}

/** Al acoplar en un depósito con el piloto IA: cambio de tanques, carga del central y de la hidracina, sin pedirlo.
 *  Devuelve lo que se pidió, para el mensaje. */
export function depotAutoService(sim: Simulation, id: string): string {
  const s = sim.ship, o = stationOps(sim, id), D = SHIP.dropTank;
  const fullT = (s.tanks ?? []).filter(x => x >= 0.98 * D.lh2).length;
  const parts: string[] = [];
  if (D.slots > 0 && fullT < D.slots && o.tanks > 0) { startDepotSwap(sim, id); parts.push(`el cambio de tanques (${D.slots - fullT} × ${SWAP_EACH / 60} min)`); }
  if (s.lh2 < SHIP.lh2Max - 1 && o.lh2 > 0) { setStationOp(sim, id, 'feedLH2', true); parts.push('la carga del tanque central'); }
  if (s.n2h4 < SHIP.hydrazineMax - 1 && o.n2h4 > 0) { setStationOp(sim, id, 'feedN2H4', true); parts.push('la hidracina'); }
  return parts.length ? ` Pido ${parts.join(', ')}; los suministros se cargan solos.` : '';
}

/** Un trasvase no sigue con la nave desacoplada. */
export function stopFeeds(sim: Simulation, id: string) {
  setStationOp(sim, id, 'feedLH2', false); setStationOp(sim, id, 'feedN2H4', false); setStationOp(sim, id, 'swap', false);
}

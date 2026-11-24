// Operación de una estación desde su sala de mando: lo que la tripulación de la Golondrina puede ordenar en la consola
// (propulsores, antena, luces, focos, trasvase de propulsante, pasadas del radar). Vive en sim.flags, así que se guarda
// con la partida; el modelo de la estación, la sala y la simulación lo leen de acá.
import type { Simulation } from './simulation.ts';
import { SHIP } from '../ship/config.ts';
import { STATIONS } from '../universe/stations.ts';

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
}

/** Depósitos: Selene produce LH₂ con el hielo de los cráteres polares (lo usa el módulo de descenso); Umbral es el
 *  depósito de la expedición. */
export const DEPOT: Record<string, { lh2: number; n2h4: number }> = {
  selene: { lh2: 120_000, n2h4: 2_400 },
  umbral: { lh2: 400_000, n2h4: 8_000 },
};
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
 * estación, hasta llenar los tanques o vaciar el depósito (entonces se corta solo y lo avisa).
 */
export function stationService(sim: Simulation, dt: number) {
  const s = sim.ship, id = s.docked;
  if (!id || !STATIONS[id]) return;
  const o = stationOps(sim, id), name = STATIONS[id].short;
  if (o.sarT > 0 && sim.t >= o.sarT) {
    setStationOp(sim, id, 'sarT', 0);
    sim.say('info', `${name}: pasada del radar completa; ${(14 + Math.round((sim.t / 600) % 9))} GB de imágenes en cola para bajar a la Tierra.`);
  }
  if (o.feedLH2) {
    const q = Math.min(FEED.lh2 * dt, SHIP.lh2Max - s.lh2, o.lh2);
    s.lh2 += q; setStationOp(sim, id, 'lh2', o.lh2 - q);
    if (SHIP.lh2Max - s.lh2 < 0.5 || o.lh2 - q < 0.5) {
      setStationOp(sim, id, 'feedLH2', false);
      sim.say('info', SHIP.lh2Max - s.lh2 < 0.5 ? `Trasvase de LH₂ desde ${name} completo: tanques llenos (${(s.lh2 / 1e3).toFixed(1)} t).` : `El depósito de LH₂ de ${name} se vació; trasvase detenido.`);
    }
  }
  if (o.feedN2H4) {
    const q = Math.min(FEED.n2h4 * dt, SHIP.hydrazineMax - s.n2h4, o.n2h4);
    s.n2h4 += q; setStationOp(sim, id, 'n2h4', o.n2h4 - q);
    if (SHIP.hydrazineMax - s.n2h4 < 0.05 || o.n2h4 - q < 0.05) {
      setStationOp(sim, id, 'feedN2H4', false);
      sim.say('info', SHIP.hydrazineMax - s.n2h4 < 0.05 ? `Trasvase de hidracina desde ${name} completo (${s.n2h4.toFixed(0)} kg).` : `El depósito de hidracina de ${name} se vació; trasvase detenido.`);
    }
  }
}

/** Un trasvase no sigue con la nave desacoplada. */
export function stopFeeds(sim: Simulation, id: string) {
  setStationOp(sim, id, 'feedLH2', false); setStationOp(sim, id, 'feedN2H4', false);
}

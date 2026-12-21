// Hasta dónde se puede saltar el tiempo ahora (Simulation.timeSkip): el final de la espera de una ventana del piloto
// IA, la próxima corrección de un crucero interplanetario, o una hora antes de un encendido programado para mucho
// después. Se detiene antes de lo que pide atención, para
// que la maniobra se vea en tiempo normal o con la aceleración temporal de siempre.
import type { Simulation } from './simulation.ts';
import { DOCK_LEAD } from './orbiter.ts';
import { fmtDuration } from '../core/units.ts';
import { EXIT_VISUAL_S, transitEnd } from '../ship/warp.ts';

export interface SkipTarget { t: number; what: string }

/** Un salto sólo vale la pena si ahorra más que unas horas de aceleración temporal. */
export const SKIP_MIN = 6 * 3600;

/**
 * Hasta dónde se puede saltar ahora: el final de una espera larga del piloto IA, la próxima corrección de un crucero
 * interplanetario o una hora antes de un encendido programado. Sigue siendo el piloto IA quien elige la fecha de
 * partida (el salto no la cambia): sólo se omite el tiempo muerto. Se detiene antes de lo que pide atención para que
 * la maniobra se vea en tiempo normal, y se ofrece una etapa por vez (otro clic da el siguiente).
 */
export function skipTarget(sim: Simulation): SkipTarget | null {
  // en un tránsito de pliegue, hasta los últimos segundos: la salida se ve en tiempo real
  if (sim.warp.phase === 'transit' && sim.warp.transit) {
    const t = transitEnd(sim.warp.transit) - EXIT_VISUAL_S;
    return t - sim.t > 60 ? { t, what: `${EXIT_VISUAL_S} s antes de salir del pliegue` } : null;
  }
  const ai = sim.ai, o = ai.orbit, burn = sim.ap.burn;
  // acoplada, hasta el desacople previsto (DOCK_LEAD antes del final de la espera); en órbita, hasta el final
  if (ai.active && o?.waitUntil) {
    const t = sim.ship.docked ? o.waitUntil - DOCK_LEAD : o.waitUntil;
    if (t - sim.t > SKIP_MIN) return { t, what: sim.ship.docked ? `el desacople, ${Math.round(DOCK_LEAD / 86400)} días antes de ${o.etaWhat ?? 'la ventana'}` : o.waitWhat ?? o.etaWhat ?? 'la ventana' };
  }
  if (ai.active && o?.cruiseUntil && o.cruiseUntil - sim.t > SKIP_MIN && !burn?.active) return { t: o.cruiseUntil, what: o.cruiseWhat ?? 'la próxima corrección' };
  if (burn?.active && burn.tStart - 3600 - sim.t > SKIP_MIN) return { t: burn.tStart - 3600, what: `una hora antes del encendido (${burn.label || 'maniobra'})` };
  return null;
}

/** Texto corto para la fascia y el HUD cuando hay una espera que saltar (null si no la hay o si está bloqueada). */
export function skipHint(sim: Simulation): string | null {
  const t = skipTarget(sim);
  if (!t) return null;
  const why = sim.skipBlocker(t.t);
  return why ? `SALTO BLOQUEADO: ${why}` : `⏩ Saltar ${fmtDuration(t.t - sim.t)} hasta ${t.what} · Mayús + . o ${sim.warp.phase === 'transit' ? 'PLIEGUE' : 'NAV'} [1]`;
}

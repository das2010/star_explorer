// Ruta entre estrellas del catálogo con saltos de pliegue de alcance limitado (R: ≤ maxRangeLy por tramo).
// Dijkstra sobre el catálogo: cada salto cuesta su distancia más una penalización por escala (salir de la zona de
// marea, recargar el acumulador y enfriar el anillo lleva horas), así se prefieren menos escalas a igual distancia.
import type { Catalog, CatalogStar } from '../universe/universe.ts';
import { WARP } from '../ship/config.ts';

export interface RouteLeg { starId: string; name: string; dLy: number }
export interface Route { legs: RouteLeg[]; totalLy: number }

/** Margen sobre el alcance: la salida queda a millones de km de la estrella, no en su centro. */
export const HOP_MAX_LY = WARP.maxRangeLy * 0.96;
const STOP_PENALTY_LY = 1.5;

const dist = (a: CatalogStar, b: CatalogStar) => Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1], a.p[2] - b.p[2]);

export function planRoute(cat: Catalog, fromId: string, toId: string, maxHop = HOP_MAX_LY): Route | null {
  const stars = cat.stars;
  const iFrom = stars.findIndex(s => s.id === fromId), iTo = stars.findIndex(s => s.id === toId);
  if (iFrom < 0 || iTo < 0) return null;
  if (iFrom === iTo) return { legs: [], totalLy: 0 };
  const n = stars.length;
  const best = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1), done = new Uint8Array(n);
  best[iFrom] = 0;
  const target = stars[iTo];
  // A*: la distancia en línea recta al destino es una cota inferior admisible
  const f = (i: number) => best[i] + dist(stars[i], target);
  for (;;) {
    let u = -1, fu = Infinity;
    for (let i = 0; i < n; i++) if (!done[i] && best[i] < Infinity) { const fi = f(i); if (fi < fu) { fu = fi; u = i; } }
    if (u < 0) return null;
    if (u === iTo) break;
    done[u] = 1;
    const su = stars[u];
    for (let v = 0; v < n; v++) {
      if (done[v]) continue;
      const d = dist(su, stars[v]);
      if (d > maxHop || d < 1e-6) continue;
      const c = best[u] + d + STOP_PENALTY_LY;
      if (c < best[v]) { best[v] = c; prev[v] = u; }
    }
  }
  const path: number[] = [];
  for (let i = iTo; i >= 0; i = prev[i]) { path.push(i); if (i === iFrom) break; }
  path.reverse();
  const legs: RouteLeg[] = [];
  let total = 0;
  for (let k = 1; k < path.length; k++) { const d = dist(stars[path[k - 1]], stars[path[k]]); total += d; legs.push({ starId: stars[path[k]].id, name: stars[path[k]].name, dLy: d }); }
  return { legs, totalLy: total };
}

/**
 * El salto más largo que hace falta, como mínimo, para unir dos estrellas por cualquier cadena de escalas (camino
 * minimax). Explica por qué no hay ruta: si da 14 ly, ninguna cadena de saltos de ≤ 12 ly llega.
 */
export function minLongestHopLy(cat: Catalog, fromId: string, toId: string): number {
  const stars = cat.stars;
  const iFrom = stars.findIndex(s => s.id === fromId), iTo = stars.findIndex(s => s.id === toId);
  if (iFrom < 0 || iTo < 0) return Infinity;
  const n = stars.length, best = new Float64Array(n).fill(Infinity), done = new Uint8Array(n);
  best[iFrom] = 0;
  for (;;) {
    let u = -1, bu = Infinity;
    for (let i = 0; i < n; i++) if (!done[i] && best[i] < bu) { bu = best[i]; u = i; }
    if (u < 0) return Infinity;
    if (u === iTo) return bu;
    done[u] = 1;
    for (let v = 0; v < n; v++) if (!done[v]) { const c = Math.max(bu, dist(stars[u], stars[v])); if (c < best[v]) best[v] = c; }
  }
}

/** Distancia (ly) entre dos estrellas del catálogo. */
export function starDistanceLy(cat: Catalog, a: string, b: string): number {
  const sa = cat.stars.find(s => s.id === a), sb = cat.stars.find(s => s.id === b);
  return sa && sb ? dist(sa, sb) : Infinity;
}

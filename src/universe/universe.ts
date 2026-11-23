// VERDAD del universo: sistemas simulados en detalle + catálogo estelar para el cielo y el mapa.
import type { Vec3 } from '../core/vec3.ts';
import { v3, sub, len, scale } from '../core/vec3.ts';
import { StarSystem, gravPotential, gravAccel, tidalNorm } from './system.ts';
import type { SystemDef } from './system.ts';
import { LY, G_GALACTIC } from '../core/units.ts';
import { systemFromCatalog, sysIdForStar, starIdForSys } from './procedural.ts';

export interface CatalogStar {
  id: string; name: string; spec: string; d: number;
  p: [number, number, number]; sp: number; exo: boolean; pl?: string[]; nb: string;
  comp?: { id: string; name: string; spec: string; m: number; a: number; P: number }[];
}
export interface Catalog { provenance: Record<string, string>; stars: CatalogStar[] }

export class Universe {
  systems = new Map<string, StarSystem>();
  catalog: Catalog | null = null;
  /** Estrellas del catálogo cuyo sistema se generó en esta partida (se regeneran igual al cargar: semilla fija). */
  generated: string[] = [];

  constructor(defs: SystemDef[], catalog: Catalog | null = null) {
    for (const d of defs) this.systems.set(d.id, new StarSystem(d));
    this.catalog = catalog;
  }

  /** Sistema de una estrella del catálogo: el del escenario si lo tiene; si no, se genera (una vez) y queda registrado. */
  ensureCatalogSystem(starId: string): string | null {
    const sid = sysIdForStar(starId);
    if (this.systems.has(sid)) return sid;
    const st = this.catalog?.stars.find(s => s.id === starId);
    if (!st) return null;
    this.systems.set(sid, new StarSystem(systemFromCatalog(st)));
    this.generated.push(starId);
    return sid;
  }
  /** Estrella del catálogo que corresponde a un sistema (o null si no está en el catálogo). */
  catalogStarOf(sysId: string): CatalogStar | null {
    const id = starIdForSys(sysId);
    return this.catalog?.stars.find(s => s.id === id) ?? null;
  }

  sys(id: string): StarSystem {
    const s = this.systems.get(id);
    if (!s) throw new Error(`Sistema desconocido: ${id}`);
    return s;
  }

  /** Potencial total (cuerpos + término galáctico) en x del sistema sid. */
  phi(sid: string, x: Vec3, t: number): number {
    const s = this.sys(sid);
    return gravPotential(x, s.gravBodies(t)) + s.galacticPhi(x);
  }
  /** Aceleración gravitatoria para la dinámica en el marco del sistema (que cae libremente en la galaxia:
   *  el término galáctico uniforme se cancela; su marea es despreciable). */
  accel(sid: string, x: Vec3, t: number): Vec3 {
    return gravAccel(x, this.sys(sid).gravBodies(t));
  }
  /** −∇Φ incluyendo el término galáctico lineal (para resolver superficies isopotenciales). */
  negGradPhi(sid: string, x: Vec3, t: number): Vec3 {
    const a = gravAccel(x, this.sys(sid).gravBodies(t));
    return { x: a.x + G_GALACTIC, y: a.y, z: a.z };
  }
  tau(sid: string, x: Vec3, t: number): number { return tidalNorm(x, this.sys(sid).gravBodies(t)); }

  /** Posición galáctica (m, heliocéntrica) de un punto x del sistema sid. */
  galacticMeters(sid: string, x: Vec3): Vec3 {
    const g = this.sys(sid).def.galPos;
    return v3(g.x * LY + x.x, g.y * LY + x.y, g.z * LY + x.z);
  }
  distanceBetween(sidA: string, xA: Vec3, sidB: string, xB: Vec3): number {
    return len(sub(this.galacticMeters(sidA, xA), this.galacticMeters(sidB, xB)));
  }
  /** Dirección y distancia (ly) desde una posición galáctica a cada estrella del catálogo. */
  galacticLy(sid: string, x: Vec3): Vec3 { return scale(this.galacticMeters(sid, x), 1 / LY); }
}

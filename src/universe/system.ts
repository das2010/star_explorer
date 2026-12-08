// VERDAD: un sistema estelar con cuerpos sobre órbitas keplerianas fijas.
// Marco del sistema: metros, origen en la estrella, ejes paralelos a los galácticos (orientación MT).
import type { Vec3 } from '../core/vec3.ts';
import { add, sub, scale, len, v3, dot } from '../core/vec3.ts';
import type { Quat } from '../core/quat.ts';
import { qRotate } from '../core/quat.ts';
import type { Elements, State } from '../physics/kepler.ts';
import { stateAt } from '../physics/kepler.ts';
import { G, LY, G_GALACTIC } from '../core/units.ts';
import { lagrangeRatio } from './lagrange.ts';
import type { LPoint } from './lagrange.ts';

export type BodyKind = 'star' | 'planet' | 'moon' | 'station' | 'probe';
export type Provenance = 'catalogo' | 'generado' | 'escenario';

export interface Surface {
  albedo: number;           // albedo de Bond
  emissivity: number;
  internalFlux?: number;    // W/m² de calor interno medio (marea, radiogénico)
  hotspot?: { lat: number; lon: number; radius: number; temp: number; area: number; phaseAmp?: number }; // zona anómala
  composition: string[];    // etiquetas de superficie
  atmosphere?: { pressure: number; species: string[]; scaleHeight: number };
  plume?: { species: string[]; columnDensity: number; height: number; rate: number }; // kg/s
  magnetic?: { dipole: number; induced?: number }; // T·m³ ; respuesta inducida (océano) 0–1
  rings?: { inner: number; outer: number; opticalDepth: number; style?: 'saturn' | 'uranus' | 'bright' | 'dark' };   // radios en m
  rotationPeriod?: number;
  obliquity?: number;
  /** Eje de giro (unitario, marco del plano del sistema): el sentido en que gira el cuerpo. Si está, manda sobre la
   *  oblicuidad (los planetas del Sol, con los polos de la IAU; los retrógrados, Venus y Urano, hacia el sur). */
  pole?: { x: number; y: number; z: number };
  tidallyLocked?: boolean;
  rtgPower?: number;        // W térmicos (sondas)
  crossSection?: number;    // m² (objetos artificiales)
}

export interface Torus {
  parent: string;           // cuerpo central
  rMin: number; rMax: number; halfThickness: number; // m
  peakDensity: number;      // partículas/m³ de > 10 µm en el centro
  meanMass: number;         // kg por partícula
  source: string;           // cuerpo que lo alimenta
}

export interface BodyDef {
  id: string;
  name: string;
  kind: BodyKind;
  parent: string | null;
  mass: number;             // kg
  radius: number;           // m
  elements?: Elements;      // relativo al padre, en el plano del sistema
  provenance: Provenance;
  surface: Surface;
  teff?: number;            // estrellas
  lum?: number;             // estrellas (W)
  spectral?: string;
  flare?: { rate: number; meanEnergy: number; seedOffset: number }; // fulguraciones/día
  /** Aspecto para el render: clase visual (p. ej. 'earth', 'lava', 'coldgiant'), temperatura de equilibrio (K) y semilla
   *  propia del cuerpo. Sin él, el render usa el aspecto del escenario o uno genérico por composición. */
  look?: { type: string; teq?: number; seed: number };
  /** En un punto de Lagrange colineal de un par primario–secundario (los depósitos): la posición sale de la de los dos
   *  cuerpos, no de elementos keplerianos (mantiene la posición con sus propulsores). */
  lagrange?: { primary: string; secondary: string; point: LPoint };
}

export interface SystemDef {
  id: string;
  name: string;
  catalogId: string;
  galPos: Vec3;             // ly, heliocéntrico galáctico (catálogo)
  plane: Quat;              // plano del sistema → marco MT
  bodies: BodyDef[];
  tori: Torus[];
  provenanceNote: string;
}

export interface GravBody { id: string; mu: number; p: Vec3; r: number }

export class StarSystem {
  def: SystemDef;
  byId = new Map<string, BodyDef>();
  /** orden topológico (padres antes que hijos) */
  order: BodyDef[] = [];
  gravList: BodyDef[] = [];
  /** Estados en cacheT: se calculan por cuerpo cuando se piden (con sus ancestros); `full` cuando están todos. */
  private cacheT = NaN;
  private cache = new Map<string, State>();
  private full = false;

  constructor(def: SystemDef) {
    this.def = def;
    for (const b of def.bodies) this.byId.set(b.id, b);
    const visit = (b: BodyDef) => {
      if (this.order.includes(b)) return;
      if (b.parent) visit(this.byId.get(b.parent)!);
      if (b.lagrange) { visit(this.byId.get(b.lagrange.primary)!); visit(this.byId.get(b.lagrange.secondary)!); }
      this.order.push(b);
    };
    def.bodies.forEach(visit);
    this.gravList = this.order.filter(b => b.mass > 1e18);
  }

  get star(): BodyDef { return this.order[0]; }

  /**
   * Estado absoluto (marco del sistema) de todos los cuerpos en t. Cacheado por t, en el orden topológico.
   *
   * Cada cuerpo se calcula igual que antes (su estado relativo más el absoluto de su padre, o la fracción del par en un
   * punto de Lagrange), pero recién cuando se pide: `stateOf` calcula sólo el cuerpo y sus ancestros. La dinámica de
   * la nave pide unos 30 cuerpos con masa en cada evaluación del integrador, y en el Sistema Solar hay 63 (con las
   * estaciones): calcularlos todos duplicaba el trabajo. Los resultados son idénticos bit a bit.
   */
  states(t: number): Map<string, State> {
    const m = this.at(t);
    if (this.full) return m;
    // en el orden topológico (quien recorre el mapa lo encuentra como siempre), reusando los ya calculados
    const out = new Map<string, State>();
    for (const b of this.order) out.set(b.id, this.st(b, t));
    this.cache = out; this.full = true;
    return out;
  }

  /** Mapa de estados de t (vacío si cambió t). */
  private at(t: number): Map<string, State> {
    if (t !== this.cacheT) { this.cacheT = t; this.cache = new Map(); this.full = false; }
    return this.cache;
  }

  /** Estado de un cuerpo en cacheT (at(t) ya llamado), calculando antes los cuerpos de los que depende. */
  private st(b: BodyDef, t: number): State {
    let s = this.cache.get(b.id);
    if (s) return s;
    if (b.lagrange) {
      const L = b.lagrange, p = this.st(this.byId.get(L.primary)!, t), q = this.st(this.byId.get(L.secondary)!, t), k = this.lRatio(b);
      s = { r: add(p.r, scale(sub(q.r, p.r), k)), v: add(p.v, scale(sub(q.v, p.v), k)) };
    } else if (!b.elements || !b.parent) s = { r: v3(), v: v3() };
    else {
      const rel = stateAt(b.elements, t);
      const r = qRotate(this.def.plane, rel.r), v = qRotate(this.def.plane, rel.v);
      const ps = this.st(this.byId.get(b.parent)!, t);
      s = { r: add(ps.r, r), v: add(ps.v, v) };
    }
    this.cache.set(b.id, s);
    return s;
  }

  private lRatios = new Map<string, number>();
  /** Fracción de la distancia primario–secundario a la que está un cuerpo en un punto de Lagrange (constante). */
  lRatio(b: BodyDef): number {
    let k = this.lRatios.get(b.id);
    if (k === undefined) {
      const L = b.lagrange!, p = this.byId.get(L.primary)!, s = this.byId.get(L.secondary)!;
      k = lagrangeRatio(G * p.mass, G * s.mass, L.point, s.elements?.mu ?? G * (p.mass + s.mass));
      this.lRatios.set(b.id, k);
    }
    return k;
  }

  stateOf(id: string, t: number): State { this.at(t); return this.st(this.byId.get(id)!, t); }
  posOf(id: string, t: number): Vec3 { return this.stateOf(id, t).r; }

  gravBodies(t: number): GravBody[] {
    this.at(t);
    return this.gravList.map(b => ({ id: b.id, mu: G * b.mass, p: this.st(b, t).r, r: b.radius }));
  }

  /**
   * Corrección del marco para la dinámica de la nave. Los cuerpos van sobre rieles keplerianos anidados: la Tierra no se
   * mueve por la atracción de la Luna, la Luna no siente la marea del Sol y la estrella no se mueve por los planetas. Con
   * sólo Σ g(x), la nave sentiría de lleno esas atracciones que su cuerpo de referencia R no siente, como un campo
   * espurio (≈ 3·10⁻⁵ m/s² cerca de la Tierra por la Luna, otro tanto cerca de la Luna por el Sol: km de deriva por día
   * respecto de una estación). Se suma lo que R siente sobre sus rieles menos lo que sentiría de verdad:
   *   a = Σ g(x) + [a_rieles(R) − Σ_{b≠R} g_b(R)]
   * y el movimiento relativo a R queda el correcto: su atracción más las mareas reales de los demás cuerpos.
   */
  frameAccel(refId: string, t: number): Vec3 {
    this.at(t);
    const s = { get: (id: string) => this.st(this.byId.get(id)!, t) };
    let ax = 0, ay = 0, az = 0;
    for (let b = this.byId.get(refId); b && b.parent && b.elements; b = this.byId.get(b.parent)) {
      const pb = s.get(b.id)!.r, pp = s.get(b.parent)!.r;
      const dx = pb.x - pp.x, dy = pb.y - pp.y, dz = pb.z - pp.z, r2 = dx * dx + dy * dy + dz * dz, k = b.elements.mu / (r2 * Math.sqrt(r2));
      ax -= dx * k; ay -= dy * k; az -= dz * k;
    }
    const pR = s.get(refId)!.r;
    for (const b of this.gravList) {
      if (b.id === refId) continue;
      const pb = s.get(b.id)!.r;
      const dx = pb.x - pR.x, dy = pb.y - pR.y, dz = pb.z - pR.z, r2 = dx * dx + dy * dy + dz * dz, k = (G * b.mass) / (r2 * Math.sqrt(r2));
      ax -= dx * k; ay -= dy * k; az -= dz * k;
    }
    return { x: ax, y: ay, z: az };
  }

  /** Esfera de influencia de Laplace de un cuerpo (∞ para la estrella). */
  soiRadius(id: string): number {
    const b = this.byId.get(id)!;
    if (!b.parent || !b.elements) return Infinity;
    const p = this.byId.get(b.parent)!;
    return b.elements.a * Math.pow(b.mass / p.mass, 0.4);
  }

  /** Cuerpo de referencia: el menor cuerpo masivo cuya esfera de influencia contiene x. */
  referenceBody(x: Vec3, t: number): BodyDef {
    const s = { get: (id: string) => this.stateOf(id, t) };
    let best = this.star;
    // recorrer jerarquía: estrella → planetas → lunas
    let level: BodyDef[] = this.gravList.filter(b => b.parent === this.star.id);
    while (level.length) {
      let found: BodyDef | null = null;
      for (const b of level) {
        if (len(sub(x, s.get(b.id)!.r)) < this.soiRadius(b.id)) { found = b; break; }
      }
      if (!found) break;
      best = found;
      const fid: string = found.id;
      level = this.gravList.filter(b => b.parent === fid);
    }
    return best;
  }

  /** Término galáctico lineal del potencial (aproximación declarada). */
  galacticPhi(x: Vec3): number {
    return -G_GALACTIC * (this.def.galPos.x * LY + x.x);
  }
}

// ── Campo gravitatorio (funciones puras sobre una lista de cuerpos) ─────────────

export function gravAccel(x: Vec3, bodies: GravBody[]): Vec3 {
  let ax = 0, ay = 0, az = 0;
  for (const b of bodies) {
    const dx = b.p.x - x.x, dy = b.p.y - x.y, dz = b.p.z - x.z;
    const r2 = dx * dx + dy * dy + dz * dz;
    const r = Math.sqrt(r2);
    const k = b.mu / (r2 * r);
    ax += dx * k; ay += dy * k; az += dz * k;
  }
  return { x: ax, y: ay, z: az };
}

export function gravPotential(x: Vec3, bodies: GravBody[]): number {
  let phi = 0;
  for (const b of bodies) phi -= b.mu / len(sub(x, b.p));
  return phi;
}

/** Norma de marea τ = Σ 2μ/r³ (cota de la mayor componente del tensor de marea). */
export function tidalNorm(x: Vec3, bodies: GravBody[]): number {
  let tau = 0;
  for (const b of bodies) { const r = len(sub(x, b.p)); tau += (2 * b.mu) / (r * r * r); }
  return tau;
}

/** Cuerpo cuya superficie está más cerca (para impacto/altitud). */
export function nearestSurface(x: Vec3, bodies: GravBody[]): { id: string; alt: number } {
  let best = { id: '', alt: Infinity };
  for (const b of bodies) {
    const alt = len(sub(x, b.p)) - b.r;
    if (alt < best.alt) best = { id: b.id, alt };
  }
  return best;
}

/** ¿El punto x está a la sombra del cuerpo occ respecto de la fuente src? (sombra cilíndrica + penumbra lineal) */
export function shadowFactor(x: Vec3, src: Vec3, srcR: number, occ: Vec3, occR: number): number {
  const d = sub(x, src);
  const dl = len(d);
  const toOcc = sub(occ, src);
  const proj = dot(toOcc, d) / dl;
  if (proj <= 0 || proj >= dl) return 1;
  // distancia del ocultador a la línea fuente–punto
  const closest = add(src, { x: (d.x / dl) * proj, y: (d.y / dl) * proj, z: (d.z / dl) * proj });
  const sep = len(sub(occ, closest));
  // radios angulares vistos desde x
  const angOcc = occR / (dl - proj);
  const angSrc = srcR / dl;
  const angSep = sep / (dl - proj);
  if (angSep >= angOcc + angSrc) return 1;
  if (angSep <= angOcc - angSrc) return 0;
  return Math.max(0, Math.min(1, (angSep - (angOcc - angSrc)) / (2 * angSrc)));
}

export const muOf = (b: BodyDef) => G * b.mass;

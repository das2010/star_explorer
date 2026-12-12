// MODELO: lo que la nave sabe. Nunca lee la verdad directamente: sólo recibe mediciones.
// Cada cuerpo rastreado tiene un filtro de Kalman extendido sobre su estado relativo al padre.
import type { Vec3 } from '../core/vec3.ts';
import { v3, add, sub, scale, len, norm, dot, cross, anyPerp } from '../core/vec3.ts';
import type { State } from '../physics/kepler.ts';
import { propagate } from '../physics/kepler.ts';
import type { Mat } from './matrix.ts';
import { mat, eye, mul, T, addM, inv, symmetrize } from './matrix.ts';
import { G, C } from '../core/units.ts';
import type { BodyKind } from '../universe/system.ts';
import { lagrangeRatio } from '../universe/lagrange.ts';

export type KStatus = 'desconocido' | 'inferido' | 'observado';
export type FactSource = 'catalogo' | 'remoto' | 'petrel' | 'medido' | 'inferido' | 'ficcion';

export interface Fact {
  key: string; label: string; value: string; source: FactSource;
  tEmit: number; tRecv: number; note?: string;
}

export interface Estimate { v: number; s: number }

export interface InferredRegion {
  a: number; aSig: number;         // semieje y su σ
  lon0: number; lonSig: number;    // longitud orbital (rad) en la época, en el plano supuesto
  n: number; nSig: number;         // movimiento medio (rad/s)
  epoch: number;
  planeKnown: boolean;
  note: string;
}

export interface Track {
  id: string; name: string; kind: BodyKind; parent: string | null; systemId: string;
  status: KStatus;
  x: Float64Array | null;          // estado relativo al padre [r, v] en la época
  P: Mat | null;                   // covarianza 6×6
  epoch: number;
  inferred: InferredRegion | null;
  radius: Estimate | null;
  mass: Estimate | null;
  lastEmit: number; lastRecv: number; nObs: number;
  arcStart?: number;
  nominalA?: number;               // radio orbital nominal informado (p. ej. por la Petrel)
  planeN?: Vec3;                   // normal del plano orbital conocida (la fase puede haberse perdido)               // inicio del arco de observación actual (tras una (re)inicialización)
  facts: Fact[];
  provenance: string;
  /** En un punto de Lagrange (depósito con baliza): se predice con su primario y su secundario, sin órbita propia. */
  lagrange?: { primary: string; secondary: string; point: 1 | 2 };
}

export interface ShipNav {
  systemId: string;
  err: Vec3; errV: Vec3;           // estimador simulado: estimación − verdad (ver docs §3.2)
  sigR: number; sigV: number;
  fixTime: number;
}

export interface PredictedPos { r: Vec3; v: Vec3; sigma: number; sigAlong: number; sigCross: number; age: number }

const Q_POS = 1e-6; // ruido de proceso (m²/s³) mínimo, cubre perturbaciones no modeladas
/** Procedencia de las pistas del sistema solar (efemérides conocidas desde antes de partir). */
export const SOL_EPHEMERIS = 'Efemérides del sistema solar';

/** Resultado de la referencia elegida por el planificador (modelo, no verdad). */
export interface ModelRef { id: string; name: string; p: Vec3; v: Vec3; mu: number }

export class KnowledgeBase {
  tracks = new Map<string, Track>();
  starMass = new Map<string, Estimate>();
  ship: ShipNav = { systemId: '', err: v3(), errV: v3(), sigR: 0, sigV: 0, fixTime: 0 };
  log: { t: number; text: string }[] = [];
  /** Plano supuesto de cada sistema (normal unitaria) cuando se conoce. */
  planeNormal = new Map<string, Vec3>();
  /**
   * Cachés del modelo dentro del cuadro. `predict` propaga siete cónicas y una matriz 6×6 por cuerpo (≈ 23–76 µs), y en
   * un cuadro a ×100 000 se pide la misma posición decenas de veces (navegación, referencia, HUD, contratos). La caché
   * es exacta: se invalida en cuanto una pista o una masa cambia, así que ningún dato nuevo se ve con un valor viejo.
   */
  private pcache = new Map<string, PredictedPos | null>();
  refCache = new Map<string, ModelRef>();

  /** Llama a esto después de cualquier cambio externo en `starMass`, `planeNormal` o `status`. */
  invalidatePredictions() { this.pcache.clear(); this.refCache.clear(); }

  addTrack(t: Partial<Track> & Pick<Track, 'id' | 'name' | 'kind' | 'parent' | 'systemId'>): Track {
    this.invalidatePredictions();
    const tr: Track = {
      status: 'desconocido', x: null, P: null, epoch: 0, inferred: null, radius: null, mass: null,
      lastEmit: -Infinity, lastRecv: -Infinity, nObs: 0, facts: [], provenance: '', ...t,
    };
    this.tracks.set(tr.id, tr);
    return tr;
  }

  note(t: number, text: string) { this.log.push({ t, text }); if (this.log.length > 400) this.log.shift(); }

  addFact(id: string, f: Fact) {
    const tr = this.tracks.get(id);
    if (!tr) return;
    tr.facts = tr.facts.filter(x => x.key !== f.key);
    tr.facts.push(f);
  }

  /** μ del movimiento relativo al padre según el modelo: G(M_padre + m). En el problema de dos cuerpos la masa propia
   *  cuenta; sin ella, la Luna (1,2 % de la Tierra) tendría el período un 0,6 % largo y el modelo se correría unos
   *  600 km por día (110 000 km en dos meses: la nave creía estar fuera de su esfera estando en órbita lunar). */
  muParent(tr: Track): number {
    if (!tr.parent) return 0;
    const p = this.tracks.get(tr.parent);
    if (!p) return 0;
    const own = tr.mass?.v ?? 0;
    if (p.kind === 'star') return G * ((this.starMass.get(p.systemId)?.v ?? 0) + own);
    return G * ((p.mass?.v ?? 0) + own);
  }

  /** Inicializa el EKF de un cuerpo con un estado y σ de posición/velocidad. */
  initOrbit(id: string, rel: State, epoch: number, sigR: number, sigV: number) {
    this.invalidatePredictions();
    const tr = this.tracks.get(id)!;
    tr.x = Float64Array.from([rel.r.x, rel.r.y, rel.r.z, rel.v.x, rel.v.y, rel.v.z]);
    const P = eye(6);
    for (let i = 0; i < 3; i++) { P.d[i * 6 + i] = sigR * sigR; P.d[(i + 3) * 6 + i + 3] = sigV * sigV; }
    tr.P = P; tr.epoch = epoch; tr.arcStart = epoch;
    if (tr.status === 'desconocido') tr.status = 'inferido';
  }

  /** Inicialización con una sola dirección: incertidumbre grande a lo largo de la visual y pequeña perpendicular. */
  initOrbitLos(id: string, rel: State, epoch: number, los: Vec3, sigLos: number, sigPerp: number, sigV: number) {
    this.invalidatePredictions();
    this.initOrbit(id, rel, epoch, sigPerp, sigV);
    const tr = this.tracks.get(id)!;
    const u = [los.x, los.y, los.z];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) tr.P!.d[i * 6 + j] = (i === j ? sigPerp * sigPerp : 0) + (sigLos * sigLos - sigPerp * sigPerp) * u[i] * u[j];
  }

  /** Propaga el estado y la covarianza del EKF hasta t (no modifica la pista). */
  propagateTrack(tr: Track, t: number): { x: Float64Array; P: Mat } | null {
    if (!tr.x || !tr.P) return null;
    const mu = this.muParent(tr);
    const dt = t - tr.epoch;
    const st = (x: Float64Array): State => ({ r: v3(x[0], x[1], x[2]), v: v3(x[3], x[4], x[5]) });
    const toArr = (s: State) => Float64Array.from([s.r.x, s.r.y, s.r.z, s.v.x, s.v.y, s.v.z]);
    if (mu <= 0) return { x: tr.x, P: tr.P };
    const x1 = toArr(propagate(st(tr.x), mu, dt));
    // matriz de transición por diferencias finitas
    const Phi = mat(6, 6);
    const rl = Math.hypot(tr.x[0], tr.x[1], tr.x[2]);
    const vl = Math.hypot(tr.x[3], tr.x[4], tr.x[5]);
    for (let j = 0; j < 6; j++) {
      const h = j < 3 ? Math.max(1, rl * 1e-6) : Math.max(1e-3, vl * 1e-6);
      const xp = Float64Array.from(tr.x); xp[j] += h;
      const yp = toArr(propagate(st(xp), mu, dt));
      for (let i = 0; i < 6; i++) Phi.d[i * 6 + j] = (yp[i] - x1[i]) / h;
    }
    let P1 = mul(mul(Phi, tr.P), T(Phi));
    // las efemérides del sistema solar son las de la humanidad (errores de km en décadas): sin el ruido de proceso de un
    // cuerpo medido por la nave, que en un año inflaría la σ de Venus a ≈ 100 000 km y obligaría a medirlo sin fin
    const q = (tr.provenance === SOL_EPHEMERIS ? 1e-14 : Q_POS) * Math.abs(dt);
    for (let i = 0; i < 3; i++) { P1.d[i * 6 + i] += q * dt * dt / 3; P1.d[(i + 3) * 6 + i + 3] += q; }
    P1 = symmetrize(P1);
    return { x: x1, P: P1 };
  }

  /** Posición absoluta predicha (marco del sistema) con incertidumbre 1σ. Sólo modelo. */
  predict(id: string, t: number, depth = 0): PredictedPos | null {
    const key = `${id}|${depth}|${t}`;
    const hit = this.pcache.get(key);
    if (hit !== undefined) return hit;
    const out = this.predictAt(id, t, depth);
    if (this.pcache.size > 4000) this.pcache.clear();   // Muchos años de MT sin actualizar el modelo: no crece sin límite
    this.pcache.set(key, out);
    return out;
  }

  private predictAt(id: string, t: number, depth: number): PredictedPos | null {
    const tr = this.tracks.get(id);
    if (!tr || depth > 4) return null;
    if (tr.kind === 'star') return { r: v3(), v: v3(), sigma: 0, sigAlong: 0, sigCross: 0, age: t - tr.lastEmit };
    if (tr.lagrange) {
      // depósito en un punto de Lagrange: su baliza da la posición respecto del par (el error es el de sus efemérides)
      const L = tr.lagrange, a = this.predict(L.primary, t, depth + 1), b = this.predict(L.secondary, t, depth + 1);
      const ta = this.tracks.get(L.primary), tb = this.tracks.get(L.secondary);
      const m1 = ta?.kind === 'star' ? this.starMass.get(ta.systemId)?.v ?? 0 : ta?.mass?.v ?? 0, m2 = tb?.mass?.v ?? 0;
      if (!a || !b || !(m1 > 0)) return null;
      const k = lagrangeRatio(G * m1, G * m2, L.point);
      const r = add(a.r, scale(sub(b.r, a.r), k)), v = add(a.v, scale(sub(b.v, a.v), k));
      const sg = Math.hypot((1 - k) * a.sigma + k * b.sigma, 50);
      return { r, v, sigma: sg, sigAlong: sg, sigCross: sg, age: 0 };
    }
    if (!tr.parent) return null;
    const par = this.predict(tr.parent, t, depth + 1);
    if (!par) return null;
    const pr = this.propagateTrack(tr, t);
    if (pr) {
      const r = v3(pr.x[0], pr.x[1], pr.x[2]), v = v3(pr.x[3], pr.x[4], pr.x[5]);
      // σ a lo largo de la órbita y perpendicular
      const along = norm(v), crossN = norm(cross(r, v));
      const sAlong = Math.sqrt(Math.max(0, quad(pr.P, along)));
      const sCross = Math.sqrt(Math.max(0, quad(pr.P, crossN)));
      const sRad = Math.sqrt(Math.max(0, quad(pr.P, norm(r))));
      const s = Math.sqrt(sAlong * sAlong + sCross * sCross + sRad * sRad + par.sigma * par.sigma);
      return { r: add(par.r, r), v: add(par.v, v), sigma: s, sigAlong: sAlong, sigCross: Math.max(sCross, sRad), age: t - tr.lastEmit };
    }
    if (tr.inferred) {
      // región inferida: centro de la banda en el plano supuesto; σ ≈ arco de fase × a
      const inf = tr.inferred;
      const dt = t - inf.epoch;
      const lon = inf.lon0 + inf.n * dt;
      const lonSig = Math.sqrt(inf.lonSig * inf.lonSig + Math.pow(inf.nSig * dt, 2));
      const nrm = this.planeNormal.get(tr.systemId) ?? v3(0, 0, 1);
      const e1 = anyPerp(nrm), e2 = cross(nrm, e1);
      const r = add(scale(e1, inf.a * Math.cos(lon)), scale(e2, inf.a * Math.sin(lon)));
      const sigAlong = Math.min(Math.PI, lonSig) * inf.a;
      const sigCross = inf.planeKnown ? inf.aSig : inf.a * 0.7;
      return { r: add(par.r, r), v: v3(), sigma: Math.hypot(sigAlong, sigCross, inf.aSig, par.sigma), sigAlong, sigCross, age: t - tr.lastEmit };
    }
    return null;
  }

  /**
   * Sólo la posición y la velocidad predichas (marco del sistema), sin la covarianza: las mismas cuentas que `predict`,
   * con los mismos resultados, pero una propagación kepleriana por pista en lugar de siete (la matriz de transición
   * de la covarianza sale de seis propagaciones más por diferencias finitas). Para quien no usa la σ: elegir el cuerpo
   * de referencia y sus esferas de influencia, que se piden varias veces por cuadro.
   */
  predictRV(id: string, t: number, depth = 0): { r: Vec3; v: Vec3 } | null {
    const tr = this.tracks.get(id);
    if (!tr || depth > 4) return null;
    if (tr.kind === 'star') return { r: v3(), v: v3() };
    if (tr.lagrange) {
      const L = tr.lagrange, a = this.predictRV(L.primary, t, depth + 1), b = this.predictRV(L.secondary, t, depth + 1);
      const ta = this.tracks.get(L.primary), tb = this.tracks.get(L.secondary);
      const m1 = ta?.kind === 'star' ? this.starMass.get(ta.systemId)?.v ?? 0 : ta?.mass?.v ?? 0, m2 = tb?.mass?.v ?? 0;
      if (!a || !b || !(m1 > 0)) return null;
      const k = lagrangeRatio(G * m1, G * m2, L.point);
      return { r: add(a.r, scale(sub(b.r, a.r), k)), v: add(a.v, scale(sub(b.v, a.v), k)) };
    }
    if (!tr.parent) return null;
    const par = this.predictRV(tr.parent, t, depth + 1);
    if (!par) return null;
    if (tr.x && tr.P) {
      const mu = this.muParent(tr);
      let r: Vec3, v: Vec3;
      if (mu <= 0) { r = v3(tr.x[0], tr.x[1], tr.x[2]); v = v3(tr.x[3], tr.x[4], tr.x[5]); }
      else {
        const o = propagate({ r: v3(tr.x[0], tr.x[1], tr.x[2]), v: v3(tr.x[3], tr.x[4], tr.x[5]) }, mu, t - tr.epoch);
        r = v3(o.r.x, o.r.y, o.r.z); v = v3(o.v.x, o.v.y, o.v.z);
      }
      return { r: add(par.r, r), v: add(par.v, v) };
    }
    if (tr.inferred) {
      const inf = tr.inferred;
      const lon = inf.lon0 + inf.n * (t - inf.epoch);
      const nrm = this.planeNormal.get(tr.systemId) ?? v3(0, 0, 1);
      const e1 = anyPerp(nrm), e2 = cross(nrm, e1);
      return { r: add(par.r, add(scale(e1, inf.a * Math.cos(lon)), scale(e2, inf.a * Math.sin(lon)))), v: v3() };
    }
    return null;
  }

  /** σ de la posición relativa al padre (sin el error del padre). */
  relSigma(id: string, t: number): number {
    const tr = this.tracks.get(id);
    if (!tr) return Infinity;
    const pr = this.propagateTrack(tr, t);
    if (!pr) return Infinity;
    return Math.sqrt(Math.max(0, pr.P.d[0] + pr.P.d[7] + pr.P.d[14]));
  }

  /** Actualización EKF con una medición de dirección (unitario medido z) desde la posición propia estimada. */
  /** Referencia relativa nave→padre conocida por navegación relativa (sólo para mediciones diferenciales). */
  parentRel: { id: string; r: Vec3; v: Vec3 } | null = null;
  private parentPos(tr: Track, t: number, shipPosEst: Vec3, shipVelEst?: Vec3): { r: Vec3; v: Vec3; sigma: number } | null {
    if (this.parentRel && this.parentRel.id === tr.parent) return { r: add(shipPosEst, this.parentRel.r), v: shipVelEst ? add(shipVelEst, this.parentRel.v) : v3(), sigma: 0 };
    return this.predict(tr.parent!, t);
  }

  updateDirection(id: string, z: Vec3, tRecv: number, sigAng: number, shipPosEst: Vec3, extraSig = 0, differential = false): boolean {
    const tr = this.tracks.get(id);
    if (!tr || !tr.x || !tr.parent) return false;
    // tiempo de emisión según el modelo (una iteración de tiempo de luz)
    let tEmit = tRecv;
    for (let k = 0; k < 2; k++) {
      const pp = this.predict(id, tEmit);
      if (!pp) return false;
      tEmit = tRecv - len(sub(pp.r, shipPosEst)) / C;
    }
    const pr = this.propagateTrack(tr, tEmit)!;
    const par = this.parentPos(tr, tEmit, shipPosEst)!;
    const pAbs = add(par.r, v3(pr.x[0], pr.x[1], pr.x[2]));
    const rel = sub(pAbs, shipPosEst);
    const rho = len(rel);
    const u = scale(rel, 1 / rho);
    const e1 = anyPerp(u), e2 = cross(u, e1);
    const y = [dot(z, e1), dot(z, e2)];
    const H = mat(2, 6, [e1.x / rho, e1.y / rho, e1.z / rho, 0, 0, 0, e2.x / rho, e2.y / rho, e2.z / rho, 0, 0, 0]);
    // astrometría diferencial (luna respecto de su planeta en la misma imagen): no entran los errores absolutos
    const sTot2 = sigAng * sigAng + Math.pow(((differential ? 0 : this.ship.sigR + par.sigma) + extraSig) / rho, 2);
    const R = mat(2, 2, [sTot2, 0, 0, sTot2]);
    this.kalman(tr, pr, H, R, y, tEmit);
    tr.lastEmit = Math.max(tr.lastEmit, tEmit); tr.lastRecv = tRecv; tr.nObs++;
    tr.status = 'observado';
    return true;
  }

  /** Actualización EKF con una medición de distancia (radar/lidar). */
  updateRange(id: string, range: number, tRecv: number, sigRange: number, shipPosEst: Vec3, differential = false): boolean {
    const tr = this.tracks.get(id);
    if (!tr || !tr.x || !tr.parent) return false;
    const tEmit = tRecv - range / C; // ida y vuelta: el punto medio está a range/c
    const pr = this.propagateTrack(tr, tEmit)!;
    const par = this.parentPos(tr, tEmit, shipPosEst)!;
    const pAbs = add(par.r, v3(pr.x[0], pr.x[1], pr.x[2]));
    const rel = sub(pAbs, shipPosEst);
    const rho = len(rel);
    const u = scale(rel, 1 / rho);
    const H = mat(1, 6, [u.x, u.y, u.z, 0, 0, 0]);
    const s2 = sigRange * sigRange + (differential ? 0 : Math.pow(this.ship.sigR + par.sigma, 2));
    this.kalman(tr, pr, H, mat(1, 1, [s2]), [range - rho], tEmit);
    tr.lastEmit = Math.max(tr.lastEmit, tEmit); tr.lastRecv = tRecv; tr.nObs++;
    tr.status = 'observado';
    return true;
  }

  /** Actualización con velocidad radial (radar Doppler): restringe la velocidad del cuerpo. */
  updateRangeRate(id: string, rr: number, tRecv: number, sigRR: number, shipPosEst: Vec3, shipVelEst: Vec3, differential = false): boolean {
    const tr = this.tracks.get(id);
    if (!tr || !tr.x || !tr.parent) return false;
    const pr = this.propagateTrack(tr, tRecv)!;
    const par = this.parentPos(tr, tRecv, shipPosEst, shipVelEst)!;
    const pAbs = add(par.r, v3(pr.x[0], pr.x[1], pr.x[2]));
    const vAbs = add(par.v, v3(pr.x[3], pr.x[4], pr.x[5]));
    const rel = sub(pAbs, shipPosEst), vrel = sub(vAbs, shipVelEst);
    const rho = len(rel);
    const u = scale(rel, 1 / rho);
    const rrPred = dot(vrel, u);
    const dpos = scale(sub(vrel, scale(u, rrPred)), 1 / rho);
    const H = mat(1, 6, [dpos.x, dpos.y, dpos.z, u.x, u.y, u.z]);
    const s2 = sigRR * sigRR + (differential ? 0 : Math.pow(this.ship.sigV, 2));
    this.kalman(tr, pr, H, mat(1, 1, [s2]), [rr - rrPred], tRecv);
    return true;
  }

  private kalman(tr: Track, pr: { x: Float64Array; P: Mat }, H: Mat, R: Mat, y: number[], epoch: number) {
    this.invalidatePredictions();
    const S = addM(mul(mul(H, pr.P), T(H)), R);
    const K = mul(mul(pr.P, T(H)), inv(S));
    const dx = mul(K, mat(y.length, 1, y));
    const x = Float64Array.from(pr.x);
    for (let i = 0; i < 6; i++) x[i] += dx.d[i];
    const IKH = addM(eye(6), mul(K, H), -1);
    // forma de Joseph para estabilidad numérica
    const P = symmetrize(addM(mul(mul(IKH, pr.P), T(IKH)), mul(mul(K, R), T(K))));
    tr.x = x; tr.P = P; tr.epoch = epoch;
  }

  /** Posición propia estimada a partir de la verdad + error del estimador (ver docs §3.2). */
  shipEstimate(trueR: Vec3, trueV: Vec3): { r: Vec3; v: Vec3 } {
    return { r: add(trueR, this.ship.err), v: add(trueV, this.ship.errV) };
  }
}

function quad(P: Mat, u: Vec3): number {
  const a = [u.x, u.y, u.z];
  let s = 0;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) s += a[i] * P.d[i * 6 + j] * a[j];
  return s;
}

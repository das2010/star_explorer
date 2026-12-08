// Traslación de la nave en un subpaso: N cuerpos con la corrección del marco, en coordenadas relativas a su cuerpo de
// referencia sobre rieles (origen flotante).
import type { Vec3 } from '../core/vec3.ts';
import { v3 } from '../core/vec3.ts';
import { G } from '../core/units.ts';
import type { StarSystem, BodyDef } from '../universe/system.ts';
import { dopri5Integrate, rk4Step } from '../physics/integrators.ts';
import { propagate } from '../physics/kepler.ts';
import type { State } from '../physics/kepler.ts';
import type { Deriv } from '../physics/integrators.ts';
import { density } from '../universe/atmosphere.ts';
import type { Atmosphere } from '../universe/atmosphere.ts';

/** Arrastre en la alta atmósfera del cuerpo de referencia: radio, atmósfera, techo y Cd·A/m. */
export interface ArcDrag { R: number; atm: Atmosphere; top: number; cdAm: number }

export interface ArcOpts {
  /** Aceleración propia constante en el marco inercial (empuje): pasos fijos de RK4 de ≤ 0,25 s. */
  aT?: Vec3;
  drag?: ArcDrag | null;
  /** Primer paso sugerido de DOPRI5 (se devuelve el último aceptado). */
  hInit?: number;
  /** Tolerancias y paso máximo de DOPRI5 (por omisión, las de la simulación y el subpaso entero). */
  atol?: Float64Array | number; rtol?: number; hMax?: number;
  /** Corrección local del marco junto a las estaciones libres (por omisión, sí; ver `freeStations`). */
  stationFrame?: boolean;
}

/** Radio (m) dentro del cual las mareas se miden enteras respecto de una estación libre, y desde el que ya no. */
export const STATION_FULL = 100e3, STATION_FADE = 300e3;

/**
 * Estaciones libres del sistema: las que van sobre una cónica kepleriana alrededor de su cuerpo (Selene, Umbral), no
 * los depósitos de los puntos de Lagrange, que sostienen su posición con propulsores (una nave libre a su lado deriva de
 * verdad). Como los planetas, las estaciones van sobre rieles sin las mareas: la de la Tierra sobre Selene,
 * ≈ 7·10⁻⁵ m/s² a 5000 km de la Luna, la separaba 22 km por día de una nave puesta en su mismo estado (que sí la
 * siente). Junto a una de ellas, la corrección del marco se toma respecto de la estación en vez del cuerpo de
 * referencia, igual que `StarSystem.frameAccel` para los cuerpos:
 *   a = Σ g(x) + [a_rieles(S) − Σ g(S)]
 * con lo que el movimiento relativo a la estación es su atracción diferencial exacta (la del cuerpo y las mareas, que
 * a 100 km son 10⁻⁸ m/s²): una nave en el estado de la estación la acompaña, y una a 2 km deriva sólo lo que derivaría
 * de verdad (Clohessy-Wiltshire). Entre STATION_FULL y STATION_FADE el término se apaga con un suavizado C¹; más lejos,
 * la nave siente las mareas reales y la estación no (aproximación declarada en DESIGN §3.2).
 */
const freeStationCache = new WeakMap<StarSystem, BodyDef[]>();
export function freeStations(sys: StarSystem): BodyDef[] {
  let l = freeStationCache.get(sys);
  if (!l) { l = sys.order.filter(b => b.kind === 'station' && !b.lagrange && !!b.elements && !!b.parent); freeStationCache.set(sys, l); }
  return l;
}

/** Aceleración de un cuerpo sobre sus rieles keplerianos anidados (marco del sistema), en t. */
export function railAccel(sys: StarSystem, id: string, t: number): Vec3 {
  const s = { get: (x: string) => sys.stateOf(x, t) };
  let ax = 0, ay = 0, az = 0;
  for (let b = sys.byId.get(id); b && b.parent && b.elements; b = sys.byId.get(b.parent)) {
    const pb = s.get(b.id)!.r, pp = s.get(b.parent)!.r;
    const dx = pb.x - pp.x, dy = pb.y - pp.y, dz = pb.z - pp.z, r2 = dx * dx + dy * dy + dz * dz, k = b.elements.mu / (r2 * Math.sqrt(r2));
    ax -= dx * k; ay -= dy * k; az -= dz * k;
  }
  return { x: ax, y: ay, z: az };
}

/** Tolerancias de DOPRI5 sobre la desviación de Encke δ (respecto de la cónica osculadora del principio del subpaso). */
export const ARC_ATOL = Float64Array.from([1e-4, 1e-4, 1e-4, 1e-9, 1e-9, 1e-9]);
export const ARC_RTOL = 1e-10;

/**
 * Propaga la nave de t0 a t1 respecto del cuerpo de referencia R (sobre sus rieles keplerianos). Con ρ = x − X_R(t):
 *   ρ̈ = g_R(ρ) + Σ_{b≠R} [g_b(X_R + ρ) − g_b(X_R)] + a_empuje + a_arrastre
 * que es exactamente la dinámica de `StarSystem.frameAccel` (a = Σ g(x) + a_rieles(R) − Σ_{b≠R} g_b(R)) menos la
 * aceleración de R sobre sus rieles, escrita como atracción de R más mareas.
 *
 * En crucero se integra por el método de Encke: ρ = ρ_osc(t) + δ, con ρ_osc la cónica osculadora del principio del
 * subpaso (propagada en forma exacta con variables universales) y δ̈ = g_R(ρ) − g_R(ρ_osc) + mareas + arrastre. DOPRI5
 * sólo ve las perturbaciones (10⁻⁶ de la gravedad de R en órbita), con la tolerancia aplicada a δ.
 *
 * Antes se integraba la posición absoluta del sistema (heliocéntrica) con rtol·|y|: ≈ 1,5 m de tolerancia por paso junto
 * a la Tierra y ≈ 45 m junto a Neptuno, sin relación con la órbita alrededor del planeta, y la marea salía de restar
 * atracciones en posiciones de 10¹¹–10¹² m. Una órbita de 2100 km sobre la Tierra a ×100 000 (subpasos de 300 s) se
 * corría ≈ 0,9 km en 10 días (Δa ≈ 1,7 m) respecto de una integración fina; integrando sólo ρ relativo seguía en 0,8 km,
 * porque el error venía del truncamiento de la órbita misma. Con Encke queda en metros y cuesta menos. El estado de la
 * nave se sigue guardando absoluto (al volver se suma X_R, con el ulp de esa posición).
 */
export function propagateShipArc(sys: StarSystem, refId: string, r: Vec3, v: Vec3, t0: number, t1: number, opts: ArcOpts = {}): { r: Vec3; v: Vec3; h: number; forced: number } {
  const bodies = sys.gravList, n = bodies.length;
  const mus = bodies.map(b => G * b.mass);
  const iR = bodies.findIndex(b => b.id === refId);
  const muR = iR >= 0 ? mus[iR] : 0;
  const aT = opts.aT, dg = opts.drag;
  const thrust = !!aT && (aT.x !== 0 || aT.y !== 0 || aT.z !== 0);
  // estaciones libres que pueden quedar a menos de STATION_FADE de la nave durante el arco: el resto aporta exactamente
  // cero. Cota física: la distancia no se acorta más que v_rel·Δt + ½·a·Δt², con a ≤ 60 m/s² (la gravedad en las nubes
  // de Júpiter es 25 m/s²; el empuje de la nave, menos de 1). Con 32 estaciones en el Sol, calcular la posición de todas
  // en cada evaluación del integrador costaba tanto como la gravedad misma
  const span0 = Math.abs(t1 - t0), reach = (d: number, vr: number) => d <= STATION_FADE + vr * span0 + 30 * span0 * span0;
  const local = opts.stationFrame === false ? [] : freeStations(sys).filter(b => {
    const st = sys.stateOf(b.id, t0);
    return reach(Math.hypot(r.x - st.r.x, r.y - st.r.y, r.z - st.r.z), Math.hypot(v.x - st.v.x, v.y - st.v.y, v.z - st.v.z));
  });
  const g0 = new Float64Array(6);
  // corrección local del marco de cada estación libre, por tt (no depende de la nave): ρ_S y, sólo si hace falta (con la
  // nave cerca), ä_S − ä_R − a(ρ_S)
  type Corr = { id: string; x: number; y: number; z: number; a: Vec3 | null };
  let cT = NaN, cS: Corr[] = [];
  const stationPos = (tt: number) => {
    if (tt === cT) return cS;
    const pR = sys.stateOf(refId, tt).r;
    cS = local.map(b => { const pS = sys.stateOf(b.id, tt).r; return { id: b.id, x: pS.x - pR.x, y: pS.y - pR.y, z: pS.z - pR.z, a: null }; });
    cT = tt;
    return cS;
  };
  const stationCorr = (tt: number, k: Corr): Vec3 => {
    if (!k.a) {
      const aR = railAccel(sys, refId, tt), aS = railAccel(sys, k.id, tt);
      grav(tt, k.x, k.y, k.z, g0, false);
      k.a = v3(aS.x - aR.x - g0[3], aS.y - aR.y - g0[4], aS.z - aR.z - g0[5]);
    }
    return k.a;
  };
  /** Gravedad sobre ρ en tt: atracción de R (salvo `noR`) más las mareas de los demás cuerpos. */
  const grav = (tt: number, rx: number, ry: number, rz: number, out: Float64Array, noR: boolean) => {
    const pR = sys.stateOf(refId, tt).r;
    let ax = 0, ay = 0, az = 0;
    for (let i = 0; i < n; i++) {
      const mu = mus[i];
      if (i === iR) {
        if (noR) continue;
        const r2 = rx * rx + ry * ry + rz * rz, k = -mu / (r2 * Math.sqrt(r2));
        ax += k * rx; ay += k * ry; az += k * rz;
        continue;
      }
      // d: de R al cuerpo b; e = d − ρ: de la nave al cuerpo b
      const pb = sys.stateOf(bodies[i].id, tt).r;
      const dx = pb.x - pR.x, dy = pb.y - pR.y, dz = pb.z - pR.z;
      const ex = dx - rx, ey = dy - ry, ez = dz - rz;
      const d2 = dx * dx + dy * dy + dz * dz, e2 = ex * ex + ey * ey + ez * ez;
      const kd = mu / (d2 * Math.sqrt(d2)), ke = mu / (e2 * Math.sqrt(e2));
      ax += ke * ex - kd * dx; ay += ke * ey - kd * dy; az += ke * ez - kd * dz;
    }
    out[3] = ax; out[4] = ay; out[5] = az;
  };
  /** Aceleración de ρ en tt (sin la atracción de R si `noR`). */
  const accel = (tt: number, rx: number, ry: number, rz: number, ux: number, uy: number, uz: number, out: Float64Array, noR: boolean) => {
    grav(tt, rx, ry, rz, out, noR);
    let ax = out[3], ay = out[4], az = out[5];
    if (local.length) {
      // junto a una estación libre, las mareas se miden respecto de ella (ver `freeStations`)
      let best = STATION_FADE ** 2, c: Corr | null = null;
      for (const k of stationPos(tt)) {
        const d2 = (rx - k.x) ** 2 + (ry - k.y) ** 2 + (rz - k.z) ** 2;
        if (d2 < best) { best = d2; c = k; }
      }
      if (c) {
        const u = Math.min(1, Math.max(0, (STATION_FADE - Math.sqrt(best)) / (STATION_FADE - STATION_FULL))), w = u * u * (3 - 2 * u);
        const a = stationCorr(tt, c);
        ax += w * a.x; ay += w * a.y; az += w * a.z;
      }
    }
    if (thrust) { ax += aT!.x; ay += aT!.y; az += aT!.z; }
    if (dg) {
      const alt = Math.sqrt(rx * rx + ry * ry + rz * rz) - dg.R;
      if (alt < dg.top) {
        const u = Math.sqrt(ux * ux + uy * uy + uz * uz);
        const k = -0.5 * density(dg.atm, Math.max(alt, -dg.R * 0.5)) * u * dg.cdAm;
        ax += k * ux; ay += k * uy; az += k * uz;
      }
    }
    out[3] = ax; out[4] = ay; out[5] = az;
  };
  const s0 = sys.stateOf(refId, t0);
  const rho0: State = { r: v3(r.x - s0.r.x, r.y - s0.r.y, r.z - s0.r.z), v: v3(v.x - s0.v.x, v.y - s0.v.y, v.z - s0.v.z) };
  const span = t1 - t0;
  let rho: State = rho0, hOut = opts.hInit ?? 10, forced = 0;
  if (span > 0 && (thrust || iR < 0)) {
    // con empuje (subpasos de ≤ 1 s): RK4 de pasos fijos sobre ρ
    const f: Deriv = (tt, y, out) => { out[0] = y[3]; out[1] = y[4]; out[2] = y[5]; accel(tt, y[0], y[1], y[2], y[3], y[4], y[5], out, false); };
    let y: Float64Array = Float64Array.from([rho0.r.x, rho0.r.y, rho0.r.z, rho0.v.x, rho0.v.y, rho0.v.z]);
    const m = Math.max(1, Math.ceil(span / 0.25)), hh = span / m;
    for (let k = 0; k < m; k++) y = rk4Step(f, t0 + k * hh, y, hh);
    rho = { r: v3(y[0], y[1], y[2]), v: v3(y[3], y[4], y[5]) };
  } else if (span > 0) {
    const f: Deriv = (tt, d, out) => {
      const o = propagate(rho0, muR, tt - t0);
      const rx = o.r.x + d[0], ry = o.r.y + d[1], rz = o.r.z + d[2];
      accel(tt, rx, ry, rz, o.v.x + d[3], o.v.y + d[4], o.v.z + d[5], out, true);
      // g_R(ρ) − g_R(ρ_osc): la diferencia es chica, pero cada término es exacto en doble precisión
      const r2 = rx * rx + ry * ry + rz * rz, k = -muR / (r2 * Math.sqrt(r2));
      const o2 = o.r.x * o.r.x + o.r.y * o.r.y + o.r.z * o.r.z, ko = -muR / (o2 * Math.sqrt(o2));
      out[0] = d[3]; out[1] = d[4]; out[2] = d[5];
      out[3] += k * rx - ko * o.r.x; out[4] += k * ry - ko * o.r.y; out[5] += k * rz - ko * o.r.z;
    };
    const res = dopri5Integrate(f, t0, new Float64Array(6), t1, { atol: opts.atol ?? ARC_ATOL, rtol: opts.rtol ?? ARC_RTOL, hInit: opts.hInit ?? 10, hMax: Math.min(span, opts.hMax ?? span), hMin: 1e-3, maxSteps: 10_000_000 });
    const d = res.y, o = propagate(rho0, muR, span);
    rho = { r: v3(o.r.x + d[0], o.r.y + d[1], o.r.z + d[2]), v: v3(o.v.x + d[3], o.v.y + d[4], o.v.z + d[5]) };
    hOut = res.h; forced = res.forced;
  }
  const s1 = sys.stateOf(refId, t1);
  return { r: v3(s1.r.x + rho.r.x, s1.r.y + rho.r.y, s1.r.z + rho.r.z), v: v3(s1.v.x + rho.v.x, s1.v.y + rho.v.y, s1.v.z + rho.v.z), h: hOut, forced };
}

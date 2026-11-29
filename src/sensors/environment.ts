// VERDAD → entorno físico de la nave: iluminación, radiación, polvo, campo magnético, fulguraciones.
import type { Vec3 } from '../core/vec3.ts';
import { v3, sub, len, norm, scale, dot, add, cross } from '../core/vec3.ts';
import { qRotate } from '../core/quat.ts';
import type { Universe } from '../universe/universe.ts';
import { shadowFactor, muOf } from '../universe/system.ts';
import type { StarSystem } from '../universe/system.ts';
import type { Environment } from '../ship/ship.ts';
import { SIGMA_SB, DAY, AU } from '../core/units.ts';
import { hashSeed } from '../core/rng.ts';

const GCR = 1.2e-3 / DAY;   // Sv/s fondo galáctico sin blindaje (≈ 1,2 mSv/día)

/** Fulguraciones de una estrella (determinista por hora). Devuelve las activas en t con su intensidad relativa. */
export function flaresAround(sys: StarSystem, t: number, windowH = 12): { t0: number; energy: number }[] {
  const st = sys.star;
  if (!st.flare) return [];
  const out: { t0: number; energy: number }[] = [];
  const h0 = Math.floor(t / 3600);
  for (let h = h0 - windowH; h <= h0; h++) {
    const r = (hashSeed(`${sys.def.id}:${h}:${st.flare.seedOffset}`) % 100000) / 100000;
    if (r < st.flare.rate / 24) {
      const r2 = (hashSeed(`${sys.def.id}:${h}:e`) % 100000) / 100000;
      out.push({ t0: h * 3600 + r2 * 3600, energy: st.flare.meanEnergy * (-Math.log(1 - r2 * 0.98)) });
    }
  }
  return out;
}

/** Brillo óptico relativo de la estrella por fulguraciones (visto en t, ya con retardo de luz). */
export function flareBrightening(sys: StarSystem, tSeen: number): number {
  let b = 0;
  for (const f of flaresAround(sys, tSeen, 3)) {
    const dt = tSeen - f.t0;
    if (dt >= 0) b += (f.energy / 1e25) * 0.02 * Math.exp(-dt / 900);
  }
  return b;
}

export function torusDensity(sys: StarSystem, x: Vec3, t: number): { n: number; vDust: Vec3 | null } {
  let n = 0;
  let vD: Vec3 | null = null;
  for (const tor of sys.def.tori) {
    const ps = sys.stateOf(tor.parent, t);
    const d = sub(x, ps.r);
    const normal = qRotate(sys.def.plane, v3(0, 0, 1));
    const z = dot(d, normal);
    const inPlane = sub(d, scale(normal, z));
    const rc = len(inPlane);
    const mid = (tor.rMin + tor.rMax) / 2, w = (tor.rMax - tor.rMin) / 2;
    const nn = tor.peakDensity * Math.exp(-Math.pow((rc - mid) / w, 2) * 2) * Math.exp(-Math.pow(z / tor.halfThickness, 2));
    if (nn > n * 0.01) {
      const mu = muOf(sys.byId.get(tor.parent)!);
      const vc = Math.sqrt(mu / Math.max(rc, 1e3));
      const dirOrb = norm(cross(normal, inPlane));
      const vDust = add(ps.v, scale(dirOrb, vc));
      n += nn;
      vD = vDust;
    }
    // pluma: densa sobre el polo sur de la luna fuente
    const src = sys.byId.get(tor.source)!;
    if (src.surface.plume) {
      const sp = sys.stateOf(src.id, t);
      const south = scale(normal, -1);
      const above = sub(x, add(sp.r, scale(south, src.radius)));
      const h = dot(above, south);
      const lat = len(sub(above, scale(south, h)));
      if (h > 0 && h < src.surface.plume.height * 1.5) {
        const width = 40e3 + h * 0.6;
        const np = 0.6 * Math.exp(-h / (src.surface.plume.height * 0.5)) * Math.exp(-Math.pow(lat / width, 2));
        if (np > n) { n = np; vD = sp.v; }
      }
    }
  }
  return { n, vDust: vD };
}

/** Campo magnético (dipolos de planetas) en x. Unidades: T. */
/** onlyId: sólo el dipolo de ese cuerpo (sin respuestas inducidas). */
export function magneticField(sys: StarSystem, x: Vec3, t: number, onlyId?: string): Vec3 {
  let B = v3();
  for (const b of sys.order) {
    const dip = b.surface.magnetic?.dipole;
    if (!dip || (onlyId && b.id !== onlyId)) continue;
    const p = sys.posOf(b.id, t);
    const r = sub(x, p);
    const rl = len(r);
    if (rl < b.radius) continue;
    const spin = (b.surface.rotationPeriod ?? 1e5);
    const tilt = 10 * Math.PI / 180, ph = (2 * Math.PI * t) / spin;
    const m = scale(qRotate(sys.def.plane, v3(Math.sin(tilt) * Math.cos(ph), Math.sin(tilt) * Math.sin(ph), Math.cos(tilt))), dip * 1e-7);
    const rh = scale(r, 1 / rl);
    B = add(B, scale(sub(scale(rh, 3 * dot(m, rh)), m), 1 / (rl * rl * rl)));
  }
  if (onlyId) return B;
  // respuesta inducida de lunas con océano: dipolo opuesto a la componente variable del campo
  for (const b of sys.order) {
    const k = b.surface.magnetic?.induced;
    if (!k || !b.parent) continue;
    const p = sys.posOf(b.id, t);
    const r = sub(x, p);
    const rl = len(r);
    if (rl > 12 * b.radius || rl < b.radius) continue;
    // (antes se copiaba el sistema con { ...sys }, que pierde los métodos de la clase: fallaba a < 12 radios de la luna)
    const Bp = magneticField(sys, p, t, b.parent);
    const Bavg = magneticField(sys, p, t - 6.35 * 3600, b.parent);
    const Bvar = scale(sub(Bp, Bavg), 0.5);
    const mInd = scale(Bvar, -k * 0.5 * Math.pow(b.radius, 3));
    const rh = scale(r, 1 / rl);
    B = add(B, scale(sub(scale(rh, 3 * dot(mInd, rh)), mInd), 1 / (rl * rl * rl)));
  }
  return B;
}

/** Entorno completo en la posición de la nave. vShip para velocidades relativas. */
export function computeEnvironment(u: Universe, sid: string, x: Vec3, vShip: Vec3, t: number): Environment {
  if (sid === 'transito') {
    return { irradiance: 0, starDir: v3(1, 0, 0), illuminated: 0, planetIR: 0, doseRateExt: GCR * 0.3, dustDensity: 0, dustRelSpeed: 0, bField: v3(), particleBase: 2 };
  }
  const sys = u.sys(sid);
  const st = sys.star;
  const sp = sys.posOf(st.id, t);
  const toStar = sub(sp, x);
  const d = len(toStar);
  let illum = 1;
  for (const b of sys.order) {
    if (b.kind !== 'planet' && b.kind !== 'moon') continue;
    illum = Math.min(illum, shadowFactor(x, sp, st.radius, sys.posOf(b.id, t), b.radius));
  }
  const flare = 1 + flareBrightening(sys, t - d / 299792458);
  const irr = ((st.lum ?? 0) / (4 * Math.PI * d * d)) * illum * flare;
  // IR de planetas cercanos
  let pIR = 0;
  for (const b of sys.order) {
    if (b.kind !== 'planet') continue;
    const r = len(sub(sys.posOf(b.id, t), x));
    const dS = len(sys.posOf(b.id, t));
    const Teq = Math.pow(((st.lum ?? 0) * (1 - b.surface.albedo)) / (16 * Math.PI * SIGMA_SB * dS * dS), 0.25);
    pIR += SIGMA_SB * Math.pow(Teq, 4) * Math.min(1, Math.pow(b.radius / r, 2));
  }
  // radiación: fondo + partículas de fulguraciones (llegan ~30 min/UA después) + cinturones
  let dose = GCR;
  for (const f of flaresAround(sys, t, 10)) {
    const arrive = f.t0 + 1800 * (d / AU) + d / 299792458;
    const dtA = t - arrive;
    if (dtA > 0) dose += (f.energy / 1e25) * 2.0e-6 * Math.pow(AU / d, 2) * Math.exp(-dtA / (3 * 3600));
  }
  let particleBase = 3;
  for (const b of sys.order) {
    if (!b.surface.magnetic?.dipole) continue;
    const r = len(sub(sys.posOf(b.id, t), x));
    if (r < 3e9) {
      // cinturones de un gigante tipo Saturno (débiles): ~4 mSv/h a 300 000 km, ∝ r⁻³, tope 40 mSv/h
      const belt = 1.1e-6 * Math.pow(Math.max(r, 2 * b.radius) / 3e8, -3);
      dose += Math.min(belt, 1.1e-5);
      particleBase += Math.min(5000, belt / 1e-8);
    }
  }
  particleBase += (dose - GCR) / 1e-8;
  const dust = torusDensity(sys, x, t);
  const rel = dust.n > 1e-9 && dust.vDust ? len(sub(vShip, dust.vDust)) : 0;
  return {
    irradiance: irr, starDir: scale(toStar, 1 / d), illuminated: illum, planetIR: pIR,
    doseRateExt: dose, dustDensity: dust.n, dustRelSpeed: rel, bField: magneticField(sys, x, t), particleBase,
  };
}

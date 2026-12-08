// VERDAD → MEDICIÓN. Cada instrumento tiene sensibilidad, resolución, campo, consumo y tiempo de integración.
// La medición se calcula con la posición retardada (tiempo de luz) y ruido gaussiano.
import type { Vec3 } from '../core/vec3.ts';
import { v3, sub, len, norm, scale, dot, add, angleBetween, cross } from '../core/vec3.ts';
import { qRotate } from '../core/quat.ts';
import type { Universe } from '../universe/universe.ts';
import type { StarSystem, BodyDef } from '../universe/system.ts';
import { shadowFactor } from '../universe/system.ts';
import type { ShipState, InstrumentId } from '../ship/ship.ts';
import { C, SIGMA_SB, DEG } from '../core/units.ts';
import type { Rng } from '../core/rng.ts';
import { SHIP } from '../ship/config.ts';
import { torusDensity } from './environment.ts';

export interface InstrumentSpec {
  id: InstrumentId; name: string; fovDeg: number; resolution: number; // rad
  minTime: number; maxTime: number; desc: string;
}

export const INSTRUMENTS: Record<InstrumentId, InstrumentSpec> = {
  cam: { id: 'cam', name: 'Cámara óptica 0,5 m', fovDeg: 2.0, resolution: 1.2e-6, minTime: 10, maxTime: 3600, desc: 'Dirección, brillo, fase y diámetro aparente. Magnitud límite 18 + 1,25·log₁₀(t/60 s).' },
  ir: { id: 'ir', name: 'Infrarrojo térmico 3–25 µm', fovDeg: 1.0, resolution: 2.4e-5, minTime: 30, maxTime: 3600, desc: 'Temperatura de brillo y flujo térmico. Requiere 20 min de enfriamiento.' },
  spec: { id: 'spec', name: 'Espectrómetro UV–IR', fovDeg: 0.5, resolution: 5e-6, minTime: 300, maxTime: 7200, desc: 'Composición por absorción/emisión. Ideal en ocultaciones o a gran ángulo de fase.' },
  radar: { id: 'radar', name: 'Radar banda X', fovDeg: 2.0, resolution: 1e-3, minTime: 1, maxTime: 60, desc: 'Distancia y velocidad radial. Alcance ∝ (P·σ)^¼.' },
  lidar: { id: 'lidar', name: 'Lidar', fovDeg: 5.0, resolution: 1e-4, minTime: 1, maxTime: 30, desc: 'Distancia y velocidad relativa precisas hasta 500 km.' },
  mag: { id: 'mag', name: 'Magnetómetro', fovDeg: 360, resolution: 0, minTime: 1, maxTime: 1e9, desc: 'Campo magnético en la posición de la nave (in situ).' },
  particles: { id: 'particles', name: 'Detector de partículas', fovDeg: 360, resolution: 0, minTime: 1, maxTime: 1e9, desc: 'Polvo, iones y radiación in situ. Sonificado como cuentas.' },
};

export const F_SUN_1AU = 1361;
export const appMag = (flux: number) => -26.74 - 2.5 * Math.log10(Math.max(flux, 1e-40) / F_SUN_1AU);
export const camLimitFlux = (t: number) => F_SUN_1AU * Math.pow(10, -(18 + 1.25 * Math.log10(Math.max(t, 1) / 60) + 26.74) / 2.5);
export const irLimitFlux = (t: number) => 5e-17 / Math.sqrt(Math.max(t, 1) / 60);

/** Posición retardada de un cuerpo vista desde x en tRecv (iteración de tiempo de luz). */
export function retardedState(sys: StarSystem, id: string, x: Vec3, tRecv: number) {
  let tE = tRecv;
  for (let k = 0; k < 3; k++) tE = tRecv - len(sub(sys.posOf(id, tE), x)) / C;
  return { r: sys.posOf(id, tE), v: sys.stateOf(id, tE).v, tEmit: tE };
}

const lambert = (a: number) => (Math.sin(a) + (Math.PI - a) * Math.cos(a)) / Math.PI;

/** Flujo reflejado (W/m²) de un cuerpo en el observador. */
export function reflectedFlux(sys: StarSystem, b: BodyDef, pos: Vec3, obs: Vec3, t: number): number {
  const st = sys.star;
  const sp = sys.posOf(st.id, t);
  const ds = len(sub(pos, sp)), dobs = len(sub(pos, obs));
  if (b.kind === 'star') return (st.lum ?? 0) / (4 * Math.PI * dobs * dobs);
  let shade = 1;
  for (const o of sys.order) if (o.id !== b.id && (o.kind === 'planet' || o.kind === 'moon')) shade = Math.min(shade, shadowFactor(pos, sp, st.radius, sys.posOf(o.id, t), o.radius));
  const S = ((st.lum ?? 0) / (4 * Math.PI * ds * ds)) * shade;
  const alpha = angleBetween(sub(sp, pos), sub(obs, pos));
  const area = b.surface.crossSection ?? Math.PI * b.radius * b.radius;
  return (S * b.surface.albedo * area * lambert(alpha)) / (Math.PI * dobs * dobs) * (2 / 3);
}

/** Temperaturas superficiales (verdad) relevantes para el IR. */
export function surfaceTemps(sys: StarSystem, b: BodyDef, pos: Vec3, t: number) {
  const st = sys.star;
  const sp = sys.posOf(st.id, t);
  const ds = len(sub(pos, sp));
  let shade = 1;
  for (const o of sys.order) if (o.id !== b.id && (o.kind === 'planet' || o.kind === 'moon')) shade = Math.min(shade, shadowFactor(pos, sp, st.radius, sys.posOf(o.id, t), o.radius));
  const S = ((st.lum ?? 0) / (4 * Math.PI * ds * ds)) * shade;
  const eps = b.surface.emissivity;
  const tInt = Math.pow((b.surface.internalFlux ?? 0) / (eps * SIGMA_SB) + 30 ** 4, 0.25);
  const tSub = Math.pow((S * (1 - b.surface.albedo)) / (eps * SIGMA_SB) + tInt ** 4, 0.25);
  const tNight = tInt;
  // polo (lat −80°): iluminación rasante
  const tPoleIllum = Math.pow((S * (1 - b.surface.albedo) * Math.cos(80 * DEG)) / (eps * SIGMA_SB) + tInt ** 4, 0.25);
  let tHot = 0;
  if (b.surface.hotspot) {
    const hs = b.surface.hotspot;
    // variación con la fase orbital (máximo de esfuerzo de marea cerca del apoastro)
    const el = b.elements;
    let phaseMod = 1;
    if (el && hs.phaseAmp) {
      const n = Math.sqrt(el.mu / el.a ** 3);
      const M = el.M0 + n * (t - el.epoch);
      phaseMod = 1 + hs.phaseAmp * 0.5 * (1 - Math.cos(M));
    }
    tHot = Math.pow(Math.pow(hs.temp, 4) * phaseMod + tPoleIllum ** 4 * 0.2, 0.25);
  }
  if (b.surface.rtgPower) {
    const T = Math.pow(b.surface.rtgPower / (eps * SIGMA_SB * 20) + Math.pow(S * (1 - b.surface.albedo) / (4 * eps * SIGMA_SB), 1), 0.25);
    return { tSub: T, tNight: T, tPoleIllum: T, tHot: 0, shade, S };
  }
  return { tSub, tNight, tPoleIllum, tHot, shade, S };
}

export function thermalFlux(sys: StarSystem, b: BodyDef, pos: Vec3, obs: Vec3, t: number): number {
  const d = len(sub(pos, obs));
  if (b.surface.rtgPower) {
    const T = surfaceTemps(sys, b, pos, t).tSub;
    return (b.surface.emissivity * SIGMA_SB * T ** 4 * 20) / (4 * Math.PI * d * d);
  }
  if (b.kind === 'star') return 0;
  const ts = surfaceTemps(sys, b, pos, t);
  const tAvg = Math.pow((ts.tSub ** 4 + ts.tNight ** 4) / 2, 0.25) * 0.85;
  return (b.surface.emissivity * SIGMA_SB * tAvg ** 4 * Math.PI * b.radius * b.radius) / (Math.PI * d * d);
}

export interface Measurement {
  instrument: InstrumentId;
  targetId: string;            // id del cuerpo (correlación del rastreo)
  tRecv: number; tEmit: number;
  ok: boolean;
  reason?: string;
  dir?: Vec3; sigAng?: number;
  magnitude?: number;
  angDiam?: number; angDiamSig?: number;
  range?: number; rangeSig?: number; rangeRate?: number;
  thermal?: { tDisk: number; tHot?: number; tHotSig: number; tSig: number; tPoleExpected: number; eclipsed: boolean; resolved: boolean; flux: number };
  spectrum?: { species: { name: string; snr: number }[]; geometry: string };
  relVel?: Vec3;               // lidar
}

/** ¿El cuerpo está dentro del campo del instrumento (con la nave apuntando con +X)? Usa la dirección verdadera retardada. */
export function inFov(ship: ShipState, dirTrue: Vec3, fovDeg: number): boolean {
  if (fovDeg >= 360) return true;
  const fwd = qRotate(ship.q, v3(1, 0, 0));
  return angleBetween(fwd, dirTrue) <= (fovDeg * DEG) / 2;
}

function noisyDir(d: Vec3, sig: number, rng: Rng): Vec3 {
  const e1 = norm(cross(d, Math.abs(d.z) < 0.9 ? v3(0, 0, 1) : v3(1, 0, 0)));
  const e2 = cross(d, e1);
  return norm(add(d, add(scale(e1, rng.gauss(0, sig)), scale(e2, rng.gauss(0, sig)))));
}

/** Ejecuta la medición final de una integración de duración t. */
export function measure(u: Universe, ship: ShipState, inst: InstrumentId, targetId: string, tInt: number, tNow: number, rng: Rng): Measurement {
  const base: Measurement = { instrument: inst, targetId, tRecv: tNow, tEmit: tNow, ok: false };
  if (ship.systemId === 'transito') return { ...base, reason: 'Sensores ciegos dentro de la burbuja.' };
  const sys = u.sys(ship.systemId);
  const b = sys.byId.get(targetId);
  if (!b) return { ...base, reason: 'Objetivo inexistente en el campo.' };
  const ret = retardedState(sys, targetId, ship.r, tNow);
  const rel = sub(ret.r, ship.r);
  const d = len(rel);
  const dir = scale(rel, 1 / d);
  const spec = INSTRUMENTS[inst];
  base.tEmit = ret.tEmit;
  if (!inFov(ship, dir, spec.fovDeg)) return { ...base, reason: 'El objetivo no estaba en el campo del instrumento (¿modelo impreciso o mala puntería?).' };
  // ocultación por otro cuerpo
  for (const o of sys.order) {
    if (o.id === targetId || o.kind === 'station' || o.kind === 'probe') continue;
    const op = sys.posOf(o.id, tNow);
    const toO = sub(op, ship.r);
    const proj = dot(toO, dir);
    if (proj > 0 && proj < d && len(sub(toO, scale(dir, proj))) < o.radius) return { ...base, reason: `Ocultado por ${o.name}.` };
  }
  switch (inst) {
    case 'cam': {
      const F = reflectedFlux(sys, b, ret.r, ship.r, ret.tEmit);
      const snr = (F / camLimitFlux(tInt)) * 5;
      if (snr < 5) return { ...base, reason: `Señal insuficiente (mag ${appMag(F).toFixed(1)}, límite ${(18 + 1.25 * Math.log10(tInt / 60)).toFixed(1)}).` };
      const sig = Math.max(spec.resolution * 0.05, spec.resolution / Math.sqrt(snr));
      const ang = (2 * b.radius) / d;
      const resolved = ang > 3 * spec.resolution;
      return { ...base, ok: true, dir: noisyDir(dir, sig, rng), sigAng: sig, magnitude: appMag(F) + rng.gauss(0, 0.02),
        angDiam: resolved ? ang + rng.gauss(0, spec.resolution * 0.3) : undefined, angDiamSig: resolved ? spec.resolution * 0.3 : undefined };
    }
    case 'ir': {
      if (ship.irCool < 1) return { ...base, reason: 'Detector IR aún no alcanzó su temperatura de operación.' };
      const F = thermalFlux(sys, b, ret.r, ship.r, ret.tEmit);
      const snr = (F / irLimitFlux(tInt)) * 5;
      if (snr < 5) return { ...base, reason: 'Flujo térmico bajo el umbral de detección.' };
      const ts = surfaceTemps(sys, b, ret.r, ret.tEmit);
      const resolvedDisk = (2 * b.radius) / d > 3 * spec.resolution;
      const hotRes = b.surface.hotspot ? b.surface.hotspot.radius / d > 1.5 * spec.resolution : false;
      // el detector de bajo ruido (mejora instalada en un puerto) escala el ruido de la temperatura
      const tSig = (2.5 / Math.sqrt(tInt / 60) + (resolvedDisk ? 0 : 6)) * SHIP.irNoise;
      const tDisk = b.surface.rtgPower ? ts.tSub : Math.pow((ts.tSub ** 4 * Math.max(ts.shade, 0.02) + ts.tNight ** 4) / 2, 0.25);
      const sig = Math.max(spec.resolution * 0.05, spec.resolution / Math.sqrt(snr));
      return { ...base, ok: true, dir: noisyDir(dir, sig, rng), sigAng: sig,
        thermal: { tDisk: tDisk + rng.gauss(0, tSig), tHot: hotRes && ts.tHot ? ts.tHot + rng.gauss(0, tSig) : undefined, tHotSig: tSig, tSig,
          tPoleExpected: ts.tPoleIllum, eclipsed: ts.shade < 0.05, resolved: resolvedDisk, flux: F } };
    }
    case 'spec': {
      const species: { name: string; snr: number }[] = [];
      let geometry = 'reflexión';
      const st = sys.star;
      const sp = sys.posOf(st.id, tNow);
      const phase = angleBetween(sub(sp, ret.r), sub(ship.r, ret.r));
      if (b.surface.plume) {
        // ocultación: la estrella detrás de la pluma vista desde la nave
        const toStar = norm(sub(sp, ship.r));
        const plumeCenter = add(ret.r, scale(qRotate(sys.def.plane, v3(0, 0, -1)), b.radius + b.surface.plume.height * 0.4));
        const toPl = sub(plumeCenter, ship.r);
        const off = len(sub(toPl, scale(toStar, dot(toPl, toStar))));
        const occult = dot(toPl, toStar) > 0 && off < b.surface.plume.height * 0.6;
        const highPhase = phase > 150 * DEG;
        geometry = occult ? 'ocultación estelar' : highPhase ? 'dispersión frontal (alta fase)' : 'reflexión (pluma tenue)';
        const gain = occult ? 40 : highPhase ? 6 : 0.4;
        const k = gain * Math.sqrt(tInt / 600) * Math.min(1, 4e8 / d);
        const thresholds: Record<string, number> = { 'H₂O': 1, 'CO₂': 4, 'NH₃': 6, 'NaCl': 1e9, 'H₂': 25, 'CH₄': 12, 'SiO₂ (nanogranos)': 1e9 };
        for (const sp2 of b.surface.plume.species) {
          const th = thresholds[sp2] ?? 10;
          const snr = (k / th) * 5 * (1 + rng.gauss(0, 0.1));
          if (snr >= 3) species.push({ name: sp2, snr });
        }
      }
      const F = reflectedFlux(sys, b, ret.r, ship.r, ret.tEmit);
      const snrS = (F / camLimitFlux(tInt)) * 0.5;
      if (snrS > 5) for (const c of b.surface.composition) species.push({ name: `${c} (superficie)`, snr: Math.min(200, snrS) });
      if (!species.length) return { ...base, reason: `Sin líneas detectables (${geometry}).` };
      return { ...base, ok: true, spectrum: { species, geometry } };
    }
    case 'radar': {
      const sigma = b.surface.crossSection ?? Math.PI * b.radius * b.radius * 0.1;
      const rMax = 5e7 * Math.pow(sigma, 0.25) * (ship.components.radar.health);
      if (d > rMax) return { ...base, reason: `Fuera de alcance de radar (${(rMax / 1e9).toFixed(2)} Gm para este blanco).` };
      const rs = 15 + d * 1e-9;
      const rr = dot(sub(ret.v, ship.v), dir);
      return { ...base, ok: true, range: d - (b.kind === 'probe' || b.kind === 'station' ? 0 : b.radius) + rng.gauss(0, rs), rangeSig: rs, rangeRate: rr + rng.gauss(0, 0.01) };
    }
    case 'lidar': {
      if (d > 5e5) return { ...base, reason: 'Fuera del alcance del lidar (500 km).' };
      const rv = sub(ret.v, ship.v);
      return { ...base, ok: true, range: d + rng.gauss(0, 0.05), rangeSig: 0.05, relVel: add(rv, v3(rng.gauss(0, 0.005), rng.gauss(0, 0.005), rng.gauss(0, 0.005))) };
    }
    default:
      return { ...base, reason: 'Instrumento in situ: ver telemetría.' };
  }
}

/** Barrido de detección: objetos del sistema visibles con el instrumento dado en un cono alrededor de una dirección. */
export function survey(u: Universe, ship: ShipState, inst: 'cam' | 'ir', coneDeg: number, tInt: number, tNow: number): { id: string; dir: Vec3; flux: number }[] {
  if (ship.systemId === 'transito') return [];
  const sys = u.sys(ship.systemId);
  const fwd = qRotate(ship.q, v3(1, 0, 0));
  const out: { id: string; dir: Vec3; flux: number }[] = [];
  for (const b of sys.order) {
    if (b.kind === 'star') continue;
    const ret = retardedState(sys, b.id, ship.r, tNow);
    const rel = sub(ret.r, ship.r);
    const dir = norm(rel);
    if (angleBetween(fwd, dir) > (coneDeg * DEG) / 2) continue;
    const F = inst === 'cam' ? reflectedFlux(sys, b, ret.r, ship.r, ret.tEmit) : thermalFlux(sys, b, ret.r, ship.r, ret.tEmit);
    const lim = inst === 'cam' ? camLimitFlux(tInt) : irLimitFlux(tInt);
    if (F > lim) out.push({ id: b.id, dir, flux: F });
  }
  return out;
}

/** Lectura in situ del detector de polvo (para sondas y nave). */
export function dustReading(u: Universe, sid: string, x: Vec3, t: number) {
  return torusDensity(u.sys(sid), x, t);
}

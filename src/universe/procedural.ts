// Sistemas generados a partir del catálogo: la ESTRELLA es real (posición y tipo espectral del catálogo; masa, radio y
// luminosidad por la relación de secuencia principal, con una dispersión verdadera que la tripulación no conoce); los
// PLANETAS los genera el juego con una semilla fija por estrella (ficticios), salvo el Sol, cuyos planetas son los reales.
// Los nombres de exoplanetas catalogados se conservan; sus órbitas son generadas.
import { v3 } from '../core/vec3.ts';
import { qFromAxisAngle, qMul } from '../core/quat.ts';
import { G, AU, M_EARTH, R_EARTH, M_JUP, R_JUP, DEG, L_SUN } from '../core/units.ts';
import { stellarFromSpectral } from './stellar.ts';
import type { SystemDef, BodyDef } from './system.ts';
import type { CatalogStar } from './universe.ts';

/** Estrellas del catálogo que ya tienen un sistema del escenario. */
export const CATALOG_SYSTEMS: Record<string, string> = { 'hd-191408': 'hr7703', 'hd-191849': 'gj784' };
export const sysIdForStar = (starId: string) => CATALOG_SYSTEMS[starId] ?? starId;
export const starIdForSys = (sysId: string) => Object.entries(CATALOG_SYSTEMS).find(([, s]) => s === sysId)?.[0] ?? sysId;

const hashSeed = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
function mulberry(seed: number) { return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** Nombre legible: el catálogo trae mayúsculas ("PROXIMA CENTAURI"); las designaciones (HD, GJ…) quedan como están. */
export function displayName(raw: string): string {
  const keep = /^(HD|GJ|HIP|HR|LHS|LP|BD|CD|WD|TYC|LTT|LFT|G|L|V|AD|AX|EV|EZ|FL|GX|YZ|DX|EQ|CW|CC|DENIS|WISE|2MASS|SCR|UGPS|SDSS|LSPM|NLTT|SO|II|III|IV|VI)$/;
  return raw.split(/(\s+)/).map(w => (/^[A-ZÁÉÍÓÚÑ']{3,}$/.test(w) && !keep.test(w) ? w[0] + w.slice(1).toLowerCase() : w)).join('');
}

const M_MOON = 7.342e22;
const el = (a: number, e: number, i: number, raan: number, argp: number, M0: number, Mparent: number, m: number) =>
  ({ a, e, i: i * DEG, raan: raan * DEG, argp: argp * DEG, M0: M0 * DEG, epoch: 0, mu: G * (Mparent + m) });

/** Planetas del Sol: aspecto, rotación (h) e inclinación del eje (°; > 90 = rotación retrógrada). */
const SOL_LOOK: [string, number, number][] = [
  ['mercury', 1407.6, 0.03], ['venus', 5832.5, 177.4], ['earth', 23.93, 23.44], ['mars', 24.62, 25.19],
  ['jupiter', 9.93, 3.13], ['saturn', 10.66, 26.73], ['uranus', 17.24, 97.77], ['neptune', 16.11, 28.32],
];

/** Temperatura de equilibrio (K) de un planeta a `aAU` de una estrella de `lumSun` luminosidades solares. */
export function equilibriumTemp(lumSun: number, aAU: number, albedo: number): number {
  return 278.6 * Math.pow(Math.max(1e-6, lumSun), 0.25) / Math.sqrt(aAU) * Math.pow(1 - albedo, 0.25);
}

/**
 * Clase visual de un planeta generado según su tipo, su temperatura de equilibrio y su masa (con una semilla propia del
 * sistema): mundos de lava, nubes como Venus, desiertos, oceánicos con nubes, fríos y helados; gigantes calientes,
 * templados con nubes de agua o fríos con bandas de amoníaco; subneptunos calientes con bruma o gigantes de hielo.
 * Algunos gigantes fríos tienen anillos.
 */
function lookFor(kind: 'rock' | 'ice' | 'gas' | 'neptune', teq: number, mE: number, rl: () => number): { type: string; rings?: 'bright' | 'dark' } {
  const u = rl();
  if (kind === 'rock') {
    if (teq > 1000) return { type: 'lava' };
    if (teq > 600) return { type: u < 0.45 ? 'cloudy' : 'scorched' };
    if (teq > 330) return { type: u < 0.35 ? 'cloudy' : 'desert' };
    if (teq >= 200) return { type: mE >= 0.3 ? (u < 0.5 ? 'oceanic' : u < 0.75 ? 'rusty' : 'barren') : (u < 0.5 ? 'rusty' : 'barren') };
    return { type: u < 0.5 ? 'frozen' : 'barren' };
  }
  if (kind === 'ice') return { type: 'ice' };
  if (kind === 'gas') {
    const type = teq > 900 ? 'hotjupiter' : teq > 350 ? 'warmgiant' : 'coldgiant';
    return teq < 300 && rl() < 0.4 ? { type, rings: rl() < 0.6 ? 'bright' : 'dark' } : { type };
  }
  const type = teq > 500 ? 'hotneptune' : 'icegiant';
  return rl() < 0.25 ? { type, rings: 'dark' } : { type };
}

/** Planetas reales del Sol: [nombre, a (UA), masa (M⊕), radio (R⊕), albedo, composición]. */
const SOL_PLANETS: [string, number, number, number, number, string[]][] = [
  ['Mercurio', 0.387, 0.055, 0.383, 0.09, ['regolito', 'silicatos']], ['Venus', 0.723, 0.815, 0.949, 0.76, ['basalto']],
  ['Tierra', 1.0, 1.0, 1.0, 0.3, ['silicatos', 'agua']], ['Marte', 1.524, 0.107, 0.532, 0.25, ['regolito', 'óxidos de hierro']],
  ['Júpiter', 5.203, 317.8, 11.21, 0.5, ['H₂', 'He']], ['Saturno', 9.537, 95.2, 9.45, 0.34, ['H₂', 'He']],
  ['Urano', 19.19, 14.5, 4.0, 0.3, ['H₂', 'He', 'CH₄']], ['Neptuno', 30.07, 17.1, 3.88, 0.29, ['H₂', 'He', 'CH₄']],
];

export function systemFromCatalog(st: CatalogStar): SystemDef {
  const r = mulberry(hashSeed(st.id));
  // el aspecto usa su propia secuencia (semilla del sistema): no altera órbitas ni masas de los sistemas ya generados
  const rl = mulberry(hashSeed(st.id + ':aspecto'));
  const g = (s = 1) => { let u = 0; for (let k = 0; k < 6; k++) u += r(); return (u - 3) * s / Math.sqrt(0.5); };   // ≈ normal
  const sp = stellarFromSpectral(st.spec);
  const sid = st.id;
  const name = st.id === 'sol' ? 'Sol' : displayName(st.name);
  // la masa verdadera se aparta de la del tipo espectral (lo que sabe la tripulación) según la dispersión del modelo
  const mStar = st.id === 'sol' ? sp.mass : sp.mass * Math.max(0.4, 1 + g(sp.massSigmaFrac * 0.6));
  const bodies: BodyDef[] = [{
    id: sid, name, kind: 'star', parent: null, mass: mStar, radius: sp.radius, provenance: 'catalogo',
    teff: sp.teff, lum: sp.lum, spectral: st.spec, surface: { albedo: 0, emissivity: 1, composition: ['H', 'He'] },
  }];
  const lumSun = sp.lum / L_SUN;
  if (st.id === 'sol') {
    SOL_PLANETS.forEach(([pn, a, m, rad, alb, comp], k) => {
      const mass = m * M_EARTH;
      bodies.push({ id: `${sid}-${'bcdefghi'[k]}`, name: pn, kind: 'planet', parent: sid, mass, radius: rad * R_EARTH, provenance: 'catalogo',
        elements: el(a * AU, 0.02, r() * 3, r() * 360, r() * 360, r() * 360, mStar, mass), surface: { albedo: alb, emissivity: 0.9, composition: comp, rotationPeriod: (10 + r() * 30) * 3600 } });
      const bd = bodies[bodies.length - 1], [look, rotH, obl] = SOL_LOOK[k];
      bd.surface.rotationPeriod = rotH * 3600; bd.surface.obliquity = obl * DEG;
      bd.look = { type: look, teq: equilibriumTemp(1, a, alb), seed: hashSeed(bd.id) % 100000 };
      if (look === 'saturn') bd.surface.rings = { inner: 1.239 * bd.radius, outer: 2.27 * bd.radius, opticalDepth: 1, style: 'saturn' };
      if (look === 'uranus') bd.surface.rings = { inner: 1.64 * bd.radius, outer: 2.01 * bd.radius, opticalDepth: 0.4, style: 'uranus' };
    });
    // la Luna (datos reales) y la Estación Selene en órbita lunar (escenario)
    const earth = bodies.find(b => b.name === 'Tierra')!;
    bodies.push({ id: 'luna', name: 'Luna', kind: 'moon', parent: earth.id, mass: M_MOON, radius: 1_737.4e3, provenance: 'catalogo',
      elements: el(384_400e3, 0.0549, 5.145, 125, 318, 135, earth.mass, M_MOON),
      surface: { albedo: 0.12, emissivity: 0.95, composition: ['regolito', 'basalto (mares)', 'anortosita (tierras altas)'], tidallyLocked: true },
      look: { type: 'moon', teq: 270, seed: 3474 } });
    bodies.push({ id: 'selene', name: 'Estación Selene', kind: 'station', parent: 'luna', mass: 6.5e5, radius: 120, provenance: 'escenario',
      elements: el(5_000e3, 0.0008, 12, 40, 0, 0, M_MOON, 6.5e5),
      surface: { albedo: 0.5, emissivity: 0.8, composition: ['aluminio', 'tela beta', 'malla de oro', 'radiadores'], crossSection: 2_400 } });
  } else {
    const named = st.pl ?? [];
    const evolved = sp.cls === 'wd' || sp.cls === 'giant' || sp.cls === 'bd';
    const n = named.length ? named.length : evolved ? (r() < 0.25 ? 1 : 0) : Math.floor(r() * 5.5);
    const snow = 2.7 * AU * Math.sqrt(Math.max(1e-4, lumSun));
    let a = Math.max(0.02 * AU, 0.12 * AU * Math.sqrt(Math.max(1e-4, lumSun))) * (0.6 + 0.8 * r());
    for (let k = 0; k < n; k++) {
      const u = r();
      let kind: 'rock' | 'ice' | 'gas' | 'neptune';
      if (a > snow) kind = u < 0.45 ? 'gas' : u < 0.75 ? 'neptune' : 'ice';
      else kind = u < 0.85 ? 'rock' : 'gas';
      const mass = kind === 'gas' ? (0.1 + 2.5 * r() * r()) * M_JUP : kind === 'neptune' ? (8 + 14 * r()) * M_EARTH : (0.1 + 3 * r() * r()) * M_EARTH;
      const radius = kind === 'gas' ? (0.85 + 0.25 * r()) * R_JUP : kind === 'neptune' ? (3.3 + 0.9 * r()) * R_EARTH : R_EARTH * Math.pow(mass / M_EARTH, 0.27);
      const comp = kind === 'gas' ? ['H₂', 'He'] : kind === 'neptune' ? ['H₂', 'He', 'CH₄'] : kind === 'ice' ? ['hielo de agua', 'regolito'] : r() < 0.5 ? ['basalto', 'silicatos'] : ['regolito', 'silicatos'];
      const close = a < 0.08 * AU;
      bodies.push({
        id: `${sid}-${'bcdefghi'[k]}`, name: named[k] ? displayName(named[k]) : `${name} ${'bcdefghi'[k]}`, kind: 'planet', parent: sid, mass, radius, provenance: 'generado',
        elements: el(a, 0.08 * r() * r(), 3 * r(), r() * 360, r() * 360, r() * 360, mStar, mass),
        surface: { albedo: kind === 'gas' || kind === 'neptune' ? 0.3 + 0.2 * r() : kind === 'ice' ? 0.5 + 0.3 * r() : 0.1 + 0.2 * r(), emissivity: 0.9, composition: comp, tidallyLocked: close, rotationPeriod: close ? undefined : (9 + 40 * r()) * 3600 },
      });
      const bd = bodies[bodies.length - 1];
      const teq = equilibriumTemp(lumSun, a / AU, bd.surface.albedo);
      const lk = lookFor(kind, teq, mass / M_EARTH, rl);
      bd.look = { type: lk.type, teq, seed: Math.floor(rl() * 100000) };
      bd.surface.obliquity = (rl() < 0.85 ? rl() * 35 : rl() * 180) * DEG;
      if (lk.rings === 'bright') bd.surface.rings = { inner: (1.2 + 0.3 * rl()) * radius, outer: (1.9 + 0.7 * rl()) * radius, opticalDepth: 0.5 + 0.5 * rl(), style: 'bright' };
      else if (lk.rings === 'dark') bd.surface.rings = { inner: (1.6 + 0.3 * rl()) * radius, outer: (2.0 + 0.4 * rl()) * radius, opticalDepth: 0.15 + 0.2 * rl(), style: 'dark' };
      a *= 1.5 + 0.9 * r();
    }
  }
  return {
    id: sid, name, catalogId: displayName(st.name),
    galPos: v3(st.p[0], st.p[1], st.p[2]),
    plane: qMul(qFromAxisAngle(v3(0, 0, 1), r() * 360 * DEG), qFromAxisAngle(v3(1, 0, 0), (r() - 0.5) * 120 * DEG)),
    bodies, tori: [],
    provenanceNote: st.id === 'sol'
      ? 'Estrella y planetas: datos reales (órbitas aproximadas).'
      : `Estrella: catálogo (SIMBAD vía Imperial), ${st.spec}. Planetas: generados por el juego (ficticios)${st.pl?.length ? '; los nombres son de exoplanetas catalogados' : ''}.`,
  };
}

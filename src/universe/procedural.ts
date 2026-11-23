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

const el = (a: number, e: number, i: number, raan: number, argp: number, M0: number, Mparent: number, m: number) =>
  ({ a, e, i: i * DEG, raan: raan * DEG, argp: argp * DEG, M0: M0 * DEG, epoch: 0, mu: G * (Mparent + m) });

/** Planetas reales del Sol: [nombre, a (UA), masa (M⊕), radio (R⊕), albedo, composición]. */
const SOL_PLANETS: [string, number, number, number, number, string[]][] = [
  ['Mercurio', 0.387, 0.055, 0.383, 0.09, ['regolito', 'silicatos']], ['Venus', 0.723, 0.815, 0.949, 0.76, ['basalto']],
  ['Tierra', 1.0, 1.0, 1.0, 0.3, ['silicatos', 'agua']], ['Marte', 1.524, 0.107, 0.532, 0.25, ['regolito', 'óxidos de hierro']],
  ['Júpiter', 5.203, 317.8, 11.21, 0.5, ['H₂', 'He']], ['Saturno', 9.537, 95.2, 9.45, 0.34, ['H₂', 'He']],
  ['Urano', 19.19, 14.5, 4.0, 0.3, ['H₂', 'He', 'CH₄']], ['Neptuno', 30.07, 17.1, 3.88, 0.29, ['H₂', 'He', 'CH₄']],
];

export function systemFromCatalog(st: CatalogStar): SystemDef {
  const r = mulberry(hashSeed(st.id));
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
    });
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

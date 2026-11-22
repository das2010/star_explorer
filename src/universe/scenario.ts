// Escenario de la primera misión: HR 7703 (estación Umbral) → GJ 784 (Cierzo, Ámbar, Plomo, Petrel).
// Estrellas: catálogo (posición, tipo espectral). Planetas, lunas, estación y sonda: generados/escenario (ficticio).
import { v3 } from '../core/vec3.ts';
import { qFromAxisAngle, qMul } from '../core/quat.ts';
import { G, AU, M_SUN, R_SUN, L_SUN, M_EARTH, R_EARTH, M_JUP, R_JUP, DEG, YEAR, LY, C, DAY } from '../core/units.ts';
import type { SystemDef, BodyDef } from './system.ts';
import type { Elements } from '../physics/kepler.ts';

const mu = (M: number, m = 0) => G * (M + m);
const el = (a: number, e: number, i: number, raan: number, argp: number, M0: number, Mparent: number, m = 0): Elements =>
  ({ a, e, i: i * DEG, raan: raan * DEG, argp: argp * DEG, M0: M0 * DEG, epoch: 0, mu: mu(Mparent, m) });

// ── HR 7703 (HD 191408), K2.5V ──────────────────────────────────────────────────
export const HOME_STAR_MASS = 0.78 * M_SUN;
const CENIZA_MASS = 0.11 * M_EARTH;

export const UMBRAL_ORBIT_R = 20_000e3;

function homeSystem(): SystemDef {
  const M = HOME_STAR_MASS;
  const bodies: BodyDef[] = [
    {
      id: 'hr7703', name: 'HR 7703', kind: 'star', parent: null, mass: M, radius: 0.76 * R_SUN,
      provenance: 'catalogo', teff: 4950, lum: 0.29 * L_SUN, spectral: 'K2.5V',
      surface: { albedo: 0, emissivity: 1, composition: ['H', 'He'] },
    },
    {
      id: 'ascua', name: 'Ascua', kind: 'planet', parent: 'hr7703', mass: 0.6 * M_EARTH, radius: 0.85 * R_EARTH,
      elements: el(0.32 * AU, 0.03, 1.2, 40, 10, 200, M, 0.6 * M_EARTH), provenance: 'generado',
      surface: { albedo: 0.12, emissivity: 0.95, composition: ['basalto', 'silicatos'], tidallyLocked: true },
    },
    {
      id: 'ceniza', name: 'Ceniza', kind: 'planet', parent: 'hr7703', mass: CENIZA_MASS, radius: 3_400e3,
      elements: el(0.90 * AU, 0.02, 0, 0, 80, 30, M, CENIZA_MASS), provenance: 'generado',
      surface: { albedo: 0.28, emissivity: 0.93, composition: ['regolito', 'hielo de CO₂ polar'], rotationPeriod: 31 * 3600, obliquity: 18 * DEG,
        atmosphere: { pressure: 600, species: ['CO₂', 'N₂'], scaleHeight: 11e3 } },
    },
    {
      id: 'umbral', name: 'Estación Umbral', kind: 'station', parent: 'ceniza', mass: 4.2e6, radius: 60,
      elements: el(UMBRAL_ORBIT_R, 0.0005, 8, 20, 0, 0, CENIZA_MASS), provenance: 'escenario',
      surface: { albedo: 0.5, emissivity: 0.8, composition: ['aluminio', 'paneles'], crossSection: 2000 },
    },
    {
      id: 'bruma', name: 'Bruma', kind: 'planet', parent: 'hr7703', mass: 0.8 * M_JUP, radius: 0.97 * R_JUP,
      elements: el(3.4 * AU, 0.05, 2.1, 110, 300, 75, M, 0.8 * M_JUP), provenance: 'generado',
      surface: { albedo: 0.34, emissivity: 0.95, composition: ['H₂', 'He', 'NH₃'], rotationPeriod: 10.4 * 3600 },
    },
  ];
  return {
    id: 'hr7703', name: 'HR 7703', catalogId: 'HD 191408',
    galPos: v3(16.7972, 1.551, -10.0),
    plane: qMul(qFromAxisAngle(v3(0, 0, 1), 35 * DEG), qFromAxisAngle(v3(1, 0, 0), 22 * DEG)),
    bodies, tori: [],
    provenanceNote: 'Estrella: catálogo (SIMBAD vía Imperial). Planetas y estación: generados por el juego; el catálogo no registra planetas confirmados.',
  };
}

// ── GJ 784 (HD 191849), M0V ─────────────────────────────────────────────────────
/** Masa verdadera; el catálogo (tipo M0V) sugiere 0,57 ± 0,06 M☉ y la estimación previa de la misión es 0,60. */
export const DEST_STAR_MASS = 0.545 * M_SUN;
export const DEST_STAR_MASS_PRIOR = 0.60 * M_SUN;
export const CIERZO_MASS = 0.34 * M_JUP;
const AMBAR_MASS = 2.6e20;
const PLOMO_MASS = 1.5e22;
export const CIERZO_A = 0.640 * AU;
const AMBAR_A = 240_000e3;
const PLOMO_A = AMBAR_A * Math.pow(2, 2 / 3); // resonancia 2:1

function destSystem(): SystemDef {
  const M = DEST_STAR_MASS;
  const bodies: BodyDef[] = [
    {
      id: 'gj784', name: 'GJ 784', kind: 'star', parent: null, mass: M, radius: 0.58 * R_SUN,
      provenance: 'catalogo', teff: 3850, lum: 0.072 * L_SUN, spectral: 'M0V',
      flare: { rate: 0.6, meanEnergy: 3e25, seedOffset: 7 },
      surface: { albedo: 0, emissivity: 1, composition: ['H', 'He', 'TiO'] },
    },
    {
      id: 'tizon', name: 'Tizón', kind: 'planet', parent: 'gj784', mass: 1.9 * M_EARTH, radius: 1.18 * R_EARTH,
      elements: el(0.11 * AU, 0.05, 0.8, 200, 30, 120, M, 1.9 * M_EARTH), provenance: 'generado',
      surface: { albedo: 0.2, emissivity: 0.95, composition: ['silicatos', 'hierro'], tidallyLocked: true },
    },
    {
      id: 'cierzo', name: 'Cierzo', kind: 'planet', parent: 'gj784', mass: CIERZO_MASS, radius: 0.86 * R_JUP,
      elements: el(CIERZO_A, 0.006, 0, 0, 40, 95, M, CIERZO_MASS), provenance: 'generado',
      surface: { albedo: 0.42, emissivity: 0.95, composition: ['H₂', 'He', 'CH₄', 'NH₃'], rotationPeriod: 12.7 * 3600,
        magnetic: { dipole: 4e19 }, rings: undefined },
    },
    {
      id: 'ambar', name: 'Ámbar', kind: 'moon', parent: 'cierzo', mass: AMBAR_MASS, radius: 410e3,
      elements: el(AMBAR_A, 0.0115, 0.02, 10, 70, 0, CIERZO_MASS, AMBAR_MASS), provenance: 'escenario',
      surface: {
        albedo: 0.88, emissivity: 0.96, composition: ['hielo de H₂O', 'NaCl', 'NH₃·H₂O'], tidallyLocked: true,
        internalFlux: 0.11,
        hotspot: { lat: -80 * DEG, lon: 0, radius: 120e3, temp: 168, area: 4.0e10, phaseAmp: 0.35 },
        plume: { species: ['H₂O', 'NaCl', 'CO₂', 'NH₃', 'H₂', 'CH₄', 'SiO₂ (nanogranos)'], columnDensity: 1.2e20, height: 380e3, rate: 160 },
        magnetic: { dipole: 0, induced: 0.85 },
      },
    },
    {
      id: 'plomo', name: 'Plomo', kind: 'moon', parent: 'cierzo', mass: PLOMO_MASS, radius: 1_130e3,
      elements: el(PLOMO_A, 0.004, 0.3, 30, 200, 180.4, CIERZO_MASS, PLOMO_MASS), provenance: 'escenario',
      surface: { albedo: 0.35, emissivity: 0.95, composition: ['hielo sucio', 'silicatos', 'tolinas'], tidallyLocked: true, internalFlux: 0.004 },
    },
    {
      id: 'petrel', name: 'Petrel', kind: 'probe', parent: 'cierzo', mass: 1_150, radius: 2.5,
      // órbita actual (verdad): perturbada por encuentros con Ámbar desde el último mensaje
      elements: el(1_150_000e3, 0.775, 1.6, 12, 168, 305, CIERZO_MASS), provenance: 'escenario',
      surface: { albedo: 0.15, emissivity: 0.85, composition: ['aluminio', 'MLI'], rtgPower: 2_200, crossSection: 6 },
    },
  ];
  return {
    id: 'gj784', name: 'GJ 784', catalogId: 'HD 191849',
    galPos: v3(16.7667, -1.5137, -11.0),
    plane: qMul(qFromAxisAngle(v3(0, 0, 1), -50 * DEG), qFromAxisAngle(v3(1, 0, 0), 15 * DEG)),
    bodies,
    tori: [{ parent: 'cierzo', rMin: 200_000e3, rMax: 300_000e3, halfThickness: 4_000e3, peakDensity: 2e-3, meanMass: 4e-12, source: 'ambar' }],
    provenanceNote: 'Estrella: catálogo (SIMBAD vía Imperial). Cierzo, sus lunas y la sonda Petrel: generados para esta misión; el catálogo no registra planetas confirmados.',
  };
}

export function buildScenario() {
  return { home: homeSystem(), dest: destSystem() };
}

// ── Conocimiento previo de la misión (lo que la tripulación sabe al partir) ───────
export const LIGHT_TIME_DEST = 3.2239 * LY / C;   // ≈ 3,22 años
/** El último mensaje de la Petrel fue emitido en este tiempo MT (negativo: antes del inicio). */
export const PETREL_LAST_MSG_EMIT = -LIGHT_TIME_DEST - 0.16 * YEAR;
export const PETREL_LAST_MSG_RECV = PETREL_LAST_MSG_EMIT + LIGHT_TIME_DEST;

/** Elementos que la Petrel reportó para sí misma en su último mensaje (antes de los encuentros con Ámbar). */
export const PETREL_REPORTED = { a: 1_020_000e3, e: 0.76, i: 1.2, raan: 15, argp: 160, M0atEmit: 0 };

/** Velocidad radial remota (observatorio de Umbral): datos del gigante, fase de hace 3,2 años. */
export const REMOTE_RV = {
  periodDays: 0, // se calcula con la masa previa
  periodSigmaDays: 2.5,
  msini: 0.31 * M_JUP,
  msiniSigma: 0.05 * M_JUP,
  e: 0.02, eSigma: 0.03,
  phaseSigmaDeg: 25,
  lastObsAge: 0.4 * YEAR,
};

export const MISSION_START_NOTE = DAY; // placeholder para tiempos de misión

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
import { SOL_SERVICE, serviceOrbitRadius, serviceId, bareName } from './serviceStations.ts';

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

/**
 * Elementos orbitales reales de los planetas (J2000, eclíptica y equinoccio J2000; Standish, JPL): a (UA), e, i, Ω, ϖ
 * (longitud del perihelio) y L (longitud media), en grados. Se propagan con el movimiento medio hasta la época del
 * juego (MT 0 = año 2384); las variaciones seculares de ϖ y Ω (décimas de grado por siglo) quedan afuera.
 */
const SOL_J2000: [number, number, number, number, number, number][] = [
  [0.38709927, 0.20563593, 7.00497902, 48.33076593, 77.45779628, 252.25032350],     // Mercurio
  [0.72333566, 0.00677672, 3.39467605, 76.67984255, 131.60246718, 181.97909950],    // Venus
  [1.00000261, 0.01671123, 0.00001531, -5.11260389, 102.93768193, 100.46457166],    // Tierra (y Luna: el baricentro)
  [1.52371034, 0.09339410, 1.84969142, 49.55953891, -23.94362959, -4.55343205],     // Marte
  [5.20288700, 0.04838624, 1.30439695, 100.47390909, 14.72847983, 34.39644051],     // Júpiter
  [9.53667594, 0.05386179, 2.48599187, 113.66242448, 92.59887831, 49.95424423],     // Saturno
  [19.18916464, 0.04725744, 0.77263783, 74.01692503, 170.95427630, 313.23810451],   // Urano
  [30.06992276, 0.00859048, 1.77004347, 131.78422574, 44.96476227, -55.12002969],   // Neptuno
];
/** Años desde J2000 hasta la época del juego. */
const SOL_EPOCH_YEARS = 2384 - 2000;

/** Órbitas de los planetas del Sol antes de usar las reales (e = 0,02, inclinaciones y ángulos al azar con la semilla del
 *  Sol): las partidas guardadas con ellas se trasladan al cargar (`Simulation.load`). */
export function legacySolElements(sys: SystemDef): Map<string, NonNullable<BodyDef['elements']>> {
  const r = mulberry(hashSeed('sol')), out = new Map<string, NonNullable<BodyDef['elements']>>();
  SOL_PLANETS.forEach(([, a], k) => {
    const id = `sol-${'bcdefghi'[k]}`, cur = sys.bodies.find(b => b.id === id)?.elements;
    const i = r() * 3, raan = r() * 360, argp = r() * 360, M0 = r() * 360;
    r();   // período de rotación (se pisaba con el de SOL_LOOK)
    if (cur) out.set(id, { a: a * AU, e: 0.02, i: i * DEG, raan: raan * DEG, argp: argp * DEG, M0: M0 * DEG, epoch: 0, mu: cur.mu });
  });
  return out;
}

/** Polos de rotación de los planetas con lunas (IAU, ascensión recta y declinación J2000, °): las lunas regulares giran
 *  en el plano del ecuador de su planeta (las de Urano casi de canto, con su eje a 98°). */
const SOL_POLES: Record<string, [number, number]> = {
  'sol-b': [281.01, 61.45], 'sol-c': [272.76, 67.16], 'sol-d': [0, 90],
  'sol-e': [317.681, 52.887], 'sol-f': [268.057, 64.495], 'sol-g': [40.589, 83.537], 'sol-h': [257.311, -15.175], 'sol-i': [299.36, 43.46],
};
/** Rotación retrógrada: el polo norte de la IAU es el del lado norte del plano invariable, y giran al revés. */
const SOL_RETRO = new Set(['sol-c', 'sol-h']);
/** Lunas reales principales: [id, nombre, planeta, a (km), e, inclinación sobre el ecuador del planeta (°), masa (kg),
 *  radio (km), albedo, aspecto, composición]. Las fases (argumento del periastro, anomalía media) no se conocen para 2384:
 *  salen de una semilla por luna. */
const SOL_MOONS: [string, string, string, number, number, number, number, number, number, string, string[]][] = [
  ['fobos', 'Fobos', 'sol-e', 9_376, 0.0151, 1.08, 1.0659e16, 11.3, 0.071, 'barren', ['regolito', 'condritas carbonáceas']],
  ['deimos', 'Deimos', 'sol-e', 23_463, 0.00033, 1.79, 1.4762e15, 6.2, 0.068, 'barren', ['regolito', 'condritas carbonáceas']],
  ['io', 'Ío', 'sol-f', 421_700, 0.0041, 0.05, 8.9319e22, 1_821.6, 0.63, 'scorched', ['azufre', 'SO₂ helado', 'silicatos', 'lava']],
  ['europa', 'Europa', 'sol-f', 671_034, 0.0094, 0.47, 4.7998e22, 1_560.8, 0.67, 'ice', ['hielo de agua', 'sales', 'océano interno']],
  ['ganimedes', 'Ganimedes', 'sol-f', 1_070_412, 0.0013, 0.20, 1.4819e23, 2_634.1, 0.43, 'frozen', ['hielo de agua', 'silicatos']],
  ['calisto', 'Calisto', 'sol-f', 1_882_709, 0.0074, 0.19, 1.0759e23, 2_410.3, 0.22, 'barren', ['hielo sucio', 'silicatos']],
  ['mimas', 'Mimas', 'sol-g', 185_539, 0.0196, 1.57, 3.7493e19, 198.2, 0.96, 'ice', ['hielo de agua']],
  ['encelado', 'Encélado', 'sol-g', 237_948, 0.0047, 0.01, 1.0802e20, 252.1, 0.99, 'ice', ['hielo de agua', 'géiseres', 'océano interno']],
  ['tetis', 'Tetis', 'sol-g', 294_619, 0.0001, 1.12, 6.1745e20, 531.1, 0.80, 'ice', ['hielo de agua']],
  ['dione', 'Dione', 'sol-g', 377_396, 0.0022, 0.02, 1.0955e21, 561.4, 0.70, 'ice', ['hielo de agua', 'silicatos']],
  ['rea', 'Rea', 'sol-g', 527_108, 0.0010, 0.35, 2.3065e21, 763.8, 0.70, 'ice', ['hielo de agua']],
  ['titan', 'Titán', 'sol-g', 1_221_870, 0.0288, 0.35, 1.3452e23, 2_574.7, 0.22, 'titan', ['N₂', 'CH₄', 'tolinas', 'lagos de metano']],
  ['japeto', 'Jápeto', 'sol-g', 3_560_820, 0.0286, 15.47, 1.8056e21, 734.5, 0.25, 'frozen', ['hielo de agua', 'material oscuro']],
  ['miranda', 'Miranda', 'sol-h', 129_390, 0.0013, 4.34, 6.4e19, 235.8, 0.32, 'frozen', ['hielo de agua', 'silicatos']],
  ['ariel', 'Ariel', 'sol-h', 191_020, 0.0012, 0.04, 1.251e21, 578.9, 0.53, 'frozen', ['hielo de agua', 'silicatos']],
  ['umbriel', 'Umbriel', 'sol-h', 266_300, 0.0039, 0.13, 1.275e21, 584.7, 0.26, 'barren', ['hielo oscuro', 'silicatos']],
  ['titania', 'Titania', 'sol-h', 435_910, 0.0011, 0.08, 3.4e21, 788.9, 0.35, 'frozen', ['hielo de agua', 'silicatos']],
  ['oberon', 'Oberón', 'sol-h', 583_520, 0.0014, 0.07, 3.076e21, 761.4, 0.31, 'frozen', ['hielo de agua', 'silicatos']],
  ['triton', 'Tritón', 'sol-i', 354_759, 0.000016, 156.885, 2.14e22, 1_353.4, 0.76, 'ice', ['N₂ helado', 'CH₄', 'géiseres']],
  ['nereida', 'Nereida', 'sol-i', 5_513_818, 0.7507, 7.09, 3.1e19, 170, 0.155, 'barren', ['hielo sucio']],
];

/** Depósitos de combustible en el L1 de los pares planeta–luna (Marte: Sol–Marte): [id, nombre, primario, secundario]. */
export const SOL_DEPOTS: [string, string, string, string][] = [
  ['dep-tierra', 'Depósito Tierra–Luna L1', 'sol-d', 'luna'],
  ['dep-marte', 'Depósito Sol–Marte L1', 'sol', 'sol-e'],
  ['dep-jupiter', 'Depósito Júpiter–Calisto L1', 'sol-f', 'calisto'],
  ['dep-saturno', 'Depósito Saturno–Titán L1', 'sol-g', 'titan'],
  ['dep-urano', 'Depósito Urano–Titania L1', 'sol-h', 'titania'],
  ['dep-neptuno', 'Depósito Neptuno–Tritón L1', 'sol-i', 'triton'],
];

/** Normal de la eclíptica de un polo dado en coordenadas ecuatoriales (oblicuidad J2000). */
function poleToEcliptic(raDeg: number, decDeg: number) {
  const a = raDeg * DEG, d = decDeg * DEG, e = 23.4392911 * DEG;
  const x = Math.cos(d) * Math.cos(a), y = Math.cos(d) * Math.sin(a), z = Math.sin(d);
  return { x, y: y * Math.cos(e) + z * Math.sin(e), z: -y * Math.sin(e) + z * Math.cos(e) };
}

/** Inclinación y nodo (eclíptica) de una órbita inclinada `ie` sobre el ecuador de un planeta con polo `p`, con su nodo
 *  a `nodeDeg` del nodo del ecuador sobre la eclíptica. */
function moonPlane(p: { x: number; y: number; z: number }, ie: number, nodeDeg: number) {
  let nx = -p.y, ny = p.x;                     // ẑ × p: nodo del ecuador sobre la eclíptica
  const nl = Math.hypot(nx, ny);
  if (nl < 1e-9) { nx = 1; ny = 0; } else { nx /= nl; ny /= nl; }
  const N = { x: nx, y: ny, z: 0 }, M = { x: p.y * N.z - p.z * N.y, y: p.z * N.x - p.x * N.z, z: p.x * N.y - p.y * N.x };
  const w = nodeDeg * DEG, A = { x: Math.cos(w) * N.x + Math.sin(w) * M.x, y: Math.cos(w) * N.y + Math.sin(w) * M.y, z: Math.cos(w) * N.z + Math.sin(w) * M.z };
  const c = Math.cos(ie * DEG), sn = Math.sin(ie * DEG);
  const Axp = { x: A.y * p.z - A.z * p.y, y: A.z * p.x - A.x * p.z, z: A.x * p.y - A.y * p.x };
  const n = { x: p.x * c + Axp.x * sn, y: p.y * c + Axp.y * sn, z: p.z * c + Axp.z * sn };
  return { i: Math.acos(Math.max(-1, Math.min(1, n.z))) / DEG, raan: Math.atan2(n.x, -n.y) / DEG };
}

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
    // órbitas reales; los números al azar de las órbitas generadas de antes se siguen sacando, para no cambiar lo demás
    const solElements = (k: number, mS: number, mP: number) => {
      r(); r(); r(); r();
      const [aAU, e, i, O, w, L] = SOL_J2000[k], a = aAU * AU, mu = G * (mS + mP);
      const n = Math.sqrt(mu / (a * a * a)), M0 = (L - w) * DEG + n * SOL_EPOCH_YEARS * 365.25 * 86400;
      return { a, e, i: i * DEG, raan: O * DEG, argp: (w - O) * DEG, M0: ((M0 % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI), epoch: 0, mu };
    };
    SOL_PLANETS.forEach(([pn, a, m, rad, alb, comp], k) => {
      const mass = m * M_EARTH;
      bodies.push({ id: `${sid}-${'bcdefghi'[k]}`, name: pn, kind: 'planet', parent: sid, mass, radius: rad * R_EARTH, provenance: 'catalogo',
        elements: solElements(k, mStar, mass), surface: { albedo: alb, emissivity: 0.9, composition: comp, rotationPeriod: (10 + r() * 30) * 3600 } });
      const bd = bodies[bodies.length - 1], [look, rotH, obl] = SOL_LOOK[k];
      bd.surface.rotationPeriod = rotH * 3600; bd.surface.obliquity = obl * DEG;
      { const pe = poleToEcliptic(...SOL_POLES[bd.id]), sg = SOL_RETRO.has(bd.id) ? -1 : 1; bd.surface.pole = { x: pe.x * sg, y: pe.y * sg, z: pe.z * sg }; }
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
    // las lunas reales principales de Marte, Júpiter, Saturno, Urano y Neptuno, en el plano del ecuador de su planeta
    for (const [id, name, par, aKm, e, ie, mass, rKm, alb, look, comp] of SOL_MOONS) {
      const pl = bodies.find(b => b.id === par)!, [ra, dec] = SOL_POLES[par];
      const rm = mulberry(hashSeed('luna-real:' + id));
      // Urano gira al revés: el polo norte de la IAU es el del lado norte del plano invariable y sus lunas (como su rotación)
      // giran alrededor del opuesto
      const pe = poleToEcliptic(ra, dec), pole = SOL_RETRO.has(par) ? { x: -pe.x, y: -pe.y, z: -pe.z } : pe;
      const pln = moonPlane(pole, ie, rm() * 360);
      const aPlanet = pl.elements!.a / AU;
      bodies.push({ id, name, kind: 'moon', parent: par, mass, radius: rKm * 1e3, provenance: 'catalogo',
        elements: el(aKm * 1e3, e, pln.i, pln.raan, rm() * 360, rm() * 360, pl.mass, mass),
        surface: { albedo: alb, emissivity: 0.9, composition: comp, tidallyLocked: id !== 'nereida' },
        look: { type: look, teq: equilibriumTemp(1, aPlanet, alb), seed: hashSeed(id) % 100000 } });
    }
    // depósitos de combustible de las naves de larga distancia, en el L1 de cada par planeta–luna grande (en Marte, sin una
    // luna grande, el L1 del Sol y Marte): tanques llenos de LH₂ y suministros, con baliza (escenario)
    for (const [id, name, pri, sec] of SOL_DEPOTS) {
      // el «padre» es el primario: su movimiento lo manda él (el L1 Tierra–Luna queda apenas dentro de la esfera de la Luna)
      bodies.push({ id, name, kind: 'station', parent: pri, mass: 2.4e6, radius: 45, provenance: 'escenario',
        lagrange: { primary: pri, secondary: sec, point: 1 },
        surface: { albedo: 0.55, emissivity: 0.8, composition: ['tanques de LH₂', 'aislamiento multicapa', 'celosía', 'brazo robótico'], crossSection: 1_800 } });
    }
    // estaciones de servicio automáticas en órbita de cada planeta y de cada luna principal (serviceStations.ts): circular,
    // en el plano del ecuador del cuerpo (las lunas sincrónicas lo tienen en el de su órbita), con la fase de una semilla
    // propia de cada una. Van al final para no cambiar el orden ni las semillas de lo demás
    for (const [bodyId, label] of SOL_SERVICE) {
      const b = bodies.find(x => x.id === bodyId), p = b?.parent ? bodies.find(x => x.id === b.parent) : undefined;
      if (!b || !p || !b.elements) continue;
      const rOrb = serviceOrbitRadius(b, p);
      if (rOrb === null) continue;
      const rs = mulberry(hashSeed('servicio:' + bodyId));
      const pl = b.kind === 'planet' && b.surface.pole ? moonPlane(b.surface.pole, 0, rs() * 360) : { i: b.elements.i / DEG, raan: b.elements.raan / DEG };
      const M_SRV = 1.2e6;
      bodies.push({ id: serviceId(bodyId), name: `Estación de servicio ${bareName(label)}`, kind: 'station', parent: bodyId, mass: M_SRV, radius: 45, provenance: 'escenario',
        elements: el(rOrb, 0.0005, pl.i, pl.raan, rs() * 360, rs() * 360, b.mass, M_SRV),
        surface: { albedo: 0.55, emissivity: 0.8, composition: ['tanques de LH₂ e hidracina', 'aislamiento multicapa', 'celosía', 'brazo robótico'], crossSection: 1_800 } });
    }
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

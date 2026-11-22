// Astrofísica estelar aproximada: tipo espectral → masa, radio, luminosidad, temperatura.
// Tabla de secuencia principal (Pecaut & Mamajek 2013, valores redondeados). Aproximación declarada:
// la masa inferida de un tipo espectral tiene ±10 % de incertidumbre (1σ) en el modelo de navegación.
import { M_SUN, R_SUN, L_SUN } from '../core/units.ts';

// [subtipo numérico (O0=0 … M9=69), Teff K, masa M☉, radio R☉, log10 L/L☉]
const MS: [number, number, number, number, number][] = [
  [5, 41400, 31, 9.0, 5.3],     // O5
  [9, 31500, 18, 7.2, 4.6],     // O9
  [10, 31400, 17.7, 7.16, 4.57],// B0
  [13, 18700, 7.3, 3.6, 3.2],   // B3
  [15, 15700, 5.4, 3.0, 2.8],   // B5
  [18, 11400, 3.4, 2.4, 2.0],   // B8
  [20, 9700, 2.18, 1.86, 1.4],  // A0
  [25, 8080, 1.86, 1.67, 1.0],  // A5
  [30, 7220, 1.59, 1.47, 0.72], // F0
  [35, 6510, 1.33, 1.36, 0.45], // F5
  [40, 5920, 1.07, 1.10, 0.12], // G0
  [42, 5770, 1.00, 1.00, 0.0],  // G2
  [45, 5660, 0.98, 0.94, -0.06],// G5
  [48, 5490, 0.92, 0.89, -0.19],// G8
  [50, 5280, 0.88, 0.85, -0.31],// K0
  [52, 5040, 0.82, 0.78, -0.47],// K2
  [53, 4830, 0.78, 0.73, -0.57],// K3
  [55, 4450, 0.73, 0.68, -0.74],// K5
  [57, 4050, 0.64, 0.62, -0.97],// K7
  [60, 3850, 0.57, 0.59, -1.11],// M0
  [61, 3660, 0.50, 0.50, -1.30],// M1
  [62, 3560, 0.44, 0.44, -1.46],// M2
  [63, 3430, 0.37, 0.39, -1.62],// M3
  [64, 3210, 0.23, 0.26, -2.06],// M4
  [65, 3060, 0.162, 0.20, -2.40],// M5
  [66, 2810, 0.102, 0.137, -2.83],// M6
  [67, 2680, 0.090, 0.120, -3.03],// M7
  [68, 2570, 0.085, 0.114, -3.15],// M8
  [69, 2380, 0.079, 0.104, -3.30],// M9
];

export interface StellarProps {
  cls: 'MS' | 'giant' | 'subgiant' | 'wd' | 'bd' | 'unknown';
  teff: number;    // K
  mass: number;    // kg
  radius: number;  // m
  lum: number;     // W
  massSigmaFrac: number;
  label: string;
}

const LETTERS: Record<string, number> = { O: 0, B: 10, A: 20, F: 30, G: 40, K: 50, M: 60 };

function interpMS(code: number) {
  if (code <= MS[0][0]) return MS[0];
  for (let i = 1; i < MS.length; i++) {
    if (code <= MS[i][0]) {
      const a = MS[i - 1], b = MS[i];
      const t = (code - a[0]) / (b[0] - a[0]);
      return [code, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t, a[4] + (b[4] - a[4]) * t] as [number, number, number, number, number];
    }
  }
  return MS[MS.length - 1];
}

/** Interpreta un tipo espectral del catálogo ("G8.5V", "dM6", "DA2", "T6", "K0+IV", "A1V+DA2"). Usa la componente primaria. */
export function stellarFromSpectral(specRaw: string): StellarProps {
  const spec = (specRaw || '').trim();
  const prim = spec.split('+')[0].trim();
  // Enanas blancas
  if (/^(D[ABOQZCXP]|DA|DC|DQ|DZ|WD)/.test(prim)) {
    return { cls: 'wd', teff: 12000, mass: 0.6 * M_SUN, radius: 0.012 * R_SUN, lum: 1e-3 * L_SUN, massSigmaFrac: 0.15, label: 'enana blanca' };
  }
  // Enanas marrones L, T, Y
  const bd = /^(?:sd)?([LTY])(\d+(?:\.\d+)?)?/.exec(prim);
  if (bd) {
    const sub = parseFloat(bd[2] ?? '5');
    const teff = bd[1] === 'L' ? 2200 - sub * 80 : bd[1] === 'T' ? 1350 - sub * 70 : 450 - sub * 50;
    return { cls: 'bd', teff, mass: 0.045 * M_SUN, radius: 0.1 * R_SUN, lum: 1e-5 * L_SUN, massSigmaFrac: 0.5, label: 'enana marrón' };
  }
  const m = /^(?:sd|d)?([OBAFGKM])(\d+(?:\.\d+)?)?\s*([IV]*)/.exec(prim);
  if (!m) {
    return { cls: 'unknown', teff: 3500, mass: 0.3 * M_SUN, radius: 0.35 * R_SUN, lum: 0.02 * L_SUN, massSigmaFrac: 0.6, label: 'tipo desconocido' };
  }
  const code = LETTERS[m[1]] + parseFloat(m[2] ?? '5');
  const lc = m[3] || 'V';
  const row = interpMS(code);
  let mass = row[2], radius = row[3], logL = row[4];
  let cls: StellarProps['cls'] = 'MS';
  let label = 'secuencia principal';
  if (/^(III|II|I)$/.test(lc) || lc === 'III' || lc === 'II') {
    cls = 'giant'; label = 'gigante';
    radius = Math.max(radius, 10 + (60 - Math.min(code, 60)) * 0.1);
    logL = Math.log10(Math.pow(radius, 2) * Math.pow(row[1] / 5772, 4)) ;
    mass = Math.max(mass, 1.2);
  } else if (lc === 'IV') {
    cls = 'subgiant'; label = 'subgigante';
    radius *= 1.8; logL += 0.5; mass *= 1.1;
  }
  return { cls, teff: row[1], mass: mass * M_SUN, radius: radius * R_SUN, lum: Math.pow(10, logL) * L_SUN, massSigmaFrac: cls === 'MS' ? 0.1 : 0.25, label };
}

/** Color aproximado (sRGB 0–1) de un cuerpo negro de temperatura T. */
export function blackbodyRGB(T: number): [number, number, number] {
  const t = T / 100;
  let r: number, g: number, b: number;
  if (t <= 66) { r = 255; g = 99.47 * Math.log(t) - 161.12; b = t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04; }
  else { r = 329.7 * Math.pow(t - 60, -0.1332); g = 288.12 * Math.pow(t - 60, -0.0755); b = 255; }
  const c = (x: number) => Math.max(0, Math.min(255, x)) / 255;
  return [c(r), c(g), c(b)];
}

/** Magnitud absoluta visual aproximada (bolométrica) desde la luminosidad. */
export const absMag = (lum: number) => 4.74 - 2.5 * Math.log10(lum / L_SUN);

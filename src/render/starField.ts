// Campo de estrellas puntuales (datos, sin three.js de por medio salvo Vector3): las del catálogo con su magnitud
// aparente real vista desde el sistema actual, las brillantes reales que el catálogo no tiene, cúmulos y estrellas de
// campo sintéticas que siguen a la Vía Láctea. Es puro y determinista (semilla fija): se calcula en un Worker
// (starField.worker.ts) para no ocupar el hilo principal ≈ 4–5 s en la carga ni al llegar a otro sistema.
import { Vector3 } from 'three';
import { Rng, hashSeed } from '../core/rng.ts';
import { stellarFromSpectral, blackbodyRGB, absMag } from '../universe/stellar.ts';
import type { CatalogStar } from '../universe/universe.ts';

/** Color de una estrella por su temperatura: cuerpo negro con algo más de saturación y luminancia 1. */
function starColor(teff: number): [number, number, number] {
  const [r, g, b] = blackbodyRGB(teff);
  const lm = 0.3 * r + 0.59 * g + 0.11 * b;
  const k = 3.0;   // las fotos de exposición larga (y el ojo con las brillantes) muestran azules y naranjas claros
  const c = [lm + (r - lm) * k, lm + (g - lm) * k, lm + (b - lm) * k].map(v => Math.max(0.02, v));
  const l2 = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
  return [c[0] / l2, c[1] / l2, c[2] / l2];
}

/** Temperatura de una estrella de campo al azar: la mezcla del cielo a simple vista (muchas gigantes K y estrellas A/B). */
function fieldTeff(rng: Rng, m: number): number {
  const u = rng.next();
  const hot = m < 4 ? 0.42 : 0.28;   // entre las brillantes abundan las B y A lejanas y luminosas
  if (u < hot * 0.4) return 11000 + rng.next() * 14000;     // B
  if (u < hot) return 7600 + rng.next() * 3000;              // A
  if (u < hot + 0.17) return 6000 + rng.next() * 1500;       // F
  if (u < hot + 0.32) return 5200 + rng.next() * 800;        // G
  if (u < hot + 0.66) return 3900 + rng.next() * 1300;       // K (sobre todo gigantes)
  return 3000 + rng.next() * 900;                            // M
}

// ── Estrellas brillantes reales (Yale BSC / Hipparcos, V ≲ 3) ──────────────────────────────────────────────────────
// El catálogo del juego es de estrellas cercanas y con planetas: le faltan casi todas las brillantes lejanas y luminosas
// (Rigel, Betelgeuse, Deneb, Canopus, Antares, la Cruz del Sur, el cinturón de Orión…), que son las que dibujan las
// constelaciones y los puntos de atención del cielo. Van acá: AR (h), Dec (°) J2000, V, distancia (años luz) y
// temperatura efectiva (K). Las que ya están en el catálogo (misma dirección y distancia) se saltean.
const BRIGHT: number[] = [
  6.399, -52.696, -0.74, 310, 7350,   5.242, -8.202, 0.13, 860, 12100,    1.629, -57.237, 0.46, 139, 15000,
  5.919, 7.407, 0.50, 548, 3600,      14.064, -60.373, 0.61, 390, 25000,  12.443, -63.099, 0.76, 320, 28000,
  4.599, 16.509, 0.86, 65, 3900,      16.490, -26.432, 0.96, 550, 3500,   13.420, -11.161, 0.97, 250, 22000,
  20.690, 45.280, 1.25, 2600, 8500,   12.795, -59.689, 1.25, 280, 27000,  10.140, 11.967, 1.35, 79, 12500,
  6.977, -28.972, 1.50, 430, 22000,   7.577, 31.888, 1.58, 51, 9000,      17.560, -37.104, 1.62, 570, 25000,
  12.519, -57.113, 1.63, 88, 3600,    5.419, 6.350, 1.64, 250, 22000,     5.438, 28.608, 1.65, 134, 13600,
  9.220, -69.717, 1.67, 113, 9000,    5.604, -1.202, 1.69, 2000, 27000,   22.137, -46.961, 1.73, 101, 13500,
  5.679, -1.943, 1.77, 1260, 29000,   12.900, 55.960, 1.77, 83, 9400,     11.062, 61.751, 1.79, 123, 4700,
  3.405, 49.861, 1.79, 510, 6350,     7.140, -26.393, 1.84, 1600, 6000,   8.159, -47.337, 1.83, 1100, 35000,
  18.403, -34.385, 1.85, 143, 9960,   8.375, -59.510, 1.86, 630, 4000,    13.792, 49.313, 1.86, 104, 15500,
  17.622, -42.998, 1.87, 300, 7200,   5.992, 44.948, 1.90, 81, 9200,      16.811, -69.028, 1.91, 391, 4200,
  6.629, 16.399, 1.92, 109, 9260,     20.427, -56.735, 1.94, 179, 17700,  8.745, -54.709, 1.96, 80, 9400,
  6.378, -17.956, 1.98, 490, 25000,   9.460, -8.659, 1.98, 177, 4100,     2.530, 89.264, 1.98, 433, 6000,
  2.120, 23.462, 2.00, 66, 4500,      10.333, 19.842, 2.01, 130, 4470,    0.727, -17.987, 2.04, 96, 4800,
  18.921, -26.297, 2.05, 228, 18900,  14.111, -36.370, 2.06, 59, 4980,    1.162, 35.621, 2.05, 197, 3800,
  0.140, 29.091, 2.06, 97, 13800,     17.582, 12.560, 2.08, 49, 8000,     14.845, 74.156, 2.08, 131, 4100,
  5.796, -9.670, 2.09, 650, 26000,    3.136, 40.956, 2.12, 90, 13000,     22.711, -46.885, 2.15, 177, 3500,
  12.692, -48.960, 2.20, 130, 9000,   8.060, -40.003, 2.21, 1080, 40000,  9.285, -59.275, 2.21, 690, 7500,
  15.578, 26.715, 2.22, 75, 9700,     9.133, -43.433, 2.21, 545, 4000,    13.399, 54.925, 2.23, 83, 9000,
  20.370, 40.257, 2.23, 1800, 5800,   0.675, 56.537, 2.24, 228, 4500,     17.943, 51.489, 2.24, 154, 3900,
  5.533, -0.299, 2.25, 1200, 30000,   16.006, -22.622, 2.29, 440, 28000,  16.836, -34.293, 2.29, 64, 4560,
  14.699, -47.388, 2.30, 460, 21000,  13.665, -53.466, 2.30, 430, 24000,  11.031, 56.382, 2.37, 79, 9400,
  14.750, 27.074, 2.37, 202, 4500,    21.736, 9.875, 2.38, 690, 4400,     17.708, -39.030, 2.39, 480, 22000,
  0.438, -42.306, 2.40, 85, 4400,     11.897, 53.695, 2.44, 83, 9300,     17.173, -15.725, 2.43, 88, 8900,
  23.063, 28.083, 2.42, 196, 3700,    7.401, -29.303, 2.45, 2000, 15000,  9.368, -55.011, 2.47, 570, 23000,
  20.770, 33.970, 2.48, 72, 4700,     23.079, 15.205, 2.48, 133, 10000,   3.038, 4.090, 2.53, 220, 3800,
  16.619, -10.567, 2.56, 370, 34000,  13.926, -47.288, 2.55, 380, 23000,  11.235, 20.524, 2.56, 58, 8300,
  16.091, -19.806, 2.62, 400, 28000,  5.546, -17.822, 2.58, 2200, 6900,   12.140, -50.722, 2.52, 400, 22000,
  12.263, -17.542, 2.59, 154, 12000,  15.738, 6.426, 2.63, 74, 4500,      1.911, 20.808, 2.64, 60, 8900,
  5.661, -34.074, 2.65, 260, 12000,   18.350, -29.828, 2.70, 350, 4300,   18.466, -25.422, 2.81, 78, 4800,
  19.044, -29.880, 2.60, 88, 9000,    19.512, 27.960, 3.05, 430, 4400,    19.771, 10.613, 2.72, 395, 4100,
  13.036, 10.959, 2.79, 110, 5100,    19.750, 45.131, 2.87, 165, 10000,   7.286, -37.097, 2.70, 1100, 4000,
  16.353, -25.593, 2.89, 700, 25000,  16.598, -28.216, 2.82, 470, 32000,  3.964, 40.010, 2.89, 640, 27000,
  3.902, 31.884, 2.85, 750, 20000,    3.080, 53.506, 2.93, 250, 5000,     3.715, 47.788, 3.01, 520, 15000,
  3.791, 24.105, 2.87, 440, 13000,    0.945, 60.717, 2.47, 550, 25000,    1.430, 60.235, 2.68, 99, 8400,
  1.907, 63.670, 3.37, 410, 15000,    2.065, 42.330, 2.26, 350, 4250,     5.471, -20.759, 2.84, 160, 5100,
  5.585, 9.934, 3.39, 1100, 35000,    5.590, -5.910, 2.77, 1300, 32000,   5.995, 37.213, 2.62, 166, 10400,
  6.733, 25.131, 3.06, 840, 4600,     6.383, 22.514, 2.87, 230, 3600,     10.716, -64.394, 2.76, 460, 31000,
  9.785, -65.072, 2.97, 1400, 7500,   12.620, -69.136, 2.69, 315, 22000,  17.531, -49.876, 2.84, 270, 18000,
  17.422, -55.530, 2.84, 640, 4300,   17.793, -40.127, 2.99, 1900, 7000,  17.725, 4.567, 2.76, 82, 4500,
  16.504, 21.490, 2.78, 139, 5000,    16.239, -3.694, 2.75, 171, 3700,    18.097, -30.424, 2.98, 97, 4800,
  12.573, -23.397, 2.65, 146, 5100,   22.308, -60.260, 2.86, 199, 4300,   17.244, 14.390, 3.06, 360, 3200,
  21.526, -5.571, 2.87, 540, 5700,    22.096, -0.320, 2.95, 520, 5100,    21.784, -16.127, 2.85, 39, 7300,
  0.220, 15.184, 2.83, 390, 21000,    8.125, -24.304, 2.81, 63, 6900,     15.346, 71.834, 3.05, 487, 8300,
  15.283, -9.383, 2.61, 185, 12300,   14.848, -16.042, 2.75, 77, 8000,    14.592, -42.158, 2.31, 306, 25000,
  12.252, -58.749, 2.79, 345, 22000,  12.498, -16.515, 2.94, 87, 10400,   6.338, -30.063, 3.02, 362, 18000,
  7.050, -23.833, 3.02, 2800, 15000,
];

// Cúmulos abiertos reales (los que se ven con prismáticos): l, b (°), distancia (años luz), radio (°), cantidad de
// miembros hasta m ≈ 10,5, magnitud de los más brillantes y edad (0 joven, azul con alguna supergigante roja; 1 viejo,
// amarillento). Dan los grumos del cielo que tiene una foto real y que un campo al azar no tiene.
const CLUSTERS: number[] = [
  134.6, -3.7, 7500, 0.22, 140, 6.5, 0,    // h Persei
  135.1, -3.6, 7500, 0.22, 120, 6.6, 0,    // χ Persei
  355.9, -4.5, 980, 0.55, 80, 5.6, 0.6,    // M7
  356.6, -0.7, 1600, 0.25, 70, 6.2, 0.3,   // M6
  289.6, 1.4, 1600, 0.75, 150, 7.0, 0.5,   // NGC 3532
  289.6, -4.9, 480, 0.8, 35, 4.8, 0.1,     // IC 2602
  273.9, -15.9, 1300, 0.45, 90, 5.8, 0.3,  // NGC 2516
  303.2, 2.5, 6400, 0.08, 50, 5.8, 0,      // Joyero (NGC 4755)
  343.5, 1.2, 5200, 0.12, 60, 5.7, 0,      // NGC 6231
  27.3, -2.8, 6200, 0.12, 180, 8.0, 0.4,   // M11
  186.6, 2.2, 2800, 0.25, 120, 7.5, 0.3,   // M35
  231.0, -5.8, 2300, 0.3, 80, 6.9, 0.3,    // M41
  230.9, 3.1, 1600, 0.25, 50, 5.7, 0.2,    // M47
  205.9, 32.5, 577, 0.8, 80, 6.3, 0.8,     // Pesebre (M44)
  92.5, -2.3, 1000, 0.5, 30, 6.8, 0.3,     // M39
  147.0, -6.4, 570, 1.5, 60, 4.0, 0.1,     // α Persei
  294.1, 0.0, 5800, 0.1, 60, 7.5, 0,       // NGC 3766
  270.4, -6.9, 500, 0.7, 30, 3.6, 0.1,     // IC 2391
  215.7, 31.9, 2700, 0.25, 100, 9.0, 1,    // M67
  166.6, -23.5, 444, 0.9, 60, 4.3, 0.1,    // Pléyades (las débiles; las brillantes, del catálogo o de la lista)
  180.1, -22.3, 153, 3.5, 60, 4.5, 0.7,    // Híades
  // los cúmulos jóvenes que encienden las regiones HII (las estrellas azules embebidas en el gas)
  6.08, -1.33, 4100, 0.12, 60, 6.9, 0,     // NGC 6530 (en la Laguna)
  16.95, 0.79, 5700, 0.1, 50, 8.2, 0,      // NGC 6611 (en el Águila, M16)
  287.4, -0.6, 7500, 0.14, 90, 6.4, 0,     // Trumpler 14 y 16 (η Carinae)
  206.3, -2.1, 5200, 0.2, 45, 6.9, 0,      // NGC 2244 (en la Roseta)
  209.0, -19.4, 1344, 0.12, 40, 5.1, 0,    // Trapecio y cúmulo de Orión (M42)
  202.9, 2.2, 2400, 0.2, 40, 4.7, 0,       // NGC 2264 (Cono y Árbol de Navidad)
  99.3, 3.7, 2900, 0.4, 40, 5.7, 0,        // Trumpler 37 (IC 1396)
  291.6, -0.5, 20000, 0.03, 30, 9.0, 0,    // NGC 3603
  15.1, -0.7, 5500, 0.1, 30, 8.6, 0,       // NGC 6618 (Omega, M17)
];

// Cúmulos globulares reales (los que muestran un núcleo difuso con prismáticos): l, b (°), distancia (años luz), radio
// del núcleo resuelto (°), estrellas resueltas hasta m ≈ 10,5 y magnitud de las más brillantes. El resplandor no
// resuelto va horneado en el cubo (ver GLOBULARS en el sombreador); acá, las gigantes rojas del borde.
const GLOBULARS: number[] = [
  309.1, 15.0, 17000, 0.22, 90, 9.6,    // ω Centauri
  305.9, -44.9, 14700, 0.16, 60, 9.9,   // 47 Tucanae
  9.9, -7.6, 10600, 0.13, 30, 10.0,     // M22
  351.0, 16.0, 7200, 0.14, 26, 10.1,    // M4
  338.2, -12.0, 7800, 0.12, 22, 10.0,   // NGC 6397
  336.5, -25.6, 13000, 0.08, 12, 10.3,  // NGC 6752
  59.0, 40.9, 22200, 0.07, 10, 10.4,    // M13
  3.9, 46.8, 24500, 0.06, 6, 10.4,      // M5
];

/** Ruido de valor 3D (suave, determinista) para la textura de gran escala del campo: nubes estelares y huecos. */
function vnoise3(x: number, y: number, z: number): number {
  const h = (i: number, j: number, k: number) => { const s = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453; return s - Math.floor(s); };
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  let fx = x - ix, fy = y - iy, fz = z - iz;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
  const L = (a: number, b: number, t: number) => a + (b - a) * t;
  return L(L(L(h(ix, iy, iz), h(ix + 1, iy, iz), fx), L(h(ix, iy + 1, iz), h(ix + 1, iy + 1, iz), fx), fy),
    L(L(h(ix, iy, iz + 1), h(ix + 1, iy, iz + 1), fx), L(h(ix, iy + 1, iz + 1), h(ix + 1, iy + 1, iz + 1), fx), fy), fz) * 2 - 1;
}
/** Mapa equirectangular (l, b) del factor de densidad de gran escala: log-normal (de ≈ 0,3× a ≈ 3×), más marcado cerca
 *  del plano (las nubes estelares y los huecos del disco) que en las latitudes altas. */
function patchMap(): { w: number; h: number; d: Float32Array } {
  const w = 256, h = 128, d = new Float32Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const l = ((i + 0.5) / w * 2 - 1) * Math.PI, b = ((j + 0.5) / h - 0.5) * Math.PI;
    const x = Math.cos(b) * Math.cos(l), y = Math.cos(b) * Math.sin(l), z = Math.sin(b);
    const n = 0.55 * vnoise3(x * 2.6 + 7, y * 2.6, z * 3.4) + 0.3 * vnoise3(x * 6.1, y * 6.1 + 3, z * 8.0) + 0.15 * vnoise3(x * 13.0 + 1, y * 13.0, z * 17.0);
    const k = 0.8 + 0.7 * Math.exp(-Math.abs(b * 180 / Math.PI) / 12);
    d[j * w + i] = Math.exp(k * 1.25 * n);
  }
  return { w, h, d };
}

/** Corrección bolométrica (Torres 2010, ajuste en log Teff): las estrellas calientes y las rojas frías irradian buena
 *  parte de su luz fuera del visible. Sin ella, las B de las Pléyades o las gigantes F salían 2 magnitudes más brillantes
 *  y alteraban el orden de brillo del cielo. */
function bolCorr(teff: number): number {
  const L = Math.log10(Math.max(2800, Math.min(40000, teff)));
  const c = L < 3.7 ? [-0.190537291496456e5, 0.155144866764412e5, -0.421278819301717e4, 0.381476328422343e3]
    : L < 3.9 ? [-0.370510203809015e5, 0.385672629965804e5, -0.150651486316025e5, 0.261724637119416e4, -0.170623810323864e3]
      : [-0.118115450538963e6, 0.137145973583929e6, -0.636233812100225e5, 0.147412923562646e5, -0.170587278406872e4, 0.788731721804990e2];
  let bc = 0, p = 1;
  for (const a of c) { bc += a * p; p *= L; }
  return Math.max(-3.2, Math.min(0.05, bc));
}
/** Magnitud absoluta visual desde la luminosidad y la temperatura. */
const vAbs = (lum: number, teff: number) => absMag(lum) - bolCorr(teff);

/** Dirección galáctica (unitaria, marco de la escena) de una dirección ecuatorial J2000. */
function eqToGal(raH: number, decDeg: number): [number, number, number] {
  const a = raH * Math.PI / 12, d = decDeg * Math.PI / 180;
  const x = Math.cos(d) * Math.cos(a), y = Math.cos(d) * Math.sin(a), z = Math.sin(d);
  return [
    -0.0548755604 * x - 0.8734370902 * y - 0.4838350155 * z,
    0.4941094279 * x - 0.4448296300 * y + 0.7469822445 * z,
    -0.8676661490 * x - 0.1980763734 * y + 0.4559837762 * z,
  ];
}

const R_SKY = 5e8;
/** Límite de magnitud del campo: hasta acá la cantidad de estrellas es la del cielo real (≈ 50 000). */
const M_LIM = 8.3;

/** Mapa equirectangular de la densidad de estrellas débiles horneado del cielo (canal rojo: 0…255 → 0…2,5). */
export interface DensityMap { w: number; h: number; d: Uint8Array }
/** Posiciones (escena, en el radio del cielo), colores y magnitudes aparentes. */
export interface StarFieldData { pos: Float32Array; col: Float32Array; mag: Float32Array }

/** Densidad relativa de estrellas débiles en una dirección galáctica unitaria (la misma lectura que SkyBackground.density). */
export function densityAt(m: DensityMap | null, x: number, y: number, z: number): number {
  return m ? densityLB(m, Math.atan2(y, x), Math.asin(Math.max(-1, Math.min(1, z)))) : 1;
}
/** densityAt con la longitud y la latitud galácticas ya calculadas (el muestreo por rechazo las comparte con patch). */
function densityLB(m: DensityMap, l: number, b: number): number {
  const i = Math.min(m.w - 1, Math.max(0, Math.floor((l / Math.PI * 0.5 + 0.5) * m.w)));
  const j = Math.min(m.h - 1, Math.max(0, Math.floor((b / Math.PI + 0.5) * m.h)));
  return m.d[(j * m.w + i) * 4] / 255 * 2.5;
}

/**
 * Campo de estrellas visto desde `here` (años luz, marco galáctico): las del catálogo con su magnitud aparente real y
 * estrellas de campo sintéticas (las lejanas que el catálogo no tiene) con la cuenta del cielo real, N(<m) ∝ 10^0,46m,
 * repartidas según la Vía Láctea (cada vez más concentradas en el plano y escondidas por el polvo cuanto más débiles).
 */
export function starFieldData(stars: CatalogStar[], here: { x: number; y: number; z: number }, dens: DensityMap | null, rich = true): StarFieldData {
  const density = (x: number, y: number, z: number) => densityAt(dens, x, y, z);
  // longitud y latitud del último punto sorteado: density y patch leían cada una su mapa recalculando atan2 y asin
  // (la mitad del tiempo del muestreo por rechazo). Mismas cuentas: el resultado no cambia
  let lG = 0, bG = 0;
  const at = (x: number, y: number, z: number) => { lG = Math.atan2(y, x); bG = Math.asin(Math.max(-1, Math.min(1, z))); };
  const densityG = () => dens ? densityLB(dens, lG, bG) : 1;
  const pos: number[] = [], col: number[] = [], mag: number[] = [];
  const push = (x: number, y: number, z: number, m: number, teff: number) => {
    pos.push(x * R_SKY, y * R_SKY, z * R_SKY);
    const c = starColor(teff); col.push(c[0], c[1], c[2]); mag.push(m);
  };
  const cat: { x: number; y: number; z: number; d: number; m: number; t: number }[] = [];
  for (const s of stars) {
    const dx = s.p[0] - here.x, dy = s.p[1] - here.y, dz = s.p[2] - here.z;
    const d = Math.hypot(dx, dy, dz);
    if (d < 0.05) continue; // la estrella local se dibuja aparte
    const sp = stellarFromSpectral(s.spec);
    const m = vAbs(sp.lum, sp.teff) + 5 * Math.log10((d * 0.3066) / 10);
    if (m > M_LIM + 1) continue;
    cat.push({ x: dx / d, y: dy / d, z: dz / d, d, m, t: sp.teff });
  }
  // las componentes de una binaria vienen por separado y con la posición redondeada: a decenas de años luz quedan
  // separadas varias décimas de grado y se ven como una estrella doble que no existe. Las que están a menos de 0,5° y a
  // la misma distancia se suman en una (con el flujo de las dos y el color de la más brillante).
  cat.sort((a, b) => a.m - b.m);
  for (let i = 0; i < cat.length; i++) {
    const a = cat[i]; if (a.m > 90) continue;
    for (let j = i + 1; j < cat.length; j++) {
      const b = cat[j]; if (b.m > 90) continue;
      if (a.x * b.x + a.y * b.y + a.z * b.z > 0.99996 && Math.abs(a.d - b.d) < 0.15 * a.d) {
        a.m = -2.5 * Math.log10(Math.pow(10, -0.4 * a.m) + Math.pow(10, -0.4 * b.m)); b.m = 99;
      }
    }
    if (a.m <= M_LIM) push(a.x, a.y, a.z, a.m, a.t);
  }
  // las brillantes reales que no están en el catálogo, vistas desde acá (paralaje y magnitud a la distancia nueva)
  // (sólo cuentan como repetidas las del catálogo con un brillo parecido: en el catálogo a veces está sólo la compañera
  // débil, como Aldebarán B o Cástor C, y la brillante no debe perderse)
  const catDirs = stars.filter(s => s.d > 1).map(s => ({
    x: s.p[0] / s.d, y: s.p[1] / s.d, z: s.p[2] / s.d, d: s.d,
    m: (sp => vAbs(sp.lum, sp.teff))(stellarFromSpectral(s.spec)) + 5 * Math.log10((s.d * 0.3066) / 10),
  }));
  for (let i = 0; i < BRIGHT.length; i += 5) {
    const [gx, gy, gz] = eqToGal(BRIGHT[i], BRIGHT[i + 1]);
    const V = BRIGHT[i + 2], dl = BRIGHT[i + 3], teff = BRIGHT[i + 4];
    if (catDirs.some(c => c.x * gx + c.y * gy + c.z * gz > 0.99992 && Math.abs(c.d - dl) < 0.35 * dl && c.m < V + 1.5)) continue;
    const dx = gx * dl - here.x, dy = gy * dl - here.y, dz = gz * dl - here.z, d = Math.hypot(dx, dy, dz);
    push(dx / d, dy / d, dz / d, V + 5 * Math.log10(d / dl), teff);
  }
  const rng = new Rng(hashSeed('campo-estelar'));
  // densidad de gran escala (nubes estelares y huecos): multiplica la del cubo
  const pm = patchMap();
  const patch = () => {
    const l = lG, b = bG;
    const i = Math.min(pm.w - 1, Math.max(0, Math.floor((l / Math.PI * 0.5 + 0.5) * pm.w)));
    const j = Math.min(pm.h - 1, Math.max(0, Math.floor((b / Math.PI + 0.5) * pm.h)));
    return pm.d[j * pm.w + i];
  };
  // cúmulos abiertos lejanos (sintéticos): grumos chicos y compactos sobre el plano, donde la galaxia es densa y el polvo
  // deja ver (la mayoría de los ≈ 1000 cúmulos del catálogo: en una foto de campo amplio son los nudos de estrellas
  // azuladas o doradas que rompen la uniformidad del fondo)
  const clusters = CLUSTERS.slice();
  for (let k = 0, guard = 0; k < 110 && guard < 20000; guard++) {
    const l = rng.next() * 360, b = (rng.next() + rng.next() + rng.next() - 1.5) * 9;
    const L = l * Math.PI / 180, B = b * Math.PI / 180;
    const x = Math.cos(B) * Math.cos(L), y = Math.cos(B) * Math.sin(L), z = Math.sin(B);
    if (rng.next() > Math.min(1, density(x, y, z) / 1.4)) continue;
    const rad = 0.05 * Math.pow(6, rng.next());                       // 0,05°…0,3°
    clusters.push(l, b, 3000 + 9000 * rng.next(), rad, 14 + Math.floor(55 * rng.next() * rng.next()), 7.4 + 2.2 * rng.next(), rng.next() < 0.55 ? 0.1 * rng.next() : 0.3 + 0.7 * rng.next());
    k++;
  }
  // cúmulos abiertos: perfil de King aproximado y función de luminosidad empinada (muchas débiles, pocas brillantes)
  for (let i = 0; i < clusters.length; i += 7) {
    const [l, b, dl, rad, n, mB, age] = clusters.slice(i, i + 7);
    const L = l * Math.PI / 180, B = b * Math.PI / 180;
    const c = new Vector3(Math.cos(B) * Math.cos(L), Math.cos(B) * Math.sin(L), Math.sin(B));
    const cp = c.multiplyScalar(dl).sub(new Vector3(here.x, here.y, here.z));
    const dm = 5 * Math.log10(cp.length() / dl), sc = dl / cp.length();
    const dir = cp.normalize();
    const f1 = new Vector3(-dir.y, dir.x, 0).normalize(), f2 = new Vector3().crossVectors(dir, f1);
    for (let k = 0; k < n; k++) {
      const u = rng.next(), ph = rng.next() * Math.PI * 2;
      const rr = rad * sc * Math.PI / 180 * 0.45 * Math.sqrt(u / (1.04 - u));   // núcleo denso, halo extendido
      const m = mB + dm + 4.8 * Math.pow(rng.next(), 0.55);
      if (m > 10.5) continue;
      const v = dir.clone().addScaledVector(f1, rr * Math.cos(ph)).addScaledVector(f2, rr * Math.sin(ph)).normalize();
      const w = rng.next();
      // jóvenes: B y A, alguna gigante roja entre las brillantes; viejos: F, G y gigantes K
      const teff = age < 0.5
        ? (w < 0.06 && m < mB + dm + 1.5 ? 3600 + 600 * rng.next() : w < 0.7 ? 10000 + 16000 * rng.next() * (1 - age) : 7000 + 3000 * rng.next())
        : (w < 0.25 ? 4200 + 700 * rng.next() : w < 0.7 ? 5600 + 900 * rng.next() : 6500 + 2500 * rng.next() * (1 - age));
      push(v.x, v.y, v.z, m, teff);
    }
  }
  // cúmulos globulares: las gigantes rojas y la rama horizontal que se resuelven alrededor del núcleo difuso (perfil de
  // King con núcleo chico y halo extendido), todas viejas: doradas y alguna azul de la rama horizontal
  for (let i = 0; i < GLOBULARS.length; i += 6) {
    const [l, b, dl, rad, n, mB] = GLOBULARS.slice(i, i + 6);
    const L = l * Math.PI / 180, B = b * Math.PI / 180;
    const dir = new Vector3(Math.cos(B) * Math.cos(L), Math.cos(B) * Math.sin(L), Math.sin(B)).multiplyScalar(dl).sub(new Vector3(here.x, here.y, here.z));
    const dm = 5 * Math.log10(dir.length() / dl); dir.normalize();
    const f1 = new Vector3(-dir.y, dir.x, 0).normalize(), f2 = new Vector3().crossVectors(dir, f1);
    for (let k = 0; k < n; k++) {
      const u = rng.next(), ph = rng.next() * Math.PI * 2;
      const rr = rad * Math.PI / 180 * 0.3 * Math.sqrt(u / (1.02 - u));
      const m = mB + dm + 1.2 * Math.pow(rng.next(), 0.5);
      const v = dir.clone().addScaledVector(f1, rr * Math.cos(ph)).addScaledVector(f2, rr * Math.sin(ph)).normalize();
      push(v.x, v.y, v.z, m, rng.next() < 0.15 ? 8500 + 3000 * rng.next() : 3900 + 900 * rng.next());
    }
  }
  // estrellas de campo: N(<m) = 5000·10^(0,46(m − 6)) en todo el cielo, desde m = 2,9 (las más brillantes son las
  // reales de la lista de arriba)
  const mMin = 2.9, a = 0.46 * Math.LN10;
  const nTot = Math.round(5000 * (Math.pow(10, 0.46 * (M_LIM - 6)) - Math.pow(10, 0.46 * (mMin - 6))));
  const e0 = Math.exp(a * mMin), e1 = Math.exp(a * M_LIM);
  for (let i = 0; i < nTot; i++) {
    const m = Math.log(e0 + rng.next() * (e1 - e0)) / a;
    // fracción que sigue a la galaxia: casi nada entre las brillantes (vecinas, isótropas), la mayoría entre las débiles
    const fGal = Math.min(0.85, Math.max(0.15, (m - 3) / 5.5));
    let x = 0, y = 0, z = 0;
    for (let tries = 0; tries < 80; tries++) {
      z = rng.next() * 2 - 1; const ph = rng.next() * Math.PI * 2, rr = Math.sqrt(1 - z * z);
      x = rr * Math.cos(ph); y = rr * Math.sin(ph);
      // las débiles también siguen la textura de gran escala (nubes y huecos); las brillantes, vecinas, no
      at(x, y, z);
      const pk = fGal > 0.4 ? Math.pow(patch(), (fGal - 0.4) * 1.6) / 2.2 : 1;
      const p = ((1 - fGal) * 0.35 + fGal * densityG() / 2.5) * pk;
      if (rng.next() < p) break;
    }
    push(x, y, z, m, fieldTeff(rng, m));
  }
  // estrellas débiles (8,3 < m < 10,5) que dan el grano estelar a la Vía Láctea: sólo en la galaxia (ya no hay vecinas
  // isótropas), muy tenues; con menos de las reales (≈ 1 millón) pero suficientes para que la banda se vea "de estrellas"
  // (las de m > 10,5 son el polvo procedural del fondo, ver microStars). Con la textura de gran escala: grumos y huecos.
  const nFaint = rich ? 240000 : 110000, f0 = Math.exp(a * M_LIM), f1 = Math.exp(a * 10.5);
  for (let i = 0; i < nFaint; i++) {
    const m = Math.log(f0 + rng.next() * (f1 - f0)) / a;
    let x = 0, y = 0, z = 0;
    for (let tries = 0; tries < 120; tries++) {
      z = rng.next() * 2 - 1; const ph = rng.next() * Math.PI * 2, rr = Math.sqrt(1 - z * z);
      x = rr * Math.cos(ph); y = rr * Math.sin(ph);
      at(x, y, z);
      if (rng.next() < (0.04 + 0.96 * Math.min(1, densityG() / 1.6)) * Math.min(1, patch() / 3)) break;
    }
    push(x, y, z, m, fieldTeff(rng, m));
  }
  return { pos: new Float32Array(pos), col: new Float32Array(col), mag: new Float32Array(mag) };
}

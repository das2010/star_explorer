// Bóveda de la cabina de la Albatros: una sola superficie que comparten el interior (vidrios, marcos, casco interior) y
// el exterior (cúpula y vidrios vistos desde afuera), así las ventanas coinciden por construcción.
// Marco de la cabina: origen en los ojos del piloto, +X adelante, +Y izquierda, +Z arriba, metros.
//
// Forma: secciones superelípticas (|y/Y|ⁿ + |(z − z0)/H|ⁿ = 1) sobre el ecuador z0; detrás del arco del techo la sección
// es constante (cabina de paredes casi rectas, n = 4) y hacia la proa se cierra con perfiles redondeados y n → 2,2 (una
// bóveda cada vez más esférica). Por debajo del ecuador las paredes bajan a plomo siguiendo la planta.
// Ventanas:
//  · parabrisas: todo lo que queda dentro de una elipse angular vista desde los ojos (acimut ±46°, elevación −10° ± 37°):
//    un arco panorámico que sube hasta 27° sobre la mirada neutra y baja, a los costados, hasta perderse en la visera;
//  · laterales: entre el arco del techo (x = XA), el umbral (z = Z_SILL) y el riel (z = Z_RAIL);
//  · techo: arriba del riel, partido por el nervio central.
import * as THREE from 'three';

type V = THREE.Vector3;
const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const D2R = Math.PI / 180;

export const CANOPY = {
  z0: -0.40,          // ecuador: arranque de la bóveda (por debajo, paredes a plomo)
  xb: -1.02,          // mamparo trasero
  xr: -0.10,          // fin del tramo de sección constante
  xf: 1.17,           // punta de la bóveda (base del parabrisas)
  y0: 0.98, h0: 1.10, // semiancho y altura de la sección constante
  py: 2.6, ph: 2.2,   // exponentes de los perfiles de cierre (planta y alzado)
  aw: 46 * D2R, e0: -10 * D2R, ah: 37 * D2R,   // elipse angular del parabrisas
  xa: -0.08,          // arco del techo
  zSill: -0.33, zRail: 0.30,
};
const C = CANOPY;

/** Semiancho, altura y exponente de la sección en x. */
export function section(x: number): { Y: number; H: number; n: number } {
  if (x <= C.xr) return { Y: C.y0, H: C.h0, n: 4 };
  const f = Math.min(1, (x - C.xr) / (C.xf - C.xr));
  return { Y: C.y0 * Math.pow(Math.max(0, 1 - Math.pow(f, C.py)), 1 / C.py), H: C.h0 * Math.pow(Math.max(0, 1 - Math.pow(f, C.ph)), 1 / C.ph), n: 4 - 1.8 * f };
}

/** < 1 dentro de la bóveda, > 1 afuera. */
export function shellF(p: V): number {
  if (p.x >= C.xf || p.x <= C.xb) return 2;
  const { Y, H, n } = section(p.x);
  if (Y < 1e-4 || H < 1e-4) return 2;
  const zt = Math.max(0, p.z - C.z0);
  return Math.pow(Math.abs(p.y) / Y, n) + Math.pow(zt / H, n);
}

/** Punto de la superficie sobre la sección x, en el ángulo a (0 = babor en el ecuador, π/2 = arriba, π = estribor). */
export function surf(x: number, a: number): V {
  const { Y, H, n } = section(x), c = Math.cos(a), s = Math.sin(a), e = 2 / n;
  return V3(x, Y * Math.sign(c) * Math.pow(Math.abs(c), e), C.z0 + H * Math.sign(s) * Math.pow(Math.abs(s), e));
}

/** Punto de la superficie a la altura z del costado s (+1 babor, −1 estribor) en la sección x. */
export function surfAtZ(x: number, z: number, s: number): V {
  const { Y, H, n } = section(x);
  const t = Math.min(1, Math.max(0, (z - C.z0) / H));
  return V3(x, s * Y * Math.pow(Math.max(0, 1 - Math.pow(t, n)), 1 / n), z);
}

/** Normal hacia afuera (gradiente numérico). */
export function shellNormal(p: V): V {
  const h = 1e-4, f0 = shellF(p);
  const n = V3(shellF(p.clone().setX(p.x + h)) - f0, shellF(p.clone().setY(p.y + h)) - f0, shellF(p.clone().setZ(p.z + h)) - f0);
  return n.lengthSq() > 0 ? n.normalize() : V3(1, 0, 0);
}

/** Dirección desde los ojos con acimut y elevación dados. */
export function dirAzEl(az: number, el: number): V { return V3(Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el)); }

/** Intersección del rayo desde los ojos con la bóveda (bisección: la superficie es estrellada respecto de los ojos). */
export function rayHit(d: V): V {
  let a = 0, b = 3;
  for (let i = 0; i < 40; i++) { const m = (a + b) / 2; if (shellF(d.clone().multiplyScalar(m)) < 1) a = m; else b = m; }
  return d.clone().multiplyScalar((a + b) / 2);
}

/** Posición en la elipse angular del parabrisas (≤ 1 adentro). */
export function frontQ(p: V): number {
  const az = Math.atan2(p.y, p.x), el = Math.atan2(p.z, Math.hypot(p.x, p.y));
  return (az / C.aw) ** 2 + ((el - C.e0) / C.ah) ** 2;
}
/** Punto del arco del parabrisas en el parámetro ψ (0 = babor, π/2 = arriba, π = estribor). */
export function archPoint(psi: number): V { return rayHit(dirAzEl(C.aw * Math.cos(psi), C.e0 + C.ah * Math.sin(psi))); }

export type Pane = 'front' | 'side' | 'roof';
/** Ventana a la que pertenece un punto de la superficie (o null si es casco opaco). */
export function paneOf(p: V): Pane | null {
  if (p.x > 0.2 && p.z > C.z0 - 0.01 && frontQ(p) <= 1) return 'front';
  if (p.x <= C.xa || p.z <= C.zSill) return null;
  return p.z < C.zRail ? 'side' : 'roof';
}

/** Muestras x de la grilla: paso fijo en el tramo constante y cada vez más fino hacia la punta. */
export function xSamples(nFront = 90, rearStep = 0.04): number[] {
  const xs: number[] = [];
  for (let x = C.xb; x < C.xr - 1e-6; x += rearStep) xs.push(x);
  for (let i = 0; i <= nFront; i++) xs.push(C.xr + (C.xf - C.xr) * Math.sin((i / nFront) * Math.PI / 2));
  return xs;
}

/** Puntos de la sección x repartidos a igual longitud de arco (el ángulo de la superelipse los amontona: con n = 4 la
 *  primera división junto al ecuador subía 20 cm, y el borde de los vidrios quedaba en dientes fuera de los marcos). */
export function sectionRow(x: number, n: number): V[] {
  const M = 720, dense: V[] = [], len: number[] = [0];
  for (let j = 0; j <= M; j++) dense.push(surf(x, Math.PI * j / M));
  for (let j = 1; j <= M; j++) len.push(len[j - 1] + dense[j].distanceTo(dense[j - 1]));
  const L = len[M], out: V[] = [];
  let k = 0;
  for (let i = 0; i <= n; i++) {
    const t = L * i / n;
    while (k < M - 1 && len[k + 1] < t) k++;
    const f = len[k + 1] > len[k] ? (t - len[k]) / (len[k + 1] - len[k]) : 0;
    out.push(dense[k].clone().lerp(dense[k + 1], Math.min(1, Math.max(0, f))));
  }
  return out;
}

/** Abscisa donde una curva de la superficie, recorrida desde x = XA hacia proa, entra al parabrisas. */
function xAtArch(at: (x: number) => V): number {
  let a = C.xa, b = C.xf - 1e-3;
  for (let i = 0; i < 40; i++) { const m = (a + b) / 2; if (frontQ(at(m)) <= 1 && at(m).x > 0.2) b = m; else a = m; }
  return (a + b) / 2;
}

/** Trazas de los marcos sobre la superficie (polilíneas densas). */
export function canopyFrames() {
  const N = 72;
  // arco del parabrisas: de la visera de babor, por arriba, a la de estribor (el resto queda bajo la visera)
  const psiA = Math.asin((-28 * D2R - C.e0) / C.ah);
  const arch: V[] = [];
  for (let i = 0; i <= N; i++) arch.push(archPoint(psiA + (Math.PI - 2 * psiA) * i / N));
  // arco del techo: del ecuador de babor al de estribor
  const roofArch: V[] = [];
  for (let i = 0; i <= N; i++) roofArch.push(surf(C.xa, Math.PI * i / N));
  const along = (at: (x: number) => V) => { const x1 = xAtArch(at), out: V[] = []; for (let i = 0; i <= 24; i++) out.push(at(C.xa + (x1 - C.xa) * i / 24)); return out; };
  const rails = [1, -1].map(s => along(x => surfAtZ(x, C.zRail, s)));
  const sills = [1, -1].map(s => along(x => surfAtZ(x, C.zSill, s)));
  const spine = along(x => V3(x, 0, C.z0 + section(x).H));
  return { arch, roofArch, rails, sills, spine, apex: archPoint(Math.PI / 2) };
}

/**
 * Grilla de la superficie (x × ángulo) separada en vidrios y casco: cada triángulo va a la ventana de su centroide.
 * Los bordes quedan escalonados a lo sumo un paso de grilla (≈ 2 cm), siempre bajo los marcos.
 * `uvOf` da las coordenadas de textura de cada ventana; `inset` corre los puntos hacia adentro (capas del vidrio).
 */
export function canopyGrid(opts: { nFront?: number; nA?: number; xMin?: number; xMax?: number; inset?: number } = {}) {
  const xs = xSamples(opts.nFront ?? 90).filter(x => x >= (opts.xMin ?? -1e9) && x <= (opts.xMax ?? 1e9));
  const nA = opts.nA ?? 120;
  const rows = xs.map(x => sectionRow(x, nA));
  const out: Record<Pane | 'hull', number[]> = { front: [], side: [], roof: [], hull: [] };
  const push = (k: Pane | 'hull', a: V, b: V, c: V) => {
    const cen = a.clone().add(b).add(c).multiplyScalar(1 / 3);
    if (cen.distanceToSquared(a) < 1e-12 && cen.distanceToSquared(b) < 1e-12) return;   // degenerado en la punta
    out[k].push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  };
  for (let i = 0; i < rows.length - 1; i++) for (let j = 0; j < nA; j++) {
    const a = rows[i][j], b = rows[i + 1][j], c = rows[i + 1][j + 1], d = rows[i][j + 1];
    for (const [p, q, r] of [[a, b, c], [a, c, d]] as V[][]) {
      const k = paneOf(p.clone().add(q).add(r).multiplyScalar(1 / 3)) ?? 'hull';
      push(k, p, q, r);
    }
  }
  return out;
}

/** Coordenadas de textura de cada ventana (proyección plana: las capas de polvo y manchas conservan su escala). */
export function paneUV(k: Pane, p: V): [number, number] {
  if (k === 'front') { const az = Math.atan2(p.y, p.x), el = Math.atan2(p.z, Math.hypot(p.x, p.y)); return [(1 - az / C.aw) / 2, (el - C.e0 + C.ah) / (2 * C.ah)]; }
  if (k === 'side') return [(p.x - C.xa) / 0.95, (p.z - C.zSill) / (C.zRail - C.zSill)];
  return [(1 - p.y) / 2, (p.x - C.xa) / 0.9];
}

/** Geometría de una ventana desde la lista de triángulos: normales de la superficie (lisa, sin facetas) y uv planas.
 *  Por omisión mira hacia adentro (la grilla ya viene en ese sentido); outside la da vuelta para el exterior.
 *  inset > 0 corre los puntos hacia los ojos (capas interiores). */
export function paneGeometry(k: Pane | 'hull', tris: number[], inset = 0, outside = false): THREE.BufferGeometry {
  const flip = outside;
  const pos = new Float32Array(tris.length), nrm = new Float32Array(tris.length), uv = new Float32Array((tris.length / 3) * 2);
  const p = new THREE.Vector3();
  for (let i = 0; i < tris.length / 3; i++) {
    const ii = flip ? (i - (i % 3)) + (2 - (i % 3)) : i;
    p.set(tris[ii * 3], tris[ii * 3 + 1], tris[ii * 3 + 2]);
    const n = shellNormal(p);
    if (inset) p.addScaledVector(n, -inset);
    if (!outside) n.negate();
    pos.set([p.x, p.y, p.z], i * 3);
    nrm.set([n.x, n.y, n.z], i * 3);
    const t = k === 'hull' ? [p.y * 2, (p.x + p.z) * 2] : paneUV(k, p);
    uv.set(t, i * 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

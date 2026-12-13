// Estación Umbral (órbita de Ceniza). Marco propio: +Z = eje del puerto de acople (cenit, lejos de Ceniza); el
// planeta queda hacia −Z. La simulación acopla la nariz de la Golondrina a 60 m del centro sobre ese eje, así que
// el anillo de captura del puerto está en z = PORT_Z: ahí apoya el anillo del adaptador de la nave (16,0 m de su
// centro, con la nariz lógica en 15,5 m) y sus pétalos entran en el túnel entre los de la estación.
//
// Arquitectura (de cenit a nadir): adaptador de acople → nodo con cúpula y esclusa → tres módulos presurizados →
// cubo no giratorio con su cojinete → anillo habitable giratorio (12 módulos, 3 rayos con ascensor, ~2,4 rpm para
// ~0,3 g) → celosía con radiadores → articulación alfa → cuatro alas solares que siguen a la estrella → antenas.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { roundedBoxGeometry } from './staticGeometry.ts';
import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js';
import { canvas, rng, tex, hullTextures, mliTextures, decalTexture, betaClothTextures } from './exterior.ts';
import { microDetail, mliColor, radiatorTextures2, solarCells, solarBackTex, dishTexture, stencilAtlas } from './exteriorFx.ts';
import { indexed } from './merge.ts';
import { PERF } from './perf.ts';
import { lampColor, LAMP_K, spotLamp } from './artificialLight.ts';
import { SELENE_WINDOWS_Z } from './roomSpecs.ts';

/** Plano de acople (m sobre el eje del puerto, desde el centro de la estación). */
export const PORT_Z = 59.42;
const RING_Z = 15;   // anillo principal: altura sobre el eje
/** Función de cada módulo del anillo (los rayos llegan a 0, 4 y 8; los rótulos van en 1 y 7). */
const RING_KINDS = ['hab', 'hab', 'agri', 'rad', 'hab', 'lab', 'dock', 'hab', 'hab', 'agri', 'rad', 'lab'] as const;

/**
 * Medidas de cada estación.
 * · Umbral: tres módulos, un anillo de 45 m (12 módulos, ~0,3 g), celosía de 20 m y cuatro alas solares.
 * · Selene: estación científica autopropulsada (sci). Comparte el puerto, el nodo, las ventanas y las luces, pero no tiene
 *   anillo ni alas grandes. A lo largo de su eje (radial: la estabiliza el gradiente de marea): nodo → laboratorio rígido
 *   → hábitat inflable → nodo científico con dos brazos de instrumentos (radar de apertura sintética con reflector de
 *   malla de 16 m, plataforma de percepción remota mirando a la Luna, telescopio con parasol, magnetómetro) → celosía con
 *   tanques de xenón, radiadores del hábitat y dos alas solares enrollables → botalón de 55 m con radiadores en abanico
 *   que caben en el cono de sombra del escudo → reactor de fisión con escudo de sombra → seis propulsores de efecto Hall.
 *   Con esa propulsión eléctrica nuclear la estación puede reubicarse: subir o bajar su órbita o volver a la de la Tierra.
 */
const VARIANTS = {
  umbral: { name: 'UMBRAL', sub: 'ESTACIÓN ORBITAL · CENIZA · HR 7703', ringR: 45, ringN: 12, spokes: 3, omega: 0.25, ring2Z: null as number | null,
    trussBot: -12, trussTop: 8, alphaLen: 31, wingRows: 2, wingZ: null as number[] | null, wingL: 34, wingW: 11, radZ: [-2], radN: 3, labels: [1, 7],
    cargo: 'CARGA · UMBRAL 07', lander: false, sci: false,
    modules: [[40.6, 49.4, 2.25], [31.4, 40.4, 2.25], [22.2, 31.2, 2.1]] as [number, number, number][],
    joints: [[22.2, 22.2, 0, 2.1], [31.2, 31.4, 2.1, 2.25], [40.4, 40.6, 2.25, 2.25], [49.4, 49.4, 2.25, 0]] as [number, number, number, number][],
    evaZ: [26, 35, 44] },
  selene: { name: 'SELENE', sub: 'ESTACIÓN CIENTÍFICA · ÓRBITA LUNAR', ringR: 45, ringN: 12, spokes: 3, omega: 0, ring2Z: null as number | null,
    trussBot: -40, trussTop: 19, alphaLen: 0, wingRows: 1, wingZ: [6] as number[] | null, wingL: 26, wingW: 6, radZ: [-4], radN: 3, labels: [] as number[],
    cargo: 'CARGA · SELENE 12', lander: true, sci: true,
    modules: [[40.6, 49.4, 2.25]] as [number, number, number][],
    joints: [[40.2, 40.6, 0, 2.25], [49.4, 49.4, 2.25, 0], [26.9, 27.0, 0, 0]] as [number, number, number, number][],
    evaZ: [44] },
};
export type StationVariant = keyof typeof VARIANTS;

/** Lo que la sala de mando ordena y el modelo muestra: empuje de los propulsores eléctricos (0…1), antena siguiendo
 *  a casa (o plegada) y focos del puerto. */
export interface StationOpsView { thrK: number; hga: boolean; floods: boolean }

export interface StationModel {
  group: THREE.Group;
  /** t: tiempo de simulación (s) · now: tiempo real (s) · sunLocal: dirección a la estrella en el marco de la estación. */
  update(t: number, now: number, sunLocal: THREE.Vector3 | null, homeLocal?: THREE.Vector3 | null, ops?: StationOpsView): void;
  setEnv(env: THREE.Texture, k: number): void;
  /** Los focos del puerto sólo existen cerca (cada luz se evalúa en cada píxel de cada material del exterior). */
  setNear(near: boolean): void;
  /** Nave acoplada al puerto principal: tras la verificación de hermeticidad (6 s) la escotilla se abre hacia adentro. */
  setDocked(docked: boolean, now: number): void;
  /**
   * Rendimiento: posición de la cámara (mundo) y píxeles por radián de la vista. Las piezas finas (menos de 30 cm:
   * pernos, trabas, zócalos, patas de asideros) se dibujan sólo donde medirían al menos 1,5 px; más lejos son invisibles.
   */
  setViewer(cam: THREE.Vector3, pxPerRad: number): void;
}

type V = THREE.Vector3;
const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const Z = V3(0, 0, 1);

/** Piezas finas: radio de su esfera envolvente por debajo del cual van a mallas aparte (se ocultan de lejos). */
const FINE_R = 0.15;

/**
 * Acumula geometría por material con su transformación ya aplicada y la fusiona: pocas llamadas de dibujo. Con una
 * lista de piezas finas, las chicas van a una malla aparte por material (fine), que la estación oculta donde mediría
 * menos de 1,5 px: los pernos de un anillo a 300 m son decenas de miles de triángulos que no llegan a un píxel.
 */
class Parts {
  private fineOut?: THREE.Mesh[];
  constructor(fineOut?: THREE.Mesh[]) { this.fineOut = fineOut; }
  private map = new Map<THREE.Material, THREE.BufferGeometry[]>();
  private fine = new Map<THREE.Material, THREE.BufferGeometry[]>();
  /** Tono que reciben las piezas de materiales con colores por vértice (blindaje: cada módulo con su edad). */
  tint = new THREE.Color(1, 1, 1);
  /** Rugosidad relativa (0,6…1,4) de las piezas con color por vértice: viaja en el alfa del color (vtxRough). Un lote
   *  de chapas recién cambiado es satinado; uno de décadas de UV y oxígeno atómico, calcáreo: el brillo del sol ya no es
   *  el mismo en cada módulo del anillo. */
  rough = 1;
  /** Oclusión ambiental horneada (0…1) en el punto, para las piezas con color por vértice: las uniones entre módulos,
   *  el pie de los rayos y el casco bajo los cojinetes reciben menos cielo y menos luz rebotada que el resto. */
  ao: ((x: number, y: number, z: number) => number) | null = null;
  add(geo: THREE.BufferGeometry, mat: THREE.Material, m?: THREE.Matrix4) {
    if (m) geo.applyMatrix4(m);
    // todo con índices (las no indexadas, como RoundedBox, reciben uno trivial): se fusionan juntas sin triplicar vértices
    const g = indexed(geo);
    if (mat.vertexColors && !g.attributes.color) {
      const n = g.attributes.position.count, a = new Float32Array(n * 4);
      // desgaste a escala de metros en el color del vértice (manchas grises u ocres que no repiten la tesela); en el alfa,
      // la rugosidad: las manchas ocres (más sol) son más mates que la pintura sana
      const pa = g.attributes.position;
      for (let i = 0; i < n; i++) {
        const [k0, w] = wearAt(pa.getX(i), pa.getY(i), pa.getZ(i)), k = this.ao ? k0 * this.ao(pa.getX(i), pa.getY(i), pa.getZ(i)) : k0;
        a[i * 4] = this.tint.r * k; a[i * 4 + 1] = this.tint.g * k * (1 - 0.025 * w); a[i * 4 + 2] = this.tint.b * k * (1 - 0.07 * w);
        a[i * 4 + 3] = Math.min(1, (this.rough * (0.9 + 0.25 * w)) / ROUGH_A);
      }
      g.setAttribute('color', new THREE.BufferAttribute(a, 4));
    }
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    let bucket = this.map;
    if (this.fineOut) { g.computeBoundingSphere(); if (g.boundingSphere!.radius < FINE_R) bucket = this.fine; }
    (bucket.get(mat) ?? bucket.set(mat, []).get(mat)!).push(g);
  }
  /** Geometría fusionada por material, sin crear mallas (para mallas instanciadas). */
  merged(): Map<THREE.Material, THREE.BufferGeometry> {
    const out = new Map<THREE.Material, THREE.BufferGeometry>();
    for (const [mat, list] of this.map) { const g = mergeGeometries(list, false); if (g) out.set(mat, g); }
    this.map.clear();
    return out;
  }
  build(parent: THREE.Object3D, shadow = true) {
    for (const [mat, list] of this.map) {
      const merged = mergeGeometries(list, false);
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat);
      // la estación recibe sombras pero no las proyecta: su geometría es enorme y entraría en el mapa de sombras en cada cuadro
      mesh.castShadow = false; mesh.receiveShadow = shadow;
      parent.add(mesh);
    }
    this.map.clear();
    for (const [mat, list] of this.fine) {
      const merged = mergeGeometries(list, false);
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = false; mesh.receiveShadow = shadow; mesh.userData.fine = true;
      parent.add(mesh); this.fineOut!.push(mesh);
    }
    this.fine.clear();
  }
}

/** Escala de la rugosidad guardada en el alfa del color por vértice (alfa = rugosidad relativa / ROUGH_A). */
const ROUGH_A = 1.6;
/** Lee la rugosidad relativa del alfa del color por vértice (ver Parts.rough). */
function vtxRough(mat: THREE.MeshStandardMaterial) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    sh.fragmentShader = sh.fragmentShader.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
#ifdef USE_COLOR_ALPHA
roughnessFactor = clamp(roughnessFactor * vColor.a * ${ROUGH_A.toFixed(2)}, 0.08, 1.0);
#endif`);
  };
  const prevKey = mat.customProgramCacheKey.bind(mat);
  mat.customProgramCacheKey = () => prevKey() + 'vrough';
  mat.needsUpdate = true;
}

/** Ruido de valor 3D (0…1) para el desgaste por vértice. */
const vHash = (x: number, y: number, z: number) => { const h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return h - Math.floor(h); };
function vNoise(x: number, y: number, z: number) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  let fx = x - ix, fy = y - iy, fz = z - iz; fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
  const L = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (dx: number, dy: number, dz: number) => vHash(ix + dx, iy + dy, iz + dz);
  return L(L(L(c(0, 0, 0), c(1, 0, 0), fx), L(c(0, 1, 0), c(1, 1, 0), fx), fy), L(L(c(0, 0, 1), c(1, 0, 1), fx), L(c(0, 1, 1), c(1, 1, 1), fx), fy), fz);
}
/** Desgaste del blindaje en un punto (m): [factor de brillo, ocre 0…1]. Manchas de 2–6 m: unas chapas más grises por
 *  décadas de UV, otras recién cambiadas, y zonas teñidas de ocre del lado que más sol recibe. */
function wearAt(x: number, y: number, z: number): [number, number] {
  const f = 0.3, n = vNoise(x * f, y * f, z * f) * 0.6 + vNoise(x * f * 2.7 + 7.3, y * f * 2.7, z * f * 2.7) * 0.4;
  const s = vNoise(x * 0.11 + 11, y * 0.11, z * 0.11);
  return [1 + (n - 0.5) * 0.24, Math.max(0, Math.min(1, (s - 0.45) / 0.35))];
}

/** Escalón suave de a a b (a > b invierte el sentido). */
const sstep = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

const M4 = (p: V = V3(0, 0, 0), q: THREE.Quaternion = new THREE.Quaternion(), s = 1) => new THREE.Matrix4().compose(p, q, V3(s, s, s));
const qFrom = (from: V, to: V) => new THREE.Quaternion().setFromUnitVectors(from.clone().normalize(), to.clone().normalize());
const qZ = (a: number) => new THREE.Quaternion().setFromAxisAngle(Z, a);

/** Sólido de revolución alrededor de Z: perfil [radio, z] con z creciente (normales hacia afuera). */
function latheZ(profile: [number, number][], seg = 64) {
  const g = new THREE.LatheGeometry(profile.map(([r, z]) => new THREE.Vector2(r, z)), seg);
  g.rotateX(Math.PI / 2);   // eje del torno (Y) → Z
  return g;
}
/** Perfil con puntos intermedios cada 'step' metros en los tramos largos: el desgaste va en el color del vértice y,
 *  sin anillos intermedios, un módulo de 15 m sólo variaba alrededor y no a lo largo. */
function dense(profile: [number, number][], step = 1.2): [number, number][] {
  const out: [number, number][] = [profile[0]];
  for (let i = 1; i < profile.length; i++) {
    const [r0, z0] = profile[i - 1], [r1, z1] = profile[i], n = Math.max(1, Math.round(Math.hypot(r1 - r0, z1 - z0) / step));
    for (let k = 1; k <= n; k++) out.push([r0 + ((r1 - r0) * k) / n, z0 + ((z1 - z0) * k) / n]);
  }
  return out;
}
/** Cilindro entre z0 y z1 (radios r0 → r1) a lo largo de Z. */
function cylZ(r0: number, r1: number, z0: number, z1: number, seg = 48, open = false) {
  const g = new THREE.CylinderGeometry(r1, r0, z1 - z0, seg, 1, open);
  g.rotateX(Math.PI / 2); g.translate(0, 0, (z0 + z1) / 2);
  return g;
}
/** Tubo de a a b. */
function tubeGeo(a: V, b: V, r: number, seg = 12) {
  const d = b.clone().sub(a);
  const g = new THREE.CylinderGeometry(r, r, d.length(), seg);
  g.applyMatrix4(M4(a.clone().addScaledVector(d, 0.5), qFrom(V3(0, 1, 0), d)));
  return g;
}
/** Caja orientada: centro, eje largo (dir) y "arriba" aproximado. */
function boxGeo(w: number, h: number, d: number, c: V, q = new THREE.Quaternion()) { const g = new THREE.BoxGeometry(w, h, d); g.applyMatrix4(M4(c, q)); return g; }

// ═════════════════════════════════ TEXTURAS PROPIAS ═════════════════════════════════

/** Celdas solares: azul profundo con rejilla de celdas, barras colectoras plateadas y bisagras de los paneles. */

/** Interior visto a través de un vidrio: luz que cae desde el techo, bordes en penumbra y siluetas de equipos. */
function interiorGlowTexture() {
  const S = 256, { c, x } = canvas(S, S), r = rng(913);
  x.fillStyle = '#000'; x.fillRect(0, 0, S, S);
  const g = x.createRadialGradient(S * 0.5, S * 0.3, 2, S * 0.5, S * 0.45, S * 0.62);
  g.addColorStop(0, 'rgba(255,255,255,0.95)'); g.addColorStop(0.45, 'rgba(255,255,255,0.45)'); g.addColorStop(1, 'rgba(255,255,255,0.04)');
  x.fillStyle = g; x.fillRect(0, 0, S, S);
  // pared del fondo con paneles y juntas, piso más oscuro y la luminaria del techo
  x.strokeStyle = 'rgba(0,0,0,0.25)'; x.lineWidth = 2;
  for (let i = 1; i < 5; i++) { x.beginPath(); x.moveTo((i * S) / 5, S * 0.12); x.lineTo((i * S) / 5, S * 0.72); x.stroke(); }
  { const gf = x.createLinearGradient(0, S * 0.72, 0, S); gf.addColorStop(0, 'rgba(0,0,0,0.35)'); gf.addColorStop(1, 'rgba(0,0,0,0.75)'); x.fillStyle = gf; x.fillRect(0, S * 0.72, S, S * 0.28); }
  x.fillStyle = 'rgba(255,255,255,0.95)'; x.fillRect(S * 0.25, S * 0.05, S * 0.5, 7);
  for (let k = 0; k < 6; k++) { x.fillStyle = `rgba(0,0,0,${0.35 + r() * 0.35})`; x.fillRect(r() * S, S * (0.45 + r() * 0.3), 14 + r() * 56, S); }   // racks y muebles a contraluz
  // pantallas y luces de los equipos (puntos de color que sobreviven al tono del vidrio)
  for (let k = 0; k < 9; k++) { x.fillStyle = ['rgba(110,220,255,0.9)', 'rgba(120,255,160,0.85)', 'rgba(255,190,90,0.85)'][k % 3]; x.fillRect(r() * S, S * (0.3 + r() * 0.35), 6 + r() * 18, 4 + r() * 8); }
  // un tripulante flotando a contraluz
  { const px = S * (0.3 + r() * 0.4), py = S * 0.4; x.fillStyle = 'rgba(0,0,0,0.85)'; x.beginPath(); x.arc(px, py, 11, 0, 7); x.fill(); x.fillRect(px - 14, py + 13, 28, 60); x.fillRect(px - 24, py + 16, 10, 40); x.fillRect(px + 14, py + 14, 10, 34); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * Franja de ventanas (16 por tesela, celdas cuadradas): marco de aluminio con su junta oscura, vidrio grueso y, detrás,
 * cada camarote o laboratorio con su luz (cálida, fría o apagada), su techo más claro, muebles y alguna persona a
 * contraluz. Dos mapas: color (marco y vidrio oscuro con reflejo) y emisión (sólo los interiores encendidos). De lejos
 * se leen como la hilera de luces de una estación habitada; de cerca, como ventanas con algo adentro.
 */
function windowStripTextures() {
  const N = 16, C = 64, W = N * C, H = C, r = rng(4242);
  const col = canvas(W, H), emi = canvas(W, H);
  col.x.fillStyle = '#5d6168'; col.x.fillRect(0, 0, W, H);
  emi.x.fillStyle = '#000'; emi.x.fillRect(0, 0, W, H);
  const rr = (x: CanvasRenderingContext2D, x0: number, y0: number, w: number, h: number, rc: number) => {
    x.beginPath(); x.moveTo(x0 + rc, y0); x.arcTo(x0 + w, y0, x0 + w, y0 + h, rc); x.arcTo(x0 + w, y0 + h, x0, y0 + h, rc); x.arcTo(x0, y0 + h, x0, y0, rc); x.arcTo(x0, y0, x0 + w, y0, rc); x.closePath();
  };
  for (let i = 0; i < N; i++) {
    const cx = i * C, gx = cx + 11, gy = 15, gw = C - 22, gh = C - 30;
    // bastidor empotrado: chapa gris con bisel claro arriba y sombra abajo
    col.x.fillStyle = '#3d4046'; rr(col.x, cx + 5, 9, C - 10, C - 18, 7); col.x.fill();
    col.x.fillStyle = '#9aa0a8'; rr(col.x, gx - 4, gy - 4, gw + 8, gh + 8, 7); col.x.fill();
    col.x.fillStyle = 'rgba(255,255,255,0.35)'; col.x.fillRect(gx - 2, gy - 4, gw + 4, 1.5);
    col.x.fillStyle = '#16181b'; rr(col.x, gx - 1.5, gy - 1.5, gw + 3, gh + 3, 6); col.x.fill();   // junta
    // vidrio: casi negro, con un reflejo diagonal tenue
    const gg = col.x.createLinearGradient(gx, gy, gx + gw, gy + gh); gg.addColorStop(0, '#1d232b'); gg.addColorStop(0.45, '#0b0e12'); gg.addColorStop(0.55, '#141920'); gg.addColorStop(1, '#07090c');
    col.x.fillStyle = gg; rr(col.x, gx, gy, gw, gh, 5); col.x.fill();
    // interior
    const u = r(), kind = u < 0.66 ? 1 : u < 0.8 ? 2 : 0;   // (más cálidas que frías: de lejos, la hilera se lee ámbar contra la sombra fría del casco)
    if (!kind) continue;
    emi.x.save(); rr(emi.x, gx, gy, gw, gh, 5); emi.x.clip();
    const k = 0.55 + r() * 0.45, c0 = kind === 1 ? [255, 214, 166] : [196, 222, 255], c1 = kind === 1 ? [150, 96, 52] : [70, 96, 130];
    const gi = emi.x.createLinearGradient(0, gy, 0, gy + gh);
    gi.addColorStop(0, `rgb(${c0.map(v => Math.floor(v * k)).join(',')})`); gi.addColorStop(0.55, `rgb(${c0.map(v => Math.floor(v * k * 0.75)).join(',')})`); gi.addColorStop(1, `rgb(${c1.map(v => Math.floor(v * k * 0.6)).join(',')})`);
    emi.x.fillStyle = gi; emi.x.fillRect(gx, gy, gw, gh);
    emi.x.fillStyle = `rgba(255,250,236,${0.5 * k})`; emi.x.fillRect(gx + gw * (0.2 + r() * 0.3), gy, gw * 0.35, 2.5);       // luminaria del techo
    // muebles, racks y gente a contraluz
    for (let m = 0, n = 1 + Math.floor(r() * 3); m < n; m++) { emi.x.fillStyle = `rgba(0,0,0,${0.45 + r() * 0.4})`; const w = 4 + r() * 14, h = gh * (0.25 + r() * 0.45); emi.x.fillRect(gx + r() * (gw - w), gy + gh - h, w, h); }
    if (r() < 0.35) { const px = gx + 6 + r() * (gw - 12); emi.x.fillStyle = 'rgba(0,0,0,0.8)'; emi.x.beginPath(); emi.x.arc(px, gy + gh * 0.42, 2.6, 0, 7); emi.x.fill(); emi.x.fillRect(px - 3.2, gy + gh * 0.52, 6.4, gh * 0.5); }
    if (r() < 0.3) { emi.x.fillStyle = kind === 1 ? 'rgba(120,220,255,0.6)' : 'rgba(255,190,120,0.55)'; emi.x.fillRect(gx + r() * (gw - 8), gy + gh * (0.3 + r() * 0.3), 6 + r() * 4, 4); }   // pantalla
    emi.x.restore();
  }
  const map = tex(col.c), emissive = tex(emi.c);
  for (const t of [map, emissive]) { t.wrapT = THREE.ClampToEdgeWrapping; }
  return { map, emissive };
}

/**
 * Invernadero del anillo: vidriado continuo en paños de 40 cm con montantes de aluminio, y detrás las bandejas de
 * cultivo bajo luces LED de crecimiento (rosado violáceo, como el Veggie de la ISS) con hileras de hojas a contraluz.
 * Dos mapas: color (montantes claros, vidrio oscuro) y emisión (sólo lo que se ve encendido detrás del vidrio).
 * Tesela: 8 paños a lo largo × 2 a lo ancho.
 */
function greenhouseTextures() {
  const W = 512, H = 128, cw = W / 8, ch = H / 2, r = rng(7319);
  const col = canvas(W, H), emi = canvas(W, H);
  col.x.fillStyle = '#0b0e11'; col.x.fillRect(0, 0, W, H);
  emi.x.fillStyle = '#000'; emi.x.fillRect(0, 0, W, H);
  for (let i = 0; i < 8; i++) for (let j = 0; j < 2; j++) {
    const x0 = i * cw + 4, y0 = j * ch + 4, w = cw - 8, h = ch - 8;
    // detrás del paño: luz de crecimiento arriba, bandeja con plantas abajo
    const g = emi.x.createLinearGradient(0, y0, 0, y0 + h);
    const k = 0.75 + r() * 0.25;
    g.addColorStop(0, `rgb(${Math.floor(255 * k)},${Math.floor(176 * k)},${Math.floor(226 * k)})`); g.addColorStop(0.5, `rgb(${Math.floor(190 * k)},${Math.floor(92 * k)},${Math.floor(170 * k)})`); g.addColorStop(1, `rgb(${Math.floor(40 * k)},${Math.floor(30 * k)},${Math.floor(40 * k)})`);
    emi.x.fillStyle = g; emi.x.fillRect(x0, y0, w, h);
    for (let m = 0; m < 22; m++) {   // hojas: matas verdes a contraluz que llenan la mitad de abajo del paño
      const px = x0 + r() * w, py = y0 + h * (0.4 + r() * 0.48), rr = 4 + r() * 7;
      emi.x.fillStyle = `rgba(${50 + Math.floor(r() * 50)},${120 + Math.floor(r() * 90)},${40 + Math.floor(r() * 30)},0.9)`;
      emi.x.beginPath(); emi.x.ellipse(px, py, rr * 1.4, rr, r() * 3, 0, 7); emi.x.fill();
    }
    emi.x.fillStyle = 'rgba(0,0,0,0.6)'; emi.x.fillRect(x0, y0 + h * 0.86, w, h * 0.14);   // borde de la bandeja
    // reflejo tenue en el vidrio
    const gg = col.x.createLinearGradient(x0, y0, x0 + w, y0 + h); gg.addColorStop(0, '#1b232c'); gg.addColorStop(0.5, '#0a0d11'); gg.addColorStop(1, '#12171d');
    col.x.fillStyle = gg; col.x.fillRect(x0, y0, w, h);
  }
  // montantes: aluminio claro con filo de luz y su junta oscura
  col.x.fillStyle = '#9da3aa';
  for (let i = 0; i <= 8; i++) col.x.fillRect(i * cw - 4, 0, 8, H);
  for (let j = 0; j <= 2; j++) col.x.fillRect(0, j * ch - 4, W, 8);
  col.x.fillStyle = 'rgba(255,255,255,0.4)';
  for (let i = 0; i <= 8; i++) col.x.fillRect(i * cw - 4, 0, 1.5, H);
  const map = tex(col.c), emissive = tex(emi.c);
  return { map, emissive };
}

/** Haz de un foco en el vacío: no hay aire que lo haga visible, pero el polvo y el hielo de los venteos alrededor del
 *  puerto sí lo dejan ver, tenue. Cono abierto con brillo aditivo que se apaga con la distancia y en los bordes. */
function beamMaterial(color: number) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uK: { value: 1 }, uC: { value: new THREE.Color(color) } },
    vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
varying float vT; varying float vF;
void main() {
  vT = uv.y;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vec3 n = normalize(normalMatrix * normal);
  vF = abs(dot(n, normalize(-mv.xyz)));
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`,
    fragmentShader: `#include <common>
#include <logdepthbuf_pars_fragment>
uniform float uK; uniform vec3 uC;
varying float vT; varying float vF;
void main() {
  float along = pow(clamp(vT, 0.0, 1.0), 2.2);       // uv.y = 1 en la lente, 0 en el extremo (pow de un negativo da NaN)
  float a = uK * along * pow(vF, 2.0) * 0.16;
  gl_FragColor = vec4(uC * a, a);
  #include <logdepthbuf_fragment>
}`,
  });
}

/**
 * Charco de luz de un foco sobre el casco: los focos de trabajo de los nodos barren el módulo vecino en ángulo rasante
 * y, del lado de sombra, dibujan un abanico cálido que se abre y se apaga a lo largo del módulo (lo que da escala y
 * vida a una estación en las fotos de la ISS de noche). Una luz real por foco costaría una evaluación por píxel en cada
 * material; esto es una cáscara aditiva a 1,5 cm del casco: u = 0 en el foco … 1 al final del alcance, v a lo ancho.
 */
function poolMaterial(color: number, k: number, radial = false) {
  return new THREE.ShaderMaterial({
    defines: radial ? { RADIAL: 1 } : {},
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -3, side: THREE.DoubleSide,
    // uSunW: dirección a la estrella en el mundo (uSunOn 0 en eclipse). Un foco de trabajo al sol no se ve (el sol es
    // miles de veces más intenso): el charco sólo aparece del lado de sombra, como en las fotos de la ISS de noche, y no
    // como un brillo cálido repetido en cada módulo iluminado
    uniforms: { uK: { value: k }, uC: { value: new THREE.Color(color) }, uSunW: { value: new THREE.Vector3(1, 0, 0) }, uSunOn: { value: 0 } },
    vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
attribute float aK; attribute vec3 aC;
uniform vec3 uSunW; uniform float uSunOn;
varying vec2 vUv; varying float vK; varying vec3 vC;
void main() {
  vUv = uv; vC = aC;
  float lit = uSunOn * max(dot(normalize(mat3(modelMatrix) * normal), uSunW), 0.0);
  vK = aK * (1.0 - 0.9 * smoothstep(0.02, 0.3, lit));
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}`,
    fragmentShader: `#include <common>
#include <logdepthbuf_pars_fragment>
uniform float uK; uniform vec3 uC;
varying vec2 vUv; varying float vK; varying vec3 vC;
void main() {
  // (u acotado: la interpolación puede dar 1,0000001 en el borde y pow de un negativo es NaN; un solo píxel NaN en el
  // cubo de entorno se esparce con el filtrado PMREM y deja negros todos los materiales PBR de la escena)
#ifdef RADIAL
  // derrame alrededor de la lámpara (calcomanía proyectada sobre el casco: uv 0…1 en su cuadro)
  float r = length(vUv - 0.5) * 2.0;
  float a = uK * vK * exp(-3.2 * r * r) * (1.0 - smoothstep(0.7, 1.0, r));
#else
  float u = clamp(vUv.x, 0.0, 1.0), v = (vUv.y - 0.5) * 2.0, w = 0.22 + 0.78 * u;
  float a = uK * vK * pow(1.0 - u, 1.5) * smoothstep(0.0, 0.07, u) * exp(-2.6 * v * v / (w * w)) / (0.35 + 0.65 * w);
#endif
  gl_FragColor = vec4(uC * vC * a, 1.0);
  #include <logdepthbuf_fragment>
}`,
  });
}

/** Parche cilíndrico (eje por c en dn, radio r) centrado en la dirección n0, de s0 a s1 a lo largo del eje y ±halfAng
 *  alrededor; uv: u de s0 a s1, v a lo ancho. */
function cylPatch(c: V, dn: V, n0: V, r: number, s0: number, s1: number, halfAng: number, k = 1, segA = 10, segS = 8, col: readonly number[] = POOL_WARM) {
  const t0 = dn.clone().cross(n0).normalize(), pos: number[] = [], uv: number[] = [], idx: number[] = [], nor: number[] = [];
  for (let j = 0; j <= segA; j++) {
    const ph = -halfAng + (2 * halfAng * j) / segA, nn = n0.clone().multiplyScalar(Math.cos(ph)).addScaledVector(t0, Math.sin(ph));
    for (let i = 0; i <= segS; i++) {
      const s = s0 + ((s1 - s0) * i) / segS, p = c.clone().addScaledVector(dn, s).addScaledVector(nn, r);
      pos.push(p.x, p.y, p.z); uv.push(i / segS, j / segA); nor.push(nn.x, nn.y, nn.z);
    }
  }
  for (let j = 0; j < segA; j++) for (let i = 0; i < segS; i++) { const a = j * (segS + 1) + i, b = a + segS + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  g.setAttribute('aK', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3).fill(k), 1));   // intensidad de este foco
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('aC', new THREE.Float32BufferAttribute(Array.from({ length: pos.length / 3 }, () => col).flat(), 3));   // color de su lámpara
  return g;
}
/** Colores de las lámparas de trabajo: halógena cálida (las más viejas), LED blanco frío (las de reemplazo) y alguna
 *  de sodio, más ámbar. Mezcladas, los charcos dejan de ser el mismo abanico repetido en cada módulo. */
const POOL_WARM = [1.0, 0.86, 0.69] as const, POOL_LED = [0.8, 0.9, 1.05] as const, POOL_AMBER = [1.05, 0.72, 0.42] as const;
const poolColor = (u: number) => u < 0.5 ? POOL_WARM : u < 0.85 ? POOL_LED : POOL_AMBER;

/**
 * Desgaste a escala de metros, calculado en el shader con la posición en el marco del objeto (sin costuras ni tesela
 * repetida): manchas amplias de pintura más gris o más ocre por los años de UV y oxígeno atómico, y paneles más
 * claros donde se cambiaron. Sin esto, de lejos el blindaje se promediaba a un beige parejo de plástico; con esto
 * cada módulo tiene su historia, como las fotos de la ISS. amp: contraste (0…1) · freq: ciclos por metro.
 */
function macroWear(mat: THREE.MeshStandardMaterial, amp = 0.1, freq = 0.32, warm = 0.05) {
  if (mat.vertexColors) return;   // el blindaje con color por vértice lo lleva en el vértice (wearAt)
  const key = `wear|${amp}|${freq}|${warm}`;
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    // si el microrrelieve ya pasa la posición del objeto, se reutiliza: una interpolante más en un material con
    // colores por vértice, sombras y profundidad logarítmica excedía el límite de ANGLE/D3D11 y el programa no enlazaba
    const shared = sh.vertexShader.includes('vMicroPos = transformed');
    if (!shared) sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWearPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWearPos = transformed;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
${shared ? '#define vWearPos vMicroPos' : 'varying vec3 vWearPos;'}
float wHash(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
float wNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(wHash(i), wHash(i + vec3(1, 0, 0)), f.x), mix(wHash(i + vec3(0, 1, 0)), wHash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(wHash(i + vec3(0, 0, 1)), wHash(i + vec3(1, 0, 1)), f.x), mix(wHash(i + vec3(0, 1, 1)), wHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
{
  vec3 wp = vWearPos * ${freq.toFixed(3)};
  float n = wNoise(wp) * 0.55 + wNoise(wp * 2.7 + 7.3) * 0.3 + wNoise(wp * 7.9 + 1.7) * 0.15;
  float s = wNoise(wp * 0.37 + 11.0);                                 // zonas ocres (más sol) y zonas grises
  float k = 1.0 + (n - 0.5) * ${(amp * 2).toFixed(3)};
  diffuseColor.rgb *= k * mix(vec3(1.0), vec3(1.0, 0.975, 0.93), smoothstep(0.45, 0.8, s) * ${(warm / 0.05).toFixed(3)});
}`);
  };
  const prevKey = mat.customProgramCacheKey.bind(mat);
  mat.customProgramCacheKey = () => prevKey() + key;
  mat.needsUpdate = true;
}

/**
 * Ventanas vistas de lejos: un camarote iluminado mide un par de píxeles a 300 m y el filtrado lo promediaba con el
 * marco hasta apagarlo. Como en las fotos nocturnas de una estación, la emisión crece con la distancia (k veces más
 * a far metros) para que las hileras de luces sigan dibujando la forma del casco en el lado de sombra.
 */
function farGlow(mat: THREE.MeshStandardMaterial, k = 2.5, near = 25, far = 400) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    // (con tope: más allá de ≈ 1,7 el mapeo tonal ya desatura hacia el blanco; se escala el color entero para que una
    // ventana cálida siga siendo ámbar y una fría, azulada, en vez de quemarse en puntos blancos)
    sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
totalEmissiveRadiance *= 1.0 + ${k.toFixed(2)} * smoothstep(${near.toFixed(1)}, ${far.toFixed(1)}, length(vViewPosition));
{ float eMx = max(max(totalEmissiveRadiance.r, totalEmissiveRadiance.g), totalEmissiveRadiance.b);
  if (eMx > 1.7) totalEmissiveRadiance *= 1.7 / eMx; }`);
  };
  const prevKey = mat.customProgramCacheKey.bind(mat);
  mat.customProgramCacheKey = () => prevKey() + `far|${k}|${near}|${far}`;
  mat.needsUpdate = true;
}

/** Píxeles por radián de la vista principal (lo fija setViewer): lo usan las piezas finas para no bajar de un píxel. */
const VIEW_PXRAD = { value: 1200 };
/**
 * Grosor mínimo en pantalla: cerchas, caños, asideros, mástiles y radiadores de canto miden centímetros y, a cientos de
 * metros, menos de un píxel: el muestreo los cortaba en guiones que parpadeaban con cada movimiento. El vértice se
 * empuja por su normal ≈ medio píxel (a la distancia a la que está), así una barra de 5 cm se dibuja como una línea
 * continua de un píxel en vez de puntos sueltos. De cerca el empuje es de milímetros: no cambia nada.
 */
function minPixelWidth(mat: THREE.Material, px = 0.5) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    sh.uniforms.uPxRad = VIEW_PXRAD;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uPxRad;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  vec4 mvW = modelViewMatrix * vec4(transformed, 1.0);
  transformed += normalize(objectNormal) * (${px.toFixed(2)} * abs(mvW.z) / uPxRad);
}`);
  };
  const prevKey = mat.customProgramCacheKey.bind(mat);
  mat.customProgramCacheKey = () => prevKey() + `minpx|${px}`;
  mat.needsUpdate = true;
}

/**
 * Relieve que se apaga cuando la tesela se achica: el relieve por diferencias (bumpMap) compara dos texeles vecinos y,
 * con varios texeles por píxel, las juntas, rayas de radiador y pernos se volvían un muaré que bailaba con la cámara.
 * Con más de ≈ 1 texel por píxel el relieve baja a un 20 % (el color y la rugosidad, filtrados con mipmaps, siguen).
 */
function bumpFade(mat: THREE.MeshStandardMaterial, texSize = 1024) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <bumpmap_pars_fragment>', THREE.ShaderChunk.bumpmap_pars_fragment
        .replace('uniform float bumpScale;', 'uniform float bumpScale;\nfloat gBumpK = 1.0;')
        .split('bumpScale * texture2D').join('bumpScale * gBumpK * texture2D'))
      .replace('#include <normal_fragment_maps>', `#ifdef USE_BUMPMAP
{ vec2 bfp = max(abs(dFdx(vBumpMapUv)), abs(dFdy(vBumpMapUv))) * ${texSize.toFixed(1)};
  gBumpK = 1.0 - 0.8 * smoothstep(0.7, 2.5, max(bfp.x, bfp.y)); }
#endif
#include <normal_fragment_maps>`);
  };
  const prevKey = mat.customProgramCacheKey.bind(mat);
  mat.customProgramCacheKey = () => prevKey() + `bfade|${texSize}`;
  mat.needsUpdate = true;
}

/**
 * Sombra de contacto horneada: bajo un radiador separado del casco, una fila de tanques o un palé de equipos casi no
 * llega luz del cielo ni rebote. Una cáscara a 2 cm del casco que multiplica lo que ya se dibujó por un factor < 1
 * (borde suave en u y v): las piezas dejan de flotar sobre el blindaje y se lee la escala. uv: u a lo largo, v a lo ancho.
 */
function contactMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor,
    vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
attribute float aK;
varying vec2 vUv; varying float vK;
void main() {
  vUv = uv; vK = aK;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}`,
    fragmentShader: `#include <common>
#include <logdepthbuf_pars_fragment>
varying vec2 vUv; varying float vK;
void main() {
  vec2 q = abs(vUv - 0.5) * 2.0;
  float m = (1.0 - smoothstep(0.55, 1.0, q.x)) * (1.0 - smoothstep(0.25, 1.0, q.y));
  gl_FragColor = vec4(vec3(1.0 - vK * m), 1.0);
  #include <logdepthbuf_fragment>
}`,
  });
}

/** Contorno centrado: círculo si w = h y el radio de esquina es la mitad; si no, rectángulo redondeado. */
function outline<T extends THREE.Path>(p: T, w: number, h: number, rc: number): T {
  if (Math.abs(w - h) < 1e-6 && rc >= w / 2 - 1e-6) { p.absarc(0, 0, w / 2, 0, Math.PI * 2, false); return p; }
  rc = Math.min(rc, w / 2 - 1e-3, h / 2 - 1e-3);
  const x = w / 2 - rc, y = h / 2 - rc;
  p.absarc(x, -y, rc, -Math.PI / 2, 0, false); p.absarc(x, y, rc, 0, Math.PI / 2, false);
  p.absarc(-x, y, rc, Math.PI / 2, Math.PI, false); p.absarc(-x, -y, rc, Math.PI, Math.PI * 1.5, false);
  return p;
}

/** Blindaje antimicrometeoritos: paneles de aluminio con juntas, remaches y rótulos de servicio. */
function mmodTextures() {
  // Cada panel es una chapa curva atornillada sobre separadores: tono propio (lotes de pintura distintos, años de
  // radiación UV que amarillean unos más que otros), leve abombado, juntas finas con luz y sombra, filas de pernos,
  // alguna mancha de escape de propulsor y rótulos pequeños de servicio. Nada de blanco plástico uniforme.
  const W = 2048, H = 1024, col = canvas(W, H), bump = canvas(W, H), rough = canvas(W, H), r = rng(222);
  col.x.fillStyle = '#cfcfcc'; col.x.fillRect(0, 0, W, H);
  bump.x.fillStyle = '#808080'; bump.x.fillRect(0, 0, W, H);
  rough.x.fillStyle = '#8c8c8c'; rough.x.fillRect(0, 0, W, H);
  const cols = 8, rows = 4, pw = W / cols, ph = H / rows;
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
    const x0 = i * pw, y0 = j * ph;
    // tono del panel: blanco roto, algunos más grises o más amarillentos
    // algunos paneles fueron reemplazados hace poco (más blancos y lisos); otros llevan décadas al sol (grises, ocres)
    // (contraste moderado: con más, de cerca el blindaje se leía como un mosaico de baldosas; las manchas grandes van
    // en el color del vértice, wearAt)
    const age = r(), fresh = age < 0.1, base = fresh ? 230 : 210 + Math.floor(r() * 14) - (age > 0.85 ? 10 : 0);
    const warm = fresh ? 0 : Math.floor(age * 5);
    const g = col.x.createLinearGradient(x0, y0, x0 + pw * (0.3 + r() * 0.7), y0 + ph);
    g.addColorStop(0, `rgb(${base + 3},${base + 1},${base - 3 - warm})`);
    g.addColorStop(1, `rgb(${base - 8},${base - 9},${base - 12 - warm})`);
    col.x.fillStyle = g; col.x.fillRect(x0, y0, pw, ph);
    // abombado del panel (más claro al centro en el relieve)
    const bg = bump.x.createRadialGradient(x0 + pw / 2, y0 + ph / 2, 4, x0 + pw / 2, y0 + ph / 2, Math.max(pw, ph) * 0.7);
    bg.addColorStop(0, '#949494'); bg.addColorStop(1, '#787878'); bump.x.fillStyle = bg; bump.x.fillRect(x0, y0, pw, ph);
    const rv = 138 + Math.floor(r() * 72); rough.x.fillStyle = `rgb(${rv},${rv},${rv})`; rough.x.fillRect(x0, y0, pw, ph);
    // escudo Whipple gastado: el sol y el oxígeno atómico tiñen la chapa desde el borde más expuesto (franja ocre que
    // se desvanece), y los regueros de desgasificación bajan desde la junta superior
    if (r() < 0.55) {
      const gy = col.x.createLinearGradient(x0, y0, x0, y0 + ph * (0.4 + r() * 0.6));
      gy.addColorStop(0, `rgba(${150 + Math.floor(r() * 30)},${128 + Math.floor(r() * 20)},${90 + Math.floor(r() * 20)},${0.08 + r() * 0.12})`); gy.addColorStop(1, 'rgba(150,128,90,0)');
      col.x.fillStyle = gy; col.x.fillRect(x0, y0, pw, ph);
    }
    for (let k = 0, n = Math.floor(r() * 4); k < n; k++) {
      const sx = x0 + 6 + r() * (pw - 12), l = ph * (0.15 + r() * 0.6), wd = 2 + r() * 5;
      const gs = col.x.createLinearGradient(0, y0, 0, y0 + l); gs.addColorStop(0, `rgba(105,92,72,${0.10 + r() * 0.12})`); gs.addColorStop(1, 'rgba(105,92,72,0)');
      col.x.fillStyle = gs; col.x.fillRect(sx, y0 + 3, wd, l);
    }
    // abolladuras suaves de la chapa del parachoques (golpes de herramientas, impactos que no la perforaron)
    for (let k = 0, n = 1 + Math.floor(r() * 3); k < n; k++) {
      const x = x0 + 20 + r() * (pw - 40), y = y0 + 20 + r() * (ph - 40), rr = 8 + r() * 26;
      const gd = bump.x.createRadialGradient(x, y, 0, x, y, rr); gd.addColorStop(0, 'rgba(40,40,40,0.55)'); gd.addColorStop(1, 'rgba(40,40,40,0)');
      bump.x.fillStyle = gd; bump.x.fillRect(x - rr, y - rr, rr * 2, rr * 2);
      const gc = col.x.createRadialGradient(x - rr * 0.3, y - rr * 0.3, 0, x, y, rr); gc.addColorStop(0, 'rgba(255,255,255,0.10)'); gc.addColorStop(0.6, 'rgba(90,90,90,0.07)'); gc.addColorStop(1, 'rgba(90,90,90,0)');
      col.x.fillStyle = gc; col.x.fillRect(x - rr, y - rr, rr * 2, rr * 2);
    }
    // micrometeoritos: muchos diminutos y algunos mayores con núcleo oscuro, anillo de astillado claro y grietas
    for (let k = 0; k < 16; k++) {
      const x = x0 + r() * pw, y = y0 + r() * ph, big = r() < 0.12, s = big ? 2.5 + r() * 3.5 : 0.6 + r() * 1.3;
      col.x.fillStyle = `rgba(${big ? 70 : 105},${big ? 66 : 100},${big ? 60 : 92},${big ? 0.75 : 0.45})`; col.x.beginPath(); col.x.arc(x, y, s, 0, 7); col.x.fill();
      col.x.strokeStyle = 'rgba(250,248,240,0.45)'; col.x.lineWidth = big ? 1.4 : 0.7; col.x.beginPath(); col.x.arc(x, y, s + (big ? 1.6 : 0.7), 0, 7); col.x.stroke();
      bump.x.fillStyle = 'rgba(20,20,20,0.8)'; bump.x.beginPath(); bump.x.arc(x, y, s, 0, 7); bump.x.fill();
      bump.x.strokeStyle = 'rgba(200,200,200,0.6)'; bump.x.lineWidth = 1.2; bump.x.beginPath(); bump.x.arc(x, y, s + 1.2, 0, 7); bump.x.stroke();
      if (big) for (let c2 = 0; c2 < 5; c2++) { const a = r() * Math.PI * 2, l = s * (1.5 + r() * 2.5);
        col.x.strokeStyle = 'rgba(80,76,70,0.4)'; col.x.lineWidth = 0.8; col.x.beginPath(); col.x.moveTo(x, y); col.x.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); col.x.stroke(); }
      if (big) { const gh = col.x.createRadialGradient(x, y, s, x, y, s * 5); gh.addColorStop(0, 'rgba(120,110,95,0.22)'); gh.addColorStop(1, 'rgba(120,110,95,0)'); col.x.fillStyle = gh; col.x.fillRect(x - s * 5, y - s * 5, s * 10, s * 10); }
    }
    // rayones de manipulación (herramientas, cables de seguridad de EVA): finos, más brillantes en la rugosidad
    for (let k = 0, n = Math.floor(r() * 4); k < n; k++) {
      const x = x0 + r() * pw, y = y0 + r() * ph, l = 12 + r() * 60, a = r() * Math.PI;
      col.x.strokeStyle = 'rgba(150,150,148,0.35)'; col.x.lineWidth = 0.8; col.x.beginPath(); col.x.moveTo(x, y); col.x.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); col.x.stroke();
      rough.x.strokeStyle = 'rgba(60,60,60,0.6)'; rough.x.lineWidth = 1.2; rough.x.beginPath(); rough.x.moveTo(x, y); rough.x.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); rough.x.stroke();
    }
    // tapa de acceso con cuatro pernos en algunos paneles
    if (r() < 0.3) {
      const w = 60 + r() * 70, h = 40 + r() * 50, x = x0 + 20 + r() * (pw - w - 40), y = y0 + 20 + r() * (ph - h - 40);
      col.x.strokeStyle = 'rgba(70,72,76,0.55)'; col.x.lineWidth = 1.5; col.x.strokeRect(x, y, w, h);
      bump.x.strokeStyle = '#555'; bump.x.lineWidth = 2; bump.x.strokeRect(x, y, w, h);
      for (const [bx, by] of [[x + 5, y + 5], [x + w - 5, y + 5], [x + 5, y + h - 5], [x + w - 5, y + h - 5]]) { col.x.fillStyle = 'rgba(90,92,96,0.8)'; col.x.beginPath(); col.x.arc(bx, by, 2, 0, 7); col.x.fill(); }
    }
  }
  // manchas de escape (residuos de propulsor) y suciedad suave, muy tenues
  for (let k = 0; k < 7; k++) {
    const x = r() * W, y = r() * H, rr = 60 + r() * 160;
    const g = col.x.createRadialGradient(x, y, 0, x, y, rr);
    g.addColorStop(0, `rgba(${110 + Math.floor(r() * 30)},${96 + Math.floor(r() * 20)},70,${0.06 + r() * 0.08})`); g.addColorStop(1, 'rgba(110,96,70,0)');
    col.x.fillStyle = g; col.x.fillRect(x - rr, y - rr, rr * 2, rr * 2);
  }
  // juntas: ranura oscura fina con un filo claro al lado (bisel) y la ranura hundida en el relieve
  for (let i = 0; i <= cols; i++) {
    const x = i * pw;
    col.x.fillStyle = 'rgba(60,62,66,0.7)'; col.x.fillRect(x - 1.5, 0, 3, H);
    col.x.fillStyle = 'rgba(255,255,255,0.35)'; col.x.fillRect(x + 1.5, 0, 1.5, H);
    bump.x.fillStyle = '#202020'; bump.x.fillRect(x - 2, 0, 4, H);
  }
  for (let j = 0; j <= rows; j++) {
    const y = j * ph;
    col.x.fillStyle = 'rgba(60,62,66,0.7)'; col.x.fillRect(0, y - 1.5, W, 3);
    col.x.fillStyle = 'rgba(255,255,255,0.35)'; col.x.fillRect(0, y + 1.5, W, 1.5);
    bump.x.fillStyle = '#202020'; bump.x.fillRect(0, y - 2, W, 4);
  }
  // pernos a lo largo de las juntas (cabeza con brillo en el color, botón en el relieve)
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
    for (let s = 14; s < pw - 8; s += 28) for (const y of [j * ph + 9, (j + 1) * ph - 9]) {
      col.x.fillStyle = 'rgba(105,108,112,0.85)'; col.x.beginPath(); col.x.arc(i * pw + s, y, 2.2, 0, 7); col.x.fill();
      bump.x.fillStyle = '#b8b8b8'; bump.x.beginPath(); bump.x.arc(i * pw + s, y, 2.4, 0, 7); bump.x.fill();
    }
    for (let s = 14; s < ph - 8; s += 28) for (const x of [i * pw + 9, (i + 1) * pw - 9]) {
      col.x.fillStyle = 'rgba(105,108,112,0.85)'; col.x.beginPath(); col.x.arc(x, j * ph + s, 2.2, 0, 7); col.x.fill();
      bump.x.fillStyle = '#b8b8b8'; bump.x.beginPath(); bump.x.arc(x, j * ph + s, 2.4, 0, 7); bump.x.fill();
    }
  }
  // rótulos de servicio: pequeños y nítidos, con su recuadro; marcas amarillas de punto de anclaje
  const labels = ['GF-12', 'NO PISAR', 'PUNTO DE ANCLAJE', 'P/N 683-17A', 'MMOD 4B', 'NO PERFORAR', 'GF-31', 'TIERRA'];
  for (let k = 0; k < 14; k++) {
    const t = labels[k % labels.length], x = 30 + r() * (W - 200), y = 30 + r() * (H - 60);
    col.x.font = '700 15px sans-serif'; const tw = col.x.measureText(t).width;
    col.x.strokeStyle = 'rgba(30,40,70,0.65)'; col.x.lineWidth = 1.2; col.x.strokeRect(x - 4, y - 14, tw + 8, 19);
    col.x.fillStyle = 'rgba(25,35,65,0.85)'; col.x.fillText(t, x, y);
  }
  for (let k = 0; k < 6; k++) {
    const x = r() * (W - 30), y = r() * (H - 30);
    col.x.fillStyle = 'rgba(214,170,40,0.9)'; col.x.fillRect(x, y, 22, 22);
    col.x.fillStyle = 'rgba(30,30,30,0.9)'; col.x.beginPath(); col.x.arc(x + 11, y + 11, 5, 0, 7); col.x.fill();
  }
  return { map: tex(col.c, 3, 1), bump: tex(bump.c, 3, 1, false), rough: tex(rough.c, 3, 1, false) };
}

// ═════════════════════════════════ CONSTRUCCIÓN ═════════════════════════════════

export function buildStationModel(variant: StationVariant = 'umbral'): StationModel {
  const CF = VARIANTS[variant];
  const FINE: THREE.Mesh[] = [];   // mallas de piezas finas (se ocultan donde no llegan a 1,5 px)
  const RING_R = CF.ringR, T0 = CF.trussBot, TT = CF.trussTop, A1 = T0 - 3, A0 = A1 - CF.alphaLen;
  const group = new THREE.Group();
  group.name = variant;
  const hullT = hullTextures(), mmodT = mmodTextures(), mliT = mliTextures(5), radT = radiatorTextures2(), solT = solarCells(), mliC = mliColor(5);
  mliT.bump.repeat.set(6, 3); mliT.rough.repeat.set(6, 3); mliC.repeat.set(6, 3);
  const M = {
    mmod: new THREE.MeshStandardMaterial({ map: mmodT.map, bumpMap: mmodT.bump, bumpScale: 1.6, roughnessMap: mmodT.rough, roughness: 0.95, metalness: 0.06 }),
    hull: new THREE.MeshStandardMaterial({ map: hullT.map, bumpMap: hullT.bump, roughnessMap: hullT.rough, roughness: 1, metalness: 0.1 }),
    // la capa exterior de las mantas es tela beta o kapton aluminizado mate: con metalidad alta reflejaba el cubo de
    // entorno (de baja resolución) y desde la cabina se veía como manchas oscuras pixeladas en vez de una manta clara
    mli: new THREE.MeshStandardMaterial({ color: 0xe2e4e6, map: mliC, bumpMap: mliT.bump, bumpScale: 1.2, roughnessMap: mliT.rough, roughness: 0.78, metalness: 0.12 }),
    alu: new THREE.MeshStandardMaterial({ color: 0xbfc4ca, roughness: 0.42, metalness: 0.85 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x3f444c, roughness: 0.5, metalness: 0.65 }),
    // (aluminio anodizado mate: con metalidad alta la celosía sólo reflejaba el cielo negro y de lejos era una raya oscura)
    truss: new THREE.MeshStandardMaterial({ color: 0xa4aab2, roughness: 0.5, metalness: 0.5 }),
    gold: new THREE.MeshStandardMaterial({ color: 0xd8a240, roughness: 0.4, metalness: 0.8 }),
    // (albedo ≈ 0,78: la pintura blanca de radiador al sol de frente se quemaba en un rectángulo blanco sin trama)
    rad: new THREE.MeshStandardMaterial({ color: 0xc6c9cc, map: radT.map, bumpMap: radT.bump, roughnessMap: radT.rough, roughness: 0.9, metalness: 0.05, side: THREE.DoubleSide }),
    // celdas bajo vidrio de cubierta: barniz brillante y el tinte del antirreflejo, que vira de azul a violeta con el ángulo
    solar: new THREE.MeshPhysicalMaterial({ map: solT.map, roughnessMap: solT.rough, roughness: 0.6, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.06, iridescence: 0.18, iridescenceIOR: 1.9, iridescenceThicknessRange: [180, 420] }),
    // reverso de las mantas: kapton ámbar con arneses (antes se veían celdas desde atrás)
    solarRear: new THREE.MeshStandardMaterial({ map: solarBackTex(), roughness: 0.55, metalness: 0.25 }),
    solarBack: new THREE.MeshStandardMaterial({ color: 0xc8ccd2, roughness: 0.6, metalness: 0.2 }),
    glass: new THREE.MeshPhysicalMaterial({ color: 0x070b10, roughness: 0.04, metalness: 0, clearcoat: 1, emissive: 0xffe2c4, emissiveIntensity: 0.3 }),
    yellow: new THREE.MeshStandardMaterial({ color: 0xe8b41c, roughness: 0.55 }),
    black: new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.75 }),
    radDark: new THREE.MeshStandardMaterial({ color: 0x9ca1a7, map: radT.map, bumpMap: radT.bump, roughnessMap: radT.rough, roughness: 1, metalness: 0.3 }),
    // manta térmica dorada arrugada (kapton aluminizado) para instrumentos y equipos
    mliGold: (() => { const t = mliTextures(29, 96), c = mliColor(29, 96); t.bump.repeat.set(2, 2); t.rough.repeat.set(2, 2); c.repeat.set(2, 2); return new THREE.MeshStandardMaterial({ color: 0xdcaa48, map: c, bumpMap: t.bump, bumpScale: 2.4, roughnessMap: t.rough, roughness: 0.45, metalness: 0.6 }); })(),
    beta: (() => { const t = betaClothTextures(); t.map.repeat.set(4, 2); t.bump.repeat.set(4, 2); return new THREE.MeshStandardMaterial({ map: t.map, bumpMap: t.bump, bumpScale: 1.4, roughness: 0.9, metalness: 0 }); })(),
  };
  // ── ventanas de verdad: marco de aluminio en relieve, vidrio grueso hundido 6 cm que refleja el entorno y deja ver
  // un interior tenue (cálido en zonas de vida, frío en laboratorios, apagado en camarotes), y tapas antimicrometeoritos
  // con bisagra (cerradas o abiertas hacia afuera) como las de las estaciones reales ──
  const glowT = interiorGlowTexture();
  const glassOf = (emissive: number, k: number) => new THREE.MeshPhysicalMaterial({ color: 0x06090d, roughness: 0.03, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.02, emissive, emissiveMap: glowT, emissiveIntensity: k });
  const winGlass = [glassOf(0x000000, 0), glassOf(0xffd9b4, 1.3), glassOf(0xd2e4ff, 1.0)];
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x8a8f96, roughness: 0.42, metalness: 0.75 });
  const coverMat = new THREE.MeshStandardMaterial({ color: 0xc9ccd0, roughness: 0.5, metalness: 0.5 });
  /** Ventana en c con normal exterior n; `up` orienta el lado de la bisagra. light: 0 apagada, 1 cálida, 2 fría · cover: 0 sin tapa, 1 abierta, 2 cerrada. */
  const windowAt = (P: Parts, c: V, n: V, up: V, w: number, h: number, rc: number, light: 0 | 1 | 2, cover: 0 | 1 | 2) => {
    const t1 = up.clone().cross(n).normalize(), t2 = n.clone().cross(t1).normalize();
    const B = new THREE.Matrix4().makeBasis(t1, t2, n).setPosition(c);
    const bw = 0.07, fw = w + 2 * bw, fh = h + 2 * bw;
    const fs = outline(new THREE.Shape(), fw, fh, rc + bw); fs.holes.push(outline(new THREE.Path(), w, h, rc));
    const frame = new THREE.ExtrudeGeometry(fs, { depth: 0.08, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 1, curveSegments: 6 });
    P.add(frame.translate(0, 0, -0.035), frameMat, B);                                // embutido en el casco, sobresale ≈ 6 cm
    const gl = new THREE.ShapeGeometry(outline(new THREE.Shape(), w, h, rc), 8);
    const p = gl.attributes.position, uv = gl.attributes.uv;
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / w + 0.5, p.getY(i) / h + 0.5);
    P.add(gl.translate(0, 0, 0.004), winGlass[light], B);
    if (cover) {
      const cw = fw + 0.04, ch = fh + 0.04;
      const lid = new THREE.ExtrudeGeometry(outline(new THREE.Shape(), cw, ch, rc + bw + 0.02), { depth: 0.022, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 1, curveSegments: 6 });
      lid.translate(0, -ch / 2, 0);                                                    // bisagra en el borde superior
      if (cover === 1) lid.rotateX(-2.0);                                              // abierta ≈ 115°, hacia afuera y arriba
      P.add(lid.translate(0, ch / 2, 0.06), coverMat, B);
      const pin = new THREE.CylinderGeometry(0.018, 0.018, Math.min(cw * 0.5, 0.3), 8); pin.rotateZ(Math.PI / 2);
      P.add(pin.translate(0, ch / 2, 0.065), frameMat, B);
    }
  };
  /** Haz de líneas paralelas (refrigerante, potencia, datos) de a a b a 'lift' sobre el casco (normal n), separadas
   *  'gap' en la dirección 'side', con abrazaderas y patas al casco cada 'every' metros. */
  const pipeRun = (P: Parts, a0: V, b0: V, n: V, side: V, radii: number[], gap: number, lift: number, every = 1.2) => {
    const d = b0.clone().sub(a0), L = d.length(), dn = d.clone().normalize(), w = gap * (radii.length - 1) + 0.12;
    radii.forEach((rr, k) => { const o = side.clone().multiplyScalar((k - (radii.length - 1) / 2) * gap).addScaledVector(n, lift);
      P.add(tubeGeo(a0.clone().add(o), b0.clone().add(o), rr, 8), k % 3 === 2 ? M.black : k % 2 ? M.alu : M.radDark); });
    const qB = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(n.clone().cross(dn).normalize(), n, dn));   // base directa (la caja es simétrica)
    for (let t = every / 2; t < L; t += every) {
      const c = a0.clone().addScaledVector(dn, t);
      P.add(boxGeo(w, 0.05, 0.07, c.clone().addScaledVector(n, lift), qB), M.dark);           // abrazadera
      if (lift > 0.02) P.add(boxGeo(0.05, lift, 0.05, c.clone().addScaledVector(n, lift / 2), qB), M.dark);     // pata
    }
  };
  /** Caja de aristas redondeadas (las piezas reales no tienen aristas vivas): w × h × d, centro c, orientación q. */
  const rbox = (w: number, h: number, d: number, c: V, q = new THREE.Quaternion(), rad = Math.min(w, h, d) * 0.25) =>
    roundedBoxGeometry(w, h, d, 2, rad).applyMatrix4(M4(c, q));
  /** Perno de cabeza hexagonal sobre una superficie de normal n. */
  const hexBolt = (c: V, n: V, r = 0.03, h = 0.04) => new THREE.CylinderGeometry(r, r, h, 6).applyMatrix4(M4(c.clone().addScaledVector(n, h / 2 - 0.01), qFrom(V3(0, 1, 0), n)));
  // lente del foco: matriz de LEDs detrás de un vidrio (cada LED con su reflector), no un disco blanco liso; desde la
  // cabina los focos del puerto miran de frente y el disco plano se leía como una paleta
  const ledArray = (() => {
    const S = 256, { c, x } = canvas(S, S);
    x.fillStyle = '#000'; x.fillRect(0, 0, S, S);
    const cell = S / 9;
    for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) {
      const px = (i + 0.5) * cell + (j % 2 ? cell * 0.25 : -cell * 0.25), py = (j + 0.5) * cell;
      if (Math.hypot(px - S / 2, py - S / 2) > S * 0.43) continue;
      const g = x.createRadialGradient(px, py, 0, px, py, cell * 0.48);
      g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.28, 'rgba(255,246,226,0.95)'); g.addColorStop(0.55, 'rgba(160,150,130,0.35)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = g; x.beginPath(); x.arc(px, py, cell * 0.48, 0, 7); x.fill();
    }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
  })();
  const lensMat = new THREE.MeshStandardMaterial({ color: 0x1a1b1c, roughness: 0.12, metalness: 0.3, emissive: 0xfff0d8, emissiveMap: ledArray, emissiveIntensity: 1.6 });
  /**
   * Foco orientable: carcasa cilíndrica con aletas de disipación, aro frontal, lente encendida y tapa trasera, sobre una
   * horquilla con sus dos pivotes. La horquilla se fija por su base (centro + up·(−0,17·k)). k escala el tamaño.
   */
  const floodlight = (P: Parts, c: V, aim: V, up: V, k = 1, beamL = 0, spread = 0.3) => {
    const az = aim.clone().normalize(), ax = up.clone().cross(az).normalize(), ay = az.clone().cross(ax).normalize();
    if (beamL > 0) beam(c.clone().addScaledVector(az, 0.1 * k), az, beamL, 0.1 * k, 0.1 * k + beamL * spread);
    const Q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(ax, ay, az));
    const at = (g: THREE.BufferGeometry) => g.applyMatrix4(new THREE.Matrix4().makeScale(k, k, k)).applyMatrix4(M4(c, Q));
    P.add(at(latheZ([[0, -0.13], [0.07, -0.13], [0.1, -0.1], [0.11, -0.06], [0.11, 0.05], [0.125, 0.06], [0.125, 0.09], [0.105, 0.095]], 32)), M.dark);
    for (let i = 0; i < 4; i++) P.add(at(new THREE.TorusGeometry(0.113, 0.008, 6, 32).translate(0, 0, -0.07 + i * 0.03)), M.alu);   // aletas
    P.add(at(new THREE.CircleGeometry(0.105, 32).translate(0, 0, 0.094)), lensMat);
    // horquilla: dos brazos laterales con pivote y un travesaño con la base
    for (const sx of [-1, 1]) {
      P.add(at(rbox(0.025, 0.2, 0.06, V3(sx * 0.14, -0.06, 0), undefined, 0.008)), M.alu);
      P.add(at(new THREE.CylinderGeometry(0.03, 0.03, 0.03, 16).rotateZ(Math.PI / 2).translate(sx * 0.127, 0, 0)), M.dark);
    }
    P.add(at(rbox(0.31, 0.03, 0.06, V3(0, -0.16, 0), undefined, 0.01)), M.alu);
    P.add(at(new THREE.CylinderGeometry(0.04, 0.05, 0.04, 16).translate(0, -0.19, 0)), M.dark);
  };
  /** Cámara en cabezal de giro e inclinación: cuerpo cilíndrico, parasol, lente y cable, mirando hacia look. */
  const camHead = (P: Parts, top: V, poleDir: V, look: V) => {
    const head = top.clone().addScaledVector(poleDir, 0.05);
    P.add(new THREE.CylinderGeometry(0.06, 0.07, 0.08, 20).applyMatrix4(M4(head, qFrom(V3(0, 1, 0), poleDir))), M.dark);      // giro
    const c = head.clone().addScaledVector(poleDir, 0.13), dir = look.clone().sub(c).normalize(), q = qFrom(Z, dir);
    P.add(new THREE.CylinderGeometry(0.035, 0.035, 0.14, 12).rotateZ(Math.PI / 2).applyMatrix4(M4(c.clone().addScaledVector(poleDir, -0.07), qFrom(V3(1, 0, 0), poleDir.clone().cross(dir).normalize()))), M.alu);   // eje de inclinación
    P.add(latheZ([[0, -0.15], [0.06, -0.15], [0.075, -0.12], [0.075, 0.1], [0.07, 0.11]], 24).applyMatrix4(M4(c, q)), hatchMat);   // cuerpo blanco
    P.add(cylZ(0.07, 0.09, 0.1, 0.19, 24, true).applyMatrix4(M4(c, q)), M.black);                                                   // parasol
    P.add(new THREE.CircleGeometry(0.05, 24).translate(0, 0, 0.115).applyMatrix4(M4(c, q)), M.glass);
    P.add(tubeGeo(c.clone().addScaledVector(dir, -0.15), head, 0.012, 6), M.black);                                                 // cable
  };
  /** Asidero de a a b con patas cada 'every' metros hasta la superficie: foot(p) devuelve el punto de apoyo bajo p. */
  const handrail = (P: Parts, a0: V, b0: V, foot: (p: V) => V, every = 0.75, r = 0.022) => {
    P.add(tubeGeo(a0, b0, r, 8), M.gold);
    const L = a0.distanceTo(b0), n = Math.max(1, Math.round(L / every));
    for (let k = 0; k <= n; k++) { const p = a0.clone().lerp(b0, k / n); P.add(tubeGeo(p, foot(p), r * 0.8, 6), M.gold); }
  };
  /** Apoyo sobre un cilindro de eje (o, dir) y radio rad, un poco adentro de la superficie (la pata entra en el casco). */
  const onCylinder = (o: V, dir: V, rad: number) => (p: V) => {
    const d = dir.clone().normalize(), rel = p.clone().sub(o), ax = d.clone().multiplyScalar(rel.dot(d)), radial = rel.sub(ax).normalize();
    return o.clone().add(ax).addScaledVector(radial, rad - 0.02);
  };
  /** Fijación de agarre (para el brazo robótico): base cuadrada, poste con aletas guía y conector. */
  const grapple = (P: Parts, c: V, n: V) => {
    const q = qFrom(V3(0, 1, 0), n);
    P.add(roundedBoxGeometry(0.42, 0.06, 0.42, 2, 0.015).applyMatrix4(M4(c.clone().addScaledVector(n, 0.03), q)), M.dark);
    P.add(new THREE.CylinderGeometry(0.035, 0.05, 0.26, 10).applyMatrix4(M4(c.clone().addScaledVector(n, 0.19), q)), M.alu);
    P.add(new THREE.CylinderGeometry(0.07, 0.07, 0.03, 12).applyMatrix4(M4(c.clone().addScaledVector(n, 0.33), q)), M.alu);
    for (const k of [0, 1, 2]) { const qa = q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(V3(0, 1, 0), k * Math.PI * 2 / 3));
      P.add(boxGeo(0.02, 0.16, 0.14, c.clone().addScaledVector(n, 0.12).add(V3(0, 0, 0.09).applyQuaternion(qa)), qa), M.alu); }
    P.add(rbox(0.12, 0.08, 0.1, c.clone().addScaledVector(n, 0.06).add(V3(0.17, 0, 0).applyQuaternion(q)), q, 0.02), M.black);   // conector eléctrico
  };
  const winRng = rng(5151);
  const pickLight = (pWarm: number, pCool: number): 0 | 1 | 2 => { const u = winRng(); return u < pWarm ? 1 : u < pWarm + pCool ? 2 : 0; };
  const pickCover = (pOpen: number, pClosed: number): 0 | 1 | 2 => { const u = winRng(); return u < pOpen ? 1 : u < pOpen + pClosed ? 2 : 0; };
  // ── franjas de ventanas de camarotes y laboratorios: una tira curva pegada al casco (1,2 cm afuera) con su propia
  // textura de 16 ventanas; cada tira empieza en otra ventana de la tesela para que no se repita el mismo patrón ──
  const wsT = windowStripTextures();
  const stripMat = new THREE.MeshStandardMaterial({ map: wsT.map, emissiveMap: wsT.emissive, emissive: 0xffffff, emissiveIntensity: 1.15, roughness: 0.22, metalness: 0.55, polygonOffset: true, polygonOffsetFactor: -2 });
  farGlow(stripMat, 1.8, 15, 260); for (const g of winGlass) farGlow(g, 2.0, 15, 260);
  /** n ventanas sobre un cilindro de eje (c, dn) y radio r, centradas en la dirección n0, de s0 a s1; `up` indica el
   *  techo de los cuartos (la luminaria de la textura va de ese lado). */
  const windowBand = (P: Parts, c: V, dn: V, n0: V, up: V, r: number, s0: number, s1: number, n: number) => {
    const t0 = dn.clone().cross(n0).normalize(), half = ((s1 - s0) / n) * 0.5 / r, seg = 4, flip = t0.dot(up) < 0;
    const u0 = Math.floor(winRng() * 16) / 16, rr = r + 0.012;
    const pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
    for (let j = 0; j <= seg; j++) {
      const ph = -half + (2 * half * j) / seg, nn = n0.clone().multiplyScalar(Math.cos(ph)).addScaledVector(t0, Math.sin(ph));
      for (const [s, uu] of [[s0, u0], [s1, u0 + n / 16]]) {
        const p = c.clone().addScaledVector(dn, s).addScaledVector(nn, rr);
        pos.push(p.x, p.y, p.z); nor.push(nn.x, nn.y, nn.z); uv.push(uu, flip ? 1 - j / seg : j / seg);
      }
    }
    for (let j = 0; j < seg; j++) { const a = j * 2; idx.push(a, a + 3, a + 1, a, a + 2, a + 3); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
    P.add(g, stripMat);
  };
  // ── haces de los focos: se juntan en una sola malla aditiva (una llamada de dibujo) que se apaga con los focos ──
  const beamMat = beamMaterial(0xfff1dc);
  const beamGeos: THREE.BufferGeometry[] = [];
  // charcos de luz de los focos de trabajo sobre el casco (fijos: una malla; los del anillo, otra que gira con él)
  const poolMat = poolMaterial(0xffffff, 1.35), floodRnd = rng(4711);
  const poolGeos: THREE.BufferGeometry[] = [], habFloods: V[] = [];
  /** Haz desde la lente en c hacia aim, de largo L y radio final rEnd. */
  const beam = (c: V, aim: V, L: number, r0: number, rEnd: number) => {
    const g = new THREE.CylinderGeometry(r0, rEnd, L, 20, 1, true); g.translate(0, -L / 2, 0);
    g.applyMatrix4(M4(c, qFrom(V3(0, -1, 0), aim))); beamGeos.push(g);
  };

  // el mismo blindaje con otra repetición según la forma (paneles de proporción real en piezas largas: sin estirar)
  M.mmod.vertexColors = true;   // el tono por módulo viaja en los vértices (Parts lo completa)
  const mmodRep = (rx: number, ry: number) => {
    const m = M.mmod.clone(); m.map = mmodT.map.clone(); m.bumpMap = mmodT.bump.clone(); m.roughnessMap = mmodT.rough.clone();
    for (const t of [m.map, m.bumpMap, m.roughnessMap]) { t!.repeat.set(rx, ry); t!.needsUpdate = true; }
    return m;
  };
  const mmodLong = mmodRep(1, 8), mmodCore = mmodRep(3, 3), mmodRing = mmodRep(3, 6), mmodHub = mmodRep(4, 2);
  // cuellos cortos de los puertos: con la repetición de los módulos, en 1,2 m de alto entraban doce filas de paneles de
  // 10 cm que desde la cabina se leían como un tablero de bloques; acá, paneles de ≈ 0,5 m
  const mmodNeck = mmodRep(2, 0.6);
  // piel del laboratorio expandible del anillo: tela beta acolchada (otra textura, otro brillo: no todo es blindaje)
  const labSkin = (() => { const t = betaClothTextures(); t.map.repeat.set(7, 2.5); t.bump.repeat.set(7, 2.5);
    const m = new THREE.MeshStandardMaterial({ map: t.map, bumpMap: t.bump, bumpScale: 1.1, roughness: 0.93, metalness: 0, vertexColors: true });
    microDetail(m, { mode: 0, freq: 40, amp: 0.05, far: 6, rough: 0.5 }); bumpFade(m); return m; })();
  // módulo térmico del anillo: forrado en mantas MLI acolchadas plateadas (paños de ≈ 1,2 m con sus costuras), no en
  // blindaje pintado: otra textura y otro brillo en la secuencia del anillo
  const ringMli = (() => { const t = mliTextures(17), c = mliColor(17); for (const x of [t.bump, t.rough, c]) x.repeat.set(4, 4);
    const m = new THREE.MeshStandardMaterial({ color: 0xdde0e4, map: c, bumpMap: t.bump, bumpScale: 1.0, roughnessMap: t.rough, roughness: 0.62, metalness: 0.22, vertexColors: true });
    microDetail(m, { mode: 2, freq: 14, amp: 0.05, near: 1.5, far: 6, rough: 0.4 }); bumpFade(m); return m; })();
  // invernadero: vidriado con las luces de crecimiento detrás
  const ghT = greenhouseTextures();
  const ghMat = new THREE.MeshStandardMaterial({ map: ghT.map, emissiveMap: ghT.emissive, emissive: 0xffffff, emissiveIntensity: 1.25, roughness: 0.12, metalness: 0.5, polygonOffset: true, polygonOffsetFactor: -2 });
  farGlow(ghMat, 1.8, 15, 260);
  // microrrelieve de cerca: piel de naranja en la pintura, cepillado en el aluminio, arrugas en las mantas
  for (const m of [M.mmod, mmodLong, mmodCore, mmodRing, mmodHub, mmodNeck]) { microDetail(m, { mode: 0, freq: 40, amp: 0.05, far: 6, rough: 0.5 }); }
  macroWear(M.beta, 0.06, 0.45, 0.03); macroWear(M.mli, 0.07, 0.5, 0.02);
  microDetail(M.hull, { mode: 0, freq: 60, amp: 0.05, far: 6, rough: 0.5 });
  for (const m of [M.alu, M.dark, M.truss]) microDetail(m, { mode: 1, freq: 260, amp: 0.05, near: 0.8, far: 5, rough: 0.5 });
  // (las arrugas procedurales son ruido de valor sobre una grilla: a más de unos metros sus pendientes dibujaban
  // cuadros de 15–20 cm que desde la cabina se veían como bloques pixelados en las mantas: sólo de cerca y más finas)
  microDetail(M.mli, { mode: 2, freq: 14, amp: 0.05, near: 1.5, far: 6, rough: 0.4 });
  microDetail(M.mliGold, { mode: 2, freq: 16, amp: 0.06, near: 1.5, far: 5, rough: 0.35 });
  // relieve que se apaga de lejos (sin muaré) y grosor mínimo de un píxel en las piezas finas (sin guiones que parpadean)
  // (mismos parámetros en todos: así comparten programa de sombreado; cada variante nueva es una compilación más, y en
  // ANGLE/D3D11 eso es lo que más tarda al llegar a la estación)
  for (const m of [M.mmod, mmodLong, mmodCore, mmodRing, mmodHub, mmodNeck, M.rad, M.radDark, M.mli, M.mliGold, M.beta, M.hull]) bumpFade(m);
  for (const m of [M.mmod, mmodLong, mmodCore, mmodRing, mmodHub, mmodNeck, labSkin, ringMli]) vtxRough(m);
  for (const m of [M.truss, M.alu, M.gold, M.black]) minPixelWidth(m);
  const contactMat = contactMaterial(), contactGeos: THREE.BufferGeometry[] = [];
  /** Sombra de contacto plana: centro c, normal n (afuera), t a lo largo; l × w metros, oscurece hasta (1 − k). */
  const contactFlat = (out: THREE.BufferGeometry[], c: V, n: V, t: V, l: number, w: number, k: number) => {
    const b = n.clone().cross(t).normalize(), o = c.clone().addScaledVector(n, 0.02), pos: number[] = [];
    for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const p = o.clone().addScaledVector(t, su * l / 2).addScaledVector(b, sv * w / 2); pos.push(p.x, p.y, p.z); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    g.setAttribute('aK', new THREE.Float32BufferAttribute([k, k, k, k], 1)); g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 2, 3].flatMap(() => [n.x, n.y, n.z]), 3));
    g.setAttribute('aC', new THREE.Float32BufferAttribute(new Float32Array(12).fill(1), 3));
    out.push(g);
  };
  // edad de cada módulo: unos más nuevos y blancos, otros grises o amarillentos por años de UV
  const tintRnd = rng(612);
  // (paleta de lotes, no un solo beige: blindaje recién cambiado casi blanco, marfil de décadas de UV, gris de los
  // paneles de reemplazo de otro proveedor y ocre de los que más sol reciben; como en las fotos de la ISS, de lejos
  // cada módulo se distingue del vecino)
  const LOTS = [[1.0, 0.99, 0.965], [0.93, 0.9, 0.83], [0.8, 0.815, 0.835], [0.9, 0.855, 0.77], [0.86, 0.87, 0.88], [0.72, 0.735, 0.755]];
  // rugosidad de cada lote: el recién cambiado, satinado; el marfil y el ocre de décadas al sol, calcáreos; los grises de
  // otro proveedor, intermedios (con un poco de azar por módulo)
  const LOT_ROUGH = [0.66, 1.2, 0.92, 1.35, 0.82, 1.05];
  const ageOn = (P: Parts) => { const li = Math.floor(tintRnd() * LOTS.length), l = LOTS[li], b = 0.95 + tintRnd() * 0.06;
    P.tint.setRGB(l[0] * b, l[1] * b, l[2] * b); P.rough = LOT_ROUGH[li] * (0.9 + 0.2 * tintRnd()); };
  const ageOff = (P: Parts) => { P.tint.setRGB(1, 1, 1); P.rough = 1; };
  // rótulos de la estación (números de módulo, bandera): un atlas, un material, proyectados sobre el casco
  // socios de la estación: un módulo del anillo por país
  const SOCIOS = ['AR', 'BR', 'CL', 'MX', 'UY', 'ES', 'JP', 'IN', 'CA', 'FR', 'DE', 'IT'];
  const stAtlas = stencilAtlas(Array.from({ length: 12 }, (_, i) => `A-${String(i + 1).padStart(2, '0')}`));
  const stMat = new THREE.MeshStandardMaterial({ map: stAtlas.tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, roughness: 0.62, metalness: 0 });
  // números de sección grandes (se leen desde una nave que se acerca, como los de las estaciones de Elite o los del
  // casco de un buque): «07» con la función del módulo debajo; un atlas de 12 celdas de 384 × 320
  const secAtlas = (() => {
    const CW = 384, CH = 320, W = 1536, H = 960, { c, x } = canvas(W, H);
    x.clearRect(0, 0, W, H);
    const cells: Record<string, { u0: number; u1: number; v0: number; v1: number; aspect: number }> = {};
    const NAMES: Record<string, string> = { hab: 'HÁBITAT', agri: 'CULTIVO', rad: 'TÉRMICO', lab: 'LABORATORIO', dock: 'AMARRE' };
    for (let i = 0; i < 12; i++) {
      const cx = (i % 4) * CW, cy = Math.floor(i / 4) * CH, num = String(i + 1).padStart(2, '0');
      x.save(); x.translate(cx, cy);
      x.fillStyle = 'rgba(27,40,64,0.93)'; x.textAlign = 'center'; x.textBaseline = 'alphabetic';
      x.font = '800 236px "Segoe UI", Arial, sans-serif'; x.fillText(num, CW / 2, 214);
      x.fillRect(46, 236, CW - 92, 7);                                                               // filete
      x.font = '700 46px "Segoe UI", Arial, sans-serif'; x.fillText(`A · ${NAMES[RING_KINDS[i % RING_KINDS.length]] ?? ''}`, CW / 2, 296);
      x.restore();
      cells['sec' + i] = { u0: cx / W, u1: (cx + CW) / W, v0: 1 - (cy + CH) / H, v1: 1 - cy / H, aspect: CW / CH };
    }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16;
    return { tex: t, cells };
  })();
  const secMat = new THREE.MeshStandardMaterial({ map: secAtlas.tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, roughness: 0.7, metalness: 0 });
  const stencilOn = (P: Parts, target: THREE.Mesh, name: string, p: V, n: V, up: V, height: number, atl: { cells: Record<string, { u0: number; u1: number; v0: number; v1: number; aspect: number }> } = stAtlas, mat: THREE.Material = stMat) => {
    const c = atl.cells[name]; if (!c) return;
    const nn = n.clone().normalize(), xx = up.clone().cross(nn).normalize(), yy = nn.clone().cross(xx);
    const geo = new DecalGeometry(target, p, new THREE.Euler().setFromRotationMatrix(new THREE.Matrix4().makeBasis(xx, yy, nn)), V3(height * c.aspect, height, 0.5));
    const pa = geo.attributes.position as THREE.BufferAttribute; if (!pa || !pa.count) return;
    const na = geo.attributes.normal as THREE.BufferAttribute, ua = geo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < pa.count; i++) {
      pa.setXYZ(i, pa.getX(i) + na.getX(i) * 0.012, pa.getY(i) + na.getY(i) * 0.012, pa.getZ(i) + na.getZ(i) * 0.012);
      ua.setXY(i, c.u0 + ua.getX(i) * (c.u1 - c.u0), c.v0 + ua.getY(i) * (c.v1 - c.v0));
    }
    P.add(geo, mat);
  };
  // franjas pintadas en los extremos de cada módulo del anillo: banda gris pizarra y un filete del color de su función
  // (azul hábitat, verde cultivo, naranja térmico, ocre laboratorio, rojo amarre): de lejos, cada módulo se distingue
  // del vecino y se lee la organización de la estación
  const paint = (hex: number) => new THREE.MeshStandardMaterial({ color: hex, roughness: 0.62, metalness: 0.05 });
  const bandDark = paint(0x2a303a);
  const KIND_COL: Record<string, THREE.MeshStandardMaterial> = { hab: paint(0x2f5c96), agri: paint(0x3d7f3a), rad: paint(0xc0601f), lab: paint(0xc89a2a), dock: paint(0xa8302a) };
  /** Banda cilíndrica alrededor del eje (c, dn), de s0 a s1, apenas afuera del casco de radio r. */
  const bandAt = (P: Parts, c: V, dn: V, r: number, s0: number, s1: number, mat: THREE.Material) => {
    const g = new THREE.CylinderGeometry(r, r, s1 - s0, 48, 1, true);
    P.add(g.applyMatrix4(M4(c.clone().addScaledVector(dn, (s0 + s1) / 2), qFrom(V3(0, 1, 0), dn))), mat);
  };

  // ═══ PUERTOS DE ACOPLE A ESCALA HUMANA ═══
  // Referencia: el piloto sentado en la cabina de la Golondrina (asiento de 0,42–0,50 m de ancho, ~0,9 m de la base del
  // asiento a la coronilla, hombros de ~0,46 m). El paso libre de la escotilla es de 0,80 m de diámetro (el estándar
  // internacional de acople): un astronauta pasa flotando con holgura en los hombros, sin traje. El túnel interior
  // mide 1,12 m, y la escotilla (0,94 m, con su sello) se abre hacia adentro de la estación sobre una bisagra lateral.
  // Marco local de cada puerto: +Z hacia afuera por el eje, z = 0 en la cara de captura.
  type Add = (g: THREE.BufferGeometry, m: THREE.Material) => void;
  const hatchMat = new THREE.MeshStandardMaterial({ color: 0xcfd2d5, roughness: 0.5, metalness: 0.35 });
  const vestMat = new THREE.MeshStandardMaterial({ color: 0xd9dbdd, roughness: 0.75, metalness: 0.1, emissive: 0x2c2a26, side: THREE.BackSide });
  const ledMat = new THREE.MeshBasicMaterial({ color: lampColor(LAMP_K.ceiling), toneMapped: false });
  // dentro del vestíbulo las tiras de luz iluminan la hoja y el marco: se imita con un brillo propio (sin luces reales)
  const hatchIn = hatchMat.clone(); hatchIn.emissive.setHex(0x48453f);
  const frameIn = frameMat.clone(); frameIn.emissive.setHex(0x2e2c29);
  const darkIn = M.dark.clone(); darkIn.emissive.setHex(0x1c1b19);
  const okLamp = new THREE.MeshBasicMaterial({ color: 0x5cff8a, toneMapped: false });
  const wellMat = new THREE.MeshStandardMaterial({ color: 0xc8cacc, roughness: 0.8, emissive: 0x8a8274, side: THREE.BackSide });
  // fondo del nodo visto por la escotilla abierta: paneles de equipos, asideros y la luz del techo
  const wellBack = (() => {
    const W = 256, { c, x } = canvas(W, W), r = rng(1717);
    x.fillStyle = '#9a968e'; x.fillRect(0, 0, W, W);
    const g = x.createRadialGradient(W / 2, W * 0.4, 10, W / 2, W / 2, W * 0.7); g.addColorStop(0, 'rgba(255,248,232,0.7)'); g.addColorStop(1, 'rgba(0,0,0,0.45)'); x.fillStyle = g; x.fillRect(0, 0, W, W);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) { const v = 150 + Math.floor(r() * 50); x.fillStyle = `rgb(${v},${v - 2},${v - 8})`; x.fillRect(18 + i * 58, 30 + j * 68, 50, 58); x.strokeStyle = 'rgba(40,40,40,0.5)'; x.strokeRect(18 + i * 58, 30 + j * 68, 50, 58);
      for (let k = 0; k < 3; k++) { x.fillStyle = ['#2a6a3a', '#7a1d14', '#d8a240', '#2c3e66'][Math.floor(r() * 4)]; x.fillRect(24 + i * 58 + k * 14, 36 + j * 68, 8, 5); } }
    x.fillStyle = '#d8a83a'; x.fillRect(0, W / 2 - 4, W, 8); x.fillRect(W / 2 - 4, 0, 8, W);   // asideros en cruz
    x.fillStyle = 'rgba(255,246,226,0.95)'; x.fillRect(W * 0.3, 10, W * 0.4, 8);              // luz del techo
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    return new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: 0xffffff, emissiveIntensity: 0.55, roughness: 0.8 });
  })();
  const placard = new THREE.MeshStandardMaterial({ map: decalTexture([{ text: 'ESCOTILLA', size: 70, color: '#1b2c4a', weight: 800 }, { text: 'IGUALAR PRESIÓN ANTES DE ABRIR', size: 34, color: '#7a1d14', weight: 700 }], 640, 200), transparent: true, roughness: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  /** Anillo de captura blanda, cara de contacto con guías y conectores, tres pétalos (30°, 150°, 270°, intercalados con
   *  los de la nave), brida y 12 pestillos estructurales. */
  /** Pétalo guía: placa de 0,34 m en la base que se angosta a una punta redondeada de 0,16 m, de 4 cm de espesor. */
  const petal = () => {
    const sh = new THREE.Shape(); sh.moveTo(-0.17, -0.21); sh.lineTo(0.17, -0.21); sh.lineTo(0.08, 0.13); sh.quadraticCurveTo(0.08, 0.21, 0, 0.21); sh.quadraticCurveTo(-0.08, 0.21, -0.08, 0.13); sh.lineTo(-0.17, -0.21);
    const g = new THREE.ExtrudeGeometry(sh, { depth: 0.04, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 2, curveSegments: 6 });
    g.translate(0, 0, -0.02); g.rotateX(Math.PI / 2);   // alto → Z local, espesor → Y local (como la losa que reemplaza)
    return g;
  };
  const capturePort = (add: Add) => {
    add(new THREE.TorusGeometry(1.1, 0.05, 10, 64).translate(0, 0, -0.49), M.alu);
    add(new THREE.TorusGeometry(0.86, 0.07, 14, 64).translate(0, 0, -0.07), M.dark);
    add(new THREE.RingGeometry(0.56, 1.0, 64).translate(0, 0, -0.28), M.dark);
    add(new THREE.TorusGeometry(0.565, 0.022, 8, 64).translate(0, 0, -0.28), frameMat);                   // labio del túnel
    for (const deg of [30, 150, 270]) {
      const a = (deg * Math.PI) / 180;
      const q = qZ(a - Math.PI / 2).multiply(new THREE.Quaternion().setFromAxisAngle(V3(1, 0, 0), -0.35));
      add(petal().applyMatrix4(M4(V3(Math.cos(a) * 0.66, Math.sin(a) * 0.66, -0.18), q)), M.dark);
    }
    for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; add(rbox(0.08, 0.1, 0.12, V3(Math.cos(a) * 1.04, Math.sin(a) * 1.04, -0.42), qZ(a), 0.018), M.alu); }
    // guías de alineación (perno y casquillo) y dos conectores de servicio (energía, datos) en la cara de contacto
    for (const [deg, pin] of [[90, true], [210, false]] as [number, boolean][]) {
      const a = (deg * Math.PI) / 180, c = V3(Math.cos(a) * 0.8, Math.sin(a) * 0.8, -0.28);
      add(pin ? cylZ(0.022, 0.016, -0.28, -0.19, 12).translate(c.x, c.y, 0) : cylZ(0.035, 0.035, -0.28, -0.26, 16).translate(c.x, c.y, 0), pin ? M.alu : M.black);
    }
    for (const deg of [330, 110]) { const a = (deg * Math.PI) / 180; add(roundedBoxGeometry(0.13, 0.08, 0.05, 2, 0.01).applyMatrix4(M4(V3(Math.cos(a) * 0.86, Math.sin(a) * 0.86, -0.255), qZ(a + Math.PI / 2))), M.black); }
  };
  const BULK_MAIN = -1.78, HINGE_X = 0.52;   // mamparo de la escotilla principal (profundidad en el túnel) y eje de la bisagra
  /** Vestíbulo: túnel interior blanco iluminado con asideros, mamparo con marco y sello de la escotilla, luz de
   *  presión igualada; con 'well', el volumen iluminado del nodo que se ve cuando la escotilla está abierta. */
  const vestibule = (add: Add, well: boolean, BULK_Z = BULK_MAIN) => {
    add(cylZ(0.56, 0.56, BULK_Z, -0.28, 48, true), vestMat);
    add(new THREE.RingGeometry(0.4, 0.57, 64).translate(0, 0, BULK_Z), frameIn);                         // marco del mamparo
    add(new THREE.TorusGeometry(0.42, 0.022, 8, 64).translate(0, 0, BULK_Z + 0.01), M.black);             // sello
    for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; add(cylZ(0.012, 0.012, BULK_Z, BULK_Z + 0.02, 6).translate(Math.cos(a) * 0.51, Math.sin(a) * 0.51, 0), M.dark); }
    // asideros a lo largo del túnel (tres, con patas) y dos tiras de luz
    for (const deg of [60, 180, 300]) {
      const a = (deg * Math.PI) / 180, cx = Math.cos(a), sy = Math.sin(a);
      const z0 = BULK_Z + Math.min(0.25, (-0.5 - BULK_Z) * 0.3), z1 = -0.42;
      add(tubeGeo(V3(cx * 0.47, sy * 0.47, z0), V3(cx * 0.47, sy * 0.47, z1), 0.016, 8), M.yellow);
      for (const z of [z0, z1]) add(tubeGeo(V3(cx * 0.47, sy * 0.47, z), V3(cx * 0.555, sy * 0.555, z), 0.012, 6), M.yellow);
    }
    for (const deg of [0, 120, 240]) { const a = (deg * Math.PI) / 180; add(boxGeo(0.012, 0.03, Math.max(0.2, -0.28 - BULK_Z - 0.4), V3(Math.cos(a) * 0.552, Math.sin(a) * 0.552, (BULK_Z - 0.28) / 2), qZ(a)), ledMat); }
    // luz verde de presión igualada y caja del sensor junto a la escotilla
    const zl = BULK_Z + Math.min(0.22, (-0.28 - BULK_Z) * 0.4);
    add(rbox(0.02, 0.09, 0.06, V3(-0.548, 0.2, zl), undefined, 0.006), M.dark);
    add(boxGeo(0.006, 0.025, 0.025, V3(-0.537, 0.2, zl)), okLamp);
    if (well) {
      // por encima del casco del nodo (su cima está 1,6 m debajo del mamparo): el hueco muestra el interior, no el casco
      add(cylZ(0.92, 0.92, BULK_Z - 1.5, BULK_Z - 0.005, 40, true), wellMat);
      add(new THREE.CircleGeometry(0.92, 40).translate(0, 0, BULK_Z - 1.5), wellBack);
      for (const deg of [45, 135, 225, 315]) { const a = (deg * Math.PI) / 180; add(tubeGeo(V3(Math.cos(a) * 0.82, Math.sin(a) * 0.82, BULK_Z - 1.4), V3(Math.cos(a) * 0.82, Math.sin(a) * 0.82, BULK_Z - 0.15), 0.018, 8), M.yellow); }
    }
  };
  /** Escotilla de presión: hoja abombada con borde reforzado, mecanismo central con palanca de accionamiento, dos
   *  manijas, mirilla, válvula de igualación de presión, ocho trabas en el perímetro, rótulo y bisagra lateral. */
  const hatchDoor = (add: Add, BULK_Z = BULK_MAIN) => {
    const z0 = BULK_Z + 0.015;
    add(cylZ(0.47, 0.47, z0, z0 + 0.05, 48), hatchIn);
    add(latheZ([[0.47, z0 + 0.05], [0.4, z0 + 0.07], [0.2, z0 + 0.085], [0, z0 + 0.09]], 48), hatchIn);  // cara abombada
    add(new THREE.TorusGeometry(0.455, 0.018, 8, 64).translate(0, 0, z0 + 0.05), frameIn);
    const zf = z0 + 0.088;
    add(cylZ(0.085, 0.07, zf - 0.01, zf + 0.04, 24), darkIn);                                            // caja de engranajes
    add(rbox(0.045, 0.3, 0.03, V3(0, -0.15, zf + 0.055), undefined, 0.012), frameIn);                      // palanca
    add(cylZ(0.028, 0.028, zf + 0.04, zf + 0.12, 12).translate(0, -0.29, 0), M.black);                   // pomo
    for (const x of [-0.25, 0.25]) {                                                                      // manijas en U
      for (const y of [-0.11, 0.11]) add(tubeGeo(V3(x, y, zf - 0.01), V3(x, y, zf + 0.07), 0.012, 6), frameIn);
      add(tubeGeo(V3(x, -0.11, zf + 0.07), V3(x, 0.11, zf + 0.07), 0.016, 8), M.black);
    }
    add(new THREE.TorusGeometry(0.066, 0.012, 6, 24).translate(0, 0.27, zf + 0.005), frameIn);          // mirilla
    add(new THREE.CircleGeometry(0.058, 24).translate(0, 0.27, zf + 0.003), winGlass[1]);
    add(cylZ(0.03, 0.03, zf - 0.01, zf + 0.05, 12).translate(-0.27, -0.13, 0), frameIn);                   // válvula de igualación
    add(new THREE.CylinderGeometry(0.011, 0.011, 0.12, 8).rotateZ(Math.PI / 2).translate(-0.27, -0.13, zf + 0.06), M.yellow);   // manija en T de la válvula
    for (let i = 0; i < 8; i++) {                                                                         // trabas
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      if (Math.cos(a) > 0.8) continue;                                                                    // del lado de la bisagra no
      add(rbox(0.07, 0.05, 0.03, V3(Math.cos(a) * 0.475, Math.sin(a) * 0.475, z0 + 0.03), qZ(a), 0.01), darkIn);
    }
    add(new THREE.PlaneGeometry(0.32, 0.1).translate(0, -0.03, zf + 0.002), placard);                    // rótulo
    // bisagra: dos brazos de la hoja a los nudillos fijos en el marco
    for (const y of [-0.2, 0.2]) {
      add(rbox(0.2, 0.05, 0.03, V3(HINGE_X - 0.1, y, z0 + 0.04), undefined, 0.01), darkIn);
      const k = new THREE.CylinderGeometry(0.03, 0.03, 0.1, 12); k.translate(HINGE_X, y, z0 + 0.04); add(k, frameIn);
    }
  };
  /** Escotilla de EVA (se abre hacia afuera): marco con franja de peligro, hoja con manta térmica, manija en T,
   *  dos manijas, mirilla, bisagra arriba y asideros a los lados para salir y entrar con el traje. */
  const evaHatch = (add: Add) => {
    add(new THREE.RingGeometry(0.52, 0.74, 64).translate(0, 0, 0.012), frameMat);
    add(new THREE.TorusGeometry(0.74, 0.035, 8, 64).translate(0, 0, 0.012), M.yellow);
    add(cylZ(0.53, 0.53, 0.01, 0.07, 48), hatchMat);
    add(latheZ([[0.53, 0.07], [0.45, 0.1], [0, 0.115]], 48), M.beta);                                    // manta térmica
    add(cylZ(0.07, 0.06, 0.1, 0.15, 20), M.dark);
    add(new THREE.CylinderGeometry(0.017, 0.017, 0.34, 10).rotateZ(Math.PI / 2).translate(0, 0, 0.165), M.alu);   // manija en T
    for (const x of [-0.3, 0.3]) { for (const y of [-0.12, 0.12]) add(tubeGeo(V3(x, y, 0.09), V3(x, y, 0.17), 0.013, 6), M.alu); add(tubeGeo(V3(x, -0.12, 0.17), V3(x, 0.12, 0.17), 0.017, 8), M.black); }
    add(new THREE.TorusGeometry(0.06, 0.012, 6, 24).translate(0, -0.3, 0.11), frameMat);
    add(new THREE.CircleGeometry(0.052, 24).translate(0, -0.3, 0.108), winGlass[1]);
    for (const x of [-0.22, 0.22]) { add(rbox(0.12, 0.07, 0.04, V3(x, 0.52, 0.07), undefined, 0.012), M.dark); const k = new THREE.CylinderGeometry(0.035, 0.035, 0.12, 12); k.rotateZ(Math.PI / 2); k.translate(x, 0.6, 0.06); add(k, M.alu); }
    for (const x of [-0.92, 0.92]) {                                                                      // asideros de EVA
      add(tubeGeo(V3(x, -0.55, 0.14), V3(x, 0.55, 0.14), 0.022, 8), M.gold);
      for (const y of [-0.55, 0, 0.55]) add(tubeGeo(V3(x, y, 0.14), V3(x, y, 0.0), 0.018, 6), M.gold);
    }
  };

  /** Focos de EVA de los módulos: a 0,3 m del casco, apuntando afuera y hacia el nodo (iluminan los asideros). */
  const evaLight = (z: number, a: number) => { const n = V3(Math.cos(a), Math.sin(a), 0); return { n, c: n.clone().multiplyScalar(2.55).setZ(z), aim: n.clone().multiplyScalar(0.55).add(V3(0, 0, 0.83)).normalize() }; };

  const S = new Parts(FINE);   // estructura fija (no giratoria)

  // ── 1 · adaptador de acople (cenit) ──
  // perfil: base atornillada al nodo → cuerpo cónico → túnel → anillo de captura en PORT_Z
  S.add(latheZ([[0.0, 55.9], [1.32, 55.9], [1.32, 56.25], [1.2, 56.35], [1.18, 57.4], [1.05, 57.7], [1.02, PORT_Z - 0.75], [1.1, PORT_Z - 0.62], [1.1, PORT_Z - 0.36], [0.98, PORT_Z - 0.3]], 64), M.mmod);
  const F_MAIN = new THREE.Matrix4().makeTranslation(0, 0, PORT_Z);
  capturePort((g, m) => S.add(g, m, F_MAIN));
  vestibule((g, m) => S.add(g, m, F_MAIN), true);
  // la escotilla del puerto principal es una pieza aparte que gira sobre su bisagra (se abre con la nave acoplada)
  const hatchPivot = new THREE.Group(); hatchPivot.position.set(HINGE_X, 0, PORT_Z + BULK_MAIN); group.add(hatchPivot);
  { const H = new Parts(FINE); const toPivot = new THREE.Matrix4().makeTranslation(-HINGE_X, 0, -BULK_MAIN); hatchDoor((g, m) => H.add(g, m, toPivot)); H.build(hatchPivot); }
  // franja de peligro sobre el cuerpo del adaptador
  {
    const { c, x } = canvas(512, 32); for (let i = -2; i < 40; i++) { x.fillStyle = i % 2 ? '#1a1a1a' : '#e8b41c'; x.beginPath(); x.moveTo(i * 16, 32); x.lineTo(i * 16 + 16, 32); x.lineTo(i * 16 + 32, 0); x.lineTo(i * 16 + 16, 0); x.fill(); }
    const stripe = new THREE.MeshStandardMaterial({ map: tex(c, 6, 1), roughness: 0.6 });
    S.add(cylZ(1.19, 1.19, 56.6, 56.9, 64, true), stripe);
  }
  // blanco de acople con mástil (cruz sobre disco con separador: se ve alineado sólo desde el eje)
  {
    const { c, x } = canvas(256, 256);
    x.fillStyle = '#ecece8'; x.beginPath(); x.arc(128, 128, 124, 0, 7); x.fill();
    x.strokeStyle = '#121212'; x.lineWidth = 10; x.beginPath(); x.arc(128, 128, 84, 0, 7); x.stroke();
    x.fillStyle = '#121212'; for (let k = 0; k < 4; k++) { x.save(); x.translate(128, 128); x.rotate(k * Math.PI / 2); x.fillRect(-6, 30, 12, 60); x.restore(); }
    const tm = new THREE.MeshStandardMaterial({ map: new THREE.CanvasTexture(c), roughness: 0.7 });
    S.add(new THREE.CircleGeometry(0.45, 40).translate(1.75, 0, PORT_Z - 0.9), tm);
    S.add(tubeGeo(V3(1.75, 0, PORT_Z - 0.9), V3(1.75, 0, PORT_Z - 0.5), 0.02), M.black);              // poste del separador
    S.add(boxGeo(0.06, 0.32, 0.03, V3(1.75, 0, PORT_Z - 0.5)), M.black); S.add(boxGeo(0.32, 0.06, 0.03, V3(1.75, 0, PORT_Z - 0.5)), M.black);
    S.add(tubeGeo(V3(1.18, 0, PORT_Z - 1.4), V3(1.75, 0, PORT_Z - 0.92), 0.04), M.alu);
  }

  // ── 2 · nodo: esfera presurizada con cúpula (+X), esclusa (−X) y dos puertos cerrados (±Y) ──
  S.ao = (x, y, z) => { const rr = Math.hypot(x, y); return 1 - 0.45 * sstep(2.3, 1.3, rr) * (z < 52.8 ? 1 : 0.7); };
  const nodeGeo = latheZ(dense([[0, 49.2], [1.5, 49.4], [2.3, 50.0], [2.65, 51.0], [2.7, 52.8], [2.65, 54.6], [2.3, 55.5], [1.4, 56.0], [0, 56.05]], 0.35), 64);
  S.add(nodeGeo, M.mmod);
  S.ao = null;
  for (const [ax, ay] of [[1, 0], [-1, 0], [0, 1]] as [number, number][]) {
    const dir = V3(ax, ay, 0), q = qFrom(V3(0, 1, 0), dir);
    const g = new THREE.CylinderGeometry(1.15, 1.25, 1.2, 40); g.applyMatrix4(M4(V3(ax * 2.9, ay * 2.9, 52.8), q)); S.add(g, mmodNeck);   // cuello pintado (el aluminio desnudo reflejaba el entorno en manchas)
    S.add(new THREE.TorusGeometry(1.16, 0.045, 8, 48).applyMatrix4(M4(V3(ax * 3.5, ay * 3.5, 52.8), qFrom(Z, dir))), M.alu);   // brida
  }
  // puerto lateral −Y: mismo estándar que el principal (anillo de captura, pétalos, vestíbulo y escotilla cerrada),
  // listo para recibir otra nave; su cara de captura queda a 3,62 m del eje del nodo
  {
    const F = new THREE.Matrix4().makeBasis(V3(1, 0, 0), V3(0, 0, 1), V3(0, -1, 0)).setPosition(0, -3.62, 52.8);
    const add = (g: THREE.BufferGeometry, m: THREE.Material) => S.add(g, m, F);
    add(latheZ([[1.3, -1.4], [1.3, -1.15], [1.2, -1.05], [1.05, -0.92], [1.02, -0.75], [1.1, -0.62], [1.1, -0.36], [0.98, -0.3]], 64), M.mmod);
    capturePort(add); vestibule(add, false, -0.8); hatchDoor(add, -0.8);   // vestíbulo corto: el casco del nodo está a 0,9 m de la cara
  }
  // cúpula: anillo de seis ventanas trapezoidales y una cenital, encendidas por dentro (los astronautas miran el acople)
  {
    const base = V3(3.5, 0, 52.8), qC = qFrom(V3(0, 1, 0), V3(1, 0, 0));
    const body = new THREE.CylinderGeometry(1.0, 1.35, 0.55, 6); body.applyMatrix4(M4(base.clone().add(V3(0.3, 0, 0)), qC)); S.add(body, M.mmod);
    const top = new THREE.CylinderGeometry(0.62, 1.0, 0.45, 6, 1, true); top.applyMatrix4(M4(base.clone().add(V3(0.8, 0, 0)), qC)); S.add(top, M.glass);
    const lid = new THREE.CylinderGeometry(0.62, 0.62, 0.04, 6); lid.applyMatrix4(M4(base.clone().add(V3(1.03, 0, 0)), qC)); S.add(lid, M.glass);
    for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; S.add(tubeGeo(base.clone().add(V3(0.58, Math.cos(a) * 1.0, Math.sin(a) * 1.0)), base.clone().add(V3(1.03, Math.cos(a) * 0.62, Math.sin(a) * 0.62)), 0.035), M.dark); }
  }
  // esclusa de EVA con escotilla, asideros y luz
  {
    S.add(cylZ(1.1, 1.1, 0, 3.2, 40).applyMatrix4(M4(V3(-3.4, 0, 52.8), qFrom(Z, V3(-1, 0, 0)))), M.mmod);
    const F = new THREE.Matrix4().makeBasis(V3(0, -1, 0), V3(0, 0, 1), V3(-1, 0, 0)).setPosition(-6.6, 0, 52.8);   // base directa (una base espejada invierte las caras)
    evaHatch((g, m) => S.add(g, m, F));
    { const foot = onCylinder(V3(0, 0, 52.8), V3(1, 0, 0), 1.1);
      for (const z of [52.4, 53.2]) { const y = Math.sqrt(1.24 * 1.24 - (z - 52.8) ** 2); handrail(S, V3(-3.8, y, z), V3(-6.2, y, z), foot, 0.8, 0.025); } }   // a 14 cm del casco
  }

  // ── 3 · módulos presurizados (blindaje MMOD, anillos de unión, palés de experimentos, asideros) ──
  const modules = CF.modules;
  for (const [z0, z1, r] of modules) {
    // oclusión en los domos de los extremos: entre el módulo y el anillo de atraque del vecino casi no entra luz
    S.ao = (_x, _y, z) => 1 - 0.5 * Math.max(sstep(z0 + 2.2, z0 + 0.1, z), sstep(z1 - 2.2, z1 - 0.1, z));
    ageOn(S); S.add(latheZ(dense([[0, z0], [r * 0.6, z0 + 0.05], [r * 0.93, z0 + 0.35], [r, z0 + 0.8], [r, z1 - 0.8], [r * 0.93, z1 - 0.35], [r * 0.6, z1 - 0.05], [0, z1]], 0.5), 48), mmodCore); ageOff(S);
    S.ao = null;
    for (const z of [z0 + 0.8, z1 - 0.8]) S.add(new THREE.TorusGeometry(r + 0.03, 0.06, 8, 64).translate(0, 0, z), M.alu);
    // franjas de los extremos, como en los módulos del anillo (pizarra y el filete de la función del módulo)
    { const acc = z0 === 31.4 ? KIND_COL.hab : z0 > 40 ? KIND_COL.lab : KIND_COL.rad;
      for (const [za, zb, m] of [[z0 + 0.88, z0 + 1.12, bandDark], [z0 + 1.14, z0 + 1.22, acc], [z1 - 1.12, z1 - 0.88, bandDark], [z1 - 1.22, z1 - 1.14, acc]] as [number, number, THREE.Material][])
        bandAt(S, V3(0, 0, 0), Z, r + 0.008, za, zb, m); }
    // franja de ventanas (módulo de vida: el del medio)
    if (z0 === 31.4) for (const zc of [33.6, 37.6]) for (let k = 0; k < 4; k++) {    // ocho ventanas de 40 cm entre los asideros
      const a = (k / 4) * Math.PI * 2 + (zc > 35 ? 0 : 0.12), nO = V3(Math.cos(a), Math.sin(a), 0);
      windowAt(S, nO.clone().multiplyScalar(r).setZ(zc), nO, Z, 0.4, 0.4, 0.2, pickLight(0.55, 0.25), pickCover(0.3, 0.2));
    }
    if (z0 === 31.4) for (const ang of [0.45, 2.0]) windowBand(S, V3(0, 0, 0), Z, V3(Math.cos(ang), Math.sin(ang), 0), Z, r, 32.5, 39.3, 11);
    // líneas de servicio a lo largo del módulo (entre asideros y ventanas) y fijación de agarre para el brazo
    { const a = 3.49, nO = V3(Math.cos(a), Math.sin(a), 0), sd = V3(-Math.sin(a), Math.cos(a), 0);
      pipeRun(S, nO.clone().multiplyScalar(r).setZ(z0 + 0.95), nO.clone().multiplyScalar(r).setZ(z1 - 0.95), nO, sd, [0.03, 0.022, 0.03, 0.018], 0.075, 0.09, 1.1);
      const ag = 2.6 + z0 * 0.11, nG = V3(Math.cos(ag), Math.sin(ag), 0);
      grapple(S, nG.clone().multiplyScalar(r).setZ(z0 + 2.1), nG); }
    // asideros longitudinales (4 líneas) con patas
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + Math.PI / 4, cx = Math.cos(a), sy = Math.sin(a);
      S.add(tubeGeo(V3(cx * (r + 0.18), sy * (r + 0.18), z0 + 1.2), V3(cx * (r + 0.18), sy * (r + 0.18), z1 - 1.2), 0.022, 8), M.gold);
      for (let z = z0 + 1.2; z <= z1 - 1.1; z += 1.6) S.add(tubeGeo(V3(cx * (r + 0.18), sy * (r + 0.18), z), V3(cx * (r - 0.02), sy * (r - 0.02), z), 0.018, 6), M.gold);
    }
    // palé de experimentos externo: estructura abierta sobre patas, placa de montaje, un instrumento con manta dorada
    // (radiador y sensor arriba), un contenedor cilíndrico con manta plateada y su caja de conexiones con cable
    {
      const a = z0 * 0.37, nOut = V3(Math.cos(a), Math.sin(a), 0), tU = V3(-Math.sin(a), Math.cos(a), 0);
      const qB = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(tU, nOut, Z));
      const o = nOut.clone().multiplyScalar(r + 0.32).add(V3(0, 0, (z0 + z1) / 2));
      const L = (u: number, v: number, w: number) => o.clone().addScaledVector(tU, u).addScaledVector(nOut, v).addScaledVector(Z, w);
      const at = (g: THREE.BufferGeometry, u: number, v: number, w: number) => g.applyMatrix4(M4(L(u, v, w), qB));
      for (const u of [-0.72, 0.72]) S.add(tubeGeo(L(u, 0, -1.55), L(u, 0, 1.55), 0.035, 10), M.truss);           // largueros
      for (let w = -1.5; w <= 1.51; w += 0.75) S.add(tubeGeo(L(-0.72, 0, w), L(0.72, 0, w), 0.028, 8), M.truss);   // travesaños
      for (const [u, w] of [[-0.6, -1.3], [0.6, -1.3], [-0.6, 1.3], [0.6, 1.3]]) S.add(tubeGeo(L(u, 0, w), L(u * 0.85, -0.36, w), 0.03, 8), M.truss);   // patas al casco
      S.add(at(roundedBoxGeometry(1.5, 0.04, 3.1, 2, 0.015), 0, 0.045, 0), M.dark);                              // placa de montaje
      // instrumento: caja con aristas redondeadas y manta dorada, radiador blanco y sensor
      S.add(at(roundedBoxGeometry(0.9, 0.6, 1.1, 4, 0.07), 0, 0.37, -0.7), M.mliGold);
      S.add(at(roundedBoxGeometry(0.82, 0.03, 0.95, 2, 0.01), 0, 0.685, -0.7), M.rad);
      S.add(at(new THREE.CylinderGeometry(0.11, 0.13, 0.22, 24), 0.22, 0.8, -0.95), M.dark);
      S.add(at(new THREE.CylinderGeometry(0.085, 0.085, 0.02, 24), 0.22, 0.915, -0.95), M.glass);
      S.add(at(new THREE.CylinderGeometry(0.05, 0.06, 0.12, 12), -0.3, 0.74, -0.35), M.alu);                      // perno de agarre
      // contenedor cilíndrico con manta plateada, tapas y zunchos
      const can = new THREE.CylinderGeometry(0.3, 0.3, 0.95, 32); can.rotateX(Math.PI / 2); S.add(at(can, 0, 0.36, 0.85), M.mli);
      for (const w of [0.375, 1.325]) { const cap = new THREE.CylinderGeometry(0.31, 0.31, 0.03, 32); cap.rotateX(Math.PI / 2); S.add(at(cap, 0, 0.36, w), M.dark); }
      for (const w of [0.6, 1.1]) S.add(at(new THREE.TorusGeometry(0.305, 0.018, 6, 32), 0, 0.36, w), M.alu);
      // caja de conexiones con el cable que entra al módulo
      S.add(at(roundedBoxGeometry(0.3, 0.16, 0.34, 2, 0.03), -0.5, 0.14, 0.15), M.dark);
      S.add(tubeGeo(L(-0.5, 0.06, 0.15), L(-0.62, -0.34, 0.6), 0.02, 6), M.black);
    }
  }
  // uniones entre módulos (y con el cubo y el nodo): mecanismo de atraque como los reales, no dos domos que se tocan.
  // Anillo de atraque forrado con tela beta entre las caras planas de los extremos, dos bridas con sus pernos, cuatro
  // pestillos y, por afuera, mangueras puente que continúan el haz de líneas de servicio de un módulo al otro pegadas a
  // los domos. [z del extremo de abajo, z del de arriba, radio del módulo de abajo, del de arriba]; radio 0 = sin manguera
  {
    const joints = CF.joints;
    for (const [za, zb, ra, rb] of joints) {
      const rc = 1.26, z0 = za - 0.14, z1 = zb + 0.14, zm = (za + zb) / 2;
      S.add(cylZ(rc, rc, z0, z1, 48), M.beta);                                                        // cuerpo con su manta
      // bridas en el borde de la cara plana de cada extremo (radio 0,6 r), con sus pernos hacia afuera
      const fl: [number, number][] = [[za - 0.02, (ra || 2.1) * 0.6], [zb + 0.02, (rb || 2.25) * 0.6]];
      for (const [z, rf] of fl) S.add(new THREE.TorusGeometry(rf + 0.01, 0.035, 8, 64).translate(0, 0, z), M.dark);
      for (let k = 0; k < 24; k++) { const a = (k / 24) * Math.PI * 2, nO = V3(Math.cos(a), Math.sin(a), 0);
        for (const [z, rf] of fl) S.add(hexBolt(nO.clone().multiplyScalar(rf + 0.035).setZ(z), nO, 0.016, 0.03), M.alu); }
      for (let k = 0; k < 4; k++) { const a = (k / 4) * Math.PI * 2 + Math.PI / 4, nO = V3(Math.cos(a), Math.sin(a), 0), tU = V3(-Math.sin(a), Math.cos(a), 0);
        S.add(rbox(0.16, 0.1, Math.max(0.26, z1 - z0 + 0.04), nO.clone().multiplyScalar(rc + 0.06).setZ(zm), new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(tU, nO, Z))), M.dark); }   // pestillos
      if (!ra || !rb) continue;
      for (const [da, rh, mat] of [[0, 0.03, M.black], [0.11, 0.022, M.alu]] as [number, number, THREE.Material][]) {
        const a = 3.49 + da, nO = V3(Math.cos(a), Math.sin(a), 0), P = (r: number, z: number) => nO.clone().multiplyScalar(r).setZ(z);
        const pts = [P(ra + 0.06, za - 1.1), P(ra + 0.06, za - 0.8), P(ra * 0.93 + 0.07, za - 0.35), P(rc + 0.12, za - 0.04), P(rc + 0.12, zb + 0.04), P(rb * 0.93 + 0.07, zb + 0.35), P(rb + 0.06, zb + 0.8), P(rb + 0.06, zb + 1.1)];
        for (let i = 0; i < pts.length - 1; i++) S.add(tubeGeo(pts[i], pts[i + 1], rh, 10), mat);
        for (let i = 1; i < pts.length - 1; i++) S.add(new THREE.SphereGeometry(rh, 10, 6).translate(pts[i].x, pts[i].y, pts[i].z), mat);
        for (const [pp, r0] of [[pts[0], ra], [pts[pts.length - 1], rb]] as [V, number][]) S.add(tubeGeo(pp, P(r0 - 0.02, pp.z), 0.02, 8), M.dark);   // patas al casco
      }
    }
  }

  // ── 4 · cubo no giratorio y cojinete del anillo (las estaciones con anillo) ──
  if (!CF.sci) {
  // sombra de contacto bajo los dos cojinetes del anillo y en el cuello donde entran los módulos y la celosía
  S.ao = (x, y, z) => { const rr = Math.hypot(x, y);
    return (1 - 0.45 * Math.exp(-(((z - (RING_Z - 1.6)) / 0.7) ** 2)) - 0.45 * Math.exp(-(((z - (RING_Z + 1.6)) / 0.7) ** 2))) * (1 - 0.4 * sstep(3.6, 2.1, rr)); };
  S.add(latheZ(dense([[0, 8.0], [3.0, 8.0], [4.6, 9.2], [5.6, 10.6], [5.8, 12.0], [5.8, 18.0], [5.6, 19.4], [4.6, 20.8], [3.0, 21.6], [2.1, 22.25], [0, 22.25]], 0.4), 64), mmodHub);
  S.ao = null;
  S.add(new THREE.TorusGeometry(5.95, 0.22, 12, 96).translate(0, 0, RING_Z - 1.6), M.dark);
  S.add(new THREE.TorusGeometry(5.95, 0.22, 12, 96).translate(0, 0, RING_Z + 1.6), M.dark);
  // estructura y equipos sobre los domos del cubo (de lejos, una esfera lisa de plástico): dieciséis cuadernas que
  // siguen el perfil de cada domo, y entre ellas cajas de aviónica con manta, tanques de gases y bandejas de cables,
  // distintos en cada sector; asideros alrededor del hombro de los dos domos
  {
    const lowP: [number, number][] = [[3.0, 8.0], [4.6, 9.2], [5.6, 10.6], [5.8, 12.0]], upP: [number, number][] = [[5.8, 18.0], [5.6, 19.4], [4.6, 20.8], [3.0, 21.6], [2.1, 22.25]];
    const hubRnd = rng(7311);
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2 + Math.PI / 16, rd = V3(Math.cos(a), Math.sin(a), 0), tg = Z.clone().cross(rd);
      const at = (r: number, z: number) => rd.clone().multiplyScalar(r).setZ(z);
      for (const [prof, sz] of [[lowP, -1], [upP, 1]] as [[number, number][], number][]) {
        // (el rótulo del cubo ocupa ±0,9 rad alrededor de −Y, de z 10,3 a 13,5: ahí el domo inferior queda limpio)
        const offLabel = (ang: number) => sz > 0 || Math.abs(Math.atan2(Math.sin(ang + Math.PI / 2), Math.cos(ang + Math.PI / 2))) > 1.05;
        for (let j = 0; j + 1 < prof.length; j++) {
          if (j >= 1 && !offLabel(a)) continue;
          const [r0, z0] = prof[j], [r1, z1] = prof[j + 1], len = Math.hypot(r1 - r0, z1 - z0);
          const nr = (z1 - z0) / len, nz = -(r1 - r0) / len;   // normal hacia afuera del domo en el plano (r, z)
          const n = rd.clone().multiplyScalar(nr).addScaledVector(Z, nz).normalize();
          const p0 = at(r0, z0).addScaledVector(n, 0.05), p1 = at(r1, z1).addScaledVector(n, 0.05), c = p0.clone().lerp(p1, 0.5), dd = p1.clone().sub(p0).normalize();
          const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(tg, n, dd));
          S.add(rbox(0.16, 0.1, len + 0.08, c, q, 0.03), k % 4 === 0 ? M.dark : frameMat);   // cuaderna
          // equipos entre esta cuaderna y la siguiente, en el tramo medio de cada domo
          if (j === 1 && hubRnd() < 0.8 && offLabel(a + Math.PI / 16)) {
            const a2 = a + Math.PI / 16, rd2 = V3(Math.cos(a2), Math.sin(a2), 0), tg2 = Z.clone().cross(rd2);
            const n2 = rd2.clone().multiplyScalar(nr).addScaledVector(Z, nz).normalize(), c2 = rd2.clone().multiplyScalar((r0 + r1) / 2).setZ((z0 + z1) / 2);
            const q2 = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(tg2, n2, tg2.clone().cross(n2)));
            const u = hubRnd();
            if (u < 0.45) {   // caja de aviónica con manta y su manija
              const h = 0.35 + hubRnd() * 0.35;
              S.add(rbox(1.3, h, 1.0 + hubRnd() * 0.5, c2.clone().addScaledVector(n2, h / 2 + 0.02), q2, 0.06), [M.mliGold, M.mli, M.beta, M.dark][Math.floor(hubRnd() * 4)]);
              S.add(tubeGeo(c2.clone().addScaledVector(n2, h + 0.12).addScaledVector(tg2, -0.35), c2.clone().addScaledVector(n2, h + 0.12).addScaledVector(tg2, 0.35), 0.02, 6), M.gold);
              contactFlat(contactGeos, c2, n2, tg2, 1.7, 1.6, 0.45);
            } else if (u < 0.7) {   // tanque de gas en su cuna, a lo ancho del sector
              const g = new THREE.CapsuleGeometry(0.32, 1.0, 6, 16); g.applyMatrix4(M4(c2.clone().addScaledVector(n2, 0.42), qFrom(V3(0, 1, 0), tg2)));
              S.add(g, hubRnd() < 0.5 ? M.mli : M.mliGold);
              for (const sx of [-0.45, 0.45]) S.add(rbox(0.12, 0.3, 0.6, c2.clone().addScaledVector(tg2, sx).addScaledVector(n2, 0.12), q2, 0.02), M.dark);
              contactFlat(contactGeos, c2, n2, tg2, 1.9, 1.0, 0.4);
            } else {          // placa de conectores con mazos de cables
              S.add(rbox(0.9, 0.08, 0.7, c2.clone().addScaledVector(n2, 0.05), q2, 0.02), M.dark);
              for (let w = -1; w <= 1; w++) S.add(tubeGeo(c2.clone().addScaledVector(n2, 0.12).addScaledVector(tg2, w * 0.25), c2.clone().addScaledVector(n2, 0.06).addScaledVector(tg2, w * 0.25).addScaledVector(rd2, 1.2 * sz), 0.03, 6), w ? M.black : M.alu);
            }
          }
        }
      }
    }
    // asideros alrededor del hombro de los dos domos (a 12 cm del casco), con patas en cada cuaderna
    for (const [r, z] of [[5.72, 11.0], [5.72, 19.0]] as [number, number][]) {
      const pts = Array.from({ length: 33 }, (_, k) => { const a = (k / 32) * Math.PI * 2; return V3(Math.cos(a) * (r + 0.14), Math.sin(a) * (r + 0.14), z); });
      for (let k = 0; k < 32; k++) S.add(tubeGeo(pts[k], pts[k + 1], 0.022, 6), M.gold);
      for (let k = 0; k < 32; k += 2) S.add(tubeGeo(pts[k], V3(pts[k].x, pts[k].y, 0).normalize().multiplyScalar(r - 0.02).setZ(z), 0.018, 6), M.gold);
    }
  }
  // ventanas de la sala de control del cubo: diez rectangulares de esquinas redondeadas, entre el cojinete y el domo
  for (let k = 0; k < 10; k++) {
    const a = (k / 10) * Math.PI * 2 + 0.31, nO = V3(Math.cos(a), Math.sin(a), 0);
    windowAt(S, nO.clone().multiplyScalar(5.8).setZ(17.38), nO, Z, 0.72, 0.4, 0.09, pickLight(0.5, 0.35), pickCover(0.2, 0.1));
  }
  // antenas del cubo: dos mástiles con plato de banda S en cardán (enlace con las naves que se acercan) y dos látigos
  // de VHF para las comunicaciones de EVA, sobre el hombro del domo superior
  for (const [k, a] of [2.17, 5.31].entries()) {
    const n = V3(Math.cos(a), Math.sin(a), 0), b = n.clone().multiplyScalar(2.6).setZ(21.85), top = b.clone().add(V3(0, 0, 2.0)).addScaledVector(n, 0.5);
    S.add(cylZ(0.22, 0.26, 0, 0.12, 20).applyMatrix4(M4(b, qFrom(Z, V3(0, 0, 1)))), M.dark);
    S.add(tubeGeo(b, top, 0.07, 10), M.alu);
    const look = n.clone().multiplyScalar(0.8).add(V3(0, 0, 0.6 + k * 0.3)).normalize();
    S.add(cylZ(0.12, 0.12, -0.15, 0.15, 16).applyMatrix4(M4(top, qFrom(Z, n.clone().cross(Z).normalize()))), M.dark);   // cardán
    S.add(latheZ([[0.55, 0.32], [0.4, 0.2], [0.2, 0.12], [0, 0.1]], 32).applyMatrix4(M4(top, qFrom(Z, look))), M.alu);   // plato
    S.add(tubeGeo(top.clone().addScaledVector(look, 0.1), top.clone().addScaledVector(look, 0.62), 0.025, 6), M.dark);   // alimentador
    const w = n.clone().multiplyScalar(3.2).setZ(21.55);
    S.add(rbox(0.16, 0.16, 0.12, w, undefined, 0.03), M.dark);
    S.add(tubeGeo(w, w.clone().add(V3(0, 0, 2.6)).addScaledVector(n, 0.9), 0.016, 5), M.black);                        // látigo
  }
  // rótulo
  {
    const name = decalTexture([{ text: CF.name, size: 150, color: '#1b2c4a', weight: 800 }, { text: CF.sub, size: 40, color: '#1b2c4a', weight: 600 }], 2048, 320);
    const nm = new THREE.MeshStandardMaterial({ map: name, transparent: true, roughness: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    const g = new THREE.CylinderGeometry(5.82, 5.82, 3.2, 64, 1, true, -0.9, 1.8); g.rotateX(Math.PI / 2); g.translate(0, 0, 11.9);
    S.add(g, nm);
  }
  }

  // ── 5 · celosía, radiadores, articulación alfa ──
  const trussLine = (z0: number, z1: number, h: number, P: Parts) => {
    const c = [V3(h, h, 0), V3(-h, h, 0), V3(-h, -h, 0), V3(h, -h, 0)];
    for (const p of c) P.add(tubeGeo(V3(p.x, p.y, z0), V3(p.x, p.y, z1), 0.09, 8), M.truss);
    for (let z = z0; z <= z1 + 1e-6; z += 2 * h) {
      for (let i = 0; i < 4; i++) { const a = c[i], b = c[(i + 1) % 4]; P.add(tubeGeo(V3(a.x, a.y, z), V3(b.x, b.y, z), 0.06, 6), M.truss); }
      if (z + 2 * h <= z1 + 1e-6) for (let i = 0; i < 4; i++) { const a = c[i], b = c[(i + 1) % 4]; P.add(tubeGeo(V3(a.x, a.y, z), V3(b.x, b.y, z + 2 * h), 0.045, 6), M.truss); }
    }
  };
  trussLine(T0, TT, 1.8, S);
  // líneas de amoníaco por dentro de la celosía, sobre travesaños que van de larguero a larguero (cada 1,8 m)
  pipeRun(S, V3(1.1, -1.8, T0 + 0.4), V3(1.1, -1.8, TT - 0.4), V3(0, 1, 0), V3(1, 0, 0), [0.06, 0.06, 0.035, 0.035, 0.025], 0.14, 0.55, 1.8);
  pipeRun(S, V3(-1.8, 0.9, T0 + 0.4), V3(-1.8, 0.9, TT - 0.4), V3(1, 0, 0), V3(0, 1, 0), [0.05, 0.03, 0.03], 0.12, 0.55, 1.8);
  for (let z = T0 + 0.4 + 0.9; z < TT - 0.4; z += 1.8) {
    S.add(tubeGeo(V3(-1.8, -1.8, z), V3(1.8, -1.8, z), 0.04, 6), M.truss);
    S.add(tubeGeo(V3(-1.8, -1.8, z), V3(-1.8, 1.8, z), 0.04, 6), M.truss);
  }
  // radiadores: dos alas blancas de lado al sol (±Y), con colector y tubos de calor
  for (const zr of CF.radZ) for (const sgn of [1, -1]) {
    for (let k = 0; k < CF.radN; k++) {
      const yc = sgn * (6 + k * 6.2);
      S.add(boxGeo(0.05, 5.9, 5.5, V3(0, yc, zr)), M.rad);   // de canto en X, envergadura en Y
      // bastidor: largueros en los bordes, travesaño central con el colector de cada panel y bisagras al siguiente
      for (const dz of [-2.78, 2.78]) S.add(boxGeo(0.1, 6.0, 0.07, V3(0, yc, zr + dz)), M.truss);
      for (const dy of [-2.97, 2.97]) S.add(boxGeo(0.1, 0.06, 5.6, V3(0, yc + dy, zr)), M.truss);
      S.add(tubeGeo(V3(0.07, yc - 2.95, zr), V3(0.07, yc + 2.95, zr), 0.045, 8), M.alu);
      S.add(tubeGeo(V3(-0.07, yc - 2.95, zr), V3(-0.07, yc + 2.95, zr), 0.045, 8), M.alu);
      if (k > 0) for (const dz of [-2.2, 0, 2.2]) S.add(rbox(0.16, 0.34, 0.22, V3(0, yc - sgn * 3.1, zr + dz), undefined, 0.03), M.dark);
      // mangueras flexibles de amoníaco que saltan la bisagra (bucle de servicio, de un panel al otro)
      if (k > 0) for (const sx of [0.07, -0.07]) { const pA = V3(sx, yc - sgn * 2.95, zr + 0.4), pB = V3(sx * 2.2, yc - sgn * 3.1, zr + 0.55), pC = V3(sx, yc - sgn * 3.25, zr + 0.4);
        S.add(tubeGeo(pA, pB, 0.035, 6), M.black); S.add(tubeGeo(pB, pC, 0.035, 6), M.black); }
    }
    S.add(tubeGeo(V3(0, sgn * 1.8, zr), V3(0, sgn * (6 + (CF.radN - 1) * 6.2 + 3.1), zr), 0.12, 10), M.alu);
  }
  // segundo anillo (Selene): cubo no giratorio sobre la celosía y su cojinete
  if (CF.ring2Z !== null) {
    const z = CF.ring2Z;
    S.add(latheZ([[0, z - 7.2], [3.0, z - 7.2], [4.6, z - 6.0], [5.6, z - 4.6], [5.8, z - 3.0], [5.8, z + 3.0], [5.6, z + 4.6], [4.6, z + 6.0], [3.0, z + 7.2], [0, z + 7.2]], 64), mmodHub);
    for (const dz of [-1.6, 1.6]) S.add(new THREE.TorusGeometry(5.95, 0.22, 12, 96).translate(0, 0, z + dz), M.dark);
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2 + 0.31, nO = V3(Math.cos(a), Math.sin(a), 0);
      windowAt(S, nO.clone().multiplyScalar(5.8).setZ(z + 4.0), nO, Z, 0.72, 0.4, 0.09, pickLight(0.5, 0.35), pickCover(0.2, 0.1));
    }
  }
  // articulación alfa (cojinete grande) entre la celosía interior y la exterior giratoria
  if (!CF.sci) {
    S.add(cylZ(2.6, 2.6, T0 - 1.2, T0, 48), M.dark);
    S.add(new THREE.TorusGeometry(2.62, 0.12, 8, 64).translate(0, 0, T0 - 0.6), M.alu);
  }

  // ── 6 · antenas y equipos del extremo nadir ──
  if (!CF.sci) S.add(cylZ(1.3, 1.6, A1, T0 - 1.2, 24), M.mmod);   // base de la celosía exterior (fija al cojinete)

  // brazo robótico plegado junto al nodo: base, dos tramos, codo, muñeca y efector
  if (!CF.sci) {
    const base = V3(0, 2.3, 46.0);
    S.add(cylZ(0.35, 0.35, 0, 0.5, 20).applyMatrix4(M4(base, qFrom(Z, V3(0, 1, 0)))), M.alu);
    const shoulder = base.clone().add(V3(0, 0.55, 0)), elbow = V3(1.2, 3.0, 38.6), wrist = V3(-0.4, 3.0, 44.4);
    S.add(tubeGeo(shoulder, elbow, 0.2, 20), M.mmod);
    S.add(new THREE.SphereGeometry(0.32, 20, 14).translate(elbow.x, elbow.y, elbow.z), M.alu);
    S.add(tubeGeo(elbow, wrist, 0.18, 20), M.mmod);
    S.add(new THREE.SphereGeometry(0.28, 20, 14).translate(wrist.x, wrist.y, wrist.z), M.alu);
    S.add(cylZ(0.25, 0.3, 0, 0.7, 20).applyMatrix4(M4(wrist, qFrom(Z, V3(0, 0, 1)))), M.dark);
    for (const p of [shoulder, elbow, wrist]) S.add(new THREE.TorusGeometry(0.26, 0.04, 6, 24).translate(p.x, p.y, p.z), M.dark);
  }

  // ── nave de carga acoplada al puerto +Y del nodo (escala y uso: abastecimiento) ──
  {
    const qY = qFrom(Z, V3(0, 1, 0)), o = V3(0, 3.5, 52.8);
    const at = (g: THREE.BufferGeometry) => g.applyMatrix4(M4(o, qY));
    S.add(at(new THREE.TorusGeometry(0.86, 0.07, 12, 48).translate(0, 0, 0.1)), M.dark);
    S.add(at(latheZ([[0, 0.05], [0.95, 0.05], [1.0, 0.4], [1.9, 3.6], [2.0, 3.9], [2.0, 6.9], [1.85, 7.1], [0.9, 7.2], [0, 7.25]], 48)), M.hull);
    S.add(at(cylZ(2.012, 2.012, 4.4, 6.2, 48, true)), M.mli);                 // módulo de servicio con MLI
    S.add(at(latheZ([[0.25, 7.25], [0.5, 7.35], [0.85, 8.3], [0.95, 8.4]], 32)), M.dark);   // tobera
    for (const sg of [1, -1]) {                                                // alas solares del carguero (±X)
      S.add(at(boxGeo(5.2, 0.05, 1.6, V3(sg * 4.8, 0, 5.3))), M.solar);
      S.add(at(tubeGeo(V3(sg * 2.0, 0, 5.3), V3(sg * 2.3, 0, 5.3), 0.08)), M.alu);
    }
    const lbl = decalTexture([{ text: 'ALBATROS', size: 110, color: '#2a2f38', weight: 800 }, { text: CF.cargo, size: 44, color: '#2a2f38', weight: 600 }], 1024, 256);
    const lm = new THREE.MeshStandardMaterial({ map: lbl, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, roughness: 0.6 });
    const lg = new THREE.CylinderGeometry(1.53, 1.83, 1.4, 32, 1, true, 1.0, 1.1); lg.rotateX(Math.PI / 2); lg.translate(0, 0, 2.2); S.add(at(lg), lm);
  }
  // ── módulo de descenso lunar acoplado al puerto −Y del nodo (Selene): etapa de ascenso presurizada con ventanas,
  // etapa de descenso octogonal con manta dorada, motor, tanques y cuatro patas con amortiguadores y platos ──
  if (CF.lander) {
    const qL = qFrom(Z, V3(0, -1, 0)), o = V3(0, -3.62, 52.8);
    const at = (g: THREE.BufferGeometry) => g.applyMatrix4(M4(o, qL));
    S.add(at(cylZ(0.9, 0.9, 0.0, 0.6, 40)), M.alu);                                                       // túnel de acople
    S.add(at(latheZ([[0, 0.55], [1.2, 0.6], [1.9, 1.2], [2.1, 2.2], [2.1, 3.6], [1.6, 4.2], [0, 4.3]], 40)), M.mmod);   // cabina
    for (let k = 0; k < 3; k++) { const a = -0.5 + k * 0.5, n = V3(Math.cos(a), Math.sin(a), 0).applyQuaternion(qL);
      windowAt(S, o.clone().addScaledVector(V3(0, -1, 0), 3.0).addScaledVector(n, 2.1), n, V3(0, -1, 0), 0.5, 0.4, 0.12, 1, 0); }
    const dz = 4.3, oct = new THREE.CylinderGeometry(3.0, 3.0, 2.0, 8); oct.rotateX(Math.PI / 2); oct.translate(0, 0, dz + 1.0); S.add(at(oct), M.mliGold);
    S.add(at(latheZ([[0.3, dz + 2.0], [0.6, dz + 2.3], [1.05, dz + 3.4], [1.1, dz + 3.5]], 32)), M.dark);   // tobera de descenso
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + Math.PI / 4, n = V3(Math.cos(a), Math.sin(a), 0);
      const top = n.clone().multiplyScalar(2.8).setZ(dz + 0.6), foot = n.clone().multiplyScalar(5.0).setZ(dz + 4.8);
      S.add(at(tubeGeo(top, foot, 0.12, 12)), M.alu);                                                    // pata con amortiguador
      S.add(at(tubeGeo(n.clone().multiplyScalar(2.9).setZ(dz + 1.8), foot.clone().lerp(top, 0.35), 0.06, 8)), M.alu);   // tirante
      S.add(at(cylZ(0.55, 0.45, foot.z, foot.z + 0.18, 24).translate(foot.x, foot.y, 0)), M.dark);       // plato
      const tank = new THREE.SphereGeometry(0.75, 24, 16); tank.translate(n.x * 1.7, n.y * 1.7, dz + 1.0); S.add(at(tank), M.mli);
    }
    const lbl = decalTexture([{ text: 'CÓNDOR', size: 110, color: '#2a2f38', weight: 800 }, { text: 'MÓDULO LUNAR · SELENE', size: 44, color: '#2a2f38', weight: 600 }], 1024, 256);
    const lm = new THREE.MeshStandardMaterial({ map: lbl, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, roughness: 0.6 });
    const lg = new THREE.CylinderGeometry(2.12, 2.12, 1.0, 32, 1, true, 2.4, 1.3); lg.rotateX(Math.PI / 2); lg.translate(0, 0, 2.6); S.add(at(lg), lm);
  }
  // ── cámaras de seguimiento en postes, antena de banda S y focos de los módulos ──
  {
    const cam = (base: V, dir: V, len: number, look: V) => {
      const top = base.clone().addScaledVector(dir, len);
      S.add(tubeGeo(base, top, 0.04, 8), M.alu);
      S.add(cylZ(0.09, 0.09, 0, 0.03, 16).applyMatrix4(M4(base, qFrom(Z, dir))), M.dark);   // base del poste
      camHead(S, top, dir, look);
    };
    cam(V3(0, -2.6, 54.6), V3(0, -1, 0.35).normalize(), 1.0, V3(0, 0, PORT_Z));          // mira el puerto desde abajo
    cam(V3(-2.4, 0, 49.6), V3(-1, 0, 0.5).normalize(), 1.4, V3(-6.6, 0, 52.8));          // mira la escotilla de EVA
    if (!CF.sci) cam(V3(0, 2.25, 36), V3(0, 1, 0), 0.8, V3(0, 2.3, 46));                  // a lo largo de los módulos
    // antena de banda S en mástil sobre el nodo
    S.add(tubeGeo(V3(1.8, -1.8, 54.4), V3(3.0, -3.0, 55.4), 0.05, 8), M.alu);
    S.add(new THREE.SphereGeometry(0.6, 24, 10, 0, Math.PI * 2, 0, 0.6).applyMatrix4(M4(V3(3.15, -3.15, 55.5), qFrom(V3(0, 1, 0), V3(1, -1, 0.6)))), M.alu);
    // focos de EVA a lo largo de los módulos
    for (const z of CF.evaZ) for (const a of [1.05, 4.15]) {   // entre los asideros (45°, 225°) y las ventanas
      const L = evaLight(z, a);
      floodlight(S, L.c, L.aim, L.n, 0.8, 4.5, 0.32);
      S.add(tubeGeo(L.n.clone().multiplyScalar(2.22).setZ(z), L.c.clone().addScaledVector(L.n, -0.13), 0.03, 8), M.alu);   // pedestal
      // el haz roza el casco hacia el nodo: charco de luz sobre el módulo, hasta antes del anillo de atraque
      const md = CF.modules.find(([z0, z1]) => z >= z0 && z <= z1);
      if (md) poolGeos.push(cylPatch(V3(0, 0, 0), Z, L.n, md[2] + 0.02, z + 0.25, Math.min(z + 6.5, md[1] - 0.9), 0.6));
    }
  }
  // ── equipos reemplazables en la celosía: cajas grises y doradas, bandejas de cable ──
  {
    const r = rng(808);
    for (let z = T0 + 1.5; z < TT - 1; z += 2.4) for (const [x, y] of [[2.0, 0], [-2.0, 0], [0, 2.0], [0, -2.0]] as [number, number][]) {
      if (r() < 0.45) continue;
      if (CF.sci && ((z > -24 && z < -7) || Math.abs(z - 6) < 2.5)) continue;          // tanques de propulsante y articulación de las alas
      if (CF.ring2Z !== null && Math.abs(z - CF.ring2Z) < 8.5) continue;                   // dentro del cubo del segundo anillo
      if (CF.radZ.some(zr => Math.abs(z - zr) < 3.4) && y) continue;                     // donde salen los radiadores
      const big = r() < 0.4;
      const sx = x ? 0.5 : (big ? 1.4 : 0.9), sy = y ? 0.5 : (big ? 1.4 : 0.9), sz = big ? 1.8 : 1.1;
      const out = V3(Math.sign(x), Math.sign(y), 0), across = V3(Math.abs(y) > 0 ? 1 : 0, Math.abs(x) > 0 ? 1 : 0, 0);
      const th = (x ? sx : sy) / 2, c = out.clone().multiplyScalar(1.8 + 0.06 + th).setZ(z);
      // dos travesaños de montaje de larguero a larguero, sobre la cara de la celosía, y la caja apoyada en ellos
      for (const dz of [-(sz / 2 - 0.2), sz / 2 - 0.2]) { const b = out.clone().multiplyScalar(1.83).setZ(z + dz); S.add(tubeGeo(b.clone().addScaledVector(across, -1.8), b.clone().addScaledVector(across, 1.8), 0.035, 6), M.truss); }
      const kind = r();
      S.add(roundedBoxGeometry(sx, sy, sz, 3, 0.05).translate(c.x, c.y, c.z), kind < 0.3 ? M.mliGold : kind < 0.6 ? M.mli : M.dark);
      // manija de extracción en la cara exterior (las unidades se cambian en EVA o con el brazo), con sus dos patas
      const hc = c.clone().addScaledVector(out, th + 0.06);
      S.add(tubeGeo(hc.clone().add(V3(0, 0, -0.25)), hc.clone().add(V3(0, 0, 0.25)), 0.02, 6), M.gold);
      for (const dz of [-0.25, 0.25]) S.add(tubeGeo(hc.clone().add(V3(0, 0, dz)), hc.clone().add(V3(0, 0, dz)).addScaledVector(out, -0.07), 0.016, 6), M.gold);
    }
    S.add(roundedBoxGeometry(0.25, 0.12, TT - T0 - 0.5, 2, 0.03).translate(1.95, 1.4, (TT + T0) / 2), M.mliGold);   // bandeja de cables con manta
  }

  // ════ ESTACIÓN CIENTÍFICA AUTOPROPULSADA (Selene) ════
  let plumeMat: THREE.ShaderMaterial | null = null;
  let radHot: THREE.MeshStandardMaterial | null = null;
  const thrGlow = new THREE.MeshBasicMaterial({ color: 0x6a7cff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  let hga: THREE.Group | null = null, hgaDish: THREE.Group | null = null;
  if (CF.sci) {
    /** Celosía de cuatro largueros entre a y b (sección cuadrada de lado 2h), con cuadros y diagonales. */
    const trussAB = (a: V, b: V, h: number, rl = 0.06, every = 2 * h) => {
      const d = b.clone().sub(a), L = d.length(), u = d.clone().normalize();
      const s1 = Math.abs(u.z) < 0.9 ? Z.clone().cross(u).normalize() : V3(1, 0, 0).cross(u).normalize(), s2 = u.clone().cross(s1).normalize();
      const c = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([p, q]) => s1.clone().multiplyScalar(p * h).addScaledVector(s2, q * h));
      for (const o of c) S.add(tubeGeo(a.clone().add(o), b.clone().add(o), rl, 8), M.truss);
      const n = Math.max(1, Math.round(L / every));
      for (let k = 0; k <= n; k++) {
        const p = a.clone().addScaledVector(u, (L * k) / n);
        for (let i = 0; i < 4; i++) S.add(tubeGeo(p.clone().add(c[i]), p.clone().add(c[(i + 1) % 4]), rl * 0.7, 6), M.truss);
        if (k < n) { const q = a.clone().addScaledVector(u, (L * (k + 1)) / n); for (let i = 0; i < 4; i++) S.add(tubeGeo(p.clone().add(c[i]), q.clone().add(c[(i + 1) % 4]), rl * 0.55, 6), M.truss); }
      }
    };

    // ── hábitat inflable (z 27,0–40,2): piel blanda de capas (tela beta por fuera) sobre un núcleo rígido, con bandas
    // de retención de kevlar en relieve, anillos rígidos en los extremos y dos filas de ventanas pequeñas ──
    const HZ0 = 27.0, HZ1 = 40.2, HR = 4.2;
    const prof: [number, number][] = [[1.45, HZ0], [1.6, HZ0 + 0.15], [HR * 0.72, HZ0 + 0.75], [HR * 0.93, HZ0 + 1.6], [HR, HZ0 + 2.6], [HR, HZ1 - 2.6], [HR * 0.93, HZ1 - 1.6], [HR * 0.72, HZ1 - 0.75], [1.6, HZ1 - 0.15], [1.45, HZ1]];
    S.add(latheZ([[0, HZ0], ...prof, [0, HZ1]], 72), M.beta);
    const strap = new THREE.MeshStandardMaterial({ color: 0xd9d4c7, roughness: 0.85, metalness: 0 });
    for (let k = 0; k < 18; k++) {                                                            // bandas meridianas
      const a = (k / 18) * Math.PI * 2, n = V3(Math.cos(a), Math.sin(a), 0);
      for (let i = 1; i < prof.length - 2; i++) {
        const p0 = n.clone().multiplyScalar(prof[i][0] + 0.03).setZ(prof[i][1]), p1 = n.clone().multiplyScalar(prof[i + 1][0] + 0.03).setZ(prof[i + 1][1]);
        S.add(tubeGeo(p0, p1, 0.04, 5), strap);
      }
    }
    for (const z of [HZ0 + 2.6, HZ0 + 4.8, (HZ0 + HZ1) / 2, HZ1 - 4.8, HZ1 - 2.6]) S.add(new THREE.TorusGeometry(HR + 0.03, 0.045, 6, 96).translate(0, 0, z), strap);
    for (const z of [HZ0, HZ1]) { S.add(cylZ(1.62, 1.62, z - 0.25, z + 0.25, 48), M.alu); S.add(new THREE.TorusGeometry(1.64, 0.06, 8, 48).translate(0, 0, z), M.dark); }
    // focos de trabajo en el hombro superior del hábitat: bañan la piel blanda hacia abajo (de noche se lee su volumen)
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + Math.PI / 6 + 0.26, n = V3(Math.cos(a), Math.sin(a), 0);
      const c = n.clone().multiplyScalar(HR * 0.84 + 0.32).setZ(HZ1 - 1.05), aim = n.clone().multiplyScalar(0.25).add(V3(0, 0, -1)).normalize();
      floodlight(S, c, aim, n, 0.8);
      S.add(tubeGeo(c.clone().addScaledVector(n, -0.14), n.clone().multiplyScalar(HR * 0.76).setZ(HZ1 - 1.05), 0.035, 8), M.alu);
      if (k % 3 === 2) continue;   // apagado
      habFloods.push(c.clone().addScaledVector(aim, 0.09));
      poolGeos.push(cylPatch(V3(0, 0, HZ1 - 2.5), V3(0, 0, -1), n, HR + 0.05, 0.1, 8.5, 0.42, 0.8 + 0.3 * (k % 2)));
    }
    for (const zc of [31.0, 36.2]) for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + (zc > 33 ? Math.PI / 6 : 0), n = V3(Math.cos(a), Math.sin(a), 0);
      windowAt(S, n.clone().multiplyScalar(HR + 0.02).setZ(zc), n, Z, 0.5, 0.5, 0.25, pickLight(0.7, 0.15), pickCover(0.15, 0.2));
    }
    {
      const name = decalTexture([{ text: CF.name, size: 150, color: '#1b2c4a', weight: 800 }, { text: CF.sub, size: 40, color: '#1b2c4a', weight: 600 }], 2048, 320);
      const nm = new THREE.MeshStandardMaterial({ map: name, transparent: true, roughness: 0.8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
      for (const a0 of [Math.PI / 6 + 0.35, Math.PI + Math.PI / 6 + 0.35]) {
        const g = new THREE.CylinderGeometry(HR + 0.05, HR + 0.05, 1.6, 64, 1, true, a0, 1.0); g.rotateX(Math.PI / 2); g.translate(0, 0, 33.6); S.add(g, nm);
      }
    }

    // ventanas de la sala de mando del laboratorio (coinciden con las aberturas del interior: stationRoom.ts)
    // (dos ventanas verticales sobre la consola, a la altura de la cabeza: centro a 0,4 m por encima del eje)
    for (const zc of SELENE_WINDOWS_Z) {
      const ang = Math.asin(0.4 / 2.25), n = V3(Math.cos(ang), Math.sin(ang), 0);
      windowAt(S, n.clone().multiplyScalar(2.25).setZ(zc), n, Z, 0.7, 0.5, 0.12, 1, 0);
    }
    windowBand(S, V3(0, 0, 0), Z, V3(Math.cos(0.6), Math.sin(0.6), 0), Z, 2.25, 41.8, 48.2, 10);   // camarotes del laboratorio
    // ── nodo científico (z 19–26,9): cuatro puertos radiales; a ±X salen los brazos de instrumentos ──
    S.add(latheZ(dense([[0, 19], [1.6, 19.05], [2.2, 19.4], [2.3, 20.0], [2.3, 26.1], [2.0, 26.6], [1.4, 26.9], [0, 26.95]], 0.5), 48), mmodCore);   // (con puntos parejos: sin paneles estirados en el cilindro)
    for (const [ax, ay] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as [number, number][]) {
      const g = new THREE.CylinderGeometry(0.95, 1.05, 0.9, 32); g.applyMatrix4(M4(V3(ax * 2.55, ay * 2.55, 23), qFrom(V3(0, 1, 0), V3(ax, ay, 0)))); S.add(g, mmodNeck);
      S.add(new THREE.TorusGeometry(0.96, 0.04, 8, 40).applyMatrix4(M4(V3(ax * 3.0, ay * 3.0, 23), qFrom(Z, V3(ax, ay, 0)))), M.alu);
    }
    for (let k = 0; k < 4; k++) { const a = (k / 4) * Math.PI * 2 + Math.PI / 4, n = V3(Math.cos(a), Math.sin(a), 0);
      windowAt(S, n.clone().multiplyScalar(2.3).setZ(24.6), n, Z, 0.4, 0.4, 0.2, pickLight(0.4, 0.5), 0); }
    // propulsores de control de actitud (químicos): cuatro bloques de cuatro toberas
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + Math.PI / 4, n = V3(Math.cos(a), Math.sin(a), 0), t = V3(-n.y, n.x, 0), c = n.clone().multiplyScalar(2.65).setZ(20.6);
      S.add(rbox(0.5, 0.5, 0.6, c, new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(t, n, Z)), 0.06), M.mliGold);
      for (const d of [n, t, t.clone().negate(), Z.clone()]) S.add(cylZ(0.04, 0.09, 0, 0.16, 12).applyMatrix4(M4(c.clone().addScaledVector(d, 0.3), qFrom(Z, d))), M.dark);
    }
    trussAB(V3(3.0, 0, 23), V3(26, 0, 23), 0.55);                                             // brazo +X
    trussAB(V3(-3.0, 0, 23), V3(-26, 0, 23), 0.55);                                           // brazo −X
    // +X: plataforma de percepción remota que mira a la Luna (−Z): cámara multiespectral, altímetro láser, espectrómetro
    // de rayos gamma en su propio mástil y una cámara infrarroja térmica, sobre una placa con radiador
    {
      const o = V3(26.6, 0, 22.2);
      S.add(boxGeo(3.4, 3.0, 0.25, o), M.dark);
      S.add(boxGeo(3.3, 2.9, 0.03, o.clone().add(V3(0, 0, 0.14))), M.rad);
      S.add(rbox(1.2, 1.0, 1.1, o.clone().add(V3(-0.8, 0.6, -0.7)), undefined, 0.08), M.mliGold);
      S.add(cylZ(0.38, 0.32, -1.6, -0.2, 32).translate(o.x - 0.8, o.y + 0.6, o.z), M.dark);          // cámara
      S.add(new THREE.CircleGeometry(0.28, 32).rotateX(Math.PI).translate(o.x - 0.8, o.y + 0.6, o.z - 1.61), M.glass);
      S.add(rbox(0.8, 0.8, 0.9, o.clone().add(V3(0.8, -0.7, -0.6)), undefined, 0.06), M.mli);
      S.add(cylZ(0.16, 0.16, -1.2, -0.1, 20).translate(o.x + 0.8, o.y - 0.7, o.z), M.alu);           // altímetro
      S.add(rbox(1.0, 0.9, 0.7, o.clone().add(V3(0.9, 0.8, -0.5)), undefined, 0.06), M.mliGold);   // infrarrojo térmico
      S.add(tubeGeo(o.clone().add(V3(1.7, 0, 0)), o.clone().add(V3(5.5, 0, -1.2)), 0.05, 8), M.alu);   // mástil del espectrómetro
      S.add(new THREE.SphereGeometry(0.32, 20, 14).translate(o.x + 5.6, o.y, o.z - 1.25), M.mliGold);
    }
    // −X: radar de apertura sintética: reflector de malla dorada de 16 m mirando a la Luna, con aro rígido, 24 costillas
    // y el alimentador sobre un trípode en el foco
    {
      const c = V3(-27, 0, 17.6), R0 = 8, f = 6.4;
      const depth = (rr: number) => (rr * rr) / (4 * f);
      const prof2: [number, number][] = []; for (let i = 0; i <= 12; i++) { const rr = (R0 * i) / 12; prof2.push([rr, -depth(rr)]); }
      // malla de molibdeno dorado tejida: deja pasar la luz (a contraluz se ve el cielo a través y la trama de las
      // costillas), con un brillo propio mínimo para que del lado de sombra no quede un disco negro sin forma
      const meshTex = (() => {
        const S2 = 128, { c, x } = canvas(S2, S2);
        x.clearRect(0, 0, S2, S2);
        x.fillStyle = 'rgba(236,196,110,0.9)';
        for (let i = 0; i < S2; i += 8) { x.fillRect(i, 0, 2, S2); x.fillRect(0, i, S2, 2); }
        x.fillStyle = 'rgba(255,226,150,1)'; for (let i = 0; i < S2; i += 64) { x.fillRect(i, 0, 3, S2); x.fillRect(0, i, S2, 3); }   // cordones de refuerzo
        const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(64, 10); t.anisotropy = 8;
        return t;
      })();
      const meshMat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: meshTex, transparent: true, depthWrite: false, roughness: 0.5, metalness: 0.55, side: THREE.DoubleSide, emissive: 0x6a4a1c, emissiveMap: meshTex, emissiveIntensity: 0.22 });
      // cóncavo hacia −Z (la Luna): el vértice arriba, junto al mástil, y el borde 2,5 m más abajo
      S.add(latheZ([...prof2].reverse(), 64).translate(c.x, c.y, c.z), meshMat);
      S.add(new THREE.TorusGeometry(R0, 0.09, 8, 128).translate(c.x, c.y, c.z - depth(R0)), M.truss);
      for (let k = 0; k < 24; k++) {
        const a = (k / 24) * Math.PI * 2, n = V3(Math.cos(a), Math.sin(a), 0);
        for (let i = 0; i < 6; i++) {
          const r0 = (R0 * i) / 6, r1 = (R0 * (i + 1)) / 6;
          S.add(tubeGeo(c.clone().addScaledVector(n, r0).setZ(c.z - depth(r0) + 0.04), c.clone().addScaledVector(n, r1).setZ(c.z - depth(r1) + 0.04), 0.025, 4), M.truss);
        }
      }
      for (let k = 0; k < 3; k++) { const a = (k / 3) * Math.PI * 2 + 0.3, n = V3(Math.cos(a), Math.sin(a), 0);
        S.add(tubeGeo(c.clone().addScaledVector(n, R0 * 0.92).setZ(c.z - depth(R0 * 0.92)), c.clone().setZ(c.z - f + 0.4), 0.05, 8), M.alu); }
      S.add(rbox(0.7, 0.7, 0.8, c.clone().setZ(c.z - f + 0.2), undefined, 0.08), M.mliGold);          // alimentador
      S.add(tubeGeo(V3(-26, 0, 22.5), c.clone().setZ(c.z + 0.2), 0.12, 12), M.alu);                   // mástil al brazo
    }
    // telescopio (puerto +Y): tubo de 2,6 m con parasol largo abierto, puerta de la apertura abierta y su módulo de servicio
    {
      const q = qFrom(Z, V3(0, 1, 0)), at = (g: THREE.BufferGeometry, y: number) => g.applyMatrix4(M4(V3(0, y, 23), q));
      S.add(at(cylZ(1.25, 1.25, 0, 1.6, 40), 3.0), M.mli);                                                // módulo de servicio
      S.add(at(cylZ(1.3, 1.3, 0, 7.5, 48), 4.6), M.mliGold);                                             // tubo óptico
      S.add(at(cylZ(1.42, 1.42, 0, 4.2, 48, true), 12.1), M.mli);                                        // parasol
      for (const y of [4.6, 12.1, 16.3]) S.add(at(new THREE.TorusGeometry(1.42, 0.05, 6, 48), y), M.alu);
    }
    // magnetómetro: mástil de 14 m hacia −Y con el sensor en la punta (lejos de las corrientes de la estación)
    S.add(tubeGeo(V3(0, -3.0, 23), V3(0, -17, 23), 0.06, 8), M.truss);
    S.add(roundedBoxGeometry(0.3, 0.3, 0.3, 2, 0.04).translate(0, -17.2, 23), M.mliGold);

    // ── tanques de xenón (propulsante de los motores eléctricos): dos grupos de cuatro esferas con manta y zunchos ──
    for (const zc of [-11, -20]) for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + Math.PI / 4, n = V3(Math.cos(a), Math.sin(a), 0), c = n.clone().multiplyScalar(4.0).setZ(zc);
      S.add(new THREE.SphereGeometry(1.75, 40, 24).translate(c.x, c.y, c.z), M.mli);
      S.add(new THREE.TorusGeometry(1.77, 0.05, 6, 48).translate(c.x, c.y, c.z), M.alu);
      for (const dz of [-1.0, 1.0]) S.add(tubeGeo(c.clone().addScaledVector(n, -1.4).setZ(zc + dz), n.clone().multiplyScalar(1.85).setZ(zc + dz), 0.07, 8), M.truss);
      S.add(tubeGeo(c.clone().setZ(zc + 1.75), n.clone().multiplyScalar(1.9).setZ(zc + 2.6), 0.03, 6), M.gold);   // línea de alimentación
    }
    // articulación alfa de las alas solares enrollables (giran con la estrella)
    S.add(cylZ(2.5, 2.5, 5.2, 6.8, 48), M.dark);
    S.add(new THREE.TorusGeometry(2.52, 0.1, 8, 64).translate(0, 0, 6), M.alu);

    // ── botalón del reactor (z −40 → −95): celosía triangular desplegable con bandeja de cables de potencia ──
    S.add(cylZ(2.7, 1.4, -41.6, -40.0, 48), M.dark);                                                     // placa de transición
    const tri = [0, 1, 2].map(i => { const a = (i / 3) * Math.PI * 2 + Math.PI / 2; return V3(Math.cos(a) * 1.2, Math.sin(a) * 1.2, 0); });
    for (const p of tri) S.add(tubeGeo(p.clone().setZ(-41.6), p.clone().setZ(-95), 0.07, 8), M.truss);
    for (let z = -41.6; z > -95; z -= 2.4) for (let i = 0; i < 3; i++) {
      S.add(tubeGeo(tri[i].clone().setZ(z), tri[(i + 1) % 3].clone().setZ(z), 0.045, 6), M.truss);
      if (z - 2.4 > -95) S.add(tubeGeo(tri[i].clone().setZ(z), tri[(i + 1) % 3].clone().setZ(z - 2.4), 0.035, 6), M.truss);
    }
    S.add(roundedBoxGeometry(0.22, 0.12, 52, 2, 0.03).translate(0, 0.35, -68), M.mliGold);
    // radiadores en abanico (±X, ±Y): de canto al reactor y más angostos hacia él, para quedar dentro del cono de sombra
    // del escudo (el escudo sólo protege un cono: lo que sobresale recibiría la radiación directa del núcleo)
    // ola 5: el lado del reactor de cada panel está a ≈ 800 K (rojo apagado, visible a la sombra); el del lado de la
    // estación, a ≈ 400 K (nada visible). Mapa de emisión propio (segundo juego de coordenadas: 0 lado frío, 1 caliente)
    const glowT = (() => { const { c, x } = canvas(4, 256); const g = x.createLinearGradient(0, 256, 0, 0);
      g.addColorStop(0, '#000000'); g.addColorStop(0.72, '#000000'); g.addColorStop(0.9, '#1c0300'); g.addColorStop(1, '#4a0c03'); x.fillStyle = g; x.fillRect(0, 0, 4, 256);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.channel = 1; return t; })();
    const radDbl = (M.rad as THREE.MeshStandardMaterial).clone();
    radDbl.emissive.setHex(0xffffff); radDbl.emissiveMap = glowT; radDbl.emissiveIntensity = 0.45; radHot = radDbl;
    // a 400–800 K el radiador usa un recubrimiento de alta emisividad gris oscuro (no la pintura blanca de los de baja
    // temperatura): de lejos se lee como un abanico oscuro con los caños de calor plateados
    // (gris medio, no negro: a contraluz el abanico quedaba como una silueta negra sin trama; con algo de albedo y de
    // reflejo del entorno se leen los paneles y los caños también del lado de sombra)
    // (poca metalidad: con 0,3 reflejaba el cielo y de lejos el abanico se teñía de rayas azules)
    radDbl.color.setHex(0x82827f); radDbl.metalness = 0.12; radDbl.roughness = 0.7; radDbl.bumpScale = 0.6;
    bumpFade(radDbl);
    // caños de calor del abanico: sin el grosor mínimo de un píxel (once caños por panel forzados a una línea de píxel
    // cada uno, vistos de canto a 150 m, se apretaban en un muaré de rayas que vibraban); de lejos se funden en la trama
    const pipeMat = new THREE.MeshStandardMaterial({ color: 0xb4b9bf, roughness: 0.45, metalness: 0.8 });
    for (const d of [V3(1, 0, 0), V3(-1, 0, 0), V3(0, 1, 0), V3(0, -1, 0)]) {
      const zA = -45, zB = -92, wA = 10.5, wB = 3.0, r0 = 1.3;
      const P = (rr: number, z: number) => d.clone().multiplyScalar(rr).setZ(z);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute([...P(r0, zA).toArray(), ...P(r0 + wA, zA).toArray(), ...P(r0 + wB, zB).toArray(), ...P(r0, zB).toArray()], 3));
      // (uv proporcional al ancho: las franjas de la pintura quedan paralelas y el borde inclinado las corta; con u de 0 a 1
      // en los dos extremos convergían hacia la punta angosta y se volvían un peine de rayas que bailaba)
      g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, wB / wA, 4, 0, 4], 2));
      g.setAttribute('uv1', new THREE.Float32BufferAttribute([0.5, 0, 0.5, 0, 0.5, 1, 0.5, 1], 2));
      g.setIndex([0, 1, 2, 0, 2, 3]); g.computeVertexNormals();
      S.add(g, radDbl);
      S.add(tubeGeo(P(r0, zA), P(r0, zB), 0.09, 8), M.alu);                                          // colector de entrada
      S.add(tubeGeo(P(r0 + wA, zA), P(r0 + wB, zB), 0.06, 8), M.alu);                                // borde exterior
      for (let k = 1; k < 8; k++) { const tt = k / 8, z = zA + (zB - zA) * tt, w = wA + (wB - wA) * tt; S.add(tubeGeo(P(r0, z), P(r0 + w, z), 0.03, 5), pipeMat); }   // caños de calor
    }
    // conversión de potencia (dos turboalternadores Brayton) junto al escudo, del lado de la estación
    for (const sg of [1, -1]) {
      S.add(cylZ(0.65, 0.65, -94.2, -91.4, 24).translate(sg * 2.0, 0, 0), M.alu);
      S.add(tubeGeo(V3(sg * 2.0, 0, -94.2), V3(sg * 0.6, 0, -96.8), 0.14, 10), M.mli);
    }
    // escudo de sombra (hidruro de litio y tungsteno): el lado ancho hacia la estación
    S.add(latheZ([[0, -96.7], [1.45, -96.7], [2.65, -95.1], [2.65, -94.8], [0, -94.8]], 64), M.dark);
    S.add(new THREE.TorusGeometry(2.66, 0.06, 6, 64).translate(0, 0, -94.95), M.alu);
    // reactor: recipiente con manta, domo y ocho tambores de control alrededor
    S.add(latheZ([[0, -101.3], [0.6, -101.2], [0.9, -100.8], [0.9, -97.2], [0.7, -96.8], [0, -96.75]], 40), M.mliGold);
    for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2; S.add(cylZ(0.17, 0.17, -100.4, -97.4, 16).translate(Math.cos(a) * 1.06, Math.sin(a) * 1.06, 0), M.dark); }
    // placa de los propulsores (detrás del reactor, lejos de la estación) y seis propulsores Hall en cardanes
    S.add(cylZ(2.3, 2.3, -102.0, -101.6, 48), M.dark);
    for (let k = 0; k < 3; k++) { const a = (k / 3) * Math.PI * 2; S.add(tubeGeo(V3(Math.cos(a) * 0.9, Math.sin(a) * 0.9, -101.2), V3(Math.cos(a) * 2.0, Math.sin(a) * 2.0, -101.6), 0.08, 8), M.truss); }
    const thr: V[] = [];
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + Math.PI / 6, c = V3(Math.cos(a) * 1.55, Math.sin(a) * 1.55, -102.0);
      thr.push(c);
      S.add(cylZ(0.42, 0.42, -102.9, -102.0, 32).translate(c.x, c.y, 0), M.dark);                    // cuerpo
      S.add(new THREE.TorusGeometry(0.3, 0.06, 8, 32).translate(c.x, c.y, -102.92), M.alu);         // canal anular
      { const ring = new THREE.Mesh(new THREE.RingGeometry(0.22, 0.38, 32).rotateX(Math.PI).translate(c.x, c.y, -102.95), thrGlow); ring.renderOrder = 3; group.add(ring); }
      S.add(cylZ(0.12, 0.12, -103.0, -102.9, 16).translate(c.x, c.y, 0), M.alu);                    // polo central
      S.add(cylZ(0.06, 0.06, -102.6, -102.0, 8).translate(c.x + 0.48, c.y, 0), M.gold);             // cátodo
    }

    // ════ OLA 1 · marcas, rótulos y franjas: lo que una estación real lleva pintado ════
    {
      const lab = (lines: { text: string; size: number; color: string; weight?: number }[], w: number, h: number) =>
        new THREE.MeshStandardMaterial({ map: decalTexture(lines, w, h), transparent: true, roughness: 0.7, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
      // franja de peligro amarilla y negra en la placa de transición al botalón del reactor
      { const { c, x } = canvas(512, 32); for (let i = -2; i < 40; i++) { x.fillStyle = i % 2 ? '#141414' : '#e8b41c'; x.beginPath(); x.moveTo(i * 16, 32); x.lineTo(i * 16 + 16, 32); x.lineTo(i * 16 + 32, 0); x.lineTo(i * 16 + 16, 0); x.fill(); }
        const st = new THREE.MeshStandardMaterial({ map: tex(c, 10, 1), roughness: 0.6 });
        S.add(cylZ(2.72, 2.72, -40.9, -40.4, 64, true), st); }
      // trébol de radiación y advertencia, a los dos lados del botalón (visible desde la estación)
      { const { c, x } = canvas(512, 512); x.fillStyle = '#e8b41c'; x.beginPath(); x.arc(256, 256, 250, 0, 7); x.fill();
        x.fillStyle = '#141414'; x.beginPath(); x.arc(256, 256, 40, 0, 7); x.fill();
        for (let k = 0; k < 3; k++) { const a0 = -Math.PI / 2 + (k * 2 * Math.PI) / 3 - Math.PI / 6; x.beginPath(); x.moveTo(256, 256); x.arc(256, 256, 200, a0, a0 + Math.PI / 3); x.closePath(); x.fill(); }
        x.fillStyle = '#e8b41c'; x.beginPath(); x.arc(256, 256, 60, 0, 7); x.fill(); x.fillStyle = '#141414'; x.beginPath(); x.arc(256, 256, 40, 0, 7); x.fill();
        const tm = new THREE.MeshStandardMaterial({ map: new THREE.CanvasTexture(c), transparent: true, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2 });
        for (const sg of [1, -1]) { const g = new THREE.CircleGeometry(0.9, 40); g.applyMatrix4(M4(V3(sg * 2.73, 0, -42.6), qFrom(Z, V3(sg, 0, 0)))); S.add(g, tm); } }
      { const wm = lab([{ text: 'PELIGRO · RADIACIÓN', size: 70, color: '#7a1d14', weight: 800 }, { text: 'NO ACERCARSE A MENOS DE 30 m DEL REACTOR', size: 34, color: '#141414', weight: 700 }], 1024, 200);
        for (const sg of [1, -1]) { const g = new THREE.CylinderGeometry(2.73, 2.73, 0.8, 48, 1, true, sg > 0 ? -0.75 : Math.PI - 0.75, 1.5); g.rotateX(Math.PI / 2); g.translate(0, 0, -41.2); S.add(g, wm); } }
      // identificación de los módulos y de los tanques
      { const m1 = lab([{ text: 'LAB-1 · LABORATORIO', size: 60, color: '#1b2c4a', weight: 800 }, { text: 'SELENE · CARGA ÚTIL CIENTÍFICA', size: 30, color: '#1b2c4a', weight: 600 }], 1024, 180);
        const g = new THREE.CylinderGeometry(2.27, 2.27, 0.9, 48, 1, true, 2.2, 1.4); g.rotateX(Math.PI / 2); g.translate(0, 0, 44.8); S.add(g, m1); }
      for (const zc of [-11, -20]) for (let k = 0; k < 4; k++) {
        const a = (k / 4) * Math.PI * 2 + Math.PI / 4, n = V3(Math.cos(a), Math.sin(a), 0), c = n.clone().multiplyScalar(4.0).setZ(zc);
        const m = lab([{ text: `XE-${(zc === -11 ? 0 : 4) + k + 1}`, size: 90, color: '#1b2c4a', weight: 800 }, { text: 'XENÓN · 150 bar', size: 34, color: '#1b2c4a', weight: 600 }], 512, 200);
        const g = new THREE.PlaneGeometry(1.1, 0.43); g.applyMatrix4(M4(c.clone().addScaledVector(n, 1.765), qFrom(Z, n).multiply(qZ(Math.PI / 2)))); S.add(g, m);
      }
      // bandas de unión del laboratorio y del hábitat: cinta de aluminio con pernos visibles
      for (const z of [HZ0 + 0.25, HZ1 - 0.25]) for (let k = 0; k < 20; k++) { const a = (k / 20) * Math.PI * 2, n = V3(Math.cos(a), Math.sin(a), 0); S.add(hexBolt(n.clone().multiplyScalar(1.62).setZ(z), n, 0.025, 0.04), M.dark); }
    }

    // ════ OLA 2 · brazo robótico en su carro, asideros de EVA y antena de alta ganancia hacia la Tierra ════
    {
      // carro móvil sobre la celosía (cara +Y) con rieles, y el brazo de dos tramos de 7,5 m con codo, muñecas y efectores
      for (const x of [-1.2, 1.2]) S.add(tubeGeo(V3(x, 1.95, T0 + 2), V3(x, 1.95, TT - 1), 0.05, 8), M.alu);     // rieles
      const cart = V3(0, 2.25, 9.5);
      S.add(rbox(3.0, 0.5, 2.6, cart, undefined, 0.08), M.mli);
      S.add(rbox(2.6, 0.08, 2.2, cart.clone().add(V3(0, 0.29, 0)), undefined, 0.02), M.rad);
      for (const x of [-1.2, 1.2]) for (const z of [-0.9, 0.9]) S.add(new THREE.CylinderGeometry(0.12, 0.12, 0.2, 16).rotateZ(Math.PI / 2).translate(cart.x + x, 2.0, cart.z + z), M.dark);
      const sh = cart.clone().add(V3(0, 0.6, 0.6)), el = V3(4.6, 6.6, 14.0), wr = V3(6.2, 4.2, 20.6), ee = V3(6.6, 3.4, 21.4);
      S.add(cylZ(0.42, 0.42, 0, 0.8, 24).applyMatrix4(M4(cart.clone().add(V3(0, 0.25, 0.6)), qFrom(Z, V3(0, 1, 0)))), M.alu);   // hombro
      S.add(tubeGeo(sh, el, 0.18, 20), M.mmod); S.add(tubeGeo(el, wr, 0.18, 20), M.mmod);
      for (const p of [sh, el, wr]) { S.add(new THREE.SphereGeometry(0.34, 20, 14).translate(p.x, p.y, p.z), M.alu); S.add(new THREE.TorusGeometry(0.3, 0.05, 6, 24).translate(p.x, p.y, p.z), M.dark); }
      S.add(tubeGeo(wr, ee, 0.24, 16), M.dark);
      S.add(cylZ(0.3, 0.3, 0, 0.5, 20).applyMatrix4(M4(ee, qFrom(Z, ee.clone().sub(wr).normalize()))), M.alu);           // efector
      floodlight(S, el.clone().add(V3(0, 0.45, 0)), wr.clone().sub(el).normalize(), V3(0, 1, 0), 0.8, 6, 0.25);
      camHead(S, el.clone().add(V3(0.3, 0.3, 0.3)), V3(0, 1, 0), wr);
      // asideros de EVA sobre el hábitat (siguen las bandas meridianas, a 15 cm) y sobre el nodo científico
      { const foot = (p: V) => { const rr = Math.hypot(p.x, p.y); return V3(p.x * (HR - 0.02) / rr, p.y * (HR - 0.02) / rr, p.z); };
        for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2 + Math.PI / 18, n = V3(Math.cos(a), Math.sin(a), 0);
          handrail(S, n.clone().multiplyScalar(HR + 0.15).setZ(HZ0 + 3.0), n.clone().multiplyScalar(HR + 0.15).setZ(HZ1 - 3.0), foot, 0.9, 0.022); } }
      { const foot = onCylinder(V3(0, 0, 23), V3(0, 0, 1), 2.3);
        for (const a of [Math.PI / 4, (3 * Math.PI) / 4, (5 * Math.PI) / 4, (7 * Math.PI) / 4]) { const n = V3(Math.cos(a), Math.sin(a), 0);
          handrail(S, n.clone().multiplyScalar(2.45).setZ(20.3), n.clone().multiplyScalar(2.45).setZ(25.9), foot, 0.8, 0.022); } }
      // antena de alta ganancia (3 m) en un mástil sobre el laboratorio: el cardán la apunta a la Tierra (grupo aparte)
      S.add(tubeGeo(V3(2.2, 0, 46.0), V3(6.0, 0, 46.0), 0.1, 12), M.alu);
      S.add(cylZ(0.3, 0.3, -0.25, 0.25, 20).applyMatrix4(M4(V3(6.0, 0, 46.0), qFrom(Z, V3(1, 0, 0)))), M.dark);
      hga = new THREE.Group(); hga.position.set(6.35, 0, 46.0); group.add(hga);            // azimut (alrededor de X)
      hgaDish = new THREE.Group(); hga.add(hgaDish);                                      // elevación
      const H = new Parts();
      const dishMap = dishTexture(); dishMap.flipY = false;
      const dishMat = new THREE.MeshStandardMaterial({ map: dishMap, roughness: 0.55, metalness: 0.1, side: THREE.DoubleSide });
      H.add(latheZ([[0, 0.9], [0.5, 0.94], [1.0, 1.06], [1.5, 1.26]], 48), dishMat);
      H.add(new THREE.TorusGeometry(1.5, 0.03, 6, 64).translate(0, 0, 1.26), M.dark);
      H.add(cylZ(0.14, 0.14, 0, 0.9, 16), M.alu);
      for (let k = 0; k < 3; k++) { const a = (k / 3) * Math.PI * 2; H.add(tubeGeo(V3(Math.cos(a) * 1.3, Math.sin(a) * 1.3, 1.2), V3(0, 0, 2.1), 0.02, 6), M.alu); }
      H.add(cylZ(0.07, 0.1, 2.05, 2.25, 16), M.dark);
      H.build(hgaDish, false);
    }

    // ════ OLA 3 · instrumentos: alimentador y electrónica del radar, rastreadores del telescopio, plataforma expuesta ════
    {
      // radar: caja de electrónica detrás del vértice del reflector, guía de ondas por el mástil y bocina del alimentador
      S.add(rbox(1.4, 1.1, 0.7, V3(-27, 0, 18.2), undefined, 0.08), M.mliGold);
      S.add(tubeGeo(V3(-27, 0.25, 18.5), V3(-26.1, 0.25, 22.6), 0.07, 8), M.gold);
      S.add(latheZ([[0.12, 0], [0.18, 0.3], [0.45, 0.9]], 24).applyMatrix4(M4(V3(-27, 0, 17.6 - 6.4 + 0.65), qFrom(Z, V3(0, 0, 1)))), M.alu);
      // telescopio: dos rastreadores estelares con parasol, radiador del detector y bisagra de la puerta
      for (const sg of [1, -1]) { const p = V3(sg * 1.35, 6.2, 23 + 0.9);
        S.add(rbox(0.32, 0.36, 0.32, p, undefined, 0.04), M.dark);
        S.add(cylZ(0.11, 0.16, 0, 0.35, 16).applyMatrix4(M4(p.clone().add(V3(sg * 0.2, 0.2, 0.18)), qFrom(Z, V3(sg * 0.5, 0.8, 0.5).normalize()))), M.dark); }
      S.add(boxGeo(2.0, 1.6, 0.05, V3(0, 4.0, 23 - 1.45)), M.rad);
      // plataforma expuesta del laboratorio (experimentos de materiales y biología en vacío): bastidor, seis cajas, cámara
      { const o = V3(0, -2.9, 44.6), qB = qFrom(V3(0, 1, 0), V3(0, -1, 0));
        S.add(boxGeo(2.6, 0.12, 4.2, o), M.truss);
        for (const [dx, dz, w, h, d, m] of [[-0.7, -1.4, 0.9, 0.7, 1.0, M.mliGold], [0.6, -1.4, 0.9, 0.5, 1.0, M.mli], [-0.7, 0, 0.9, 0.9, 1.0, M.dark], [0.6, 0, 0.9, 0.6, 1.0, M.mliGold], [-0.7, 1.4, 0.9, 0.5, 1.0, M.mli], [0.6, 1.4, 0.9, 0.8, 1.0, M.mliGold]] as [number, number, number, number, number, THREE.Material][]) {
          S.add(rbox(w, h, d, o.clone().add(V3(dx, -(h / 2 + 0.06), dz)), qB, 0.05), m);
        }
        grapple(S, o.clone().add(V3(0, -0.1, 2.0)), V3(0, -1, 0));
        for (const dz of [-1.8, 1.8]) S.add(tubeGeo(o.clone().add(V3(0, 0.05, dz)), V3(0, -2.2, o.z + dz), 0.06, 8), M.truss); }
    }

    // ════ OLA 4 · propulsión: unidades de potencia, líneas de xenón, cardanes de los propulsores y bandejas ════
    {
      // tres unidades de procesamiento de potencia (PPU) con su radiador, a la sombra del escudo, junto a la placa
      for (let k = 0; k < 3; k++) {
        const a = (k / 3) * Math.PI * 2 + Math.PI / 3, n = V3(Math.cos(a), Math.sin(a), 0), c = n.clone().multiplyScalar(1.05).setZ(-93.3);
        const qP = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(V3(-n.y, n.x, 0), n, Z));
        S.add(rbox(0.9, 0.7, 1.4, c, qP, 0.05), M.mliGold);
        S.add(boxGeo(1.0, 0.04, 1.3, c.clone().addScaledVector(n, 0.38), qP), M.rad);                  // radiador de la PPU
      }
      // línea de xenón desde los tanques por el botalón hasta la placa (con soportes cada 4 m) y cables de potencia
      const line = (r0: number, a: number, rad: number, m: THREE.Material) => { const n = V3(Math.cos(a), Math.sin(a), 0);
        S.add(tubeGeo(n.clone().multiplyScalar(r0).setZ(-22), n.clone().multiplyScalar(r0).setZ(-101.5), rad, 8), m);
        for (let z = -44; z > -100; z -= 4) S.add(tubeGeo(n.clone().multiplyScalar(r0).setZ(z), n.clone().multiplyScalar(0.95).setZ(z), 0.02, 4), M.alu); };
      line(0.55, Math.PI / 2 + 0.4, 0.035, M.gold); line(0.55, Math.PI / 2 - 0.4, 0.05, M.black);
      // cardanes de dos ejes de los propulsores (anillo y horquilla)
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2 + Math.PI / 6, c = V3(Math.cos(a) * 1.55, Math.sin(a) * 1.55, -102.0);
        S.add(new THREE.TorusGeometry(0.5, 0.04, 6, 32).translate(c.x, c.y, -102.2), M.alu);
        for (const sg of [1, -1]) S.add(tubeGeo(c.clone().add(V3(sg * 0.5, 0, -0.2)), c.clone().add(V3(sg * 0.55, 0, 0.3)), 0.04, 6), M.truss);
      }
      // escudo: soportes al botalón y contrapeso de la placa
      for (const p of tri) S.add(tubeGeo(p.clone().setZ(-95), p.clone().multiplyScalar(1.9).setZ(-95.0), 0.06, 6), M.truss);
      for (const p of tri) S.add(tubeGeo(p.clone().multiplyScalar(0.6).setZ(-96.8), p.clone().multiplyScalar(1.6).setZ(-101.6), 0.06, 6), M.truss);
    }
    // penachos de xenón ionizado: azul violáceo tenue, se encienden en los arcos de mantenimiento de órbita
    {
      plumeMat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
        uniforms: { uK: { value: 0 } },
        vertexShader: 'varying vec2 vUv; varying float vF; void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vec3 n = normalize(normalMatrix * normal); vF = abs(dot(n, normalize(-mv.xyz))); gl_Position = projectionMatrix * mv; }',
        fragmentShader: 'uniform float uK; varying vec2 vUv; varying float vF; void main(){ float t = clamp(vUv.y, 0.0, 1.0); float a = uK * exp(-(1.0 - t) * 3.2) * smoothstep(0.0, 0.04, 1.0 - t) * pow(vF, 1.3) * 0.55; vec3 c = mix(vec3(0.35, 0.45, 1.0), vec3(0.75, 0.8, 1.0), pow(t, 6.0)); gl_FragColor = vec4(c * a, a); }',
      });
      const cones: THREE.BufferGeometry[] = [];
      for (const c of thr) { const g = new THREE.CylinderGeometry(0.32, 2.6, 14, 24, 1, true); g.applyMatrix4(M4(V3(c.x, c.y, -103.0 - 7), qFrom(V3(0, 1, 0), V3(0, 0, 1)))); cones.push(g); }
      const pm = new THREE.Mesh(mergeGeometries(cones, false)!, plumeMat); pm.renderOrder = 3; group.add(pm);
    }
  }


  S.build(group);

  // ── 7 · anillo habitable giratorio (módulos poligonales, nodos, rayos con ascensor) ──
  const ringLampsOf = new Map<THREE.Object3D, V[]>();   // lentes de los focos de trabajo de cada anillo (sus lámparas)
  /** Vidriado de cultivo sobre un cilindro de eje (c, dn) y radio 3,2: centrado en n0, ±half rad, de s0 a s1; uRep teselas a lo largo. */
  const glazing = (P: Parts, c: V, dn: V, n0: V, half: number, s0: number, s1: number, uRep: number) => {
    const rr = 3.215, seg = 8, pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
    const t0 = dn.clone().cross(n0).normalize();
    for (let j = 0; j <= seg; j++) {
      const ph = -half + (2 * half * j) / seg, nn = n0.clone().multiplyScalar(Math.cos(ph)).addScaledVector(t0, Math.sin(ph));
      for (const [sAl, uu] of [[s0, 0], [s1, uRep]]) { const p = c.clone().addScaledVector(dn, sAl).addScaledVector(nn, rr); pos.push(p.x, p.y, p.z); nor.push(nn.x, nn.y, nn.z); uv.push(uu, j / seg); }
    }
    for (let j = 0; j < seg; j++) { const k = j * 2; idx.push(k, k + 3, k + 1, k, k + 2, k + 3); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
    P.add(g, ghMat);
    for (const sg of [-1, 1]) { const nn = n0.clone().multiplyScalar(Math.cos(half + 0.03)).addScaledVector(t0, sg * Math.sin(half + 0.03));   // marcos laterales
      P.add(tubeGeo(c.clone().addScaledVector(dn, s0 - 0.1).addScaledVector(nn, 3.25), c.clone().addScaledVector(dn, s1 + 0.1).addScaledVector(nn, 3.25), 0.05, 8), frameMat); }
  };
  const strapMat = new THREE.MeshStandardMaterial({ color: 0x9a907a, roughness: 0.85, metalness: 0 });   // cinchas de kevlar
  const buildRing = (zRing: number) => {
  const ring = new THREE.Group(); ring.position.z = zRing; group.add(ring);
  const R = new Parts(FINE);
  const ringFloodLamps: V[] = [], poolGeosR: THREE.BufferGeometry[] = [], poolGeosC: THREE.BufferGeometry[] = [];
  ringLampsOf.set(ring, ringFloodLamps);
  const N = CF.ringN;
  const vtx = (i: number) => V3(Math.cos((i / N) * Math.PI * 2) * RING_R, Math.sin((i / N) * Math.PI * 2) * RING_R, 0);
  for (let i = 0; i < N; i++) {
    const a = vtx(i), b = vtx(i + 1), d = b.clone().sub(a), L = d.length();
    const q = qFrom(Z, d);
    // cada módulo con su función (no doce copias del mismo): hábitat con radiador, invernadero vidriado, módulo térmico
    // con una aleta radiadora desplegada en el plano del anillo, laboratorio expandible de tela beta con cinchas y
    // módulo de amarre con su cápsula de retorno acoplada
    const kind = RING_KINDS[i % RING_KINDS.length];
    // módulo: cilindro con extremos redondeados
    const mod = latheZ(dense([[0, -L / 2 + 2.6], [2.2, -L / 2 + 2.7], [3.1, -L / 2 + 3.4], [3.2, -L / 2 + 4.2], [3.2, L / 2 - 4.2], [3.1, L / 2 - 3.4], [2.2, L / 2 - 2.7], [0, L / 2 - 2.6]], 0.6), 40);
    mod.applyMatrix4(M4(a.clone().addScaledVector(d, 0.5), q));
    { // oclusión: domos contra los nodos, pie del rayo (si llega a este módulo) y la cara que mira al cubo (ve el anillo, no el cielo)
      const mid = a.clone().addScaledVector(d, 0.5), dn = d.clone().normalize(), inn = mid.clone().setZ(0).normalize().negate(), half = L / 2;
      const am = Math.atan2(mid.y, mid.x), sp = Array.from({ length: CF.spokes }, (_, k) => (k / CF.spokes) * Math.PI * 2 + Math.PI / N)
        .find(s => Math.abs(Math.atan2(Math.sin(s - am), Math.cos(s - am))) < 0.05);
      const foot = sp !== undefined ? V3(Math.cos(sp), Math.sin(sp), 0).multiplyScalar(RING_R - 3.3) : null, t = new THREE.Vector3();
      R.ao = (x, y, z) => {
        t.set(x, y, z).sub(mid); const s = Math.abs(t.dot(dn)), ii = t.dot(inn) / 3.2;
        let k = (1 - 0.5 * sstep(half - 5.6, half - 2.7, s)) * (1 - 0.12 * Math.max(0, ii));
        if (foot) k *= 1 - 0.45 * sstep(3.4, 1.35, t.set(x, y, z).distanceTo(foot));
        return k;
      };
    }
    ageOn(R); R.add(mod, kind === 'lab' ? labSkin : kind === 'rad' ? ringMli : mmodRing); ageOff(R); R.ao = null;
    { const modMesh = new THREE.Mesh(mod), dn = d.clone().normalize(), mid = a.clone().addScaledVector(d, 0.5), nB = V3(0, 0, -1), nT = V3(0, 0, 1);
      // número de sección grande en las dos caras (en los módulos con el rótulo UMBRAL, sólo en la de Ceniza), con la
      // cabeza hacia afuera del anillo: se lee derecho en los módulos de arriba de una toma de frente
      stencilOn(R, modMesh, 'sec' + (i % 12), mid.clone().addScaledVector(nB, 3.2), nB, dn.clone().cross(nB), 1.6, secAtlas, secMat);
      if (!CF.labels.includes(i)) stencilOn(R, modMesh, 'sec' + (i % 12), mid.clone().addScaledVector(nT, 3.2), nT, dn.clone().cross(nT), 1.6, secAtlas, secMat);
      if (i % 3 === 0) stencilOn(R, modMesh, 'flag', mid.clone().addScaledVector(dn, -3.9).addScaledVector(nT, 3.2), nT, nT.clone().cross(dn), 0.55);
      // franjas de los extremos (debajo de la tira de camarotes y de los marcos de las ventanas)
      for (const sg of [-1, 1]) {
        bandAt(R, mid, dn, 3.208, sg > 0 ? 6.86 : -7.4, sg > 0 ? 7.4 : -6.86, bandDark);
        bandAt(R, mid, dn, 3.208, sg > 0 ? 6.2 : -6.78, sg > 0 ? 6.78 : -6.2, KIND_COL[kind]);
      }
      // parche del país socio que aportó el módulo, junto a su número (entre las ventanas de la cara hacia Ceniza)
      stencilOn(R, modMesh, 'pais_' + SOCIOS[i % SOCIOS.length], mid.clone().addScaledVector(dn, 3.9).addScaledVector(nB, 3.2), nB, nB.clone().cross(dn), 0.5); }
    // ventanas de los camarotes a lo largo de los dos costados del módulo (caras ±Z del anillo: hacia el puerto y hacia
    // Ceniza): cuatro por lado, de 50 cm, algunas con la tapa cerrada; el rótulo UMBRAL deja libre el centro de dos módulos
    { const dn = d.clone().normalize(), mid = a.clone().addScaledVector(d, 0.5);
      for (const sz of [1, -1]) for (const s of [-5.8, -2.0, 2.0, 5.8]) {
        if (sz > 0 && CF.labels.includes(i) && Math.abs(s) < 4.8) continue;
        const nO = V3(0, 0, sz);
        windowAt(R, mid.clone().addScaledVector(dn, s).addScaledVector(nO, 3.2), nO, dn, 0.5, 0.5, 0.25, pickLight(0.6, 0.12), pickCover(0.25, 0.2));
      } }
    // hilera continua de camarotes a cada costado, entre las ventanas grandes y la cara hacia el cubo (el techo de los
    // cuartos: la gravedad del anillo apunta hacia afuera)
    { const dn = d.clone().normalize(), mid = a.clone().addScaledVector(d, 0.5), inn = mid.clone().setZ(0).normalize().negate();
      // (el invernadero tiene, en vez de camarotes, otra franja de vidriado de cultivo a cada costado: se lee de frente)
      for (const sz of [1, -1]) { const n0 = Z.clone().multiplyScalar(sz * Math.cos(0.55)).addScaledVector(inn, Math.sin(0.55));
        if (kind === 'agri') glazing(R, mid, dn, n0, 0.26, -6.8, 6.8, 4); else windowBand(R, mid, dn, n0, inn, 3.2, -7.0, 7.0, 22); } }
    for (const z of [-L / 2 + 4.2, L / 2 - 4.2]) { const t = new THREE.TorusGeometry(3.23, 0.07, 8, 48); t.applyMatrix4(M4(a.clone().addScaledVector(d, 0.5 + z / L), q)); R.add(t, M.alu); }
    // panel radiador apoyado en la cara exterior del módulo (lejos del eje), en el plano largo × eje del anillo
    // (separado 22 cm del casco sobre cuatro ménsulas: pegado al blindaje se sombreaba a sí mismo y se leía como un
    // parche negro; separado arroja su sombra de contacto sobre el módulo y se lee como equipo)
    if (kind === 'hab' || kind === 'lab') { const out = a.clone().add(b).multiplyScalar(0.5).normalize(), dn = d.clone().normalize(), pc = a.clone().addScaledVector(d, 0.5).addScaledVector(out, 3.45);
      poolGeosC.push(cylPatch(a.clone().addScaledVector(d, 0.5), dn, out, 3.22, -(L - 9) / 2, (L - 9) / 2, 0.36, 0.42));   // sombra de contacto
      const g = new THREE.BoxGeometry(L - 10, 1.5, 0.06); g.applyMatrix4(M4(pc, new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(dn, Z, out)))); R.add(g, M.radDark);
      for (const s of [-(L - 12) / 2, (L - 12) / 2]) for (const sz of [-0.5, 0.5]) {
        const p = pc.clone().addScaledVector(dn, s).addScaledVector(Z, sz);
        R.add(tubeGeo(p.clone().addScaledVector(out, -0.03), p.clone().addScaledVector(out, -0.27), 0.04, 6), M.dark);
      }
      // colector del radiador: un caño a lo largo del borde, que entra al casco en un extremo
      { const e0 = pc.clone().addScaledVector(dn, -(L - 10) / 2).addScaledVector(Z, 0.8), e1 = pc.clone().addScaledVector(dn, (L - 10) / 2).addScaledVector(Z, 0.8);
        R.add(tubeGeo(e0, e1, 0.045, 8), M.alu); R.add(tubeGeo(e1, e1.clone().addScaledVector(dn, 0.6).addScaledVector(out, -0.3), 0.045, 8), M.alu); } }
    { const out = a.clone().add(b).multiplyScalar(0.5).normalize(), dn = d.clone().normalize(), mid = a.clone().addScaledVector(d, 0.5);
      const qM = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(dn, out, Z));   // x a lo largo, y afuera, z eje del anillo
      if (kind === 'agri') {
        // vidriado continuo en la cara exterior (±0,4 rad), con dos rieles y nueve arcos estructurales por encima
        const half = 0.4, s0 = -6.6, s1 = 6.6, t0 = dn.clone().cross(out).normalize();
        glazing(R, mid, dn, out, half, s0, s1, 4);
        for (let k = 0; k <= 8; k++) { const sA = s0 + ((s1 - s0) * k) / 8, pts: V[] = [];
          for (let j = 0; j <= 6; j++) { const ph = -half - 0.03 + ((2 * half + 0.06) * j) / 6; pts.push(mid.clone().addScaledVector(dn, sA).addScaledVector(out.clone().multiplyScalar(Math.cos(ph)).addScaledVector(t0, Math.sin(ph)), 3.27)); }
          for (let j = 0; j < 6; j++) R.add(tubeGeo(pts[j], pts[j + 1], 0.035, 6), M.truss); }
        ringFloodLamps.push(mid.clone().addScaledVector(out, 3.32).addScaledVector(dn, s1 + 0.4));
      } else if (kind === 'rad') {
        // aleta radiadora desplegada en el plano del anillo (de 11 × 6 m), sobre una bisagra con dos brazos y su bucle
        // de mangueras flexibles; marco de largueros, colector en la raíz y nueve tubos de calor transversales
        const r0 = 3.55, h = 6.0, l = 11.0, cP = mid.clone().addScaledVector(out, r0 + h / 2);
        R.add(new THREE.BoxGeometry(l, h, 0.05).applyMatrix4(M4(cP, qM)), M.rad);
        for (const sy of [-1, 1]) R.add(boxGeo(l + 0.1, 0.09, 0.09, cP.clone().addScaledVector(out, sy * h / 2), qM), M.truss);
        for (const sx of [-1, 1]) R.add(boxGeo(0.09, h, 0.09, cP.clone().addScaledVector(dn, sx * l / 2), qM), M.truss);
        R.add(tubeGeo(mid.clone().addScaledVector(dn, -l / 2).addScaledVector(out, r0 + 0.08), mid.clone().addScaledVector(dn, l / 2).addScaledVector(out, r0 + 0.08), 0.1, 10), M.alu);   // colector
        for (let k = 1; k < 10; k++) { const sx = -l / 2 + (l * k) / 10;
          for (const sz of [-0.035, 0.035]) R.add(tubeGeo(mid.clone().addScaledVector(dn, sx).addScaledVector(out, r0 + 0.1).addScaledVector(Z, sz), mid.clone().addScaledVector(dn, sx).addScaledVector(out, r0 + h - 0.1).addScaledVector(Z, sz), 0.022, 5), M.alu); }
        for (const sx of [-3.6, 3.6]) {   // bisagras y brazos de despliegue
          R.add(rbox(0.5, 0.45, 0.5, mid.clone().addScaledVector(dn, sx).addScaledVector(out, 3.35), qM, 0.06), M.dark);
          R.add(new THREE.CylinderGeometry(0.11, 0.11, 0.7, 14).applyMatrix4(M4(mid.clone().addScaledVector(dn, sx).addScaledVector(out, r0), qFrom(V3(0, 1, 0), Z))), M.alu);
          for (const sz of [-1, 1]) R.add(tubeGeo(mid.clone().addScaledVector(dn, sx).addScaledVector(out, 3.05).addScaledVector(Z, sz * 1.3), mid.clone().addScaledVector(dn, sx * 0.8).addScaledVector(out, r0 + 2.2), 0.06, 8), M.truss);
          contactFlat(poolGeosC, mid.clone().addScaledVector(dn, sx).addScaledVector(out, 3.2), out, dn, 1.4, 1.6, 0.5);
        }
        for (const sz of [-0.12, 0.12]) { const p0 = mid.clone().addScaledVector(dn, 1.2).addScaledVector(out, 3.2).addScaledVector(Z, sz), p1 = mid.clone().addScaledVector(dn, 1.6).addScaledVector(out, 3.85).addScaledVector(Z, sz * 3), p2 = mid.clone().addScaledVector(dn, 1.0).addScaledVector(out, r0 + 0.1).addScaledVector(Z, sz);
          R.add(tubeGeo(p0, p1, 0.05, 8), M.black); R.add(tubeGeo(p1, p2, 0.05, 8), M.black); }
      } else if (kind === 'lab') {
        // laboratorio expandible: cinchas de kevlar a lo largo y alrededor sobre la tela beta
        for (let k = 0; k < 10; k++) { const ang = (k / 10) * Math.PI * 2, nn = out.clone().multiplyScalar(Math.cos(ang)).addScaledVector(Z, Math.sin(ang));
          if (Math.abs(Math.sin(ang)) > 0.93) continue;   // las caras ±Z tienen las ventanas
          R.add(tubeGeo(mid.clone().addScaledVector(dn, -7.2).addScaledVector(nn, 3.24), mid.clone().addScaledVector(dn, 7.2).addScaledVector(nn, 3.24), 0.07, 5), strapMat); }
        for (const sA of [-6.2, -3.9, 0, 3.9, 6.2]) R.add(new THREE.TorusGeometry(3.25, 0.08, 6, 48).applyMatrix4(M4(mid.clone().addScaledVector(dn, sA), qFrom(Z, dn))), strapMat);
      } else if (kind === 'dock') {
        // puerto de amarre radial con la cápsula de retorno de la tripulación acoplada (punta hacia la estación)
        const qO = qFrom(Z, out), base = mid.clone().addScaledVector(out, 3.0);
        R.add(cylZ(1.08, 1.08, 0, 1.3, 40).applyMatrix4(M4(base, qO)), mmodNeck);
        R.add(new THREE.TorusGeometry(1.1, 0.06, 8, 48).translate(0, 0, 1.3).applyMatrix4(M4(base, qO)), M.alu);
        R.add(new THREE.TorusGeometry(1.1, 0.05, 8, 48).translate(0, 0, 0.55).applyMatrix4(M4(base, qO)), M.yellow);
        for (let k = 0; k < 12; k++) { const ang = (k / 12) * Math.PI * 2; R.add(rbox(0.08, 0.1, 0.12, V3(Math.cos(ang) * 1.12, Math.sin(ang) * 1.12, 1.22).applyMatrix4(M4(base, qO)), qO.clone().multiply(qZ(ang)), 0.018), M.dark); }
        const cb = base.clone().addScaledVector(out, 1.4);
        R.add(latheZ([[0, 0], [0.72, 0.02], [0.78, 0.25], [1.75, 2.2], [1.85, 2.45], [1.7, 2.55], [0, 2.6]], 40).applyMatrix4(M4(cb, qO)), M.hull);   // cápsula
        R.add(cylZ(1.6, 1.6, 2.6, 4.3, 40).applyMatrix4(M4(cb, qO)), M.mli);                                          // módulo de servicio
        R.add(new THREE.TorusGeometry(1.61, 0.04, 6, 48).translate(0, 0, 3.45).applyMatrix4(M4(cb, qO)), M.alu);
        R.add(latheZ([[0.3, 4.3], [0.45, 4.4], [0.8, 5.1], [0.84, 5.15]], 24).applyMatrix4(M4(cb, qO)), M.dark);   // tobera
        for (const sg of [-1, 1]) {   // alas solares de la cápsula, a lo largo del módulo
          R.add(boxGeo(0.06, 1.0, 3.4, cb.clone().addScaledVector(out, 3.6).addScaledVector(dn, sg * 3.55), new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(Z, out, dn))), M.solar);
          R.add(tubeGeo(cb.clone().addScaledVector(out, 3.6).addScaledVector(dn, sg * 1.6), cb.clone().addScaledVector(out, 3.6).addScaledVector(dn, sg * 1.85), 0.06, 8), M.alu);
        }
        for (let k = 0; k < 3; k++) { const ang = (k / 3) * Math.PI * 2 + 0.4;   // ventanillas de la cápsula
          const nn = V3(Math.cos(ang), Math.sin(ang), 0).applyQuaternion(qO), slope = 1.75 - 0.72;
          const nrm = nn.clone().multiplyScalar(2.2).addScaledVector(out, -slope).normalize();
          windowAt(R, cb.clone().addScaledVector(out, 1.25).addScaledVector(nn, 1.27), nrm, out, 0.28, 0.24, 0.09, 1, 0); }
        contactFlat(poolGeosC, base, out, dn, 3.0, 3.0, 0.5);
        ringFloodLamps.push(base.clone().addScaledVector(out, 0.55).addScaledVector(dn, 1.18));
      }
    }
    // nodo en cada vértice: cilindro corto con fondos abombados, tangente al anillo (los módulos entran a ±15°), con
    // collares de atraque atornillados donde llega cada módulo y una escotilla de servicio hacia afuera
    { const out = a.clone().normalize(), tN = Z.clone().cross(out);
      const node = latheZ([[0, -3.1], [1.6, -3.05], [2.7, -2.6], [3.25, -1.7], [3.35, -0.9], [3.35, 0.9], [3.25, 1.7], [2.7, 2.6], [1.6, 3.05], [0, 3.1]], 48);
      node.applyMatrix4(M4(a, qFrom(Z, tN))); R.add(node, i % 2 ? M.beta : M.mmod);
      for (const z of [-0.9, 0.9]) { const t = new THREE.TorusGeometry(3.37, 0.05, 6, 64); t.applyMatrix4(M4(a.clone().addScaledVector(tN, z), qFrom(Z, tN))); R.add(t, frameMat); }
      const pc = a.clone().addScaledVector(out, 3.2);
      R.add(cylZ(1.05, 1.0, 0, 0.42, 40).applyMatrix4(M4(pc, qFrom(Z, out))), M.alu);
      R.add(cylZ(0.92, 0.92, 0.42, 0.47, 40).applyMatrix4(M4(pc, qFrom(Z, out))), coverMat);
      for (let k = 0; k < 16; k++) { const ang = (k / 16) * Math.PI * 2; const off = tN.clone().multiplyScalar(Math.cos(ang) * 0.99).addScaledVector(Z, Math.sin(ang) * 0.99);
        R.add(hexBolt(pc.clone().add(off).addScaledVector(out, 0.44), out, 0.028, 0.05), M.dark); }
      { const foot = onCylinder(a, tN, 3.35), h = Math.sqrt(3.48 * 3.48 - 1.25 * 1.25);   // a 13 cm del casco
        for (const sg of [1, -1]) { const base = a.clone().addScaledVector(out, h).addScaledVector(Z, sg * 1.25); handrail(R, base.clone().addScaledVector(tN, -0.7), base.clone().addScaledVector(tN, 0.7), foot, 0.7); } }
      // focos de trabajo en los hombros del nodo (caras ±Z): cada uno barre en ángulo rasante el módulo vecino, sus
      // ventanas y su rótulo; en el lado de sombra dejan un abanico de luz cálida sobre el casco
      // (no todos encendidos ni iguales: unos apagados, otros con la lámpara gastada o enfocados más cerca)
      for (const sz of [1, -1]) for (const sd of [1, -1]) {
        const dm = vtx(i + sd).sub(a).normalize(), up = Z.clone().multiplyScalar(sz);
        const c = a.clone().addScaledVector(tN, sd * 1.55).addScaledVector(up, 3.57);
        const aim = dm.clone().addScaledVector(up, -0.2).normalize();
        floodlight(R, c, aim, up, 0.8);
        R.add(tubeGeo(c.clone().addScaledVector(up, -0.14), a.clone().addScaledVector(tN, sd * 1.55).addScaledVector(up, 3.2), 0.035, 8), M.alu);   // pedestal
        const u = floodRnd();
        if (u < 0.3) continue;
        ringFloodLamps.push(c.clone().addScaledVector(aim, 0.09));
        // (alcance, apertura, intensidad y lámpara distintos: unos barren el módulo entero, otros sólo su extremo)
        poolGeosR.push(cylPatch(a, dm, up, 3.22, 3.2, 7.5 + floodRnd() * 7, 0.5 + 0.35 * floodRnd(), 0.35 + 0.8 * floodRnd() ** 1.5, 10, 8, poolColor(floodRnd())));
      }
    }
    // equipamiento exterior del módulo del anillo
    { const dn = d.clone().normalize(), mid = a.clone().addScaledVector(d, 0.5), out = mid.clone().setZ(0).normalize(), inn = out.clone().negate();
      // lazo de refrigerante y cables por la cara interior (hacia el cubo)
      pipeRun(R, mid.clone().addScaledVector(dn, -7.2).addScaledVector(inn, 3.2), mid.clone().addScaledVector(dn, 7.2).addScaledVector(inn, 3.2), inn, Z, [0.045, 0.045, 0.025, 0.03], 0.12, 0.1, 1.4);
      // asideros a lo largo de las caras ±Z, hacia afuera de las ventanas, con patas cada 1,5 m
      for (const sz of [1, -1]) {
        const nH = Z.clone().multiplyScalar(sz * Math.cos(0.5)).addScaledVector(out, Math.sin(0.5));
        const h0 = mid.clone().addScaledVector(dn, -6.8), h1 = mid.clone().addScaledVector(dn, 6.8);
        R.add(tubeGeo(h0.clone().addScaledVector(nH, 3.36), h1.clone().addScaledVector(nH, 3.36), 0.022, 6), M.gold);
        for (let t = -6.8; t <= 6.81; t += 1.7) { const p = mid.clone().addScaledVector(dn, t); R.add(tubeGeo(p.clone().addScaledVector(nH, 3.36), p.clone().addScaledVector(nH, 3.18), 0.018, 6), M.gold); }
      }
      if (i % 3 === 1) grapple(R, mid.clone().addScaledVector(dn, 0.0).addScaledVector(out, 3.2).addScaledVector(Z, 1.15), out.clone().multiplyScalar(0.94).addScaledVector(Z, 0.34).normalize());
      // equipos externos en las diagonales de afuera (lejos del cubo): tanques de gases con manta, cajas de equipos
      // reemplazables y una bandeja de cables; rompen la silueta lisa del cilindro y le dan tonos (plata, oro, gris)
      for (const sz of [1, -1]) {
        const nE = out.clone().multiplyScalar(Math.cos(0.6)).addScaledVector(Z, sz * Math.sin(0.6)), tE = nE.clone().cross(dn).normalize();   // entre el radiador y los asideros
        const qE = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(tE, nE, dn));
        const at = (s: number, h: number) => mid.clone().addScaledVector(dn, s).addScaledVector(nE, 3.2 + h);
        const kind = (i * 2 + (sz > 0 ? 0 : 1)) % 4;
        if (kind === 0 || kind === 2) {
          // dos tanques de 0,42 m con zunchos, apoyados en cunas
          for (const s0 of kind === 0 ? [-3.6, 3.0] : [-1.2]) {
            const c = at(s0, 0.5), g = new THREE.CapsuleGeometry(0.42, 2.2, 6, 20); g.applyMatrix4(M4(c, qFrom(V3(0, 1, 0), dn)));
            poolGeosC.push(cylPatch(mid, dn, nE, 3.22, s0 - 1.8, s0 + 1.8, 0.24, 0.5));
            R.add(g, (i + (kind ? 1 : 0)) % 3 ? M.mli : M.mliGold);
            for (const k of [-0.75, 0.75]) {
              R.add(new THREE.TorusGeometry(0.43, 0.025, 6, 24).applyMatrix4(M4(c.clone().addScaledVector(dn, k), qFrom(Z, dn))), M.alu);
              R.add(rbox(0.7, 0.32, 0.14, at(s0 + k, 0.12), qE, 0.03), M.dark);                                       // cuna
            }
          }
        } else {
          // cajas de equipos con manta (dos o tres) sobre una placa, con su manija
          const n = kind === 1 ? 3 : 2;
          for (let k = 0; k < n; k++) {
            const s0 = (k - (n - 1) / 2) * 2.1 + (kind === 1 ? 0.4 : -0.6), hb = 0.38 + ((i + k) % 3) * 0.12;
            R.add(rbox(1.0, hb, 1.5, at(s0, hb / 2 + 0.03), qE, 0.06), (i + k) % 3 === 0 ? M.mliGold : (i + k) % 3 === 1 ? M.mli : M.dark);
            poolGeosC.push(cylPatch(mid, dn, nE, 3.22, s0 - 1.05, s0 + 1.05, 0.22, 0.45));
            R.add(tubeGeo(at(s0 - 0.3, hb + 0.1), at(s0 + 0.3, hb + 0.1), 0.02, 6), M.gold);
          }
          R.add(rbox(1.2, 0.04, n * 2.1 + 0.2, at(kind === 1 ? 0.4 : -0.6, 0.0), qE, 0.015), M.dark);
        }
        // bandeja de cables a lo largo del módulo, junto a los equipos
        { const nT = out.clone().multiplyScalar(Math.cos(0.93)).addScaledVector(Z, sz * Math.sin(0.93)), tT = nT.clone().cross(dn).normalize();
          R.add(rbox(0.22, 0.09, 13.2, mid.clone().addScaledVector(nT, 3.24), new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(tT, nT, dn)), 0.025), M.mliGold); }
      }
    }
    // collares de atraque (CBM) en los dos extremos del módulo, donde su fondo se une al nodo
    { const dn = d.clone().normalize();
      for (const [p, sgn] of [[a, 1], [b, -1]] as [V, number][]) {
        const c = p.clone().addScaledVector(dn, sgn * 2.95);
        R.add(cylZ(2.5, 2.5, -0.18, 0.18, 48, true).applyMatrix4(M4(c, qFrom(Z, dn))), frameMat);
        for (let k = 0; k < 24; k++) { const ang = (k / 24) * Math.PI * 2, rad = V3(Math.cos(ang), Math.sin(ang), 0).applyQuaternion(qFrom(Z, dn));
          R.add(hexBolt(c.clone().addScaledVector(rad, 2.5), rad, 0.032, 0.06), M.dark); }
      } }
  }
  // rayos presurizados con carcasa del ascensor y rieles
  for (let k = 0; k < CF.spokes; k++) {
    const ang = (k / CF.spokes) * Math.PI * 2 + Math.PI / N, dir = V3(Math.cos(ang), Math.sin(ang), 0);
    const p0 = dir.clone().multiplyScalar(5.6), p1 = dir.clone().multiplyScalar(RING_R - 3.4);
    { // con anillos intermedios: la oclusión de los extremos (collar del cubo y pie en el anillo) va en el vértice
      const len = p0.distanceTo(p1), g = new THREE.CylinderGeometry(1.25, 1.25, len, 40, Math.ceil(len / 0.8));
      g.applyMatrix4(M4(p0.clone().lerp(p1, 0.5), qFrom(V3(0, 1, 0), dir)));
      R.ao = (x, y) => { const rho = Math.hypot(x, y); return (1 - 0.45 * sstep(9.0, 6.0, rho)) * (1 - 0.45 * sstep(RING_R - 6.8, RING_R - 3.5, rho)); };
      R.add(g, mmodLong); R.ao = null; }
    for (let s = 0.15; s < 0.95; s += 0.14) { const p = p0.clone().lerp(p1, s); const t = new THREE.TorusGeometry(1.3, 0.06, 6, 32); t.applyMatrix4(M4(p, qFrom(Z, dir))); R.add(t, M.alu); }
    // dos tramos de cada rayo forrados en mantas MLI acolchadas (el de cada rayo, en otro lugar) y cajas de equipos
    // sobre los aros: el rayo deja de ser un tubo blanco liso de punta a punta
    for (const s0 of [0.29 + 0.14 * (k % 2), 0.71 - 0.14 * (k % 3 === 2 ? 1 : 0)]) {
      const pa = p0.clone().lerp(p1, s0 + 0.004), pb = p0.clone().lerp(p1, s0 + 0.136), g = new THREE.CylinderGeometry(1.29, 1.29, pa.distanceTo(pb), 40, 6, true);
      g.applyMatrix4(M4(pa.clone().lerp(pb, 0.5), qFrom(V3(0, 1, 0), dir))); R.add(g, ringMli);
    }
    { const side0 = V3(-dir.y, dir.x, 0);
      for (const [s0, sz] of [[0.36, 1], [0.64, -1], [0.5, 1]] as [number, number][]) {
        const n = Z.clone().multiplyScalar(sz).multiplyScalar(Math.cos(0.75)).addScaledVector(side0, Math.sin(0.75) * (k % 2 ? 1 : -1)), c = p0.clone().lerp(p1, s0);
        const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(dir, n, dir.clone().cross(n)));
        R.add(rbox(1.5, 0.32, 0.7, c.clone().addScaledVector(n, 1.25 + 0.16), q, 0.05), s0 === 0.5 ? M.mliGold : M.dark);
        R.add(rbox(1.6, 0.04, 0.8, c.clone().addScaledVector(n, 1.25), q, 0.015), M.alu);
      } }
    const side = V3(-dir.y, dir.x, 0);
    for (const sg of [1, -1]) {
      R.add(tubeGeo(p0.clone().addScaledVector(side, sg * 1.45), p1.clone().addScaledVector(side, sg * 1.45), 0.08, 8), M.truss);
      const n = Math.round(p0.distanceTo(p1) / 3);
      for (let k = 1; k < n; k++) {   // ménsula: placa en el tubo y brazo hasta el riel
        const p = p0.clone().lerp(p1, k / n);
        R.add(tubeGeo(p.clone().addScaledVector(side, sg * 1.2), p.clone().addScaledVector(side, sg * 1.45), 0.05, 6), M.truss);
        R.add(rbox(0.3, 0.04, 0.3, p.clone().addScaledVector(side, sg * 1.24), qFrom(V3(0, 1, 0), side), 0.015), M.dark);
      }
    }
    // líneas de refrigerante y potencia por las dos caras del rayo (del cubo al anillo), por encima de los aros: el rayo
    // deja de ser un tubo liso y se lee el recorrido de los servicios
    for (const sz of [1, -1]) {
      const n = Z.clone().multiplyScalar(sz);
      pipeRun(R, p0.clone().addScaledVector(dir, 2.2).addScaledVector(n, 1.25), p1.clone().addScaledVector(dir, -0.8).addScaledVector(n, 1.25), n, side, sz > 0 ? [0.06, 0.04, 0.04, 0.028] : [0.05, 0.05, 0.03], 0.15, 0.17, 1.6);
    }
    // bandas pizarra en los dos extremos del rayo (paradas del ascensor)
    bandAt(R, V3(0, 0, 0), dir, 1.262, 6.6, 7.4, bandDark); bandAt(R, V3(0, 0, 0), dir, 1.262, RING_R - 4.6, RING_R - 3.8, bandDark);
    // collar en el cubo giratorio
    R.add(cylZ(6.0, 6.0, -1.3, 1.3, 96, true), frameMat);
    for (const z of [-1.0, 1.0]) R.add(new THREE.TorusGeometry(6.03, 0.06, 6, 96).translate(0, 0, z), M.dark);
  }
  R.build(ring);
  if (poolGeosR.length) { const pm = new THREE.Mesh(mergeGeometries(poolGeosR, false)!, poolMat); pm.renderOrder = 2; ring.add(pm); }
  if (poolGeosC.length) { const cm = new THREE.Mesh(mergeGeometries(poolGeosC, false)!, contactMat); cm.renderOrder = 1; ring.add(cm); }
  // rótulo en el anillo (en dos módulos opuestos)
  {
    const name = decalTexture([{ text: CF.name, size: 170, color: '#1b2c4a', weight: 800 }], 2048, 256);
    const nm = new THREE.MeshStandardMaterial({ map: name, transparent: true, roughness: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    for (const i of CF.labels) {
      const a = vtx(i), b = vtx(i + 1), d = b.clone().sub(a);
      const g = new THREE.PlaneGeometry(9, 1.6);
      // sobre la cara +Z del módulo (la que mira al puerto), a lo largo del módulo
      const mid = a.clone().addScaledVector(d, 0.5);
      g.applyMatrix4(M4(mid.clone().add(V3(0, 0, 3.22)), new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(d.clone().normalize(), V3(0, 0, 1).cross(d.clone().normalize()), Z))));
      const m = new THREE.Mesh(g, nm); ring.add(m);
    }
  }
  return ring;
  };
  const rings = CF.sci ? [] : [buildRing(RING_Z), ...(CF.ring2Z !== null ? [buildRing(CF.ring2Z)] : [])];

  // ── 8 · celosía exterior giratoria (alfa) con cuatro alas solares (beta) ──
  const alpha = new THREE.Group(); group.add(alpha);
  const A = new Parts(FINE);
  if (!CF.sci) {
  trussLine(A0, A1, 1.6, A);
  // brida de la celosía exterior sobre la base del cojinete: recibe las cuatro esquinas (radio 2,26), que antes
  // sobresalían de la base (radio 1,3) y terminaban en el aire
  A.add(cylZ(2.45, 2.45, A1 - 0.12, A1 + 0.02, 48), M.dark);
  for (let k = 0; k < 24; k++) { const a = (k / 24) * Math.PI * 2, nO = V3(Math.cos(a), Math.sin(a), 0); A.add(hexBolt(nO.clone().multiplyScalar(2.32).setZ(A1 - 0.12), V3(0, 0, -1), 0.025, 0.035), M.alu); }
  for (const [cx, cy] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) A.add(rbox(0.3, 0.3, 0.2, V3(cx * 1.6, cy * 1.6, A1 - 0.2)), M.dark);
  A.add(cylZ(1.0, 1.0, A0 - 2, A0, 24), M.mmod);
  // la antena se describe en las medidas de Umbral (extremo en −46) y se lleva al extremo de esta celosía
  const TD = new THREE.Matrix4().makeTranslation(0, 0, A0 + 46);
  // antena de alta ganancia en el extremo
  // antena de alta ganancia: plato parabólico (1,6 m) con su vértice en la punta del mástil, mirando hacia afuera (antes
  // el casquete quedaba casi 2 m más allá del mástil y con la cara hacia la estación), alimentador sobre tres patas
  { const dishMap = dishTexture(); dishMap.flipY = false;   // el perfil va del borde (v 0) al vértice (v 1)
    const dishMat = new THREE.MeshStandardMaterial({ map: dishMap, roughness: 0.55, metalness: 0.1, side: THREE.DoubleSide });
    A.add(latheZ([[1.6, -49.85], [1.3, -49.7], [0.95, -49.58], [0.6, -49.49], [0.3, -49.43], [0, -49.41]], 48), dishMat, TD);
    A.add(new THREE.TorusGeometry(1.6, 0.03, 6, 64).translate(0, 0, -49.85), M.dark, TD);   // borde
    A.add(tubeGeo(V3(0, 0, -48), V3(0, 0, -49.42), 0.08), M.alu, TD);
    A.add(cylZ(0.18, 0.12, -49.46, -49.38, 20), M.dark, TD);                                 // cubo del vértice
    for (let k = 0; k < 3; k++) { const a = (k / 3) * Math.PI * 2; A.add(tubeGeo(V3(Math.cos(a) * 1.25, Math.sin(a) * 1.25, -49.66), V3(Math.cos(a) * 0.06, Math.sin(a) * 0.06, -50.5), 0.02, 6), M.alu, TD); }
    A.add(cylZ(0.07, 0.1, -50.62, -50.45, 16), M.dark, TD);                                  // bocina del alimentador
  }
  }
  A.build(alpha);
  const wings: THREE.Group[] = [];
  const wingW = CF.wingW, wingL = CF.wingL;
  // filas de alas a lo largo de la celosía exterior (Umbral: −22 y −39; Selene: cuatro filas)
  const wingZs = CF.wingZ ?? Array.from({ length: CF.wingRows }, (_, k) => A1 - 7 - k * (CF.alphaLen - 14) / Math.max(1, CF.wingRows - 1));
  /** Un ala en su marco (cardán beta en el origen, mástil hacia sgn·X), con el remate de la estroboscópica en la punta
   *  (sobre el eje de giro: no se mueve con beta). */
  const wingParts = (P: Parts, sgn: number) => {
    // cardán beta + mástil telescópico + dos mantas de celdas a los lados del mástil
    P.add(cylZ(0.6, 0.6, -0.5, 0.5, 24).applyMatrix4(M4(V3(sgn * 0.5, 0, 0), qFrom(Z, V3(1, 0, 0)))), M.dark);
    // eje del cardán beta hasta la cara de la celosía (x = ±1,6), con su brida (antes el cardán flotaba a 0,6 m de ella)
    P.add(cylZ(0.32, 0.32, -0.62, 0.0, 24).applyMatrix4(M4(V3(0, 0, 0), qFrom(Z, V3(sgn, 0, 0)))), M.alu);
    P.add(cylZ(0.75, 0.75, -0.66, -0.58, 32).applyMatrix4(M4(V3(0, 0, 0), qFrom(Z, V3(sgn, 0, 0)))), M.dark);
    P.add(tubeGeo(V3(sgn * 1.0, 0, 0), V3(sgn * (wingL + 1.5), 0, 0), 0.14, 10), M.truss);
    for (const sz of [1, -1]) {
      const blanket = new THREE.PlaneGeometry(wingL, wingW / 2 - 0.3);
      blanket.applyMatrix4(M4(V3(sgn * (1.5 + wingL / 2), 0, sz * (wingW / 4 + 0.15)), new THREE.Quaternion().setFromAxisAngle(V3(1, 0, 0), -Math.PI / 2)));
      P.add(blanket, M.solar);
      const rear = new THREE.PlaneGeometry(wingL, wingW / 2 - 0.3);
      rear.applyMatrix4(M4(V3(sgn * (1.5 + wingL / 2), -0.004, sz * (wingW / 4 + 0.15)), new THREE.Quaternion().setFromAxisAngle(V3(1, 0, 0), Math.PI / 2)));
      P.add(rear, M.solarRear);
      // marco y cables tensores de la manta
      const zc0 = sz * (wingW / 4 + 0.15), half = wingW / 4 - 0.15;
      for (const dz of [-half, half]) P.add(boxGeo(wingL, 0.06, 0.06, V3(sgn * (1.5 + wingL / 2), 0, zc0 + dz)), M.truss);
      for (let k = 1; k < 8; k++) P.add(boxGeo(0.04, 0.04, half * 2, V3(sgn * (1.5 + wingL * k / 8), 0.02, zc0)), M.truss);
      // caja de estiba en la punta y en la raíz
      P.add(rbox(0.4, 0.3, wingW / 2 - 0.2, V3(sgn * (wingL + 1.6), 0, sz * (wingW / 4 + 0.15))), M.solarBack);
      P.add(rbox(0.4, 0.3, wingW / 2 - 0.2, V3(sgn * 1.4, 0, sz * (wingW / 4 + 0.15))), M.solarBack);
    }
    P.add(cylZ(0.16, 0.12, 0, 0.12, 16).applyMatrix4(M4(V3(sgn * (wingL + 1.5), 0, 0), qFrom(Z, V3(sgn, 0, 0)))), M.dark);
  };
  // rendimiento: todas las alas de un lado son la misma geometría con otra posición y el mismo ángulo beta: una malla
  // instanciada por material y lado (Selene: 8 alas × 6 materiales = 48 llamadas → 12; Umbral: 24 → 12)
  const wingInst: THREE.InstancedMesh[] = [];
  if (wingZs.length) for (const sgn of [1, -1]) {
    const P = new Parts(); wingParts(P, sgn);
    for (const [mat, geo] of P.merged()) {
      const im = new THREE.InstancedMesh(geo, mat, wingZs.length);
      im.castShadow = false; im.receiveShadow = false; im.frustumCulled = false; im.userData.sgn = sgn;
      alpha.add(im); wingInst.push(im);
    }
  }
  const wingM = new THREE.Matrix4();
  const setWings = (beta: number) => {
    for (const im of wingInst) {
      wingZs.forEach((zc, i) => { wingM.makeRotationX(beta).setPosition(im.userData.sgn * 2.2, 0, zc); im.setMatrixAt(i, wingM); });
      im.instanceMatrix.needsUpdate = true;
    }
  };
  setWings(0);
  // en desarrollo, también el camino anterior (un grupo por ala) para comparar con window.__perf.wingInstancing
  if (import.meta.env?.DEV) for (const zc of wingZs) for (const sgn of [1, -1]) {
    const w = new THREE.Group(); w.position.set(sgn * 2.2, 0, zc); w.visible = false; alpha.add(w); wings.push(w);
    const P = new Parts(); wingParts(P, sgn); P.build(w, false);
  }

  // ── 9 · luces: acople (inundación y alineación), navegación, estroboscópicas ──
  // Cada lámpara es un punto (bombilla sólida + halo) de un único conjunto de puntos por pieza que se mueve: las 28
  // lámparas cuestan 7 llamadas de dibujo en vez de 56 (antes, un destello y una esfera con material propio cada una).
  type LampKind = 'steady' | 'strobe' | 'pulse' | 'chase';
  const lampDefs = new Map<THREE.Object3D, { p: V; color: THREE.Color; kind: LampKind; size: number; phase: number }[]>();
  const lamp = (p: V, color: number, kind: LampKind, size: number, parent: THREE.Object3D = group, phase = 0) => {
    // blancos y azulados por temperatura; rojo/verde/ámbar son leds de señalización y conservan su hex
    const c = color === 0xffffff || color === 0xfff0d8 || color === 0xfff2d0 || color === 0xfff1dc
      ? lampColor(LAMP_K.runway)
      : color === 0xbfe0ff ? lampColor(LAMP_K.screen) : new THREE.Color(color);
    (lampDefs.get(parent) ?? lampDefs.set(parent, []).get(parent)!).push({ p: p.clone(), color: c, kind, size, phase });
  };
  // luces de alineación del puerto: verdes fijas a los lados, blancas pulsantes arriba y abajo
  // (cada luz va en un zócalo atornillado a la superficie del adaptador: antes flotaban 12–20 cm afuera)
  const surfLamp = (a: number, rSurf: number, z: number, color: number, kind: 'steady' | 'pulse' | 'chase', size: number, phase = 0) => {
    const n = V3(Math.cos(a), Math.sin(a), 0), q = qFrom(V3(0, 1, 0), n);
    S.add(new THREE.CylinderGeometry(0.055, 0.065, 0.05, 16).applyMatrix4(M4(n.clone().multiplyScalar(rSurf + 0.015).setZ(z), q)), M.dark);       // zócalo
    S.add(new THREE.TorusGeometry(0.05, 0.008, 6, 20).applyMatrix4(M4(n.clone().multiplyScalar(rSurf + 0.04).setZ(z), qFrom(Z, n))), M.alu);      // aro de la cúpula
    lamp(n.clone().multiplyScalar(rSurf + 0.075).setZ(z), color, kind, size, group, phase);
  };
  for (const [a, c, k] of [[0, 0x5cff8a, 'steady'], [Math.PI, 0x5cff8a, 'steady'], [Math.PI / 2, 0xffffff, 'pulse'], [-Math.PI / 2, 0xffffff, 'pulse']] as [number, number, 'steady' | 'pulse'][]) surfLamp(a, 1.1, PORT_Z - 0.5, c, k, 0.32);
  // luces de corredor: ocho alrededor del adaptador que se encienden en secuencia (guía visual de aproximación)
  for (let i = 0; i < 8; i++) surfLamp((i / 8) * Math.PI * 2 + Math.PI / 8, 1.04, PORT_Z - 0.72, 0x9fd8ff, 'chase', 0.22, i);
  // focos de EVA de los módulos: lámpara encendida con halo pequeño sobre la cara de la carcasa
  for (const z of CF.evaZ) for (const a of [1.05, 4.15]) {   // entre los asideros (45°, 225°) y las ventanas
    const L = evaLight(z, a);
    lamp(L.c.clone().addScaledVector(L.aim, 0.09), 0xfff0d8, 'steady', 0.45);
  }
  // focos que iluminan el puerto y el blanco (luz real sobre la geometría)
  const spots: THREE.SpotLight[] = [];
  const spillGeos: THREE.BufferGeometry[] = [], spillMat = poolMaterial(0xffffff, 1.3, true);
  let near = false, floods = true, plumeK = 0;
  for (const sgn of [1, -1]) {
    const spot = spotLamp(LAMP_K.flood, null, 0, 40, 0.5, 0.6); spots.push(spot);
    spot.position.set(sgn * 2.4, 2.0, 55.6); spot.target.position.set(0, 0, PORT_Z + 2); group.add(spot, spot.target);
    // foco orientado al puerto y a su blanco, en horquilla sobre un brazo hasta el casco del nodo (a ~1 m del casco
    // para iluminar el puerto en ángulo)
    { const lp = V3(sgn * 2.4, 2.0, 55.6), dir = V3(sgn * 2.4, 2.0, 0).normalize(), base = dir.clone().multiplyScalar(2.28).setZ(55.45);
      const aim = V3(0, 0, PORT_Z + 2).sub(lp).normalize(), up = lp.clone().sub(base).normalize();
      floodlight(S, lp.clone().addScaledVector(up, 0.25), aim, up, 1.3, 9, 0.3);
      S.add(tubeGeo(lp.clone().addScaledVector(up, 0.25 - 0.27), base, 0.05, 8), M.alu);
      S.add(cylZ(0.14, 0.14, 0, 0.05, 16).applyMatrix4(M4(base, qFrom(Z, dir.clone().setZ(0.6).normalize()))), M.dark);
      // brillo de la lente (alimenta el resplandor del posproceso: de frente, desde la cabina, el foco encandila) y el
      // derrame de luz de la carcasa sobre el hombro del nodo, bajo el brazo (del lado de sombra se ve el casco iluminado)
      lamp(lp.clone().addScaledVector(up, 0.25).addScaledVector(aim, 0.17), 0xfff2de, 'steady', 0.75);
      const nm = new THREE.Mesh(nodeGeo), hp = base.clone().addScaledVector(dir, -0.12), hn = dir.clone().setZ(0.75).normalize();
      const xx = Z.clone().cross(hn).normalize(), yy = hn.clone().cross(xx);
      const g = new DecalGeometry(nm, hp, new THREE.Euler().setFromRotationMatrix(new THREE.Matrix4().makeBasis(xx, yy, hn)), V3(3.4, 3.4, 2.4));
      const pa = g.attributes.position as THREE.BufferAttribute | undefined, na = g.attributes.normal as THREE.BufferAttribute;
      if (pa && pa.count) {
        for (let i = 0; i < pa.count; i++) pa.setXYZ(i, pa.getX(i) + na.getX(i) * 0.015, pa.getY(i) + na.getY(i) * 0.015, pa.getZ(i) + na.getZ(i) * 0.015);
        g.setAttribute('aK', new THREE.Float32BufferAttribute(new Float32Array(pa.count).fill(1), 1));
        g.setAttribute('aC', new THREE.Float32BufferAttribute(Array.from({ length: pa.count }, () => [1.0, 0.93, 0.82]).flat(), 3));
        spillGeos.push(g);
      }
    }
  }
  S.build(group);
  const beamMesh = beamGeos.length ? new THREE.Mesh(mergeGeometries(beamGeos, false)!, beamMat) : null;
  if (beamMesh) { beamMesh.renderOrder = 4; group.add(beamMesh); }
  if (poolGeos.length) { const pm = new THREE.Mesh(mergeGeometries(poolGeos, false)!, poolMat); pm.renderOrder = 2; group.add(pm); }
  const spillMesh = spillGeos.length ? new THREE.Mesh(mergeGeometries(spillGeos, false)!, spillMat) : null;
  if (spillMesh) { spillMesh.renderOrder = 2; group.add(spillMesh); }
  if (contactGeos.length) { const cm = new THREE.Mesh(mergeGeometries(contactGeos, false)!, contactMat); cm.renderOrder = 1; group.add(cm); }
  // navegación en el anillo (gira con él) y estroboscópicas en las puntas de las alas
  // luces del anillo sobre la cara de los nodos que mira al puerto (no sobre la tapa de la escotilla de servicio), cada
  // una en su zócalo; la estroboscópica va al costado de la roja o la verde cuando comparten nodo
  for (const rg of rings) {
    const R2 = new Parts(FINE);
    const ringLamp = (ang: number, color: number, kind: 'steady' | 'strobe' | 'pulse', size: number, phase = 0, dx = 0, sz = 1) => {
      const c = V3(Math.cos(ang) * RING_R, Math.sin(ang) * RING_R, 0), tN = V3(-Math.sin(ang), Math.cos(ang), 0);
      const base = c.clone().addScaledVector(tN, dx).setZ(3.36 * sz);
      R2.add((sz > 0 ? cylZ(0.12, 0.1, 3.3, 3.45, 16) : cylZ(0.1, 0.12, -3.45, -3.3, 16)).translate(base.x, base.y, 0), M.dark);
      lamp(base.clone().setZ(3.52 * sz), color, kind, size, rg, phase);
    };
    for (const p of ringLampsOf.get(rg) ?? []) lamp(p, 0xfff0d8, 'steady', 0.4, rg);   // focos de trabajo de los nodos
    ringLamp(0, 0xff2a1a, 'steady', 1.0); ringLamp(Math.PI, 0x2aff5a, 'steady', 1.0);
    for (let i = 0; i < 3; i++) ringLamp((i / 3) * Math.PI * 2, 0xffffff, 'strobe', 1.6, i * 0.13, i === 0 ? 0.8 : 0);
    // luces de posición en todos los nodos, a los dos lados (marcan el contorno del anillo de lejos), en ámbar tenue
    for (let i = 0; i < CF.ringN; i++) for (const sz of [1, -1]) ringLamp((i / CF.ringN) * Math.PI * 2, 0xffb560, 'steady', 0.55, 0, -0.8, sz);
    // balizas de los rayos (guía del ascensor y de las EVA): blanco azulado, pulso lento desfasado hacia el cubo
    for (let k = 0; k < CF.spokes; k++) {
      const ang = (k / CF.spokes) * Math.PI * 2 + Math.PI / CF.ringN, dir = V3(Math.cos(ang), Math.sin(ang), 0);
      for (const [j, rr] of [13.5, 23.5, 33.5, 39].entries()) for (const sz of [1, -1]) {
        const p = dir.clone().multiplyScalar(rr);
        R2.add((sz > 0 ? cylZ(0.08, 0.07, 1.2, 1.33, 12) : cylZ(0.07, 0.08, -1.33, -1.2, 12)).translate(p.x, p.y, 0), M.dark);
        lamp(p.setZ(1.42 * sz), 0xbfe0ff, 'pulse', 0.6, rg, j * 0.08);
      }
    }
    R2.build(rg);
  }
  // estroboscópicas en la punta del mástil de cada ala, sobre su remate: están sobre el eje de giro beta, así que van
  // en la celosía (un solo conjunto de puntos para todas)
  wingZs.forEach((zc, k) => [1, -1].forEach((sg, j) => lamp(V3(sg * (2.2 + wingL + 1.69), 0, zc), 0xffffff, 'strobe', 2.4, alpha, 0.5 + (k * 2 + j) * 0.07)));
  if (!CF.sci) lamp(V3(0, 0, A0 - 4.69), 0xff3020, 'pulse', 1.6, alpha, 0.3);   // baliza roja sobre la bocina del alimentador
  else {
    // estación científica: baliza roja en la placa de propulsores, estroboscópicas en las puntas de los radiadores y luces
    // de navegación (roja a babor, verde a estribor) en las puntas de los brazos de instrumentos
    lamp(V3(0, 0, -103.3), 0xff3020, 'pulse', 1.8, group, 0.3);
    [V3(11.8, 0, -45), V3(-11.8, 0, -45), V3(0, 11.8, -45), V3(0, -11.8, -45)].forEach((p, i) => lamp(p, 0xffffff, 'strobe', 2.2, group, i * 0.11));
    lamp(V3(-26.4, 0, 23.8), 0xff2a1a, 'steady', 1.2, group); lamp(V3(26.4, 0, 23.8), 0x2aff5a, 'steady', 1.2, group);
    for (const p of habFloods) lamp(p, 0xfff0d8, 'steady', 0.4, group);
  }
  const lampMat = new THREE.ShaderMaterial({
    uniforms: { uProj: { value: 800 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec3 aColor; attribute float aSize; attribute float aOn; attribute float aMin;
uniform float uProj;
varying vec3 vC; varying float vOn; varying float vBulb; varying float vFar;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float k = uProj / max(1e-3, -mv.z);              // píxeles por metro a esa distancia
  // de lejos, las luces de navegación y las estroboscópicas no bajan de unos píxeles (como en una foto: la fuente
  // puntual satura y se derrama), así siguen marcando el contorno de la estación en una toma amplia
  float px = max(aSize * k, aMin);
  gl_PointSize = min(px, 1024.0);
  vBulb = clamp(0.1 * k / px, 0.0, 0.45);          // cúpula de 10 cm, como fracción del punto
  vFar = clamp((aMin - aSize * k) / aMin, 0.0, 1.0);
  vC = aColor; vOn = aOn;
  #include <logdepthbuf_vertex>
}`,
    fragmentShader: `#include <common>
#include <logdepthbuf_pars_fragment>
varying vec3 vC; varying float vOn; varying float vBulb; varying float vFar;
void main() {
  vec2 q = gl_PointCoord - 0.5;
  float r = length(q) * 2.0;
  if (r > 1.0) discard;
  // derrame de la lente: caída gaussiana que se funde con el fondo (un disco de borde lineal se leía como una calcomanía
  // pegada encima); el núcleo satura y alimenta el resplandor del posproceso, que hace el resto del brillo
  float halo = exp(-r * r * 8.0) * 0.45 * (1.0 - smoothstep(0.7, 1.0, r));
  float core = exp(-r * r * 60.0) * vOn * 1.8;
  // de cerca, la cúpula de la lámpara: vidrio esmerilado con el emisor al centro y el borde más apagado (no un disco
  // plano de color parejo), con un reflejo chico arriba a la izquierda
  float rb = r / max(vBulb, 1e-3);
  float bulb = (1.0 - smoothstep(0.8, 1.0, rb)) * step(1e-3, vBulb);
  float shade = mix(0.35, 1.0, vOn) * (0.45 + 0.55 * exp(-rb * rb * 3.0)) + 0.5 * exp(-dot(q / max(vBulb, 1e-3) + vec2(0.18, 0.2), q / max(vBulb, 1e-3) + vec2(0.18, 0.2)) * 60.0);
  float a = min(1.0, halo * vOn + bulb);
  gl_FragColor = vec4(vC * (halo * vOn * (1.0 - bulb) + bulb * shade + core * (1.0 - 0.5 * vFar)), a);
  #include <logdepthbuf_fragment>
  #include <colorspace_fragment>
}`,
  });
  const lampFields: { list: { kind: LampKind; phase: number }[]; on: THREE.BufferAttribute }[] = [];
  const bufV4 = new THREE.Vector4();
  for (const [parent, list] of lampDefs) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(list.flatMap(l => [l.p.x, l.p.y, l.p.z]), 3));
    g.setAttribute('aColor', new THREE.Float32BufferAttribute(list.flatMap(l => [l.color.r, l.color.g, l.color.b]), 3));
    g.setAttribute('aSize', new THREE.Float32BufferAttribute(list.map(l => l.size), 1));
    g.setAttribute('aMin', new THREE.Float32BufferAttribute(list.map(l => l.kind === 'strobe' ? 4.5 : l.size >= 0.9 ? 3.4 : l.size >= 0.5 ? 2.0 : 1.4), 1));
    const on = new THREE.Float32BufferAttribute(new Float32Array(list.length).fill(1), 1); on.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aOn', on);
    const pts = new THREE.Points(g, lampMat); pts.renderOrder = 5;
    // tamaño en metros → píxeles con la proyección y el alto del destino de esta pasada (pantalla, espejo o cubo de entorno)
    pts.onBeforeRender = (r, _s, cam) => { const h = r.getCurrentViewport(bufV4).w; lampMat.uniforms.uProj.value = h * cam.projectionMatrix.elements[5] * 0.5; };
    parent.add(pts); lampFields.push({ list, on });
  }

  // ── materiales que reflejan el entorno ──
  const ENV_K = new Map<THREE.Material, number>([[M.alu, 1.0], [M.dark, 0.8], [M.truss, 0.9], [M.gold, 1.0], [M.mli, 1.0], [M.mliGold, 1.1], [M.glass, 1.6], [M.solar, 0.75], [M.mmod, 0.4], [mmodLong, 0.4], [M.hull, 0.35], [M.rad, 0.4], [frameMat, 0.9], [coverMat, 0.6], ...winGlass.map(m => [m, 1.8] as [THREE.Material, number])]);
  if (radHot) ENV_K.set(radHot, 0.9);
  const allMats = new Set<THREE.Material>();
  group.traverse(o => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m && (o as THREE.Mesh).isMesh) allMats.add(m); });

  // seguimiento de la estrella: alfa (giro de la celosía exterior) y beta (inclinación de cada ala)
  let alphaA = 0, betaA = 0;
  // escotilla principal: 0 cerrada … 1 abierta (100°); abre en 6 s tras 6 s de verificación, cierra en 4 s al desacoplar
  let hatchDocked = false, hatchSince = 0, hatchK = 0, hatchLast = 0;
  const tmp = new THREE.Vector3(), fineC = new THREE.Vector3(), qW = new THREE.Quaternion();
  let wingBeta = 0;
  return {
    group,
    update(t: number, now: number, sun: THREE.Vector3 | null, home?: THREE.Vector3 | null, ops?: StationOpsView) {
      if (ops && ops.floods !== floods) { floods = ops.floods; if (beamMesh) beamMesh.visible = floods; if (spillMesh) spillMesh.visible = floods; }
      // el número de luces reales no cambia nunca (evita recompilar todos los materiales al acercarse)
      for (const s of spots) s.intensity = near && floods ? 180 : 0;
      // antena de alta ganancia: azimut alrededor del mástil (X) y elevación del plato, con seguimiento suave
      if (hga && hgaDish && ops && !ops.hga) { hga.rotation.x *= 0.95; hgaDish.rotation.y += (-1.2 - hgaDish.rotation.y) * 0.05; }   // plegada
      else if (hga && hgaDish && home) {
        // el eje del plato (+Z) gira primero hacia X (β, en el plato) y después alrededor del mástil X (α):
        // (sin β, −cos β·sin α, cos β·cos α) = dirección a casa
        const h = home.clone().normalize(), be = Math.asin(Math.max(-1, Math.min(1, h.x))), al = Math.atan2(-h.y, h.z);
        let d = al - hga.rotation.x; d = Math.atan2(Math.sin(d), Math.cos(d)); hga.rotation.x += d * 0.05;
        hgaDish.rotation.y += (be - hgaDish.rotation.y) * 0.05;
      }
      // anillos contrarrotantes (Selene): el segundo gira al revés y el momento angular total es nulo
      rings.forEach((rg, k) => { rg.rotation.z = ((k % 2 ? -1 : 1) * t * CF.omega) % (Math.PI * 2); });
      if (sun) {
        // alfa: el eje de las alas (X') perpendicular a la proyección del sol en el plano XY; beta: inclinar hacia el sol
        const aT = Math.atan2(sun.y, sun.x) - Math.PI / 2;
        let da = aT - alphaA; da = Math.atan2(Math.sin(da), Math.cos(da)); alphaA += da * 0.02;
        tmp.copy(sun).applyAxisAngle(Z, -alphaA);
        const bT = Math.atan2(tmp.z, tmp.y);
        let db = bT - betaA; db = Math.atan2(Math.sin(db), Math.cos(db)); betaA += db * 0.02;
      }
      alpha.rotation.z = alphaA;
      // charcos de los focos: se apagan del lado iluminado por la estrella (dirección en el mundo)
      if (sun) { group.getWorldQuaternion(qW); poolMat.uniforms.uSunW.value.copy(sun).applyQuaternion(qW).normalize(); spillMat.uniforms.uSunW.value.copy(poolMat.uniforms.uSunW.value); }
      poolMat.uniforms.uSunOn.value = spillMat.uniforms.uSunOn.value = sun ? 1 : 0;
      { const dtR = Math.min(0.1, Math.max(0, now - hatchLast)); hatchLast = now;
        const want = hatchDocked && now - hatchSince > 6 ? 1 : 0;
        hatchK = want > hatchK ? Math.min(1, hatchK + dtR / 6) : Math.max(0, hatchK - dtR / 4);
        const e = hatchK * hatchK * (3 - 2 * hatchK);
        hatchPivot.rotation.y = -1.75 * e; }
      for (const w of wings) { w.rotation.x = betaA; w.visible = !PERF.wingInstancing; }
      if (Math.abs(betaA - wingBeta) > 1e-6) { setWings(betaA); wingBeta = betaA; }
      for (const im of wingInst) im.visible = PERF.wingInstancing;
      // propulsión eléctrica: arcos de mantenimiento de órbita (≈ 25 % del tiempo, en ciclos de 90 min) con rampa suave
      if (plumeMat) { const k = ops ? ops.thrK : THREE.MathUtils.smoothstep(Math.sin((t / 5400) * Math.PI * 2), 0.45, 0.7); plumeK += (k - plumeK) * 0.04; plumeMat.uniforms.uK.value = plumeK * (0.92 + 0.08 * Math.sin(t * 13)); thrGlow.opacity = plumeMat.uniforms.uK.value * 0.9;
        // con los motores encendidos el reactor entrega más potencia y el lado caliente de los radiadores brilla más
        if (radHot) radHot.emissiveIntensity = 0.4 + 0.25 * plumeMat.uniforms.uK.value; }
      for (const f of lampFields) {
        const a = f.on.array as Float32Array; let changed = false;
        f.list.forEach((l, i) => {
          const on = l.kind === 'chase' ? (Math.floor(t * 10) % 8 === l.phase ? 1 : 0.12) : l.kind === 'steady' ? 1 : l.kind === 'pulse' ? 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 3 + l.phase * 10)) : (((t + l.phase) % 1.5) < 0.09 ? 1 : 0);
          if (a[i] !== on) { a[i] = on; changed = true; }
        });
        if (changed) f.on.needsUpdate = true;
      }
    },
    setDocked(docked: boolean, now: number) {
      if (docked !== hatchDocked) { hatchDocked = docked; hatchSince = now; }
    },
    setNear(n: boolean) { near = n; },
    setViewer(cam: THREE.Vector3, pxPerRad: number) {
      // una pieza fina mide a lo sumo 2·FINE_R: se ve si a la distancia de su malla (a la superficie de su esfera) daría ≥ 1,5 px
      const reach = (2 * FINE_R * pxPerRad) / 1.5;
      if (pxPerRad > 1) VIEW_PXRAD.value = pxPerRad;
      for (const m of FINE) {
        const bs = m.geometry.boundingSphere!;
        fineC.copy(bs.center).applyMatrix4(m.matrixWorld);
        const d = fineC.distanceTo(cam) - bs.radius * m.matrixWorld.getMaxScaleOnAxis();
        m.visible = d < reach || !PERF.fineLod;
      }
    },
    setEnv(env: THREE.Texture, k: number) {
      for (const m of allMats) {
        const st = m as THREE.MeshStandardMaterial;
        if (!st.isMeshStandardMaterial) continue;
        const first = !st.envMap;
        st.envMap = env; st.envMapIntensity = (ENV_K.get(m) ?? 0.4) * k;
        if (first) st.needsUpdate = true;
      }
    },
  };
}

// Exterior de la ECM-4 *Hornero* (vista V): carguero mediano, nave propia (no deriva de la Golondrina ni de la
// Albatros). Marco de la nave: +X proa, +Y babor, +Z arriba, metros; el origen es el centro de la nave (punta del morro
// en +16, bocas de las toberas en −15,3).
//
// Arquitectura (de proa a popa), dimensionada con la especificación de config.ts (HORNERO): hardware a la vista, sin
// casco cerrado alrededor de la carga.
//  · morro romo de cabina, de inspiración orbitador: lomo de losetas blancas y panza y nariz de losetas negras (protegen
//    del calor del aerofrenado y del Sol de frente), cinco ventanas en fila y en ángulo (las de cabinWindows.ts:
//    el interior se dibuja a través de ellas), puertos del RCS de proa y el collar de acople en la punta;
//  · módulo habitable cilíndrico (4,4 m) de paneles blancos, con escotilla circular, cajas de equipos y una antena
//    parabólica chica arriba;
//  · celosía abierta de 16 m que lleva el propulsante a la vista: cuatro tanques de LH₂ (3,7 × 15 m) envueltos en manta
//    blanca con bandas doradas de kapton en las juntas de los domos, el contenedor presurizado de carga (25 t, acero
//    oscuro) sobre el eje y ocho esferas entre los tanques (hidracina y agua adelante, helio atrás);
//  · dos alas de radiadores plegadas en acordeón contra la celosía (un panel de cabina y dos del primario por ala);
//  · cuadro de empuje y cuatro módulos de motor NTR de 35 kN, cada uno con su escudo de sombra y su tobera.
// Partes vivas: alas de radiadores (despliegue), toberas (calor y plumas), antena (apunta a casa), luces y chorros del RCS.
import * as THREE from 'three';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js';
import { roundedBoxGeometry } from './staticGeometry.ts';
import { makeRcsJets, updateRcsJets } from './rcsJet.ts';
import { mergeStatic } from './merge.ts';
import { LAMP_K, lampColor, pointLamp, markerLights, type Marker } from './artificialLight.ts';
import { applyExteriorFill, setExteriorFill } from './depot.ts';
import { microDetail, carbonTextures, dishTexture, radiatorPBR, foilPBR, nozzleOuterPBR, nozzleHeatProfile, heatGlow, hullPaintPBR, stencilAtlas, ringPBR, coilPBR, H2_PLUME } from './exteriorFx.ts';
import { canvas, rng, strut, goreLoft, decalStrip, betaClothTextures, nozzleInnerTextures, GLASS_LAYER, type ShipExterior, type Station } from './exterior.ts';
import { horneroWindowsAt, horneroFeetAt } from './cabinWindows.ts';
import type { Simulation } from '../sim/simulation.ts';
import { SHIP, SHIPS, WARP } from '../ship/config.ts';
import { HOR, serviceInterface } from '../ship/service.ts';
import { placeReceptacle } from './fillPort.ts';

type V = THREE.Vector3;
const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const NOSE = SHIPS.hornero.length / 2;                       // 16 m
/** Ojos del piloto: el mismo punto que usa la escena para montar la cabina (largo/2 − 2, 0, 1,5). */
const EYE = V3(NOSE - 2, 0, 1.5);

// ── medidas generales (las de la interfaz de servicio, ship/service.ts: tanques, puertos de carga y zonas prohibidas) ──
const { HAB_R, HAB_X0, HAB_X1 } = HOR;                                 // módulo habitable
const { TRUSS_X0, TRUSS_X1, LONG_R } = HOR;                            // celosía (largueros en los cuatro ejes)
const { TANK_R, TANK_C, TANK_X0, TANK_X1, DOME } = HOR;                // tanques de LH₂ (cilindro y domos)
const { SPH_R, SPH_D } = HOR;                                          // esferas (hidracina y agua, helio)
const { WING_Y, WING_X0, WING_X1, SEG_W } = HOR;                       // alas de radiadores
const { ENG_D, ENG_X0, ENG_X1, ENG_R } = HOR;                          // módulos de motor
const THROAT_X = -12.9, BELL_L = 2.4, EXIT_R = 0.55;

/** Sección del morro (mitad de arriba superelipse de exponente n, de abajo elíptica), como `loft` de exterior.ts. */
function sectionPoint(st: Station, a: number): [number, number] {
  const c = Math.cos(a), sn = Math.sin(a);
  const top = st.top ?? st.r * (st.kz ?? 1), bot = st.bot ?? st.r * (st.kz ?? 1);
  const e = 2 / (sn >= 0 ? (st.n ?? 2) : 2);
  return [st.r * Math.sign(c) * Math.pow(Math.abs(c), e), (st.zc ?? 0) + (sn >= 0 ? top : bot) * Math.sign(sn) * Math.pow(Math.abs(sn), e)];
}
/** Secciones del morro de cabina: del habitáculo (r 2,2) a la punta; el lomo baja por debajo de las ventanas y la
 *  nariz se redondea. */
const NOSE_ST: Station[] = [
    { x: HAB_X1, r: HAB_R }, { x: 11.4, r: 2.12, top: 2.22, bot: 2.1 }, { x: 12.6, r: 1.82, top: 2.2, bot: 1.9, n: 2.3 },
    { x: 13.4, r: 1.62, top: 1.36, bot: 1.78, n: 2.6 }, { x: 14.4, r: 1.48, top: 1.3, bot: 1.62, n: 2.6 }, { x: 15.0, r: 1.32, top: 1.18, bot: 1.46, n: 2.4 },
    { x: 15.45, r: 1.08, top: 0.92, bot: 1.18 }, { x: 15.75, r: 0.78, top: 0.62, bot: 0.86 }, { x: 15.93, r: 0.42, top: 0.32, bot: 0.48 }, { x: 16.0, r: 0.04, top: 0.03, bot: 0.04 },
];
/** Radio medio de una sección (para perímetros y longitudes a lo largo del morro). */
const meanR = (s: Station) => (2 * s.r + (s.top ?? s.r) + (s.bot ?? s.r)) / 4;
/** Longitud recorrida sobre el casco (por el meridiano) hasta cada sección: en la punta el morro se cierra en poco
 *  largo y mucho radio, así que la v lineal en x estiraba las losetas. */
function noseArc(st: Station[]): number[] {
  const out = [0];
  for (let i = 1; i < st.length; i++) out.push(out[i - 1] + Math.hypot(st[i].x - st[i - 1].x, meanR(st[i]) - meanR(st[i - 1])));
  return out;
}
/** Loft con UV propias: u alrededor (0 = babor horizontal, 0,25 arriba, 0,75 abajo) y v a lo largo (0 popa, 1 punta),
 *  proporcional a la longitud sobre el casco. */
function noseLoft(st: Station[], seg = 96): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [], arc = noseArc(st), S = arc[arc.length - 1];
  st.forEach((s, i) => { for (let j = 0; j <= seg; j++) {
    const [y, z] = sectionPoint(s, (j / seg) * Math.PI * 2);
    pos.push(s.x, y, z); uv.push(j / seg, arc[i] / S);
  } });
  for (let i = 0; i < st.length - 1; i++) for (let j = 0; j < seg; j++) { const a = i * (seg + 1) + j, b = a + seg + 1; idx.push(a, a + 1, b, b, a + 1, b + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals(); return g;
}
/**
 * Piel de losetas del morro (u alrededor, v a lo largo sobre el casco): blancas arriba, negras en la panza, la nariz y
 * subiendo por los costados hacia la punta. Losetas de ≈ 17 cm de lado real: cada fila lleva las que entran en su
 * perímetro (hacia la punta, cada vez menos), con su propio arranque, como las filas de un orbitador; juntas finas,
 * lotes de tono, alguna reemplazada y marcas de calor. (Antes todas las filas tenían 57 losetas: hacia la punta se
 * comprimían a pocos centímetros y el borde negro bajaba en escalones de a varias, como una imagen pixelada.)
 */
function tileSkin(st: Station[]) {
  const W = 2048, H = 1024, r = rng(2207), T = 0.17;
  const map = canvas(W, H), bump = canvas(W, H);
  const arc = noseArc(st), S = arc[arc.length - 1];
  const radiusAt = (l: number) => { let i = 1; while (i < arc.length - 1 && arc[i] < l) i++; const k = (l - arc[i - 1]) / Math.max(1e-6, arc[i] - arc[i - 1]); return meanR(st[i - 1]) + (meanR(st[i]) - meanR(st[i - 1])) * Math.min(1, Math.max(0, k)); };
  const rows = Math.round(S / T);
  // límite negro/blanco, una curva suave: la panza (sen(2πu) < −0,3) y, hacia la punta, cada vez más arriba; la punta
  // entera negra. Como en un orbitador, las losetas que la cruzan se cortan a medida: el borde no escalona.
  const bndAt = (v: number) => { const t = Math.min(1, Math.max(0, (v - 0.5) / 0.45)); return v > 0.965 ? 2 : -0.3 + 0.95 * t * t * (3 - 2 * t); };
  const blackPath = (x: CanvasRenderingContext2D) => {
    // en cada fila de píxeles, negro para u en (½ − a, 1 + a) (mod 1), con a = asen(límite)/2π
    const edge = (y: number) => { const b = bndAt(1 - y / H); return b >= 1 ? 0.25 : Math.asin(Math.max(-1, b)) / (2 * Math.PI); };
    x.beginPath();
    for (const part of [0, 1]) {
      const pts: [number, number][] = [];
      for (let y = 0; y <= H; y += 4) { const a = edge(y); pts.push(part === 0 ? [(0.5 - a) * W, y] : [-W, y]); }
      for (let y = H; y >= 0; y -= 4) { const a = edge(y); pts.push(part === 0 ? [Math.min(1 + a, 1) * W, y] : [Math.max(a, -1) * W, y]); }
      x.moveTo(pts[0][0], pts[0][1]); for (const [px, py] of pts.slice(1)) x.lineTo(px, py); x.closePath();
    }
  };
  map.x.fillStyle = '#26272a'; map.x.fillRect(0, 0, W, H); bump.x.fillStyle = '#000'; bump.x.fillRect(0, 0, W, H);
  // dos pasadas por las mismas losetas: blancas en todo el morro y, recortadas por la región negra, las negras
  const layout: { x: number; y: number; w: number; h: number; k: number; odd: boolean; hgt: number }[] = [];
  for (let j = 0; j < rows; j++) {
    const v0 = j / rows, v1 = (j + 1) / rows, v = (v0 + v1) / 2;
    const cols = Math.max(4, Math.round((2 * Math.PI * radiusAt(v * S)) / T)), off = r();
    const y = Math.round((1 - v1) * H), hh = Math.round((1 - v0) * H) - y;
    for (let i = 0; i < cols; i++) {
      const x0 = Math.round(((i + off) / cols) * W), ww = Math.round(((i + 1 + off) / cols) * W) - x0;
      const k = r(), odd = r() < 0.04, hgt = 200 + Math.floor(r() * 30);
      for (const dx of [0, -W]) if (x0 + dx < W && x0 + dx + ww > 0) layout.push({ x: x0 + dx, y, w: ww, h: hh, k, odd, hgt });
    }
  }
  for (const black of [false, true]) {
    if (black) { map.x.save(); blackPath(map.x); map.x.clip(); }
    for (const t of layout) {
      const g = black ? (t.odd ? 46 : 22) + t.k * 10 : (t.odd ? 196 : 216) + t.k * (t.odd ? 10 : 16);
      map.x.fillStyle = black ? `rgb(${g},${g + 1},${g + 3})` : `rgb(${g},${g},${g - 3})`; map.x.fillRect(t.x, t.y, t.w, t.h);
      // juntas: el relleno entre losetas es gris claro en las blancas (de lejos no forma una grilla)
      map.x.fillStyle = black ? 'rgba(6,6,7,0.85)' : 'rgba(158,160,162,0.5)';
      map.x.fillRect(t.x, t.y, t.w, 2); map.x.fillRect(t.x, t.y, 2, t.h);
    }
    if (black) {
      map.x.restore();
      // el corte de las losetas sobre el límite: una junta que sigue la curva
      map.x.save(); blackPath(map.x); map.x.strokeStyle = 'rgba(20,20,22,0.9)'; map.x.lineWidth = 2; map.x.stroke(); map.x.restore();
    }
  }
  for (const t of layout) { bump.x.fillStyle = `rgb(${t.hgt},0,0)`; bump.x.fillRect(t.x + 2, t.y + 2, t.w - 2, t.h - 2); }
  // quemado del frenado aerodinámico: un velo pardo sobre las negras cerca de la punta y en la panza
  for (let k = 0; k < 900; k++) { const u = r(), v = 0.6 + r() * 0.4, s = Math.sin(u * Math.PI * 2); if (s > -0.2 && v < 0.95) continue; map.x.fillStyle = `rgba(70,58,46,${0.05 + r() * 0.08})`; map.x.beginPath(); map.x.arc(u * W, (1 - v) * H, 4 + r() * 18, 0, 7); map.x.fill(); }
  const tMap = new THREE.CanvasTexture(map.c); tMap.colorSpace = THREE.SRGBColorSpace; tMap.anisotropy = 8;
  const tBump = new THREE.CanvasTexture(bump.c);
  return { map: tMap, bump: tBump };
}

export function buildHorneroExterior(): ShipExterior {
  const g = new THREE.Group();
  g.name = 'hornero';
  const add = <T extends THREE.Object3D>(o: T, parent: THREE.Object3D = g) => { parent.add(o); return o; };

  // ══════════════ materiales ══════════════
  const hullT = hullPaintPBR();
  const hullTex = (ru: number, rv: number) => { const t = hullPaintPBR(); for (const x of [t.map, t.normal, t.orm]) { x.wrapS = x.wrapT = THREE.RepeatWrapping; x.repeat.set(ru, rv); } return t; };
  const paint = (t: ReturnType<typeof hullPaintPBR>, hex = 0xffffff) => new THREE.MeshStandardMaterial({ color: hex, map: t.map, normalMap: t.normal, normalScale: new THREE.Vector2(1, 1), roughnessMap: t.orm, metalnessMap: t.orm, roughness: 1, metalness: 1 });
  const tiles = tileSkin(NOSE_ST);
  const M = {
    hull: paint(hullT),
    // módulo habitable: la pintura con la tesela a escala (13,8 m de vuelta, 4 m de largo)
    hab: paint(hullTex(2, 1)),
    engine: paint(hullTex(1, 0.7), 0xe8e8e6),
    nose: new THREE.MeshStandardMaterial({ map: tiles.map, bumpMap: tiles.bump, bumpScale: 1.2, roughness: 0.74, metalness: 0 }),
    tileBlack: new THREE.MeshStandardMaterial({ color: 0x1c1d20, roughness: 0.78, metalness: 0 }),
    alu: new THREE.MeshStandardMaterial({ color: 0xb9bec5, roughness: 0.38, metalness: 0.85 }),
    darkAlu: new THREE.MeshStandardMaterial({ color: 0x4a4f57, roughness: 0.5, metalness: 0.7 }),
    truss: new THREE.MeshStandardMaterial({ color: 0xa9adb3, roughness: 0.45, metalness: 0.8 }),
    black: new THREE.MeshStandardMaterial({ color: 0x111215, roughness: 0.8, metalness: 0.1 }),
    graphite: (() => { const t = carbonTextures(); return new THREE.MeshStandardMaterial({ color: 0x2a2d31, bumpMap: t.bump, bumpScale: 0.6, roughnessMap: t.rough, roughness: 0.9, metalness: 0.3 }); })(),
    // titanio de las esferas y acero del contenedor de carga (oscuro, pulido)
    ti: new THREE.MeshStandardMaterial({ color: 0xb4b8bd, roughness: 0.26, metalness: 0.95 }),
    core: new THREE.MeshStandardMaterial({ color: 0x3b3e43, roughness: 0.3, metalness: 0.85 }),
    pipe: new THREE.MeshStandardMaterial({ color: 0xc9a04e, roughness: 0.3, metalness: 1 }),
    gold: (() => { const t = foilPBR(23, true); for (const x of [t.map, t.normal, t.orm]) x.repeat.set(2, 2);
      return new THREE.MeshStandardMaterial({ map: t.map, normalMap: t.normal, normalScale: new THREE.Vector2(0.7, 0.7), roughnessMap: t.orm, metalnessMap: t.orm, roughness: 1, metalness: 1 }); })(),
    // tanques: aislamiento multicapa con la capa de afuera de tela beta blanca, arrugada por gajo
    // (una tesela por gajo: con más, las costuras se leían como trazos negros)
    tank: (() => { const t = betaClothTextures(); t.map.repeat.set(1, 1); t.bump.repeat.set(1, 1); return new THREE.MeshStandardMaterial({ color: 0xf0eee8, map: t.map, bumpMap: t.bump, bumpScale: 2.2, roughness: 0.86, metalness: 0 }); })(),
    rad: (() => { const t = radiatorPBR(); return new THREE.MeshStandardMaterial({ map: t.map, normalMap: t.normal, roughnessMap: t.orm, roughness: 1, metalness: 0, side: THREE.DoubleSide }); })(),
    canopy: new THREE.MeshPhysicalMaterial({ color: 0xa8c6df, roughness: 0.04, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.02, emissive: 0x081420, emissiveIntensity: 0.35, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide }),
    nozzle: (() => { const t = nozzleOuterPBR(); return new THREE.MeshStandardMaterial({ map: t.map, roughnessMap: t.orm, metalnessMap: t.orm, roughness: 1.15, metalness: 1, side: THREE.DoubleSide, emissive: 0xffffff, emissiveMap: nozzleHeatProfile(false) }); })(),
    nozzleIn: (() => { const t = nozzleInnerTextures(); return new THREE.MeshStandardMaterial({ map: t.map, roughnessMap: t.rough, roughness: 1, metalness: 0.4, side: THREE.DoubleSide, emissive: 0xffffff, emissiveMap: nozzleHeatProfile(true) }); })(),
    coreFace: new THREE.MeshStandardMaterial({ color: 0x3a3430, roughness: 0.85, metalness: 0.15, emissive: 0x000000, side: THREE.DoubleSide }),
    stripe: (() => { const { c, x } = canvas(256, 32); for (let i = -2; i < 20; i++) { x.fillStyle = i % 2 ? '#1a1a1a' : '#e8b41c'; x.beginPath(); x.moveTo(i * 16, 32); x.lineTo(i * 16 + 16, 32); x.lineTo(i * 16 + 32, 0); x.lineTo(i * 16 + 16, 0); x.fill(); } const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.repeat.set(6, 1); return new THREE.MeshStandardMaterial({ map: t, roughness: 0.6 }); })(),
    rail: new THREE.MeshStandardMaterial({ color: 0xd9a92a, roughness: 0.5, metalness: 0.2 }),
  };
  // la tesela de pintura trae lotes de blanco, gris y grafito: se comprime el tono hacia el color del material
  for (const m of [M.hull, M.hab, M.engine]) {
    m.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n  diffuseColor.rgb = mix(diffuseColor.rgb, diffuse * 0.76, 0.55);'); };
    m.customProgramCacheKey = () => 'hornero-paint';
  }
  for (const m of [M.hull, M.hab, M.engine]) microDetail(m, { mode: 0, freq: 60, amp: 0.05, far: 9, rough: 0.5 });
  microDetail(M.alu, { mode: 1, freq: 260, amp: 0.05, near: 0.8, far: 5, rough: 0.6 });
  microDetail(M.darkAlu, { mode: 1, freq: 260, amp: 0.04, near: 0.8, far: 5, rough: 0.5 });
  microDetail(M.truss, { mode: 1, freq: 260, amp: 0.04, near: 0.8, far: 5, rough: 0.5 });
  microDetail(M.ti, { mode: 1, freq: 200, amp: 0.03, near: 0.8, far: 6, rough: 0.3 });
  microDetail(M.gold, { mode: 2, freq: 12, amp: 0.05, near: 1.5, far: 10, rough: 0.3 });
  const nozzleHeatU = heatGlow(M.nozzle, 1), nozzleInHeatU = heatGlow(M.nozzleIn, 0.8);

  const fineG = new THREE.Group(); g.add(fineG);
  const addFine = <T extends THREE.Object3D>(o: T) => { fineG.add(o); return o; };
  const box = (sx: number, sy: number, sz: number, p: V, mat: THREE.Material, r = 0.03) => { const m = new THREE.Mesh(roundedBoxGeometry(sx, sy, sz, 2, Math.min(r, sx / 2 - 1e-3, sy / 2 - 1e-3, sz / 2 - 1e-3)), mat); m.position.copy(p); return add(m); };
  const cylX = (x0: number, x1: number, r0: number, r1: number, mat: THREE.Material, seg = 48, open = true, at = V3(0, 0, 0)) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r0, r1, Math.abs(x0 - x1), seg, 1, open), mat);
    m.rotation.z = -Math.PI / 2; m.position.set((x0 + x1) / 2, at.y, at.z); return add(m);       // radio r0 hacia +X
  };
  const ringAt = (x: number, r: number, tube: number, mat: THREE.Material, at = V3(0, 0, 0), seg = 64) => {
    const t = new THREE.Mesh(new THREE.TorusGeometry(r, tube, 8, seg), mat); t.rotation.y = Math.PI / 2; t.position.set(x, at.y, at.z); return add(t);
  };
  const radial = (a: number) => V3(0, Math.cos(a), Math.sin(a));
  const plane = (w: number, h: number, p: V, n: V, up: V, mat: THREE.Material) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    const nn = n.clone().normalize(), xx = up.clone().cross(nn).normalize(), yy = nn.clone().cross(xx);
    m.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xx, yy, nn)); m.position.copy(p); return add(m);
  };
  const pipe = (pts: V[], r: number, mat: THREE.Material = M.pipe) => add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.1), Math.max(8, pts.length * 10), r, 10, false), mat));

  // ══════════════ 1 · Morro de cabina ══════════════
  // del habitáculo (r 2,2) a la punta: el lomo baja por debajo de las ventanas y la nariz se redondea
  const noseSt = NOSE_ST;
  const noseMesh = add(new THREE.Mesh(noseLoft(noseSt), M.nose));
  // cabina: el poliedro convexo de las ventanas (cinco en fila, en ángulo, y dos cenitales), con pies hundidos en el lomo (todos del lado
  // de adentro de cada vidrio: si no, el casco tapa el vidrio)
  const panes = horneroWindowsAt(EYE);
  // (las ventanas y los pies salen de cabinWindows.ts: la cabina por dentro arma la misma cáscara)
  const feet = horneroFeetAt(EYE);
  {
    const pts = [...panes.flat(), ...feet];
    const hull = new ConvexGeometry(pts);
    const planes = panes.map(p => {
      const n = new THREE.Vector3();
      for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; n.x += (a.y - b.y) * (a.z + b.z); n.y += (a.z - b.z) * (a.x + b.x); n.z += (a.x - b.x) * (a.y + b.y); }
      n.normalize();
      return { p, n, d: p.reduce((acc, q) => acc + n.dot(q), 0) / p.length };
    });
    if (import.meta.env?.DEV) {
      const inner = EYE.clone().add(V3(0, 0, -0.5));
      for (const f of feet) for (const { n, d } of planes) { const s = Math.sign(n.dot(inner) - d); if ((n.dot(f) - d) * s < -0.003) console.warn('Hornero: un pie de la cabina tapa un vidrio', f); }
    }
    const inPane = (c: V) => planes.some(({ p, n, d }) => {
      if (Math.abs(n.dot(c) - d) > 0.02) return false;
      let sgn = 0;
      for (let i = 0; i < p.length; i++) { const e = p[(i + 1) % p.length].clone().sub(p[i]), s = Math.sign(new THREE.Vector3().crossVectors(e, c.clone().sub(p[i])).dot(n)); if (s === 0) continue; if (sgn && s !== sgn) return false; sgn = s; }
      return true;
    });
    // los triángulos de la cáscara: vidrio, techo (losetas blancas) o marco y mejillas (losetas negras, como la
    // franja oscura alrededor de las ventanas de un orbitador)
    const pos = hull.attributes.position as THREE.BufferAttribute, roof: number[] = [], frame: number[] = [], glass: number[] = [];
    for (let i = 0; i < pos.count; i += 3) {
      const tri = [0, 1, 2].map(j => V3(pos.getX(i + j), pos.getY(i + j), pos.getZ(i + j)));
      const c = tri[0].clone().add(tri[1]).add(tri[2]).multiplyScalar(1 / 3), n = new THREE.Vector3().crossVectors(tri[1].clone().sub(tri[0]), tri[2].clone().sub(tri[0])).normalize();
      (inPane(c) ? glass : c.z > EYE.z + 0.36 && n.z > 0.5 ? roof : frame).push(...tri.flatMap(v => [v.x, v.y, v.z]));
    }
    const mk = (arr: number[], mat: THREE.Material) => {
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3)); geo.computeVertexNormals();
      const uv = new Float32Array((arr.length / 3) * 2); for (let i = 0; i < arr.length / 3; i++) { uv[i * 2] = arr[i * 3 + 1] / 6.9; uv[i * 2 + 1] = arr[i * 3] / 4; }
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); return add(new THREE.Mesh(geo, mat));
    };
    const roofMat = M.hull.clone(); roofMat.side = THREE.DoubleSide;
    mk(roof, roofMat); mk(frame, M.tileBlack);
    const gm = mk(glass, M.canopy); gm.layers.set(GLASS_LAYER); gm.renderOrder = 10;
  }
  // parantes entre ventanas (negros, finos: los vidrios del orbitador van en marcos hundidos)
  for (const p of panes) for (let i = 0; i < p.length; i++) add(strut(p[i], p[(i + 1) % p.length], 0.03, M.black, 6));
  // collar de acople en la punta (eje de la nave), hundido en la nariz
  { cylX(16.06, 15.86, 0.36, 0.4, M.gold, 32, true); ringAt(16.06, 0.35, 0.035, M.alu);
    const cap = new THREE.Mesh(new THREE.CircleGeometry(0.34, 32), M.darkAlu); cap.rotation.y = Math.PI / 2; cap.position.set(16.05, 0, 0); add(cap); }
  // puertos del RCS de proa: bocas en las losetas (a los costados, arriba y abajo de la nariz), como el módulo de RCS
  // delantero de un orbitador: la tobera hundida, con su aro de inconel. Cada boca se apoya sobre la superficie del
  // morro en su x (el loft es lineal entre secciones). (Antes se tomaba el radio de la sección de x = 15,45 y se corría
  // la boca hasta medio metro hacia atrás, donde el morro es más ancho: quedaba enterrada en el casco y el chorro salía
  // de las losetas, sin propulsor a la vista.)
  const rcsNozzles: { p: V; d: V }[] = [];
  {
    const surfAt = (x: number, a: number): V => {
      let i = 0; while (i < noseSt.length - 2 && noseSt[i + 1].x < x) i++;
      const s0 = noseSt[i], s1 = noseSt[i + 1], k = (x - s0.x) / (s1.x - s0.x);
      const [y0, z0] = sectionPoint(s0, a), [y1, z1] = sectionPoint(s1, a);
      return V3(x, y0 + (y1 - y0) * k, z0 + (z1 - z0) * k);
    };
    const portMat = new THREE.MeshStandardMaterial({ color: 0x050506, roughness: 0.9 });
    const rimMat = new THREE.MeshStandardMaterial({ color: 0x8c857a, roughness: 0.45, metalness: 0.8 });
    const scorchMat = new THREE.MeshBasicMaterial({ color: 0x2a2018, transparent: true, opacity: 0.35, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    const port = (a: number, x: number, d: V) => {
      const p = surfAt(x, a);
      // normal de la superficie: producto de las tangentes alrededor y a lo largo
      const ta = surfAt(x, a + 0.01).sub(surfAt(x, a - 0.01)), tx = surfAt(x + 0.02, a).sub(surfAt(x - 0.02, a));
      const n = new THREE.Vector3().crossVectors(tx, ta).normalize(); if (n.dot(V3(0, p.y, p.z)) < 0) n.negate();
      const q = new THREE.Quaternion().setFromUnitVectors(V3(0, 0, 1), n);
      const disc = new THREE.Mesh(new THREE.CircleGeometry(0.075, 20), portMat); disc.position.copy(p).addScaledVector(n, 0.006); disc.quaternion.copy(q); add(disc);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.082, 0.012, 6, 24), rimMat); rim.position.copy(p).addScaledVector(n, 0.008); rim.quaternion.copy(q); add(rim);
      // hollín del escape alrededor de la boca, corrido hacia donde sale el chorro
      const sc = new THREE.Mesh(new THREE.CircleGeometry(0.16, 20), scorchMat); sc.position.copy(p).addScaledVector(n, 0.004).addScaledVector(d, 0.04); sc.quaternion.copy(q); add(sc);
      rcsNozzles.push({ p: p.clone().addScaledVector(n, 0.02), d });
    };
    const X0 = noseSt[6].x;   // 15,45
    for (const s of [1, -1]) {
      for (const dx of [0.28, 0.48]) port(s > 0 ? 0.25 : Math.PI - 0.25, X0 - dx, V3(0, s, 0));      // guiñada
      for (const dx of [0.28, 0.48]) port(s > 0 ? 1.15 : Math.PI - 1.15, X0 - dx, V3(0, 0, 1));      // cabeceo, arriba
      for (const dx of [0.28, 0.48]) port(s > 0 ? -1.05 : Math.PI + 1.05, X0 - dx, V3(0, 0, -1));    // cabeceo, abajo
    }
  }

  // ══════════════ 2 · Módulo habitable ══════════════
  cylX(HAB_X1, HAB_X0, HAB_R, HAB_R, M.hab, 72, true);
  // mamparo de popa (cono corto al cuadro de proa de la celosía)
  add(new THREE.Mesh(noseLoft([{ x: TRUSS_X1, r: 1.6 }, { x: HAB_X0 - 0.05, r: HAB_R - 0.25 }, { x: HAB_X0, r: HAB_R }], 72), M.hab));
  for (const x of [HAB_X0 + 0.05, 8.0, HAB_X1 - 0.02]) ringAt(x, HAB_R + 0.02, 0.05, M.darkAlu);
  // escotilla circular de babor (acople lateral y EVA), con su aro, la tapa y las manijas
  { const p = V3(8.9, HAB_R + 0.02, 0.2);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.08, 10, 40), M.alu); ring.position.copy(p); ring.rotation.x = Math.PI / 2; add(ring);
    const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.08, 40), M.hull); lid.position.copy(p).add(V3(0, 0.02, 0)); add(lid);
    const win = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.09, 20), M.black); win.position.copy(p).add(V3(0, 0.03, 0)); add(win);
    for (const dz of [-0.3, 0.3]) addFine(strut(p.clone().add(V3(-0.15, 0.08, dz)), p.clone().add(V3(0.15, 0.08, dz)), 0.018, M.rail, 6)); }
  // cajas de equipos (aviónica, baterías, agua) atornilladas al costado y arriba, con los caños entre ellas
  for (const s of [1, -1]) {
    const at = (x: number, a: number, off = 0) => V3(x, s * (HAB_R + off) * Math.cos(a), (HAB_R + off) * Math.sin(a));
    const b1 = box(1.1, 0.42, 0.6, at(7.0, 0.7, 0.18), M.hull, 0.05); b1.rotation.x = s * (0.7 - Math.PI / 2) * -1;
    const b2 = box(0.8, 0.36, 0.5, at(9.4, 0.95, 0.16), M.gold, 0.04); b2.rotation.x = s * (Math.PI / 2 - 0.95);
    const b3 = box(0.9, 0.3, 0.45, at(7.1, -0.45, 0.14), M.darkAlu, 0.04); b3.rotation.x = -s * (Math.PI / 2 + 0.45);
    // botellas de nitrógeno y oxígeno en un soporte
    for (const dz of [0, 0.34]) { const b = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 1.3, 16), M.ti); b.rotation.z = Math.PI / 2; b.position.copy(at(8.6, 1.25 + dz * 0.25, 0.22)); add(b); }
    pipe([at(6.6, 0.55, 0.06), at(7.8, 0.6, 0.06), at(9.0, 0.75, 0.06), at(9.9, 0.8, 0.06)], 0.035);
  }
  // radiadores de cabina adosados al habitáculo: dos bandas de paneles blancos (abajo, de costado al Sol)
  for (const s of [1, -1]) {
    const geo = new THREE.CylinderGeometry(HAB_R + 0.012, HAB_R + 0.012, 3.4, 24, 1, true, (s > 0 ? 0 : Math.PI) + Math.PI / 2 + 0.25, 0.9);
    const m = new THREE.Mesh(geo, M.rad); m.rotation.z = -Math.PI / 2; m.position.x = 8.0; add(m);
  }
  // antena parabólica chica (1,2 m, banda Ka) arriba del habitáculo, en su mástil
  const hgaBase = V3(7.6, 0, HAB_R);
  add(strut(hgaBase, hgaBase.clone().add(V3(0, 0, 0.9)), 0.06, M.alu));
  const hga = new THREE.Group(); hga.position.copy(hgaBase).add(V3(0, 0, 0.95)); add(hga);
  const dishPts: THREE.Vector2[] = []; for (let i = 0; i <= 16; i++) { const t = i / 16; dishPts.push(new THREE.Vector2(t * 0.6, t * t * 0.16)); }
  const dish = new THREE.Mesh(new THREE.LatheGeometry(dishPts, 40), new THREE.MeshStandardMaterial({ map: dishTexture(), roughness: 0.55, metalness: 0.1, side: THREE.DoubleSide }));
  dish.rotation.x = -Math.PI / 2; hga.add(dish);
  hga.add(strut(V3(0, 0, 0), V3(0, 0, 0.42), 0.02, M.alu));
  for (let i = 0; i < 3; i++) { const a = i / 3 * Math.PI * 2; hga.add(strut(V3(Math.cos(a) * 0.55, Math.sin(a) * 0.55, 0.13), V3(0, 0, 0.44), 0.01, M.alu)); }
  // antena omnidireccional en la panza
  add(strut(V3(8.4, 0, -HAB_R), V3(8.4, 0, -HAB_R - 0.5), 0.03, M.alu));
  { const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.05, 16), M.hull); cap.position.set(8.4, 0, -HAB_R - 0.52); add(cap); }
  // pasamanos amarillos arriba del habitáculo
  for (const a of [1.25, Math.PI - 1.25]) { const d = radial(a);
    addFine(strut(V3(HAB_X1 - 0.3, 0, 0).addScaledVector(d, HAB_R + 0.15), V3(HAB_X0 + 0.3, 0, 0).addScaledVector(d, HAB_R + 0.15), 0.022, M.rail, 8));
    for (let x = HAB_X0 + 0.3; x <= HAB_X1 - 0.29; x += 0.6) addFine(strut(V3(x, 0, 0).addScaledVector(d, HAB_R), V3(x, 0, 0).addScaledVector(d, HAB_R + 0.15), 0.015, M.rail, 6)); }

  // ══════════════ 3 · Celosía y propulsante ══════════════
  // cuatro largueros (en los ejes: los tanques van en las diagonales), cuadros cada ≈ 2 m y diagonales en cruz
  const longA = [0, Math.PI / 2, Math.PI, Math.PI * 1.5];
  const frameX: number[] = []; for (let x = TRUSS_X1; x >= TRUSS_X0 - 0.01; x -= (TRUSS_X1 - TRUSS_X0) / 8) frameX.push(x);
  for (const a of longA) add(strut(V3(TRUSS_X1, 0, 0).addScaledVector(radial(a), LONG_R), V3(TRUSS_X0, 0, 0).addScaledVector(radial(a), LONG_R), 0.07, M.truss, 8));
  frameX.forEach((x, i) => {
    for (let k = 0; k < 4; k++) add(strut(V3(x, 0, 0).addScaledVector(radial(longA[k]), LONG_R), V3(x, 0, 0).addScaledVector(radial(longA[(k + 1) % 4]), LONG_R), 0.045, M.truss, 6));
    if (i === frameX.length - 1) return;
    const x2 = frameX[i + 1];
    for (let k = 0; k < 4; k++) add(strut(V3(x, 0, 0).addScaledVector(radial(longA[k]), LONG_R), V3(x2, 0, 0).addScaledVector(radial(longA[(k + 1) % 4]), LONG_R), 0.03, M.truss, 6));
  });
  // cuadros extremos: octógonos de 5 m de radio con rayos al eje, donde toman los domos de los tanques
  for (const x of [TRUSS_X1, TRUSS_X0]) {
    const R = 4.9;
    for (let k = 0; k < 8; k++) { const a0 = (k / 8) * Math.PI * 2 + Math.PI / 8, a1 = a0 + Math.PI / 4;
      add(strut(V3(x, 0, 0).addScaledVector(radial(a0), R), V3(x, 0, 0).addScaledVector(radial(a1), R), 0.06, M.truss, 6)); }
    for (let k = 0; k < 4; k++) { const a = longA[k]; add(strut(V3(x, 0, 0).addScaledVector(radial(a), LONG_R), V3(x, 0, 0).addScaledVector(radial(a + Math.PI / 8), R), 0.05, M.truss, 6)); add(strut(V3(x, 0, 0).addScaledVector(radial(a), LONG_R), V3(x, 0, 0).addScaledVector(radial(a - Math.PI / 8), R), 0.05, M.truss, 6)); }
  }
  // contenedor presurizado de carga sobre el eje (1,9 × 13 m, 25 t): se carga por la escotilla del cuadro de proa
  { const st: Station[] = []; for (let i = 0; i <= 8; i++) { const f = i / 8 * Math.PI / 2; st.push({ x: -8.6 - 0.6 * Math.cos(f), r: 0.95 * Math.sin(f) }); }
    st.push({ x: 4.4, r: 0.95 }); for (let i = 1; i <= 8; i++) { const f = i / 8 * Math.PI / 2; st.push({ x: 4.4 + 0.6 * Math.sin(f), r: 0.95 * Math.cos(f) + 1e-3 }); }
    add(new THREE.Mesh(goreLoft(st, 8, 6, 0, 4, 11), M.core));
    for (const x of [3.0, -1.6, -6.2]) ringAt(x, 0.97, 0.03, M.darkAlu); }
  // tanques de LH₂: cilindro de 12,4 m con domos elípticos, manta blanca en gajos, bandas doradas en las juntas de
  // los domos, cinchas a la celosía y el accesorio de cada domo tomado al cuadro extremo
  const tankSt: Station[] = [];
  for (let i = 0; i <= 10; i++) { const f = i / 10 * Math.PI / 2; tankSt.push({ x: TANK_X0 - DOME * TANK_R * Math.cos(f), r: Math.max(0.02, TANK_R * Math.sin(f)) }); }
  for (let i = 1; i <= 10; i++) { const f = i / 10 * Math.PI / 2; tankSt.push({ x: TANK_X1 + DOME * TANK_R * Math.sin(f), r: Math.max(0.02, TANK_R * Math.cos(f)) }); }
  const lh2Lbl = (() => {
    const { c, x } = canvas(1024, 256); x.textAlign = 'center'; x.textBaseline = 'middle';
    x.font = '900 120px "Arial Black", "Segoe UI", sans-serif'; x.fillStyle = 'rgba(30,36,48,0.9)'; x.fillText('LH₂', 512, 96);
    x.font = '800 50px "Segoe UI", sans-serif'; x.fillStyle = 'rgba(150,40,22,0.95)'; x.fillText('CRIOGÉNICO · NO PERFORAR', 512, 205);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    return new THREE.MeshStandardMaterial({ map: t, transparent: true, depthWrite: false, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -4 });
  })();
  for (let k = 0; k < 4; k++) {
    const a = Math.PI / 4 + k * Math.PI / 2, c = radial(a).multiplyScalar(TANK_C * Math.SQRT2), at = V3(0, c.y, c.z);
    const t = new THREE.Mesh(goreLoft(tankSt, 12, 6, a, 3.2, 40 + k), M.tank); t.position.copy(at); add(t);
    for (const x of [TANK_X1 - 0.05, TANK_X0 + 0.05]) { cylX(x + 0.3, x - 0.3, TANK_R + 0.03, TANK_R + 0.03, M.gold, 56, true, at); }
    for (const x of [TANK_X1 - 4.2, TANK_X0 + 4.2]) {
      ringAt(x, TANK_R + 0.04, 0.045, M.darkAlu, at);
      // cincha: dos tornapuntas del lado de adentro a los largueros vecinos
      const inn = radial(a + Math.PI).multiplyScalar(TANK_R + 0.04).add(at);
      for (const la of [a - Math.PI / 4, a + Math.PI / 4]) add(strut(V3(x, inn.y, inn.z), V3(x, 0, 0).addScaledVector(radial(la), LONG_R), 0.05, M.truss, 6));
    }
    // accesorios de los domos al cuadro extremo (y la línea de LH₂ de popa al colector de los motores)
    for (const [xa, xb] of [[TANK_X1 + DOME * TANK_R, TRUSS_X1], [TANK_X0 - DOME * TANK_R, TRUSS_X0]]) {
      const p = V3(xa, at.y, at.z); add(strut(p, V3(xb, at.y * 1.0, at.z * 1.0), 0.09, M.darkAlu, 10));
      const fit = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.2, 16), M.alu); fit.rotation.z = Math.PI / 2; fit.position.copy(p); add(fit);
    }
    pipe([V3(TANK_X0 - DOME * TANK_R - 0.2, at.y * 0.92, at.z * 0.92), V3(-9.5, at.y * 0.6, at.z * 0.6), V3(-9.9, at.y * 0.25, at.z * 0.25)], 0.06);
    // rótulo del contenido, del lado de afuera
    const lbl = new THREE.Mesh(decalStrip(-3.4, -0.6, 1, TANK_R + 0.015, 0.5, 0), lh2Lbl);
    lbl.position.copy(at); lbl.rotation.x = a; add(lbl);
  }
  // receptáculos de llenado de los cuatro tanques de LH₂ (del lado de afuera, delante de las alas plegadas) y de las dos
  // esferas de hidracina (arriba y abajo), donde los pone la interfaz de servicio
  for (const port of serviceInterface('hornero').ports) placeReceptacle(g, port);
  // esferas en los huecos entre tanques, tomadas a los largueros: hidracina (arriba y abajo) y agua (costados) las de
  // proa, helio las de popa
  for (const a of longA) for (const x of [0.0, -5.5]) {
    const p = V3(x, 0, 0).addScaledVector(radial(a), SPH_D);
    const s = new THREE.Mesh(new THREE.SphereGeometry(SPH_R, 28, 18), M.ti); s.position.copy(p); add(s);
    const eq = new THREE.Mesh(new THREE.TorusGeometry(SPH_R + 0.01, 0.03, 6, 32), M.darkAlu); eq.position.copy(p); eq.quaternion.setFromUnitVectors(V3(0, 0, 1), radial(a)); add(eq);
    add(strut(p.clone().addScaledVector(radial(a), -SPH_R), V3(x, 0, 0).addScaledVector(radial(a), LONG_R), 0.05, M.truss, 6));
  }

  // ══════════════ 3b · Anillo de pliegue ══════════════
  // toroide de 5,6 m de radio y 0,4 m de tubo alrededor del arranque del módulo habitable (x = 6,3; delante de las cajas de equipos y de la antena): delante de los domos
  // de los tanques y del cuadro de proa, así que no encierra nada que se mueva; visto de frente deja adentro el haz de
  // tanques, como el de la Golondrina. 24 bobinas de cobre en carcasas de titanio pintado en grafito (la misma piel que
  // los anillos de la Golondrina y la Albatros), tomado por ocho puntales a los vértices del octógono del cuadro de proa
  // y cuatro rayos al anillo de unión del módulo. La junta brilla durante la formación y el tránsito.
  const { RING_X, RING_R, RING_TUBE } = HOR;
  const ringT = ringPBR();
  for (const x of [ringT.map, ringT.normal, ringT.orm]) x.offset.x = 0.5 / 24;
  const ringCase = new THREE.MeshStandardMaterial({ color: 0x6a6f78, map: ringT.map, normalMap: ringT.normal, roughnessMap: ringT.orm, metalnessMap: ringT.orm, roughness: 1, metalness: 0.45 });
  const ringSeamMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x9a7dff).multiplyScalar(1.6), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  {
    const tor = new THREE.Mesh(new THREE.TorusGeometry(RING_R, RING_TUBE, 22, 128), ringCase); tor.rotation.y = Math.PI / 2; tor.position.x = RING_X; add(tor);
    const coilT = coilPBR();
    const coilMat = new THREE.MeshStandardMaterial({ map: coilT.map, normalMap: coilT.normal, roughnessMap: coilT.orm, metalnessMap: coilT.orm, roughness: 1, metalness: 1 });
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2 + Math.PI / 24, d = radial(a);
      const coil = new THREE.Mesh(new THREE.TorusGeometry(RING_TUBE + 0.06, 0.07, 10, 28), coilMat);   // bobina que abraza el tubo
      coil.position.set(RING_X, 0, 0).addScaledVector(d, RING_R); coil.quaternion.setFromUnitVectors(V3(0, 0, 1), new THREE.Vector3().crossVectors(V3(1, 0, 0), d)); add(coil);
    }
    const seam = new THREE.Mesh(new THREE.TorusGeometry(RING_R + RING_TUBE * 0.62, 0.06, 8, 160), ringSeamMat); seam.rotation.y = Math.PI / 2; seam.position.x = RING_X; g.add(seam);
    // puntales a los vértices del octógono del cuadro de proa (R 4,9 en x = TRUSS_X1) y abrazaderas sobre el tubo
    for (let k = 0; k < 8; k++) {
      const d = radial((k / 8) * Math.PI * 2 + Math.PI / 8);
      add(strut(V3(TRUSS_X1, 0, 0).addScaledVector(d, 4.9), V3(RING_X - RING_TUBE * 0.5, 0, 0).addScaledVector(d, RING_R - RING_TUBE * 0.6), 0.07, M.truss, 8));
      const clamp = new THREE.Mesh(roundedBoxGeometry(0.32, 0.3, 0.3, 2, 0.04), M.darkAlu); clamp.position.set(RING_X - RING_TUBE * 0.55, 0, 0).addScaledVector(d, RING_R - RING_TUBE * 0.5); add(clamp);
    }
    // rayos al módulo habitable, en los ejes (entre los tanques), y su anillo de unión
    ringAt(RING_X, HAB_R + 0.03, 0.06, M.darkAlu);
    for (const a of longA) add(strut(V3(RING_X, 0, 0).addScaledVector(radial(a), HAB_R + 0.05), V3(RING_X, 0, 0).addScaledVector(radial(a), RING_R - RING_TUBE), 0.06, M.graphite, 8));
  }

  // ══════════════ 4 · Alas de radiadores (acordeón de tres paneles por lado) ══════════════
  // panel 0, el de la raíz: circuito de cabina; paneles 1 y 2: primario (2 × 22 m² por ala). Plegadas, quedan de pie
  // contra la celosía, por fuera de los tanques; desplegadas, en el plano z = 0
  const wings: { s: number; segs: THREE.Group[] }[] = [];
  const wingLen = WING_X1 - WING_X0;
  for (const s of [1, -1]) {
    // brazos de la raíz: de los largueros laterales a la bisagra, en tres cuadros
    for (const x of [WING_X1, (WING_X0 + WING_X1) / 2, WING_X0]) {
      add(strut(V3(x, s * LONG_R, 0), V3(x, s * WING_Y, 0), 0.07, M.truss, 8));
      add(strut(V3(x, s * LONG_R, 0.9), V3(x, s * (WING_Y - 0.2), 0.05), 0.04, M.truss, 6));
    }
    add(strut(V3(WING_X1 + 0.1, s * WING_Y, 0), V3(WING_X0 - 0.1, s * WING_Y, 0), 0.08, M.pipe, 10));   // colector en la bisagra
    const segs: THREE.Group[] = [];
    let parent: THREE.Object3D = g;
    for (let k = 0; k < 3; k++) {
      const grp = new THREE.Group();
      if (k === 0) grp.position.set((WING_X0 + WING_X1) / 2, s * WING_Y, 0);
      else grp.position.set(0, s * SEG_W, k === 1 ? -0.04 : 0.04);
      parent.add(grp);
      const pan = new THREE.Mesh(new THREE.BoxGeometry(wingLen - 0.1, SEG_W - 0.08, 0.05), M.rad); pan.position.set(0, s * SEG_W / 2, 0); grp.add(pan);
      for (const yy of [0.03, SEG_W - 0.03]) grp.add(strut(V3(-wingLen / 2, s * yy, 0), V3(wingLen / 2, s * yy, 0), 0.03, M.darkAlu, 6));
      for (let q = 0; q <= 4; q++) { const xx = -wingLen / 2 + q * wingLen / 4; grp.add(strut(V3(xx, s * 0.03, 0), V3(xx, s * (SEG_W - 0.03), 0), 0.022, M.darkAlu, 6)); }
      segs.push(grp); parent = grp;
    }
    wings.push({ s, segs });
  }

  // ══════════════ 5 · Cuadro de empuje y cuatro módulos de motor ══════════════
  cylX(TRUSS_X0, -12.0, 0.95, 0.95, M.gold, 32, false);   // unidad Brayton (modo eléctrico) en el eje, en su manta dorada
  ringAt(-12.0, 0.96, 0.04, M.darkAlu);
  const engines = longA.map(a => V3(0, 0, 0).addScaledVector(radial(a), ENG_D));
  const bellR = (t: number) => 0.18 + (EXIT_R - 0.18) * Math.pow(t, 0.62);
  const bellPts: THREE.Vector2[] = []; for (let i = 0; i <= 24; i++) { const t = i / 24; bellPts.push(new THREE.Vector2(bellR(t), -t * BELL_L)); }
  // (el torno va hacia −Y; girada −90° en z, la campana queda hacia popa)
  const bellGeo = new THREE.LatheGeometry(bellPts, 36), bellInGeo = new THREE.LatheGeometry(bellPts.map(p => new THREE.Vector2(p.x - 0.01, p.y)), 40);
  const treTex = (() => {
    const S = 256, { c, x } = canvas(S, S);
    x.fillStyle = '#e8c11e'; x.beginPath(); x.arc(128, 128, 120, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#7a1a5a';
    for (let k = 0; k < 3; k++) { const a0 = -Math.PI / 2 + k * Math.PI * 2 / 3 - Math.PI / 6; x.beginPath(); x.moveTo(128, 128); x.arc(128, 128, 104, a0, a0 + Math.PI / 3); x.closePath(); x.fill(); }
    x.fillStyle = '#e8c11e'; x.beginPath(); x.arc(128, 128, 28, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#7a1a5a'; x.beginPath(); x.arc(128, 128, 19, 0, Math.PI * 2); x.fill();
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  const treMat = new THREE.MeshStandardMaterial({ map: treTex, transparent: true, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2 });
  for (const c of engines) {
    // tornapuntas del cuadro de popa al escudo del módulo
    for (const a of longA) add(strut(V3(TRUSS_X0, 0, 0).addScaledVector(radial(a), LONG_R), V3(ENG_X0 - 0.15, c.y, c.z).addScaledVector(radial(a), 0.6), 0.04, M.truss, 6));
    // escudo de sombra (tungsteno e hidruro de litio) y el cuerpo del módulo: reactor, turbobomba y su manta
    cylX(ENG_X0, ENG_X0 - 0.3, 1.0, 1.0, M.graphite, 32, false, c);
    cylX(ENG_X0 - 0.3, ENG_X1, ENG_R, ENG_R, M.engine, 40, false, c);
    cylX(ENG_X1 + 0.5, ENG_X1, ENG_R + 0.02, ENG_R + 0.02, M.gold, 40, true, c);
    for (const x of [ENG_X0 - 1.1, ENG_X0 - 2.0]) ringAt(x, ENG_R + 0.02, 0.03, M.darkAlu, c);
    const out = c.clone().normalize();
    plane(0.5, 0.5, V3(ENG_X0 - 1.55, c.y, c.z).addScaledVector(out, ENG_R + 0.01), out, V3(1, 0, 0), treMat);
    const bell = new THREE.Mesh(bellGeo, M.nozzle); bell.rotation.z = -Math.PI / 2; bell.position.set(THROAT_X, c.y, c.z); add(bell);
    const bellIn = new THREE.Mesh(bellInGeo, M.nozzleIn); bellIn.rotation.z = -Math.PI / 2; bellIn.position.set(THROAT_X, c.y, c.z); add(bellIn);
    cylX(ENG_X1, THROAT_X, 0.4, 0.24, M.darkAlu, 24, false, c);
    const face = new THREE.Mesh(new THREE.CircleGeometry(0.17, 24), M.coreFace); face.rotation.y = -Math.PI / 2; face.position.set(THROAT_X - 0.02, c.y, c.z); add(face);
    for (const t of [0.35, 0.7]) ringAt(THROAT_X - t * BELL_L, bellR(t) + 0.02, 0.02, M.darkAlu, c, 36);
    ringAt(THROAT_X - BELL_L, EXIT_R + 0.025, 0.03, M.darkAlu, c, 40);
  }
  // Plumas de hidrógeno caliente: el modelo de emisión en volumen de la Golondrina (exterior.ts) y la Albatros,
  // llevado a estas bocas (0,55 m de radio contra 1,47 m): cada punto se pasa a metros de la Golondrina con PLUME_K
  const PLUME_L = 13, PLUME_R1 = 4.2, PLUME_STEPS = 16, PLUME_K = EXIT_R / 1.47;
  const plumeMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.BackSide,
    uniforms: { uT: { value: 0 }, uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uSteps: { value: PLUME_STEPS } },
    vertexShader: `#include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vPos;
      void main(){ vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `#include <common>
      #include <logdepthbuf_pars_fragment>
      uniform float uT, uTime; uniform vec3 uCam; uniform int uSteps; varying vec3 vPos;
      float ph3(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      float pn3(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(ph3(i), ph3(i + vec3(1, 0, 0)), f.x), mix(ph3(i + vec3(0, 1, 0)), ph3(i + vec3(1, 1, 0)), f.x), f.y),
                   mix(mix(ph3(i + vec3(0, 0, 1)), ph3(i + vec3(1, 0, 1)), f.x), mix(ph3(i + vec3(0, 1, 1)), ph3(i + vec3(1, 1, 1)), f.x), f.y), f.z); }
      void main(){
        #include <logdepthbuf_fragment>
        vec3 ro = uCam, rd = normalize(vPos - uCam);
        float tFar = length(vPos - uCam), tNear = 0.0;
        if (ro.y < 0.0) tNear = rd.y > 1e-4 ? -ro.y / rd.y : tFar;
        if (ro.y > ${PLUME_L.toFixed(1)}) tNear = max(tNear, rd.y < -1e-4 ? (${PLUME_L.toFixed(1)} - ro.y) / rd.y : tFar);
        { vec2 o2 = ro.xz, d2 = rd.xz; float a = dot(d2, d2), b = dot(o2, d2), c = dot(o2, o2) - ${(PLUME_R1 * PLUME_R1).toFixed(2)};
          if (c > 0.0 && a > 1e-6) { float disc = b * b - a * c; if (disc > 0.0) tNear = max(tNear, (-b - sqrt(disc)) / a); } }
        if (tNear >= tFar) discard;
        float dt = (tFar - tNear) / float(uSteps);
        float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        vec3 acc = vec3(0.0);
        for (int i = 0; i < uSteps; i++) {
          vec3 pw = ro + rd * (tNear + (float(i) + jit) * dt);
          if (pw.y < 0.0 || pw.y > ${PLUME_L.toFixed(1)}) continue;
          vec3 p = pw / ${PLUME_K.toFixed(4)};
          float s = p.y, r = length(p.xz);
          float knot = pow(0.5 + 0.5 * cos(s * 2.99 + 0.4), 6.0) * exp(-s * 0.32);
          float rc = 0.55 * (1.0 + 0.12 * s) * (0.82 + 0.4 * knot);
          float core = exp(-r * r / (rc * rc) * 2.4) * exp(-s / 4.2) * (0.7 + 1.1 * knot) * smoothstep(0.0, 0.15, s);
          vec3 cc = mix(vec3(1.0, 0.9, 0.8), vec3(0.72, 0.82, 1.0), smoothstep(0.3, 2.5, s));
          cc = mix(cc, vec3(0.42, 0.5, 1.0), smoothstep(3.0, 8.0, s));
          float lip = exp(-pow((r - 1.25 - 0.18 * s) / 0.22, 2.0)) * exp(-s / 1.6);
          float we = 1.05 + 0.27 * s;
          float env = exp(-r * r / (we * we) * 1.7) * exp(-s / 8.5) * smoothstep(0.0, 0.6, s);
          if (env > 0.004) {
            float tu = pn3(vec3(p.x * 0.55, p.z * 0.55, s * 0.32 - uTime * 7.0)) * 0.65 + pn3(vec3(p.x * 1.6 + 3.1, p.z * 1.6, s * 0.9 - uTime * 16.0)) * 0.35;
            env *= 0.35 + 1.3 * tu * tu;
          }
          vec3 ce = mix(vec3(0.34, 0.44, 1.0), vec3(0.62, 0.33, 0.95), smoothstep(0.2, 1.0, r / we) * 0.7 + smoothstep(4.0, 16.0, s) * 0.3);
          acc += (cc * core * ${H2_PLUME.core.toFixed(3)} + vec3(0.75, 0.82, 1.0) * lip * ${H2_PLUME.lip.toFixed(3)} + ce * env * ${H2_PLUME.env.toFixed(3)}) * dt;
        }
        acc *= uT * 0.85;
        acc /= 1.0 + 0.06 * max(acc.r, max(acc.g, acc.b));
        gl_FragColor = vec4(acc, 1.0);
      }`,
  });
  const glowTex = (() => {
    const { c, x } = canvas(128, 128), gr = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.18, 'rgba(200,220,255,0.75)'); gr.addColorStop(0.5, 'rgba(110,130,255,0.18)'); gr.addColorStop(1, 'rgba(80,90,255,0)');
    x.fillStyle = gr; x.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c);
  })();
  const exitMat = new THREE.SpriteMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 });
  const plumes: THREE.Mesh[] = [], plumeMats: THREE.ShaderMaterial[] = [];
  const plumeGeo = new THREE.CylinderGeometry(PLUME_R1, EXIT_R, PLUME_L, 28, 1, true).translate(0, PLUME_L / 2, 0);
  for (const c of engines) {
    const pm = plumeMat.clone(); pm.uniforms.uCam = { value: new THREE.Vector3() };
    const p = new THREE.Mesh(plumeGeo, pm); p.rotation.z = Math.PI / 2; p.position.set(THROAT_X - BELL_L, c.y, c.z); p.visible = false; p.frustumCulled = false; p.renderOrder = 5; g.add(p);
    plumes.push(p); plumeMats.push(pm);
    const e = new THREE.Sprite(exitMat); e.position.set(THROAT_X - BELL_L - 0.12, c.y, c.z); e.scale.setScalar(2 * PLUME_K); g.add(e);
  }
  const plumeLight = pointLamp(null, 0xa8c0ff, 0, 40); plumeLight.position.set(THROAT_X - BELL_L - 1.5, 0, 0); plumeLight.visible = false; g.add(plumeLight);

  // ══════════════ 6 · RCS de popa: cuatro bloques en el cuadro de empuje, en las diagonales ══════════════
  {
    const bodyGeo = roundedBoxGeometry(0.5, 0.4, 0.4, 2, 0.05), bellG = new THREE.CylinderGeometry(0.05, 0.11, 0.26, 14, 1, true);
    const bronze = new THREE.MeshStandardMaterial({ color: 0x8c6d45, roughness: 0.3, metalness: 0.92, side: THREE.DoubleSide });
    for (let k = 0; k < 4; k++) {
      const a = Math.PI / 4 + k * Math.PI / 2, d = radial(a), base = V3(TRUSS_X0 - 0.3, 0, 0).addScaledVector(d, 5.0);
      add(strut(V3(TRUSS_X0, 0, 0).addScaledVector(d, 4.55), base, 0.05, M.truss, 6));
      const b = new THREE.Mesh(bodyGeo, M.darkAlu); b.position.copy(base); b.quaternion.setFromUnitVectors(V3(0, 1, 0), d); add(b);
      // hacia afuera, hacia popa y arriba o abajo (de costado darían en las alas de radiadores)
      for (const dir of [d, V3(-1, 0, 0), V3(0, 0, Math.sign(d.z))]) {
        const p = base.clone().addScaledVector(dir, 0.33);
        const m = new THREE.Mesh(bellG, bronze); m.position.copy(p); m.quaternion.setFromUnitVectors(V3(0, 1, 0), dir); add(m);
        rcsNozzles.push({ p: p.clone().addScaledVector(dir, 0.13), d: dir.clone() });
      }
    }
  }
  const { group: jets, list: jetList } = makeRcsJets(rcsNozzles, { re: 0.1, len: 5.0, gain: 5 });

  // ══════════════ 7 · Rótulos: nombre, matrícula, bandera y avisos en castellano ══════════════
  {
    const decal = (lines: { t: string; px: number; col: string; y: number; w?: number }[], w: number, h: number, seed: number) => {
      const { c, x } = canvas(w, h), rr = rng(seed);
      x.textAlign = 'center'; x.textBaseline = 'middle';
      for (const l of lines) { x.font = `${l.w ?? 900} ${l.px}px "Arial Black", "Segoe UI", sans-serif`; x.fillStyle = l.col; x.fillText(l.t, w / 2, l.y); }
      x.globalCompositeOperation = 'destination-out';
      for (let k = 0; k < 220; k++) { x.globalAlpha = 0.2 + rr() * 0.5; x.beginPath(); x.arc(rr() * w, rr() * h, 1 + rr() * rr() * 3.5, 0, 7); x.fill(); }
      x.globalAlpha = 1; x.globalCompositeOperation = 'source-over';
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16;
      return new THREE.MeshStandardMaterial({ map: t, transparent: true, depthWrite: false, roughness: 0.62, polygonOffset: true, polygonOffsetFactor: -4 });
    };
    const ink = 'rgba(28,34,46,0.93)';
    const nameMat = decal([{ t: 'HORNERO', px: 200, col: ink, y: 130 }, { t: 'ECM-4  ·  CARGUERO MEDIANO', px: 60, col: ink, y: 270, w: 800 }], 2048, 330, 91);
    const regMat = decal([{ t: 'LV-H427', px: 230, col: ink, y: 140 }], 1024, 280, 93);
    for (const s of [1, -1]) add(new THREE.Mesh(decalStrip(HAB_X0 + 0.3, HAB_X1 - 1.3, s, HAB_R + 0.012, 0.36, -0.05), nameMat));
    // matrícula y bandera, proyectadas sobre el lomo blanco del morro (detrás de las ventanas laterales)
    g.updateMatrixWorld(true);
    const atlas = stencilAtlas();
    const stMat = new THREE.MeshStandardMaterial({ map: atlas.tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, roughness: 0.62, metalness: 0 });
    const project = (target: THREE.Mesh, mat: THREE.Material, p: V, n: V, up: V, w: number, h: number, cell?: { u0: number; u1: number; v0: number; v1: number }) => {
      const nn = n.clone().normalize(), xx = up.clone().cross(nn).normalize(), yy = nn.clone().cross(xx);
      const geo = new DecalGeometry(target, p, new THREE.Euler().setFromRotationMatrix(new THREE.Matrix4().makeBasis(xx, yy, nn)), V3(w, h, 0.6));
      const pa = geo.attributes.position as THREE.BufferAttribute; if (!pa || !pa.count) return;
      const na = geo.attributes.normal as THREE.BufferAttribute, ua = geo.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < pa.count; i++) {
        pa.setXYZ(i, pa.getX(i) + na.getX(i) * 0.006, pa.getY(i) + na.getY(i) * 0.006, pa.getZ(i) + na.getZ(i) * 0.006);
        if (cell) ua.setXY(i, cell.u0 + ua.getX(i) * (cell.u1 - cell.u0), cell.v0 + ua.getY(i) * (cell.v1 - cell.v0));
      }
      add(new THREE.Mesh(geo, mat));
    };
    for (const s of [1, -1]) {
      const n = V3(0.05, s, 0.55).normalize(), up = V3(0, -s * 0.55, 1).normalize();
      project(noseMesh, regMat, V3(11.4, s * 1.75, 1.35), n, up, 1.8, 0.49);
      const c = atlas.cells.pais_AR; if (c) project(noseMesh, stMat, V3(12.45, s * 1.55, 1.25), n, up, 0.36 * c.aspect, 0.36, c);
      const rc = atlas.cells.rcs; if (rc) project(noseMesh, stMat, V3(14.6, s * 1.25, 0.65), V3(0.2, s, 0.3), V3(0, 0, 1), 0.16 * rc.aspect, 0.16, rc);
    }
  }

  // ══════════════ 8 · Luces: ámbar de posición, navegación y destellos ══════════════
  const mk: Marker[] = [];
  const AMBER = 0xffb04a, WHITE = lampColor(LAMP_K.runway).getHex();
  const lamp = (p: V, n: V, color: number, size: number, kind: 0 | 1 | 2 = 0, phase?: number) => {
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.065, 0.06, 10), M.darkAlu); base.position.copy(p).addScaledVector(n, -0.035); base.quaternion.setFromUnitVectors(V3(0, 1, 0), n); add(base);
    mk.push({ p: p.clone(), color, size, kind, phase, n: n.clone() });
  };
  for (const s of [1, -1]) {
    lamp(V3(HAB_X1 - 0.2, s * (HAB_R + 0.05), 0.9), V3(0, s, 0.4).normalize(), AMBER, 0.06);
    lamp(V3(HAB_X0 + 0.25, s * (HAB_R + 0.05), -0.6), V3(0, s, -0.2).normalize(), AMBER, 0.06);
    for (const x of [TRUSS_X1, TRUSS_X0]) lamp(V3(x, s * 4.55, s * 1.9), V3(0, s, s).normalize(), AMBER, 0.06);
    // roja a babor y verde a estribor en la bisagra de cada ala; destellos blancos en los módulos de motor de los costados
    lamp(V3(WING_X1 + 0.25, s * (WING_Y + 0.05), 0.12), V3(0, s, 0), s > 0 ? 0xff2a1a : 0x2aff5a, 0.12);
    lamp(V3(ENG_X0 - 1.5, s * (ENG_D + ENG_R + 0.05), 0), V3(0, s, 0), WHITE, 0.15, 1, s > 0 ? 0 : 0.5);
  }
  lamp(V3(ENG_X0 - 1.5, 0, ENG_D + ENG_R + 0.05), V3(0, 0, 1), WHITE, 0.15, 1, 0.25);
  lamp(V3(ENG_X0 - 1.5, 0, -(ENG_D + ENG_R + 0.05)), V3(0, 0, -1), WHITE, 0.15, 1, 0.75);
  for (const s of [1, -1]) mk.push({ p: V3(15.6, s * 0.75, -0.55), color: AMBER, size: 0.05, kind: 0, n: V3(0.6, s * 0.6, -0.4).normalize() });
  const markers = markerLights(mk, { minPx: 6, gain: 0.4 }); g.add(markers.points);

  // ══════════════ sombras y fusión de lo estático ══════════════
  g.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh && !(m.material instanceof THREE.ShaderMaterial)) { m.castShadow = true; m.receiveShadow = true; } });
  dish.receiveShadow = false;
  for (const p of plumes) p.castShadow = p.receiveShadow = false;
  mergeStatic(fineG, new Set());
  const keep = new Set<THREE.Object3D>([fineG, hga, markers.points, ...wings.map(w => w.segs[0]), ...plumes]);
  mergeStatic(g, keep);
  applyExteriorFill(g, new Set([M.coreFace]));

  const IDLE_HEAT = 0.46;
  let nozzleHeat = IDLE_HEAT, radDeploy = 0, firstUpdate = true, camPos = new THREE.Vector3();
  const ENV_K = new Map<THREE.Material, number>([
    [M.alu, 1.0], [M.darkAlu, 0.9], [M.truss, 0.9], [M.ti, 1.2], [M.core, 1.1], [M.pipe, 1.2], [M.gold, 1.1], [M.nozzle, 0.6], [M.nozzleIn, 0.7], [M.coreFace, 0.15], [M.canopy, 1.6],
    [M.hull, 0.35], [M.hab, 0.35], [ringCase, 0.6], [M.engine, 0.35], [M.nose, 0.3], [M.tileBlack, 0.2], [M.tank, 0.25], [M.rad, 0.45], [M.graphite, 0.35], [M.black, 0.25], [M.stripe, 0.3],
  ]);
  const camWorld = new THREE.Vector3(), tmpV = new THREE.Vector3();
  // acordeón: primero la raíz gira de pie a horizontal; después se abren los pliegues
  const setRad = (k: number) => {
    const dRoot = THREE.MathUtils.smoothstep(k, 0, 0.4), dFold = THREE.MathUtils.smoothstep(k, 0.3, 1);
    for (const w of wings) {
      w.segs[0].rotation.x = w.s * (1 - dRoot) * Math.PI / 2;
      w.segs[1].rotation.x = -w.s * (1 - dFold) * Math.PI;
      w.segs[2].rotation.x = w.s * (1 - dFold) * Math.PI;
    }
  };
  g.userData.settle = (deployed: boolean, heat = IDLE_HEAT) => { radDeploy = deployed ? 1 : 0; nozzleHeat = heat; setRad(radDeploy); firstUpdate = false; };
  return {
    group: g,
    jets,
    eventLights: [plumeLight],
    setEnv(env: THREE.Texture, k: number) {
      setExteriorFill(k);
      g.traverse(o => {
        const mm = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        if (!mm) return;
        for (const m of Array.isArray(mm) ? mm : [mm]) {
          const st = m as THREE.MeshStandardMaterial;
          if (!st.isMeshStandardMaterial) continue;
          const first = !st.envMap;
          st.envMap = env; st.envMapIntensity = (ENV_K.get(m) ?? 0.4) * k;
          if (first) st.needsUpdate = true;
        }
      });
    },
    setCamera(p: THREE.Vector3) { camPos = p; },
    updateJets(sim: Simulation, dt: number, now: number, cam: THREE.Vector3) { updateRcsJets(jets, jetList, sim, dt, now, cam); },
    update(sim: Simulation, dt: number, now: number) {
      const s = sim.ship, act = sim.lastAct;
      // anillo de pliegue: la junta brilla con la energía de formación y queda latiendo en el tránsito; en reposo, las
      // bobinas quedan en espera y la junta respira un violeta tenue (como en la Albatros)
      { const ph = sim.warp.phase, form = ph === 'forming' ? Math.min(1, sim.warp.formEnergyPaid / WARP.formationEnergy) : 0;
        const standby = 0.3 + 0.06 * Math.sin(now * 0.8);
        const k = ph === 'transit' ? 0.85 + 0.15 * Math.sin(now * 2.1) : Math.max(standby, form * (0.75 + 0.25 * Math.sin(now * 9 * (0.4 + form))));
        ringSeamMat.opacity += (k - ringSeamMat.opacity) * Math.min(1, dt * 4);
        ringCase.emissive.setRGB(0.012 * ringSeamMat.opacity, 0.008 * ringSeamMat.opacity, 0.03 * ringSeamMat.opacity); }
      // alas: se despliegan en ≈ 40 s (motores de paso; el acordeón como el de la Albatros)
      if (firstUpdate) { radDeploy = s.radDeployed ? 1 : 0; firstUpdate = false; }
      const goal = s.radDeployed ? 1 : 0;
      radDeploy += Math.sign(goal - radDeploy) * Math.min(Math.abs(goal - radDeploy), dt / 40);
      setRad(radDeploy);
      // toberas y plumas
      const thr = act ? act.thrustMain / SHIP.main.thrust : 0;
      nozzleHeat += ((thr > 0.001 ? Math.max(IDLE_HEAT, 0.35 + 0.65 * thr) : IDLE_HEAT) - nozzleHeat) * Math.min(1, dt * (thr > 0.001 ? 0.25 : 0.02));
      nozzleHeatU.value = Math.max(0, (nozzleHeat - IDLE_HEAT) / (1 - IDLE_HEAT)); nozzleInHeatU.value = nozzleHeat;
      { const on = thr > 0.001 ? 0.9 + 0.1 * thr : 0, cool = Math.max(0, nozzleHeat - IDLE_HEAT), idle = (1 - on) * Math.min(1, nozzleHeat / IDLE_HEAT);
        M.coreFace.emissive.setRGB(3.2 * on + 0.9 * cool + 2.6 * idle, 2.6 * on + 0.18 * cool * cool + 0.62 * idle, 1.8 * on + 0.02 * cool + 0.1 * idle); }
      const tv = thr > 0.001 ? 0.35 + 0.65 * thr : 0, plumeK = 0.75 + 0.45 * thr;
      g.updateMatrixWorld();
      camWorld.copy(camPos);
      for (let i = 0; i < plumes.length; i++) {
        const p = plumes[i], pm = plumeMats[i];
        p.visible = tv > 0; p.scale.set(1, plumeK, 1);
        pm.uniforms.uT.value = tv; pm.uniforms.uTime.value = now;
        pm.uniforms.uCam.value.copy(p.worldToLocal(tmpV.copy(camWorld)));
      }
      exitMat.opacity = tv * (0.88 + 0.12 * Math.sin(now * 13));
      plumeLight.intensity = tv * 65; plumeLight.visible = tv > 0;
      // antena: apunta a casa (en otro sistema, a la estrella de casa)
      let homeW: THREE.Vector3 | null = null;
      const hm = sim.home;
      if (s.systemId === hm.systemId) { const u = sim.u.sys(hm.systemId).stateOf(hm.id, sim.t).r; homeW = V3(u.x - s.r.x, u.y - s.r.y, u.z - s.r.z); }
      else if (s.systemId !== 'transito') { const a = sim.u.galacticMeters(s.systemId, s.r), b = sim.u.galacticMeters(hm.systemId, { x: 0, y: 0, z: 0 }); homeW = V3(b.x - a.x, b.y - a.y, b.z - a.z); }
      if (homeW && homeW.lengthSq() > 1) {
        const dl = homeW.normalize().applyQuaternion(new THREE.Quaternion(s.q.x, s.q.y, s.q.z, s.q.w).invert());
        if (dl.z < -0.1) dl.z = -0.1;
        hga.quaternion.slerp(new THREE.Quaternion().setFromUnitVectors(V3(0, 0, 1), dl.normalize()), Math.min(1, dt * 0.8));
      }
      markers.setTime(sim.t);
      M.canopy.emissive.setHex(s.docked ? 0x0b1824 : 0x081420);
      fineG.visible = g.worldToLocal(camWorld.copy(camPos)).length() < 70;
    },
  };
}

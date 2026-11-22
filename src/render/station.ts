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
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { canvas, rng, tex, hullTextures, mliTextures, radiatorTextures, decalTexture, betaClothTextures } from './exterior.ts';

/** Plano de acople (m sobre el eje del puerto, desde el centro de la estación). */
export const PORT_Z = 59.42;
const RING_R = 45, RING_Z = 15, RING_OMEGA = 0.25;   // anillo: radio, altura sobre el eje y velocidad (rad/s)

export interface StationModel {
  group: THREE.Group;
  /** t: tiempo de simulación (s) · now: tiempo real (s) · sunLocal: dirección a la estrella en el marco de la estación. */
  update(t: number, now: number, sunLocal: THREE.Vector3 | null): void;
  setEnv(env: THREE.Texture, k: number): void;
}

type V = THREE.Vector3;
const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const Z = V3(0, 0, 1);

/** Acumula geometría por material con su transformación ya aplicada y la fusiona: pocas llamadas de dibujo. */
class Parts {
  private map = new Map<THREE.Material, THREE.BufferGeometry[]>();
  add(geo: THREE.BufferGeometry, mat: THREE.Material, m?: THREE.Matrix4) {
    if (m) geo.applyMatrix4(m);
    // todo sin índices: así se pueden fusionar primitivas indexadas y no indexadas (RoundedBox) del mismo material
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    (this.map.get(mat) ?? this.map.set(mat, []).get(mat)!).push(g);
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
  }
}

const M4 = (p: V = V3(0, 0, 0), q: THREE.Quaternion = new THREE.Quaternion(), s = 1) => new THREE.Matrix4().compose(p, q, V3(s, s, s));
const qFrom = (from: V, to: V) => new THREE.Quaternion().setFromUnitVectors(from.clone().normalize(), to.clone().normalize());
const qZ = (a: number) => new THREE.Quaternion().setFromAxisAngle(Z, a);

/** Sólido de revolución alrededor de Z: perfil [radio, z] con z creciente (normales hacia afuera). */
function latheZ(profile: [number, number][], seg = 64) {
  const g = new THREE.LatheGeometry(profile.map(([r, z]) => new THREE.Vector2(r, z)), seg);
  g.rotateX(Math.PI / 2);   // eje del torno (Y) → Z
  return g;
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
function solarTextures() {
  const W = 512, H = 1024, col = canvas(W, H), r = rng(404);
  col.x.fillStyle = '#0d1a3a'; col.x.fillRect(0, 0, W, H);
  const cw = W / 8, ch = H / 32;
  for (let i = 0; i < 8; i++) for (let j = 0; j < 32; j++) {
    const v = 26 + Math.floor(r() * 12);
    col.x.fillStyle = `rgb(${v - 10},${v},${v + 46})`; col.x.fillRect(i * cw + 2, j * ch + 2, cw - 4, ch - 4);
    col.x.fillStyle = 'rgba(180,190,210,0.35)'; col.x.fillRect(i * cw + cw / 2 - 0.5, j * ch + 2, 1, ch - 4);
  }
  for (let j = 0; j <= 32; j += 4) { col.x.fillStyle = 'rgba(200,205,215,0.9)'; col.x.fillRect(0, j * ch - 2, W, 4); }
  const rough = canvas(64, 64); rough.x.fillStyle = 'rgb(70,70,70)'; rough.x.fillRect(0, 0, 64, 64);
  return { map: tex(col.c), rough: tex(rough.c, 1, 1, false) };
}

/** Ventanas: franja de ojos de buey iluminados desde adentro (mapa emisivo + color). */
function windowStripTextures(n: number, warm = true) {
  const W = 1024, H = 128, col = canvas(W, H), em = canvas(W, H), r = rng(71 + n);
  col.x.fillStyle = '#d6d9dc'; col.x.fillRect(0, 0, W, H);
  em.x.fillStyle = '#000'; em.x.fillRect(0, 0, W, H);
  for (let i = 0; i < n; i++) {
    const cx = (i + 0.5) * W / n, cy = H / 2, rr = H * 0.28;
    col.x.fillStyle = '#3a3f46'; col.x.beginPath(); col.x.arc(cx, cy, rr + 6, 0, 7); col.x.fill();
    col.x.fillStyle = '#0c1118'; col.x.beginPath(); col.x.arc(cx, cy, rr, 0, 7); col.x.fill();
    const on = r() > 0.18;                                   // algunas cabinas a oscuras (turno de descanso)
    if (on) {
      const k = 0.55 + r() * 0.45;
      em.x.fillStyle = warm ? `rgba(255,${190 + Math.floor(r() * 40)},${120 + Math.floor(r() * 50)},${k})` : `rgba(200,225,255,${k})`;
      em.x.beginPath(); em.x.arc(cx, cy, rr, 0, 7); em.x.fill();
    }
  }
  const c = new THREE.CanvasTexture(col.c); c.colorSpace = THREE.SRGBColorSpace; c.anisotropy = 16;
  const e = new THREE.CanvasTexture(em.c); e.colorSpace = THREE.SRGBColorSpace;
  return { map: c, emissive: e };
}

/** Blindaje antimicrometeoritos: paneles de aluminio con juntas, remaches y rótulos de servicio. */
function mmodTextures() {
  const W = 1024, H = 512, col = canvas(W, H), bump = canvas(W, H), r = rng(222);
  col.x.fillStyle = '#e4e6e8'; col.x.fillRect(0, 0, W, H); bump.x.fillStyle = '#808080'; bump.x.fillRect(0, 0, W, H);
  const cols = 6, rows = 3;
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
    const v = 218 + Math.floor(r() * 18); col.x.fillStyle = `rgb(${v},${v + 1},${v + 3})`; col.x.fillRect(i * W / cols + 3, j * H / rows + 3, W / cols - 6, H / rows - 6);
    // abolladuras de impactos muy pequeños
    for (let k = 0; k < 6; k++) { const x = i * W / cols + r() * W / cols, y = j * H / rows + r() * H / rows; bump.x.fillStyle = 'rgba(40,40,40,0.4)'; bump.x.beginPath(); bump.x.arc(x, y, 1 + r() * 2, 0, 7); bump.x.fill(); }
  }
  for (const ctx of [col.x, bump.x]) {
    ctx.strokeStyle = ctx === col.x ? 'rgba(80,84,92,0.6)' : '#303030'; ctx.lineWidth = 4;
    for (let i = 0; i <= cols; i++) { ctx.beginPath(); ctx.moveTo(i * W / cols, 0); ctx.lineTo(i * W / cols, H); ctx.stroke(); }
    for (let j = 0; j <= rows; j++) { ctx.beginPath(); ctx.moveTo(0, j * H / rows); ctx.lineTo(W, j * H / rows); ctx.stroke(); }
  }
  for (let i = 0; i < cols; i++) for (let y = 10; y < H; y += 22) { col.x.fillStyle = 'rgba(120,124,132,0.8)'; col.x.beginPath(); col.x.arc(i * W / cols + 10, y, 2, 0, 7); col.x.fill(); }
  for (let k = 0; k < 10; k++) { col.x.fillStyle = 'rgba(40,60,110,0.75)'; col.x.font = '600 14px sans-serif'; col.x.fillText(['GF-' + Math.floor(r() * 90 + 10), 'NO PISAR', 'PUNTO DE ANCLAJE', 'HANDHOLD'][k % 4], r() * (W - 120), 20 + r() * (H - 30)); }
  return { map: tex(col.c, 3, 1), bump: tex(bump.c, 3, 1, false) };
}

// ═════════════════════════════════ CONSTRUCCIÓN ═════════════════════════════════

export function buildStationModel(): StationModel {
  const group = new THREE.Group();
  group.name = 'umbral';
  const hullT = hullTextures(), mmodT = mmodTextures(), mliT = mliTextures(5), radT = radiatorTextures(), solT = solarTextures();
  mliT.bump.repeat.set(6, 3); mliT.rough.repeat.set(6, 3);
  const M = {
    mmod: new THREE.MeshStandardMaterial({ map: mmodT.map, bumpMap: mmodT.bump, bumpScale: 1.0, roughness: 0.5, metalness: 0.25 }),
    hull: new THREE.MeshStandardMaterial({ map: hullT.map, bumpMap: hullT.bump, roughnessMap: hullT.rough, roughness: 1, metalness: 0.1 }),
    mli: new THREE.MeshStandardMaterial({ color: 0xd2d5d9, bumpMap: mliT.bump, bumpScale: 2.2, roughnessMap: mliT.rough, roughness: 0.55, metalness: 0.4 }),
    alu: new THREE.MeshStandardMaterial({ color: 0xbfc4ca, roughness: 0.36, metalness: 0.85 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x3f444c, roughness: 0.5, metalness: 0.65 }),
    truss: new THREE.MeshStandardMaterial({ color: 0x9aa0a8, roughness: 0.45, metalness: 0.7 }),
    gold: new THREE.MeshStandardMaterial({ color: 0xd8a240, roughness: 0.4, metalness: 0.8 }),
    rad: new THREE.MeshStandardMaterial({ map: radT.map, bumpMap: radT.bump, roughness: 0.4, metalness: 0.05, side: THREE.DoubleSide }),
    solar: new THREE.MeshStandardMaterial({ map: solT.map, roughness: 0.25, metalness: 0.55, side: THREE.DoubleSide }),
    solarBack: new THREE.MeshStandardMaterial({ color: 0xc8ccd2, roughness: 0.6, metalness: 0.2 }),
    glass: new THREE.MeshPhysicalMaterial({ color: 0x0b1118, roughness: 0.05, metalness: 0.1, clearcoat: 1, emissive: 0xffd6a0, emissiveIntensity: 0.55 }),
    yellow: new THREE.MeshStandardMaterial({ color: 0xe8b41c, roughness: 0.55 }),
    black: new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.75 }),
    radDark: new THREE.MeshStandardMaterial({ color: 0x8d9298, roughness: 0.45, metalness: 0.3 }),
    // manta térmica dorada arrugada (kapton aluminizado) para instrumentos y equipos
    mliGold: (() => { const t = mliTextures(29, 96); t.bump.repeat.set(2, 2); t.rough.repeat.set(2, 2); return new THREE.MeshStandardMaterial({ color: 0xd9a441, bumpMap: t.bump, bumpScale: 2.4, roughnessMap: t.rough, roughness: 0.45, metalness: 0.6 }); })(),
    beta: (() => { const t = betaClothTextures(); t.map.repeat.set(4, 2); t.bump.repeat.set(4, 2); return new THREE.MeshStandardMaterial({ map: t.map, bumpMap: t.bump, bumpScale: 1.4, roughness: 0.9, metalness: 0 }); })(),
  };
  const winT = windowStripTextures(10), winRingT = windowStripTextures(12);
  winT.map.wrapS = winT.emissive.wrapS = THREE.RepeatWrapping; winT.map.repeat.x = winT.emissive.repeat.x = 2.4;   // ≈ 24 ventanas alrededor
  // en la franja del anillo la textura corre a lo largo del módulo (v): se gira 90°
  for (const t of [winRingT.map, winRingT.emissive]) { t.center.set(0.5, 0.5); t.rotation = Math.PI / 2; }
  const winMat = new THREE.MeshStandardMaterial({ map: winT.map, emissiveMap: winT.emissive, emissive: 0xffffff, emissiveIntensity: 1.6, roughness: 0.45, metalness: 0.15 });
  const winRingMat = new THREE.MeshStandardMaterial({ map: winRingT.map, emissiveMap: winRingT.emissive, emissive: 0xffffff, emissiveIntensity: 1.1, roughness: 0.45, metalness: 0.15 });
  winRingT.map.wrapS = winRingT.emissive.wrapS = THREE.RepeatWrapping;

  const S = new Parts();   // estructura fija (no giratoria)

  // ── 1 · adaptador de acople (cenit) ──
  // perfil: base atornillada al nodo → cuerpo cónico → túnel → anillo de captura en PORT_Z
  S.add(latheZ([[0.0, 55.9], [1.32, 55.9], [1.32, 56.25], [1.2, 56.35], [1.18, 57.4], [1.05, 57.7], [1.02, PORT_Z - 0.75], [1.1, PORT_Z - 0.62], [1.1, PORT_Z - 0.36], [0.98, PORT_Z - 0.3]], 64), M.mmod);
  S.add(new THREE.TorusGeometry(1.1, 0.05, 10, 64).translate(0, 0, PORT_Z - 0.49), M.alu);   // brida del anillo de captura
  // cara interna del túnel y escotilla cerrada (con mirilla y manija), retranqueada: lo que se ve al acercarse
  S.add(cylZ(0.8, 0.8, PORT_Z - 1.6, PORT_Z - 0.3, 48, true), M.dark);
  S.add(cylZ(0.8, 0.8, PORT_Z - 1.62, PORT_Z - 1.58, 48), M.alu);                                      // escotilla
  S.add(cylZ(0.12, 0.12, PORT_Z - 1.6, PORT_Z - 1.55, 24), M.glass);                                    // mirilla
  S.add(boxGeo(0.5, 0.06, 0.05, V3(0, -0.35, PORT_Z - 1.54)), M.yellow);                                // manija
  // anillo de captura blanda + cara de contacto + tres pétalos guía, intercalados con los de la nave (30°, 150°, 270°)
  S.add(new THREE.TorusGeometry(0.86, 0.07, 14, 64).translate(0, 0, PORT_Z - 0.07), M.dark);
  S.add(new THREE.RingGeometry(0.8, 1.0, 64).translate(0, 0, PORT_Z - 0.28), M.dark);
  for (const deg of [30, 150, 270]) {
    const a = (deg * Math.PI) / 180;
    const q = qZ(a - Math.PI / 2).multiply(new THREE.Quaternion().setFromAxisAngle(V3(1, 0, 0), -0.35));
    S.add(boxGeo(0.34, 0.08, 0.42, V3(Math.cos(a) * 0.66, Math.sin(a) * 0.66, PORT_Z - 0.18), q), M.dark);
  }
  // pestillos (12) alrededor del anillo
  for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; S.add(boxGeo(0.08, 0.1, 0.12, V3(Math.cos(a) * 1.04, Math.sin(a) * 1.04, PORT_Z - 0.42), qZ(a)), M.alu); }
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
  S.add(latheZ([[0, 49.2], [1.5, 49.4], [2.3, 50.0], [2.65, 51.0], [2.7, 52.8], [2.65, 54.6], [2.3, 55.5], [1.4, 56.0], [0, 56.05]], 64), M.mmod);
  for (const [ax, ay] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as [number, number][]) {
    const dir = V3(ax, ay, 0), q = qFrom(V3(0, 1, 0), dir);
    const g = new THREE.CylinderGeometry(1.15, 1.25, 1.2, 40); g.applyMatrix4(M4(V3(ax * 2.9, ay * 2.9, 52.8), q)); S.add(g, M.alu);
    if (ay !== 0) { const cap = new THREE.CylinderGeometry(1.0, 1.0, 0.1, 40); cap.applyMatrix4(M4(V3(ax * 3.52, ay * 3.52, 52.8), q)); S.add(cap, M.dark); }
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
    const hatch = new THREE.CylinderGeometry(0.62, 0.62, 0.08, 32); hatch.applyMatrix4(M4(V3(-6.62, 0, 52.8), qFrom(V3(0, 1, 0), V3(-1, 0, 0)))); S.add(hatch, M.alu);
    S.add(new THREE.TorusGeometry(0.66, 0.05, 8, 40).applyMatrix4(M4(V3(-6.63, 0, 52.8), qFrom(Z, V3(-1, 0, 0)))), M.yellow);
    for (const z of [52.2, 53.4]) S.add(tubeGeo(V3(-3.8, 1.15, z), V3(-6.2, 1.15, z), 0.025), M.gold);
  }

  // ── 3 · módulos presurizados (blindaje MMOD, anillos de unión, palés de experimentos, asideros) ──
  const modules: [number, number, number][] = [[40.6, 49.4, 2.25], [31.4, 40.4, 2.25], [22.2, 31.2, 2.1]];
  for (const [z0, z1, r] of modules) {
    S.add(latheZ([[0, z0], [r * 0.6, z0 + 0.05], [r * 0.93, z0 + 0.35], [r, z0 + 0.8], [r, z1 - 0.8], [r * 0.93, z1 - 0.35], [r * 0.6, z1 - 0.05], [0, z1]], 48), M.mmod);
    for (const z of [z0 + 0.8, z1 - 0.8]) S.add(new THREE.TorusGeometry(r + 0.03, 0.06, 8, 64).translate(0, 0, z), M.alu);
    // franja de ventanas (módulo de vida: el del medio)
    if (z0 === 31.4) for (const zc of [33.6, 37.6]) S.add(cylZ(r + 0.012, r + 0.012, zc - 0.32, zc + 0.32, 64, true), winMat);   // dos hileras de ojos de buey de ≈ 45 cm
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
      S.add(at(new RoundedBoxGeometry(1.5, 0.04, 3.1, 2, 0.015), 0, 0.045, 0), M.dark);                              // placa de montaje
      // instrumento: caja con aristas redondeadas y manta dorada, radiador blanco y sensor
      S.add(at(new RoundedBoxGeometry(0.9, 0.6, 1.1, 4, 0.07), 0, 0.37, -0.7), M.mliGold);
      S.add(at(new RoundedBoxGeometry(0.82, 0.03, 0.95, 2, 0.01), 0, 0.685, -0.7), M.rad);
      S.add(at(new THREE.CylinderGeometry(0.11, 0.13, 0.22, 24), 0.22, 0.8, -0.95), M.dark);
      S.add(at(new THREE.CylinderGeometry(0.085, 0.085, 0.02, 24), 0.22, 0.915, -0.95), M.glass);
      S.add(at(new THREE.CylinderGeometry(0.05, 0.06, 0.12, 12), -0.3, 0.74, -0.35), M.alu);                      // perno de agarre
      // contenedor cilíndrico con manta plateada, tapas y zunchos
      const can = new THREE.CylinderGeometry(0.3, 0.3, 0.95, 32); can.rotateX(Math.PI / 2); S.add(at(can, 0, 0.36, 0.85), M.mli);
      for (const w of [0.375, 1.325]) { const cap = new THREE.CylinderGeometry(0.31, 0.31, 0.03, 32); cap.rotateX(Math.PI / 2); S.add(at(cap, 0, 0.36, w), M.dark); }
      for (const w of [0.6, 1.1]) S.add(at(new THREE.TorusGeometry(0.305, 0.018, 6, 32), 0, 0.36, w), M.alu);
      // caja de conexiones con el cable que entra al módulo
      S.add(at(new RoundedBoxGeometry(0.3, 0.16, 0.34, 2, 0.03), -0.5, 0.14, 0.15), M.dark);
      S.add(tubeGeo(L(-0.5, 0.06, 0.15), L(-0.62, -0.34, 0.6), 0.02, 6), M.black);
    }
  }

  // ── 4 · cubo no giratorio y cojinete del anillo ──
  S.add(latheZ([[0, 8.0], [3.0, 8.0], [4.6, 9.2], [5.6, 10.6], [5.8, 12.0], [5.8, 18.0], [5.6, 19.4], [4.6, 20.8], [3.0, 21.6], [2.1, 22.25], [0, 22.25]], 64), M.mmod);
  S.add(new THREE.TorusGeometry(5.95, 0.22, 12, 96).translate(0, 0, RING_Z - 1.6), M.dark);
  S.add(new THREE.TorusGeometry(5.95, 0.22, 12, 96).translate(0, 0, RING_Z + 1.6), M.dark);
  // hilera de ventanas del cubo (sala de control del puerto)
  S.add(cylZ(5.812, 5.812, 18.6, 19.2, 64, true), winMat);
  // rótulo
  {
    const name = decalTexture([{ text: 'UMBRAL', size: 150, color: '#1b2c4a', weight: 800 }, { text: 'ESTACIÓN ORBITAL · CENIZA · HR 7703', size: 40, color: '#1b2c4a', weight: 600 }], 2048, 320);
    const nm = new THREE.MeshStandardMaterial({ map: name, transparent: true, roughness: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    const g = new THREE.CylinderGeometry(5.82, 5.82, 3.2, 64, 1, true, -0.9, 1.8); g.rotateX(Math.PI / 2); g.translate(0, 0, 11.9);
    S.add(g, nm);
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
  trussLine(-12, 8, 1.8, S);
  // radiadores: dos alas blancas de lado al sol (±Y), con colector y tubos de calor
  for (const sgn of [1, -1]) {
    for (let k = 0; k < 3; k++) {
      const yc = sgn * (6 + k * 6.2);
      S.add(boxGeo(0.08, 6.0, 5.6, V3(0, yc, -2.0)), M.rad);   // de canto en X, envergadura en Y
    }
    S.add(tubeGeo(V3(0, sgn * 1.8, -2), V3(0, sgn * 21.5, -2), 0.12, 10), M.alu);
  }
  // articulación alfa (cojinete grande) entre la celosía interior y la exterior giratoria
  S.add(cylZ(2.6, 2.6, -13.2, -12.0, 48), M.dark);
  S.add(new THREE.TorusGeometry(2.62, 0.12, 8, 64).translate(0, 0, -12.6), M.alu);

  // ── 6 · antenas y equipos del extremo nadir ──
  S.add(cylZ(1.3, 1.6, -15, -13.2, 24), M.mmod);   // base de la celosía exterior (fija al cojinete)

  // brazo robótico plegado junto al nodo: base, dos tramos, codo, muñeca y efector
  {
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
    const lbl = decalTexture([{ text: 'ALBATROS', size: 110, color: '#2a2f38', weight: 800 }, { text: 'CARGA · UMBRAL 07', size: 44, color: '#2a2f38', weight: 600 }], 1024, 256);
    const lm = new THREE.MeshStandardMaterial({ map: lbl, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, roughness: 0.6 });
    const lg = new THREE.CylinderGeometry(1.53, 1.83, 1.4, 32, 1, true, 1.0, 1.1); lg.rotateX(Math.PI / 2); lg.translate(0, 0, 2.2); S.add(at(lg), lm);
  }
  // ── cámaras de seguimiento en postes, antena de banda S y focos de los módulos ──
  {
    const cam = (base: V, dir: V, len: number) => {
      const top = base.clone().addScaledVector(dir, len);
      S.add(tubeGeo(base, top, 0.04, 8), M.alu);
      S.add(boxGeo(0.22, 0.18, 0.32, top.clone().addScaledVector(dir, 0.1)), M.dark);
      S.add(cylZ(0.07, 0.07, 0, 0.08, 16).applyMatrix4(M4(top.clone().addScaledVector(dir, 0.1).add(V3(0, 0, 0.18)), new THREE.Quaternion())), M.glass);
    };
    cam(V3(0, -2.6, 54.6), V3(0, -1, 0.35).normalize(), 1.0);     // mira el puerto desde abajo
    cam(V3(-2.4, 0, 49.6), V3(-1, 0, 0.5).normalize(), 1.4);       // mira la esclusa
    cam(V3(0, 2.25, 36), V3(0, 1, 0), 0.8);
    // antena de banda S en mástil sobre el nodo
    S.add(tubeGeo(V3(1.8, -1.8, 54.4), V3(3.0, -3.0, 55.4), 0.05, 8), M.alu);
    S.add(new THREE.SphereGeometry(0.6, 24, 10, 0, Math.PI * 2, 0, 0.6).applyMatrix4(M4(V3(3.15, -3.15, 55.5), qFrom(V3(0, 1, 0), V3(1, -1, 0.6)))), M.alu);
    // focos de EVA a lo largo de los módulos
    for (const z of [26, 35, 44]) for (const a of [0.8, 3.9]) S.add(boxGeo(0.28, 0.2, 0.2, V3(Math.cos(a) * 2.42, Math.sin(a) * 2.42, z), qZ(a)), M.dark);
  }
  // ── equipos reemplazables en la celosía: cajas grises y doradas, bandejas de cable ──
  {
    const r = rng(808);
    for (let z = -10.5; z < 7; z += 2.4) for (const [x, y] of [[2.0, 0], [-2.0, 0], [0, 2.0], [0, -2.0]] as [number, number][]) {
      if (r() < 0.45) continue;
      const big = r() < 0.4;
      const sx = x ? 0.5 : (big ? 1.4 : 0.9), sy = y ? 0.5 : (big ? 1.4 : 0.9), sz = big ? 1.8 : 1.1, c = V3(x * 1.13, y * 1.13, z);
      const kind = r();
      S.add(new RoundedBoxGeometry(sx, sy, sz, 3, 0.05).translate(c.x, c.y, c.z), kind < 0.3 ? M.mliGold : kind < 0.6 ? M.mli : M.dark);
      // manija de extracción en la cara exterior (las unidades se cambian en EVA o con el brazo)
      const out = V3(Math.sign(x), Math.sign(y), 0), hc = c.clone().addScaledVector(out, (x ? sx : sy) / 2 + 0.06);
      S.add(tubeGeo(hc.clone().add(V3(0, 0, -0.25)), hc.clone().add(V3(0, 0, 0.25)), 0.02, 6), M.gold);
    }
    S.add(new RoundedBoxGeometry(0.25, 0.12, 19.5, 2, 0.03).translate(1.95, 1.4, -2), M.mliGold);   // bandeja de cables con manta
  }

  S.build(group);

  // ── 7 · anillo habitable giratorio (12 módulos poligonales, nodos, 3 rayos con ascensor) ──
  const ring = new THREE.Group(); ring.position.z = RING_Z; group.add(ring);
  const R = new Parts();
  const N = 12;
  const vtx = (i: number) => V3(Math.cos((i / N) * Math.PI * 2) * RING_R, Math.sin((i / N) * Math.PI * 2) * RING_R, 0);
  for (let i = 0; i < N; i++) {
    const a = vtx(i), b = vtx(i + 1), d = b.clone().sub(a), L = d.length();
    const q = qFrom(Z, d);
    // módulo: cilindro con extremos redondeados
    const mod = latheZ([[0, -L / 2 + 2.6], [2.2, -L / 2 + 2.7], [3.1, -L / 2 + 3.4], [3.2, -L / 2 + 4.2], [3.2, L / 2 - 4.2], [3.1, L / 2 - 3.4], [2.2, L / 2 - 2.7], [0, L / 2 - 2.6]], 40);
    mod.applyMatrix4(M4(a.clone().addScaledVector(d, 0.5), q)); R.add(mod, M.mmod);
    // hileras de ojos de buey a lo largo de los dos costados del módulo (caras ±Z del anillo: hacia el puerto y hacia Ceniza)
    for (const th of [Math.PI / 2, -Math.PI / 2]) {
      const win = new THREE.CylinderGeometry(3.214, 3.214, L - 9.4, 8, 1, true, th - 0.17, 0.34);   // franja de 1,1 m de alto
      win.rotateX(Math.PI / 2);
      win.applyMatrix4(M4(a.clone().addScaledVector(d, 0.5), q)); R.add(win, winRingMat);
    }
    for (const z of [-L / 2 + 4.2, L / 2 - 4.2]) { const t = new THREE.TorusGeometry(3.23, 0.07, 8, 48); t.applyMatrix4(M4(a.clone().addScaledVector(d, 0.5 + z / L), q)); R.add(t, M.alu); }
    // panel radiador apoyado en la cara exterior del módulo (lejos del eje), en el plano largo × eje del anillo
    { const out = a.clone().add(b).multiplyScalar(0.5).normalize(); const pc = a.clone().addScaledVector(d, 0.5).addScaledVector(out, 3.23);
      const g = new THREE.BoxGeometry(L - 10, 1.5, 0.06); g.applyMatrix4(M4(pc, new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(d.clone().normalize(), Z, out)))); R.add(g, M.radDark); }
    // nodo esférico en cada vértice del polígono, con su anillo de unión
    R.add(new THREE.SphereGeometry(3.7, 32, 20).translate(a.x, a.y, a.z), M.beta);
    const nr = new THREE.TorusGeometry(3.4, 0.12, 8, 48); nr.applyMatrix4(M4(a, qFrom(Z, a.clone().normalize()))); R.add(nr, M.dark);
  }
  // rayos presurizados (3) con carcasa del ascensor y rieles
  for (let k = 0; k < 3; k++) {
    const ang = (k / 3) * Math.PI * 2 + Math.PI / N, dir = V3(Math.cos(ang), Math.sin(ang), 0);
    const p0 = dir.clone().multiplyScalar(5.6), p1 = dir.clone().multiplyScalar(RING_R - 3.4);
    R.add(tubeGeo(p0, p1, 1.25, 32), M.mli);
    for (let s = 0.15; s < 0.95; s += 0.14) { const p = p0.clone().lerp(p1, s); const t = new THREE.TorusGeometry(1.3, 0.06, 6, 32); t.applyMatrix4(M4(p, qFrom(Z, dir))); R.add(t, M.alu); }
    const side = V3(-dir.y, dir.x, 0);
    for (const sg of [1, -1]) R.add(tubeGeo(p0.clone().addScaledVector(side, sg * 1.45), p1.clone().addScaledVector(side, sg * 1.45), 0.08, 8), M.truss);
    // collar en el cubo giratorio
    R.add(cylZ(6.0, 6.0, -1.3, 1.3, 64, true), M.dark);
  }
  R.build(ring);
  // rótulo en el anillo (en dos módulos opuestos)
  {
    const name = decalTexture([{ text: 'UMBRAL', size: 170, color: '#1b2c4a', weight: 800 }], 2048, 256);
    const nm = new THREE.MeshStandardMaterial({ map: name, transparent: true, roughness: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    for (const i of [1, 7]) {
      const a = vtx(i), b = vtx(i + 1), d = b.clone().sub(a);
      const g = new THREE.PlaneGeometry(9, 1.6);
      // sobre la cara +Z del módulo (la que mira al puerto), a lo largo del módulo
      const mid = a.clone().addScaledVector(d, 0.5);
      g.applyMatrix4(M4(mid.clone().add(V3(0, 0, 3.22)), new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(d.clone().normalize(), V3(0, 0, 1).cross(d.clone().normalize()), Z))));
      const m = new THREE.Mesh(g, nm); ring.add(m);
    }
  }

  // ── 8 · celosía exterior giratoria (alfa) con cuatro alas solares (beta) ──
  const alpha = new THREE.Group(); group.add(alpha);
  const A = new Parts();
  trussLine(-46, -15, 1.6, A);
  A.add(cylZ(1.0, 1.0, -48, -46, 24), M.mmod);
  // antena de alta ganancia en el extremo
  A.add(new THREE.SphereGeometry(1.7, 32, 12, 0, Math.PI * 2, 0, 0.55).rotateX(-Math.PI / 2).translate(0, 0, -49.6), M.alu);
  A.add(tubeGeo(V3(0, 0, -48), V3(0, 0, -49.3), 0.08), M.alu);
  A.build(alpha);
  const wings: THREE.Group[] = [];
  const wingW = 11, wingL = 34;
  for (const zc of [-22, -39]) for (const sgn of [1, -1]) {
    const w = new THREE.Group(); w.position.set(sgn * 2.2, 0, zc); alpha.add(w); wings.push(w);
    const P = new Parts();
    // cardán beta + mástil telescópico + dos mantas de celdas a los lados del mástil
    P.add(cylZ(0.6, 0.6, -0.5, 0.5, 24).applyMatrix4(M4(V3(sgn * 0.5, 0, 0), qFrom(Z, V3(1, 0, 0)))), M.dark);
    P.add(tubeGeo(V3(sgn * 1.0, 0, 0), V3(sgn * (wingL + 1.5), 0, 0), 0.14, 10), M.truss);
    for (const sz of [1, -1]) {
      const blanket = new THREE.PlaneGeometry(wingL, wingW / 2 - 0.3);
      blanket.applyMatrix4(M4(V3(sgn * (1.5 + wingL / 2), 0, sz * (wingW / 4 + 0.15)), new THREE.Quaternion().setFromAxisAngle(V3(1, 0, 0), -Math.PI / 2)));
      P.add(blanket, M.solar);
      // marco y cables tensores de la manta
      const zc0 = sz * (wingW / 4 + 0.15), half = wingW / 4 - 0.15;
      for (const dz of [-half, half]) P.add(boxGeo(wingL, 0.06, 0.06, V3(sgn * (1.5 + wingL / 2), 0, zc0 + dz)), M.truss);
      for (let k = 1; k < 8; k++) P.add(boxGeo(0.04, 0.04, half * 2, V3(sgn * (1.5 + wingL * k / 8), 0.02, zc0)), M.truss);
      // caja de estiba en la punta y en la raíz
      P.add(boxGeo(0.4, 0.3, wingW / 2 - 0.2, V3(sgn * (wingL + 1.6), 0, sz * (wingW / 4 + 0.15))), M.solarBack);
      P.add(boxGeo(0.4, 0.3, wingW / 2 - 0.2, V3(sgn * 1.4, 0, sz * (wingW / 4 + 0.15))), M.solarBack);
    }
    P.build(w, false);
  }

  // ── 9 · luces: acople (inundación y alineación), navegación, estroboscópicas ──
  const glowTex = (() => { const { c, x } = canvas(64, 64); const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = gr; x.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();
  const lights: { s: THREE.Sprite; kind: 'steady' | 'strobe' | 'pulse' | 'chase'; phase: number; size: number; parent: THREE.Object3D }[] = [];
  const lamp = (p: V, color: number, kind: 'steady' | 'strobe' | 'pulse' | 'chase', size: number, parent: THREE.Object3D = group, phase = 0) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    s.position.copy(p); s.scale.setScalar(size); parent.add(s);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), new THREE.MeshBasicMaterial({ color, toneMapped: false })); bulb.position.copy(p); parent.add(bulb);
    lights.push({ s, kind, phase, size, parent });
  };
  // luces de alineación del puerto: verdes fijas a los lados, blancas pulsantes arriba y abajo
  for (const [x, y, c, k] of [[1.3, 0, 0x5cff8a, 'steady'], [-1.3, 0, 0x5cff8a, 'steady'], [0, 1.3, 0xffffff, 'pulse'], [0, -1.3, 0xffffff, 'pulse']] as [number, number, number, 'steady' | 'pulse'][]) lamp(V3(x, y, PORT_Z - 0.5), c, k, 0.32);
  // luces de corredor: ocho alrededor del adaptador que se encienden en secuencia (guía visual de aproximación)
  for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; lamp(V3(Math.cos(a) * 1.22, Math.sin(a) * 1.22, PORT_Z - 0.72), 0x9fd8ff, 'chase', 0.22, group, i); }
  // focos que iluminan el puerto y el blanco (luz real sobre la geometría)
  for (const sgn of [1, -1]) {
    const spot = new THREE.SpotLight(0xfff0dd, 60, 40, 0.5, 0.6, 1.6);
    spot.position.set(sgn * 2.4, 2.0, 55.6); spot.target.position.set(0, 0, PORT_Z + 2); group.add(spot, spot.target);
    S.add(boxGeo(0.3, 0.3, 0.25, V3(sgn * 2.4, 2.0, 55.6)), M.dark);
  }
  S.build(group);
  // navegación en el anillo (gira con él) y estroboscópicas en las puntas de las alas
  lamp(V3(RING_R + 3.75, 0, 0), 0xff2a1a, 'steady', 1.3, ring); lamp(V3(-RING_R - 3.75, 0, 0), 0x2aff5a, 'steady', 1.3, ring);
  for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2; lamp(V3(Math.cos(a) * (RING_R + 3.75), Math.sin(a) * (RING_R + 3.75), 0), 0xffffff, 'strobe', 2.0, ring, i * 0.13); }
  wings.forEach((w, i) => lamp(V3((i % 2 ? -1 : 1) * (wingL + 2.0), 0, 0), 0xffffff, 'strobe', 2.4, w, 0.5 + i * 0.07));
  lamp(V3(0, 0, -50.5), 0xff3020, 'pulse', 1.6, alpha, 0.3);

  // ── materiales que reflejan el entorno ──
  const ENV_K = new Map<THREE.Material, number>([[M.alu, 1.0], [M.dark, 0.8], [M.truss, 0.9], [M.gold, 1.0], [M.mli, 1.0], [M.mliGold, 1.1], [M.glass, 1.6], [M.solar, 1.4], [M.mmod, 0.4], [M.hull, 0.35], [M.rad, 0.4]]);
  const allMats = new Set<THREE.Material>();
  group.traverse(o => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m && (o as THREE.Mesh).isMesh) allMats.add(m); });

  // seguimiento de la estrella: alfa (giro de la celosía exterior) y beta (inclinación de cada ala)
  let alphaA = 0, betaA = 0;
  const tmp = new THREE.Vector3();
  return {
    group,
    update(t: number, now: number, sun: THREE.Vector3 | null) {
      ring.rotation.z = (t * RING_OMEGA) % (Math.PI * 2);
      if (sun) {
        // alfa: el eje de las alas (X') perpendicular a la proyección del sol en el plano XY; beta: inclinar hacia el sol
        const aT = Math.atan2(sun.y, sun.x) - Math.PI / 2;
        let da = aT - alphaA; da = Math.atan2(Math.sin(da), Math.cos(da)); alphaA += da * 0.02;
        tmp.copy(sun).applyAxisAngle(Z, -alphaA);
        const bT = Math.atan2(tmp.z, tmp.y);
        let db = bT - betaA; db = Math.atan2(Math.sin(db), Math.cos(db)); betaA += db * 0.02;
      }
      alpha.rotation.z = alphaA;
      for (const w of wings) w.rotation.x = betaA;
      for (const l of lights) {
        const on = l.kind === 'chase' ? (Math.floor(now * 10) % 8 === l.phase ? 1 : 0.12) : l.kind === 'steady' ? 1 : l.kind === 'pulse' ? 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(now * 3 + l.phase * 10)) : (((now + l.phase) % 1.5) < 0.09 ? 1 : 0);
        l.s.material.opacity = on;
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

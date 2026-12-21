// Cabina de las naves: geometría procedural en el marco de la nave, con origen en los ojos del piloto. La Golondrina
// tiene parabrisas facetado y tablero recto; la Albatros, bóveda en arco y tablero envolvente (albatrosShell.ts); la
// Hornero, cubierta de vuelo de vidrios planos (horneroShell.ts) y tablero propio (horneroDeck.ts). Las pantallas, los
// mandos y las consolas son los mismos en las tres; en la Hornero cambian de lugar y de forma.
// Ejes: +X adelante, +Y izquierda, +Z arriba (mismo marco que la nave). Unidades: metros, persona sentada.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { CockpitMaterials } from './materials.ts';
import { makeMaterials } from './materials.ts';
import { filletPath, sweepMember, sealMember, castNode, gusset, memberFrame } from './structure.ts';
import type { SweepOpts } from './structure.ts';
import { glassSmudgeTexture, paneReflector } from './glass.ts';
import type { Reflector } from 'three/addons/objects/Reflector.js';
import { mergeStatic } from '../merge.ts';
import { addCabinDetails } from './details.ts';
import { addCabinLife } from './cabinLife.ts';
import { lampColor, LAMP_K } from '../artificialLight.ts';
import type { CabinLife } from './cabinLife.ts';
import { albatrosTones, albatrosGlass, albatrosFrames, albatrosHull, albatrosHood, octagonBezel, albatrosWindshieldRefs } from './albatrosShell.ts';
import type { ShellCtx } from './albatrosShell.ts';
import { horneroTones, horneroGlass, horneroFrames, horneroHull, horneroWindshieldRefs, horneroRoofZ } from './horneroShell.ts';
import { horneroDeck, horneroOverhead } from './horneroDeck.ts';
import type { DeckKit, HorneroDeck, Plane } from './horneroDeck.ts';

type V = THREE.Vector3;
const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const Z = V3(0, 0, 1);

/** UV proyectadas por caja, en metros (1 unidad = 0,5 m): las texturas de material (granulado, cepillado, trama)
 *  conservan su escala real en losas largas y finas en lugar de estirarse con la pieza. */
function boxUV(geo: THREE.BufferGeometry, k = 2): THREE.BufferGeometry {
  const p = geo.attributes.position, n = geo.attributes.normal, uv = geo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    if (ax >= ay && ax >= az) uv.setXY(i, p.getY(i) * k, p.getZ(i) * k);
    else if (ay >= az) uv.setXY(i, p.getX(i) * k, p.getZ(i) * k);
    else uv.setXY(i, p.getX(i) * k, p.getY(i) * k);
  }
  uv.needsUpdate = true;
  return geo;
}
/** Caja redondeada con UV en metros. */
const rbox = (w: number, h: number, d: number, seg?: number, r?: number) => boxUV(new RoundedBoxGeometry(w, h, d, seg, r));

/** Tecla de un panel táctil o celda de un anunciador (coordenadas en píxeles del lienzo). */
export interface TouchKey { id: string; act: string; v: string; label: string; x: number; y: number; w: number; h: number; color: string; group?: string; /** Atajo de teclado equivalente. */ hint?: string }
export interface Screen {
  id: string; canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; tex: THREE.CanvasTexture;
  mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; w: number; h: number;
  /** Encendido (0…1) que decide la simulación (bus eléctrico) y secuencia de arranque. */
  power: number; bootAt: number; lastDraw: number; center: V; normal: V;
  /** Paneles táctiles y anunciadores. */
  keys?: TouchKey[]; kind?: 'touch' | 'ann'; hover?: string | null; r?: V; u?: V;
  /** Última pulsación (destello de confirmación). */
  pressed?: { id: string; t: number };
  /** Firma del contenido dibujado la última vez (paneles táctiles y anunciadores): igual → no se redibuja ni se sube. */
  contentKey?: string;
  /** Al ras de un vidrio negro continuo: el contenido se dibuja sobre su mismo negro, sin placa ni marco propios. */
  flush?: boolean;
}
export interface Control {
  id: string; act: string; v: string; label: string; mesh: THREE.Object3D; cap: THREE.Mesh | null;
  capMat: THREE.MeshStandardMaterial | null; legMat?: THREE.MeshBasicMaterial; kind: 'button' | 'toggle' | 'guarded' | 'lever' | 'stick';
  lit: boolean; color: THREE.Color; lever?: THREE.Object3D; cover?: THREE.Object3D; pos: V;
}
export interface SunFilm { mat: THREE.MeshBasicMaterial; center: V; r: V; n: V; w: number; k: number }
export interface Lamp { id: string; mat: THREE.MeshBasicMaterial; color: THREE.Color; on: boolean; blink: boolean; pos: V; /** Brillo apagado (retroiluminación de la leyenda); por omisión 0,1 con energía. */ idle?: number; /** Brillo apagado con energía (teclas retroiluminadas). */ powIdle?: number; /** Luz de cabina: de noche, roja y tenue. */ cabin?: boolean }
export interface ConsoleAnchor { id: string; pos: V; right: V; up: V; normal: V; widthM: number; heightM: number }

export interface CockpitModel {
  group: THREE.Group;
  screens: Map<string, Screen>;
  controls: Control[];
  lamps: Map<string, Lamp>;
  anchors: Map<string, ConsoleAnchor>;
  /** Pose desplegada de las consolas móviles (ciencia) y su brazo articulado. */
  deployed: Map<string, ConsoleAnchor>;
  sciArm: { bezel: THREE.Mesh; arm: THREE.Mesh; pivot: V };
  interiorLights: {
    flood: THREE.PointLight[]; warn: THREE.PointLight; warp: THREE.PointLight; screenGlow: THREE.PointLight[];
    /** Luz de tablero bajo el labio de la visera (baña la fascia y las pantallas). */ panel: THREE.SpotLight;
    /** El parabrisas como emisor: la luz del planeta o la luna que lo llena entra y rebota en la visera, el asiento y los marcos. */
    window: THREE.PointLight;
    /** Luz de lectura del techo (cabina): cono cálido sobre la visera, el tablero y los apoyabrazos. */
    map: THREE.SpotLight;
  };
  throttleLever: THREE.Object3D; stick: THREE.Object3D;
  /** Parasol enrollable: lámina ahumada que baja desde el arco superior del parabrisas. */
  visor: { film: THREE.Mesh; bar: THREE.Object3D; top: V; down: V; n: V; width: number; length: number };
  /** Segmentos luminosos del módulo de empuje (empuje solicitado) y anillo del botón del pulgar. */
  throttleLeds: THREE.MeshBasicMaterial[]; thumbMat: THREE.MeshBasicMaterial;
  mats: CockpitMaterials;
  pickables: THREE.Object3D[];
  /** Capas del parabrisas: polvo (contraluz) y reflejo de pantallas. */
  glassFx: { dust: THREE.MeshBasicMaterial; smudge: THREE.MeshBasicMaterial; frost: THREE.MeshStandardMaterial; mirrors: Reflector[]; mirrorFront: Reflector; screenGhosts: THREE.MeshBasicMaterial[] };
  /** Luminarias del techo y franjas del piso (su brillo sigue a la luz de cabina). */
  cabinFx: { domeMat: THREE.MeshStandardMaterial; floorGlow: THREE.MeshBasicMaterial; relabel: (model: string) => void };
  /** Objetos que responden al estado de la nave (lapicera, bolsa, cinta, dosímetro, instrumentos de respaldo). */
  life: CabinLife;
  /** Sección de los tanques desmontables en el panel del techo (Albatros): grupo, lámparas por par y rotulación. */
  tankPanel: { group: THREE.Group; lamps: THREE.MeshBasicMaterial[]; frames: THREE.Mesh[]; setModel(model: string): void };
  /** Películas antirreflejo de pantallas y paneles (brillo según el sol que las alcanza). */
  films: SunFilm[];
  /** Luz de cada pantalla principal sobre su marco y la consola (color y brillo los fija la cabina). */
  spills: { id: string; mats: THREE.MeshBasicMaterial[] }[];
  /** Tira de luz de cortesía bajo el casete del parasol: [difusor, resplandor]. */
  courtesy: THREE.MeshBasicMaterial[];
  /** Perilla de brillo de las pantallas (Hornero): cada clic pasa al nivel siguiente. */
  knob: Control | null;
}

function orient(obj: THREE.Object3D, r: V, u: V, n: V, pos: V) {
  const m = new THREE.Matrix4().makeBasis(r, u, n);
  obj.quaternion.setFromRotationMatrix(m);
  obj.position.copy(pos);
}

export function buildCockpit(ship = 'golondrina'): CockpitModel {
  const ALB = ship === 'albatros', HOR = ship === 'hornero';
  const M = makeMaterials();
  if (ALB) albatrosTones(M);
  if (HOR) horneroTones(M);
  const g = new THREE.Group();
  g.name = 'cockpit';
  let deck: HorneroDeck | null = null;
  const screens = new Map<string, Screen>();
  const controls: Control[] = [];
  const lamps = new Map<string, Lamp>();
  const anchors = new Map<string, ConsoleAnchor>();
  const pickables: THREE.Object3D[] = [];
  const tankGroup = new THREE.Group(), tankLamps: THREE.MeshBasicMaterial[] = [], tankFrames: THREE.Mesh[] = [];
  let overheadTex: THREE.CanvasTexture | null = null;
  const bolts: { p: V; n: V }[] = [];
  /** Piezas que no aparecen en los reflejos de los vidrios. */
  const noReflect: THREE.Object3D[] = [];

  const add = (o: THREE.Object3D, cast = true, recv = true) => { o.traverse(c => { if ((c as THREE.Mesh).isMesh) { c.castShadow = cast; c.receiveShadow = recv; } }); g.add(o); return o; };

  /** Viga biselada entre dos puntos (marcos, rieles). */
  const beam = (a: V, b: V, w: number, t: number, mat: THREE.Material, up: V = Z, boltsEvery = 0) => {
    const d = new THREE.Vector3().subVectors(b, a);
    const L = d.length();
    const x = d.clone().normalize();
    let zz = up.clone().sub(x.clone().multiplyScalar(up.dot(x)));
    if (zz.lengthSq() < 1e-6) zz = V3(0, 1, 0);
    zz.normalize();
    const y = new THREE.Vector3().crossVectors(zz, x);
    const m = new THREE.Mesh(rbox(L, w, t, 2, Math.min(w, t) * 0.3), mat);
    orient(m, x, y, zz, a.clone().add(b).multiplyScalar(0.5));
    add(m);
    if (boltsEvery > 0) for (let s = boltsEvery / 2; s < L; s += boltsEvery) bolts.push({ p: a.clone().add(x.clone().multiplyScalar(s)).add(zz.clone().multiplyScalar(t / 2 + 0.001)), n: zz.clone() });
    return m;
  };

  /** Losa con orientación dada: ancho sobre `r`, alto sobre `u`, espesor hacia −n desde la cara. */
  const slab = (center: V, r: V, u: V, n: V, w: number, h: number, t: number, mat: THREE.Material, radius = 0.01) => {
    const m = new THREE.Mesh(rbox(w, h, t, 2, Math.min(radius, t * 0.45, w * 0.45, h * 0.45)), mat);
    orient(m, r, u, n, center.clone().add(n.clone().multiplyScalar(-t / 2)));
    add(m);
    return m;
  };

  /** Cuadrilátero de cristal entre cuatro esquinas. */
  const glassQuad = (a: V, b: V, c: V, d: V) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([a, b, c, a, c, d].flatMap(p => [p.x, p.y, p.z]), 3));
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, M.glass);
    m.renderOrder = 5;
    g.add(m);
  };

  /** Capa sobre un cristal (polvo, reflejos), desplazada levemente hacia el interior. */
  const glassLayer = (a: V, b: V, c: V, d: V, mat: THREE.Material, inset = 0.004, uv: [number, number, number, number] = [0, 0, 1, 1]) => {
    const toEye = (q: V) => q.clone().add(q.clone().multiplyScalar(-1).normalize().multiplyScalar(inset));
    const P = [a, b, c, d].map(toEye);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([P[0], P[1], P[2], P[0], P[2], P[3]].flatMap(q => [q.x, q.y, q.z]), 3));
    const [u0, v0, u1, v1] = uv;
    geo.setAttribute('uv', new THREE.Float32BufferAttribute([u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1], 2));
    const m = new THREE.Mesh(geo, mat);
    m.renderOrder = 6;
    g.add(m);
  };

  /** Placa con texto grabado y retroiluminado. */
  const label = (text: string, center: V, r: V, u: V, n: V, w: number, h: number, color = '#c3ccd5', size = 0.7) => {
    const c = document.createElement('canvas');
    const px = 256; c.width = px; c.height = Math.max(16, Math.round(px * h / w));
    const x = c.getContext('2d')!;
    x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height);
    x.fillStyle = color; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.font = `600 ${Math.round(c.height * size)}px "Segoe UI", system-ui, sans-serif`;
    x.fillText(text, c.width / 2, c.height / 2 + 1);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    const mat = new THREE.MeshStandardMaterial({ color: 0x0c0d0f, roughness: 0.8, metalness: 0.1, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.55, transparent: true, alphaMap: tex });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    orient(m, r, u, n, center.clone().add(n.clone().multiplyScalar(0.0012)));
    g.add(m);
    return m;
  };

  /** Sombra de contacto (oclusión ambiental falsa): rectángulo suave y oscuro apoyado sobre una cara, alrededor o
   *  debajo de una pieza que sobresale. `k` = opacidad del centro. Comparte textura; se fusiona por material. */
  const aoMats = new Map<number, THREE.MeshBasicMaterial>();
  const ao = (center: V, r: V, u: V, n: V, w: number, h: number, k = 0.55, lift = 0.0009) => {
    const kk = Math.round(k * 20) / 20;
    let mat = aoMats.get(kk);
    if (!mat) { mat = new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: aoTexture(), transparent: true, opacity: kk, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }); aoMats.set(kk, mat); }
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    orient(m, r, u, n, center.clone().addScaledVector(n, lift));
    m.renderOrder = 1; m.raycast = () => {};
    g.add(m);
    return m;
  };

  const screenGlass = new THREE.MeshPhysicalMaterial({ color: 0x9fb4c8, transparent: true, opacity: 0.06, roughness: 0.08, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.04, depthWrite: false });
  /** Pantalla integrada: marco + vidrio emisivo con textura dinámica. */
  // película antirreflejo mate sobre pantallas y paneles táctiles: cuando el sol le da de lleno dispersa su luz y
  // "lava" la imagen (menos contraste). Su brillo lo calcula la cabina: incidencia × fracción de la pantalla que el
  // sol alcanza (rayos contra la estructura), así la visera y los marcos la protegen como en la realidad.
  const films: SunFilm[] = [];
  const sunFilm = (center: V, r: V, u: V, n: V, wm: number, hm: number, off: number) => {
    const mat = new THREE.MeshBasicMaterial({ color: 0xf2f5f8, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const f = new THREE.Mesh(new THREE.PlaneGeometry(wm, hm), mat);
    orient(f, r, u, n, center.clone().add(n.clone().multiplyScalar(off)));
    f.renderOrder = 3; f.raycast = () => {};
    g.add(f);
    films.push({ mat, center: center.clone().addScaledVector(n, off + 0.004), r: r.clone(), n: n.clone(), w: wm, k: 0 });
  };
  const spills: { id: string; mats: THREE.MeshBasicMaterial[] }[] = [];
  const screen = (id: string, center: V, r: V, u: V, n: V, wm: number, hm: number, pxW: number, spill = false, flush = false) => {
    if (!flush) {
      slab(center.clone().add(n.clone().multiplyScalar(0.004)), r, u, n, wm + 0.026, hm + 0.026, 0.02, M.bezel, 0.006);
      // marco mecanizado: bisel real (chaflán redondeado) que sobresale 1 cm y deja el vidrio hundido
      const fr = new THREE.Mesh(bevelFrame(wm, hm, 0.0125, 0.007), M.bezel);
      orient(fr, r, u, n, center.clone().addScaledVector(n, 0.0035)); add(fr);
      ao(center, r, u, n, wm + 0.07, hm + 0.06, 0.6);   // sombra de contacto del marco sobre la consola
    }
    // sombra interior del marco sobre el vidrio (más marcada arriba) y viñeta del panel
    const inner = new THREE.Mesh(new THREE.PlaneGeometry(wm, hm), innerShadowMat());
    orient(inner, r, u, n, center.clone().addScaledVector(n, 0.0051)); inner.renderOrder = 3; inner.raycast = () => {}; g.add(inner);
    // reflejo tenue del vidrio: una banda diagonal y el techo claro arriba (no es una calcomanía plana)
    const sheen = new THREE.Mesh(new THREE.PlaneGeometry(wm, hm), sheenMat());
    orient(sheen, r, u, n, center.clone().addScaledVector(n, 0.0066)); sheen.renderOrder = 5; sheen.raycast = () => {}; g.add(sheen);
    const pxH = Math.round(pxW * hm / wm);
    const canvas = document.createElement('canvas'); canvas.width = pxW; canvas.height = pxH;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, pxW, pxH);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter;
    const mat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, color: 0x000000 });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(wm, hm), mat);
    orient(mesh, r, u, n, center.clone().add(n.clone().multiplyScalar(0.0045)));
    mesh.userData.screen = id;
    g.add(mesh);
    pickables.push(mesh);
    screens.set(id, { id, canvas, ctx, tex, mesh, mat, w: pxW, h: pxH, power: 0, bootAt: 0, lastDraw: -1, center: center.clone(), normal: n.clone(), flush });
    // vidrio frontal de la pantalla: casi transparente, capta reflejos especulares de la luz (no es una calcomanía)
    const glassFront = new THREE.Mesh(new THREE.PlaneGeometry(wm + 0.004, hm + 0.004), screenGlass);
    orient(glassFront, r, u, n, center.clone().add(n.clone().multiplyScalar(0.0062)));
    sunFilm(center, r, u, n, wm, hm, 0.0055);
    glassFront.renderOrder = 4; g.add(glassFront);
    // luz de la propia pantalla sobre su marco y la consola: el bisel interior se tiñe del color de lo que muestra y un
    // velo tenue se derrama sobre la cara de la consola (debajo del marco, que lo tapa donde corresponde). Su color y
    // brillo los fija la cabina con el color medio medido de la pantalla.
    if (spill && flush) spills.push({ id, mats: [] });   // vidrio continuo: no hay marco que teñir
    else if (spill) {
      const mk = (tex: THREE.Texture) => new THREE.MeshBasicMaterial({ map: tex, color: 0x000000, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
      const mb = mk(spillTexture(wm, hm, 0.03, 0.0065, 0.5)), mc = mk(spillTexture(wm, hm, 0.1, 0.042, 0.9));
      const cb = new THREE.Mesh(new THREE.PlaneGeometry(wm + 0.06, hm + 0.06), mb);
      orient(cb, r, u, n, center.clone().addScaledVector(n, 0.01445)); cb.renderOrder = 2; cb.raycast = () => {}; g.add(cb);
      const cc = new THREE.Mesh(new THREE.PlaneGeometry(wm + 0.2, hm + 0.2), mc);
      orient(cc, r, u, n, center.clone().addScaledVector(n, 0.0009)); cc.renderOrder = 2; cc.raycast = () => {}; g.add(cc);
      spills.push({ id, mats: [mb, mc] });
    }
    // tornillos del marco
    if (!flush) for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) bolts.push({ p: center.clone().add(r.clone().multiplyScalar(su * (wm / 2 + 0.008))).add(u.clone().multiplyScalar(sv * (hm / 2 + 0.008))).add(n.clone().multiplyScalar(0.0045)), n: n.clone() });
  };

  /** Panel táctil de vidrio a ras de la consola: teclas virtuales dibujadas en una textura dinámica. */
  const touch = (id: string, kind: 'touch' | 'ann', center: V, r: V, u: V, n: V, wm: number, hm: number, pxW: number, keys: TouchKey[], flush = false) => {
    // marco fino de aluminio anodizado oscuro, casi al ras
    if (!flush) slab(center.clone().add(n.clone().multiplyScalar(0.0025)), r, u, n, wm + 0.008, hm + 0.008, 0.006, M.bezel, 0.003);
    const pxH = Math.round(pxW * hm / wm);
    const canvas = document.createElement('canvas'); canvas.width = pxW; canvas.height = pxH;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, pxW, pxH);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; tex.minFilter = THREE.LinearMipmapLinearFilter;
    const mat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, color: 0x000000 });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(wm, hm), mat);
    orient(mesh, r, u, n, center.clone().add(n.clone().multiplyScalar(0.003)));
    mesh.userData.screen = id;
    g.add(mesh);
    if (kind === 'touch') pickables.push(mesh);
    sunFilm(center, r, u, n, wm, hm, 0.0038);
    screens.set(id, { id, canvas, ctx, tex, mesh, mat, w: pxW, h: pxH, power: 0, bootAt: 0, lastDraw: -1, center: center.clone(), normal: n.clone(), keys, kind, hover: null, r: r.clone(), u: u.clone(), flush });
  };

  /** Pulsador físico moderno: tapa de vidrio negro casi al ras, leyenda retroiluminada sólo en la cara frontal. */
  const button = (id: string, act: string, v: string, text: string, center: V, r: V, u: V, n: V, w = 0.034, h = 0.022, color = 0xffb347) => {
    slab(center.clone().add(n.clone().multiplyScalar(0.002)), r, u, n, w + 0.005, h + 0.005, 0.004, M.bezel, 0.002);
    const capMat = new THREE.MeshStandardMaterial({ color: 0x0b0c0e, roughness: 0.18, metalness: 0.2 });
    const cap = new THREE.Mesh(rbox(w, h, 0.004, 2, 0.0015), capMat);
    orient(cap, r, u, n, center.clone().add(n.clone().multiplyScalar(0.004)));
    cap.userData.control = id;
    add(cap, true, true);
    pickables.push(cap);
    // leyenda: plano en la cara frontal (no se repite en los cantos)
    const c = document.createElement('canvas'); c.width = 256; c.height = Math.round(256 * h / w);
    const x = c.getContext('2d')!;
    x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height);
    x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle';
    let bfs = Math.round(c.height * 0.42);
    const setBF = () => { x.font = `600 ${bfs}px "Segoe UI", system-ui, sans-serif`; };
    setBF();
    while (bfs > 8 && x.measureText(text).width > c.width * 0.88) { bfs--; setBF(); }
    x.fillText(text, c.width / 2, c.height * 0.44);
    x.fillRect(c.width * 0.3, c.height * 0.8, c.width * 0.4, Math.max(2, c.height * 0.06)); // barra de estado
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    const legMat = new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(color).multiplyScalar(0.25), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const leg = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.94, h * 0.9), legMat);
    orient(leg, r, u, n, center.clone().add(n.clone().multiplyScalar(0.0062)));
    leg.userData.control = id;
    g.add(leg);
    controls.push({ id, act, v, label: text, mesh: cap, cap, capMat, legMat, kind: 'button', lit: false, color: new THREE.Color(color), pos: center.clone() });
  };

  /** Pulsador protegido por tapa de policarbonato (desacople, formación del campo, aborto). */
  const guarded = (id: string, act: string, v: string, text: string, center: V, r: V, u: V, n: V, color: number) => {
    // marco con franja de advertencia fina (no un bloque pintado)
    slab(center.clone().add(n.clone().multiplyScalar(0.0008)), r, u, n, 0.062, 0.05, 0.0016, HOR ? M.aluminum : M.stripeYellow, 0.003);
    slab(center.clone().add(n.clone().multiplyScalar(0.0012)), r, u, n, 0.054, 0.042, 0.0016, M.bezel, 0.003);
    button(id, act, v, text, center, r, u, n, 0.046, 0.032, color);
    const ctl = controls[controls.length - 1];
    ctl.kind = 'guarded';
    const hinge = new THREE.Group();
    orient(hinge, r, u, n, center.clone().add(u.clone().multiplyScalar(0.022)).add(n.clone().multiplyScalar(0.011)));
    const cover = new THREE.Mesh(rbox(0.054, 0.042, 0.009, 2, 0.003), M.redGuard);
    cover.position.set(0, -0.021, 0);
    hinge.add(cover);
    add(hinge, false, false);
    ctl.cover = hinge;
  };

  /** Lámpara-pulsador de aviso maestro (leyenda sólo en la cara frontal). */
  const lamp = (id: string, text: string, center: V, r: V, u: V, n: V, color: number, w = 0.05, h = 0.022) => {
    const body = new THREE.Mesh(rbox(w, h, 0.004, 2, 0.0015), new THREE.MeshStandardMaterial({ color: 0x0b0c0e, roughness: 0.18, metalness: 0.2 }));
    orient(body, r, u, n, center.clone().add(n.clone().multiplyScalar(0.002)));
    add(body);
    const c = document.createElement('canvas'); c.width = 256; c.height = Math.round(256 * h / w);
    const x = c.getContext('2d')!;
    x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height);
    x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle';
    let fsz = Math.round(c.height * 0.46);
    const setF = () => { x.font = `700 ${fsz}px "Segoe UI", system-ui, sans-serif`; };
    setF();
    while (fsz > 8 && x.measureText(text).width > c.width * 0.9) { fsz--; setF(); }
    x.fillText(text, c.width / 2, c.height / 2 + 1);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(color).multiplyScalar(0.12), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.96, h * 0.9), mat);
    orient(m, r, u, n, center.clone().add(n.clone().multiplyScalar(0.0042)));
    g.add(m);
    lamps.set(id, { id, mat, color: new THREE.Color(color), on: false, blink: false, pos: center.clone() });
    return body;
  };

  // ════════════════════════════ ESTRUCTURA ════════════════════════════
  // Parabrisas: base oculta bajo la visera, parantes A, arco superior, laterales y techo vidriado.
  const W = {
    baseL: V3(1.15, 0.92, -0.40), baseR: V3(1.15, -0.92, -0.40),
    topL: V3(0.80, 0.82, 0.33), topR: V3(0.80, -0.82, 0.33), topC: V3(0.82, 0, 0.36),
    roofL: V3(-0.08, 0.70, 0.60), roofR: V3(-0.08, -0.70, 0.60), roofC: V3(-0.06, 0, 0.64),
    sideBL: V3(-0.22, 1.00, -0.30), sideBR: V3(-0.22, -1.00, -0.30),
    sillL: V3(0.95, 1.00, -0.33), sillR: V3(0.95, -1.00, -0.33),
  };
  // capas del vidrio: polvo, marcas y bordes oscurecidos (casi invisibles, se encienden a contraluz), escarcha (en la
  // cara interior si la cabina se enfría: calefacción de los vidrios sin energía, falla térmica) y manchas (huellas,
  // roces, gotas secas y vetas de limpieza; cada vidrio usa otra zona de la textura)
  const dustMat = new THREE.MeshBasicMaterial({ map: glassDustTexture(), transparent: true, opacity: 0.02, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
  const frostMat = new THREE.MeshStandardMaterial({ map: glassFrostTexture(), transparent: true, opacity: 0, depthWrite: false, roughness: 0.9, metalness: 0, side: THREE.DoubleSide });
  const smudgeTex = glassSmudgeTexture();
  const smudgeMat = new THREE.MeshBasicMaterial({ map: smudgeTex, transparent: true, opacity: 0.05, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
  const UV_FRONT: [number, number, number, number] = [0, 0, 0.62, 0.62];
  // marcos: miembros continuos barridos (structure.ts) en lugar de vigas apoyadas
  // cada miembro lleva su sello de caucho del lado del vidrio (asoma unos milímetros a cada lado del marco)
  const member = (path: THREE.CurvePath<V>, o: SweepOpts, mat: THREE.Material = M.frame, seal = true) => { if (seal) add(new THREE.Mesh(sealMember(path, o), M.seal), false, true); return add(new THREE.Mesh(sweepMember(path, o), mat)); };
  const shell: ShellCtx = { g, M, bolts, add, ao, lamps, member };
  let mirrorFront: Reflector, mirrors: Reflector[];
  if (ALB) ({ mirrorFront, mirrors } = albatrosGlass(shell, { dust: dustMat, frost: frostMat, smudge: smudgeMat, smudgeTex }, UV_FRONT));
  else if (HOR) ({ mirrorFront, mirrors } = horneroGlass(shell, { dust: dustMat, frost: frostMat, smudge: smudgeMat, smudgeTex }, UV_FRONT));
  else {
    // cristal
    glassQuad(W.baseR, W.baseL, W.topL, W.topR);
    glassQuad(W.topR, W.topL, W.roofL, W.roofR);
    glassQuad(W.baseL, W.sillL, W.topL, W.topL);
    glassQuad(W.sillL, W.sideBL, W.roofL, W.topL);
    glassQuad(W.sillR, W.baseR, W.topR, W.topR);
    glassQuad(W.sideBR, W.sillR, W.topR, W.roofR);
    glassLayer(W.baseR, W.baseL, W.topL, W.topR, dustMat);
    glassLayer(W.sillR, W.baseR, W.topR, W.topR, dustMat);
    glassLayer(W.baseL, W.sillL, W.topL, W.topL, dustMat);
    for (const q of [[W.baseR, W.baseL, W.topL, W.topR], [W.topR, W.topL, W.roofL, W.roofR], [W.baseL, W.sillL, W.topL, W.topL], [W.sillL, W.sideBL, W.roofL, W.topL], [W.sillR, W.baseR, W.topR, W.topR], [W.sideBR, W.sillR, W.topR, W.roofR]]) glassLayer(q[0], q[1], q[2], q[3], frostMat, 0.008);
    const edgeMat = new THREE.MeshBasicMaterial({ map: glassEdgeTexture(), transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide });
    glassLayer(W.baseR, W.baseL, W.topL, W.topR, edgeMat, 0.006);
    const UV_SIDE_R: [number, number, number, number] = [0.62, 0, 1, 0.5], UV_SIDE_L: [number, number, number, number] = [0.62, 0.5, 1, 1];
    glassLayer(W.baseR, W.baseL, W.topL, W.topR, smudgeMat, 0.0045, UV_FRONT);
    glassLayer(W.sillR, W.baseR, W.topR, W.topR, smudgeMat, 0.0045, UV_SIDE_R);
    glassLayer(W.baseL, W.sillL, W.topL, W.topL, smudgeMat, 0.0045, UV_SIDE_L);
    glassLayer(W.sideBL, W.roofL, W.topL, W.sillL, smudgeMat, 0.0045, [0, 0.62, 0.31, 1]);
    glassLayer(W.sillR, W.topR, W.roofR, W.sideBR, smudgeMat, 0.0045, [0.31, 0.62, 0.62, 1]);
    glassLayer(W.topR, W.topL, W.roofL, W.roofR, smudgeMat, 0.0045, [0.15, 0.3, 0.55, 0.62]);
    // reflejos reales del tablero: espejos planares en el parabrisas y en los vidrios laterales delanteros
    // (con su plano real: los marcos, las lámparas y la cabina iluminada por el sol se reflejan con su paralaje correcto)
    // el reflejo es tenue y algo difuso: 768×384 en el parabrisas y 384² en los laterales alcanzan
    mirrorFront = paneReflector([W.baseR, W.baseL, W.topL, W.topR], [768, 384], smudgeTex, UV_FRONT);
    const mirrorL = paneReflector([W.baseL, W.sillL, W.topL], [384, 384], smudgeTex, UV_SIDE_L);
    const mirrorR = paneReflector([W.sillR, W.baseR, W.topR], [384, 384], smudgeTex, UV_SIDE_R);
    mirrors = [mirrorFront, mirrorL, mirrorR];
    for (const m of mirrors) g.add(m);
  }
  // un espejo no debe verse dentro de otro (evita la recursión de reflejos enfrentados)
  // los laterales se renuevan cuadro por medio (conservan la imagen anterior): el parabrisas, en cada cuadro
  // rendimiento: el parabrisas se renueva cada 3 cuadros y los laterales cada 6, intercalados (a lo sumo un reflejo
  // por cuadro, y en uno de cada tres ninguno); el tablero casi no cambia y el espejo conserva la imagen anterior
  mirrors.forEach((m, mi) => {
    const orig = m.onBeforeRender.bind(m);
    const period = m === mirrorFront ? 3 : 6, phase = m === mirrorFront ? 0 : mi === 1 ? 1 : 4;
    let tick = 0;
    m.onBeforeRender = (...args: Parameters<typeof orig>) => {
      if ((tick++ % period) !== phase % period) return;
      const was = mirrors.map(o => o.visible);
      for (const o of mirrors) if (o !== m) o.visible = false;
      const wasNR = noReflect.map(o => o.visible);
      for (const o of noReflect) o.visible = false;
      orig(...args);
      noReflect.forEach((o, i) => { o.visible = wasNR[i]; });
      mirrors.forEach((o, i) => { if (o !== m) o.visible = was[i]; });
    };
  });
  const towardEye = (p: V) => p.clone().multiplyScalar(-1).normalize();
  const taper = (p: V, base: number, top: number) => top + (base - top) * THREE.MathUtils.clamp((0.33 - p.z) / 0.73, 0, 1);
  // anillo frontal: parante A → arco superior → parante A, una sola pieza con radios de acuerdo y ahusamiento
  // (en la Albatros, el arco del parabrisas, que sigue la bóveda)
  // perfil extruido con canal central y tramos de chapa atornillados cada 30 cm (no un tubo liso)
  const albFrames = ALB ? albatrosFrames(shell) : null;
  // (la Hornero no lleva anillo: cada vidrio tiene su marco)
  if (HOR) horneroFrames(shell);
  const frontRing = albFrames ? albFrames.arch : filletPath([W.baseL, W.topL, V3(0.83, 0, 0.385), W.topR, W.baseR], [0, 0.15, 0.7, 0.15, 0]);
  const frontOpts: SweepOpts = albFrames ? albFrames.archOpts : { width: p => taper(p, 0.13, 0.088), depth: p => taper(p, 0.09, 0.068), inward: towardEye, innerRatio: 0.66, groove: true, seams: { every: 0.3, bolts } };
  if (!albFrames && !HOR) member(frontRing, frontOpts);
  const arcMid = frontRing.getPointAt(0.5);
  // luces de posición ámbar en los parantes A (como en las cabinas de carga): cápsula atornillada sobre el canal
  if (!HOR) for (const u0 of [0.13, 0.87]) {
    const f = memberFrame(frontRing, frontOpts, u0);
    const at0 = f.p.clone().addScaledVector(f.N, f.d);
    const pod = new THREE.Mesh(rbox(0.024, 0.046, 0.012, 2, 0.004), M.metalDark);
    orient(pod, f.B, f.T, f.N, at0.clone().addScaledVector(f.N, 0.005)); add(pod);
    const lens = new THREE.Mesh(new THREE.PlaneGeometry(0.014, 0.034), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffa83c).multiplyScalar(1.6), toneMapped: false }));
    orient(lens, f.B, f.T, f.N, at0.clone().addScaledVector(f.N, 0.0117)); g.add(lens);
    const halo = new THREE.Mesh(new THREE.PlaneGeometry(0.05, 0.075), haloMat(0xffa040, 0.55));
    orient(halo, f.B, f.T, f.N, at0.clone().addScaledVector(f.N, 0.0124)); halo.renderOrder = 6; halo.raycast = () => {}; g.add(halo);
    for (const sd of [-1, 1]) bolts.push({ p: at0.clone().addScaledVector(f.T, sd * 0.019).addScaledVector(f.N, 0.0112), n: f.N.clone() });
    ao(at0.clone().addScaledVector(f.N, 0.0004), f.B, f.T, f.N, 0.04, 0.07, 0.5);
  }
  // tapas de servicio en los parantes A: chapa perforada hexagonal (rejilla acústica del intercomunicador y acceso al
  // mazo) sobre un marco biselado, atornillada; al lado, el mazo de cables sujeto con abrazaderas que sube al techo
  if (!HOR) {
    const plate = (u0: number, u1: number) => {
      const fa = memberFrame(frontRing, frontOpts, u0), fb = memberFrame(frontRing, frontOpts, u1), fm = memberFrame(frontRing, frontOpts, (u0 + u1) / 2);
      const len = fa.p.distanceTo(fb.p), w = Math.min(fa.inner, fb.inner) * 0.66;
      const T = fb.p.clone().sub(fa.p).normalize();
      const N = fm.N.clone().sub(T.clone().multiplyScalar(fm.N.dot(T))).normalize();
      const Bv = new THREE.Vector3().crossVectors(T, N).normalize();
      const off = -fm.inner * 0.12;   // corrida hacia un lado: el otro lo ocupa el mazo
      const base = fm.p.clone().addScaledVector(N, fm.d).addScaledVector(Bv, off);
      const frameM = new THREE.Mesh(rbox(w, len, 0.004, 2, 0.0016), M.metalDark);
      orient(frameM, Bv, T, N, base.clone().addScaledVector(N, 0.0016)); add(frameM);
      const pg = new THREE.PlaneGeometry(w - 0.01, len - 0.012);
      const uvA = pg.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < uvA.count; i++) uvA.setXY(i, uvA.getX(i) * (w - 0.01) * 9, uvA.getY(i) * (len - 0.012) * 9);
      const perfM = new THREE.Mesh(pg, M.perf);
      orient(perfM, Bv, T, N, base.clone().addScaledVector(N, 0.0039)); add(perfM, false, true);
      for (const sv of [-1, 1]) for (const su of [-1, 1]) bolts.push({ p: base.clone().addScaledVector(T, sv * (len / 2 - 0.0035)).addScaledVector(Bv, su * (w / 2 - 0.0035)).addScaledVector(N, 0.0042), n: N.clone() });
      ao(base.clone().addScaledVector(N, 0.0002), Bv, T, N, w + 0.018, len + 0.02, 0.5);
    };
    plate(0.035, 0.1); plate(0.158, 0.2);
    plate(0.8, 0.842); plate(0.9, 0.965);
    // mazo: dos cables (uno con funda) por el costado de la cara interior, del pie del parante al nodo superior.
    // Funda trenzada gris (capta un brillo a lo largo) y cable de datos con camisa rojiza (código de colores de servicio)
    const loomMat = M.withEnv(new THREE.MeshStandardMaterial({ color: 0x4a4f57, roughness: 0.5, metalness: 0.2, normalMap: M.fabric.normalMap, normalScale: new THREE.Vector2(0.6, 0.6) }), 0.8);
    const sleeveMat = M.withEnv(new THREE.MeshStandardMaterial({ color: 0x6b2b20, roughness: 0.55, metalness: 0.05 }), 0.6);
    for (const [ua, ub] of [[0.03, 0.235], [0.765, 0.97]]) {
      const pts: V[] = [], pts2: V[] = [];
      for (let k = 0; k <= 14; k++) {
        const f = memberFrame(frontRing, frontOpts, ua + (ub - ua) * k / 14);
        const q = f.p.clone().addScaledVector(f.N, f.d + 0.0052).addScaledVector(f.B, f.inner * 0.36);
        pts.push(q); pts2.push(q.clone().addScaledVector(f.B, -0.0085).addScaledVector(f.N, -0.0012));
      }
      add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 48, 0.0048, 8), loomMat), false, true);
      add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts2), 48, 0.0031, 6), sleeveMat), false, true);
      // abrazaderas (chapa doblada sobre los cables, con su tornillo)
      for (let k = 1; k < 7; k++) {
        const f = memberFrame(frontRing, frontOpts, ua + (ub - ua) * k / 7);
        const c = f.p.clone().addScaledVector(f.N, f.d + 0.0052).addScaledVector(f.B, f.inner * 0.36 - 0.004);
        const clip = new THREE.Mesh(rbox(0.019, 0.006, 0.0115, 2, 0.002), M.aluminum);
        orient(clip, f.B, f.T, f.N, c); add(clip);
        bolts.push({ p: c.clone().addScaledVector(f.B, -0.016).addScaledVector(f.N, -0.0045), n: f.N.clone() });
      }
    }
  }
  if (!ALB && !HOR) {
    // anillo del techo: rieles → arco trasero → rieles
    const roofRing = filletPath([W.topL, W.roofL, V3(-0.07, 0, 0.67), W.roofR, W.topR], [0, 0.13, 0.55, 0.13, 0]);
    const roofInward = (p: V) => V3(0.15, 0, -0.1).sub(p).normalize();
    member(roofRing, { width: () => 0.084, depth: () => 0.07, inward: roofInward, innerRatio: 0.66, groove: true, seams: { every: 0.34, bolts } });
    const roofMid = roofRing.getPointAt(0.5);
    // marcos laterales: base del parante → umbral → parante B → techo
    for (const s of [1, -1]) {
      const base = s > 0 ? W.baseL : W.baseR, sill = s > 0 ? W.sillL : W.sillR, sideB = s > 0 ? W.sideBL : W.sideBR, roof = s > 0 ? W.roofL : W.roofR;
      member(filletPath([base, sill, sideB, roof], [0, 0.1, 0.16, 0]), { width: p => taper(p, 0.12, 0.09), depth: () => 0.08, inward: p => V3(p.x * 0.6, 0, 0.05).sub(p).normalize(), innerRatio: 0.66, groove: true, seams: { every: 0.32, bolts } });
    }
    // nervio central del techo, entre los dos arcos
    member(filletPath([arcMid, roofMid], [0, 0]), { width: () => 0.046, depth: () => 0.042, inward: roofInward }, M.metalDark, false);
    // nodos fundidos donde se encuentran tres miembros
    for (const [p, r] of [[W.topL, 0.1], [W.topR, 0.1], [W.roofL, 0.092], [W.roofR, 0.092], [arcMid, 0.058], [roofMid, 0.058]] as [V, number][]) {
      add(new THREE.Mesh(castNode(p, towardEye(p), r, 0.5), M.metal));
    }
    // cartelas de refuerzo con borde curvo y remaches agrupados (en lugar de filas de tornillos)
    const gus = (c: V, a: V, b: V, len: number, off: number) => {
      const inw = towardEye(c);
      const { geo, rivets } = gusset(c, a.clone().sub(c), b.clone().sub(c), inw, len, off);
      add(new THREE.Mesh(geo, M.metal));
      for (const rv of rivets) bolts.push({ p: rv, n: inw });
    };
    for (const s of [1, -1]) {
      const top = s > 0 ? W.topL : W.topR, base = s > 0 ? W.baseL : W.baseR, roof = s > 0 ? W.roofL : W.roofR, sideB = s > 0 ? W.sideBL : W.sideBR;
      gus(top, base, arcMid, 0.22, 0.066);     // parante A ↔ arco superior (plano del parabrisas)
      gus(top, roof, arcMid, 0.16, 0.06);    // riel ↔ arco superior (plano del techo)
      gus(roof, sideB, top, 0.2, 0.066);      // parante B ↔ riel (plano lateral)
    }
    // contramarco interior del parabrisas (sombra visible y grosor)
    beam(W.baseL.clone().add(V3(-0.04, -0.02, 0.02)), W.baseR.clone().add(V3(-0.04, 0.02, 0.02)), 0.05, 0.03, M.metalDark);
  }

  // Casco interior: paredes laterales bajo los umbrales, techo trasero, mamparo y piso.
  // (la Albatros: piel de la bóveda y paredes que siguen su planta)
  if (ALB) albatrosHull(shell);
  // (la Hornero: la cáscara del morro vista desde adentro)
  if (HOR) horneroHull(shell);
  for (const s of [1, -1]) {
    if (!ALB) {
      if (!HOR) { const wall = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.03, 0.75), M.panel); wall.position.set(0.35, s * 1.04, -0.68); add(wall); }
      const rearWall = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.03, 1.5), M.panel);
      rearWall.position.set(-0.6, s * 0.98, -0.2); rearWall.rotation.z = s * 0.06; add(rearWall);
    }
    // conductos y mazos de cables a lo largo de la pared
    for (let k = 0; k < 3; k++) {
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.012 + k * 0.004, 0.012 + k * 0.004, 0.9, 12), k === 1 ? M.aluminum : M.cable);
      pipe.rotation.z = Math.PI / 2; pipe.position.set(-0.55, s * (0.94 - k * 0.025), 0.25 - k * 0.05); add(pipe);
    }
    // rejillas de ventilación
    const gr = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.12), M.grille);
    gr.position.set(-0.45, s * 0.955, -0.05); gr.rotation.x = Math.PI / 2; gr.rotation.y = 0; gr.rotateY(s > 0 ? 0 : Math.PI); add(gr);
  }
  { // techo trasero con luminarias
    if (!ALB && !HOR) { const ceil = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.9, 0.04), M.panel); ceil.position.set(-0.55, 0, 0.68); add(ceil); }
    // (la Hornero: de pared a pared de la cáscara, que es más ancha atrás)
    const bulk = new THREE.Mesh(new THREE.BoxGeometry(0.04, HOR ? 2.75 : 1.95, HOR ? 1.9 : 1.8), M.metalDark);
    bulk.position.set(-1.0, 0, HOR ? -0.1 : -0.15); add(bulk);
    // escotilla con volante en el mamparo trasero
    const hatch = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.05, 40), M.metal);
    hatch.rotation.z = Math.PI / 2; hatch.position.set(-0.97, 0, -0.1); add(hatch);
    const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.012, 10, 32), M.aluminum);
    wheel.rotation.y = Math.PI / 2; wheel.position.set(-0.93, 0, -0.1); add(wheel);
    for (let k = 0; k < 3; k++) { const sp = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.24, 6), M.aluminum); sp.position.set(-0.93, 0, -0.1); sp.rotation.x = k * Math.PI / 3; add(sp); }
    const extinguisher = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.32, 16), new THREE.MeshStandardMaterial({ color: 0x7a1d18, roughness: 0.5, metalness: 0.2 }));
    extinguisher.position.set(-0.8, -0.82, -0.35); add(extinguisher);
    const floor = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.0, 0.04), HOR ? M.matteBlack : M.metalDark);
    floor.position.set(0.1, 0, -1.05); add(floor);
    const floorGrate = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.5), M.grille);
    floorGrate.position.set(0.2, 0, -1.025); add(floorGrate);
  }
  // ── Vida de nave usada: panel superior, asideros, rotulación, esclusa ──
  {
    // panel superior de disyuntores (mirando hacia abajo; se lee al inclinar la cabeza hacia atrás)
    const panelTex = overheadPanelTexture();
    const ov = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.5), new THREE.MeshStandardMaterial({ map: panelTex, emissive: 0xffffff, emissiveMap: panelTex, emissiveIntensity: 0.35, roughness: 0.7, metalness: 0.3 }));
    const OVX = -0.38, OVZ = 0.655;
    orient(ov, V3(0, -1, 0), V3(-1, 0, 0), V3(0, 0, -1), V3(OVX, 0, OVZ));
    // (la Hornero lleva su consola entre las ventanas cenitales: horneroOverhead)
    if (!HOR) g.add(ov);
    if (!HOR) slab(V3(OVX, 0, OVZ + 0.004), V3(0, -1, 0), V3(-1, 0, 0), V3(0, 0, -1), 0.66, 0.54, 0.02, M.bezel, 0.006);
    if (!HOR) for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) bolts.push({ p: V3(OVX - sv * 0.255, -su * 0.315, OVZ - 0.0012), n: V3(0, 0, -1) });
    overheadTex = panelTex;
    // sección de los tanques desmontables (Albatros): una lámpara por par, ARMAR y SOLTAR PAR bajo tapa (dos pasos, como
    // toda separación real). Las piezas se arman con los mismos pulsadores del tablero y se pasan a un grupo propio
    const ovR = V3(0, -1, 0), ovU = V3(-1, 0, 0), ovN = V3(0, 0, -1);
    const ovAt = (px: number, py: number) => V3(OVX - (0.5 - py / 826) * 0.5, -(px / 1024 - 0.5) * 0.62, OVZ);
    const first = g.children.length;
    button('tk_arm', 'armrelease', '', 'ARMAR', ovAt(640, OV_BTN_Y), ovR, ovU, ovN, 0.04, 0.026, 0xffb347);
    guarded('tk_rel', 'releasetanks', '', 'SOLTAR PAR', ovAt(840, OV_BTN_Y), ovR, ovU, ovN, 0xff6a3a);
    for (let j = 0; j < 6; j++) {
      const c = ovAt(OV_LAMP_X0 + j * OV_LAMP_DX, OV_LAMP_Y);
      const bodyMat = new THREE.MeshStandardMaterial({ color: 0x0b0c0e, roughness: 0.2, metalness: 0.2 });
      const body = new THREE.Mesh(rbox(0.024, 0.017, 0.005, 2, 0.0015), bodyMat);
      orient(body, ovR, ovU, ovN, c.clone().addScaledVector(ovN, 0.0025)); g.add(body);
      // la lámpara es un pulsador: elige el par para soltarlo aunque tenga LH₂
      body.userData.control = `tk_p${j}`; pickables.push(body);
      controls.push({ id: `tk_p${j}`, act: 'tanksel', v: String(j), label: `PAR ${j + 1}`, mesh: body, cap: body, capMat: bodyMat, kind: 'button', lit: false, color: new THREE.Color(0xffffff), pos: c.clone() });
      const frame = new THREE.Mesh(new THREE.RingGeometry(0.0145, 0.0165, 4, 1, Math.PI / 4), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }));
      frame.scale.set(1, 0.72, 1); orient(frame, ovR, ovU, ovN, c.clone().addScaledVector(ovN, 0.0053)); frame.visible = false; g.add(frame); tankFrames.push(frame);
      const mat = new THREE.MeshBasicMaterial({ color: 0x101010, toneMapped: false });
      const face = new THREE.Mesh(new THREE.PlaneGeometry(0.018, 0.011), mat); orient(face, ovR, ovU, ovN, c.clone().addScaledVector(ovN, 0.0052)); g.add(face);
      tankLamps.push(mat);
    }
    for (const o of g.children.slice(first)) tankGroup.add(o);
    tankGroup.visible = false;
    g.add(tankGroup);
    // asideros sobre los umbrales laterales (aluminio con agarre de goma)
    if (!HOR) for (const sd of [1, -1]) {
      const hh = new THREE.Group();
      const bar = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.011, 10, 24, Math.PI), M.aluminum);
      const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.0135, 0.0135, 0.12, 12), M.rubber);
      grip.rotation.z = Math.PI / 2; grip.position.y = 0.11;
      hh.add(bar, grip);
      hh.position.set(ALB ? -0.5 : 0.22, sd * (ALB ? 0.94 : 0.97), ALB ? 0.26 : -0.2); hh.rotation.set(sd > 0 ? Math.PI / 2 : -Math.PI / 2, 0, 0);
      add(hh);
    }
    // rotulación de seguridad en las paredes
    label('O₂  ▸  RESERVA DE CABINA', V3(-0.5, 0.952, -0.42), V3(1, 0, 0), V3(0, 0, 1), V3(0, -1, 0), 0.26, 0.026, '#9fd6e8');
    label('EXTINTOR', V3(-0.8, -0.952, -0.12), V3(-1, 0, 0), V3(0, 0, 1), V3(0, 1, 0), 0.16, 0.024, '#ff8a7a');
    label('CIRCUITO PRIMARIO · NO PISAR', V3(-0.45, -0.952, -0.62), V3(-1, 0, 0), V3(0, 0, 1), V3(0, 1, 0), 0.3, 0.02, '#ffcf8a');
    // esclusa: anillo de advertencia alrededor de la escotilla y panel de presión
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.35, 0.39, 48), M.stripeYellow);
    ring.position.set(-0.974, 0, -0.1); ring.rotation.y = Math.PI / 2; add(ring);
    label('ESCLUSA', V3(-0.976, 0, 0.33), V3(0, 1, 0), V3(0, 0, 1), V3(1, 0, 0), 0.2, 0.034, '#e8eef4');
    const lockPanel = new THREE.Mesh(rbox(0.02, 0.12, 0.16, 2, 0.006), M.bezel);
    lockPanel.position.set(-0.97, -0.5, -0.05); add(lockPanel);
    label('PRESIÓN', V3(-0.958, -0.5, 0.0), V3(0, 1, 0), V3(0, 0, 1), V3(1, 0, 0), 0.09, 0.016);
    const led = new THREE.Mesh(new THREE.CircleGeometry(0.009, 16), new THREE.MeshBasicMaterial({ color: 0x5cff8a, toneMapped: false }));
    led.position.set(-0.958, -0.5, -0.045); led.rotation.y = Math.PI / 2; g.add(led);
    label('OK · 101 kPa', V3(-0.958, -0.5, -0.085), V3(0, 1, 0), V3(0, 0, 1), V3(1, 0, 0), 0.09, 0.014, '#8fffb8');
  }

  // ════════════════════════════ TECLAS Y CELDAS (comunes a todas las naves) ════════════════════════════
  const annCells = (s: number): [string, string, string][] => s > 0
      ? [['docked', 'ACOPLADA', '#59d8ff'], ['tidal', 'MAREA', '#ffb347'], ['obs', 'OBSERVANDO', '#b69bff'], ['free', 'LIBRE', '#eef6ff'], ['nav', 'POSICIÓN ±', '#59d8ff'], ['burn', 'NODO', '#ffb347']]
      : [['thermal', 'TÉRMICO', '#ff4a3d'], ['rad', 'RADIACIÓN', '#ffb347'], ['dust', 'POLVO', '#ffb347'], ['power', 'ENERGÍA', '#ff4a3d'], ['leak', 'FUGA', '#ff4a3d'], ['fault', 'AVERÍA', '#ff4a3d']];
  /** Asistentes de actitud y traslación, objetivo, piloto IA y aceleración temporal: dos filas de teclas. */
  const flightKeys = (PW: number, PH: number): TouchKey[] => {
    const keys: TouchKey[] = [];
    const L0 = 236, gap = 12, kh = Math.floor((PH - 3 * gap) / 2), y1 = gap, y2 = gap * 2 + kh;
    const point: [string, string][] = [['off', 'MANUAL'], ['hold', 'MANTENER'], ['killrot', 'ANULAR ROT.'], ['prograde', 'PRÓGRADO'], ['retrograde', 'RETRÓGRADO'], ['normal', 'NORMAL'], ['antinormal', 'ANTINORMAL'], ['radialout', 'RADIAL +'], ['radialin', 'RADIAL −'], ['target', 'OBJETIVO'], ['antitarget', 'OPUESTO OBJ.'], ['sombra', 'SOMBRA LH₂']];
    const pointHint: Record<string, string> = { hold: 'T', killrot: 'R', prograde: 'B', retrograde: 'G', sombra: 'U' };
    const kw = Math.floor((PW - L0 - gap - point.length * gap) / point.length);
    point.forEach(([v, t], i) => keys.push({ id: 'pt_' + v, act: 'point', v, label: t, color: '#ffb347', group: 'ACTITUD', x: L0 + i * (kw + gap), y: y1, w: kw, h: kh, hint: pointHint[v] }));
    const trans: [string, string][] = [['matchvel', 'IGUALAR VELOCIDAD'], ['approach', 'APROXIMACIÓN'], ['off', 'TRASLACIÓN MANUAL']];
    const tw = 2 * kw + gap;
    trans.forEach(([v, t], i) => keys.push({ id: 'tr_' + v, act: 'trans', v, label: t, color: '#59d8ff', group: 'TRASLACIÓN', x: L0 + i * (tw + gap), y: y2, w: tw, h: kh }));
    // objetivo siguiente y piloto IA, entre la traslación y el tiempo
    const xN = L0 + 3 * (tw + gap);
    keys.push({ id: 'tgt_next', act: 'tgt', v: '1', label: 'OBJETIVO ▶', color: '#ffbf5c', x: xN, y: y2, w: kw, h: kh, hint: 'Tab' });
    keys.push({ id: 'ai_toggle', act: 'ai', v: 'toggle', label: 'PILOTO IA', color: '#6fe39a', x: xN + kw + gap, y: y2, w: kw, h: kh, hint: 'Y' });
    const warp: [string, string, string, string][] = [['warp_dn', '-1', 'MÁS LENTO', ','], ['warp_1', '0', 'TIEMPO REAL', '/'], ['warp_up', '1', 'MÁS RÁPIDO', '.']];
    const x3 = PW - gap - 3 * (kw + gap) + gap;
    warp.forEach(([id, v, t, h], i) => keys.push({ id, act: 'warp', v, label: t, color: '#eef6ff', group: 'TIEMPO', x: x3 + i * (kw + gap), y: y2, w: kw, h: kh, hint: h }));
    return keys;
  };
  /** DÍA/NOCHE y brillo de las pantallas. */
  const lightKeys = (PW: number, PH: number): TouchKey[] => {
    const gp = 14, L0 = 250;
    const kh = Math.floor((PH - 3 * gp) / 2);
    const dw = Math.floor((PW - L0 - gp - gp) / 2);
    const keys: TouchKey[] = [
      { id: 'lt_day', act: 'cablight', v: 'day', label: 'DÍA', color: '#eef6ff', group: 'CABINA', x: L0, y: gp, w: dw, h: kh },
      { id: 'lt_night', act: 'cablight', v: 'night', label: 'NOCHE', color: '#ff5a46', group: 'CABINA', x: L0 + dw + gp, y: gp, w: dw, h: kh },
    ];
    const bw = Math.floor((PW - L0 - gp - 4 * 12) / 5);
    for (let i = 1; i <= 5; i++) keys.push({ id: 'lt_dim' + i, act: 'dim', v: String(i), label: i === 1 ? 'MÍN' : i === 5 ? 'MÁX' : String(i), color: '#59d8ff', group: 'BRILLO', x: L0 + (i - 1) * (bw + 12), y: gp * 2 + kh, w: bw, h: kh });
    return keys;
  };
  /** Lo que las consolas HTML y la pantalla de ciencia necesitan del tablero, sea el común o el de la Hornero. */
  let desks: { n: V }[], pedestal: { plane: Plane; sci: V; pivot: V };
  if (HOR) {
    const kit: DeckKit = { ...shell, slab, label, screen, touch, guarded, lamp, orient, screens, controls, pickables, annCells, flightKeys, lightKeys };
    deck = horneroDeck(kit);
    horneroOverhead(kit, horneroRoofZ);
    desks = deck.desks; pedestal = { plane: deck.sciPlane, sci: deck.sci, pivot: deck.pivot };
  } else {
  // ════════════════════════════ CONSOLA FRONTAL ════════════════════════════
  // Visera antirreflejo (mate) desde el borde trasero hasta la base del parabrisas.
  const lip = V3(0.63, 0, -0.30), hoodFront = V3(1.15, 0, -0.40);
  const hoodN = V3(0, 0, 1), hoodX = V3(1, 0, 0);
  /** Punto sobre la cara superior de la visera a una distancia `t` (0 … 1) del labio. */
  const hoodTop = (t: number, y: number) => lip.clone().lerp(hoodFront, t).setY(y).addScaledVector(hoodN, 0.03);
  {
    const d = new THREE.Vector3().subVectors(hoodFront, lip);
    const x = d.clone().normalize(), zz = new THREE.Vector3().crossVectors(x, V3(0, 1, 0)).multiplyScalar(-1).normalize();
    hoodN.copy(zz).negate(); hoodX.copy(x);
  }
  // la Albatros: visera en medialuna que llega al vidrio curvo, con alas sobre las consolas laterales
  if (ALB) albatrosHood(shell);
  else {
    const d = new THREE.Vector3().subVectors(hoodFront, lip);
    const L = d.length();
    const hood = new THREE.Mesh(rbox(L + 0.02, 1.18, 0.03, 2, 0.012), M.matteBlack);
    const zz = hoodN.clone().negate();
    orient(hood, hoodX, new THREE.Vector3().crossVectors(zz, hoodX), zz, lip.clone().add(hoodFront).multiplyScalar(0.5).add(zz.clone().multiplyScalar(-0.015)));
    add(hood);
    // borde acolchado de la visera: rollo forrado en cuero con costura, donde termina el flocado (capta la luz del tablero)
    const roll = new THREE.Mesh(new THREE.CapsuleGeometry(0.013, 1.12, 6, 16), M.leather);
    roll.position.set(0.626, 0, -0.276); roll.scale.set(1, 1, 0.8); add(roll);
    const stitch = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.004), stitchMat());
    orient(stitch, V3(0, -1, 0), V3(1, 0, 0.25).normalize(), V3(-0.25, 0, 1).normalize(), V3(0.629, 0, -0.2638)); g.add(stitch);
    // reborde de aluminio en el labio de la visera
    beam(V3(0.632, 0.59, -0.296), V3(0.632, -0.59, -0.296), 0.018, 0.016, M.aluminum, V3(-1, 0, 1));
    // el flocado viene en tres paños: costuras de proa a popa con su valle (sombra suave) y puntadas
    for (const y of [0.215, -0.215]) {
      const a = lip.clone().lerp(hoodFront, 0.03).setY(y).addScaledVector(hoodN, 0.0302), b = lip.clone().lerp(hoodFront, 0.84).setY(y).addScaledVector(hoodN, 0.0302);
      const mid = a.clone().add(b).multiplyScalar(0.5), len = a.distanceTo(b);
      ao(mid, hoodX, V3(0, 1, 0), hoodN, len, 0.014, 0.45, 0.0004);
      const st = stitchMat(); (st.alphaMap as THREE.Texture).repeat.set(len / 0.37, 1);
      for (const dy of [-0.0035, 0.0035]) { const sm = new THREE.Mesh(new THREE.PlaneGeometry(len, 0.0026), st); orient(sm, hoodX, V3(0, 1, 0), hoodN, mid.clone().add(V3(0, dy, 0)).addScaledVector(hoodN, 0.0008)); sm.renderOrder = 2; g.add(sm); }
    }
  }
  // Sobre la visera: proyector del visor (la simbología del parabrisas sale de algún lado), rejilla del desempañador al
  // pie del vidrio
  {
    const Y = V3(0, 1, 0), PR = V3(0, -1, 0);
    const pc = hoodTop(0.4, 0);
    // abertura del proyector a ras de la visera (como el visor de los autos y de los cazas modernos): vidrio ahumado
    // brillante en un marco anodizado biselado. A ras de la mirada refleja el parabrisas y el cielo; debajo asoman las
    // dos ópticas con su brillo verdoso y, en el borde de proa, la ranura por la que sale la luz de la simbología
    const ap = pc.clone().addScaledVector(hoodX, 0.02), AW = 0.095, AH = 0.25;
    const rim = new THREE.Mesh(bevelFrame(AW, AH, 0.009, 0.0035), M.bezel);
    orient(rim, hoodX, Y, hoodN, ap.clone().addScaledVector(hoodN, 0.0006)); add(rim, false, true);
    const well = new THREE.Mesh(new THREE.PlaneGeometry(AW, AH), new THREE.MeshBasicMaterial({ color: 0x010203 }));
    orient(well, hoodX, Y, hoodN, ap.clone().addScaledVector(hoodN, 0.0009)); g.add(well);
    for (const sy of [-1, 1]) {
      const lc = ap.clone().addScaledVector(Y, sy * 0.058).addScaledVector(hoodN, 0.0013);
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.019, 0.024, 36), M.metalDark);
      orient(ring, hoodX, Y, hoodN, lc); g.add(ring);
      const lens = new THREE.Mesh(new THREE.CircleGeometry(0.019, 36), haloMat(0x2fb8b0, 0.32));
      orient(lens, hoodX, Y, hoodN, lc.clone().addScaledVector(hoodN, 0.0001)); lens.raycast = () => {}; g.add(lens);
    }
    const slit = new THREE.Mesh(new THREE.PlaneGeometry(0.008, AH * 0.86), haloMat(0x5ff0e0, 0.5));
    orient(slit, hoodX, Y, hoodN, ap.clone().addScaledVector(hoodX, AW / 2 - 0.009).addScaledVector(hoodN, 0.0015)); slit.raycast = () => {}; g.add(slit);
    const win = new THREE.Mesh(new THREE.PlaneGeometry(AW, AH), M.withEnv(new THREE.MeshPhysicalMaterial({ color: 0x06090c, roughness: 0.05, metalness: 0.25, transparent: true, opacity: 0.72, clearcoat: 1, clearcoatRoughness: 0.03, depthWrite: false }), 1.6));
    orient(win, hoodX, Y, hoodN, ap.clone().addScaledVector(hoodN, 0.002)); win.renderOrder = 3; g.add(win);
    label('HUD', ap.clone().addScaledVector(hoodX, -AW / 2 - 0.016).addScaledVector(hoodN, 0.0004), PR, hoodX, hoodN, 0.05, 0.012, '#8e9aa6');
    for (const sy of [-1, 1]) for (const sx of [-1, 1]) bolts.push({ p: ap.clone().addScaledVector(Y, sy * (AH / 2 + 0.002)).addScaledVector(hoodX, sx * (AW / 2 + 0.002)).addScaledVector(hoodN, 0.001), n: hoodN.clone() });
    ao(ap, PR, hoodX, hoodN, AH + 0.06, AW + 0.05, 0.55, 0.0003);
    // rejilla del desempañador: ranuras a lo largo del pie del parabrisas
    const vent = new THREE.Mesh(new THREE.PlaneGeometry(ALB ? 0.62 : 1.02, 0.034), M.withEnv(new THREE.MeshStandardMaterial({ map: ventTexture(), roughness: 0.7, metalness: 0.4 }), 0.6));
    orient(vent, PR, hoodX, hoodN, hoodTop(ALB ? 0.8 : 0.88, 0).addScaledVector(hoodN, 0.0012)); add(vent, false, true);
    // rincón entre la visera y el pie del parabrisas (la luz no entra): sombra de contacto a todo lo ancho y más
    // honda en las esquinas, donde además llegan los parantes
    if (ALB) ao(hoodTop(0.9, 0), PR, hoodX, hoodN, 0.72, 0.07, 0.7, 0.0016);
    else {
      ao(hoodTop(0.965, 0), PR, hoodX, hoodN, 1.16, 0.07, 0.7, 0.0016);
      for (const sy of [-1, 1]) ao(hoodTop(0.9, sy * 0.53), PR, hoodX, hoodN, 0.2, 0.2, 0.6, 0.0018);
    }
  }
  // Fascia (anunciadores + franja de propulsión), cara de pantallas y panel inferior de asistentes.
  const faces = {
    fascia: { top: V3(0.63, 0, -0.30), bot: V3(0.622, 0, -0.343) },
    mfd: { top: V3(0.622, 0, -0.343), bot: V3(0.54, 0, -0.455) },
    low: { top: V3(0.54, 0, -0.455), bot: V3(0.47, 0, -0.535) },
  };
  const faceBasis = (f: { top: V; bot: V }) => {
    const up = new THREE.Vector3().subVectors(f.top, f.bot).normalize();
    const r = V3(0, -1, 0);                          // derecha del piloto
    const n = new THREE.Vector3().crossVectors(r, up).normalize(); // hacia el piloto
    return { r, u: up, n, c: f.top.clone().add(f.bot).multiplyScalar(0.5), h: f.top.distanceTo(f.bot) };
  };
  const FF = faceBasis(faces.fascia), FM = faceBasis(faces.mfd), FL = faceBasis(faces.low);
  const at = (B: ReturnType<typeof faceBasis>, uu: number, vv: number) => B.c.clone().add(B.r.clone().multiplyScalar(uu)).add(B.u.clone().multiplyScalar(vv));
  slab(FF.c, FF.r, FF.u, FF.n, 1.12, FF.h + 0.004, 0.05, M.composite, 0.008);
  slab(FM.c, FM.r, FM.u, FM.n, 1.12, FM.h + 0.004, 0.06, M.metalDark, 0.01);
  slab(FL.c, FL.r, FL.u, FL.n, 0.9, FL.h + 0.004, 0.06, M.composite, 0.01);
  // sombra del labio de la visera sobre la fascia y del borde de la fascia sobre la cara de pantallas
  ao(at(FF, 0, FF.h / 2), FF.r, FF.u, FF.n, 1.16, 0.034, 0.7);
  ao(at(FM, 0, FM.h / 2), FM.r, FM.u, FM.n, 1.16, 0.03, 0.5);
  ao(at(FL, 0, FL.h / 2), FL.r, FL.u, FL.n, 0.94, 0.026, 0.45);
  // tornillería de las tapas de la consola (las caras se desmontan para acceder a la aviónica)
  for (const su of [-1, 1]) {
    for (const sv of [-1, 1]) bolts.push({ p: at(FM, su * 0.535, sv * (FM.h / 2 - 0.013)), n: FM.n.clone() });
    bolts.push({ p: at(FM, su * 0.535, 0), n: FM.n.clone() });
    for (const sv of [-1, 1]) bolts.push({ p: at(FL, su * 0.432, sv * (FL.h / 2 - 0.012)), n: FL.n.clone() });
  }
  // módulos anunciadores sobre la visera, en las esquinas inferiores del parabrisas: por encima de la consola
  // (no los tapa la visera) y en la periferia de la vista frontal, sin cruzar el centro del parabrisas
  for (const s of [1, -1]) {
    const c = V3(0.78, s * 0.60, -0.235);
    const n = c.clone().multiplyScalar(-1).normalize();            // de frente a los ojos
    const rr = new THREE.Vector3().crossVectors(Z, n).normalize();
    const u = new THREE.Vector3().crossVectors(n, rr).normalize();
    slab(c, rr, u, n, 0.235, 0.15, 0.035, M.metalDark, 0.01);
    if (ALB) {
      // zócalo que nace de la visera (el módulo queda integrado al ala del tablero)
      const pl = new THREE.Mesh(rbox(0.07, 0.21, 0.05, 2, 0.012), M.metalDark);
      orient(pl, V3(1, 0, 0), rr.clone().multiplyScalar(-1), V3(0, 0, 1), c.clone().add(V3(0.035, 0, -0.088))); add(pl);
      ao(V3(0.79, s * 0.6, -0.322), V3(0, -1, 0), V3(1, 0, 0), V3(0, 0, 1), 0.27, 0.12, 0.7, 0.003);
    } else {
    // soporte hasta la visera
    beam(c.clone().add(u.clone().multiplyScalar(-0.07)).add(n.clone().multiplyScalar(-0.02)), V3(0.80, s * 0.60, -0.335), 0.03, 0.02, M.metal, n);
    { const hp = hoodTop((0.79 - lip.x) / (hoodFront.x - lip.x), s * 0.6); ao(hp, V3(0, -1, 0), hoodX, hoodN, 0.3, 0.16, 0.7, 0.002); }
    // mazo de cables del panel a la visera: dos cables con algo de comba, funda en espiral y pasacables de goma
    for (const [k, rad] of [[0, 0.0042], [1, 0.0028]] as [number, number][]) {
      const a0 = c.clone().addScaledVector(u, -0.06).addScaledVector(rr, s * (0.07 + k * 0.012)).addScaledVector(n, -0.03);
      const a1 = hoodTop((0.83 - lip.x) / (hoodFront.x - lip.x), s * (0.6 - 0.05 - k * 0.012));
      const mid = a0.clone().lerp(a1, 0.5).add(V3(-0.02, 0, -0.012));
      add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([a0, mid, a1]), 16, rad, 8), k ? M.cable : M.rubber), false, true);
      if (k === 0) { const gr = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.011, 0.008, 14), M.rubber); gr.position.copy(a1).addScaledVector(hoodN, 0.003); gr.quaternion.setFromUnitVectors(V3(0, 1, 0), hoodN); add(gr); }
    }
    }
    // anunciadores: celdas en un panel de vidrio (estilo CAS), el texto sólo se enciende con el estado
    const cells = annCells(s);
    const PW = 768, PH = 448;
    const keys: TouchKey[] = cells.map(([id, lbl, col], i) => ({ id, act: '', v: '', label: lbl, color: col, x: 20 + (i % 3) * 248, y: 96 + Math.floor(i / 3) * 170, w: 232, h: 150 }));
    touch(s > 0 ? 'ann_nav' : 'ann_sys', 'ann', c, rr, u, n, 0.22, 0.128, PW, keys);
    void PH;
  }
  // Pantallas principales (de izquierda a derecha según el piloto: objetivo, táctica, nave)
  screen('target', at(FM, -0.27, 0.002), FM.r, FM.u, FM.n, 0.215, 0.118, 768, true);
  screen('tactical', at(FM, 0, 0.002), FM.r, FM.u, FM.n, 0.25, 0.118, 896, true);
  if (ALB) octagonBezel(shell, at(FM, 0, 0.002), FM.r, FM.u, FM.n, 0.25, 0.118);
  screen('status', at(FM, 0.27, 0.002), FM.r, FM.u, FM.n, 0.215, 0.118, 768, true);
  // Fascia: franja de propulsión y pliegue al centro, mensajes, misión, cronómetro, avisos maestros
  screen('strip', at(FF, -0.02, 0), FF.r, FF.u, FF.n, 0.46, 0.03, 1536);
  screen('mission', at(FF, -0.385, 0), FF.r, FF.u, FF.n, 0.2, 0.03, 768);
  screen('chrono', at(FF, 0.36, 0), FF.r, FF.u, FF.n, 0.15, 0.03, 576);
  { // aviso maestro: lámpara-pulsador (un clic reconoce la alarma)
    const mm = lamp('master', 'ALARMA', at(FF, 0.485, 0), FF.r, FF.u, FF.n, 0xff3b30, 0.05, 0.03);
    mm.userData.control = 'master'; pickables.push(mm);
    controls.push({ id: 'master', act: 'master', v: '', label: 'ALARMA', mesh: mm, cap: null, capMat: null, kind: 'button', lit: false, color: new THREE.Color(0xff3b30), pos: at(FF, 0.485, 0) });
  }
  lamp('caution', 'PRECAUCIÓN', at(FF, -0.525, 0), FF.r, FF.u, FF.n, 0xffb347, 0.05, 0.03);
  { // ajustes del juego: pulsador iluminado junto a la alarma maestra (retroiluminación tenue siempre; plena con el panel abierto)
    const sp = at(FF, 0.534, 0);
    const sb = lamp('settings', '⚙ AJUSTES', sp, FF.r, FF.u, FF.n, 0xd8ecff, 0.046, 0.03);
    lamps.get('settings')!.idle = 0.42;
    sb.userData.control = 'settings'; pickables.push(sb);
    controls.push({ id: 'settings', act: 'settings', v: '', label: 'AJUSTES', mesh: sb, cap: null, capMat: null, kind: 'button', lit: false, color: new THREE.Color(0xd8ecff), pos: sp });
  }
  // Panel inferior: asistentes de actitud y traslación, aceleración temporal
  {
    // vidrio táctil a ras: 0,84 × 0,068 m en dos filas de teclas de ~3 cm (3072 px: leyendas nítidas al inclinarse)
    const PW = 3072, PH = Math.round(3072 * 0.068 / 0.84);
    const keys = flightKeys(PW, PH);
    touch('tp_flight', 'touch', at(FL, 0, 0), FL.r, FL.u, FL.n, 0.84, 0.068, PW, keys);
    void PH;
  }

  // ════════════════════════════ PEDESTAL CENTRAL ════════════════════════════
  const ped = { top: V3(0.47, 0, -0.535), bot: V3(0.36, 0, -0.80) };
  const FP = faceBasis(ped);
  const atP = (uu: number, vv: number) => FP.c.clone().add(FP.r.clone().multiplyScalar(uu)).add(FP.u.clone().multiplyScalar(vv));
  slab(FP.c, FP.r, FP.u, FP.n, 0.30, FP.h + 0.02, 0.22, M.metalDark, 0.015);
  for (const s of [1, -1]) beam(atP(s * 0.152, 0.14), atP(s * 0.152, -0.14), 0.02, 0.025, M.aluminum, FP.n);
  for (const su of [-1, 1]) for (const sv of [-1, 1]) bolts.push({ p: atP(su * 0.125, sv * (FP.h / 2 - 0.006)), n: FP.n.clone() });
  touch('tp_ped', 'touch', atP(0, 0.103), FP.r, FP.u, FP.n, 0.26, 0.04, 1024, [
    { id: 'sw_rad', act: 'raddeploy', v: '', label: 'RADIADORES', color: '#ffb347', x: 12, y: 28, w: 240, h: 112 },
    { id: 'sw_lidar', act: 'inst', v: 'lidar', label: 'LIDAR', color: '#59d8ff', x: 264, y: 28, w: 240, h: 112 },
    { id: 'sw_radar', act: 'inst', v: 'radar', label: 'RADAR', color: '#59d8ff', x: 516, y: 28, w: 240, h: 112 },
    { id: 'btn_fix', act: 'fix', v: '', label: 'FIJAR POS.', color: '#59d8ff', x: 768, y: 28, w: 244, h: 112 },
  ]);
  guarded('g_undock', 'undock', '', 'DESACOPLE', atP(-0.075, 0.025), FP.r, FP.u, FP.n, 0x59d8ff);
  guarded('g_form', 'form', '', 'FORMAR', atP(0.0, 0.025), FP.r, FP.u, FP.n, 0xb69bff);
  guarded('g_abort', 'abort', '', 'ABORTAR', atP(0.075, 0.025), FP.r, FP.u, FP.n, 0xff3b30);
  label('PLIEGUE', atP(0.035, 0.065), FP.r, FP.u, FP.n, 0.1, 0.011, '#c9b8ff');

  // ════════════════════════════ CONSOLAS LATERALES ════════════════════════════
  const sideDesk = (s: number) => {
    // escritorio inclinado hacia el piloto (borde exterior más alto)
    const inner = 0.40, outer = 0.86;
    const c = V3(0.12, s * (inner + outer) / 2, -0.37);
    const r = V3(1, 0, 0).multiplyScalar(s > 0 ? -1 : 1);       // a lo largo de la nave (vista del piloto)
    const tilt = V3(0, -s * 0.36, 1).normalize();                 // normal inclinada hacia el eje
    const u = new THREE.Vector3().crossVectors(tilt, r).normalize();
    slab(c, r, u, tilt, 1.0, outer - inner, 0.12, M.composite, 0.02);
    // borde de aluminio gastado donde se apoyan las manos
    beam(V3(0.62, s * (inner + 0.005), -0.395), V3(-0.38, s * (inner + 0.005), -0.395), 0.025, 0.02, M.aluminum);
    // gabinete bajo el escritorio
    const cab = new THREE.Mesh(rbox(1.0, outer - inner, 0.55, 2, 0.02), M.metalDark);
    cab.position.set(0.12, s * (inner + outer) / 2 + s * 0.02, -0.72); add(cab);
    const gr = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.14), M.grille);
    gr.position.set(0.12, s * (inner - 0.003), -0.62); gr.rotation.x = Math.PI / 2; if (s < 0) gr.rotateY(Math.PI); add(gr);
    return { c, r, u, n: tilt };
  };
  const DL = sideDesk(1), DR = sideDesk(-1);
  // tapas desmontables de las consolas laterales (como los rieles Dzus de los aviones): juntas hundidas entre paños,
  // un contorno perimetral y fijaciones de cuarto de vuelta en las esquinas de cada tapa (nada de losas lisas)
  for (const D of [DL, DR]) {
    const cuts = [-0.5, -0.12, 0.18, 0.5], hw = 0.215;
    for (const x of cuts.slice(1, -1)) ao(D.c.clone().addScaledVector(D.r, x), D.r, D.u, D.n, 0.012, 0.44, 0.9, 0.0008);
    for (let i = 0; i < cuts.length - 1; i++) {
      const a = cuts[i] + 0.022, b = cuts[i + 1] - 0.022;
      for (const x of [a, b]) for (const y of [-hw + 0.02, hw - 0.02]) bolts.push({ p: D.c.clone().addScaledVector(D.r, x).addScaledVector(D.u, y).addScaledVector(D.n, 0.0011), n: D.n.clone() });
    }
    for (const y of [-hw, hw]) ao(D.c.clone().addScaledVector(D.u, y), D.r, D.u, D.n, 0.98, 0.012, 0.75, 0.0008);
  }
  // iluminación de cabina: panel táctil en la parte delantera del escritorio izquierdo (DÍA/NOCHE y brillo de pantallas)
  {
    const n = DL.n.clone(), r = V3(1, 0, 0);
    const u = new THREE.Vector3().crossVectors(n, r).normalize();
    const pos = DL.c.clone().add(V3(0.30, 0, 0)).addScaledVector(n, 0.002);
    const PW = 1024, keys = lightKeys(PW, Math.round(PW * 0.07 / 0.24));
    slab(pos.clone().addScaledVector(n, -0.001), r, u, n, 0.255, 0.082, 0.008, M.bezel, 0.004);
    touch('tp_light', 'touch', pos.clone().addScaledVector(n, 0.002), r, u, n, 0.24, 0.07, PW, keys);
    label('ILUMINACIÓN', pos.clone().addScaledVector(u, 0.05).addScaledVector(n, 0.002), r, u, n, 0.11, 0.012);
  }
  desks = [DL, DR]; pedestal = { plane: FP, sci: atP(0, -0.08), pivot: atP(0, -0.16) };
  }
  // anclas de las consolas (pantallas HTML montadas en 3D): miran hacia los ojos
  const anchor = (id: string, pos: V, w: number, h: number, desk: { n: V }) => {
    const toEye = pos.clone().multiplyScalar(-1).normalize();
    const n = toEye.clone().lerp(desk.n, 0.35).normalize();
    const right = new THREE.Vector3().crossVectors(Z, n).normalize(); // derecha de quien mira la pantalla
    const r = right.lengthSq() > 1e-6 ? right : V3(0, -1, 0);
    const up = new THREE.Vector3().crossVectors(n, r).normalize();
    const rr = new THREE.Vector3().crossVectors(up, n).normalize();
    // marco físico detrás de la pantalla HTML
    slab(pos.clone().add(n.clone().multiplyScalar(-0.004)), rr, up, n, w + 0.03, h + 0.03, 0.03, M.bezel, 0.008);
    const hit = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: 0x000000 }));
    orient(hit, rr, up, n, pos.clone().add(n.clone().multiplyScalar(-0.002)));
    hit.userData.console = id; g.add(hit); pickables.push(hit);
    anchors.set(id, { id, pos: pos.clone(), right: rr, up, normal: n, widthM: w, heightM: h });
  };
  const [deskL, deskR] = desks, pedP = pedestal.plane;
  anchor('nav', V3(-0.03, 0.63, -0.225), 0.32, 0.34, deskL); // junto a la cadera: deja libre el mando de empuje del apoyabrazos
  anchor('sys', V3(0.04, -0.64, -0.215), 0.32, 0.36, deskR);
  anchor('log', V3(-0.3, -0.6, -0.215), 0.29, 0.34, deskR);
  // ciencia: pantalla desplegable. Guardada en el pedestal; al abrirla sube sobre un brazo hasta el pecho del piloto.
  const deployed = new Map<string, ConsoleAnchor>();
  const sciArm = { bezel: new THREE.Mesh(rbox(1, 1, 0.02, 2, 0.006), M.bezel), arm: new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.014, 1, 12), M.aluminum), pivot: pedestal.pivot };
  {
    const pos = pedestal.sci;
    anchors.set('sci', { id: 'sci', pos: pos.clone().add(pedP.n.clone().multiplyScalar(0.006)), right: pedP.r.clone(), up: pedP.u.clone(), normal: pedP.n.clone(), widthM: 0.2, heightM: 0.143 });
    const dPos = V3(0.37, 0, -0.235);
    const dn = dPos.clone().multiplyScalar(-1).normalize();
    const dr = new THREE.Vector3().crossVectors(Z, dn).normalize();
    const du = new THREE.Vector3().crossVectors(dn, dr).normalize();
    deployed.set('sci', { id: 'sci', pos: dPos, right: dr, up: du, normal: dn, widthM: 0.36, heightM: 0.257 });
    sciArm.bezel.visible = false; sciArm.arm.visible = false;
    add(sciArm.bezel); add(sciArm.arm);
    if (!HOR) slab(pos.clone().add(pedP.n.clone().multiplyScalar(0.004)), pedP.r, pedP.u, pedP.n, 0.22, 0.163, 0.02, M.bezel, 0.006);
    const hit = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.143), new THREE.MeshBasicMaterial({ color: 0x000000 }));
    orient(hit, pedP.r, pedP.u, pedP.n, pos.clone().add(pedP.n.clone().multiplyScalar(0.0045)));
    hit.userData.console = 'sci'; g.add(hit); pickables.push(hit);
  }

  /**
   * Puño ergonómico (mano izquierda; para la derecha se refleja): sección oval que se ensancha en la palma,
   * apoyo para el índice al frente y, del lado del pulgar (interior, −Y), selector tipo hat y botón con anillo luminoso.
   */
  const softTouch = M.withEnv(new THREE.MeshStandardMaterial({ color: 0x3a3e45, roughness: 0.55, metalness: 0.05, normalMap: M.leather.normalMap, normalScale: new THREE.Vector2(0.5, 0.5) }), 0.6);
  const ergoGrip = (ringMat: THREE.Material) => {
    const grip = new THREE.Group();
    const prof: [number, number][] = [[0, 0], [0.015, 0], [0.018, 0.006], [0.021, 0.02], [0.0235, 0.042], [0.0225, 0.062], [0.0195, 0.078], [0.0205, 0.09], [0.022, 0.1], [0.02, 0.11], [0.013, 0.117], [0, 0.12]];
    const lathe = new THREE.LatheGeometry(prof.map(([r, h]) => new THREE.Vector2(r, h)), 40);
    lathe.rotateX(Math.PI / 2);
    const body = new THREE.Mesh(lathe, softTouch);
    body.scale.set(1.18, 0.9, 1);
    grip.add(body);
    // apoyo del índice (frente, +X)
    const finger = new THREE.Mesh(new THREE.TorusGeometry(0.0095, 0.0036, 10, 20, Math.PI), M.aluminum);
    finger.rotation.set(Math.PI / 2, 0, -Math.PI / 2); finger.position.set(0.0255, 0, 0.066);
    grip.add(finger);
    // cabeza: placa del pulgar inclinada hacia el interior y arriba
    const thumbN = V3(0, -0.72, 0.7).normalize();
    const plate = new THREE.Mesh(rbox(0.03, 0.026, 0.006, 2, 0.003), M.metalDark);
    plate.position.set(0.002, -0.014, 0.104); plate.quaternion.setFromUnitVectors(V3(0, 0, 1), thumbN);
    grip.add(plate);
    const hat = new THREE.Group();
    const hatBase = new THREE.Mesh(new THREE.CylinderGeometry(0.0062, 0.007, 0.004, 16), M.aluminum); hatBase.rotation.x = Math.PI / 2;
    const hatCap = new THREE.Mesh(new THREE.BoxGeometry(0.009, 0.0028, 0.003), M.aluminum); hatCap.position.z = 0.003;
    const hatCap2 = hatCap.clone(); hatCap2.rotation.z = Math.PI / 2;
    hat.add(hatBase, hatCap, hatCap2);
    hat.position.set(0.008, -0.018, 0.107); hat.quaternion.setFromUnitVectors(V3(0, 0, 1), thumbN);
    grip.add(hat);
    const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.0048, 0.0048, 0.003, 16), M.metalDark); btn.rotation.x = Math.PI / 2;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.0056, 0.0012, 8, 24), ringMat);
    const button = new THREE.Group(); button.add(btn, ring);
    button.position.set(-0.007, -0.0175, 0.1005); button.quaternion.setFromUnitVectors(V3(0, 0, 1), thumbN);
    grip.add(button);
    // ligera inclinación natural: cabeza hacia afuera y adelante
    grip.rotation.set(-0.14, 0.12, 0);
    return grip;
  };

  // Mando de empuje en el apoyabrazos izquierdo: el antebrazo apoya y la mano cae sobre el puño.
  const throttleLever = new THREE.Group();
  const TQ = deck ? deck.throttle.clone() : V3(0.17, 0.31, -0.42);                   // centro del módulo
  const thumbMat = new THREE.MeshBasicMaterial({ color: 0x3a1a08, toneMapped: false });
  const throttleLeds: THREE.MeshBasicMaterial[] = [];
  {
    const housing = new THREE.Mesh(rbox(0.15, 0.09, 0.05, 4, 0.018), M.metalDark);
    housing.position.copy(TQ); add(housing);
    const top = new THREE.Mesh(rbox(0.13, 0.07, 0.004, 3, 0.0018), softTouch);
    top.position.copy(TQ).add(V3(0, 0, 0.0255)); add(top);
    // compuerta y escala de segmentos luminosos (del lado del pulgar)
    const gate = new THREE.Mesh(rbox(0.108, 0.014, 0.003, 2, 0.0012), M.matteBlack);
    gate.position.copy(TQ).add(V3(0, 0, 0.0276)); add(gate);
    for (let i = 0; i < 10; i++) {
      const m = new THREE.MeshBasicMaterial({ color: 0x1a1408, toneMapped: false });
      const seg = new THREE.Mesh(new THREE.BoxGeometry(0.0078, 0.0036, 0.0016), m);
      seg.position.copy(TQ).add(V3(-0.0495 + i * 0.011, -0.022, 0.0282));
      g.add(seg); throttleLeds.push(m);
    }
    label('EMPUJE      0    ·    50    ·    100 %', TQ.clone().add(V3(0, -0.0452, 0.002)), V3(1, 0, 0), V3(0, 0, 1), V3(0, -1, 0), 0.13, 0.012);
    // palanca: pivote dentro del módulo; vástago con collar, fuelle de goma y puño
    throttleLever.position.copy(TQ).add(V3(0, 0, -0.02));
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.0075, 0.0095, 0.09, 14), M.metalDark);
    shaft.rotation.x = Math.PI / 2; shaft.position.z = 0.045;
    const bellowsProf: THREE.Vector2[] = [];
    for (let k = 0; k <= 12; k++) bellowsProf.push(new THREE.Vector2(k % 2 ? 0.0105 : 0.0155, 0.042 + k * 0.0018));
    const bellows = new THREE.Mesh(new THREE.LatheGeometry(bellowsProf, 24), M.rubber);
    bellows.rotation.x = Math.PI / 2;
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.0125, 0.0125, 0.007, 20), M.aluminum);
    collar.rotation.x = Math.PI / 2; collar.position.z = 0.086;
    const grip = ergoGrip(thumbMat);
    grip.position.z = 0.089;
    throttleLever.add(shaft, bellows, collar, grip);
    throttleLever.traverse(c => { c.userData.control = 'throttle'; if ((c as THREE.Mesh).isMesh) { c.castShadow = true; pickables.push(c); } });
    g.add(throttleLever);
    controls.push({ id: 'throttle', act: 'throttle', v: '', label: 'EMPUJE', mesh: throttleLever, cap: null, capMat: null, kind: 'lever', lit: false, color: new THREE.Color(0xffffff), pos: TQ.clone() });
  }
  // Controlador de rotación (apoyabrazos derecho): mismo puño, reflejado para la mano derecha
  const stick = new THREE.Group();
  {
    const base = new THREE.Mesh(rbox(0.11, 0.09, 0.04, 4, 0.016), M.metalDark);
    const SP = deck ? deck.stick : V3(0.13, -0.31, -0.42);
    base.position.copy(SP).add(V3(0, 0, -0.02)); add(base);
    stick.position.copy(SP);
    const boot = new THREE.Mesh(new THREE.SphereGeometry(0.024, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), M.rubber); boot.rotation.x = Math.PI / 2;
    const sh = new THREE.Mesh(new THREE.CylinderGeometry(0.0085, 0.0105, 0.05, 12), M.metalDark); sh.rotation.x = Math.PI / 2; sh.position.z = 0.03;
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.006, 20), M.aluminum); collar.rotation.x = Math.PI / 2; collar.position.z = 0.054;
    const grip = ergoGrip(new THREE.MeshBasicMaterial({ color: 0x0f3a48, toneMapped: false }));
    grip.position.z = 0.057; grip.scale.y = -1;
    stick.add(boot, sh, collar, grip);
    add(stick);
    // se agarra con el ratón: arrastrar = deflectar (cabeceo, guiñada; con Alt, rolido)
    stick.traverse(c => { c.userData.control = 'stick'; if ((c as THREE.Mesh).isMesh) pickables.push(c); });
    controls.push({ id: 'stick', act: 'stick', v: '', label: 'ROTACIÓN', mesh: stick, cap: null, capMat: null, kind: 'stick', lit: false, color: new THREE.Color(0xffffff), pos: stick.position.clone() });
  }
  // Asiento: apoyabrazos, almohadones laterales y cabezal (periferia inferior y trasera)
  for (const s of [1, -1]) {
    const arm = new THREE.Mesh(rbox(0.42, 0.085, 0.06, 3, 0.025), M.leather);
    arm.position.set(-0.06, s * 0.31, -0.47); add(arm);
    const armBase = new THREE.Mesh(rbox(0.3, 0.07, 0.18, 2, 0.015), M.metalDark);
    armBase.position.set(-0.1, s * 0.31, -0.58); add(armBase);
    const bolster = new THREE.Mesh(rbox(0.5, 0.09, 0.16, 3, 0.04), M.fabric);
    bolster.position.set(-0.05, s * 0.23, -0.66); add(bolster);
    const wing = new THREE.Mesh(rbox(0.12, 0.08, 0.6, 3, 0.035), M.fabric);
    wing.position.set(-0.28, s * 0.25, -0.15); wing.rotation.z = s * 0.25; add(wing);
    // arnés
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.045, 0.5), new THREE.MeshStandardMaterial({ color: 0x3a3022, roughness: 0.95 }));
    strap.position.set(-0.17, s * 0.12, -0.25); strap.rotation.y = 0.35; add(strap);
  }
  { const cushion = new THREE.Mesh(rbox(0.5, 0.42, 0.1, 3, 0.04), M.fabric); cushion.position.set(-0.02, 0, -0.74); add(cushion);
    const back = new THREE.Mesh(rbox(0.1, 0.46, 0.8, 3, 0.04), M.fabric); back.position.set(-0.32, 0, -0.25); back.rotation.y = -0.2; add(back);
    const head = new THREE.Mesh(rbox(0.1, 0.3, 0.2, 3, 0.04), M.leather); head.position.set(-0.24, 0, 0.12); add(head); }

  // ════════════════════════════ DETALLES DE USO ════════════════════════════
  const cabinFx = addCabinDetails({ add, label, orient, M });
  // rotulación del panel del techo según la nave (la cabina se arma antes de elegirla)
  const tankPanel = {
    group: tankGroup, lamps: tankLamps, frames: tankFrames,
    setModel(model: string) {
      tankGroup.visible = model === 'albatros';
      drawOverhead((overheadTex!.image as HTMLCanvasElement).getContext('2d')!, model); overheadTex!.needsUpdate = true;
    },
  };
  const life = addCabinLife({ add, label, orient, M });

  // ════════════════════════════ ILUMINACIÓN INTERIOR ════════════════════════════
  // Cada luz puntual se evalúa en cada píxel de cada material de la cabina: son pocas y bien puestas. Dos focos
  // laterales bajos (iluminan tablero y apoyabrazos con los mandos), el domo, un único resplandor de las pantallas
  // y dos luces de evento (alarma, campo de pliegue) que sólo existen mientras están encendidas.
  const flood: THREE.PointLight[] = [];
  for (const s of [1, -1]) {
    const l = new THREE.PointLight(lampColor(LAMP_K.flood), 0.05, 1.5, 2);
    l.position.set(0.34, s * 0.42, -0.3); g.add(l); flood.push(l);
    // (en la Hornero son la luz de las líneas ámbar de las consolas laterales)
    if (HOR) { l.position.set(0.5, s * 0.66, -0.2); l.userData.day = new THREE.Color(0xffbe82); l.userData.k = 0.55; }
  }
  const dome = new THREE.PointLight(lampColor(LAMP_K.screen), 0.03, 3.4, 2); dome.position.set(-0.4, 0, 0.55); g.add(dome); flood.push(dome);
  const warn = new THREE.PointLight(0xff2a1a, 0, 0.75, 2); warn.position.set(0.58, -0.3, -0.27); warn.visible = false; g.add(warn);
  const warp = new THREE.PointLight(0xa58aff, 0, 3, 2); warp.position.set(-0.3, 0, 0.2); warp.visible = false; g.add(warp);
  const screenGlow: THREE.PointLight[] = [];
  { const l = new THREE.PointLight(lampColor(LAMP_K.screen), 0, 0.95, 2); l.position.set(0.5, 0, -0.36); g.add(l); screenGlow.push(l); }
  // luz de tablero: proyector de panel oculto sobre el tablero, cálido (≈ 3800 K), que baña la fascia, los marcos de las
  // pantallas y el panel inferior de arriba hacia abajo (como el "flood" de los paneles de los aviones). Caída suave; su
  // cono no alcanza la visera (le llega rasante y de espaldas).
  const panel = new THREE.SpotLight(lampColor(LAMP_K.panel), 0, 0.95, 0.95, 1, 2);
  panel.position.set(0.5, 0, -0.27); panel.target.position.set(0.6, 0, -0.44);
  if (HOR) { panel.position.set(0.44, 0, -0.16); panel.target.position.set(0.58, 0, -0.4); }
  g.add(panel, panel.target);
  // pantallas como emisores de área (su luz cae con el ángulo sólido, como la de un monitor real): tiñen el panel
  // inferior, los mandos, los apoyabrazos y los cantos de los marcos del color de lo que muestran
  // (cada luz puntual alarga la compilación de TODOS los sombreadores de la cabina: con nueve, el vigía de la GPU
  // integrada mataba el contexto. Las pantallas comparten el resplandor único, teñido con el color medio de las tres.)
  // el parabrisas como emisor: la luz del cuerpo que lo llena (planeta, luna) entra por todo el vidrio
  const winLight = (() => {
    const ref = ALB ? albatrosWindshieldRefs() : HOR ? horneroWindshieldRefs() : null;
    const base = ref ? ref.base : W.baseL.clone().add(W.baseR).multiplyScalar(0.5), top = ref ? ref.top : W.topL.clone().add(W.topR).multiplyScalar(0.5);
    const Yw = top.clone().sub(base).normalize();
    const nIn = new THREE.Vector3().crossVectors(V3(0, 1, 0), Yw).normalize();
    if (nIn.dot(base.clone().add(top).multiplyScalar(-0.5)) < 0) nIn.negate();
    // luz puntual lejana detrás del vidrio, en el eje del parabrisas: ilumina lo que mira hacia él
    // el parabrisas no es una fuente infinita: caída al cuadrado y alcance acotado a la cabina
    const l = new THREE.PointLight(0xffffff, 0, 6, 2);
    l.position.copy(base).add(top).multiplyScalar(0.5).addScaledVector(nIn, -1.2);
    g.add(l);
    return l;
  })();
  // luz de lectura en el nervio del techo, por delante de los ojos: cono cálido sobre la visera y el tablero
  const map = new THREE.SpotLight(lampColor(LAMP_K.task), 0, 1.9, 0.78, 0.85, 2);
  const mapZ = albFrames ? albFrames.spineZ(0.42) - 0.045 : HOR ? horneroRoofZ(0.49) - 0.012 : 0.472, mapX = HOR ? 0.49 : 0.42;   // bajo el nervio del techo
  map.position.set(mapX, 0, mapZ - 0.017); map.target.position.set(0.74, 0, -0.38);
  if (HOR) { map.angle = 0.6; map.target.position.set(0.6, 0, -0.38); }   // el haz no pisa el marco del parabrisas
  g.add(map, map.target);
  {
    const puck = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.03, 0.014, 24).rotateX(Math.PI / 2), M.metalDark);
    puck.position.set(mapX, 0, mapZ); add(puck);
    const lensM = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffe8cc).multiplyScalar(0.9), toneMapped: false });
    const lensP = new THREE.Mesh(new THREE.CircleGeometry(0.018, 20), lensM);
    lensP.position.set(mapX, 0, mapZ - 0.0075); lensP.rotation.x = Math.PI; g.add(lensP);
  }

  // Tornillos (instanciados)
  // cabeza de tornillo de cabeza redondeada (bisel en el borde superior) con 10 lados
  const boltGeo = new THREE.CylinderGeometry(0.0034, 0.0042, 0.0026, 10);
  boltGeo.rotateX(Math.PI / 2);
  const inst = new THREE.InstancedMesh(boltGeo, M.bolt, bolts.length);
  const tmp = new THREE.Object3D();
  bolts.forEach((b, i) => { tmp.position.copy(b.p); tmp.lookAt(b.p.clone().add(b.n)); tmp.updateMatrix(); inst.setMatrixAt(i, tmp.matrix); });
  g.add(inst);

  // ── Parasol enrollable (como en las cabinas reales): casete en el arco superior y lámina ahumada que baja a lo
  // largo del parabrisas; se tira de la barra con agarre (arrastrar) o con P. Filtra ≈ 85 % de la luz y da sombra.
  // tira de luz de cortesía (bajo el casete del parasol): sigue a la luz de lectura (de noche, roja y tenue)
  const courtesyMat = new THREE.MeshBasicMaterial({ color: 0xffe6cc, toneMapped: false });
  const courtesyHalo = new THREE.MeshBasicMaterial({ map: stripGlowTexture(), color: 0xffd8b0, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const visor = (() => {
    // (en la Albatros cuelga del ápice del arco: la bóveda se angosta arriba y la lámina es más angosta y más vertical)
    const ref = ALB ? albatrosWindshieldRefs() : HOR ? horneroWindshieldRefs() : null;
    const top0 = ref ? ref.top : W.topL.clone().add(W.topR).multiplyScalar(0.5), base0 = ref ? (HOR ? ref.base : V3(1.12, 0, -0.38)) : W.baseL.clone().add(W.baseR).multiplyScalar(0.5);
    const down = base0.clone().sub(top0).normalize();
    const nIn = new THREE.Vector3().crossVectors(V3(0, -1, 0), down.clone().negate()).normalize(); // hacia el piloto
    const top = top0.clone().addScaledVector(down, 0.035).addScaledVector(nIn, 0.03);
    const width = ALB ? 0.62 : HOR ? 0.84 : 1.22, length = HOR ? 0.36 : 0.42;
    const rr = V3(0, -1, 0), uu = down.clone().negate();
    // casete: carcasa extruida (no un tubo) con frente inclinado hacia el piloto, aristas biseladas que captan la luz,
    // ranura de salida de la lámina, tira de luz de cortesía hacia el tablero, ménsulas atornilladas y rótulo
    {
      // perfil en (a = arriba a lo largo del vidrio, b = hacia el piloto); se extruye a lo ancho de la cabina
      const A = uu, Bn = nIn, Cw = new THREE.Vector3().crossVectors(A, Bn).normalize();
      const pr = new THREE.Shape([[-0.019, -0.006], [0.016, -0.007], [0.021, -0.002], [0.022, 0.02], [0.017, 0.029], [-0.008, 0.032], [-0.016, 0.027], [-0.02, 0.016], [-0.02, 0.0]].map(([a, b]) => new THREE.Vector2(a, b)));
      const L = width + 0.05;
      const hg = new THREE.ExtrudeGeometry(pr, { depth: L, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.0016, bevelSegments: 2, curveSegments: 2 });
      hg.translate(0, 0, -L / 2); hg.computeVertexNormals(); boxUV(hg);   // textura en metros, como las demás piezas
      const housing = new THREE.Mesh(hg, M.metal);
      orient(housing, A, Bn, Cw, top); add(housing);
      const P = (a: number, b: number, c = 0) => top.clone().addScaledVector(A, a).addScaledVector(Bn, b).addScaledVector(Cw, c);
      // cara frontal: banda de aluminio cepillado con el rótulo, y tornillos cada 30 cm
      const faceU = P(-0.008, 0.032).sub(P(0.017, 0.029)).normalize().negate();   // a lo largo de la cara frontal, hacia arriba
      const faceN = new THREE.Vector3().crossVectors(Cw, faceU).normalize();
      if (faceN.dot(Bn) < 0) faceN.negate();
      const faceR = new THREE.Vector3().crossVectors(faceU, faceN).normalize();   // base derecha (a la derecha del piloto)
      const trim = new THREE.Mesh(rbox(L - 0.08, 0.009, 0.0016, 2, 0.0007), M.aluminum);
      orient(trim, faceR, faceU, faceN, P(0.0045, 0.0322)); add(trim);
      for (let c = -L / 2 + 0.085; c <= L / 2 - 0.08; c += ALB ? 0.25 : 0.275) bolts.push({ p: P(0.0045, 0.0335, c + 0.012), n: faceN.clone() });
      label('PARASOL  ▼  TIRAR · P', P(0.0046, 0.0332, ALB ? -0.1 : -0.2), faceR, faceU, faceN, 0.13, 0.0072, '#c8d0d8', 0.8);
      // chaflán inferior: tira de luz de cortesía (difusor lechoso) que baña la visera y el tablero
      const chU = P(-0.016, 0.027).sub(P(-0.02, 0.016)).normalize();
      const chN = new THREE.Vector3().crossVectors(Cw, chU).normalize();
      if (chN.dot(Bn) < 0) chN.negate();
      const chR = new THREE.Vector3().crossVectors(chU, chN).normalize();
      const strip = new THREE.Mesh(new THREE.PlaneGeometry(L - (ALB ? 0.12 : 0.24), 0.0042), courtesyMat);
      orient(strip, chR, chU, chN, P(-0.018, 0.0218).addScaledVector(chN, 0.0021)); g.add(strip);
      const glow = new THREE.Mesh(new THREE.PlaneGeometry(L - (ALB ? 0.1 : 0.2), 0.03), courtesyHalo);   // difusión del difusor y luz que rebota en la carcasa
      orient(glow, chR, chU, chN, P(-0.018, 0.0218).addScaledVector(chN, 0.0026)); glow.renderOrder = 6; glow.raycast = () => {}; g.add(glow);
      // ranura de salida de la lámina (sombra profunda bajo la carcasa)
      const slot = new THREE.Mesh(new THREE.PlaneGeometry(L - 0.04, 0.006), new THREE.MeshBasicMaterial({ color: 0x020203 }));
      orient(slot, Cw, Bn, A.clone().negate(), P(-0.0222, 0.008)); g.add(slot);
      // ménsulas de los extremos: chapa doblada atornillada al arco
      for (const sd of [1, -1]) {
        const br = new THREE.Mesh(rbox(0.05, 0.05, 0.008, 2, 0.003), M.metalDark);
        orient(br, A, Bn, Cw, P(0.004, 0.012, sd * (L / 2 + 0.006))); add(br);
        for (const a of [-0.012, 0.016]) bolts.push({ p: P(a, 0.012, sd * (L / 2 + 0.0105)), n: Cw.clone().multiplyScalar(sd) });
      }
    }
    // lámina (crece desde el casete hacia abajo)
    const geo = new THREE.PlaneGeometry(width, 1); geo.translate(0, -0.5, 0);
    const filmMat = new THREE.MeshStandardMaterial({ color: 0x0f1216, roughness: 0.75, metalness: 0, transparent: true, opacity: 0.86, side: THREE.DoubleSide, depthWrite: false });
    const film = new THREE.Mesh(geo, filmMat);
    orient(film, rr, uu, nIn, top);
    film.scale.y = 0.001; film.castShadow = true; film.receiveShadow = false; film.renderOrder = 7; film.visible = false;
    g.add(film);
    // barra inferior con agarre central (se arrastra)
    const bar = new THREE.Group();
    const rail = new THREE.Mesh(rbox(width + 0.02, 0.016, 0.01, 2, 0.004), M.aluminum);
    const grip = new THREE.Mesh(rbox(0.07, 0.022, 0.024, 2, 0.008), M.rubber);
    grip.position.z = 0.012;
    bar.add(rail, grip);
    orient(bar, rr, uu, nIn, top);
    bar.traverse(c => { c.userData.control = 'visor'; if ((c as THREE.Mesh).isMesh) { c.castShadow = true; pickables.push(c); } });
    g.add(bar);
    controls.push({ id: 'visor', act: 'visor', v: '', label: 'PARASOL', mesh: grip, cap: null, capMat: null, kind: 'lever', lit: false, color: new THREE.Color(0xffffff), pos: top.clone() });
    return { film, bar, top, down, n: nIn, width, length };
  })();

  // ── Reflejo de las pantallas en el parabrisas: imagen virtual de cada pantalla detrás del vidrio ──
  // El parabrisas está tan inclinado que un espejo con su plano real vería las pantallas de canto. Como en el
  // reflejo del tablero de un auto, la imagen asoma sobre la visera: a la distancia del recorrido óptico
  // (ojo → vidrio → pantalla ≈ 1,5 m), del mismo tamaño que la pantalla, invertida (su borde superior, el más
  // cercano al vidrio, queda abajo) y con la reflectancia de Fresnel del vidrio a ese ángulo (≈ 4 %, algo realzada).
  const screenGhosts: THREE.MeshBasicMaterial[] = [];
  {
    const D = 1.5, el = THREE.MathUtils.degToRad(-12.5);
    for (const id of ['target', 'tactical', 'status']) {
      const scr = screens.get(id)!;
      const sy = scr.center.y;
      const pos = V3(Math.sqrt(D * D - sy * sy) * Math.cos(el), sy, D * Math.sin(el));
      const nn = pos.clone().multiplyScalar(-1).normalize();
      const rr = new THREE.Vector3().crossVectors(Z, nn).normalize();
      const uu = new THREE.Vector3().crossVectors(nn, rr).normalize();
      const sw = id === 'tactical' ? 0.25 : 0.215, sh = 0.118;   // mismo tamaño que la pantalla
      const geo = new THREE.PlaneGeometry(sw, sh);
      const uvA = geo.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < uvA.count; i++) uvA.setY(i, 1 - uvA.getY(i));
      const mat = new THREE.MeshBasicMaterial({ map: scr.tex, transparent: true, opacity: 0.11, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
      mat.color = scr.mat.color; // sigue al encendido de la pantalla
      // el reflejo en un vidrio grueso e inclinado, visto desde ~1,5 m y fuera de foco (los ojos enfocan afuera), no deja
      // leer el texto: se ve el resplandor de cada pantalla. Se muestrea un nivel de mip alto (≈ 1/16 de la resolución)
      // en cinco tomas, algo desaturado, con bordes que se desvanecen y más fuerte abajo (Fresnel: el rayo llega más
      // rasante al pie del parabrisas)
      mat.onBeforeCompile = (sh) => {
        sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `
          #ifdef USE_MAP
            vec2 gu = vMapUv; float gb = 4.2; vec2 go = vec2(0.035, 0.06);
            vec4 sampledDiffuseColor = 0.36 * texture2D(map, gu, gb)
              + 0.16 * (texture2D(map, gu + vec2(go.x, 0.0), gb) + texture2D(map, gu - vec2(go.x, 0.0), gb)
                      + texture2D(map, gu + vec2(0.0, go.y), gb) + texture2D(map, gu - vec2(0.0, go.y), gb));
            float gl = dot(sampledDiffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
            sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, vec3(gl), 0.45);
            vec2 ge = smoothstep(vec2(0.0), vec2(0.22, 0.3), gu) * smoothstep(vec2(0.0), vec2(0.22, 0.3), 1.0 - gu);
            sampledDiffuseColor.rgb *= ge.x * ge.y * mix(0.6, 1.25, gu.y);   // uv invertida: gu.y = 1 es el borde de abajo
            diffuseColor *= sampledDiffuseColor;
          #endif`);
      };
      mat.customProgramCacheKey = () => 'scrGhostBlur';
      const gm = new THREE.Mesh(geo, mat);
      orient(gm, rr, uu, nn, pos);
      gm.renderOrder = 6; gm.raycast = () => {};
      g.add(gm); screenGhosts.push(mat);
    }
  }
  // rendimiento: las piezas de menos de 3 cm (bulones, remaches, tornillos) no se ven en el reflejo del vidrio
  g.updateMatrixWorld(true);
  g.traverse(o => { const mm = o as THREE.Mesh; if (!mm.isMesh || mirrors.includes(mm as unknown as Reflector)) return; mm.geometry.computeBoundingSphere(); const sc = mm.getWorldScale(new THREE.Vector3()); if (mm.geometry.boundingSphere!.radius * Math.max(sc.x, sc.y, sc.z) < 0.03) noReflect.push(mm); });
  const model = { group: g, screens, controls, lamps, anchors, deployed, sciArm, interiorLights: { flood, warn, warp, screenGlow, panel, window: winLight, map }, throttleLever, stick, visor, throttleLeds, thumbMat, mats: M, pickables, glassFx: { dust: dustMat, smudge: smudgeMat, frost: frostMat, mirrors, mirrorFront, screenGhosts }, films, cabinFx, life, tankPanel, spills, courtesy: [courtesyMat, courtesyHalo], knob: deck?.knob ?? null };
  // rendimiento: lo que no se anima ni recibe clics se fusiona por material (todo lo referenciado por el modelo queda aparte)
  const keep = new Set<THREE.Object3D>();
  const visit = (v: unknown, depth: number): void => {
    if (!v || depth > 4 || v instanceof THREE.Material || v instanceof THREE.Texture) return;
    if (v instanceof THREE.Object3D) { keep.add(v); return; }
    if (Array.isArray(v)) { v.forEach(x => visit(x, depth + 1)); return; }
    if (v instanceof Map) { v.forEach(x => visit(x, depth + 1)); return; }
    if (typeof v === 'object') for (const x of Object.values(v as object)) visit(x, depth + 1);
  };
  for (const [k, v] of Object.entries(model)) if (k !== 'group' && k !== 'mats') visit(v, 0);
  mergeStatic(g, keep);
  return model;
}

/** Polvo, marcas de limpieza y rayas finas en el cristal (canal de luz: se ve sólo a contraluz). */
function glassDustTexture(): THREE.CanvasTexture {
  const W = 1024, H = 512;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d')!;
  x.fillStyle = '#000'; x.fillRect(0, 0, W, H);
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < 2600; i++) { const a = 0.15 + rnd() * 0.5; x.fillStyle = `rgba(255,250,240,${a})`; x.fillRect(rnd() * W, rnd() * H, 1 + rnd() * 1.5, 1 + rnd() * 1.5); }
  // arcos de limpieza (trapo) y rayas finas
  x.lineCap = 'round';
  for (let i = 0; i < 9; i++) {
    x.strokeStyle = `rgba(255,250,240,${0.012 + rnd() * 0.02})`; x.lineWidth = 30 + rnd() * 50;
    const cx = rnd() * W, cy = H * (0.4 + rnd() * 0.9), r = 120 + rnd() * 260, a0 = Math.PI * (1.1 + rnd() * 0.3);
    x.beginPath(); x.arc(cx, cy, r, a0, a0 + 0.5 + rnd() * 0.6); x.stroke();
  }
  for (let i = 0; i < 18; i++) {
    x.strokeStyle = `rgba(255,255,255,${0.06 + rnd() * 0.1})`; x.lineWidth = 0.8;
    const sx = rnd() * W, sy = rnd() * H, l = 20 + rnd() * 90, an = rnd() * Math.PI;
    x.beginPath(); x.moveTo(sx, sy); x.lineTo(sx + Math.cos(an) * l, sy + Math.sin(an) * l); x.stroke();
  }
  // picaduras de micrometeoroides y de basura orbital en el vidrio exterior (años de vuelo: el del transbordador volvía
  // con decenas): un cráter brillante de 0,1–1 mm con su anillo de astillado y unas grietas radiales cortas
  for (let i = 0; i < 26; i++) {
    const px = rnd() * W, py = rnd() * H, r0 = 1.2 + rnd() * (i < 3 ? 5 : 2.2);
    const gr = x.createRadialGradient(px, py, 0, px, py, r0 * 3); gr.addColorStop(0, 'rgba(255,252,245,0.95)'); gr.addColorStop(0.35, 'rgba(255,250,240,0.35)'); gr.addColorStop(1, 'rgba(255,250,240,0)');
    x.fillStyle = gr; x.beginPath(); x.arc(px, py, r0 * 3, 0, 7); x.fill();
    x.strokeStyle = 'rgba(255,255,255,0.5)'; x.lineWidth = 0.7;
    const n = 3 + Math.floor(rnd() * 4);
    for (let k = 0; k < n; k++) { const an = rnd() * Math.PI * 2, l = r0 * (2 + rnd() * 4); x.beginPath(); x.moveTo(px + Math.cos(an) * r0, py + Math.sin(an) * r0); x.lineTo(px + Math.cos(an) * l, py + Math.sin(an) * l); x.stroke(); }
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Escarcha en los vidrios: cristales que crecen desde los bordes (más en las esquinas), como en una ventana fría. */
function glassFrostTexture(): THREE.CanvasTexture {
  const W = 512, H = 512, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d')!;
  let seed = 23; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  x.clearRect(0, 0, W, H);
  // velo blanquecino junto a los bordes
  for (const [gx, gy, gw, gh] of [[0, 0, W, 70], [0, H - 90, W, 90], [0, 0, 70, H], [W - 70, 0, 70, H]]) {
    const vertical = gw < gh, g = vertical ? x.createLinearGradient(gx === 0 ? 0 : W, 0, gx === 0 ? 70 : W - 70, 0) : x.createLinearGradient(0, gy === 0 ? 0 : H, 0, gy === 0 ? 70 : H - 90);
    g.addColorStop(0, 'rgba(230,240,248,0.55)'); g.addColorStop(1, 'rgba(230,240,248,0)'); x.fillStyle = g; x.fillRect(gx, gy, gw, gh);
  }
  // helechos de escarcha: ramas que nacen del borde y se bifurcan
  const branch = (px: number, py: number, an: number, l: number, w: number, depth: number) => {
    const ex = px + Math.cos(an) * l, ey = py + Math.sin(an) * l;
    x.strokeStyle = `rgba(240,248,255,${0.25 + 0.4 * w})`; x.lineWidth = w * 2.2; x.beginPath(); x.moveTo(px, py); x.lineTo(ex, ey); x.stroke();
    if (depth > 0) for (let k = 1; k <= 3; k++) { const f = k / 4, bx = px + (ex - px) * f, by = py + (ey - py) * f; for (const s of [1, -1]) if (rnd() < 0.8) branch(bx, by, an + s * (0.7 + rnd() * 0.4), l * 0.42, w * 0.6, depth - 1); }
  };
  for (let i = 0; i < 46; i++) {
    const side = Math.floor(rnd() * 4), t = rnd();
    const [px, py, an] = side === 0 ? [t * W, 0, Math.PI / 2] : side === 1 ? [t * W, H, -Math.PI / 2] : side === 2 ? [0, t * H, 0] : [W, t * H, Math.PI];
    branch(px, py, an + (rnd() - 0.5) * 0.9, 40 + rnd() * 70, 1, 2);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Oscurecimiento junto a los marcos (espesor del cristal y sellos). */
function glassEdgeTexture(): THREE.CanvasTexture {
  const W = 512, H = 256;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d')!;
  x.clearRect(0, 0, W, H);
  const band = (x0: number, y0: number, x1: number, y1: number) => {
    const g = x.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, 'rgba(2,8,7,0.88)'); g.addColorStop(0.35, 'rgba(10,30,26,0.45)'); g.addColorStop(1, 'rgba(10,30,26,0)');   // canto verdoso del laminado
    x.fillStyle = g; x.fillRect(0, 0, W, H);
  };
  band(0, 0, 26, 0); band(W, 0, W - 26, 0); band(0, H, 0, H - 22); band(0, 0, 0, 14);
  const t = new THREE.CanvasTexture(c);
  return t;
}

/** Panel superior de disyuntores: secciones por sistema, filas de interruptores y leyendas retroiluminadas. */
function overheadPanelTexture(model = 'golondrina'): THREE.CanvasTexture {
  const W = 1024, H = 826;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  drawOverhead(c.getContext('2d')!, model);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
/** Panel del techo: seis secciones de disyuntores; en la Albatros, la de propulsión es la de los tanques desmontables
 *  (sus lámparas y pulsadores son piezas aparte, encima de la textura). */
function drawOverhead(x: CanvasRenderingContext2D, model: string) {
  const W = 1024, H = 826;
  x.fillStyle = '#141619'; x.fillRect(0, 0, W, H);
  const sections: [string, number][] = [['ENERGÍA', 10], ['SOPORTE VITAL', 8], ['AVIÓNICA', 9], ['PROPULSIÓN', 8], ['PLIEGUE', 6], ['INSTRUMENTOS', 10]];
  let seed = 11;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  sections.forEach(([name, n], si) => {
    const col = si % 2, row = Math.floor(si / 2);
    const x0 = 40 + col * 492, y0 = 40 + row * 262;
    x.strokeStyle = 'rgba(200,210,220,0.35)'; x.lineWidth = 2; x.strokeRect(x0, y0, 452, 230);
    if (model === 'albatros' && name === 'PROPULSIÓN') {
      // franja de advertencia arriba, rótulos de las lámparas de cada par y la nota de uso
      for (let k = 0; k < 18; k++) { x.fillStyle = k % 2 ? '#1a1a1a' : '#c9a21c'; x.beginPath(); x.moveTo(x0 + k * 25, y0); x.lineTo(x0 + k * 25 + 12, y0); x.lineTo(x0 + k * 25 + 4, y0 + 8); x.lineTo(x0 + k * 25 - 8, y0 + 8); x.fill(); }
      x.fillStyle = '#d8dde2'; x.font = '600 23px "Segoe UI", system-ui, sans-serif'; x.textBaseline = 'top';
      x.fillText('TANQUES DESMONTABLES', x0 + 14, y0 + 16);
      x.fillStyle = 'rgba(200,210,220,0.75)'; x.font = '600 15px "Segoe UI", system-ui, sans-serif'; x.textAlign = 'center';
      for (let j = 0; j < 6; j++) x.fillText(`PAR ${j + 1}`, OV_LAMP_X0 + j * OV_LAMP_DX, OV_LAMP_Y + 22);
      x.font = '500 13px "Segoe UI", system-ui, sans-serif'; x.fillStyle = 'rgba(200,210,220,0.6)';
      x.fillText('VERDE CON LH₂ · ÁMBAR VACÍO · PULSAR PARA ELEGIR', x0 + 226, OV_LAMP_Y + 44);
      x.fillText('SIN ELEGIR: LOS PARES VACÍOS · 1 ARMAR · 2 SOLTAR', x0 + 226, 515);
      x.textAlign = 'left';
      return;
    }
    x.fillStyle = '#d8dde2'; x.font = '600 26px "Segoe UI", system-ui, sans-serif'; x.textBaseline = 'top';
    x.fillText(name, x0 + 14, y0 + 12);
    for (let i = 0; i < n; i++) {
      const bx = x0 + 18 + (i % 5) * 86, by = y0 + 62 + Math.floor(i / 5) * 82;
      x.fillStyle = '#0a0b0c'; x.fillRect(bx, by, 60, 44);
      const on = rnd() > 0.12;
      x.fillStyle = on ? '#cfd5da' : '#555'; x.fillRect(bx + 18, by + (on ? 6 : 22), 24, 16);
      x.fillStyle = on ? '#5cff8a' : '#ffb347'; x.beginPath(); x.arc(bx + 52, by + 8, 4, 0, 7); x.fill();
      x.fillStyle = 'rgba(200,210,220,0.6)'; x.font = '500 14px "Segoe UI", system-ui, sans-serif';
      x.fillText(`${name.slice(0, 3)}-${i + 1}`, bx + 4, by + 48);
    }
  });
}
/** Posiciones (en píxeles de la textura del panel del techo) de las piezas de la sección de tanques. */
const OV_LAMP_X0 = 570, OV_LAMP_DX = 72, OV_LAMP_Y = 372, OV_BTN_Y = 462;

/** Sombra de contacto: rectángulo con bordes difusos (alfa), núcleo pleno en el 60 % central. */
let aoTex: THREE.CanvasTexture | null = null;
function aoTexture(): THREE.CanvasTexture {
  if (aoTex) return aoTex;
  const N = 128, c = document.createElement('canvas'); c.width = c.height = N;
  const x = c.getContext('2d')!, img = x.createImageData(N, N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const u = Math.abs((i + 0.5) / N - 0.5) * 2, v = Math.abs((j + 0.5) / N - 0.5) * 2;
    const f = (t: number) => 1 - THREE.MathUtils.smoothstep(t, 0.45, 1);
    const a = Math.pow(f(u) * f(v), 1.3) * 255, o = (j * N + i) * 4;
    img.data[o] = img.data[o + 1] = img.data[o + 2] = a; img.data[o + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  aoTex = new THREE.CanvasTexture(c);
  return aoTex;
}

/** Costura de la visera: puntadas claras en línea (alfa). */
function stitchMat(): THREE.MeshStandardMaterial {
  const c = document.createElement('canvas'); c.width = 512; c.height = 8;
  const x = c.getContext('2d')!;
  x.fillStyle = '#000'; x.fillRect(0, 0, 512, 8);
  x.fillStyle = '#fff'; for (let i = 0; i < 512; i += 8) x.fillRect(i + 1, 2, 5, 4);
  const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; t.repeat.set(3, 1); t.anisotropy = 8;
  return new THREE.MeshStandardMaterial({ color: 0x55585d, roughness: 0.8, metalness: 0, alphaMap: t, transparent: true, opacity: 0.75, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
}

/** Marco de pantalla con bisel real: rectángulo redondeado con hueco, extruido con chaflán redondeado en ambas aristas.
 *  La abertura es exactamente w × h; el marco ocupa `border` a cada lado y sobresale `depth` (más el bisel). */
function bevelFrame(w: number, h: number, border: number, depth: number): THREE.BufferGeometry {
  const bs = 0.0022, bt = 0.0018;
  const ow = w + 2 * border - 2 * bs, oh = h + 2 * border - 2 * bs, rad = 0.005;
  const sh = new THREE.Shape();
  sh.moveTo(-ow / 2 + rad, -oh / 2); sh.lineTo(ow / 2 - rad, -oh / 2); sh.quadraticCurveTo(ow / 2, -oh / 2, ow / 2, -oh / 2 + rad);
  sh.lineTo(ow / 2, oh / 2 - rad); sh.quadraticCurveTo(ow / 2, oh / 2, ow / 2 - rad, oh / 2);
  sh.lineTo(-ow / 2 + rad, oh / 2); sh.quadraticCurveTo(-ow / 2, oh / 2, -ow / 2, oh / 2 - rad);
  sh.lineTo(-ow / 2, -oh / 2 + rad); sh.quadraticCurveTo(-ow / 2, -oh / 2, -ow / 2 + rad, -oh / 2);
  const hw = w / 2 + bs, hh = h / 2 + bs, hr = 0.002;
  const hole = new THREE.Path();
  hole.moveTo(-hw + hr, -hh); hole.quadraticCurveTo(-hw, -hh, -hw, -hh + hr); hole.lineTo(-hw, hh - hr); hole.quadraticCurveTo(-hw, hh, -hw + hr, hh);
  hole.lineTo(hw - hr, hh); hole.quadraticCurveTo(hw, hh, hw, hh - hr); hole.lineTo(hw, -hh + hr); hole.quadraticCurveTo(hw, -hh, hw - hr, -hh); hole.lineTo(-hw + hr, -hh);
  sh.holes.push(hole);
  const geo = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: true, bevelThickness: bt, bevelSize: bs, bevelSegments: 3, curveSegments: 4 });
  geo.translate(0, 0, bt);
  geo.computeVertexNormals();
  return geo;
}

/** Sombra interior del marco sobre el vidrio de la pantalla: borde oscuro difuso, más ancho arriba (la luz viene del
 *  techo) y una viñeta suave en las esquinas. Textura compartida. */
let innerShadow: THREE.MeshBasicMaterial | null = null;
function innerShadowMat(): THREE.MeshBasicMaterial {
  if (innerShadow) return innerShadow;
  const W = 256, H = 144, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d')!, img = x.createImageData(W, H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const u = (i + 0.5) / W, v = (j + 0.5) / H;   // v = 0 arriba
    const e = (d: number, k: number) => Math.exp(-d / k);
    let a = 0.85 * e(v, 0.045) + 0.5 * e(1 - v, 0.025) + 0.6 * e(u, 0.02) + 0.6 * e(1 - u, 0.02);
    const du = u - 0.5, dv = v - 0.5;
    a += 0.22 * Math.pow(Math.min(1, (du * du + dv * dv) * 4), 2);
    const o = (j * W + i) * 4;
    img.data[o] = img.data[o + 1] = img.data[o + 2] = Math.min(255, a * 255); img.data[o + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  innerShadow = new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: t, transparent: true, opacity: 0.8, depthWrite: false });
  return innerShadow;
}

/** Reflejo fijo y tenue en el vidrio de una pantalla: el techo claro arriba y una banda diagonal suave. */
let sheen: THREE.MeshBasicMaterial | null = null;
function sheenMat(): THREE.MeshBasicMaterial {
  if (sheen) return sheen;
  const W = 256, H = 144, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d')!;
  x.fillStyle = '#000'; x.fillRect(0, 0, W, H);
  const top = x.createLinearGradient(0, 0, 0, H * 0.45); top.addColorStop(0, 'rgba(200,215,235,0.55)'); top.addColorStop(1, 'rgba(200,215,235,0)');
  x.fillStyle = top; x.fillRect(0, 0, W, H);
  x.save(); x.translate(W * 0.62, H * 0.5); x.rotate(-0.55);
  const band = x.createLinearGradient(-60, 0, 60, 0); band.addColorStop(0, 'rgba(220,230,245,0)'); band.addColorStop(0.45, 'rgba(220,230,245,0.35)'); band.addColorStop(0.55, 'rgba(220,230,245,0.35)'); band.addColorStop(1, 'rgba(220,230,245,0)');
  x.fillStyle = band; x.fillRect(-60, -200, 120, 400);
  x.restore();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  sheen = new THREE.MeshBasicMaterial({ map: t, transparent: true, opacity: 0.09, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  return sheen;
}

/** Rejilla del desempañador: chapa oscura con ranuras alargadas en el sentido del aire (hacia el vidrio). */
function ventTexture(): THREE.CanvasTexture {
  const W = 1024, H = 34, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d')!;
  x.fillStyle = '#3a3d42'; x.fillRect(0, 0, W, H);
  for (let i = 6; i < W - 6; i += 14) {
    x.fillStyle = '#050506'; x.beginPath(); x.roundRect(i, 6, 8, H - 12, 3); x.fill();
    x.fillStyle = 'rgba(160,168,178,0.35)'; x.fillRect(i, H - 6, 8, 1);   // canto iluminado de cada ranura
  }
  x.strokeStyle = '#121315'; x.lineWidth = 2; x.strokeRect(1, 1, W - 2, H - 2);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

/** Tarjeta plastificada de la visera: frecuencias de las estaciones y códigos de acople, gastada en las esquinas. */
/** Derrame de la luz de una pantalla de w × h (m) sobre lo que la rodea, en una lámina de (w + 2·m) × (h + 2·m):
 *  nulo sobre la imagen, máximo junto a su borde y con caída exponencial de escala `k` (m). Más fuerte abajo (la
 *  pantalla mira hacia el piloto y algo hacia abajo) y algo más débil arriba. `peak` = brillo junto al borde. */
const spillCache = new Map<string, THREE.CanvasTexture>();
function spillTexture(w: number, h: number, margin: number, k: number, peak: number): THREE.CanvasTexture {
  const key = [w, h, margin, k, peak].join(':');
  const hit = spillCache.get(key); if (hit) return hit;
  const W = 256, H = Math.round(256 * (h + 2 * margin) / (w + 2 * margin));
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d')!, img = x.createImageData(W, H);
  const sw = w + 2 * margin, sh = h + 2 * margin;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const px = ((i + 0.5) / W - 0.5) * sw, py = (0.5 - (j + 0.5) / H) * sh;   // py > 0 arriba
    const dx = Math.max(0, Math.abs(px) - w / 2), dy = Math.max(0, Math.abs(py) - h / 2);
    const d = Math.hypot(dx, dy);
    let a = 0;
    if (d > 0) {
      const dirK = py < -h / 2 ? 1.25 : py > h / 2 ? 0.7 : 1;
      a = peak * Math.exp(-d / (k * dirK)) * dirK;
      // se apaga en el borde de la lámina (sin cortes)
      const ex = Math.min(sw / 2 - Math.abs(px), sh / 2 - Math.abs(py)) / (margin * 0.35);
      a *= THREE.MathUtils.clamp(ex, 0, 1);
    }
    const o = (j * W + i) * 4; img.data[o] = img.data[o + 1] = img.data[o + 2] = Math.min(255, a * 255); img.data[o + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  spillCache.set(key, t);
  return t;
}

/** Resplandor de una tira de luz lineal: perfil gaussiano a lo alto, uniforme a lo largo (con puntas que se apagan). */
function stripGlowTexture(): THREE.CanvasTexture {
  const W = 256, H = 32, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d')!, img = x.createImageData(W, H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const v = (j + 0.5) / H - 0.5, u = (i + 0.5) / W;
    const a = Math.exp(-v * v * 40) * Math.min(1, u * 12, (1 - u) * 12);
    const o = (j * W + i) * 4; img.data[o] = img.data[o + 1] = img.data[o + 2] = a * 255; img.data[o + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Halo aditivo suave alrededor de una lámpara pequeña (la difusión del lente y del aire). */
const haloMats = new Map<string, THREE.MeshBasicMaterial>();
function haloMat(color: number, opacity: number): THREE.MeshBasicMaterial {
  const key = color + ':' + opacity;
  let m = haloMats.get(key);
  if (m) return m;
  const N = 64, c = document.createElement('canvas'); c.width = c.height = N;
  const x = c.getContext('2d')!, gr = x.createRadialGradient(N / 2, N / 2, 0, N / 2, N / 2, N / 2);
  gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = gr; x.fillRect(0, 0, N, N);
  m = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  haloMats.set(key, m);
  return m;
}

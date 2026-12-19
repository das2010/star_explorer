// Sala de mando de una estación: un interior que se dibuja en la capa de la cabina (encima del exterior, como la cabina
// de la nave), en el marco de la estación. Por sus ventanas se ve el exterior real: la Luna, la Tierra, la nave
// acoplada y la estructura.
//
// Realismo: el recinto es la sección de un módulo verdadero, no un prisma de cartón.
//   · Selene (laboratorio): sección octogonal irregular como la de los módulos de la Estación Espacial Internacional:
//     piso, techo y dos paredes de bastidores de ≈ 1 × 2 m, y en las cuatro esquinas canales de servicio con mazos de
//     cables y ductos detrás de tapas. «Arriba» es perpendicular al eje del módulo: la sala es un recinto largo con una
//     escotilla en cada extremo (la del nodo, abierta). La consola está en la pared delantera, bajo dos ventanas.
//   · Umbral (cubo): sala circular de diez caras con cubierta y techo, las diez ventanas del cubo a la altura de los ojos.
//   · Texturas PBR procedurales (roomTextures.ts): cajones con manijas, aviónica con conectores y cables, armarios,
//     soporte vital, guantera, rejillas, distribución de potencia, rótulos chicos y desgaste.
//   · Luz: luminarias de panel (luces de área), el sol real por las ventanas (con sombras) y un mapa de entorno
//     capturado de la propia sala: la luz rebota en los bastidores blancos y los metales y vidrios la reflejan.
//
// Interacción: la consola es de verdad. Tres pantallas multifunción con teclas a los costados (izquierda: página;
// derecha: las acciones que la página rotula), anunciadores con prueba de lámparas y un panel de interruptores: luces
// de la sala (perilla de tres posiciones), focos del puerto y trasvases de propulsante con tapas de protección. Las
// órdenes van a la operación de la estación (sim/stationOps.ts): se guardan con la partida y las ve el modelo exterior.
import * as THREE from 'three';
import { blackEnvironment, compileCapture, kickCapture } from './shaderWarmup.ts';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { roundedBoxGeometry } from './staticGeometry.ts';
import { COCKPIT_LAYER } from './cockpit/cockpit.ts';
import { canvas, rng } from './exterior.ts';
import { mergeStatic } from './merge.ts';
import { lampColor, LAMP_K } from './artificialLight.ts';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rackAtlas, atlasRect, RACK, ATLAS, paintSet, fabricSet, deckSet, paneSet, deskMatSet } from './roomTextures.ts';
import type { Simulation } from '../sim/simulation.ts';
import { STATIONS } from '../universe/stations.ts';
import { stationOps, setStationOp, thrustLevel, FEED, DEPOT, SAR_PASS } from '../sim/stationOps.ts';
import type { StationOps } from '../sim/stationOps.ts';
import type { TipInfo } from '../ui/tooltips.ts';
import { SHIP } from '../ship/config.ts';
import { sub, len, cross, dot, scale } from '../core/vec3.ts';
import { fmtDuration } from '../core/units.ts';
import { orbitSummary } from '../physics/kepler.ts';

type V = THREE.Vector3;
const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const Z = V3(0, 0, 1);

import { ROOMS, SA, SB, SZ0, SZ1, SL, SZC, SELENE_WINDOWS_Z, SWIN, UN, UA0, UZ0, UZ1, UWZ, UWIN0 } from './roomSpecs.ts';
import type { RoomSpec } from './roomSpecs.ts';
export { ROOMS };
export type { RoomSpec };

export interface StationRoom {
  group: THREE.Group;
  spec: RoomSpec;
  /** Marco de la mirada (marco de la estación): +X hacia la consola, +Z arriba. */
  frame: THREE.Quaternion;
  update(sim: Simulation, stationId: string, now: number): void;
  /** Mallas que recibe el rayo del puntero. */
  pickables: THREE.Object3D[];
  controlAt(o: THREE.Object3D | null): string | null;
  hover(id: string | null): void;
  tip(id: string): TipInfo | null;
  /** Opera el control; devuelve el sonido que corresponde. */
  press(id: string): 'key' | 'switch' | null;
  /** Hay que (re)capturar el mapa de entorno: la sala recién armada, cambió la luz o pasó un rato (el sol se mueve). */
  envDirty: boolean;
  prepareEnv(renderer: THREE.WebGLRenderer, scene: THREE.Scene, pmrem: THREE.PMREMGenerator): Promise<void>;
  /** Igual que prepareEnv sin esperar la compilación (preparación de fondo, ver CockpitScene.warmRoom). */
  kickEnv(renderer: THREE.WebGLRenderer, scene: THREE.Scene, pmrem: THREE.PMREMGenerator): Set<THREE.Material>;
  captureEnv(renderer: THREE.WebGLRenderer, scene: THREE.Scene, pmrem: THREE.PMREMGenerator): void;
}

interface Face { k: number; t: V; n: V; c: V; len: number; R: number }
interface Ctl {
  mesh: THREE.Mesh;
  hits: THREE.Object3D[];
  sound: 'key' | 'switch';
  setHover(on: boolean): void;
  tip(sim: Simulation, id: string): TipInfo | null;
  press(sim: Simulation, id: string, now: number): void;
}
type AddFn = (g: THREE.BufferGeometry, m: THREE.Material, shadow?: boolean, parent?: THREE.Object3D) => THREE.Mesh;
const basis = (x: V, y: V, zz: V, p: V) => new THREE.Matrix4().makeBasis(x, y, zz).setPosition(p);
let ltcReady = false;

// ── oclusión ambiental analítica ─────────────────────────────────────────────────
// Las luces de área no dan sombra y el entorno capturado ilumina parejo: sin oclusión, los rincones, el pie de la
// consola y la unión de los bastidores con el piso quedaban tan claros como el medio de la pared («de cartón»). La sala
// es casi toda planos y cajas conocidos, así que la oclusión se calcula exacta en el sombreador: para cada plano del
// recinto y cada caja (el cuerpo de la consola) la distancia con signo d y la dirección g hacia el punto; un punto a
// distancia d con normal n pierde w·(1 − d/R)² de la luz que rebota, w = ½ − ½·n·g (nada en la propia cara, la mitad en
// una esquina a 90°, todo si la mira de frente). Se aplica a la luz indirecta (entorno) y a una parte de la directa.
interface AOPlane { n: V; off: number }               // n hacia adentro de la sala: d = n·p − off
interface AOBox { c: V; ax: [V, V, V]; h: V; R?: number }   // caja orientada: centro, ejes, medias medidas y alcance
function aoGLSL(planes: AOPlane[], boxes: AOBox[]) {
  const f = (v: number) => v.toFixed(5), v3s = (v: V) => `vec3(${f(v.x)}, ${f(v.y)}, ${f(v.z)})`;
  const lines = [
    ...planes.map(p => `occ *= roomAOPlane(n, dot(${v3s(p.n)}, p) - ${f(p.off)}, ${v3s(p.n)}, 0.55);`),
    ...boxes.map(b => `occ *= roomAOBox(p, n, ${v3s(b.c)}, mat3(${v3s(b.ax[0])}, ${v3s(b.ax[1])}, ${v3s(b.ax[2])}), ${v3s(b.h)}, ${f(b.R ?? 0.38)});`),
  ];
  const pars = /* glsl */`
varying vec3 vRoomP; varying vec3 vRoomN;
float roomAOPlane(vec3 n, float d, vec3 g, float R) {
  float k = 1.0 - clamp(max(d, 0.0) / R, 0.0, 1.0);
  return 1.0 - 0.85 * clamp(0.5 - 0.5 * dot(n, g), 0.0, 1.0) * k * k;
}
float roomAOBox(vec3 p, vec3 n, vec3 c, mat3 B, vec3 h, float R) {
  vec3 lp = (p - c) * B, q = abs(lp) - h, s = sign(lp);
  float d = length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0);
  vec3 gl = d > 0.0 ? normalize(max(q, 0.0) * s) : (q.x > q.y && q.x > q.z ? vec3(s.x, 0.0, 0.0) : q.y > q.z ? vec3(0.0, s.y, 0.0) : vec3(0.0, 0.0, s.z));
  return roomAOPlane(n, d, B * gl, R);
}
float roomOcclusion() {
  vec3 p = vRoomP, n = normalize(vRoomN) * (gl_FrontFacing ? 1.0 : -1.0);
  float occ = 1.0;
  ${lines.join('\n  ')}
  return clamp(occ, 0.0, 1.0);
}`;
  return { pars, key: `roomAO:${planes.length}:${boxes.length}:${lines.join('').length}` };
}

// ── micro-detalle procedural (en el marco de la sala, sin coordenadas de textura) ────────────────────────────
// Todo material de la sala recibe, además de la oclusión: mugre en las juntas y rincones (donde la oclusión es alta, la
// pintura se oscurece y se mancha), un moteado leve del color y manchas de rugosidad (huellas de dedos, lustre de las
// manos, polvo). Los metales (userData.micro = 1) llevan además el cepillado (rayas finas en una dirección, en el color,
// la rugosidad y el relieve) y raspones pulidos; los plásticos (2), el granulado del moldeado. El relieve se aplica
// con las derivadas de pantalla (sin mapa de normales) y se apaga solo cuando sus rayas quedarían por debajo del píxel.
const MICRO_GLSL = /* glsl */`
float rmHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float rmNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(rmHash(i), rmHash(i + vec3(1.0, 0.0, 0.0)), f.x), mix(rmHash(i + vec3(0.0, 1.0, 0.0)), rmHash(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
             mix(mix(rmHash(i + vec3(0.0, 0.0, 1.0)), rmHash(i + vec3(1.0, 0.0, 1.0)), f.x), mix(rmHash(i + vec3(0.0, 1.0, 1.0)), rmHash(i + vec3(1.0, 1.0, 1.0)), f.x), f.y), f.z);
}
float roomOccV; float roomGrime; float roomSmudge; float roomH; float roomMottle;
void roomMicro(vec3 p, vec3 n, float fw) {
  // (dos octavas de ruido para todos; el cepillado y el granulado, sólo en sus materiales: sombreadores cortos)
  float m1 = rmNoise(p * 2.3), m2 = rmNoise(p * 7.0 + 3.7);
  roomMottle = m1;
  roomGrime = (1.0 - roomOccV) * (0.45 + 0.55 * m1) + 0.12 * smoothstep(0.55, 0.85, m2) * m1;
  roomSmudge = smoothstep(0.3, 0.8, m2);
  roomH = 0.0;
  #if ROOM_MICRO == 1
    // cepillado: a lo largo del eje dominante del plano tangente (rayas de ≈ 6 y 2 mm, con su atenuación por píxel)
    vec3 an = abs(n); vec2 q = an.x > an.y && an.x > an.z ? p.yz : an.y > an.z ? p.xz : p.xy;
    float k1 = 1.0 - smoothstep(0.25, 0.6, fw * 160.0), k2 = 1.0 - smoothstep(0.25, 0.6, fw * 520.0);
    float br = (rmNoise(vec3(q.x * 4.0, q.y * 160.0, 0.5)) - 0.5) * k1 + 0.6 * (rmNoise(vec3(q.x * 9.0, q.y * 520.0, 4.5)) - 0.5) * k2;
    roomH = br * 0.00006;
    roomSmudge = clamp(roomSmudge + br * 0.8, 0.0, 1.0);
  #elif ROOM_MICRO == 2
    float k1 = 1.0 - smoothstep(0.25, 0.6, fw * 700.0);
    roomH = (rmNoise(p * 700.0) - 0.5) * k1 * 0.000012;
  #endif
}
`;

/** Instala la oclusión en un material de la sala (uRoomInv: del mundo al marco de la sala). */
function installAO(m: THREE.MeshStandardMaterial, ao: { pars: string; key: string }, uRoomInv: { value: THREE.Matrix4 }) {
  const micro = (m.userData.micro as number | undefined) ?? 0;
  m.onBeforeCompile = sh => {
    sh.uniforms.uRoomInv = uRoomInv;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
uniform mat4 uRoomInv; varying vec3 vRoomP; varying vec3 vRoomN;`)
      .replace('#include <project_vertex>', `#include <project_vertex>
  { vec4 rp = vec4(transformed, 1.0); vec3 rn = objectNormal;
    #ifdef USE_INSTANCING
      rp = instanceMatrix * rp; rn = mat3(instanceMatrix) * rn;
    #endif
    mat4 toRoom = uRoomInv * modelMatrix; vRoomP = (toRoom * rp).xyz; vRoomN = mat3(toRoom) * rn; }`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
#define ROOM_MICRO ${micro}
${ao.pars}
${MICRO_GLSL}`)
      // la oclusión se calcula una vez, antes de todo: la usan la mugre, la rugosidad y la luz
      .replace('#include <map_fragment>', `#include <map_fragment>
  {
    roomOccV = roomOcclusion();
    vec3 rN = normalize(vRoomN);
    roomMicro(vRoomP, rN, length(fwidth(vRoomP)));
    diffuseColor.rgb *= (1.0 - 0.42 * clamp(roomGrime, 0.0, 1.0)) * (0.95 + 0.1 * roomMottle);
    #if ROOM_MICRO == 1
      diffuseColor.rgb *= 0.92 + 0.16 * roomSmudge;
    #endif
  }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  roughnessFactor = clamp(roughnessFactor * (0.8 + 0.4 * roomSmudge) + 0.12 * roomGrime, 0.04, 1.0);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  #if ROOM_MICRO > 0
  {
    // relieve del micro-detalle por derivadas (como un mapa de relieve, sin textura)
    vec3 dpx = dFdx(-vViewPosition), dpy = dFdy(-vViewPosition);
    float hx = dFdx(roomH), hy = dFdy(roomH);
    vec3 r1 = cross(dpy, normal), r2 = cross(normal, dpx);
    float det = dot(dpx, r1) * faceDirection;
    if (abs(det) > 1e-12) normal = normalize(abs(det) * normal - sign(det) * (hx * r1 + hy * r2));
  }
  #endif`)
      .replace('#include <aomap_fragment>', `{
    float roomOcc = roomOccV;
    reflectedLight.indirectDiffuse *= roomOcc;
    reflectedLight.directDiffuse *= mix(1.0, roomOcc, 0.55);
    reflectedLight.directSpecular *= mix(1.0, roomOcc, 0.35);
    #if defined( USE_ENVMAP ) && defined( STANDARD )
      reflectedLight.indirectSpecular *= computeSpecularOcclusion(saturate(dot(geometryNormal, geometryViewDir)), roomOcc, material.roughness);
    #endif
  }
  #include <aomap_fragment>`);
    (m.userData.roomPatch as ((sh: THREE.WebGLProgramParametersWithUniforms) => void) | undefined)?.(sh);
  };
  m.customProgramCacheKey = () => ao.key + ':m' + micro + ((m.userData.roomPatchKey as string | undefined) ?? '');
}

export function buildStationRoom(id: string): StationRoom {
  if (!ltcReady) { RectAreaLightUniformsLib.init(); ltcReady = true; }
  const spec = ROOMS[id] ?? ROOMS.selene, sci = spec.kind === 'sci';
  const { poly, z0, z1 } = spec;
  const group = new THREE.Group(); group.name = `sala-${id}`;
  const ctlGroup = new THREE.Group(); group.add(ctlGroup);
  const R = rng(sci ? 2718 : 3141);
  const allMats: THREE.MeshStandardMaterial[] = [];
  const std = (o: THREE.MeshStandardMaterialParameters) => { const m = new THREE.MeshStandardMaterial(o); allMats.push(m); return m; };

  // ── materiales ──
  const atlas = rackAtlas(), paintL = paintSet('#c3c5c2', 11), paintD = paintSet('#59616a', 12, 108), fab = fabricSet(), dk = deckSet();
  for (const t of [dk.map, dk.normalMap, dk.roughnessMap]) t.repeat.set(0.5, 0.5);
  const M = {
    rack: std({ ...atlas, emissive: 0xffffff, emissiveIntensity: 1.2, roughness: 1, metalness: 0.06 }),
    back: std({ color: 0x1b1d20, roughness: 0.85, metalness: 0.2 }),
    trim: std({ color: 0x8e949b, roughness: 0.42, metalness: 0.65 }),
    well: std({ map: paintL.map, normalMap: paintL.normalMap, roughnessMap: paintL.roughnessMap, color: 0x9da1a5, roughness: 1, metalness: 0.05 }),
    bulk: std({ map: paintL.map, normalMap: paintL.normalMap, roughnessMap: paintL.roughnessMap, roughness: 1, metalness: 0.05 }),
    console: std({ map: paintD.map, normalMap: paintD.normalMap, roughnessMap: paintD.roughnessMap, roughness: 1, metalness: 0.15 }),
    bezel: std({ color: 0x222428, roughness: 0.48, metalness: 0.3 }),
    rail: std({ color: 0x74879b, roughness: 0.32, metalness: 0.7 }),
    fabric: std({ map: fab.map, normalMap: fab.normalMap, roughnessMap: fab.roughnessMap, roughness: 1, metalness: 0 }),
    strap: std({ color: 0x2f3c57, roughness: 0.9 }),
    hatch: std({ color: 0xb9bdc1, roughness: 0.38, metalness: 0.7 }),
    glass: std({ color: 0x05080a, roughness: 0.06, metalness: 0.2 }),
    lum: std({ color: 0xf4f2ec, emissive: lampColor(LAMP_K.ceiling), emissiveIntensity: 1.4, roughness: 0.5 }),
    seal: std({ color: 0x141517, roughness: 0.85, metalness: 0 }),
    task: std({ color: 0xf4efe6, emissive: lampColor(LAMP_K.task), emissiveIntensity: 2.2, roughness: 0.5 }),
    strip: std({ color: 0xdfe8f4, emissive: lampColor(LAMP_K.screen), emissiveIntensity: 2.0, roughness: 0.5 }),
    pane: std({ ...paneSet(), color: 0x000000, metalness: 0, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, envMapIntensity: 1.6 }),
    deck: std({ map: dk.map, normalMap: dk.normalMap, roughnessMap: dk.roughnessMap, roughness: 1, metalness: 0.2 }),
  };
  // micro-detalle: cepillado en los metales, granulado en los plásticos moldeados (ver MICRO_GLSL)
  for (const m of [M.trim, M.rail, M.hatch]) m.userData.micro = 1;
  for (const m of [M.bezel, M.back, M.seal]) m.userData.micro = 2;
  const cables = [0x1c1d20, 0x2b2f36, 0xd8d4c6, 0x3a4a66, 0x7a5a2a].map(c => std({ color: c, roughness: 0.6, metalness: 0.05 }));
  const voidMat = new THREE.MeshBasicMaterial({ color: 0x060708 });
  const tint = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.45, depthWrite: false });
  const add: AddFn = (g, m, shadow = true, parent = group) => {
    const mesh = new THREE.Mesh(g, m); mesh.castShadow = shadow; mesh.receiveShadow = true; parent.add(mesh); return mesh;
  };

  // ── caras de la sección ──
  const faces: Face[] = poly.map((a, k) => {
    const b = poly[(k + 1) % poly.length], t = V3(b[0] - a[0], b[1] - a[1], 0), L = t.length(); t.normalize();
    const n = V3(t.y, -t.x, 0), c = V3((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0);
    return { k, t, n, c, len: L, R: c.dot(n) };
  });
  /** Punto de la cara: s a lo largo de la tangente desde su centro, a la altura z, d metros hacia adentro. */
  const at = (f: Face, s: number, z: number, d = 0) => f.c.clone().addScaledVector(f.t, s).addScaledVector(f.n, -d).setZ(z);
  /** Forma plana en las coordenadas (s, z) de una cara, mirando hacia adentro. */
  const faceShape = (f: Face, sh: THREE.Shape, d: number, uvK = 0) => {
    const g = new THREE.ShapeGeometry(sh, 4), p = g.attributes.position, uv = g.attributes.uv, out = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) { const q = at(f, p.getX(i), p.getY(i), d); out[i * 3] = q.x; out[i * 3 + 1] = q.y; out[i * 3 + 2] = q.z; if (uvK) uv.setXY(i, p.getY(i) * uvK, p.getX(i) * uvK); }
    g.setAttribute('position', new THREE.BufferAttribute(out, 3));
    g.setIndex(Array.from(g.index!.array).reverse()); g.computeVertexNormals();
    return g;
  };
  const rectPath = (p: THREE.Path, s0: number, s1: number, za: number, zb: number) => { p.moveTo(s0, za); p.lineTo(s0, zb); p.lineTo(s1, zb); p.lineTo(s1, za); p.lineTo(s0, za); return p; };
  type Hole = { s: number; z: number; w: number; h: number };
  const withHoles = (sh: THREE.Shape, holes: Hole[]) => { for (const o of holes) sh.holes.push(rectPath(new THREE.Path(), o.s - o.w / 2, o.s + o.w / 2, o.z - o.h / 2, o.z + o.h / 2)); return sh; };
  /** Fondo oscuro de una cara (se ve en las juntas entre bastidores), con las aberturas de las ventanas. */
  const backing = (f: Face, holes: Hole[], depth: number) => {
    const hw = f.len / 2, sh = new THREE.Shape(); sh.moveTo(-hw, z0); sh.lineTo(hw, z0); sh.lineTo(hw, z1); sh.lineTo(-hw, z1); sh.lineTo(-hw, z0);
    add(faceShape(f, withHoles(sh, holes), -depth), M.back);
  };

  /**
   * Frente de bastidor (caja con el frente en el plano de la cara): u «arriba» de la textura (a lo largo de la cara ±t
   * o de Z); el frente toma un rectángulo del atlas a escala física, con un desplazamiento al azar.
   */
  const rack = (f: Face, s0: number, s1: number, za: number, zb: number, cell: number, up: 't' | '-t' | 'z', depth = 0.05, inset = 0, off?: [number, number]) => {
    const u = up === 'z' ? Z.clone() : up === 't' ? f.t.clone() : f.t.clone().negate();
    const inward = f.n.clone().negate(), r = u.clone().cross(inward);
    const gap = 0.012, ws = s1 - s0 - gap, hz = zb - za - gap;
    const [w, h] = up === 'z' ? [ws, hz] : [hz, ws];
    // caja con los cantos biselados (≈ 7 mm, tres facetas): el filo atrapa la luz y separa cada frente del vecino, en
    // vez del corte a 90° de una caja de cartón. El frente y el bisel delantero toman el atlas; los costados, el marco.
    const b = Math.min(0.007, depth * 0.3, w * 0.1, h * 0.1), sh = new THREE.Shape();
    sh.moveTo(-w / 2 + b, -h / 2 + b); sh.lineTo(w / 2 - b, -h / 2 + b); sh.lineTo(w / 2 - b, h / 2 - b); sh.lineTo(-w / 2 + b, h / 2 - b); sh.lineTo(-w / 2 + b, -h / 2 + b);
    const g = new THREE.ExtrudeGeometry(sh, { depth: depth - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: 3, curveSegments: 1 });
    g.translate(0, 0, -(depth - 2 * b) / 2);
    const [u0, v0, u1, v1] = atlasRect(cell, w, h, off ? off[0] : R() * 40, off ? off[1] : R() * 120), uv = g.attributes.uv, p = g.attributes.position;
    const edgeU = ((cell % ATLAS.cols) * ATLAS.cw + 6) / ATLAS.W;   // columna limpia del marco (sin tornillos ni saltaduras)
    for (let t = 0; t < uv.count; t += 3) {                         // sin índice: triángulo por triángulo
      const front = Math.min(p.getZ(t), p.getZ(t + 1), p.getZ(t + 2)) > depth / 2 - b - 1e-5;
      for (let i = t; i < t + 3; i++) {
        const fu = p.getX(i) / w + 0.5, fv = p.getY(i) / h + 0.5;
        if (front) uv.setXY(i, u0 + fu * (u1 - u0), v0 + fv * (v1 - v0));
        else uv.setXY(i, edgeU, v0 + fv * (v1 - v0));             // cantos: la franja del marco anodizado
      }
    }
    g.applyMatrix4(basis(r, u, inward, at(f, (s0 + s1) / 2, (za + zb) / 2, inset - depth / 2)));
    return add(g, M.rack);
  };

  /** Pasamanos de aluminio anodizado sobre dos (o tres) patas, a 6,5 cm de la superficie; outN: normal hacia afuera. */
  const handrail = (a: V, b: V, outN: V) => {
    const off = outN.clone().multiplyScalar(-0.065), a2 = a.clone().add(off), b2 = b.clone().add(off), d = b2.clone().sub(a2);
    const bar = new THREE.CylinderGeometry(0.016, 0.016, d.length(), 12);
    bar.applyMatrix4(new THREE.Matrix4().compose(a2.clone().addScaledVector(d, 0.5), new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), d.clone().normalize()), V3(1, 1, 1)));
    add(bar, M.rail);
    for (const p of d.length() > 1.2 ? [a, a.clone().lerp(b, 0.5), b] : [a, b]) {
      const leg = new THREE.CylinderGeometry(0.014, 0.02, 0.065, 10);
      leg.applyMatrix4(new THREE.Matrix4().compose(p.clone().addScaledVector(off, 0.5), new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), outN.clone().negate()), V3(1, 1, 1)));
      add(leg, M.rail, false);
      add(new THREE.CylinderGeometry(0.03, 0.03, 0.008, 12).applyMatrix4(new THREE.Matrix4().compose(p.clone().addScaledVector(outN, -0.004), new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), outN), V3(1, 1, 1))), M.trim, false);
    }
    for (const p of [a2, b2]) add(new THREE.SphereGeometry(0.016, 10, 8).translate(p.x, p.y, p.z), M.rail, false);
  };

  /** Rectángulo con esquinas redondeadas centrado. */
  const rr = <T extends THREE.Path>(p: T, W: number, H: number, rc: number) => {
    p.moveTo(-W / 2 + rc, -H / 2); p.lineTo(W / 2 - rc, -H / 2); p.quadraticCurveTo(W / 2, -H / 2, W / 2, -H / 2 + rc); p.lineTo(W / 2, H / 2 - rc); p.quadraticCurveTo(W / 2, H / 2, W / 2 - rc, H / 2);
    p.lineTo(-W / 2 + rc, H / 2); p.quadraticCurveTo(-W / 2, H / 2, -W / 2, H / 2 - rc); p.lineTo(-W / 2, -H / 2 + rc); p.quadraticCurveTo(-W / 2, -H / 2, -W / 2 + rc, -H / 2); return p;
  };
  /** Ventana: abertura en la cara con su pozo hasta el casco y un marco con bisel. w a lo largo de t, h a lo largo de Z. */
  const windowAt = (f: Face, s: number, z: number, w: number, h: number) => {
    const c = at(f, s, z), depth = spec.hull - f.R + 0.05;
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(f.t, Z, f.n));
    for (const [dx, dy, sx, sy] of [[-w / 2 - 0.01, 0, 0.02, h + 0.04], [w / 2 + 0.01, 0, 0.02, h + 0.04], [0, -h / 2 - 0.01, w + 0.04, 0.02], [0, h / 2 + 0.01, w + 0.04, 0.02]] as [number, number, number, number][]) {
      const b = new THREE.BoxGeometry(sx, sy, depth); b.applyMatrix4(new THREE.Matrix4().compose(c.clone().addScaledVector(f.t, dx).setZ(z + dy).addScaledVector(f.n, depth / 2), q, V3(1, 1, 1))); add(b, M.well);
    }
    const fs = rr(new THREE.Shape(), w + 0.16, h + 0.16, 0.09); fs.holes.push(rr(new THREE.Path(), w, h, 0.04));
    const fg = new THREE.ExtrudeGeometry(fs, { depth: 0.03, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 2, curveSegments: 6 });
    fg.applyMatrix4(basis(f.t.clone().negate(), Z, f.n.clone().negate(), c.clone().addScaledVector(f.n, 0.012)));   // sobresale hacia adentro
    add(fg, M.trim);
    // junta de goma entre el marco y el pozo, y pernos del marco
    const gs = rr(new THREE.Shape(), w + 0.01, h + 0.01, 0.045); gs.holes.push(rr(new THREE.Path(), w - 0.03, h - 0.03, 0.03));
    add(new THREE.ShapeGeometry(gs, 6).applyMatrix4(basis(f.t.clone().negate(), Z, f.n.clone().negate(), c.clone().addScaledVector(f.n, -0.02))), M.seal, false);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2, ex = (w + 0.08) / 2, ey = (h + 0.08) / 2, k = 1 / Math.max(Math.abs(Math.cos(a)) / ex, Math.abs(Math.sin(a)) / ey);
      const p = c.clone().addScaledVector(f.t, Math.cos(a) * k * 0.98).setZ(z + Math.sin(a) * k * 0.98).addScaledVector(f.n, -0.035);
      add(new THREE.CylinderGeometry(0.009, 0.009, 0.008, 6).applyMatrix4(new THREE.Matrix4().compose(p, new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), f.n.clone().negate()), V3(1, 1, 1))), M.rail, false);
    }
    // tira de luz de borde en el techo del pozo (LED frío, como en las ventanas de la estación): marca la profundidad del
    // túnel hasta el vidrio y le da un filo de luz al marco
    // (una línea de 1,5 cm a lo ancho, a un tercio del pozo: vista desde abajo, no un panel que encandila)
    add(new THREE.BoxGeometry(w - 0.08, 0.006, 0.015).applyMatrix4(new THREE.Matrix4().compose(c.clone().setZ(z + h / 2 - 0.004).addScaledVector(f.n, depth * 0.3), q, V3(1, 1, 1))), M.strip, false);
    // dos paneles de vidrio (el de presión, afuera, y el de protección contra golpes, adentro): sólo reflejan
    for (const k of [0.35, 0.9]) add(new THREE.PlaneGeometry(w, h).applyMatrix4(basis(f.t.clone().negate(), Z, f.n.clone().negate(), c.clone().addScaledVector(f.n, depth * k))), M.pane, false);
    // recubrimiento de los vidrios (filtro solar y de UV): transmiten ≈ 55 %; la estructura iluminada de afuera ya no
    // satura en manchas blancas sin forma contra la exposición de la sala
    add(new THREE.PlaneGeometry(w + 0.02, h + 0.02).applyMatrix4(basis(f.t.clone().negate(), Z, f.n.clone().negate(), c.clone().addScaledVector(f.n, depth * 0.95))), tint, false);
  };

  /** Bolsa de carga (tela con forma de almohada) sujeta con un elástico. r, u en el plano de apoyo. */
  const bag = (c: V, r: V, u: V, w: number, h: number, d: number) => {
    const inward = r.clone().cross(u), g = new THREE.BoxGeometry(w, h, d, 6, 6, 3), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), zz = p.getZ(i), kx = 1 - (2 * x / w) ** 2, ky = 1 - (2 * y / h) ** 2, kz = 1 - (2 * zz / d) ** 2;
      p.setXYZ(i, x * (1 + 0.06 * ky * kz), y * (1 + 0.05 * kx * kz), zz * (1 + 0.22 * kx * ky) + (R() - 0.5) * 0.004);
    }
    g.computeVertexNormals(); g.applyMatrix4(basis(r, u, inward, c.clone().addScaledVector(inward, d / 2 + 0.005))); add(g, M.fabric);
    const st = new THREE.CylinderGeometry(0.007, 0.007, w * 1.25, 8); st.rotateZ(Math.PI / 2);
    st.applyMatrix4(basis(r, u, inward, c.clone().addScaledVector(inward, d * 1.08 + 0.005).addScaledVector(u, h * 0.18))); add(st, M.strap, false);
  };
  /** Estribo de tela para los pies: un lazo que se levanta del piso. */
  const footLoop = (c: V, across: V, up: V) => {
    const g = new THREE.TorusGeometry(0.1, 0.018, 6, 20, Math.PI); g.scale(1.3, 0.6, 1);
    g.applyMatrix4(basis(across, up, across.clone().cross(up), c)); add(g, M.strap, false);
  };

  /** Mazo de cables a lo largo de un canal, con abrazaderas cada ≈ 0,6 m. */
  const bundle = (from: V, to: V, out: V, side: V, n: number) => {
    const d = to.clone().sub(from), L = d.length(), segs = Math.max(2, Math.round(L / 0.6)), dn = d.clone().normalize();
    for (let i = 0; i < n; i++) {
      const o = side.clone().multiplyScalar((i - (n - 1) / 2) * 0.03), pts: V[] = [];
      for (let k = 0; k <= segs * 2; k++) pts.push(from.clone().addScaledVector(d, k / (segs * 2)).add(o).addScaledVector(out, k % 2 ? 0.02 + 0.01 * (i % 2) : 0));
      add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), segs * 8, 0.009 + (i % 3) * 0.003, 6), cables[i % cables.length], false);
    }
    for (let k = 0; k <= segs; k++) {
      const g = new THREE.BoxGeometry(0.04, n * 0.03 + 0.04, 0.035);
      g.applyMatrix4(basis(dn, side, dn.clone().cross(side), from.clone().addScaledVector(d, k / segs))); add(g, M.trim, false);
    }
  };

  // ── luces: luminarias de panel con su luz de área ──
  // Dos temperaturas, como en una sala de control de verdad: los paneles del techo, blanco neutro algo frío (≈ 5000 K),
  // apenas lo justo para moverse; y la lámpara de trabajo sobre la consola, cálida (≈ 3200 K) y más fuerte, que arma la
  // «isla» de luz del puesto de mando. El resto de la sala cae a penumbra y las pantallas tiñen el escritorio.
  const NIGHT_RED = new THREE.Color(0xff2a1a);
  const lights: { l: THREE.RectAreaLight; k: number; day: THREE.Color }[] = [];
  const points: { l: THREE.PointLight; k: number; cool?: boolean }[] = [];
  const areaLight = (pos: V, emit: V, wDir: V, w: number, h: number, k = 1, day = lampColor(LAMP_K.ceiling)) => {
    const l = new THREE.RectAreaLight(day, 0, w, h);
    const zz = emit.clone().negate(), xx = wDir.clone().normalize(), yy = zz.clone().cross(xx);
    l.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xx, yy, zz)); l.position.copy(pos);
    group.add(l); lights.push({ l, k, day });
  };
  /** Luminaria de panel; `lit` = con su luz de área (cada una cuesta en todos los sombreadores de la sala: las del fondo
   *  quedan sólo emisivas y su luz llega rebotada por el mapa de entorno). */
  const lumPanel = (c: V, wDir: V, inward: V, w: number, h: number, lit = true, k = sci ? 6 : 13) => {
    const x = wDir.clone().normalize(), y = inward.clone().cross(x);    // x × y = inward
    const fr = new THREE.BoxGeometry(w + 0.06, h + 0.06, 0.035); fr.applyMatrix4(basis(x, y, inward, c)); add(fr, M.trim, false);
    const df = new THREE.PlaneGeometry(w, h); df.applyMatrix4(basis(x, y, inward, c.clone().addScaledVector(inward, 0.0185))); add(df, M.lum, false);
    // rejilla antideslumbrante: lamas finas delante del difusor (de cerca se ven los tubos entre ellas)
    const nl = Math.max(2, Math.round(h / 0.06));
    for (let i = 1; i < nl; i++) add(new THREE.BoxGeometry(w, 0.006, 0.028).applyMatrix4(basis(x, y, inward, c.clone().addScaledVector(y, -h / 2 + (i * h) / nl).addScaledVector(inward, 0.032))), M.bezel, false);
    if (lit) areaLight(c.clone().addScaledVector(inward, 0.03), inward, x, w, h, k);
  };

  // ── recinto ──
  const holesOf: Record<number, Hole[]> = {};
  const winList: (Hole & { f: number })[] = [];
  if (sci) for (const zc of SELENE_WINDOWS_Z) winList.push({ f: 0, s: (SWIN.s0 + SWIN.s1) / 2, z: zc, w: SWIN.s1 - SWIN.s0, h: SWIN.w });
  else for (let k = 0; k < UN; k++) winList.push(k ? { f: k, s: 0, z: UWZ, w: 0.72, h: 0.4 } : { f: 0, s: 0, ...UWIN0 });
  for (const w of winList) (holesOf[w.f] ??= []).push(w);

  let cons: { origin: V; r: V; u: V; inward: V; width: number };
  // lo que se ve por la ventana del puesto (Umbral): fuera de la oclusión y del entorno de la sala
  const outGroup = new THREE.Group(); group.add(outGroup);
  let outside: ((now: number) => void) | null = null;
  if (sci) {
    const [F0, F1, F2, F3, F4, F5, F6, F7] = faces;
    for (const f of [F0, F2, F4, F6]) backing(f, holesOf[f.k] ?? [], 0.07);
    const slot = (j: number) => [SZ0 + j * SL, SZ0 + (j + 1) * SL] as const;
    const hw = SB;
    // paredes, techo y piso: bastidores en siete ranuras; la consola ocupa las ranuras 4 y 5 de la pared delantera
    [RACK.DRAWERS, RACK.POWER, RACK.AVIONICS, RACK.LOCKERS].forEach((c, j) => rack(F0, -hw, hw, ...slot(j), c, 't'));
    rack(F0, -hw, hw, ...slot(6), RACK.ECLSS, 't');
    [RACK.LOCKERS, RACK.ECLSS, RACK.GLOVEBOX, RACK.AVIONICS, RACK.DRAWERS, RACK.LOCKERS, RACK.POWER].forEach((c, j) => rack(F4, -hw, hw, ...slot(j), c, '-t'));
    [RACK.CLOSEOUT, RACK.GRILLE, RACK.CLOSEOUT, RACK.GRILLE, RACK.CLOSEOUT, RACK.GRILLE, RACK.CLOSEOUT].forEach((c, j) => rack(F2, -hw, hw, ...slot(j), c, '-t'));
    [RACK.DRAWERS, RACK.LOCKERS, RACK.CLOSEOUT, RACK.DRAWERS, RACK.CLOSEOUT, RACK.CLOSEOUT, RACK.LOCKERS].forEach((c, j) => rack(F6, -hw, hw, ...slot(j), c, 't'));
    for (const j of [1, 3, 5]) lumPanel(at(F2, 0, SZ0 + (j + 0.5) * SL, 0.03), V3(1, 0, 0), V3(0, -1, 0), 0.95, 0.3);
    // esquinas: canales de servicio hundidos con mazos de cables, ductos de aire y tapas alternadas
    for (const f of [F1, F3, F5, F7]) {
      backing(f, [], 0.16);
      bundle(at(f, -0.08, SZ0 + 0.1, -0.11), at(f, -0.08, SZ1 - 0.1, -0.11), f.n.clone().negate(), f.t, 5);
      for (const j of [0, 2, 4, 6]) rack(f, -f.len / 2, f.len / 2, ...slot(j), RACK.CLOSEOUT, 't', 0.03, -0.01);
      if (f === F1 || f === F3) { const g = new THREE.CylinderGeometry(0.09, 0.09, SZ1 - SZ0 - 0.2, 20); g.rotateX(Math.PI / 2); const p = at(f, 0.12, (SZ0 + SZ1) / 2, -0.1); g.translate(p.x, p.y, p.z); add(g, M.well); }
    }
    // alrededor de la consola: ventanas, panel claro con sus aberturas y zócalo
    const zA = SZ0 + 4 * SL, zB = SZ0 + 6 * SL;
    for (const w of winList) windowAt(F0, w.s, w.z, w.w, w.h);
    add(faceShape(F0, withHoles(rectPath(new THREE.Shape(), -0.02, hw, zA + 0.006, zB - 0.006) as THREE.Shape, winList), 0, 0.7), M.bulk);
    rack(F0, -hw, -0.95, zA, zB, RACK.CLOSEOUT, 't', 0.03);
    cons = { origin: V3(SA, -SA, SZC), r: Z.clone(), u: V3(0, 1, 0), inward: V3(-1, 0, 0), width: 2.0 };
    // pasamanos: a los lados de la consola, en la pared de atrás y en el techo
    for (const zz of [zA - 0.09, zB + 0.09]) handrail(at(F0, -0.55, zz), at(F0, 0.55, zz), F0.n);
    for (const [za, zb] of [[42.0, 43.5], [45.2, 46.7]]) handrail(at(F4, -0.25, za), at(F4, -0.25, zb), F4.n);
    for (const s of [-0.75, 0.75]) handrail(at(F2, s, 42.2), at(F2, s, 47.8), F2.n);
    // rieles del piso y estribos frente a la consola
    for (const s of [0.4, -0.4]) { const g = new THREE.BoxGeometry(0.045, 0.02, SZ1 - SZ0 - 0.4); const p = at(F6, s, (SZ0 + SZ1) / 2, 0.01); g.translate(p.x, p.y, p.z); add(g, M.trim, false); }
    for (const dz of [-0.24, 0.24]) footLoop(at(F6, 0.4, SZC + dz, 0.02), Z.clone(), V3(0, 1, 0));
    // bolsas de carga sujetas a los bastidores
    bag(at(F4, 0.35, 42.0), V3(0, 0, -1), V3(0, 1, 0), 0.55, 0.38, 0.32);
    bag(at(F4, -0.6, 47.6), V3(0, 0, -1), V3(0, 1, 0), 0.45, 0.32, 0.26);
    bag(at(F2, 0.1, 43.8), V3(0, 0, 1), V3(-1, 0, 0), 0.5, 0.36, 0.28);
    bag(at(F6, -0.5, 42.4), V3(0, 0, 1), V3(1, 0, 0), 0.6, 0.4, 0.34);
  } else {
    // Umbral: diez caras en tres columnas (bastidores abajo, banda de la ventana, tapas arriba), cubierta y techo
    const cw = faces[0].len / 3, cells = [RACK.LOCKERS, RACK.DRAWERS, RACK.AVIONICS, RACK.POWER, RACK.ECLSS, RACK.GRILLE];
    for (const f of faces) {
      backing(f, holesOf[f.k] ?? [], 0.07);
      for (const w of holesOf[f.k] ?? []) windowAt(f, w.s, w.z, w.w, w.h);
      if (f.k === 0) continue;
      for (let c = 0; c < 3; c++) {
        const s0 = -f.len / 2 + c * cw, s1 = s0 + cw;
        if (c === 1) {
          rack(f, s0, s1, UZ0, 16.95, cells[(f.k + c) % cells.length], 'z');
          rack(f, s0, s1, 17.85, UZ1, RACK.CLOSEOUT, 'z');
          rack(f, s0, -0.43, 16.95, 17.85, RACK.CLOSEOUT, 'z', 0.04); rack(f, 0.43, s1, 16.95, 17.85, RACK.CLOSEOUT, 'z', 0.04);
          rack(f, -0.43, 0.43, 16.95, 17.11, RACK.CLOSEOUT, 'z', 0.04); rack(f, -0.43, 0.43, 17.65, 17.85, RACK.CLOSEOUT, 'z', 0.04);
        } else {
          rack(f, s0, s1, UZ0, UZ0 + 2.05, cells[(f.k * 2 + c) % cells.length], 'z');
          rack(f, s0, s1, UZ0 + 2.05, UZ1, RACK.CLOSEOUT, 'z');
        }
      }
      if (f.k % 2) handrail(at(f, -1.0, 16.75), at(f, 1.0, 16.75), f.n);
    }
    const f0 = faces[0];
    // los dos bastidores de potencia del puesto, cada uno con su recorte del atlas (no dos copias idénticas) y la vida
    // de todos los días encima: cinta con un «NO TOCAR» a mano, una tarjeta de bloqueo colgada de un interruptor y
    // rótulos de cinta de enmascarar escritos con marcador
    const pwr: [number, number, number][] = [[-f0.len / 2, -0.95, 18], [0.95, f0.len / 2, 104]];
    for (const [s0, s1, ox] of pwr) { rack(f0, s0, s1, UZ0, UZ0 + 2.05, RACK.POWER, 'z', 0.05, 0, [ox, 0]); rack(f0, s0, s1, UZ0 + 2.05, UZ1, RACK.CLOSEOUT, 'z'); }
    {
      /** Centro del interruptor (columna i, fila j) del bastidor k, d metros hacia adentro del frente. */
      const sw = (k: number, i: number, j: number, dx = 0, dz = 0, d = 0.003) => {
        const [s0, s1, ox] = pwr[k], w = s1 - s0 - 0.012, px = 50 + i * 112 + 32 + dx, py = 110 + j * 84 + 22 + dz;
        return at(f0, (s0 + s1) / 2 - ((px - ox) / 500 - w / 2), UZ0 + 2.05 - 0.006 - py / 500, d);
      };
      const rr0 = f0.n.clone().cross(Z), inw0 = f0.n.clone().negate();
      const sticker = (p: V, w: number, h: number, ang: number, tex: THREE.Texture, rough = 0.6) => {
        const rx = rr0.clone().applyAxisAngle(inw0, ang), uy = Z.clone().applyAxisAngle(inw0, ang);
        add(new THREE.PlaneGeometry(w, h).applyMatrix4(basis(rx, uy, inw0, p)), std({ map: tex, roughness: rough, metalness: 0, alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), false);
      };
      sticker(sw(0, 1, 2, 4, 0), 0.115, 0.042, 0.06, tagTexture('tape', 'NO TOCAR'), 0.55);
      sticker(sw(0, 0, 4, 60, -2), 0.075, 0.02, -0.02, tagTexture('mask', 'BOMBA 2 →'), 0.8);
      sticker(sw(1, 2, 1, 30, 0), 0.07, 0.02, 0.03, tagTexture('mask', 'CALEF. VENT.'), 0.8);
      sticker(sw(1, 1, 5, 4, 0), 0.115, 0.042, -0.05, tagTexture('tape', 'INOP · 14/03'), 0.55);
      // tarjeta de bloqueo: cuelga del interruptor por un precinto (separada 8 mm del frente y apenas girada)
      const tp = sw(1, 0, 3, 0, 62, 0.011), tAng = 0.09;
      sticker(tp, 0.05, 0.095, tAng, tagTexture('tag', 'PELIGRO'), 0.7);
      add(new THREE.CylinderGeometry(0.0012, 0.0012, 0.05, 5).applyMatrix4(basis(rr0, Z.clone(), inw0, sw(1, 0, 3, 0, 8, 0.009))), cables[0], false);
      // teclas basculantes de verdad sobre las pintadas: cada una volcada arriba (encendida) o abajo (apagada), con su
      // color (blancas, alguna roja de emergencia o ámbar de calefacción) y un par sin tecla (repuesto pendiente). La
      // luz rasante de las regletas marca la mitad levantada de cada una: el bastidor deja de leerse como un mosaico.
      {
        const rkm = std({ color: 0xffffff, roughness: 0.42, metalness: 0 }); rkm.userData.micro = 2;
        const Rs = rng(9091), rk = new THREE.InstancedMesh(roundedBoxGeometry(0.03, 0.054, 0.012, 2, 0.003), rkm, 36);
        const hole = new THREE.InstancedMesh(new THREE.BoxGeometry(0.036, 0.06, 0.004), M.back, 4);
        const col = new THREE.Color(), skip = new Set(['0:1:2', '1:1:5']), empty = new Set(['0:2:5', '1:2:0']);
        let n = 0, nh = 0;
        for (let k = 0; k < 2; k++) for (let j = 0; j < 6; j++) for (let i = 0; i < 3; i++) {
          const key = `${k}:${i}:${j}`; if (skip.has(key)) continue;
          if (empty.has(key)) { hole.setMatrixAt(nh++, basis(rr0, Z.clone(), inw0, sw(k, i, j, 0, 0, 0.0015))); continue; }
          const on = Rs() < 0.72, t = (on ? -1 : 1) * (0.12 + Rs() * 0.05);
          const m4 = basis(rr0, Z.clone(), inw0, sw(k, i, j, 0, 0, 0.0035)).multiply(new THREE.Matrix4().makeRotationX(t));
          const c = Rs(); rk.setColorAt(n, col.setHex(c < 0.1 ? 0xb8322a : c < 0.16 ? 0xd09a2a : 0xe4e2da)); rk.setMatrixAt(n++, m4);
        }
        rk.count = n; hole.count = nh;
        for (const im of [rk, hole]) { im.castShadow = false; im.receiveShadow = true; ctlGroup.add(im); }
      }
      // módulo abierto en el bastidor de la derecha (justo encima del «¡PELIGRO! desconectar antes de abrir»): la tapa
      // inferior sacada y atada con una driza (en el cubo no hay peso: flota delante, girada), el hueco oscuro con su
      // reborde, la regleta de bornes y el mazo de cables que se sale del hueco en rulos
      {
        const [s0, s1, ox] = pwr[1], w = s1 - s0 - 0.012;
        const pt = (px: number, py: number, d = 0) => at(f0, (s0 + s1) / 2 - ((px - ox) / 500 - w / 2), UZ0 + 2.05 - 0.006 - py / 500, d);
        const oc = pt(294, 790), OW = 0.58, OH = 0.4;
        const cav = std({ color: 0x0b0c0e, roughness: 0.95, metalness: 0.1 });
        add(new THREE.PlaneGeometry(OW, OH).applyMatrix4(basis(rr0, Z.clone(), inw0, oc.clone().addScaledVector(inw0, 0.0008))), cav, false);
        for (const [bw, bh, dx, dz] of [[OW + 0.024, 0.012, 0, OH / 2 + 0.006], [OW + 0.024, 0.012, 0, -OH / 2 - 0.006], [0.012, OH, OW / 2 + 0.006, 0], [0.012, OH, -OW / 2 - 0.006, 0]] as number[][])
          add(new THREE.BoxGeometry(bw, bh, 0.01).applyMatrix4(basis(rr0, Z.clone(), inw0, oc.clone().addScaledVector(rr0, dx).addScaledVector(Z, dz).addScaledVector(inw0, 0.005))), M.trim, false);
        // riel con la regleta de bornes (beige y gris, uno rojo) arriba del hueco, y un segundo riel con relés abajo
        const Rb = rng(5150), beige = std({ color: 0xc9bea2, roughness: 0.6 }), grey = std({ color: 0x5b6067, roughness: 0.5 }), relay = std({ color: 0x24427a, roughness: 0.45 });
        for (const [zz, kind] of [[0.12, 0], [-0.08, 1]] as [number, number][]) {
          add(new THREE.BoxGeometry(OW - 0.06, 0.035, 0.008).applyMatrix4(basis(rr0, Z.clone(), inw0, oc.clone().addScaledVector(Z, zz).addScaledVector(inw0, 0.005))), M.trim, false);
          const nb = kind ? 6 : 20;
          for (let i = 0; i < nb; i++) {
            const x = -OW / 2 + 0.06 + (i + 0.5) * (OW - 0.12) / nb, bw = kind ? 0.05 : 0.022, bh = kind ? 0.07 : 0.05, bd = kind ? 0.045 : 0.03;
            const m = kind ? relay : Rb() < 0.08 ? std({ color: 0xa83228, roughness: 0.55 }) : Rb() < 0.3 ? grey : beige;
            add(roundedBoxGeometry(bw * 0.92, bh, bd, 1, 0.002).applyMatrix4(basis(rr0, Z.clone(), inw0, oc.clone().addScaledVector(rr0, x).addScaledVector(Z, zz).addScaledVector(inw0, 0.009 + bd / 2))), m, false);
          }
        }
        // mazo: cables que bajan de los bornes, salen del hueco en un rulo flojo y vuelven a entrar abajo
        const wcol = [cables[0], cables[1], cables[2], cables[3], std({ color: 0xb8322a, roughness: 0.55 }), std({ color: 0xd9a21c, roughness: 0.55 }), cables[0], std({ color: 0x2f7a46, roughness: 0.55 })];
        for (let i = 0; i < 8; i++) {
          const x0 = -0.2 + i * 0.05 + (Rb() - 0.5) * 0.02, out = 0.04 + Rb() * 0.06, sag = -0.05 - Rb() * 0.12, x1 = x0 + (Rb() - 0.5) * 0.14;
          const Q = (dx: number, dz: number, dd: number) => oc.clone().addScaledVector(rr0, dx).addScaledVector(Z, dz).addScaledVector(inw0, dd);
          const curve = new THREE.CatmullRomCurve3([Q(x0, 0.1, 0.02), Q(x0 + 0.01, 0.04, 0.03 + out * 0.4), Q((x0 + x1) / 2, sag, out), Q(x1 + 0.03, -0.17, out * 0.5), Q(x1, -0.19, 0.008)]);
          add(new THREE.TubeGeometry(curve, 30, 0.0035 + (i % 3) * 0.0012, 6), wcol[i], false);
        }
        // precintos negros que juntan el mazo a la salida de los bornes
        for (const zz of [0.06, 0.03]) add(new THREE.TorusGeometry(0.03, 0.002, 4, 16).scale(7, 1, 0.6).applyMatrix4(basis(rr0, Z.clone(), inw0, oc.clone().addScaledVector(Z, zz).addScaledVector(inw0, 0.03))), cables[0], false);
        // la tapa: flota debajo del hueco, volcada casi horizontal (no lo tapa); una driza de su esquina al bastidor
        const tq = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(rr0, Z, inw0))
          .multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(1.05, 0.18, 0.3)));
        const tc = oc.clone().addScaledVector(rr0, -0.04).addScaledVector(Z, -0.3).addScaledVector(inw0, 0.2);
        add(roundedBoxGeometry(OW - 0.02, OH - 0.02, 0.01, 2, 0.003).applyMatrix4(new THREE.Matrix4().compose(tc, tq, V3(1, 1, 1))), M.bulk, false);
        const tl = std({ map: tagTexture('mask', 'NO PERDER'), roughness: 0.8, metalness: 0, alphaTest: 0.5 });
        add(new THREE.PlaneGeometry(0.14, 0.037).applyMatrix4(new THREE.Matrix4().compose(tc.clone().add(V3(0, 0, 0.0065).applyQuaternion(tq)).add(V3(0.1, 0.12, 0).applyQuaternion(tq)), tq, V3(1, 1, 1))), tl, false);
        const corner = tc.clone().add(V3(-(OW - 0.02) / 2 + 0.02, (OH - 0.02) / 2 - 0.02, 0).applyQuaternion(tq));
        const anchor = oc.clone().addScaledVector(rr0, -OW / 2 - 0.02).addScaledVector(Z, OH / 2).addScaledVector(inw0, 0.004);
        add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([corner, corner.clone().lerp(anchor, 0.5).addScaledVector(Z, -0.06).addScaledVector(inw0, 0.04), anchor]), 20, 0.0016, 5), std({ color: 0xd06a1c, roughness: 0.7 }), false);
      }
    }
    rack(f0, -0.95, 0.95, UZ0, UZ0 + 0.55, RACK.CLOSEOUT, 'z', 0.03);
    const wT = UWIN0.z + UWIN0.h / 2 + 0.1, wS = UWIN0.w / 2 + 0.05;
    rack(f0, -0.95, 0.95, UZ0 + 1.5, 17.11, RACK.CLOSEOUT, 'z', 0.03); rack(f0, -0.95, 0.95, wT, UZ1, RACK.CLOSEOUT, 'z', 0.03);
    // a los lados de la ventana van las listas de verificación: la zona lisa de la tapa (sin el rótulo, que asomaba por
    // detrás de la lista)
    rack(f0, -0.95, -wS, 17.11, wT, RACK.CLOSEOUT, 'z', 0.03, 0, [20, 282]); rack(f0, wS, 0.95, 17.11, wT, RACK.CLOSEOUT, 'z', 0.03, 0, [10, 282]);
    const inw = f0.n.clone().negate();
    cons = { origin: at(f0, 0, UZ0), r: f0.n.clone().cross(Z), u: Z.clone(), inward: inw, width: 1.9 };
    for (let i = 0; i < 5; i++) {
      const a = UA0 + (i / 5) * Math.PI * 2 + 0.3;
      // con luz de área sólo las dos sobre el puesto de mando (i = 0 y 4); las otras tres, emisivas
      lumPanel(V3(Math.cos(a) * 3.1, Math.sin(a) * 3.1, UZ1 - 0.03), V3(-Math.sin(a), Math.cos(a), 0), Z.clone().negate(), 1.0, 0.3, i === 0 || i === 4, 12);
    }
    // estructura del techo: costillas radiales (entre las luminarias) y el ducto anular de ventilación con sus colgantes
    for (let k = 0; k < UN; k++) {
      const a = UA0 + (k / UN) * Math.PI * 2, d = V3(Math.cos(a), Math.sin(a), 0);
      add(new THREE.BoxGeometry(4.15, 0.08, 0.12).applyMatrix4(basis(d, Z.clone().cross(d), Z.clone(), d.clone().multiplyScalar(3.2).setZ(UZ1 - 0.06))), M.console);
      add(new THREE.CylinderGeometry(0.012, 0.012, 0.12, 6).rotateX(Math.PI / 2).translate(d.x * 4.75, d.y * 4.75, UZ1 - 0.18), M.trim, false);
    }
    add(new THREE.TorusGeometry(4.75, 0.085, 10, 120).translate(0, 0, UZ1 - 0.3), M.well);
    bag(at(faces[5], 0.6, UZ0 + 0.3), faces[5].n.clone().cross(Z), Z.clone(), 0.6, 0.42, 0.36);
    bag(at(faces[5], 0.6, UZ0 + 0.78), faces[5].n.clone().cross(Z), Z.clone(), 0.55, 0.36, 0.3);
    bag(at(faces[6], -0.4, UZ0 + 0.3), faces[6].n.clone().cross(Z), Z.clone(), 0.5, 0.38, 0.34);
    for (const d of [0.4, 1.4]) { const g = new THREE.BoxGeometry(1.8, 0.045, 0.02); g.applyMatrix4(basis(cons.r, inw.clone().negate(), Z, at(f0, 0, UZ0 + 0.012, d))); add(g, M.trim, false); }
    for (const ds of [-0.24, 0.24]) footLoop(at(f0, ds, UZ0 + 0.02, 1.1), inw.clone(), Z.clone());
    // pintura del piso: zona de trabajo frente a la consola y anillo de advertencia alrededor de la escotilla
    const decal = (c: V, xr: V, w: number, h: number, tex: THREE.Texture) => {
      const m = new THREE.MeshStandardMaterial({ map: tex, transparent: true, depthWrite: false, roughness: 0.75, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      allMats.push(m);
      add(new THREE.PlaneGeometry(w, h).applyMatrix4(basis(xr, Z.clone().cross(xr), Z.clone(), c)), m, false);
    };
    decal(at(f0, 0, UZ0 + 0.002, 1.05), cons.r.clone(), 2.1, 1.3, floorMarkTexture('zone'));
    decal(V3(0, 0, UZ0 + 0.002), V3(1, 0, 0), 2.1, 2.1, floorMarkTexture('ring'));
    outside = exteriorView(f0, at, outGroup);
    // luz fría del pozo de la ventana (la tira de LED de su techo): baña las paredes del túnel hasta el vidrio y deja un
    // filo azulado en el marco y en el puente de alarmas; separa la ventana de la isla cálida de la lámpara de trabajo
    {
      // (al medio del pozo, no pegada al techo: a 5 cm de la chapa quemaba el techo del pozo en un rectángulo blanco)
      const depth = spec.hull - f0.R + 0.05, wl = new THREE.PointLight(lampColor(LAMP_K.screen), 0, 1.3, 2);
      wl.position.copy(at(f0, 0, UWIN0.z + 0.08, -depth * 0.35)); group.add(wl);
      points.push({ l: wl, k: 0.1, cool: true });
    }
  }

  // ── mamparos (Selene) o cubierta y techo (Umbral), con escotillas ──
  const endCap = (z: number, open: boolean, floor: boolean) => {
    const dir = z > (z0 + z1) / 2 ? -1 : 1;   // hacia adentro de la sala
    const sh = new THREE.Shape(); poly.forEach(([x, y], i) => (i ? sh.lineTo(x, y) : sh.moveTo(x, y)));
    const S = sci ? 1.05 : 1.1, rc = sci ? 0.2 : 0.5;
    sh.holes.push(rr(new THREE.Path(), S, S, rc));
    const g = new THREE.ShapeGeometry(sh, 12), uv = g.attributes.uv, p = g.attributes.position;
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) * (floor ? 1 : 0.6), p.getY(i) * (floor ? 1 : 0.6));
    g.translate(0, 0, z); if (dir < 0) g.setIndex(Array.from(g.index!.array).reverse());
    g.computeVertexNormals(); add(g, floor ? M.deck : M.bulk);
    // marco de la escotilla
    const ring = rr(new THREE.Shape(), S + 0.22, S + 0.22, rc + 0.11); ring.holes.push(rr(new THREE.Path(), S, S, rc));
    const rg = new THREE.ExtrudeGeometry(ring, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 2, curveSegments: 10 });
    if (dir < 0) rg.rotateY(Math.PI);
    rg.translate(0, 0, z); add(rg, M.hatch);
    if (open) {
      // túnel corto hacia el nodo, oscuro al fondo, con una tira de luz arriba
      const T = 1.3, tb = new THREE.BoxGeometry(S, S, T); tb.translate(0, 0, z - dir * T / 2);
      const tm = M.well.clone(); tm.side = THREE.BackSide; allMats.push(tm); add(tb, tm);
      const vp = new THREE.PlaneGeometry(S, S); if (dir < 0) vp.rotateY(Math.PI); vp.translate(0, 0, z - dir * (T - 0.01)); add(vp, voidMat, false);
      const st = new THREE.PlaneGeometry(0.06, T * 0.8); st.rotateX(Math.PI / 2).translate(0, S / 2 - 0.005, z - dir * T / 2); add(st, M.lum, false);
      // tapa de la escotilla abierta 90° hacia adentro, sujeta junto al marco
      const lid = new THREE.BoxGeometry(S - 0.02, S - 0.02, 0.07); lid.translate(S / 2, 0, 0).rotateY(-dir * Math.PI / 2).translate(-S / 2 - 0.05, 0, z + dir * 0.06); add(lid, M.hatch);
    } else {
      add(new THREE.BoxGeometry(S - 0.02, S - 0.02, 0.07).translate(0, 0, z + dir * 0.02), M.hatch);
      const win = new THREE.CircleGeometry(0.09, 24); if (dir < 0) win.rotateY(Math.PI); win.translate(0, S * 0.25, z + dir * 0.056); add(win, M.glass, false);
      add(new THREE.TorusGeometry(0.1, 0.015, 8, 24).translate(0, S * 0.25, z + dir * 0.056), M.trim, false);
      add(new THREE.BoxGeometry(0.36, 0.04, 0.05).translate(0, -S * 0.12, z + dir * 0.085), M.trim, false);
      for (const sx of [-0.15, 0.15]) add(new THREE.BoxGeometry(0.03, 0.03, 0.06).translate(sx, -S * 0.12, z + dir * 0.06), M.trim, false);
    }
    if (sci) for (const sx of [-S / 2 - 0.25, S / 2 + 0.25]) handrail(V3(sx, -0.45, z), V3(sx, 0.45, z), V3(0, 0, -dir));
  };
  endCap(z0, false, !sci); endCap(z1, true, false);

  // ── consola de mando ──
  const ctls = new Map<string, Ctl>();
  const aoU = { value: new THREE.Matrix4() };
  const ui = buildConsole(cons, M, add, ctlGroup, ctls, sci, std, m => { allMats.push(m); return m; }, aoU);
  // lo que refleja el vidrio de las pantallas: las dos luminarias de techo más cercanas y la lámpara de trabajo
  if (ui.glass) {
    const U = ui.glass.uniforms;
    (U.uUp.value as V).copy(spec.up);
    if (sci) { (U.uL0.value as V).copy(at(faces[2], 0, SZ0 + 5.5 * SL, 0.03)); (U.uL1.value as V).copy(at(faces[2], 0, SZ0 + 3.5 * SL, 0.03)); }
    else ([0, 4] as const).forEach((i, k) => { const a = UA0 + (i / 5) * Math.PI * 2 + 0.3; ((k ? U.uL1 : U.uL0).value as V).set(Math.cos(a) * 3.1, Math.sin(a) * 3.1, UZ1 - 0.03); });
    (U.uLK.value as V).copy(cons.origin).addScaledVector(cons.inward, 0.085).addScaledVector(cons.u, (sci ? 1.535 : 1.6) - 0.035);
  }

  // ── lámpara de trabajo bajo la ventana, luz de las pantallas y cables sueltos ──
  let bridgeDraw: ((sim: Simulation, id: string, o: StationOps) => void) | null = null;
  {
    const { origin, r, u, inward, width } = cons, lh = sci ? 1.535 : 1.6;
    const P = (d: number, h: number, x: number) => origin.clone().addScaledVector(inward, d).addScaledVector(u, h).addScaledVector(r, x);
    const W = width - 0.12, down = u.clone().negate();
    // puente de alarmas: carcasa pintada con el frente inclinado hacia el operador (anunciadores, reloj de misión y
    // lecturas de la cabina) y, abajo, el difusor de la lámpara de trabajo. Antes era un perfil de aluminio que, visto
    // de canto desde los ojos y con el sol encima, se leía como una franja blanca sin forma.
    const top = sci ? 0.0225 : 0.035, bot = -0.035;
    {
      const pr: [number, number][] = [[0, lh + bot], [0.15, lh + bot], [0.16, lh + bot + 0.01], [0.14, lh + top - 0.008], [0.128, lh + top], [0, lh + top]];
      const sh = new THREE.Shape(); pr.forEach(([d, h], i) => (i ? sh.lineTo(d, h) : sh.moveTo(d, h)));
      const g = new THREE.ExtrudeGeometry(sh, { depth: W, bevelEnabled: false, curveSegments: 1 });
      g.applyMatrix4(basis(inward, u, r.clone().negate(), origin.clone().addScaledVector(r, W / 2))); add(g, M.console);
      for (const x of [-W / 2 - 0.012, W / 2 + 0.012]) add(roundedBoxGeometry(0.024, top - bot + 0.012, 0.17, 2, 0.004).applyMatrix4(basis(r, u, inward, P(0.085, lh + (top + bot) / 2, x))), M.bezel, false);
      // frente: tira de instrumentos sobre la cara inclinada (de p2 a p3 del perfil)
      const a = V3(0.16, lh + bot + 0.01), b = V3(0.14, lh + top - 0.008), mid = a.clone().add(b).multiplyScalar(0.5), sd2 = b.clone().sub(a);
      const fy = inward.clone().multiplyScalar(sd2.x).addScaledVector(u, sd2.y).normalize(), fz = r.clone().cross(fy).normalize();
      const fc = P(mid.x, mid.y, 0).addScaledVector(fz, 0.0006);
      const bt = bridgeStrip(sci);
      const bm = std({ map: bt.map, emissive: 0xffffff, emissiveMap: bt.emissive, emissiveIntensity: 1.5, roughness: 0.5, metalness: 0.15 });
      add(new THREE.PlaneGeometry(W - 0.02, sd2.length() - 0.004).applyMatrix4(basis(r, fy, fz, fc)), bm, false);
      bridgeDraw = bt.draw;
    }
    add(new THREE.PlaneGeometry(W - 0.06, 0.11).applyMatrix4(basis(r, inward, down, P(0.085, lh + bot - 0.0008, 0))), M.task, false);
    areaLight(P(0.085, lh + bot - 0.003, 0), down.clone().addScaledVector(inward, 0.45).normalize(), r, W - 0.1, 0.1, 22, lampColor(LAMP_K.task));
    // luces de servicio de los bastidores a los lados de la consola: una regleta de LED bajo la tapa de arriba de cada
    // bastidor de potencia, que baña su frente desde arriba (sin ellas, los interruptores quedaban en negro)
    if (!sci) {
      for (const side of [-1, 1]) {
        const xs = side * (width / 2 + 0.43), hs = 2.0;
        add(roundedBoxGeometry(0.6, 0.03, 0.05, 2, 0.008).applyMatrix4(basis(r, u, inward, P(0.045, hs + 0.015, xs))), M.trim, false);
        add(new THREE.PlaneGeometry(0.56, 0.018).applyMatrix4(basis(r, inward, down, P(0.05, hs - 0.0005, xs))), M.task, false);
        const fl = new THREE.PointLight(lampColor(LAMP_K.task), 0, 2.8, 2); fl.position.copy(P(0.12, hs - 0.06, xs)); group.add(fl);
        points.push({ l: fl, k: 1.25 });
        // tira de luz de servicio al pie del bastidor (fría, rasante): separa la base del piso y levanta la mitad de abajo
        add(roundedBoxGeometry(0.6, 0.025, 0.04, 2, 0.006).applyMatrix4(basis(r, u, inward, P(0.04, 0.03, xs))), M.trim, false);
        add(new THREE.PlaneGeometry(0.56, 0.012).applyMatrix4(basis(r, u, inward, P(0.0605, 0.03, xs))), M.strip, false);
        const lo = new THREE.PointLight(lampColor(LAMP_K.screen), 0, 1.8, 2); lo.position.copy(P(0.16, 0.1, xs)); group.add(lo);
        points.push({ l: lo, k: 0.5, cool: true });
      }
      // relleno: la luz de las luminarias del techo que quedan detrás del observador, rebotada; sin ella el frente de
      // la consola (que mira al piloto y no recibe ninguna luz directa) era una masa negra sin forma
      const fillL = new THREE.PointLight(lampColor(LAMP_K.task), 0, 5, 2); fillL.position.copy(P(2.3, 1.95, 0.25)); group.add(fillL);
      points.push({ l: fillL, k: 2.2 });
    }
    // cables: dos de la consola al canal del piso (derecha) y uno de datos bajo el escritorio (izquierda)
    const cable = (a: V, c: V, b: V, rad: number, m: THREE.Material) => {
      add(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(a, c, b), 28, rad, 7), m, false);
      for (const [p, q] of [[a, c], [b, c]] as [V, V][]) {
        const d = q.clone().sub(p).normalize();
        add(new THREE.CylinderGeometry(rad * 1.7, rad * 1.7, 0.045, 10).applyMatrix4(new THREE.Matrix4().compose(p.clone().addScaledVector(d, 0.02), new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), d), V3(1, 1, 1))), M.bezel, false);
      }
    };
    const xr = width / 2;
    cable(P(0.04, 1.32, xr + 0.012), P(0.42, 0.62, xr + 0.12), P(0.02, 0.22, xr + 0.36), 0.0105, cables[0]);
    cable(P(0.04, 1.24, xr + 0.012), P(0.3, 0.72, xr + 0.07), P(0.02, 0.3, xr + 0.27), 0.0075, cables[1]);
    cable(P(0.36, 0.56, -xr + 0.25), P(0.55, 0.05, -xr + 0.12), P(0.02, 0.1, -xr - 0.12), 0.006, cables[4]);
    // auriculares con micrófono pegados con velcro al bastidor de la derecha; el cable flota en un rulo suelto (el cubo
    // no gira: no hay peso que lo haga colgar) hasta la toma de audio del puesto
    if (!sci) {
      const yaw = 0.45, rx = r.clone().applyAxisAngle(u, yaw), uy = u.clone().applyAxisAngle(inward, 0.18), fz = rx.clone().cross(uy).normalize();
      const C0 = P(0.07, 1.66, xr + 0.26), L = (x: number, y: number, z: number) => C0.clone().addScaledVector(rx, x).addScaledVector(uy, y).addScaledVector(fz, z);
      const hb = std({ color: 0x1e2023, roughness: 0.55, metalness: 0.1 }), pad = std({ color: 0x2b2d31, roughness: 0.95, metalness: 0 });
      add(new THREE.TorusGeometry(0.082, 0.0075, 8, 22, Math.PI).scale(1, 1.08, 0.7).applyMatrix4(basis(rx, uy, fz, L(0, 0, 0))), hb, false);
      add(new THREE.TorusGeometry(0.082, 0.004, 6, 22, Math.PI).applyMatrix4(basis(rx, uy, fz, L(0, -0.002, 0.004))), M.trim, false);
      for (const s of [-1, 1]) {
        const ax = rx.clone().multiplyScalar(s), q = new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), ax);
        add(new THREE.CylinderGeometry(0.036, 0.04, 0.026, 20).applyMatrix4(new THREE.Matrix4().compose(L(s * 0.09, -0.012, 0), q, V3(1, 1, 1))), hb, false);
        add(new THREE.TorusGeometry(0.03, 0.009, 8, 18).applyMatrix4(new THREE.Matrix4().compose(L(s * 0.075, -0.012, 0), new THREE.Quaternion().setFromUnitVectors(V3(0, 0, 1), ax), V3(1, 1, 1))), pad, false);
        add(new THREE.CylinderGeometry(0.006, 0.006, 0.03, 8).applyMatrix4(basis(rx, uy, fz, L(s * 0.086, 0.014, 0))), M.trim, false);   // deslizadores
      }
      // brazo del micrófono y su espuma
      const boom = new THREE.CatmullRomCurve3([L(-0.1, -0.02, 0.01), L(-0.105, -0.06, 0.05), L(-0.085, -0.09, 0.1), L(-0.05, -0.1, 0.13)]);
      add(new THREE.TubeGeometry(boom, 16, 0.0028, 6), M.trim, false);
      add(new THREE.SphereGeometry(0.011, 12, 8).scale(1, 0.8, 1.3).translate(0, 0, 0).applyMatrix4(new THREE.Matrix4().setPosition(L(-0.05, -0.1, 0.135))), pad, false);
      // cable en rulo hasta la toma (al costado del bastidor, a la altura del escritorio)
      const jack = P(0.0, 1.18, xr + 0.08);
      const cord = new THREE.CatmullRomCurve3([L(0.1, -0.03, 0), L(0.13, -0.12, 0.08), L(0.06, -0.24, 0.16), L(-0.02, -0.2, 0.1), L(0.02, -0.3, 0.05), P(0.1, 1.24, xr + 0.2), P(0.05, 1.19, xr + 0.12), jack.clone().addScaledVector(inward, 0.02)]);
      add(new THREE.TubeGeometry(cord, 60, 0.0026, 6), cables[0], false);
      add(roundedBoxGeometry(0.05, 0.05, 0.018, 2, 0.004).applyMatrix4(basis(r, u, inward, jack.clone().addScaledVector(inward, 0.009))), M.bezel, false);
      add(new THREE.CylinderGeometry(0.0055, 0.0055, 0.02, 10).applyMatrix4(new THREE.Matrix4().compose(jack.clone().addScaledVector(inward, 0.024), new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), inward), V3(1, 1, 1))), M.trim, false);
    }
    // listas de verificación plastificadas (A4) sujetas con velcro a los lados de la ventana, apenas torcidas
    const cardH = sci ? 1.78 : 1.95, cardX = sci ? 0.9 : 0.72;
    for (const [side, title] of [[-1, 'ACOPLE Y TRASVASE'], [1, 'EMERGENCIA · DESPRESURIZACIÓN']] as [number, string][]) {
      const tex = checklistTexture(title, side < 0 ? 0x2f6fb6 : 0xcf3e2e), ang = side * 0.035 + (R() - 0.5) * 0.03;
      const rr2 = r.clone().applyAxisAngle(inward, ang), uu = u.clone().applyAxisAngle(inward, ang);
      const mat = std({ map: tex, roughness: 0.28, metalness: 0 });
      add(new THREE.PlaneGeometry(0.21, 0.297).applyMatrix4(basis(rr2, uu, inward, P(0.012, cardH, side * cardX))), mat, false);
    }
    // bajo las listas: el terminal de audio del puesto (izquierda) y un monitor portátil de CO₂ con velcro (derecha)
    if (!sci) {
      const box = (x: number, h: number, w: number, hh: number, d: number, yaw: number, kind: 'audio' | 'co2') => {
        const t = wallBoxTexture(kind), rr2 = r.clone().applyAxisAngle(u, yaw), fz = rr2.clone().cross(u).normalize().negate();
        const n2 = fz.dot(inward) < 0 ? fz.negate() : fz, c = P(d / 2 + 0.004, h, x);
        add(roundedBoxGeometry(w, hh, d, 3, 0.006).applyMatrix4(basis(rr2, u, n2, c)), kind === 'audio' ? M.bezel : std({ color: 0xd9d6cc, roughness: 0.55, metalness: 0 }), false);
        add(new THREE.PlaneGeometry(w - 0.012, hh - 0.012).applyMatrix4(basis(rr2, u, n2, c.clone().addScaledVector(n2, d / 2 + 0.0006))), std({ map: t.map, emissive: 0xffffff, emissiveMap: t.emissive, emissiveIntensity: 1.2, roughness: 0.5, metalness: 0.05 }), false);
      };
      // asideros verticales a los lados de la ventana (para acercarse al vidrio sin apoyarse en la consola)
      for (const x of [-0.565, 0.565]) handrail(P(0, 1.74, x), P(0, 2.2, x), inward.clone().negate());
      box(-0.72, 1.72, 0.2, 0.12, 0.045, 0, 'audio');
      box(0.7, 1.715, 0.12, 0.1, 0.05, -0.12, 'co2');
    }
    // ── sobre el escritorio ──
    // marco del escritorio: dY hacia la pared (sube 2,5 cm en los 24 cm de fondo), dN la normal
    const dY = inward.clone().multiplyScalar(-0.24).addScaledVector(u, 0.025).normalize(), dN = r.clone().cross(dY).normalize();
    const deskAt = (d: number, x: number, lift = 0) => P(d, 0.93 + ((0.43 - d) / 0.24) * 0.025, x).addScaledVector(dN, lift);
    const deskM = (d: number, x: number, yaw: number, lift = 0) => basis(r, dN, dY.clone().negate(), deskAt(d, x, lift)).multiply(new THREE.Matrix4().makeRotationY(yaw));
    // carpeta laminada del escritorio, semimate: las pantallas y la lámpara se reflejan borrosas en ella
    {
      const { map, normalMap, roughnessMap } = deskMatSet();
      const m = std({ map, normalMap, roughnessMap, roughness: 1, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
      add(new THREE.PlaneGeometry(width - 0.08, 0.205).rotateX(-Math.PI / 2).applyMatrix4(deskM(0.315, 0, 0, 0.0002)), m, false);
    }
    // sombras de contacto: el apoyo de cada objeto oscurece el escritorio (las luces de área no dan sombra)
    const contact = (d: number, x: number, w: number, h: number, yaw: number, round: boolean, k = 0.6) => {
      const m = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: k, alphaMap: blobTexture(round), depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
      add(new THREE.PlaneGeometry(w, h).rotateX(-Math.PI / 2).applyMatrix4(deskM(d, x, yaw, 0.0006)), m, false);
    };
    // carpeta de procedimientos de anillas: tapas de cartón forrado con el canto gastado, lomo redondo, el bloque de
    // hojas (se ven los cantos) y separadores de color que asoman
    {
      const yaw = 0.22, bd = 0.31, bx = -xr + 0.34, BM = (x: number, y: number, z: number) => deskM(bd, bx, yaw).multiply(new THREE.Matrix4().makeTranslation(x, y, z));
      const cover = std({ map: binderTexture(), roughness: 0.55, metalness: 0 });
      add(roundedBoxGeometry(0.235, 0.004, 0.305, 1, 0.0015).applyMatrix4(BM(0, 0.002, 0)), cover, false);
      add(roundedBoxGeometry(0.235, 0.004, 0.305, 1, 0.0015).applyMatrix4(BM(0.002, 0.034, 0)), cover, false);
      add(roundedBoxGeometry(0.014, 0.036, 0.305, 3, 0.0065).applyMatrix4(BM(-0.115, 0.018, 0)), cover, false);
      add(new THREE.BoxGeometry(0.215, 0.028, 0.29).applyMatrix4(BM(0.006, 0.018, 0)), std({ map: pageEdgeTexture(), roughness: 0.92, metalness: 0 }), false);
      for (const [z, c, yy] of [[-0.09, 0xe2b42c, 0.012], [-0.02, 0x2f6fb6, 0.019], [0.07, 0x3d9a5c, 0.026]] as [number, number, number][])
        add(new THREE.BoxGeometry(0.016, 0.0012, 0.032).applyMatrix4(BM(0.12, yy, z)), std({ color: c, roughness: 0.6 }), false);
      contact(bd, bx, 0.3, 0.37, yaw, false, 0.7);
      // bolígrafo sobre la tapa, cruzado
      const pen = std({ color: 0x1d2a4a, roughness: 0.35, metalness: 0.1 });
      add(new THREE.CylinderGeometry(0.0045, 0.0045, 0.13, 12).rotateZ(Math.PI / 2).rotateY(0.6).applyMatrix4(BM(0.02, 0.0405, 0.02)), pen, false);
      add(new THREE.CylinderGeometry(0.0046, 0.0025, 0.016, 12).rotateZ(-Math.PI / 2).translate(0.073, 0, 0).rotateY(0.6).applyMatrix4(BM(0.02, 0.0405, 0.02)), M.trim, false);
    }
    // cinta de embalar plateada (la de las reparaciones de todos los días)
    {
      const tprof = [[0.028, 0], [0.047, 0], [0.048, 0.002], [0.048, 0.046], [0.047, 0.048], [0.028, 0.048], [0.027, 0.046], [0.027, 0.002]].map(([a2, b2]) => new THREE.Vector2(a2, b2));
      const td = 0.27, tx = xr - 0.24;
      add(new THREE.LatheGeometry([...tprof, tprof[0]], 28).applyMatrix4(deskM(td, tx, 0)), std({ color: 0x80868c, roughness: 0.5, metalness: 0.35 }), false);
      add(new THREE.CylinderGeometry(0.027, 0.027, 0.046, 24, 1, true).translate(0, 0.024, 0).applyMatrix4(deskM(td, tx, 0)), std({ color: 0x9b8462, roughness: 0.9, side: THREE.BackSide }), false);
      contact(td, tx, 0.14, 0.14, 0, true, 0.75);
    }
    // marcas del uso: un aro de café seco junto al jarro y el lustre de las manos frente al teclado
    {
      const m = std({ map: deskStainTexture(), transparent: true, depthWrite: false, roughness: 0.3, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      add(new THREE.PlaneGeometry(0.7, 0.24).rotateX(-Math.PI / 2).applyMatrix4(deskM(0.33, 0.25, 0, 0.0004)), m, false);
    }
    // sombras de contacto del teclado y la bola de seguimiento (los arma la consola)
    contact(0.31, -0.12, 0.5, 0.2, 0, false, 0.55);
    contact(0.31, 0.3, 0.1, 0.1, 0, true, 0.6);
    // rótulo de cinta repujada al frente del escritorio
    add(new THREE.PlaneGeometry(0.2, 0.018).applyMatrix4(basis(r.clone(), u.clone(), inward.clone(), P(0.4705, 0.8, -0.55))), std({ map: dymoTexture('PUESTO 1 · MANDO DEL PUERTO'), roughness: 0.35, metalness: 0 }), false);
    if (!sci) {
      const prof = [[0, 0], [0.036, 0], [0.039, 0.004], [0.041, 0.09], [0.043, 0.098], [0.037, 0.098], [0.035, 0.012], [0, 0.012]].map(([a, b]) => new THREE.Vector2(a, b));
      const mq = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(r, u, inward)), mp = P(0.31, 0.946, xr - 0.42);
      const mug = std({ color: 0xe6e1d4, roughness: 0.32, metalness: 0 });
      add(new THREE.LatheGeometry(prof, 24).applyMatrix4(new THREE.Matrix4().compose(mp, mq, V3(1, 1, 1))), mug, false);
      contact(0.31, xr - 0.42, 0.12, 0.12, 0, true, 0.75);
      add(new THREE.CylinderGeometry(0.0415, 0.0415, 0.018, 24, 1, true).translate(0, 0.06, 0).applyMatrix4(new THREE.Matrix4().compose(mp, mq, V3(1, 1, 1))), std({ color: 0x2f4f8a, roughness: 0.35 }), false);
      add(new THREE.CircleGeometry(0.035, 20).rotateX(-Math.PI / 2).translate(0, 0.08, 0).applyMatrix4(new THREE.Matrix4().compose(mp, mq, V3(1, 1, 1))), std({ color: 0x1a0f08, roughness: 0.08 }), false);
      add(new THREE.TorusGeometry(0.022, 0.006, 8, 16, Math.PI * 1.2).rotateZ(-Math.PI * 0.6).translate(0.045, 0.05, 0).applyMatrix4(new THREE.Matrix4().compose(mp, mq.clone().multiply(new THREE.Quaternion().setFromAxisAngle(V3(0, 1, 0), 2.3)), V3(1, 1, 1))), mug, false);
    }
  }

  // ── computadora portátil en un brazo, a la izquierda de la consola, girada hacia el observador ──
  const laptop = (() => {
    const { origin, r, u, inward, width } = cons;
    const base = origin.clone().addScaledVector(r, -width / 2 - 0.3).addScaledVector(u, 1.3);
    const p1 = base.clone().addScaledVector(inward, 0.08), p2 = base.clone().addScaledVector(inward, 0.5).addScaledVector(r, 0.22);
    for (const [a, b] of [[base, p1], [p1, p2]]) { const d = b.clone().sub(a), g = new THREE.CylinderGeometry(0.014, 0.014, d.length(), 10); g.applyMatrix4(new THREE.Matrix4().compose(a.clone().addScaledVector(d, 0.5), new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), d.clone().normalize()), V3(1, 1, 1))); add(g, M.trim, false); }
    for (const p of [base, p1, p2]) add(new THREE.SphereGeometry(0.024, 12, 10).translate(p.x, p.y, p.z), M.bezel, false);
    const eye = spec.eye.clone(), toEye = eye.sub(p2); toEye.addScaledVector(u, -toEye.dot(u));
    const fw = toEye.normalize().negate(), rgt = fw.clone().cross(u).normalize();      // mirada del observador al portátil
    add(new THREE.BoxGeometry(0.33, 0.022, 0.24).applyMatrix4(basis(rgt, u, fw.clone().negate(), p2.clone().addScaledVector(u, 0.02))), M.bezel, false);
    const su = u.clone().multiplyScalar(Math.cos(0.26)).addScaledVector(fw, Math.sin(0.26)), sz = rgt.clone().cross(su);
    const hinge = p2.clone().addScaledVector(u, 0.031).addScaledVector(fw, 0.12);
    add(new THREE.BoxGeometry(0.33, 0.22, 0.012).applyMatrix4(basis(rgt, su, sz, hinge.clone().addScaledVector(su, 0.11))), M.bezel, false);
    const cv = canvas(1280, 800), tex = new THREE.CanvasTexture(cv.c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 16;
    const mat = std({ color: 0x000000, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.78, roughness: 0.2, metalness: 0 });
    add(new THREE.PlaneGeometry(0.3, 0.19).applyMatrix4(basis(rgt, su, sz, hinge.clone().addScaledVector(su, 0.11).addScaledVector(sz, 0.0065))), mat, false, ctlGroup);
    return { cv, tex };
  })();

  // oclusión ambiental: planos del recinto y el cuerpo de la consola (marco de la sala)
  {
    const planes: AOPlane[] = faces.map(f => ({ n: f.n.clone().negate(), off: -f.R }));
    planes.push({ n: V3(0, 0, 1), off: z0 }, { n: V3(0, 0, -1), off: -z1 });
    const { origin, r, u, inward, width } = cons, ax: [V, V, V] = [inward.clone(), u.clone(), r.clone()];
    const boxes: AOBox[] = [
      { c: origin.clone().addScaledVector(inward, 0.22).addScaledVector(u, 0.705), ax, h: V3(0.22, 0.155, width / 2 + 0.01) },
      { c: origin.clone().addScaledVector(inward, 0.015).addScaledVector(u, 1.175), ax, h: V3(0.015, 0.315, width / 2 + 0.01) },
      // puente de alarmas bajo la ventana
      { c: origin.clone().addScaledVector(inward, 0.075).addScaledVector(u, sci ? 1.53 : 1.6), ax, h: V3(0.075, 0.03, width / 2 - 0.05) },
    ];
    // de cerca: los marcos de las pantallas y los paneles hunden el plano inclinado a su alrededor, y el teclado asienta
    // en el escritorio (alcance de 5–7 cm: la sombra de contacto que el entorno capturado no tiene)
    {
      const P = (d: number, h: number, x: number) => origin.clone().addScaledVector(inward, d).addScaledVector(u, h).addScaledVector(r, x);
      const sd = V3(0.035 - 0.13, 1.47 - 0.99, 0).normalize();
      const sY = inward.clone().multiplyScalar(sd.x).addScaledVector(u, sd.y).normalize(), sZ = r.clone().cross(sY).normalize();
      const onS = (x: number, y: number, z: number) => P(0.0825, 1.23, x).addScaledVector(sY, y).addScaledVector(sZ, z);
      for (const x of MFD_X) boxes.push({ c: onS(x, 0, 0.015), ax: [r.clone(), sY, sZ], h: V3(0.21, 0.2, 0.015), R: 0.07 });
      for (const x of [-width / 2 + 0.145, width / 2 - 0.145]) boxes.push({ c: onS(x, 0, 0.01), ax: [r.clone(), sY, sZ], h: V3(0.125, 0.21, 0.01), R: 0.05 });
      const tY = inward.clone().multiplyScalar(-0.24).addScaledVector(u, 0.025).normalize(), tZ = r.clone().cross(tY).normalize();
      boxes.push({ c: P(0.31, 0.935, -0.12).addScaledVector(tZ, 0.009), ax: [r.clone(), tY, tZ], h: V3(0.22, 0.075, 0.009), R: 0.045 });
    }
    const ao = aoGLSL(planes, boxes);
    // desgaste de la pintura de la consola: en los cantos convexos del perfil (el labio del escritorio, donde apoyan
    // los antebrazos; el zócalo, que se patea; el borde de arriba) y en las puntas, la pintura saltada deja ver el
    // aluminio: más claro, metálico y liso, con el borde roto por un ruido (no una línea pareja)
    {
      const f = (v: number) => v.toFixed(5), v3s = (v: V) => `vec3(${f(v.x)}, ${f(v.y)}, ${f(v.z)})`;
      const corners: [number, number, number][] = [[0.46, 0.86, 1], [0.43, 0.92, 1], [0.46, 0.61, 0.7], [0.4, 0.55, 0.55], [0.035, 1.47, 0.6]];
      M.console.userData.roomPatchKey = ':wear';
      M.console.userData.roomPatch = (sh: THREE.WebGLProgramParametersWithUniforms) => {
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', `#include <common>
float cwHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float cwNoise(vec2 p) { vec2 i = floor(p), q = fract(p); q = q * q * (3.0 - 2.0 * q);
  return mix(mix(cwHash(i), cwHash(i + vec2(1.0, 0.0)), q.x), mix(cwHash(i + vec2(0.0, 1.0)), cwHash(i + vec2(1.0, 1.0)), q.x), q.y); }`)
          .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
  {
    vec3 q = vRoomP - ${v3s(origin)}; float cd = dot(q, ${v3s(inward)}), ch = dot(q, ${v3s(u)}), cx = dot(q, ${v3s(r)});
    if (abs(cx) < ${f(width / 2 + 0.03)}) {
      vec2 pp = vec2(cd, ch); float e = 0.0;
      ${corners.map(([d, h, w]) => `e = max(e, ${f(w)} * (1.0 - smoothstep(0.004, 0.016, distance(pp, vec2(${f(d)}, ${f(h)})))));`).join(' ')}
      float side = 1.0 - abs(dot(normalize(vRoomN), ${v3s(r)}));
      e = max(e, 0.7 * side * (1.0 - smoothstep(0.0, 0.012, ${f(width / 2 + 0.01)} - abs(cx))) * step(0.5, ch));
      e *= 0.6 + 0.4 * smoothstep(0.75, 0.2, abs(cx) / ${f(width / 2)});   // más gastado al medio, donde se trabaja
      // saltaduras en manchas (ruido en las dos direcciones del canto), no una raya pareja a lo largo
      vec2 nq = vec2(cx * 1.0 + ch * 0.37, cd + ch);
      float nz = (cwNoise(nq * 55.0) + 0.55 * cwNoise(nq * 180.0)) / 1.55;
      float wr = smoothstep(0.5, 0.66, e * (0.3 + 1.0 * nz));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.34, 0.35, 0.37), wr);
      roughnessFactor = mix(roughnessFactor, 0.38, wr);
      metalnessFactor = mix(metalnessFactor, 0.85, wr);
    }
  }`);
      };
    }
    for (const m of allMats) if (!m.transparent) installAO(m, ao, aoU);
  }
  M.pane.userData.envK = 0.75;   // vidrio con antirreflejo: las luminarias del techo apenas se insinúan, sin manchones

  // ── haces de sol por las ventanas y el polvo que flota en ellos ──
  // Un prisma aditivo que sale de cada ventana en la dirección de la luz (sólo el que mira al sol), con un brillo que
  // se apaga a lo largo y en las caras vistas de canto (bordes suaves), y motas de polvo que derivan dentro del haz:
  // en un cubo sin gravedad el polvo no cae, queda suspendido y brilla al cruzar la luz.
  const fxGroup = new THREE.Group(); group.add(fxGroup);
  const roomPlanes: AOPlane[] = [...faces.map(f => ({ n: f.n.clone().negate(), off: -f.R })), { n: V3(0, 0, 1), off: z0 }, { n: V3(0, 0, -1), off: -z1 }];
  const shafts = winList.map(w => {
    const f = faces[w.f], depth = spec.hull - f.R + 0.05;
    const c = at(f, w.s, w.z).addScaledVector(f.n, depth * 0.85);
    const A = f.t.clone().multiplyScalar(w.w), B = Z.clone().multiplyScalar(w.h), O = c.clone().addScaledVector(A, -0.5).addScaledVector(B, -0.5);
    const g = new THREE.BufferGeometry(), pos = new Float32Array(4 * 6 * 3), tt = new Float32Array(4 * 6);
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aT', new THREE.BufferAttribute(tt, 1));
    const um = { uK: { value: 0 }, uCol: { value: new THREE.Color(1, 0.94, 0.86) } };
    const mat = new THREE.ShaderMaterial({
      uniforms: um, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      vertexShader: /* glsl */`attribute float aT; varying float vT; varying vec3 vN; varying vec3 vV;
        void main() { vT = aT; vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalMatrix * normal; vV = -mv.xyz; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: /* glsl */`uniform float uK; uniform vec3 uCol; varying float vT; varying vec3 vN; varying vec3 vV;
        void main() { float f = pow(abs(dot(normalize(vN), normalize(vV))), 1.6); float k = 1.0 - 0.75 * vT; gl_FragColor = vec4(uCol * uK * k * f, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        }`,
    });
    const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false; mesh.visible = false; mesh.renderOrder = 2; fxGroup.add(mesh);
    // polvo: 220 motas en coordenadas del haz (a lo ancho, a lo alto, a lo largo), con su deriva propia
    const N = 220, seed = new Float32Array(N * 4), Rd = rng(77 + w.f);
    for (let i = 0; i < N * 4; i++) seed[i] = Rd();
    const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3)); pg.setAttribute('aS', new THREE.BufferAttribute(seed, 4));
    const pu = { uO: { value: O.clone() }, uA: { value: A.clone() }, uB: { value: B.clone() }, uD: { value: V3() }, uTime: { value: 0 }, uK: { value: 0 }, uPx: { value: 600 } };
    const pm = new THREE.ShaderMaterial({
      uniforms: pu, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */`attribute vec4 aS; uniform vec3 uO, uA, uB, uD; uniform float uTime, uK, uPx; varying float vB;
        void main() {
          vec3 q = fract(aS.xyz + vec3(sin(uTime * 0.05 + aS.w * 6.28), cos(uTime * 0.04 + aS.w * 9.1), uTime * 0.004 + sin(uTime * 0.03 + aS.w * 3.0) * 0.05) * vec3(0.06, 0.06, 1.0));
          q.z *= q.z;   // más motas cerca de la ventana, donde el haz es más fuerte
          vec3 p = uO + uA * (0.08 + 0.84 * q.x) + uB * (0.08 + 0.84 * q.y) + uD * q.z;
          vec4 mv = modelViewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mv;
          float tw = 0.55 + 0.45 * sin(uTime * (0.6 + aS.w) + aS.x * 40.0);
          vB = uK * (1.0 - q.z) * tw * (0.4 + 0.6 * aS.w);
          gl_PointSize = clamp(uPx * (0.0018 + 0.0028 * aS.w) / -mv.z, 1.0, 7.0);
        }`,
      fragmentShader: /* glsl */`varying float vB; void main() { vec2 d = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.0, length(d)); gl_FragColor = vec4(vec3(1.0, 0.95, 0.88) * vB * a, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        }`,
    });
    const pts = new THREE.Points(pg, pm); pts.frustumCulled = false; pts.visible = false; pts.renderOrder = 3; fxGroup.add(pts);
    /** Rehace el prisma para la dirección del sol (marco de la sala, hacia el sol) e intensidad k. */
    const set = (sun: V, k: number, now: number, pxScale: number) => {
      const into = sun.dot(f.n);
      const on = k > 0.01 && into > 0.03;
      mesh.visible = pts.visible = on;
      if (!on) return;
      // largo del haz: hasta la primera superficie del recinto que cruza (paredes, piso, techo), como mucho 6 m
      const dir = sun.clone().negate(), c0 = O.clone().addScaledVector(A, 0.5).addScaledVector(B, 0.5);
      let L = 6;
      for (const pl of roomPlanes) { const dn = pl.n.dot(dir); if (dn < -1e-3) { const t = (pl.n.dot(c0) - pl.off) / -dn; if (t > 0.3 && t < L) L = t; } }
      const D = dir.multiplyScalar(L);
      const cs = [O, O.clone().add(A), O.clone().add(A).add(B), O.clone().add(B)];
      let o = 0;
      for (let e = 0; e < 4; e++) {
        const p0 = cs[e], p1 = cs[(e + 1) % 4], q0 = p0.clone().add(D), q1 = p1.clone().add(D);
        for (const [p, t] of [[p0, 0], [p1, 0], [q1, 1], [p0, 0], [q1, 1], [q0, 1]] as [V, number][]) { pos[o * 3] = p.x; pos[o * 3 + 1] = p.y; pos[o * 3 + 2] = p.z; tt[o] = t; o++; }
      }
      g.attributes.position.needsUpdate = true; (g.attributes.aT as THREE.BufferAttribute).needsUpdate = true; g.computeVertexNormals();
      um.uK.value = 0.035 * k; pu.uD.value.copy(D); pu.uTime.value = now; pu.uK.value = 0.9 * k; pu.uPx.value = pxScale;
    };
    const tick = (now: number) => { pu.uTime.value = now; };
    return { set, tick };
  });

  group.traverse(o => o.layers.set(COCKPIT_LAYER));
  mergeStatic(group, new Set([ctlGroup, fxGroup, outGroup]));
  group.traverse(o => o.layers.set(COCKPIT_LAYER));
  group.visible = false;

  // ── estado, pantallas y respuesta de los controles ──
  let sim: Simulation | null = null, stId = id, lastNow = 0, lastDraw = -1, lastLap = -1, lastSun = -1, hovered: string | null = null;
  let lightK = 1, lightMode = -1, envT = -1e9, lampTest = 0, reportT = -1e9;
  let envTex: THREE.WebGLRenderTarget | null = null;
  // El mismo tipo/tamaño de entorno desde la primera compilación: no compilar primero sin envMap.
  const initEnv = (renderer: THREE.WebGLRenderer, pmrem: THREE.PMREMGenerator) => {
    if (envTex) return;
    envTex = blackEnvironment(renderer, pmrem);
    for (const m of allMats) { m.envMap = envTex.texture; m.envMapIntensity = 0; m.needsUpdate = true; }
  };
  const room: StationRoom = {
    group, spec,
    frame: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(spec.fwd, spec.up.clone().cross(spec.fwd), spec.up)),
    pickables: [...ctls.values()].flatMap(c => c.hits),
    envDirty: true,
    controlAt(o) { for (let n: THREE.Object3D | null = o; n; n = n.parent) if (n.userData.roomCtl) return n.userData.roomCtl as string; return null; },
    hover(cid) {
      if (cid === hovered) return;
      for (const c of [hovered, cid]) { const k = c ? ctls.get(c) : null; if (k) k.setHover(c === cid); }
      hovered = cid;
    },
    tip(cid) { const c = ctls.get(cid); return c && sim ? c.tip(sim, stId) : null; },
    press(cid) {
      const c = ctls.get(cid); if (!c || !sim) return null;
      c.press(sim, stId, lastNow);
      if (cid === 'prueba') lampTest = lastNow + 2.5;
      if (/^mfd\d:R2$/.test(cid) && ui.pageOf(cid) === 'enl') reportT = lastNow;
      lastDraw = -1;
      return c.sound;
    },
    update(s, sid, now) {
      sim = s; stId = sid; const dt = Math.min(0.1, Math.max(0, now - lastNow)); lastNow = now;
      const o = stationOps(s, sid);
      // luces de la sala: día, tenue o noche (rojas), con transición; el entorno se recaptura al terminar
      const want = o.lights === 2 ? 1 : o.lights === 1 ? 0.32 : 0.14;
      if (o.lights !== lightMode) {
        lightMode = o.lights; M.lum.emissive.set(o.lights ? 0xeef2ff : 0xff3020); M.task.emissive.set(o.lights ? 0xffdcb0 : 0xff3020); M.strip.emissive.set(o.lights ? 0xb8d2ff : 0xff3020);
        for (const L of lights) L.l.color.copy(o.lights ? L.day : NIGHT_RED);
        for (const L of points) L.l.color.copy(o.lights ? lampColor(L.cool ? LAMP_K.screen : LAMP_K.task) : NIGHT_RED);
      }
      const prev = lightK; lightK += (want - lightK) * Math.min(1, dt * 5);
      for (const L of lights) L.l.intensity = L.k * lightK;
      for (const L of points) L.l.intensity = L.k * Math.sqrt(lightK);
      M.lum.emissiveIntensity = 1.6 * lightK; M.task.emissiveIntensity = 2.6 * lightK; M.strip.emissiveIntensity = 2.0 * Math.sqrt(lightK);
      // las pantallas siguen al mismo dimmer que el techo (antes brillaban igual con la sala a oscuras)
      ui.setLightK(lightK);
      aoU.value.copy(group.matrixWorld).invert();
      if (Math.abs(prev - want) > 0.01 && Math.abs(lightK - want) <= 0.01) room.envDirty = true;
      if (now - envT > 20) room.envDirty = true;
      ui.animate(o, now, dt, hovered); SCR_T.value = now % 1000;
      if (now - lastDraw > 0.25) { lastDraw = now; ui.draw(s, sid, o, now - reportT < 6, now < lampTest); }
      // haces de sol: dirección del sol en el marco de la sala (cada medio segundo) y el tiempo del polvo (cada cuadro)
      if (now - lastSun > 0.5) {
        lastSun = now;
        const sys = s.u.sys(s.ship.systemId), sp = sys.posOf(sys.star.id, s.t), sr = s.ship.r;
        const sunL = V3(sp.x - sr.x, sp.y - sr.y, sp.z - sr.z).normalize().applyQuaternion(group.quaternion.clone().invert());
        const k = Math.max(0, Math.min(1, s.illumination));
        for (const sh of shafts) sh.set(sunL, k, now, 700);
      }
      for (const sh of shafts) sh.tick(now);
      outside?.(now);
      if (now - lastLap > 1) { lastLap = now; drawLaptop(laptop.cv.x, s, sid, o); laptop.tex.needsUpdate = true; bridgeDraw?.(s, sid, o); }
    },
    async prepareEnv(renderer, scene, pmrem) {
      initEnv(renderer, pmrem);
      const camera = new THREE.PerspectiveCamera();
      camera.layers.set(COCKPIT_LAYER);
      await compileCapture(renderer, scene, camera);
    },
    kickEnv(renderer, scene, pmrem) {
      initEnv(renderer, pmrem);
      const camera = new THREE.PerspectiveCamera();
      camera.layers.set(COCKPIT_LAYER);
      return kickCapture(renderer, scene, camera);
    },
    captureEnv(renderer, scene, pmrem) {
      room.envDirty = false; envT = lastNow;
      aoU.value.copy(group.matrixWorld).invert();
      // la primera vez, un entorno negro del mismo tamaño antes de capturar: los sombreadores se compilan una sola vez
      // ya con mapa de entorno (si no, se compilaban todos para la captura y otra vez al recibir el entorno: el doble de
      // espera al entrar, y en una GPU integrada cargada eso llegaba a voltear el contexto de WebGL)
      initEnv(renderer, pmrem);
      const rt = new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType });
      const cc = new THREE.CubeCamera(0.05, 40, rt);
      for (const c of cc.children) c.layers.set(COCKPIT_LAYER);
      cc.position.copy(spec.eye).applyQuaternion(group.quaternion).add(group.position);
      scene.add(cc); cc.updateMatrixWorld(true);
      const ac = renderer.autoClear; renderer.autoClear = true;
      cc.update(renderer, scene);
      renderer.autoClear = ac; scene.remove(cc);
      const env = pmrem.fromCubemap(rt.texture); rt.dispose();
      const old = envTex; envTex = env;
      aoU.value.copy(group.matrixWorld).invert();
      for (const m of allMats) { m.envMap = env.texture; m.envMapIntensity = 0.72 * ((m.userData.envK as number | undefined) ?? 1); }
      old?.dispose();
    },
  };
  return room;
}

// ── vista por la ventana del puesto (Umbral) ───────────────────────────────────
// Desde los ojos, la ventana mira en horizontal y apenas hacia arriba: el anillo (2,4 m más abajo) y el planeta (bajo
// el piso: el eje del cubo apunta lejos de Ceniza) quedan fuera del cuadro y el vidrio era un hueco negro. Lo que sí
// cae en el cuadro es el costado del cubo: un pasamanos amarillo de caminata espacial a 25 cm del vidrio, el botalón de
// celosía de la antena de comunicaciones que sale del cubo por encima de la sala y su plato de 2,6 m al final, con la
// baliza roja de navegación. Lo ilumina el sol de verdad (y un poco los focos del cubo, que nunca lo dejan en negro).
function exteriorView(f: Face, at: (f: Face, s: number, z: number, d?: number) => V, parent: THREE.Group): (now: number) => void {
  const O = (s: number, z: number, d: number) => at(f, s, z, -d);   // d: metros hacia afuera desde la cara interior
  const rod = (a: V, b: V, rad: number, seg = 6) => {
    const d = b.clone().sub(a), g = new THREE.CylinderGeometry(rad, rad, d.length(), seg, 1, true);
    return g.applyMatrix4(new THREE.Matrix4().compose(a.clone().addScaledVector(d, 0.5), new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), d.normalize()), V3(1, 1, 1)));
  };
  const mk = (geos: THREE.BufferGeometry[], m: THREE.Material) => {
    const g = mergeGeometries(geos.map(x => x.index ? x.toNonIndexed() : x), false); if (!g) return;
    const mesh = new THREE.Mesh(g, m); mesh.castShadow = false; mesh.receiveShadow = false; parent.add(mesh);
  };
  const alu = new THREE.MeshStandardMaterial({ color: 0xb9bec4, roughness: 0.42, metalness: 0.75, emissive: 0x161a20 });
  const yellow = new THREE.MeshStandardMaterial({ color: 0xd9a21c, roughness: 0.55, metalness: 0.1, emissive: 0x1c1404 });
  const white = new THREE.MeshStandardMaterial({ color: 0xc9c7c0, roughness: 0.7, metalness: 0.05, emissive: 0x15171a, side: THREE.DoubleSide });
  const mli = new THREE.MeshStandardMaterial({ color: 0xc7a052, roughness: 0.32, metalness: 0.85, emissive: 0x140e04 });
  // pasamanos de caminata espacial (amarillo, como los de la Estación Espacial Internacional) con sus dos patas
  {
    const z = 17.235, dd = 0.8, a = O(-0.66, z, dd), b = O(0.66, z, dd), g: THREE.BufferGeometry[] = [rod(a, b, 0.017, 10)];
    for (const s of [-0.62, 0.62]) g.push(rod(O(s, z, dd), O(s, z - 0.02, 0.5), 0.014, 8));
    mk(g, yellow);
    // rótulo negro del pasamanos (número de pieza en la barra)
    mk([new THREE.CylinderGeometry(0.0175, 0.0175, 0.12, 10, 1, true).applyMatrix4(new THREE.Matrix4().compose(O(0.18, z, dd), new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), f.t), V3(1, 1, 1)))], new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.6 }));
  }
  // botalón triangular de 0,5 m (largueros, travesaños y diagonales), del costado del cubo hacia afuera
  const s0 = 0.7, z0 = 18.95, dA = 0.6, dB = 11.6, side = 0.5, bays = 18;
  const tri = (d: number) => [0, 1, 2].map(i => { const a = (i / 3) * Math.PI * 2 + Math.PI / 2; return O(s0 + Math.cos(a) * side * 0.577, z0 + Math.sin(a) * side * 0.577, d); });
  {
    const g: THREE.BufferGeometry[] = [];
    let prev = tri(dA);
    for (let k = 1; k <= bays; k++) {
      const cur = tri(dA + ((dB - dA) * k) / bays);
      for (let i = 0; i < 3; i++) { g.push(rod(prev[i], cur[i], 0.028)); g.push(rod(cur[i], cur[(i + 1) % 3], 0.014)); g.push(rod(prev[i], cur[(i + 1) % 3], 0.011)); }
      prev = cur;
    }
    mk(g, alu);
    // cajas de electrónica con manta térmica dorada a lo largo del botalón y el mazo de cables que las une
    const boxes: THREE.BufferGeometry[] = [];
    for (const [d, w] of [[7.4, 0.36]] as [number, number][]) boxes.push(new THREE.BoxGeometry(w, 0.3, 0.5).applyMatrix4(new THREE.Matrix4().makeBasis(f.t, Z, f.n).setPosition(O(s0, z0 - 0.42, d))));
    mk(boxes, mli);
    mk([rod(O(s0 + 0.05, z0 - 0.27, dA), O(s0 + 0.05, z0 - 0.27, dB - 0.4), 0.02)], new THREE.MeshStandardMaterial({ color: 0x23252a, roughness: 0.7 }));
  }
  // plato de la antena: paraboloide de 2,6 m sobre una horquilla, apuntando hacia arriba y hacia afuera
  const dishC = O(s0 + 0.2, z0 + 1.1, dB + 0.3);
  {
    const ax = f.n.clone().multiplyScalar(0.55).addScaledVector(Z, 0.7).addScaledVector(f.t, 0.45).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), ax), M4 = new THREE.Matrix4().compose(dishC, q, V3(1, 1, 1));
    const prof: THREE.Vector2[] = []; for (let i = 0; i <= 10; i++) { const r = (i / 10) * 1.3; prof.push(new THREE.Vector2(r, (r * r) / (4 * 0.9))); }
    mk([new THREE.LatheGeometry(prof, 40).applyMatrix4(M4)], white);
    // costillas del reverso (ocho, del cubo al borde) y el aro del borde: el plato visto de atrás deja de ser un disco liso
    const back: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2, rim2 = V3(Math.cos(a) * 1.28, 0.44, Math.sin(a) * 1.28).applyQuaternion(q).add(dishC).addScaledVector(ax, -0.03);
      back.push(rod(dishC.clone().addScaledVector(ax, -0.06), rim2, 0.016, 5));
    }
    back.push(new THREE.TorusGeometry(1.3, 0.02, 6, 48).rotateX(Math.PI / 2).translate(0, 0.468, 0).applyMatrix4(M4));
    mk(back, alu);
    const feed = dishC.clone().addScaledVector(ax, 0.9), rim = [0, 1, 2].map(i => { const a = (i / 3) * Math.PI * 2; const v = V3(Math.cos(a) * 1.25, 0.43, Math.sin(a) * 1.25).applyQuaternion(q); return dishC.clone().add(v); });
    mk([...rim.map(p => rod(p, feed, 0.012)), new THREE.CylinderGeometry(0.07, 0.1, 0.22, 12).applyMatrix4(new THREE.Matrix4().compose(feed, q, V3(1, 1, 1))),
      rod(tri(dB)[0], dishC, 0.05, 10), rod(tri(dB)[1], dishC.clone().addScaledVector(ax, -0.1), 0.035), rod(tri(dB)[2], dishC.clone().addScaledVector(ax, -0.1), 0.035)], alu);
  }
  // balizas: roja de navegación en el plato (destello cada 2 s) y blanca intermitente al pie del botalón
  const glow = (() => {
    const c = canvas(64, 64), g = c.x.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.18, 'rgba(255,255,255,0.55)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    c.x.fillStyle = g; c.x.fillRect(0, 0, 64, 64); const t = new THREE.CanvasTexture(c.c); return t;
  })();
  const beacon = (p: V, col: number, size: number) => {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: col, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false }));
    sp.position.copy(p); sp.scale.setScalar(size); parent.add(sp); return sp;
  };
  const red = beacon(dishC.clone().addScaledVector(Z, -0.25).addScaledVector(f.n, 1.1), 0xff2a18, 0.55);
  const wht = beacon(O(s0, z0 + 0.32, dA + 0.25), 0xdfe8ff, 0.35);
  return now => {
    const a = now % 2, b = (now + 0.7) % 1.4;
    red.material.opacity = a < 0.12 ? 1 : a < 0.5 ? 0.25 * (1 - (a - 0.12) / 0.38) : 0;
    wht.material.opacity = b < 0.06 ? 1 : 0;
  };
}

// ── consola ─────────────────────────────────────────────────────────────────────
/** Centros de las tres pantallas a lo ancho del plano inclinado (m): dejan 1 cm libre a cada lado para los paneles
 *  de anunciadores e interruptores, que antes quedaban medio tapados por el marco de las pantallas de los extremos. */
const MFD_X = [-0.46, 0, 0.46];
/** Reloj de las pantallas (franja de refresco). */
const SCR_T = { value: 0 };
type Page = 'orb' | 'prop' | 'nave' | 'cien' | 'enl';
const PAGES: Page[] = ['orb', 'prop', 'nave', 'cien', 'enl'];
interface Act { label: string; on: (o: StationOps) => boolean; tip: TipInfo; run: (sim: Simulation, id: string, o: StationOps) => void }

function pageName(p: Page, sci: boolean) { return { orb: 'ÓRBITA', prop: sci ? 'PROPULS' : 'ANILLO', nave: 'NAVE', cien: sci ? 'CIENCIA' : 'TRÁFICO', enl: 'ENLACE' }[p]; }

/** Trasvase: con los chequeos de lo que lo impide (nave en otro lado, tanques llenos, depósito vacío). */
function toggleFeed(sim: Simulation, id: string, o: StationOps, what: 'lh2' | 'n2h4') {
  const f = what === 'lh2' ? 'feedLH2' : 'feedN2H4', on = what === 'lh2' ? o.feedLH2 : o.feedN2H4, name = what === 'lh2' ? 'LH₂' : 'hidracina';
  if (on) { setStationOp(sim, id, f, false); sim.say('info', `Trasvase de ${name} detenido.`); return; }
  const s = sim.ship, full = what === 'lh2' ? SHIP.lh2Max - s.lh2 < 0.5 : SHIP.hydrazineMax - s.n2h4 < 0.05, empty = (what === 'lh2' ? o.lh2 : o.n2h4) < 0.5;
  if (s.docked !== id) { sim.say('aviso', `Trasvase de ${name}: no hay ninguna nave en el puerto.`); return; }
  if (full) { sim.say('info', `Trasvase de ${name}: los tanques de la Golondrina ya están llenos.`); return; }
  if (empty) { sim.say('aviso', `Trasvase de ${name}: el depósito de ${STATIONS[id].short} está vacío.`); return; }
  setStationOp(sim, id, f, true);
  const rate = what === 'lh2' ? FEED.lh2 : FEED.n2h4, need = what === 'lh2' ? SHIP.lh2Max - s.lh2 : SHIP.hydrazineMax - s.n2h4;
  sim.say('info', `Trasvase de ${name} desde ${STATIONS[id].short}: ${rate.toLocaleString('es-AR')} kg/s, ${fmtDuration(need / rate)} hasta llenar.`);
}

function actionsOf(p: Page, sci: boolean): Act[] {
  const T = (title: string, body: string): TipInfo => ({ title, body });
  if (p === 'prop' && sci) return [
    { label: 'AUTO', on: o => o.thr === 'auto', tip: T('Propulsión · automático', 'Arcos de mantenimiento de órbita: los seis propulsores Hall empujan ≈ 25 % del tiempo, en ciclos de 90 min.'), run: (s, id) => { setStationOp(s, id, 'thr', 'auto'); s.say('info', 'Propulsión eléctrica en automático (arcos de mantenimiento de órbita).'); } },
    { label: 'ENCEND', on: o => o.thr === 'on', tip: T('Propulsión · encender', 'Arco manual continuo: 120 N con 2 MWe del reactor. Los radiadores se calientan.'), run: (s, id) => { setStationOp(s, id, 'thr', 'on'); s.say('info', 'Propulsores Hall encendidos a mano: 120 N.'); } },
    { label: 'APAGAR', on: o => o.thr === 'off', tip: T('Propulsión · apagar', 'Sin empuje: la órbita queda libre (deriva lenta por las perturbaciones de la Tierra y el Sol).'), run: (s, id) => { setStationOp(s, id, 'thr', 'off'); s.say('info', 'Propulsores Hall apagados.'); } },
  ];
  if (p === 'nave') return [
    { label: 'LH₂', on: o => o.feedLH2, tip: T('Trasvase de LH₂', `Llena los tanques de la Golondrina desde el depósito de la estación por la línea criogénica del puerto (${FEED.lh2.toLocaleString('es-AR')} kg/s).`), run: (s, id, o) => toggleFeed(s, id, o, 'lh2') },
    { label: 'N₂H₄', on: o => o.feedN2H4, tip: T('Trasvase de hidracina', `Propulsante de los propulsores de actitud (${FEED.n2h4.toLocaleString('es-AR')} kg/s).`), run: (s, id, o) => toggleFeed(s, id, o, 'n2h4') },
  ];
  if (p === 'cien' && sci) return [
    { label: 'PASADA', on: o => o.sarT > 0, tip: T('Radar · pasada', `Una pasada de imágenes del radar de apertura sintética sobre la superficie lunar (${SAR_PASS / 60} min).`), run: (s, id, o) => {
      if (o.sarT > 0) { s.say('info', 'Radar: ya hay una pasada en curso.'); return; }
      setStationOp(s, id, 'sarT', s.t + SAR_PASS); s.say('info', `Radar de apertura sintética: pasada iniciada (${SAR_PASS / 60} min).`);
    } },
  ];
  if (p === 'enl') return [
    { label: 'SEGUIR', on: o => o.hga, tip: T('Antena · seguir', 'La antena de alta ganancia sigue a la Tierra: enlace en banda Ka.'), run: (s, id) => { setStationOp(s, id, 'hga', true); s.say('info', 'Antena de alta ganancia: siguiendo a la Tierra.'); } },
    { label: 'PLEGAR', on: o => !o.hga, tip: T('Antena · plegar', 'Plegada (por ejemplo, para una maniobra): sólo queda el enlace de baja ganancia.'), run: (s, id) => { setStationOp(s, id, 'hga', false); s.say('info', 'Antena de alta ganancia plegada: enlace de baja ganancia.'); } },
    { label: 'INFORME', on: () => false, tip: T('Enviar informe', 'Informe de situación de la estación y de la nave acoplada al centro de control.'), run: (s, id, o) => {
      const st = STATIONS[id], sys = s.u.sys(st.systemId);
      if (id === 'selene' && sys.byId.has('sol-d')) { const d = len(sub(sys.posOf('sol-d', s.t), sys.posOf(id, s.t))) / 299792458; s.say('info', `${st.name}: informe de situación enviado a la Tierra por ${o.hga ? 'la antena de alta ganancia' : 'baja ganancia'}; llega en ${d.toLocaleString('es-AR', { maximumFractionDigits: 2 })} s.`); }
      else s.say('info', `${st.name}: informe de situación enviado por la red de balizas.`);
    } },
  ];
  return [];
}

interface ConsoleUI {
  animate(o: StationOps, now: number, dt: number, hovered: string | null): void;
  draw(sim: Simulation, id: string, o: StationOps, reported: boolean, lampTest: boolean): void;
  /** Acopla la luz del MFD y su halo al dimmer de la sala. */
  setLightK(k: number): void;
  pageOf(ctlId: string): Page;
  /** Vidrio de las pantallas (sus uniformes: «arriba» y las luminarias que refleja, en el marco de la sala). */
  glass: THREE.ShaderMaterial | null;
}

function buildConsole(
  cons: { origin: V; r: V; u: V; inward: V; width: number },
  M: { console: THREE.Material; bezel: THREE.Material; rail: THREE.Material; trim: THREE.Material; hatch: THREE.Material; seal: THREE.Material },
  add: AddFn, ctlGroup: THREE.Group, ctls: Map<string, Ctl>, sci: boolean,
  std: (o: THREE.MeshStandardMaterialParameters) => THREE.MeshStandardMaterial,
  track: (m: THREE.MeshStandardMaterial) => THREE.MeshStandardMaterial,
  aoU: { value: THREE.Matrix4 },
): ConsoleUI {
  const { origin, r, u, inward, width } = cons;
  let mfdLight: THREE.RectAreaLight | null = null, mfdHalo: THREE.MeshBasicMaterial | null = null;
  /** Punto de la consola: d hacia adentro desde la pared, h sobre el piso, x a lo ancho (hacia la derecha). */
  const P = (d: number, h: number, x: number) => origin.clone().addScaledVector(inward, d).addScaledVector(u, h).addScaledVector(r, x);
  // cuerpo: perfil extruido a lo ancho (abierto abajo para los pies, frente, escritorio, plano inclinado de pantallas)
  const prof: [number, number][] = [[0, 0.55], [0.40, 0.55], [0.46, 0.61], [0.46, 0.86], [0.43, 0.92], [0.19, 0.945], [0.13, 0.99], [0.035, 1.47], [0, 1.49]];
  const sh = new THREE.Shape(); prof.forEach(([d, h], i) => (i ? sh.lineTo(d, h) : sh.moveTo(d, h)));
  const body = new THREE.ExtrudeGeometry(sh, { depth: width, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.01, bevelSegments: 3, curveSegments: 4 });
  { const p = body.attributes.position, uv = body.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getZ(i) + p.getX(i)) * 0.8, p.getY(i) * 0.8); }
  body.applyMatrix4(basis(inward, u, r.clone().negate(), origin.clone().addScaledVector(r, width / 2)));
  add(body, M.console);
  // pasamanos al frente del escritorio
  {
    const a = P(0.53, 0.76, -width / 2 + 0.12), b = P(0.53, 0.76, width / 2 - 0.12), d = b.clone().sub(a);
    add(new THREE.CylinderGeometry(0.015, 0.015, d.length(), 12).applyMatrix4(new THREE.Matrix4().compose(a.clone().addScaledVector(d, 0.5), new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), d.clone().normalize()), V3(1, 1, 1))), M.rail, false);
    for (const x of [-width / 2 + 0.12, 0, width / 2 - 0.12]) add(new THREE.CylinderGeometry(0.012, 0.012, 0.075, 8).applyMatrix4(new THREE.Matrix4().compose(P(0.495, 0.76, x), new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), inward), V3(1, 1, 1))), M.rail, false);
  }
  // plano inclinado: x a lo ancho, y hacia arriba del plano, z hacia el observador
  const sd = V3(0.035 - 0.13, 1.47 - 0.99, 0).normalize();
  const slopeY = inward.clone().multiplyScalar(sd.x).addScaledVector(u, sd.y).normalize(), slopeZ = r.clone().cross(slopeY).normalize();
  const onSlope = (x: number, y: number, z: number) => P(0.0825, 1.23, x).addScaledVector(slopeY, y).addScaledVector(slopeZ, z);
  const slopeBox = (w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material, parent?: THREE.Object3D) =>
    add(roundedBoxGeometry(w, h, d, 2, Math.min(0.003, d * 0.4, w * 0.2, h * 0.2)).applyMatrix4(basis(r, slopeY, slopeZ, onSlope(x, y, z))), m, false, parent);
  const keyMat = std({ color: 0x3b3f45, roughness: 0.55, metalness: 0.2 }); keyMat.userData.micro = 2;
  const mkCtl = (id: string, mesh: THREE.Mesh, sound: 'key' | 'switch', tip: Ctl['tip'], press: Ctl['press'], hits: THREE.Object3D[] = [mesh], glow = true): Ctl => {
    mesh.castShadow = false; for (const h of hits) h.userData.roomCtl = id;
    let setHover = (_on: boolean) => { /* sin resaltado */ };
    if (glow) {
      const m = track((mesh.material as THREE.MeshStandardMaterial).clone()); mesh.material = m;
      setHover = on => { m.emissive.set(on ? 0x2a4a66 : 0x000000); m.emissiveIntensity = on ? 0.7 : 0; };
    }
    const c: Ctl = { mesh, hits, sound, tip, press, setHover };
    ctls.set(id, c); return c;
  };

  let glassMat: THREE.ShaderMaterial | null = null;
  // ── tres pantallas multifunción con cinco teclas a cada lado ──
  const pages: Page[] = ['orb', 'prop', 'nave'];
  const screens: { cv: ReturnType<typeof canvas>; tex: THREE.CanvasTexture }[] = [];
  const keyRest = new Map<string, V>(), keyPush = new Map<string, number>();
  // marco de cada pantalla: caja con cantos redondeados y el vidrio hundido en un bisel interior (sombra de contacto)
  const bezelGeo = (w: number, h: number, d: number) => roundedBoxGeometry(w, h, d, 3, Math.min(0.008, d * 0.45));
  MFD_X.forEach((x, m) => {
    add(bezelGeo(0.42, 0.40, 0.03).applyMatrix4(basis(r, slopeY, slopeZ, onSlope(x, 0, 0.015))), M.bezel, false);
    // reborde del vidrio: cuatro listones oscuros que sobresalen 4 mm alrededor de la pantalla (la hunden a la vista)
    for (const [w, h, dx, dy] of [[0.32, 0.012, 0, 0.126], [0.32, 0.012, 0, -0.126], [0.012, 0.24, 0.156, 0], [0.012, 0.24, -0.156, 0]] as [number, number, number, number][])
      add(new THREE.BoxGeometry(w, h, 0.006).applyMatrix4(basis(r, slopeY, slopeZ, onSlope(x + dx, dy, 0.032))), M.seal, false);
    const cv = canvas(1024, 820), tex = new THREE.CanvasTexture(cv.c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 16;
    // vidrio con tratamiento antirreflejo: refleja la sala tenue y difusa, y el sol ya no quema un manchón blanco
    const sm = track(new THREE.MeshStandardMaterial({ color: 0x020304, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 1.5, roughness: 0.5, metalness: 0 }));
    sm.userData.envK = 0.35;
    // fósforo: el trazo nítido más su imagen borrosa (un nivel de mip alto) que sangra alrededor de las letras y las
    // curvas, como en un tubo de verdad; líneas de barrido que sólo aparecen de cerca (se apagan antes de hacer moiré)
    // y una franja de refresco que baja despacio
    sm.userData.roomPatchKey = ':crt';
    sm.userData.roomPatch = (sh: THREE.WebGLProgramParametersWithUniforms) => {
      sh.uniforms.uScrT = SCR_T;
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
uniform float uScrT;`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  {
    vec2 su = vEmissiveMapUv;
    vec3 bleed = texture(emissiveMap, su, 3.0).rgb * 0.5 + texture(emissiveMap, su, 5.0).rgb * 0.5;
    totalEmissiveRadiance += emissive * bleed * 0.6;
    float lines = su.y * 410.0, fl = fwidth(lines);
    totalEmissiveRadiance *= 1.0 - 0.18 * (1.0 - smoothstep(0.25, 0.6, fl)) * (0.5 + 0.5 * cos(lines * 6.2832));
    float bar = fract(su.y + uScrT * 0.09 + ${(m * 0.37).toFixed(2)});
    totalEmissiveRadiance *= 1.0 + 0.06 * smoothstep(0.0, 0.06, bar) * (1.0 - smoothstep(0.06, 0.16, bar));
  }`);
    };
    const scr = add(new THREE.PlaneGeometry(0.30, 0.24).applyMatrix4(basis(r, slopeY, slopeZ, onSlope(x, 0, 0.0305))), sm, false, ctlGroup);
    mkCtl(`mfd${m}`, scr, 'key', () => ({ title: `Pantalla multifunción ${m + 1}`, body: 'Las teclas de la izquierda eligen la página; las de la derecha, las acciones que la página rotula a su lado.' }), () => { /* la pantalla en sí no se opera */ }, [scr], false);
    screens.push({ cv, tex });
    for (const side of [-1, 1]) for (let j = 0; j < 5; j++) {
      const id = `mfd${m}:${side < 0 ? 'L' : 'R'}${j}`;
      const k = slopeBox(0.034, 0.024, 0.012, x + side * 0.188, 0.1 - j * 0.05, 0.036, keyMat, ctlGroup);
      keyRest.set(id, k.position.clone());
      mkCtl(id, k, 'key', (sim, sid) => {
        if (side < 0) { const p = PAGES[j]; return { title: `Página ${pageName(p, sci)}`, body: `Muestra la página ${pageName(p, sci)} en la pantalla ${m + 1}.` }; }
        const a = actionsOf(pages[m], sci)[j]; if (!a) return { title: 'Tecla sin función', body: `La página ${pageName(pages[m], sci)} no usa esta tecla.` };
        return { ...a.tip, body: `${a.tip.body}${a.on(stationOps(sim, sid)) ? ' (activo)' : ''}` };
      }, (sim, sid, now) => {
        keyPush.set(id, now);
        if (side < 0) { pages[m] = PAGES[j]; return; }
        const a = actionsOf(pages[m], sci)[j]; if (a) a.run(sim, sid, stationOps(sim, sid));
      });
    }
  });
  // rótulos de cinta bajo cada pantalla y una nota adhesiva en el marco de la derecha
  MFD_X.forEach((x, m) => add(new THREE.PlaneGeometry(0.075, 0.0068).applyMatrix4(basis(r, slopeY, slopeZ, onSlope(x, -0.183, 0.0302))), std({ map: dymoTexture(`PANTALLA ${m + 1}`), roughness: 0.35 }), false));
  {
    const a = 0.12, rr2 = r.clone().applyAxisAngle(slopeZ, a), yy = slopeY.clone().applyAxisAngle(slopeZ, a);
    add(new THREE.PlaneGeometry(0.056, 0.056).applyMatrix4(basis(rr2, yy, slopeZ, onSlope(MFD_X[2] + 0.148, 0.165, 0.0304))), std({ map: stickyTexture(), roughness: 0.7 }), false);
  }
  {
    const a = -0.16, rr2 = r.clone().applyAxisAngle(slopeZ, a), yy = slopeY.clone().applyAxisAngle(slopeZ, a);
    add(new THREE.PlaneGeometry(0.06, 0.072).applyMatrix4(basis(rr2, yy, slopeZ, onSlope(MFD_X[0] - 0.15, 0.158, 0.0306))), std({ map: photoTexture(), roughness: 0.4 }), false);
  }
  // las pantallas iluminan: una luz de área del tamaño de la fila de pantallas, 1 cm delante de los vidrios y mirando
  // hacia el escritorio (verde azulado, el tono medio de las páginas). Baña el teclado, la carpeta y el canto de los
  // marcos como el CRT de una consola de verdad; los vidrios quedan detrás de su plano y no la reflejan.
  {
    const sl = new THREE.RectAreaLight(0x6ee8c0, 0, MFD_X[2] - MFD_X[0] + 0.3, 0.24);
    mfdLight = sl;
    // (inclinada 35° hacia abajo respecto del vidrio: la luz de una pantalla real se abre también hacia el escritorio)
    const zz = slopeZ.clone().applyAxisAngle(r, 0.6).negate();
    sl.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(r.clone(), zz.clone().cross(r), zz));   // emite hacia −z local
    sl.position.copy(onSlope(0, 0, 0.041)); ctlGroup.add(sl);
    // resplandor del vidrio: halo aditivo alrededor de cada pantalla (la luz que se escapa por el borde y tiñe el marco;
    // el centro queda libre para no lavar la imagen)
    const halo = new THREE.MeshBasicMaterial({ map: screenHaloTexture(), color: 0x6cc8a8, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    mfdHalo = halo;
    for (const x of MFD_X) add(new THREE.PlaneGeometry(0.40, 0.34).applyMatrix4(basis(r, slopeY, slopeZ, onSlope(x, 0, 0.0365))), halo, false);
    // vidrio frontal de cada pantalla: una lámina abombada 4 mm (como la cara de un tubo) que sólo refleja. El reflejo
    // es un entorno de la sala hecho a mano en el sombreador (techo claro con las dos luminarias del puesto, paredes en
    // penumbra, fresnel), sin las luces puntuales ni el sol: nunca puede quemar un manchón blanco sobre la imagen.
    // Las huellas y el polvo del vidrio (mapa de rugosidad de las ventanas) cortan el reflejo en manchas.
    const gm = new THREE.ShaderMaterial({
      uniforms: { uRoomInv: aoU, uSmudge: { value: paneSet().roughnessMap }, uK: { value: 1 }, uUp: { value: V3(0, 0, 1) }, uL0: { value: V3() }, uL1: { value: V3() }, uLK: { value: V3() } },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */`uniform mat4 uRoomInv; varying vec3 vP; varying vec3 vN; varying vec3 vE; varying vec2 vUv;
        void main() {
          vUv = uv; mat4 toRoom = uRoomInv * modelMatrix;
          vP = (toRoom * vec4(position, 1.0)).xyz; vN = normalize(mat3(toRoom) * normal); vE = (uRoomInv * vec4(cameraPosition, 1.0)).xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */`uniform sampler2D uSmudge; uniform float uK; uniform vec3 uUp, uL0, uL1, uLK; varying vec3 vP; varying vec3 vN; varying vec3 vE; varying vec2 vUv;
        float lum(vec3 p, vec3 R, vec3 L) { vec3 d = normalize(L - p); float c = dot(R, d); return smoothstep(0.985, 0.996, c) * 0.9 + smoothstep(0.9, 0.99, c) * 0.08; }
        void main() {
          vec3 V = normalize(vP - vE), N = normalize(vN); if (dot(N, V) > 0.0) N = -N;
          vec3 R = reflect(V, N);
          float up = dot(R, uUp), cosT = clamp(dot(-V, N), 0.0, 1.0), F = 0.04 + 0.96 * pow(1.0 - cosT, 5.0);
          vec3 env = mix(vec3(0.07, 0.075, 0.08), vec3(0.46, 0.47, 0.49), smoothstep(-0.55, 0.95, up));
          env += vec3(1.0, 0.98, 0.94) * (lum(vP, R, uL0) + lum(vP, R, uL1)) * 1.6 + vec3(1.0, 0.85, 0.65) * lum(vP, R, uLK) * 0.8;
          float sm = texture2D(uSmudge, vUv * 1.3).r;
          float k = (F + 0.045) * (0.7 + 1.8 * sm) * uK;
          gl_FragColor = vec4(min(env * k, vec3(0.35)), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    glassMat = gm;
    for (const x of MFD_X) {
      const g = new THREE.PlaneGeometry(0.30, 0.24, 12, 10), p = g.attributes.position;
      for (let i = 0; i < p.count; i++) { const gx = p.getX(i) / 0.15, gy = p.getY(i) / 0.12; p.setZ(i, 0.0042 * (1 - gx * gx * 0.85) * (1 - gy * gy * 0.85)); }
      g.computeVertexNormals();
      add(g.applyMatrix4(basis(r, slopeY, slopeZ, onSlope(x, 0, 0.0312))), gm, false);
    }
  }
  // ── anunciadores (izquierda) con prueba de lámparas ──
  // (lienzos al doble de resolución: los rótulos se leen nítidos de cerca)
  const anCv = canvas(512, 768), anTex = new THREE.CanvasTexture(anCv.c); anTex.colorSpace = THREE.SRGBColorSpace; anTex.anisotropy = 16;
  const anX = -width / 2 + 0.145;
  add(bezelGeo(0.25, 0.42, 0.02).applyMatrix4(basis(r, slopeY, slopeZ, onSlope(anX, 0, 0.01))), M.bezel, false);
  add(new THREE.PlaneGeometry(0.2, 0.3).applyMatrix4(basis(r, slopeY, slopeZ, onSlope(anX, 0.04, 0.0205))), std({ color: 0x050505, emissive: 0xffffff, emissiveMap: anTex, emissiveIntensity: 1.0, roughness: 0.3 }), false, ctlGroup);
  { const k = slopeBox(0.05, 0.03, 0.016, anX, -0.155, 0.026, keyMat, ctlGroup); keyRest.set('prueba', k.position.clone());
    mkCtl('prueba', k, 'key', () => ({ title: 'Prueba de lámparas', body: 'Enciende todos los anunciadores 2 s para verificar que ninguna lámpara esté quemada.' }), (_s, _id, now) => { keyPush.set('prueba', now); }); }
  // ── interruptores (derecha): luces, focos y trasvases con tapa de protección ──
  const swX = width / 2 - 0.145;
  add(bezelGeo(0.25, 0.42, 0.02).applyMatrix4(basis(r, slopeY, slopeZ, onSlope(swX, 0, 0.01))), M.bezel, false);
  const plCv = canvas(512, 864), plTex = new THREE.CanvasTexture(plCv.c); plTex.colorSpace = THREE.SRGBColorSpace; plTex.anisotropy = 16;
  { const x = plCv.x; x.setTransform(2, 0, 0, 2, 0, 0); x.fillStyle = '#26292e'; x.fillRect(0, 0, 256, 432); x.fillStyle = '#e8e4d8'; x.textAlign = 'center';
    x.font = '700 15px Arial'; x.fillText('LUCES DE LA SALA', 128, 26);
    x.font = '600 12px Arial'; x.fillText('NOCHE', 58, 112); x.fillText('TENUE', 128, 52); x.fillText('DÍA', 198, 112);
    x.font = '700 15px Arial'; x.fillText('FOCOS DEL PUERTO', 128, 152); x.font = '600 12px Arial'; x.fillText('ENC', 196, 186); x.fillText('APAG', 196, 222);
    x.font = '700 14px Arial'; x.fillText('TRASVASE LH₂', 128, 256); x.fillText('TRASVASE N₂H₄', 128, 346);
    x.strokeStyle = '#d9b02b'; x.lineWidth = 3; for (const y0 of [236, 326]) x.strokeRect(26, y0, 204, 92);
    for (let i = 0; i < 8; i++) { x.fillStyle = i % 2 ? '#d9b02b' : '#1b1b1b'; x.fillRect(26 + i * 25.5, 236, 25.5, 6); x.fillRect(26 + i * 25.5, 326, 25.5, 6); }
    // placa serigrafiada y gastada: tornillos en las esquinas, rayones y el brillo de los dedos alrededor de las palancas
    for (const [sx, sy] of [[10, 10], [246, 10], [10, 422], [246, 422]]) { x.fillStyle = '#7d8187'; x.beginPath(); x.arc(sx, sy, 4, 0, Math.PI * 2); x.fill(); x.strokeStyle = '#33363a'; x.lineWidth = 1; x.beginPath(); x.moveTo(sx - 3, sy); x.lineTo(sx + 3, sy); x.stroke(); }
    const Rw = rng(4242);
    for (let i = 0; i < 70; i++) { x.strokeStyle = `rgba(255,255,255,${0.03 + Rw() * 0.06})`; x.lineWidth = 0.6; const px = Rw() * 256, py = Rw() * 432, a = Rw() * Math.PI, l = 4 + Rw() * 22; x.beginPath(); x.moveTo(px, py); x.lineTo(px + Math.cos(a) * l, py + Math.sin(a) * l); x.stroke(); }
    for (const py of [96, 204, 290, 380]) { const g = x.createRadialGradient(128, py, 0, 128, py, 40); g.addColorStop(0, 'rgba(255,255,255,0.06)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(88, py - 40, 80, 80); } }
  add(new THREE.PlaneGeometry(0.22, 0.38).applyMatrix4(basis(r, slopeY, slopeZ, onSlope(swX, 0, 0.0205))), std({ map: plTex, roughness: 0.6, metalness: 0.1 }), false);
  /** Posición en la placa (px de 256 × 432 → m de 0,22 × 0,38). */
  const plate = (px: number, py: number, z: number) => onSlope(swX + (px / 256 - 0.5) * 0.22, (0.5 - py / 432) * 0.38, z);
  const pivots = new Map<string, { g: THREE.Group; target: number }>();
  const lever = (id: string, px: number, py: number, rotary: boolean) => {
    const g = new THREE.Group(); g.position.copy(plate(px, py, 0.022)); g.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(r, slopeY, slopeZ)); ctlGroup.add(g);
    add(new THREE.CylinderGeometry(rotary ? 0.024 : 0.011, rotary ? 0.024 : 0.011, 0.006, 20).rotateX(Math.PI / 2).translate(0, 0, 0.003), M.trim, false, g);
    const pv = new THREE.Group(); g.add(pv);
    let mesh: THREE.Mesh;
    if (rotary) {
      mesh = add(new THREE.CylinderGeometry(0.017, 0.019, 0.02, 24).rotateX(Math.PI / 2).translate(0, 0, 0.016), keyMat, false, pv);
      add(new THREE.BoxGeometry(0.005, 0.02, 0.004).translate(0, 0.006, 0.027), M.trim, false, pv);
    } else {
      mesh = add(new THREE.CylinderGeometry(0.0045, 0.0035, 0.03, 10).translate(0, 0.015, 0).rotateX(Math.PI / 2).translate(0, 0, 0.004), M.hatch, false, pv);
      add(new THREE.SphereGeometry(0.006, 10, 8).translate(0, 0, 0.034), M.hatch, false, pv);
    }
    // objetivo invisible más grande que la palanca para el puntero
    const hit = new THREE.Mesh(new THREE.BoxGeometry(rotary ? 0.05 : 0.034, rotary ? 0.05 : 0.04, 0.045).translate(0, 0, 0.02), new THREE.MeshBasicMaterial({ visible: false })); g.add(hit);
    pivots.set(id, { g: pv, target: 0 });
    return { mesh, hits: [mesh, hit] };
  };
  { const l = lever('luces', 128, 96, true);
    mkCtl('luces', l.mesh, 'switch', (sim, sid) => ({ title: 'Luces de la sala', body: `Perilla de tres posiciones: noche (rojas, para ver afuera sin reflejos), tenue y día. Ahora: ${['noche', 'tenue', 'día'][stationOps(sim, sid).lights]}.` }),
      (sim, sid) => { const o = stationOps(sim, sid); setStationOp(sim, sid, 'lights', ((o.lights + 1) % 3) as 0 | 1 | 2); }, l.hits); }
  { const l = lever('focos', 128, 204, false);
    mkCtl('focos', l.mesh, 'switch', (sim, sid) => ({ title: 'Focos del puerto', body: `Iluminan el puerto y la nave acoplada desde afuera. Ahora: ${stationOps(sim, sid).floods ? 'encendidos' : 'apagados'}.` }),
      (sim, sid) => { const o = stationOps(sim, sid); setStationOp(sim, sid, 'floods', !o.floods); sim.say('info', `Focos del puerto ${o.floods ? 'apagados' : 'encendidos'}.`); }, l.hits); }
  const guards = new Map<string, { g: THREE.Group; open: number }>();
  // tapa de policarbonato rojo: casi opaca (se adivina la palanca), brillo de plástico moldeado; una caja abierta hacia la
  // placa, de paredes de 2 mm, con su bisagra arriba
  const guardMat = track(new THREE.MeshStandardMaterial({ color: 0x6a0d0a, roughness: 0.2, metalness: 0, transparent: true, opacity: 0.7, side: THREE.DoubleSide, depthWrite: true }));
  for (const [id, py, what] of [['feedLH2', 290, 'lh2'], ['feedN2H4', 380, 'n2h4']] as [string, number, 'lh2' | 'n2h4'][]) {
    const l = lever(id, 128, py, false);
    mkCtl(id, l.mesh, 'switch', (sim, sid) => {
      const o = stationOps(sim, sid), on = what === 'lh2' ? o.feedLH2 : o.feedN2H4;
      return { title: what === 'lh2' ? 'Trasvase de LH₂' : 'Trasvase de hidracina', body: `Interruptor con tapa: abre la línea de ${what === 'lh2' ? 'hidrógeno líquido' : 'hidracina'} del depósito de la estación a la nave acoplada. ${on ? 'Trasvasando.' : 'Cerrada.'}` };
    }, (sim, sid) => toggleFeed(sim, sid, stationOps(sim, sid), what), l.hits);
    // tapa de protección (roja translúcida) con bisagra arriba: se levanta con el puntero encima o con la línea abierta
    const gg = new THREE.Group(); gg.position.copy(plate(128, py - 20, 0.022)); gg.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(r, slopeY, slopeZ)); ctlGroup.add(gg);
    // la tapa gira en un grupo hijo (bisagra): rotation.x del grupo orientado lo sacaba del plano de la placa
    const hg = new THREE.Group(); gg.add(hg);
    const GW = 0.048, GH = 0.046, GD = 0.038, T = 0.002;
    for (const [w, h, d, x0, y0, z0] of [[GW, GH, T, 0, -GH / 2, GD - T / 2], [T, GH, GD, -GW / 2 + T / 2, -GH / 2, GD / 2], [T, GH, GD, GW / 2 - T / 2, -GH / 2, GD / 2], [GW, T, GD, 0, -GH + T / 2, GD / 2], [GW, T, GD, 0, -T / 2, GD / 2]] as number[][])
      add(roundedBoxGeometry(w, h, d, 1, 0.0009).translate(x0, y0, z0), guardMat, false, hg);
    // bisagra: un caño gris a lo ancho en el borde superior, sobre la placa
    add(new THREE.CylinderGeometry(0.0035, 0.0035, GW + 0.012, 10).rotateZ(Math.PI / 2).translate(0, 0, 0.0035), M.trim, false, gg);
    guards.set(id, { g: hg, open: 0 });
  }
  // ── teclado y bola de seguimiento sobre el escritorio ──
  {
    const top = P(0.31, 0.935, -0.12), tY = inward.clone().multiplyScalar(-0.24).addScaledVector(u, 0.025).normalize(), tZ = r.clone().cross(tY).normalize();
    add(roundedBoxGeometry(0.44, 0.15, 0.018, 2, 0.005).applyMatrix4(basis(r, tY, tZ, top.clone().addScaledVector(tZ, 0.009))), M.bezel, false);
    // teclas de perfil esculpido: troncos de pirámide (la cara de arriba más chica que la base), cada fila a su altura y
    // con su inclinación (las de atrás más altas y volcadas hacia el operador). Fila de funciones ámbar, escape rojo y
    // las de cursor más claras, como en las consolas industriales; las leyendas van en una capa aparte.
    const kg = new THREE.CylinderGeometry(0.019 / Math.SQRT2, 0.0245 / Math.SQRT2, 0.0095, 4, 1).rotateY(Math.PI / 4).rotateX(Math.PI / 2).toNonIndexed();
    kg.computeVertexNormals();
    const im = new THREE.InstancedMesh(kg, std({ color: 0xffffff, roughness: 0.5 }), 15 * 5 + 1);
    const rowH = [0.0045, 0.003, 0.0015, 0.0005, 0.001], rowA = [0.16, 0.1, 0.04, -0.02, -0.06];
    const kmat = (i: number, j: number, sx = 1) => basis(r, tY, tZ, top.clone().addScaledVector(r, -0.196 + i * 0.028).addScaledVector(tY, 0.056 - j * 0.028).addScaledVector(tZ, 0.0225 + rowH[j]))
      .multiply(new THREE.Matrix4().makeRotationX(rowA[j])).multiply(new THREE.Matrix4().makeScale(sx, 1, 1));
    const kc = new THREE.Color(), keyCol = (i: number, j: number) => j === 0 && i === 0 ? 0x7a2420 : j === 0 && i >= 2 && i <= 13 ? 0x8a6a2e : i >= 12 && j >= 2 ? 0x5a5f66 : 0x2b2e33;
    const legends: THREE.BufferGeometry[] = [], lg = legendAtlas();
    let n = 0;
    for (let j = 0; j < 5; j++) for (let i = 0; i < 15; i++) {
      if (j === 4 && i >= 4 && i <= 10) continue;
      const m4 = kmat(i, j); im.setColorAt(n, kc.setHex(keyCol(i, j))); im.setMatrixAt(n++, m4);
      const cell = lg.cell(i, j);
      if (cell < 0) continue;
      const pg = new THREE.PlaneGeometry(0.0175, 0.0175).translate(0, 0, 0.00478).applyMatrix4(m4), uv = pg.attributes.uv;
      const cu = (cell % 16) / 16, cvv = 1 - (Math.floor(cell / 16) + 1) / 8;
      for (let q = 0; q < uv.count; q++) uv.setXY(q, cu + uv.getX(q) / 16, cvv + uv.getY(q) / 8);
      legends.push(pg);
    }
    im.setColorAt(n, kc.setHex(0x2b2e33));
    im.setMatrixAt(n++, kmat(7, 4, 7.6));
    im.count = n; ctlGroup.add(im);
    const lm = std({ map: lg.tex, transparent: true, depthWrite: false, roughness: 0.5, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const merged = mergeGeometries(legends, false);
    if (merged) add(merged, lm, false, ctlGroup);
    const tb = P(0.31, 0.95, 0.3);
    add(new THREE.CylinderGeometry(0.035, 0.04, 0.02, 24).applyMatrix4(basis(r, tZ, tY.clone().negate(), tb)), M.bezel, false);
    add(new THREE.SphereGeometry(0.022, 20, 14).translate(tb.x + tZ.x * 0.012, tb.y + tZ.y * 0.012, tb.z + tZ.z * 0.012), std({ color: 0x8a96a6, roughness: 0.15, metalness: 0.1 }), false);
  }

  // ── anunciadores ──
  const lamps = (sim: Simulation, id: string, o: StationOps, test: boolean) => {
    const s = sim.ship, t = sim.t;
    const L: [string, string, boolean, string][] = [
      ['PUERTO', 'OCUPADO', s.docked === id, '#3ddc84'], ['TRASVASE', 'LH₂', o.feedLH2, '#4fd1e8'], ['TRASVASE', 'N₂H₄', o.feedN2H4, '#4fd1e8'],
      ['PROPULSIÓN', sci ? 'HALL' : 'ANILLO', sci ? thrustLevel(o, t) > 0.3 : true, '#4fd1e8'], ['ENLACE', o.hga ? 'BANDA Ka' : 'BAJA GAN.', true, o.hga ? '#3ddc84' : '#ffb020'],
      ['RADAR', 'PASADA', o.sarT > t, '#4fd1e8'], ['DEPÓSITO', 'LH₂ BAJO', o.lh2 < 0.15 * (DEPOT[id]?.lh2 ?? 1), '#ffb020'], ['FOCOS', 'PUERTO', o.floods, '#3ddc84'],
    ];
    return L.map(([a, b, on, col]) => ({ a, b, on: test || on, col }));
  };
  let annKey = '';
  const drawAnn = (ls: ReturnType<typeof lamps>) => {
    const x = anCv.x; x.setTransform(2, 0, 0, 2, 0, 0); x.fillStyle = '#0a0b0c'; x.fillRect(0, 0, 256, 384);
    ls.forEach((l, i) => {
      const cx = (i % 2) * 128 + 6, cy = Math.floor(i / 2) * 96 + 6;
      x.fillStyle = l.on ? l.col : '#15171a'; x.fillRect(cx, cy, 116, 84);
      // lámpara encendida: el centro más caliente que los bordes del vidrio esmerilado; apagada, el vidrio apenas se ve
      const g = x.createRadialGradient(cx + 58, cy + 42, 6, cx + 58, cy + 42, 70);
      g.addColorStop(0, l.on ? 'rgba(255,255,255,0.32)' : 'rgba(255,255,255,0.05)'); g.addColorStop(1, l.on ? 'rgba(0,0,0,0.28)' : 'rgba(0,0,0,0)');
      x.fillStyle = g; x.fillRect(cx, cy, 116, 84);
      x.strokeStyle = 'rgba(0,0,0,0.6)'; x.lineWidth = 2; x.strokeRect(cx + 1, cy + 1, 114, 82);
      x.fillStyle = l.on ? '#0b0c0d' : '#3d4148'; x.textAlign = 'center'; x.font = '700 16px Arial'; x.fillText(l.a, cx + 58, cy + 36); x.font = '700 14px Arial'; x.fillText(l.b, cx + 58, cy + 60); x.textAlign = 'left';
    });
    anTex.needsUpdate = true;
  };
  return {
    pageOf: cid => pages[+cid[3]],
    glass: glassMat,
    setLightK(k) {
      if (mfdLight) mfdLight.intensity = 9 * k;
      if (mfdHalo) mfdHalo.color.setHex(0x6cc8a8).multiplyScalar(Math.max(0.05, k));
    },
    animate(o, now, dt, hovered) {
      for (const [id, t0] of keyPush) { const c = ctls.get(id)!, rest = keyRest.get(id)!, k = now - t0 < 0.12 ? 1 : 0; c.mesh.position.copy(rest).addScaledVector(slopeZ, -0.004 * k); if (!k) keyPush.delete(id); }
      const tgt: Record<string, number> = { luces: [-0.8, 0, 0.8][o.lights], focos: o.floods ? 0.45 : -0.45, feedLH2: o.feedLH2 ? 0.45 : -0.45, feedN2H4: o.feedN2H4 ? 0.45 : -0.45 };
      for (const [id, p] of pivots) {
        p.target = tgt[id] ?? 0;
        if (id === 'luces') p.g.rotation.z += (-p.target - p.g.rotation.z) * Math.min(1, dt * 14);
        else p.g.rotation.x += (-p.target - p.g.rotation.x) * Math.min(1, dt * 18);
      }
      for (const [id, gd] of guards) { const want = hovered === id || (id === 'feedLH2' ? o.feedLH2 : o.feedN2H4) ? 1 : 0; gd.open += (want - gd.open) * Math.min(1, dt * 8); gd.g.rotation.x = -1.9 * gd.open; }
    },
    draw(sim, id, o, reported, lampTest) {
      screens.forEach((sc, m) => { drawMfd(sc.cv.x, sim, id, o, pages[m], sci, reported); sc.tex.needsUpdate = true; });
      const ls = lamps(sim, id, o, lampTest), k = ls.map(l => +l.on).join('');
      if (k !== annKey) { annKey = k; drawAnn(ls); }
    },
  };
}

// ── páginas de las pantallas multifunción (640 × 512) ───────────────────────────
const C = { w: '#e6edf2', g: '#3ddc84', c: '#4fd1e8', a: '#ffb020', m: '#e070ff', d: '#6a7682', bg: '#030507' };
const fmtN = (v: number, d = 0) => v.toLocaleString('es-AR', { maximumFractionDigits: d, minimumFractionDigits: d });

/** Capa fija de las pantallas: líneas de barrido muy tenues, viñeta (el brillo cae hacia los bordes del panel) y la
 *  retícula de fondo. Se dibuja una vez y se compone encima de cada página. */
let mfdOverlay: HTMLCanvasElement | null = null;
function mfdGlass() {
  if (mfdOverlay) return mfdOverlay;
  const { c, x } = canvas(1024, 820);
  x.fillStyle = 'rgba(0,0,0,0.14)'; for (let y = 0; y < 820; y += 3) x.fillRect(0, y, 1024, 1);
  const v = x.createRadialGradient(512, 410, 190, 512, 410, 690); v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,0.55)');
  x.fillStyle = v; x.fillRect(0, 0, 1024, 820);
  mfdOverlay = c; return c;
}

function drawMfd(x: CanvasRenderingContext2D, sim: Simulation, id: string, o: StationOps, page: Page, sci: boolean, reported: boolean) {
  // el lienzo es de 1024 × 820 (texto nítido de cerca); se dibuja en las coordenadas de 640 × 512 de siempre
  x.setTransform(1.6, 0, 0, 1.6, 0, 0);
  const W = 640, H = 512, ky = [42, 149, 256, 363, 469];
  // fondo: no es negro puro, el panel encendido tiene un resplandor verdoso que se apaga hacia los bordes
  const bgG = x.createRadialGradient(W / 2, H / 2, 40, W / 2, H / 2, 420); bgG.addColorStop(0, '#08130f'); bgG.addColorStop(1, C.bg);
  x.fillStyle = bgG; x.fillRect(0, 0, W, H);
  x.strokeStyle = 'rgba(61,220,132,0.05)'; x.lineWidth = 1;
  for (let gx = 112; gx <= 528; gx += 32) { x.beginPath(); x.moveTo(gx + 0.5, 6); x.lineTo(gx + 0.5, H - 6); x.stroke(); }
  for (let gy = 6; gy <= H - 6; gy += 32) { x.beginPath(); x.moveTo(108, gy + 0.5); x.lineTo(532, gy + 0.5); x.stroke(); }
  // rótulos de las teclas: páginas a la izquierda, acciones a la derecha, a la altura de cada tecla
  x.font = '700 19px Consolas, monospace'; x.textBaseline = 'middle';
  PAGES.forEach((p, j) => {
    const sel = p === page;
    if (sel) { x.fillStyle = C.w; x.fillRect(4, ky[j] - 15, 96, 30); }
    x.fillStyle = sel ? C.bg : C.w; x.textAlign = 'left'; x.fillText(pageName(p, sci), 10, ky[j]);
  });
  actionsOf(page, sci).forEach((a, j) => {
    const on = a.on(o);
    x.strokeStyle = on ? C.g : C.d; x.lineWidth = 2; x.strokeRect(W - 104, ky[j] - 15, 100, 30);
    if (on) { x.fillStyle = 'rgba(61,220,132,0.18)'; x.fillRect(W - 104, ky[j] - 15, 100, 30); }
    x.fillStyle = on ? C.g : C.c; x.textAlign = 'right'; x.fillText(a.label, W - 10, ky[j]);
  });
  x.textAlign = 'left'; x.textBaseline = 'alphabetic';
  const X0 = 112, X1 = 528;
  x.strokeStyle = '#1b2733'; x.lineWidth = 1; x.strokeRect(X0 - 4, 6, X1 - X0 + 8, H - 12);
  const st = STATIONS[id], sys = sim.u.sys(st.systemId), t = sim.t;
  const title = (s: string) => { x.fillStyle = C.w; x.font = '700 22px Consolas, monospace'; x.textAlign = 'center'; x.fillText(s, (X0 + X1) / 2, 34); x.textAlign = 'left'; x.fillStyle = '#1b2733'; x.fillRect(X0, 44, X1 - X0, 2); };
  const row = (i: number, k: string, v: string, col = C.g, y0 = 78) => { x.font = '18px Consolas, monospace'; x.fillStyle = C.d; x.fillText(k, X0 + 6, y0 + i * 27); x.fillStyle = col; x.textAlign = 'right'; x.fillText(v, X1 - 6, y0 + i * 27); x.textAlign = 'left'; };
  const bar = (yy: number, label: string, f: number, txt: string, col = C.g) => {
    x.font = '16px Consolas, monospace'; x.fillStyle = C.d; x.fillText(label, X0 + 6, yy - 6);
    x.fillStyle = C.w; x.textAlign = 'right'; x.fillText(txt, X1 - 6, yy - 6); x.textAlign = 'left';
    x.strokeStyle = C.d; x.strokeRect(X0 + 6, yy, X1 - X0 - 12, 16); x.fillStyle = col; x.fillRect(X0 + 8, yy + 2, Math.max(0, Math.min(1, f)) * (X1 - X0 - 16), 12);
  };
  const S = sys.stateOf(id, t), Pst = sys.stateOf(st.parent, t), par = sys.byId.get(st.parent)!;
  const rel = { r: sub(S.r, Pst.r), v: sub(S.v, Pst.v) }, mu = 6.674e-11 * par.mass, sum = orbitSummary(rel, mu);
  const tk = thrustLevel(o, t);
  if (page === 'orb') {
    title(`ÓRBITA · ${st.short.toUpperCase()}`);
    // esquema en el plano de la órbita: el cuerpo en el foco, el periastro y la estación
    const rr = len(rel.r), vv = len(rel.v), ev = sub(scale(rel.r, vv * vv - mu / rr), scale(rel.v, dot(rel.r, rel.v)));
    const e = Math.max(1e-6, sum.e), h = cross(rel.r, rel.v), ex = scale(ev, 1 / Math.max(1e-30, len(ev))), ey = cross(scale(h, 1 / len(h)), ex);
    const a = sum.a, b = a * Math.sqrt(1 - Math.min(0.99, e * e)), cx = (X0 + X1) / 2, cy = 172, k = 112 / Math.max(a * (1 + e), par.radius * 1.2);
    x.strokeStyle = '#173024'; x.lineWidth = 1; x.beginPath(); x.moveTo(X0, cy); x.lineTo(X1, cy); x.stroke();
    x.fillStyle = '#2a343e'; x.beginPath(); x.arc(cx, cy, par.radius * k, 0, Math.PI * 2); x.fill();
    x.strokeStyle = C.g; x.lineWidth = 2; x.beginPath(); x.ellipse(cx - a * e * k, cy, a * k, b * k, 0, 0, Math.PI * 2); x.stroke();
    x.fillStyle = C.c; x.beginPath(); x.arc(cx + a * (1 - e) * k, cy, 3.5, 0, Math.PI * 2); x.fill(); x.font = '14px Consolas, monospace'; x.fillText('Pe', cx + a * (1 - e) * k + 6, cy - 6);
    x.fillStyle = C.m; x.beginPath(); x.arc(cx + dot(rel.r, ex) * k, cy - dot(rel.r, ey) * k, 6, 0, Math.PI * 2); x.fill();
    const inc = Math.acos(Math.max(-1, Math.min(1, h.z / len(h)))) * 57.2958;
    row(0, 'altura', `${fmtN((rr - par.radius) / 1e3, 0)} km`, C.g, 318); row(1, 'velocidad', `${fmtN(vv, 0)} m/s`, C.g, 318); row(2, 'período', fmtDuration(sum.T), C.g, 318);
    row(3, 'excentricidad', fmtN(sum.e, 4), C.g, 318); row(4, 'inclinación', `${fmtN(inc, 1)}°`, C.g, 318); row(5, 'cuerpo central', par.name, C.w, 318);
    row(6, 'hora de misión', fmtDuration(t), C.c, 318);
  } else if (page === 'prop' && sci) {
    title('PROPULSIÓN ELÉCTRICA');
    const p = 0.9 + 1.1 * tk;
    bar(84, 'REACTOR · POTENCIA ELÉCTRICA', p / 2.2, `${fmtN(p, 2)} MWe`, tk > 0.3 ? C.c : C.g);
    bar(134, 'RADIADORES · LADO CALIENTE', (220 + 150 * tk) / 500, `${fmtN(720 + 150 * tk, 0)} K`, tk > 0.6 ? C.a : C.g);
    bar(184, 'XENÓN', 0.82, '41 t · 82 %');
    for (let i = 0; i < 6; i++) {
      const cx = X0 + 50 + i * 64, cy = 252; x.strokeStyle = C.w; x.lineWidth = 2; x.beginPath(); x.arc(cx, cy, 20, 0, Math.PI * 2); x.stroke();
      if (tk > 0.05) { x.fillStyle = `rgba(79,209,232,${0.25 + 0.7 * tk})`; x.beginPath(); x.arc(cx, cy, 15, 0, Math.PI * 2); x.fill(); }
      x.fillStyle = C.d; x.font = '13px Consolas, monospace'; x.textAlign = 'center'; x.fillText(`H${i + 1}`, cx, cy + 38); x.textAlign = 'left';
    }
    row(0, 'modo', o.thr === 'auto' ? 'AUTOMÁTICO' : o.thr === 'on' ? 'MANUAL · ENCENDIDO' : 'MANUAL · APAGADO', o.thr === 'auto' ? C.g : C.a, 328);
    row(1, 'empuje', `${fmtN(120 * tk, 0)} N`, tk > 0.05 ? C.c : C.g, 328);
    if (o.thr === 'auto') {
      let dtn = 0; const burning = tk > 0.3;
      for (let i = 1; i < 600; i++) { if ((thrustLevel(o, t + i * 10) > 0.3) !== burning) { dtn = i * 10; break; } }
      row(2, burning ? 'fin del arco en' : 'próximo arco en', fmtDuration(dtn), C.w, 328);
    }
    row(3, 'reubicación a LEO', 'Δv 7,6 km/s · 15 meses', C.w, 328);
    row(4, 'consumo de xenón', `${fmtN(tk * 4.6, 1)} mg/s`, C.g, 328);
  } else if (page === 'prop') {
    title('ANILLO · POTENCIA');
    bar(84, 'ANILLO · GIRO', 0.8, '2,4 rpm · 0,28 g'); bar(134, 'ALAS SOLARES', 0.78, '310 kW'); bar(184, 'RESERVA DE AGUA', 0.94, '94 %');
    row(0, 'cojinete', 'NOMINAL', C.g, 250); row(1, 'tripulación', '46', C.w, 250); row(2, 'radiación (día)', '0,32 mSv', C.g, 250); row(3, 'temperatura', '21,4 °C', C.g, 250);
  } else if (page === 'nave') {
    title('NAVE ACOPLADA');
    const s = sim.ship, ours = s.docked === id, dep = DEPOT[id] ?? DEPOT.umbral;
    row(0, 'Golondrina', ours ? 'PUERTO CENITAL' : s.systemId === st.systemId ? `a ${fmtN(len(sub(s.r, S.r)) / 1e3, 1)} km` : 'FUERA DEL SISTEMA', ours ? C.g : C.a);
    bar(124, `LH₂${o.feedLH2 ? '  ◄ TRASVASE' : ''}`, s.lh2 / SHIP.lh2Max, `${fmtN(s.lh2 / 1e3, 2)} / ${SHIP.lh2Max / 1e3} t`, o.feedLH2 ? C.c : C.g);
    bar(176, `N₂H₄${o.feedN2H4 ? '  ◄ TRASVASE' : ''}`, s.n2h4 / SHIP.hydrazineMax, `${fmtN(s.n2h4, 0)} / ${SHIP.hydrazineMax} kg`, o.feedN2H4 ? C.c : C.g);
    row(0, 'depósito LH₂', `${fmtN(o.lh2 / 1e3, 1)} de ${dep.lh2 / 1e3} t`, o.lh2 < 0.15 * dep.lh2 ? C.a : C.w, 230);
    row(1, 'depósito N₂H₄', `${fmtN(o.n2h4, 0)} kg`, C.w, 230);
    row(2, 'llenado de LH₂ en', o.feedLH2 ? fmtDuration((SHIP.lh2Max - s.lh2) / FEED.lh2) : '—', C.c, 230);
    row(3, 'umbilical', ours ? '500 kW · 300 kW frío' : 'DESCONECTADO', ours ? C.g : C.d, 230);
    row(4, 'acumulador', `${fmtN(s.accumulator / 1e9, 2)} GJ`, C.g, 230);
    row(5, 'reactor', `${fmtN(s.reactorSet * 100, 0)} %`, C.g, 230);
  } else if (page === 'cien' && sci) {
    title('CIENCIA');
    const left = o.sarT - t;
    bar(84, 'RADAR SAR · PASADA', left > 0 ? 1 - left / SAR_PASS : 0, left > 0 ? `${fmtDuration(left)} restante` : 'EN ESPERA', left > 0 ? C.c : C.d);
    x.font = '16px Consolas, monospace'; x.fillStyle = C.d; x.fillText('MAGNETÓMETRO (nT)', X0 + 6, 140);
    x.strokeStyle = '#1b2733'; x.strokeRect(X0 + 6, 148, X1 - X0 - 12, 90);
    x.strokeStyle = C.g; x.lineWidth = 1.5; x.beginPath();
    for (let i = 0; i <= 200; i++) { const tt = t - (200 - i) * 6, v = 3.1 + Math.sin(tt / 900) * 0.6 + Math.sin(tt / 97) * 0.15 + Math.sin(tt / 13.7) * 0.05, px = X0 + 6 + (i / 200) * (X1 - X0 - 12), py = 238 - ((v - 2.2) / 1.8) * 90; if (i) x.lineTo(px, py); else x.moveTo(px, py); }
    x.stroke();
    row(0, 'telescopio', 'CAMPO PROFUNDO · 4 h', C.w, 282); row(1, 'espectrómetro γ', `${fmtN(410 + Math.sin(t / 77) * 25, 0)} cps`, C.g, 282);
    row(2, 'muestras lunares', '214 en cuarentena', C.w, 282); row(3, 'guantera', 'NIVEL 2 · ESTANCA', C.g, 282);
    row(4, 'datos a bajar', `${fmtN(18.4 + ((t / 600) % 30), 1)} GB`, C.c, 282);
  } else if (page === 'cien') {
    title('TRÁFICO');
    row(0, 'GJ 784', 'EXPEDICIÓN EN CURSO', C.c); row(1, 'Petrel', 'SIN SEÑAL · 3,2 a', C.a); row(2, 'Ceniza', 'DESCENSOS: 2/semana', C.w); row(3, 'Albatros', 'PUERTO +Y · DESCARGA', C.g);
  } else {
    title('ENLACE');
    const earth = id === 'selene' && sys.byId.has('sol-d') ? len(sub(sys.posOf('sol-d', t), S.r)) : 0;
    const cx = X0 + 92, cy = 166; x.strokeStyle = C.d; x.lineWidth = 1;
    for (const rr of [30, 60, 90]) { x.beginPath(); x.arc(cx, cy, rr, 0, Math.PI * 2); x.stroke(); }
    x.beginPath(); x.moveTo(cx - 90, cy); x.lineTo(cx + 90, cy); x.moveTo(cx, cy - 90); x.lineTo(cx, cy + 90); x.stroke();
    if (o.hga) { const a = (t / 3e4) % (Math.PI * 2); x.fillStyle = C.c; x.beginPath(); x.arc(cx + Math.cos(a) * 52, cy + Math.sin(a) * 52, 7, 0, Math.PI * 2); x.fill(); }
    else { x.fillStyle = C.a; x.font = '700 16px Consolas, monospace'; x.textAlign = 'center'; x.fillText('PLEGADA', cx, cy + 6); x.textAlign = 'left'; }
    x.font = '16px Consolas, monospace'; x.fillStyle = C.d; x.fillText('ANTENA ALTA GANANCIA', X0 + 200, 92);
    x.fillStyle = o.hga ? C.g : C.a; x.font = '700 18px Consolas, monospace'; x.fillText(o.hga ? 'SIGUIENDO' : 'PLEGADA', X0 + 200, 118);
    bar(300, 'MARGEN DEL ENLACE', o.hga ? 0.72 : 0.18, o.hga ? '+7,2 dB' : '+1,8 dB', o.hga ? C.g : C.a);
    row(0, 'banda', o.hga ? 'Ka · 26 GHz' : 'S · 2,2 GHz', C.w, 350);
    row(1, 'tasa de datos', o.hga ? '620 Mbit/s' : '64 kbit/s', o.hga ? C.g : C.a, 350);
    row(2, 'destino', earth ? 'Tierra · control' : 'red de balizas', C.w, 350);
    if (earth) row(3, 'retardo de la luz', `${fmtN(earth / 299792458, 3)} s`, C.c, 350);
    if (reported) { x.fillStyle = C.g; x.font = '700 18px Consolas, monospace'; x.textAlign = 'center'; x.fillText('INFORME ENVIADO', (X0 + X1) / 2, 478); x.textAlign = 'left'; }
  }
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.drawImage(mfdGlass(), 0, 0);
}

/** Portátil: el cronograma de a bordo del día, con la actividad en curso resaltada. */
function drawLaptop(x: CanvasRenderingContext2D, sim: Simulation, id: string, o: StationOps) {
  x.setTransform(2, 0, 0, 2, 0, 0);   // lienzo de 1280 × 800: se dibuja en las coordenadas de 640 × 400
  x.fillStyle = '#e9edf1'; x.fillRect(0, 0, 640, 400);
  x.fillStyle = '#1f3b63'; x.fillRect(0, 0, 640, 40); x.fillStyle = '#fff'; x.font = '700 19px Arial'; x.fillText(`CRONOGRAMA DE A BORDO · ${STATIONS[id].short.toUpperCase()}`, 14, 27);
  const day = Math.floor(sim.t / 86400), hr = (sim.t % 86400) / 3600;
  x.font = '600 15px Arial'; x.textAlign = 'right'; x.fillText(`DÍA ${day + 1} · ${String(Math.floor(hr)).padStart(2, '0')}:${String(Math.floor((hr % 1) * 60)).padStart(2, '0')}`, 626, 27); x.textAlign = 'left';
  const plan: [number, number, string][] = [[6, 7, 'Despertar · higiene · desayuno'], [7, 8, 'Conferencia con el centro de control'], [8, 11, 'Guantera: muestras de regolito'], [11, 12.5, 'Ejercicio (cinta y bicicleta)'], [12.5, 13.5, 'Almuerzo'],
    [13.5, 16, o.feedLH2 ? 'Trasvase de LH₂ a la Golondrina' : 'Mantenimiento: filtros del soporte vital'], [16, 17.5, 'Radar: pasadas sobre el polo sur'], [17.5, 19, 'Ejercicio'], [19, 21, 'Cena · tiempo libre'], [21, 30, 'Sueño']];
  plan.forEach(([a, b, s], i) => {
    const y = 56 + i * 33, cur = (hr >= a && hr < b) || (a > 20 && (hr >= a || hr < 6));
    if (cur) { x.fillStyle = '#ffd86b'; x.fillRect(8, y - 4, 624, 30); }
    x.fillStyle = '#5a6470'; x.font = '15px Consolas, monospace'; x.fillText(`${String(Math.floor(a % 24)).padStart(2, '0')}:${a % 1 ? '30' : '00'}`, 16, y + 16);
    x.fillStyle = '#1b2430'; x.font = `${cur ? 700 : 500} 16px Arial`; x.fillText(s, 90, y + 16);
  });
}

/**
 * Frente del puente de alarmas (2048 × 64 px ↔ ≈ 1,76 × 0,05 m): ocho anunciadores, el reloj de misión en siete
 * segmentos ámbar, las lecturas de la cabina en verde y una barra de carga eléctrica. Dos lienzos: el color (serigrafía,
 * lentes apagadas y los «8» fantasma de los dígitos) y la emisión (sólo lo encendido), que se redibuja cada segundo.
 */
function bridgeStrip(sci: boolean) {
  const W = 2048, H = 64, col = canvas(W, H), em = canvas(W, H), R = rng(sci ? 91 : 92);
  const map = new THREE.CanvasTexture(col.c), emissive = new THREE.CanvasTexture(em.c);
  for (const t of [map, emissive]) { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16; }
  const LX = 44, LW = 64, LG = 6, CLK = 700, RD = 1060, BG = 1580;
  const seg = '700 34px Consolas, "Courier New", monospace', segS = '700 26px Consolas, "Courier New", monospace';
  {
    const x = col.x;
    x.fillStyle = '#2a2d32'; x.fillRect(0, 0, W, H);
    const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, 'rgba(255,255,255,0.07)'); g.addColorStop(0.12, 'rgba(255,255,255,0)'); g.addColorStop(0.9, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.25)');
    x.fillStyle = g; x.fillRect(0, 0, W, H);
    for (let i = 0; i < 220; i++) { x.strokeStyle = `rgba(255,255,255,${0.02 + R() * 0.05})`; x.lineWidth = 0.6; const px = R() * W, py = R() * H, l = 4 + R() * 30; x.beginPath(); x.moveTo(px, py); x.lineTo(px + l, py + (R() - 0.5) * 3); x.stroke(); }
    for (const sx of [16, W - 16]) { x.fillStyle = '#80848a'; x.beginPath(); x.arc(sx, H / 2, 6, 0, Math.PI * 2); x.fill(); x.strokeStyle = '#2b2d31'; x.lineWidth = 1.5; x.beginPath(); x.moveTo(sx - 4, H / 2 - 2); x.lineTo(sx + 4, H / 2 + 2); x.stroke(); }
    // lentes de los anunciadores (apagadas) con su rótulo
    for (let i = 0; i < 8; i++) { const lx = LX + i * (LW + LG); x.fillStyle = '#121315'; x.fillRect(lx - 2, 8, LW + 4, 48); x.fillStyle = '#1d1f23'; x.fillRect(lx, 10, LW, 44); }
    // ventanas de los dígitos: vidrio ahumado con los segmentos apagados («8») apenas visibles
    const win = (x0: number, w: number) => { x.fillStyle = '#0b0c0d'; x.fillRect(x0, 9, w, 46); x.strokeStyle = '#45494f'; x.lineWidth = 1.5; x.strokeRect(x0 + 0.5, 9.5, w - 1, 45); };
    win(CLK, 330); x.font = seg; x.fillStyle = 'rgba(255,170,60,0.08)'; x.textBaseline = 'middle'; x.fillText('888:88:88:88', CLK + 12, H / 2 + 2);
    x.fillStyle = '#d8d5cb'; x.font = '700 12px Arial'; x.fillText('MET', CLK - 34, H / 2);
    [['kPa', 0], ['°C', 1], ['HR %', 2]].forEach(([l, i]) => { const x0 = RD + (i as number) * 160; win(x0, 110); x.font = segS; x.fillStyle = 'rgba(80,255,140,0.07)'; x.fillText('888,8', x0 + 10, H / 2 + 2); x.fillStyle = '#d8d5cb'; x.font = '700 11px Arial'; x.fillText(l as string, x0 + 114, H / 2); });
    // barra de carga eléctrica: veinte segmentos
    x.fillStyle = '#d8d5cb'; x.font = '700 11px Arial'; x.fillText('CARGA', BG, 20); x.fillText('ELÉCTRICA', BG, 36);
    for (let i = 0; i < 20; i++) { x.fillStyle = '#16181b'; x.fillRect(BG + 70 + i * 10, 14, 7, 30); }
    x.fillStyle = '#d8d5cb'; x.font = '700 12px Arial'; x.textAlign = 'right'; x.fillText('PUENTE DE ALARMAS', W - 34, 26);
    x.font = '600 10px Arial'; x.fillStyle = '#9a9890'; x.fillText(sci ? 'LAB · P/N 7720-14' : 'CUBO · P/N 7720-11', W - 34, 44); x.textAlign = 'left';
    // desgaste: los cantos superior e inferior, más claros donde pasan las manos
    for (let i = 0; i < 260; i++) { x.fillStyle = `rgba(190,195,200,${0.05 + R() * 0.12})`; const px = R() * W, py = R() < 0.5 ? R() * 3 : H - 1 - R() * 3; x.fillRect(px, py, 1 + R() * 6, 1); }
  }
  const lampsOf = (sim: Simulation, id: string, o: StationOps): [string, string, boolean, string][] => [
    ['PUERTO', 'OCUPADO', sim.ship.docked === id, '#3ddc84'], ['PRESIÓN', 'CABINA', true, '#3ddc84'], ['O₂', 'PARCIAL', true, '#3ddc84'], ['CO₂', 'ALTO', false, '#ffb020'],
    ['FUEGO', 'HUMO', false, '#ff3b2f'], ['ALARMA', 'MAESTRA', false, '#ff3b2f'], ['TRASVASE', 'ACTIVO', o.feedLH2 || o.feedN2H4, '#4fd1e8'], ['ENLACE', o.hga ? 'BANDA Ka' : 'BAJA GAN.', true, o.hga ? '#3ddc84' : '#ffb020'],
  ];
  const draw = (sim: Simulation, id: string, o: StationOps) => {
    const x = em.x, t = sim.t;
    x.fillStyle = '#000'; x.fillRect(0, 0, W, H);
    x.textAlign = 'center'; x.textBaseline = 'middle';
    lampsOf(sim, id, o).forEach(([a, b, on, c], i) => {
      const lx = LX + i * (LW + LG);
      if (on) { const g = x.createRadialGradient(lx + LW / 2, H / 2, 4, lx + LW / 2, H / 2, 44); g.addColorStop(0, '#ffffff'); g.addColorStop(0.25, c); g.addColorStop(1, c); x.globalAlpha = 0.85; x.fillStyle = g; x.fillRect(lx, 10, LW, 44); x.globalAlpha = 1; }
      x.fillStyle = on ? '#000' : 'rgba(170,175,180,0.22)'; x.font = '700 11px Arial'; x.fillText(a, lx + LW / 2, 25); x.font = '700 10px Arial'; x.fillText(b, lx + LW / 2, 41);
    });
    x.textAlign = 'left';
    const d = Math.floor(t / 86400) + (sci ? 412 : 1287), hh = Math.floor((t % 86400) / 3600), mm = Math.floor((t % 3600) / 60), ss = Math.floor(t % 60), p2 = (v: number) => String(v).padStart(2, '0');
    x.font = seg; x.fillStyle = '#ffae3c'; x.shadowColor = '#ff8a1a'; x.shadowBlur = 6; x.fillText(`${String(d).padStart(3, '0')}:${p2(hh)}:${p2(mm)}:${p2(ss)}`, CLK + 12, H / 2 + 2);
    x.font = segS; x.fillStyle = '#52f08e'; x.shadowColor = '#2fd070';
    [fmtN(101.3 + Math.sin(t / 47) * 0.05, 1), fmtN(21.4 + Math.sin(t / 300) * 0.2, 1), fmtN(46, 0).padStart(4, ' ')].forEach((v, i) => x.fillText(v.padStart(5, ' '), RD + i * 160 + 10, H / 2 + 2));
    x.shadowBlur = 0;
    const load = 11 + Math.round(2 * Math.sin(t / 13));
    for (let i = 0; i < 20; i++) if (i < load) { x.fillStyle = i < 14 ? '#3ddc84' : i < 17 ? '#ffb020' : '#ff3b2f'; x.fillRect(BG + 71 + i * 10, 15, 5, 28); }
    emissive.needsUpdate = true;
  };
  return { map, emissive, draw };
}

/** Frente de las cajas de pared: terminal de audio (rejilla de parlante, teclas de canal, LED) o monitor de CO₂
 *  (pantallita retroiluminada). Color y emisión por separado. */
function wallBoxTexture(kind: 'audio' | 'co2') {
  const W = 400, H = kind === 'audio' ? 240 : 330, col = canvas(W, H), em = canvas(W, H), x = col.x, e = em.x, R = rng(kind === 'audio' ? 5 : 6);
  e.fillStyle = '#000'; e.fillRect(0, 0, W, H);
  if (kind === 'audio') {
    x.fillStyle = '#2c2f34'; x.fillRect(0, 0, W, H);
    // rejilla del parlante
    x.fillStyle = '#121315'; for (let j = 0; j < 7; j++) for (let i = 0; i < 9; i++) { x.beginPath(); x.arc(34 + i * 15, 44 + j * 15, 4.2, 0, Math.PI * 2); x.fill(); }
    x.fillStyle = '#d8d5cb'; x.font = '700 17px Arial'; x.fillText('AUDIO · TERM. 3', 190, 34);
    const keys = ['ESP 1', 'ESP 2', 'PUERTO', 'TIERRA'];
    keys.forEach((k, i) => {
      const bx = 190 + (i % 2) * 100, by = 52 + Math.floor(i / 2) * 64;
      x.fillStyle = '#141517'; x.fillRect(bx - 3, by - 3, 92, 52); x.fillStyle = i === 2 ? '#3a4a3c' : '#454a51'; x.fillRect(bx, by, 86, 46);
      x.fillStyle = '#e6e3d8'; x.font = '700 15px Arial'; x.textAlign = 'center'; x.fillText(k, bx + 43, by + 29); x.textAlign = 'left';
      if (i === 2) { e.fillStyle = '#3ddc84'; e.fillRect(bx + 4, by + 4, 78, 5); }
    });
    // perilla de volumen y LED de llamada
    x.fillStyle = '#7d8187'; x.beginPath(); x.arc(70, 196, 22, 0, Math.PI * 2); x.fill(); x.fillStyle = '#2a2c30'; x.beginPath(); x.arc(70, 196, 15, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#d8d5cb'; x.font = '600 13px Arial'; x.fillText('VOL', 100, 200); x.fillText('LLAMADA', 220, 206);
    e.fillStyle = '#ffb020'; e.beginPath(); e.arc(200, 201, 6, 0, Math.PI * 2); e.fill();
    x.fillStyle = '#1a1b1d'; x.beginPath(); x.arc(200, 201, 7, 0, Math.PI * 2); x.fill();
  } else {
    x.fillStyle = '#dcd9cf'; x.fillRect(0, 0, W, H);
    x.fillStyle = '#2b3d63'; x.fillRect(0, 0, W, 46); x.fillStyle = '#fff'; x.font = '700 22px Arial'; x.fillText('CSA-CP · CO₂ / O₂', 18, 31);
    x.fillStyle = '#16191c'; x.fillRect(30, 68, 340, 150);
    e.fillStyle = '#1e5a3a'; e.fillRect(36, 74, 328, 138); e.fillStyle = '#b8ffcf'; e.font = '700 44px Consolas, monospace'; e.fillText('CO₂ 2,6', 54, 130); e.font = '700 28px Consolas, monospace'; e.fillText('mmHg  O₂ 21%', 54, 182);
    for (let i = 0; i < 3; i++) { x.fillStyle = '#9a9890'; x.beginPath(); x.arc(90 + i * 110, 270, 22, 0, Math.PI * 2); x.fill(); x.fillStyle = '#c9c6bc'; x.beginPath(); x.arc(90 + i * 110, 268, 18, 0, Math.PI * 2); x.fill(); }
    x.fillStyle = '#3a3d42'; x.font = '700 15px Arial'; x.textAlign = 'center'; ['MODO', 'LUZ', 'ALARMA'].forEach((k, i) => x.fillText(k, 90 + i * 110, 315)); x.textAlign = 'left';
    for (let i = 0; i < 260; i++) { x.fillStyle = `rgba(80,70,50,${R() * 0.06})`; x.fillRect(R() * W, R() * H, 3, 3); }
  }
  const map = new THREE.CanvasTexture(col.c), emissive = new THREE.CanvasTexture(em.c);
  for (const t of [map, emissive]) { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; }
  return { map, emissive };
}

/** Halo de una pantalla (400 × 340 px ↔ 0,40 × 0,34 m, la pantalla de 0,30 × 0,24 en el medio): brillo que se
 *  derrama sobre el marco y cae en ≈ 3 cm; el hueco de la imagen queda transparente. */
let haloCache: THREE.CanvasTexture | null = null;
function screenHaloTexture() {
  if (haloCache) return haloCache;
  const { c, x } = canvas(400, 340);
  x.filter = 'blur(13px)'; x.fillStyle = 'rgba(255,255,255,0.42)'; x.fillRect(48, 48, 304, 244); x.filter = 'blur(4px)'; x.fillStyle = 'rgba(255,255,255,0.35)'; x.fillRect(48, 48, 304, 244); x.filter = 'none';
  x.globalCompositeOperation = 'destination-out'; x.fillStyle = '#000'; x.fillRect(52, 52, 296, 236); x.globalCompositeOperation = 'source-over';
  haloCache = new THREE.CanvasTexture(c); haloCache.colorSpace = THREE.SRGBColorSpace; return haloCache;
}

/** Mancha de sombra de contacto (alfa en el verde): redonda o rectangular, de borde difuso. */
const blobCache: Record<string, THREE.CanvasTexture> = {};
function blobTexture(round: boolean) {
  const key = round ? 'r' : 'q';
  if (blobCache[key]) return blobCache[key];
  const { c, x } = canvas(128, 128);
  x.fillStyle = '#000'; x.fillRect(0, 0, 128, 128);
  x.filter = 'blur(9px)'; x.fillStyle = '#fff';
  if (round) { x.beginPath(); x.arc(64, 64, 34, 0, Math.PI * 2); x.fill(); } else x.fillRect(24, 24, 80, 80);
  x.filter = 'none';
  const t = new THREE.CanvasTexture(c); blobCache[key] = t; return t;
}

/** Tapa de la carpeta: cartón forrado bordó con el rótulo en su ventanita, y el canto gastado (más claro). */
function binderTexture() {
  const { c, x } = canvas(512, 512), R = rng(808);
  x.fillStyle = '#5e1713'; x.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 4000; i++) { x.fillStyle = `rgba(${R() < 0.5 ? '0,0,0' : '255,220,200'},${0.03 + R() * 0.05})`; x.fillRect(R() * 512, R() * 512, 2, 2); }
  const g = x.createLinearGradient(0, 0, 0, 512); g.addColorStop(0, 'rgba(255,200,180,0.08)'); g.addColorStop(1, 'rgba(0,0,0,0.1)'); x.fillStyle = g; x.fillRect(0, 0, 512, 512);
  x.strokeStyle = 'rgba(200,150,130,0.35)'; x.lineWidth = 10; x.strokeRect(0, 0, 512, 512);
  x.fillStyle = '#d8d0bc'; x.fillRect(150, 120, 230, 110); x.strokeStyle = '#2a1a18'; x.lineWidth = 3; x.strokeRect(150, 120, 230, 110);
  x.fillStyle = '#1b1a20'; x.font = '700 24px Arial'; x.textAlign = 'center'; x.fillText('PROCEDIMIENTOS', 265, 160); x.font = '600 19px Arial'; x.fillText('OPERACIÓN DEL PUERTO', 265, 188); x.fillText('VOL. 2 · REV. F', 265, 214);
  for (let i = 0; i < 30; i++) { x.strokeStyle = `rgba(255,230,220,${0.05 + R() * 0.08})`; x.lineWidth = 1; const px = R() * 512, py = R() * 512, a = R() * Math.PI; x.beginPath(); x.moveTo(px, py); x.lineTo(px + Math.cos(a) * (10 + R() * 50), py + Math.sin(a) * (10 + R() * 50)); x.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

/** Cantos de un bloque de hojas: líneas finas horizontales, algunas hojas más salidas. */
function pageEdgeTexture() {
  const { c, x } = canvas(64, 256), R = rng(77);
  x.fillStyle = '#e9e4d6'; x.fillRect(0, 0, 64, 256);
  for (let y = 0; y < 256; y += 2) { x.fillStyle = `rgba(90,80,60,${0.08 + R() * 0.18})`; x.fillRect(0, y, 64, 1); }
  for (let i = 0; i < 6; i++) { x.fillStyle = 'rgba(255,255,250,0.6)'; x.fillRect(0, Math.floor(R() * 256), 64, 1); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

/** Nota adhesiva amarilla escrita a mano. */
function stickyTexture() {
  const { c, x } = canvas(256, 256);
  x.fillStyle = '#efd556'; x.fillRect(0, 0, 256, 256);
  const g = x.createLinearGradient(0, 0, 0, 256); g.addColorStop(0, 'rgba(160,120,0,0.18)'); g.addColorStop(0.2, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(255,255,255,0.12)'); x.fillStyle = g; x.fillRect(0, 0, 256, 256);
  x.fillStyle = 'rgba(20,40,120,0.9)'; x.font = 'italic 34px "Segoe Script", "Comic Sans MS", cursive';
  x.save(); x.rotate(-0.04); x.fillText('LH₂ 98 %', 22, 80); x.fillText('→ CERRAR', 22, 132); x.font = 'italic 26px "Segoe Script", "Comic Sans MS", cursive'; x.fillText('(válv. 3!)', 40, 190); x.restore();
  x.strokeStyle = 'rgba(20,40,120,0.8)'; x.lineWidth = 3; x.beginPath(); x.moveTo(30, 150); x.quadraticCurveTo(120, 160, 210, 146); x.stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

/** Marcas sobre el escritorio (transparente): aros de café y rayones finos. 1024 × 352 px ↔ 0,7 × 0,24 m. */
function deskStainTexture() {
  const { c, x } = canvas(1024, 352), R = rng(1313);
  for (const [cx, cy, rad, al] of [[790, 110, 52, 0.4], [835, 150, 50, 0.22]] as number[][]) {
    x.strokeStyle = `rgba(70,42,20,${al})`; x.lineWidth = 5; x.beginPath(); x.arc(cx, cy, rad, 0.3, Math.PI * 1.85); x.stroke();
    x.lineWidth = 2; x.strokeStyle = `rgba(70,42,20,${al * 0.6})`; x.beginPath(); x.arc(cx + 2, cy + 1, rad - 4, 0, Math.PI * 2); x.stroke();
  }
  for (let i = 0; i < 160; i++) {
    const px = R() * 1024, py = R() * 352, a = (R() - 0.5) * 0.6, l = 20 + R() * 120;
    x.strokeStyle = `rgba(200,205,210,${0.06 + R() * 0.1})`; x.lineWidth = 0.8; x.beginPath(); x.moveTo(px, py); x.lineTo(px + Math.cos(a) * l, py + Math.sin(a) * l); x.stroke();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

/** Foto instantánea metida en el marco de una pantalla: un paisaje de la Tierra, borroso y descolorido. */
function photoTexture() {
  const { c, x } = canvas(200, 240), R = rng(555);
  x.fillStyle = '#ece8dc'; x.fillRect(0, 0, 200, 240);
  const g = x.createLinearGradient(0, 14, 0, 180); g.addColorStop(0, '#7fa6c8'); g.addColorStop(0.55, '#d9c9a8'); g.addColorStop(0.56, '#4f6b3c'); g.addColorStop(1, '#384a2a');
  x.fillStyle = g; x.fillRect(14, 14, 172, 166);
  x.fillStyle = '#5b6f80'; x.beginPath(); x.moveTo(14, 110); x.lineTo(60, 70); x.lineTo(95, 100); x.lineTo(140, 60); x.lineTo(186, 105); x.lineTo(186, 120); x.lineTo(14, 120); x.fill();
  for (const [px, col] of [[80, '#c0392b'], [112, '#2c3e50']] as [number, string][]) { x.fillStyle = col; x.fillRect(px, 128, 14, 34); x.fillStyle = '#e0b48c'; x.beginPath(); x.arc(px + 7, 122, 7, 0, Math.PI * 2); x.fill(); }
  x.fillStyle = 'rgba(255,240,210,0.18)'; x.fillRect(14, 14, 172, 166);
  for (let i = 0; i < 400; i++) { x.fillStyle = `rgba(0,0,0,${R() * 0.08})`; x.fillRect(R() * 200, R() * 240, 2, 2); }
  x.fillStyle = 'rgba(30,30,60,0.8)'; x.font = 'italic 17px "Segoe Script", "Comic Sans MS", cursive'; x.fillText('Bariloche, 2071', 22, 214);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

/** Cinta de rotuladora (letras blancas repujadas sobre cinta negra). */
/** Cinta gris con texto a mano, cinta de enmascarar rotulada o tarjeta de bloqueo roja y blanca. */
function tagTexture(kind: 'tape' | 'mask' | 'tag', s: string) {
  const [W, H] = kind === 'tag' ? [128, 244] : kind === 'tape' ? [280, 102] : [240, 64];
  const { c, x } = canvas(W, H), R = rng(s.length * 97 + W);
  if (kind === 'tag') {
    x.fillStyle = '#f1ede2'; x.fillRect(0, 0, W, H); x.fillStyle = '#c8281f'; x.fillRect(0, 26, W, 62);
    x.fillStyle = '#fff'; x.font = '900 26px Arial'; x.textAlign = 'center'; x.fillText(s, W / 2, 66);
    x.fillStyle = '#1b1b1b'; x.font = '700 15px Arial'; x.fillText('NO OPERAR', W / 2, 118); x.font = 'italic 600 16px "Segoe Print", "Comic Sans MS", cursive';
    x.fillText('falla aislac.', W / 2, 158); x.fillText('— R. Ibáñez', W / 2, 186);
    x.fillStyle = '#9a9a9a'; x.beginPath(); x.arc(W / 2, 12, 6, 0, Math.PI * 2); x.fill(); x.fillStyle = '#333'; x.beginPath(); x.arc(W / 2, 12, 3, 0, Math.PI * 2); x.fill();
  } else {
    x.fillStyle = kind === 'tape' ? '#8d9196' : '#e3d6ad'; x.fillRect(0, 0, W, H);
    // trama de la cinta y bordes rasgados
    for (let i = 0; i < W; i += 3) { x.fillStyle = `rgba(255,255,255,${0.03 + R() * 0.04})`; x.fillRect(i, 0, 1, H); }
    x.fillStyle = 'rgba(0,0,0,0)'; x.globalCompositeOperation = 'destination-out';
    for (const ex of [0, W]) for (let y = 0; y < H; y += 4) { x.fillStyle = '#000'; x.fillRect(ex === 0 ? 0 : W - 2 - R() * 5, y, 2 + R() * 5, 4); }
    x.globalCompositeOperation = 'source-over';
    x.fillStyle = kind === 'tape' ? '#151515' : '#202a55'; x.textAlign = 'center';
    x.font = `${kind === 'tape' ? 700 : 600} ${kind === 'tape' ? 40 : 30}px "Segoe Print", "Comic Sans MS", cursive`;
    x.save(); x.translate(W / 2, H * 0.68); x.rotate((R() - 0.5) * 0.06); x.fillText(s, 0, 0); x.restore();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

function dymoTexture(s: string) {
  const { c, x } = canvas(512, 46);
  x.fillStyle = '#101113'; x.fillRect(0, 0, 512, 46);
  x.fillStyle = '#e9e9e4'; x.font = '700 26px "Arial Narrow", Arial'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(s, 256, 24);
  x.fillStyle = 'rgba(255,255,255,0.08)'; x.fillRect(0, 2, 512, 3);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

/** Leyendas de las teclas (atlas de 16 × 8 celdas): cell(i, j) da la celda de la tecla i de la fila j, o −1. */
let legendCache: { tex: THREE.CanvasTexture; cell(i: number, j: number): number } | null = null;
function legendAtlas() {
  if (legendCache) return legendCache;
  const rows = [
    ['ESC', '', 'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12', 'IMP'],
    ['°', '1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '?', '¿', '⌫', 'INS'],
    ['TAB', 'Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P', '´', 'INI', '▲', 'PÁG'],
    ['MAY', 'A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', 'Ñ', '↵', '◄', '▼', '►'],
    ['CTRL', '⇧', 'Z', 'X', '', '', '', '', '', '', '', 'C', 'ALT', 'FIN', 'ENV'],
  ];
  const { c, x } = canvas(1024, 512), idx = new Map<string, number>(), R = rng(321);
  x.textAlign = 'center'; x.textBaseline = 'middle';
  rows.forEach((row, j) => row.forEach((t, i) => {
    if (!t) return;
    const k = j * 15 + i, cx = (k % 16) * 64 + 32, cy = Math.floor(k / 16) * 64 + 32;
    const dark = j === 0 && i >= 2 && i <= 13;   // fila ámbar: leyenda oscura
    // las más usadas, gastadas por los dedos
    const worn = 'ASDEWQ↵⌫'.includes(t) ? 0.55 + R() * 0.2 : 0.9;
    x.fillStyle = dark ? `rgba(28,24,18,${worn})` : `rgba(222,218,206,${worn})`;
    x.font = `700 ${t.length > 2 ? 17 : t.length > 1 ? 22 : 32}px Arial, sans-serif`;
    x.fillText(t, cx, cy + 1);
    idx.set(`${i},${j}`, k);
  }));
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 16;
  legendCache = { tex, cell: (i, j) => idx.get(`${i},${j}`) ?? -1 };
  return legendCache;
}

/** Lista de verificación plastificada (A4): franja de color, título, pasos con casillas y alguna anotación a mano. */
function checklistTexture(title: string, band: number): THREE.CanvasTexture {
  // lienzo al triple (1260 × 1782 px para 21 × 29,7 cm): la letra chica se lee nítida a un metro y medio
  const { c, x } = canvas(1260, 1782), R = rng(title.length * 977 + band % 1000);
  x.setTransform(3, 0, 0, 3, 0, 0);
  x.fillStyle = '#f1eee4'; x.fillRect(0, 0, 420, 594);
  x.fillStyle = `#${band.toString(16).padStart(6, '0')}`; x.fillRect(0, 0, 420, 58);
  x.fillStyle = '#fff'; x.font = '700 22px Arial'; x.fillText(title, 16, 38);
  x.fillStyle = '#1b2430'; x.font = '600 14px Arial'; x.fillText(`PROC. ${Math.floor(1 + R() * 9)}.${Math.floor(100 + R() * 800)} · REV. ${String.fromCharCode(65 + Math.floor(R() * 6))}`, 16, 84);
  const steps = ['Verificar presión del túnel', 'Ecualizar · válvula MPEV', 'Abrir escotilla (palanca 180°)', 'Conectar umbilical de datos', 'Confirmar enlace con la nave', 'Línea criogénica: purga N₂', 'Abrir trasvase (tapa roja)', 'Vigilar caudal y temperatura', 'Cerrar trasvase al 98 %', 'Registrar en el diario'];
  steps.forEach((st, i) => {
    const y = 120 + i * 44;
    x.strokeStyle = '#1b2430'; x.lineWidth = 2; x.strokeRect(18, y - 16, 18, 18);
    if (i < 4 && R() < 0.85) { x.strokeStyle = '#1d3f8f'; x.lineWidth = 3; x.beginPath(); x.moveTo(21, y - 8); x.lineTo(27, y - 1); x.lineTo(38, y - 20); x.stroke(); }
    x.fillStyle = '#1b2430'; x.font = '15px Arial'; x.fillText(`${i + 1}. ${st}`, 48, y);
    x.fillStyle = 'rgba(27,36,48,0.25)'; x.fillRect(48, y + 10, 340, 1);
  });
  x.save(); x.translate(250, 560); x.rotate(-0.06); x.fillStyle = 'rgba(29,63,143,0.85)'; x.font = 'italic 20px "Segoe Script", "Comic Sans MS", cursive'; x.fillText('ojo: válvula 3 dura', 0, 0); x.restore();
  // plastificado gastado: brillo y mugre en los bordes
  const g = x.createLinearGradient(0, 0, 420, 594); g.addColorStop(0, 'rgba(255,255,255,0.08)'); g.addColorStop(1, 'rgba(70,60,40,0.12)'); x.fillStyle = g; x.fillRect(0, 0, 420, 594);
  x.strokeStyle = 'rgba(60,50,40,0.25)'; x.lineWidth = 6; x.strokeRect(3, 3, 414, 588);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16;
  return t;
}

/** Pintura del piso (transparente): «zone», recuadro de seguridad con leyenda; «ring», anillo de advertencia de la
 *  escotilla del piso. Gastada por el paso. */
function floorMarkTexture(kind: 'zone' | 'ring'): THREE.CanvasTexture {
  const W = 1024, H = kind === 'zone' ? 634 : 1024, { c, x } = canvas(W, H), R = rng(kind === 'zone' ? 61 : 67);
  const stripes = (clip: () => void) => {
    x.save(); clip(); x.clip(); x.fillStyle = '#d9a91f'; x.fillRect(0, 0, W, H); x.fillStyle = '#16171a';
    for (let k = -H; k < W + H; k += 56) { x.beginPath(); x.moveTo(k, H); x.lineTo(k + H, 0); x.lineTo(k + H + 28, 0); x.lineTo(k + 28, H); x.closePath(); x.fill(); }
    x.restore();
  };
  if (kind === 'zone') {
    stripes(() => { x.beginPath(); x.rect(0, 0, W, H); x.rect(34, 34, W - 68, H - 68); x.clip('evenodd'); x.beginPath(); x.rect(0, 0, W, H); });
    x.fillStyle = 'rgba(217,169,31,0.9)'; x.font = '700 46px Arial'; x.textAlign = 'center';
    x.fillText('PUESTO DE MANDO', W / 2, H - 120); x.font = '700 30px Arial'; x.fillText('PIES EN LOS ESTRIBOS · NO DEJAR OBJETOS SUELTOS', W / 2, H - 76);
  } else {
    stripes(() => { x.beginPath(); x.arc(W / 2, H / 2, 500, 0, Math.PI * 2); x.arc(W / 2, H / 2, 440, 0, Math.PI * 2, true); });
    x.fillStyle = 'rgba(217,169,31,0.9)'; x.font = '700 34px Arial'; x.textAlign = 'center';
    for (const a of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) { x.save(); x.translate(W / 2, H / 2); x.rotate(a); x.fillText('ESCOTILLA · NO OBSTRUIR', 0, -392); x.restore(); }
  }
  // desgaste: el paso se come la pintura (más en el medio del recuadro) y queda suciedad
  x.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 2600; i++) { const px = R() * W, py = R() * H, s = 1 + R() * 5; x.fillStyle = `rgba(0,0,0,${0.3 + R() * 0.7})`; x.fillRect(px, py, s, s * (0.5 + R())); }
  for (let i = 0; i < 40; i++) { const px = R() * W, py = R() * H, s = 30 + R() * 90, g = x.createRadialGradient(px, py, 0, px, py, s); g.addColorStop(0, `rgba(0,0,0,${0.2 + R() * 0.4})`); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(px - s, py - s, 2 * s, 2 * s); }
  x.globalCompositeOperation = 'source-atop';
  for (let i = 0; i < 60; i++) { const px = R() * W, py = R() * H, s = 20 + R() * 80, g = x.createRadialGradient(px, py, 0, px, py, s); g.addColorStop(0, 'rgba(40,34,26,0.25)'); g.addColorStop(1, 'rgba(40,34,26,0)'); x.fillStyle = g; x.fillRect(px - s, py - s, 2 * s, 2 * s); }
  x.globalCompositeOperation = 'source-over';
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

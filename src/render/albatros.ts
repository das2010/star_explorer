// Exterior de la ECL-2 *Albatros* (vista V). Nave propia, no derivada de la Golondrina. Marco de la nave: +X proa,
// +Y babor, +Z arriba, metros; el origen es el centro de la nave (proa en +36, toberas hasta −35,7).
//
// Arquitectura (de proa a popa), dimensionada con la especificación de config.ts:
//  · cabina vidriada con las MISMAS ventanas que se ven desde el asiento (el interior se dibuja a través de ellas) y
//    adaptador de acople en la proa;
//  · módulo habitable de 6,8 m de diámetro para cuatro tripulantes, con refugio y radiadores de cabina adosados;
//  · módulo de servicio octogonal: hidracina, RCS de proa, antena de alta ganancia;
//  · tanque central estructural de LH₂ (9,2 m × 34 m ≈ 2.100 m³, las 160 t) con aislamiento multicapa: es la
//    columna de la nave; corre de punta a punta la carga del empuje;
//  · cuna de los doce tanques desmontables: tres cuadros anulares (interior abrazado al tanque central, exterior a
//    11,4 m) con rayos entre tanque y tanque, largueros y diagonales; cada tanque (4,2 m × 34 m) va tomado por bandas
//    con cierres y se suelta entero al vaciarse; su LH₂ baja por un colector anular a popa;
//  · celosía de popa de 4 m con dos alas de radiadores del primario (4 segmentos de 10 × 11,25 m por ala ≈ 900 m²),
//    con despliegue en acordeón;
//  · escudo de sombra y ocho reactores NTR de 300 kN en anillo, cada uno con su turbobomba y su tobera.
// Partes vivas: radiadores (despliegue real), tanques desmontables (se ven los acoplados), toberas (calor), plumas,
// antena de alta ganancia (apunta a casa), luces de navegación y chorros del RCS.
import * as THREE from 'three';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { roundedBoxGeometry } from './staticGeometry.ts';
import { makeRcsJets, updateRcsJets } from './rcsJet.ts';
import { mergeStatic } from './merge.ts';
import { LAMP_K, lampColor, spotLamp, pointLamp, markerLights, lampFlicker, type Marker } from './artificialLight.ts';
import { tankBoilRate } from '../ship/ship.ts';
import { applyExteriorFill, setExteriorFill, memoTex, tankSkin, tankQuilt, aoFrame, TANK_GRIP_X } from './depot.ts';
import { microDetail, shieldTextures, carbonTextures, dishTexture, radiatorPBR, foilPBR, nozzleOuterPBR, nozzleHeatProfile, heatGlow, ringPBR, hullPaintPBR, H2_PLUME } from './exteriorFx.ts';
import {
  canvas, rng, mliTextures, betaClothTextures, decalTexture, strut, loft, nozzleInnerTextures, decalStrip,
  GLASS_LAYER, type ShipExterior, type Station,
} from './exterior.ts';
import type { Simulation } from '../sim/simulation.ts';
import { CANOPY, xSamples, sectionRow, section, shellF, shellNormal, paneOf, canopyFrames, archPoint, surfAtZ } from './cockpit/albatrosCanopy.ts';
import { sweepMember, castNode } from './cockpit/structure.ts';
import { SHIP, SHIPS, WARP } from '../ship/config.ts';
import { SEPARATION_V } from '../sim/tankRelease.ts';
import { ALB, serviceInterface } from '../ship/service.ts';
import { placeReceptacle, gripCoupler } from './fillPort.ts';

type V = THREE.Vector3;
const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const NOSE = SHIPS.albatros.length / 2;                      // 36 m
/** Ojos del piloto (scene.ts monta la cabina en SHIP.length / 2 − 2, 1,5 m arriba del eje). */
const EYE = V3(NOSE - 2, 0, 1.5);

// geometría principal
// Volúmenes (LH₂ a 20 K: 70,8 kg/m³, con 3 % de vacío): el central, r 4,75 × 34 m con domos elipsoidales ≈ 2.320 m³
// → 160 t; cada desmontable, cápsula de r 2,57 × 34 m ≈ 670 m³ → 46 t
// (las medidas de los tanques, la cuna y los puertos de carga son las de la interfaz de servicio: ship/service.ts)
const { CORE_R, CORE_X0, CORE_X1 } = ALB;                    // tanque central (el domo de proa queda 25 cm detrás del mamparo)
const { RING_R, TANK_R, TANK_X0, TANK_X1 } = ALB;            // tanques desmontables
// cuadros de la cuna: sobre el tramo cilíndrico de los desmontables (14,6 … −12,6), donde las bandas los abrazan
const FRAMES = [...ALB.FRAMES];
const SKIRT_F = [15.8, 17.0], SKIRT_A = [-13.4, -14.6];      // faldones del tanque central (en la unión domo–cilindro)
const OUT_R = ALB.OUT_R, IN_R = CORE_R + 0.2;                     // anillos exterior e interior de cada cuadro
const COLL_R = 6.25;                                         // colector anular de LH₂ a popa
const BOOM_X0 = -16.6, BOOM_X1 = -27.0, BOOM_H = 2.0;        // celosía de popa (media sección)
const ENG_RING = 3.6, ENG_X = -28.9, THROAT_X = -30.8, BELL_L = 5.2, EXIT_R = 1.08;
const ENG_R = 0.85, ENG_C = (ENG_X + THROAT_X) / 2;          // radio del recipiente del reactor y centro del núcleo
// Escudo de sombra: cada línea que sale del borde de un reactor y pasa rozando el escudo deja en sombra todo lo que está
// más cerca del eje. Con 6,2 m de radio la sombra cubre la cuna entera (tanques hasta 12,3 m del eje a x = −12,6, RCS de
// popa a 13,3 m en x = −12), lo que importa por la dosis de la tripulación y porque los neutrones calientan el LH₂. El
// costado del escudo sigue esa línea (si fuera recto, la radiación lo cruzaría por la esquina de atrás).
const SHIELD_X = -27.0, SHIELD_T = 0.9, SHIELD_R = 6.2;
const shadowR = (x: number) => (ENG_RING + ENG_R) + (SHIELD_R - ENG_RING - ENG_R) * (x - ENG_C) / (SHIELD_X - ENG_C);
/** Orden de los tanques: la nave vacía y suelta el último de la lista; los pares opuestos se van juntos (sin desbalance). */
const TANK_ORDER = ALB.TANK_ORDER;

export function buildAlbatrosExterior(): ShipExterior {
  const g = new THREE.Group();
  g.name = 'albatros';
  const add = <T extends THREE.Object3D>(o: T, parent: THREE.Object3D = g) => { parent.add(o); return o; };

  // ── materiales ──
  // la misma pintura PBR de la Golondrina: normal, rugosidad y metalicidad en el ORM; la pintura saltada deja aluminio
  const hullT = hullPaintPBR();
  const M = {
    hull: new THREE.MeshStandardMaterial({ map: hullT.map, normalMap: hullT.normal, normalScale: new THREE.Vector2(1, 1), roughnessMap: hullT.orm, metalnessMap: hullT.orm, roughness: 1, metalness: 1 }),
    beta: (() => { const t = betaClothTextures(); t.map.repeat.set(10, 3); t.bump.repeat.set(10, 3); return new THREE.MeshStandardMaterial({ map: t.map, bumpMap: t.bump, bumpScale: 1.5, roughness: 0.9, metalness: 0 }); })(),
    // tanque central: mantas multicapa de ≈ 1,25 × 2 m (aluminizado con tela exterior plateada), cosidas y cerradas con
    // velcro; cada manta salió de un rollo distinto (tono apenas distinto), arrugas finas y algún parche de reparación.
    // (Con el material de metal puro del principio se veía negro: casi no tiene luz difusa y el espacio no refleja nada)
    core: (() => {
      const W = 1024, H = 512, { c, x } = canvas(W, H), r = rng(77);
      for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) { const v = 196 + Math.floor(r() * 34); x.fillStyle = `rgb(${v},${v + 2},${v + 6})`; x.fillRect(i * 256, j * 256, 256, 256); }
      for (let k = 0; k < 2600; k++) { const v = 150 + r() * 100, x0 = r() * W, y0 = r() * H; x.strokeStyle = `rgba(${v},${v},${v + 4},0.16)`; x.lineWidth = 1 + r() * 1.5; x.beginPath(); x.moveTo(x0, y0); x.lineTo(x0 + (r() - 0.5) * 44, y0 + (r() - 0.5) * 44); x.stroke(); }
      x.strokeStyle = 'rgba(64,66,70,0.95)'; x.lineWidth = 5;
      for (let i = 0; i <= 4; i++) { x.beginPath(); x.moveTo(i * 256, 0); x.lineTo(i * 256, H); x.stroke(); }
      for (let j = 0; j <= 2; j++) { x.beginPath(); x.moveTo(0, j * 256); x.lineTo(W, j * 256); x.stroke(); }
      x.setLineDash([7, 6]); x.strokeStyle = 'rgba(36,36,40,0.75)'; x.lineWidth = 2;
      for (let i = 0; i < 4; i++) for (const o of [12, 244]) { x.beginPath(); x.moveTo(i * 256 + o, 0); x.lineTo(i * 256 + o, H); x.stroke(); }
      x.setLineDash([]);
      for (let k = 0; k < 5; k++) { const v = 170 + r() * 40; x.fillStyle = `rgb(${v},${v + 3},${v + 8})`; const px = r() * W, py = r() * H, w = 30 + r() * 50, h = 20 + r() * 40; x.fillRect(px, py, w, h); x.strokeStyle = 'rgba(50,50,54,0.7)'; x.lineWidth = 2; x.strokeRect(px, py, w, h); }
      const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.wrapS = map.wrapT = THREE.RepeatWrapping; map.anisotropy = 8;
      const t = mliTextures(41); t.bump.repeat.set(16, 8); t.rough.repeat.set(16, 8);
      return new THREE.MeshStandardMaterial({ map, bumpMap: t.bump, bumpScale: 2.2, roughnessMap: t.rough, roughness: 0.6, metalness: 0.22 });
    })(),
    // kapton aluminizado arrugado (facetas que destellan con el sol)
    gold: (() => { const t = memoTex('foil23', () => foilPBR(23, true)); for (const x of [t.map, t.normal, t.orm]) x.repeat.set(2, 2);
      return new THREE.MeshStandardMaterial({ map: t.map, normalMap: t.normal, normalScale: new THREE.Vector2(0.6, 0.6), roughnessMap: t.orm, metalnessMap: t.orm, roughness: 1, metalness: 1 }); })(),
    alu: new THREE.MeshStandardMaterial({ color: 0xb9bec5, roughness: 0.38, metalness: 0.85 }),
    darkAlu: new THREE.MeshStandardMaterial({ color: 0x4a4f57, roughness: 0.5, metalness: 0.7 }),
    graphite: (() => { const t = carbonTextures(); return new THREE.MeshStandardMaterial({ color: 0x2a2d31, bumpMap: t.bump, bumpScale: 0.6, roughnessMap: t.rough, roughness: 0.9, metalness: 0.3 }); })(),
    black: new THREE.MeshStandardMaterial({ color: 0x111215, roughness: 0.8, metalness: 0.1 }),
    shield: (() => { const t = shieldTextures(); return new THREE.MeshStandardMaterial({ color: 0x6b6d70, bumpMap: t.bump, bumpScale: 0.8, roughnessMap: t.rough, roughness: 0.95, metalness: 0.88 }); })(),
    glass: new THREE.MeshPhysicalMaterial({ color: 0x0c1218, roughness: 0.04, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.02, emissive: 0x081420, emissiveIntensity: 0.35, transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide }),
    // radiadores: chapa con pintura blanca de alta emisividad y los tubos del fluido en relieve
    // (capa vítrea del recubrimiento: un brillo especular aparte que barre los paneles con el sol y refleja el entorno)
    rad: (() => { const t = memoTex('radPBR', radiatorPBR); return new THREE.MeshPhysicalMaterial({ map: t.map, normalMap: t.normal, normalScale: new THREE.Vector2(1.0, 1.0), roughnessMap: t.orm, roughness: 1, metalness: 0, clearcoat: 0.3, clearcoatRoughness: 0.34, side: THREE.DoubleSide }); })(),
    // tanques desmontables: espuma aislante blanca pintada (se cargan y se sueltan: sin mantas cosidas a mano)
    // tanques desmontables: aislamiento multicapa con la capa exterior de tela beta blanca (diez años con LH₂: la espuma
    // pintada de las etapas de lanzamiento no alcanza en el vacío)
    tank: (() => { const t = betaClothTextures(); t.map.repeat.set(14, 4); t.bump.repeat.set(14, 4); return new THREE.MeshStandardMaterial({ color: 0xf2f0ea, map: t.map, bumpMap: t.bump, bumpScale: 1.8, roughness: 0.84, metalness: 0 }); })(),   // (un brillo satinado de la tela con el sol rasante)
    stripe: (() => { const { c, x } = canvas(256, 32); for (let i = -2; i < 20; i++) { x.fillStyle = i % 2 ? '#1a1a1a' : '#e8b41c'; x.beginPath(); x.moveTo(i * 16, 32); x.lineTo(i * 16 + 16, 32); x.lineTo(i * 16 + 32, 0); x.lineTo(i * 16 + 16, 0); x.fill(); } const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.repeat.set(8, 1); return new THREE.MeshStandardMaterial({ map: t, roughness: 0.6 }); })(),
    // tobera: camisa de tubos regenerativos y extensión de niobio; el brillo es de cuerpo negro según el perfil de
    // temperatura (heatGlow), no un color fijo
    nozzle: (() => {
      // (sin el mapa normal: los 180 tubos de 1 cm, cruzados por las marcas del repulsado, de lejos daban un moiré de
      // tela metálica; el color y la rugosidad ya muestran la camisa de tubos)
      const t = nozzleOuterPBR();
      return new THREE.MeshStandardMaterial({ map: t.map, roughnessMap: t.orm, metalnessMap: t.orm, roughness: 1.15, metalness: 1, side: THREE.DoubleSide, emissive: 0xffffff, emissiveMap: nozzleHeatProfile(false) });
    })(),
    nozzleIn: (() => {
      const t = nozzleInnerTextures();
      // (sin el relieve de los 360 tubos: de lejos, con las marcas del repulsado, titilaba en anillos concéntricos; los
      // tubos ya se leen en el color, que con los mipmaps se promedia limpio)
      return new THREE.MeshStandardMaterial({ map: t.map, roughnessMap: t.rough, roughness: 1, metalness: 0.4, side: THREE.DoubleSide, emissive: 0xffffff, emissiveMap: nozzleHeatProfile(true) });
    })(),
    coreFace: new THREE.MeshStandardMaterial({ color: 0x3a3430, roughness: 0.85, metalness: 0.15, emissive: 0x000000, side: THREE.DoubleSide }),
  };
  microDetail(M.hull, { mode: 0, freq: 60, amp: 0.05, far: 9, rough: 0.5 });
  microDetail(M.alu, { mode: 1, freq: 260, amp: 0.05, near: 0.8, far: 5, rough: 0.6 });
  microDetail(M.darkAlu, { mode: 1, freq: 260, amp: 0.04, near: 0.8, far: 5, rough: 0.5 });
  microDetail(M.core, { mode: 2, freq: 6, amp: 0.09, near: 3, far: 22, rough: 0.5 });
  microDetail(M.gold, { mode: 2, freq: 12, amp: 0.05, near: 1.5, far: 10, rough: 0.3 });
  const nozzleHeatU = heatGlow(M.nozzle, 1), nozzleInHeatU = heatGlow(M.nozzleIn, 0.8);
  // modo eléctrico: sin flujo por la tobera, la cara del núcleo (≈ 1.150 K) irradia hacia la garganta y la entibia;
  // por dentro de la campana se ve un rojo anaranjado al fondo que se apaga en el primer tercio (más allá, sólo el
  // reflejo tenue del núcleo en la camisa de tubos)
  const throatIdleU = { value: 1 };
  { const prev = M.nozzleIn.onBeforeCompile, pk = M.nozzleIn.customProgramCacheKey.bind(M.nozzleIn);
    M.nozzleIn.onBeforeCompile = (sh, r) => {
      prev.call(M.nozzleIn, sh, r);
      sh.uniforms.uThroatIdle = throatIdleU;
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uThroatIdle;')
        .replace('#include <lights_fragment_begin>', `#ifdef USE_EMISSIVEMAP
  { float tv = vEmissiveMapUv.y;
    // (ronda 4: el resplandor del núcleo baja más por la camisa de tubos: visto de costado, por la boca se ve el
    // fondo de cada campana encendido en naranja que se apaga en rojo hacia el labio: el foco térmico de la popa)
    totalEmissiveRadiance += uThroatIdle * (vec3(1.0, 0.34, 0.07) * 3.2 * exp(-tv / 0.09) + vec3(1.0, 0.3, 0.08) * 0.75 * exp(-tv / 0.32) + vec3(0.8, 0.22, 0.06) * 0.12 * exp(-tv / 0.9)); }
#endif
#include <lights_fragment_begin>`);
    };
    M.nozzleIn.customProgramCacheKey = () => pk() + '|throatIdle';
  }
  // por fuera, el arranque de la campana (la garganta y el primer tramo de la camisa, pegados al núcleo a ≈ 1.150 K)
  // queda tibio en modo eléctrico: un rojo cereza apagado que se pierde antes del primer aro de rigidez. Desde
  // cualquier ángulo marca los ocho reactores como lo único caliente de la nave
  { const prev = M.nozzle.onBeforeCompile, pk = M.nozzle.customProgramCacheKey.bind(M.nozzle);
    M.nozzle.onBeforeCompile = (sh, r) => {
      prev.call(M.nozzle, sh, r);
      sh.uniforms.uThroatIdle = throatIdleU;
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uThroatIdle;')
        .replace('#include <lights_fragment_begin>', `#ifdef USE_EMISSIVEMAP
  { float tv = vEmissiveMapUv.y;
    totalEmissiveRadiance += uThroatIdle * (vec3(1.0, 0.15, 0.03) * 0.55 * exp(-tv / 0.09) + vec3(0.6, 0.1, 0.02) * 0.08 * exp(-tv / 0.3)); }
#endif
#include <lights_fragment_begin>`);
    };
    M.nozzle.customProgramCacheKey = () => pk() + '|throatIdleOut';
  }
  // radiadores del primario: caños de calor de potasio que salen del colector de la raíz a ≈ 850 K (apenas por encima
  // del punto de Draper) y llegan a la punta a ≈ 600 K. Al sol, la pintura blanca tapa todo; a la sombra, los caños
  // de los paneles de la raíz se ven rojo opaco, cada vez más tenues hacia la punta (el calor del modo eléctrico).
  // De lejos, cuando un caño ocupa menos de un píxel, el dibujo se promedia (fwidth: sin moiré)
  const radHeatP = { value: 0 }, radHeatS = { value: 0 };
  const radDmgU = { value: new THREE.Vector2() };
  const radGlow = (m: THREE.MeshStandardMaterial, k: number, flip: boolean, heat: { value: number }) => {
    const prev = m.onBeforeCompile, pk = m.customProgramCacheKey.bind(m), seg = { value: k }, fl = { value: flip ? 1 : 0 };
    m.onBeforeCompile = (sh, r) => {
      prev.call(m, sh, r);
      sh.uniforms.uRadHeat = heat; sh.uniforms.uRadSeg = seg; sh.uniforms.uRadFlip = fl; sh.uniforms.uRadDmg = radDmgU;
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uRadHeat; uniform float uRadSeg; uniform float uRadFlip; uniform vec2 uRadDmg;')
        .replace('#include <lights_fragment_begin>', `#ifdef USE_NORMALMAP
  {
    vec2 ruv = vNormalMapUv;
    float vr = mix(ruv.y, 1.0 - ruv.y, uRadFlip), along = (uRadSeg + vr) / 4.0;
    float T = 1.0 - 0.3 * along;                         // 850 K → 600 K (relativo a la raíz)
    float I = pow(T, 9.0);
    float x = ruv.x * 24.0, w = fwidth(x);
    float tube = 1.0 - smoothstep(0.08, 0.2, abs(fract(x) - 0.5));
    // nervios transversales (los colectores secundarios cada metro y medio): con los caños forman la rejilla que se ve
    // brillar a la sombra; de lejos, también promediados
    float yv = vr * 7.0, wy = fwidth(yv);
    float rib = 1.0 - smoothstep(0.03, 0.09, abs(fract(yv) - 0.5));
    float grid = max(tube, rib * 0.8);
    float mask = mix(0.3, 0.05 + grid, clamp(1.6 - max(w, wy) * 2.0, 0.0, 1.0));
    // colector caliente en la raíz del primer panel y los nervios de las juntas, más tibios
    mask += (1.0 - step(0.5, uRadSeg)) * (1.0 - smoothstep(0.0, 0.025, vr)) * 1.4;
    // (en la cara al sol el rojo opaco queda tapado por la luz que devuelve la pintura blanca: el ojo, y la cámara
    // expuesta para el sol, no lo ven; sin esto los paneles al sol se veían rosados)
    float shade = 1.0;
    #if NUM_DIR_LIGHTS > 0
    shade = 1.0 - smoothstep(-0.05, 0.25, dot(normal, directionalLights[0].direction)) * 0.9;
    #endif
    // la simulación registra el panel perforado y el refrigerante perdido: se pierde blancura y aparece una mancha
    float dmg = mix(uRadDmg.x, uRadDmg.y, uRadFlip);
    float pock = fract(sin(dot(floor(vNormalMapUv * vec2(37.0, 53.0)), vec2(12.9898, 78.233))) * 43758.5453);
    diffuseColor.rgb *= 1.0 - clamp(dmg * (0.55 + 0.45 * pock), 0.0, 0.25) * vec3(1.0, 0.86, 0.72);
    totalEmissiveRadiance += uRadHeat * I * mask * shade * vec3(1.0, 0.26, 0.05) * 1.25;
  }
#endif
#include <lights_fragment_begin>`);
    };
    m.customProgramCacheKey = () => pk() + '|radglow';
    return m;
  };

  // cada panel de radiador con su tono: el recubrimiento cerámico blanco se degrada con el ultravioleta y el tiempo
  const radRng = rng(905);
  // cara de cada panel: chapas de 4,5 × 2,5 m, cada una de su lote de pintura (blanco apenas distinto, alguna más
  // amarillenta por el ultravioleta), juntas con remaches, los tubos del fluido como filetes, la raíz (junto al
  // colector, más caliente) algo tostada y chorreaduras tenues a lo largo de los tubos. Cuatro variantes.
  const radFaces = Array.from({ length: 4 }, (_, vi) => {
    const W = 512, H = 1024, r = rng(1201 + vi * 17), { c, x } = canvas(W, H);
    const cols = 2, rows = 4, cw = W / cols, rh = H / rows;
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const v = 206 + r() * 22, yel = r() < 0.25 ? 6 + r() * 8 : r() * 3;
      x.fillStyle = `rgb(${v | 0},${(v - yel * 0.5) | 0},${(v - yel * 1.6) | 0})`; x.fillRect(i * cw, j * rh, cw, rh);
    }
    // tostado de la raíz (v = 0 junto al colector) y degradé suave hacia la punta
    const gr = x.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, 'rgba(120,96,60,0.22)'); gr.addColorStop(0.18, 'rgba(120,100,70,0.06)'); gr.addColorStop(1, 'rgba(90,90,96,0.05)');
    x.fillStyle = gr; x.fillRect(0, 0, W, H);
    // tubos: filete claro con su sombra
    const pitch = W / 24;
    for (let k = 0; k < 24; k++) { const cx = (k + 0.5) * pitch; x.fillStyle = 'rgba(255,255,255,0.10)'; x.fillRect(cx - 2, 0, 3, H); x.fillStyle = 'rgba(40,40,46,0.10)'; x.fillRect(cx + 1.5, 0, 2, H); }
    // chorreaduras a lo largo de algunos tubos
    for (let k = 0; k < 7; k++) { const cx = (Math.floor(r() * 24) + 0.5) * pitch + (r() - 0.5) * 6, y0 = r() * H * 0.7, L = 80 + r() * 300, g0 = x.createLinearGradient(0, y0, 0, y0 + L);
      g0.addColorStop(0, 'rgba(90,80,64,0)'); g0.addColorStop(0.3, `rgba(90,80,64,${0.06 + r() * 0.08})`); g0.addColorStop(1, 'rgba(90,80,64,0)'); x.fillStyle = g0; x.fillRect(cx - 3 - r() * 4, y0, 6 + r() * 8, L); }
    // juntas entre chapas con remaches
    x.fillStyle = 'rgba(60,62,68,0.75)';
    for (let i = 1; i < cols; i++) x.fillRect(i * cw - 2, 0, 4, H);
    for (let j = 1; j < rows; j++) x.fillRect(0, j * rh - 2, W, 4);
    x.fillStyle = 'rgba(70,72,78,0.8)';
    for (let i = 1; i < cols; i++) for (let y = 6; y < H; y += 14) x.fillRect(i * cw - 5, y, 2, 2);
    for (let j = 1; j < rows; j++) for (let xx = 6; xx < W; xx += 14) x.fillRect(xx, j * rh + 4, 2, 2);
    // marco
    x.strokeStyle = 'rgba(64,68,76,0.95)'; x.lineWidth = 10; x.strokeRect(5, 5, W - 10, H - 10);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
  });
  // (blanco algo por debajo del puro: al sol, con el barniz, los paneles se quemaban en un blanco plano)
  const radTone = (face = false) => { const m = M.rad.clone(); const k = 0.8 + radRng() * 0.1; m.color.setRGB(k, k * (0.99 + radRng() * 0.01), k * (0.96 + radRng() * 0.04));
    if (face) { m.map = radFaces[Math.floor(radRng() * 4)]; m.color.setRGB(1, 1, 1); } return m; };
  // detalle fino (cables, mangueras, pernos, pasamanos): se oculta de lejos (de más de un píxel no pasa y parpadearía)
  const fineG = new THREE.Group(); g.add(fineG);
  const fine: THREE.Object3D[] = [];
  const addFine = <T extends THREE.Object3D>(o: T) => { fineG.add(o); return o; };
  const ringAt = (x: number, r: number, tube: number, mat: THREE.Material, seg = 96) => {
    const t = new THREE.Mesh(new THREE.TorusGeometry(r, tube, 8, seg), mat); t.rotation.y = Math.PI / 2; t.position.x = x; return add(t);
  };
  const cylX = (x0: number, x1: number, r0: number, r1: number, mat: THREE.Material, seg = 48, open = true) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r0, r1, Math.abs(x0 - x1), seg, 1, open), mat);
    m.rotation.z = -Math.PI / 2; m.position.x = (x0 + x1) / 2; return add(m);       // radio superior (r0) hacia +X
  };
  const radial = (a: number) => V3(0, Math.cos(a), Math.sin(a));
  /**
   * Viga de celosía de sección triangular (como las de las grúas y las de la estación espacial): dos cordones en el
   * plano perpendicular a `up` y el tercero corrido hacia `up`, diagonales en zigzag (Warren) en las tres caras, un
   * marco transversal cada dos bahías y cartelas en los nudos de los extremos. w: lado de la sección.
   */
  const girder = (a: V, b: V, up: V, w: number, rc: number, rl: number, mat: THREE.Material, laceMat: THREE.Material = mat, bay = w * 1.1) => {
    const ax = b.clone().sub(a), L = ax.length(); ax.normalize();
    const u = up.clone().addScaledVector(ax, -up.dot(ax)).normalize(), t = new THREE.Vector3().crossVectors(ax, u), h = w * 0.866;
    const off = [t.clone().multiplyScalar(w / 2), t.clone().multiplyScalar(-w / 2), u.clone().multiplyScalar(h)];
    for (const o of off) add(strut(a.clone().add(o), b.clone().add(o), rc, mat, 6));
    const n = Math.max(1, Math.round(L / bay)), at = (i: number) => a.clone().addScaledVector(ax, L * i / n);
    for (let i = 0; i < n; i++) {
      const p0 = at(i), p1 = at(i + 1);
      for (let j = 0; j < 3; j++) { const oa = off[j], ob = off[(j + 1) % 3]; add(strut(p0.clone().add(i % 2 ? oa : ob), p1.clone().add(i % 2 ? ob : oa), rl, laceMat, 5)); }
    }
    for (let i = 0; i <= n; i += 2) { const p = at(i); for (let j = 0; j < 3; j++) add(strut(p.clone().add(off[j]), p.clone().add(off[(j + 1) % 3]), rl * 1.2, laceMat, 5)); }
    for (const p of [a, b]) for (const o of off) { const gn = new THREE.Mesh(roundedBoxGeometry(rc * 4, rc * 4, rc * 4, 1, rc * 0.6), M.darkAlu); gn.position.copy(p).add(o); add(gn); }
  };

  // ══════════════ 1 · Proa: cabina vidriada, módulo habitable y módulo de servicio ══════════════
  // casco de la cabina: nariz roma que se angosta hasta el adaptador de acople; las ventanas quedan por encima de él
  const nose: Station[] = [
    { x: 31.0, r: 3.4 }, { x: 31.5, r: 3.0, top: 2.45 }, { x: 33.0, r: 2.3, top: 1.3 }, { x: 34.5, r: 1.7, top: 1.15 },
    { x: 35.4, r: 1.2, top: 0.95 }, { x: 35.62, r: 0.98, top: 0.86 }, { x: 35.66, r: 0.86, kz: 1 },
  ];
  const noseHull = add(new THREE.Mesh(loft(nose, 64, 1), M.hull));
  // cúpula de la cabina: la MISMA bóveda del interior (cockpit/albatrosCanopy.ts), así las ventanas coinciden por
  // construcción. La piel es el casco convexo de muestras de la bóveda y de unos pies hundidos en la nariz y en el módulo
  // habitable (carenado que la funde con el casco); las caras que caen sobre una ventana pasan a ser el vidrio (por ahí
  // se ve el interior). Los pies están por debajo del umbral y detrás del arco del techo: no tapan ningún vidrio
  {
    const pts: V[] = [];
    const xs = xSamples(48, 0.08);
    for (const x of xs) pts.push(...sectionRow(x, 72));   // (paso ≈ 4 cm: el escalón del borde queda bajo los perfiles)
    for (const x of xs) for (const s of [1, -1]) pts.push(V3(x, s * section(x).Y, CANOPY.z0 - 0.35));
    const feet = [V3(-1.9, 0.95, -0.5), V3(-1.9, -0.95, -0.5), V3(-1.9, 0.75, 0.4), V3(-1.9, -0.75, 0.4), V3(-1.9, 0, 0.62)];
    const hullPts = [...pts.map(p => p.clone().add(EYE)), ...feet.map(p => p.clone().add(EYE))];
    const hull = new ConvexGeometry(hullPts);   // (ya viene sin índices)
    const pos = hull.attributes.position as THREE.BufferAttribute, keep: number[] = [], glass: number[] = [];
    const onShell = (q: V) => Math.abs(shellF(q) - 1) < 0.03;
    for (let i = 0; i < pos.count; i += 3) {
      const tri = [0, 1, 2].map(j => V3(pos.getX(i + j), pos.getY(i + j), pos.getZ(i + j)));
      const loc = tri.map(q => q.clone().sub(EYE));
      const cen = loc[0].clone().add(loc[1]).add(loc[2]).multiplyScalar(1 / 3);
      (loc.every(onShell) && paneOf(cen) ? glass : keep).push(...tri.flatMap(v => [v.x, v.y, v.z]));
    }
    // normales lisas sobre la bóveda (la del gradiente de la superficie); en el carenado, suavizadas salvo en las aristas
    // de más de 35° (las caras grandes del casco convexo se veían como planos sueltos)
    const smooth = (arr: number[]) => {
      const g1 = new THREE.BufferGeometry(); g1.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
      const g0 = toCreasedNormals(g1, 35 * Math.PI / 180);
      const p = g0.attributes.position as THREE.BufferAttribute, n = g0.attributes.normal as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) { const q = V3(p.getX(i), p.getY(i), p.getZ(i)).sub(EYE); if (Math.abs(shellF(q) - 1) < 0.02 && q.z > CANOPY.z0 + 0.01) { const sn = shellNormal(q); n.setXYZ(i, sn.x, sn.y, sn.z); } }
      return g0;
    };
    const dome = smooth(keep);
    const uv = new Float32Array((keep.length / 3) * 2); for (let i = 0; i < keep.length / 3; i++) { uv[i * 2] = keep[i * 3 + 1] * 0.5; uv[i * 2 + 1] = (keep[i * 3] + keep[i * 3 + 2]) * 0.5; }
    dome.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    const domeMat = M.hull.clone(); domeMat.side = THREE.DoubleSide;
    add(new THREE.Mesh(dome, domeMat));
    // vidrios (capa propia: la escena dibuja el interior de la cabina a través de ellos)
    const gm = add(new THREE.Mesh(smooth(glass), M.glass)); gm.layers.set(GLASS_LAYER); gm.renderOrder = 10;
  }
  // marcos de las ventanas por fuera: los mismos arcos, rieles, umbrales y nervio del interior, como perfiles
  // extruidos chatos apoyados sobre la piel (cara ancha contra el vidrio y el casco, cantos biselados), no tubos sueltos.
  // Cada miembro termina en otro: los rieles y umbrales nacen del arco del techo y mueren en el del parabrisas, el nervio
  // va de arco a arco y los dos arcos bajan por la pared hasta hundirse en el carenado. En cada encuentro, un nodo
  // fundido chato tapa la unión (como en el interior). Cubren también el escalón de la grilla en el borde de los vidrios
  {
    const F = canopyFrames();
    const member = (loc: V[], w: number, d: number) => {
      const path = new THREE.CurvePath<V>(); path.add(new THREE.CatmullRomCurve3(loc.map(q => q.clone().add(EYE)), false, 'centripetal'));
      const geo = sweepMember(path, { width: () => w, depth: () => d, inward: p => shellNormal(p.clone().sub(EYE)), innerRatio: 0.7 });
      add(new THREE.Mesh(geo, M.graphite));
    };
    const node = (q: V, r: number) => add(new THREE.Mesh(castNode(q.clone().add(EYE), shellNormal(q), r, 0.32), M.graphite));
    // el arco del parabrisas: de pared a pared por arriba, hasta 25 cm bajo el ecuador (dentro del carenado)
    const archOut: V[] = []; for (let i = 0; i <= 96; i++) { const psi = -0.6 + (Math.PI + 1.2) * i / 96, q = archPoint(psi); if (q.z > CANOPY.z0 - 0.25) archOut.push(q); }
    member(archOut, 0.15, 0.05);
    // el del techo, del mismo modo: sección completa de pared a pared
    const foot = (sd: number) => [0.25, 0.12].map(dz => surfAtZ(CANOPY.xa, CANOPY.z0 - dz, sd));
    member([...foot(1), ...sectionRow(CANOPY.xa, 72), ...foot(-1).reverse()], 0.12, 0.045);
    for (const r of [...F.rails, ...F.sills]) member(r, 0.1, 0.04);
    member(F.spine, 0.08, 0.035);
    // nodos: rieles y umbrales en sus dos arcos, el nervio en los suyos
    for (const r of [...F.rails, ...F.sills]) { node(r[0], 0.1); node(r[r.length - 1], 0.11); }
    node(F.spine[0], 0.08); node(F.apex, 0.09);
  }
  // adaptador de acople en la proa (anillo con pétalos guía) y luces de aproximación
  cylX(36.0, 35.6, 0.8, 0.86, M.gold, 40, false);
  ringAt(35.98, 0.72, 0.05, M.alu, 48);
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2 + Math.PI / 2, d = radial(a);
    const pet = new THREE.Mesh(roundedBoxGeometry(0.06, 0.32, 0.42, 2, 0.02), M.alu); pet.position.set(36.1, 0, 0).addScaledVector(d, 0.62);
    pet.quaternion.setFromUnitVectors(V3(0, 1, 0), d); add(pet);
  }
  // módulo habitable (tela beta) con anillos de unión y radiadores de cabina adosados a los flancos
  cylX(31.0, 22.6, 3.42, 3.42, M.beta, 72);
  for (const x of [31.0, 28.2, 25.4, 22.6]) ringAt(x, 3.44, 0.06, M.alu);
  for (const s of [1, -1]) {
    // paneles curvos de ±50° alrededor de cada costado (y = ±): 2 × 7,8 m × 6 m de arco
    const geo = new THREE.CylinderGeometry(3.47, 3.47, 7.8, 24, 1, true, (s > 0 ? 0 : Math.PI) + Math.PI / 2 - 0.87, 1.74);
    const m = new THREE.Mesh(geo, M.rad); m.rotation.z = -Math.PI / 2; m.position.x = 26.8; add(m);
  }
  // nombre de la nave sobre el habitáculo, en los dos costados (arriba de los radiadores)
  {
    const lbl = decalTexture([{ text: 'ALBATROS', size: 150, color: '#1d2836', weight: 800 }, { text: 'ECL-2  ·  LARGA DISTANCIA', size: 56, color: '#2a3442', weight: 700 }], 2048, 320);
    const mat = new THREE.MeshStandardMaterial({ map: lbl, transparent: true, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2 });
    for (const s of [1, -1]) add(new THREE.Mesh(decalStrip(23.6, 30.0, s, 3.5, 0.34, 1.12), mat));
  }
  // módulo de servicio octogonal y su unión cónica al habitáculo
  add(new THREE.Mesh(loft([{ x: 22.1, r: 3.15 }, { x: 22.6, r: 3.42 }], 72), M.hull));   // (secciones de popa a proa: si no, las normales quedan hacia adentro)
  { const sm = new THREE.Mesh(new THREE.CylinderGeometry(3.15, 3.15, 3.6, 8, 1, false), M.hull); sm.rotation.z = -Math.PI / 2; sm.rotation.x = Math.PI / 8; sm.position.x = 20.3; add(sm); }
  ringAt(22.1, 3.12, 0.05, M.darkAlu, 8); ringAt(18.5, 3.12, 0.05, M.darkAlu, 8);
  cylX(18.5, 18.2, 2.9, 2.85, M.darkAlu, 48, false);   // mamparo trasero con el aro donde toman los puntales del adaptador
  ringAt(18.25, 2.85, 0.07, M.darkAlu, 48);
  // radiadores de cabina y de los criorrefrigeradores (hasta ≈ 230 kW a 295 K cerca de la Tierra): dos alas fijas de
  // 9 × 40 m arriba y abajo del módulo de servicio, en el plano y = 0 (de canto al Sol con la popa hacia él); con los
  // paneles adosados al habitáculo suman ≈ 760 m² de planta. Cuatro paneles de 10 m por ala, con su colector en la raíz
  for (const s of [1, -1]) {
    const x0 = 18.6, x1 = 27.6, z0 = 3.5, span = 40;
    for (let k = 0; k < 4; k++) { const pan = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, 0.06, span / 4 - 0.12), radTone(true)); pan.position.set((x0 + x1) / 2, 0, s * (z0 + span / 8 + k * span / 4)); add(pan); }
    for (let k = 0; k <= 4; k++) add(strut(V3(x0, 0, s * (z0 + k * span / 4)), V3(x1, 0, s * (z0 + k * span / 4)), k === 0 ? 0.1 : 0.05, k === 0 ? M.gold : M.darkAlu));
    for (const x of [x0, x1]) add(strut(V3(x, 0, s * 3.0), V3(x, 0, s * (z0 + span)), 0.06, M.alu));
    // tornapuntas de raíz, del lado de la espina (en el plano de los paneles los atravesarían)
    add(strut(V3(x0, 0.15, s * 3.0), V3(x0 + 3, 0.15, s * (z0 + 12)), 0.05, M.graphite)); add(strut(V3(x1, 0.15, s * 3.0), V3(x1 - 3, 0.15, s * (z0 + 12)), 0.05, M.graphite));
    // espina: viga de celosía de 0,7 m de alto (y = ±0,35) a media cuerda, empotrada en el módulo de servicio; los paneles
    // y sus largueros cuelgan de ella (40 m en voladizo no se sostienen con dos rieles). Se desplegó una sola vez, al armar
    // la nave en órbita
    const xm = (x0 + x1) / 2;
    // (toda de un lado del plano de los paneles, que se atornillan a su cordón bajo)
    const yHi = (f: number) => 0.12 + 0.75 * (1 - 0.6 * f);
    add(strut(V3(xm - 0.5, 0.12, s * 2.9), V3(xm - 0.5, 0.12, s * (z0 + span)), 0.07, M.graphite));
    add(strut(V3(xm - 0.5, yHi(0), s * 2.9), V3(xm - 0.5, yHi(1), s * (z0 + span)), 0.07, M.graphite));
    for (let k = 0; k < 16; k++) {
      const za = z0 + (k / 16) * span, zb = z0 + ((k + 1) / 16) * span;
      add(strut(V3(xm - 0.5, yHi(k / 16), s * za), V3(xm - 0.5, 0.12, s * zb), 0.025, M.alu, 6));
      add(strut(V3(xm - 0.5, yHi(k / 16), s * za), V3(xm - 0.5, 0.12, s * za), 0.025, M.alu, 6));
    }
    const sock = new THREE.Mesh(roundedBoxGeometry(1.4, 1.0, 0.5, 2, 0.06), M.darkAlu); sock.position.set(xm - 0.5, 0.45, s * 3.0); add(sock);
  }
  // adaptador entre el módulo de servicio y la cúpula del tanque central: 16 puntales
  for (let k = 0; k < 16; k++) { const a = (k / 16) * Math.PI * 2, b = a + Math.PI / 16; add(strut(V3(18.25, 0, 0).addScaledVector(radial(a), 2.85), V3(SKIRT_F[1], 0, 0).addScaledVector(radial(b), CORE_R + 0.06), 0.07, M.alu)); }

  // ══════════════ 2 · Tanque central estructural y cuna de los tanques desmontables ══════════════
  const coreSt: Station[] = [
    { x: CORE_X0, r: 0.02 }, { x: 17.8, r: 1.96 }, { x: 17.35, r: 3.51 }, { x: 16.6, r: 4.44 }, { x: 15.8, r: CORE_R },
    { x: -13.4, r: CORE_R }, { x: -14.5, r: 4.44 }, { x: -15.4, r: 3.51 }, { x: -15.85, r: 1.96 }, { x: CORE_X1, r: 0.02 },
  ];
  const coreTank = add(new THREE.Mesh(loft(coreSt.slice().reverse(), 72, 6), M.core));   // de popa a proa (normales hacia afuera)
  for (let x = 13.6; x > -12; x -= 3.6) ringAt(x, CORE_R + 0.02, 0.035, M.darkAlu);   // flejes
  {
    const lbl = decalTexture([{ text: 'LH₂  ·  TANQUE CENTRAL', size: 120, color: '#2a3442', weight: 800 }, { text: '160 t  ·  NO PERFORAR', size: 56, color: '#8a2a1a', weight: 700 }], 2048, 320);
    const mat = new THREE.MeshStandardMaterial({ map: lbl, transparent: true, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2 });
    for (const s of [1, -1]) add(new THREE.Mesh(decalStrip(3.0, 11.0, s, CORE_R + 0.03, 0.22, 0.4), mat));   // entre el cuadro del medio y el de proa, lejos de los caños de enfriamiento
  }
  // criorrefrigeradores (Brayton inverso, 3,5 kW a 20 K): cuatro unidades sentadas sobre los rayos del cuadro de proa
  // (entre el tanque central y los desmontables), con la línea fría al faldón del tanque, el caño de enfriamiento
  // distribuido a lo largo de él y la línea del calor al módulo de servicio (lo rechazan las alas de cabina)
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2, d = radial(a), rU = 6.0, xU = FRAMES[0] + 0.62;
    const u = cylX(xU + 0.6, xU - 0.6, 0.42, 0.42, M.gold, 20, false); u.position.addScaledVector(d, rU);
    const head = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.5, 14), M.alu); head.rotation.z = Math.PI / 2; head.position.set(xU + 0.85, 0, 0).addScaledVector(d, rU); add(head);
    // asiento: dos patas sobre el rayo del cuadro
    for (const dx of [-0.35, 0.35]) add(strut(V3(xU + dx, 0, 0).addScaledVector(d, rU - 0.35), V3(FRAMES[0], 0, 0).addScaledVector(d, rU - 0.35 + Math.abs(dx) * 0.6), 0.06, M.darkAlu));
    add(strut(V3(xU + 1.1, 0, 0).addScaledVector(d, rU), V3(15.5, 0, 0).addScaledVector(d, CORE_R + 0.07), 0.05, M.gold));
    add(strut(V3(15.5, 0, 0).addScaledVector(d, CORE_R + 0.07), V3(-13.0, 0, 0).addScaledVector(d, CORE_R + 0.07), 0.04, M.gold, 8));
    const e = radial(a + Math.PI / 16), h0 = V3(xU + 0.3, 0, 0).addScaledVector(d, rU + 0.4), h1 = V3(SKIRT_F[1], 0, 0).addScaledVector(e, CORE_R + 0.3), h2 = V3(18.25, 0, 0).addScaledVector(e, 3.0);
    add(strut(h0, h1, 0.045, M.alu, 8)); add(strut(h1, h2, 0.045, M.alu, 8));
  }
  // faldones del tanque central (cilindros de aluminio–litio en la unión domo–cilindro, como en las etapas): el de proa
  // recibe el adaptador del módulo de servicio y el de popa la celosía, el colector y los criorrefrigeradores no
  for (const [xa, xb] of [SKIRT_F, SKIRT_A]) { cylX(Math.max(xa, xb), Math.min(xa, xb), CORE_R + 0.06, CORE_R + 0.06, M.darkAlu, 72, true); ringAt(xa, CORE_R + 0.07, 0.08, M.alu); ringAt(xb, CORE_R + 0.07, 0.08, M.alu); }
  // cuadros de la cuna: anillo interior abrazado al tanque por una banda con doce ménsulas y rayos en voladizo entre tanque
  // y tanque. La cuna es ABIERTA hacia afuera (sin anillo exterior): cada tanque se suelta saliendo derecho entre sus dos
  // rayos; las puntas de los rayos quedan unidas a lo largo por los largueros exteriores, que no cruzan ese camino
  // receptáculos fijos de llenado (tanque central e hidracina), donde los pone la interfaz de servicio: el del central en
  // un trípode sobre el aro del faldón de proa; el de hidracina en el costado de estribor del módulo de servicio
  for (const port of serviceInterface('albatros', { tankSlots: [] }).ports) {
    placeReceptacle(g, port);
    if (port.tank === 'core') {
      const bx = port.p[0] - port.standoff, by = port.p[1];
      for (const [z, x1] of [[0.26, 16.75], [-0.26, 16.75], [0, 16.35]] as const)
        add(strut(V3(bx + 0.02, by - 0.22, z * 0.9), V3(x1, CORE_R + 0.1, z * 1.6), 0.045, M.darkAlu));
    }
  }
  const spokeAng = (k: number) => (k / 12) * Math.PI * 2;
  const tankAng = (k: number) => spokeAng(k) + Math.PI / 12;
  for (const x of FRAMES) {
    ringAt(x, IN_R, 0.16, M.alu);
    cylX(x + 0.3, x - 0.3, CORE_R + 0.04, CORE_R + 0.04, M.darkAlu, 72, true);
    for (let k = 0; k < 12; k++) { const br = new THREE.Mesh(roundedBoxGeometry(0.5, 0.36, 0.22, 2, 0.04), M.darkAlu); br.position.set(x, 0, 0).addScaledVector(radial(spokeAng(k)), CORE_R + 0.18); br.quaternion.setFromUnitVectors(V3(0, 1, 0), radial(spokeAng(k))); add(br); }
    for (let k = 0; k < 12; k++) {
      const d = radial(spokeAng(k));
      add(strut(V3(x, 0, 0).addScaledVector(d, IN_R), V3(x, 0, 0).addScaledVector(d, OUT_R), 0.1, M.alu));
      const fit = new THREE.Mesh(roundedBoxGeometry(0.42, 0.34, 0.34, 2, 0.05), M.darkAlu); fit.position.set(x, 0, 0).addScaledVector(d, OUT_R); add(fit);
    }
  }
  // largueros entre cuadros (a la altura del anillo interior y del exterior) y diagonales: el camino del empuje
  for (let k = 0; k < 12; k += 1) {
    const d = radial(spokeAng(k));
    for (let f = 0; f < FRAMES.length - 1; f++) {
      const xa = FRAMES[f], xb = FRAMES[f + 1];
      if (k % 3 === 0) add(strut(V3(xa, 0, 0).addScaledVector(d, IN_R), V3(xb, 0, 0).addScaledVector(d, IN_R), 0.12, M.graphite));
      // largueros exteriores: vigas de celosía de 0,9 m con el tercer cordón hacia afuera (lejos del camino de salida
      // de los tanques: a 13,4 m del eje, los tanques vecinos pasan a más de 3 m)
      girder(V3(xa - 0.25, 0, 0).addScaledVector(d, OUT_R), V3(xb + 0.25, 0, 0).addScaledVector(d, OUT_R), d, 0.9, 0.055, 0.028, M.alu, M.graphite);
      if (k % 3 === 0) add(strut(V3(xa, 0, 0).addScaledVector(d, IN_R), V3(xb, 0, 0).addScaledVector(d, OUT_R), 0.06, M.graphite));
    }
  }
  for (let k = 0; k < 12; k += 3) { const d = radial(spokeAng(k)); add(strut(V3(SKIRT_F[0], 0, 0).addScaledVector(d, CORE_R + 0.08), V3(FRAMES[0], 0, 0).addScaledVector(d, IN_R), 0.12, M.graphite)); add(strut(V3(SKIRT_A[0], 0, 0).addScaledVector(d, CORE_R + 0.08), V3(FRAMES[2], 0, 0).addScaledVector(d, IN_R), 0.12, M.graphite)); }
  // colector anular a popa: recoge el LH₂ de los desmontables y, por cuatro caños desde la salida del domo, del central;
  // cuelga del faldón de popa
  ringAt(-15.6, COLL_R, 0.17, M.gold);
  for (let k = 0; k < 4; k++) {
    const d = radial(spokeAng(k * 3)), e = d;
    add(strut(V3(-15.6, 0, 0).addScaledVector(d, COLL_R), V3(SKIRT_A[1], 0, 0).addScaledVector(d, CORE_R + 0.06), 0.06, M.alu));
    add(strut(V3(CORE_X1 - 0.15, 0, 0), V3(-15.6, 0, 0).addScaledVector(e, COLL_R), 0.1, M.gold, 12));
  }
  { const sump = cylX(CORE_X1 + 0.05, CORE_X1 - 0.35, 0.35, 0.3, M.darkAlu, 20, false); void sump; }

  // tanques desmontables: cápsula, bandas de agarre con cierres en cada cuadro, acople de la línea de LH₂ a popa
  const dropTanks: THREE.Group[] = [];
  // gas residual que se ventea por el acople de popa durante la purga de la liberación
  const puffMat = new THREE.SpriteMaterial({ map: (() => { const { c, x } = canvas(64, 64), gr = x.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(240,246,255,0.9)'); gr.addColorStop(0.5, 'rgba(220,232,245,0.35)'); gr.addColorStop(1, 'rgba(220,232,245,0)'); x.fillStyle = gr; x.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })(), transparent: true, depthWrite: false, opacity: 0 });
  const puffs: THREE.Sprite[] = [];
  // venteo continuo de la válvula de alivio de cada tanque: se ve sólo cuando el LH₂ hierve de verdad
  const ventMat = new THREE.SpriteMaterial({ map: (() => { const { c, x } = canvas(64, 64), gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(225,240,255,0.85)'); gr.addColorStop(0.45, 'rgba(190,220,255,0.25)'); gr.addColorStop(1, 'rgba(190,220,255,0)');
    x.fillStyle = gr; x.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, opacity: 0 });
  const vents: THREE.Sprite[] = [];
  // escarcha en los pasamuros fríos de la válvula de alivio (depósito criogénico, no condensación atmosférica)
  const frostMat = new THREE.MeshStandardMaterial({ color: 0xdfe9f2, roughness: 0.95, metalness: 0, transparent: true, opacity: 0, depthWrite: false });
  const frosts: THREE.Mesh[] = [];
  {
    const len = TANK_X0 - TANK_X1, body = new THREE.CapsuleGeometry(TANK_R, len - 2 * TANK_R, 8, 40);
    // banda ceñida (2,60 m): los rayos de los cuadros pasan a 2,62 m del eje del tanque, y al soltarlo se aleja de ellos
    const band = new THREE.CylinderGeometry(TANK_R + 0.03, TANK_R + 0.03, 0.45, 40, 1, true);
    // cada tanque viene de un depósito y tiene su edad: la tela beta amarillea con el ultravioleta, el brazo deja raspones
    const ORIG = ['DEP. TIERRA–LUNA', 'DEP. TIERRA–LUNA', 'DEP. SOL–MARTE', 'DEP. JÚPITER–CALISTO', 'DEP. SATURNO–TITÁN', 'DEP. NEPTUNO–TRITÓN'];
    const tr = rng(311);
    const ids = Array.from({ length: 12 }, (_, i) => decalTexture([{ text: `T-${String(i + 1).padStart(2, '0')}`, size: 170, color: '#1f2a38', weight: 800 }, { text: `LH₂ · 46 t · ${ORIG[Math.floor(tr() * ORIG.length)]}`, size: 46, color: '#8a2a1a', weight: 700 }], 1024, 280));
    const tankMats = Array.from({ length: 12 }, (_, i) => {
      const m = M.tank.clone(), age = tr(); m.color.setRGB(1.04 - 0.06 * age, 1.03 - 0.11 * age, 1.02 - 0.24 * age);   // (más variación entre tanques: cada uno de su depósito y su edad)
      // (sin el relieve de la trama: en los domos las columnas de la textura convergen al polo y el relieve hacía un
      // moiré en abanico; el arrugado de la manta lo da el microrrelieve, que se apaga con la distancia)
      const sk = tankSkin().clone(); sk.offset.set((i * 5) % 12 / 12 + 0.04, 0); m.map = sk; m.bumpMap = null;
      // acolchado de las mantas (relieve de frecuencia baja: de lejos cada manta toma su degradé con el sol rasante)
      const nq = tankQuilt().clone(); nq.offset.copy(sk.offset); m.normalMap = nq; m.normalScale.set(0.9, 0.9);
      microDetail(m, { mode: 2, freq: 3, amp: 0.05, near: 2, far: 14, rough: 0.35 }); return m;
    });
    const scuffTex = (() => {
      const { c, x } = canvas(256, 256), r = rng(19);
      for (let k = 0; k < 60; k++) { const px = 128 + (r() - 0.5) * 150, py = 128 + (r() - 0.5) * 150, rr = 4 + r() * 22, g0 = x.createRadialGradient(px, py, 0, px, py, rr); g0.addColorStop(0, `rgba(70,60,48,${0.15 + r() * 0.25})`); g0.addColorStop(1, 'rgba(70,60,48,0)'); x.fillStyle = g0; x.fillRect(0, 0, 256, 256); }
      for (let k = 0; k < 14; k++) { x.strokeStyle = `rgba(60,55,50,${0.2 + r() * 0.3})`; x.lineWidth = 1 + r() * 2; const px = 60 + r() * 140, py = 60 + r() * 140; x.beginPath(); x.moveTo(px, py); x.lineTo(px + (r() - 0.5) * 70, py + (r() - 0.5) * 20); x.stroke(); }
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
    })();
    const CAP = 0.85;   // casquete de manta dorada: hasta ≈ 49° del polo (cubre las conexiones del domo y su soporte)
    const domeCap = new THREE.SphereGeometry(TANK_R + 0.014, 40, 10, 0, Math.PI * 2, 0, CAP);
    // (coordenadas de textura proyectadas sobre el plano del polo: con las de la esfera, la lámina arrugada convergía
    // al polo en un abanico de rayas; así cada casquete muestra las mantas parejas)
    { const p = domeCap.attributes.position, uv = domeCap.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / TANK_R * 0.7 + 0.5, p.getZ(i) / TANK_R * 0.7 + 0.5); uv.needsUpdate = true; }
    const domeLip = new THREE.TorusGeometry(TANK_R * Math.sin(CAP), 0.035, 6, 48);
    const raceGeo = new THREE.BoxGeometry(1, 0.1, 0.2), jBoxGeo = roundedBoxGeometry(0.55, 0.22, 0.4, 2, 0.03), passGeo = roundedBoxGeometry(0.3, 0.2, 0.3, 2, 0.03);
    const valveBoxGeo = roundedBoxGeometry(0.6, 0.4, 0.5, 2, 0.04), teeGeo = new THREE.CylinderGeometry(0.05, 0.05, 0.7, 10);
    const scuffMat = new THREE.MeshStandardMaterial({ map: scuffTex, transparent: true, opacity: 0.55, depthWrite: false, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -3 });
    for (let slot = 0; slot < 12; slot++) {
      const k = TANK_ORDER[slot], a = tankAng(k), d = radial(a);
      const t = new THREE.Group(); t.position.set((TANK_X0 + TANK_X1) / 2, 0, 0).addScaledVector(d, RING_R);
      const m = new THREE.Mesh(body, tankMats[k]); m.rotation.z = Math.PI / 2; t.add(m);
      // raspones alrededor del agarre (un parche cilíndrico pegado a la manta)
      { const th = Math.PI / 2 - a, scuff = new THREE.Mesh(new THREE.CylinderGeometry(TANK_R + 0.012, TANK_R + 0.012, 2.4, 12, 1, true, th - 0.42, 0.84), scuffMat);
        scuff.rotation.z = Math.PI / 2; scuff.position.x = TANK_GRIP_X - t.position.x - 0.4; t.add(scuff); }
      for (const x of FRAMES) {
        const lx = x - t.position.x;
        const b = new THREE.Mesh(band, M.stripe); b.rotation.z = Math.PI / 2; b.position.x = lx; t.add(b);
        // dos cierres por banda, hacia los rayos vecinos del cuadro
        for (const s of [1, -1]) {
          // el cierre motorizado es de la cuna (queda en la nave y abre); en la banda del tanque va la placa donde traba
          // (placa fina contra la banda; el cierre, montado en el rayo, apenas más afuera: al soltarse, la placa sale derecho
          // hacia afuera sin rozarlo)
          const side = radial(a + s * Math.PI / 2), q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(V3(1, 0, 0), d, side));
          // (angosto en el sentido de salida: el del tanque vecino, sobre el mismo rayo, queda girado 30° y su esquina no
          // puede invadir el camino de este; verificado con un barrido de rayos sobre el modelo)
          // (cada cierre ocupa sólo su lado del rayo: 2,62…2,715 m del eje del tanque, con el rayo a 2,718)
          const latch = new THREE.Mesh(roundedBoxGeometry(0.5, 0.12, 0.095, 2, 0.015), M.darkAlu);
          latch.position.set(x, 0, 0).addScaledVector(d, RING_R).addScaledVector(side, TANK_R + 0.0975); latch.quaternion.copy(q); add(latch);
          const striker = new THREE.Mesh(roundedBoxGeometry(0.4, 0.12, 0.03, 2, 0.008), M.alu); striker.position.set(lx, 0, 0).addScaledVector(side, TANK_R + 0.02); striker.quaternion.copy(q); t.add(striker);
        }
      }
      // acople de la línea a popa, hacia el colector
      // acople de rotura seca: la mitad del tanque (un muñón corto) se va con él; la otra mitad y la línea al colector
      // son de la nave (si la línea fuera del tanque, al soltarlo la arrastraría contra el anillo de pliegue)
      const cpl = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.25, 16), M.alu); cpl.rotation.z = Math.PI / 2; cpl.position.set(TANK_X1 - t.position.x - 0.125, 0, 0); t.add(cpl);
      { const half = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.2, 16), M.darkAlu); half.rotation.z = Math.PI / 2; half.position.set(TANK_X1 - 0.35, 0, 0).addScaledVector(d, RING_R); add(half);
        add(strut(V3(TANK_X1 - 0.45, 0, 0).addScaledVector(d, RING_R), V3(-15.6, 0, 0).addScaledVector(d, COLL_R), 0.1, M.gold)); }
      // agarre normalizado para el brazo robótico del depósito: placa, perno con leva y blanco de alineación (cruz blanca
      // sobre fondo negro en un mástil, que la cámara del brazo centra al acercarse). Va hacia proa, entre el rótulo y la
      // banda delantera: acoplada la nave, es el extremo que da al depósito y el único al que llega su brazo
      {
        const q = new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), d), base = V3(TANK_GRIP_X - t.position.x, 0, 0).addScaledVector(d, TANK_R);
        const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.46, 0.08, 20), M.darkAlu); plate.position.copy(base).addScaledVector(d, 0.04); plate.quaternion.copy(q); t.add(plate);
        // acople de LH₂ en la placa, hacia proa del perno: el puerto de carga del tanque (ship/service.ts); la misma
        // conexión con que el brazo lo cambia sirve para llenarlo en la cuna
        { const cp = gripCoupler(V3(1, 0, 0).applyQuaternion(q.clone().invert())); cp.position.copy(base).addScaledVector(d, 0.08); cp.quaternion.copy(q); t.add(cp); }
        const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.5, 10), M.alu); pin.position.copy(base).addScaledVector(d, 0.3); pin.quaternion.copy(q); t.add(pin);
        const cam = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8), M.alu); cam.position.copy(base).addScaledVector(d, 0.56); t.add(cam);
        const tb = base.clone().add(V3(-0.8, 0, 0));
        t.add(strut(tb, tb.clone().addScaledVector(d, 0.4), 0.03, M.alu));
        const tgt = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.04, 0.5), M.black); tgt.position.copy(tb).addScaledVector(d, 0.42); tgt.quaternion.copy(q); t.add(tgt);
        const white = new THREE.MeshBasicMaterial({ color: 0xe8e8e8 });
        for (const [w, h] of [[0.4, 0.06], [0.06, 0.4]]) { const bar = new THREE.Mesh(new THREE.BoxGeometry(w, 0.02, h), white); bar.position.copy(tgt.position).addScaledVector(d, 0.025); bar.quaternion.copy(q); t.add(bar); }
      }
      // canaleta de los sensores del tanque (nivel, temperatura, presión) a lo largo de un costado, con sus cajas de
      // conexión, los pasacables a los domos y un par de cajas de válvulas de venteo: rompe la cápsula lisa y da la
      // escala (cada caja mide como una valija). A 50° del frente: lejos del camino de los rayos al soltarse
      {
        const ph = 50 * Math.PI / 180, side = radial(a + Math.PI / 2), rd = d.clone().multiplyScalar(Math.cos(ph)).addScaledVector(side, Math.sin(ph));
        const qd = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(V3(1, 0, 0), rd, new THREE.Vector3().crossVectors(V3(1, 0, 0), rd)));
        const half = (TANK_X0 - TANK_X1) / 2 - TANK_R - 0.5;
        const duct = new THREE.Mesh(raceGeo, M.darkAlu); duct.scale.x = 2 * half; duct.position.copy(rd).multiplyScalar(TANK_R + 0.08); duct.quaternion.copy(qd); t.add(duct);
        for (let j = 0; j < 6; j++) {
          const lx = -half + 1.4 + j * (2 * half - 2.8) / 5;
          const jb = new THREE.Mesh(jBoxGeo, j % 3 === 1 ? M.gold : M.darkAlu); jb.position.set(lx, 0, 0).addScaledVector(rd, TANK_R + 0.19); jb.quaternion.copy(qd); t.add(jb);
        }
        for (const s of [1, -1]) { const pb = new THREE.Mesh(passGeo, M.alu); pb.position.set(s * (half + 0.15), 0, 0).addScaledVector(rd, TANK_R - 0.02); pb.quaternion.copy(qd); t.add(pb); }
        // del otro lado, a −40°: la caja de la válvula de alivio con su caño de venteo hacia afuera (empuje nulo: en T)
        const rv = d.clone().multiplyScalar(Math.cos(-0.7)).addScaledVector(side, Math.sin(-0.7));
        const vb = new THREE.Mesh(valveBoxGeo, M.darkAlu); vb.position.set(half - 2.2, 0, 0).addScaledVector(rv, TANK_R + 0.2); vb.quaternion.setFromUnitVectors(V3(0, 1, 0), rv); t.add(vb);
        const tee = new THREE.Mesh(teeGeo, M.alu); tee.position.set(half - 2.2, 0, 0).addScaledVector(rv, TANK_R + 0.52); tee.rotation.z = Math.PI / 2; t.add(tee);
        const vent = new THREE.Sprite(ventMat); vent.position.copy(tee.position).addScaledVector(rv, 0.09); vent.scale.setScalar(0.4); vent.visible = false; t.add(vent); vents.push(vent);
        const frost = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), frostMat); frost.position.copy(vb.position).addScaledVector(rv, 0.12); t.add(frost); frosts.push(frost);
      }
      // rótulo hacia afuera
      const lbl = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 1.75), new THREE.MeshStandardMaterial({ map: ids[k], transparent: true, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2 }));
      // (el «arriba» del texto hacia el +Z de la nave: con d × X a secas, en los tanques de babor el rótulo quedaba cabeza
      // abajo y «T-01» se leía «10-T»; para darlo vuelta sin mostrar el revés, el texto corre hacia popa)
      // (verificado en captura: con la condición negada los rótulos del flanco quedan girados 180°)
      { const up = new THREE.Vector3().crossVectors(d, V3(1, 0, 0)), flip = up.z < -1e-3 || (Math.abs(up.z) <= 1e-3 && up.y < 0);
        lbl.position.set(4.0, 0, 0).addScaledVector(d, TANK_R + 0.02);
        lbl.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(V3(flip ? -1 : 1, 0, 0), flip ? up.negate() : up, d)); }
      t.add(lbl);
      t.userData.base = t.position.clone(); t.userData.dir = d.clone();
      const puff = new THREE.Sprite(puffMat); puff.position.set(TANK_X1 - t.position.x - 0.9, 0, 0).addScaledVector(d, -0.6); puff.scale.setScalar(2.2); puff.visible = false; t.add(puff); puffs.push(puff);
      // casquetes de manta dorada en los dos domos (la lámina aluminizada al desnudo sobre las conexiones, como en los
      // tanques de las sondas) con la brida de llenado y venteo en la punta de proa
      { const half = (TANK_X0 - TANK_X1) / 2, cc = half - TANK_R;
        for (const s of [1, -1]) {
          const cap = new THREE.Mesh(domeCap, M.gold); cap.position.x = s * cc; cap.rotation.z = -s * Math.PI / 2; t.add(cap);
          const lip = new THREE.Mesh(domeLip, M.darkAlu); lip.position.x = s * (cc + TANK_R * Math.cos(CAP) + 0.01); lip.rotation.y = Math.PI / 2; t.add(lip);
        }
        const fl = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.36, 0.28, 18), M.alu); fl.rotation.z = Math.PI / 2; fl.position.x = half - 0.02; t.add(fl);
        const vv = new THREE.Mesh(roundedBoxGeometry(0.34, 0.3, 0.42, 2, 0.04), M.darkAlu); vv.position.set(half - 0.4, 0, 1.42); t.add(vv); }
      // una malla por material (las partes del tanque se mueven juntas): de ~25 llamadas de dibujo por tanque a ~8
      mergeStatic(t, new Set());
      add(t); dropTanks.push(t);
    }
  }

  // ══════════════ Anillo de pliegue ══════════════
  // toroide de 12 m de radio y 0,6 m de tubo DETRÁS de la cuna (x ≈ −16), entre las cúpulas de popa de los tanques
  // (x = −15) y la raíz de las alas de radiadores (x = −16,8): no encierra a los tanques, así que al soltarlos salen
  // derecho sin tocarlo (alrededor de la cuna, como antes, los habría atravesado). 24 bobinas en carcasas de titanio
  // anodizado; doce puntales desde las puntas de los rayos del cuadro de popa y cuatro a la celosía. Su radio deja libre
  // el chorro de los propulsores de popa del RCS. La junta entre carcasas brilla durante la formación y el tránsito.
  const RING_X = -15.9, RING_MR = 12.0, RING_TR = 0.6;
  // carcasa: 24 segmentos de titanio pintado en grafito, bridas de metal desnudo con pernos, número de segmento,
  // franjas de advertencia junto a cada brida y desgaste (la misma piel que el anillo de la Golondrina, más grande)
  const ringCase = (() => { const t = memoTex('ringPBR', ringPBR); for (const x of [t.map, t.normal, t.orm]) x.offset.x = 0.5 / 24;
    // (pintura sobre el titanio: dieléctrica en su mayor parte, sólo las bridas desnudas reflejan como metal; con el
    // metal entero, de espaldas al sol el anillo era un tubo negro sin forma)
    return new THREE.MeshStandardMaterial({ color: 0x6a6f78, map: t.map, normalMap: t.normal, roughnessMap: t.orm, metalnessMap: t.orm, roughness: 1, metalness: 0.45 }); })();
  const ringSeamMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x9a7dff).multiplyScalar(1.6), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  {
    const tor = new THREE.Mesh(new THREE.TorusGeometry(RING_MR, RING_TR, 24, 160), ringCase); tor.rotation.y = Math.PI / 2; tor.position.x = RING_X; add(tor);
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2 + Math.PI / 24, d = radial(a);
      const coil = new THREE.Mesh(new THREE.TorusGeometry(RING_TR + 0.08, 0.14, 10, 28), M.darkAlu);   // brida de cada bobina (abraza el tubo)
      coil.position.set(RING_X, 0, 0).addScaledVector(d, RING_MR); coil.quaternion.setFromUnitVectors(V3(0, 0, 1), new THREE.Vector3().crossVectors(V3(1, 0, 0), d)); add(coil);
    }
    // junta luminosa en la cara de afuera del toroide
    const seam = new THREE.Mesh(new THREE.TorusGeometry(RING_MR + RING_TR * 0.62, 0.09, 8, 200), ringSeamMat); seam.rotation.y = Math.PI / 2; seam.position.x = RING_X; g.add(seam);
    for (let k = 0; k < 12; k++) {
      const d = radial(spokeAng(k));
      add(strut(V3(FRAMES[2], 0, 0).addScaledVector(d, OUT_R), V3(RING_X + RING_TR * 0.6, 0, 0).addScaledVector(d, RING_MR + 0.2), 0.11, M.alu));
      const clamp = new THREE.Mesh(roundedBoxGeometry(0.5, 0.45, 0.45, 2, 0.06), M.darkAlu); clamp.position.set(RING_X + RING_TR * 0.75, 0, 0).addScaledVector(d, RING_MR + 0.15); add(clamp);
    }
    for (const c of [V3(0, BOOM_H, BOOM_H), V3(0, -BOOM_H, BOOM_H), V3(0, -BOOM_H, -BOOM_H), V3(0, BOOM_H, -BOOM_H)]) {
      const d = c.clone().normalize();
      add(strut(V3(RING_X, 0, 0).addScaledVector(d, RING_MR - RING_TR), V3(BOOM_X0, c.y, c.z), 0.09, M.graphite));
    }
  }

  // ══════════════ 3 · Celosía de popa y radiadores del primario ══════════════
  const corners = [V3(0, BOOM_H, BOOM_H), V3(0, -BOOM_H, BOOM_H), V3(0, -BOOM_H, -BOOM_H), V3(0, BOOM_H, -BOOM_H)];
  const bays = 8, bayL = (BOOM_X0 - BOOM_X1) / bays;
  for (const c of corners) {
    // largueros: perfil cajón de grafito con dos tubos de aluminio pegados (los de empuje y los de las alas)
    add(strut(V3(BOOM_X0, c.y, c.z), V3(BOOM_X1, c.y, c.z), 0.16, M.graphite, 8));
    for (const s of [-1, 1]) { const o = c.clone().normalize().multiplyScalar(0.2).add(V3(0, c.z * 0.06 * s, -c.y * 0.06 * s)); add(strut(V3(BOOM_X0, c.y + o.y, c.z + o.z), V3(BOOM_X1, c.y + o.y, c.z + o.z), 0.045, M.alu, 6)); }
    // del cuadro de popa de la cuna al primer cuadro de la celosía
    add(strut(V3(SKIRT_A[1], 0, 0).addScaledVector(c.clone().normalize(), CORE_R + 0.08), V3(BOOM_X0, c.y, c.z), 0.14, M.graphite));
  }
  for (let b = 0; b <= bays; b++) {
    const x = BOOM_X0 - b * bayL;
    for (let i = 0; i < 4; i++) {
      add(strut(V3(x, corners[i].y, corners[i].z), V3(x, corners[(i + 1) % 4].y, corners[(i + 1) % 4].z), b % 2 ? 0.05 : 0.08, M.alu));
      // nudo: cartela de titanio en cada esquina
      const nd = new THREE.Mesh(roundedBoxGeometry(0.5, 0.44, 0.44, 2, 0.05), M.darkAlu); nd.position.set(x, corners[i].y, corners[i].z); add(nd);
    }
    // cruces de San Andrés en las cuatro caras (rigidez a la torsión del empuje de ocho reactores)
    if (b < bays) for (let i = 0; i < 4; i++) {
      const c0 = corners[i], c1 = corners[(i + 1) % 4];
      add(strut(V3(x, c0.y, c0.z), V3(x - bayL, c1.y, c1.z), 0.04, M.graphite, 6));
      add(strut(V3(x, c1.y, c1.z), V3(x - bayL, c0.y, c0.z), 0.04, M.graphite, 6));
    }
  }
  // bandejas de cables y caños por fuera de las caras de arriba y de abajo (potencia de los turboalternadores y datos)
  for (const z of [BOOM_H + 0.12, -BOOM_H - 0.12]) for (const y of [-0.6, 0.0, 0.55]) add(strut(V3(BOOM_X0 + 0.4, y, z), V3(BOOM_X1 - 0.2, y, z), y === 0 ? 0.09 : 0.05, y === 0 ? M.gold : M.darkAlu, 8));
  // troncales de LH₂ del colector a los reactores, por dentro de la celosía: caños con aislación de vacío (manta dorada),
  // una prevalvula por troncal a la salida del colector y fuelles de dilatación (el caño se contrae 0,4 % al enfriarse)
  for (let k = 0; k < 4; k++) {
    const a = [Math.PI / 6, Math.PI * 5 / 6, Math.PI * 7 / 6, Math.PI * 11 / 6][k], d = radial(a);
    const p0 = V3(-15.6, 0, 0).addScaledVector(d, COLL_R), p1 = V3(-16.1, 0, 0).addScaledVector(d, 1.4), p2 = V3(SHIELD_X + 0.3, 0, 0).addScaledVector(d, 1.4);
    add(strut(p0, p1, 0.14, M.gold, 16)); add(strut(p1, p2, 0.14, M.gold, 16));
    const valve = new THREE.Mesh(roundedBoxGeometry(0.5, 0.42, 0.42, 2, 0.06), M.darkAlu); valve.position.copy(p0.clone().lerp(p1, 0.12)); add(valve);
    for (const f of [0.3, 0.7]) { const bel = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.35, 16), M.alu); bel.position.copy(p1.clone().lerp(p2, f)); bel.rotation.z = Math.PI / 2; add(bel); }
  }
  // detrás del escudo, un anillo de distribución reparte las cuatro troncales entre las ocho turbobombas
  ringAt(SHIELD_X - SHIELD_T - 0.25, 1.4, 0.12, M.gold, 48);
  // conversión de potencia Brayton (modo eléctrico del reactor, hasta 1,2 MW): dos turboalternadores con su
  // recuperador sobre el eje de la celosía; el calor que sobra va por el lazo del primario a las alas de radiadores
  for (const xb of [-19.6, -24.2]) {
    const pcu = cylX(xb + 1.1, xb - 1.1, 0.55, 0.55, M.alu, 28, false);
    void pcu;
    const rec = new THREE.Mesh(roundedBoxGeometry(1.6, 1.2, 0.9, 2, 0.08), M.darkAlu); rec.position.set(xb, 0, 0.95); add(rec);
    for (const s of [1, -1]) add(strut(V3(xb + 0.4, s * 0.5, 0.2), V3(xb + 0.4, s * (BOOM_H + 0.37), 0.0), 0.07, M.alu));   // lazo hasta la junta rotativa de la raíz de cada ala
    ringAt(xb + 1.1, 0.56, 0.05, M.darkAlu, 28); ringAt(xb - 1.1, 0.56, 0.05, M.darkAlu, 28);
  }
  // alas del primario: 4 paneles de 10 × 11,25 m por lado, plegados en acordeón (en Z), como las alas de paneles solares
  // y los radiadores desplegables de la estación espacial:
  //  · raíz: bisagra motorizada (motor paso a paso con reductor, freno y traba) sobre un brazo de 45 cm que separa la
  //    raíz de la celosía, así el paquete plegado (4 × 5 cm) queda por fuera de los largueros; el refrigerante cruza la
  //    raíz por dos juntas rotativas (ida y vuelta);
  //  · entre paneles: tres charnelas por unión, alternadas en la cara de arriba y en la de abajo, para que los paneles
  //    plegados queden cara contra cara y desplegados queden en el mismo plano; resorte de torsión y amortiguador en la
  //    charnela del medio, traba al final del recorrido y dos mangueras flexibles en lazo para el refrigerante;
  //  · sincronización: lazos de cable cerrados entre poleas en los extremos de cada charnela hacen que todas las uniones
  //    abran el mismo ángulo a la vez (el acordeón se estira parejo). Primero gira la raíz hasta quedar horizontal y
  //    después se abre el acordeón.
  const wings: { s: number; root: THREE.Group; segs: THREE.Group[]; sig: number[] }[] = [];
  const PT = 0.05;                                   // espesor de panel
  {
    const chord = 10, span = 11.25, xc = (BOOM_X0 + BOOM_X1) / 2, yR = BOOM_H + 0.45;
    const panel = new THREE.BoxGeometry(chord, span - 0.15, PT);
    const rail = new THREE.BoxGeometry(0.12, span - 0.15, PT + 0.006);
    const knuckle = new THREE.CylinderGeometry(0.045, 0.045, 0.5, 12);
    const pulley = new THREE.CylinderGeometry(0.12, 0.12, 0.05, 16);
    const hose = new THREE.TorusGeometry(0.17, 0.025, 6, 20, Math.PI);
    const sig = [0, 1, -1, 1];                     // cara de la charnela de cada unión: +1 arriba, −1 abajo
    for (const s of [1, -1]) {
      // brazos de raíz: triángulos desde las esquinas de la celosía hasta la línea de bisagra
      for (const dx of [-4.5, 0, 4.5]) {
        const hp = V3(xc + dx, s * yR, 0);
        for (const z of [BOOM_H, -BOOM_H]) add(strut(V3(xc + dx, s * BOOM_H, z), hp, 0.07, M.alu));
        const clevis = new THREE.Mesh(roundedBoxGeometry(0.3, 0.16, 0.16, 2, 0.03), M.darkAlu); clevis.position.copy(hp); add(clevis);
      }
      add(strut(V3(xc + chord / 2 + 1.0, s * yR, 0), V3(xc - chord / 2, s * yR, 0), 0.06, M.darkAlu));
      // motor de la raíz y juntas rotativas del refrigerante (las de los Brayton llegan hasta acá)
      // (motor y reductor más allá del borde del panel: plegado, el panel queda de pie sobre la línea de bisagra)
      { const mot = cylX(xc + chord / 2 + 1.0, xc + chord / 2 + 0.45, 0.2, 0.2, M.darkAlu, 16, false); mot.position.y = s * yR;
        const gear = new THREE.Mesh(roundedBoxGeometry(0.3, 0.42, 0.42, 2, 0.04), M.alu); gear.position.set(xc + chord / 2 + 0.25, s * yR, 0); add(gear); }
      for (const xr of [-19.2, -23.8]) { const rj = cylX(xr + 0.25, xr - 0.25, 0.1, 0.1, M.alu, 14, false); rj.position.y = s * yR; }
      const root = add(new THREE.Group()); root.position.set(xc, s * yR, 0);
      let parent: THREE.Object3D = root, zcPrev = 0;
      const segs: THREE.Group[] = [];
      for (let k = 0; k < 4; k++) {
        const seg = new THREE.Group();
        // origen de cada panel en el eje de su charnela; el panel queda corrido medio espesor del lado opuesto
        const h = k === 0 ? 0 : zcPrev + sig[k] * PT / 2, zc = k === 0 ? 0 : -sig[k] * PT / 2;
        seg.position.set(0, k === 0 ? 0 : s * span, h); parent.add(seg);
        const pm = new THREE.Mesh(panel, radGlow(radTone(), k, s < 0, s > 0 ? radHeatP : radHeatS)); pm.position.set(0, s * span / 2, zc); seg.add(pm);
        for (const x of [-(chord / 2 - 0.06), chord / 2 - 0.06]) { const r = new THREE.Mesh(rail, M.alu); r.position.set(x, s * span / 2, zc); seg.add(r); }
        // colector del refrigerante en el extremo del panel
        seg.add(strut(V3(-chord / 2 + 0.15, s * (span - 0.12), zc), V3(chord / 2 - 0.15, s * (span - 0.12), zc), 0.035, M.darkAlu, 10));
        // lazo de cable de sincronización por el borde (entre las poleas de sus dos charnelas)
        for (const x of [-(chord / 2 + 0.14), chord / 2 + 0.14]) fine.push(seg.add(strut(V3(x, s * 0.05, zc), V3(x, s * (span - 0.05), zc), 0.008, M.black, 4)).children.at(-1)!);
        if (k < 3) {
          // charnelas, poleas, resorte con amortiguador, trabas y mangueras de la unión siguiente (en el extremo del panel)
          const hz = zc + sig[k + 1] * PT / 2;
          for (const x of [-4, 0, 4]) { const kn = new THREE.Mesh(knuckle, M.darkAlu); kn.rotation.z = Math.PI / 2; kn.position.set(x, s * span, hz); seg.add(kn); }
          for (const x of [-(chord / 2 + 0.14), chord / 2 + 0.14]) { const pl = new THREE.Mesh(pulley, M.alu); fine.push(pl); pl.rotation.z = Math.PI / 2; pl.position.set(x, s * span, hz); seg.add(pl); }
          const spr = new THREE.Mesh(roundedBoxGeometry(0.34, 0.14, 0.12, 2, 0.03), M.gold); fine.push(spr); spr.position.set(0.55, s * (span - 0.09), hz); seg.add(spr);
          for (const x of [-4.7, 4.7]) { const lt = new THREE.Mesh(roundedBoxGeometry(0.22, 0.12, 0.1, 2, 0.02), M.darkAlu); fine.push(lt); lt.position.set(x, s * (span - 0.08), hz); seg.add(lt); }
          // mangueras por fuera del borde del panel (cada unión a otra distancia: plegadas no chocan)
          for (const x of [-(chord / 2 + 0.3 + 0.12 * k), chord / 2 + 0.3 + 0.12 * k]) { const ho = new THREE.Mesh(hose, M.black); fine.push(ho); ho.rotation.y = Math.PI / 2; ho.rotation.x = sig[k + 1] > 0 ? 0 : Math.PI; ho.position.set(x, s * span, hz); seg.add(ho); }
        }
        segs.push(seg); parent = seg; zcPrev = zc;
      }
      wings.push({ s, root, segs, sig });
    }
  }

  // ══════════════ 4 · Escudo de sombra, reactores, turbobombas y toberas ══════════════
  // escudo de sombra en dos capas: hidruro de litio en una lata de acero adelante (neutrones) y tungsteno atrás, junto
  // a los reactores (gamma). El costado es cónico y sigue la línea de sombra (shadowR)
  {
    const xW = SHIELD_X - SHIELD_T * 0.7;   // cara entre las dos capas
    cylX(SHIELD_X, xW, SHIELD_R, shadowR(xW) + 0.03, M.shield, 64, false);
    // la cara trasera, a un metro de los reactores, muestra halos de revenido alrededor de cada uno
    const tung = (() => {
      const S = 512, { c, x } = canvas(S, S), Rb = shadowR(SHIELD_X - SHIELD_T) + 0.03;
      // bloques de tungsteno en anillos concéntricos (cada uno de su colada: gris apenas distinto), juntas oscuras,
      // dos círculos de pernos y, alrededor de cada reactor, un halo de revenido tenue en anillos (pajizo → azul), no
      // una mancha: a un metro del recipiente el metal se templó, no se quemó
      const r = rng(611), cx0 = S / 2, cy0 = S / 2, R = S / 2;
      x.fillStyle = '#3e4044'; x.fillRect(0, 0, S, S);
      const rings = [0, 0.2, 0.38, 0.55, 0.71, 0.86, 1.0];
      for (let i = 0; i < rings.length - 1; i++) {
        const n = Math.max(6, Math.round(8 + i * 7));
        for (let j = 0; j < n; j++) {
          const a0 = (j / n) * Math.PI * 2 + i * 0.37, a1 = ((j + 1) / n) * Math.PI * 2 + i * 0.37, v = 56 + Math.floor(r() * 16);
          x.fillStyle = `rgb(${v},${v + 1},${v + 4})`;
          x.beginPath(); x.arc(cx0, cy0, rings[i + 1] * R, a0, a1); x.arc(cx0, cy0, rings[i] * R, a1, a0, true); x.closePath(); x.fill();
          x.strokeStyle = 'rgba(22,22,26,0.85)'; x.lineWidth = 1.6; x.stroke();
        }
      }
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2 + Math.PI / 8, u = (ENG_RING * Math.sin(a) / Rb + 1) / 2, v = (ENG_RING * Math.cos(a) / Rb + 1) / 2;
        const px = u * S, py = (1 - v) * S, g0 = x.createRadialGradient(px, py, S * 0.02, px, py, S * 0.13);
        g0.addColorStop(0, 'rgba(64,70,110,0.32)'); g0.addColorStop(0.35, 'rgba(92,80,120,0.22)'); g0.addColorStop(0.6, 'rgba(140,116,70,0.2)'); g0.addColorStop(0.85, 'rgba(120,108,80,0.08)'); g0.addColorStop(1, 'rgba(60,62,66,0)');
        x.fillStyle = g0; x.fillRect(0, 0, S, S);
      }
      x.fillStyle = 'rgba(150,152,158,0.9)';
      for (const rr of [0.93, 0.47]) { const n = rr > 0.5 ? 64 : 32; for (let k = 0; k < n; k++) { const a = (k / n) * Math.PI * 2; x.beginPath(); x.arc(cx0 + Math.cos(a) * rr * R, cy0 + Math.sin(a) * rr * R, 2.2, 0, 7); x.fill(); } }
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
      // (menos metálico y con las juntas en relieve: de espaldas al sol, con el metal casi puro, reflejaba el negro del
      // espacio y la cara se leía como un disco negro plano; así el relleno y el resplandor de las gargantas la modelan)
      const bump = new THREE.CanvasTexture(c); bump.anisotropy = 8;
      return new THREE.MeshStandardMaterial({ map: t, bumpMap: bump, bumpScale: 2.0, roughness: 0.56, metalness: 0.55 });
    })();
    cylX(xW, SHIELD_X - SHIELD_T, shadowR(xW) + 0.03, shadowR(SHIELD_X - SHIELD_T) + 0.03, tung, 64, false);
    // cara delantera (la lata de acero del hidruro de litio): doce gajos soldados, un aro de refuerzo, dos círculos de
    // pernos, tapas de inspección y mugre en las soldaduras (sin eso, al sol, era un disco liso con manchas sueltas)
    const faceMat = (() => {
      const S = 512, { c, x } = canvas(S, S), r = rng(733), R = S / 2;
      x.fillStyle = '#6a6d72'; x.fillRect(0, 0, S, S);
      for (let j = 0; j < 12; j++) { const a0 = j / 12 * Math.PI * 2, a1 = (j + 1) / 12 * Math.PI * 2, v = 98 + Math.floor(r() * 18);
        x.fillStyle = `rgb(${v},${v + 2},${v + 6})`; x.beginPath(); x.moveTo(R, R); x.arc(R, R, R, a0, a1); x.closePath(); x.fill(); }
      x.fillStyle = '#62656a'; x.beginPath(); x.arc(R, R, R * 0.3, 0, 7); x.fill();
      x.strokeStyle = 'rgba(40,40,44,0.8)'; x.lineWidth = 2.5;
      for (let j = 0; j < 12; j++) { const a = j / 12 * Math.PI * 2; x.beginPath(); x.moveTo(R + Math.cos(a) * R * 0.3, R + Math.sin(a) * R * 0.3); x.lineTo(R + Math.cos(a) * R, R + Math.sin(a) * R); x.stroke(); }
      for (const rr of [0.3, 0.62, 0.985]) { x.lineWidth = rr > 0.9 ? 6 : 4; x.beginPath(); x.arc(R, R, rr * R, 0, 7); x.stroke(); }
      x.fillStyle = 'rgba(190,192,198,0.9)';
      for (const rr of [0.6, 0.95]) { const n = rr > 0.9 ? 72 : 36; for (let k = 0; k < n; k++) { const a = (k / n) * Math.PI * 2; x.beginPath(); x.arc(R + Math.cos(a) * rr * R, R + Math.sin(a) * rr * R, 2, 0, 7); x.fill(); } }
      for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2 + 0.26, px = R + Math.cos(a) * R * 0.78, py = R + Math.sin(a) * R * 0.78; x.fillStyle = '#55585e'; x.fillRect(px - 14, py - 10, 28, 20); x.strokeStyle = 'rgba(30,30,34,0.9)'; x.lineWidth = 1.5; x.strokeRect(px - 14, py - 10, 28, 20); }
      for (let k = 0; k < 30; k++) { const a = r() * Math.PI * 2, rr = (0.3 + r() * 0.7) * R, px = R + Math.cos(a) * rr, py = R + Math.sin(a) * rr, g0 = x.createRadialGradient(px, py, 0, px, py, 10 + r() * 30); g0.addColorStop(0, `rgba(50,46,40,${0.08 + r() * 0.1})`); g0.addColorStop(1, 'rgba(50,46,40,0)'); x.fillStyle = g0; x.fillRect(px - 40, py - 40, 80, 80); }
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
      return new THREE.MeshStandardMaterial({ map: t, roughness: 0.58, metalness: 0.7 });
    })();
    const face = new THREE.Mesh(new THREE.CircleGeometry(SHIELD_R, 64), faceMat); face.rotation.y = Math.PI / 2; face.position.x = SHIELD_X; add(face);
    const back = new THREE.Mesh(new THREE.CircleGeometry(shadowR(SHIELD_X - SHIELD_T) + 0.03, 64), tung); back.rotation.y = -Math.PI / 2; back.position.x = SHIELD_X - SHIELD_T; add(back);
    ringAt(SHIELD_X - 0.02, SHIELD_R - 0.04, 0.06, M.darkAlu); ringAt(xW, shadowR(xW) + 0.03, 0.05, M.darkAlu);
    for (let k = 0; k < 24; k++) { const d = radial((k / 24) * Math.PI * 2); const b = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.06, 8), M.alu); b.rotation.z = Math.PI / 2; b.position.set(SHIELD_X + 0.02, 0, 0).addScaledVector(d, SHIELD_R - 0.25); addFine(b); }
  }
  // marco de empuje: de las esquinas de la celosía al aro del escudo, sobre su cara delantera
  for (const c of corners) add(strut(V3(SHIELD_X + 0.05, c.y, c.z), V3(SHIELD_X + 0.05, 0, 0).addScaledVector(c.clone().normalize(), SHIELD_R - 0.4), 0.12, M.alu));
  const engines: V[] = [];
  const bellPts: THREE.Vector2[] = [];
  for (let i = 0; i <= 24; i++) { const t = i / 24; bellPts.push(new THREE.Vector2(0.3 + (EXIT_R - 0.3) * Math.pow(t, 0.62), -t * BELL_L)); }
  const bellGeo = new THREE.LatheGeometry(bellPts, 48), bellInGeo = new THREE.LatheGeometry(bellPts.map(p => new THREE.Vector2(p.x - 0.012, p.y)), 64);
  const reactorGeo = new THREE.CylinderGeometry(ENG_R, ENG_R + 0.05, ENG_X - THROAT_X, 36);
  /** Radio exterior de la campana a la fracción t de su largo (el mismo perfil del torno). */
  const bellR = (t: number) => 0.3 + (EXIT_R - 0.3) * Math.pow(t, 0.62);
  // aros de rigidez de la campana (sombreros soldados sobre la camisa de tubos y la extensión): el de la junta
  // camisa–extensión, más grueso, es la brida atornillada; de lejos parten la campana lisa en tramos y le dan escala
  const HATS: [number, number][] = [[0.2, 0.028], [0.55, 0.05], [0.8, 0.03]];
  const hatGeos = HATS.map(([t, tube]) => new THREE.TorusGeometry(bellR(t) + tube * 0.55, tube, 6, 44));
  // colector de entrada a la boca: el LH₂ de la turbobomba entra a la camisa de tubos por el labio de salida y sube
  // hacia la garganta enfriándola (como en el NERVA); es el aro grueso que remata cada tobera
  const manifoldGeo = new THREE.TorusGeometry(EXIT_R + 0.075, 0.075, 8, 48);
  const voluteGeo = new THREE.TorusGeometry(0.3, 0.09, 8, 20);
  const exhBellGeo = new THREE.CylinderGeometry(0.05, 0.12, 0.32, 12, 1, true);
  // recipiente del reactor: acero con la mitad de popa revenida por el calor (bronce y azul junto a la garganta)
  const vesselMat = (() => {
    const { c, x } = canvas(64, 256), r = rng(5), g0 = x.createLinearGradient(0, 0, 0, 256);
    g0.addColorStop(0, '#3e3a52'); g0.addColorStop(0.12, '#6a5236'); g0.addColorStop(0.28, '#7a6a48'); g0.addColorStop(0.5, '#555a62'); g0.addColorStop(1, '#4a4f57');
    x.fillStyle = g0; x.fillRect(0, 0, 64, 256);
    for (let k = 0; k < 40; k++) { x.fillStyle = `rgba(30,28,36,${0.05 + r() * 0.12})`; x.fillRect(r() * 64, 0, 1 + r() * 2, 60 + r() * 60); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    return new THREE.MeshStandardMaterial({ map: t, roughness: 0.5, metalness: 0.75 });
  })();
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2 + Math.PI / 8, d = radial(a), c = V3(0, 0, 0).addScaledVector(d, ENG_RING);
    engines.push(c);
    const re = new THREE.Mesh(reactorGeo, vesselMat); re.rotation.z = Math.PI / 2; re.position.set((ENG_X + THROAT_X) / 2, c.y, c.z); add(re);
    ringAt(ENG_X - 0.05, 0.88, 0.04, M.alu, 36).position.set(ENG_X - 0.05, c.y, c.z);
    // doce actuadores de los tambores de control en la tapa delantera del recipiente (como el NERVA)
    for (let j = 0; j < 12; j++) {
      const b = j / 12 * Math.PI * 2, o = V3(0, Math.cos(b) * 0.66, Math.sin(b) * 0.66);
      const act = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.34, 10), M.alu); act.rotation.z = Math.PI / 2; act.position.set(ENG_X + 0.16, c.y + o.y, c.z + o.z); add(act);
    }
    // cardán: cruceta entre la tapa y el trípode de empuje que la cuelga del escudo
    const gim = new THREE.Mesh(roundedBoxGeometry(0.35, 0.5, 0.5, 2, 0.05), M.darkAlu); gim.position.set(ENG_X + 0.45, c.y, c.z); add(gim);
    for (let j = 0; j < 3; j++) {
      const b = a + j / 3 * Math.PI * 2;
      add(strut(V3(ENG_X + 0.55, c.y, c.z), V3(SHIELD_X - SHIELD_T - 0.02, c.y + Math.cos(b) * 0.9, c.z + Math.sin(b) * 0.9), 0.07, M.alu));
    }
    // dos actuadores del cardán (a 90°), del escudo a la garganta
    for (const b of [a + Math.PI / 2, a + Math.PI]) {
      const o = V3(0, Math.cos(b), Math.sin(b));
      // por fuera del recipiente (r 0,9): del escudo a una oreja en la brida de popa del reactor
      const from = V3(SHIELD_X - SHIELD_T - 0.02, c.y + o.y * 1.38, c.z + o.z * 1.38), to = V3(THROAT_X + 0.25, c.y + o.y * 1.04, c.z + o.z * 1.04), mid = from.clone().lerp(to, 0.55);
      add(strut(from, mid, 0.07, M.alu, 12)); add(strut(mid, to, 0.035, M.alu, 10));
      const lug = new THREE.Mesh(roundedBoxGeometry(0.22, 0.2, 0.16, 2, 0.03), M.darkAlu); lug.position.set(THROAT_X + 0.25, c.y + o.y * 0.96, c.z + o.z * 0.96); add(lug);
    }
    // turbobomba del lado de afuera, con su línea al reactor
    const tp = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.3, 0.9, 20), M.alu); tp.rotation.z = Math.PI / 2;
    tp.position.set(ENG_X - 0.6, 0, 0).addScaledVector(d, ENG_RING + 1.15); add(tp);
    add(strut(V3(ENG_X - 0.2, 0, 0).addScaledVector(d, ENG_RING + 1.1), V3(ENG_X - 0.9, 0, 0).addScaledVector(d, ENG_RING + 0.7), 0.07, M.alu));
    // línea de cada turbobomba desde el anillo de distribución, con su válvula de corte
    { const p0 = V3(SHIELD_X - SHIELD_T - 0.25, 0, 0).addScaledVector(d, 1.4), p1 = V3(ENG_X - 0.3, 0, 0).addScaledVector(d, ENG_RING + 1.15);
      add(strut(p0, p1, 0.08, M.gold, 12));
      const v = new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 10), M.darkAlu); v.position.copy(p0.clone().lerp(p1, 0.3)); add(v); }
    // tobera: campana, interior, garganta y cara del núcleo (brilla al encender)
    const bell = new THREE.Mesh(bellGeo, M.nozzle); bell.rotation.z = -Math.PI / 2; bell.position.set(THROAT_X, c.y, c.z); add(bell);
    const bellIn = new THREE.Mesh(bellInGeo, M.nozzleIn); bellIn.rotation.z = -Math.PI / 2; bellIn.position.set(THROAT_X, c.y, c.z); add(bellIn);
    const throat = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.36, 0.45, 28, 1, true), M.darkAlu); throat.rotation.z = Math.PI / 2; throat.position.set(THROAT_X + 0.18, c.y, c.z); add(throat);
    const face = new THREE.Mesh(new THREE.CircleGeometry(0.34, 32), M.coreFace); face.rotation.y = -Math.PI / 2; face.position.set(THROAT_X + 0.05, c.y, c.z); add(face);
    ringAt(THROAT_X - BELL_L, EXIT_R, 0.04, M.darkAlu, 48).position.set(THROAT_X - BELL_L, c.y, c.z);
    // aros de rigidez y colector de la boca
    HATS.forEach(([t], i) => { const hb = new THREE.Mesh(hatGeos[i], M.darkAlu); hb.rotation.y = Math.PI / 2; hb.position.set(THROAT_X - t * BELL_L, c.y, c.z); add(hb); });
    { const mf = new THREE.Mesh(manifoldGeo, vesselMat); mf.rotation.y = Math.PI / 2; mf.position.set(THROAT_X - BELL_L + 0.14, c.y, c.z); add(mf); }
    // línea de alimentación: de la descarga de la turbobomba baja por el costado de afuera de la campana (separada
    // por ménsulas de los aros) hasta el colector de la boca
    {
      const at = (x: number, off: number, side = 0) => V3(x, c.y, c.z).addScaledVector(d, off).addScaledVector(radial(a + Math.PI / 2), side);
      const path = [at(ENG_X - 1.05, 1.15), at(THROAT_X - 0.45, 1.02), ...[0.3, 0.55, 0.8].map(t => at(THROAT_X - t * BELL_L, bellR(t) + 0.19)), at(THROAT_X - BELL_L + 0.34, EXIT_R + 0.2), at(THROAT_X - BELL_L + 0.14, EXIT_R + 0.11)];
      for (let i = 0; i < path.length - 1; i++) add(strut(path[i], path[i + 1], 0.065, M.gold, 10));
      for (const p of path.slice(1, -1)) { const cl = new THREE.Mesh(new THREE.SphereGeometry(0.085, 10, 8), M.darkAlu); cl.position.copy(p); add(cl); }
      // ménsulas de la línea a los aros de rigidez
      HATS.forEach(([t, tube]) => add(strut(at(THROAT_X - t * BELL_L, bellR(t) + 0.19), at(THROAT_X - t * BELL_L, bellR(t) + tube), 0.025, M.darkAlu, 6)));
      // voluta de la turbobomba y escape de la turbina: un caño que sale de costado y termina en una toberita junto a
      // la campana (el hidrógeno que movió la turbina también empuja)
      { const vo = new THREE.Mesh(voluteGeo, M.darkAlu); vo.rotation.y = Math.PI / 2; vo.position.copy(at(ENG_X - 0.35, 1.15)); add(vo); }
      const e0 = at(ENG_X - 0.95, 1.15, 0.26), e1 = at(THROAT_X - 0.9, 1.05, 0.34), e2 = at(THROAT_X - 1.7, bellR(0.33) + 0.42, 0.36);
      add(strut(e0, e1, 0.055, M.alu, 8)); add(strut(e1, e2, 0.055, M.alu, 8));
      { const eb = new THREE.Mesh(exhBellGeo, vesselMat); eb.position.copy(e2).add(V3(-0.16, 0, 0)); eb.rotation.z = -Math.PI / 2; add(eb); }
    }
  }
  // Plumas de hidrógeno caliente: se integra la emisión por el volumen con el mismo modelo que la Golondrina
  // (exterior.ts), escalado al tamaño de estas toberas. Ese modelo está escrito en metros de la Golondrina (boca de
  // 1,47 m): acá cada punto se lleva a esas unidades dividiendo por PLUME_K y se integra en metros reales, así el
  // núcleo se apaga en unos 3 m, la capa de mezcla en poco más de 1 m y la envolvente se abre ≈ 15° y se diluye.
  // (Antes la distancia a la boca se dividía por el largo del volumen, 24 m: el núcleo tardaba ≈ 100 m en apagarse y
  // los nudos quedaban a 50 m uno de otro. Cada pluma era un haz blanco recto de ancho constante, como un láser.)
  const PLUME_L = 24, PLUME_R0 = EXIT_R, PLUME_R1 = 8, PLUME_STEPS = 16, PLUME_K = EXIT_R / 1.47;
  const plumeMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.BackSide,
    uniforms: {
      uT: { value: 0 }, uTime: { value: 0 }, uCam: { value: new THREE.Vector3() },
      uSteps: { value: PLUME_STEPS },
    },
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
                   mix(mix(ph3(i + vec3(0, 0, 1)), ph3(i + vec3(0, 0, 1) + vec3(1, 0, 0)), f.x), mix(ph3(i + vec3(0, 0, 1) + vec3(0, 1, 0)), ph3(i + vec3(0, 0, 1) + vec3(1, 1, 0)), f.x), f.y), f.z); }
      void main(){
        #include <logdepthbuf_fragment>
        // marco local: eje +Y desde la boca (y = 0) hacia popa; la cámara en ese marco
        vec3 ro = uCam, rd = normalize(vPos - uCam);
        float tFar = length(vPos - uCam), tNear = 0.0;
        if (ro.y < 0.0) tNear = rd.y > 1e-4 ? -ro.y / rd.y : tFar;
        if (ro.y > ${PLUME_L.toFixed(1)}) tNear = max(tNear, rd.y < -1e-4 ? (${PLUME_L.toFixed(1)} - ro.y) / rd.y : tFar);
        { vec2 o2 = ro.xz, d2 = rd.xz; float a = dot(d2, d2), b = dot(o2, d2), c = dot(o2, o2) - ${(PLUME_R1 * PLUME_R1).toFixed(1)};
          if (c > 0.0 && a > 1e-6) { float disc = b * b - a * c; if (disc > 0.0) tNear = max(tNear, (-b - sqrt(disc)) / a); } }
        if (tNear >= tFar) discard;
        float dt = (tFar - tNear) / float(uSteps);
        float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        vec3 acc = vec3(0.0);
        for (int i = 0; i < uSteps; i++) {
          vec3 pw = ro + rd * (tNear + (float(i) + jit) * dt);
          if (pw.y < 0.0 || pw.y > ${PLUME_L.toFixed(1)}) continue;
          // en metros de la Golondrina (ver arriba)
          vec3 p = pw / ${PLUME_K.toFixed(4)};
          float s = p.y, sl = s, r = length(p.xz);
          // núcleo con nudos de expansión: entre nudos se afina, en cada nudo se ensancha y brilla
          float knot = pow(0.5 + 0.5 * cos(sl * 2.99 + 0.4), 6.0) * exp(-sl * 0.32);
          float rc = 0.55 * (1.0 + 0.12 * sl) * (0.82 + 0.4 * knot);
          float core = exp(-r * r / (rc * rc) * 2.4) * exp(-sl / 4.2) * (0.7 + 1.1 * knot) * smoothstep(0.0, 0.15, s);
          vec3 cc = mix(vec3(1.0, 0.9, 0.8), vec3(0.72, 0.82, 1.0), smoothstep(0.3, 2.5, sl));
          cc = mix(cc, vec3(0.42, 0.5, 1.0), smoothstep(3.0, 8.0, sl));
          // capa de mezcla en el labio: anillo hueco que se apaga en un par de metros
          float lip = exp(-pow((r - 1.25 - 0.18 * s) / 0.22, 2.0)) * exp(-s / 1.6);
          // envolvente turbulenta que se abre y corre aguas abajo
          float we = 1.05 + 0.27 * s;
          float env = exp(-r * r / (we * we) * 1.7) * exp(-sl / 8.5) * smoothstep(0.0, 0.6, s);
          if (env > 0.004) {
            float tu = pn3(vec3(p.x * 0.55, p.z * 0.55, s * 0.32 - uTime * 7.0)) * 0.65 + pn3(vec3(p.x * 1.6 + 3.1, p.z * 1.6, s * 0.9 - uTime * 16.0)) * 0.35;
            env *= 0.35 + 1.3 * tu * tu;
          }
          vec3 ce = mix(vec3(0.34, 0.44, 1.0), vec3(0.62, 0.33, 0.95), smoothstep(0.2, 1.0, r / we) * 0.7 + smoothstep(4.0, 16.0, s) * 0.3);
          acc += (cc * core * ${H2_PLUME.core.toFixed(3)} + vec3(0.75, 0.82, 1.0) * lip * ${H2_PLUME.lip.toFixed(3)} + ce * env * ${H2_PLUME.env.toFixed(3)}) * dt;
        }
        // la emisión por metro de la Golondrina (el camino ya está en metros reales: una tobera más chica se ve más
        // tenue); las envolventes de los ocho motores se superponen, así que van algo más bajas
        acc *= uT * 0.8;
        acc /= 1.0 + 0.06 * max(acc.r, max(acc.g, acc.b));   // techo suave: mirando por el eje no explota
        gl_FragColor = vec4(acc, 1.0);
      }`,
  });
  const glowTex = (() => {
    const { c, x } = canvas(128, 128), gr = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.18, 'rgba(200,220,255,0.75)'); gr.addColorStop(0.5, 'rgba(110,130,255,0.18)'); gr.addColorStop(1, 'rgba(80,90,255,0)');
    x.fillStyle = gr; x.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c);
  })();
  const exitMat = new THREE.SpriteMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 });
  const plumes: THREE.Mesh[] = [], plumeMats: THREE.ShaderMaterial[] = [], exits: THREE.Sprite[] = [];
  // y = 0 en la boca, +Y hacia popa (rotation.z = π/2 lleva +Y a −X)
  const plumeGeo = new THREE.CylinderGeometry(PLUME_R1, PLUME_R0, PLUME_L, 28, 1, true).translate(0, PLUME_L / 2, 0);
  // resplandor de la garganta en modo eléctrico: la cara del núcleo a ≈ 1.150 K, vista por la boca desde atrás, es lo
  // más brillante de la popa (un punto HDR que pasa por el resplandor de la cámara). Dentro de la campana, donde su
  // radio ya lo contiene: de costado lo tapa la propia campana
  const idleTex = (() => { const { c, x } = canvas(64, 64), gr = x.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,200,130,1)'); gr.addColorStop(0.3, 'rgba(255,120,40,0.55)'); gr.addColorStop(0.7, 'rgba(200,60,20,0.12)'); gr.addColorStop(1, 'rgba(160,40,10,0)'); x.fillStyle = gr; x.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();
  const idleMat = new THREE.SpriteMaterial({ map: idleTex, color: new THREE.Color(2.4, 1.5, 1.0), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, opacity: 0 });
  for (const c of engines) { const s = new THREE.Sprite(idleMat); s.position.set(THROAT_X - 1.25, c.y, c.z); s.scale.setScalar(1.05); g.add(s); }
  for (const c of engines) {
    // material propio por motor: la cámara en el marco local depende de la posición de cada boca
    const pm = plumeMat.clone(); pm.uniforms.uCam = { value: new THREE.Vector3() };
    const p = new THREE.Mesh(plumeGeo, pm); p.rotation.z = Math.PI / 2; p.position.set(THROAT_X - BELL_L, c.y, c.z); p.visible = false; p.frustumCulled = false; p.renderOrder = 5; g.add(p);
    plumes.push(p); plumeMats.push(pm);
    // (resplandor de la boca del tamaño de la de la Golondrina, 2 m para 1,47 m de boca: con 4 m tapaba media popa)
    const e = new THREE.Sprite(exitMat); e.position.set(THROAT_X - BELL_L - 0.3, c.y, c.z); e.scale.setScalar(2 * PLUME_K); g.add(e); exits.push(e);
  }
  const plumeLight = pointLamp(null, 0xa8c0ff, 0, 70); plumeLight.position.set(THROAT_X - BELL_L - 2, 0, 0); plumeLight.visible = false; g.add(plumeLight);

  // ══════════════ 5 · RCS: cuatro cuádruples en el módulo de servicio y cuatro en el anillo exterior de popa ══════════════
  const rcsNozzles: { p: V; d: V }[] = [];
  let rcsSootMat: THREE.MeshStandardMaterial | undefined;
  {
    // propulsores de 9 kN de hidracina (Isp 220 s): tobera de ≈ 40 cm de boca, como los primarios del RCS del
    // transbordador (3,9 kN) agrandados
    const bodyGeo = roundedBoxGeometry(1.0, 0.8, 0.8, 2, 0.08), bellG = new THREE.CylinderGeometry(0.09, 0.2, 0.46, 18, 1, true);
    const bronze = new THREE.MeshStandardMaterial({ color: 0x8c6d45, roughness: 0.3, metalness: 0.92, side: THREE.DoubleSide });
    const sootMat = rcsSootMat = (() => {
      const { c, x } = canvas(512, 128);
      for (const sgn of [1, -1]) { const g0 = x.createLinearGradient(256, 0, 256 + sgn * 256, 0); g0.addColorStop(0, 'rgba(34,26,18,0)'); g0.addColorStop(0.16, 'rgba(34,26,18,0.85)'); g0.addColorStop(0.55, 'rgba(48,38,28,0.4)'); g0.addColorStop(1, 'rgba(60,50,40,0)'); x.fillStyle = g0;
        x.beginPath(); x.moveTo(256 + sgn * 40, 64); x.lineTo(256 + sgn * 256, 0); x.lineTo(256 + sgn * 256, 128); x.closePath(); x.fill(); }
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
      return new THREE.MeshStandardMaterial({ map: t, transparent: true, depthWrite: false, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -4 });
    })();
    const quad = (base: V, out: V, dirs: V[]) => {
      const q = new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), out);
      const b = new THREE.Mesh(bodyGeo, M.darkAlu); b.position.copy(base).addScaledVector(out, 0.45); b.quaternion.copy(q); add(b);
      for (const d of dirs) {
        const p = base.clone().addScaledVector(out, 0.45).addScaledVector(d, 0.68);
        const m = new THREE.Mesh(bellG, bronze); m.position.copy(p); m.quaternion.setFromUnitVectors(V3(0, 1, 0), d); add(m);
        const valve = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.2, 10), M.alu); valve.position.copy(p).addScaledVector(d, -0.28); valve.quaternion.copy(m.quaternion); add(valve);
        rcsNozzles.push({ p: p.clone().addScaledVector(d, 0.23), d: d.clone() });
      }
    };
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2, d = radial(a), t = radial(a + Math.PI / 2);
      // a proa sin toberas axiales (echarían gas sobre el habitáculo o sobre la cúpula del tanque central)
      // (en diagonal: arriba y abajo están las alas fijas de los radiadores de cabina)
      const dq = radial(a + Math.PI / 4), tq = radial(a + Math.PI * 3 / 4);
      quad(V3(20.3, 0, 0).addScaledVector(dq, 2.88), dq, [tq, tq.clone().negate(), dq]);
      { const soot = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 0.9), sootMat); soot.position.set(20.3, 0, 0).addScaledVector(dq, 2.925);
        soot.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(tq, V3(1, 0, 0), dq)); add(soot); }
      // a popa, por fuera de los tanques: hacia popa sólo arriba y abajo (a los costados, el chorro daría en las alas)
      quad(V3(FRAMES[2], 0, 0).addScaledVector(d, OUT_R + 0.1), d, k % 2 ? [V3(1, 0, 0), V3(-1, 0, 0), t, t.clone().negate(), d] : [V3(1, 0, 0), t, t.clone().negate(), d]);
    }
  }
  // chorros: pluma de hidracina integrada en volumen (ver rcsJet.ts); boca de 20 cm de radio
  const { group: jets, list: jetList } = makeRcsJets(rcsNozzles, { re: 0.2, len: 9.5, gain: 5 });

  // ══════════════ 6 · Antenas y luces ══════════════
  // antena de alta ganancia de 5 m (banda Ka): a 30 UA, con 1 kW de RF, da ≈ 1 Mbit/s a una antena de 34 m en Tierra
  // (una de 3 m alcanza para la Luna, no para Neptuno). Va sobre el habitáculo, más allá de las alas fijas
  const hgaBase = V3(30.2, 0, 3.4);
  add(strut(hgaBase, hgaBase.clone().add(V3(0, 0, 3.1)), 0.13, M.alu));
  const hga = new THREE.Group(); hga.position.copy(hgaBase).add(V3(0, 0, 3.2)); add(hga);
  const dishPts: THREE.Vector2[] = []; for (let i = 0; i <= 20; i++) { const t = i / 20; dishPts.push(new THREE.Vector2(t * 2.5, t * t * 0.62)); }
  const dish = new THREE.Mesh(new THREE.LatheGeometry(dishPts, 48), new THREE.MeshStandardMaterial({ map: dishTexture(), roughness: 0.55, metalness: 0.1, side: THREE.DoubleSide }));
  dish.rotation.x = -Math.PI / 2; hga.add(dish);
  hga.add(strut(V3(0, 0, 0), V3(0, 0, 1.55), 0.05, M.alu));
  for (let i = 0; i < 4; i++) { const a = i / 4 * Math.PI * 2; hga.add(strut(V3(Math.cos(a) * 2.3, Math.sin(a) * 2.3, 0.53), V3(0, 0, 1.6), 0.02, M.alu)); }
  { const sub = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.06, 20), M.alu); sub.rotation.x = Math.PI / 2; sub.position.z = 1.62; hga.add(sub);
    const horn = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.16, 0.3, 12), M.gold); horn.rotation.x = Math.PI / 2; horn.position.z = 0.15; hga.add(horn);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(2.5, 0.03, 6, 64), M.alu); rim.position.z = 0.62; hga.add(rim); }
  // terminal óptico (láser de 1,5 µm, telescopio de 40 cm): enlace de respaldo de alta tasa, apunta junto con la antena
  // (en la panza del habitáculo: el cielo que ve es el mismo, y no tapa a la antena)
  const opt = new THREE.Group(); opt.position.set(30.2, 0, -3.4 - 1.3); add(opt);
  add(strut(V3(30.2, 0, -3.4), V3(30.2, 0, -3.4 - 1.25), 0.09, M.alu));
  { const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.9, 20, 1, true), M.black); tube.rotation.x = Math.PI / 2; tube.position.z = 0.45; opt.add(tube);
    const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.26, 0.35, 20, 1, true), M.gold); shade.rotation.x = Math.PI / 2; shade.position.z = 1.05; opt.add(shade);
    const body = new THREE.Mesh(roundedBoxGeometry(0.6, 0.6, 0.4, 2, 0.05), M.darkAlu); opt.add(body); }
  for (const z of [1, -1]) { const lga = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.06, 20), M.hull); lga.position.set(28.0, 0, z * 3.45); lga.rotation.x = Math.PI / 2; add(lga); }
  // ── 6 · pasamanos para actividad extravehicular (amarillos, sobre patas cada 60 cm) y puntos de anclaje ──
  const railMat = new THREE.MeshStandardMaterial({ color: 0xd9a92a, roughness: 0.5, metalness: 0.2 });
  const handrail = (x0: number, x1: number, d: V, r0: number) => {
    const n = Math.max(2, Math.round((x0 - x1) / 0.6) + 1);
    addFine(strut(V3(x0, 0, 0).addScaledVector(d, r0 + 0.14), V3(x1, 0, 0).addScaledVector(d, r0 + 0.14), 0.022, railMat, 8));
    for (let i = 0; i < n; i++) { const x = x0 + (x1 - x0) * i / (n - 1); addFine(strut(V3(x, 0, 0).addScaledVector(d, r0), V3(x, 0, 0).addScaledVector(d, r0 + 0.15), 0.015, railMat, 6)); }
  };
  for (const deg of [80, 100, 260, 280]) handrail(30.6, 22.9, radial(deg * Math.PI / 180), 3.43);   // habitáculo, arriba y abajo
  for (const deg of [0, 180]) handrail(21.9, 18.8, radial(deg * Math.PI / 180), 2.91);              // caras de babor y estribor del módulo de servicio
  for (const deg of [70, 110]) { const d = radial(deg * Math.PI / 180); const ring = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.02, 6, 14), railMat); ring.position.set(31.3, 0, 0).addScaledVector(d, 2.6); ring.quaternion.setFromUnitVectors(V3(0, 0, 1), d); addFine(ring); }

  // ── 7 · marcas: trébol de radiación y franja de peligro en la cara delantera del escudo; blanco de acople en la proa ──
  {
    const tre = (() => {
      const S = 256, { c, x } = canvas(S, S);
      x.fillStyle = '#e8c11e'; x.beginPath(); x.arc(128, 110, 92, 0, Math.PI * 2); x.fill();
      x.fillStyle = '#7a1a5a';
      for (let k = 0; k < 3; k++) { const a0 = -Math.PI / 2 + k * Math.PI * 2 / 3 - Math.PI / 6; x.beginPath(); x.moveTo(128, 110); x.arc(128, 110, 78, a0, a0 + Math.PI / 3); x.closePath(); x.fill(); }
      x.fillStyle = '#e8c11e'; x.beginPath(); x.arc(128, 110, 22, 0, Math.PI * 2); x.fill();
      x.fillStyle = '#7a1a5a'; x.beginPath(); x.arc(128, 110, 15, 0, Math.PI * 2); x.fill();
      x.font = 'bold 30px sans-serif'; x.textAlign = 'center'; x.fillStyle = '#1a1a1a'; x.fillText('RADIACIÓN', 128, 238);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
    })();
    const treMat = new THREE.MeshStandardMaterial({ map: tre, transparent: true, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2 });
    for (const deg of [0, 90, 180, 270]) { const d = radial(deg * Math.PI / 180), q = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.3), treMat); q.position.set(SHIELD_X + 0.02, 0, 0).addScaledVector(d, 4.6); q.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(d, V3(1, 0, 0)), d, V3(1, 0, 0))); add(q); }
    const stripe = M.stripe.clone(); stripe.map = M.stripe.map!.clone(); stripe.map.repeat.set(70, 1); stripe.map.needsUpdate = true;
    { const xW = SHIELD_X - SHIELD_T * 0.7, r1 = SHIELD_R + (shadowR(xW) + 0.03 - SHIELD_R) * (0.16 / (SHIELD_X - xW));   // sobre el costado cónico
      cylX(SHIELD_X + 0.001, SHIELD_X - 0.16, SHIELD_R + 0.006, r1 + 0.006, stripe, 96, true); }
    // blanco de acople: cruz blanca sobre placa negra en un mástil, que la cámara del depósito centra, y tres retrorreflectores para el lidar
    // (no sobresale del plano de acople, x = 36)
    const tb = V3(35.62, 0.95, -0.55);
    add(strut(tb, tb.clone().add(V3(0.3, 0, 0)), 0.025, M.alu));
    const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.02, 24), M.black); plate.rotation.z = Math.PI / 2; plate.position.copy(tb).add(V3(0.31, 0, 0)); add(plate);
    const white = new THREE.MeshBasicMaterial({ color: 0xe8e8e8 });
    for (const [w, h] of [[0.3, 0.04], [0.04, 0.3]]) { const bar = new THREE.Mesh(new THREE.BoxGeometry(0.012, w, h), white); bar.position.copy(tb).add(V3(0.325, 0, 0)); add(bar); }
    const backdrop = new THREE.Mesh(new THREE.CircleGeometry(0.42, 32), new THREE.MeshStandardMaterial({ color: 0x0a0a0a, roughness: 0.9 })); backdrop.rotation.y = Math.PI / 2; backdrop.position.copy(tb).add(V3(0.03, 0, 0)); add(backdrop);
    for (let k = 0; k < 3; k++) { const a = k / 3 * Math.PI * 2 - Math.PI / 2, rr = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.03, 16), new THREE.MeshStandardMaterial({ color: 0xd8dde6, roughness: 0.05, metalness: 1 })); rr.rotation.z = Math.PI / 2; rr.position.set(36.0, Math.cos(a) * 0.98, Math.sin(a) * 0.98); add(rr); }
  }

  // ── 10 · ojos de buey de los camarotes, en los flancos bajos del habitáculo (fuera de los radiadores), con luz adentro ──
  const portMat = new THREE.MeshStandardMaterial({ color: 0x0b0f14, roughness: 0.05, metalness: 0.2, emissive: 0xffd6a0, emissiveIntensity: 0.3 });
  // (y una fila de ventanillas chicas en los flancos altos: la cocina y el pasillo, con la luz cálida de adentro; en la
  // sombra es lo que dice «acá vive gente» y da la escala del habitáculo)
  for (const deg of [77, 103]) for (let x = 23.7; x < 30.4; x += 1.1) {   // (entre el nombre, 54°…74°, y los pasamanos, a 80°)
    const d = radial(deg * Math.PI / 180), q = new THREE.Quaternion().setFromUnitVectors(V3(0, 0, 1), d);
    const gl = new THREE.Mesh(new THREE.CircleGeometry(0.1, 16), portMat); gl.position.set(x, 0, 0).addScaledVector(d, 3.445); gl.quaternion.copy(q); add(gl);
    const fr = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.022, 6, 20), M.darkAlu); fr.position.set(x, 0, 0).addScaledVector(d, 3.44); fr.quaternion.copy(q); add(fr);
  }
  for (const deg of [-65, 245]) for (const x of [24.2, 26.8, 29.6]) {
    const d = radial(deg * Math.PI / 180), q = new THREE.Quaternion().setFromUnitVectors(V3(0, 0, 1), d);
    const gl = new THREE.Mesh(new THREE.CircleGeometry(0.24, 24), portMat); gl.position.set(x, 0, 0).addScaledVector(d, 3.445); gl.quaternion.copy(q); add(gl);
    const fr = new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.05, 8, 28), M.darkAlu); fr.position.set(x, 0, 0).addScaledVector(d, 3.44); fr.quaternion.copy(q); add(fr);
  }

  // ── 5 · reflectores de trabajo en el anillo exterior del cuadro de proa, apuntados a popa a lo largo de los tanques:
  // iluminan la cuna cuando la nave está acoplada (el brazo del depósito cambia tanques) o a la sombra ──
  const floods: THREE.SpotLight[] = [], floodGlows: THREE.Sprite[] = [];
  const floodLens = new THREE.MeshBasicMaterial({ color: 0x2a2a2a, toneMapped: false });
  const floodGlowTex = (() => { const { c, x } = canvas(64, 64), gr = x.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,250,235,1)'); gr.addColorStop(0.3, 'rgba(255,240,210,0.5)'); gr.addColorStop(1, 'rgba(255,240,210,0)'); x.fillStyle = gr; x.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();
  // (en las puntas de los rayos: en los ángulos de los tanques quedaban en su camino de salida)
  for (const deg of [0, 90, 180, 270]) {
    const d = radial(deg * Math.PI / 180), p = V3(FRAMES[0] + 0.1, 0, 0).addScaledVector(d, OUT_R + 2.6);   // en un mástil corto: más lejos de los domos, la luz baja pareja a lo largo
    const box = new THREE.Mesh(roundedBoxGeometry(0.34, 0.36, 0.36, 2, 0.04), M.darkAlu); box.position.copy(p).add(V3(0.12, 0, 0)); add(box);
    { const lens = new THREE.Mesh(new THREE.CircleGeometry(0.13, 16), floodLens); lens.rotation.y = -Math.PI / 2; lens.position.copy(p).add(V3(-0.065, 0, 0)); add(lens); }
    add(strut(V3(FRAMES[0], 0, 0).addScaledVector(d, OUT_R), p, 0.05, M.darkAlu));
    const sl = spotLamp(LAMP_K.flood, null, 0, 70, 0.5, 0.95); sl.position.copy(p); sl.target.position.copy(V3(-8, 0, 0).addScaledVector(d, RING_R + 1.5)); g.add(sl, sl.target); floods.push(sl);
    const gw = new THREE.Sprite(new THREE.SpriteMaterial({ map: floodGlowTex, color: new THREE.Color(5, 4.6, 4), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, opacity: 0 })); gw.position.copy(p).add(V3(-0.08, 0, 0)); gw.scale.setScalar(1.3); g.add(gw); floodGlows.push(gw);
  }

  // luces de navegación: roja a babor, verde a estribor, estroboscópicas blancas en los extremos. Ahora son puntos
  // del mismo conjunto que el gálibo (un draw call), se agrupan con él y su destello va con el MT de la simulación.
  const mk: Marker[] = [], markerSets: ReturnType<typeof markerLights>[] = [];
  const light = (p: V, n: V, color: number, kind: 'steady' | 'strobe', size: number, phase = 0) => {
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.1, 12), M.darkAlu); base.position.copy(p).addScaledVector(n, -0.08); base.quaternion.setFromUnitVectors(V3(0, 1, 0), n); add(base);
    mk.push({ p: p.clone(), color, size, kind: kind === 'strobe' ? 1 : 0, phase, n: n.clone() });
  };
  light(V3(24.0, 3.55, 0), V3(0, 1, 0), 0xff2a1a, 'steady', 1.8); light(V3(24.0, -3.55, 0), V3(0, -1, 0), 0x2aff5a, 'steady', 1.8);
  // las puntas de los radiadores siguen su despliegue: van en el panel y forman su propio conjunto de puntos
  for (const w of wings) {
    const tip = w.segs[3], col = w.s > 0 ? 0xff2a1a : 0x2aff5a, lp = V3(-5.0, w.s * 11.25, 0);
    const wingMarks = markerLights([{ p: lp, color: col, size: 0.16, n: V3(0, 0, 1) }], { minPx: 6, gain: 0.4 });
    tip.add(wingMarks.points); markerSets.push(wingMarks);
  }
  light(V3(FRAMES[0], 0, OUT_R + 0.3), V3(0, 0, 1), lampColor(LAMP_K.runway).getHex(), 'strobe', 2.0, 0); light(V3(FRAMES[2], 0, -OUT_R - 0.3), V3(0, 0, -1), lampColor(LAMP_K.runway).getHex(), 'strobe', 2.0, 0.6);
  light(V3(36.05, 0.5, 0.5), V3(1, 0, 0), lampColor(LAMP_K.runway).getHex(), 'steady', 0.8); light(V3(36.05, -0.5, 0.5), V3(1, 0, 0), lampColor(LAMP_K.runway).getHex(), 'steady', 0.8);

  // ── luces de posición de la estructura: ámbar en las puntas de los rayos de la cuna y en los cuadros de la celosía,
  // rojas de zona de radiación en el borde del escudo (latido), violeta tenue sobre el anillo de pliegue y destellos
  // blancos en las puntas de las alas fijas. Un punto por luz (una sola llamada de dibujo); a cualquier distancia
  // miden un par de píxeles, como una lámpara real vista de lejos. Marcan la escala de la nave en la sombra.
  // (pocas y agrupadas por función, con tamaño según su jerarquía: con una por rayo y por viga eran ochenta puntos
  // iguales que de lejos se leían como confeti; ahora marcan sólo los extremos de la estructura)
  // gálibo de la cuna: ámbar a proa y rojo a popa, sólo en las cuatro puntas cardinales de cada cuadro extremo
  for (const x of [FRAMES[0], FRAMES[2]]) for (let k = 0; k < 12; k += 3) mk.push({ p: V3(x + (x > 0 ? 0.24 : -0.24), 0, 0).addScaledVector(radial(spokeAng(k)), OUT_R + 0.12), color: x > 0 ? 0xffb04a : 0xff2a14, size: 0.07 });
  // celosía de popa: un par en el primer cuadro y otro en el último
  for (const b of [0, bays]) for (const c of [corners[0], corners[2]]) mk.push({ p: V3(BOOM_X0 - b * bayL, c.y * 1.09, c.z * 1.09), color: 0xffb04a, size: 0.045 });
  // escudo: cuatro rojas de zona de radiación que laten despacio
  for (let k = 0; k < 4; k++) mk.push({ p: V3(SHIELD_X + 0.12, 0, 0).addScaledVector(radial((k / 4) * Math.PI * 2 + Math.PI / 4), SHIELD_R + 0.04), color: 0xff3020, size: 0.09, kind: 2, phase: 0 });
  // destellos blancos en las puntas de las alas fijas (lo más lejos del eje: dan la envergadura en la sombra)
  for (const s of [1, -1]) mk.push({ p: V3(23.1, 0, s * 43.75), color: lampColor(LAMP_K.runway).getHex(), size: 0.22, kind: 1, phase: s > 0 ? 0.2 : 0.75 });
  for (const s of [1, -1]) mk.push({ p: V3(31.3, s * 2.5, 2.2), color: lampColor(LAMP_K.runway).getHex(), size: 0.05, kind: 2, phase: s > 0 ? 0 : 0.5 });
  const markers = markerLights(mk, { minPx: 6, gain: 0.4 }); g.add(markers.points); markerSets.push(markers);

  // ── sombras y fusión de lo estático (los tanques, las alas, la antena y las plumas quedan aparte) ──
  g.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh && !(m.material instanceof THREE.ShaderMaterial)) { m.castShadow = true; m.receiveShadow = true; } });
  dish.receiveShadow = false;
  for (const p of plumes) p.castShadow = p.receiveShadow = false;
  void noseHull; void coreTank;
  mergeStatic(fineG, new Set());
  const keep = new Set<THREE.Object3D>([fineG, hga, opt, markers.points, ...dropTanks, ...wings.map(w => w.root), ...plumes]);
  mergeStatic(g, keep);
  // oclusión del haz de tanques: a lo largo de la cuna, entre el tanque central y la línea de los largueros exteriores
  // (con la sombra de contacto de los tres cuadros de la cuna sobre los tanques)
  const aoF = aoFrame(V3(1, 0, 0), TANK_X1, TANK_X0, CORE_R - 0.5, OUT_R + 0.3, 1, FRAMES);
  applyExteriorFill(g, new Set([M.coreFace]), aoF);

  // modo eléctrico (Brayton, hasta 1,2 MW): sin empuje, el núcleo sigue a ≈ 1.150 K; su cara, al fondo de la garganta,
  // brilla naranja opaco y entibia el arranque de la campana (rojo apagado que se pierde hacia la boca)
  const IDLE_HEAT = 0.46;
  let nozzleHeat = IDLE_HEAT, radDeploy = 0, camPos = new THREE.Vector3();
  const ENV_K = new Map<THREE.Material, number>([
    [M.alu, 1.0], [M.darkAlu, 0.9], [M.shield, 1.0], [M.core, 0.8], [M.gold, 1.1], [M.nozzle, 0.6], [M.nozzleIn, 0.7], [M.coreFace, 0.15], [M.glass, 1.6],
    [ringCase, 1.0], [M.hull, 0.35], [M.beta, 0.12], [M.rad, 0.45], [M.graphite, 0.35], [M.black, 0.25], [M.stripe, 0.3], [M.tank, 0.25],
  ]);
  const camWorld = new THREE.Vector3(), tmpV = new THREE.Vector3();
  // (para las capturas de desarrollo: deja los radiadores y el calor de las toberas en su estado final sin esperar el
  // minuto del despliegue)
  g.userData.settle = (deployed: boolean, heat = IDLE_HEAT) => { radDeploy = deployed ? 1 : 0; nozzleHeat = heat; };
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
      // anillo de pliegue: la junta brilla con la energía de formación y queda latiendo en el tránsito
      { const ph = sim.warp.phase, form = ph === 'forming' ? Math.min(1, sim.warp.formEnergyPaid / WARP.formationEnergy) : 0;
        // (en reposo, las bobinas superconductoras quedan en espera con una corriente de mantenimiento: la junta deja ver
        // un violeta tenue que respira despacio; marca el anillo en la sombra y da escala)
        const standby = 0.3 + 0.06 * Math.sin(now * 0.8);
        const k = ph === 'transit' ? 0.85 + 0.15 * Math.sin(now * 2.1) : Math.max(standby, form * (0.75 + 0.25 * Math.sin(now * 9 * (0.4 + form))));
        ringSeamMat.opacity += (k - ringSeamMat.opacity) * Math.min(1, dt * 4);
        ringCase.emissive.setRGB(0.012 * ringSeamMat.opacity, 0.008 * ringSeamMat.opacity, 0.03 * ringSeamMat.opacity); }
      // tanques desmontables: se ven los acoplados (los vacíos ya se soltaron)
      const nT = s.tanks?.length ?? 0;
      // los soltados se alejan a la velocidad de los resortes, girando despacio; durante la purga, el acople ventea gas
      const jet = s.jettisoned ?? [], rel = s.tankRelease, purging = !!rel && sim.t - rel.t0 < 20;
      const present = new Set(s.tankSlots && s.tankSlots.length === nT ? s.tankSlots : Array.from({ length: nT }, (_, k) => k));
      dropTanks.forEach((t, i) => {
        const j = !present.has(i) ? jet.find(q => q.slot === i) : undefined;
        const base = t.userData.base as THREE.Vector3, dir = t.userData.dir as THREE.Vector3;
        if (j) {
          // cuerpo libre: su movimiento es el de la separación en el marco que tenía la nave al soltarlo, más lo que se
          // apartó por el empuje de la nave (inercial); se pasa al marco de la nave de ahora (que puede haber girado)
          const el = Math.max(0, sim.t - j.t);
          const q0 = new THREE.Quaternion(j.q0.x, j.q0.y, j.q0.z, j.q0.w), qInv = new THREE.Quaternion(s.q.x, s.q.y, s.q.z, s.q.w).invert();
          const p = base.clone().addScaledVector(dir, SEPARATION_V * el).applyQuaternion(q0).add(V3(j.dp.x, j.dp.y, j.dp.z)).applyQuaternion(qInv);
          t.position.copy(p);
          t.visible = el < 900 && p.length() < 30_000;
          // los empujadores dan una traslación pura (sin giro) hasta que el tanque despeja las puntas de los rayos
          // (≈ 15 s); recién después aparece el giro residual de la separación (centésimas de grado por segundo)
          const tip = Math.max(0, el - 15);
          const tumble = new THREE.Quaternion().setFromEuler(new THREE.Euler(tip * 0.003 * (i % 2 ? 1 : -1), tip * 0.0015, tip * 0.002));
          t.quaternion.copy(qInv).multiply(q0).multiply(tumble);
        } else { t.visible = present.has(i); t.position.copy(base); t.rotation.set(0, 0, 0); }
        puffs[i].visible = purging && present.has(i) && rel!.slots.includes(i);
      });
      puffMat.opacity = purging ? 0.55 + 0.35 * Math.sin(now * 13) : 0;
      { const cryoOk = s.cryo && s.components.cryo.status === 'ok';
        const rate = tankBoilRate(s, s.tel.irradiance, s.tel.illuminated, cryoOk, s.tel.tankExposure);
        const k = THREE.MathUtils.clamp(rate / 0.02, 0, 1);
        for (const v of vents) v.visible = k > 0.01 && v.parent!.visible;
        ventMat.opacity = k * (0.09 + 0.05 * lampFlicker(sim.t, 'vent:albatros', 3, 0.4));
        frostMat.opacity = (s.cryo && cryoOk ? 0.5 : 0.16) * (0.75 + 0.25 * k); }
      // alquitrán/PSC del RCS: se acumula con la hidracina quemada (fracción determinista del estado)
      if (rcsSootMat) rcsSootMat.opacity = 0.7 + 0.3 * THREE.MathUtils.clamp(1 - s.n2h4 / SHIP.hydrazineMax, 0, 1);
      // radiadores: despliegue en ~15 s, en acordeón (cada segmento se abre sobre el anterior)
      // radiadores: primero gira la raíz (hasta quedar horizontal) y después el acordeón se abre con todas las uniones al
      // mismo ángulo (lazos de cable); plegar es lo mismo al revés. ≈ 1 min
      radDeploy += ((s.radDeployed ? 1 : 0) - radDeploy) * Math.min(1, dt * 0.12);
      const dRoot = THREE.MathUtils.smoothstep(radDeploy, 0, 0.35), dFold = THREE.MathUtils.smoothstep(radDeploy, 0.35, 1);
      // plegados, sólo irradian las caras de afuera del paquete (y el lazo baja la potencia): el rojo apenas se insinúa
      // el brillo ya no sigue al despliegue sino al circuito primario real; el despliegue sólo decide qué caras irradian
      const heat = THREE.MathUtils.clamp((s.tPrimary - 560) / 220, 0, 1) * THREE.MathUtils.clamp(s.tel.heatPrimaryOut / 1.5e6, 0.25, 1);
      radHeatP.value = dFold * (0.2 + 0.8 * heat) * (0.4 + 0.6 * s.coolant.port);
      radHeatS.value = dFold * (0.2 + 0.8 * heat) * (0.4 + 0.6 * s.coolant.stbd);
      { const dmg = (ids: string[], coolant: number) => {
          let d = 0;
          for (const id of ids) { const c = s.components[id]; if (!c) continue; d = Math.max(d, 1 - c.health); if (c.status !== 'ok') d = Math.max(d, 0.3); if (c.leak) d = Math.max(d, 0.45); }
          return THREE.MathUtils.clamp(d + (1 - coolant) * 0.25, 0, 1);
        };
        radDmgU.value.set(dmg(['rad_p1', 'rad_p2'], s.coolant.port), dmg(['rad_s1', 'rad_s2'], s.coolant.stbd)); }
      for (const w of wings) w.segs.forEach((seg, k) => {
        // la charnela de arriba gira el panel hacia +z local, la de abajo hacia −z: así se cierran cara contra cara
        seg.rotation.x = k === 0 ? w.s * (1 - dRoot) * Math.PI / 2 : w.sig[k] * w.s * (1 - dFold) * Math.PI;
      });
      // toberas y plumas
      const thr = act ? act.thrustMain / SHIP.main.thrust : 0;
      nozzleHeat += ((thr > 0.001 ? Math.max(IDLE_HEAT, 0.35 + 0.65 * thr) : IDLE_HEAT) - nozzleHeat) * Math.min(1, dt * (thr > 0.001 ? 0.25 : 0.02));
      // (por fuera, la campana sólo se calienta con el chorro: en modo eléctrico el calor del núcleo no llega)
      nozzleHeatU.value = Math.max(0, (nozzleHeat - IDLE_HEAT) / (1 - IDLE_HEAT)); nozzleInHeatU.value = nozzleHeat;
      // con el motor encendido la cara del núcleo es blanca/azul: el brillo naranja de reposo casi desaparece
      { const on = thr > 0.001 ? 0.9 + 0.1 * thr : 0, cool = Math.max(0, nozzleHeat - IDLE_HEAT), idle = (1 - on) * Math.min(1, nozzleHeat / IDLE_HEAT);
        M.coreFace.emissive.setRGB(3.2 * on + 0.9 * cool + 2.6 * idle, 2.6 * on + 0.18 * cool * cool + 0.62 * idle, 1.8 * on + 0.02 * cool + 0.1 * idle);
        throatIdleU.value = idle; idleMat.opacity = idle * 0.85; }
      const tv = thr > 0.001 ? 0.35 + 0.65 * thr : 0;
      // longitud del cono con el empuje, y cámara en el marco de cada boca (el volumen se integra en coordenadas locales)
      const plumeK = 0.75 + 0.45 * thr;
      g.updateMatrixWorld();
      camWorld.copy(camPos);
      for (let i = 0; i < plumes.length; i++) {
        const p = plumes[i], pm = plumeMats[i];
        p.visible = tv > 0;
        p.scale.set(1, plumeK, 1);
        pm.uniforms.uT.value = tv; pm.uniforms.uTime.value = now;
        pm.uniforms.uCam.value.copy(p.worldToLocal(tmpV.copy(camWorld)));
      }
      // el resplandor de la boca ya no depende del azar global: una oscilación ligada al tiempo es reproducible
      exitMat.opacity = tv * (0.88 + 0.12 * Math.sin(now * 13));
      plumeLight.intensity = tv * 140; plumeLight.visible = tv > 0;
      // antena de alta ganancia: apunta a casa
      let homeW: THREE.Vector3 | null = null;
      const hm = sim.home;
      if (s.systemId === hm.systemId) { const u = sim.u.sys(hm.systemId).stateOf(hm.id, sim.t).r; homeW = V3(u.x - s.r.x, u.y - s.r.y, u.z - s.r.z); }
      else if (s.systemId !== 'transito') { const a = sim.u.galacticMeters(s.systemId, s.r), b = sim.u.galacticMeters(hm.systemId, { x: 0, y: 0, z: 0 }); homeW = V3(b.x - a.x, b.y - a.y, b.z - a.z); }
      if (homeW && homeW.lengthSq() > 1) {
        const dl = homeW.normalize().applyQuaternion(new THREE.Quaternion(s.q.x, s.q.y, s.q.z, s.q.w).invert());
        if (dl.z < -0.2) dl.z = -0.2;
        hga.quaternion.slerp(new THREE.Quaternion().setFromUnitVectors(V3(0, 0, 1), dl.normalize()), Math.min(1, dt * 0.8));
        opt.quaternion.copy(hga.quaternion);
      }
      // los destellos de las luces siguen el reloj de misión; el tamaño en pantalla lo calcula el shader de puntos
      g.updateMatrixWorld(); aoF.inv.value.copy(g.matrixWorld).invert(); const camL = g.worldToLocal(camWorld.copy(camPos));
      for (const set of markerSets) set.setTime(sim.t);
      M.glass.emissive.setHex(s.docked ? 0x0b1824 : 0x081420);
      // detalle fino: de lejos no se dibuja
      const far = camL.length() > 120;
      fineG.visible = !far; for (const o of fine) o.visible = !far;
      // reflectores: acoplada (cambio de tanques) o a la sombra; los ojos de buey brillan más de noche
      const dark = sim.illumination < 0.2, on = !!s.docked || dark;
      // intensidad en candela con caída al cuadrado: los focos iluminan la cuna a 5–15 m, no a 70 m
      for (const f of floods) f.intensity = on ? 420 : 0;
      for (const gw of floodGlows) gw.material.opacity = on ? 1 : 0;
      if (on) floodLens.color.setRGB(7, 6.6, 5.8); else floodLens.color.setHex(0x2a2a2a);
      portMat.emissiveIntensity = dark ? 4.5 : 3.2;
    },
  };
}

// Depósito de propelente automático en un punto de Lagrange (vista exterior). Marco propio: +Z = eje del puerto de
// acople (el plano de acople a 45 m del centro, como StationDef.port); +Y = el "arriba" con el que se acopla la nave.
//
// Arquitectura (de proa, el puerto, a popa), pensada como un depósito de verdad (sin tripulación, servido por robots):
//  · nodo de transferencia presurizado de 4,4 m con el adaptador de acople, focos de aproximación, baliza y blanco de
//    acople; a sus costados, las dos esferas de hidracina;
//  · brazo robótico de 33 m (dos plumas de 16,5 m forradas en tela beta, seis articulaciones, efector con trampa de
//    cables, cámara y foco) montado sobre un pedestal del nodo: cambia los tanques desmontables de la nave acoplada;
//  · cargador: los tanques desmontables listos para entregar, los MISMOS que lleva la Albatros (cápsulas de 5,1 m ×
//    32 m con tela beta blanca, bandas de agarre y el agarre normalizado del brazo), en cunas abiertas alrededor de la
//    celosía; un puesto vacío;
//  · módulo criogénico (criorrefrigeradores Brayton, bombas y colector) con sus dos alas de radiadores;
//  · cuatro tanques de almacenamiento a granel (LH₂, 6,8 m × 28 m) con aislamiento multicapa plateado;
//  · bus de aviónica a popa con la antena, los rastreadores estelares y dos alas solares enrollables que siguen al Sol.
// Celosía central de 3,2 m de lado y 80 m, con largueros, marcos y diagonales; el detalle fino (pasamanos, pernos,
// abrazaderas) sólo se dibuja de cerca.
import * as THREE from 'three';
import { roundedBoxGeometry } from './staticGeometry.ts';
import type { StationModel } from './station.ts';
import { canvas, rng, betaClothTextures, hullTextures, decalTexture, strut } from './exterior.ts';
import { radiatorPBR, foilPBR, solarCells, solarBackTex, microDetail, dishTexture } from './exteriorFx.ts';
import { mergeStatic } from './merge.ts';
import { lampColor, LAMP_K, spotLamp, markerLights, ledLensMaterial, floodlightParts, type Marker, type MarkerKind } from './artificialLight.ts';
import { ALB, serviceInterface, serviceStateKey, type DockedShip } from '../ship/service.ts';
import { ARM, DEPOT, ArmSequencer, planPort, zonesFor, serviceJobs, type ArmState, type Job, type PortPlan, type Prep } from '../ship/armPlan.ts';

export { DEPOT_PORT_Z } from '../ship/armPlan.ts';
/** Agarre normalizado de los tanques desmontables de la Albatros, en el marco de la nave: x de la base (hacia proa, del
 *  lado del depósito con la nave acoplada, donde llega el brazo) y radio de la cara de la placa desde el eje de la nave.
 *  Es el puerto de carga de esos tanques (ship/service.ts, de donde salen las medidas): el brazo apunta exactamente ahí. */
export const TANK_GRIP_X = ALB.GRIP_X, TANK_GRIP_R = ALB.GRIP_R;

type V = THREE.Vector3;
const P = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** Punto a radio r del eje Z, en el ángulo a (rad) y la altura z. */
const pol = (a: number, r: number, z: number) => P(Math.cos(a) * r, Math.sin(a) * r, z);
const DEG = Math.PI / 180;
const MZ1_AO = 34.2;   // punta de proa del cargador (MZ0 + TL)

// ───────────────────────────── luces de posición (un solo punto por luz, una sola llamada de dibujo) ─────────────────────────────
// Las luces de posición viven en el modelo compartido de iluminación artificial (fase determinista y un solo draw call).
export { markerLights };
export type { Marker, MarkerKind };

/** Texturas caras de generar (un millón de píxeles en JS cada una): una sola vez por sesión, compartidas entre el
 *  depósito y la Albatros (que se construyen juntas al llegar al depósito). */
const texMemo = new Map<string, unknown>();
export function memoTex<T>(key: string, make: () => T): T { if (!texMemo.has(key)) texMemo.set(key, make()); return texMemo.get(key) as T; }

/**
 * Piel de los tanques desmontables (los de la Albatros y los del cargador del depósito): aislamiento multicapa con la
 * capa exterior de tela beta, en mantas de ≈ 2 m a lo largo por un sexto de vuelta, cada una de su lote (unas más
 * nuevas, otras amarillentas por el ultravioleta), costuras con pespunte, lengüetas de velcro y ojales de atado,
 * mugre en las costuras y raspones del brazo, dos anillos azules de identificación del contenido (LH₂) cerca de cada
 * domo y la flecha del sentido de flujo. Una sola textura para el tanque entero (u alrededor, v a lo largo de la
 * cápsula); cada tanque usa una copia girada (comparten la imagen en la GPU).
 */
export function tankSkin() {
  return memoTex('tankSkin', () => {
    const W = 1024, H = 2048, r = rng(5150), { c, x } = canvas(W, H);
    const rows = 16, cols = 6, rh = H / rows, cw = W / cols;
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const t = r(), v = t < 0.12 ? 238 : t < 0.3 ? 192 + r() * 12 : 210 + r() * 18, yel = t > 0.85 ? 12 + r() * 12 : r() * 4;
      x.fillStyle = `rgb(${v | 0},${(v - yel * 0.4) | 0},${(v - yel * 1.5 - 4) | 0})`; x.fillRect(i * cw, j * rh, cw, rh);
      // arrugas suaves de la manta (sombras alargadas a lo largo)
      for (let k = 0; k < 10; k++) { const px = i * cw + r() * cw, py = j * rh + r() * rh, g = x.createRadialGradient(px, py, 0, px, py, 20 + r() * 40); g.addColorStop(0, `rgba(90,88,80,${0.05 + r() * 0.06})`); g.addColorStop(1, 'rgba(90,88,80,0)'); x.fillStyle = g; x.fillRect(px - 60, py - 60, 120, 120); }
    }
    // mugre: manchas grandes y muy tenues (manipulación en los depósitos)
    for (let k = 0; k < 40; k++) { const px = r() * W, py = r() * H, rr = 20 + r() * 60, g = x.createRadialGradient(px, py, 0, px, py, rr); g.addColorStop(0, `rgba(80,72,60,${0.015 + r() * 0.035})`); g.addColorStop(1, 'rgba(80,72,60,0)'); x.fillStyle = g; x.fillRect(px - rr, py - rr, rr * 2, rr * 2); }
    // costuras: cinta gris con mugre a los lados y pespunte
    const seam = (x0: number, y0: number, x1: number, y1: number) => {
      x.strokeStyle = 'rgba(60,58,54,0.26)'; x.lineWidth = 18; x.beginPath(); x.moveTo(x0, y0); x.lineTo(x1, y1); x.stroke();
      x.strokeStyle = 'rgba(150,150,146,0.9)'; x.lineWidth = 5; x.beginPath(); x.moveTo(x0, y0); x.lineTo(x1, y1); x.stroke();
      x.setLineDash([4, 4]); x.strokeStyle = 'rgba(40,40,40,0.45)'; x.lineWidth = 1; x.beginPath(); x.moveTo(x0 + (y1 - y0 ? 0 : 0), y0); x.lineTo(x1, y1); x.stroke(); x.setLineDash([]);
    };
    for (let i = 0; i <= cols; i++) seam(i * cw, 0, i * cw, H);
    for (let j = 0; j <= rows; j++) seam(0, j * rh, W, j * rh);
    // ojales de atado en los cruces y lengüetas de velcro sobre las costuras largas
    for (let i = 0; i <= cols; i++) for (let j = 0; j <= rows; j++) { x.fillStyle = '#2a2a2c'; x.beginPath(); x.arc(i * cw, j * rh, 5, 0, 7); x.fill(); x.fillStyle = '#9a9a96'; x.beginPath(); x.arc(i * cw, j * rh, 2.5, 0, 7); x.fill(); }
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) if (r() < 0.6) { x.fillStyle = 'rgba(70,72,76,0.9)'; x.fillRect(i * cw - 7, j * rh + rh * (0.3 + r() * 0.4), 14, 26); }
    // anillos azules de identificación (LH₂) cerca de los domos y flechas de flujo hacia popa
    for (const yc of [H * 0.11, H * 0.125, H * 0.875, H * 0.89]) { x.fillStyle = 'rgb(28,64,132)'; x.fillRect(0, yc - 9, W, 18); }
    x.fillStyle = 'rgba(40,52,72,0.6)'; x.font = '700 22px "Segoe UI", Arial, sans-serif'; x.textAlign = 'center';
    for (let i = 0; i < cols; i++) { const cx = (i + 0.5) * cw, cy = H * 0.15; x.beginPath(); x.moveTo(cx - 9, cy); x.lineTo(cx + 9, cy); x.lineTo(cx + 9, cy + 26); x.lineTo(cx + 17, cy + 26); x.lineTo(cx, cy + 44); x.lineTo(cx - 17, cy + 26); x.lineTo(cx - 9, cy + 26); x.closePath(); x.fill();
      x.fillText('LH₂', cx, cy - 10); x.fillText('FLUJO', cx, cy + 68); }
    // raspones y huellas del brazo alrededor del agarre (una por sexto, cerca del tercio de popa)
    for (let i = 0; i < cols; i++) for (let k = 0; k < 16; k++) { const px = (i + 0.5) * cw + (r() - 0.5) * 120, py = H * 0.33 + (r() - 0.5) * 140; x.strokeStyle = `rgba(70,62,52,${0.15 + r() * 0.3})`; x.lineWidth = 1 + r() * 2.5; x.beginPath(); x.moveTo(px, py); x.lineTo(px + (r() - 0.5) * 60, py + (r() - 0.5) * 20); x.stroke(); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.anisotropy = 8;
    return t;
  });
}

/**
 * Relieve de las mantas de los tanques desmontables (mismo trazado que tankSkin: 6 mantas alrededor por 16 a lo largo):
 * cada manta, rellena de capas de lámina y separadores, se infla entre las costuras como un acolchado (unos centímetros),
 * con la costura hundida, arrugas largas y suaves y las lengüetas de velcro apenas en relieve. Es lo que de lejos hace
 * leer el tanque como una pieza de hardware forrada y no como un cilindro liso: con el sol rasante cada manta toma su
 * propio degradé. Sólo frecuencias bajas (unas decenas de ciclos por vuelta): con mipmaps no hace moiré, ni siquiera en
 * los domos, donde las columnas convergen.
 */
export function tankQuilt() {
  return memoTex('tankQuilt', () => {
    const W = 384, H = 1024, cols = 6, rows = 16, r = rng(808);
    const h = new Float32Array(W * H);
    // arrugas: unas pocas ondas largas por manta, con fase propia
    const wr = Array.from({ length: cols * rows }, () => [r() * 6.28, r() * 6.28, 0.5 + r(), r() * 0.6 - 0.3]);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const fu = (x / W) * cols, fv = (y / H) * rows, i = Math.floor(fu), j = Math.floor(fv), u = fu - i, v = fv - j;
      // acolchado: sube rápido desde la costura y queda casi plano en el medio
      const pu = Math.pow(Math.sin(Math.PI * u), 0.45), pv = Math.pow(Math.sin(Math.PI * v), 0.45);
      const w = wr[(j * cols + i) % wr.length];
      const wrinkle = 0.12 * Math.sin(u * 9 * w[2] + v * 3 + w[0]) * Math.sin(v * 5 + w[1]) * pu * pv;
      // lengüetas de velcro sobre la costura larga (a un tercio de la manta)
      const tab = (Math.abs(u - 0.0) < 0.035 || Math.abs(u - 1.0) < 0.035) && Math.abs(v - 0.45 - w[3] * 0.3) < 0.08 ? 0.35 : 0;
      h[y * W + x] = pu * pv + wrinkle + tab;
    }
    const { c, x } = canvas(W, H), img = x.createImageData(W, H), d = img.data;
    const k = 2.2;   // pendiente: con el normalScale del material queda en unos pocos grados en el medio de la manta
    for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) {
      const xl = (xx - 1 + W) % W, xr = (xx + 1) % W, yu = Math.max(0, y - 1), yd = Math.min(H - 1, y + 1);
      // (alturas en «manta = 1»: el paso de un píxel en u es más largo que en v; se compensa con la proporción real)
      const dx = (h[y * W + xr] - h[y * W + xl]) * k * (W / cols) / 42, dy = (h[yd * W + xx] - h[yu * W + xx]) * k * (H / rows) / 64;
      const nx = -dx, ny = dy, nz = 1, l = Math.hypot(nx, ny, nz), o = (y * W + xx) * 4;
      d[o] = (nx / l * 0.5 + 0.5) * 255; d[o + 1] = (ny / l * 0.5 + 0.5) * 255; d[o + 2] = (nz / l * 0.5 + 0.5) * 255; d[o + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; t.anisotropy = 8;
    return t;
  });
}

// ───────────────────────────── luz de relleno de los exteriores (nave capital y depósito) ─────────────────────────────
/**
 * Relleno compartido por los materiales de la Albatros y del depósito: el lado en sombra nunca queda en negro puro (la
 * Tierra y la Luna llenas, el depósito y la nave iluminándose entre sí); es lo que hace el ojo, y lo que hace cualquier
 * fotografía expuesta para la parte iluminada. Dos términos, sólo en estos materiales (una luz de verdad bañaría
 * también planetas y estaciones):
 *  · relleno difuso frío que llega desde detrás de la cámara (más fuerte en las caras que la miran: modela el volumen);
 *  · borde: un filo tenue en las siluetas, de la luz que rebota en el resto de la estructura.
 * setFill escala los dos (la nave en tránsito o lejos de todo queda más oscura).
 */
//
// Además, en estos materiales la luz indirecta de la escena (ambiente, hemisférica y la irradiancia del mapa de entorno,
// que trae el disco del sol y los planetas y bañaba la nave entera como una caja de luz de estudio) queda reducida a
// una fracción: en el espacio hay UNA luz, el sol, y la cara en sombra recibe muy poco. Lo que sí se conserva es el
// reflejo especular del entorno (el metal sigue mostrando el sol, la Tierra y la estructura vecina).
// Oclusión ambiental procedimental (por modelo, en su propio marco): el haz de tanques alrededor de un eje tapa el cielo
// de las caras que miran hacia adentro y de todo lo que queda hundido en el haz (tanque central, cuadros, colectores).
// Contraluz: con el sol detrás del objeto, un filo brillante en las siluetas (la luz rasante que atraviesa las fibras
// de la tela beta y las arrugas de las mantas), del color del sol.
// (piso de sombra: con el relleno de antes, a la sombra la nave se hundía en el negro del fondo y sólo se leían los
// blancos al sol; ahora el lado en sombra queda en un azul pizarra con volumen, frío contra el sol cálido)
const FILL_U = {
  // (ronda 4: relleno y luz indirecta difusa un 40 % más bajos y el sol directo algo más fuerte: con el relleno de antes
  // la nave se leía como una maqueta de plástico gris, sin una luz principal con carácter; ahora la cara al sol manda,
  // las sombras proyectadas se leen y la cara en sombra queda en un azul pizarra profundo, nunca en negro puro)
  uFillCol: { value: new THREE.Color(0.05, 0.06, 0.088) }, uRimCol: { value: new THREE.Color(0.03, 0.045, 0.08) },
  uIndK: { value: new THREE.Vector2(0.34, 1.0) },    // fracción de la luz indirecta difusa y especular de la escena
  uSunK: { value: 1.22 },                            // refuerzo del sol directo (difuso y especular) en estos materiales
  uSunRim: { value: 0.75 },
  // contraluz frío del lado opuesto al sol (la luz que devuelven la Tierra, la galaxia y la estructura vecina): un filo
  // azulado en las siluetas en sombra que las separa del fondo
  uColdRim: { value: new THREE.Color(0.14, 0.21, 0.36) },
};
const FILL_BASE = { fill: FILL_U.uFillCol.value.clone(), rim: FILL_U.uRimCol.value.clone(), cold: FILL_U.uColdRim.value.clone() };
let fillK = 1, fillIllum = 1;
const fillStar = new THREE.Color(1, 1, 1);
function applyExteriorFillUniforms() {
  const k = fillK * (0.3 + 0.7 * fillIllum);
  FILL_U.uFillCol.value.copy(FILL_BASE.fill).multiply(fillStar).multiplyScalar(k);
  FILL_U.uRimCol.value.copy(FILL_BASE.rim).multiply(fillStar).multiplyScalar(k);
  FILL_U.uColdRim.value.copy(FILL_BASE.cold).multiplyScalar(fillK);
}
export function setExteriorFill(k: number) { fillK = k; applyExteriorFillUniforms(); }
/** La estrella del sistema tiñe también el relleno y el contraluz; en eclipse el lado en sombra se apaga. */
export function setExteriorStarlight(star: THREE.Color, illumination: number) {
  fillStar.copy(star); fillIllum = THREE.MathUtils.clamp(illumination, 0, 1); applyExteriorFillUniforms();
}
/** Marco de la oclusión de un modelo: inversa de su matriz de mundo (se actualiza cada cuadro), eje del haz, tramo a lo
 *  largo del eje (a0, a1) y radios (interior, exterior) entre los que la oclusión crece hacia adentro. */
/*  grime: fuerza de la mugre a gran escala (manchas de varios metros, vetas a lo largo del eje y variación de
 *  rugosidad: sin eso, a cien metros cada manta y cada chapa se ve recién salida de fábrica). rings: hasta cuatro
 *  posiciones a lo largo del eje donde un cuadro o una banda abraza el haz (sombra de contacto de ±0,9 m sobre los
 *  tanques y lo que pasa cerca); 1e5 = sin uso. */
export interface AoFrame { inv: { value: THREE.Matrix4 }; ax: { value: THREE.Vector3 }; span: { value: THREE.Vector2 }; rad: { value: THREE.Vector2 }; grime: { value: number }; rings: { value: THREE.Vector4 } }
export function aoFrame(ax: THREE.Vector3, a0: number, a1: number, rIn: number, rOut: number, grime = 1, rings: number[] = []): AoFrame {
  const r = [...rings, 1e5, 1e5, 1e5, 1e5];
  return { inv: { value: new THREE.Matrix4() }, ax: { value: ax.clone().normalize() }, span: { value: new THREE.Vector2(a0, a1) }, rad: { value: new THREE.Vector2(rIn, rOut) }, grime: { value: grime }, rings: { value: new THREE.Vector4(r[0], r[1], r[2], r[3]) } };
}
/** Aplica el relleno a todos los MeshStandardMaterial opacos bajo root (una sola vez por material). */
export function applyExteriorFill(root: THREE.Object3D, skip: Set<THREE.Material> = new Set(), ao?: AoFrame) {
  const done = new Set<THREE.Material>();
  root.traverse(o => {
    const mm = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    if (!mm) return;
    for (const m of Array.isArray(mm) ? mm : [mm]) {
      const st = m as THREE.MeshStandardMaterial;
      if (done.has(m) || skip.has(m) || !st.isMeshStandardMaterial || st.userData.fill || (st.transparent && st.opacity < 0.99)) continue;
      done.add(m); st.userData.fill = true;
      st.dithering = true;   // (sin bandas en los degradés largos de las mantas y los cascos al cuantizar a 8 bits)
      const prev = st.onBeforeCompile;
      st.onBeforeCompile = (sh, r) => {
        prev?.call(st, sh, r);
        sh.uniforms.uFillCol = FILL_U.uFillCol; sh.uniforms.uRimCol = FILL_U.uRimCol; sh.uniforms.uIndK = FILL_U.uIndK; sh.uniforms.uSunRim = FILL_U.uSunRim; sh.uniforms.uColdRim = FILL_U.uColdRim; sh.uniforms.uSunK = FILL_U.uSunK;
        if (ao) {
          sh.uniforms.uXfInv = ao.inv; sh.uniforms.uXfAx = ao.ax; sh.uniforms.uXfSpan = ao.span; sh.uniforms.uXfRad = ao.rad;
          sh.uniforms.uXfGrime = ao.grime; sh.uniforms.uXfRings = ao.rings;
          sh.vertexShader = sh.vertexShader
            .replace('#include <common>', '#include <common>\nuniform mat4 uXfInv; varying vec3 vXfP; varying vec3 vXfN;')
            .replace('#include <project_vertex>', `#include <project_vertex>
  vXfP = (uXfInv * (modelMatrix * vec4(transformed, 1.0))).xyz;
  vXfN = mat3(uXfInv) * (mat3(modelMatrix) * objectNormal);`);
        }
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', `#include <common>
uniform vec3 uFillCol; uniform vec3 uRimCol; uniform vec2 uIndK; uniform float uSunRim; uniform vec3 uColdRim; uniform float uSunK;
${ao ? `uniform vec3 uXfAx; uniform vec2 uXfSpan; uniform vec2 uXfRad; uniform float uXfGrime; uniform vec4 uXfRings; varying vec3 vXfP; varying vec3 vXfN;
float xfAO() {
  vec3 n = normalize(vXfN);
  float a = dot(vXfP, uXfAx); vec3 rv = vXfP - a * uXfAx; float r = length(rv); vec3 rd = rv / max(r, 1e-3);
  float inside = smoothstep(uXfRad.y, uXfRad.x, r) * smoothstep(uXfSpan.x - 3.0, uXfSpan.x + 1.0, a) * smoothstep(uXfSpan.y + 3.0, uXfSpan.y - 1.0, a);
  float inward = clamp(-dot(n, rd), 0.0, 1.0), axial = abs(dot(n, uXfAx));
  // sombra de contacto de los cuadros que abrazan el haz (sólo dentro de él: las caras que miran a lo largo del eje, más)
  vec4 dr = abs(vec4(a) - uXfRings);
  float ring = max(max(1.0 - smoothstep(0.25, 1.1, dr.x), 1.0 - smoothstep(0.25, 1.1, dr.y)), max(1.0 - smoothstep(0.25, 1.1, dr.z), 1.0 - smoothstep(0.25, 1.1, dr.w)));
  ring *= smoothstep(uXfRad.y + 1.5, uXfRad.y - 1.0, r) * (0.55 + 0.45 * axial);
  return clamp((1.0 - inside * (0.3 + 0.55 * inward) * (1.0 - 0.5 * axial)) * (1.0 - 0.45 * ring), 0.12, 1.0);
}
// ruido de valor 3D (barato, sin texturas): manchas a escala de metros, sin frecuencias que puedan hacer moiré
float xfH(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float xfN(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(xfH(i), xfH(i + vec3(1, 0, 0)), f.x), mix(xfH(i + vec3(0, 1, 0)), xfH(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(xfH(i + vec3(0, 0, 1)), xfH(i + vec3(1, 0, 1)), f.x), mix(xfH(i + vec3(0, 1, 1)), xfH(i + vec3(1, 1, 1)), f.x), f.y), f.z); }` : 'float xfAO() { return 1.0; }'}`)
          .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
${ao ? `{
  // mugre y envejecimiento a gran escala, en el marco del modelo: manchas de manipulación (3–9 m), vetas a lo largo del
  // eje (gas venteado, partículas que barren el casco en las maniobras) y la rugosidad que cambia con ellas
  float al = dot(vXfP, uXfAx); vec3 pr = vXfP - al * uXfAx;
  float m1 = xfN(vXfP * 0.11 + 3.1) * 0.6 + xfN(vXfP * 0.37 + 7.7) * 0.4;
  float vt = xfN(pr * 1.35 + uXfAx * (al * 0.045) + 11.3);
  float gr = (smoothstep(0.42, 0.85, m1) * 0.65 + smoothstep(0.5, 0.92, vt) * 0.55) * uXfGrime;
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.72, 0.68, 0.62), clamp(gr, 0.0, 1.0)) * (1.0 + (m1 - 0.5) * 0.16 * uXfGrime);
  roughnessFactor = clamp(roughnessFactor * (1.0 + (m1 - 0.5) * 0.45 * uXfGrime) + gr * 0.12, 0.04, 1.0);
}` : ''}`)
          .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
{
  float occ = xfAO();
  // el sol, visto con la cámara balanceada para el relleno frío, queda apenas cálido (≈ 5.600 K contra el azul de la
  // sombra): el contraste de temperatura que separa la cara al sol de la cara en sombra
  reflectedLight.directDiffuse *= vec3(1.05, 1.0, 0.9) * uSunK;
  reflectedLight.directSpecular *= vec3(1.03, 1.0, 0.93) * uSunK * 1.35;
  reflectedLight.indirectDiffuse *= uIndK.x * occ;
  reflectedLight.indirectSpecular *= uIndK.y * mix(occ, 1.0, 0.3);
  vec3 vV = normalize(vViewPosition);
  float nvF = clamp(dot(normal, vV), 0.0, 1.0);
  // el metal casi no tiene difuso: su relleno es un reflejo apagado del mismo cielo
  vec3 alb = mix(diffuseColor.rgb, vec3(0.35) * diffuseColor.rgb + 0.12, metalnessFactor * 0.7);
  // relleno: la luz que devuelve la estructura iluminada (y el planeta) llega sobre todo del lado contrario al sol;
  // así la cara en sombra conserva el modelado en vez de aplanarse como con una luz desde la cámara
  float fw = 0.5;
  #if NUM_DIR_LIGHTS > 0
  fw = clamp(0.5 - 0.5 * dot(normal, directionalLights[0].direction), 0.0, 1.0);
  #endif
  // (y con un gradiente de cielo en el marco de la cámara: el relleno llega más de arriba que de abajo; con la cara en
  // sombra hacia la cámara, como en un contraluz, el relleno parejo la aplanaba como una luz de estudio)
  float skyG = 0.45 + 0.55 * clamp(normal.y * 0.5 + 0.5, 0.0, 1.0);
  totalEmissiveRadiance += occ * alb * uFillCol * (0.2 + 0.8 * fw) * (0.6 + 0.4 * nvF) * skyG * 1.25 + uRimCol * pow(1.0 - nvF, 4.0) * (0.35 + 0.65 * alb) * mix(occ, 1.0, 0.5);
  #if NUM_DIR_LIGHTS > 0
  {
    // contraluz: el sol detrás del objeto enciende el borde de las siluetas
    vec3 sd = directionalLights[0].direction;
    // (más ancho: con el sol de costado y algo detrás, el filo del terminador se enciende en todo el contorno al sol,
    // la línea dura y caliente que separa la cara iluminada de la sombra)
    float back = clamp(0.2 - dot(sd, vV), 0.0, 1.0), wrap = clamp(dot(normal, sd) + 0.35, 0.0, 1.0);
    totalEmissiveRadiance += directionalLights[0].color * uSunRim * pow(1.0 - nvF, 3.0) * pow(back, 1.5) * wrap * (0.25 + 0.75 * alb) * occ;
  }
  {
    // contraluz frío: del lado opuesto al sol, en los bordes que miran de costado a la cámara
    float away = clamp(0.25 - dot(normal, directionalLights[0].direction), 0.0, 1.0);
    totalEmissiveRadiance += uColdRim * pow(1.0 - nvF, 2.5) * away * (0.4 + 0.6 * alb) * mix(occ, 1.0, 0.4);
  }
  #endif
}`);
      };
      const pk = st.customProgramCacheKey.bind(st);
      st.customProgramCacheKey = () => pk() + '|xfill' + (ao ? 'a' : '');
      st.needsUpdate = true;
    }
  });
}

/** Franja de rótulo sobre un cilindro de eje Z (centro cx, cy y radio r), en el ángulo th: el texto corre a lo largo de
 *  +Z y se lee derecho visto desde afuera. span: alto angular. */
function zStrip(cx: number, cy: number, r: number, th: number, z0: number, z1: number, span: number): THREE.BufferGeometry {
  const nx = 16, ny = 6, pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    const u = i / nx, v = j / ny, phi = th - (v - 0.5) * span;
    pos.push(cx + r * Math.cos(phi), cy + r * Math.sin(phi), z0 + u * (z1 - z0)); uv.push(u, v);
  }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i, b = a + nx + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals(); return g;
}

export function buildDepotModel(): StationModel {
  const group = new THREE.Group();
  group.name = 'depot';
  const add = <T extends THREE.Object3D>(o: T, parent: THREE.Object3D = group) => { parent.add(o); return o; };
  const fineG = new THREE.Group(); group.add(fineG);
  const addFine = <T extends THREE.Object3D>(o: T) => add(o, fineG);

  // ── materiales ──
  const hullT = hullTextures();
  const beta = (rx: number, ry: number, color = 0xf2f0ea) => { const t = betaClothTextures(); t.map.repeat.set(rx, ry); t.bump.repeat.set(rx, ry); return new THREE.MeshStandardMaterial({ color, map: t.map, bumpMap: t.bump, bumpScale: 1.8, roughness: 0.92, metalness: 0 }); };
  const stripeTex = (() => { const { c, x } = canvas(256, 32); for (let i = -2; i < 20; i++) { x.fillStyle = i % 2 ? '#1a1a1a' : '#e8b41c'; x.beginPath(); x.moveTo(i * 16, 32); x.lineTo(i * 16 + 16, 32); x.lineTo(i * 16 + 32, 0); x.lineTo(i * 16 + 16, 0); x.fill(); } const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.repeat.set(8, 1); return t; })();
  const solar = solarCells(), solarBack = solarBackTex();
  // ondulación de la manta solar: el ala enrollable nunca queda plana (la tensión de los cables deja ondas largas a lo
  // largo y cada panel de cuatro cadenas, entre sus rigidizadores, apenas inclinado). Con el vidrio de cubierta cada
  // tramo refleja otra parte del cielo y del sol: el ala deja de ser un rectángulo azul parejo y se lee como vidrio
  const solarWave = memoTex('solarWave', () => {
    const W = 512, H = 64, r = rng(919), { c, x } = canvas(W, H), img = x.createImageData(W, H), d = img.data;
    const tilt = Array.from({ length: 40 }, () => [(r() - 0.5) * 0.16, (r() - 0.5) * 0.1]);
    for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) {
      const u = xx / W, v = y / H, k = Math.floor(u * 40), t = tilt[k];
      // ondas largas a lo largo (u) y una comba suave entre los bordes tensados (v)
      const nx = t[0] + 0.07 * Math.sin(u * 6.2831853 * 3.0 + 0.6) + 0.04 * Math.sin(u * 6.2831853 * 11.0 + v * 2.0);
      const ny = t[1] + 0.09 * Math.cos(v * Math.PI) * (0.6 + 0.4 * Math.sin(u * 6.2831853 * 2.0));
      const l = Math.hypot(nx, ny, 1), o = (y * W + xx) * 4;
      d[o] = (nx / l * 0.5 + 0.5) * 255; d[o + 1] = (ny / l * 0.5 + 0.5) * 255; d[o + 2] = (1 / l * 0.5 + 0.5) * 255; d[o + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(c); t.anisotropy = 8; return t;
  });
  const radT = memoTex('radPBR', radiatorPBR);
  const M = {
    // tanques de granel: mantas MLI plateadas cosidas (cada una de otro lote) sobre el tanque de aluminio–litio
    // (lámina aluminizada arrugada en facetas: cada una refleja el sol o el negro del espacio según su inclinación)
    // (facetas de ≈ 10 cm en mantas de ≈ 70 cm; con la normal a media fuerza: de lejos la manta es un plateado apagado)
    mli: (() => { const t0 = memoTex('foil11', () => foilPBR(11, false)), t = { map: t0.map.clone(), normal: t0.normal.clone(), orm: t0.orm.clone() }; for (const x of [t.map, t.normal, t.orm]) x.repeat.set(4, 3);   // mantas de ≈ 1,3 × 2,9 m (con más costuras se veía un resorte)
      return new THREE.MeshStandardMaterial({ color: 0xe4e6ea, map: t.map, normalMap: t.normal, normalScale: new THREE.Vector2(0.55, 0.55), roughnessMap: t.orm, metalnessMap: t.orm, roughness: 1.25, metalness: 0.9 }); })(),
    gold: (() => { const t = memoTex('foil23', () => foilPBR(23, true)); for (const x of [t.map, t.normal, t.orm]) x.repeat.set(2, 2);
      return new THREE.MeshStandardMaterial({ map: t.map, normalMap: t.normal, normalScale: new THREE.Vector2(0.6, 0.6), roughnessMap: t.orm, metalnessMap: t.orm, roughness: 1, metalness: 1 }); })(),
    tank: beta(12, 4),
    hull: new THREE.MeshStandardMaterial({ map: hullT.map, bumpMap: hullT.bump, bumpScale: 1.2, roughnessMap: hullT.rough, roughness: 1, metalness: 0.08 }),
    truss: new THREE.MeshStandardMaterial({ color: 0xa3a8ae, roughness: 0.42, metalness: 0.72 }),
    node: new THREE.MeshStandardMaterial({ color: 0x5c626a, roughness: 0.5, metalness: 0.7 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x33373d, roughness: 0.55, metalness: 0.6 }),
    alu: new THREE.MeshStandardMaterial({ color: 0xc4c9cf, roughness: 0.34, metalness: 0.88 }),
    black: new THREE.MeshStandardMaterial({ color: 0x101114, roughness: 0.8, metalness: 0.1 }),
    stripe: new THREE.MeshStandardMaterial({ map: stripeTex, roughness: 0.6 }),
    rad: new THREE.MeshStandardMaterial({ map: radT.map, normalMap: radT.normal, roughnessMap: radT.orm, roughness: 1, metalness: 0, side: THREE.DoubleSide }),
    // celdas bajo el vidrio de cubierta: azul muy oscuro, el brillo es el reflejo del vidrio (capa clara aparte)
    // (de frente al cielo negro, sin el reflejo del sol, el ala se veía como un agujero: la luz que entra por el vidrio
    // y rebota en los conductores de plata deja ver la rejilla en un azul profundo, como en las fotos de la estación)
    // (azul desaturado hacia el grafito y la rejilla de plata más metálica: con el azul saturado y el brillo propio
    // fuerte, el ala parecía plástico mate; ahora el color lo pone sobre todo el reflejo del vidrio)
    // (con la ondulación en el vidrio de cubierta, clearcoatNormalMap: el reflejo barre el ala en tramos; las celdas,
    // debajo, conservan su rejilla nítida)
    cells: new THREE.MeshPhysicalMaterial({ map: solar.map, roughnessMap: solar.rough, roughness: 0.75, metalness: 0.55, color: 0xb4b6c0, clearcoat: 1, clearcoatRoughness: 0.05, clearcoatNormalMap: solarWave, clearcoatNormalScale: new THREE.Vector2(1, 1), normalMap: solarWave, normalScale: new THREE.Vector2(0.5, 0.5), emissive: 0x6a7696, emissiveMap: solar.map, emissiveIntensity: 0.82, sheen: 0.45, sheenColor: 0x7a86a0, sheenRoughness: 0.35, specularIntensity: 1, specularColor: 0xdfe6f2 }),
    // reverso de kapton: con el sol del otro lado no queda negro (la manta es delgada y ámbar: deja pasar algo de luz
    // entre las celdas y por los bordes, y la Tierra o la Luna la iluminan de este lado)
    kapton: new THREE.MeshStandardMaterial({ map: solarBack, roughness: 0.62, metalness: 0.1, color: 0xe8e2d6, emissive: 0xffffff, emissiveMap: solarBack, emissiveIntensity: 0.06, side: THREE.DoubleSide }),
    arm: beta(2, 8, 0xf4f2ec),
    rail: new THREE.MeshStandardMaterial({ color: 0xd9a92a, roughness: 0.5, metalness: 0.2 }),
    beacon: new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff3b30).multiplyScalar(6), toneMapped: false }),
    lamp: new THREE.MeshBasicMaterial({ color: lampColor(LAMP_K.runway).clone().multiplyScalar(5), toneMapped: false }),
  };
  // juntas entre paneles de la manta solar (cada metro a lo largo, como las bisagras de plegado de las alas de la
  // estación) y el bus colector a lo largo del medio: líneas de kapton y plata que, de lejos, dan la estructura del ala
  // en vez de un rectángulo azul parejo. Antialiasadas con fwidth (se apagan solas cuando ocupan menos de un píxel)
  {
    const prev = M.cells.onBeforeCompile, pk = M.cells.customProgramCacheKey.bind(M.cells);
    M.cells.onBeforeCompile = (sh, r) => {
      prev.call(M.cells, sh, r);
      sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
#ifdef USE_MAP
  {
    vec2 su = vec2(vMapUv.x * 30.0, vMapUv.y);
    float wu = fwidth(su.x), wv = fwidth(su.y * 3.9);
    float du = abs(fract(su.x) - 0.5) * 2.0;              // 1 en la junta
    float seam = smoothstep(1.0 - max(0.035, wu * 1.5), 1.0, du) * clamp(1.6 - wu * 3.0, 0.0, 1.0);
    float dv = abs(su.y - 0.5) * 3.9;                      // metros desde el bus del medio
    float bus = (1.0 - smoothstep(0.03, 0.03 + max(0.02, wv * 1.5), dv)) * clamp(1.6 - wv * 3.0, 0.0, 1.0);
    float edge = 1.0 - smoothstep(0.04, 0.04 + max(0.02, wv * 1.5), min(su.y, 1.0 - su.y) * 3.9);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.62, 0.38), max(seam * 0.85, edge * 0.7));
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.82, 0.84, 0.88), bus * 0.8);
  }
#endif`);
    };
    M.cells.customProgramCacheKey = () => pk() + '|seams';
  }
  microDetail(M.truss, { mode: 1, freq: 220, amp: 0.05, near: 0.8, far: 6, rough: 0.6 });
  microDetail(M.alu, { mode: 1, freq: 260, amp: 0.05, near: 0.8, far: 5, rough: 0.6 });
  microDetail(M.hull, { mode: 0, freq: 60, amp: 0.05, far: 9, rough: 0.5 });
  microDetail(M.mli, { mode: 2, freq: 6, amp: 0.09, near: 3, far: 24, rough: 0.5 });
  microDetail(M.gold, { mode: 2, freq: 10, amp: 0.1, near: 2, far: 16, rough: 0.4 });
  const markers: Marker[] = [];

  /** Cilindro de eje Z de zA a zB (zA < zB) con radios rA → rB. */
  const cylZ = (zA: number, zB: number, rA: number, rB: number, mat: THREE.Material, seg = 32, open = false, x = 0, y = 0) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(rB, rA, zB - zA, seg, 1, open), mat); m.rotation.x = Math.PI / 2; m.position.set(x, y, (zA + zB) / 2); return add(m);
  };
  const ringZ = (z: number, r: number, tube: number, mat: THREE.Material, x = 0, y = 0, seg = 64) => { const t = new THREE.Mesh(new THREE.TorusGeometry(r, tube, 8, seg), mat); t.position.set(x, y, z); return add(t); };
  const box = (p: V, sx: number, sy: number, sz: number, mat: THREE.Material, rad = 0.04, fine = false) => { const b = new THREE.Mesh(roundedBoxGeometry(sx, sy, sz, 2, Math.min(rad, sx / 2.1, sy / 2.1, sz / 2.1)), mat); b.position.copy(p); return fine ? addFine(b) : add(b); };
  const label = (tex: THREE.Texture) => new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -2, side: THREE.DoubleSide, depthWrite: false });

  // ══════════════ celosía central ══════════════
  const TW = DEPOT.TW, TZ0 = -40, TZ1 = 40, BAY = 4;
  const corner = [P(TW, TW, 0), P(-TW, TW, 0), P(-TW, -TW, 0), P(TW, -TW, 0)];
  const cAt = (i: number, z: number) => P(corner[(i + 4) % 4].x, corner[(i + 4) % 4].y, z);
  for (let i = 0; i < 4; i++) add(strut(cAt(i, TZ0 - 0.3), cAt(i, TZ1 + 0.3), 0.11, M.truss, 10));
  for (let b = 0, z = TZ0; z <= TZ1 + 1e-6; z += BAY, b++) {
    for (let i = 0; i < 4; i++) {
      add(strut(cAt(i, z), cAt(i + 1, z), 0.065, M.truss, 8));
      box(cAt(i, z), 0.36, 0.36, 0.36, M.node, 0.05);
      if (z < TZ1 - 1e-6) { const up = (b + i) % 2 === 0; add(strut(cAt(i, up ? z : z + BAY), cAt(i + 1, up ? z + BAY : z), 0.045, M.truss, 6)); }
    }
    // diagonal de cada marco (rigidez a la torsión)
    add(strut(cAt(b % 2, z), cAt(b % 2 + 2, z), 0.04, M.truss, 6));
    // (una luz cada 16 m, no cada 8: menos puntos, cada uno con su lugar)
    if (b % 4 === 0) { const ci = b % 8 < 4 ? 0 : 2; markers.push({ p: cAt(ci, z).add(P(Math.sign(corner[ci].x) * 0.22, Math.sign(corner[ci].y) * 0.22, 0)), color: 0xffb04a, size: 0.05, kind: 0 }); }
  }
  // líneas de transferencia por dentro de la celosía: LH₂ (con aislación de vacío dorada) y retorno de gas, con
  // abrazaderas cada 4 m, del colector del módulo criogénico al nodo
  add(strut(P(0.85, 0.85, 0.4), P(0.85, 0.85, 36.5), 0.17, M.gold, 14));
  add(strut(P(-0.85, 0.85, 0.4), P(-0.85, 0.85, 36.5), 0.1, M.alu, 10));
  add(strut(P(0.85, -0.85, -36), P(0.85, -0.85, 36.5), 0.07, M.dark, 8));   // mazo de cables de potencia y datos
  for (let z = 2; z < 36; z += 4) { addFine(strut(P(0.85, 0.85, z), P(TW, TW, z), 0.03, M.dark, 6)); addFine(strut(P(-0.85, 0.85, z), P(-TW, TW, z), 0.03, M.dark, 6)); }
  for (let z = 6; z < 36; z += 8) { const bel = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.4, 16), M.alu); bel.rotation.x = Math.PI / 2; bel.position.set(0.85, 0.85, z); add(bel); }

  // ══════════════ nodo de transferencia y adaptador de acople ══════════════
  const { NZ0, NZ1, NR } = DEPOT;   // (medidas compartidas con el brazo: ship/armPlan.ts)
  cylZ(NZ0 + 0.6, NZ1, NR, NR, M.hull, 48);
  cylZ(NZ0, NZ0 + 0.6, 1.5, NR, M.hull, 48);
  cylZ(NZ1, 44.4, NR, 1.35, M.hull, 48);
  for (const z of [NZ0 + 0.6, 37.6, 40.6, NZ1]) ringZ(z, NR + 0.02, 0.06, M.alu);
  // adaptador: anillo de captura con tres pétalos guía (el de la nave encaja por dentro)
  cylZ(44.4, 44.95, 1.32, 1.2, M.node, 40);
  ringZ(44.75, 1.1, 0.12, M.dark, 0, 0, 40);
  for (let k = 0; k < 3; k++) { const a = (k / 3) * Math.PI * 2 + Math.PI / 6, d = pol(a, 1, 0); const pet = box(pol(a, 1.18, 44.92), 0.36, 0.36, 0.1, M.alu, 0.02); pet.quaternion.setFromUnitVectors(P(0, 1, 0), d); }
  // pestillos de captura y conectores de las líneas de transferencia (la nave los recibe en su adaptador)
  for (let k = 0; k < 8; k++) box(pol((k / 8) * Math.PI * 2, 1.45, 44.55), 0.22, 0.22, 0.3, M.dark, 0.03, true);
  // blanco de acople: cruz blanca sobre placa negra en un mástil (la cámara de la nave lo centra)
  {
    const tb = P(0.95, -0.85, 44.4);
    add(strut(tb, tb.clone().add(P(0, 0, 0.45)), 0.025, M.alu));
    const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.02, 24), M.black); plate.rotation.x = Math.PI / 2; plate.position.copy(tb).add(P(0, 0, 0.46)); add(plate);
    const white = new THREE.MeshBasicMaterial({ color: 0xe8e8e8 });
    for (const [w, h] of [[0.32, 0.045], [0.045, 0.32]]) { const bar = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.012), white); bar.position.copy(tb).add(P(0, 0, 0.475)); add(bar); }
  }
  // rótulo del nodo
  {
    const lbl = label(decalTexture([{ text: 'DEPÓSITO DE PROPELENTE', size: 120, color: '#1d2836', weight: 800 }, { text: 'LH₂  ·  N₂H₄  ·  SIN TRIPULACIÓN  ·  NO ACERCARSE SIN PERMISO', size: 46, color: '#8a2a1a', weight: 700 }], 2048, 300));
    for (const th of [90 * DEG, -90 * DEG]) add(new THREE.Mesh(zStrip(0, 0, NR + 0.012, th, 35.6, 43.2, 0.62), lbl));
  }
  // focos de aproximación del nodo: cuatro focos orientables sobre el anillo de proa (el mismo modelo que los de las
  // estaciones tripuladas: carcasa con aletas, horquilla y lente de LEDs), apuntados a la nave acoplada; la horquilla
  // se fija al anillo y el foco entero (lente incluida) gira hacia la nave
  const portFloods: THREE.SpotLight[] = [], FK = 1.7, floodLens = ledLensMaterial(2.2);
  const floodGeo = floodlightParts().map(({ g, mat }) => ({ g: g.scale(FK, FK, FK), m: mat === 'lens' ? floodLens : M[mat] }));
  for (let k = 0; k < 4; k++) {
    const a = (45 + k * 90) * DEG, up = pol(a, 1, 0), base = pol(a, NR + 0.09, 43.7);
    const c = base.clone().addScaledVector(up, 0.21 * FK), tgt = pol(a, 4.6, 58), aim = tgt.clone().sub(c).normalize();
    const ax = up.clone().cross(aim).normalize(), ay = aim.clone().cross(ax).normalize();
    const fl = new THREE.Group(); fl.position.copy(c); fl.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(ax, ay, aim));
    for (const { g, m } of floodGeo) fl.add(new THREE.Mesh(g, m));
    add(fl);
    const front = c.clone().addScaledVector(aim, 0.1 * FK + 0.02);
    markers.push({ p: front, color: lampColor(LAMP_K.runway).getHex(), size: 0.16, kind: 0, n: aim.clone() });
    if (k === 1 || k === 3) {
      // (la nave acoplada queda a pocos metros: más fuerte la quema)
      const sl = spotLamp(LAMP_K.flood, null, 0, 70, 0.7, 0.9);
      sl.position.copy(front); sl.target.position.copy(tgt);
      group.add(sl, sl.target); portFloods.push(sl);
    }
  }
  // luces de posición del nodo: verde a +X, roja a −X, baliza roja arriba, aproximación blanca alrededor del anillo
  markers.push({ p: P(NR + 0.2, 0, 42.2), color: 0x2aff5a, size: 0.12 }, { p: P(-NR - 0.2, 0, 42.2), color: 0xff2a1a, size: 0.12 });
  for (let k = 0; k < 3; k++) markers.push({ p: pol((k / 3) * Math.PI * 2 - Math.PI / 2, 1.5, 44.98), color: lampColor(LAMP_K.screen).getHex(), size: 0.08, kind: 2, phase: k / 3 });
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 8), M.beacon); beacon.position.set(0, NR + 0.55, 39.0); group.add(beacon);
  add(strut(P(0, NR, 39.0), P(0, NR + 0.4, 39.0), 0.08, M.dark));
  markers.push({ p: P(0, NR + 0.6, 39.0), color: 0xff3020, size: 0.45, kind: 3 });
  // pasamanos amarillos a lo largo del nodo
  for (const deg of [30, 150, 210, 330]) {
    const d = pol(deg * DEG, 1, 0);
    addFine(strut(P(d.x * (NR + 0.14), d.y * (NR + 0.14), 35.4), P(d.x * (NR + 0.14), d.y * (NR + 0.14), 43.0), 0.022, M.rail, 8));
    for (let z = 35.4; z <= 43.01; z += 0.76) addFine(strut(P(d.x * NR, d.y * NR, z), P(d.x * (NR + 0.15), d.y * (NR + 0.15), z), 0.015, M.rail, 6));
  }
  // esferas de hidracina a los costados del nodo (titanio con manta dorada), con su línea
  for (const s of [1, -1]) {
    const c = P(0, s * DEPOT.N2H4_Y, DEPOT.N2H4_Z);
    const sph = new THREE.Mesh(new THREE.SphereGeometry(DEPOT.N2H4_R, 32, 20), M.gold); sph.position.copy(c); add(sph);
    ringZ(36.8, 1.27, 0.05, M.dark, 0, s * 3.75, 48);
    for (const dz of [-0.9, 0.9]) add(strut(c.clone().add(P(0, -s * 1.0, dz)), P(0, s * (NR - 0.05), 36.8 + dz * 1.4), 0.07, M.alu));
    add(strut(c.clone().add(P(0.5, -s * 0.9, 0.6)), P(0.6, s * 1.2, 41.0), 0.05, M.alu, 8));
    box(c.clone().add(P(0, s * 1.3, 0)), 0.3, 0.2, 0.3, M.dark, 0.03, true);
  }

  // ══════════════ cargador de tanques desmontables (los de la Albatros) ══════════════
  const { TR, TL, MAG_R, MZ0 } = DEPOT, MZ1 = MZ0 + TL, MZC = (MZ0 + MZ1) / 2;
  const tankGeo = new THREE.CapsuleGeometry(TR, TL - 2 * TR, 10, 40);
  const bandGeo = new THREE.CylinderGeometry(TR + 0.03, TR + 0.03, 0.45, 40, 1, true);
  const bands = [MZC - 11, MZC, MZC + 11];
  const tr = rng(311);
  const nearestCorner = (a: number) => { let best = 0, bd = 9; for (let i = 0; i < 4; i++) { const ca = Math.atan2(corner[i].y, corner[i].x); let d = Math.abs(Math.atan2(Math.sin(a - ca), Math.cos(a - ca))); if (d < bd) { bd = d; best = i; } } return best; };
  const { MAG_EMPTY } = DEPOT;   // un puesto vacío: su tanque ya se entregó
  for (let k = 0; k < 6; k++) {
    const deg = DEPOT.MAG_DEG[k], a = deg * DEG, d = pol(a, 1, 0), cx = d.x * MAG_R, cy = d.y * MAG_R;
    const full = deg !== MAG_EMPTY;
    if (full) {
      const m = new THREE.Mesh(tankGeo, (() => { const mm = M.tank.clone(), age = tr(); mm.color.setRGB(1.04 - 0.03 * age, 1.03 - 0.06 * age, 1.02 - 0.12 * age); const sk = tankSkin().clone(); sk.offset.set(k / 6 + 0.1, 0); mm.map = sk; mm.bumpMap = null; const nq = tankQuilt().clone(); nq.offset.copy(sk.offset); mm.normalMap = nq; mm.normalScale.set(0.9, 0.9); microDetail(mm, { mode: 2, freq: 3, amp: 0.05, near: 2, far: 14, rough: 0.35 }); return mm; })());
      m.rotation.x = Math.PI / 2; m.position.set(cx, cy, MZC); add(m);
      for (const z of bands) { const b = new THREE.Mesh(bandGeo, M.stripe); b.rotation.x = Math.PI / 2; b.position.set(cx, cy, z); add(b); }
      // agarre normalizado del brazo (placa, perno con leva y blanco de alineación), hacia afuera
      const q = new THREE.Quaternion().setFromUnitVectors(P(0, 1, 0), d), base = P(cx, cy, MZC + 6).addScaledVector(d, TR);
      const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.46, 0.08, 20), M.dark); plate.position.copy(base).addScaledVector(d, 0.04); plate.quaternion.copy(q); add(plate);
      const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.5, 10), M.alu); pin.position.copy(base).addScaledVector(d, 0.3); pin.quaternion.copy(q); add(pin);
      const tgt = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.04, 0.5), M.black); tgt.position.copy(base).add(P(0, 0, -0.8)).addScaledVector(d, 0.42); tgt.quaternion.copy(q); add(tgt);
      add(strut(base.clone().add(P(0, 0, -0.8)), base.clone().add(P(0, 0, -0.8)).addScaledVector(d, 0.4), 0.03, M.alu));
      // rótulo a lo largo del tanque
      const id = decalTexture([{ text: `T-${String(13 + k).padStart(2, '0')}`, size: 170, color: '#1f2a38', weight: 800 }, { text: 'LH₂ · 46 t · LLENO · LISTO PARA ENTREGA', size: 44, color: '#8a2a1a', weight: 700 }], 1024, 280);
      add(new THREE.Mesh(zStrip(cx, cy, TR + 0.02, a, MZC - 9.5, MZC - 3.0, 0.68), label(id)));
      // canaleta de cables de los sensores del tanque (nivel, temperatura, presión) a lo largo de un costado, con sus
      // cajas de conexión: rompe la cápsula lisa y da la escala (cada caja mide como una valija)
      { const ra = a + 62 * DEG, rd = pol(ra, 1, 0), rz0 = MZ0 + TR + 0.6, rz1 = MZ1 - TR - 0.6;
        box(P(cx, cy, (rz0 + rz1) / 2).addScaledVector(rd, TR + 0.09), 0.2, 0.2, rz1 - rz0, M.dark, 0.04);
        for (let z = rz0 + 1.6; z < rz1 - 1; z += 5.3) { const jb = box(P(cx, cy, z).addScaledVector(rd, TR + 0.17), 0.42, 0.42, 0.62, (z | 0) % 2 ? M.node : M.gold, 0.05); jb.quaternion.setFromUnitVectors(P(1, 0, 0), rd); }
        for (const z of [rz0 - 0.3, rz1 + 0.3]) { const pb = box(P(cx, cy, z).addScaledVector(rd, TR - 0.05), 0.5, 0.5, 0.5, M.dark, 0.05); pb.quaternion.setFromUnitVectors(P(1, 0, 0), rd); } }
      // acople de rotura seca a popa y su línea al colector
      const cpl = cylZ(MZ0 - 0.35, MZ0 + 0.1, 0.17, 0.17, M.alu, 16, false, cx, cy); void cpl;
      add(strut(P(cx, cy, MZ0 - 0.3), pol(a, 2.62, 0.4), 0.09, M.gold, 10));
    }
    // cuna: en cada banda, dos montantes desde los largueros de la celosía hasta la silla y dos cierres motorizados
    for (const z of [bands[0], bands[2]]) {
      for (const s of [1, -1]) {
        const qa = a + Math.PI - s * 0.72, q = P(cx + Math.cos(qa) * (TR + 0.1), cy + Math.sin(qa) * (TR + 0.1), z);
        const ci = nearestCorner(a + s * 0.62);
        add(strut(cAt(ci, z), q, 0.085, M.truss, 8));
        add(strut(cAt(ci, z + (z > MZC ? -BAY / 2 : BAY / 2)), q, 0.05, M.truss, 6));
        const latch = box(q, 0.3, 0.3, 0.55, full ? M.dark : M.node, 0.04); latch.quaternion.setFromUnitVectors(P(1, 0, 0), P(Math.cos(qa), Math.sin(qa), 0));
        if (!full) markers.push({ p: q.clone().add(P(0, 0, 0.35)), color: 0x40ff70, size: 0.05, kind: 2 });
      }
    }
  }
  // colector anular del cargador (alrededor de la celosía) y sus válvulas
  ringZ(0.4, 2.62, 0.15, M.gold, 0, 0, 64);
  for (let k = 0; k < 6; k++) box(pol((30 + k * 60) * DEG, 2.62, 0.4), 0.42, 0.42, 0.5, M.dark, 0.05);

  // ══════════════ módulo criogénico y radiadores ══════════════
  {
    const z0 = -3.7, z1 = -0.6;
    const oct = new THREE.Mesh(new THREE.CylinderGeometry(3.1, 3.1, z1 - z0, 8, 1, false), M.gold); oct.rotation.x = Math.PI / 2; oct.rotation.y = Math.PI / 8; oct.position.z = (z0 + z1) / 2; add(oct);
    for (const z of [z0, z1]) { const r8 = new THREE.Mesh(new THREE.CylinderGeometry(3.18, 3.18, 0.18, 8, 1, false), M.node); r8.rotation.x = Math.PI / 2; r8.rotation.y = Math.PI / 8; r8.position.z = z; add(r8); }
    // cuatro criorrefrigeradores (cabezas frías hacia el colector)
    for (let k = 0; k < 4; k++) { const a = (k * 90 + 45) * DEG; const u = cylZ(z1, z1 + 1.0, 0.42, 0.42, M.alu, 20, false, Math.cos(a) * 2.2, Math.sin(a) * 2.2); void u; box(pol(a, 3.25, (z0 + z1) / 2), 0.7, 0.7, 1.4, M.dark, 0.06); }
    // radiadores de los criorrefrigeradores: dos alas a ±Y, de canto al Sol cuando el depósito apunta su eje a él
    for (const s of [1, -1]) {
      for (let k = 0; k < 3; k++) {
        const y0 = 3.6 + k * 6.2, pan = new THREE.Mesh(new THREE.BoxGeometry(0.05, 6.0, 4.2), (() => { const m = M.rad.clone(); const g = 0.92 + 0.08 * tr(); m.color.setRGB(g, g, g * 0.97); return m; })());
        pan.position.set(0, s * (y0 + 3.0), -1.9); add(pan);
      }
      for (const z of [-4.05, 0.25]) add(strut(P(0, s * 3.1, z), P(0, s * 22.4, z), 0.06, M.alu, 8));
      add(strut(P(0, s * 3.1, -1.9), P(0, s * 22.4, -1.9), 0.09, M.gold, 10));
      for (let k = 1; k < 3; k++) add(strut(P(0, s * (3.6 + k * 6.2), -4.05), P(0, s * (3.6 + k * 6.2), 0.25), 0.04, M.dark, 6));
      markers.push({ p: P(0, s * 22.6, -1.9), color: lampColor(LAMP_K.runway).getHex(), size: 0.18, kind: 1, phase: s > 0 ? 0 : 0.5 });
    }
  }

  // ══════════════ tanques de almacenamiento a granel ══════════════
  {
    const BR = 3.4, BL = 28, BZ0 = -32.2, BZC = BZ0 + BL / 2, RB = 6.3;
    const geo = new THREE.CapsuleGeometry(BR, BL - 2 * BR, 12, 56);
    // casquetes de manta dorada sobre los domos (las conexiones de llenado, venteo y salida van debajo): el domo de lámina
    // plateada, de frente, reflejaba el negro del espacio y se leía como un agujero. Textura proyectada sobre el plano
    // del polo (sin el abanico de rayas de las coordenadas de la esfera)
    const CAPA = 0.92;
    const capGeo = new THREE.SphereGeometry(BR + 0.02, 48, 10, 0, Math.PI * 2, 0, CAPA);
    { const p = capGeo.attributes.position, uv = capGeo.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / BR * 0.8 + 0.5, p.getZ(i) / BR * 0.8 + 0.5); uv.needsUpdate = true; }
    const half = (BL - 2 * BR) / 2;
    const lblTex = decalTexture([{ text: 'LH₂  ·  ALMACENAMIENTO', size: 120, color: '#26303e', weight: 800 }, { text: '220 t  ·  20 K  ·  NO PERFORAR', size: 54, color: '#8a2a1a', weight: 700 }], 2048, 300);
    const lbl = label(lblTex);
    for (let k = 0; k < 4; k++) {
      const a = (45 + k * 90) * DEG, d = pol(a, 1, 0), cx = d.x * RB, cy = d.y * RB;
      const mat = M.mli.clone(); const tone = 0.94 + 0.08 * tr(); mat.color.setRGB(0.85 * tone, 0.86 * tone, 0.88 * tone);
      const m = new THREE.Mesh(geo, mat); m.rotation.x = Math.PI / 2; m.position.set(cx, cy, BZC); add(m);
      for (const s of [1, -1]) {
        const cap = new THREE.Mesh(capGeo, M.gold); cap.rotation.x = s * Math.PI / 2; cap.position.set(cx, cy, BZC + s * half); add(cap);
        ringZ(BZC + s * (half + (BR + 0.02) * Math.cos(CAPA)), (BR + 0.02) * Math.sin(CAPA), 0.05, M.dark, cx, cy, 56);
      }
      // aros estructurales (por fuera de la manta) y cuatro flejes a lo largo
      for (const z of [BZ0 + 6, BZC - 4.5, BZC + 4.5, BZ0 + BL - 6]) ringZ(z, BR + 0.03, 0.05, M.dark, cx, cy, 56);
      for (let j = 0; j < 4; j++) { const b = a + j * Math.PI / 2 + Math.PI / 4; add(strut(P(cx + Math.cos(b) * (BR + 0.04), cy + Math.sin(b) * (BR + 0.04), BZ0 + 5.6), P(cx + Math.cos(b) * (BR + 0.04), cy + Math.sin(b) * (BR + 0.04), BZ0 + BL - 5.6), 0.04, M.dark, 6)); }
      // cuna: montante radial desde la esquina de la celosía y dos riostras
      for (const z of [BZ0 + 6, BZ0 + BL - 6]) {
        const ci = nearestCorner(a), inner = P(cx, cy, z).addScaledVector(d, -BR - 0.05);
        add(strut(cAt(ci, z), inner, 0.14, M.truss, 10));
        for (const s of [1, -1]) add(strut(cAt(ci + s, z), P(cx, cy, z).add(pol(a + Math.PI - s * 0.8, BR + 0.05, 0)), 0.07, M.truss, 8));
        box(inner, 0.5, 0.5, 0.5, M.node, 0.05);
      }
      add(new THREE.Mesh(zStrip(cx, cy, BR + 0.015, a, BZC - 1.5, BZC + 8.5, 0.5), lbl));
      // domo de proa: válvula de venteo y línea al módulo criogénico
      const dome = P(cx, cy, BZ0 + BL + 0.05);
      cylZ(dome.z - 0.3, dome.z + 0.25, 0.32, 0.26, M.alu, 16, false, cx, cy);
      add(strut(dome.clone().add(P(0, 0, 0.2)), pol(a, 2.4, -3.7), 0.1, M.gold, 10));
      box(P(cx, cy, BZ0 - 0.1), 0.6, 0.6, 0.4, M.dark, 0.05);
    }
  }

  // ══════════════ bus de aviónica, antena y alas solares ══════════════
  {
    const bz = -40.5;
    box(P(0, 0, bz), 4.4, 4.4, 6.0, M.gold, 0.12);
    for (const z of [bz - 3, bz + 3]) { const fr = box(P(0, 0, z), 4.6, 4.6, 0.25, M.node, 0.06); void fr; }
    // tapas de los radiadores del bus en ±X (blancas) y rótulo
    for (const s of [1, -1]) { const rp = new THREE.Mesh(new THREE.BoxGeometry(0.06, 3.6, 4.8), M.rad); rp.position.set(s * 2.24, 0, bz); add(rp); }
    // antena de alta ganancia (fija hacia −Y) y rastreadores estelares
    const dishPts: THREE.Vector2[] = []; for (let i = 0; i <= 16; i++) { const t = i / 16; dishPts.push(new THREE.Vector2(t * 1.6, t * t * 0.4)); }
    const dish = new THREE.Mesh(new THREE.LatheGeometry(dishPts, 40), new THREE.MeshStandardMaterial({ map: dishTexture(), roughness: 0.55, metalness: 0.1, side: THREE.DoubleSide }));
    dish.rotation.x = Math.PI; dish.position.set(0, -3.6, bz - 1); add(dish);
    add(strut(P(0, -2.2, bz - 1), P(0, -3.6, bz - 1), 0.1, M.alu));
    add(strut(P(0, -3.6, bz - 1), P(0, -4.6, bz - 1), 0.03, M.alu, 6));
    for (const s of [1, -1]) { const st = box(P(s * 1.2, 2.45, bz - 2.2), 0.4, 0.5, 0.4, M.dark, 0.04); void st; const sh = cylZ(bz - 2.2, bz - 1.6, 0.18, 0.24, M.black, 14, true, s * 1.2, 2.45); sh.rotation.x = Math.PI / 4; }
    markers.push({ p: P(2.3, 2.3, bz - 3.2), color: lampColor(LAMP_K.runway).getHex(), size: 0.2, kind: 1, phase: 0.25 }, { p: P(-2.3, -2.3, bz - 3.2), color: lampColor(LAMP_K.runway).getHex(), size: 0.2, kind: 1, phase: 0.75 });
  }
  const wings: THREE.Group[] = [];
  {
    const bz = -40.5, WL = 30, WW = 3.9, GAP = 0.7;
    for (const s of [1, -1]) {
      // cardán beta (tambor) y mástil corto hasta la raíz del ala
      const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 1.0, 24), M.node); drum.rotation.z = Math.PI / 2; drum.position.set(s * 2.9, 0, bz); add(drum);
      add(strut(P(s * 2.2, 0, bz), P(s * 4.8, 0, bz), 0.2, M.alu, 12));
      const w = new THREE.Group(); w.position.set(s * 4.8, 0, bz); add(w); wings.push(w);
      // dos mantas a los lados del mástil enrollable, cajas de estiba en la raíz y en la punta
      const mastG = new THREE.Group(); w.add(mastG);
      for (const sy of [1, -1]) {
        const cy = sy * (GAP / 2 + WW / 2);
        const front = new THREE.Mesh(new THREE.PlaneGeometry(WL, WW), M.cells); front.position.set(s * (WL / 2 + 0.4), cy, 0.012); w.add(front);
        const back = new THREE.Mesh(new THREE.PlaneGeometry(WL, WW), M.kapton); back.rotation.y = Math.PI; back.position.set(s * (WL / 2 + 0.4), cy, -0.012); w.add(back);
        for (const xr of [0.15, WL + 0.65]) { const bx = new THREE.Mesh(roundedBoxGeometry(0.5, WW + 0.2, 0.32, 2, 0.04), M.dark); bx.position.set(s * xr, cy, 0); w.add(bx); }
        // cables de tensión por los bordes
        for (const e of [WW / 2 - 0.03, -WW / 2 + 0.03]) w.add(strut(P(s * 0.4, cy + e, 0), P(s * (WL + 0.4), cy + e, 0), 0.012, M.alu, 4));
      }
      // mástil de celosía triangular entre las mantas
      const tri = [P(0, 0.22, 0.13), P(0, -0.22, 0.13), P(0, 0, -0.25)];
      for (const c of tri) mastG.add(strut(c.clone().setX(s * 0.2), c.clone().setX(s * (WL + 0.6)), 0.025, M.alu, 6));
      for (let i = 0; i <= 30; i++) { const x = s * (0.2 + i * WL / 30); for (let j = 0; j < 3; j++) mastG.add(strut(tri[j].clone().setX(x), tri[(j + 1) % 3].clone().setX(x + (i < 30 ? s * WL / 60 : 0)), 0.012, M.alu, 4)); }
      markers.push({ p: P(s * (4.8 + WL + 0.9), 0, bz), color: s > 0 ? 0x2aff5a : 0xff2a1a, size: 0.14 });
    }
  }

  // ══════════════ brazo robótico ══════════════
  // Dos plumas de 18 m y la muñeca con el efector (2,6 m), con el hombro sobre un carro que recorre un riel circular
  // alrededor del nodo: la base gira hasta el ángulo de cada puerto de carga de la nave acoplada (ship/armPlan.ts
  // planifica cada camino sin tocar la nave ni el depósito). Sin nave, queda plegado en el costado −X.
  const { L1, L2, LW } = ARM;
  // riel: tubo circular sobre doce ménsulas tomadas al aro del nodo (entre los pasamanos y lejos de los rótulos)
  add(new THREE.Mesh(new THREE.TorusGeometry(ARM.RAIL_R, 0.12, 12, 96), M.alu)).position.z = ARM.RAIL_Z;
  add(new THREE.Mesh(new THREE.TorusGeometry(ARM.RAIL_R - 0.16, 0.05, 6, 96), M.dark)).position.z = ARM.RAIL_Z - 0.1;
  for (let k = 0; k < 12; k++) { const a = (15 + 30 * k) * DEG;
    add(strut(pol(a, DEPOT.NR - 0.05, ARM.RAIL_Z - 0.35), pol(a, ARM.RAIL_R - 0.1, ARM.RAIL_Z - 0.05), 0.06, M.alu, 8));
    box(pol(a, DEPOT.NR + 0.05, ARM.RAIL_Z - 0.35), 0.22, 0.22, 0.14, M.dark, 0.03, true); }
  const armG = new THREE.Group(); armG.name = 'depot-arm'; group.add(armG);
  // carro: abraza el riel (ruedas arriba y abajo), lleva el motor de la base y la torreta del hombro hacia afuera
  const carriage = new THREE.Group(); armG.add(carriage);
  { const body = new THREE.Mesh(roundedBoxGeometry(0.9, 1.3, 0.95, 2, 0.08), M.node); body.position.set(ARM.RAIL_R + 0.12, 0, ARM.RAIL_Z); carriage.add(body);
    for (const sy of [-0.45, 0.45]) for (const sz of [-1, 1]) { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.12, 14), M.dark); w.rotation.x = Math.PI / 2; w.position.set(ARM.RAIL_R - 0.02, sy, ARM.RAIL_Z + sz * 0.2); carriage.add(w); }
    const mot = new THREE.Mesh(roundedBoxGeometry(0.4, 0.5, 0.4, 2, 0.04), M.dark); mot.position.set(ARM.RAIL_R + 0.2, 0, ARM.RAIL_Z + 0.65); carriage.add(mot);
    const turret = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.6, 0.6, 24), M.alu); turret.rotation.z = Math.PI / 2; turret.position.set(ARM.SH_R - 0.35, 0, ARM.RAIL_Z); carriage.add(turret);
    mergeStatic(carriage, new Set()); }
  const jointGeo = new THREE.CylinderGeometry(0.52, 0.52, 1.15, 28), capGeo = new THREE.CylinderGeometry(0.36, 0.36, 1.3, 20);
  // articulación: tambor de aluminio con la tapa del reductor, dos paquetes de motor con su electrónica a los lados,
  // anillos de pernos en las caras, franja de advertencia (punto de atrapamiento) y el número de la articulación
  const stripeBand = new THREE.MeshStandardMaterial({ map: (() => { const t = stripeTex.clone(); t.repeat.set(10, 1); return t; })(), roughness: 0.6 });
  const joint = (id: number) => {
    const j = new THREE.Group();
    j.add(new THREE.Mesh(jointGeo, M.alu)); j.add(new THREE.Mesh(capGeo, M.dark));
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.535, 0.535, 0.16, 28, 1, true), stripeBand); j.add(band);
    for (const s of [1, -1]) {
      const bolts = new THREE.Mesh(new THREE.TorusGeometry(0.44, 0.03, 6, 28), M.dark); bolts.rotation.x = Math.PI / 2; bolts.position.y = s * 0.585; j.add(bolts);
      const mot = new THREE.Mesh(roundedBoxGeometry(0.42, 0.62, 0.38, 2, 0.05), M.node); mot.position.set(s * 0.66, s * 0.18, 0); j.add(mot);
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.5, 0.3), M.rad); fin.position.set(s * 0.89, s * 0.18, 0); j.add(fin);
    }
    const plate = new THREE.Mesh(new THREE.CircleGeometry(0.2, 18), label(decalTexture([{ text: `J${id}`, size: 150, color: '#1d2836', weight: 800 }], 256, 256))); plate.rotation.x = -Math.PI / 2; plate.position.y = 0.652; j.add(plate);
    mergeStatic(j, new Set());
    armG.add(j); return j;
  };
  const boom = (L: number, r: number) => {
    const b = new THREE.Group();
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(r, r, L - 1.4, 24), M.arm); b.add(tube);
    for (const s of [1, -1]) {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(r + 0.07, r + 0.07, 0.75, 24), M.alu); col.position.y = s * (L / 2 - 0.55); b.add(col);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r + 0.02, 0.035, 6, 24), M.dark); ring.rotation.x = Math.PI / 2; ring.position.y = s * (L / 2 - 1.05); b.add(ring);
    }
    // caja de electrónica y mazo de cables a lo largo de la pluma
    const eb = new THREE.Mesh(roundedBoxGeometry(0.5, 1.4, 0.36, 2, 0.05), M.dark); eb.position.set(r + 0.16, L * 0.18, 0); b.add(eb);
    const harn = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, L - 2.4, 6), M.dark); harn.position.set(0, 0, r + 0.04); b.add(harn);
    const harn2 = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, L - 2.4, 6), M.gold); harn2.position.set(-0.07, 0, r + 0.03); b.add(harn2);
    // anillos de rigidez y abrazaderas del mazo cada ≈ 3 m, y una cámara de inspección con su foco a un cuarto de la pluma
    for (let i = -2; i <= 2; i++) { const st = new THREE.Mesh(new THREE.TorusGeometry(r + 0.012, 0.022, 6, 24), M.alu); st.rotation.x = Math.PI / 2; st.position.y = i * (L - 2.4) / 5; b.add(st); }
    const camB = new THREE.Mesh(roundedBoxGeometry(0.26, 0.34, 0.26, 2, 0.03), M.dark); camB.position.set(-r - 0.14, -L * 0.25, 0); b.add(camB);
    mergeStatic(b, new Set());
    armG.add(b); return b;
  };
  const jS = joint(1), jE = joint(2), jW = joint(3), b1 = boom(L1, 0.34), b2 = boom(L2, 0.31);
  const eff = new THREE.Group(); armG.add(eff);
  { const body = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.44, LW - 0.6, 24), M.alu); body.position.y = (LW - 0.6) / 2 + 0.2; eff.add(body);
    const snare = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.46, 0.35, 24, 1, true), M.dark); snare.position.y = LW - 0.25; eff.add(snare);
    const cam = new THREE.Mesh(roundedBoxGeometry(0.3, 0.45, 0.3, 2, 0.04), M.dark); cam.position.set(0.58, LW * 0.55, 0); eff.add(cam);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.1, 14), M.lamp); lens.rotation.x = -Math.PI / 2; lens.position.set(0.58, LW * 0.55 + 0.23, 0); eff.add(lens); }
  const armSpot = spotLamp(LAMP_K.task, null, 0, 30, 0.42, 0.7); group.add(armSpot, armSpot.target);
  const armLamp = new THREE.Sprite(new THREE.SpriteMaterial({ color: new THREE.Color(4, 3.8, 3.4), map: (() => { const { c, x } = canvas(64, 64), gr = x.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,250,235,1)'); gr.addColorStop(0.3, 'rgba(255,240,210,0.45)'); gr.addColorStop(1, 'rgba(255,240,210,0)'); x.fillStyle = gr; x.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
  armLamp.scale.setScalar(1.1); armG.add(armLamp);
  const Y = P(0, 1, 0), vA = P(0, 0, 0), vB = P(0, 0, 0), vD = P(0, 0, 0), vN = P(0, 0, 0);
  /** Coloca el brazo en una pose resuelta por la cinemática del planificador (la misma que verificó las holguras). */
  const poseArm = (st: ArmState) => {
    carriage.rotation.z = st.az;
    const seg = (g: THREE.Object3D, A: readonly number[], B: readonly number[]) => { vA.fromArray(A); vB.fromArray(B); const v = vB.sub(vA); g.position.copy(vA).addScaledVector(v, 0.5); g.quaternion.setFromUnitVectors(Y, v.normalize()); };
    seg(b1, st.S, st.E); seg(b2, st.E, st.W);
    vN.fromArray(st.axis);
    for (const [j, at] of [[jS, st.S], [jE, st.E], [jW, st.W]] as const) { j.position.fromArray(at); j.quaternion.setFromUnitVectors(Y, vN); }
    vD.fromArray(st.D);
    eff.position.fromArray(st.W); eff.quaternion.setFromUnitVectors(Y, vD);
    const lampP = vA.fromArray(st.W).addScaledVector(vD, LW * 0.55 + 0.3).add(P(0.58, 0, 0).applyQuaternion(eff.quaternion));
    armLamp.position.copy(lampP); armSpot.position.copy(lampP); armSpot.target.position.fromArray(st.tip).addScaledVector(vD, 3);
  };
  // servicio: el brazo atiende lo que pide la simulación (trasvases y cambio de tanques, ship/armPlan.ts serviceJobs);
  // el camino a cada puerto pedido se planifica al pedirse, de a uno por cuadro (≈ 20 ms cada uno)
  const seq = new ArmSequencer(), plans = new Map<string, PortPlan | null>(), zonesBy = new Map<string, Prep[]>();
  let ship: DockedShip | null = null, modelKey = '', jobsKey = '', jobs: Job[] = [], jobKeys: string[] = [], hold = false;
  let lastNow = -1;
  const planOf = (k: string) => plans.get(k);
  poseArm(seq.state());
  // capturas de desarrollo: el brazo quieto en un tramo del camino a un puerto (fase 'out' | 'dwell' | 'back', fracción f)
  group.userData.armSeek = (id: string, phase: 'out' | 'dwell' | 'back' = 'dwell', f = 0.5) => {
    if (!ship) return 'sin nave acoplada';
    const port = serviceInterface(ship.model, ship.state).ports.find(p => p.id === id);
    if (!port) return `sin ${id}: ${serviceInterface(ship.model, ship.state).ports.map(p => p.id).join(', ')}`;
    const r = planPort(ship.model, port, zonesFor(ship.model, ship.state));
    if (typeof r === 'string') return `sin camino a ${id} (${r})`;
    seq.seek(r, phase, f); hold = true; poseArm(seq.state());
    return 'ok';
  };
  // (para las capturas y los tests en el navegador: qué atiende el brazo)
  group.userData.armStatus = () => ({ jobs: jobKeys.slice(), cur: seq.cur?.key ?? null, contact: seq.contact, busy: seq.busy, planned: [...plans.keys()] });

  // ── luces de posición, sombras y fusión ──
  const lights = markerLights(markers);
  group.add(lights.points);
  group.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
  for (const o of [lights.points]) { o.castShadow = false; o.receiveShadow = false; }
  mergeStatic(fineG, new Set());
  mergeStatic(group, new Set<THREE.Object3D>([fineG, armG, beacon, lights.points, ...wings]));
  // oclusión del haz: los tanques de granel y los del cargador alrededor de la celosía
  // (con la sombra de contacto de las bandas del cargador y de los aros de las cunas de los tanques de granel)
  const aoF = aoFrame(P(0, 0, 1), -32.2, MZ1_AO, 1.4, 10.2, 1, [bands[0], bands[2], -26.2, -10.2]);
  applyExteriorFill(group, new Set(), aoF);

  const ENV_K = new Map<THREE.Material, number>([
    [M.alu, 1.0], [M.truss, 0.9], [M.node, 0.9], [M.dark, 0.8], [M.mli, 0.85], [M.gold, 1.1], [M.hull, 0.35], [M.tank, 0.25], [M.arm, 0.25],
    [M.cells, 2.0], [M.kapton, 0.4], [M.rad, 0.45], [M.black, 0.25], [M.stripe, 0.3],
  ]);
  const camL = P(0, 0, 0);
  let near = false;
  return {
    group,
    update(_t: number, now: number, sunLocal: THREE.Vector3 | null) {
      const dt = lastNow < 0 ? 0 : Math.min(0.2, Math.max(0, now - lastNow)); lastNow = now;
      group.updateMatrixWorld(); aoF.inv.value.copy(group.matrixWorld).invert();
      beacon.visible = (_t % 1.5) < 0.18;
      lights.setTime(_t);
      // el número de luces reales se mantiene fijo: cerca se encienden por intensidad, no cambiando `visible`
      for (const s of portFloods) s.intensity = near ? 180 : 0;
      // alas solares: el cardán beta las gira alrededor de X hasta enfrentar al Sol (con suavidad, unos grados por segundo)
      if (sunLocal) {
        const want = Math.atan2(-sunLocal.y, sunLocal.z);
        for (const w of wings) { let dd = want - w.rotation.x; dd = Math.atan2(Math.sin(dd), Math.cos(dd)); w.rotation.x += dd * Math.min(1, dt * 0.5 + (dt === 0 ? 1 : 0)); }
      }
      // brazo: el camino de un trabajo pedido por cuadro y el paso de la secuencia
      if (!hold && ship) {
        const j = jobs.find(q => !plans.has(q.key));
        if (j) {
          const zk = serviceStateKey(j.st);
          let z = zonesBy.get(zk); if (!z) zonesBy.set(zk, z = zonesFor(ship.model, j.st));
          const r = planPort(ship.model, j.port, z);
          plans.set(j.key, typeof r === 'string' ? null : r);
          if (typeof r === 'string' && import.meta.env?.DEV) console.warn(`brazo del depósito: sin camino a ${j.port.id} (${r})`);
        }
      }
      if (!hold) { seq.step(dt, jobKeys, planOf); poseArm(seq.state()); }
      armSpot.intensity = near && seq.busy ? 80 : 0;
    },
    setEnv(env: THREE.Texture, k: number) {
      group.traverse(o => {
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
    // los focos siguen en la escena pero con intensidad 0 lejos (cambiar `visible` recompilaría los materiales)
    setNear(n: boolean) { near = n; },
    setDocked(d: boolean, _now?: number, sh?: DockedShip) {
      const mk = d && sh ? sh.model : '';
      if (mk !== modelKey) {
        // la nave se fue (o es otra): el brazo vuelve al guardado por el camino conocido
        modelKey = mk; seq.abort(); hold = false;
        plans.clear(); zonesBy.clear(); jobs = []; jobKeys = []; jobsKey = ''; ship = null;
      }
      if (!mk || !sh) return;
      ship = sh;
      const dm = sh.demand;
      const k = `${serviceStateKey(sh.state)}#${dm ? `${+dm.lh2}${+dm.n2h4}${dm.swapSlot ?? ''}` : ''}`;
      if (k === jobsKey) return;
      // otro pedido u otro estado de la nave: los trabajos nuevos se planifican; lo que el brazo está haciendo sigue
      // hasta que la secuencia ve que ya no se pide (entonces vuelve o desanda)
      jobsKey = k;
      jobs = dm ? serviceJobs(sh.model, sh.state, dm) : []; jobKeys = jobs.map(q => q.key);
      for (const key of [...plans.keys()]) if (!jobKeys.includes(key)) plans.delete(key);
    },
    setViewer(cam: THREE.Vector3) {
      group.updateMatrixWorld();
      camL.copy(cam); group.worldToLocal(camL);
      fineG.visible = camL.length() < 160;
    },
  };
}

// Modelo común de luz artificial. Antes cada artefacto usaba un hex y un multiplicador elegidos a mano, con caídas
// mezcladas (decay 1, 1.6, 1.7, 1.8, 2 y hasta 0) y parpadeos con reloj de pared: la misma bombilla se veía distinta en
// cada nave y una partida guardada no reproducía su aspecto. Acá la luz se describe por temperatura de color (K), una
// intensidad HDR y una semilla, y las luces reales usan siempre inverso del cuadrado (candela de three.js).
import * as THREE from 'three';
import { blackbodyRGB } from '../universe/stellar.ts';
import { hashSeed } from '../core/rng.ts';
import { roundedBoxGeometry } from './staticGeometry.ts';

/** Temperaturas de los emisores del juego (lámparas reales, no plasma ni estrellas). */
export const LAMP_K = {
  nightRed: 0,        // modo rojo: Led rojo, no cuerpo negro
  navRed: 0, navGreen: 0,
  runway: 5_600,      // blanco de baliza de puerto
  flood: 6_000,       // focos de trabajo (luz de día)
  ceiling: 5_000,     // iluminación general de la sala
  task: 3_200,        // lámpara de lectura / trabajo
  panel: 3_800,       // retroiluminación de consolas
  courtesy: 2_700,    // tira de cortesía cálida
  screen: 6_500,      // pantallas (blanco-frío)
  alarm: 0, warp: 0,
} as const;

const cache = new Map<number, THREE.Color>();
/** Color sRGB de un cuerpo negro a T kelvin. El cache evita recalcularlo en cada bombilla del modelo. */
export function lampColor(kelvin: number): THREE.Color {
  let c = cache.get(kelvin);
  if (!c) { const [r, g, b] = blackbodyRGB(Math.max(1_000, kelvin)); c = new THREE.Color(r, g, b).convertSRGBToLinear(); cache.set(kelvin, c); }
  return c;
}
export const lampHex = (kelvin: number) => lampColor(kelvin).getHex();

/** Color HDR de un núcleo emisivo (semilla del bloom): `gain` es el multiplicador sobre 1. */
export function hdrLamp(kelvin: number | null, hex: number | null, gain: number): THREE.Color {
  const c = kelvin === null ? new THREE.Color(hex ?? 0xffffff) : lampColor(kelvin).clone();
  return c.multiplyScalar(gain);
}

/**
 * Parpadeo reproducible: depende del tiempo de misión (MT) y de una semilla, no del reloj de pared ni de `Math.random`.
 * Así un salto de tiempo, una pausa y una partida guardada muestran exactamente la misma luz.
 */
export function lampFlicker(t: number, id: string, hz = 2.6, depth = 0.12): number {
  const h = (hashSeed(`${id}:${Math.floor(t * hz)}`) % 100000) / 100000;
  return 1 - depth + 2 * depth * h;
}

/** Luz puntual con caída física del cuadrado de la distancia y alcance finito. */
export function pointLamp(kelvin: number | null, hex: number | null, intensity: number, distance: number, decay = 2): THREE.PointLight {
  const color = kelvin === null ? new THREE.Color(hex ?? 0xffffff) : lampColor(kelvin);
  return new THREE.PointLight(color, intensity, distance, decay);
}
export function spotLamp(kelvin: number | null, hex: number | null, intensity: number, distance: number, angle: number, penumbra: number, decay = 2): THREE.SpotLight {
  const color = kelvin === null ? new THREE.Color(hex ?? 0xffffff) : lampColor(kelvin);
  return new THREE.SpotLight(color, intensity, distance, angle, penumbra, decay);
}

/** 0 fija · 1 destello (80 ms cada 1,2 s) · 2 latido lento · 3 destello doble de baliza. */
export type MarkerKind = 0 | 1 | 2 | 3;
export interface Marker { p: THREE.Vector3; color: number; size: number; kind?: MarkerKind; phase?: number; /** Normal de la superficie donde se monta: sirve para atenuar la luz cuando queda detrás del casco. */ n?: THREE.Vector3 }

/**
 * Luces de posición vistas de lejos: un punto aditivo por luz (núcleo y halo), una sola llamada de dibujo por conjunto.
 * El reloj se pasa desde la simulación (`setTime(sim.t)`), así que saltos y partidas guardadas reproducen el destello.
 */
export function markerLights(list: Marker[], opts: { minPx?: number; gain?: number } = {}) {
  const n = list.length, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), norm = new Float32Array(n * 3), sz = new Float32Array(n), ph = new Float32Array(n), kd = new Float32Array(n);
  const c = new THREE.Color();
  list.forEach((m, i) => {
    pos.set([m.p.x, m.p.y, m.p.z], i * 3);
    c.setHex(m.color); col.set([c.r, c.g, c.b], i * 3);
    sz[i] = m.size;
    ph[i] = m.phase ?? ((hashSeed(`marker:${i}:${m.color}`) % 100000) / 100000);
    kd[i] = m.kind ?? 0;
    norm.set(m.n ? [m.n.x, m.n.y, m.n.z] : [0, 0, 0], i * 3);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('tint', new THREE.BufferAttribute(col, 3));
  g.setAttribute('size', new THREE.BufferAttribute(sz, 1)); g.setAttribute('phase', new THREE.BufferAttribute(ph, 1)); g.setAttribute('kind', new THREE.BufferAttribute(kd, 1));
  g.setAttribute('aNormal', new THREE.BufferAttribute(norm, 3));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    uniforms: { uTime: { value: 0 }, uPx: { value: 800 }, uOn: { value: 1 }, uMin: { value: opts.minPx ?? 14 }, uGain: { value: opts.gain ?? 1 }, uCamLocal: { value: new THREE.Vector3() } },
    vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec3 tint; attribute float size; attribute float phase; attribute float kind; attribute vec3 aNormal;
uniform float uTime; uniform float uPx; uniform float uOn; uniform float uMin; uniform float uGain; uniform vec3 uCamLocal;
varying vec3 vC; varying float vA; varying float vOcc;
void main(){
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
  float t = uTime + phase * 7.0, b = 1.0;
  if (kind > 0.5 && kind < 1.5) b = step(fract(t / 1.2), 0.07);
  else if (kind > 1.5 && kind < 2.5) b = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(t * 2.4), 2.0);
  else if (kind > 2.5) { float f = fract(t / 2.0); b = step(f, 0.05) + step(0.14, f) * step(f, 0.19); }
  // oclusión analítica de la cúpula: si la lámpara mira hacia el lado opuesto de la cámara, el casco la tapa
  float f = dot(normalize(uCamLocal - position), aNormal);
  vOcc = dot(aNormal, aNormal) < 0.5 ? 1.0 : smoothstep(-0.25, 0.15, f);
  vA = b * uOn * vOcc; vC = tint;
  float px = size * uPx / max(0.5, -mv.z);
  gl_PointSize = vA > 0.001 ? clamp(px * 12.0, uMin, uMin * 5.0) : 0.0;
}`,
    fragmentShader: `#include <common>
#include <logdepthbuf_pars_fragment>
uniform float uGain;
varying vec3 vC; varying float vA; varying float vOcc;
void main(){
  #include <logdepthbuf_fragment>
  if (vOcc < 0.003) discard;
  vec2 p = gl_PointCoord - 0.5; float r2 = dot(p, p) * 4.0;
  float a = (exp(-r2 * 25.0) * 6.0 + exp(-r2 * 5.0) * 0.55) * vA * uGain;
  if (a < 0.003) discard;
  gl_FragColor = vec4(vC * a, a);
}`,
  });
  const points = new THREE.Points(g, mat);
  points.frustumCulled = false; points.renderOrder = 6; points.castShadow = false; points.receiveShadow = false;
  const vs = new THREE.Vector2(), camLocal = new THREE.Vector3();
  points.onBeforeRender = (renderer, _s, cam) => {
    const pc = cam as THREE.PerspectiveCamera;
    if (pc.isPerspectiveCamera) mat.uniforms.uPx.value = renderer.getDrawingBufferSize(vs).y / (2 * Math.tan(pc.fov * Math.PI / 360));
    // cámara en el marco del conjunto (nave, ala, estación): la oclusión se calcula en coordenadas locales
    mat.uniforms.uCamLocal.value.copy(points.worldToLocal(camLocal.setFromMatrixPosition(cam.matrixWorld)));
  };
  return { points, mat, setTime(t: number) { mat.uniforms.uTime.value = t; } };
}

// ───────────────────────────── foco orientable (estaciones y depósitos) ─────────────────────────────
let ledTex: THREE.CanvasTexture | null = null;
/** Lente de un foco: matriz de LEDs detrás de un vidrio (cada LED con su reflector), no un disco blanco liso: los focos
 *  de los puertos se ven de frente desde la cabina y un disco plano se leía como una paleta. */
export function ledLensMaterial(intensity = 1.6): THREE.MeshStandardMaterial {
  if (!ledTex) {
    const S = 256, c = document.createElement('canvas'); c.width = c.height = S;
    const x = c.getContext('2d')!;
    x.fillStyle = '#000'; x.fillRect(0, 0, S, S);
    const cell = S / 9;
    for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) {
      const px = (i + 0.5) * cell + (j % 2 ? cell * 0.25 : -cell * 0.25), py = (j + 0.5) * cell;
      if (Math.hypot(px - S / 2, py - S / 2) > S * 0.43) continue;
      const g = x.createRadialGradient(px, py, 0, px, py, cell * 0.48);
      g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.28, 'rgba(255,246,226,0.95)'); g.addColorStop(0.55, 'rgba(160,150,130,0.35)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = g; x.beginPath(); x.arc(px, py, cell * 0.48, 0, 7); x.fill();
    }
    ledTex = new THREE.CanvasTexture(c); ledTex.colorSpace = THREE.SRGBColorSpace; ledTex.anisotropy = 8;
  }
  return new THREE.MeshStandardMaterial({ color: 0x1a1b1c, roughness: 0.12, metalness: 0.3, emissive: 0xfff0d8, emissiveMap: ledTex, emissiveIntensity: intensity });
}

/**
 * Foco orientable en su propio marco (mira a +Z, la horquilla se fija por su base en (0, −0,21, 0)): carcasa cilíndrica
 * con aletas de disipación, aro frontal, lente y tapa trasera, sobre una horquilla con sus dos pivotes. Cada pieza dice
 * su material: 'dark' (carcasa, pivotes), 'alu' (aletas, horquilla) o 'lens'.
 */
export function floodlightParts(): { g: THREE.BufferGeometry; mat: 'dark' | 'alu' | 'lens' }[] {
  const lathe = (pr: [number, number][]) => new THREE.LatheGeometry(pr.map(([r, z]) => new THREE.Vector2(r, z)), 32).rotateX(Math.PI / 2);
  const out: { g: THREE.BufferGeometry; mat: 'dark' | 'alu' | 'lens' }[] = [];
  out.push({ g: lathe([[0, -0.13], [0.07, -0.13], [0.1, -0.1], [0.11, -0.06], [0.11, 0.05], [0.125, 0.06], [0.125, 0.09], [0.105, 0.095]]), mat: 'dark' });
  for (let i = 0; i < 4; i++) out.push({ g: new THREE.TorusGeometry(0.113, 0.008, 6, 32).translate(0, 0, -0.07 + i * 0.03), mat: 'alu' });
  out.push({ g: new THREE.CircleGeometry(0.105, 32).translate(0, 0, 0.094), mat: 'lens' });
  for (const sx of [-1, 1]) {
    out.push({ g: roundedBoxGeometry(0.025, 0.2, 0.06, 2, 0.008).translate(sx * 0.14, -0.06, 0), mat: 'alu' });
    out.push({ g: new THREE.CylinderGeometry(0.03, 0.03, 0.03, 16).rotateZ(Math.PI / 2).translate(sx * 0.127, 0, 0), mat: 'dark' });
  }
  out.push({ g: roundedBoxGeometry(0.31, 0.03, 0.06, 2, 0.01).translate(0, -0.16, 0), mat: 'alu' });
  out.push({ g: new THREE.CylinderGeometry(0.04, 0.05, 0.04, 16).translate(0, -0.19, 0), mat: 'dark' });
  return out;
}

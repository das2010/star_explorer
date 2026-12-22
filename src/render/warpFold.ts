// Plegado del espacio al formar el campo (ficción del motor, como el motor mismo).
// En los últimos FOLD_VISUAL_S (15 s) de la formación la simulación va a ×1 (simulation.ts) y desde la cabina se ve cómo
// el espacio se pliega alrededor de la nave: el cielo entero, también lo que está detrás, se corre hacia la proa, se
// retuerce y se junta en una esfera luminosa adelante (foldSpace.ts deforma estrellas, cielo y astros). Antes de esos
// 15 s, un anticipo leve: las estrellas apenas se corren y tiemblan.
// Al entrar en tránsito la esfera no se queda adelante: su borde se abre, pasa por los costados y se cierra detrás de la
// popa, y la nave queda adentro. Desde ahí el cielo lo dibuja foldSky.ts: la nave atraviesa una garganta de espacio
// comprimido tras otra, con el horizonte de la burbuja a popa. Acá sólo se decide cuánto (lensMix, lensAmp), a qué ritmo
// (lensRun: se acelera a mitad del viaje) y con qué clima (lensStorm; warpTunnel.ts, que ya no se dibuja). Al llegar, los
// pliegues se alisan sobre el cielo del destino.
// Desde afuera (vista externa) la burbuja es una lente centrada en la nave: el fondo se curva a su alrededor y se ve, dado
// vuelta, a través de ella.
// Todo se anima en tiempo real; el anticipo y el plegado siguen la energía de formación (el avance real del campo).
import * as THREE from 'three';
import { NOISE } from './planets.ts';
import { FOLD_GLSL, FOLD_U } from './foldSpace.ts';
import { WARP, SHIP } from '../ship/config.ts';
import { formationLeft, FOLD_VISUAL_S, EXIT_VISUAL_S } from '../ship/warp.ts';
import type { WarpPhase, WarpState } from '../ship/warp.ts';

const SCREEN = { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcColorFactor } as const;
const L = 2500;          // m: radio de la envoltura (en el cielo: lejos de todo lo que hay dentro de la burbuja)
const RING = 0.48;       // rad: radio angular de la esfera formada
const ENGULF_S = 5;      // s reales que tarda la esfera en envolver la nave
const EXIT_S = 6.5;      // s reales del despliegue al llegar
const LOGV = /* glsl */`#include <common>
#include <logdepthbuf_pars_vertex>`;
const LOGF = /* glsl */`#include <common>
#include <logdepthbuf_pars_fragment>`;

const DOME_V = /* glsl */`${LOGV}
varying vec3 vDir;
void main(){
  vDir = position;   // centrada en la cámara: cada punto es una dirección
  gl_Position = projectionMatrix * viewMatrix * vec4(cameraPosition + position, 1.0);
  #include <logdepthbuf_vertex>
}`;
// la envoltura: lo que brilla durante la formación: la esfera (transparente, con la luz estirada en arcos junto al borde,
// un limbo fino y un resplandor en el centro) y el destello de la llegada. En el tránsito no agrega nada.
const DOME_F = /* glsl */`${LOGF}
uniform float uA, uFlash, uWarp, uEdge;
varying vec3 vDir;
${FOLD_GLSL}
${NOISE}
void main(){
  #include <logdepthbuf_fragment>
  vec3 v = normalize(vDir), a = uFoldAxis, e, col = vec3(0.0);
  float ext = step(1e-6, uFoldExt);
  vec3 d = foldExtInv(v);
  float t = foldT(d, a, e), th = 2.0 * atan(t);
  vec3 px = foldPerp(a), py = cross(a, px);
  float az = atan(dot(e, py), dot(e, px));
  if (uEdge > 0.001 && ext < 0.5) {
    float x = th / uFoldLimb, r1 = uFoldTime * 0.22, r2 = -uFoldTime * 0.13;
    float n1 = snoise(vec3(cos(az + r1) * 2.2, sin(az + r1) * 2.2, x * 26.0));
    float n2 = snoise(vec3(cos(az + r2) * 3.6, sin(az + r2) * 3.6, x * 47.0 + 3.0));
    float arcs = smoothstep(0.5, 0.95, n1) * 0.8 + smoothstep(0.58, 0.98, n2) * 0.6;
    float band = smoothstep(0.5, 0.93, x) * (1.0 - smoothstep(1.0, 1.22, x));
    float limb = exp(-pow((x - 1.0) / 0.012, 2.0)) * 0.5 + exp(-pow((x - 1.0) / 0.06, 2.0)) * 0.12;
    float glass = (1.0 - smoothstep(0.88, 1.0, x)) * 0.03 * (1.0 - uWarp), halo = step(1.0, x) * exp(-(x - 1.0) * 6.0) * 0.05;
    float core = exp(-x * x * 30.0) * 0.18 * (1.0 - uWarp);
    col += (vec3(0.70, 0.77, 1.0) * (arcs * band * 0.5 + limb) + vec3(0.48, 0.52, 0.9) * (glass + halo) + vec3(0.8, 0.85, 1.0) * core) * uEdge;
  }
  col += vec3(0.95, 0.96, 1.0) * uFlash * uFlash * (exp(-th * th * 3.0) * 0.75 + 0.06);   // (breve y hacia la proa: no encandila)
  gl_FragColor = vec4(clamp(col * uA, 0.0, 8.0), 1.0);
}`;
// la burbuja vista desde afuera: borde que refracta (fresnel), con bandas que corren y un tinte violeta
const SHELL_V = /* glsl */`${LOGV}
varying vec3 vN; varying vec3 vV; varying vec3 vP;
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vN = normalize(mat3(modelMatrix) * normal); vV = normalize(cameraPosition - wp.xyz); vP = position;
  gl_Position = projectionMatrix * viewMatrix * wp;
  #include <logdepthbuf_vertex>
}`;
const SHELL_F = /* glsl */`${LOGF}
uniform float uA, uTime;
varying vec3 vN; varying vec3 vV; varying vec3 vP;
${NOISE}
void main(){
  #include <logdepthbuf_fragment>
  float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 3.0);
  float n = snoise(normalize(vP) * 3.0 + vec3(0.0, 0.0, uTime * 0.6));
  float bands = 0.6 + 0.4 * sin(normalize(vP).x * 22.0 - uTime * 4.0 + n * 2.0);
  vec3 col = mix(vec3(0.55, 0.45, 1.0), vec3(0.5, 0.85, 1.0), 0.5 + 0.5 * n) * f * bands * uA;
  gl_FragColor = vec4(col, 1.0);
}`;

export class WarpFold {
  /** En la nave, orientado con ella (+X = proa): la esfera adelante y la burbuja alrededor. */
  readonly group = new THREE.Group();
  /** Movimiento reducido: menos aberración, sin giro, ondas ni estallido. */
  calm = false;
  /** Avance del plegado que se muestra (0 = espacio normal, 1 = todo en la esfera). */
  k = 0;
  /** Avance suavizado (0…1): cuánto se apagan el fondo, las estrellas débiles y el sol. */
  a = 0;
  /** Destello del estallido final y del de llegada (0…1): la cabina lo puede seguir. */
  flash = 0;
  private domeU = { uA: { value: 0 }, uFlash: { value: 0 }, uWarp: { value: 0 }, uEdge: { value: 1 }, ...FOLD_U };
  /** Cuánto envolvió la esfera a la nave (0 = adelante, 1 = cerrada detrás de la popa). */
  engulf = 0;
  /** La óptica del tránsito (foldSky.ts): cuánto tapa al cielo normal, fuerza de los pliegues y pliegues atravesados. */
  lensMix = 0; lensAmp = 0; lensRun = 0; lensStorm = 0;
  /** Cuánto aflojó el campo antes de salir (0…1, los últimos EXIT_VISUAL_S del tránsito). */
  private slack = 0;
  private shellU = { uA: { value: 0 }, uTime: { value: 0 } };
  private dome: THREE.Mesh; private shell: THREE.Mesh;
  private t = 0; private prev: WarpPhase = 'idle'; private tEnter = -1; private tExit = -1;

  constructor() {
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(L, 48, 24), new THREE.ShaderMaterial({ uniforms: this.domeU, vertexShader: DOME_V, fragmentShader: DOME_F, transparent: true, depthWrite: false, side: THREE.BackSide, ...SCREEN }));
    this.dome.renderOrder = 3; this.dome.frustumCulled = false;
    this.shell = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), new THREE.ShaderMaterial({ uniforms: this.shellU, vertexShader: SHELL_V, fragmentShader: SHELL_F, transparent: true, depthWrite: false, side: THREE.FrontSide, ...SCREEN }));
    this.shell.renderOrder = 4; this.shell.frustumCulled = false;
    this.group.add(this.dome, this.shell);
    this.group.visible = false;
  }

  /** Radio de la burbuja: 20,5 m la Golondrina; escala con la raíz cúbica del volumen (R12). */
  static bubbleRadius() { return 20.5 * Math.cbrt(SHIP.warpVolume); }

  /** Avance del plegado según la fase del motor (real: dt en segundos reales). Devuelve k. */
  progress(w: WarpState, dt: number): number {
    this.t += dt;
    const ph = w.phase, sm = (a: number, b: number, x: number) => { const u = Math.min(1, Math.max(0, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
    let k = this.k, flash = 0;
    if (ph === 'forming') {
      // anticipo durante la formación y plegado en los últimos 15 s (siguen la energía de formación, no el reloj)
      const left = formationLeft(w), span = Math.max(1, WARP.formationTime - FOLD_VISUAL_S);
      const pre = 0.06 * sm(0, 1, 1 - (left - FOLD_VISUAL_S) / span);
      const main = Math.min(1, Math.max(0, (FOLD_VISUAL_S - left) / FOLD_VISUAL_S));
      k = pre + (1 - pre) * main;
      this.tExit = -1;
    } else if (ph === 'transit') {
      // la esfera envuelve la nave (si se entra a mitad de un tránsito, al cargar una partida, se forma en ≈ 2 s)
      if (this.prev !== 'transit') this.tEnter = this.t;
      const since = this.t - this.tEnter;
      k = Math.min(1, this.k + dt / 2);
      this.engulf = Math.max(this.engulf, sm(0, ENGULF_S, since));
    } else {
      if (this.prev === 'transit') this.tExit = this.t;     // llegada (o aborto del tránsito): despliegue
      const since = this.tExit >= 0 ? this.t - this.tExit : Infinity;
      if (since < EXIT_S) { k = 1 - sm(0, EXIT_S, since); flash = this.calm ? 0 : Math.max(0, 1 - since / 0.9); }
      else { k = Math.max(0, this.k - dt / 2); this.tExit = -1; }   // formación abortada: el espacio vuelve en ≈ 2 s
    }
    if (ph !== 'transit' && (this.tExit < 0 || k <= 0)) this.engulf = 0;   // al llegar, la nave sigue adentro hasta que el espacio se alisa
    this.prev = ph;
    this.k = k; this.flash = flash;
    return k;
  }

  /**
   * Actualiza los uniformes de la deformación (foldSpace.ts), la esfera y la burbuja.
   * axisWorld: proa en el marco de la escena · camExt: posición de la cámara en la vista externa (la nave está en el
   * origen), o null desde adentro · env: intensidad del tramo del viaje (0 en las puntas, 1 a mitad) · storm: tormenta ·
   * left: segundos hasta la salida.
   */
  update(w: WarpState, dt: number, shipQ: THREE.Quaternion, axisWorld: THREE.Vector3, camExt: THREE.Vector3 | null, env = 1, storm = 0, left = Infinity) {
    const k = this.progress(w, dt), m = this.engulf, U = FOLD_U, calm = this.calm;
    const a = this.a = k * k * (3 - 2 * k), transit = w.phase === 'transit', mix = (x: number, y: number, u: number) => x + (y - x) * u;
    if (k <= 1e-4 && this.flash <= 0) {
      this.group.visible = false; U.uFoldOn.value = 0; U.uFoldExt.value = 0; U.uFoldDim.value = 0; U.uFoldSlide.value = 0;
      this.lensMix = this.lensAmp = this.slack = 0; return;
    }
    // flujo hacia popa: se acelera a mitad del viaje y con la tormenta (en el modo suave, lento y parejo). Todo da la
    // vuelta en períodos exactos: no se acumula nada, por largo que sea el viaje
    // antes de salir, la nave frena: el flujo baja a un cuarto, los pliegues se calman y las sombras de los polos se cierran
    if (transit) { const u = Math.min(1, Math.max(0, 1 - left / EXIT_VISUAL_S)); this.slack = u * u * (3 - 2 * u); }
    const sl = this.slack;
    const sm = (x0: number, x1: number, x: number) => { const u = Math.min(1, Math.max(0, (x - x0) / (x1 - x0))); return u * u * (3 - 2 * u); };
    this.lensRun = (this.lensRun + dt * m * (1 - 0.75 * sl) * (calm ? 0.05 : (0.08 + 0.2 * env) * (1 + 0.6 * storm))) % 512;
    this.lensMix = sm(0.02, 0.35, m) * sm(0.03, 0.25, a);
    this.lensAmp = (calm ? 0.55 : 1) * sm(0.12, 1, m) * a * a * (1 - 0.45 * sl);
    this.lensStorm = calm ? 0 : storm;
    // vista externa: el contorno de la burbuja es el radio de Einstein de su lente. Con la cámara dentro, se ve desde adentro
    const R = WarpFold.bubbleRadius(), dist = camExt ? camExt.length() : 0, ext = dist > R * 1.15;
    U.uFoldOn.value = 1;
    U.uFoldAxis.value.copy(axisWorld);
    U.uFoldTime.value = this.t;
    if (ext) U.uFoldExtAxis.value.copy(camExt!).multiplyScalar(-1 / dist);
    U.uFoldExt.value = ext ? Math.max(1e-4, Math.tan(0.5 * Math.asin(R / dist)) * a) : 0;
    // en la formación η sube a 2 y el cielo se junta en la esfera (28°); al envolver la nave baja y vuelve a repartirse
    U.uFoldEta.value = ext ? 0.3 * a : mix((calm ? 1.4 : 2.0) * Math.pow(a, 1.4), 0.7 * a, m);
    U.uFoldTwist.value = calm || ext ? 0 : 1.5 * a * Math.sin(this.t * 0.45) * (1 - m);
    // ondas: un temblor leve en el anticipo, más fuertes a mitad del plegado
    U.uFoldRipple.value = calm || ext ? 0 : (0.03 * Math.sin(Math.PI * Math.min(1, k)) + (k > 0 && k < 0.07 ? 0.006 : 0)) * (1 - m);
    U.uFoldWave.value = (1 - 0.45 * sl) * (calm ? 0.35 : 1) * a * 0.02 * (1 - m);
    U.uFoldFore.value = U.uFoldAft.value = U.uFoldFlow.value = U.uFoldSlide.value = 0;
    // el borde de la esfera pasa por los costados y se cierra a popa; adentro el cielo se aclara a medida que envuelve
    U.uFoldLimb.value = ext || m >= 1 ? 100 : 2 * Math.atan(Math.tan(mix(1.0, RING, a) / 2) * Math.exp(7 * m));
    U.uFoldDim.value = Math.min(1, 1.15 * a); U.uFoldDimIn.value = mix(ext ? -0.4 : 0.5, -0.9, m);   // (negativo: más claro que el cielo normal)
    this.group.visible = true;
    this.group.quaternion.copy(shipQ);
    this.group.updateMatrixWorld();
    const D = this.domeU, fl = this.flash;
    D.uA.value = Math.max(sm(0.15, 0.7, k), fl) * (calm ? 0.6 : 1);
    D.uFlash.value = fl;
    D.uWarp.value = ext ? a : m * a; D.uEdge.value = 1 - sm(0.8, 1, m);
    this.dome.visible = D.uA.value > 0.002;
    // la burbuja: sólo se ve desde afuera (desde adentro la cara de atrás no se dibuja)
    this.shell.visible = ext && m < 1;
    this.shell.scale.setScalar(R);
    this.shellU.uA.value = Math.min(1, k * 1.6) * 0.35 * (1 - m);
    this.shellU.uTime.value = this.t;
  }
}

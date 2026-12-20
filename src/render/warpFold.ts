// Plegado del espacio al formar el campo (ficción del motor, como el motor mismo).
// En los últimos FOLD_VISUAL_S (15 s) de la formación la simulación va a ×1 (simulation.ts) y desde la cabina se ve cómo
// el espacio se pliega alrededor de la nave: el cielo entero, también lo que está detrás, se corre hacia la proa, se
// retuerce y se junta en una esfera luminosa adelante (foldSpace.ts deforma estrellas, cielo y astros); al final la
// esfera estalla y se abre el túnel (warpTunnel.ts), que la recibe con su propio destello de entrada. Antes de esos
// 15 s, un anticipo leve: las estrellas apenas se corren y tiemblan. Al llegar, lo inverso: el túnel se cierra en la
// esfera y el cielo del destino se despliega. Si la formación se aborta, el espacio vuelve a su lugar.
// Desde afuera (vista externa) se ve además la burbuja: una cáscara que refracta la luz en el borde.
// Todo se anima en tiempo real; el anticipo y el plegado siguen la energía de formación (el avance real del campo).
import * as THREE from 'three';
import { NOISE } from './planets.ts';
import { FOLD_U } from './foldSpace.ts';
import { WARP, SHIP } from '../ship/config.ts';
import { formationLeft, FOLD_VISUAL_S } from '../ship/warp.ts';
import type { WarpPhase, WarpState } from '../ship/warp.ts';

const SCREEN = { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcColorFactor } as const;
const L = 2500;          // m: distancia de la esfera (delante del punto de fuga del túnel, a 2800 m)
const EXIT_S = 6.5;      // s reales del despliegue al llegar
const LOGV = /* glsl */`#include <common>
#include <logdepthbuf_pars_vertex>`;
const LOGF = /* glsl */`#include <common>
#include <logdepthbuf_pars_fragment>`;

const BALL_V = /* glsl */`${LOGV}
uniform float uSize;
varying vec2 vUv;
void main(){
  vUv = position.xy * 2.0;
  vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  mv.xy += position.xy * uSize;
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;
// la esfera: x = 1 en su limbo (vUv = 0,5). Transparente: adentro se ven las estrellas comprimidas; en el anillo junto
// al borde, la luz estirada en arcos concéntricos que giran; un limbo fino y nítido, apenas un velo de vidrio adentro y
// un resplandor tenue en el centro, donde se apiñan las estrellas. Al final, el destello que abre el túnel.
const BALL_F = /* glsl */`${LOGF}
uniform float uA, uTime, uFlash;
varying vec2 vUv;
${NOISE}
void main(){
  #include <logdepthbuf_fragment>
  float r = length(vUv), x = r / 0.5;
  float ang = atan(vUv.y, vUv.x);
  float r1 = uTime * 0.22, r2 = -uTime * 0.13;
  float n1 = snoise(vec3(cos(ang + r1) * 2.2, sin(ang + r1) * 2.2, x * 26.0));
  float n2 = snoise(vec3(cos(ang + r2) * 3.6, sin(ang + r2) * 3.6, x * 47.0 + 3.0));
  float arcs = smoothstep(0.5, 0.95, n1) * 0.8 + smoothstep(0.58, 0.98, n2) * 0.6;
  float band = smoothstep(0.5, 0.93, x) * (1.0 - smoothstep(1.0, 1.22, x));
  float limb = exp(-pow((x - 1.0) / 0.012, 2.0)) * 0.5 + exp(-pow((x - 1.0) / 0.06, 2.0)) * 0.12;
  float glass = (1.0 - smoothstep(0.88, 1.0, x)) * 0.03;
  float halo = step(1.0, x) * exp(-(x - 1.0) * 6.0) * 0.05;
  float core = exp(-x * x * 30.0) * 0.18;
  vec3 col = vec3(0.70, 0.77, 1.0) * (arcs * band * 0.5 + limb) + vec3(0.48, 0.52, 0.9) * (glass + halo) + vec3(0.8, 0.85, 1.0) * core;
  col += vec3(0.95, 0.96, 1.0) * uFlash * exp(-x * x * 1.6) * 1.6;
  col *= uA;
  col *= 1.0 - smoothstep(1.55, 1.98, x);   // sin borde del cuadro (x = 2 en el borde, ≈ 2,8 en las esquinas)
  gl_FragColor = vec4(col, 1.0);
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
  private ballU = { uSize: { value: 100 }, uA: { value: 0 }, uTime: { value: 0 }, uFlash: { value: 0 } };
  private shellU = { uA: { value: 0 }, uTime: { value: 0 } };
  private ball: THREE.Mesh; private shell: THREE.Mesh;
  private t = 0; private prev: WarpPhase = 'idle'; private tEnter = -1; private tExit = -1;

  constructor() {
    const quad = new THREE.PlaneGeometry(1, 1);
    this.ball = new THREE.Mesh(quad, new THREE.ShaderMaterial({ uniforms: this.ballU, vertexShader: BALL_V, fragmentShader: BALL_F, transparent: true, depthWrite: false, ...SCREEN }));
    this.ball.position.set(L, 0, 0); this.ball.renderOrder = 3; this.ball.frustumCulled = false;
    this.shell = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), new THREE.ShaderMaterial({ uniforms: this.shellU, vertexShader: SHELL_V, fragmentShader: SHELL_F, transparent: true, depthWrite: false, side: THREE.FrontSide, ...SCREEN }));
    this.shell.renderOrder = 4; this.shell.frustumCulled = false;
    this.group.add(this.ball, this.shell);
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
      flash = this.calm ? 0 : sm(0.93, 1, main) * 0.8;
      this.tExit = -1;
    } else if (ph === 'transit') {
      // el túnel se abre desde la esfera: el estallido se apaga en menos de un segundo y el cielo vuelve detrás
      if (this.prev !== 'transit') this.tEnter = this.t;
      const since = this.t - this.tEnter;
      k = this.prev === 'forming' || this.k > 0.5 ? 1 - sm(0.6, 3.5, since) : Math.max(0, this.k - dt);
      flash = this.calm || k <= 0 ? 0 : Math.max(0, 1 - since / 0.8);
    } else {
      if (this.prev === 'transit') this.tExit = this.t;     // llegada (o aborto del tránsito): despliegue
      const since = this.tExit >= 0 ? this.t - this.tExit : Infinity;
      if (since < EXIT_S) { k = 1 - sm(0, EXIT_S, since); flash = this.calm ? 0 : Math.max(0, 1 - since / 0.9); }
      else { k = Math.max(0, this.k - dt / 2); this.tExit = -1; }   // formación abortada: el espacio vuelve en ≈ 2 s
    }
    this.prev = ph;
    this.k = k; this.flash = flash;
    return k;
  }

  /**
   * Actualiza los uniformes de la deformación (foldSpace.ts), la esfera y la burbuja.
   * axisWorld: proa en el marco de la escena · external: vista externa (se ve la burbuja).
   */
  update(w: WarpState, dt: number, shipQ: THREE.Quaternion, axisWorld: THREE.Vector3, external: boolean) {
    const k = this.progress(w, dt);
    const U = FOLD_U, a = this.a = k * k * (3 - 2 * k);
    U.uFoldAxis.value.copy(axisWorld);
    U.uFoldTime.value = this.t;
    // η ≈ 2: el cono del hemisferio de adelante queda en ≈ 15° y la esfera (28°) junta hasta lo que está a 124° de la proa
    U.uFoldEta.value = (this.calm ? 1.4 : 2.0) * Math.pow(a, 1.4);
    U.uFoldTwist.value = this.calm ? 0 : 1.5 * a * Math.sin(this.t * 0.45);
    // ondas: un temblor leve en el anticipo, más fuertes a mitad del plegado
    U.uFoldRipple.value = this.calm ? 0 : 0.03 * Math.sin(Math.PI * Math.min(1, k)) + (k > 0 && k < 0.07 ? 0.006 : 0);
    U.uFoldDim.value = Math.min(1, 1.15 * a);
    if (k <= 1e-4 && this.flash <= 0) { this.group.visible = false; U.uFoldEta.value = U.uFoldTwist.value = U.uFoldRipple.value = 0; return; }
    this.group.visible = true;
    this.group.quaternion.copy(shipQ);
    this.group.updateMatrixWorld();
    // la esfera se cierra desde los bordes de la vista hasta ≈ 28° de radio, y se abre en el destello que da paso al túnel
    const fl = this.flash, ang = Math.min(1.2, (1.0 + (0.48 - 1.0) * a) * (1 + 1.5 * fl * fl));
    this.ballU.uSize.value = 4 * L * Math.tan(ang);
    const sm = (x0: number, x1: number, x: number) => { const u = Math.min(1, Math.max(0, (x - x0) / (x1 - x0))); return u * u * (3 - 2 * u); };
    this.ballU.uA.value = Math.max(sm(0.15, 0.7, k), fl) * (this.calm ? 0.6 : 1);
    this.ballU.uFlash.value = fl;
    this.ballU.uTime.value = this.t;
    this.ball.visible = this.ballU.uA.value > 0.002;
    // la burbuja: sólo se ve desde afuera (desde adentro la cara de atrás no se dibuja)
    this.shell.visible = external;
    this.shell.scale.setScalar(WarpFold.bubbleRadius());
    this.shellU.uA.value = Math.min(1, k * 1.6) * (0.5 + 0.8 * fl);
    this.shellU.uTime.value = this.t;
  }
}

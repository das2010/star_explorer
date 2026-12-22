// Plegado del espacio al formar el campo (ficción del motor, como el motor mismo).
// Toda la formación va a ×1 (simulation.ts) y es un solo movimiento continuo con el tránsito: el espacio se curva a la vez
// en todas las direcciones, desde nada, y nunca se corta. No hay una imagen que reemplace a otra: desde el primer segundo
// el cielo, con los astros, se mira a través de la óptica del tránsito (foldSky.ts), que empieza sin deformar nada, idéntica
// al cielo normal. Lo que crece es un solo número, el avance p: con él crecen la fuerza de los pliegues, el horizonte de
// popa, el corrimiento de la luz y la velocidad con que la nave los atraviesa. La formación lo lleva a P_FORM y los
// primeros segundos del tránsito lo terminan al mismo ritmo, sin escalón. Al llegar se recorre al revés, sobre el cielo del
// destino. Acá sólo se decide cuánto (lensMix, lensAmp), a qué ritmo (lensRun: se acelera a mitad del viaje) y con qué
// clima (lensStorm; warpTunnel.ts, que ya no se dibuja).
// Desde afuera (vista externa) la burbuja es una lente centrada en la nave: el fondo se curva a su alrededor y se ve, dado
// vuelta, a través de ella.
// Todo se anima en tiempo real; en la formación, p sigue la energía invertida (el avance real del campo).
import * as THREE from 'three';
import { NOISE } from './planets.ts';
import { FOLD_U } from './foldSpace.ts';
import { SHIP } from '../ship/config.ts';
import { formationLeft, FOLD_VISUAL_S, EXIT_VISUAL_S } from '../ship/warp.ts';
import type { WarpPhase, WarpState } from '../ship/warp.ts';

const SCREEN = { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcColorFactor } as const;
const L = 2500;          // m: radio de la envoltura (en el cielo: lejos de todo lo que hay dentro de la burbuja)
const P_FORM = 0.75;     // avance al terminar la formación; el resto, al mismo ritmo, en los primeros 5 s del tránsito
const EXIT_S = 6.5;      // s reales del despliegue al llegar
const ABORT_S = 2.5;     // s reales en que vuelve el espacio si se aborta la formación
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
// la envoltura: sólo el destello de la llegada, breve y hacia la proa (no encandila)
const DOME_F = /* glsl */`${LOGF}
uniform float uFlash; uniform vec3 uFoldAxis;
varying vec3 vDir;
void main(){
  #include <logdepthbuf_fragment>
  float th = acos(clamp(dot(normalize(vDir), uFoldAxis), -1.0, 1.0));
  gl_FragColor = vec4(vec3(0.95, 0.96, 1.0) * uFlash * uFlash * (exp(-th * th * 3.0) * 0.75 + 0.06), 1.0);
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
  /** En la nave, orientado con ella (+X = proa): el destello y la burbuja alrededor. */
  readonly group = new THREE.Group();
  /** Movimiento reducido: pliegues suaves y lentos, sin destello. */
  calm = false;
  /** Avance del plegado que se muestra (0 = espacio normal, 1 = pleno tránsito). */
  k = 0;
  /** Avance suavizado (0…1): la fuerza de la deformación. */
  a = 0;
  /** Cuánto llega todavía la luz de afuera (el sol, el planeta): 1 = toda. Se apaga durante la formación. */
  light = 1;
  /** Resplandor del sol en la cámara (0…1): se apaga enseguida, porque no sigue al disco que se curva. */
  get glare() { return Math.max(0, 1 - this.k / 0.1); }
  /** Destello de llegada (0…1): la cabina lo puede seguir. */
  flash = 0;
  /** La óptica del pliegue (foldSky.ts): cuánto tapa al cielo normal, cuán degenerado está el espacio, fuerza de los
   *  pliegues, pliegues atravesados y tormenta. */
  lensMix = 0; lensAmp = 0; lensRun = 0; lensStorm = 0;
  /** ¿Está lista la óptica (programa y cubos)? La escribe la escena: hasta entonces el espacio no empieza a plegarse. */
  lensReady = true;
  /** Cuánto aflojó el campo antes de salir (0…1, los últimos EXIT_VISUAL_S del tránsito). */
  private slack = 0;
  /** Velocidad con que se atraviesan los pliegues, suavizada (pliegues/s). */
  private speed = 0;
  private domeU = { uFlash: { value: 0 }, uFoldAxis: FOLD_U.uFoldAxis };
  private shellU = { uA: { value: 0 }, uTime: { value: 0 } };
  private dome: THREE.Mesh; private shell: THREE.Mesh;
  private t = 0; private prev: WarpPhase = 'idle'; private tExit = -1; private kExit = 0; private exitS = EXIT_S; private rate = 0;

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
    const ph = w.phase, form = P_FORM / FOLD_VISUAL_S;
    let k = this.k, flash = 0;
    if (ph === 'forming') {
      const want = P_FORM * Math.min(1, Math.max(0, 1 - formationLeft(w) / FOLD_VISUAL_S));
      // (si la óptica se demoró en estar lista, alcanza al campo sin saltos)
      k = this.lensReady ? Math.max(k, Math.min(want, k + dt * 2.5 * form)) : k;
      this.tExit = -1;
    } else if (ph === 'transit') {
      // sigue al mismo ritmo hasta el final (al cargar una partida a mitad de un tránsito, se pliega en ≈ 2 s)
      if (this.prev !== 'transit') this.rate = k > 0.3 ? Math.max(form, (1 - k) / 5) : 0.5;
      if (this.lensReady) k = Math.min(1, k + dt * this.rate);
    } else {
      if (this.prev !== 'idle') { this.tExit = this.t; this.kExit = k; this.exitS = this.prev === 'transit' ? EXIT_S : ABORT_S; }   // llegada o aborto
      const u = this.tExit >= 0 ? (this.t - this.tExit) / this.exitS : 1;
      if (u < 1) { k = this.kExit * (1 - u * u * (3 - 2 * u)); if (this.exitS === EXIT_S && !this.calm) flash = Math.max(0, 1 - u * EXIT_S / 0.9); }
      else { k = 0; this.tExit = -1; }
    }
    this.prev = ph;
    this.k = k; this.flash = flash;
    return k;
  }

  /**
   * Actualiza los uniformes de la deformación (foldSpace.ts, foldSky.ts), el destello y la burbuja.
   * axisWorld: proa en el marco de la escena · camExt: posición de la cámara en la vista externa (la nave está en el
   * origen), o null desde adentro · env: intensidad del tramo del viaje (0 en las puntas, 1 a mitad) · storm: tormenta ·
   * left: segundos hasta la salida.
   */
  update(w: WarpState, dt: number, shipQ: THREE.Quaternion, axisWorld: THREE.Vector3, camExt: THREE.Vector3 | null, env = 1, storm = 0, left = Infinity) {
    const k = this.progress(w, dt), U = FOLD_U, calm = this.calm, transit = w.phase === 'transit';
    const sm = (x0: number, x1: number, x: number) => { const u = Math.min(1, Math.max(0, (x - x0) / (x1 - x0))); return u * u * (3 - 2 * u); };
    this.a = sm(0, 1, k); this.light = 1 - sm(0.1, P_FORM, k);
    if (k <= 1e-4 && this.flash <= 0) {
      this.group.visible = false; U.uFoldExt.value = 0; U.uFoldEta.value = 0;
      this.lensMix = this.lensAmp = this.slack = this.speed = 0; return;
    }
    // la óptica reemplaza al cielo normal cuando todavía no deforma nada (los dos se ven iguales) y recién después se curva
    // (la curvatura se nota recién a mitad de camino hacia su máximo: arranca pronto y llega frenando)
    const x = Math.max(0, (k - 0.04) / 0.96), a = Math.sin(x * Math.PI / 2) * sm(0, 0.15, x);
    this.lensMix = sm(0, 0.06, k);
    // antes de salir, la nave frena: el avance baja a un cuarto y los pliegues se calman
    if (transit) this.slack = sm(0, 1, 1 - left / EXIT_VISUAL_S);
    const sl = this.slack;
    // se acelera a mitad del viaje y con la tormenta (en el modo suave, lento y parejo); al formarse, los pliegues nacen
    // casi quietos y se ponen en marcha con el campo
    const want = a * (1 - 0.75 * sl) * (calm ? 0.05 : (0.08 + 0.2 * (transit ? env : 0)) * (1 + 0.6 * storm));
    this.speed += (want - this.speed) * Math.min(1, dt / 1.5);
    this.lensRun = (this.lensRun + dt * this.speed) % 512;
    this.lensAmp = (calm ? 0.55 : 1) * a * (1 - 0.45 * sl);
    this.lensStorm = calm ? 0 : storm;
    // vista externa: el contorno de la burbuja es el radio de Einstein de su lente. Con la cámara dentro, se ve desde adentro
    const R = WarpFold.bubbleRadius(), dist = camExt ? camExt.length() : 0, ext = dist > R * 1.15;
    U.uFoldAxis.value.copy(axisWorld);
    U.uFoldTime.value = this.t;
    if (ext) U.uFoldExtAxis.value.copy(camExt!).multiplyScalar(-1 / dist);
    U.uFoldExt.value = ext ? Math.max(1e-4, Math.tan(0.5 * Math.asin(R / dist)) * a) : 0;
    U.uFoldEta.value = (ext ? 0.3 : 0.7) * a;   // el cielo se corre un poco hacia la proa
    this.group.visible = true;
    this.group.quaternion.copy(shipQ);
    this.group.updateMatrixWorld();
    this.domeU.uFlash.value = this.flash;
    this.dome.visible = this.flash > 0.01;
    // la burbuja: sólo se ve desde afuera, mientras se forma
    this.shellU.uA.value = 0.35 * sm(0.03, 0.4, k) * (1 - sm(0.5, 1, k));
    this.shell.visible = ext && this.shellU.uA.value > 0.002;
    this.shell.scale.setScalar(R);
    this.shellU.uTime.value = this.t;
  }
}

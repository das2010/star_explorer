// El cielo visto a través del espacio plegado, durante el tránsito (ficción del motor; la óptica es la de verdad).
// Nada de lo que se ve está dibujado encima: es el cielo del sistema de partida, con sus estrellas, horneado en un cubo y
// mirado a través de una sucesión de lentes gravitatorias. Por eso las estrellas se estiran en arcos, se repiten, se dan
// vuelta y forman anillos de Einstein: salen solos de la geometría, como en la foto de un cúmulo de galaxias.
//  · Cada pliegue es una garganta: un anillo de espacio comprimido. Un rayo que pasa a la distancia angular del anillo se
//    desvía hacia su centro; adentro y lejos, nada. En w = tan(θ/2)·(cos φ, sin φ), θ desde la proa, la deflexión es
//    w → w − A·w·sech(p·ln|w/T|). Con A > 1 el rayo cruza el eje: entre los dos anillos críticos (donde A·sech = 1) el
//    cielo se ve dado vuelta y contiene, entero y en miniatura, lo que hay a proa.
//  · La nave atraviesa los pliegues: cada T crece de 0 (proa) a ∞ (popa) a ritmo parejo en ln T. Nace como un punto en la
//    proa, se abre, pasa por los costados y se cierra atrás. Los pliegues de más adentro se ven a través de los de afuera.
//  · Ninguno es perfecto: descentrados, ovalados y torcidos (cuadrupolo), así los anillos se rompen en arcos.
import * as THREE from 'three';
import { FOLD_GLSL, FOLD_U } from './foldSpace.ts';
import type { WarpFold } from './warpFold.ts';

export const FOLDS = 7;          // pliegues a la vez
const AFT = 0.27;                // tan(radio/2) del horizonte de popa (≈ 30°)
const STEP = 1.15;               // separación entre pliegues, en ln T

const VERT = /* glsl */`
varying vec3 vDir;
void main(){
  vDir = position;
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  #ifdef USE_REVERSED_DEPTH_BUFFER
  gl_Position = vec4(p.xy, 0.0, p.w);
  #else
  gl_Position = p.xyww;
  #endif
}`;
const FRAG = /* glsl */`
uniform samplerCube uCube; uniform vec3 uColor; uniform float uToe, uMix, uAmp, uRun, uStorm, uGain, uAft, uVeil;
varying vec3 vDir;
${FOLD_GLSL}
UNTOE_GLSL
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec4 h41(float p){ vec4 q = fract(vec4(p) * vec4(0.1031, 0.1030, 0.0973, 0.1099)); q += dot(q, q.wzxy + 33.33); return fract((q.xxyz + q.yzzw) * q.zywx); }
void main(){
  vec3 v = foldExtInv(normalize(vDir)), a = uFoldAxis, e;
  float t = foldT(v, a, e);
  vec3 px = foldPerp(a), py = cross(a, px);
  vec2 w = vec2(dot(e, px), dot(e, py)) * t;
  // corrimiento de la luz (ln g): al azul hacia la proa, donde el espacio se contrae; al rojo hacia la popa
  float c0 = (1.0 - t * t) / (1.0 + t * t), sh = 0.55 * uAmp * c0 * (c0 > 0.0 ? c0 : 1.0);
  // el horizonte de popa: ninguna luz de atrás alcanza la burbuja. Los rayos que lo rozan dan vueltas a su alrededor
  // (deflexión logarítmica, como en la esfera de fotones de un agujero negro) y traen el cielo entero en anillos finos
  float vis = 1.0;
  if (uAft > 0.0 && t > 0.3) {
    float q = 1.0 / (t * uAft);
    vis = smoothstep(1.0, 1.012, q); q = max(q, 1.0005);
    float th = 2.0 * atan(t) + 1.15 * log(q / (q - 1.0)) * smoothstep(9.0, 1.5, q);
    th = mod(th, 6.2831853); float sg = th > 3.14159265 ? -1.0 : 1.0; th = sg > 0.0 ? th : 6.2831853 - th;
    w *= sg * tan(clamp(0.5 * th, 0.0005, 1.5703)) / t;
    sh -= 0.9 * exp(-(q - 1.0) * 2.5);
  }
  // cada garganta resiste y cede: la nave se demora al acercarse a la que tiene enfrente y la cruza de golpe
  float rn = uRun - 0.105 * sin(6.2831853 * uRun), ir = floor(rn), fr = rn - ir;
  for (int k = ${FOLDS - 1}; k >= 0; k--) {
    float s = (float(k) + fr) / ${FOLDS.toFixed(1)};                 // 0 proa … 1 popa
    float T = exp((s - 0.56) * ${(FOLDS * STEP).toFixed(3)});
    vec4 h = h41(mod(float(k) - ir, 512.0) + 1.0), h2 = h * 6.2832;
    float A = uAmp * smoothstep(0.0, 0.16, s) * smoothstep(1.0, 0.84, s) * (0.35 + 1.05 * h.x) * (1.0 + 0.25 * uStorm);
    h2.w += uFoldTime * (0.25 + 0.3 * h.y) * (h.x < 0.5 ? -1.0 : 1.0);   // el óvalo gira y late: una onda gravitatoria
    vec2 u = w / T - vec2(cos(h2.y), sin(h2.y)) * 0.13 * h.z;
    float r2 = max(dot(u, u), 1e-12);
    vec2 c2 = vec2(u.x * u.x - u.y * u.y, 2.0 * u.x * u.y) / r2, q2 = vec2(cos(h2.w), sin(h2.w));
    float l = 0.5 * log(r2) + (0.11 + 0.04 * sin(uFoldTime * 1.3 + h2.x)) * dot(c2, q2);     // anillo ovalado
    float b = A / cosh(${(3.2).toFixed(2)} * l);
    float tw = b * (h.y - 0.5) * 0.5, ct = cos(tw), st = sin(tw);   // arrastre del espacio
    sh -= 1.5 * smoothstep(0.75, 1.35, b);          // del otro lado de la garganta: pozo más hondo, luz al rojo
    sh += 0.35 * b * (1.0 - smoothstep(0.75, 1.1, b));   // y al azul al caer hacia ella
    vec2 d = u * b;
    u -= vec2(d.x * ct - d.y * st, d.x * st + d.y * ct);
    w = (u + vec2(cos(h2.y), sin(h2.y)) * 0.13 * h.z) * T;
  }
  float tt = max(length(w), 1e-6);
  e = (px * w.x + py * w.y) / tt;
  tt *= exp(uFoldEta);
  vec3 dir = foldD(tt, a, e);
  float D = foldBoost((1.0 - tt * tt) / (1.0 + tt * tt));
  vec3 c = textureCube(uCube, dir).rgb;
  // el cielo muy comprimido promedia miles de estrellas en un velo parejo: se hunde (antes de aclarar nada), y quedan
  // los arcos sobre negro
  float l = dot(c, vec3(0.3, 0.55, 0.15)); c *= l * l / (l * l + uVeil);
  c *= uGain * D * vis * exp(vec3(0.8, 1.0, 1.24) * sh);
  c = c / (1.0 + 0.35 * max(c.r, max(c.g, c.b)));   // hombro: lo muy junto no se quema a blanco
  c = untoe(c * uColor, uToe);
  gl_FragColor = vec4(c, uMix);
  #include <colorspace_fragment>
  gl_FragColor.rgb += (hash12(gl_FragCoord.xy) + hash12(gl_FragCoord.xy + 17.3) - 1.0) / 255.0;
}`;

type Prog = { isReady(): boolean };

export class FoldSky {
  readonly mesh: THREE.Mesh;
  /** Color y pie de curva del cielo normal (SkyBackground): los mismos. */
  private mat: THREE.ShaderMaterial;
  private rt: THREE.WebGLCubeRenderTarget | null = null;
  private cam: THREE.CubeCamera | null = null;
  private face = 0;
  private asked = false;

  constructor(untoe: string) {
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uCube: { value: null }, uColor: { value: new THREE.Color(1, 1, 1) }, uToe: { value: 0 }, uMix: { value: 0 }, uAmp: { value: 0 }, uRun: { value: 0 }, uStorm: { value: 0 }, uAft: { value: 0 }, uVeil: { value: 0.0001 }, uGain: { value: 2.1 }, ...FOLD_U },
      vertexShader: VERT, fragmentShader: FRAG.replace('UNTOE_GLSL', untoe), side: THREE.BackSide, // (se dibuja después de lo opaco, en el plano lejano y con prueba de profundidad: la nave lo tapa)
      transparent: true, depthWrite: false, depthTest: true, toneMapped: false,
    });
    this.mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), this.mat);
    this.mesh.renderOrder = -9; this.mesh.frustumCulled = false; this.mesh.visible = false;
  }
  get uniforms() { return this.mat.uniforms; }
  get ready() { return this.face >= 6 && !!(this.mat.userData.progs as Prog[] | undefined)?.every(p => p.isReady()); }

  /**
   * Prepara el cubo (una cara por cuadro) desde que empieza la formación; lo suelta al terminar. Devuelve cuánto tapa al
   * cielo normal (0…1).
   */
  update(r: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, sky: THREE.Mesh, stars: THREE.Object3D | null, fold: WarpFold, active: boolean, hi: boolean, color: THREE.Color, toe: number): number {
    if (!active) {
      if (this.rt) { this.rt.dispose(); this.rt = null; this.mat.uniforms.uCube.value = null; this.face = 0; }
      this.mesh.visible = false; return 0;
    }
    if (!this.asked) {
      // el programa, de fondo: al entrar al tránsito ya está
      this.asked = true;
      const sel = new THREE.Scene();
      const m = new THREE.Mesh(this.mesh.geometry, this.mat); sel.add(m);
      r.compile(sel, camera, scene);
      this.mat.userData.progs = [(r.properties.get(this.mat) as { currentProgram?: Prog }).currentProgram].filter(Boolean);
    }
    if (this.face < 6 && stars && sky.visible) this.bakeFace(r, sky, stars, hi);
    const u = this.mat.uniforms, mix = this.ready ? fold.lensMix : 0;
    u.uMix.value = mix; u.uAmp.value = fold.lensAmp * (FOLD_U.uFoldExt.value > 0 ? 0.62 : 1); u.uRun.value = fold.lensRun; u.uStorm.value = fold.lensStorm; u.uAft.value = FOLD_U.uFoldExt.value > 0 ? 0 : AFT * Math.min(1, fold.lensAmp);
    (u.uColor.value as THREE.Color).copy(color); u.uToe.value = toe;
    this.mesh.visible = mix > 0;
    return mix;
  }

  /** Cielo y estrellas, sin deformar, en una cara del cubo. */
  private bakeFace(r: THREE.WebGLRenderer, sky: THREE.Mesh, stars: THREE.Object3D, hi: boolean) {
    if (!this.rt) {
      this.rt = new THREE.WebGLCubeRenderTarget(hi ? 2048 : 1024, { type: THREE.UnsignedByteType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
      this.rt.texture.colorSpace = THREE.SRGBColorSpace; this.rt.texture.anisotropy = 8;
      this.cam = new THREE.CubeCamera(1, 1e9, this.rt);
      this.mat.uniforms.uCube.value = this.rt.texture;
    }
    const cam = this.cam!, rt = this.rt;
    if (cam.coordinateSystem !== r.coordinateSystem) { cam.coordinateSystem = r.coordinateSystem; cam.updateCoordinateSystem(); }
    cam.updateMatrixWorld(true);
    const su = (sky.material as THREE.ShaderMaterial).uniforms, pu = ((stars as THREE.Points).material as THREE.ShaderMaterial).uniforms;
    const col = (su.uColor.value as THREE.Color).clone(), toeS = su.uToe.value, toeP = pu.uToe.value, br = pu.uBright.value, mic = su.uMicro.value, sc = pu.uScale.value;
    const F = [FOLD_U.uFoldOn.value, FOLD_U.uFoldDim.value, FOLD_U.uFoldExt.value, FOLD_U.uFoldEta.value];
    const prev = r.getRenderTarget(), pf = r.getActiveCubeFace(), pm = r.getActiveMipmapLevel(), tm = r.toneMapping, ac = r.autoClear;
    const parS = sky.parent, parP = stars.parent, img = stars.children[0], imgV = img?.visible, vS = stars.visible;
    const sc2 = new THREE.Scene();
    try {
      su.uColor.value.setRGB(1, 1, 1); su.uToe.value = 0; pu.uToe.value = 0; su.uMicro.value = 0;   // sin el polvo de estrellas de un píxel: estirado, sólo era un velo gris
      pu.uBright.value = 0.6; pu.uScale.value = 1;
      FOLD_U.uFoldOn.value = FOLD_U.uFoldDim.value = FOLD_U.uFoldExt.value = FOLD_U.uFoldEta.value = 0;
      stars.visible = true; if (img) img.visible = false;
      sc2.add(sky, stars);
      r.toneMapping = THREE.NoToneMapping; r.autoClear = true;
      rt.texture.generateMipmaps = this.face === 5;
      r.setRenderTarget(rt, this.face, 0);
      r.render(sc2, cam.children[this.face] as THREE.Camera);
    } finally {
      parS?.add(sky); parP?.add(stars);
      su.uColor.value.copy(col); su.uMicro.value = mic; su.uToe.value = toeS; pu.uToe.value = toeP; pu.uBright.value = br; pu.uScale.value = sc;
      [FOLD_U.uFoldOn.value, FOLD_U.uFoldDim.value, FOLD_U.uFoldExt.value, FOLD_U.uFoldEta.value] = F;
      stars.visible = vS; if (img) img.visible = imgV;
      r.toneMapping = tm; r.autoClear = ac; r.setRenderTarget(prev, pf, pm);
      rt.texture.generateMipmaps = true;
    }
    this.face++;
  }
}

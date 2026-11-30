// Efectos exteriores vistos desde la cabina: bocanadas del RCS en las toberas de la nariz (según el empuje real
// de los propulsores). El túnel de pliegue está en warpTunnel.ts.
import * as THREE from 'three';
import type { Simulation } from '../sim/simulation.ts';

const N = 420;

/** Toberas visibles desde el asiento (marco de la nave, origen en su centro): posición y dirección del escape. */
const NOZZLES = [
  { id: 'L', p: new THREE.Vector3(13.75, 1.83, 0.63), d: new THREE.Vector3(0.05, 1, -0.15) },    // escape a babor (cuádruple bajo la ventana lateral)
  { id: 'R', p: new THREE.Vector3(13.75, -1.83, 0.63), d: new THREE.Vector3(0.05, -1, -0.15) },  // escape a estribor
  { id: 'T', p: new THREE.Vector3(12.9, 0, 2.55), d: new THREE.Vector3(0.1, 0, 1) },            // escape hacia arriba (sobre la cabina)
  { id: 'FL', p: new THREE.Vector3(14.0, 1.62, 0.66), d: new THREE.Vector3(1, 0.12, 0) },         // escape hacia adelante
  { id: 'FR', p: new THREE.Vector3(14.0, -1.62, 0.66), d: new THREE.Vector3(1, -0.12, 0) },
];

export class ShipEffects {
  puffMat!: THREE.ShaderMaterial;
  /** Tamaño de las partículas en píxeles del búfer: sigue a la resolución de render (incluida la dinámica). */
  setPixelRatio(pr: number) { this.puffMat.uniforms.uScale.value = pr * 380; }
  group = new THREE.Group();
  private pos = new Float32Array(N * 3); private alpha = new Float32Array(N); private size = new Float32Array(N);
  private vel: THREE.Vector3[] = []; private life = new Float32Array(N); private maxLife = new Float32Array(N);
  private next = 0; private jit = new Float32Array(N); private acc: Record<string, number> = {};
  private puffs: THREE.Points;
  /** Densidad de partículas elegida en los ajustes (0 apagadas … 1 completas). */
  density = 1;

  constructor() {
    for (let i = 0; i < N; i++) this.vel.push(new THREE.Vector3());
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1));
    g.setAttribute('psize', new THREE.BufferAttribute(this.size, 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uScale: { value: Math.min(2, window.devicePixelRatio || 1) * 380 } },
      vertexShader: `uniform float uScale; attribute float alpha; attribute float psize; varying float vA; void main(){ vA = alpha; vec4 mv = modelViewMatrix*vec4(position,1.0); gl_Position = projectionMatrix*mv; gl_PointSize = psize * uScale / max(0.5, -mv.z); }`,
      fragmentShader: `varying float vA; void main(){ vec2 p = gl_PointCoord-0.5; float r = length(p)*2.0; float a = exp(-r*r*3.0) * vA; gl_FragColor = vec4(vec3(0.85,0.92,1.0)*a, a); }`,
    });
    this.puffs = new THREE.Points(g, mat);
    this.puffMat = mat;
    this.puffs.frustumCulled = false;
    this.group.add(this.puffs);
  }

  update(sim: Simulation, dt: number, shipQ: THREE.Quaternion) {
    const act = sim.lastAct;
    const transit = sim.warp.phase === 'transit';
    // ── RCS: qué toberas de la nariz disparan según la fuerza y el par reales del RCS (marco de la nave) ──
    if (act && act.mdotRcs > 1e-6 && !sim.ship.docked && !transit) {
      const f = act.forceBody, t = act.torqueRcs;
      const fire: Record<string, number> = {
        L: Math.max(0, -f.y / 900, -t.z / 1500), R: Math.max(0, f.y / 900, t.z / 1500),
        T: Math.max(0, -f.z / 900, t.y / 1500), FL: Math.max(0, -f.x / 1400), FR: Math.max(0, -f.x / 1400),
      };
      for (const nz of NOZZLES) {
        const k = Math.min(1, fire[nz.id]);
        if (k <= 0.02) continue;
        this.acc[nz.id] = (this.acc[nz.id] ?? 0) + dt * 260 * k * this.density;
        while (this.acc[nz.id] >= 1) { this.acc[nz.id] -= 1; this.spawn(nz.p, nz.d, shipQ); }
      }
    }
    // ── partículas ──
    for (let i = 0; i < N; i++) {
      if (this.life[i] <= 0) { this.alpha[i] = 0; continue; }
      this.life[i] -= dt;
      const v = this.vel[i];
      this.pos[i * 3] += v.x * dt; this.pos[i * 3 + 1] += v.y * dt; this.pos[i * 3 + 2] += v.z * dt;
      const u = 1 - this.life[i] / this.maxLife[i];
      this.alpha[i] = Math.max(0, 0.62 * (1 - u) * (1 - u) * this.jit[i]);
      this.size[i] = (0.04 + 0.5 * u) * (0.7 + 0.6 * this.jit[i]);
    }
    const ga = this.puffs.geometry.attributes;
    (ga.position as THREE.BufferAttribute).needsUpdate = true; (ga.alpha as THREE.BufferAttribute).needsUpdate = true; (ga.psize as THREE.BufferAttribute).needsUpdate = true;
  }

  private spawn(local: THREE.Vector3, dir: THREE.Vector3, q: THREE.Quaternion) {
    const i = this.next; this.next = (this.next + 1) % N;
    const p = local.clone().applyQuaternion(q);
    this.pos[i * 3] = p.x; this.pos[i * 3 + 1] = p.y; this.pos[i * 3 + 2] = p.z;
    const d = dir.clone().normalize().multiplyScalar(5 + Math.random() * 4).add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(3.5));
    this.vel[i].copy(d.applyQuaternion(q));
    this.maxLife[i] = this.life[i] = 0.22 + Math.random() * 0.22;
    this.jit[i] = 0.6 + Math.random() * 0.4;
  }
}

// ── Posproceso ───────────────────────────────────────────────────────────────────
// La escena se sigue dibujando en el lienzo tal como antes (MSAA del navegador, mapeo tonal por material, pantallas sin
// mapear): la imagen ya está en espacio de pantalla. Después se copia (con MSAA el navegador la resuelve al leerla) y
// se recompone sobre el lienzo con: resplandor (bloom) por octavas sobre las fuentes que saturan, destello del sol
// (aureola, velo y estrella de difracción, tapado por lo que se interponga), suavizado FXAA si no hay MSAA, gradación
// de color sutil, viñeteo óptico y tramado contra el bandeado. Con resolución dinámica también hace el estirado.

/** Nivel de calidad del posproceso (lo fija el nivel gráfico elegido en los ajustes). */
export interface PostQuality {
  /** Octavas del resplandor (0 = sin resplandor). */
  bloomLevels: number;
  /** Destello del sol con estrella de difracción. */
  glare: boolean;
  /** Rayos finos (corona ciliar) y dispersión cromática de las puntas: sólo en Alta y Ultra. */
  glareFine: boolean;
  /** FXAA en la composición (cuando no hay MSAA). */
  fxaa: boolean;
}

const QUAD_V = /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// sRGB <-> lineal (exactas: la imagen del lienzo está codificada en sRGB)
const SRGB = /* glsl */`
vec3 toLin(vec3 c){ c = max(c, 0.0); return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 toSrgb(vec3 c){ c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
float luma(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }`;

/** Primera reducción: de la imagen (sRGB) a lineal, umbral suave y promedio de Karis (sin «luciérnagas» de un píxel). */
const DOWN0_F = /* glsl */`
uniform sampler2D tSrc; uniform vec2 uTexel; uniform vec2 uThresh; varying vec2 vUv;
${SRGB}
vec3 S(vec2 o){ return toLin(texture2D(tSrc, vUv + o * uTexel).rgb); }
vec3 karis(vec3 a, vec3 b, vec3 c, vec3 d){
  float wa = 1.0 / (1.0 + luma(a)), wb = 1.0 / (1.0 + luma(b)), wc = 1.0 / (1.0 + luma(c)), wd = 1.0 / (1.0 + luma(d));
  return (a * wa + b * wb + c * wc + d * wd) / (wa + wb + wc + wd);
}
void main(){
  vec3 a = S(vec2(-2.0, 2.0)), b = S(vec2(0.0, 2.0)), c = S(vec2(2.0, 2.0));
  vec3 d = S(vec2(-2.0, 0.0)), e = S(vec2(0.0)), f = S(vec2(2.0, 0.0));
  vec3 g = S(vec2(-2.0, -2.0)), h = S(vec2(0.0, -2.0)), i = S(vec2(2.0, -2.0));
  vec3 j = S(vec2(-1.0, 1.0)), k = S(vec2(1.0, 1.0)), l = S(vec2(-1.0, -1.0)), m = S(vec2(1.0, -1.0));
  vec3 col = karis(j, k, l, m) * 0.5 + (karis(a, b, d, e) + karis(b, c, e, f) + karis(d, e, g, h) + karis(e, f, h, i)) * 0.125;
  // umbral con rodilla: sólo lo que se acerca a la saturación (fuentes de luz, el sol, brillos especulares fuertes)
  float br = max(col.r, max(col.g, col.b));
  float soft = clamp(br - uThresh.x + uThresh.y, 0.0, 2.0 * uThresh.y); soft = soft * soft / (4.0 * uThresh.y + 1e-5);
  col *= max(soft, br - uThresh.x) / max(br, 1e-5);
  gl_FragColor = vec4(col, 1.0);
}`;

/** Reducción de 13 muestras (Jimenez 2014): estable, sin parpadeo al moverse. */
const DOWN_F = /* glsl */`
uniform sampler2D tSrc; uniform vec2 uTexel; varying vec2 vUv;
vec3 S(vec2 o){ return texture2D(tSrc, vUv + o * uTexel).rgb; }
void main(){
  vec3 a = S(vec2(-2.0, 2.0)), b = S(vec2(0.0, 2.0)), c = S(vec2(2.0, 2.0));
  vec3 d = S(vec2(-2.0, 0.0)), e = S(vec2(0.0)), f = S(vec2(2.0, 0.0));
  vec3 g = S(vec2(-2.0, -2.0)), h = S(vec2(0.0, -2.0)), i = S(vec2(2.0, -2.0));
  vec3 j = S(vec2(-1.0, 1.0)), k = S(vec2(1.0, 1.0)), l = S(vec2(-1.0, -1.0)), m = S(vec2(1.0, -1.0));
  vec3 col = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  gl_FragColor = vec4(col, 1.0);
}`;

/** Ampliación con filtro de carpa 3x3, sumada a la octava de arriba (mezcla aditiva por peso). */
const UP_F = /* glsl */`
uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uWeight; varying vec2 vUv;
vec3 S(vec2 o){ return texture2D(tSrc, vUv + o * uTexel).rgb; }
void main(){
  vec3 col = S(vec2(0.0)) * 4.0
    + (S(vec2(-1.0, 0.0)) + S(vec2(1.0, 0.0)) + S(vec2(0.0, -1.0)) + S(vec2(0.0, 1.0))) * 2.0
    + S(vec2(-1.0, -1.0)) + S(vec2(1.0, -1.0)) + S(vec2(-1.0, 1.0)) + S(vec2(1.0, 1.0));
  gl_FragColor = vec4(col * (uWeight / 16.0), 1.0);
}`;

/** Visibilidad del sol (1x1): fracción del disco (o de su núcleo de resplandor) que se ve brillante en la imagen. */
const VIS_F = /* glsl */`
uniform sampler2D tSrc; uniform vec4 uSun; uniform float uAspect; varying vec2 vUv;
void main(){
  float v = 0.0;
  for (int i = 0; i < 24; i++) {
    float fi = float(i);
    float r = sqrt((fi + 0.5) / 24.0) * uSun.z;
    float a = fi * 2.39996;
    vec2 p = uSun.xy + vec2(cos(a) * r / uAspect, sin(a) * r);
    vec3 c = texture2D(tSrc, clamp(p, vec2(0.001), vec2(0.999))).rgb;
    v += smoothstep(0.42, 0.8, max(c.r, max(c.g, c.b)));
  }
  gl_FragColor = vec4(vec3(v / 24.0), 1.0);
}`;

/** Composición final sobre el lienzo. */
const COMP_F = /* glsl */`
uniform sampler2D tSrc; uniform sampler2D tBloom; uniform sampler2D tVis;
uniform vec2 uTexel; uniform float uAspect; uniform float uBloomK; uniform float uTime;
uniform vec4 uSun; uniform vec3 uSunCol; uniform float uSunDisc; uniform float uSpikeAng;
uniform float uVig; uniform float uSat;
varying vec2 vUv;
${SRGB}
vec3 T(vec2 o){ return texture2D(tSrc, vUv + o * uTexel).rgb; }
#ifdef FXAA
vec3 fxaa(){
  vec3 nw = T(vec2(-1.0, -1.0)), ne = T(vec2(1.0, -1.0)), sw = T(vec2(-1.0, 1.0)), se = T(vec2(1.0, 1.0)), m = T(vec2(0.0));
  const vec3 L = vec3(0.299, 0.587, 0.114);
  float lnw = dot(nw, L), lne = dot(ne, L), lsw = dot(sw, L), lse = dot(se, L), lm = dot(m, L);
  float lmin = min(lm, min(min(lnw, lne), min(lsw, lse))), lmax = max(lm, max(max(lnw, lne), max(lsw, lse)));
  if (lmax - lmin < max(0.0312, lmax * 0.125)) return m;
  vec2 dir = vec2(-((lnw + lne) - (lsw + lse)), (lnw + lsw) - (lne + lse));
  float red = max((lnw + lne + lsw + lse) * 0.03125, 1.0 / 128.0);
  dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + red), -8.0, 8.0);
  vec3 a = 0.5 * (T(dir * (1.0 / 3.0 - 0.5)) + T(dir * (2.0 / 3.0 - 0.5)));
  vec3 b = a * 0.5 + 0.25 * (T(dir * -0.5) + T(dir * 0.5));
  float lb = dot(b, L);
  return (lb < lmin || lb > lmax) ? a : b;
}
#endif
#ifdef GLARE
/** Destello del sol (unidades: alto de la pantalla). Aureola, velo amplio y estrella de difracción de 6 puntas
 *  (diafragma hexagonal), con los rayos finos de la corona ciliar en las calidades altas. */
vec3 glare(){
  float k = uSun.w * texture2D(tVis, vec2(0.5)).r;
  if (k < 1e-3) return vec3(0.0);
  vec2 d = (vUv - uSun.xy) * vec2(uAspect, 1.0);
  float r = length(d), rr = max(r - uSunDisc, 0.0);
  float g = 0.55 * exp(-rr / 0.012) + 0.05 / (1.0 + rr * rr / (0.07 * 0.07)) + 0.012 / (1.0 + rr * rr / 0.09);
  vec3 col = vec3(g);
  vec3 sp = vec3(0.0);
  for (int i = 0; i < 3; i++) {
    float a = uSpikeAng + float(i) * 1.0472;
    vec2 dir = vec2(cos(a), sin(a));
    float al = abs(dot(d, dir)), pe = abs(d.x * dir.y - d.y * dir.x);
    float w = 0.0009 + al * 0.003;
    float prof = exp(-pe / w);
    // caída ≈ r^-1,5 desde el limbo (la intensidad de las puntas de difracción baja rápido; lejos, un hilo tenue)
    float x = max(al - uSunDisc, 0.0);
    #ifdef GLARE_FINE
    sp += prof * pow(vec3(1.0) + x / (vec3(0.026, 0.022, 0.018) + uSunDisc), vec3(-1.5));
    #else
    sp += prof * pow(1.0 + x / (0.022 + uSunDisc), -1.5);
    #endif
  }
  col += sp * 0.5;
  #ifdef GLARE_FINE
  float th = atan(d.y, d.x);
  float rays = pow(abs(sin(th * 37.0 + 2.3 * sin(th * 7.0))), 90.0) + 0.6 * pow(abs(sin(th * 61.0 + 1.7 * sin(th * 11.0 + 1.0))), 120.0);
  col += rays * 0.12 * exp(-rr / 0.05);
  #endif
  return col * uSunCol * k;
}
#endif
void main(){
  #ifdef FXAA
  vec3 base = fxaa();
  #else
  vec3 base = T(vec2(0.0));
  #endif
  vec3 c = toLin(base);
  vec3 add = vec3(0.0);
  #ifdef BLOOM
  add += texture2D(tBloom, vUv).rgb * uBloomK;
  #endif
  #ifdef GLARE
  add += glare();
  #endif
  // la luz agregada llena el margen que queda hasta el blanco (sin recorte duro, sin tocar la imagen de base)
  vec3 head = max(1.0 - c, 0.0);
  c += head * (1.0 - exp(-add / max(head, 1e-3)));
  // gradación sutil: sombras apenas frías, altas luces apenas cálidas, un toque de saturación
  float y = luma(c);
  c = max(mix(vec3(y), c, uSat), 0.0);
  c *= mix(vec3(0.975, 0.99, 1.035), vec3(1.0), smoothstep(0.0, 0.18, y));
  c *= mix(vec3(1.0), vec3(1.025, 1.0, 0.972), smoothstep(0.35, 1.0, y));
  // viñeteo óptico suave
  vec2 q = (vUv - 0.5) * vec2(min(uAspect, 2.2) / 1.7778, 1.0);
  c *= 1.0 - uVig * pow(clamp(length(q) * 1.3, 0.0, 1.0), 2.4);
  vec3 o = toSrgb(c);
  // tramado triangular (+-1 nivel de 8 bits): sin bandas en los degradados oscuros del cielo y las atmósferas
  vec2 fc = gl_FragCoord.xy + fract(uTime) * vec2(37.0, 17.0);
  float n1 = fract(sin(dot(fc, vec2(12.9898, 78.233))) * 43758.5453), n2 = fract(sin(dot(fc, vec2(39.3468, 11.135))) * 24634.6345);
  o += (n1 + n2 - 1.0) / 255.0;
  gl_FragColor = vec4(o, 1.0);
}`;

export class PostFX {
  /** Destello del sol: posición (uv de la imagen), radio del disco (alto de pantalla), intensidad y color. */
  sun = { on: false, x: 0.5, y: 0.5, disc: 0, k: 0, col: new THREE.Color(1, 1, 1) };
  quality: PostQuality = { bloomLevels: 6, glare: true, glareFine: true, fxaa: false };
  /** Intensidad del resplandor (multiplica al promedio de las octavas). */
  bloomK = 0.9;
  private src: THREE.FramebufferTexture | null = null;
  private mips: THREE.WebGLRenderTarget[] = [];
  private vis = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  private quadScene = new THREE.Scene();
  private quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private quad: THREE.Mesh;
  private down0: THREE.ShaderMaterial; private down: THREE.ShaderMaterial; private up: THREE.ShaderMaterial;
  private visMat: THREE.ShaderMaterial; private comp: THREE.ShaderMaterial;
  private compKey = '';
  private t = 0;
  private tmp = new THREE.Vector2();

  constructor() {
    const mk = (frag: string, uniforms: Record<string, THREE.IUniform>, blend = false) => new THREE.ShaderMaterial({
      uniforms, vertexShader: QUAD_V, fragmentShader: frag, depthTest: false, depthWrite: false, toneMapped: false,
      ...(blend ? { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, transparent: true } : { blending: THREE.NoBlending }),
    });
    this.down0 = mk(DOWN0_F, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uThresh: { value: new THREE.Vector2(0.62, 0.22) } });
    this.down = mk(DOWN_F, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } });
    this.up = mk(UP_F, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uWeight: { value: 1 } }, true);
    this.visMat = mk(VIS_F, { tSrc: { value: null }, uSun: { value: new THREE.Vector4() }, uAspect: { value: 1 } });
    this.comp = mk(COMP_F, {
      tSrc: { value: null }, tBloom: { value: null }, tVis: { value: this.vis.texture }, uTexel: { value: new THREE.Vector2() },
      uAspect: { value: 1 }, uBloomK: { value: 1 }, uTime: { value: 0 }, uSun: { value: new THREE.Vector4() }, uSunCol: { value: new THREE.Color() },
      uSunDisc: { value: 0 }, uSpikeAng: { value: 0.27 }, uVig: { value: 0.2 }, uSat: { value: 1.05 },
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.comp);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
  }

  private pass(r: THREE.WebGLRenderer, mat: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null) {
    this.quad.material = mat;
    r.setRenderTarget(target);
    r.render(this.quadScene, this.quadCam);
  }

  /** Octavas del resplandor: la primera a media resolución del búfer completo (independiente de la escala dinámica,
   *  así no se reasignan al cambiar la resolución). */
  private ensureMips(bw: number, bh: number, n: number) {
    const w0 = Math.max(1, bw >> 1), h0 = Math.max(1, bh >> 1);
    if (this.mips.length === n && this.mips[0]?.width === w0 && this.mips[0]?.height === h0) return;
    for (const m of this.mips) m.dispose();
    this.mips = [];
    for (let i = 0; i < n; i++) {
      const w = Math.max(1, w0 >> i), h = Math.max(1, h0 >> i);
      const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
      rt.texture.generateMipmaps = false;
      this.mips.push(rt);
    }
  }

  /**
   * Recompone la imagen recién dibujada en el lienzo. vp: escala de la imagen dentro del búfer (resolución dinámica por
   * viewport); vw, vh: tamaño lógico del lienzo; dt: tiempo real del cuadro.
   */
  render(r: THREE.WebGLRenderer, vp: number, vw: number, vh: number, dt: number) {
    const buf = r.getDrawingBufferSize(this.tmp);
    const bw = buf.x, bh = buf.y;
    const w = Math.max(1, Math.round(bw * vp)), h = Math.max(1, Math.round(bh * vp));
    if (!this.src || this.src.image.width !== w || this.src.image.height !== h) {
      this.src?.dispose();
      this.src = new THREE.FramebufferTexture(w, h);
      this.src.minFilter = THREE.LinearFilter; this.src.magFilter = THREE.LinearFilter;
    }
    r.copyFramebufferToTexture(this.src, null);
    const auto = r.autoClear; r.autoClear = false;
    const q = this.quality, aspect = w / h;
    this.t = (this.t + dt) % 1000;
    // ── resplandor ──
    const n = Math.max(0, Math.min(8, q.bloomLevels));
    if (n > 0) {
      this.ensureMips(bw, bh, n);
      const d0 = this.down0.uniforms;
      d0.tSrc.value = this.src; (d0.uTexel.value as THREE.Vector2).set(1 / w, 1 / h);
      this.pass(r, this.down0, this.mips[0]);
      for (let i = 1; i < n; i++) {
        const u = this.down.uniforms, s = this.mips[i - 1];
        u.tSrc.value = s.texture; (u.uTexel.value as THREE.Vector2).set(1 / s.width, 1 / s.height);
        this.pass(r, this.down, this.mips[i]);
      }
      for (let i = n - 2; i >= 0; i--) {
        const u = this.up.uniforms, s = this.mips[i + 1];
        u.tSrc.value = s.texture; (u.uTexel.value as THREE.Vector2).set(1 / s.width, 1 / s.height);
        u.uWeight.value = 1;
        this.pass(r, this.up, this.mips[i]);
      }
    }
    // ── visibilidad del sol ──
    const sun = this.sun, glare = q.glare && sun.on && sun.k > 1e-3;
    if (glare) {
      const u = this.visMat.uniforms;
      u.tSrc.value = this.src; u.uAspect.value = aspect;
      (u.uSun.value as THREE.Vector4).set(sun.x, sun.y, Math.max(sun.disc * 0.8, 3 / h), 0);
      this.pass(r, this.visMat, this.vis);
    }
    // ── composición ──
    const key = `${n > 0}|${glare}|${glare && q.glareFine}|${q.fxaa}`;
    if (key !== this.compKey) {
      this.compKey = key;
      const def: Record<string, string> = {};
      if (n > 0) def.BLOOM = '';
      if (glare) def.GLARE = '';
      if (glare && q.glareFine) def.GLARE_FINE = '';
      if (q.fxaa) def.FXAA = '';
      this.comp.defines = def; this.comp.needsUpdate = true;
    }
    const u = this.comp.uniforms;
    u.tSrc.value = this.src; u.tBloom.value = n > 0 ? this.mips[0].texture : null;
    (u.uTexel.value as THREE.Vector2).set(1 / w, 1 / h);
    u.uAspect.value = aspect; u.uTime.value = this.t;
    u.uBloomK.value = this.bloomK / Math.max(1, n);
    (u.uSun.value as THREE.Vector4).set(sun.x, sun.y, 0, glare ? sun.k : 0);
    (u.uSunCol.value as THREE.Color).copy(sun.col);
    u.uSunDisc.value = sun.disc;
    this.quad.material = this.comp;
    r.setRenderTarget(null);
    r.setViewport(0, 0, vw, vh);
    r.render(this.quadScene, this.quadCam);
    r.autoClear = auto;
  }
}

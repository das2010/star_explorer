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
  /** Pasos de la búsqueda de extremos del FXAA (por sentido): Baja 5, Media 8, Alta y Ultra 10. */
  aaSteps?: number;
  /** Enfoque adaptativo al contraste (0 = no): recupera la nitidez que se pierde al dibujar con menos resolución que
   *  la pantalla (Media, Baja, resolución dinámica), sin halos (limitado al rango de los vecinos). */
  sharpen?: number;
  /** Oclusión ambiental en pantalla: muestras por píxel (0 = apagada). Media 8, Alta 12, Ultra 16. */
  aoSamples?: number;
  /** Aberración cromática lateral del objetivo (Alta y Ultra; 2 lecturas más por píxel). */
  ca?: boolean;
  /** Rayos del sol a través del parabrisas de la cabina: muestras del difuminado radial (0 = apagados). Alta 20, Ultra 28. */
  shafts?: number;
}

// ── Oclusión ambiental (SSAO) ────────────────────────────────────────────────────
// Una pasada aparte (a media resolución) dibuja sólo la nave, la estación o la cabina con un material que guarda la
// normal y la distancia en el espacio de la cámara. Con eso se estima, por píxel, cuánto del hemisferio de la normal
// tapan las piezas vecinas (al estilo de SAO/«Alchemy» de McGuire, con muestras en espiral), se suaviza respetando los
// bordes de profundidad y la composición lo aplica sobre la luz de escena estimada: los rincones entre módulos, la base
// de los radios del anillo, los bordes del tablero y los marcos de la cabina se oscurecen como con luz indirecta real.

/** Material de reemplazo de la pasada de normales y profundidad (respeta instancias y la profundidad logarítmica). */
export function aoNormalMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide, toneMapped: false,
    vertexShader: /* glsl */`
#include <common>
#include <batching_pars_vertex>
#include <logdepthbuf_pars_vertex>
varying vec3 vN; varying float vD;
void main(){
  #include <batching_vertex>
  #include <beginnormal_vertex>
  #include <defaultnormal_vertex>
  #include <begin_vertex>
  #include <project_vertex>
  #include <logdepthbuf_vertex>
  vN = transformedNormal; vD = -mvPosition.z;
}`,
    fragmentShader: /* glsl */`
#include <logdepthbuf_pars_fragment>
varying vec3 vN; varying float vD;
void main(){
  #include <logdepthbuf_fragment>
  vec3 n = normalize(vN);
  // piezas de una sola cara vistas de atrás: la normal mira a la cámara
  if (!gl_FrontFacing) n = -n;
  gl_FragColor = vec4(n, vD);
}`,
  });
}

const AO_F = /* glsl */`
uniform sampler2D tND; uniform vec2 uTexel; uniform vec2 uTan; uniform float uRadius; uniform float uProj;
uniform float uMaxPx; uniform float uK; varying vec2 vUv;
vec3 VP(vec2 uv, float d){ return vec3((uv * 2.0 - 1.0) * uTan * d, -d); }
void main(){
  vec4 c = texture2D(tND, vUv);
  if (c.a <= 0.0) { gl_FragColor = vec4(1.0, 0.0, 0.0, 1.0); return; }
  vec3 P = VP(vUv, c.a), N = normalize(c.xyz);
  float rPx = min(uRadius * uProj / c.a, uMaxPx);
  if (rPx < 1.5) { gl_FragColor = vec4(1.0, c.a, 0.0, 1.0); return; }
  // espiral rotada por píxel (ruido entrelazado 4x4: el suavizado posterior lo borra sin dejar grano)
  vec2 fc = floor(mod(gl_FragCoord.xy, 4.0));
  float rot = (fc.x * 4.0 + fc.y) * 0.3926991 + fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 0.39;
  float R2 = uRadius * uRadius, sum = 0.0;
  for (int i = 0; i < AO_N; i++) {
    float t = (float(i) + 0.5) / float(AO_N);
    float a = rot + t * float(AO_N) * 2.3999632;
    vec2 suv = vUv + vec2(cos(a), sin(a)) * (t * rPx) * uTexel;
    vec4 s = texture2D(tND, suv);
    if (s.a <= 0.0) continue;
    vec3 v = VP(suv, s.a) - P;
    float vv = dot(v, v);
    float f = max(R2 - vv, 0.0) / R2;
    // coseno del ángulo sobre el plano tangente (menos un sesgo contra el autosombreado de las superficies curvas)
    sum += f * f * max(dot(v, N) * inversesqrt(vv + 1e-6 * R2) - 0.12, 0.0);
  }
  float ao = clamp(1.0 - uK * sum / float(AO_N), 0.0, 1.0);
  gl_FragColor = vec4(ao, c.a, 0.0, 1.0);
}`;

/**
 * Medición de la exposición (1x1): promedio logarítmico de la luz de escena (inversa de la curva) sobre lo que ocupa la
 * nave o la estación en la imagen (la máscara de la pasada de normales), con más peso en el centro, como un fotómetro
 * puntual sobre el sujeto. g: fracción de toda la imagen cerca del techo de la curva (protege un planeta brillante
 * detrás de la nave). Codificado en 8 bits: r = (log2 L + 12) / 16.
 */
const METER_F = /* glsl */`
uniform sampler2D tSrc; uniform sampler2D tND; uniform float uInvK; varying vec2 vUv;
void main(){
  float sl = 0.0, sw = 0.0, clip = 0.0, sc = 0.0, sn = 0.0, bg = 0.0;
  for (int j = 0; j < 27; j++) for (int i = 0; i < 48; i++) {
    vec2 uv = (vec2(float(i), float(j)) + 0.5) / vec2(48.0, 27.0);
    vec3 c = toLin(texture2D(tSrc, uv).rgb);
    float L = luma(acesInv(c));
    clip += step(5.0, L);
    // sin ramas (todas las lecturas de textura con flujo uniforme): s = 1 sobre el sujeto, 0 en el fondo
    float s = step(1e-6, texture2D(tND, uv).a);
    // fondo claro (un planeta de día que llena el cuadro): luz de escena a exposición 1 muy por encima del cielo
    bg += (1.0 - s) * step(0.08, L * uInvK);
    vec2 q = (uv - 0.5) * vec2(1.6, 1.0);
    float w = s / (1.0 + 6.0 * dot(q, q));
    sl += log2(max(L, 1e-4)) * w; sw += w;
    sc += step(4.0, L) * s; sn += s;
  }
  // b: cobertura del sujeto; a: fracción del sujeto casi saturada (blancos al sol que ya no deben subir)
  // g: dos lecturas de 4 bits en un byte: raíz de la fracción de la imagen casi saturada (alta) y fracción de fondo claro (baja)
  gl_FragColor = vec4(sw > 0.0 ? clamp((sl / sw + 12.0) / 16.0, 0.0, 1.0) : 0.0,
    (floor(sqrt(min(clip / 1296.0, 1.0)) * 15.0 + 0.5) * 16.0 + floor(min(bg / 1296.0, 1.0) * 15.0 + 0.5)) / 255.0,
    min(1.0, sn / 1296.0 * 4.0), sn > 0.0 ? sc / sn : 0.0);
}`;

/** Suavizado separable que respeta los bordes de profundidad (la oclusión de la nave no se corre sobre la estación). */
const AO_BLUR_F = /* glsl */`
uniform sampler2D tSrc; uniform vec2 uDir; varying vec2 vUv;
void main(){
  vec4 c = texture2D(tSrc, vUv);
  if (c.g <= 0.0) { gl_FragColor = c; return; }
  float sum = c.r, w = 1.0;
  for (int i = -3; i <= 3; i++) {
    if (i == 0) continue;
    vec4 s = texture2D(tSrc, vUv + uDir * float(i));
    float k = (s.g > 0.0 ? 1.0 : 0.0) * exp(-abs(s.g - c.g) / (0.015 * c.g + 0.02)) * (1.0 - abs(float(i)) / 4.5);
    sum += s.r * k; w += k;
  }
  gl_FragColor = vec4(sum / w, c.g, 0.0, 1.0);
}`;

const QUAD_V = /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// sRGB <-> lineal (exactas: la imagen del lienzo está codificada en sRGB)
// Curva fílmica ACES (el ajuste que usa three por canal) y su inversa exacta: la imagen del lienzo ya pasó por el mapeo
// tonal, así que la inversa recupera una estimación de la luz de escena (HDR) de cada píxel. Un blanco saturado vale
// ~24 (el techo de la curva), un casco blanco al sol ~2,5, un gris medio ~0,4: el resplandor nace sólo de lo que de
// verdad es brillante (el sol, lámparas, núcleos de los motores, brillos especulares) y no de todo lo claro.
const SRGB = /* glsl */`
vec3 toLin(vec3 c){ c = max(c, 0.0); return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 toSrgb(vec3 c){ c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
float luma(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 acesC(vec3 x){ x = max(x, 0.0); return clamp((x * (x + 0.0245786) - 0.000090537) / (x * (0.983729 * x + 0.4329510) + 0.238081), 0.0, 1.0); }
vec3 acesInv(vec3 y){
  y = clamp(y, 0.0, 0.9985);
  vec3 a = 0.983729 * y - 1.0, b = 0.4329510 * y - 0.0245786, c = 0.238081 * y + 0.000090537;
  return (-b - sqrt(max(b * b - 4.0 * a * c, 0.0))) / (2.0 * a);
}`;

/** Primera reducción: de la imagen (sRGB) a luz de escena estimada, umbral suave y promedio de Karis (sin
 *  «luciérnagas» de un píxel: un píxel saturado aislado no deja un halo cuadrado que parpadea). */
const DOWN0_F = /* glsl */`
uniform sampler2D tSrc; uniform vec2 uTexel; uniform vec2 uThresh; uniform float uScatter; varying vec2 vUv;
${SRGB}
// (con techo: un blanco quemado vale ~24 en la inversa, pero un casco blanco al sol no es una lámpara; así una superficie
// grande casi saturada no envuelve la imagen en un halo lechoso, y las fuentes chicas siguen brillando)
vec3 S(vec2 o){ return min(acesInv(toLin(texture2D(tSrc, vUv + o * uTexel).rgb)), vec3(10.0)); }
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
  // + la dispersión del objetivo, sin umbral: una fracción chica de TODA la luz (la cola ancha de la PSF de cualquier
  // lente real). Un casco al sol contra el negro queda envuelto en un halo tenue y el limbo de un planeta de día brilla
  // sobre el espacio; en la composición se descuenta de la imagen nítida (conserva la energía, no aclara)
  gl_FragColor = vec4(col * (max(soft, br - uThresh.x) / max(br, 1e-5) + uScatter), 1.0);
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

/**
 * Rayos del sol en la cabina, 1: máscara (cuarto de resolución). Lo que se ve del sol y del cielo brillante a su
 * alrededor a través del vidrio, en luz de escena; los marcos, el tablero y el casco que lo tapan quedan en negro. Sólo
 * cuenta lo casi blanco (el mínimo de los canales, no la luminancia): la simbología cian o ámbar y las pantallas no
 * echan rayos aunque estén cerca del sol.
 */
const SHAFT0_F = /* glsl */`
uniform sampler2D tSrc; uniform vec2 uSun; uniform float uAspect; varying vec2 vUv;
${SRGB}
void main(){
  vec3 c = toLin(texture2D(tSrc, vUv).rgb);
  vec3 s = min(acesInv(c), vec3(8.0));
  float w = min(s.r, min(s.g, s.b));
  float r = length((vUv - uSun) * vec2(uAspect, 1.0));
  float m = smoothstep(1.2, 4.0, w) * exp(-r / 0.16);
  gl_FragColor = vec4(s * m, 1.0);
}`;

/**
 * Rayos del sol en la cabina, 2: difuminado radial hacia el sol (al estilo de Mitchell, GPU Gems 3), con caída
 * exponencial y tramado del arranque. Dos pasadas encadenadas: la segunda rellena los huecos entre las muestras de la
 * primera (sin escalones a lo largo de los rayos).
 */
const SHAFT_F = /* glsl */`
uniform sampler2D tSrc; uniform vec2 uSun; uniform float uDensity; uniform float uDecay; varying vec2 vUv;
void main(){
  vec2 d = (vUv - uSun) * (uDensity / float(SH_N));
  vec2 uv = vUv + d * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec3 acc = vec3(0.0); float w = 1.0, ws = 0.0;
  for (int i = 0; i < SH_N; i++) {
    uv -= d;
    acc += texture2D(tSrc, uv).rgb * w; ws += w;
    w *= uDecay;
  }
  gl_FragColor = vec4(acc / ws, 1.0);
}`;

/** Composición final sobre el lienzo. */
const COMP_F = /* glsl */`
uniform sampler2D tSrc; uniform sampler2D tBloom; uniform sampler2D tVis;
uniform vec2 uTexel; uniform float uAspect; uniform float uBloomK; uniform float uTime;
uniform vec4 uSun; uniform vec3 uSunCol; uniform float uSunDisc; uniform float uSpikeAng;
uniform float uVig; uniform float uSat; uniform float uGlareK; uniform float uToe; uniform float uSharp;
uniform sampler2D tAO; uniform float uAOK; uniform float uGrade; uniform float uCA;
uniform vec3 uVeil; uniform vec3 uVeilCol; uniform float uAAMix;
uniform sampler2D tShaft; uniform float uShaftK; uniform float uScatter;
varying vec2 vUv;
${SRGB}
// (con el búfer de coma flotante la imagen puede pasar de 1 donde se suman luces: el alisado, el enfoque y la
// aberración trabajan sobre la imagen visible, recortada como en el lienzo; lo que excede sólo alimenta el resplandor)
vec3 T(vec2 o){ return min(texture2D(tSrc, vUv + o * uTexel).rgb, 1.0); }
#ifdef FXAA
// FXAA de calidad (al estilo de la 3.11 de Lottes): detecta la orientación del borde, recorre el borde en ambos
// sentidos hasta encontrar sus extremos (FXAA_N pasos crecientes) y mezcla con el vecino según la distancia al extremo
// más cercano. Los bordes casi horizontales o verticales largos (la celosía, los cantos de las alas solares, los radios
// del anillo, los marcos) quedan con un degradado continuo en vez de la escalera que dejaba el filtro direccional.
float LU(vec3 c){ return dot(c, vec3(0.299, 0.587, 0.114)); }
float LA(vec2 uv){ return LU(min(texture2D(tSrc, uv).rgb, 1.0)); }
vec3 fxaa(){
  vec3 m = T(vec2(0.0));
  float lm = LU(m);
  float ln = LU(T(vec2(0.0, 1.0))), ls = LU(T(vec2(0.0, -1.0))), le = LU(T(vec2(1.0, 0.0))), lw = LU(T(vec2(-1.0, 0.0)));
  float lmax = max(lm, max(max(ln, ls), max(le, lw))), lmin = min(lm, min(min(ln, ls), min(le, lw)));
  float range = lmax - lmin;
  if (range < max(0.0312, lmax * 0.125)) return m;
  float lne = LU(T(vec2(1.0, 1.0))), lnw = LU(T(vec2(-1.0, 1.0))), lse = LU(T(vec2(1.0, -1.0))), lsw = LU(T(vec2(-1.0, -1.0)));
  // subpíxel: cuánto se aparta el centro del promedio de su entorno (piezas más finas que un píxel)
  float sub = clamp(abs((2.0 * (ln + ls + le + lw) + lne + lnw + lse + lsw) / 12.0 - lm) / range, 0.0, 1.0);
  sub = (-2.0 * sub + 3.0) * sub * sub; sub = sub * sub * 0.75;
  float eh = 2.0 * abs(ln + ls - 2.0 * lm) + abs(lne + lse - 2.0 * le) + abs(lnw + lsw - 2.0 * lw);
  float ev = 2.0 * abs(le + lw - 2.0 * lm) + abs(lne + lnw - 2.0 * ln) + abs(lse + lsw - 2.0 * ls);
  bool hor = eh >= ev;
  float lp = hor ? ln : le, lq = hor ? ls : lw;
  float gp = abs(lp - lm), gq = abs(lq - lm);
  float stepL = hor ? uTexel.y : uTexel.x, lo, grad;
  if (gp < gq) { stepL = -stepL; lo = lq; grad = gq; } else { lo = lp; grad = gp; }
  vec2 uvE = vUv + (hor ? vec2(0.0, stepL * 0.5) : vec2(stepL * 0.5, 0.0));
  vec2 es = hor ? vec2(uTexel.x, 0.0) : vec2(0.0, uTexel.y);
  float le0 = (lm + lo) * 0.5, gt = grad * 0.25;
  vec2 pu = uvE + es, nu = uvE - es;
  float pd = LA(pu) - le0, nd = LA(nu) - le0;
  bool pe = abs(pd) >= gt, ne = abs(nd) >= gt;
  for (int i = 1; i < FXAA_N; i++) {
    float s = i < 4 ? 1.0 : i < 7 ? 2.0 : 4.0;
    if (!pe) { pu += es * s; pd = LA(pu) - le0; pe = abs(pd) >= gt; }
    if (!ne) { nu -= es * s; nd = LA(nu) - le0; ne = abs(nd) >= gt; }
    if (pe && ne) break;
  }
  if (!pe) pu += es * 8.0;
  if (!ne) nu -= es * 8.0;
  float dp = hor ? pu.x - vUv.x : pu.y - vUv.y, dn = hor ? vUv.x - nu.x : vUv.y - nu.y;
  float sh = min(dp, dn);
  bool sgn = dp <= dn ? pd >= 0.0 : nd >= 0.0;
  float eb = sgn == (lm - le0 >= 0.0) ? 0.0 : 0.5 - sh / (dp + dn);
  float b = max(eb, sub);
  vec3 o = min(texture2D(tSrc, vUv + (hor ? vec2(0.0, stepL * b) : vec2(stepL * b, 0.0))).rgb, 1.0);
  // (sobre MSAA, a medias: sólo termina de alisar lo que las muestras no resolvieron)
  return mix(m, o, uAAMix);
}
#endif
#ifdef GLARE
/** Destello del sol (unidades: alto de la pantalla). Aureola, velo amplio y estrella de difracción de 8 puntas
 *  (cruz larga y diagonales cortas), con los rayos finos de la corona ciliar en las calidades altas. */
vec3 glare(){
  float k = uSun.w * texture2D(tVis, vec2(0.5)).r;
  if (k < 1e-3) return vec3(0.0);
  vec2 d = (vUv - uSun.xy) * vec2(uAspect, 1.0);
  float r = length(d), rr = max(r - uSunDisc, 0.0);
  // núcleo, aureola (dispersión en el vidrio y en el ojo) y velo amplio que baña el cuadro alrededor del sol
  float g = 0.55 * exp(-rr / 0.012) + 0.07 / (1.0 + rr * rr / (0.075 * 0.075)) + 0.02 / (1.0 + rr * rr / 0.1);
  vec3 col = vec3(g);
  vec3 sp = vec3(0.0);
  // estrella de difracción: 4 puntas largas (los soportes en cruz del secundario, como en las fotos de telescopio y en
  // las cámaras de cine) y 4 cortas en diagonal (las láminas del diafragma), con dispersión cromática a lo largo de cada
  // punta (el rojo difracta más lejos que el azul: la punta se tiñe de tibio hacia afuera)
  for (int i = 0; i < 4; i++) {
    float a = uSpikeAng + float(i) * 0.7853982;
    vec2 dir = vec2(cos(a), sin(a));
    float al = abs(dot(d, dir)), pe = abs(d.x * dir.y - d.y * dir.x);
    bool lng = i == 0 || i == 2;
    float w = lng ? 0.0007 + al * 0.0016 : 0.0008 + al * 0.004;
    float prof = exp(-pe / w);
    float x = max(al - uSunDisc, 0.0);
    // caída ≈ r^-1,2 en las largas (cruzan buena parte del cuadro como un hilo que se apaga), r^-1,7 en las cortas
    vec3 L = lng ? vec3(0.034, 0.028, 0.022) + uSunDisc : vec3(0.016, 0.014, 0.012) + uSunDisc;
    sp += prof * (lng ? 1.0 : 0.45) * pow(vec3(1.0) + x / L, vec3(lng ? -1.2 : -1.7)) * (lng ? exp(-x / 0.9) : 1.0);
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
#ifdef VEIL
/** Velo del sol fuera de cuadro (vista externa): la luz que entra al objetivo desde una fuente brillante apenas afuera del
 *  encuadre se dispersa en las lentes y baña de un tibio tenue el borde de ese lado (lo que el parasol no alcanza a
 *  cortar). Centro virtual más allá del borde, caída suave; uVeil.z es la intensidad en luz de escena. */
vec3 veil(){
  vec2 d = (vUv - uVeil.xy) * vec2(uAspect, 1.0);
  float r2 = dot(d, d);
  return uVeilCol * uVeil.z * (0.055 / (1.0 + r2 * 3.2) + 0.03 * exp(-sqrt(r2) * 4.5));
}
#endif
void main(){
  #ifdef AO_DEBUG
  gl_FragColor = vec4(vec3(texture2D(tAO, vUv).r), 1.0); return;
  #endif
  #ifdef FXAA
  vec3 base = fxaa();
  #else
  vec3 base = T(vec2(0.0));
  #endif
  #ifdef SHARPEN
  {
    // enfoque adaptativo (al estilo de RCAS): la cruz de vecinos fija el máximo realce que no produce halo
    vec3 n = T(vec2(0.0, -1.0)), s = T(vec2(0.0, 1.0)), w = T(vec2(-1.0, 0.0)), e = T(vec2(1.0, 0.0));
    vec3 mn = min(base, min(min(n, s), min(w, e))), mx = max(base, max(max(n, s), max(w, e)));
    vec3 amp = clamp(min(mn, 1.0 - mx) / max(mx, 1e-3), 0.0, 1.0);
    vec3 wgt = -sqrt(amp) * uSharp * 0.2;
    base = clamp((base + (n + s + w + e) * wgt) / (1.0 + 4.0 * wgt), mn, mx);
  }
  #endif
  #ifdef CA
  {
    // aberración cromática lateral del objetivo: el rojo y el azul se corren en sentidos opuestos, nada en el centro y
    // ~1 px en las esquinas (crece con el cuadrado de la distancia al eje). Da carácter de lente a los bordes finos
    // (antenas, marcos, estrellas brillantes) sin ensuciar el centro de la imagen.
    vec2 dc = vUv - 0.5, da = dc * vec2(uAspect, 1.0);
    vec2 o = dc * dot(da, da) * uCA;
    // (como corrimiento sobre lo ya alisado: el FXAA no se pierde en los canales rojo y azul)
    float m0r = min(texture2D(tSrc, vUv).r, 1.0), m0b = min(texture2D(tSrc, vUv).b, 1.0);
    base.r = max(base.r + min(texture2D(tSrc, vUv - o).r, 1.0) - m0r, 0.0);
    base.b = max(base.b + min(texture2D(tSrc, vUv + o).b, 1.0) - m0b, 0.0);
  }
  #endif
  vec3 c = toLin(base);
  vec3 add = vec3(0.0);
  #ifdef BLOOM
  add += texture2D(tBloom, vUv).rgb * uBloomK;
  #endif
  #ifdef GLARE
  add += glare() * uGlareK;
  #endif
  #ifdef VEIL
  add += veil();
  #endif
  #ifdef SHAFTS
  // rayos del sol a través del parabrisas: la luz dispersa en el aire de la cabina y en el polvo del vidrio, cortada por
  // los parantes y el marco (cada pieza que tapa el sol proyecta su franja oscura)
  add += texture2D(tShaft, vUv).rgb * uShaftK;
  #endif
  float ao = 1.0;
  #ifdef AO
  {
    // oclusión: sobre la luz de escena, plena en lo que está en sombra o a media luz (luz indirecta) y a medias en lo
    // que da el sol de lleno (allí la luz directa domina, sólo queda el contacto)
    vec4 a = texture2D(tAO, vUv);
    if (a.g > 0.0) ao = mix(1.0, a.r, uAOK);
  }
  #endif
  // la luz agregada se suma en luz de escena y se vuelve a pasar por la curva fílmica: sin recorte duro, el resplandor
  // satura hacia el blanco como en una película, y donde no se agrega nada la imagen queda idéntica
  if (max(add.r, max(add.g, add.b)) > 1e-4 || ao < 0.999) {
    // (la dispersión del objetivo que el resplandor reparte alrededor se descuenta de la imagen nítida)
    vec3 sc = acesInv(c) * (1.0 - uScatter);
    float ls = luma(sc);
    // (al sol, a medias: queda la sombra de contacto en juntas, rincones y uniones entre módulos)
    sc *= mix(ao, pow(ao, 0.62), smoothstep(0.4, 2.5, ls));
    c = acesC(sc + add);
  }
  // pie de la curva: negros profundos (el cielo y las sombras no quedan lavados) sin aplastar el detalle de las sombras
  c = c * c * (1.0 + uToe) / (c + uToe);
  // gradación con intención (como una LUT fílmica, pero analítica): sombras hacia el azul petróleo del espacio, altas
  // luces hacia el cálido del sol, medios intactos; una curva en S suave en el logaritmo de la luminancia (contraste de
  // película sin aplastar los extremos) y saturación algo mayor en los medios (menos en las altas luces, que en una
  // película se desaturan hacia el blanco). uGrade = 0 la desactiva.
  float y = luma(c);
  {
    float ly = log2(max(y, 1e-5)) - log2(0.18);
    // más hondo hacia las sombras; hacia las altas luces, apenas y sólo en los medios (los blancos no se queman)
    float kc = ly < 0.0 ? 0.11 : 0.08 * (1.0 - smoothstep(0.3, 0.85, y));
    float ys = 0.18 * exp2(ly + uGrade * kc * ly * exp(-ly * ly / 18.0));
    c *= ys / max(y, 1e-5);
    y = ys;
  }
  // saturación según el croma (como la «vibrancia» al revés de una LUT de película): los colores apagados (metal, MLI,
  // la Vía Láctea) suben apenas y los que ya vienen muy saturados (océanos y selvas de un planeta al sol, pantallas,
  // nebulosas) bajan un poco: la Tierra no se ve de calcomanía y los grises conservan algo de color
  {
    float mxc = max(c.r, max(c.g, c.b)), chroma = (mxc - min(c.r, min(c.g, c.b))) / max(mxc, 1e-4);
    float sat = mix(uSat, 1.0, smoothstep(0.5, 1.0, y)) * (1.0 - uGrade * 0.28 * smoothstep(0.3, 0.9, chroma));
    c = max(mix(vec3(y), c, sat), 0.0);
  }
  // virado partido: sombras hacia el azul petróleo, altas luces hacia el cálido del sol (los medios casi intactos)
  float sh = 1.0 - smoothstep(0.0, 0.16, y), hi = smoothstep(0.22, 1.0, y);
  c *= mix(vec3(1.0), vec3(0.88, 0.98, 1.13), sh * uGrade);
  c *= mix(vec3(1.0), vec3(1.07, 1.0, 0.92), hi * uGrade);
  // viñeteo óptico (caída natural del objetivo, más marcada hacia las esquinas)
  vec2 q = (vUv - 0.5) * vec2(min(uAspect, 2.2) / 1.7778, 1.0);
  c *= 1.0 - uVig * pow(clamp(length(q) * 1.3, 0.0, 1.0), 2.2);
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
  /** Velo del sol fuera de cuadro: centro virtual (uv, fuera de [0, 1]), intensidad en luz de escena y color. */
  veil = { k: 0, x: 0.5, y: 0.5, col: new THREE.Color(1, 1, 1) };
  quality: PostQuality = { bloomLevels: 6, glare: true, glareFine: true, fxaa: false };
  /** FXAA suave además del MSAA (lo pide la escena cuadro a cuadro: vista externa en Alta y Ultra). */
  edgeAA = false;
  /** Intensidad del resplandor (fracción de la luz de escena sobre el umbral que se reparte en el halo). */
  bloomK = 0.085;
  /** Umbral del resplandor en luz de escena estimada (inicio, ancho de la rodilla): sólo lo que satura la película. */
  bloomThresh = new THREE.Vector2(2.8, 1.5);
  /** Caída de la energía del resplandor de una octava a la siguiente (1 = partes iguales; menos = núcleo más marcado). */
  bloomFall = 0.78;
  private bloomNorm = 1;
  /**
   * Dispersión del objetivo: fracción de TODA la luz de escena (sin umbral) que se reparte en la cola ancha del
   * resplandor. La pone la escena: afuera más (casco al sol contra el negro: halo tenue, como las fotos reales), en la
   * cabina poco (las pantallas no velan el tablero).
   */
  scatter = 0.03;
  /** Destello del sol: escala en luz de escena. */
  glareK = 3.0;
  /** Pie de la curva (0 = sin cambio): cuánto se hunden los negros casi negros. */
  toe = 0.004;
  /** Rayos del sol en la cabina: intensidad (la escena la pone en 0 afuera: en el vacío no hay nada que disperse la luz). */
  shaftK = 0;
  private shaftA: THREE.WebGLRenderTarget | null = null;
  private shaftB: THREE.WebGLRenderTarget | null = null;
  private shaft0: THREE.ShaderMaterial | null = null;
  private shaftMat: THREE.ShaderMaterial | null = null;
  private shaftN = 0;
  /** Fuerza de la gradación de color (0 = neutra). */
  grade = 1;
  /** Aberración cromática lateral (0 = apagada; 1 ≈ 1 px de corrimiento en las esquinas). */
  caK = 1;
  /**
   * Oclusión ambiental de este cuadro: la pide la escena (beginAO → dibuja → endAO) con el radio de muestreo en metros
   * (exterior ~1,6 m: módulos y radios; cabina ~0,22 m: marcos y tablero) y la fuerza. Se apaga sola cada cuadro.
   */
  ao = { on: false, radius: 1.5, k: 0.8, intensity: 1.6, tanX: 1, tanY: 1, reach: 0.07 };
  readonly aoMat = aoNormalMaterial();
  private aoND: THREE.WebGLRenderTarget | null = null;
  private aoA: THREE.WebGLRenderTarget | null = null;
  private aoB: THREE.WebGLRenderTarget | null = null;
  private aoMatAO: THREE.ShaderMaterial | null = null;
  private aoBlur: THREE.ShaderMaterial | null = null;
  private aoN = 0;
  private clearTmp = new THREE.Color();
  /** Muestra la oclusión sola (depuración). */
  aoDebug = false;
  /**
   * Fotómetro del sujeto (vista externa): la escena lo pide con want y el factor de exposición vigente (kNow); la
   * lectura llega unos cuadros después (lectura asíncrona, sin frenar la GPU) en logL (log2 de la luz de escena media de
   * la nave tal como se ve), clip (fracción de la imagen casi saturada), bg (fracción de la imagen ocupada por un fondo
   * claro: un planeta de día) y k (el factor con que se midió).
   */
  meter = { want: false, kNow: 1, logL: NaN, clip: 0, bg: 0, cov: 0, hot: 0, k: 1, n: 0 };
  private meterRT = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  private meterMat: THREE.ShaderMaterial | null = null;
  private meterBuf = new Uint8Array(4);
  private meterBusy = false;
  private meterTick = 0;
  private meterWait = 0;
  private meterGen = 0;
  private meterSync = false;
  /** La imagen que se recompone: la copia del lienzo o, con búfer propio, la textura que entrega la escena. */
  private src: THREE.Texture | null = null;
  private copy: THREE.FramebufferTexture | null = null;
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
    this.down0 = mk(DOWN0_F, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uThresh: { value: new THREE.Vector2(0.62, 0.22) }, uScatter: { value: 0 } });
    this.down = mk(DOWN_F, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } });
    this.up = mk(UP_F, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uWeight: { value: 1 } }, true);
    this.visMat = mk(VIS_F, { tSrc: { value: null }, uSun: { value: new THREE.Vector4() }, uAspect: { value: 1 } });
    this.comp = mk(COMP_F, {
      tSrc: { value: null }, tBloom: { value: null }, tVis: { value: this.vis.texture }, uTexel: { value: new THREE.Vector2() },
      uAspect: { value: 1 }, uBloomK: { value: 1 }, uTime: { value: 0 }, uSun: { value: new THREE.Vector4() }, uSunCol: { value: new THREE.Color() },
      uSunDisc: { value: 0 }, uSpikeAng: { value: 0.12 }, uVig: { value: 0.26 }, uSat: { value: 1.06 }, uCA: { value: 0 },
      uGlareK: { value: this.glareK }, uToe: { value: this.toe }, uSharp: { value: 0 },
      tAO: { value: null }, uAOK: { value: 0 }, uGrade: { value: this.grade },
      uVeil: { value: new THREE.Vector3() }, uVeilCol: { value: new THREE.Color() }, uAAMix: { value: 1 },
      tShaft: { value: null }, uShaftK: { value: 0 }, uScatter: { value: 0 },
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.comp);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
  }

  /**
   * Prepara la pasada de normales y profundidad de la oclusión (media resolución de la imagen). La escena dibuja después
   * lo que ocluye con aoMat como material de reemplazo y llama a endAO. Devuelve false si la calidad no la pide.
   */
  beginAO(r: THREE.WebGLRenderer, vp: number): boolean {
    const n = this.quality.aoSamples ?? 0;
    if (n <= 0) { this.ao.on = false; return false; }
    const buf = r.getDrawingBufferSize(this.tmp);
    const w = Math.max(1, Math.round(buf.x * vp * 0.5)), h = Math.max(1, Math.round(buf.y * vp * 0.5));
    if (!this.aoND || this.aoND.width !== w || this.aoND.height !== h) {
      this.aoND?.dispose(); this.aoA?.dispose(); this.aoB?.dispose();
      const o = { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false } as const;
      // (con la profundidad invertida, de 32 bits en coma flotante: en 24 bits una estación a 1 km resolvería ≈ 3 m)
      this.aoND = new THREE.WebGLRenderTarget(w, h, { ...o, depthBuffer: true, ...(r.capabilities.reversedDepthBuffer ? { depthTexture: new THREE.DepthTexture(w, h, THREE.FloatType) } : {}) });
      this.aoA = new THREE.WebGLRenderTarget(w, h, { ...o, depthBuffer: false });
      this.aoB = new THREE.WebGLRenderTarget(w, h, { ...o, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
    }
    r.getClearColor(this.clearTmp); this.clearA = r.getClearAlpha();
    r.setRenderTarget(this.aoND);
    r.setClearColor(0x000000, 0);
    r.clear(true, true, false);
    this.ao.on = true;
    return true;
  }
  private clearA = 1;
  /** Cierra la pasada de normales: vuelve al lienzo (con su color de fondo). */
  endAO(r: THREE.WebGLRenderer) {
    r.setRenderTarget(null);
    r.setClearColor(this.clearTmp, this.clearA);
  }

  private runAO(r: THREE.WebGLRenderer) {
    const n = Math.max(4, Math.min(24, this.quality.aoSamples ?? 12));
    const nd = this.aoND!, A = this.aoA!, B = this.aoB!;
    if (!this.aoMatAO || this.aoN !== n) {
      this.aoMatAO?.dispose();
      this.aoN = n;
      this.aoMatAO = new THREE.ShaderMaterial({
        defines: { AO_N: n }, vertexShader: QUAD_V, fragmentShader: AO_F, depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending,
        uniforms: { tND: { value: null }, uTexel: { value: new THREE.Vector2() }, uTan: { value: new THREE.Vector2() }, uRadius: { value: 1 }, uProj: { value: 1 }, uMaxPx: { value: 40 }, uK: { value: 1.6 } },
      });
    }
    this.aoBlur ??= new THREE.ShaderMaterial({
      vertexShader: QUAD_V, fragmentShader: AO_BLUR_F, depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending,
      uniforms: { tSrc: { value: null }, uDir: { value: new THREE.Vector2() } },
    });
    const u = this.aoMatAO.uniforms, a = this.ao;
    u.tND.value = nd.texture; (u.uTexel.value as THREE.Vector2).set(1 / nd.width, 1 / nd.height);
    (u.uTan.value as THREE.Vector2).set(a.tanX, a.tanY);
    u.uRadius.value = a.radius; u.uProj.value = nd.height * 0.5 / a.tanY;
    u.uMaxPx.value = Math.max(12, nd.height * a.reach); u.uK.value = a.intensity;
    this.pass(r, this.aoMatAO, A);
    const b = this.aoBlur.uniforms;
    b.tSrc.value = A.texture; (b.uDir.value as THREE.Vector2).set(1 / nd.width, 0);
    this.pass(r, this.aoBlur, B);
    b.tSrc.value = B.texture; (b.uDir.value as THREE.Vector2).set(0, 1 / nd.height);
    this.pass(r, this.aoBlur, A);
    // la última va a B (filtro lineal) para ampliarla a la imagen completa sin escalones
    b.tSrc.value = A.texture; (b.uDir.value as THREE.Vector2).set(0.5 / nd.width, 0.5 / nd.height);
    this.pass(r, this.aoBlur, B);
  }

  /** Rayos del sol: máscara de lo que se ve brillante alrededor del sol y dos difuminados radiales hacia él. */
  private runShafts(r: THREE.WebGLRenderer, bw: number, bh: number, n: number, aspect: number) {
    const w = Math.max(1, bw >> 2), h = Math.max(1, bh >> 2);
    if (!this.shaftA || this.shaftA.width !== w || this.shaftA.height !== h) {
      this.shaftA?.dispose(); this.shaftB?.dispose();
      const o = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false } as const;
      this.shaftA = new THREE.WebGLRenderTarget(w, h, o); this.shaftB = new THREE.WebGLRenderTarget(w, h, o);
      // (bordes al negro: los rayos que salen del cuadro no repiten el último píxel)
      for (const t of [this.shaftA, this.shaftB]) { t.texture.wrapS = t.texture.wrapT = THREE.ClampToEdgeWrapping; }
    }
    const mk = (frag: string, u: Record<string, THREE.IUniform>, defines: Record<string, number> = {}) => new THREE.ShaderMaterial({
      uniforms: u, defines, vertexShader: QUAD_V, fragmentShader: frag, depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending,
    });
    this.shaft0 ??= mk(SHAFT0_F, { tSrc: { value: null }, uSun: { value: new THREE.Vector2() }, uAspect: { value: 1 } });
    if (!this.shaftMat || this.shaftN !== n) {
      this.shaftMat?.dispose(); this.shaftN = n;
      this.shaftMat = mk(SHAFT_F, { tSrc: { value: null }, uSun: { value: new THREE.Vector2() }, uDensity: { value: 1 }, uDecay: { value: 0.97 } }, { SH_N: n });
    }
    const sun = this.sun, u0 = this.shaft0.uniforms, u = this.shaftMat.uniforms;
    u0.tSrc.value = this.src; (u0.uSun.value as THREE.Vector2).set(sun.x, sun.y); u0.uAspect.value = aspect;
    this.pass(r, this.shaft0, this.shaftA);
    (u.uSun.value as THREE.Vector2).set(sun.x, sun.y);
    // primera pasada: todo el camino hasta el sol; la segunda, el largo de un paso de la primera (rellena entre muestras)
    u.tSrc.value = this.shaftA!.texture; u.uDensity.value = 0.96; u.uDecay.value = Math.pow(0.5, 1 / n);
    this.pass(r, this.shaftMat, this.shaftB);
    u.tSrc.value = this.shaftB!.texture; u.uDensity.value = 0.96 / n; u.uDecay.value = 1;
    this.pass(r, this.shaftMat, this.shaftA);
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
   * viewport); vw, vh: tamaño lógico del lienzo; dt: tiempo real del cuadro. image: la imagen ya resuelta en una textura
   * de su tamaño (búfer propio, ver mainTarget.ts); sin ella se copia del lienzo.
   */
  render(r: THREE.WebGLRenderer, vp: number, vw: number, vh: number, dt: number, image: THREE.Texture | null = null) {
    const buf = r.getDrawingBufferSize(this.tmp);
    const bw = buf.x, bh = buf.y;
    const w = Math.max(1, Math.round(bw * vp)), h = Math.max(1, Math.round(bh * vp));
    if (image) this.src = image;
    else {
      if (!this.copy || this.copy.image.width !== w || this.copy.image.height !== h) {
        this.copy?.dispose();
        this.copy = new THREE.FramebufferTexture(w, h);
        this.copy.minFilter = THREE.LinearFilter; this.copy.magFilter = THREE.LinearFilter;
      }
      r.copyFramebufferToTexture(this.copy, null);
      this.src = this.copy;
    }
    const auto = r.autoClear; r.autoClear = false;
    const q = this.quality, aspect = w / h;
    this.t = (this.t + dt) % 1000;
    // ── resplandor ──
    const n = Math.max(0, Math.min(8, q.bloomLevels));
    if (n > 0) {
      this.ensureMips(bw, bh, n);
      const d0 = this.down0.uniforms;
      d0.tSrc.value = this.src; (d0.uTexel.value as THREE.Vector2).set(1 / w, 1 / h);
      (d0.uThresh.value as THREE.Vector2).copy(this.bloomThresh);
      d0.uScatter.value = this.scatter / Math.max(1e-3, this.bloomK);
      this.pass(r, this.down0, this.mips[0]);
      for (let i = 1; i < n; i++) {
        const u = this.down.uniforms, s = this.mips[i - 1];
        u.tSrc.value = s.texture; (u.uTexel.value as THREE.Vector2).set(1 / s.width, 1 / s.height);
        this.pass(r, this.down, this.mips[i]);
      }
      // forma del halo (PSF de un objetivo real): un núcleo concentrado y una cola ancha que cae de a poco. Cada octava
      // suma la de abajo con un peso < 1, así la energía de las octavas anchas decrece en progresión geométrica (como
      // la dispersión real, que cae con una potencia de la distancia) en vez de repartirse en partes iguales, que
      // envolvía las luces chicas en una bruma pareja. La suma de pesos normaliza la energía total en la composición.
      let wsum = 1, wp = 1;
      for (let i = 0; i < n - 1; i++) { wp *= this.bloomFall; wsum += wp; }
      this.bloomNorm = 1 / wsum;
      for (let i = n - 2; i >= 0; i--) {
        const u = this.up.uniforms, s = this.mips[i + 1];
        u.tSrc.value = s.texture; (u.uTexel.value as THREE.Vector2).set(1 / s.width, 1 / s.height);
        u.uWeight.value = this.bloomFall;
        this.pass(r, this.up, this.mips[i]);
      }
    }
    // ── oclusión ambiental (si la escena dibujó la pasada de normales en este cuadro) ──
    const aoOn = this.ao.on && !!this.aoND && (q.aoSamples ?? 0) > 0;
    if (aoOn) this.runAO(r);
    this.ao.on = false;
    // ── fotómetro (con la máscara de la pasada de normales; una lectura en curso a la vez, asíncrona) ──
    // Si la lectura asíncrona no llega en 4 cuadros (el navegador sólo marca la barrera de la GPU al volver al bucle de
    // eventos: con cuadros muy lentos o sin requestAnimationFrame puede no llegar nunca), se mide de nuevo y se lee al
    // momento (1 píxel: una espera corta y rara); la lectura vieja, si llega, se descarta.
    if (this.meterBusy && aoOn && this.meter.want && ++this.meterWait > 4) { this.meterGen++; this.meterBusy = false; this.meterSync = true; }
    if (aoOn && this.meter.want && !this.meterBusy) {
      this.meterTick++;
      this.meterMat ??= new THREE.ShaderMaterial({
        vertexShader: QUAD_V, fragmentShader: METER_F.replace('void main(){', SRGB + '\nvoid main(){'), depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending,
        uniforms: { tSrc: { value: null }, tND: { value: null }, uInvK: { value: 1 } },
      });
      this.meterMat.uniforms.tSrc.value = this.src; this.meterMat.uniforms.tND.value = this.aoND!.texture;
      this.meterMat.uniforms.uInvK.value = 1 / Math.max(0.05, this.meter.kNow);
      this.pass(r, this.meterMat, this.meterRT);
      const k = this.meter.kNow, gen = ++this.meterGen;
      const take = () => {
        const b = this.meterBuf, m = this.meter;
        m.cov = b[2] / 255; m.clip = ((b[1] >> 4) / 15) ** 2; m.bg = (b[1] & 15) / 15; m.hot = b[3] / 255;
        m.logL = b[0] > 0 ? b[0] / 255 * 16 - 12 : NaN; m.k = k; m.n++;
      };
      if (this.meterSync) {
        // la lectura asíncrona pendiente deja enlazado su búfer de empaque: sin desenlazarlo, readPixels no escribe nada
        const gl = r.getContext() as WebGL2RenderingContext;
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        r.readRenderTargetPixels(this.meterRT, 0, 0, 1, 1, this.meterBuf);
        take();
      } else {
        this.meterBusy = true; this.meterWait = 0;
        r.readRenderTargetPixelsAsync(this.meterRT, 0, 0, 1, 1, this.meterBuf).then(() => { if (gen === this.meterGen) take(); })
          .catch(() => { /* contexto perdido: sin lectura */ }).finally(() => { if (gen === this.meterGen) this.meterBusy = false; });
      }
      // tras una lectura asíncrona que no llegó, las siguientes van al momento cada tanto (ver arriba)
      this.meterSync = false;
    }
    this.meter.want = false;
    // ── visibilidad del sol ──
    const sun = this.sun, glare = q.glare && sun.on && sun.k > 1e-3;
    if (glare) {
      const u = this.visMat.uniforms;
      u.tSrc.value = this.src; u.uAspect.value = aspect;
      (u.uSun.value as THREE.Vector4).set(sun.x, sun.y, Math.max(sun.disc * 0.8, 3 / h), 0);
      this.pass(r, this.visMat, this.vis);
    }
    // ── rayos del sol en la cabina (cuarto de resolución) ──
    const shN = q.shafts ?? 0;
    const shaftsOn = glare && shN > 0 && this.shaftK > 1e-3;
    if (shaftsOn) this.runShafts(r, bw, bh, shN, aspect);
    // ── composición ──
    // enfoque: el pedido por la calidad (resolución de render < 100 %) más el de la resolución dinámica
    const fxaaOn = q.fxaa || this.edgeAA;
    const sharp = Math.min(0.6, (q.sharpen ?? 0) + Math.max(0, 1 - vp) * 0.8), sharpOn = sharp > 0.03 && !fxaaOn;
    const veilOn = q.glare && this.veil.k > 2e-3;
    const caOn = !!q.ca && this.caK > 0;
    const aaN = Math.max(3, Math.min(12, q.aaSteps ?? 8));
    const key = `${n > 0}|${glare}|${glare && q.glareFine}|${fxaaOn}|${aaN}|${sharpOn}|${aoOn}|${aoOn && this.aoDebug}|${veilOn}|${caOn}|${shaftsOn}`;
    if (key !== this.compKey) {
      this.compKey = key;
      const def: Record<string, string> = {};
      if (aoOn) def.AO = '';
      if (aoOn && this.aoDebug) def.AO_DEBUG = '';
      if (n > 0) def.BLOOM = '';
      if (glare) def.GLARE = '';
      if (glare && q.glareFine) def.GLARE_FINE = '';
      if (fxaaOn) { def.FXAA = ''; def.FXAA_N = String(aaN); }
      if (sharpOn) def.SHARPEN = '';
      if (veilOn) def.VEIL = '';
      if (caOn) def.CA = '';
      if (shaftsOn) def.SHAFTS = '';
      this.comp.defines = def; this.comp.needsUpdate = true;
    }
    const u = this.comp.uniforms;
    u.tSrc.value = this.src; u.tBloom.value = n > 0 ? this.mips[0].texture : null;
    (u.uTexel.value as THREE.Vector2).set(1 / w, 1 / h);
    u.uAspect.value = aspect; u.uTime.value = this.t;
    u.uBloomK.value = this.bloomK * this.bloomNorm;
    u.uScatter.value = n > 0 ? this.scatter : 0;
    (u.uSun.value as THREE.Vector4).set(sun.x, sun.y, 0, glare ? sun.k : 0);
    (u.uSunCol.value as THREE.Color).copy(sun.col);
    u.uSunDisc.value = sun.disc;
    u.uAAMix.value = q.fxaa ? 1 : 0.75;
    u.uGlareK.value = this.glareK; u.uToe.value = this.toe; u.uSharp.value = sharp;
    u.tAO.value = aoOn ? this.aoB!.texture : null; u.uAOK.value = this.ao.k; u.uGrade.value = this.grade;
    // ~1,1 px de corrimiento en las esquinas, a cualquier resolución
    u.uCA.value = this.caK * 2.2 / h;
    (u.uVeil.value as THREE.Vector3).set(this.veil.x, this.veil.y, veilOn ? this.veil.k : 0);
    (u.uVeilCol.value as THREE.Color).copy(this.veil.col);
    u.tShaft.value = shaftsOn ? this.shaftA!.texture : null;
    // (con la visibilidad del sol: si un parante lo tapa del todo, quedan sólo los rayos del cielo brillante alrededor)
    u.uShaftK.value = shaftsOn ? this.shaftK * sun.k : 0;
    this.quad.material = this.comp;
    r.setRenderTarget(null);
    r.setViewport(0, 0, vw, vh);
    r.render(this.quadScene, this.quadCam);
    r.autoClear = auto;
  }
}

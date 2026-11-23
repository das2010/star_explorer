// Planetas y lunas procedurales en la GPU: la superficie se calcula por píxel con ruido 3D sobre la esfera, así que
// tiene detalle a cualquier distancia (también con el telescopio) y no cuesta CPU ni memoria de texturas.
// Marco del objeto: +Y = polo de rotación; +X = meridiano 0 (cara hacia el cuerpo padre en los acoplados por marea).
import * as THREE from 'three';
import type { BodyDef } from '../universe/system.ts';

type Kind = 0 | 1 | 2;   // 0 rocoso · 1 helado · 2 gaseoso
interface Look {
  kind: Kind;
  c: [number, number, number][];      // paleta (4 colores, lineales 0–1)
  craters: number;                     // intensidad de cráteres
  caps: number;                        // latitud (sen) de los casquetes polares; 2 = sin casquetes
  bands: number;                       // gaseosos: número de bandas
  contrast: number;                    // gaseosos: contraste entre bandas
  storms: number;                      // gaseosos: cantidad de tormentas ovaladas
  lineae: number;                      // helados: fracturas
  south: number;                       // helados: rayas de tigre en el polo sur
  bump: number;                        // relieve
  atmo: [number, number, number] | null;   // color de la atmósfera
  atmoK: number;                       // intensidad / espesor de la atmósfera
  seed: number;
}

const hex = (h: number): [number, number, number] => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };

/** Aspecto de cada mundo según el escenario (composición, albedo, atmósfera). */
function lookFor(b: BodyDef): Look {
  const seed = [...b.id].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) % 997, 7) / 97;
  const base: Look = { kind: 0, c: [hex(0x6b625a), hex(0x8a7f74), hex(0x4a443f), hex(0xb8ada0)], craters: 1, caps: 2, bands: 0, contrast: 0, storms: 0, lineae: 0, south: 0, bump: 1, atmo: null, atmoK: 0, seed };
  switch (b.id) {
    case 'ascua':   // basalto muy oscuro con mares de lava antigua y cráteres de rayos claros
      return { ...base, c: [hex(0x2a2725), hex(0x403a35), hex(0x1a1817), hex(0x7a7068)], craters: 1.1, bump: 1.2 };
    case 'ceniza':  // regolito gris ceniza, casquetes de CO₂ y bruma tenue en el limbo
      return { ...base, c: [hex(0x7d7266), hex(0x9c9083), hex(0x5a5148), hex(0xc9bdaf)], craters: 0.8, caps: 0.9, bump: 1.0, atmo: hex(0xd6b48a), atmoK: 0.55 };
    case 'tizon':   // silicatos y hierro: roca oxidada, rojiza
      return { ...base, c: [hex(0x5e3a2a), hex(0x7d4e36), hex(0x3a2419), hex(0xa8735a)], craters: 0.9, bump: 1.1 };
    case 'ambar':   // hielo de agua muy brillante con fracturas rojizas y rayas de tigre azuladas en el polo sur
      return { ...base, kind: 1, c: [hex(0xe9eef2), hex(0xd4dde4), hex(0xa88e78), hex(0x9fc4dc)], craters: 0.25, lineae: 1, south: 1, bump: 0.7 };
    case 'plomo':   // hielo sucio con tolinas: oscuro, cráteres con eyecciones claras
      return { ...base, kind: 1, c: [hex(0x6d6158), hex(0x8b7d70), hex(0x4f4038), hex(0xcfc4b8)], craters: 1.2, lineae: 0, bump: 1.0 };
    case 'bruma':   // gigante de H₂/He/NH₃ con neblina: bandas crema y ocre de bajo contraste
      return { ...base, kind: 2, c: [hex(0xd9c7a6), hex(0xb8956a), hex(0xeee2c8), hex(0x9c6f4a)], bands: 15, contrast: 0.55, storms: 3, bump: 0, atmo: hex(0xf2deb8), atmoK: 0.55 };
    case 'cierzo':  // gigante con metano: cian pálido, bandas suaves y tormentas blancas
      return { ...base, kind: 2, c: [hex(0x9fc9d6), hex(0x7fb0c4), hex(0xcfe6ec), hex(0x5f8fa8)], bands: 11, contrast: 0.35, storms: 2, bump: 0, atmo: hex(0xa8e0f0), atmoK: 0.6 };
  }
  const gas = b.mass > 5e25, icy = b.surface.composition.some(s => s.includes('hielo'));
  if (gas) return { ...base, kind: 2, c: [hex(0xd0bfa0), hex(0xa88a64), hex(0xe8dcc4), hex(0x8a6a4a)], bands: 13, contrast: 0.5, storms: 2, bump: 0, atmo: hex(0xeedcc0), atmoK: 0.9 };
  if (icy) return { ...base, kind: 1, c: [hex(0xdfe6ea), hex(0xc7d0d6), hex(0x9a8a7a), hex(0xffffff)], craters: 0.6, lineae: 0.6 };
  return base;
}

const NOISE = /* glsl */`
vec3 mod289(vec3 x){return x - floor(x*(1.0/289.0))*289.0;}
vec4 mod289(vec4 x){return x - floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+1.0)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159 - 0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C = vec2(1.0/6.0, 1.0/3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(i.z + vec4(0.0, i1.z, i2.z, 1.0)) + i.y + vec4(0.0, i1.y, i2.y, 1.0)) + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0)*2.0 + 1.0;
  vec4 s1 = floor(b1)*2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw*sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw*sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0,p0), dot(p1,p1), dot(p2,p2), dot(p3,p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0,x0), dot(x1,x1), dot(x2,x2), dot(x3,x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m*m, vec4(dot(p0,x0), dot(p1,x1), dot(p2,x2), dot(p3,x3)));
}
float fbm(vec3 p, int oct){ float a = 0.5, s = 0.0; for (int i = 0; i < 8; i++){ if (i >= oct) break; s += a * snoise(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= 0.5; } return s; }
float ridged(vec3 p, int oct){ float a = 0.5, s = 0.0; for (int i = 0; i < 8; i++){ if (i >= oct) break; float n = 1.0 - abs(snoise(p)); s += a * n * n; p = p * 2.07 + vec3(4.1, 1.3, 7.7); a *= 0.5; } return s; }
vec3 hash3(vec3 p){ p = vec3(dot(p, vec3(127.1, 311.7, 74.7)), dot(p, vec3(269.5, 183.3, 246.1)), dot(p, vec3(113.5, 271.9, 124.6))); return fract(sin(p) * 43758.5453); }
// cráteres (celdas de Worley) con la forma de los reales: piso plano, pared empinada, borde agudo levantado, pico
// central en los grandes, manto de eyecta claro y, en los más jóvenes, rayos que salen del borde.
// Devuelve (altura en unidades de celda, brillo de eyecta, rayos); la altura se divide por freq al usarla (pendientes
// iguales en todas las escalas: profundidad ≈ 1/5 del diámetro, como en la Luna)
vec3 craters(vec3 p, float freq, float density, float rayK){
  vec3 q = p * freq, i = floor(q), f = fract(q);
  float h = 0.0, ej = 0.0, ray = 0.0;
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 o = vec3(float(x), float(y), float(z));
    // rendimiento: primero sólo la componente que decide si hay cráter (el mismo valor que hash3(...).y)
    if (fract(sin(dot(i + o, vec3(269.5, 183.3, 246.1))) * 43758.5453) > density) continue;
    vec3 r = hash3(i + o);
    float rad = 0.12 + 0.36 * r.x * r.x * r.x;           // muchos chicos, pocos grandes
    float age = 0.25 + 0.75 * r.z * r.z;                   // 1 = fresco y nítido · 0,25 = viejo, erosionado y relleno
    vec3 d3 = f - o - r;
    float dl = length(d3);
    if (dl > rad * 2.7 && (rayK == 0.0 || r.z <= 0.9)) continue;   // fuera de su eyecta: no aporta nada
    float t = dl / rad;
    if (t < 1.0) h += mix(-0.42, 0.0, smoothstep(0.45, 1.0, t)) * rad * age;
    h += rad * 0.16 * age * exp(-pow((t - 1.0) * 6.0, 2.0));
    if (rad > 0.3) h += rad * 0.14 * age * exp(-t * t * 70.0);
    ej += (1.0 - smoothstep(1.05, 2.6, t)) * step(1.0, t) * rad * age * age;
    if (rayK > 0.0 && r.z > 0.9) {
      float s = snoise(normalize(d3) * 7.0 + r * 31.0);
      ray += smoothstep(0.35, 0.8, s) * step(1.0, t) * exp(-(t - 1.0) * 0.5) * (1.0 - smoothstep(0.8, 1.35, length(d3))) * rayK;
    }
  }
  return vec3(h, ej, ray);
}
`;

const VERT = /* glsl */`
#include <common>
#include <logdepthbuf_pars_vertex>
#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
uniform float logDepthBufFC;
#endif
varying vec3 vObj; varying vec3 vNw; varying vec3 vPw; varying float vScale;
void main(){
  vObj = normalize(position);
  vScale = length(modelMatrix[0].xyz);   // radio del cuerpo en unidades de la escena (relieve en unidades reales)
  vNw = normalize(mat3(modelMatrix) * normal);
  vec4 pw = modelMatrix * vec4(position, 1.0); vPw = pw.xyz;
  gl_Position = projectionMatrix * viewMatrix * pw;
  #include <logdepthbuf_vertex>
  #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
  // profundidad logarítmica calculada en el vértice: el sombreador de la superficie no escribe gl_FragDepth y la GPU
  // puede descartar por profundidad antes de sombrear (lo que tapa la cabina o la nave no se calcula). La esfera está
  // muy subdividida y lejos de todo lo demás: el error de interpolar el logaritmo no se nota. (La atmósfera, que usa
  // este mismo vértice, sigue escribiendo la profundidad en el fragmento: el mismo valor.)
  gl_Position.z = (log2(max(1e-6, 1.0 + gl_Position.w)) * logDepthBufFC - 1.0) * gl_Position.w;
  #endif
}`;

const FRAG = /* glsl */`
#include <common>
uniform int uKind; uniform vec3 uC0, uC1, uC2, uC3;
uniform float uCraters, uCaps, uBands, uContrast, uStorms, uLineae, uSouth, uBump, uSeed, uTime;
uniform vec3 uSun; uniform vec3 uSunCol; uniform vec3 uFillDir; uniform vec3 uFillCol;
uniform vec3 uAtmo; uniform float uAtmoK;
varying vec3 vObj; varying vec3 vNw; varying vec3 vPw; varying float vScale;
${NOISE}
// normal perturbada por la derivada en pantalla de la altura (relieve sin mapa de normales)
vec3 bumpNormal(vec3 n, float h, float k){
  vec3 dpx = dFdx(vPw), dpy = dFdy(vPw);
  float dhx = dFdx(h), dhy = dFdy(h);
  vec3 r1 = cross(dpy, n), r2 = cross(n, dpx);
  float det = dot(dpx, r1);
  vec3 g = sign(det) * (dhx * r1 + dhy * r2);
  return normalize(abs(det) * n - k * g);
}
void main(){
  vec3 p = normalize(vObj);
  vec3 sp = p + vec3(uSeed, uSeed * 1.7, uSeed * 0.3);
  // rendimiento: el lado nocturno sin luz de relleno se ve negro; no hace falta calcular su superficie (más allá de
  // la franja de crepúsculo, que termina en −0,14). Es la mitad del disco en fase 90° y el shader es el más caro.
  if (dot(normalize(vNw), normalize(uSun)) < -0.2 && uFillCol.r + uFillCol.g + uFillCol.b < 1e-4) {
    gl_FragColor = vec4(uC0 * 0.006, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }
  float lat = asin(clamp(p.y, -1.0, 1.0));
  vec3 col; float h = 0.0; float zone = 0.5;
  if (uKind == 2) {
    // gaseoso: bandas zonales deformadas por turbulencia; los vientos arrastran cada latitud a distinta velocidad
    float lon = atan(p.z, p.x) + uTime * (0.6 * sin(lat * 6.0) + 0.25 * sin(lat * 13.0));
    vec3 q = vec3(cos(lat) * cos(lon), sin(lat), cos(lat) * sin(lon));
    float w = fbm(q * vec3(1.8, 9.0, 1.8) + uSeed, 5);
    float bl = lat + w * 0.035;                                        // la turbulencia ondula los bordes de las bandas
    float band = 0.6 * sin(bl * uBands + uSeed) + 0.4 * snoise(vec3(bl * uBands * 0.55, uSeed, 0.0));
    float fine = fbm(q * vec3(5.0, 34.0, 5.0) + vec3(w * 0.8, 0.0, w * 0.8), 5);   // vetas estiradas en longitud
    float t = 0.5 + 0.5 * band; zone = t;
    col = mix(uC0, uC1, smoothstep(0.25, 0.75, t) * uContrast + (1.0 - uContrast) * 0.5);
    col = mix(col, uC2, smoothstep(0.3, 0.9, fine * 0.7 + 0.45 * band) * 0.35);
    col = mix(col, uC3, smoothstep(0.45, 0.95, -band * 0.7 + fine * 0.4) * 0.3 * uContrast);
    // tormentas ovaladas con remolino
    for (int k = 0; k < 4; k++) {
      if (float(k) >= uStorms) break;
      float sl = (hash3(vec3(float(k), uSeed, 2.0)).x - 0.5) * 1.6, slon = hash3(vec3(float(k), uSeed, 5.0)).y * 6.2832;
      vec2 d = vec2(atan(sin(lon - slon), cos(lon - slon)) * cos(lat) * 0.55, lat - sl);
      float r = length(d * vec2(1.0, 1.7));
      float sz = 0.06 + 0.06 * hash3(vec3(float(k), uSeed, 9.0)).z;
      if (r > sz + 0.02) continue;   // rendimiento: lejos del óvalo el remolino no cambia nada (|remolino| × 0,015 < 0,014)
      float swirl = fbm(vec3(d * 30.0, float(k)) + vec3(atan(d.y, d.x) * 2.0 + r * 40.0, 0.0, 0.0), 3);
      float m = smoothstep(sz, sz * 0.5, r + swirl * 0.015);
      col = mix(col, k == 0 ? uC3 * 1.1 : uC2 * 1.05, m * 0.85);
    }
    // festones: plumas oscuras azuladas en el borde entre zona y cinturón, arrastradas por el viento
    float edge = 1.0 - abs(sin(bl * uBands + uSeed));
    float fest = edge > 0.78 ? smoothstep(0.78, 0.98, edge) * smoothstep(0.1, 0.6, fbm(q * vec3(10.0, 26.0, 10.0) + vec3(w * 2.0, 0.0, 0.0), 3)) : 0.0;
    col = mix(col, col * vec3(0.62, 0.68, 0.8), fest * 0.45 * uContrast);
    // remolinos chicos: óvalos claros dispersos entre las bandas
    float ed = snoise(q * vec3(38.0, 70.0, 38.0) + uSeed * 3.0);
    col = mix(col, uC2 * 1.06, smoothstep(0.82, 0.97, ed) * 0.3);
    // polos más oscuros y con una capucha de neblina gris azulada
    col *= mix(1.0, 0.72, smoothstep(0.75, 1.0, abs(p.y)));
    col = mix(col, mix(uC1, vec3(0.55, 0.62, 0.72), 0.5), smoothstep(0.8, 0.97, abs(p.y)) * 0.35);
  } else {
    // sólidos: regiones claras y oscuras de gran escala, relieve fractal y cráteres en tres escalas (altura en radios)
    float big = fbm(sp * 1.6, 4);
    float rel = fbm(sp * 4.0, 6) * 0.5 + ridged(sp * 2.5, 5) * 0.25;
    vec3 c1 = craters(sp, 4.0, 0.3 * uCraters, 1.0), c2 = craters(sp + 3.0, 11.0, 0.32 * uCraters, 0.6), c3 = craters(sp + 7.0, 30.0, 0.4 * uCraters, 0.0);
    h = rel * 0.006 + (c1.x / 4.0 + c2.x / 11.0 + c3.x / 30.0) * uCraters;
    float ej = (c1.y * 0.5 + c2.y * 0.35) * uCraters;
    float rays = (c1.z + c2.z * 0.6) * uCraters;
    // detalle fino que aparece sólo cuando la pantalla lo resuelve (cerca o con el telescopio): cráteres chicos y rugosidad
    float px = length(fwidth(p));
    float wD = 1.0 - smoothstep(0.0006, 0.0025, px);   // sólo cuando un píxel es más chico que los detalles (sin ruido de muestreo)
    float fineCol = 0.0;
    if (wD > 0.001) {
      vec3 c4 = craters(sp + 11.0, 90.0, 0.2 * uCraters, 0.0);
      float fine = fbm(sp * 120.0, 2);
      h += wD * (fine * 0.0006 + c4.x / 90.0 * 0.6 * uCraters);
      fineCol = wD * (fine * 0.05 + c4.y * 0.25 * uCraters);
    }
    col = mix(uC2, uC0, smoothstep(-0.35, 0.25, big));
    col = mix(col, uC1, smoothstep(0.0, 0.6, rel + big * 0.3) * 0.6);
    col = mix(col, uC3, clamp(ej * 0.7, 0.0, 0.45));
    col *= 0.94 + 0.12 * smoothstep(-0.004, 0.004, h);   // el color apenas cambia con la altura: los cráteres se leen por el relieve
    if (uKind == 1) {
      // hielo: casi todo claro; las manchas oscuras grandes se reducen a terreno caótico pequeño
      col = mix(uC0, uC1, smoothstep(-0.2, 0.4, big) * 0.6);
      col = mix(col, uC2, smoothstep(0.55, 0.75, fbm(sp * 7.0, 4)) * 0.35 * uLineae);
      col = mix(col, uC3, clamp(ej * 0.7, 0.0, 0.5));
      // lineae: arcos largos (círculos máximos ondulados) con ancho propio, tramos que se desvanecen y se retoman,
      // centro oscuro rojizo entre dos crestas claras (como las bandas dobles de Europa) y un halo tenue
      float lines = 0.0, halo = 0.0, ridges = 0.0;
      for (int k = 0; k < 12; k++) {
        vec3 nk = normalize(hash3(vec3(float(k), uSeed, 1.0)) * 2.0 - 1.0);
        float off = (hash3(vec3(float(k), uSeed, 3.0)).x - 0.5) * 0.9;
        if (abs(dot(p, nk) - off) > 0.07) continue;   // rendimiento: lejos del arco (halo 0,03 + ondulación ≤ 0,035) no aporta
        float d = abs(dot(p, nk) - off + 0.035 * snoise(p * 4.0 + float(k)));
        float seg = smoothstep(-0.25, 0.3, snoise(p * 2.2 + float(k) * 3.1));
        float wk = 0.002 + 0.0035 * hash3(vec3(float(k), uSeed, 7.0)).x;
        lines = max(lines, (1.0 - smoothstep(wk * 0.3, wk, d)) * seg);
        ridges = max(ridges, smoothstep(wk * 0.8, wk * 1.3, d) * (1.0 - smoothstep(wk * 1.5, wk * 2.4, d)) * seg);
        halo = max(halo, (1.0 - smoothstep(0.0, 0.03, d)) * seg);
      }
      col = mix(col, uC2, (lines * 0.78 + halo * 0.12) * uLineae);
      col = mix(col, uC0 * 1.04, ridges * 0.35 * uLineae);
      h += (ridges * 0.0012 - lines * 0.0006) * uLineae;
      float southK = smoothstep(-0.82, -0.95, p.y) * uSouth;
      float stripes = smoothstep(0.75, 0.95, sin(atan(p.z, p.x) * 2.0 + p.y * 40.0 + fbm(sp * 6.0, 3) * 2.0)) * southK;
      col = mix(col, uC3, stripes * 0.9 + southK * 0.25);
      h -= stripes * 0.0015;
    }
    // meteorización espacial: el terreno maduro se oscurece y enrojece, el fresco queda más claro y azulado; manchas
    // finas de albedo, rayos claros de los cráteres jóvenes y el detalle fino cuando se resuelve
    col *= 0.93 + 0.14 * smoothstep(-0.5, 0.5, fbm(sp * 22.0, 2));
    col *= mix(vec3(1.0), vec3(0.95, 0.985, 1.05), smoothstep(0.15, 0.7, snoise(sp * 3.0 + 5.0) * 0.5) * 0.8);
    col = mix(col, uC3 * 1.08, clamp(rays, 0.0, 1.0) * 0.45);
    col *= 1.0 + fineCol;
    // casquetes polares (sólo en los mundos que los tienen: el ruido del borde no se calcula en los demás)
    if (uCaps < 1.5) {
      float capEdge = uCaps + 0.04 * fbm(sp * 9.0, 4);
      float cap = smoothstep(capEdge, capEdge + 0.03, abs(p.y));
      col = mix(col, vec3(0.86, 0.87, 0.88), cap * 0.8);
    }
  }
  vec3 ng = normalize(vNw), n = ng;
  if (uBump > 0.0) n = bumpNormal(n, h * vScale, uBump);   // pendientes reales: altura en unidades de la escena
  vec3 L = normalize(uSun), V = normalize(cameraPosition - vPw);
  float ndl = dot(n, L), ndv = max(0.0, dot(ng, V));
  float diff; vec3 extra = vec3(0.0);
  if (uKind == 2) {
    // limbo oscurecido (Minnaert): las zonas (nubes altas y claras) se oscurecen menos hacia el borde que los cinturones
    float nl = max(0.0, dot(ng, L));
    diff = pow(nl, 0.9) * pow(max(ndv, 1e-3), mix(0.36, 0.2, zone)) + 0.04 * smoothstep(-0.15, 0.1, dot(ng, L));
  } else {
    // regolito: Lommel-Seeliger mezclado con Lambert según la fase (disco "plano" cerca de la oposición, como la Luna
    // llena) y oleada de oposición por ocultamiento de sombras; el hielo, más lambertiano, con un terminador apenas
    // suavizado (luz que se difunde en la capa) y un brillo especular débil
    float mu0 = max(0.0, uKind == 1 ? (ndl + 0.05) / 1.05 : ndl), mu = max(0.02, dot(n, V));
    float g = acos(clamp(dot(L, V), -1.0, 1.0));
    float Lk = (uKind == 1 ? 0.5 : 1.0) * mix(1.0, 0.25, smoothstep(0.0, 2.4, g));
    diff = mu0 * (2.0 * Lk / (mu0 + mu) + (1.0 - Lk)) * 0.75;   // ≈ mismo brillo medio del disco que el Lambert anterior
    diff *= 1.0 + (uKind == 1 ? 0.2 : 0.35) * exp(-g / 0.07);
    if (uKind == 1) extra = uSunCol * pow(max(0.0, dot(normalize(mix(ng, n, 0.35)), normalize(L + V))), 60.0) * 0.12 * step(0.0, ndl);
    // autosombra del globo: pasado el terminador el terreno queda detrás del horizonte aunque la pendiente local mire al
    // sol. Sólo lo alto (bordes de cráteres grandes, picos) alcanza a tomar luz, tanto más allá cuanto más se eleva
    // (≈ √(2h) rad). Antes cada microcráter del lado nocturno brillaba: una franja de puntos sueltos junto a la sombra.
    float horizon = smoothstep(-0.035, 0.03, dot(ng, L) + max(h, 0.0) * 8.0);
    diff *= horizon; extra *= horizon;
  }
  vec3 light = uSunCol * diff;
  if (uAtmoK > 0.0) {
    // atmósfera: la luz rasante del terminador llega enrojecida y más allá queda una franja de crepúsculo
    float s = dot(ng, L);
    light *= mix(vec3(1.0), vec3(1.0, 0.72, 0.5), (1.0 - smoothstep(0.0, 0.25, s)) * min(1.0, uAtmoK) * 0.6);
    light += uSunCol * uAtmo * smoothstep(-0.14, 0.0, s) * (1.0 - smoothstep(0.0, 0.2, s)) * uAtmoK * 0.035;
  }
  light += uFillCol * max(0.0, dot(ng, normalize(uFillDir))) + vec3(0.006);
  gl_FragColor = vec4(col * light + extra, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const ATMO_FRAG = /* glsl */`
#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 uColor; uniform float uK; uniform vec3 uSun;
varying vec3 vObj; varying vec3 vNw; varying vec3 vPw; varying float vScale;
void main(){
  #include <logdepthbuf_fragment>
  vec3 n = normalize(vNw), V = normalize(cameraPosition - vPw), L = normalize(uSun);
  float mu = abs(dot(n, V));
  // espesor óptico del camino visual por la capa: tenue de frente (velo leve sobre el disco), denso en el limbo
  float tau = uK * 0.3 / (mu + 0.06);
  float a = 1.0 - exp(-tau);
  float s = dot(n, L);
  float lit = smoothstep(-0.25, 0.35, s);
  float fwd = pow(max(0.0, dot(V, -L)), 8.0) * 1.1;          // dispersión hacia adelante a contraluz
  // cerca del terminador la luz atraviesa más aire: el limbo se enrojece (atardecer visto desde afuera)
  vec3 c = mix(uColor, uColor * vec3(1.15, 0.62, 0.38), (1.0 - smoothstep(-0.1, 0.35, s)) * lit);
  a = clamp(a * (lit + fwd), 0.0, 1.0);
  gl_FragColor = vec4(c * a, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** Color de la luz que refleja el cuerpo (su paleta promedio, normalizada): tiñe el brillo planetario sobre la nave,
 *  la estación y las lunas (antes era un tono fijo). */
const shineCache = new Map<string, [number, number, number]>();
export function shineColor(b: BodyDef): [number, number, number] {
  let c = shineCache.get(b.id);
  if (!c) {
    const L = lookFor(b), w = [0.4, 0.3, 0.2, 0.1];
    const s = [0, 1, 2].map(k => L.c.reduce((acc, cc, i) => acc + cc[k] * w[i], 0));
    const m = Math.max(s[0], s[1], s[2], 1e-6);
    c = [s[0] / m, s[1] / m, s[2] / m]; shineCache.set(b.id, c);
  }
  return c;
}

export interface PlanetVisual {
  mesh: THREE.Mesh;
  /** sunDir: dirección del cuerpo a su estrella (mundo) · sunCol: color×intensidad · fill: luz del planeta padre (lunas). */
  update(sunDir: THREE.Vector3, sunCol: THREE.Color, t: number, fillDir?: THREE.Vector3, fillCol?: THREE.Color): void;
}

export function buildPlanet(b: BodyDef): PlanetVisual {
  const L = lookFor(b);
  const uniforms = {
    uKind: { value: L.kind }, uC0: { value: new THREE.Vector3(...L.c[0]) }, uC1: { value: new THREE.Vector3(...L.c[1]) }, uC2: { value: new THREE.Vector3(...L.c[2]) }, uC3: { value: new THREE.Vector3(...L.c[3]) },
    uCraters: { value: L.craters }, uCaps: { value: L.caps }, uBands: { value: L.bands }, uContrast: { value: L.contrast }, uStorms: { value: L.storms },
    uLineae: { value: L.lineae }, uSouth: { value: L.south }, uBump: { value: L.bump }, uSeed: { value: L.seed }, uTime: { value: 0 },
    uSun: { value: new THREE.Vector3(1, 0, 0) }, uSunCol: { value: new THREE.Color(1, 1, 1) }, uFillDir: { value: new THREE.Vector3(0, 1, 0) }, uFillCol: { value: new THREE.Color(0, 0, 0) },
    uAtmo: { value: new THREE.Vector3(...(L.atmo ?? [0, 0, 0])) }, uAtmoK: { value: L.atmo ? L.atmoK : 0 },
  };
  const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 160, 80), mat);
  let atmoU: { uColor: { value: THREE.Color }; uK: { value: number }; uSun: { value: THREE.Vector3 } } | null = null;
  if (L.atmo) {
    atmoU = { uColor: { value: new THREE.Color(...L.atmo) }, uK: { value: L.atmoK }, uSun: { value: new THREE.Vector3(1, 0, 0) } };
    const am = new THREE.ShaderMaterial({ uniforms: atmoU, vertexShader: VERT, fragmentShader: ATMO_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const atmo = new THREE.Mesh(new THREE.SphereGeometry(L.kind === 2 ? 1.025 : 1.012, 96, 48), am);
    mesh.add(atmo);
  }
  const rotP = b.surface.rotationPeriod;
  return {
    mesh,
    update(sunDir, sunCol, t, fillDir, fillCol) {
      uniforms.uSun.value.copy(sunDir);
      uniforms.uSunCol.value.copy(sunCol);
      // los gaseosos: los vientos zonales deforman las bandas despacio (tiempo de simulación comprimido)
      uniforms.uTime.value = L.kind === 2 && rotP ? ((t / rotP) % 1000) * 0.02 : 0;
      if (fillDir && fillCol) { uniforms.uFillDir.value.copy(fillDir); uniforms.uFillCol.value.copy(fillCol); }
      if (atmoU) atmoU.uSun.value.copy(sunDir);
    },
  };
}

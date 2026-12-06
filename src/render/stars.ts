// Estrellas en la GPU: la superficie se calcula por píxel según el tipo espectral.
// · Oscurecimiento del limbo: más fuerte en las frías y en el azul (el borde se ve más rojo y oscuro), casi nulo en las
//   enanas blancas y débil en las calientes.
// · Granulación: células de convección claras con bordes oscuros. Finas en las de secuencia principal (se resuelven
//   sólo de cerca), enormes y pocas en las gigantes, ausentes en las de envoltura radiativa (A, B, O).
// · Manchas (umbra y penumbra) en cinturones de actividad, con fáculas claras cerca del limbo: pocas en el Sol, muchas
//   y extensas en las enanas rojas, ninguna en las calientes. Rotan con rotación diferencial.
// · Enanas marrones: bandas de nubes, como un gigante gaseoso que brilla rojo oscuro.
// La semilla es la de la estrella: cada una tiene su propio patrón de manchas y su nivel de actividad.
import * as THREE from 'three';
import { sphereLod } from './planets.ts';
import type { BodyDef } from '../universe/system.ts';
import { stellarFromSpectral, blackbodyRGB } from '../universe/stellar.ts';

const GLSL = /* glsl */`
vec3 hash3(vec3 p){ p = vec3(dot(p, vec3(127.1, 311.7, 74.7)), dot(p, vec3(269.5, 183.3, 246.1)), dot(p, vec3(113.5, 271.9, 124.6))); return fract(sin(p) * 43758.5453); }
float vnoise(vec3 p){
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  float n000 = hash3(i).x, n100 = hash3(i + vec3(1,0,0)).x, n010 = hash3(i + vec3(0,1,0)).x, n110 = hash3(i + vec3(1,1,0)).x;
  float n001 = hash3(i + vec3(0,0,1)).x, n101 = hash3(i + vec3(1,0,1)).x, n011 = hash3(i + vec3(0,1,1)).x, n111 = hash3(i + vec3(1,1,1)).x;
  return mix(mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y), mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y), f.z) * 2.0 - 1.0;
}
float fbm(vec3 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++){ s += a * vnoise(p); p = p * 2.03 + 1.7; a *= 0.5; } return s; }
// células de convección (Worley): 1 en el centro de la célula, 0 en los bordes (los canales oscuros)
float granules(vec3 q){
  vec3 i = floor(q), f = fract(q); float d1 = 8.0, d2 = 8.0;
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 o = vec3(float(x), float(y), float(z)); float d = length(f - o - hash3(i + o));
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
  }
  return smoothstep(0.0, 0.32, d2 - d1);
}
`;

const VERT = /* glsl */`
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vObj; varying vec3 vNw; varying vec3 vPw;
void main(){
  vObj = normalize(position);
  vNw = normalize(mat3(modelMatrix) * normal);
  vec4 pw = modelMatrix * vec4(position, 1.0); vPw = pw.xyz;
  gl_Position = projectionMatrix * viewMatrix * pw;
  #include <logdepthbuf_vertex>
}`;

const FRAG = /* glsl */`
#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 uColor; uniform float uBright, uLimb, uGran, uGranScale, uSpots, uSpotLat, uSpotSize, uFaculae, uBands, uSeed, uTime, uEvo;
varying vec3 vObj; varying vec3 vNw; varying vec3 vPw;
${GLSL}
void main(){
  #include <logdepthbuf_fragment>
  vec3 p = normalize(vObj);
  float mu = max(0.0, dot(normalize(vNw), normalize(cameraPosition - vPw)));
  float lat = asin(clamp(p.y, -1.0, 1.0));
  // rotación diferencial: el ecuador gira más rápido que los polos (como el Sol: 25 d en el ecuador, ≈ 34 d cerca del polo)
  float lon = atan(p.z, p.x) - uTime * 6.2832 * (1.0 - 0.25 * sin(lat) * sin(lat));
  vec3 q = vec3(cos(lat) * cos(lon), p.y, cos(lat) * sin(lon));
  float I = 1.0;
  vec3 tint = vec3(1.0);
  // granulación (se desvanece cuando un píxel cubre muchas células: no hay ruido de muestreo de lejos)
  if (uGran > 0.0) {
    float px = length(fwidth(q * uGranScale));
    float w = 1.0 - smoothstep(0.07, 0.22, px);   // sólo con varios píxeles por célula: a menos, puntos claros sueltos
    // las células nacen y mueren (≈ 10 min las granulares, ≈ 1 día la red de supergranulación): el ruido avanza en una
    // cuarta coordenada simulada (corrimiento lento en z)
    float g = granules(q * uGranScale + uSeed + vec3(0.0, 0.0, uEvo * 0.37));
    // red de supergranulación (células ≈ 30 veces mayores, con bordes claros: la red cromosférica que se ve en las fotos
    // filtradas) y manchado general; son las que dan textura al disco visto desde lejos
    float sgs = uGranScale * 0.16;
    float pxs = length(fwidth(q * sgs));
    float ws = 1.0 - smoothstep(0.1, 0.35, pxs);
    float net = 1.0 - granules(q * sgs + uSeed * 2.0 + vec3(0.0, 0.0, uEvo * 0.004));
    float sg = fbm(q * sgs * 1.2 + uSeed * 3.0 + vec3(0.0, uEvo * 0.003, 0.0));
    // mesogranulación: el moteado intermedio que queda cuando los gránulos ya no se resuelven (lo que da al disco visto
    // a unos pocos grados su textura de plasma, sin ruido de muestreo: se apaga con menos de ≈ 3 px por mota)
    float msc = uGranScale * 0.42;
    float wm = (1.0 - smoothstep(0.12, 0.35, length(fwidth(q * msc)))) * (1.0 - 0.7 * w);
    float meso = fbm(q * msc + uSeed * 5.0 + vec3(uEvo * 0.02, 0.0, 0.0));
    I *= 1.0 + uGran * ((g - 0.62) * w + 2.4 * (sg * 0.35 + (net - 0.45) * 0.5 * ws) + 2.2 * meso * wm);
  }
  // bandas de nubes de las enanas marrones
  if (uBands > 0.0) {
    float b = sin(lat * uBands + fbm(q * vec3(2.0, 10.0, 2.0) + uSeed) * 1.5);
    I *= 0.82 + 0.22 * b;
    tint *= mix(vec3(1.0), vec3(1.15, 0.8, 1.05), 0.5 + 0.5 * b);
  }
  // manchas en grupos, en los cinturones de actividad de los dos hemisferios, con fáculas alrededor
  float fac = 0.0;
  // (los ruidos de borde se calculan una vez fuera de los lazos: dentro, el compilador de D3D los desenrollaba 72 veces
  // y la compilación del sombreador tardaba tanto que el navegador podía perder el contexto de WebGL)
  float facN = uSpots > 0.0 ? fbm(q * 40.0) : 0.0, penN = uSpots > 0.0 ? fbm(q * 120.0) : 0.0;
  for (int k = 0; k < 18; k++) {
    if (float(k) >= uSpots) break;
    vec3 h = hash3(vec3(float(k), uSeed, 4.0));
    float slat = (h.x < 0.5 ? -1.0 : 1.0) * (0.12 + h.y * uSpotLat);
    float slon = h.z * 6.2832;
    vec3 c = vec3(cos(slat) * cos(slon), sin(slat), cos(slat) * sin(slon));
    float big = uSpotSize * (0.35 + 0.9 * pow(hash3(vec3(float(k), uSeed, 8.0)).x, 2.0));
    float dg = acos(clamp(dot(q, c), -1.0, 1.0));
    if (dg > big * 4.0) continue;
    fac = max(fac, (1.0 - smoothstep(big * 1.2, big * 3.8, dg)) * (0.6 + 0.4 * facN * (h.y < 0.5 ? 1.0 : -1.0)));
    // grupo: la mancha principal y dos menores detrás (en longitud), como los grupos bipolares
    for (int j = 0; j < 3; j++) {
      float off = float(j) * big * 1.6;
      vec3 cj = normalize(vec3(cos(slat) * cos(slon - off), sin(slat), cos(slat) * sin(slon - off)));
      float rj = big * (j == 0 ? 1.0 : 0.55 - 0.15 * float(j));
      float d = acos(clamp(dot(q, cj), -1.0, 1.0));
      float pen = 1.0 - smoothstep(rj * 0.85, rj, d + 0.06 * rj * penN);
      float umb = 1.0 - smoothstep(rj * 0.38, rj * 0.48, d);
      I *= 1.0 - pen * 0.32 - umb * 0.5;
      tint = mix(tint, vec3(1.1, 0.85, 0.7), umb * 0.6);
    }
  }
  // fáculas: más claras hacia el limbo (se ven donde el disco ya está oscurecido)
  I *= 1.0 + fac * uFaculae * pow(1.0 - mu, 1.5) * 0.6;
  // oscurecimiento del limbo, más fuerte en el azul que en el rojo (el borde se ve más rojo y oscuro): en el Sol el
  // borde queda en ≈ 45 % del centro en el rojo, ≈ 33 % en el verde y ≈ 20 % en el azul (Neckel y Labs); nunca negro
  vec3 edge = max(vec3(0.05), 1.0 - (uLimb / 0.62) * vec3(0.55, 0.67, 0.8));
  // (ley casi lineal en μ, como la observada: el degradé cruza todo el disco, no sólo el borde)
  vec3 limb = edge + (1.0 - edge) * pow(mu, 0.8);
  // color fotográfico: el de cuerpo negro saturado (las fotos del Sol con filtro lo muestran amarillo anaranjado; a
  // simple vista sería casi blanco y no tendría detalle)
  vec3 base = uColor; float lm = dot(base, vec3(0.3, 0.55, 0.15)); base = max(vec3(0.0), lm + (base - lm) * 4.5);
  vec3 col = base * tint * max(vec3(0.0), limb) * I * uBright;
  // curva propia por canal en lugar del mapeo fílmico con la exposición de la escena: con la exposición de la vista
  // externa (que sube para la nave en sombra) el ACES llevaba todo el disco a un beige lavado y sin degradé. Así el
  // disco resuelto queda con el centro amarillo casi blanco, el limbo naranja oscuro y el moteado visible, y la estrella
  // lejana (uBright alto) sigue saturando a un punto blanco apenas cálido.
  col = 1.0 - exp(-col * 14.0);
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

function seedOf(id: string) { let h = 2166136261; for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

export interface StarVisual { mesh: THREE.Mesh; update(t: number): void; setLod(diamPx: number): void }

/** Parámetros visibles de una estrella según su tipo (temperatura, clase) y su semilla. */
export function starLook(b: BodyDef) {
  const sp = stellarFromSpectral(b.spectral ?? '');
  const teff = b.teff ?? sp.teff;
  const cls = sp.cls === 'unknown' ? 'MS' : sp.cls;
  const seed = seedOf(b.id);
  const rnd = (k: number) => ((Math.imul(seed ^ (k * 0x9e3779b9), 2246822519) >>> 0) % 10000) / 10000;
  const activity = b.id === 'sol' ? 0.55 : 0.3 + 0.7 * rnd(1);   // nivel de actividad propio de la estrella
  // oscurecimiento del limbo (coeficiente lineal aproximado en el visible)
  let limb = teff < 4000 ? 0.78 : teff < 6500 ? 0.78 - (teff - 4000) / 2500 * 0.2 : teff < 10000 ? 0.5 : 0.35;
  let gran = teff < 7000 ? 0.16 : teff < 7800 ? 0.05 : 0;
  let granScale = 70, spots = 0, spotLat = 0.45, spotSize = 0.035, faculae = 1, bands = 0;
  if (teff < 6500) { spots = Math.round((teff < 4000 ? 12 : teff < 5300 ? 8 : 6) * activity); spotSize = teff < 4000 ? 0.09 : teff < 5300 ? 0.055 : 0.04; }
  if (teff < 4000) spotLat = 1.0;   // las enanas rojas tienen manchas también cerca de los polos
  if (cls === 'giant') { granScale = 5 + 3 * rnd(2); gran = 0.45; limb += 0.08; spots = 0; }
  if (cls === 'subgiant') { granScale = 30; gran *= 1.3; }
  if (cls === 'wd') { limb = 0.25; gran = 0; spots = 0; faculae = 0; }
  if (cls === 'bd') { limb = 0.55; gran = 0.05; granScale = 20; spots = 0; bands = 10 + Math.floor(8 * rnd(3)); }
  // período de rotación: el Sol 25,4 d; enanas rojas activas rápidas; gigantes lentas
  const rotDays = b.id === 'sol' ? 25.4 : cls === 'giant' ? 200 + 400 * rnd(4) : teff < 4000 ? 2 + 60 * rnd(4) : teff < 6500 ? 10 + 30 * rnd(4) : 1 + 3 * rnd(4);
  return { teff, cls, limb, gran, granScale, spots, spotLat, spotSize, faculae, bands, rotDays, seed: (seed % 997) / 7.3 };
}

export function buildStar(b: BodyDef): StarVisual {
  const L = starLook(b);
  const uniforms = {
    uColor: { value: new THREE.Vector3(...blackbodyRGB(L.teff)) }, uBright: { value: L.cls === 'bd' ? 0.22 : L.teff < 4000 ? 0.62 : 0.72 }, uLimb: { value: L.limb },
    uGran: { value: L.gran }, uGranScale: { value: L.granScale }, uSpots: { value: L.spots }, uSpotLat: { value: L.spotLat }, uSpotSize: { value: L.spotSize },
    uFaculae: { value: L.faculae }, uBands: { value: L.bands }, uSeed: { value: L.seed }, uTime: { value: 0 }, uEvo: { value: 0 },
  };
  const bright0 = uniforms.uBright.value;
  const mesh = new THREE.Mesh(sphereLod(1, 4000, 112), new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG, toneMapped: false }));
  return {
    mesh,
    update(t) {
      uniforms.uTime.value = (t / (L.rotDays * 86400)) % 1000;
      uniforms.uEvo.value = (t / 600) % 5000;   // vida de un gránulo ≈ 10 min
    },
    setLod(px) {
      const g = sphereLod(1, px, 112); if (mesh.geometry !== g) mesh.geometry = g;
      // disco grande en pantalla (muy cerca): exposición para el disco, que no se queme a un círculo blanco y se vean el
      // limbo, la red de supergranulación y las manchas; de lejos sigue siendo lo más brillante del cuadro
      // (el centro casi blanco amarillento, el limbo naranja oscuro: el degradé entero dentro del rango de la pantalla)
      // ya con 4–7 px de diámetro el disco se expone para que se vea como disco (centro casi blanco, limbo naranja
      // oscuro; el destello arranca en el limbo, ver StarCorona) y no como un punto quemado
      uniforms.uBright.value = bright0 * (1 - 0.66 * THREE.MathUtils.smoothstep(px, 3.5, 7)) * (1 - 0.55 * THREE.MathUtils.smoothstep(px, 20, 100));
    },
  };
}

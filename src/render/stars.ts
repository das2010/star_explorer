// Estrellas en la GPU: la superficie se calcula por píxel según el tipo espectral.
// · Oscurecimiento del limbo: más fuerte en las frías y en el azul (el borde se ve más rojo y oscuro), casi nulo en las
//   enanas blancas y débil en las calientes.
// · Granulación: células de convección claras con bordes oscuros, arrastradas y deformadas por un flujo lento (la
//   superficie es plasma que se mueve, no un mosaico fijo). Finas en las de secuencia principal (se resuelven sólo de
//   cerca), enormes y pocas en las gigantes, ausentes en las de envoltura radiativa (A, B, O).
// · Manchas (umbra y penumbra con filamentos radiales por los que el plasma sale hacia afuera, el flujo de Evershed) en
//   grupos bipolares con la inclinación de la ley de Joy, con fáculas claras cerca del limbo: pocas en el Sol, muchas y
//   extensas en las enanas rojas, ninguna en las calientes. Rotan con rotación diferencial.
// · Atmósfera magnética (StarAtmosphere): bucles coronales que salen de los pares de manchas, hechos de hebras por las
//   que corre el plasma; prominencias en cortina con hilos verticales por los que el plasma baja; la cromosfera rosada y
//   el bosque de espículas en el limbo; erupciones (cada región activa estalla de vez en cuando: los bucles se encienden
//   a blanco y aparecen dos cintas brillantes en la fotosfera) y prominencias que se desprenden y suben.
// · Enanas marrones: bandas de nubes, como un gigante gaseoso que brilla rojo oscuro.
// La semilla es la de la estrella: cada una tiene su propio patrón de manchas y su nivel de actividad.
import * as THREE from 'three';
import { sphereLod } from './planets.ts';
import type { BodyDef } from '../universe/system.ts';
import { stellarFromSpectral, blackbodyRGB } from '../universe/stellar.ts';

const MAX_SPOTS = 18, MAX_LOOPS = 24, MAX_PROMS = 4;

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
// gránulo con forma: bóveda clara en el centro (el plasma caliente que sube), canales oscuros finos donde baja, y cada
// célula con su propio brillo (unas jóvenes y brillantes, otras que se apagan o explotan en anillo)
float granule2(vec3 q){
  vec3 i = floor(q), f = fract(q); float d1 = 8.0, d2 = 8.0; vec3 id = vec3(0.0);
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 o = vec3(float(x), float(y), float(z)); vec3 c = i + o; float d = length(f - o - hash3(c));
    if (d < d1) { d2 = d1; d1 = d; id = c; } else if (d < d2) d2 = d;
  }
  vec3 hr = hash3(id + 17.0);
  float lane = smoothstep(0.0, 0.11, d2 - d1);
  float dome = 1.0 - smoothstep(0.0, 0.85, d1);
  float ring = hr.y > 0.85 ? 0.6 + 0.6 * smoothstep(0.15, 0.4, d1) : 1.0;   // granos que explotan: centro más oscuro
  return lane * (0.3 + 0.7 * dome * ring) * (0.6 + 0.55 * hr.x);
}
float h11(float n){ return fract(sin(n * 127.1) * 43758.5453); }
float n11(float x){ float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(h11(i), h11(i + 1.0), f); }
`;

// Bucles coronales y prominencias, en el espacio del objeto (radios estelares, la estrella en el origen). Cada uno es
// una estructura plana fina (el bucle, un arco en un plano vertical; la prominencia, una cortina vertical): el rayo
// corta su plano en un punto y la emisión es la del perfil en ese punto por el largo del camino dentro de la lámina
// (espesor / |cos|). Sin marcha de rayos: el costo es fijo aunque la estrella llene la pantalla.
const ATMO_GLSL = /* glsl */`
#define MAXL ${MAX_LOOPS}
#define MAXP ${MAX_PROMS}
uniform vec4 uLoopO[MAXL]; uniform vec4 uLoopN[MAXL]; uniform vec4 uLoopE[MAXL]; uniform vec4 uLoopX[MAXL];
uniform vec4 uProC[MAXP]; uniform vec4 uProT[MAXP]; uniform vec4 uProX[MAXP];
uniform int uNLoops, uNProms;
uniform float uClock, uAtmo;
uniform vec3 uCamObj, uLoopCol, uProCol;
// emisión (rgb) y absorción (a) de bucles y prominencias a lo largo del rayo ro + rd·t, para 0 < t < tMax
vec4 magneticAtmo(vec3 ro, vec3 rd, float tMax, float onDisk){
  vec3 em = vec3(0.0); float ab = 0.0;
  for (int i = 0; i < MAXL; i++) {
    if (i >= uNLoops) break;
    vec4 O = uLoopO[i], N = uLoopN[i], E = uLoopE[i], X = uLoopX[i];
    float dn = dot(rd, N.xyz), adn = max(abs(dn), 1e-4);
    float t = dot(O.xyz - ro, N.xyz) / (dn < 0.0 ? -adn : adn);
    if (t <= 0.0 || t >= tMax) continue;
    vec3 P = ro + rd * t;
    float rP = length(P);
    if (rP < 1.0) continue;
    vec3 v = P - O.xyz;
    float u = (length(v) - O.w) / N.w;   // distancia al eje del bucle, en semiespesores
    if (abs(u) > 3.0) continue;
    // el bucle es un haz de hebras finas, cada una con su brillo y su propio flujo de plasma (hacia uno u otro pie)
    float su = u * 1.7 + 9.0, sIdx = floor(su), fu = fract(su);
    float hs = h11(sIdx + X.w * 13.0);
    float strand = (0.3 + 0.7 * hs) * (0.35 + 0.65 * smoothstep(0.0, 0.45, 0.5 - abs(fu - 0.5)));
    float phi = atan(dot(v, cross(N.xyz, E.xyz)), dot(v, E.xyz));
    float dir = hs < 0.5 ? -1.0 : 1.0;
    float flow = 0.45 + 0.55 * pow(0.5 + 0.5 * sin(phi * 16.0 - dir * uClock * X.x + hs * 40.0), 2.0);
    // más denso y brillante cerca de los pies (el plasma evaporado del pie llena el bucle desde abajo)
    float feet = 1.0 + 0.8 * exp(-(rP - 1.0) / max(0.15 * X.z, 0.002));
    float prof = exp(-u * u * 0.7) * strand * flow * feet * smoothstep(1.0, 1.004, rP);
    float path = min(1.0 / adn, 10.0);   // largo del camino dentro del tubo, en espesores
    vec3 col = mix(uLoopCol, vec3(1.0, 0.97, 0.92), clamp(X.y, 0.0, 1.0));
    em += col * (E.w * (1.0 + 7.0 * X.y)) * prof * path;
  }
  for (int j = 0; j < MAXP; j++) {
    if (j >= uNProms) break;
    vec4 C = uProC[j], T = uProT[j], X = uProX[j];
    vec3 Nn = normalize(cross(C.xyz, T.xyz));
    float dn = dot(rd, Nn), adn = max(abs(dn), 1e-4);
    float t = -dot(ro, Nn) / (dn < 0.0 ? -adn : adn);
    if (t <= 0.0 || t >= tMax) continue;
    vec3 P = ro + rd * t;
    float rho = length(P);
    if (rho < 1.0) continue;
    float lift = X.x, ex = X.y;
    float al = atan(dot(P, T.xyz), dot(P, C.xyz));
    float a = al / (C.w * ex);
    if (abs(a) > 1.2) continue;
    float h = (rho - 1.0 - lift) / (T.w * ex);
    // contorno de seto: alto en el medio, irregular arriba; al desprenderse se ahueca y queda un arco
    float top = sqrt(max(0.0, 1.0 - a * a)) * (0.7 + 0.3 * n11(a * 5.0 + X.w * 7.0));
    float erupt = clamp(lift * 4.0, 0.0, 1.0);
    float body = smoothstep(top, top - 0.18, h) * smoothstep(-0.02, 0.06, h) * mix(1.0, smoothstep(top * 0.45, top * 0.8, h), erupt);
    if (body <= 0.0) continue;
    // hilos verticales finos (el campo los sostiene) por los que el plasma baja en gotas
    float th = n11(al * 260.0 + X.w * 50.0 + h * 1.5);
    float th2 = n11(al * 700.0 + X.w * 31.0);
    float drip = 0.6 + 0.4 * sin(h * 30.0 + uClock * 0.20944 + th * 20.0);
    float d = body * (0.15 + 0.85 * th * th) * (0.6 + 0.4 * th2) * drip * X.z;
    float path = min(1.0 / adn, 12.0);
    // contra el disco casi no emite (en Hα el fondo es la fotosfera): se ve como filamento oscuro
    em += uProCol * d * path * 0.3 * (1.0 - 0.9 * onDisk);
    ab += d * path * 0.9;
  }
  return vec4(em * uAtmo, clamp(ab, 0.0, 0.75) * step(0.001, uAtmo));
}
`;

const VERT = /* glsl */`
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vObj; varying vec3 vNw; varying vec3 vPw;
void main(){
  vObj = position;
  vNw = normalize(mat3(modelMatrix) * normal);
  vec4 pw = modelMatrix * vec4(position, 1.0); vPw = pw.xyz;
  gl_Position = projectionMatrix * viewMatrix * pw;
  #include <logdepthbuf_vertex>
}`;

const FRAG = /* glsl */`
#include <common>
#include <logdepthbuf_pars_fragment>
#define MAXS ${MAX_SPOTS}
uniform vec3 uColor; uniform float uBright, uLimb, uGran, uGranScale, uSpots, uFaculae, uBands, uSeed, uTime, uEvo;
uniform vec4 uSpot[MAXS];
varying vec3 vObj; varying vec3 vNw; varying vec3 vPw;
${GLSL}
${ATMO_GLSL}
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
    // flujo de la superficie: un campo de velocidades lento y grande que arrastra y estira las células (sin él, la red
    // se leía como un mosaico de baldosas fijas). Avanza con el tiempo: la superficie se ve hervir y derivar.
    vec3 wq = q * uGranScale * 0.09 + uSeed;
    float ft = uEvo * 0.012;
    float f1 = vnoise(wq + vec3(0.0, 0.0, ft)), f2 = vnoise(wq + vec3(5.2, 1.3, ft));
    vec3 flow = vec3(f1, f2, f1 - f2);
    vec3 qf = q + flow * (2.2 / uGranScale);
    float px = length(fwidth(q * uGranScale));
    float w = 1.0 - smoothstep(0.07, 0.22, px);   // sólo con varios píxeles por célula: a menos, puntos claros sueltos
    // las células nacen y mueren (≈ 10 min las granulares, ≈ 1 día la red de supergranulación): el ruido avanza en una
    // cuarta coordenada simulada (corrimiento lento en z)
    // (con la deformación a escala del propio gránulo los bordes se curvan: el Worley crudo da polígonos de lados rectos)
    // (sólo donde se resuelven: con la estrella llenando la pantalla es lo más caro del sombreador)
    float g = 0.55;
    if (w > 0.0) {
      vec3 gq = qf * uGranScale + uSeed + vec3(0.0, 0.0, uEvo * 0.37);
      gq += 0.42 * vec3(vnoise(gq * 0.7), vnoise(gq.yzx * 0.7 + 5.3), vnoise(gq.zxy * 0.7 + 11.1));
      g = granule2(gq);
    }
    // red de supergranulación: apenas visible en luz blanca (bordes claros difusos, deformados por el mismo flujo)
    float sgs = uGranScale * 0.16;
    float pxs = length(fwidth(q * sgs));
    float ws = 1.0 - smoothstep(0.1, 0.35, pxs);
    float net = ws > 0.0 ? 1.0 - granules(qf * sgs + uSeed * 2.0 + flow * 0.6 + vec3(0.0, 0.0, uEvo * 0.004)) : 0.55;
    float sg = fbm(qf * sgs * 1.2 + uSeed * 3.0 + vec3(0.0, uEvo * 0.003, 0.0));
    // mesogranulación: el moteado intermedio que queda cuando los gránulos ya no se resuelven (lo que da al disco visto
    // a unos pocos grados su textura de plasma, sin ruido de muestreo: se apaga con menos de ≈ 3 px por mota)
    float msc = uGranScale * 0.42;
    float wm = (1.0 - smoothstep(0.12, 0.35, length(fwidth(q * msc)))) * (1.0 - 0.7 * w);
    float meso = fbm(qf * msc + uSeed * 5.0 + vec3(uEvo * 0.02, 0.0, 0.0));
    I *= 1.0 + uGran * ((g - 0.55) * 2.6 * w + 2.4 * (sg * 0.4 + (net * net - 0.3) * 0.22 * ws) + 2.2 * meso * wm);
  }
  // bandas de nubes de las enanas marrones
  if (uBands > 0.0) {
    float b = sin(lat * uBands + fbm(q * vec3(2.0, 10.0, 2.0) + uSeed) * 1.5);
    I *= 0.82 + 0.22 * b;
    tint *= mix(vec3(1.0), vec3(1.15, 0.8, 1.05), 0.5 + 0.5 * b);
  }
  // manchas en grupos bipolares, en los cinturones de actividad de los dos hemisferios, con fáculas alrededor; la
  // posición y el tamaño vienen de la CPU (los mismos de los que salen los bucles: ver StarAtmosphere)
  float fac = 0.0;
  // (los ruidos de borde se calculan una vez fuera de los lazos: dentro, el compilador de D3D los desenrollaba 72 veces
  // y la compilación del sombreador tardaba tanto que el navegador podía perder el contexto de WebGL)
  float facN = uSpots > 0.0 ? fbm(q * 40.0) : 0.0, penN = uSpots > 0.0 ? fbm(q * 120.0) : 0.0;
  float ribbon = 0.0;
  for (int k = 0; k < MAXS; k++) {
    if (float(k) >= uSpots) break;
    vec4 S = uSpot[k];
    float slat = S.x, slon = S.y, big = S.z;
    vec3 c = vec3(cos(slat) * cos(slon), sin(slat), cos(slat) * sin(slon));
    float dg = acos(clamp(dot(q, c), -1.0, 1.0));
    if (dg > big * 4.5) continue;
    float hsg = sign(slat);
    fac = max(fac, (1.0 - smoothstep(big * 1.2, big * 3.8, dg)) * (0.6 + 0.4 * facN * (fract(big * 97.0) < 0.5 ? 1.0 : -1.0)));
    // grupo: la mancha principal y dos menores detrás (en longitud y un poco más cerca del polo: ley de Joy)
    for (int j = 0; j < 3; j++) {
      float off = float(j) * big * 1.6;
      float lj = slat + hsg * off * 0.35;
      vec3 cj = normalize(vec3(cos(lj) * cos(slon - off), sin(lj), cos(lj) * sin(slon - off)));
      float rj = big * (j == 0 ? 1.0 : 0.55 - 0.15 * float(j));
      float d = acos(clamp(dot(q, cj), -1.0, 1.0));
      if (d > rj * 1.3) continue;
      // filamentos de la penumbra: radiales, con el plasma corriendo hacia afuera (flujo de Evershed)
      vec3 eE = normalize(vec3(-cj.z, 0.0, cj.x)), eN = cross(cj, eE);
      vec3 dq = q - cj;
      float az = atan(dot(dq, eN), dot(dq, eE));
      float fil = n11(az * 11.0 + float(j) * 17.0 + float(k) * 3.1) * 0.6 + n11(az * 27.0 + float(k)) * 0.4;
      float ev = 0.75 + 0.25 * sin(d / rj * 22.0 - uClock * 0.34907 + fil * 6.0);
      float pen = 1.0 - smoothstep(rj * 0.85, rj, d + 0.06 * rj * penN + 0.08 * rj * (fil - 0.5));
      float umb = 1.0 - smoothstep(rj * 0.38, rj * 0.48, d);
      float penDark = 0.22 + 0.3 * (1.0 - fil) * ev;
      I *= 1.0 - pen * (1.0 - umb) * penDark - umb * 0.82;
      // puentes de luz y puntos umbrales: la umbra no es negra pareja
      I += umb * 0.06 * (0.5 + 0.5 * penN);
      tint = mix(tint, vec3(1.1, 0.85, 0.7), umb * 0.6);
    }
    // erupción: dos cintas brillantes a los lados de la línea que separa las dos polaridades del grupo
    if (S.w > 0.0) {
      vec3 cf = normalize(vec3(cos(slat + hsg * big * 1.1) * cos(slon - big * 3.2), sin(slat + hsg * big * 1.1), cos(slat + hsg * big * 1.1) * sin(slon - big * 3.2)));
      vec3 mid = normalize(c + cf), axis = normalize(cf - c);
      float along = dot(q - mid, axis), across = length((q - mid) - axis * along - mid * dot(q - mid, mid));
      float rb = exp(-pow((abs(along) - big * 0.9) / (big * 0.25), 2.0)) * smoothstep(big * 1.6, big * 0.4, across);
      ribbon += S.w * rb * (0.4 + 0.6 * smoothstep(-0.3, 0.5, facN + penN * 0.5));
    }
  }
  // fáculas: más claras hacia el limbo (se ven donde el disco ya está oscurecido)
  I *= 1.0 + fac * uFaculae * pow(1.0 - mu, 1.5) * 0.6;
  I += ribbon * 2.5;
  // oscurecimiento del limbo, más fuerte en el azul que en el rojo (el borde se ve más rojo y oscuro): en el Sol el
  // borde queda en ≈ 45 % del centro en el rojo, ≈ 33 % en el verde y ≈ 20 % en el azul (Neckel y Labs); nunca negro
  vec3 edge = max(vec3(0.05), 1.0 - (uLimb / 0.62) * vec3(0.55, 0.67, 0.8));
  // (ley casi lineal en μ, como la observada: el degradé cruza todo el disco, no sólo el borde)
  vec3 limb = edge + (1.0 - edge) * pow(mu, 0.8);
  // color fotográfico: el de cuerpo negro saturado (las fotos del Sol con filtro lo muestran amarillo anaranjado; a
  // simple vista sería casi blanco y no tendría detalle)
  vec3 base = uColor; float lm = dot(base, vec3(0.3, 0.55, 0.15)); base = max(vec3(0.0), lm + (base - lm) * 4.5);
  vec3 col = base * tint * max(vec3(0.0), limb) * I * uBright;
  // bucles y prominencias entre la cámara y la superficie: los bucles suman luz, las prominencias vistas de frente
  // contra el disco oscurecen (los filamentos oscuros)
  if (uAtmo > 0.0) {
    vec3 rd = normalize(p - uCamObj);
    vec4 at = magneticAtmo(uCamObj, rd, length(p - uCamObj), 1.0);
    col = col * (1.0 - at.a) + at.rgb * uBright;
  }
  // curva propia por canal en lugar del mapeo fílmico con la exposición de la escena: con la exposición de la vista
  // externa (que sube para la nave en sombra) el ACES llevaba todo el disco a un beige lavado y sin degradé. Así el
  // disco resuelto queda con el centro amarillo casi blanco, el limbo naranja oscuro y el moteado visible, y la estrella
  // lejana (uBright alto) sigue saturando a un punto blanco apenas cálido.
  col = 1.0 - exp(-col * 14.0);
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

// Cáscara de la atmósfera (fuera del disco): las caras de atrás de una esfera de varios radios, dibujadas con mezcla
// premultiplicada (emisión + absorción). Los píxeles sobre el disco los resuelve el sombreador de la superficie (y la
// prueba de profundidad los descarta aquí); la nave tapa la cáscara como a todo lo demás.
const SHELL_FRAG = /* glsl */`
#include <common>
#include <logdepthbuf_pars_fragment>
uniform float uBright, uChrom, uChromH, uSpic, uReach;
varying vec3 vObj; varying vec3 vNw; varying vec3 vPw;
${GLSL}
${ATMO_GLSL}
void main(){
  #include <logdepthbuf_fragment>
  vec3 ro = uCamObj, rd = normalize(vObj - uCamObj);
  float tc = -dot(ro, rd);
  vec3 cp = ro + rd * max(tc, 0.0);
  float b = length(cp);
  if (b < 1.0 && tc > 0.0) discard;   // el rayo toca la estrella: lo dibuja la superficie
  // más allá de la estructura más alta (uReach) y lejos de la cromosfera no hay nada: con la cámara dentro de la cáscara,
  // casi toda la pantalla sale por aquí
  if (b > uReach && (tc > 0.0 || length(ro) > uReach) && (tc <= 0.0 || b - 1.0 > 0.1)) discard;
  vec4 at = magneticAtmo(ro, rd, 1e6, 0.0);
  vec3 em = at.rgb;
  // cromosfera y espículas en el limbo: la capa rosada (Hα) de unos miles de km y, encima, el bosque de chorros finos
  // que suben y caen en minutos. El rayo rasante las atraviesa de costado (columna larga): por eso se ven sólo en el borde.
  if (uChrom > 0.0 && tc > 0.0) {
    float hh = b - 1.0;
    vec3 dc = cp / b;
    // (dc sólo depende del ángulo alrededor del disco: el ruido da chorros radiales)
    float aa = 1.0 - smoothstep(0.25, 0.9, length(fwidth(dc * 260.0)));
    float s1 = 0.5 + 0.5 * vnoise(dc * 260.0 + vec3(0.0, 0.0, uClock / 300.0));
    float s2 = 0.5 + 0.5 * vnoise(dc * 700.0 + 3.1 + vec3(uClock / 190.0));
    s1 = mix(0.5, s1, aa); s2 = mix(0.5, s2, aa);
    float hs = uSpic * (0.3 + 1.1 * s1 * s1);
    float spic = exp(-hh / hs) * (0.35 + 0.65 * s2);
    float chrom = exp(-hh / uChromH);
    em += uProCol * (chrom * 0.9 + spic * 0.55) * uChrom;
  }
  em *= uBright;
  gl_FragColor = vec4(1.0 - exp(-em * 14.0), at.a);
  #include <colorspace_fragment>
}`;

function seedOf(id: string) { let h = 2166136261; for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
/** Números pseudoaleatorios en [0, 1) reproducibles (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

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
  let granScale = 150, spots = 0, spotLat = 0.45, spotSize = 0.035, faculae = 1, bands = 0;
  if (teff < 6500) { spots = Math.round((teff < 4000 ? 12 : teff < 5300 ? 8 : 6) * activity); spotSize = teff < 4000 ? 0.09 : teff < 5300 ? 0.055 : 0.04; }
  if (teff < 4000) spotLat = 1.0;   // las enanas rojas tienen manchas también cerca de los polos
  // atmósfera magnética: sólo con envoltura convectiva (la dínamo que hace las manchas hace también los bucles). Las
  // enanas rojas: bucles altos (comparados con su radio) y erupciones frecuentes; las gigantes, cromosfera sin bucles.
  let chrom = teff < 7000 ? 1 : 0, flareRate = activity * (teff < 4000 ? 3 : teff < 5300 ? 1.5 : 1), loopH = teff < 4000 ? 1.8 : 1;
  if (cls === 'giant') { granScale = 5 + 3 * rnd(2); gran = 0.45; limb += 0.08; spots = 0; chrom = 0.6; }
  if (cls === 'subgiant') { granScale = 30; gran *= 1.3; }
  if (cls === 'wd') { limb = 0.25; gran = 0; spots = 0; faculae = 0; chrom = 0; }
  if (cls === 'bd') { limb = 0.55; gran = 0.05; granScale = 20; spots = 0; bands = 10 + Math.floor(8 * rnd(3)); chrom = 0; }
  // período de rotación: el Sol 25,4 d; enanas rojas activas rápidas; gigantes lentas
  const rotDays = b.id === 'sol' ? 25.4 : cls === 'giant' ? 200 + 400 * rnd(4) : teff < 4000 ? 2 + 60 * rnd(4) : teff < 6500 ? 10 + 30 * rnd(4) : 1 + 3 * rnd(4);
  return { teff, cls, limb, gran, granScale, spots, spotLat, spotSize, faculae, bands, rotDays, chrom, flareRate, loopH, activity, seedInt: seed, seed: (seed % 997) / 7.3 };
}

type Look = ReturnType<typeof starLook>;
interface Region { lat: number; lon: number; big: number; period: number; offset: number }
interface Loop { region: number; aLat: number; aLon: number; bLat: number; bLon: number; h: number; w: number; I: number; speed: number; seed: number }
interface Prom { lat: number; lon: number; az: number; L: number; H: number; I: number; period: number; offset: number; seed: number }

/** Regiones activas (grupos de manchas), bucles y prominencias de la estrella: fijos para cada semilla. */
function activityOf(L: Look) {
  const r = rng(L.seedInt ^ 0x5bd1e995);
  const regions: Region[] = [];
  for (let k = 0; k < Math.min(L.spots, MAX_SPOTS); k++) {
    const sgn = r() < 0.5 ? -1 : 1;
    const lat = sgn * (0.12 + r() * L.spotLat), lon = r() * Math.PI * 2;
    const big = L.spotSize * (0.35 + 0.9 * r() ** 2);
    // una erupción cada 40–160 min de juego por región (más seguido en las estrellas activas)
    const period = (2400 + 7200 * r()) / Math.max(0.2, L.flareRate);
    regions.push({ lat, lon, big, period, offset: r() * period });
  }
  const loops: Loop[] = [];
  // los bucles salen de los grupos más grandes (hasta 8 grupos, 3 bucles cada uno: un pequeño arco de arcos)
  const order = regions.map((_g, i) => i).sort((a, b) => regions[b].big - regions[a].big).slice(0, Math.floor(MAX_LOOPS / 3));
  for (const k of order) {
    const g = regions[k], sgn = Math.sign(g.lat);
    const off = g.big * 3.2;
    for (let m = 0; m < 3; m++) {
      const j = () => (r() - 0.5) * g.big;
      const aLat = g.lat + j() * 1.2, aLon = g.lon + j();
      const bLat = g.lat + sgn * off * 0.35 + j() * 1.4, bLon = g.lon - off + j() * 1.2;
      const sep = Math.hypot(bLat - aLat, (bLon - aLon) * Math.cos(g.lat));
      loops.push({ region: k, aLat, aLon, bLat, bLon, // (ápice a lo sumo ≈ media separación: arcos de hasta medio círculo, no anillos casi cerrados)
        h: sep * (0.22 + 0.2 * r() + 0.06 * m) * Math.min(L.loopH, 1.3),
        w: Math.max(0.0022, g.big * (0.05 + 0.05 * r())), I: 0.9 + 0.8 * r(), speed: (2 * Math.PI * (2 + Math.floor(4 * r()))) / 120, seed: r() * 100 });
    }
  }
  const proms: Prom[] = [];
  if (L.spots > 0) {
    const n = Math.min(MAX_PROMS, 1 + Math.round(3 * L.activity));
    for (let j = 0; j < n; j++) {
      const sgn = r() < 0.5 ? -1 : 1;
      // prominencias quietas: en los canales de filamento, a latitudes medias y altas
      const period = (7200 + 14400 * r()) / Math.max(0.3, L.flareRate);
      proms.push({ lat: sgn * (0.3 + 0.6 * r()), lon: r() * Math.PI * 2, az: (r() - 0.5) * 1.2, L: 0.1 + 0.15 * r(), H: (0.08 + 0.12 * r()) * L.loopH,
        I: 0.7 + 0.6 * r(), period, offset: r() * period, seed: r() * 100 });
    }
  }
  return { regions, loops, proms };
}

/** Intensidad de una erupción en curso (0 fuera de ella): sube en ≈ 1 min y decae en ≈ 6. */
function flareAt(t: number, period: number, offset: number) {
  const ph = (((t + offset) % period) + period) % period;
  if (ph > 900) return 0;
  return ph < 60 ? (ph / 60) ** 2 : Math.exp(-(ph - 60) / 220);
}

const v3 = (lat: number, lon: number, out = new THREE.Vector3()) => out.set(Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon));

export function buildStar(b: BodyDef): StarVisual {
  const L = starLook(b);
  const act = activityOf(L);
  const bb = blackbodyRGB(L.teff);
  const vec4s = (n: number) => Array.from({ length: n }, () => new THREE.Vector4());
  // uniformes compartidos por la superficie y la cáscara de la atmósfera (los mismos objetos: se actualizan una vez)
  const shared = {
    uLoopO: { value: vec4s(MAX_LOOPS) }, uLoopN: { value: vec4s(MAX_LOOPS) }, uLoopE: { value: vec4s(MAX_LOOPS) }, uLoopX: { value: vec4s(MAX_LOOPS) },
    uProC: { value: vec4s(MAX_PROMS) }, uProT: { value: vec4s(MAX_PROMS) }, uProX: { value: vec4s(MAX_PROMS) },
    uNLoops: { value: act.loops.length }, uNProms: { value: act.proms.length },
    uClock: { value: 0 }, uAtmo: { value: 0 }, uReach: { value: 1.1 }, uCamObj: { value: new THREE.Vector3(0, 0, 10) },
    // bucles: el blanco cálido de la corona; prominencias, cromosfera y espículas: el rosa del Hα
    uLoopCol: { value: new THREE.Vector3(1.0, 0.8, 0.58).multiply(new THREE.Vector3(...bb).multiplyScalar(1.6 / Math.max(...bb))).clampScalar(0, 1.6) },
    uProCol: { value: new THREE.Vector3(1.0, 0.3, 0.36) },
    uBright: { value: L.cls === 'bd' ? 0.22 : L.teff < 4000 ? 0.62 : 0.72 },
  };
  const uniforms = {
    ...shared,
    uColor: { value: new THREE.Vector3(...bb) }, uLimb: { value: L.limb },
    uGran: { value: L.gran }, uGranScale: { value: L.granScale }, uSpots: { value: act.regions.length },
    uSpot: { value: act.regions.map(g => new THREE.Vector4(g.lat, g.lon, g.big, 0)).concat(vec4s(MAX_SPOTS - act.regions.length)) },
    uFaculae: { value: L.faculae }, uBands: { value: L.bands }, uSeed: { value: L.seed }, uTime: { value: 0 }, uEvo: { value: 0 },
  };
  const bright0 = uniforms.uBright.value;
  const mesh = new THREE.Mesh(sphereLod(1, 4000, 112), new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG, toneMapped: false }));
  const hasAtmo = L.chrom > 0 || act.loops.length > 0;
  let shell: THREE.Mesh | null = null;
  if (hasAtmo) {
    // radio de la cáscara: lo bastante para las prominencias que se desprenden (suben hasta ≈ 1,5 radios)
    shell = new THREE.Mesh(new THREE.SphereGeometry(2.6, 64, 32), new THREE.ShaderMaterial({
      uniforms: { ...shared, uChrom: { value: L.chrom }, uChromH: { value: 0.004 }, uSpic: { value: L.cls === 'giant' ? 0.004 : 0.012 } },
      vertexShader: VERT, fragmentShader: SHELL_FRAG, side: THREE.BackSide, transparent: true, depthWrite: false, toneMapped: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    }));
    shell.renderOrder = 4;
    shell.frustumCulled = false;
    shell.visible = false;
    shell.name = 'atmosfera';
    shell.onBeforeRender = (r, s, c) => camToObj(r, s, c);
    mesh.add(shell);
  }
  // la cámara en el espacio del objeto de la estrella (radios estelares), antes de dibujar la superficie o la cáscara
  const tmpM = new THREE.Matrix4();
  const camToObj = (_r: THREE.WebGLRenderer, _s: THREE.Scene, cam: THREE.Camera) => {
    shared.uCamObj.value.setFromMatrixPosition(cam.matrixWorld).applyMatrix4(tmpM.copy(mesh.matrixWorld).invert());
  };
  mesh.onBeforeRender = camToObj;
  const A = new THREE.Vector3(), B = new THREE.Vector3(), M = new THREE.Vector3(), O = new THREE.Vector3(), N = new THREE.Vector3(), E = new THREE.Vector3();
  let rotCyc = 0;
  const rot = (lat: number) => rotCyc * 2 * Math.PI * (1 - 0.25 * Math.sin(lat) ** 2);
  return {
    mesh,
    update(t) {
      rotCyc = (t / (L.rotDays * 86400)) % 1000;
      uniforms.uTime.value = rotCyc;
      uniforms.uEvo.value = (t / 600) % 5000;   // vida de un gránulo ≈ 10 min
      shared.uClock.value = t % 3600;           // flujos de plasma (las velocidades dan vueltas enteras por hora)
      for (let k = 0; k < act.regions.length; k++) {
        const g = act.regions[k];
        uniforms.uSpot.value[k].w = flareAt(t, g.period, g.offset);
      }
      if (!shared.uAtmo.value) return;
      // bucles: arcos de circunferencia en el plano vertical que pasa por los dos pies (el del gran círculo que los une),
      // con la altura del ápice pedida; giran con la superficie (rotación diferencial en cada pie)
      let reach = 1.1;
      for (let i = 0; i < act.loops.length; i++) {
        const lp = act.loops[i], f = uniforms.uSpot.value[lp.region].w;
        v3(lp.aLat, lp.aLon + rot(lp.aLat), A); v3(lp.bLat, lp.bLon + rot(lp.bLat), B);
        N.crossVectors(A, B).normalize();
        E.subVectors(B, A); const c = E.length() / 2; E.normalize();
        M.addVectors(A, B).multiplyScalar(0.5); const mLen = M.length();
        // durante la erupción los bucles posteriores se ven más bajos y apretados al principio y crecen después
        const h = lp.h * (1 - 0.25 * f);
        const D = 1 + h - mLen, s = (D * D - c * c) / (2 * D), a = Math.hypot(c, s);
        O.copy(M).normalize().multiplyScalar(mLen + s);
        shared.uLoopO.value[i].set(O.x, O.y, O.z, a);
        shared.uLoopN.value[i].set(N.x, N.y, N.z, lp.w * (1 + 0.6 * f));
        reach = Math.max(reach, O.length() + a + 3 * lp.w * 1.6);
        shared.uLoopE.value[i].set(E.x, E.y, E.z, lp.I * 0.07);
        shared.uLoopX.value[i].set(lp.speed, f, h, lp.seed);
      }
      // prominencias: cortinas quietas que de tanto en tanto se desprenden (suben aceleradas, se ahuecan en arco y se
      // desvanecen en ≈ 30 min) y se vuelven a formar
      for (let j = 0; j < act.proms.length; j++) {
        const pr = act.proms[j];
        const lon = pr.lon + rot(pr.lat);
        v3(pr.lat, lon, A);
        const eE = M.set(-Math.sin(lon), 0, Math.cos(lon)), eN = N.crossVectors(A, eE);
        E.copy(eE).multiplyScalar(Math.cos(pr.az)).addScaledVector(eN, Math.sin(pr.az)).normalize();
        const ph = (((t + pr.offset) % pr.period) + pr.period) % pr.period;
        const DUR = 1800, e = ph < DUR ? ph / DUR : 0;
        const form = ph < DUR ? 0 : Math.min(1, (ph - DUR) / 1200);   // se rearma después de estallar
        const lift = 1.4 * e * e * e + 0.05 * e, ex = 1 + 2.5 * e * e;
        const I = pr.I * (e > 0 ? (1 - e) ** 1.3 * (1 + 0.8 * Math.sin(Math.PI * Math.min(1, e * 3))) : form);
        shared.uProC.value[j].set(A.x, A.y, A.z, pr.L);
        shared.uProT.value[j].set(E.x, E.y, E.z, pr.H);
        shared.uProX.value[j].set(lift, ex, I, pr.seed);
        reach = Math.max(reach, 1 + lift + pr.H * ex * 1.1);
      }
      shared.uReach.value = reach;
    },
    setLod(px) {
      const g = sphereLod(1, px, 112); if (mesh.geometry !== g) mesh.geometry = g;
      // disco grande en pantalla (muy cerca): exposición para el disco, que no se queme a un círculo blanco y se vean el
      // limbo, la red de supergranulación y las manchas; de lejos sigue siendo lo más brillante del cuadro
      // (el centro casi blanco amarillento, el limbo naranja oscuro: el degradé entero dentro del rango de la pantalla)
      // ya con 4–7 px de diámetro el disco se expone para que se vea como disco (centro casi blanco, limbo naranja
      // oscuro; el destello arranca en el limbo, ver StarCorona) y no como un punto quemado
      uniforms.uBright.value = bright0 * (1 - 0.66 * THREE.MathUtils.smoothstep(px, 3.5, 7)) * (1 - 0.55 * THREE.MathUtils.smoothstep(px, 20, 100));
      // la atmósfera magnética sólo con el disco bien resuelto (los bucles miden una fracción del radio)
      const k = hasAtmo ? THREE.MathUtils.smoothstep(px, 60, 160) : 0;
      shared.uAtmo.value = k;
      if (shell) shell.visible = k > 0;
    },
  };
}

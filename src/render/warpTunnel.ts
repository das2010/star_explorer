// Túnel de pliegue: lo que se ve desde la burbuja durante el tránsito (ficción del motor, como el motor mismo).
// Todo va en el marco de la nave (+X = proa) y se anima en tiempo real, no en el de la simulación: el tránsito se ve
// igual a cualquier aceleración temporal.
//  · Plasma: nubes de gas ionizado estiradas a lo largo del flujo, con hebras finas, carriles de polvo que absorben y
//    frentes de presión que llegan como anillos; la coordenada del flujo es logarítmica en la distancia (como el radio
//    en pantalla), así todo apunta al punto de fuga y se acelera al abrirse hacia los bordes. Azul (O III y continuo
//    caliente) con regiones doradas; encima corren rayas de luz con antialias por píxel. Una segunda capa interior más
//    rala y rápida da paralaje.
//  · Punto de fuga: núcleo casi blanco, halo tibio y rayos finos que giran despacio.
//  · Estelas: chispas estiradas por la velocidad (cuadros instanciados, calculados en la GPU) que pasan junto a la cabina.
//  · Nebulosas: nubes de colores que aparecen a lo lejos, se acercan, crecen y se disuelven antes de alcanzar la nave.
//  · Descargas: rayos fractales (desplazamiento del punto medio) con ramas que se afinan; cada uno da dos o tres golpes
//    de retorno y deja un resplandor del canal. Iluminan las paredes cercanas y la cabina.
//  · Agujeros negros: vistos de frente, pasan por el costado del túnel. La lente gravitatoria se calcula de verdad
//    sobre el plasma de atrás (el rayo de cada píxel se desvía y se evalúa la pared donde cae: anillo de Einstein e
//    imágenes secundarias); la sombra tiene forma de D por el giro (Kerr) y el espacio arrastra la luz cercana; el disco
//    algo inclinado muestra el brillo Doppler (el lado que se acerca, más claro y azulado) y su imagen secundaria
//    curvada sobre la sombra; a esta velocidad la imagen se estira en una estela hacia el punto de fuga.
import * as THREE from 'three';
import { NOISE } from './planets.ts';

// mezcla «pantalla» (1 − (1 − a)(1 − b)): la luz se suma como en la aditiva mientras es tenue, pero se acerca al blanco
// con un hombro suave en vez de recortar en seco donde se apilan muchas capas (el centro del túnel, los haces cruzados)
const SCREEN = { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcColorFactor } as const;
const R = 140;          // m: radio del túnel
const FAR = 2800;       // m: fondo del túnel (punto de fuga)
const NP = 9000;        // estelas
const NBEAM = 320;      // haces de luz anchos
const NNEB = 7;         // nebulosas a la vez
const NBOLT = 5;        // descargas a la vez
const NBH = 2;          // agujeros negros a la vez
const NDEB = 900;       // restos de los agujeros negros que se disuelven
const BHU = 6;          // el cuadro del agujero negro mide ±BHU radios de sombra

const LOGV = /* glsl */`#include <common>
#include <logdepthbuf_pars_vertex>`;
const LOGF = /* glsl */`#include <common>
#include <logdepthbuf_pars_fragment>`;

// ── plasma (paredes y fondo de la lente) ──
const PLASMA = /* glsl */`
uniform float uTime, uK, uFlash, uStorm, uDetail;
// paleta del gas: frío (índigo → azul → cian → blanco, como la línea del O III y el continuo caliente) o tibio
// (ámbar → dorado → blanco) según la región; d = 0 tenue … 1 denso y caliente
vec3 pal(float d, float warm){
  vec3 c = mix(vec3(0.02, 0.03, 0.14), vec3(0.04, 0.14, 0.7), smoothstep(0.0, 0.45, d));
  c = mix(c, vec3(0.2, 0.55, 1.0), smoothstep(0.4, 0.78, d));
  c = mix(c, vec3(0.92, 0.96, 1.0), smoothstep(0.75, 1.0, d));
  vec3 w = mix(vec3(0.09, 0.04, 0.09), vec3(0.78, 0.4, 0.13), smoothstep(0.0, 0.5, d));
  w = mix(w, vec3(1.0, 0.74, 0.40), smoothstep(0.45, 0.85, d));
  w = mix(w, vec3(1.0, 0.95, 0.86), smoothstep(0.85, 1.0, d));
  return mix(c, w, warm);
}
float h11(float n){ return fract(sin(n) * 43758.5453); }
// rayas de luz que corren por la pared hacia la nave: columnas angulares con tramos de cabeza brillante y cola que se
// apaga. fw = tamaño del píxel (en radianes alrededor del eje y en metros a lo largo): las rayas más finas que un píxel
// se promedian en vez de titilar
float streaks(float x, float a, float layer, vec2 fw){
  float N = layer > 0.5 ? 70.0 : 120.0;
  float c = (a + 3.14159265) / 6.2831853 * N;
  float id = floor(c);
  float h1 = h11(id * 12.9898 + layer * 78.233), h2 = h11(id * 39.3468 + layer * 11.135 + 4.0), h3 = h11(id * 7.77 + layer * 5.3 + 9.0);
  // cada columna corrida al azar dentro de su celda (sin grilla regular) y con ancho y brillo de magnitud muy desigual:
  // casi todas hilos tenues, pocas gruesas y brillantes
  float fc = fract(c) - 0.5 - (h3 - 0.5) * 0.62;
  float aw = fw.x / 6.2831853 * N;
  float lw = 0.018 + 0.13 * h2 * h2 * h2;
  float lane = clamp((lw - abs(fc)) / max(aw, 1e-4) + 0.5, 0.0, 1.0);
  lane = mix(lane, 2.0 * lw, smoothstep(0.35, 1.4, aw));
  lane *= 0.25 + 2.4 * h1 * h1 * h1;
  float k = 0.0014 * (0.7 + 0.7 * h1);
  float ph = x * k + uTime * (1.5 + 1.8 * h2) + h1 * 17.0;
  float seg = floor(ph), f = fract(ph);
  float on = step(0.74 - 0.2 * uStorm, h11(seg * 7.13 + id * 1.37 + layer * 3.1));
  float pw = fw.y * k;
  // de lejos cada tramo ocupa menos de un píxel y el encendido al azar de cada uno era un granulado que titilaba
  // alrededor del punto de fuga: ahí vale su promedio
  on = mix(on, 0.26 + 0.2 * uStorm, smoothstep(0.08, 0.45, pw));
  float dash = exp(-f * (3.0 + 5.0 * h2)) * smoothstep(0.0, max(0.004, pw * 1.5), f);
  dash = mix(dash, 0.2, smoothstep(0.1, 0.6, pw));
  return lane * dash * on;
}
// gas ionizado estirado por el flujo: nubes grandes (dominio deformado, muy alargadas a lo largo del túnel), hebras
// finas que serpentean, carriles de polvo que absorben y frentes de presión que llegan como anillos; encima, las rayas
// de luz. Las capas más cercanas corren más rápido (paralaje)
vec3 plasma(float x, float a, float layer, vec2 fw){
  float t = uTime;
  // coordenada del flujo: logarítmica en la distancia (como el radio en pantalla): las estructuras se ven del mismo
  // tamaño cerca del punto de fuga que en los bordes, siempre estiradas hacia el centro, y al acercarse se aceleran y se
  // abren hacia afuera (sin anillos concéntricos apretados en el fondo)
  float L = log(1.0 + max(x, 0.0) / 200.0) + min(x, 0.0) / 200.0;
  float s = L * 2.0 + t * (1.5 + 0.6 * layer);
  float tw = L * 0.35 + t * 0.05 + layer * 2.1;          // las hebras se tuercen despacio alrededor del eje
  vec2 cs = vec2(cos(a + tw), sin(a + tw));
  vec3 q = vec3(cs * 1.8, s * 0.42 + layer * 13.0);
  int oc = uDetail > 0.5 ? 3 : 2;
  vec2 w = vec2(fbm(q, oc), fbm(q + vec3(5.2, 1.3, 2.8), oc)) * (0.9 + 1.3 * uStorm);
  vec3 qw = vec3(q.xy + w * 0.45, q.z + w.y * 0.8);   // el gas se deforma sobre todo a lo largo del flujo: corre hacia la nave en vez de arremolinarse
  float dens = fbm(qw * vec3(1.0, 1.0, 0.8), uDetail > 0.5 ? 5 : 3) * 0.5 + 0.5;
  // frentes de presión: bandas anchas e irregulares que vienen del fondo
  float rp = L * 1.4 + t * 0.9 + 0.35 * w.x + layer * 0.5;
  float ring = exp(-pow((fract(rp) - 0.5) * 5.0, 2.0));
  dens *= 0.78 + 0.42 * ring;
  // hebras: crestas finas y largas a lo largo del flujo
  float fil = pow(1.0 - abs(snoise(vec3(cs * 4.2 + w * 0.8, s * 0.22 + 3.0 + layer * 7.0))), 9.0);
  float fil2 = uDetail > 0.5 ? pow(1.0 - abs(snoise(vec3(cs * 10.0 + w * 1.6, s * 0.45 + 9.0))), 14.0) : 0.0;
  fil2 *= 1.0 - smoothstep(900.0, 2200.0, x);                // de lejos serían más finas que un píxel
  // región tibia o fría (manchas grandes que pasan); hacia el fondo el gas está más caliente
  float warm = smoothstep(0.15, 0.75, snoise(vec3(cs * 0.75, s * 0.1 + 40.0 + layer * 3.0)) * 0.5 + 0.5) * 0.8;
  warm = max(warm, smoothstep(1300.0, 2600.0, x) * 0.6);
  // polvo: carriles oscuros que tapan el gas (da volumen: delante y detrás)
  float far = smoothstep(1100.0, 2400.0, x);
  float dust = layer > 0.5 ? 0.0 : (1.0 - far) * smoothstep(0.5, 0.78, fbm(qw * vec3(2.2, 2.2, 1.4) + 3.0, 2) * 0.5 + 0.5) * 0.8;
  float em = pow(smoothstep(0.24, 0.88, dens), 1.5) * 1.6;
  // de lejos, vistas de canto, las hebras se apretaban en arrugas brillantes alrededor del destello: se apagan antes
  fil *= 1.0 - 0.92 * smoothstep(650.0, 1700.0, x);
  float d = clamp(dens * 0.78 + fil * 0.3, 0.0, 1.0);
  vec3 col = pal(d, warm) * em;
  col += pal(0.7, warm * 0.6) * (fil * 0.7 * smoothstep(0.25, 0.65, dens) + fil2 * 0.7 * smoothstep(0.35, 0.7, dens));
  col *= 1.0 - dust;
  col += pal(0.38, warm) * smoothstep(0.1, 0.7, dens) * 0.13;   // resplandor del volumen: nunca negro del todo
  // rayas de luz (de cabeza blanca azulada o dorada)
  // (más tenues que antes: con las estelas encima, una alfombra de rayas parejas tapaba el gas y le quitaba volumen)
  col += mix(vec3(0.65, 0.82, 1.0), vec3(1.0, 0.82, 0.55), warm) * streaks(x, a, layer, fw) * (0.6 - 0.3 * layer);
  return col;
}
vec3 wallCol(float x, float a, float layer, vec2 fw){
  vec3 col = plasma(x, a, layer, fw);
  // destello de una descarga: aclara y azula el gas que hay (donde no hay gas no ilumina nada)
  float lum = dot(col, vec3(0.3, 0.55, 0.15));
  col += vec3(0.75, 0.7, 1.0) * uFlash * min(1.0, lum * 2.5) * 0.35 * smoothstep(1100.0, 0.0, x) * (1.0 - layer);
  // los dos extremos se deshacen (detrás de la nave y en el punto de fuga); hacia el fondo el gas se aquieta y cede al
  // destello (comprimido en pocos píxeles, su detalle era un ruido que titilaba); la pared más cercana, algo más oscura
  float ends = smoothstep(-380.0, 60.0, x) * (1.0 - smoothstep(${(FAR * 0.82).toFixed(1)}, ${FAR.toFixed(1)}, x));
  // hacia el fondo el detalle cede a una bruma lisa (luz dispersada hacia el punto de fuga): comprimido en pocos
  // píxeles, el gas era un grano que titilaba; la bruma empalma con el halo del destello, sin hueco oscuro
  float fz = smoothstep(650.0, 1900.0, x);
  // dispersión hacia adelante: el gas a media distancia recibe la luz del destello y se aclara y entibia al acercarse al
  // centro (perspectiva aérea: da profundidad al volumen en vez de una textura pareja)
  float lumP = dot(col, vec3(0.3, 0.55, 0.15));
  col += vec3(1.0, 0.8, 0.58) * lumP * 0.55 * smoothstep(300.0, 1300.0, x) * (1.0 - fz);
  vec3 haze = mix(vec3(0.07, 0.13, 0.42), vec3(0.3, 0.24, 0.3), 0.25 + 0.3 * sin(a * 2.0 + uTime * 0.07));
  col = mix(col * mix(1.0, 0.45, fz), haze * (0.35 + 0.4 * fz), fz * 0.8);
  col *= mix(0.65, 1.0, smoothstep(0.0, 900.0, x)) * ends;
  return col * uK;
}`;

const WALL_V = /* glsl */`${LOGV}
uniform float uTime, uLayer, uRad, uStorm;
varying vec3 vP; varying vec3 vW; varying vec3 vN;
${NOISE}
void main(){
  vec3 p = position;
  float a = atan(p.z, p.y), t = uTime;
  // radio irregular: bultos grandes que avanzan y cambian, y ondulaciones más chicas
  vec3 q = vec3(cos(a) * 1.3, sin(a) * 1.3, p.x * 0.0022 + t * 0.35 + uLayer * 5.0);
  // hacia el fondo el tubo se alisa: de lejos, los pliegues vistos de canto eran crestas brillantes y arrugadas
  float smoothFar = 1.0 - 0.95 * smoothstep(500.0, 1800.0, p.x);
  float k = 1.0 + (0.26 + 0.2 * uStorm) * smoothFar * fbm(q, 3) + (0.09 + 0.1 * uStorm) * smoothFar * smoothFar * snoise(vec3(cos(a) * 3.0, sin(a) * 3.0, p.x * 0.006 + t * (0.6 + 1.2 * uStorm) + uLayer * 3.0));
  // el eje serpentea (no junto a la nave: ahí el túnel la envuelve)
  vec2 off = vec2(snoise(vec3(p.x * 0.0014, t * 0.18, 1.0 + uLayer)), snoise(vec3(p.x * 0.0014, t * 0.18, 7.0 + uLayer))) * uRad * 0.35 * smoothstep(150.0, 900.0, abs(p.x)) * (1.0 - 0.9 * smoothstep(800.0, 2100.0, p.x));
  p.yz = p.yz * k + off;
  vP = position;
  vec4 wp = modelMatrix * vec4(p, 1.0); vW = wp.xyz;
  vN = normalize(mat3(modelMatrix) * vec3(0.0, normalize(p.yz - off)));
  gl_Position = projectionMatrix * viewMatrix * wp;
  #include <logdepthbuf_vertex>
}`;
const WALL_F = /* glsl */`${LOGF}
uniform float uLayer, uAmp, uOutside;
varying vec3 vP; varying vec3 vW; varying vec3 vN;
${NOISE}
${PLASMA}
void main(){
  #include <logdepthbuf_fragment>
  // tamaño del píxel sobre la pared (alrededor del eje, sin el salto de atan, y a lo largo): antialias de las rayas
  vec2 cs = normalize(vP.yz);
  vec2 fw = vec2(length(dFdx(cs)) + length(dFdy(cs)), abs(dFdx(vP.x)) + abs(dFdy(vP.x)));
  vec3 col = wallCol(vP.x, atan(vP.z, vP.y), uLayer, fw) * uAmp;
  // visto desde afuera: el gas de canto se desvanece y las zonas tenues se abren en jirones
  float facing = abs(dot(normalize(vN), normalize(cameraPosition - vW)));
  float lum = dot(col, vec3(0.3, 0.55, 0.15));
  col *= mix(1.0, smoothstep(0.05, 0.75, facing) * smoothstep(0.02, 0.18, lum), uOutside);
  gl_FragColor = vec4(min(col, vec3(1.0)), 1.0);
}`;

// ── billboard común (nebulosas, punto de fuga): un cuadro siempre de frente a la cámara ──
const BILL_V = /* glsl */`${LOGV}
uniform float uSize;
varying vec2 vUv;
void main(){
  vUv = position.xy * 2.0;   // −1…1
  vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  mv.xy += position.xy * uSize;
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;
// nubes que pasan: el cuadro se orienta en la pantalla a lo largo del flujo (del punto de fuga hacia afuera) y se
// estira en esa dirección, como gas arrastrado por el túnel
const NEB_V = /* glsl */`${LOGV}
uniform float uSize, uStretch;
varying vec2 vUv;
void main(){
  vUv = position.xy * 2.0;   // −1…1 · x: a lo largo del flujo (hacia afuera), y: de costado
  vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  vec3 vd = normalize(mat3(modelViewMatrix) * vec3(1.0, 0.0, 0.0));   // el eje del túnel (hacia el punto de fuga)
  vec2 rd = mv.xy / -mv.z - (vd.z < -0.05 ? vd.xy / -vd.z : vec2(0.0));
  rd = dot(rd, rd) > 1e-8 ? normalize(rd) : vec2(1.0, 0.0);
  mv.xy += (rd * vUv.x * uStretch + vec2(-rd.y, rd.x) * vUv.y) * uSize * 0.5;
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;
// volumen: dos capas de gas a distinta profundidad que corren hacia afuera a distinta velocidad (paralaje dentro de la
// nube), iluminadas desde el punto de fuga (el lado que mira al destello, con borde claro; el de atrás, en sombra y
// más saturado) y con hebras finas; el borde es una caída suave de la densidad, no un recorte
const NEB_F = /* glsl */`${LOGF}
uniform float uTime, uSeed, uAlpha, uDiss, uDetail; uniform vec3 uC1, uC2;
varying vec2 vUv;
${NOISE}
float cloud(vec2 q, float z, float sp, int oc){
  vec3 p = vec3(q.x * 1.1 - uTime * sp, q.y * 1.9, z);
  vec2 w = vec2(fbm(p + 1.3, 2), fbm(p + 7.1, 2));
  return fbm(p + vec3(w * 0.9, 0.0), oc) * 0.5 + 0.5;
}
void main(){
  #include <logdepthbuf_fragment>
  float r = length(vUv);
  if (r > 1.0) discard;
  int oc = uDetail > 0.5 ? 5 : 3;
  // capa de atrás (grande, lenta) y de adelante (más chica, rápida)
  float nb = cloud(vUv * 1.2, uSeed, 0.05, oc);
  float nf = cloud(vUv * 2.3 + 4.0, uSeed + 11.0, 0.16, uDetail > 0.5 ? 4 : 2);
  // luz desde el punto de fuga (−x): la densidad que crece hacia afuera tiene el frente iluminado
  float lit = 0.5;
  // (diferencia sobre un paso ancho y con poca ganancia: con el paso corto, los bordes iluminados se veían como papel
  // arrugado o vidrio roto)
  if (uDetail > 0.5) lit = clamp(0.5 + (nb - cloud(vUv * 1.2 - vec2(0.16, 0.0), uSeed, 0.05, oc)) * 3.2, 0.0, 1.0);
  float mask = smoothstep(1.0, 0.15, r);
  // se disuelve al acercarse: baja la densidad y se abre en jirones blandos
  float th = 0.3 + 0.35 * uDiss;
  float db = smoothstep(th, th + 0.6, nb) * mask;
  float df = smoothstep(th + 0.1, th + 0.65, nf) * mask * (1.0 - 0.5 * uDiss);
  float fil = pow(1.0 - abs(snoise(vec3(vUv.x * 2.0 - uTime * 0.12, vUv.y * 5.5, uSeed + 3.0))), 7.0) * db * 0.6;
  vec3 deep = uC1 * 1.3, glow = mix(uC2, vec3(1.0), 0.25);
  vec3 col = mix(deep, uC2, lit) * db * (0.45 + 0.9 * lit)
           + glow * df * (0.5 + 0.7 * lit) * 0.8
           + glow * fil * 0.45;
  float a = clamp(db * 0.7 + df * 0.5, 0.0, 1.0) * uAlpha;
  // premultiplicado: la nube suma su luz y vela un poco lo de atrás (lo denso y en sombra tapa más: volumen)
  gl_FragColor = vec4(col * uAlpha * 0.9, a * (0.12 + 0.2 * (1.0 - lit)));
}`;
// el punto de fuga: la luz de todo el gas de adelante, comprimida por la velocidad. Gradación HDR en capas (no una
// mancha recortada): un punto blanco pequeño (el único que llega al techo y enciende el resplandor del posproceso), una
// corona blanca tibia, un halo medio cian y uno ancho violeta; encima, haces de anchos y opacidades desparejos que
// salen del centro y giran despacio. La curva final es suave: lo ancho nunca llega a saturar
const GLOW_F = /* glsl */`${LOGF}
uniform vec3 uColor; uniform float uAlpha, uTime;
varying vec2 vUv;
${NOISE}
void main(){
  #include <logdepthbuf_fragment>
  float r = length(vUv);
  if (r > 1.0) discard;
  vec2 cs = vUv / max(r, 1e-4);
  float r2 = r * r;
  // capas (el cuadro cubre ≈ ±40°; r = 0,01 ≈ 0,4° ≈ 5 px): un núcleo blanco chico pero no puntual, una corona tibia
  // amplia, un halo azul y uno muy ancho violeta. Cada capa más ancha y más tenue, con caída gaussiana: la suma baja
  // como una estrella vista por un objetivo (sin meseta ni borde) y la gradación va de blanco tibio a azul frío
  // (más luz que antes en la corona: el centro se leía como una mancha gris apagada en vez de la fuente de toda la luz)
  vec3 c = vec3(1.0, 0.97, 0.93) * exp(-r2 * 700.0) * 2.4                        // núcleo
         + vec3(1.0, 0.9, 0.76) * exp(-r2 * 160.0) * 1.0                         // corona blanca tibia
         + mix(vec3(1.0, 0.78, 0.5), uColor, 0.35) * exp(-r2 * 42.0) * 0.42       // halo dorado
         + vec3(0.32, 0.6, 1.0) * exp(-r2 * 10.0) * 0.24                         // halo azul
         + vec3(0.36, 0.3, 1.0) * (exp(-r * 4.0) * 0.1 + exp(-r * 1.6) * 0.05);   // halo ancho violeta
  // haces: pocos anchos y blandos y algunos medios, de largo desparejo; giran despacio y titilan. Sin haces finos de
  // alta frecuencia: junto al centro se leían como grano
  float n0 = snoise(vec3(cs * 2.5, uTime * 0.06 + 2.0)) * 0.5 + 0.5;
  float n1 = snoise(vec3(cs * 5.0, uTime * 0.12)) * 0.5 + 0.5;
  float n2 = snoise(vec3(cs * 15.0, uTime * 0.22 + 5.0)) * 0.5 + 0.5;
  float wide = pow(n1, 2.5) * exp(-r * (1.5 + 3.5 * (1.0 - n0)));
  float mid = pow(n2, 5.0) * exp(-r * (2.4 + 4.0 * (1.0 - n0)));
  float sm = smoothstep(0.015, 0.08, r);
  // los anchos, del color del halo (de tibio a azul y violeta hacia afuera); los medios, más blancos
  vec3 rc = mix(vec3(1.0, 0.86, 0.66), vec3(0.42, 0.64, 1.0), smoothstep(0.03, 0.3, r));
  rc = mix(rc, vec3(0.55, 0.45, 1.0), smoothstep(0.35, 0.8, r) * 0.6);
  c += (rc * wide * 0.42 + mix(rc, vec3(0.9, 0.95, 1.0), 0.5) * mid * 0.4) * sm;
  c *= (1.0 - smoothstep(0.6, 1.0, r)) * uAlpha;
  // hombro suave por canal (el blanco del centro se tiñe hacia afuera en lugar de cortar en seco); el techo queda
  // apenas por debajo de 1 para que el posproceso no lo recorte en una meseta
  c = 0.94 * (1.0 - exp(-c * 1.15));
  gl_FragColor = vec4(c, 1.0);
}`;

// ── agujero negro ──
const BH_V = /* glsl */`${LOGV}
uniform float uSize; uniform vec3 uBhPos;
varying vec2 vUv; varying vec3 vObj;
void main(){
  vUv = position.xy * 2.0;
  vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  mv.xy += position.xy * uSize;
  vObj = (inverse(modelViewMatrix) * mv).xyz + uBhPos;   // el punto del cuadro en el marco del túnel
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;
const BH_F = /* glsl */`${LOGF}
uniform float uSize, uAlpha, uSeed, uTimeL, uSmear, uSpin, uIncl, uDiskRot, uSpinK, uBlur, uDiss, uDissK;
uniform vec3 uHot, uWarm, uCamObj, uBhPos; uniform vec2 uMot;
varying vec2 vUv; varying vec3 vObj;
${NOISE}
${PLASMA}
// emisión del disco a la distancia rd (radios de sombra) y el ángulo th, en su propio plano: rotación kepleriana
// (adentro más rápida), vetas en espiral, más caliente hacia adentro
vec3 diskEm(float rd, float th){
  if (rd < 1.45 || rd > 4.6) return vec3(0.0);
  float om = 2.4 * pow(rd, -1.5);
  float ph = th - uTimeL * om + log(rd) * 2.4;
  float st = fbm(vec3(cos(ph) * rd * 1.6, sin(ph) * rd * 1.6, uSeed), 4) * 0.5 + 0.5;
  float fine = pow(1.0 - abs(snoise(vec3(cos(ph) * rd * 6.0, sin(ph) * rd * 6.0, uSeed + 3.0))), 6.0);
  float prof = smoothstep(1.45, 1.75, rd) * smoothstep(4.6, 2.6, rd) * pow(1.75 / max(rd, 1.75), 1.4);
  return mix(uWarm, uHot, smoothstep(3.2, 1.7, rd)) * prof * (0.35 + 1.0 * st + 0.6 * fine) * 1.9;
}
void main(){
  #include <logdepthbuf_fragment>
  vec2 q0 = vUv * ${BHU.toFixed(1)};
  float r0 = length(q0);
  if (r0 > ${BHU.toFixed(1)}) discard;
  // estela por la velocidad: hacia atrás (el punto de fuga) la imagen se estira
  float par = dot(q0, uMot);
  vec2 perp = q0 - par * uMot;
  vec2 q = (par < 0.0 ? par / (1.0 + uSmear) : par / (1.0 + 0.12 * uSmear)) * uMot + perp;
  // giro (Kerr): la sombra se corre hacia el lado que se acerca y ese lado se aplana (forma de D)
  vec2 sd = vec2(cos(uSpin), sin(uSpin));
  vec2 qs = q - sd * 0.09 * uSpinK;
  float phs = atan(qs.y, qs.x);
  float rS = 1.0 - 0.16 * uSpinK * smoothstep(0.15, 1.0, cos(phs - uSpin));
  float r = length(qs);
  // al pasar junto a la nave se ve difuminado: el borde de la sombra se ablanda
  float soft = 0.015 + 0.55 * uBlur;
  float inS = (1.0 - smoothstep(rS * (1.0 - soft), rS * (1.0 + soft), r)) * (1.0 - 0.35 * uBlur);
  // ── lente gravitatoria sobre el plasma de atrás: el rayo del píxel se desvía hacia el agujero ──
  vec3 o = uCamObj, d = normalize(vObj - o), bd = normalize(uBhPos - o);
  float thS = uSize / ${BHU.toFixed(1)} / length(uBhPos - o);
  float beta = acos(clamp(dot(d, bd), -1.0, 1.0));
  float thE = 1.75 * thS;
  // la desviación se anula de a poco hacia el borde del cuadro: la imagen desviada empalma con la pared real (antes
  // se cortaba en seco y se veía una burbuja)
  float al = min(3.0, thE * thE / max(beta, 1e-6)) * (1.0 - smoothstep(${(BHU * 0.4).toFixed(2)}, ${(BHU * 0.92).toFixed(2)}, r0));
  vec3 ax = cross(d, bd); float axl = length(ax);
  vec3 dl = d;
  if (axl > 1e-7) { ax /= axl; dl = d * cos(al) + cross(ax, d) * sin(al) + ax * dot(ax, d) * (1.0 - cos(al)); }
  // arrastre del espacio: la luz que pasa cerca gira alrededor del eje (más cuanto más cerca)
  float rho = beta / thS, drag = uSpinK * 1.1 / (rho * rho + 0.4);
  float cd = cos(drag), sn = sin(drag);
  dl = dl * cd + cross(bd, dl) * sn + bd * dot(bd, dl) * (1.0 - cd);
  vec3 bg = vec3(0.0);
  float A = dl.y * dl.y + dl.z * dl.z, B = 2.0 * (o.y * dl.y + o.z * dl.z), C = o.y * o.y + o.z * o.z - ${(R * R).toFixed(1)};
  if (A > 1e-8) { float tt = (-B + sqrt(max(0.0, B * B - 4.0 * A * C))) / (2.0 * A); vec3 h = o + dl * tt; bg = wallCol(h.x, atan(h.z, h.y), 0.0, vec2(10.0, 1e4)); }
  // la capa interior también se ve desviada (si no, dentro del cuadro faltaba y se notaba el disco)
  float Ci = o.y * o.y + o.z * o.z - ${(R * 0.74 * R * 0.74).toFixed(1)};
  if (A > 1e-8 && Ci < 0.0) { float ti = (-B + sqrt(max(0.0, B * B - 4.0 * A * Ci))) / (2.0 * A); vec3 hi = o + dl * ti; bg += wallCol(hi.x, atan(hi.z, hi.y), 1.0, vec2(10.0, 1e4)) * 0.55; }
  // ── disco algo inclinado: imagen directa, brillo Doppler y su imagen secundaria sobre la sombra ──
  float cr = cos(uDiskRot), sr = sin(uDiskRot);
  vec2 qd = vec2(cr * q.x + sr * q.y, -sr * q.x + cr * q.y);
  vec2 dp = vec2(qd.x, qd.y / cos(uIncl));
  float rd = length(dp), thd = atan(dp.y, dp.x);
  float front = step(qd.y, 0.0);                               // la mitad cercana del disco pasa por delante de la sombra
  float dop = 1.0 + 0.85 * sin(uIncl) * cos(thd);              // el lado +x del disco se acerca
  vec3 dcol = diskEm(rd, thd) * pow(dop, 3.0);
  dcol = mix(dcol, dcol * vec3(0.75, 0.9, 1.25), clamp(dop - 1.0, 0.0, 1.0)) * mix(vec3(1.0), vec3(1.2, 0.75, 0.55), clamp(1.0 - dop, 0.0, 1.0));
  vec3 em = dcol * mix(1.0 - inS, 1.0, front) * (1.0 - 0.55 * uBlur);
  // imagen secundaria: la cara trasera del disco curvada por encima y por debajo de la sombra, pegada al anillo
  float th2 = atan(qs.y, qs.x);
  if (r > rS && r < rS * 1.5) {
    float tilt = 0.5 + 0.5 * abs(sin(th2 - uDiskRot));
    em += diskEm(1.8 + (r / rS - 1.0) * 5.5, th2 + 3.14159) * 0.6 * tilt * smoothstep(rS * 1.5, rS * 1.08, r);
  }
  // anillo de fotones, más brillante del lado que se acerca
  float rw = 0.028 * (1.0 + 6.0 * uBlur);
  em += uHot * 2.0 / (1.0 + 3.0 * uBlur) * exp(-pow((r - rS * 1.035) / rw, 2.0)) * (0.6 + 0.5 * (1.0 + cos(th2 - uSpin)));
  // composición: dentro del cuadro la pared se reemplaza por su imagen desviada; la sombra es negra
  float wl = (1.0 - smoothstep(${(BHU * 0.35).toFixed(2)}, ${(BHU * 0.95).toFixed(2)}, r0)) * (1.0 - 0.5 * uBlur);
  vec3 col = bg * wl * (1.0 - inS) + em;
  float aOut = max(wl, inS);
  // al pasar junto a la nave se deshace en granos: cada grano se encoge hasta un punto y se apaga a su turno
  if (uDiss > 0.0) {
    // granos redondos con centros al azar (sin grilla visible); a su turno cada uno se encoge hasta un punto y se
    // apaga, primero los de afuera
    float gs = mix(13.0, 6.0, uDissK);   // con poca intensidad, granos finos que casi no se notan
    vec2 g = q0 * gs, gi = floor(g);
    float m = 0.0;
    for (int yy = -1; yy <= 1; yy++) for (int xx = -1; xx <= 1; xx++) {
      vec2 c = gi + vec2(float(xx), float(yy));
      vec2 hh = fract(sin(vec2(dot(c, vec2(127.1, 311.7)), dot(c, vec2(269.5, 183.3))) + uSeed) * 43758.5453);
      vec2 ctr = c + 0.5 + (hh - 0.5) * 0.7;
      float order = hh.x * 0.7 + 0.3 * (1.0 - smoothstep(0.0, ${BHU.toFixed(1)}, length(ctr) / gs));
      float life = clamp((order + 0.2 - uDiss) / 0.4, 0.0, 1.0);
      float rad = 0.95 * life;
      m = max(m, smoothstep(rad, rad * 0.55, length(g - ctr)) * (0.45 + 0.55 * life));
    }
    // intensidad propia de cada agujero: casi siempre un desvanecimiento suave con un grano apenas visible; a veces
    // se rompe de verdad en granos
    float fade = 1.0 - smoothstep(0.1, 1.0, uDiss);
    float k = mix(fade, m * (0.55 + 0.45 * fade), uDissK);
    col *= k; aOut *= k;
  }
  gl_FragColor = vec4(col * uAlpha, aOut * uAlpha);
}`;

// ── estelas: chispas que vienen del fondo y pasan junto a la cabina, estiradas por la velocidad (exposición de
// ≈ 0,1 s). Todo en la GPU: cada una es un cuadro entre su cabeza y su cola, proyectado en pantalla con un ancho en
// píxeles (mín. ~1 px; lo que le falta de ancho se paga en brillo, así las lejanas no titilan) ──
const STREAK_V = /* glsl */`${LOGV}
uniform float uTravel, uLen, uHalfH, uMaxW, uHaloW, uSpan;
attribute vec2 aCorner;            // x: 0 cabeza … 1 cola · y: −1 … 1 de lado a lado
attribute vec4 aP;                 // fase (0…1), radio, ángulo, factor de velocidad
attribute vec3 aCol; attribute vec2 aW;     // x: grosor (m) · y: largo propio (exposición desigual: unas más largas que otras)
varying vec3 vC; varying vec2 vQ; varying float vA; varying float vH; varying float vB;
void main(){
  vB = 0.0;
  float span = ${(FAR + 650).toFixed(1)};
  float x = ${(FAR + 250).toFixed(1)} - mod(aP.x * span + uTravel * aP.w * 560.0, span);
  vec3 h = vec3(x, cos(aP.z) * aP.y, sin(aP.z) * aP.y);
  vec4 vh = modelViewMatrix * vec4(h, 1.0), vt = modelViewMatrix * vec4(h + vec3(uLen * aP.w * uSpan * aW.y, 0.0, 0.0), 1.0);
  // recorte contra un plano cercano (una estela que pasa junto a la cámara sigue visible hasta su cola)
  float zn = -0.6;
  vA = 0.0; vC = aCol; vQ = aCorner;
  if (vh.z > zn && vt.z > zn) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
  if (vh.z > zn) vh = mix(vt, vh, (vt.z - zn) / (vt.z - vh.z));
  if (vt.z > zn) vt = mix(vh, vt, (vh.z - zn) / (vh.z - vt.z));
  vec4 ch = projectionMatrix * vh, ct = projectionMatrix * vt;
  float asp = projectionMatrix[1][1] / projectionMatrix[0][0];
  vec2 d = (ct.xy / ct.w - ch.xy / ch.w) * vec2(asp, 1.0);
  float L = length(d);
  d = L > 1e-6 ? d / L : vec2(1.0, 0.0);
  // ancho del núcleo en píxeles ∝ 1/z (las cercanas, gruesas; las lejanas, hilos): lo que no llega a un píxel se paga
  // en brillo. El cuadro es más ancho que el núcleo: lleva un halo gaussiano suave alrededor (luz dispersada)
  float px = aW.x * projectionMatrix[1][1] * uHalfH / max(0.6, -(aCorner.x < 0.5 ? vh.z : vt.z));
  float pc = clamp(px, 0.75, uMaxW);
  vA = min(1.0, px / pc);
  // (el halo se abre sólo en las estelas largas en pantalla: en una corta, el halo de costado era más ancho que largo
  // y se veía como una rayita perpendicular, un grano de trazos sueltos alrededor del punto de fuga)
  float hk = smoothstep(4.0, 48.0, L * uHalfH);
  float hw = pc * mix(1.0, uHaloW, hk) + 0.4 + 0.8 * hk;
  vH = pc / hw;
  vec4 c = aCorner.x < 0.5 ? ch : ct;
  vec2 off = (vec2(-d.y, d.x) * aCorner.y * hw + d * (aCorner.x < 0.5 ? -1.0 : 1.0) * pc * 1.5) / uHalfH;
  c.xy += off * vec2(1.0 / asp, 1.0) * c.w;
  gl_Position = c;
  // aparecen de a poco en el fondo; las lejanas, más tenues (profundidad)
  vA *= smoothstep(${(FAR + 250).toFixed(1)}, ${(FAR - 900).toFixed(1)}, x) * (0.2 + 0.8 * smoothstep(${FAR.toFixed(1)}, 250.0, x));
  // junto al punto de fuga todas se apilan en pocos píxeles y su suma quemaba el centro en una mancha blanca: ahí se
  // apagan según el ángulo al eje (el centro queda para el destello, con su gradación)
  // (de lejos y cerca del eje son trazos de un píxel, más cortos que anchos: un grano gris que tapaba el destello;
  // ahí se apagan del todo y las estelas nacen del resplandor)
  // El criterio es el largo en pantalla: una estela de menos de ~10 px no se lee como estela sino como un punto
  float th = aP.y / max(x, 1.0);
  vA *= smoothstep(0.02, 0.1, th) * smoothstep(6.0, 26.0, L * uHalfH) * (0.4 + 0.6 * smoothstep(${(FAR * 0.8).toFixed(1)}, ${(FAR * 0.45).toFixed(1)}, x));
  // y en pantalla: alrededor del punto de fuga (donde está el destello) no se dibuja ninguna, sea cual sea su largo
  vec4 cv = projectionMatrix * (modelViewMatrix * vec4(1.0, 0.0, 0.0, 0.0));
  if (cv.w > 1e-4) {
    float dv = length((ct.xy / ct.w - cv.xy / cv.w) * vec2(asp, 1.0)) * uHalfH;
    vA *= smoothstep(uHalfH * 0.07, uHalfH * 0.22, dv);
  }
  // desenfoque de las que pasan muy cerca (fuera del plano de foco y con el barrido de la exposición): el núcleo se
  // abre y se ablanda en vez de ser una línea dura y gruesa
  vB = smoothstep(2.5, uMaxW * 1.6, px);
  #include <logdepthbuf_vertex>
}`;
const STREAK_F = /* glsl */`${LOGF}
uniform float uK, uCoreK, uHaloK; varying vec3 vC; varying vec2 vQ; varying float vA; varying float vH; varying float vB;
void main(){
  #include <logdepthbuf_fragment>
  // perfil gaussiano: núcleo HDR (se satura a blanco, como en la película) y halo del color de la estela; las cercanas,
  // desenfocadas: núcleo más ancho y más tenue (la misma energía repartida)
  float y = vQ.y / vH;
  float core = exp(-y * y * 1.4 * mix(1.0, 0.16, vB)) * mix(1.0, 0.5, vB), halo = exp(-vQ.y * vQ.y * mix(4.5, 2.6, vB));
  // la cabeza aparece sin borde duro; la cola se apaga despacio (exposición de la cámara)
  float along = pow(1.0 - vQ.x, 1.4) * (0.35 + 0.65 * smoothstep(1.0, 0.0, vQ.x)) * smoothstep(0.0, 0.05, vQ.x);
  float a = along * vA * uK;
  // corrimiento Doppler a lo largo de la estela: la cabeza (lo que viene) azulada, la cola (lo que se va) rojiza
  vec3 dop = mix(vec3(0.8, 0.92, 1.18), vec3(1.14, 0.9, 0.74), smoothstep(0.0, 1.0, vQ.x));
  vec3 cc = vC * dop;
  float L = max(cc.r, max(cc.g, cc.b));
  vec3 hue = cc / max(L, 1e-4);
  float e = L * core * a * 1.6;
  // el núcleo conserva el color de su estrella (ámbar, blanca, azul); sólo las muy brillantes se queman a blanco
  vec3 c = mix(hue, vec3(1.0), smoothstep(1.2, 3.5, e)) * (1.0 - exp(-e)) * uCoreK + cc * halo * a * uHaloK;
  gl_FragColor = vec4(min(c, vec3(1.0)), 1.0);
}`;

// ── restos de un agujero negro: puntos con su propio brillo ──
const DEB_V = /* glsl */`${LOGV}
uniform float uScale; attribute float aSize; attribute vec3 aCol; attribute float aA; varying vec3 vC; varying float vA;
void main(){ vC = aCol; vA = aA; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv; gl_PointSize = aSize * uScale / max(1.0, -mv.z);
#include <logdepthbuf_vertex>
}`;
const DEB_F = /* glsl */`${LOGF}
varying vec3 vC; varying float vA;
void main(){
  #include <logdepthbuf_fragment>
  vec2 p = gl_PointCoord - 0.5; float r = length(p) * 2.0; float a = exp(-r * r * 4.0) * vA * 1.8;
  gl_FragColor = vec4(vC * a, a);
}`;

// ── rayos: cintas de frente a la nave; v cruza la cinta, aI = intensidad del tramo (las ramas se apagan hacia la punta) ──
const BOLT_V = /* glsl */`${LOGV}
attribute float aV; attribute float aI; varying float vV; varying float vI;
void main(){ vV = aV; vI = aI; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
#include <logdepthbuf_vertex>
}`;
const BOLT_F = /* glsl */`${LOGF}
uniform float uA, uGlow; varying float vV; varying float vI;
void main(){
  #include <logdepthbuf_fragment>
  float d = abs(vV);
  // núcleo fino casi blanco, halo de aire ionizado violeta azulado; el canal sigue tenue entre golpes
  vec3 c = vec3(0.92, 0.95, 1.0) * exp(-d * d * 70.0) * 2.4 * uA + vec3(0.5, 0.45, 1.0) * exp(-d * d * 4.0) * (0.55 * uA + uGlow);
  gl_FragColor = vec4(c * vI, 1.0);
}`;

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
// nubes que pasan: azules, violetas, doradas, cian y rosadas (como las líneas de emisión de una nebulosa)
const RAINBOW: [number, number, number][][] = [
  [[0.05, 0.09, 0.35], [0.45, 0.68, 1.0]], [[0.22, 0.06, 0.34], [0.78, 0.5, 1.0]], [[0.35, 0.17, 0.05], [1.0, 0.78, 0.45]],
  [[0.04, 0.18, 0.28], [0.5, 0.92, 1.0]], [[0.3, 0.06, 0.15], [1.0, 0.55, 0.7]],
];
const randUnit = () => { const v = new THREE.Vector3(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)); return v.lengthSq() > 1e-6 ? v.normalize() : new THREE.Vector3(1, 0, 0); };

type U = Record<string, { value: number | THREE.Vector3 | THREE.Vector2 }>;
interface Neb { m: THREE.Mesh; u: U; p: THREE.Vector3; v: number; size: number }
interface Bh { m: THREE.Mesh; u: U; p: THREE.Vector3; v: number; live: boolean; diss: number; dissK: number }
interface Bolt { m: THREE.Mesh; life: number; max: number; strokes: number[] }

/** Rayo fractal: desplazamiento del punto medio, perpendicular al tramo, cada nivel con la mitad (algo más) de amplitud. */
function fractal(A: THREE.Vector3, B: THREE.Vector3, depth: number, rough: number): THREE.Vector3[] {
  let pts = [A.clone(), B.clone()];
  let disp = A.distanceTo(B) * rough;
  for (let l = 0; l < depth; l++) {
    const np = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], dir = b.clone().sub(a).normalize();
      const off = randUnit(); off.addScaledVector(dir, -off.dot(dir)).normalize();
      np.push(a.clone().add(b).multiplyScalar(0.5).addScaledVector(off, rnd(-1, 1) * disp), b);
    }
    pts = np; disp *= 0.56;
  }
  return pts;
}

export class WarpTunnel {
  group = new THREE.Group();
  /** Tránsito con la lente del plegado (warpFold.ts) en vez del túnel: el clima (tormentas, calmas, sacudones) y la
   *  envolvente del viaje se siguen calculando, porque sacuden la nave y animan la lente, pero el túnel no se dibuja,
   *  lo de afuera de la burbuja queda a la vista (deformado por la lente) y sólo queda una luz tenue azulada del anillo. */
  lensMode = true;
  private active = false;
  /** Destello de las descargas (0…1): ilumina la cabina. */
  flash = 0;
  /** Densidad elegida en los ajustes de partículas (0 apagadas … 1 completas). */
  density = 1;
  private wallU = { uTime: { value: 0 }, uK: { value: 0 }, uFlash: { value: 0 }, uStorm: { value: 0 }, uDetail: { value: 1 } };
  /** Tormenta de plasma en curso (0…1, con sus ráfagas): sacude la nave y hace crujir la estructura. */
  storm = 0;
  /** Calma (0…1): el plasma se vuelve tenue. */
  calm = 0;
  private wx: { state: 'normal' | 'calm' | 'storm'; until: number } = { state: 'normal', until: 0 };
  private stormS = 0; private jolt = 0;
  /** Sacudón pendiente (0…1): lo toma la cabina (golpe de cámara) y el sonido (impacto en la estructura). */
  takeJolt(): number { const j = this.jolt; this.jolt = 0; return j; }
  private ptU = { uScale: { value: 380 }, uK: { value: 0 } };
  private streakU = { uTravel: { value: 0 }, uLen: { value: 60 }, uHalfH: { value: 450 }, uK: { value: 0 }, uMaxW: { value: 9 }, uHaloW: { value: 3.2 }, uSpan: { value: 1 }, uCoreK: { value: 1 }, uHaloK: { value: 0.16 } };
  // haces: pocas estelas anchas y largas, sin núcleo (sólo el perfil gaussiano): la luz volumétrica que llena el túnel
  private beamU = { uTravel: { value: 0 }, uLen: { value: 60 }, uHalfH: { value: 450 }, uK: { value: 0 }, uMaxW: { value: 90 }, uHaloW: { value: 1.0 }, uSpan: { value: 3.2 }, uCoreK: { value: 0 }, uHaloK: { value: 0.5 } };
  private beamGeo = new THREE.InstancedBufferGeometry();
  private streakGeo = new THREE.InstancedBufferGeometry();
  private deb!: THREE.Points; private debPos = new Float32Array(NDEB * 3); private debCol = new Float32Array(NDEB * 3);
  private debA = new Float32Array(NDEB); private debSize = new Float32Array(NDEB); private debVel = new Float32Array(NDEB * 3);
  private debLife = new Float32Array(NDEB); private debMax = new Float32Array(NDEB); private debPk = new Float32Array(NDEB); private debNext = 0; private debAcc = 0;
  private glow: THREE.Mesh; private glowU = { uColor: { value: new THREE.Vector3(1.0, 0.8, 0.55) }, uAlpha: { value: 0 }, uSize: { value: 1500 }, uTime: { value: 0 } };
  /** Color de la luz que el túnel echa sobre la cabina (el promedio del gas que se ve): la luz de la cabina lo puede seguir. */
  lightColor = new THREE.Color(0.62, 0.74, 1.0);
  private nebs: Neb[] = []; private bhs: Bh[] = []; private bolts: Bolt[] = [];
  private boltMat: THREE.ShaderMaterial[] = [];
  /** Intensidad del tramo en curso (envolvente del viaje): la cabina la sigue. */
  intensity = 1;
  private nextGleam = 0; private gleamA = 0; private gleamAng = 0; private gleamT = 9;
  private t = 0; private k = 0; private tEnter = -1; private nextBolt = 0; private nextBh = 3; private speed = 1;
  // luz del túnel sobre todo lo que hay dentro de la burbuja (cabina, casco): un relleno hemisférico, adelante el núcleo
  // blanco tibio y atrás y a los lados el gas azul. Va en la escena desde el primer cuadro con intensidad 0 fuera del
  // tránsito: prenderla y apagarla cambiaría el número de luces y obligaría a recompilar todos los materiales de golpe
  private fill = new THREE.HemisphereLight(0xcfe0ff, 0x1a3a9a, 0);
  // y la luz dura del punto de fuga (blanco tibio): recorta los bordes del casco y entra por el parabrisas
  private beam = new THREE.DirectionalLight(0xfff0dc, 0);
  // las mismas, aparte para la cabina (sus capas): adentro la luz del túnel entra por todo el parabrisas y tiene que
  // leerse sobre materiales oscuros; afuera, sobre el casco claro, con la mitad alcanza
  private fillCab = new THREE.HemisphereLight(0xcfe0ff, 0x1a3a9a, 0);
  private beamCab = new THREE.DirectionalLight(0xfff0dc, 0);
  private fillIn = false;
  // las luces del exterior (sol, brillo del planeta, relleno del cielo) se apagan dentro de la burbuja: el exterior
  // plegado no ilumina; se devuelven al terminar cada dibujo
  private dimmed: [THREE.Light, number][] = [];
  private fwd = new THREE.Vector3(); private side = new THREE.Vector3();
  // el exterior se pliega: lo que quedó afuera de la burbuja (estrellas, cielo, planetas, estaciones) no se ve
  private shipQ = new THREE.Quaternion();
  private hooked: THREE.Object3D | null = null;
  private hiddenOut: THREE.Object3D[] = [];

  constructor() {
    this.group.visible = false;
    this.fill.position.set(1, 0, 0); this.fill.layers.set(0);
    this.beam.position.set(10, 0, 0); this.beam.layers.set(0);
    for (const l of [this.fillCab, this.beamCab]) { l.layers.enableAll(); l.layers.disable(0); }
    // paredes: la exterior y una capa interior más rala y rápida (profundidad)
    for (const [layer, rad, amp] of [[0, R, 1], [1, R * 0.74, 0.55]]) {
      const wg = new THREE.CylinderGeometry(rad, rad, FAR + 400, 128, 160, true);
      wg.rotateZ(-Math.PI / 2); wg.translate((FAR - 400) / 2, 0, 0);   // eje sobre +X, de −400 a FAR
      const wu = { ...this.wallU, uLayer: { value: layer }, uAmp: { value: amp }, uRad: { value: rad }, uOutside: { value: 0 } };
      const wall = new THREE.Mesh(wg, new THREE.ShaderMaterial({ uniforms: wu, vertexShader: WALL_V, fragmentShader: WALL_F,
        side: THREE.DoubleSide, transparent: true, depthWrite: false, ...SCREEN }));
      wall.renderOrder = layer; wall.frustumCulled = false;
      // ¿la cámara está afuera del túnel? (vista externa lejana): entonces se ve como un gas, sin silueta
      const cl = new THREE.Vector3();
      wall.onBeforeRender = (_r, _s, camera) => {
        cl.copy(camera.position); this.group.worldToLocal(cl);
        const rr = Math.hypot(cl.y, cl.z);
        wu.uOutside.value = Math.max(Math.min(1, Math.max(0, (rr - rad * 0.6) / (rad * 0.4))), cl.x < -300 || cl.x > FAR ? 1 : 0);
      };
      this.group.add(wall);
    }
    // luz del fondo
    const quad = new THREE.PlaneGeometry(1, 1);
    this.glow = new THREE.Mesh(quad, new THREE.ShaderMaterial({ uniforms: this.glowU, vertexShader: BILL_V, fragmentShader: GLOW_F, transparent: true, depthWrite: false, ...SCREEN }));
    this.glow.position.set(FAR - 150, 0, 0); this.glow.renderOrder = 2; this.glow.frustumCulled = false;
    this.group.add(this.glow);
    // nebulosas
    for (let i = 0; i < NNEB; i++) {
      const [c1, c2] = RAINBOW[i % RAINBOW.length];
      const u: U = { uTime: { value: 0 }, uSeed: { value: Math.random() * 50 }, uAlpha: { value: 0 }, uDiss: { value: 0 }, uSize: { value: 400 }, uStretch: { value: 1.8 }, uDetail: { value: 1 }, uC1: { value: new THREE.Vector3(...c1) }, uC2: { value: new THREE.Vector3(...c2) } };
      const m = new THREE.Mesh(quad, new THREE.ShaderMaterial({ uniforms: u, vertexShader: NEB_V, fragmentShader: NEB_F, transparent: true, depthWrite: false,
        blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor }));
      m.renderOrder = 3; m.frustumCulled = false;
      const n: Neb = { m, u, p: new THREE.Vector3(), v: 0, size: 0 };
      this.spawnNeb(n, rnd(200, FAR));
      this.nebs.push(n); this.group.add(m);
    }
    // agujeros negros (alfa premultiplicado: la imagen desviada reemplaza la pared, el disco suma luz, la sombra tapa)
    for (let i = 0; i < NBH; i++) {
      const u: U = {
        ...this.wallU, uSeed: { value: Math.random() * 50 }, uAlpha: { value: 0 }, uSize: { value: 300 }, uTimeL: { value: 0 }, uSmear: { value: 0 },
        uSpin: { value: 0 }, uSpinK: { value: 1 }, uIncl: { value: 0.3 }, uDiskRot: { value: 0 }, uBlur: { value: 0 }, uDiss: { value: 0 }, uDissK: { value: 0.3 },
        uHot: { value: new THREE.Vector3(1.0, 0.92, 0.75) }, uWarm: { value: new THREE.Vector3(1.0, 0.45, 0.12) },
        uCamObj: { value: new THREE.Vector3() }, uBhPos: { value: new THREE.Vector3() }, uMot: { value: new THREE.Vector2(1, 0) },
      };
      const m = new THREE.Mesh(quad, new THREE.ShaderMaterial({ uniforms: u, vertexShader: BH_V, fragmentShader: BH_F, transparent: true, depthWrite: false,
        blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor }));
      m.renderOrder = 4; m.frustumCulled = false; m.visible = false;
      const b: Bh = { m, u, p: new THREE.Vector3(), v: 0, live: false, diss: 0, dissK: 0.3 };
      // cámara en el marco del túnel y dirección en pantalla del movimiento aparente (para la estela)
      const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3();
      m.onBeforeRender = (_r, _s, camera) => {
        const cam = u.uCamObj.value as THREE.Vector3; cam.copy(camera.position); this.group.worldToLocal(cam);
        tmpA.copy(b.p).applyMatrix4(this.group.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
        tmpB.copy(b.p).add(new THREE.Vector3(-40, 0, 0)).applyMatrix4(this.group.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
        const mv = u.uMot.value as THREE.Vector2;
        mv.set(tmpB.x / -tmpB.z - tmpA.x / -tmpA.z, tmpB.y / -tmpB.z - tmpA.y / -tmpA.z);
        if (mv.lengthSq() > 1e-12) mv.normalize(); else mv.set(1, 0);   // hacia donde se mueve en la pantalla: la estela queda del otro lado, hacia el punto de fuga
        // velocidad angular aparente → largo de la estela
        const D = tmpA.length(), sinT = Math.sqrt(Math.max(0, 1 - (-tmpA.z / D) ** 2));
        u.uSmear.value = Math.min(1.2, (b.v * this.speed * sinT / D) * 0.9) + 1.6 * (u.uBlur.value as number);
      };
      this.bhs.push(b); this.group.add(m);
    }
    // estelas: un cuadro (cabeza/cola × dos lados) repetido por instancia; la posición la calcula la GPU
    const sg = this.streakGeo;
    sg.setAttribute('aCorner', new THREE.Float32BufferAttribute([0, -1, 0, 1, 1, -1, 1, 1], 2));
    sg.setIndex([0, 2, 1, 1, 2, 3]);
    const sp = new Float32Array(NP * 4), col = new Float32Array(NP * 3), wid = new Float32Array(NP * 2);
    // temperaturas de color estelares (O/B azules, A blanco azuladas, F blancas, G amarillas, K ámbar, M rojizas)
    const TEMP: [number, number[]][] = [[0.1, [0.52, 0.66, 1.0]], [0.32, [0.74, 0.84, 1.0]], [0.56, [1.0, 0.97, 0.93]], [0.75, [1.0, 0.86, 0.62]], [0.91, [1.0, 0.68, 0.38]], [1.01, [1.0, 0.5, 0.3]]];
    for (let i = 0; i < NP; i++) {
      // jerarquía como en un campo estelar real (y como en una toma con exposición larga): ≈ 6 % de estelas «héroe»
      // brillantes, gruesas y largas, casi todas cerca de la cabina (son las que se ven pasar y desenfocadas); ≈ 20 %
      // medianas; el resto, hilos muy tenues y finos que sólo dan textura. El grosor, el largo y el brillo siguen a la
      // magnitud, con dispersión propia (no hay dos iguales)
      const u = Math.random();
      const cls = u < 0.06 ? 2 : u < 0.26 ? 1 : 0;
      const m = cls === 2 ? rnd(0.7, 1) : cls === 1 ? rnd(0.3, 0.75) : Math.pow(Math.random(), 1.8) * 0.35;
      // radio: casi todas lejos del casco (no atraviesan la nave); algunas (y muchas de las brillantes) rozan la cabina
      const r = Math.random() < (cls === 2 ? 0.5 : cls === 1 ? 0.08 : 0.02) ? rnd(7, 36) : Math.sqrt(rnd(0.01, 0.9)) * R * 0.95;
      // velocidad propia: las héroe, más parejas y rápidas (largas); las tenues, de todo
      sp.set([Math.random(), r, rnd(0, Math.PI * 2), cls === 2 ? rnd(1.3, 2.4) : rnd(0.5, 2.4)], i * 4);
      // las brillantes, más a menudo azules o blancas (las estrellas que se ven a simple vista); algunas ámbar
      const c = cls === 2 ? (Math.random() < 0.8 ? Math.random() * 0.56 : rnd(0.56, 0.95)) : Math.random();
      const cc = TEMP.find(t => c < t[0])![1];
      const b = cls === 2 ? rnd(2.4, 4.6) : cls === 1 ? 0.45 + 1.3 * m : 0.1 + 0.9 * m;
      col.set(cc.map(v => v * b), i * 3);
      wid[i * 2] = cls === 2 ? rnd(0.4, 1.0) : cls === 1 ? rnd(0.08, 0.22) : rnd(0.025, 0.07);
      wid[i * 2 + 1] = cls === 2 ? rnd(1.4, 2.8) : cls === 1 ? rnd(0.5, 1.6) : rnd(0.2, 1.1);
    }
    sg.setAttribute('aP', new THREE.InstancedBufferAttribute(sp, 4));
    sg.setAttribute('aCol', new THREE.InstancedBufferAttribute(col, 3));
    sg.setAttribute('aW', new THREE.InstancedBufferAttribute(wid, 2));
    sg.instanceCount = NP;
    const streaks = new THREE.Mesh(sg, new THREE.ShaderMaterial({ uniforms: this.streakU, vertexShader: STREAK_V, fragmentShader: STREAK_F, transparent: true, depthWrite: false, ...SCREEN, side: THREE.DoubleSide }));
    streaks.renderOrder = 5; streaks.frustumCulled = false;
    // el ancho en píxeles depende del alto del destino (la pantalla o el búfer del posproceso)
    const sz = new THREE.Vector2();
    streaks.onBeforeRender = (r) => { const rt = r.getRenderTarget(); this.streakU.uHalfH.value = this.beamU.uHalfH.value = (rt ? rt.height : r.getDrawingBufferSize(sz).y) / 2; };
    this.group.add(streaks);
    // haces de luz: anchos (metros), largos y tenues, con perfil gaussiano; se suman unos a otros y dan el volumen de
    // luz que corre por el túnel (como los rayos de luz en el polvo), con el color del gas: casi todos fríos, algunos dorados
    const bg = this.beamGeo;
    bg.setAttribute('aCorner', sg.getAttribute('aCorner')); bg.setIndex(sg.getIndex());
    const bp = new Float32Array(NBEAM * 4), bc = new Float32Array(NBEAM * 3), bw = new Float32Array(NBEAM * 2);
    for (let i = 0; i < NBEAM; i++) {
      bp.set([Math.random(), R * (0.12 + 0.8 * Math.sqrt(Math.random())), rnd(0, Math.PI * 2), rnd(0.5, 1.4)], i * 4);
      const c = Math.random(), k = rnd(0.25, 1) ** 1.6;
      // (saturados: sumados en pantalla, los haces blanquecinos lavaban el túnel a un gris lila)
      const cc = c < 0.58 ? [0.22, 0.45, 1.0] : c < 0.8 ? [0.55, 0.7, 1.0] : c < 0.93 ? [1.0, 0.66, 0.34] : [0.7, 0.42, 1.0];
      bc.set(cc.map(v => v * 0.3 * k), i * 3); bw[i * 2] = rnd(1.5, 10) * (Math.random() < 0.2 ? 0.45 : 1); bw[i * 2 + 1] = rnd(0.5, 1.6);
    }
    bg.setAttribute('aP', new THREE.InstancedBufferAttribute(bp, 4));
    bg.setAttribute('aCol', new THREE.InstancedBufferAttribute(bc, 3));
    bg.setAttribute('aW', new THREE.InstancedBufferAttribute(bw, 2));
    bg.instanceCount = NBEAM;
    const beams = new THREE.Mesh(bg, new THREE.ShaderMaterial({ uniforms: this.beamU, vertexShader: STREAK_V, fragmentShader: STREAK_F, transparent: true, depthWrite: false, ...SCREEN, side: THREE.DoubleSide }));
    beams.renderOrder = 4; beams.frustumCulled = false;
    this.group.add(beams);
    // restos de los agujeros negros que se disuelven
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.BufferAttribute(this.debPos, 3));
    dg.setAttribute('aCol', new THREE.BufferAttribute(this.debCol, 3));
    dg.setAttribute('aSize', new THREE.BufferAttribute(this.debSize, 1));
    dg.setAttribute('aA', new THREE.BufferAttribute(this.debA, 1));
    this.deb = new THREE.Points(dg, new THREE.ShaderMaterial({ uniforms: this.ptU, vertexShader: DEB_V, fragmentShader: DEB_F, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.deb.renderOrder = 5; this.deb.frustumCulled = false;
    this.group.add(this.deb);
    // descargas (la geometría se arma en cada golpe)
    for (let i = 0; i < NBOLT; i++) {
      const mat = new THREE.ShaderMaterial({ uniforms: { uA: { value: 0 }, uGlow: { value: 0 } }, vertexShader: BOLT_V, fragmentShader: BOLT_F, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
      const m = new THREE.Mesh(new THREE.BufferGeometry(), mat);
      m.renderOrder = 6; m.frustumCulled = false; m.visible = false;
      this.boltMat.push(mat);
      this.bolts.push({ m, life: 0, max: 0, strokes: [] }); this.group.add(m);
    }
  }

  setPixelRatio(pr: number) { this.ptU.uScale.value = pr * 380; }

  /** Engancha a la escena (una vez) el ocultamiento del exterior: en la pasada del exterior (capa 0) esconde lo que quedó
   *  afuera de la burbuja y lo devuelve al terminar el dibujo. Quedan el túnel, las luces y la nave (en el origen, con
   *  su actitud: casco y chorros en la vista externa); la cabina va en otra pasada y no se toca. */
  private hookB: THREE.Object3D['onBeforeRender'] | null = null;
  private hookA: THREE.Object3D['onAfterRender'] | null = null;
  private hook() {
    const sc = this.group.parent;
    if (!sc || !(sc as THREE.Scene).isScene) return;
    // (si alguien reemplazó los ganchos de la escena después del nuestro, se vuelven a envolver: sin ellos, lo de afuera
    // de la burbuja, como la estación de la que se acaba de salir, quedaba dibujado dentro del túnel)
    if (this.hooked === sc && sc.onBeforeRender === this.hookB && sc.onAfterRender === this.hookA) return;
    this.hooked = sc;
    const before = sc.onBeforeRender === this.hookB ? THREE.Object3D.prototype.onBeforeRender : sc.onBeforeRender;
    const after = sc.onAfterRender === this.hookA ? THREE.Object3D.prototype.onAfterRender : sc.onAfterRender;
    this.hookB = sc.onBeforeRender = (...a: Parameters<typeof before>) => { before.apply(sc, a); this.cullOutside(sc, a[2]); };
    this.hookA = sc.onAfterRender = (...a: Parameters<typeof after>) => { this.restoreOutside(); after.apply(sc, a); };
  }
  private open = 0;
  private cullOutside(sc: THREE.Object3D, cam: THREE.Camera) {
    this.restoreOutside();
    if (!this.active || this.open <= 0) return;
    // en todas las pasadas (exterior y cabina): el sol y las demás luces de afuera ceden a la luz del túnel
    const kd = 1 - 0.93 * this.open;
    for (const c of sc.children) {
      const l = c as THREE.Light;
      if (!l.isLight || l === this.fill || l === this.beam || l === this.fillCab || l === this.beamCab || (l as THREE.AmbientLight).isAmbientLight) continue;
      this.dimmed.push([l, l.intensity]); l.intensity *= kd;
    }
    if (this.lensMode || this.open < 0.5 || cam.layers.mask !== 1) return;
    for (const c of sc.children) {
      if (c === this.group || !c.visible || (c as THREE.Light).isLight) continue;
      if (c.position.lengthSq() < 1e-6 && Math.abs(c.quaternion.dot(this.shipQ)) > 0.99999) continue;   // la nave
      c.visible = false; this.hiddenOut.push(c);
    }
  }
  private restoreOutside() {
    for (const o of this.hiddenOut) o.visible = true;
    this.hiddenOut.length = 0;
    for (const [l, i] of this.dimmed) l.intensity = i;
    this.dimmed.length = 0;
  }

  /** Lluvia de partículas de un agujero negro que se disuelve: salen de su disco y su anillo, con su color. */
  private emitDebris(b: Bh, count: number) {
    this.debAcc += count;
    const size = b.u.uSize.value as number, rS = size / BHU;
    const hot = b.u.uHot.value as THREE.Vector3, warm = b.u.uWarm.value as THREE.Vector3;
    while (this.debAcc >= 1) {
      this.debAcc -= 1;
      const i = this.debNext; this.debNext = (this.debNext + 1) % NDEB;
      const a = rnd(0, Math.PI * 2), rr = rS * (Math.random() < 0.35 ? rnd(1.0, 1.15) : rnd(1.5, 4.2));   // del anillo o del disco
      const ou = new THREE.Vector3(0, Math.cos(a), Math.sin(a));
      this.debPos.set([b.p.x + rnd(-0.3, 0.3) * rS, b.p.y + ou.y * rr, b.p.z + ou.z * rr], i * 3);
      // siguen el movimiento del agujero y se abren hacia afuera, girando con el disco
      const sp = rnd(10, 55), sw = rnd(10, 40);
      this.debVel.set([-b.v * this.speed * rnd(0.7, 1.0), ou.y * sp - ou.z * sw, ou.z * sp + ou.y * sw], i * 3);
      const c = Math.random(), col = c < 0.4 ? hot : warm;
      this.debCol.set([col.x, col.y, col.z], i * 3);
      this.debSize[i] = rnd(1.0, 3.2) * (rr < rS * 1.2 ? 1.3 : 1) * (0.6 + 0.4 * b.dissK);
      this.debPk[i] = 0.25 + 0.75 * b.dissK;
      this.debMax[i] = this.debLife[i] = rnd(1.2, 2.8);
    }
  }

  private spawnNeb(n: Neb, x = FAR + rnd(0, 300)) {
    const r = R * rnd(0.35, 0.85), a = rnd(0, Math.PI * 2);   // alrededor del eje, no sobre él (no se apilan en el centro)
    n.p.set(x, Math.cos(a) * r, Math.sin(a) * r); n.v = rnd(200, 420); n.size = rnd(320, 680);
    n.u.uSeed.value = Math.random() * 50;
  }
  private spawnBh(b: Bh) {
    // cerca de la pared: pasa por el costado (nunca por el eje, donde va la nave)
    const a = rnd(0, Math.PI * 2), r = R * rnd(0.6, 0.78);
    b.p.set(FAR + 200, Math.cos(a) * r, Math.sin(a) * r); b.v = rnd(380, 620); b.live = true; b.diss = 0;
    // intensidad de la disolución: casi siempre sutil, de vez en cuando intensa
    b.dissK = 0.06 + 0.94 * Math.pow(Math.random(), 2.6); b.u.uDissK.value = b.dissK;
    const u = b.u;
    u.uSize.value = rnd(110, 190); u.uSeed.value = Math.random() * 50;
    u.uSpin.value = rnd(0, Math.PI * 2); u.uSpinK.value = rnd(0.5, 1); u.uIncl.value = rnd(0.2, 0.5); u.uDiskRot.value = rnd(0, Math.PI * 2);
    (u.uBhPos.value as THREE.Vector3).copy(b.p);
    const hot = Math.random() < 0.5;   // discos más calientes (blanco azulado) o más fríos (anaranjados)
    (u.uHot.value as THREE.Vector3).set(hot ? 0.85 : 1.0, hot ? 0.92 : 0.88, hot ? 1.0 : 0.7);
    (u.uWarm.value as THREE.Vector3).set(hot ? 0.6 : 1.0, hot ? 0.55 : 0.42, hot ? 1.0 : 0.1);
  }
  private strike(b: Bolt) {
    // un arco de pared a pared (curvado lejos del eje: no atraviesa la nave) o una descarga que corre sobre la pared
    const across = Math.random() < 0.45;
    const x0 = rnd(110, 750), a0 = rnd(0, Math.PI * 2);
    const a1 = across ? a0 + Math.PI + rnd(-1.0, 1.0) : a0 + rnd(-0.9, 0.9);
    const wall = (x: number, a: number, rr = R * 0.97) => new THREE.Vector3(x, Math.cos(a) * rr, Math.sin(a) * rr);
    const P0 = wall(x0, a0), P1 = wall(x0 + rnd(-120, 180), a1);
    const keepOut = (pts: THREE.Vector3[], minR: number, maxR: number) => pts.forEach(p => { const rr = Math.hypot(p.y, p.z) || 1, w = Math.min(maxR, Math.max(minR, rr)); p.y *= w / rr; p.z *= w / rr; });
    // el principal: por la pared, o cruzando por un arco alejado del eje
    let main: THREE.Vector3[];
    if (across) {
      const mid = P0.clone().add(P1).multiplyScalar(0.5); const mr = Math.hypot(mid.y, mid.z) || 1;
      const bend = R * rnd(0.45, 0.6) / mr; const M = new THREE.Vector3(mid.x, mid.y * bend, mid.z * bend);
      if (mr < 1) M.set(mid.x, Math.cos(a0 + Math.PI / 2) * R * 0.5, Math.sin(a0 + Math.PI / 2) * R * 0.5);
      main = [...fractal(P0, M, 5, 0.22), ...fractal(M, P1, 5, 0.22).slice(1)];
      keepOut(main, R * 0.4, R * 0.98);
    } else { main = fractal(P0, P1, 6, 0.2); keepOut(main, R * 0.86, R * 0.99); }
    // ramas (y alguna sub-rama), que se afinan y se apagan hacia la punta
    const lines: { pts: THREE.Vector3[]; w0: number; i0: number; taper: number }[] = [{ pts: main, w0: 3.2, i0: 1, taper: 0.35 }];
    const nb = 2 + Math.floor(Math.random() * 3);
    for (let k = 0; k < nb; k++) {
      const j = Math.floor(rnd(0.15, 0.85) * (main.length - 1));
      const dir = main[Math.min(main.length - 1, j + 2)].clone().sub(main[j]).normalize();
      const turn = randUnit(); turn.addScaledVector(dir, -turn.dot(dir)).normalize();
      const L = main[0].distanceTo(main[main.length - 1]) * rnd(0.2, 0.42);
      const end = main[j].clone().addScaledVector(dir.clone().multiplyScalar(Math.cos(0.6)).addScaledVector(turn, Math.sin(0.6)).normalize(), L);
      const br = fractal(main[j], end, 5, 0.24); keepOut(br, R * 0.35, R * 0.99);
      lines.push({ pts: br, w0: 1.8, i0: 0.65, taper: 0.85 });
      if (Math.random() < 0.5) {
        const jj = Math.floor(rnd(0.3, 0.7) * (br.length - 1));
        const e2 = br[jj].clone().add(randUnit().multiplyScalar(L * 0.45));
        const sb = fractal(br[jj], e2, 4, 0.25); keepOut(sb, R * 0.35, R * 0.99);
        lines.push({ pts: sb, w0: 1.1, i0: 0.4, taper: 0.9 });
      }
    }
    // cintas de frente a la nave, con el ancho y la intensidad de cada tramo
    const pos: number[] = [], vv: number[] = [], ii: number[] = [], idx: number[] = [];
    for (const ln of lines) {
      const base = pos.length / 3, n = ln.pts.length;
      for (let j = 0; j < n; j++) {
        const p = ln.pts[j], d = ln.pts[Math.min(n - 1, j + 1)].clone().sub(ln.pts[Math.max(0, j - 1)]).normalize();
        const u = j / (n - 1), w = ln.w0 * (1 - ln.taper * u) * 3.2;
        const side = new THREE.Vector3().crossVectors(d, p.clone().normalize()).normalize().multiplyScalar(w);
        const a = p.clone().sub(side), c = p.clone().add(side);
        pos.push(a.x, a.y, a.z, c.x, c.y, c.z); vv.push(-1, 1);
        const I = ln.i0 * (1 - ln.taper * u * 0.8); ii.push(I, I);
        if (j < n - 1) { const q = base + j * 2; idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aV', new THREE.Float32BufferAttribute(vv, 1));
    g.setAttribute('aI', new THREE.Float32BufferAttribute(ii, 1));
    g.setIndex(idx);
    b.m.geometry.dispose(); b.m.geometry = g;
    // golpes de retorno: dos o tres pulsos en ≈ 0,2 s y el canal tenue hasta apagarse
    b.strokes = [0, rnd(0.045, 0.09)]; if (Math.random() < 0.6) b.strokes.push(rnd(0.12, 0.2));
    b.max = b.life = rnd(0.32, 0.5); b.m.visible = true;
  }

  /** transit: hay tránsito en curso · dt: tiempo real del cuadro (s). */
  /** Intensidad del túnel a lo largo del viaje (0…1): tenue al salir, crece hasta la mitad y se atenúa hacia el final. */
  static envelope(p: number): number {
    const s = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    return 0.2 + 0.8 * s(0.03, 0.5, p) * (1 - s(0.62, 1.0, p));
  }

  /** transit: hay tránsito en curso · dt: tiempo real del cuadro (s) · progress: fracción del tramo recorrida. */
  update(transit: boolean, dt: number, shipQ: THREE.Quaternion, progress = 0.5) {
    if (!this.fillIn && this.group.parent) { this.group.parent.add(this.fill, this.beam, this.fillCab, this.beamCab); this.fillIn = true; }
    this.active = transit;
    if (!transit) { this.fill.intensity = this.beam.intensity = this.fillCab.intensity = this.beamCab.intensity = 0; this.group.visible = false; this.tEnter = -1; this.flash = 0; this.k = 0; this.storm = this.calm = this.stormS = 0; this.jolt = 0; this.wx = { state: 'normal', until: 0 }; return; }
    if (this.tEnter < 0) { this.tEnter = this.t; this.flash = 1; this.nextBolt = this.t + 0.8; this.nextBh = this.t + rnd(18, 45); this.wx = { state: 'normal', until: this.t + rnd(6, 14) }; }
    this.t += dt;
    const since = this.t - this.tEnter;
    const env = this.intensity = WarpTunnel.envelope(progress);
    // clima del túnel: períodos al azar de calma (plasma tenue) y de tormenta (agitado, rápido, con descargas y sacudones)
    if (this.t > this.wx.until) {
      const r = Math.random();
      this.wx = this.wx.state !== 'normal' ? { state: 'normal', until: this.t + rnd(10, 28) }
        : r < 0.42 ? { state: 'calm', until: this.t + rnd(8, 20) }
        : r < 0.8 ? { state: 'storm', until: this.t + rnd(5, 13) }
        : { state: 'normal', until: this.t + rnd(8, 18) };
    }
    const tS = this.wx.state === 'storm' ? 1 : 0, tC = this.wx.state === 'calm' ? 1 : 0;
    this.stormS += (tS - this.stormS) * Math.min(1, dt * (tS > this.stormS ? 0.9 : 0.35));   // crece en ~1 s, amaina despacio
    this.calm += (tC - this.calm) * Math.min(1, dt * 0.35);
    // ráfagas dentro de la tormenta (más fuertes a mitad del viaje)
    const gust = 0.55 + 0.45 * Math.sin(this.t * 1.7 + Math.sin(this.t * 0.63) * 2.0) * Math.sin(this.t * 0.91 + 1.3);
    this.storm = this.stormS * gust * (0.45 + 0.55 * env);
    if (this.storm > 0.05 && Math.random() < dt * (0.4 + 3.2 * this.storm)) this.jolt = Math.max(this.jolt, Math.min(1, this.storm * rnd(0.5, 1.3)));
    const weather = (1 - 0.65 * this.calm) * (1 + 0.28 * this.stormS);
    this.k = Math.min(1, since / 1.4) * env * weather;                // el túnel se abre en ≈ 1,4 s, con la intensidad del tramo y el clima
    const speed = this.speed = (0.35 + 0.65 * Math.min(1, since / 2.5)) * (1 + 0.9 * this.stormS) * (1 - 0.3 * this.calm);   // y acelera
    this.wallU.uStorm.value = this.stormS * (0.6 + 0.4 * gust);
    this.group.visible = true;
    this.group.quaternion.copy(shipQ);
    this.group.updateMatrixWorld();
    this.shipQ.copy(shipQ);
    this.open = Math.min(1, since / 1.0);
    this.hook();
    let strokeFlash = 0;
    // descargas (≈ 1,2 por segundo)
    if (this.t > this.nextBolt && this.density > 0) {
      const free = this.bolts.find(b => b.life <= 0);
      if (free) this.strike(free);
      this.nextBolt = this.t + -Math.log(1 - Math.random() * 0.98) / ((1.6 * env * env + 0.08) * (1 + 5 * this.stormS) * (1 - 0.8 * this.calm));   // casi sin descargas en los extremos y en calma; muchas en una tormenta
    }
    this.bolts.forEach((b, i) => {
      if (b.life <= 0) { b.m.visible = false; return; }
      b.life -= dt;
      const age = b.max - b.life;
      let I = 0; for (const ts of b.strokes) if (age >= ts) I += Math.exp(-(age - ts) / 0.028);
      I = Math.min(1.4, I) * (0.85 + 0.3 * Math.random());
      const glow = 0.22 * Math.max(0, 1 - age / b.max);            // el canal ionizado sigue brillando tenue
      this.boltMat[i].uniforms.uA.value = this.k * I;
      this.boltMat[i].uniforms.uGlow.value = this.k * glow;
      strokeFlash = Math.max(strokeFlash, I);
      if (b.life <= 0) b.m.visible = false;
    });
    this.flash = Math.max(this.flash - dt * 4.5, Math.min(1, strokeFlash * 0.8));
    this.wallU.uTime.value += dt * speed; this.wallU.uK.value = this.k; this.wallU.uFlash.value = this.flash;
    // el fondo del túnel: el gas más caliente, una luz amplia (sin ella, el extremo del cilindro se veía como un hueco negro)
    this.glowU.uAlpha.value = this.k * (0.85 + 0.1 * Math.sin(this.t * 3.1)) + 1.5 * Math.max(0, 1 - since);
    this.glowU.uSize.value = 4400 + 3000 * Math.max(0, 1 - since * 0.8);   // estallido de entrada
    // estelas: avanzan con el recorrido acumulado; el largo es lo que recorren en la exposición (más en una tormenta)
    this.streakGeo.instanceCount = Math.round(NP * this.density);
    this.streakU.uTravel.value = this.wallU.uTime.value;
    this.streakU.uLen.value = 560 * speed * 0.2;
    this.streakU.uK.value = this.k * (0.6 + 0.4 * env);
    this.beamGeo.instanceCount = Math.round(NBEAM * Math.max(0.35, this.density));
    this.beamU.uTravel.value = this.streakU.uTravel.value;
    this.beamU.uLen.value = this.streakU.uLen.value;
    this.beamU.uK.value = this.k * (0.5 + 0.5 * env) * (1 + 0.5 * this.stormS);
    this.ptU.uK.value = this.k;
    // nivel de detalle del gas: con pocas partículas (calidad baja o media) menos octavas
    this.wallU.uDetail.value = this.density >= 0.8 ? 1 : 0;
    this.glowU.uTime.value = this.t;
    // la luz que llega a la cabina: azulada, más tibia en las regiones doradas y con el destello de las descargas
    this.lightColor.setRGB(0.62 + 0.3 * this.flash, 0.74 + 0.2 * this.flash, 1.0);
    // relleno del túnel (adelante el núcleo blanco tibio, atrás y a los lados el gas azul) y luz dura del punto de fuga
    // con el parpadeo de las estelas y los haces que pasan junto al parabrisas, y el gas que va de frío a tibio
    const pulse = (0.9 + 0.1 * Math.sin(this.t * 3.1)) * (1 + 0.07 * Math.sin(this.t * 23.0) * Math.sin(this.t * 7.3 + 1.0));
    const warm = 0.5 + 0.5 * Math.sin(this.t * 0.21) * Math.sin(this.t * 0.083 + 2.0);
    this.fill.color.setRGB(0.85 + 0.15 * warm + 0.15 * this.flash, 0.86 + 0.08 * warm + 0.14 * this.flash, 1.0 - 0.18 * warm);
    this.fill.groundColor.setRGB(0.22 + 0.2 * warm + 0.4 * this.flash, 0.34 + 0.06 * warm + 0.4 * this.flash, 1.0 - 0.3 * warm);
    // afuera el casco es casi todo metal (poco difuso): necesita mucho más relleno que la cabina para no quedar en negro
    const lf = this.k * pulse + this.flash * 0.6, lb = this.k * pulse + this.flash * 1.05;
    this.fill.intensity = lf * 11;
    this.fwd.set(1, 0, 0).applyQuaternion(shipQ);
    this.fill.position.copy(this.fwd);
    // afuera la luz dura viene de adelante y de un costado (la pared de gas más brillante, que gira despacio alrededor
    // del eje): el casco visto desde atrás recibe un lado iluminado y el otro en el azul del relleno, como en un estudio
    const sa = this.t * 0.12;
    this.side.set(0, Math.cos(sa) * 0.8 + 0.35, Math.sin(sa) * 0.8).applyQuaternion(shipQ);
    this.beam.position.copy(this.fwd).multiplyScalar(0.75).add(this.side).normalize().multiplyScalar(10);
    this.beam.color.setRGB(1.0, 0.9 + 0.06 * (1 - warm) + 0.1 * this.flash, 0.8 + 0.12 * (1 - warm) + 0.2 * this.flash);
    this.beam.intensity = lb * 5.5;
    // en la cabina lo que mira hacia atrás (al piloto) recibe sólo el rebote azul del gas de los costados: más hondo y
    // saturado; lo que mira al parabrisas, la luz tibia del punto de fuga (contraste: no una luz plana de estudio)
    // el cielo del relleno, más azul que afuera: la cabina se tiñe del gas que llena el parabrisas
    this.fillCab.color.setRGB(0.62 + 0.2 * warm + 0.2 * this.flash, 0.76 + 0.08 * warm + 0.15 * this.flash, 1.0);
    this.fillCab.position.copy(this.fwd);
    this.fillCab.groundColor.setRGB(0.1 + 0.14 * warm + 0.4 * this.flash, 0.2 + 0.05 * warm + 0.4 * this.flash, 1.0 - 0.25 * warm);
    this.fillCab.intensity = lf * 4.9;
    // destellos de las estelas héroe que pasan junto al parabrisas: golpes cortos de luz blanca azulada que entran de
    // adelante y barren hacia un costado (la luz de la cabina parpadea con el túnel, no es una lámpara fija)
    if (this.t > this.nextGleam) {
      this.gleamA = rnd(0.35, 1); this.gleamAng = rnd(0, Math.PI * 2); this.gleamT = 0;
      this.nextGleam = this.t + rnd(0.18, 0.9) / (0.5 + 0.5 * env) / (1 + this.stormS);
    }
    this.gleamT += dt;
    const g = this.gleamA * Math.exp(-this.gleamT / 0.11) * (this.density > 0 ? 1 : 0);
    const sw = Math.min(1, this.gleamT / 0.25);   // el destello pasa: de adelante hacia el costado
    this.side.set(0, Math.cos(this.gleamAng), Math.sin(this.gleamAng)).applyQuaternion(shipQ);
    this.beamCab.position.copy(this.fwd).multiplyScalar(1 - 0.6 * sw).addScaledVector(this.side, 0.25 + 0.6 * sw).normalize().multiplyScalar(10);
    const cool = Math.min(1, 0.55 + g);
    this.beamCab.color.setRGB(1.0 - 0.3 * cool + 0.05 * warm, 0.92 - 0.06 * cool + 0.06 * this.flash, 0.86 + 0.14 * cool);
    this.beamCab.intensity = lb * 6.2 * (0.85 + 0.9 * g);
    // nebulosas: aparecen lejos, se acercan creciendo y se disuelven antes de llegar
    const nn = Math.max(1, Math.round(NNEB * this.density));
    this.nebs.forEach((n, i) => {
      n.m.visible = i < nn;
      if (!n.m.visible) return;
      n.p.x -= n.v * dt * speed;
      if (n.p.x < 120) this.spawnNeb(n);
      const x = n.p.x;
      n.m.position.copy(n.p);
      n.u.uSize.value = n.size * (1 + 1.6 * (1 - x / FAR));
      n.u.uDiss.value = 0.2 + 0.8 * Math.pow(Math.max(0, 1 - (x - 120) / 900), 1.5);
      // lejos no se ven (comprimidas junto al punto de fuga eran un ovillo de ruido sobre el destello): aparecen a media
      // distancia, ya separadas del eje, y crecen al pasar
      const fadeIn = Math.min(1, Math.max(0, (1900 - x) / 700));
      n.u.uAlpha.value = this.k * 0.5 * fadeIn * fadeIn * (0.35 + 0.65 * (1 - x / FAR));
      n.u.uTime.value = this.t;
      n.u.uStretch.value = 1.5 + 1.3 * (1 - x / FAR);   // cerca, más arrastradas por el flujo
      n.u.uDetail.value = this.wallU.uDetail.value;
    });
    // restos: avanzan, se frenan un poco y se apagan
    for (let i = 0; i < NDEB; i++) {
      if (this.debLife[i] <= 0) { this.debA[i] = 0; continue; }
      this.debLife[i] -= dt;
      const u = 1 - this.debLife[i] / this.debMax[i];
      for (let k = 0; k < 3; k++) { this.debPos[i * 3 + k] += this.debVel[i * 3 + k] * dt; if (k) this.debVel[i * 3 + k] *= 1 - dt * 0.4; }
      this.debA[i] = Math.max(0, this.k > 0 ? this.debPk[i] * (1 - u) * (1 - u) * (0.7 + 0.3 * Math.random()) : 0);
    }
    { const ga = this.deb.geometry.attributes;
      (ga.position as THREE.BufferAttribute).needsUpdate = true; (ga.aA as THREE.BufferAttribute).needsUpdate = true;
      (ga.aCol as THREE.BufferAttribute).needsUpdate = true; (ga.aSize as THREE.BufferAttribute).needsUpdate = true; }
    // agujeros negros
    if (this.t > this.nextBh && this.density > 0) {
      const free = this.bhs.find(b => !b.live);
      if (free) this.spawnBh(free);
      this.nextBh = this.t + rnd(35, 90) / (0.25 + env);   // raros
    }
    for (const b of this.bhs) {
      if (!b.live) { b.m.visible = false; continue; }
      b.p.x -= b.v * dt * speed;
      if (b.p.x < -350) { b.live = false; b.m.visible = false; continue; }
      b.m.visible = true; b.m.position.copy(b.p); (b.u.uBhPos.value as THREE.Vector3).copy(b.p);
      // al acercarse se ablanda un poco y, al pasar junto a la nave, se deshace en granos que se apagan y en una
      // lluvia de partículas incandescentes que se dispersan
      const diss = Math.min(1, Math.max(0, (470 - b.p.x) / 330));
      b.u.uBlur.value = 0.35 * diss * (0.4 + 0.6 * b.dissK);
      b.u.uDiss.value = diss;
      if (diss > b.diss) { this.emitDebris(b, (diss - b.diss) * 420 * b.dissK); b.diss = diss; }
      if (diss >= 1) { b.live = false; b.m.visible = false; continue; }
      b.u.uAlpha.value = this.k * Math.min(1, (FAR + 200 - b.p.x) / 600);
      b.u.uTimeL.value = this.t;
    }
    if (this.lensMode) {
      // sin túnel: nada se dibuja ni destella; la luz del anillo de la lente, adelante, tenue y fría
      this.group.visible = false; this.flash = 0;
      const lk = Math.min(1, since / 4) * (0.6 + 0.4 * env);
      this.fill.color.setRGB(0.6, 0.72, 1.0); this.fill.groundColor.setRGB(0.08, 0.12, 0.3);
      this.fillCab.color.copy(this.fill.color); this.fillCab.groundColor.copy(this.fill.groundColor);
      this.beam.color.setRGB(0.78, 0.88, 1.0); this.beamCab.color.copy(this.beam.color);
      this.fill.intensity = 2.2 * lk; this.fillCab.intensity = 1.6 * lk;
      this.beam.intensity = 1.6 * lk; this.beamCab.intensity = 1.8 * lk;
      this.lightColor.setRGB(0.6, 0.72, 1.0);
    }
  }
}

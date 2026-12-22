// Cielo de fondo: Vía Láctea, nebulosas y nubes oscuras (horneados una vez en un cubo), campo de estrellas puntuales
// y corona/destello de la estrella del sistema.
//
// Marco: el de la escena, que es el galáctico heliocéntrico del catálogo (+X hacia el centro galáctico, l = 0°; +Y hacia
// l = 90°; +Z hacia el polo norte galáctico). Las estrellas de juego están a menos de 500 años luz del Sol: desde
// cualquiera de ellas la Vía Láctea se ve prácticamente como desde la Tierra, así que el modelo sigue el cielo real:
//  · disco y bulbo con el perfil de brillo observado (nubes estelares de Sagitario, Escudo, Cisne, Carina–Centauro),
//  · la Gran Grieta (polvo del brazo local, levemente al norte del plano entre el Cisne y Sagitario), el Saco de Carbón,
//    las nubes de Ofiuco, la Pipa, Tauro, Lupus, Camaleón, la ventana de Baade,
//  · regiones HII (M8, M16, M17, M20, η Carinae, Orión y el lazo de Barnard, λ Orionis, Roseta, California, Norteamérica,
//    Cisne X, IC 1396, Corazón y Alma, Gum, Sh2-27), nebulosas de reflexión (Pléyades, ρ Ophiuchi, Antares),
//  · las Nubes de Magallanes (con la Tarántula), Andrómeda y M33.
// El ruido es 3D sobre la dirección (sin costuras ni pellizcos en los polos) y el horneado se hace en un cubo sRGB con
// tramado (dithering): ni bandas en los degradés oscuros ni repetición.
//
// Estrellas: cada una es la respuesta de un instrumento (PSF) integrada sobre el píxel con su posición exacta subpíxel:
// núcleo gaussiano de ≈ 0,6 px, ala exponencial y aureola. El brillo sale de la magnitud (no el tamaño): las débiles son
// puntos finos y las brillantes saturan el núcleo a blanco con un halo del color de su temperatura. Sin centelleo (en el
// vacío no hay turbulencia) y sin parpadeo al girar: la integración por píxel no depende de dónde cae la estrella.
// Las fuentes: el catálogo del juego (con corrección bolométrica y las binarias fundidas), las estrellas brillantes
// reales de la Yale BSC que el catálogo no tiene, cúmulos abiertos reales y un campo sintético con la cuenta del cielo
// (los datos, en starField.ts: se calculan en un Worker).
import * as THREE from 'three';
import type { CatalogStar } from '../universe/universe.ts';
import { starFieldData, densityAt } from './starField.ts';
import type { StarFieldData, DensityMap } from './starField.ts';
import { FOLD_GLSL, FOLD_U } from './foldSpace.ts';

// ── Ruido simplex 3D (Gustavson / McEwan, dominio público) ─────────────────────────────────────────────────────────
const NOISE = /* glsl */`
vec3 mod289(vec3 x){ return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x){ return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x){ return mod289(((x * 34.0) + 10.0) * x); }
vec4 taylorInvSqrt(vec4 r){ return 1.79284291400159 - 0.85373472095314 * r; }
float snoise(vec3 v){
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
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
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.5 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 105.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
`;

/** Ganancia del horneado: lleva el modelo (unidades arbitrarias) a radiancia lineal de pantalla. */
const SKY_GAIN = 0.13;

// ── Modelo de la galaxia ───────────────────────────────────────────────────────────────────────────────────────────
const GALAXY = /* glsl */`
${NOISE}
const float R2D = 57.29578;
vec3 galDir(float lDeg, float bDeg){ float l = radians(lDeg), b = radians(bDeg); return vec3(cos(b) * cos(l), cos(b) * sin(l), sin(b)); }
uniform vec3 uHere;   // posición del observador (años luz, marco galáctico): paralaje de las nubes cercanas
// dirección aparente de un objeto a dist años luz (las nubes del Toro, Ofiuco o las Pléyades están a 400–500 ly: desde
// 20 ly del Sol se corren hasta 3°, y así quedan sobre sus estrellas del catálogo)
vec3 pdir(float lDeg, float bDeg, float dist){ return normalize(galDir(lDeg, bDeg) * dist - uHere); }
// mancha elíptica en el plano tangente (sa a lo largo de l, sb a lo largo de b, ángulo de posición pa), en grados
float eblobC(vec3 d, vec3 c, float sa, float sb, float pa){
  float k = dot(d, c); if (k <= 0.0) return 0.0;
  vec3 e1 = normalize(vec3(-c.y, c.x, 0.0) + vec3(1e-6, 0.0, 0.0));
  vec3 e2 = cross(c, e1);
  float x = dot(d, e1) / k * R2D, y = dot(d, e2) / k * R2D;
  float ca = cos(radians(pa)), sn = sin(radians(pa));
  float u = ca * x + sn * y, v = -sn * x + ca * y;
  return exp(-0.5 * (u * u / (sa * sa) + v * v / (sb * sb)));
}
float eblob(vec3 d, float lc, float bc, float sa, float sb, float pa){ return eblobC(d, galDir(lc, bc), sa, sb, pa); }
// anillo (cáscara de supernova, burbuja HII) de radio r y ancho w en grados
float ringC(vec3 d, vec3 c, float r, float w){
  float a = acos(clamp(dot(d, c), -1.0, 1.0)) * R2D;
  return exp(-0.5 * (a - r) * (a - r) / (w * w));
}
float ring(vec3 d, float lc, float bc, float r, float w){ return ringC(d, galDir(lc, bc), r, w); }
float gx(float x, float s){ return exp(-x * x / (s * s)); }
// arco de anillo: sólo alrededor del ángulo de posición pa (0 = hacia +l, 90 = hacia +b), con medio ancho span
float arc(vec3 d, vec3 c, float r, float w, float pa, float span){
  float k = dot(d, c); if (k <= 0.0) return 0.0;
  vec3 e1 = normalize(vec3(-c.y, c.x, 0.0) + vec3(1e-6, 0.0, 0.0)), e2 = cross(c, e1);
  float x = dot(d, e1), y = dot(d, e2);
  float a = degrees(atan(y, x)) - pa; a = mod(a + 180.0, 360.0) - 180.0;
  return ringC(d, c, r, w) * gx(a, span);
}

// ── estructura de las nebulosas: fBm con dominio deformado (Quilez) y ruido de crestas (filamentos) ──
float fbm3(vec3 p){ return 0.57 * snoise(p) + 0.29 * snoise(p * 2.07 + 3.1) + 0.14 * snoise(p * 4.13 + 7.7); }
float fbm5(vec3 p){ float s = 0.0, a = 0.52; for (int i = 0; i < 5; i++){ s += a * snoise(p); p = p * 2.07 + vec3(1.7, -3.1, 2.3); a *= 0.5; } return s; }
float ridge4(vec3 p){ float s = 0.0, a = 0.55; for (int i = 0; i < 4; i++){ float r = 1.0 - abs(snoise(p)); s += a * r * r; p = p * 2.11 + vec3(-2.9, 1.3, 0.7); a *= 0.5; } return s; }
float NN, NR, NNf, NRf, NCOL, NX;   // fBm deformado, crestas (grueso y medio) y columnas oscuras en la dirección actual
// Lleva el perfil liso de una nebulosa (g: 0…1, posición y tamaño del catálogo) a gas. El perfil no da el brillo sino
// el UMBRAL sobre una densidad fractal (fBm de 5 octavas con dominio deformado, de ≈ 2° a ≈ 0,1°): en el centro se ve
// casi todo el gas, hacia afuera sólo lo más denso, así el contorno es fractal con jirones sueltos y bahías, nunca una
// elipse. El interior no tiene cúspide (menos opaco en el centro), las crestas dan filamentos, el borde de cada jirón
// un frente de ionización algo más claro y las columnas de polvo lo recortan desde adentro.
float nebK(float g, float kc){
  if (g < 0.004) return 0.0;
  // Emisión de un volumen de gas, no una calcomanía: tres capas de nubes superpuestas (la misma densidad fractal vista
  // con umbrales distintos), cada una con un borde ANCHO, más un núcleo liso y un halo que se funde con el fondo. El
  // detalle fino sólo MODULA el brillo (multiplica), nunca decide el contorno: así no aparecen las curvas de nivel del
  // ruido, que se leían como gusanos o rulos.
  float F = clamp(0.5 + 0.62 * NN + 0.16 * NNf, 0.0, 1.0);
  float sg = sqrt(g);
  float l1 = smoothstep(0.8 - 0.85 * sg, 1.2 - 0.85 * sg, F);            // gas tenue y extendido
  float l2 = smoothstep(1.0 - 0.75 * sg, 1.45 - 0.75 * sg, F);           // nubes densas
  float l3 = smoothstep(1.15 - 0.7 * sg, 1.6 - 0.7 * sg, F + 0.25 * NX); // grumos brillantes
  float mod1 = (0.72 + 0.28 * (0.5 + 0.5 * NNf)) * (0.86 + 0.14 * NX);  // moteado fino (multiplicativo)
  float body = (0.55 * l1 + 0.6 * l2 + 0.5 * l3) * pow(g, 0.5) * mod1;
  // núcleo ionizado: liso, concentrado en el centro del perfil (el que en las fotos se quema a rosado blanco)
  float core = pow(g, 2.4) * (0.55 + 0.45 * F) * kc;
  // frentes de ionización: crestas anchas y suaves sólo donde el gas denso termina (acento, no textura)
  float fil = smoothstep(0.62, 0.92, NR) * l2 * (1.0 - l3) * pow(g, 0.6);
  float v = body + 0.75 * core + 0.2 * fil;
  v += 0.16 * g * g + 0.05 * g;                         // halo difuso: se funde con el fondo sin borde
  // carriles de polvo que recortan el gas desde adentro (los «elefantes» y bahías oscuras de M16, M8 o η Carinae)
  return v * (1.0 - 0.85 * NCOL);
}
float neb(float g){ return nebK(g, 1.0); }
// cáscaras, arcos y velos (supernovas, burbujas, el gas difuso de los brazos): sin núcleo y más tenues por dentro
float nebS(float g){ return 0.6 * nebK(g, 0.0); }
// crestas finas para las cáscaras y los velos (supernovas, lazos): arcos con hilos, sin rulos en el medio
// (suaves: las crestas marcadas de una sola octava se leían como gusanos)
float thinR(){ return 0.6 + 0.4 * smoothstep(0.4, 0.9, NR) * (0.7 + 0.3 * NRf); }

// Nebulosas de emisión (Hα rojo rosado, OIII verde azulado en los núcleos) y de reflexión (azul), en (Hα, OIII,
// reflexión, Antares). Cada una parte de su perfil liso (posición y tamaño del catálogo) y neb() lo vuelve gas.
vec4 emission(vec3 d, float lmc, float f3){
  float ha = 0.0, refl = 0.0, oiii = 0.0, ant = 0.0;
  ha += 1.5 * neb(eblob(d, 6.0, -1.2, 0.55, 0.40, 0.0)) + 0.6 * neb(eblob(d, 7.0, -0.3, 0.26, 0.26, 0.0));       // Laguna y Trífida
  ha += 0.7 * neb(eblob(d, 15.1, -0.7, 0.30, 0.22, 0.0)) + 0.6 * neb(eblob(d, 17.0, 0.8, 0.36, 0.36, 0.0));      // Omega y Águila
  ha += 1.4 * neb(eblob(d, 287.6, -0.6, 1.4, 0.95, 10.0)) + 0.5 * neb(eblob(d, 287.6, -0.6, 3.0, 1.9, 10.0));    // η Carinae
  ha += 0.5 * neb(eblob(d, 294.8, -1.7, 0.7, 0.5, 0.0)) + 0.4 * neb(eblob(d, 284.3, -0.3, 0.6, 0.5, 0.0));       // Pollo Corredor, NGC 3247
  vec3 cOri = pdir(209.0, -19.4, 1344.0);
  ha += 1.3 * neb(eblobC(d, cOri, 0.32, 0.28, 0.0)) + 0.7 * neb(eblobC(d, cOri, 0.9, 0.75, 20.0)) + 0.25 * nebS(eblobC(d, cOri, 2.2, 1.6, 30.0));   // M42 y M43
  ha += 2.4 * nebS(arc(d, pdir(208.0, -19.0, 1400.0), 7.2, 1.3, 65.0, 38.0)) * thinR();                               // lazo de Barnard (arco oriental, roto)
  // (λ Orionis: un anillo grueso y despeinado con el interior apenas más tenue, no una rosquilla con el centro negro)
  vec3 cLam = pdir(195.0, -12.0, 1300.0);
  ha += 0.55 * nebS(ringC(d, cLam, 3.6 + 0.9 * NN, 2.0)) * thinR() + 0.3 * nebS(eblobC(d, cLam, 3.2, 3.0, 0.0));                                        // λ Orionis
  ha += 0.4 * neb(eblobC(d, pdir(206.9, -16.6, 1300.0), 0.7, 0.16, 75.0));                                   // IC 434 (el borde del Cabeza de Caballo)
  ha += 0.6 * neb(eblob(d, 206.3, -2.1, 0.75, 0.75, 0.0));                                                     // Roseta
  ha += 0.35 * neb(eblobC(d, pdir(160.6, -12.1, 1000.0), 1.9, 0.6, -40.0));                                   // California
  ha += 0.9 * neb(eblob(d, 85.4, -0.9, 1.5, 1.3, 0.0));                                                        // Norteamérica y Pelícano
  ha += 0.6 * neb(eblob(d, 79.5, 1.0, 4.5, 2.8, 0.0));                                                         // Cisne X / Sadr
  ha += 0.45 * neb(eblob(d, 99.3, 3.7, 1.6, 1.6, 0.0));                                                        // IC 1396
  ha += 0.2 * neb(eblob(d, 134.7, 0.9, 0.8, 0.7, 30.0)) + 0.16 * neb(eblob(d, 137.6, 1.1, 1.0, 0.6, -20.0));     // Corazón y Alma
  // Gum: una cáscara enorme (≈ 36°) de arcos tenues en el borde, casi vacía por dentro (el relleno con el fBm se veía
  // como rulos)
  // (rota en arcos por un ruido de baja frecuencia: un anillo completo de 33° se leía como un círculo dibujado)
  ha += 0.13 * nebS(ringC(d, pdir(258.0, -2.0, 1400.0), 16.5, 3.2)) * thinR() * smoothstep(-0.1, 0.5, NN + 0.3 * NNf) + 0.04 * nebS(eblobC(d, pdir(258.0, -2.0, 1400.0), 12.0, 10.0, 0.0));
  ha += 0.3 * nebS(ringC(d, pdir(263.9, -3.3, 900.0), 3.8, 0.9)) * thinR();                                         // resto de Vela
  ha += 0.2 * nebS(eblobC(d, pdir(6.0, 23.6, 450.0), 5.0, 5.0, 0.0));                                          // Sh2-27 (ζ Oph)
  ha += 0.36 * nebS(eblob(d, 340.0, 0.0, 30.0, 1.8, 0.0)) * thinR();                                                 // regiones HII del brazo de Escudo-Centauro
  ha += 0.36 * nebS(eblob(d, 40.0, 0.0, 30.0, 1.6, 0.0)) * thinR();                                                  // y del de Sagitario
  ha += 1.1 * neb(eblob(d, 279.5, -31.7, 0.4, 0.35, 0.0)) + 0.25 * lmc * max(0.0, f3);                           // Tarántula y HII de la Nube Grande
  oiii += 0.35 * neb(eblob(d, 287.6, -0.6, 0.6, 0.42, 0.0)) + 0.45 * neb(eblobC(d, cOri, 0.26, 0.22, 0.0)) + 0.25 * neb(eblob(d, 6.0, -1.2, 0.25, 0.2, 0.0));
  float veil = NR * NR * NRf;                                                                                   // Velo del Cisne: hilos de OIII y Hα
  oiii += 0.30 * ring(d, 74.0, -8.6, 1.4, 0.16) * veil; ha += 0.22 * ring(d, 74.0, -8.6, 1.46, 0.18) * veil;
  // núcleos de alta excitación: el gas más denso vira al verde azulado del OIII
  oiii += ha * 0.2 * smoothstep(0.15, 0.55, NN);
  refl += 0.25 * neb(eblobC(d, pdir(166.6, -23.5, 444.0), 0.7, 0.55, 0.0)) * thinR();                              // Pléyades (velo estriado)
  refl += 0.55 * neb(eblobC(d, pdir(353.7, 17.7, 450.0), 1.1, 0.9, 0.0));                                      // ρ Ophiuchi (azul)
  ant = 0.45 * neb(eblobC(d, pdir(351.9, 15.0, 550.0), 1.5, 1.2, 0.0));                                        // nube de Antares (dorada)
  ha += 0.35 * neb(eblobC(d, pdir(352.5, 16.2, 450.0), 1.1, 0.7, 30.0));                                       // el rojo entre Antares y ρ Oph
  refl += 0.1 * neb(eblobC(d, pdir(208.0, -16.0, 1350.0), 3.0, 2.0, 0.0));                                     // reflexión en Orión
  return vec4(ha, oiii, refl, ant);
}

// Devuelve el color lineal; dens = densidad de estrellas débiles (para repartir las estrellas puntuales) y trans =
// transmisión del polvo (las nubes oscuras también esconden estrellas).
vec3 galaxy(vec3 d, out float dens, out float trans){
  float l = atan(d.y, d.x) * R2D;                 // −180…180, 0 = centro galáctico
  float b = asin(clamp(d.z, -1.0, 1.0)) * R2D;
  // dominio deformado (sólo a gran escala: deformar el ruido fino lo vuelve fibroso)
  vec3 w = d + 0.03 * vec3(snoise(d * 2.3 + 11.0), snoise(d * 2.3 + 23.0), snoise(d * 2.3 + 37.0));
  vec3 w2 = w + 0.006 * vec3(snoise(w * 9.0 + 5.0), snoise(w * 9.0 + 17.0), snoise(w * 9.0 + 29.0));
  // ondulación suave del plano medio
  float bm = b - 0.7 * snoise(vec3(d.x * 1.7, d.y * 1.7, 0.37));
  float ab = abs(bm);
  float c0 = gx(l, 50.0);

  // ── luz de estrellas no resueltas ──
  // el anticentro (l = 180°) es casi diez veces más tenue que las nubes de Sagitario
  float prof = 0.13 + 0.6 * c0 + 0.3 * gx(l, 100.0);
  prof += 0.50 * gx(l - 76.0, 14.0) + 0.24 * gx(l - 27.0, 6.0) + 0.22 * gx(l - 50.0, 12.0) + 0.10 * gx(l - 12.0, 5.0);   // Cisne, Escudo, Águila
  prof += 0.30 * gx(l + 73.0, 15.0) + 0.14 * gx(l + 30.0, 9.0) + 0.10 * gx(l + 50.0, 8.0) + 0.08 * gx(l + 100.0, 14.0);  // Carina–Centauro, Norma, Vela
  float h = 2.4 + 2.2 * c0 + 1.8 * gx(l - 75.0, 25.0) + 1.0 * gx(l + 75.0, 25.0);   // los brazos cercanos (Cisne, Carina) se ven más anchos
  float disk = prof * (0.84 * exp(-ab / h) + 0.16 * exp(-ab / (h * 2.6)));
  float bul = 1.75 * exp(-0.5 * (l * l / 64.0 + bm * bm / 30.0)) + 0.45 * exp(-0.5 * (l * l / 290.0 + bm * bm / 120.0));
  // el disco es plano: nubes estelares y polvo se estiran a lo largo del plano (el ruido varía más rápido en latitud)
  vec3 ws = vec3(w.xy, w.z * 1.5), wd = vec3(w.xy, w.z * 2.2), wd2 = vec3(w2.xy, w2.z * 2.2);
  float n1 = snoise(ws * 5.0), n2 = snoise(ws * 14.0), n3 = snoise(w2 * 36.0), n4 = snoise(d * 95.0), n5 = snoise(d * 240.0);
  // nubes estelares: zonas claras con bordes definidos dentro de la banda
  float sc = 0.5 + 0.5 * (0.55 * n1 + 0.30 * n2 + 0.15 * n3);
  // contraste fuerte cerca del plano (nubes estelares recortadas por el polvo), suave lejos (el halo es liso)
  float clump = mix(0.8, 0.3 + 1.05 * smoothstep(0.28, 0.82, sc), exp(-ab / 7.0));
  float grain = 0.80 + 0.13 * n4 + 0.11 * n5 + 0.06 * n3;
  float clouds = 0.65 * eblob(d, 2.5, -4.5, 4.0, 2.4, 10.0) + 0.35 * eblob(d, 12.0, -0.9, 1.0, 0.6, 0.0)   // Sagitario grande y M24
               + 0.35 * eblob(d, 27.5, -2.2, 2.4, 1.6, 20.0) + 0.30 * eblob(d, 76.0, 1.5, 6.0, 3.0, 0.0)      // Escudo y Cisne
               + 0.28 * eblob(d, 330.0, -0.5, 4.0, 1.5, 0.0) + 0.30 * eblob(d, 287.0, -1.0, 5.0, 2.0, 0.0);   // Norma y Carina
  float starl = (disk * clump + bul * (0.85 + 0.25 * n2 + 0.10 * n3) + clouds * (0.6 + 0.4 * sc)) * grain;
  // las Nubes de Magallanes, Andrómeda y M33 (galaxias satélite y vecinas)
  // Nube Grande: disco irregular con la barra descentrada; Nube Chica: alargada, con el ala hacia la Grande
  float lmcD = eblob(d, 280.5, -32.9, 4.6, 3.6, 25.0);
  float lmc = 0.32 * lmcD * (0.7 + 0.3 * n2 + 0.2 * n3) + 0.18 * pow(lmcD, 3.0) + 0.7 * eblob(d, 279.6, -33.6, 2.4, 0.7, 18.0) * (0.85 + 0.2 * n3);
  float smc = 0.45 * eblob(d, 302.8, -44.3, 1.6, 0.8, 40.0) * (0.8 + 0.3 * n3) + 0.12 * eblob(d, 296.0, -42.0, 3.5, 1.0, 30.0) * max(0.0, 0.4 + n2);
  // Andrómeda: disco tenue de ≈ 2° × 0,5° (lo que muestra una foto de exposición corta), con el carril de polvo del lado
  // cercano y un núcleo chico y definido; M33, una mancha apenas visible
  float m31D = eblob(d, 121.17, -21.57, 0.4, 0.09, 35.0);
  float m31 = 0.07 * m31D * (1.0 - 0.45 * eblob(d, 121.12, -21.51, 0.32, 0.02, 35.0)) + 0.5 * eblob(d, 121.17, -21.57, 0.035, 0.025, 35.0) + 0.05 * eblob(d, 120.95, -21.95, 0.03, 0.025, 0.0);
  float m33 = 0.04 * eblob(d, 133.6, -31.3, 0.25, 0.18, 0.0);
  float ext = (lmc + smc) * (0.8 + 0.25 * n4 + 0.15 * n5) + m31 + m33;
  // cúmulos globulares: el núcleo no resuelto (bola dorada de 0,05–0,2°, con un halo que se funde con sus gigantes
  // resueltas del campo de estrellas), los ocho más brillantes del cielo
  float gcl = 1.0 * eblob(d, 309.1, 15.0, 0.075, 0.07, 0.0) + 0.16 * eblob(d, 309.1, 15.0, 0.2, 0.19, 0.0)       // ω Centauri
            + 0.8 * eblob(d, 305.9, -44.9, 0.05, 0.05, 0.0) + 0.12 * eblob(d, 305.9, -44.9, 0.15, 0.15, 0.0)     // 47 Tucanae
            + 0.3 * eblob(d, 9.9, -7.6, 0.06, 0.06, 0.0) + 0.16 * eblob(d, 351.0, 16.0, 0.07, 0.07, 0.0)         // M22, M4
            + 0.16 * eblob(d, 338.2, -12.0, 0.05, 0.05, 0.0) + 0.14 * eblob(d, 336.5, -25.6, 0.035, 0.035, 0.0)  // NGC 6397, 6752
            + 0.14 * eblob(d, 59.0, 40.9, 0.03, 0.03, 0.0) + 0.1 * eblob(d, 3.9, 46.8, 0.025, 0.025, 0.0);      // M13, M5

  // ── polvo (profundidad óptica en V) ──
  float f1 = snoise(wd * 4.0 + 3.0), f2 = snoise(wd2 * 10.0 + 7.0), f3 = snoise(wd2 * 24.0 + 1.0), f4 = snoise(wd2 * 60.0 + 5.0);
  // octava fina (≈ 0,2°): bordes recortados y hilos oscuros que el cubo de 2048 px resuelve (sin ella el polvo es blando)
  float f5 = snoise(wd2 * 150.0 + 9.0);
  float D = 0.5 + 0.5 * (0.50 * f1 + 0.28 * f2 + 0.14 * f3 + 0.08 * f4);
  D += 0.035 * f5;
  float patches = smoothstep(0.38, 0.64, D);            // nubes oscuras con bordes definidos
  float fil = pow(1.0 - abs(f3), 4.0);                  // filamentos finos
  float fil2 = pow(1.0 - abs(f4), 5.0);
  float fil3 = pow(1.0 - abs(f5), 6.0);
  float dtex = 0.05 + 1.6 * patches + 0.36 * fil * smoothstep(0.3, 0.6, D) + 0.28 * fil2 * patches + 0.3 * fil3 * smoothstep(0.42, 0.6, D);
  // la Gran Grieta corre un poco al norte del plano entre el Cisne y Sagitario
  float bd = 2.0 * gx(l - 45.0, 35.0) + 0.6 * gx(l, 12.0) - 0.4 * gx(l + 70.0, 30.0);
  float hd = (1.3 + 1.0 * c0 + 2.2 * gx(l - 50.0, 30.0)) * (0.6 + 0.8 * (0.5 + 0.5 * f1));   // espesor variable (la Gran Grieta es ancha)
  // perfil sin cúspide: una franja ancha de bordes irregulares, no una línea oscura fina a lo largo de todo el plano
  float lane = exp(-pow(abs(b - bd - 0.9 * f2) / hd, 1.6));
  float riftK = 0.28 + 2.1 * gx(l - 32.0, 46.0) + 1.0 * gx(l + 58.0, 36.0) + 0.5 * gx(l - 120.0, 40.0);
  float tau = lane * riftK * dtex * 2.05;
  tau += 0.22 * exp(-ab / (hd * 3.5)) * max(0.0, 0.5 + f1);                                       // capa difusa gruesa
  tau += 2.6 * eblobC(d, pdir(301.0, -1.0, 600.0), 2.3, 1.7, 20.0) * (0.75 + 0.35 * f3);                        // Saco de Carbón
  tau += 1.7 * eblobC(d, pdir(353.5, 17.0, 450.0), 4.0, 2.0, -30.0) * dtex;                                     // ρ Ophiuchi
  tau += 1.5 * eblobC(d, pdir(358.5, 5.5, 450.0), 5.5, 0.9, -38.0) * (0.4 + 0.5 * patches + 0.4 * fil);                               // la Pipa / Caballo Oscuro
  tau += 1.0 * eblobC(d, pdir(4.0, 10.0, 450.0), 6.0, 1.2, 55.0) * (0.5 * patches + 0.4 * fil);                                         // filamentos de Ofiuco
  tau += 1.1 * eblobC(d, pdir(172.0, -15.0, 450.0), 7.0, 3.5, 30.0) * (0.35 + 0.6 * patches + 0.3 * fil);                              // Tauro
  tau += 0.9 * eblobC(d, pdir(208.0, -17.0, 1350.0), 4.5, 2.5, 50.0) * (0.35 + 0.6 * patches + 0.3 * fil);                              // Orión A y B
  tau += 1.3 * eblob(d, 86.0, 0.5, 3.2, 2.4, 0.0) * dtex;                                         // Saco de Carbón del Norte
  tau += 1.0 * eblobC(d, pdir(28.0, 5.0, 700.0), 8.0, 3.0, 10.0) * dtex;                                        // Grieta del Águila
  tau += 0.9 * eblobC(d, pdir(339.0, 15.0, 500.0), 4.0, 3.0, 0.0) * (0.35 + 0.6 * patches + 0.3 * fil);                                // Lupus
  tau += 0.9 * eblobC(d, pdir(300.0, -16.0, 520.0), 3.0, 2.0, 0.0) * (0.35 + 0.6 * patches + 0.3 * fil);                               // Camaleón
  tau += 0.8 * eblobC(d, pdir(359.5, -18.0, 420.0), 3.0, 1.4, 30.0) * (0.35 + 0.6 * patches + 0.3 * fil);                              // Corona Austral
  tau += 0.6 * eblobC(d, pdir(160.0, -20.0, 1000.0), 6.0, 3.0, 20.0) * fil2;                                     // Perseo
  // cirros de alta latitud: polvo tenue y filamentoso por todo el cielo
  float cirr = smoothstep(0.45, 0.8, D) * (0.4 + fil) * 0.16 * exp(-ab / 30.0);
  tau += cirr;
  tau *= 1.0 - 0.8 * eblob(d, 1.0, -3.9, 1.1, 0.9, 0.0);                                          // ventana de Baade
  vec3 T = exp(-tau * vec3(0.78, 1.0, 1.28));   // el polvo apaga más el azul: bordes rojizos
  trans = T.g;
  dens = (disk * clump + bul + clouds + 0.6 * ext) * trans;

  // ── color ──
  vec3 cDisk = mix(vec3(1.0, 0.88, 0.74), vec3(0.80, 0.90, 1.12), 0.5 + 0.5 * n1);
  vec3 cBul = vec3(1.0, 0.72, 0.45);
  float bulK = bul / (bul + disk + 1e-4);
  vec3 col = starl * mix(cDisk, cBul, bulK) * T;
  col += ext * vec3(0.86, 0.90, 1.05) * T;
  col += gcl * vec3(1.0, 0.86, 0.66) * T;
  // luz difusa galáctica: el polvo devuelve algo de la luz de las estrellas (tono pardo en las nubes)
  col += vec3(0.44, 0.37, 0.31) * (1.0 - exp(-tau)) * 0.03 * (disk + bul + 0.05);
  // fondo: luz integrada de estrellas débiles de todo el cielo
  // (un piso apenas visible, nunca negro puro: varía en grande con la latitud y con un ruido de muy baja frecuencia)
  // (≈ 0,4 % de luminancia de pantalla: lo justo para que el negro tenga profundidad y no quede aplastado a cero)
  col += vec3(0.82, 0.86, 1.0) * 0.034 * (1.0 + 0.9 * exp(-ab / 22.0)) * (0.7 + 0.3 * snoise(d * 1.6 + 2.0) + 0.1 * n1 + 0.05 * n2);

  // ── nebulosas ──
  // Primero con el ruido neutro (barato): casi todo el cielo no tiene nebulosas y se salta el fBm. Donde hay, dos
  // escalas de fBm con dominio deformado (≈ 4° y ≈ 1°, hasta ≈ 0,05°) les dan borde fractal, filamentos y columnas
  // oscuras, y la deformación fina tuerce el contorno de las chicas: nada de manchas gaussianas redondas.
  NN = 0.5; NNf = 0.5; NR = 1.0; NRf = 1.0; NCOL = 0.0; NX = 0.0; 
  vec4 em = emission(d, lmc, f3);
  NR = 0.6;
  #ifdef SKY_DBG
  em.x = 1.0;
  #endif
  if (em.x + em.y + em.z + em.w > 0.002) {
    // dos deformaciones encadenadas (Quilez): la grande (≈ 4°) tuerce el gas en remolinos y lenguas, la media (≈ 1°)
    // estira los filamentos; el detalle más fino es de ≈ 0,1° (2–3 px): nada de grano a escala del píxel
    // (deformación moderada: con la fuerte de antes, 1,7 y 1,2, el fBm se enroscaba en remolinos de gusano)
    // (deformación suave, 0,3: con 0,75 y una segunda deformación fina el fBm se enroscaba en remolinos de gusano)
    vec3 pn = d * 6.0;
    vec3 qn = vec3(fbm3(pn), fbm3(pn + vec3(5.2, 1.3, 2.8)), fbm3(pn + vec3(1.7, 9.2, 4.1)));
    vec3 pw = d * 11.0 + 0.3 * qn;
    vec3 qf = vec3(snoise(pw * 2.2 + vec3(3.3, 7.1, 1.9)), snoise(pw * 2.2 + vec3(8.4, 2.6, 5.5)), snoise(pw * 2.2 + vec3(0.4, 4.4, 9.1)));
    vec3 pfw = pw * 2.6 + 0.15 * qf;
    NN = fbm5(pw + 4.0);
    NR = ridge4(pw * 0.9 + 2.0);
    NNf = fbm3(pfw + 6.0);
    NX = fbm3(pfw * 2.7 + 2.0);
    NRf = 0.5 + 0.5 * fbm3(pfw * 1.4 + 1.0);
    // polvo interno: carriles anchos y bahías (escala ≈ 1°) y algún carril angosto y sinuoso (una cresta del ruido, como
    // el de la Laguna o el de la Trífida), sólo donde hay gas denso
    float lanes = smoothstep(0.76, 0.95, 1.0 - abs(fbm3(pw * 0.7 + vec3(11.0, 3.0, 7.0)) + 0.1 * NNf));
    NCOL = max(smoothstep(0.15, 0.45, fbm3(pw * 0.9 + 11.0) + 0.2 * NNf), 0.9 * lanes) * smoothstep(-0.2, 0.25, NN);
    
    em = emission(normalize(d + 0.004 * qf), lmc, f3);
  }
  float ha = em.x, oiii = em.y, refl = em.z, ant = em.w;
  // Hα difuso del disco (el «WIM» de los mapas de Hα de todo el cielo): una red tenue de filamentos, arcos y velos a lo
  // largo del plano, más rica hacia el centro y en los brazos cercanos (Cisne, Carina, Perseo–Casiopea). Las regiones
  // HII de arriba quedan como los nudos brillantes de esa misma red, no como manchas sueltas sobre el negro. Barato
  // (dos ruidos de crestas, sólo cerca del plano): el fBm de las nebulosas cubriendo toda la banda hacía demasiado
  // pesado el horneado para una GPU integrada.
  if (ab < 22.0) {
    float lwK = 0.3 + 0.7 * gx(l, 55.0) + 0.7 * gx(l - 80.0, 22.0) + 0.5 * gx(l + 72.0, 28.0) + 0.35 * gx(l - 130.0, 25.0) + 0.25 * gx(abs(l) - 165.0, 22.0);
    float s1 = snoise(w2 * 12.0 + 21.0), s2 = snoise(w2 * 29.0 + 43.0), s3 = snoise(w2 * 78.0 + 61.0), s4 = snoise(w2 * 190.0 + 7.0);
    float r3 = 1.0 - abs(s3), r4 = 1.0 - abs(s4);
    float fil3 = pow(r3, 7.0) * (0.6 + 0.4 * r4), fil4 = pow(r4, 9.0);
    float r1 = 1.0 - abs(s1), r2 = 1.0 - abs(s2);
    float fil1 = r1 * r1 * r1 * r1, fil2 = r2 * r2 * r2 * r2 * r2;
    float cov = smoothstep(0.3, 0.8, 0.5 + 0.35 * n1 + 0.25 * snoise(w * 6.0 + 9.0));   // zonas con gas y zonas vacías
    float web = lwK * (gx(bm - 0.8 * f2, 2.4) + 0.35 * gx(bm, 7.5));
    // sobre todo resplandor difuso con nubes de varias escalas (fBm de 4 octavas, sin crestas); los hilos de una octava
    // sueltos formaban rulos de gusano, así que quedan sólo como acento tenue donde coinciden dos escalas
    float diff = smoothstep(0.25, 0.85, 0.5 + 0.5 * (0.5 * s1 + 0.28 * s2 + 0.14 * s3 + 0.08 * s4));
    // (los hilos, mucho más tenues que antes: sólo donde coinciden dos escalas y dentro del resplandor)
    ha += web * cov * (0.035 + 0.17 * diff * diff + (0.025 * fil1 * r2 * (0.6 + 0.4 * fil3) + 0.01 * fil2 * r1) * diff);
  }
  #ifdef SKY_DBG
  dens = 0.0; trans = 1.0;
  return vec3(0.5 + 0.5 * NN, 0.5 + 0.5 * NNf, NR * NRf);   // depuración: los campos de ruido de las nebulosas
  #endif
  // el polvo del plano pasa por delante de buena parte de las nebulosas: las mismas grietas y nubes oscuras que cortan
  // la Vía Láctea las recortan (así quedan ancladas a la banda y no flotan encima)
  vec3 Ts = exp(-tau * 0.6 * vec3(0.9, 1.0, 1.12));
  // Hα + [SII] rojo profundo en el gas difuso y tenue; magenta (Hβ y la reflexión azul mezcladas) donde el gas es más
  // denso; y los núcleos ionizados se queman a rosado casi blanco, como en una foto de exposición larga (gradación de
  // color por brillo, no un solo tono plano). El OIII verde azulado vive en los núcleos de alta excitación.
  float hc = ha * 1.6;
  // tono por densidad: rojo profundo (Hα + [SII]) en el gas tenue → rojo rosado → magenta en las nubes densas; el tinte
  // varía además en grande (más [SII] anaranjado en unas zonas, más Hβ magenta en otras): nunca un solo tono plano
  float hue = 0.5 + 0.5 * NNf;
  vec3 cLo = mix(vec3(0.9, 0.1, 0.13), vec3(0.95, 0.2, 0.12), hue);
  vec3 cHi = mix(vec3(1.0, 0.32, 0.5), vec3(1.0, 0.42, 0.62), 1.0 - hue);
  vec3 cHa = mix(cLo, cHi, smoothstep(0.06, 0.55, hc));
  vec3 nebc = hc * cHa + vec3(1.0, 0.75, 0.82) * hc * hc * 0.3;
  // núcleo de alta excitación: el centro de las regiones HII brillantes vira al blanco con un tinte verde azulado
  // (OIII), rodeado por el rojo del Hα (la estratificación de una nebulosa real: OIII adentro, Hα afuera)
  float cz = smoothstep(0.6, 2.2, hc) * (0.75 + 0.25 * hue);
  nebc += vec3(0.55, 0.95, 0.95) * cz * cz * 0.35 + vec3(1.0, 0.85, 0.9) * cz * 0.12;
  nebc += oiii * vec3(0.16, 0.80, 0.88) * (1.0 + 0.8 * oiii) + refl * vec3(0.38, 0.58, 1.0) + ant * vec3(1.0, 0.78, 0.42);
  // el polvo propio de cada nebulosa refleja algo de luz: los carriles no son agujeros negros sino pardos rojizos
  col += vec3(0.2, 0.08, 0.06) * NCOL * min(1.0, ha * 2.0) * 0.06;
  col += nebc * 1.1 * Ts;
  // algo más de saturación (como una foto de exposición larga): el bulbo dorado, el polvo pardo, los brazos azulados
  float lc = dot(col, vec3(0.3, 0.55, 0.15));
  return max(vec3(0.0), lc + (col - lc) * 1.25);
}
`;

// un solo programa para las dos pasadas (compilar este sombreador es lo caro): el cubo (uEq = 0, caja vista desde
// adentro) y el mapa equirectangular de densidad y transmisión (uEq = 1, cuadro de pantalla completa)
const BAKE_VERT = /* glsl */`
uniform float uEq;
varying vec3 vDir; varying vec2 vUv;
void main(){
  vDir = position; vUv = uv;
  gl_Position = uEq > 0.5 ? vec4(position.xy, 0.0, 1.0) : projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const BAKE_FRAG = /* glsl */`
uniform float uGain, uEq;
varying vec3 vDir; varying vec2 vUv;
${GALAXY}
float toS(float x){ return x <= 0.0031308 ? x * 12.92 : 1.055 * pow(x, 1.0 / 2.4) - 0.055; }
float toL(float x){ return x <= 0.04045 ? x / 12.92 : pow((x + 0.055) / 1.055, 2.4); }
void main(){
  float dens, trans;
  vec3 d = normalize(vDir);
  if (uEq > 0.5) { float l = (vUv.x * 2.0 - 1.0) * 3.14159265, b = (vUv.y - 0.5) * 3.14159265; d = vec3(cos(b) * cos(l), cos(b) * sin(l), sin(b)); }
  vec3 c = galaxy(d, dens, trans) * uGain;
  if (uEq > 0.5) { gl_FragColor = vec4(clamp(dens * 0.4, 0.0, 1.0), trans, 0.0, 1.0); return; }
  // tramado de ±½ paso en sRGB (el cubo es de 8 bits sRGB): los degradés tenues quedan sin escalones
  float n = hash12(gl_FragCoord.xy + vDir.xy * 917.0) + hash12(gl_FragCoord.yx * 1.37 + 3.1) - 1.0;
  c = max(c, 0.0);
  c = vec3(toL(clamp(toS(c.r) + n / 255.0, 0.0, 1.0)), toL(clamp(toS(c.g) + n / 255.0, 0.0, 1.0)), toL(clamp(toS(c.b) + n / 255.0, 0.0, 1.0)));
  gl_FragColor = vec4(c, 1.0);
}`;

// El posproceso hunde los negros casi negros con un pie de curva c²(1+t)/(c+t) (bien para las sombras de la nave, pero
// borraría la Vía Láctea y el polvo de estrellas, que viven justo ahí). El cielo y las estrellas salen con la inversa
// exacta de ese pie: después del posproceso quedan con el brillo calibrado acá.
export const UNTOE = /* glsl */`
vec3 untoe(vec3 y, float t){ y = max(y, 0.0); return t <= 0.0 ? y : (y + sqrt(y * y + 4.0 * (1.0 + t) * t * y)) / (2.0 * (1.0 + t)); }`;

const SKY_VERT = /* glsl */`
varying vec3 vDir;
void main(){
  vDir = position;
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  // en el plano lejano: detrás de todo (con la profundidad invertida el plano lejano es z = 0)
  #ifdef USE_REVERSED_DEPTH_BUFFER
  gl_Position = vec4(p.xy, 0.0, p.w);
  #else
  gl_Position = p.xyww;
  #endif
}`;
const SKY_FRAG = /* glsl */`
uniform samplerCube uCube; uniform vec3 uColor; uniform float uMicro; uniform float uToe;
varying vec3 vDir;
${UNTOE}
${FOLD_GLSL}
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec3 hash32(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yxz + 33.33); return fract((p3.xxy + p3.yzz) * p3.zyx); }
// Polvo de estrellas no resueltas (m ≈ 10…13): puntos procedurales al tamaño del píxel de la pantalla, más densos donde
// la Vía Láctea es más brillante (y escasos detrás del polvo, que ya está en el cubo). Dan el grano estelar que el cubo,
// de ≈ 11 px/°, no puede tener. Grilla fija en cada cara del cubo (cada estrella en su dirección: no titilan al girar).
const float NCELL = 2800.0;   // celdas por unidad de cara en el nivel más fino: ≈ 0,02° cada una
// Una capa de la grilla con n celdas por unidad de cara; pxC = tamaño del píxel en celdas de esa capa.
vec3 microLayer(vec2 uv, float f, float n, float pxC, float dens){
  float sig = 0.6 * pxC, k = -0.5 / (sig * sig);   // PSF de ≈ 0,6 px integrada (área mínima: sin parpadeo al girar)
  vec2 g = (uv * 0.5 + 0.5) * n;
  vec2 c0 = floor(g);
  float p = 0.03 + 0.68 * dens;                   // probabilidad de estrella por celda (≈ por píxel)
  float lid = log2(n);
  vec3 acc = vec3(0.0);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 cid = c0 + vec2(float(i), float(j));
    vec3 h = hash32(cid + f * 4099.0 + lid * 977.0);
    if (h.x > p) continue;
    vec2 pos = cid + 0.1 + 0.8 * h.yz;
    vec2 dv = g - pos;
    float e = h.x / p;                             // reuso: uniforme 0…1 entre las que existen
    // función de luminosidad empinada: muchísimas al borde de lo visible, pocas que se notan (lineal: el posproceso
    // hunde lo menor que ≈ 0,004)
    float E = 0.0045 + 0.034 * e * e * e * e;
    // casi blancas (son débiles): apenas un tinte cálido o frío
    vec3 tint = mix(vec3(1.0, 0.90, 0.80), vec3(0.88, 0.94, 1.04), fract(h.y * 7.31 + h.z * 3.17));
    acc += tint * E * exp(k * dot(dv, dv));
  }
  return acc;
}
vec3 microStars(vec3 d, float dens){
  vec3 a = abs(d); vec2 uv; float f, am;
  if (a.x >= a.y && a.x >= a.z) { uv = d.yz / a.x; f = d.x > 0.0 ? 0.0 : 1.0; am = a.x; }
  else if (a.y >= a.z) { uv = d.xz / a.y; f = d.y > 0.0 ? 2.0 : 3.0; am = a.y; }
  else { uv = d.xy / a.z; f = d.z > 0.0 ? 4.0 : 5.0; am = a.z; }
  // tamaño del píxel en celdas del nivel fino (por la derivada de la dirección, continua entre caras: sin costuras)
  float pxAng = length(fwidth(d)) * 0.7071;
  float pxC = pxAng * NCELL * 0.5 / (am * am);
  // nivel de detalle: la grilla cuyas celdas miden ≈ 0,8–1,6 px, mezclada con la siguiente (sin saltos al hacer zoom);
  // así el grano estelar está siempre al tamaño del píxel, con cualquier campo visual
  float L = max(0.0, log2(pxC / 0.8)), n0 = floor(L), t = L - n0;
  float s0 = exp2(n0);
  vec3 c = microLayer(uv, f, NCELL / s0, pxC / s0, dens) * (1.0 - t);
  if (t > 0.02) c += microLayer(uv, f, NCELL / (2.0 * s0), pxC / (2.0 * s0), dens) * t;
  return c;
}
void main(){
  // plegado del espacio (foldSpace.ts): se ve la dirección deformada; el brillo, con el factor Doppler
  // en el tránsito el cielo fluye de proa a popa: dos tomas corridas a lo largo del eje que se turnan (cada una vuelve a
  // empezar cuando no pesa), así corre sin fin y sin deformarse cada vez más
  float fD;
  vec3 v0 = normalize(vDir);
  vec3 d = foldInv(v0, (uFoldPhase - 0.5) * uFoldSlide, fD);
  vec3 sky = textureCube(uCube, d).rgb;
  if (uFoldSlide > 0.0) {
    float fD2; vec3 dB = foldInv(v0, (fract(uFoldPhase + 0.5) - 0.5) * uFoldSlide, fD2);
    sky = mix(textureCube(uCube, dB).rgb, sky, 1.0 - abs(2.0 * uFoldPhase - 1.0));
  }
  vec3 c = sky;
  if (uMicro > 0.0 && uFoldSlide <= 0.0) {   // (en movimiento, el grano estelar de un píxel sólo titila)
    // densidad local: brillo del cubo en un nivel de mip grueso (≈ 1°), así las estrellas siguen a las nubes estelares
    vec3 sm = textureCube(uCube, d, 4.0).rgb;
    float dens = clamp(dot(sm, vec3(0.3, 0.55, 0.15)) / 0.035, 0.0, 1.0);
    c += microStars(d, dens) * uMicro * (0.45 + 0.95 * dens);
  }
  // adentro de la esfera, apenas más claro; afuera, casi negro (y todo el fondo difuso más tenue: se ven las estrellas)
  c *= min(pow(max(fD, 0.0), 1.5), uFoldSlide > 0.0 ? 3.0 : 1.6) * (1.0 - uFoldDim * mix(uFoldDimIn, 1.0, foldOutside(v0)));
  c = untoe(c * uColor, uToe);
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
  // tramado en la salida de 8 bits
  gl_FragColor.rgb += (hash12(gl_FragCoord.xy) + hash12(gl_FragCoord.xy + 17.3) - 1.0) / 255.0;
}`;

/** Fondo del cielo: la Vía Láctea horneada en un cubo (una vez; se rehace si cambia la resolución pedida). */
export class SkyBackground {
  readonly mesh: THREE.Mesh;
  /** Multiplicador de color (tinte del tránsito y adaptación del ojo); mismo uso que el `color` de un material básico. */
  readonly color = new THREE.Color(1, 1, 1);
  private rt: THREE.WebGLCubeRenderTarget | null = null;
  /** Cubo horneado sin conexión (public/sky, ver loadBakedSky): en lugar de rt, hasta el próximo horneado. */
  private baked: THREE.CubeTexture | null = null;
  private size = 0;
  private mat: THREE.ShaderMaterial;
  private densMap: DensityMap | null = null;
  /** Pie de curva del posproceso que hay que compensar (0 sin posproceso). */
  set toe(t: number) { this.mat.uniforms.uToe.value = t; }
  get toe() { return this.mat.uniforms.uToe.value as number; }
  constructor() {
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uCube: { value: null }, uColor: { value: this.color }, uMicro: { value: 1 }, uToe: { value: 0 }, ...FOLD_U },
      vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, depthTest: false, toneMapped: false,
    });
    this.mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), this.mat);
    this.mesh.renderOrder = -20;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;   // hasta que esté horneado
  }

  private here = new THREE.Vector3(1e9, 0, 0);
  /** Horneado en curso: se reparte en franjas a lo largo de varios cuadros (un horneado de golpe es una ráfaga de
   *  decenas de ms en una GPU integrada, y con la GPU compartida puede disparar el reinicio del controlador). */
  private job: { rt: THREE.WebGLCubeRenderTarget; scene: THREE.Scene; box: THREE.Mesh; mat: THREE.ShaderMaterial; cam: THREE.CubeCamera; step: number;
    /** Programas de horneado compilándose en paralelo (sólo en la precarga): nada se dibuja hasta que estén. */
    compiling: THREE.ShaderMaterial[] } | null = null;
  /** Franjas por cara y franjas por cuadro. */
  private static readonly BAND_PX = 64;
  private static readonly PER_FRAME = 4;
  /** Permite terminar el horneado durante la precarga, antes de capturar los reflejos. */
  get ready() { return (this.rt !== null || this.baked !== null) && this.job === null; }
  /** El campo de estrellas sintético se arma con este mapa: antes de tenerlo, no hay campo. */
  get densityReady() { return this.densMap !== null; }
  /** Hornea el cubo si hace falta: 2048 px por cara (≈ 23 px/°, el detalle de la pantalla) desde la calidad Alta, 1024 en
   *  Media y Baja (≈ 11 px/°, la mitad de memoria y de horneado para una GPU integrada); y otra
   *  vez si el observador se movió más de 2 años luz (paralaje de las nubes cercanas). Mientras tanto sigue a la vista
   *  el cubo anterior (o nada, la primera vez: son unos pocos cuadros). */
  prepare(renderer: THREE.WebGLRenderer, renderScale = 1, here: { x: number; y: number; z: number } = { x: 0, y: 0, z: 0 }) {
    const size = renderScale >= 0.95 ? 2048 : 1024;
    // el polvo de estrellas procedural cuesta 9 celdas por píxel del cielo: apagado en calidad baja
    this.mat.uniforms.uMicro.value = renderScale < 0.7 ? 0 : 1;
    const moved = Math.hypot(here.x - this.here.x, here.y - this.here.y, here.z - this.here.z);
    if (!this.job && (size !== this.size || (!this.rt && !this.baked) || moved >= 2)) {
      this.size = size;
      this.here.set(here.x, here.y, here.z);
      const rt = new THREE.WebGLCubeRenderTarget(size, { type: THREE.UnsignedByteType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
      rt.texture.colorSpace = THREE.SRGBColorSpace;
      const scene = new THREE.Scene();
      // (window.__skyDbg = true hornea los campos de ruido de las nebulosas en lugar del cielo: sólo para depurar)
      const dbg = (globalThis as { __skyDbg?: boolean }).__skyDbg;
      const mat = new THREE.ShaderMaterial({ uniforms: { uGain: { value: SKY_GAIN }, uEq: { value: 0 }, uHere: { value: this.here.clone() } }, defines: dbg ? { SKY_DBG: 1 } : {}, vertexShader: BAKE_VERT, fragmentShader: BAKE_FRAG, side: THREE.BackSide, depthTest: false, depthWrite: false });
      const box = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), mat);
      box.frustumCulled = false;
      scene.add(box);
      const cam = new THREE.CubeCamera(0.1, 10, rt);
      cam.updateMatrixWorld();
      this.job = { rt, scene, box, mat, cam, step: 0, compiling: [] };
      // el mapa de densidad lo necesita el campo de estrellas enseguida: ése va de una vez (es chico)
      const dens = this.densMap ? null : densityMaterial(mat);
      // El programa de horneado es enorme (≈ 26 s de compilación en una Iris Xe con D3D11). Compilarlo en el primer
      // dibujo congelaba la página, en la carga y también al llegar al primer sistema lejano (el de partida suele venir
      // horneado y no lo usa); se compila en paralelo (KHR_parallel_shader_compile) y se hornea al estar.
      // Cada destino con su formato de salida: el programa depende del destino al que se dibuja.
      startCompile(renderer, scene, cam.children[0] as THREE.Camera, rt);
      this.job.compiling.push(mat);
      if (dens) { this.densPending = dens; startCompile(renderer, dens.scene, dens.cam, dens.rt); this.job.compiling.push(dens.mat); }
      return;
    }
    if (this.job?.compiling.length) {
      const props = renderer.properties;
      if (this.job.compiling.some(m => !(props.get(m) as { currentProgram?: { isReady(): boolean } }).currentProgram?.isReady())) return;
      this.job.compiling = [];
      if (this.densPending) { this.densMap = bakeDensity(renderer, this.densPending); this.densPending = null; }
      return;
    }
    if (this.job) this.bakeStep(renderer);
  }
  private densPending: DensityBake | null = null;
  private warmed: THREE.ShaderMaterial | null = null;
  /** Pide de fondo el programa del horneado (al empezar un salto), así el cielo del destino se rehace apenas se llega. El
   *  material queda guardado: mientras exista, three conserva el programa y el horneado lo encuentra hecho. */
  warmBake(renderer: THREE.WebGLRenderer) {
    if (this.warmed || this.job) return;
    const rt = new THREE.WebGLCubeRenderTarget(16, { type: THREE.UnsignedByteType }); rt.texture.colorSpace = THREE.SRGBColorSpace;
    this.warmed = new THREE.ShaderMaterial({ uniforms: { uGain: { value: SKY_GAIN }, uEq: { value: 0 }, uHere: { value: this.here.clone() } }, vertexShader: BAKE_VERT, fragmentShader: BAKE_FRAG, side: THREE.BackSide, depthTest: false, depthWrite: false });
    const box = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), this.warmed), scene = new THREE.Scene(); scene.add(box);
    const tone = renderer.toneMapping; renderer.toneMapping = THREE.NoToneMapping;   // como bakeStep
    try { startCompile(renderer, scene, new THREE.PerspectiveCamera(), rt); } finally { renderer.toneMapping = tone; rt.dispose(); box.geometry.dispose(); }
  }

  private bakeStep(renderer: THREE.WebGLRenderer) {
    const j = this.job!, B = Math.max(1, this.size / SkyBackground.BAND_PX), total = 6 * B;
    const cam = j.cam;
    if (cam.coordinateSystem !== renderer.coordinateSystem) { cam.coordinateSystem = renderer.coordinateSystem; cam.updateCoordinateSystem(); }
    const prevTM = renderer.toneMapping, prevAC = renderer.autoClear, prevRT = renderer.getRenderTarget();
    const prevFace = renderer.getActiveCubeFace(), prevMip = renderer.getActiveMipmapLevel();
    renderer.toneMapping = THREE.NoToneMapping; renderer.autoClear = true;
    const S = this.size, h = S / B;
    for (let n = 0; n < SkyBackground.PER_FRAME && j.step < total; n++, j.step++) {
      const face = Math.floor(j.step / B), band = j.step % B;
      // los mipmaps se generan una sola vez, con la última franja
      j.rt.texture.generateMipmaps = j.step === total - 1;
      // recorte propio del destino (three usa el del destino, no el del lienzo, al dibujar en él)
      j.rt.scissor.set(0, band * h, S, h); j.rt.scissorTest = true;
      renderer.setRenderTarget(j.rt, face, 0);
      renderer.render(j.scene, cam.children[face] as THREE.Camera);
    }
    j.rt.scissorTest = false;
    renderer.toneMapping = prevTM; renderer.autoClear = prevAC;
    renderer.setRenderTarget(prevRT, prevFace, prevMip);
    if (j.step < total) return;
    j.rt.texture.generateMipmaps = true;
    j.mat.dispose(); j.box.geometry.dispose();
    this.rt?.dispose(); this.baked?.dispose(); this.baked = null;
    this.rt = j.rt;
    this.mat.uniforms.uCube.value = j.rt.texture;
    this.mesh.visible = true;
    this.job = null;
  }

  /**
   * Usa un cielo horneado sin conexión (mismo sombreador, mismo observador y tamaño): no hace falta compilar el programa
   * de horneado, que es lo más caro de la carga. Las caras se suben tal como las leyó readPixels (sin invertir filas),
   * así el cubo queda idéntico al horneado en el juego.
   */
  useBaked(b: BakedSky, renderScale = 1): boolean {
    const size = renderScale >= 0.95 ? 2048 : 1024;
    if (this.job || b.size !== size) return false;
    const tex = new THREE.CubeTexture(b.faces);
    Object.assign(tex, { colorSpace: THREE.SRGBColorSpace, flipY: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
    tex.needsUpdate = true;
    this.rt?.dispose(); this.rt = null; this.baked?.dispose(); this.baked = tex;
    this.size = size; this.here.set(b.here[0], b.here[1], b.here[2]);
    this.densMap ??= b.dens;
    this.mat.uniforms.uCube.value = tex;
    this.mesh.visible = true;
    return true;
  }

  /** Desarrollo (dev/bake-sky.mjs): el cubo recién horneado y el mapa de densidad, en el orden de filas de readPixels. */
  exportBake(renderer: THREE.WebGLRenderer): { key: string; size: number; here: number[]; faces: Uint8Array[]; dens: { w: number; h: number; d: Uint8Array } } | null {
    if (!this.rt || this.job || !this.densMap) return null;
    const S = this.size, faces: Uint8Array[] = [];
    for (let i = 0; i < 6; i++) { const d = new Uint8Array(S * S * 4); renderer.readRenderTargetPixels(this.rt, 0, 0, S, S, d, i); faces.push(d); }
    return { key: SKY_BAKE_KEY, size: S, here: this.here.toArray(), faces, dens: this.densMap };
  }

  /** Densidad relativa de estrellas débiles (0…2,5, ya con la extinción) en una dirección galáctica unitaria. */
  density(x: number, y: number, z: number): number { return densityAt(this.densMap, x, y, z); }
  /** El mapa de densidad horneado (null hasta que esté): lo usa el campo de estrellas, también en el Worker. */
  get densityMap(): DensityMap | null { return this.densMap; }
}

interface DensityBake { mat: THREE.ShaderMaterial; rt: THREE.WebGLRenderTarget; scene: THREE.Scene; cam: THREE.Camera; quad: THREE.Mesh }

/** El mismo sombreador del cielo, en proyección equirrectangular y a las dos caras (otro programa: compilarlo aparte). */
function densityMaterial(sky: THREE.ShaderMaterial): DensityBake {
  const w = 512, h = 256;
  const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.UnsignedByteType, depthBuffer: false });
  const mat = sky.clone();
  mat.uniforms.uEq.value = 1; mat.side = THREE.DoubleSide;
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  quad.frustumCulled = false;
  const scene = new THREE.Scene(); scene.add(quad);
  return { mat, rt, scene, cam: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), quad };
}

/** Arranca la compilación para ese destino sin esperarla ni dibujar. */
function startCompile(renderer: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.Camera, rt: THREE.WebGLRenderTarget) {
  const prevRT = renderer.getRenderTarget(), prevFace = renderer.getActiveCubeFace(), prevMip = renderer.getActiveMipmapLevel();
  try { renderer.setRenderTarget(rt, 0, 0); renderer.compile(scene, cam); }
  finally { renderer.setRenderTarget(prevRT, prevFace, prevMip); }
}

function bakeDensity(renderer: THREE.WebGLRenderer, b: DensityBake) {
  const { w, h } = { w: b.rt.width, h: b.rt.height };
  const prevRT = renderer.getRenderTarget(), prevFace = renderer.getActiveCubeFace(), prevMip = renderer.getActiveMipmapLevel();
  renderer.setRenderTarget(b.rt);
  renderer.render(b.scene, b.cam);
  const d = new Uint8Array(w * h * 4);
  renderer.readRenderTargetPixels(b.rt, 0, 0, w, h, d);
  renderer.setRenderTarget(prevRT, prevFace, prevMip);
  b.rt.dispose(); b.quad.geometry.dispose(); b.mat.dispose();
  return { w, h, d };
}

// ── Campo de estrellas ─────────────────────────────────────────────────────────────────────────────────────────────
// PSF de cada estrella (en px del búfer), como la de una cámara real: núcleo gaussiano integrado sobre el píxel (≈ 1 px
// para la mayoría), un ala exponencial de dispersión en la óptica (15 % de la luz) y una aureola ancha (5 %). La forma es
// la misma para todas: lo que cambia es la energía, que sale de la magnitud. En las débiles sólo el núcleo pasa el umbral
// de lo visible (un punto fino); en las de 1.ª magnitud el ala se ve hasta 6–8 px (el «brillo» de una estrella brillante,
// en el color de su temperatura alrededor de un núcleo saturado a blanco) y aparecen puntas de difracción tenues. Nada de
// tamaño geométrico por estrella ni de centelleo (en el vacío no hay turbulencia).
const STAR_VERT = /* glsl */`
uniform float uScale; uniform float uBright; uniform float uImg;
attribute float mag;
varying vec3 vC; varying float vE; varying float vSize; varying float vSig; varying float vRho; varying float vSpk;
${FOLD_GLSL}
void main(){
  // plegado del espacio (foldSpace.ts): cada estrella se corre a la dirección deformada y su brillo sigue al factor Doppler
  vec4 wp = modelMatrix * vec4(position, 1.0);
  float fD, wl = length(wp.xyz);
  vec3 fd = foldFwd(wp.xyz / wl, uImg, fD);
  vec4 mv = viewMatrix * vec4(fd * wl, 1.0);
  gl_Position = projectionMatrix * mv;
  float s = max(0.7, uScale);
  // energía de la estrella (en "píxeles de brillo 1"): pendiente comprimida respecto de la física (×10^-0,4·0,5 por
  // magnitud en vez de ×10^-0,4) para las débiles (la pantalla no tiene el rango del ojo, y así siguen viéndose), que se
  // vuelve la física entre las brillantes (m < 6,5: el segundo término SUMA, la pendiente pasa a 0,4 por magnitud):
  // las pocas de primera magnitud dominan el campo y hay una escala continua de brillos, del grano fino a los puntos
  // de atención. (Antes ese término restaba: arriba de m ≈ 3,5 todas las estrellas tenían el mismo brillo y faltaba la
  // jerarquía de magnitudes.) La adaptación del ojo (uBright) las apaga menos que al fondo difuso (y casi nada a las
  // brillantes: el ojo las sigue viendo junto a una nave iluminada).
  float lg = -0.2 * (mag - 8.0) + 0.2 * max(0.0, 6.5 - mag);
  float ub = pow(uBright, mix(0.45, 0.25, smoothstep(5.0, 1.0, mag)));
  // plegado: el Doppler apenas aclara, y las débiles se apagan (comprimido, el campo entero sería una nube de granos)
  vE = 0.45 * pow(10.0, lg) * ub * s * s * min(fD, 1.5) * mix(1.0, smoothstep(7.5, 4.0, mag) * (1.0 - 0.75 * foldOutside(fd)), uFoldDim);
  // croma según el flujo: las débiles se ven casi blancas (el ojo y el sensor no alcanzan a separar su color con tan
  // poca luz; en las fotos el color aparece en las brillantes y en el ala de su PSF), las brillantes con su temperatura
  float sat = mix(0.28, 1.0, smoothstep(9.2, 4.2, mag));
  vC = mix(vec3(1.0), color, sat);
  // núcleo de la PSF: se ensancha apenas con el brillo (la saturación de la placa: las brillantes se ven como discos
  // chicos y suaves de 3–5 px, las débiles como un punto de 1 px)
  // (σ ≥ 0,66 px: con menos, el enfoque adaptativo del posproceso le marcaba una «×» a las estrellas medianas)
  // (las brillantes crecen más, hasta ≈ 3–4 px de núcleo: un disco chico redondo y suave, no un cuadrito de 2 × 2)
  vSig = 0.66 * s * (1.0 + 0.12 * log2(max(1.0, vE / (2.0 * s * s))) + 0.1 * max(0.0, log2(max(1.0, vE / (12.0 * s * s)))));
  vRho = 1.9 * s;             // escala del ala exponencial
  // puntas de difracción (la misma estrella de 6 puntas que el posproceso le pone al sol), sólo en las de primera
  // magnitud (las 5–10 más brillantes del cielo: un destello leve, no una lluvia de cruces); el largo crece con el flujo
  vSpk = smoothstep(260.0, 900.0, vE) * step(mag, 1.6);
  // radio hasta donde la PSF aporta más de 1/400
  float pc = vE * 0.8 / (6.2832 * vSig * vSig);
  float rc = vSig * sqrt(2.0 * log(max(1.0, pc * 400.0)));
  float rw = vRho * log(max(1.0, vE * 0.15 / (6.2832 * vRho * vRho) * 400.0));
  float ra = 2.8 * vRho * log(max(1.0, vE * 0.05 / (6.2832 * 7.84 * vRho * vRho) * 400.0));
  float rs = vSpk > 0.0 ? 4.0 * s * sqrt(vE) : 0.0;  // puntas
  float R = max(max(rc, rw), max(ra, rs)) + 1.0;
  gl_PointSize = clamp(2.0 * R, 3.0, 128.0);
  vSize = gl_PointSize;
  if (vE < 0.004) gl_PointSize = 0.0;
}`;
const STAR_FRAG = /* glsl */`
uniform float uToe; uniform float uScale;
varying vec3 vC; varying float vE; varying float vSize; varying float vSig; varying float vRho; varying float vSpk;
${UNTOE}
float erf1(float x){ float s = sign(x); x = abs(x); float t = 1.0 / (1.0 + 0.3275911 * x);
  float y = 1.0 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * exp(-x * x); return s * y; }
// gaussiana integrada sobre el píxel (sin aliasing al moverse la estrella menos de un píxel)
float pix(float x, float s){ float k = 0.70710678 / s; return 0.5 * (erf1((x + 0.5) * k) - erf1((x - 0.5) * k)); }
void main(){
  vec2 p = (gl_PointCoord - 0.5) * vSize;
  float r2 = dot(p, p), r = sqrt(r2);
  // núcleo (80 %), ala (15 %) y aureola (5 %), cada uno normalizado a energía 1
  // (integrada por eje para las débiles, sin parpadeo subpíxel; para las de núcleo ancho, la gaussiana radial: el
  // producto separable saturado deja curvas de nivel cuadradas, y la estrella se veía como un cuadrito al ampliar)
  // (también las que saturan el núcleo, aunque sea angosto: saturado, el producto separable es un cuadrito duro de 2×2
  // o 3×3 px al ampliar; la gaussiana radial satura en un disco redondo)
  float s = max(0.7, uScale);
  float sep = pix(p.x, vSig) * pix(p.y, vSig);
  float rad = exp(-0.5 * r2 / (vSig * vSig)) / (6.2832 * vSig * vSig);
  float peak = vE * 0.8 / (6.2832 * vSig * vSig);
  float I = vE * 0.80 * mix(sep, rad, max(smoothstep(0.75, 1.1, vSig / s), smoothstep(0.5, 2.0, peak)));
  float rho2 = vRho * 2.8;
  I += vE * (0.15 * exp(-r / vRho) / (6.2832 * vRho * vRho) + 0.05 * exp(-r / rho2) / (6.2832 * rho2 * rho2));
  if (vSpk > 0.0) {
    // tres rayas a 60° (diafragma hexagonal), finas, con caída ≈ r^-1,5; gl_PointCoord tiene la y hacia abajo
    float spk = 0.0;
    for (int i = 0; i < 3; i++) {
      float an = -0.27 - float(i) * 1.0472;
      vec2 dir = vec2(cos(an), sin(an));
      float al = abs(dot(p, dir)), pe = abs(p.x * dir.y - p.y * dir.x);
      float w = 0.42 * vSig + al * 0.01;
      spk += exp(-0.5 * pe * pe / (w * w)) * pow(1.0 + al / (3.0 * vSig), -1.5);
    }
    spk *= vE * 0.003 * vSpk;
    I += spk;
  }
  // sin corte duro en el borde del cuadro del punto
  I *= 1.0 - smoothstep(0.8, 1.0, r / (0.5 * vSize));
  // saturación suave por canal: el núcleo de las brillantes se vuelve blanco y el ala conserva el color
  vec3 c = 1.0 - exp(-vC * I * 1.15);
  c = untoe(c, uToe);
  if (max(c.r, max(c.g, c.b)) < 0.0015) discard;
  gl_FragColor = vec4(c, 1.0);
}`;


/** Puntos del campo de estrellas (datos de starField.ts). Uniformes: uScale (px del búfer por px CSS) y uBright (adaptación del ojo). */
export function starFieldPoints(data: StarFieldData, pixelRatio: number): THREE.Points {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(data.pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(data.col, 3));
  g.setAttribute('mag', new THREE.BufferAttribute(data.mag, 1));
  const mat = new THREE.ShaderMaterial({
    // con prueba de profundidad: los planetas y la nave tapan las estrellas (que están "en el infinito", sin escribir profundidad)
    vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uScale: { value: pixelRatio }, uBright: { value: 1 }, uToe: { value: 0 }, uImg: { value: 0 }, ...FOLD_U },
    vertexShader: STAR_VERT, fragmentShader: STAR_FRAG,
  });
  const pts = new THREE.Points(g, mat);
  pts.frustumCulled = false;
  pts.renderOrder = -10;
  // la imagen secundaria de cada estrella en la lente de la burbuja (sólo en la vista externa del plegado: scene.ts la
  // prende): los mismos datos y uniformes, el mismo programa
  const mat2 = mat.clone(); mat2.uniforms = { ...mat.uniforms, uImg: { value: 1 } };
  const img = new THREE.Points(g, mat2);
  img.frustumCulled = false; img.renderOrder = -10; img.visible = false; pts.add(img);
  mat.addEventListener('dispose', () => mat2.dispose());
  return pts;
}

let starWorker: Worker | null | undefined;
let starJobs = 0;
const starWaiting = new Map<number, { ok: (d: StarFieldData) => void; fail: (e: unknown) => void }>();

/**
 * Campo de estrellas en un Worker (≈ 4–5 s de CPU en la Iris Xe que antes trababan el hilo principal en la carga y al
 * llegar a otro sistema). Mismo código y misma semilla: el resultado es idéntico al de buildStarField. Si no hay
 * Workers (o el del módulo no arranca), se calcula acá.
 */
export function computeStarField(stars: CatalogStar[], here: { x: number; y: number; z: number }, dens: DensityMap | null, rich = true): Promise<StarFieldData> {
  if (starWorker === undefined) {
    try {
      starWorker = new Worker(new URL('./starField.worker.ts', import.meta.url), { type: 'module' });
      starWorker.onmessage = (e: MessageEvent<{ id: number; data?: StarFieldData; error?: string }>) => {
        const w = starWaiting.get(e.data.id); starWaiting.delete(e.data.id);
        if (e.data.data) w?.ok(e.data.data); else w?.fail(new Error(e.data.error));
      };
      starWorker.onerror = () => {   // el Worker no cargó: lo pendiente y lo que venga, en el hilo principal
        starWorker = null;
        for (const w of starWaiting.values()) w.fail(new Error('sin Worker'));
        starWaiting.clear();
      };
    } catch { starWorker = null; }
  }
  const local = () => starFieldData(stars, here, dens, rich);
  if (!starWorker) return Promise.resolve().then(local);
  const id = ++starJobs, w = starWorker;
  return new Promise<StarFieldData>((ok, fail) => {
    starWaiting.set(id, { ok, fail });
    w.postMessage({ id, stars, here: { x: here.x, y: here.y, z: here.z }, dens, rich });
  }).catch(() => local());
}

/** Campo de estrellas calculado acá mismo (sin Worker): el mismo resultado que computeStarField. */
export function buildStarField(stars: CatalogStar[], here: { x: number; y: number; z: number }, sky: SkyBackground, pixelRatio: number, rich = true): THREE.Points {
  return starFieldPoints(starFieldData(stars, here, sky.densityMap, rich), pixelRatio);
}

// ── Corona y destello de la estrella del sistema ───────────────────────────────────────────────────────────────────
const CORONA_VERT = /* glsl */`
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec2 vP;
void main(){
  vP = position.xy * 2.0;   // −1…1 en el cuadro
  vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  float sc = length(modelMatrix[0].xyz);
  mv.xy += position.xy * sc;  // cuadro mirando a la cámara: x a la derecha de la pantalla, y hacia arriba
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;
const CORONA_FRAG = /* glsl */`
#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 uColor; uniform float uDisk, uCorona, uGlare, uGlareR, uSeed, uRays, uStreak, uCoreK, uCoreA;
varying vec2 vP;
float h2(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031 + uSeed * 0.013); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vn2(vec2 x){ vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), f.x), f.y); }
// ruido sobre el círculo (periódico en el ángulo: sin costura a 180°), con frecuencia angular fq
float ang1(float an, float fq, float o){ return vn2(vec2(cos(an), sin(an)) * fq * 0.159 + o); }
void main(){
  #include <logdepthbuf_fragment>
  float r = length(vP);
  if (r >= 1.0) discard;
  float an = atan(vP.y, vP.x);
  vec3 col = vec3(0.0);
  float rd = r / max(uDisk, 1e-5);               // en radios del disco
  float out1 = smoothstep(0.97, 1.03, rd);         // fuera del disco
  // serpentinas (streamers): cascos anchos, plumas medias y finas, apenas torcidas lejos del limbo (el campo magnético se
  // abre con la distancia); en espacio de pantalla, alrededor del disco real
  float tw = 0.06 * log(max(rd, 1.0));
  float big = ang1(an + tw, 7.0, 1.3), mid = ang1(an - tw * 0.6, 19.0, 5.1), fine = ang1(an - tw, 47.0, 9.7) * ang1(an + tw, 23.0, 3.3);
  float st = 0.25 + 0.95 * big * big + 0.45 * mid + 0.6 * fine;
  // corona K: cae con ≈ r^-3 desde el limbo; las serpentinas se separan y se afinan lejos del limbo
  if (uCorona > 0.0 && rd > 0.97) {
    float stF = mix(st, pow(st, 2.6) * 1.5, smoothstep(1.1, 3.5, rd));
    float k = pow(rd, -3.0) * stF + 0.07 * pow(rd, -2.0) * (0.6 + 0.4 * big);
    // corona interior y luz dispersa junto al limbo: un anillo brillante y angosto que abraza el disco (lo que en las
    // fotos separa el disco del negro y lo hace «arder»), más cálido que la corona exterior
    // (empieza un pelo adentro del limbo: tapa el borde poligonal de la esfera y no deja una rendija oscura)
    float glow = 0.9 * exp(-max(0.0, rd - 1.0) * 7.0) * (0.7 + 0.3 * big) * smoothstep(0.97, 1.0, rd);
    col += uColor * vec3(1.0, 0.96, 1.04) * (k * smoothstep(1.0, 1.04, rd) + glow) * uCorona;
  }
  // destello (dispersión en el ojo y en la óptica), medido desde el LIMBO (no desde el centro): el disco queda limpio y
  // se ve como disco; núcleo brillante, ala ancha, velo amplio y rayos finos fijos en la pantalla
  if (uGlare > 0.0) {
    float x = max(r - uDisk, 0.0) / uGlareR;      // en unidades del radio del destello
    float core = 1.0 / (1.0 + pow(x * 26.0 * uCoreK, 2.1));
    // el halo interior lleva la estructura de la corona (serpentinas radiales que salen del disco): lo que hace que una
    // estrella brillante se vea "encendida" y no como un círculo gaussiano
    // (sólo con las serpentinas anchas y medias: las finas, en el halo, se veían como un abanico de rayos de un píxel)
    float stH = 0.45 + 0.75 * big * big + 0.35 * mid;
    float halo = 0.5 / (1.0 + pow(x * 9.0, 1.7)) * mix(1.0, stH, uStreak * exp(-x * 6.0));
    // corona de dispersión con caída ≈ 1/r² (lorentziana): el resplandor amplio que hace de la estrella la fuente dominante
    // del cuadro; y el velo ancho del objetivo
    float lor = 0.1 / (1.0 + (x * 16.0) * (x * 16.0));
    float wing = 0.2 / (1.0 + pow(x * 4.0, 1.8)) * (1.0 - smoothstep(0.6, 1.0, x)) + 0.05 * exp(-x * 3.5);
    // textura angular del resplandor: pocas variaciones anchas y difusas (≈ 11 y 27 por vuelta), como el «pelo» blando de
    // una estrella en una foto; nada de líneas de un píxel (las puntas de difracción, 6 y limpias, las pone el posproceso)
    float rays = (0.5 + 0.5 * ang1(an, 11.0, 2.0)) * (0.75 + 0.25 * ang1(an, 27.0, 7.0));
    rays *= (0.07 / (1.0 + x * 7.0)) * (1.0 - smoothstep(0.08, 0.5, x));
    float g = core * uCoreA + (halo * uStreak + lor) * mix(1.0, uCoreA, exp(-x * 30.0)) + (wing + rays) * uRays;
    // sobre el disco, casi nada: el disco ya es lo más brillante y tiene que verse su oscurecimiento del limbo
    g *= mix(0.12, 1.0, out1);
    // halo cálido: la dispersión alarga el rojo (el anillo exterior del destello vira apenas al ámbar)
    vec3 tint = mix(uColor, vec3(1.0, 0.86, 0.7) * uColor * 1.15, smoothstep(0.02, 0.2, x));
    col += mix(tint, vec3(1.0), 0.35 * core) * g * uGlare;
  }
  col *= 1.0 - smoothstep(0.85, 1.0, r);
  gl_FragColor = vec4(col, 1.0);
}`;

/**
 * Corona y destello de la estrella del sistema: un cuadro aditivo frente a la cámara, centrado en la estrella. La
 * corona escala con el disco (r^-3 desde el limbo, con serpentinas) y el destello tiene un tamaño fijo en pantalla según
 * el brillo aparente (como el de un ojo o una cámara); los rayos quedan fijos respecto de la pantalla.
 */
export class StarCorona {
  readonly mesh: THREE.Mesh;
  private u = { uColor: { value: new THREE.Color(1, 1, 1) }, uDisk: { value: 0.1 }, uCorona: { value: 1 }, uGlare: { value: 1 }, uGlareR: { value: 1 }, uSeed: { value: 3.7 }, uRays: { value: 1 }, uStreak: { value: 1 }, uCoreK: { value: 1 }, uCoreA: { value: 1 } };
  constructor() {
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
      uniforms: this.u, vertexShader: CORONA_VERT, fragmentShader: CORONA_FRAG,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.visible = false;
  }
  /**
   * @param pos posición de la estrella en la escena; @param diskR radio del disco en unidades de escena
   * @param dist distancia de la cámara en unidades de escena; @param pxPerRad píxeles por radián de la vista
   * @param flux irradiancia relativa a la del Sol a 1 UA; @param teffRGB color; @param glare destello activado
   */
  update(pos: THREE.Vector3, diskR: number, dist: number, pxPerRad: number, flux: number, rgb: [number, number, number], glare: boolean, illum: number) {
    const diskPx = diskR / dist * pxPerRad;
    // radio del destello en px: crece con el logaritmo del brillo (≈ 380 px para el Sol desde la Tierra en 900 px de alto)
    const lf = Math.log10(Math.max(1e-6, flux));
    const glarePx = Math.max(40, Math.min(1.1 * pxPerRad, (0.42 + 0.11 * lf) * pxPerRad * 0.9));
    // la corona se extiende más radios cuando el disco es chico (en una foto, las serpentinas de una estrella lejana
    // sobresalen del destello; de cerca, la corona K cae rápido y el disco domina)
    const coronaPx = diskPx * (7 + 5 * (1 - THREE.MathUtils.smoothstep(diskPx, 4, 40)));
    const halfPx = Math.max(glarePx, coronaPx, 8);
    const halfW = halfPx / pxPerRad * dist;
    this.mesh.position.copy(pos);
    this.mesh.scale.setScalar(halfW * 2);
    this.u.uDisk.value = diskPx / halfPx;
    this.u.uGlareR.value = glarePx / halfPx;
    // la corona sólo se distingue con el disco resuelto (y apagada junto al deslumbramiento)
    // (desde ≈ 1,5 px de radio: el disco apenas resuelto ya muestra el anillo del limbo y el arranque de las serpentinas)
    this.u.uCorona.value = 0.55 * THREE.MathUtils.smoothstep(diskPx, 1.2, 4);
    // serpentinas en el halo interior del destello: con el disco apenas resuelto o como punto (de cerca, la corona propia)
    this.u.uStreak.value = 1 - 0.7 * THREE.MathUtils.smoothstep(diskPx, 8, 40);
    // con el disco resuelto, el núcleo del destello se ciñe al limbo (si no, tapa el borde y el disco se lee como mancha)
    this.u.uCoreK.value = 1 + 2.5 * THREE.MathUtils.smoothstep(diskPx, 1.5, 5);
    // y más tenue que el limbo: si no, el disco (expuesto para que se vea su degradé) parecía más oscuro que su halo
    this.u.uCoreA.value = 1 - 0.6 * THREE.MathUtils.smoothstep(diskPx, 1.5, 5);
    // aun a 30 UA la estrella es miles de veces más brillante que cualquier otra: nunca baja de un punto deslumbrante
    // sin «resplandor» queda sólo el núcleo (la estrella sigue siendo un punto deslumbrante), sin ala ni rayos
    // con el disco grande en pantalla, exposición para el disco: el destello baja (como en el posproceso, ver scene.ts)
    this.u.uGlare.value = Math.max(0.35, Math.min(2.0, 0.85 + 0.22 * lf)) * illum / (1 + (diskPx / 40) ** 2);
    this.u.uRays.value = glare ? 1 : 0;
    this.u.uColor.value.setRGB(...rgb);
    this.mesh.visible = illum > 0.01;
  }
}

/** Huella del horneado: si cambia el sombreador o la ganancia, las imágenes de public/sky dejan de valer. */
export const SKY_BAKE_KEY = (() => {
  let h = 0x811c9dc5;
  for (const c of BAKE_VERT + BAKE_FRAG + SKY_GAIN) { h ^= c.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
})();

export interface BakedSky { size: number; here: number[]; faces: (HTMLImageElement | ImageBitmap)[]; dens: { w: number; h: number; d: Uint8Array } }

/**
 * Cielo horneado sin conexión para un sistema (public/sky/<sistema>/, generado con dev/bake-sky.mjs): seis caras de
 * 2048 px y el mapa de densidad. null si no hay, si es de otra versión del sombreador o si algo falla (se hornea en
 * el juego como siempre). En calidad Media y Baja las caras se reducen a 1024 px.
 */
export async function loadBakedSky(systemId: string, renderScale = 1): Promise<BakedSky | null> {
  try {
    const base = `${import.meta.env?.BASE_URL ?? '/'}sky/${systemId}/`;
    const res = await fetch(base + 'meta.json');
    if (!res.ok) return null;
    const meta = await res.json() as { key: string; size: number; here: number[] };
    if (meta.key !== SKY_BAKE_KEY) { if (import.meta.env?.DEV) console.warn(`cielo horneado de ${systemId} desactualizado: correr node dev/bake-sky.mjs`); return null; }
    const size = renderScale >= 0.95 ? 2048 : 1024;
    const bitmap = async (file: string, resize?: number) => {
      const blob = await (await fetch(base + file)).blob();
      return createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none', imageOrientation: 'none',
        ...(resize ? { resizeWidth: resize, resizeHeight: resize, resizeQuality: 'high' as const } : {}) });
    };
    const faces = await Promise.all([0, 1, 2, 3, 4, 5].map(i => bitmap(`${i}.webp`, size !== meta.size ? size : undefined)));
    const dm = await bitmap('dens.png');
    const c = new OffscreenCanvas(dm.width, dm.height), x = c.getContext('2d', { willReadFrequently: true })!;
    x.drawImage(dm, 0, 0); dm.close();
    const d = new Uint8Array(x.getImageData(0, 0, c.width, c.height).data.buffer);
    return { size, here: meta.here, faces, dens: { w: c.width, h: c.height, d } };
  } catch { return null; }
}

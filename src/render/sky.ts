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
// reales de la Yale BSC que el catálogo no tiene, cúmulos abiertos reales y un campo sintético con la cuenta del cielo.
import * as THREE from 'three';
import { Rng, hashSeed } from '../core/rng.ts';
import { stellarFromSpectral, blackbodyRGB, absMag } from '../universe/stellar.ts';
import type { CatalogStar } from '../universe/universe.ts';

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
float NN, NR, NNf, NRf, NCOL;   // fBm deformado, crestas (grueso y medio) y columnas oscuras en la dirección actual
// Lleva el perfil liso de una nebulosa (g: 0…1, posición y tamaño del catálogo) a gas. El perfil no da el brillo sino
// el UMBRAL sobre una densidad fractal (fBm de 5 octavas con dominio deformado, de ≈ 2° a ≈ 0,1°): en el centro se ve
// casi todo el gas, hacia afuera sólo lo más denso, así el contorno es fractal con jirones sueltos y bahías, nunca una
// elipse. El interior no tiene cúspide (menos opaco en el centro), las crestas dan filamentos, el borde de cada jirón
// un frente de ionización algo más claro y las columnas de polvo lo recortan desde adentro.
float neb(float g){
  if (g < 0.004) return 0.0;
  float F = 0.5 + 0.62 * NN + 0.22 * NNf;                 // densidad fractal (≈ 0…1)
  float thr = 0.80 - 0.66 * pow(g, 0.55);                 // umbral: bajo en el centro, alto en el borde
  float cov = smoothstep(thr, thr + 0.2, F);
  float body = cov * (0.3 + 0.7 * smoothstep(thr + 0.05, thr + 0.5, F));
  float rim = (cov - smoothstep(thr + 0.06, thr + 0.2, F)) * 0.9;   // frente de ionización en el borde de cada jirón
  float fil = NR * (0.55 + 0.45 * NRf);
  float v = body * (0.75 + 1.1 * fil * fil) + rim * fil * 0.6;
  v += 0.18 * g * F;                                      // resplandor difuso: el gas se ve como gas, no como encaje
  return v * pow(g, 0.35) * (1.0 - 0.75 * NCOL);
}

// Nebulosas de emisión (Hα rojo rosado, OIII verde azulado en los núcleos) y de reflexión (azul), en (Hα, OIII,
// reflexión, Antares). Cada una parte de su perfil liso (posición y tamaño del catálogo) y neb() lo vuelve gas.
vec4 emission(vec3 d, float lmc, float f3){
  float ha = 0.0, refl = 0.0, oiii = 0.0, ant = 0.0;
  ha += 1.5 * neb(eblob(d, 6.0, -1.2, 0.55, 0.40, 0.0)) + 0.6 * neb(eblob(d, 7.0, -0.3, 0.26, 0.26, 0.0));       // Laguna y Trífida
  ha += 0.7 * neb(eblob(d, 15.1, -0.7, 0.30, 0.22, 0.0)) + 0.6 * neb(eblob(d, 17.0, 0.8, 0.36, 0.36, 0.0));      // Omega y Águila
  ha += 1.4 * neb(eblob(d, 287.6, -0.6, 1.4, 0.95, 10.0)) + 0.5 * neb(eblob(d, 287.6, -0.6, 3.0, 1.9, 10.0));    // η Carinae
  ha += 0.5 * neb(eblob(d, 294.8, -1.7, 0.7, 0.5, 0.0)) + 0.4 * neb(eblob(d, 284.3, -0.3, 0.6, 0.5, 0.0));       // Pollo Corredor, NGC 3247
  vec3 cOri = pdir(209.0, -19.4, 1344.0);
  ha += 1.2 * neb(eblobC(d, cOri, 0.32, 0.28, 0.0)) + 0.4 * neb(eblobC(d, cOri, 0.8, 0.7, 20.0));               // M42
  ha += 0.45 * neb(arc(d, pdir(208.0, -19.0, 1400.0), 7.2, 1.0, 65.0, 34.0)) * NR;                             // lazo de Barnard (arco oriental, roto)
  ha += 0.12 * neb(ringC(d, pdir(195.0, -12.0, 1300.0), 3.8, 1.6)) * NR;                                       // λ Orionis
  ha += 0.6 * neb(eblob(d, 206.3, -2.1, 0.75, 0.75, 0.0));                                                     // Roseta
  ha += 0.35 * neb(eblobC(d, pdir(160.6, -12.1, 1000.0), 1.9, 0.6, -40.0));                                   // California
  ha += 0.9 * neb(eblob(d, 85.4, -0.9, 1.5, 1.3, 0.0));                                                        // Norteamérica y Pelícano
  ha += 0.6 * neb(eblob(d, 79.5, 1.0, 4.5, 2.8, 0.0));                                                         // Cisne X / Sadr
  ha += 0.45 * neb(eblob(d, 99.3, 3.7, 1.6, 1.6, 0.0));                                                        // IC 1396
  ha += 0.2 * neb(eblob(d, 134.7, 0.9, 0.8, 0.7, 30.0)) + 0.16 * neb(eblob(d, 137.6, 1.1, 1.0, 0.6, -20.0));     // Corazón y Alma
  ha += 0.24 * neb(eblobC(d, pdir(258.0, -2.0, 1400.0), 15.0, 13.0, 0.0)) * NR;                                // Gum (sólo filamentos)
  ha += 0.22 * neb(ringC(d, pdir(263.9, -3.3, 900.0), 3.8, 0.9)) * NR;                                         // resto de Vela
  ha += 0.15 * neb(eblobC(d, pdir(6.0, 23.6, 450.0), 5.0, 5.0, 0.0));                                          // Sh2-27 (ζ Oph)
  ha += 0.24 * neb(eblob(d, 340.0, 0.0, 30.0, 1.8, 0.0)) * NR;                                                 // regiones HII del brazo de Escudo-Centauro
  ha += 0.24 * neb(eblob(d, 40.0, 0.0, 30.0, 1.6, 0.0)) * NR;                                                  // y del de Sagitario
  ha += 1.1 * neb(eblob(d, 279.5, -31.7, 0.4, 0.35, 0.0)) + 0.25 * lmc * max(0.0, f3);                           // Tarántula y HII de la Nube Grande
  oiii += 0.35 * neb(eblob(d, 287.6, -0.6, 0.6, 0.42, 0.0)) + 0.45 * neb(eblobC(d, cOri, 0.26, 0.22, 0.0)) + 0.25 * neb(eblob(d, 6.0, -1.2, 0.25, 0.2, 0.0));
  float veil = NR * NR * NRf;                                                                                   // Velo del Cisne: hilos de OIII y Hα
  oiii += 0.30 * ring(d, 74.0, -8.6, 1.4, 0.16) * veil; ha += 0.22 * ring(d, 74.0, -8.6, 1.46, 0.18) * veil;
  // núcleos de alta excitación: el gas más denso vira al verde azulado del OIII
  oiii += ha * 0.2 * smoothstep(0.15, 0.55, NN);
  refl += 0.25 * neb(eblobC(d, pdir(166.6, -23.5, 444.0), 0.7, 0.55, 0.0)) * NR;                              // Pléyades (velo estriado)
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
  float bul = 1.4 * exp(-0.5 * (l * l / 64.0 + bm * bm / 30.0)) + 0.38 * exp(-0.5 * (l * l / 290.0 + bm * bm / 120.0));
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

  // ── polvo (profundidad óptica en V) ──
  float f1 = snoise(wd * 4.0 + 3.0), f2 = snoise(wd2 * 10.0 + 7.0), f3 = snoise(wd2 * 24.0 + 1.0), f4 = snoise(wd2 * 60.0 + 5.0);
  float D = 0.5 + 0.5 * (0.50 * f1 + 0.28 * f2 + 0.14 * f3 + 0.08 * f4);
  float patches = smoothstep(0.36, 0.70, D);            // nubes oscuras con bordes definidos
  float fil = pow(1.0 - abs(f3), 4.0);                  // filamentos finos
  float fil2 = pow(1.0 - abs(f4), 5.0);
  float dtex = 0.04 + 1.35 * patches + 0.22 * fil * smoothstep(0.3, 0.6, D) + 0.15 * fil2 * patches;
  // la Gran Grieta corre un poco al norte del plano entre el Cisne y Sagitario
  float bd = 2.0 * gx(l - 45.0, 35.0) + 0.6 * gx(l, 12.0) - 0.4 * gx(l + 70.0, 30.0);
  float hd = (1.3 + 1.0 * c0 + 2.2 * gx(l - 50.0, 30.0)) * (0.6 + 0.8 * (0.5 + 0.5 * f1));   // espesor variable (la Gran Grieta es ancha)
  // perfil sin cúspide: una franja ancha de bordes irregulares, no una línea oscura fina a lo largo de todo el plano
  float lane = exp(-pow(abs(b - bd - 0.9 * f2) / hd, 1.6));
  float riftK = 0.28 + 2.1 * gx(l - 32.0, 46.0) + 1.0 * gx(l + 58.0, 36.0) + 0.5 * gx(l - 120.0, 40.0);
  float tau = lane * riftK * dtex * 1.7;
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
  // luz difusa galáctica: el polvo devuelve algo de la luz de las estrellas (tono pardo en las nubes)
  col += vec3(0.50, 0.36, 0.24) * (1.0 - exp(-tau)) * 0.05 * (disk + bul + 0.05);
  // fondo: luz integrada de estrellas débiles de todo el cielo
  // (un piso apenas visible, nunca negro puro: varía en grande con la latitud y con un ruido de muy baja frecuencia)
  // (≈ 0,4 % de luminancia de pantalla: lo justo para que el negro tenga profundidad y no quede aplastado a cero)
  col += vec3(0.82, 0.86, 1.0) * 0.034 * (1.0 + 0.9 * exp(-ab / 22.0)) * (0.7 + 0.3 * snoise(d * 1.6 + 2.0) + 0.1 * n1 + 0.05 * n2);

  // ── nebulosas ──
  // Primero con el ruido neutro (barato): casi todo el cielo no tiene nebulosas y se salta el fBm. Donde hay, dos
  // escalas de fBm con dominio deformado (≈ 4° y ≈ 1°, hasta ≈ 0,05°) les dan borde fractal, filamentos y columnas
  // oscuras, y la deformación fina tuerce el contorno de las chicas: nada de manchas gaussianas redondas.
  NN = 0.5; NNf = 0.5; NR = 1.0; NRf = 1.0; NCOL = 0.0;
  vec4 em = emission(d, lmc, f3);
  NR = 0.6;
  #ifdef SKY_DBG
  em.x = 1.0;
  #endif
  if (em.x + em.y + em.z + em.w > 0.002) {
    // dos deformaciones encadenadas (Quilez): la grande (≈ 4°) tuerce el gas en remolinos y lenguas, la media (≈ 1°)
    // estira los filamentos; el detalle más fino es de ≈ 0,1° (2–3 px): nada de grano a escala del píxel
    vec3 pn = d * 7.0;
    vec3 qn = vec3(fbm3(pn), fbm3(pn + vec3(5.2, 1.3, 2.8)), fbm3(pn + vec3(1.7, 9.2, 4.1)));
    vec3 pw = pn * 2.0 + 1.7 * qn;
    vec3 qf = vec3(fbm3(pw * 1.9 + vec3(3.3, 7.1, 1.9)), fbm3(pw * 1.9 + vec3(8.4, 2.6, 5.5)), fbm3(pw * 1.9 + vec3(0.4, 4.4, 9.1)));
    vec3 pfw = pw * 1.9 + 1.2 * qf;
    NN = fbm5(pw + 4.0);
    NR = ridge4(pw * 1.3 + 0.8 * qf + 2.0);
    NNf = fbm3(pfw + 6.0);
    NRf = 0.5 + 0.5 * fbm3(pfw * 1.4 + 1.0);
    NCOL = smoothstep(0.15, 0.45, fbm3(pw * 1.2 + 11.0)) * smoothstep(-0.1, 0.3, NN);
    em = emission(normalize(d + 0.008 * qf), lmc, f3);
  }
  float ha = em.x, oiii = em.y, refl = em.z, ant = em.w;
  // Hα difuso del disco (el «WIM» de los mapas de Hα de todo el cielo): una red tenue de filamentos, arcos y velos a lo
  // largo del plano, más rica hacia el centro y en los brazos cercanos (Cisne, Carina, Perseo–Casiopea). Las regiones
  // HII de arriba quedan como los nudos brillantes de esa misma red, no como manchas sueltas sobre el negro. Barato
  // (dos ruidos de crestas, sólo cerca del plano): el fBm de las nebulosas cubriendo toda la banda hacía demasiado
  // pesado el horneado para una GPU integrada.
  if (ab < 22.0) {
    float lwK = 0.3 + 0.7 * gx(l, 55.0) + 0.7 * gx(l - 80.0, 22.0) + 0.5 * gx(l + 72.0, 28.0) + 0.35 * gx(l - 130.0, 25.0) + 0.25 * gx(abs(l) - 165.0, 22.0);
    float s1 = snoise(w2 * 12.0 + 21.0), s2 = snoise(w2 * 29.0 + 43.0);
    float r1 = 1.0 - abs(s1), r2 = 1.0 - abs(s2);
    float fil1 = r1 * r1 * r1 * r1, fil2 = r2 * r2 * r2 * r2 * r2;
    float cov = smoothstep(0.38, 0.75, 0.5 + 0.35 * n1 + 0.25 * snoise(w * 6.0 + 9.0));   // zonas con gas y zonas vacías
    float web = lwK * (gx(bm - 0.8 * f2, 2.4) + 0.35 * gx(bm, 7.5));
    ha += web * cov * (0.05 + 0.32 * fil1 * (0.45 + 0.55 * r2) + 0.18 * fil2 * r1);
  }
  #ifdef SKY_DBG
  dens = 0.0; trans = 1.0;
  return vec3(0.5 + 0.5 * NN, 0.5 + 0.5 * NNf, NR * NRf);   // depuración: los campos de ruido de las nebulosas
  #endif
  // el polvo del plano pasa por delante de buena parte de las nebulosas: las mismas grietas y nubes oscuras que cortan
  // la Vía Láctea las recortan (así quedan ancladas a la banda y no flotan encima)
  vec3 Ts = exp(-tau * 0.6 * vec3(0.78, 1.0, 1.28));
  // Hα + [SII] rojo profundo en el gas difuso, rosado a magenta (Hβ, algo de reflexión azul) en los filamentos brillantes
  vec3 cHa = mix(vec3(1.0, 0.2, 0.3), vec3(1.0, 0.42, 0.66), smoothstep(0.3, 0.75, NR * NRf));
  col += (ha * 1.6 * cHa + oiii * vec3(0.16, 0.80, 0.88) + refl * vec3(0.38, 0.58, 1.0) + ant * vec3(1.0, 0.78, 0.42)) * 0.55 * Ts;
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
const UNTOE = /* glsl */`
vec3 untoe(vec3 y, float t){ y = max(y, 0.0); return t <= 0.0 ? y : (y + sqrt(y * y + 4.0 * (1.0 + t) * t * y)) / (2.0 * (1.0 + t)); }`;

const SKY_VERT = /* glsl */`
varying vec3 vDir;
void main(){
  vDir = position;
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  gl_Position = p.xyww;   // en el plano lejano: detrás de todo
}`;
const SKY_FRAG = /* glsl */`
uniform samplerCube uCube; uniform vec3 uColor; uniform float uMicro; uniform float uToe;
varying vec3 vDir;
${UNTOE}
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec3 hash32(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yxz + 33.33); return fract((p3.xxy + p3.yzz) * p3.zyx); }
// Polvo de estrellas no resueltas (m ≈ 10…13): puntos procedurales al tamaño del píxel de la pantalla, más densos donde
// la Vía Láctea es más brillante (y escasos detrás del polvo, que ya está en el cubo). Dan el grano estelar que el cubo,
// de ≈ 11 px/°, no puede tener. Grilla fija en cada cara del cubo (cada estrella en su dirección: no titilan al girar).
const float NCELL = 1400.0;   // celdas por unidad de cara: ≈ 0,04° cada una
vec3 microStars(vec3 d, float dens){
  vec3 a = abs(d); vec2 uv; float f, am;
  if (a.x >= a.y && a.x >= a.z) { uv = d.yz / a.x; f = d.x > 0.0 ? 0.0 : 1.0; am = a.x; }
  else if (a.y >= a.z) { uv = d.xz / a.y; f = d.y > 0.0 ? 2.0 : 3.0; am = a.y; }
  else { uv = d.xy / a.z; f = d.z > 0.0 ? 4.0 : 5.0; am = a.z; }
  // tamaño del píxel en celdas (por la derivada de la dirección, continua entre caras: sin costuras)
  float pxAng = length(fwidth(d)) * 0.7071;
  float pxC = pxAng * NCELL / (am * am);
  float fade = 1.0 - smoothstep(0.7, 1.4, pxC);   // con celdas menores que un píxel se apagan (si no, serían ruido)
  if (fade <= 0.0) return vec3(0.0);
  float sig = 0.62 * pxC, k = -0.5 / (sig * sig);
  vec2 g = (uv * 0.5 + 0.5) * NCELL * 2.0;
  vec2 c0 = floor(g);
  float p = 0.025 + 0.42 * dens;                  // probabilidad de estrella por celda
  vec3 acc = vec3(0.0);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 cid = c0 + vec2(float(i), float(j));
    vec3 h = hash32(cid + f * 4099.0);
    if (h.x > p) continue;
    vec2 pos = cid + 0.1 + 0.8 * h.yz;
    vec2 dv = g - pos;
    float e = h.x / p;                             // reuso: uniforme 0…1 entre las que existen
    float E = 0.0045 + 0.03 * e * e * e * e;       // muchas débiles, pocas que se notan (lineal: el posproceso hunde < 0,004)
    vec3 tint = mix(vec3(1.0, 0.80, 0.60), vec3(0.78, 0.88, 1.08), fract(h.y * 7.31 + h.z * 3.17));
    acc += tint * E * exp(k * dot(dv, dv));
  }
  return acc * fade;
}
void main(){
  vec3 d = normalize(vDir);
  vec3 sky = textureCube(uCube, d).rgb;
  vec3 c = sky;
  if (uMicro > 0.0) {
    // densidad local: brillo del cubo en un nivel de mip grueso (≈ 1°), así las estrellas siguen a las nubes estelares
    vec3 sm = textureCube(uCube, d, 4.0).rgb;
    float dens = clamp(dot(sm, vec3(0.3, 0.55, 0.15)) / 0.035, 0.0, 1.0);
    c += microStars(d, dens) * uMicro * (0.35 + 0.65 * dens);
  }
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
  private size = 0;
  private mat: THREE.ShaderMaterial;
  private densMap: { w: number; h: number; d: Uint8Array } | null = null;
  /** Pie de curva del posproceso que hay que compensar (0 sin posproceso). */
  set toe(t: number) { this.mat.uniforms.uToe.value = t; }
  constructor() {
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uCube: { value: null }, uColor: { value: this.color }, uMicro: { value: 1 }, uToe: { value: 0 } },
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
  private job: { rt: THREE.WebGLCubeRenderTarget; scene: THREE.Scene; box: THREE.Mesh; mat: THREE.ShaderMaterial; cam: THREE.CubeCamera; step: number } | null = null;
  /** Franjas por cara y franjas por cuadro. */
  private static readonly BAND_PX = 64;
  private static readonly PER_FRAME = 4;
  /** Hornea el cubo si hace falta: 2048 px por cara (≈ 23 px/°, el detalle de la pantalla) desde la calidad Alta, 1024 en
   *  Media y Baja (≈ 11 px/°, la mitad de memoria y de horneado para una GPU integrada); y otra
   *  vez si el observador se movió más de 2 años luz (paralaje de las nubes cercanas). Mientras tanto sigue a la vista
   *  el cubo anterior (o nada, la primera vez: son unos pocos cuadros). */
  prepare(renderer: THREE.WebGLRenderer, renderScale = 1, here: { x: number; y: number; z: number } = { x: 0, y: 0, z: 0 }) {
    const size = renderScale >= 0.95 ? 2048 : 1024;
    // el polvo de estrellas procedural cuesta 9 celdas por píxel del cielo: apagado en calidad baja
    this.mat.uniforms.uMicro.value = renderScale < 0.7 ? 0 : 1;
    const moved = Math.hypot(here.x - this.here.x, here.y - this.here.y, here.z - this.here.z);
    if (!this.job && (size !== this.size || !this.rt || moved >= 2)) {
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
      this.job = { rt, scene, box, mat, cam, step: 0 };
      // el mapa de densidad lo necesita el campo de estrellas enseguida: ése va de una vez (es chico)
      if (!this.densMap) {
        const prevRT = renderer.getRenderTarget();
        this.densMap = bakeDensity(renderer, mat);
        renderer.setRenderTarget(prevRT);
        mat.uniforms.uEq.value = 0; mat.side = THREE.BackSide;
      }
      return;
    }
    if (this.job) this.bakeStep(renderer);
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
    this.rt?.dispose();
    this.rt = j.rt;
    this.mat.uniforms.uCube.value = j.rt.texture;
    this.mesh.visible = true;
    this.job = null;
  }

  /** Densidad relativa de estrellas débiles (0…2,5, ya con la extinción) en una dirección galáctica unitaria. */
  density(x: number, y: number, z: number): number {
    const m = this.densMap; if (!m) return 1;
    const l = Math.atan2(y, x), b = Math.asin(Math.max(-1, Math.min(1, z)));
    const i = Math.min(m.w - 1, Math.max(0, Math.floor((l / Math.PI * 0.5 + 0.5) * m.w)));
    const j = Math.min(m.h - 1, Math.max(0, Math.floor((b / Math.PI + 0.5) * m.h)));
    return m.d[(j * m.w + i) * 4] / 255 * 2.5;
  }
}

function bakeDensity(renderer: THREE.WebGLRenderer, mat: THREE.ShaderMaterial) {
  const w = 512, h = 256;
  const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.UnsignedByteType, depthBuffer: false });
  mat.uniforms.uEq.value = 1; mat.side = THREE.DoubleSide;
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  quad.frustumCulled = false;
  const scene = new THREE.Scene(); scene.add(quad);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  renderer.setRenderTarget(rt);
  renderer.render(scene, cam);
  const d = new Uint8Array(w * h * 4);
  renderer.readRenderTargetPixels(rt, 0, 0, w, h, d);
  rt.dispose(); quad.geometry.dispose();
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
uniform float uScale; uniform float uBright;
attribute float mag;
varying vec3 vC; varying float vE; varying float vSize; varying float vSig; varying float vRho; varying float vSpk;
void main(){
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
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
  vE = 0.45 * pow(10.0, lg) * ub * s * s;
  vC = color;
  // núcleo de la PSF: se ensancha apenas con el brillo (la saturación de la placa: las brillantes se ven como discos
  // chicos y suaves de 3–5 px, las débiles como un punto de 1 px)
  vSig = 0.58 * s * (1.0 + 0.11 * log2(max(1.0, vE / (2.0 * s * s))));
  vRho = 1.9 * s;             // escala del ala exponencial
  // puntas de difracción (la misma estrella de 6 puntas que el posproceso le pone al sol), sólo en las más brillantes
  // (unas pocas por cuadro: un destello leve, no una lluvia de cruces)
  vSpk = smoothstep(150.0, 600.0, vE);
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
uniform float uToe;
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
  float I = vE * 0.80 * pix(p.x, vSig) * pix(p.y, vSig);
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

/** Color de una estrella por su temperatura: cuerpo negro con algo más de saturación y luminancia 1. */
function starColor(teff: number): [number, number, number] {
  const [r, g, b] = blackbodyRGB(teff);
  const lm = 0.3 * r + 0.59 * g + 0.11 * b;
  const k = 3.0;   // las fotos de exposición larga (y el ojo con las brillantes) muestran azules y naranjas claros
  const c = [lm + (r - lm) * k, lm + (g - lm) * k, lm + (b - lm) * k].map(v => Math.max(0.02, v));
  const l2 = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
  return [c[0] / l2, c[1] / l2, c[2] / l2];
}

/** Temperatura de una estrella de campo al azar: la mezcla del cielo a simple vista (muchas gigantes K y estrellas A/B). */
function fieldTeff(rng: Rng, m: number): number {
  const u = rng.next();
  const hot = m < 4 ? 0.42 : 0.28;   // entre las brillantes abundan las B y A lejanas y luminosas
  if (u < hot * 0.4) return 11000 + rng.next() * 14000;     // B
  if (u < hot) return 7600 + rng.next() * 3000;              // A
  if (u < hot + 0.17) return 6000 + rng.next() * 1500;       // F
  if (u < hot + 0.32) return 5200 + rng.next() * 800;        // G
  if (u < hot + 0.66) return 3900 + rng.next() * 1300;       // K (sobre todo gigantes)
  return 3000 + rng.next() * 900;                            // M
}

// ── Estrellas brillantes reales (Yale BSC / Hipparcos, V ≲ 3) ──────────────────────────────────────────────────────
// El catálogo del juego es de estrellas cercanas y con planetas: le faltan casi todas las brillantes lejanas y luminosas
// (Rigel, Betelgeuse, Deneb, Canopus, Antares, la Cruz del Sur, el cinturón de Orión…), que son las que dibujan las
// constelaciones y los puntos de atención del cielo. Van acá: AR (h), Dec (°) J2000, V, distancia (años luz) y
// temperatura efectiva (K). Las que ya están en el catálogo (misma dirección y distancia) se saltean.
const BRIGHT: number[] = [
  6.399, -52.696, -0.74, 310, 7350,   5.242, -8.202, 0.13, 860, 12100,    1.629, -57.237, 0.46, 139, 15000,
  5.919, 7.407, 0.50, 548, 3600,      14.064, -60.373, 0.61, 390, 25000,  12.443, -63.099, 0.76, 320, 28000,
  4.599, 16.509, 0.86, 65, 3900,      16.490, -26.432, 0.96, 550, 3500,   13.420, -11.161, 0.97, 250, 22000,
  20.690, 45.280, 1.25, 2600, 8500,   12.795, -59.689, 1.25, 280, 27000,  10.140, 11.967, 1.35, 79, 12500,
  6.977, -28.972, 1.50, 430, 22000,   7.577, 31.888, 1.58, 51, 9000,      17.560, -37.104, 1.62, 570, 25000,
  12.519, -57.113, 1.63, 88, 3600,    5.419, 6.350, 1.64, 250, 22000,     5.438, 28.608, 1.65, 134, 13600,
  9.220, -69.717, 1.67, 113, 9000,    5.604, -1.202, 1.69, 2000, 27000,   22.137, -46.961, 1.73, 101, 13500,
  5.679, -1.943, 1.77, 1260, 29000,   12.900, 55.960, 1.77, 83, 9400,     11.062, 61.751, 1.79, 123, 4700,
  3.405, 49.861, 1.79, 510, 6350,     7.140, -26.393, 1.84, 1600, 6000,   8.159, -47.337, 1.83, 1100, 35000,
  18.403, -34.385, 1.85, 143, 9960,   8.375, -59.510, 1.86, 630, 4000,    13.792, 49.313, 1.86, 104, 15500,
  17.622, -42.998, 1.87, 300, 7200,   5.992, 44.948, 1.90, 81, 9200,      16.811, -69.028, 1.91, 391, 4200,
  6.629, 16.399, 1.92, 109, 9260,     20.427, -56.735, 1.94, 179, 17700,  8.745, -54.709, 1.96, 80, 9400,
  6.378, -17.956, 1.98, 490, 25000,   9.460, -8.659, 1.98, 177, 4100,     2.530, 89.264, 1.98, 433, 6000,
  2.120, 23.462, 2.00, 66, 4500,      10.333, 19.842, 2.01, 130, 4470,    0.727, -17.987, 2.04, 96, 4800,
  18.921, -26.297, 2.05, 228, 18900,  14.111, -36.370, 2.06, 59, 4980,    1.162, 35.621, 2.05, 197, 3800,
  0.140, 29.091, 2.06, 97, 13800,     17.582, 12.560, 2.08, 49, 8000,     14.845, 74.156, 2.08, 131, 4100,
  5.796, -9.670, 2.09, 650, 26000,    3.136, 40.956, 2.12, 90, 13000,     22.711, -46.885, 2.15, 177, 3500,
  12.692, -48.960, 2.20, 130, 9000,   8.060, -40.003, 2.21, 1080, 40000,  9.285, -59.275, 2.21, 690, 7500,
  15.578, 26.715, 2.22, 75, 9700,     9.133, -43.433, 2.21, 545, 4000,    13.399, 54.925, 2.23, 83, 9000,
  20.370, 40.257, 2.23, 1800, 5800,   0.675, 56.537, 2.24, 228, 4500,     17.943, 51.489, 2.24, 154, 3900,
  5.533, -0.299, 2.25, 1200, 30000,   16.006, -22.622, 2.29, 440, 28000,  16.836, -34.293, 2.29, 64, 4560,
  14.699, -47.388, 2.30, 460, 21000,  13.665, -53.466, 2.30, 430, 24000,  11.031, 56.382, 2.37, 79, 9400,
  14.750, 27.074, 2.37, 202, 4500,    21.736, 9.875, 2.38, 690, 4400,     17.708, -39.030, 2.39, 480, 22000,
  0.438, -42.306, 2.40, 85, 4400,     11.897, 53.695, 2.44, 83, 9300,     17.173, -15.725, 2.43, 88, 8900,
  23.063, 28.083, 2.42, 196, 3700,    7.401, -29.303, 2.45, 2000, 15000,  9.368, -55.011, 2.47, 570, 23000,
  20.770, 33.970, 2.48, 72, 4700,     23.079, 15.205, 2.48, 133, 10000,   3.038, 4.090, 2.53, 220, 3800,
  16.619, -10.567, 2.56, 370, 34000,  13.926, -47.288, 2.55, 380, 23000,  11.235, 20.524, 2.56, 58, 8300,
  16.091, -19.806, 2.62, 400, 28000,  5.546, -17.822, 2.58, 2200, 6900,   12.140, -50.722, 2.52, 400, 22000,
  12.263, -17.542, 2.59, 154, 12000,  15.738, 6.426, 2.63, 74, 4500,      1.911, 20.808, 2.64, 60, 8900,
  5.661, -34.074, 2.65, 260, 12000,   18.350, -29.828, 2.70, 350, 4300,   18.466, -25.422, 2.81, 78, 4800,
  19.044, -29.880, 2.60, 88, 9000,    19.512, 27.960, 3.05, 430, 4400,    19.771, 10.613, 2.72, 395, 4100,
  13.036, 10.959, 2.79, 110, 5100,    19.750, 45.131, 2.87, 165, 10000,   7.286, -37.097, 2.70, 1100, 4000,
  16.353, -25.593, 2.89, 700, 25000,  16.598, -28.216, 2.82, 470, 32000,  3.964, 40.010, 2.89, 640, 27000,
  3.902, 31.884, 2.85, 750, 20000,    3.080, 53.506, 2.93, 250, 5000,     3.715, 47.788, 3.01, 520, 15000,
  3.791, 24.105, 2.87, 440, 13000,    0.945, 60.717, 2.47, 550, 25000,    1.430, 60.235, 2.68, 99, 8400,
  1.907, 63.670, 3.37, 410, 15000,    2.065, 42.330, 2.26, 350, 4250,     5.471, -20.759, 2.84, 160, 5100,
  5.585, 9.934, 3.39, 1100, 35000,    5.590, -5.910, 2.77, 1300, 32000,   5.995, 37.213, 2.62, 166, 10400,
  6.733, 25.131, 3.06, 840, 4600,     6.383, 22.514, 2.87, 230, 3600,     10.716, -64.394, 2.76, 460, 31000,
  9.785, -65.072, 2.97, 1400, 7500,   12.620, -69.136, 2.69, 315, 22000,  17.531, -49.876, 2.84, 270, 18000,
  17.422, -55.530, 2.84, 640, 4300,   17.793, -40.127, 2.99, 1900, 7000,  17.725, 4.567, 2.76, 82, 4500,
  16.504, 21.490, 2.78, 139, 5000,    16.239, -3.694, 2.75, 171, 3700,    18.097, -30.424, 2.98, 97, 4800,
  12.573, -23.397, 2.65, 146, 5100,   22.308, -60.260, 2.86, 199, 4300,   17.244, 14.390, 3.06, 360, 3200,
  21.526, -5.571, 2.87, 540, 5700,    22.096, -0.320, 2.95, 520, 5100,    21.784, -16.127, 2.85, 39, 7300,
  0.220, 15.184, 2.83, 390, 21000,    8.125, -24.304, 2.81, 63, 6900,     15.346, 71.834, 3.05, 487, 8300,
  15.283, -9.383, 2.61, 185, 12300,   14.848, -16.042, 2.75, 77, 8000,    14.592, -42.158, 2.31, 306, 25000,
  12.252, -58.749, 2.79, 345, 22000,  12.498, -16.515, 2.94, 87, 10400,   6.338, -30.063, 3.02, 362, 18000,
  7.050, -23.833, 3.02, 2800, 15000,
];

// Cúmulos abiertos reales (los que se ven con prismáticos): l, b (°), distancia (años luz), radio (°), cantidad de
// miembros hasta m ≈ 10,5, magnitud de los más brillantes y edad (0 joven, azul con alguna supergigante roja; 1 viejo,
// amarillento). Dan los grumos del cielo que tiene una foto real y que un campo al azar no tiene.
const CLUSTERS: number[] = [
  134.6, -3.7, 7500, 0.22, 140, 6.5, 0,    // h Persei
  135.1, -3.6, 7500, 0.22, 120, 6.6, 0,    // χ Persei
  355.9, -4.5, 980, 0.55, 80, 5.6, 0.6,    // M7
  356.6, -0.7, 1600, 0.25, 70, 6.2, 0.3,   // M6
  289.6, 1.4, 1600, 0.75, 150, 7.0, 0.5,   // NGC 3532
  289.6, -4.9, 480, 0.8, 35, 4.8, 0.1,     // IC 2602
  273.9, -15.9, 1300, 0.45, 90, 5.8, 0.3,  // NGC 2516
  303.2, 2.5, 6400, 0.08, 50, 5.8, 0,      // Joyero (NGC 4755)
  343.5, 1.2, 5200, 0.12, 60, 5.7, 0,      // NGC 6231
  27.3, -2.8, 6200, 0.12, 180, 8.0, 0.4,   // M11
  186.6, 2.2, 2800, 0.25, 120, 7.5, 0.3,   // M35
  231.0, -5.8, 2300, 0.3, 80, 6.9, 0.3,    // M41
  230.9, 3.1, 1600, 0.25, 50, 5.7, 0.2,    // M47
  205.9, 32.5, 577, 0.8, 80, 6.3, 0.8,     // Pesebre (M44)
  92.5, -2.3, 1000, 0.5, 30, 6.8, 0.3,     // M39
  147.0, -6.4, 570, 1.5, 60, 4.0, 0.1,     // α Persei
  294.1, 0.0, 5800, 0.1, 60, 7.5, 0,       // NGC 3766
  270.4, -6.9, 500, 0.7, 30, 3.6, 0.1,     // IC 2391
  215.7, 31.9, 2700, 0.25, 100, 9.0, 1,    // M67
  166.6, -23.5, 444, 0.9, 60, 4.3, 0.1,    // Pléyades (las débiles; las brillantes, del catálogo o de la lista)
  180.1, -22.3, 153, 3.5, 60, 4.5, 0.7,    // Híades
];

/** Corrección bolométrica (Torres 2010, ajuste en log Teff): las estrellas calientes y las rojas frías irradian buena
 *  parte de su luz fuera del visible. Sin ella, las B de las Pléyades o las gigantes F salían 2 magnitudes más brillantes
 *  y alteraban el orden de brillo del cielo. */
function bolCorr(teff: number): number {
  const L = Math.log10(Math.max(2800, Math.min(40000, teff)));
  const c = L < 3.7 ? [-0.190537291496456e5, 0.155144866764412e5, -0.421278819301717e4, 0.381476328422343e3]
    : L < 3.9 ? [-0.370510203809015e5, 0.385672629965804e5, -0.150651486316025e5, 0.261724637119416e4, -0.170623810323864e3]
      : [-0.118115450538963e6, 0.137145973583929e6, -0.636233812100225e5, 0.147412923562646e5, -0.170587278406872e4, 0.788731721804990e2];
  let bc = 0, p = 1;
  for (const a of c) { bc += a * p; p *= L; }
  return Math.max(-3.2, Math.min(0.05, bc));
}
/** Magnitud absoluta visual desde la luminosidad y la temperatura. */
const vAbs = (lum: number, teff: number) => absMag(lum) - bolCorr(teff);

/** Dirección galáctica (unitaria, marco de la escena) de una dirección ecuatorial J2000. */
function eqToGal(raH: number, decDeg: number): [number, number, number] {
  const a = raH * Math.PI / 12, d = decDeg * Math.PI / 180;
  const x = Math.cos(d) * Math.cos(a), y = Math.cos(d) * Math.sin(a), z = Math.sin(d);
  return [
    -0.0548755604 * x - 0.8734370902 * y - 0.4838350155 * z,
    0.4941094279 * x - 0.4448296300 * y + 0.7469822445 * z,
    -0.8676661490 * x - 0.1980763734 * y + 0.4559837762 * z,
  ];
}

const R_SKY = 5e8;
/** Límite de magnitud del campo: hasta acá la cantidad de estrellas es la del cielo real (≈ 50 000). */
const M_LIM = 8.3;

/**
 * Campo de estrellas visto desde `here` (años luz, marco galáctico): las del catálogo con su magnitud aparente real y
 * estrellas de campo sintéticas (las lejanas que el catálogo no tiene) con la cuenta del cielo real, N(<m) ∝ 10^0,46m,
 * repartidas según la Vía Láctea (cada vez más concentradas en el plano y escondidas por el polvo cuanto más débiles).
 * Uniformes: uScale (px del búfer por px CSS) y uBright (adaptación del ojo).
 */
export function buildStarField(stars: CatalogStar[], here: { x: number; y: number; z: number }, sky: SkyBackground, pixelRatio: number): THREE.Points {
  const pos: number[] = [], col: number[] = [], mag: number[] = [];
  const push = (x: number, y: number, z: number, m: number, teff: number) => {
    pos.push(x * R_SKY, y * R_SKY, z * R_SKY);
    const c = starColor(teff); col.push(c[0], c[1], c[2]); mag.push(m);
  };
  const cat: { x: number; y: number; z: number; d: number; m: number; t: number }[] = [];
  for (const s of stars) {
    const dx = s.p[0] - here.x, dy = s.p[1] - here.y, dz = s.p[2] - here.z;
    const d = Math.hypot(dx, dy, dz);
    if (d < 0.05) continue; // la estrella local se dibuja aparte
    const sp = stellarFromSpectral(s.spec);
    const m = vAbs(sp.lum, sp.teff) + 5 * Math.log10((d * 0.3066) / 10);
    if (m > M_LIM + 1) continue;
    cat.push({ x: dx / d, y: dy / d, z: dz / d, d, m, t: sp.teff });
  }
  // las componentes de una binaria vienen por separado y con la posición redondeada: a decenas de años luz quedan
  // separadas varias décimas de grado y se ven como una estrella doble que no existe. Las que están a menos de 0,5° y a
  // la misma distancia se suman en una (con el flujo de las dos y el color de la más brillante).
  cat.sort((a, b) => a.m - b.m);
  for (let i = 0; i < cat.length; i++) {
    const a = cat[i]; if (a.m > 90) continue;
    for (let j = i + 1; j < cat.length; j++) {
      const b = cat[j]; if (b.m > 90) continue;
      if (a.x * b.x + a.y * b.y + a.z * b.z > 0.99996 && Math.abs(a.d - b.d) < 0.15 * a.d) {
        a.m = -2.5 * Math.log10(Math.pow(10, -0.4 * a.m) + Math.pow(10, -0.4 * b.m)); b.m = 99;
      }
    }
    if (a.m <= M_LIM) push(a.x, a.y, a.z, a.m, a.t);
  }
  // las brillantes reales que no están en el catálogo, vistas desde acá (paralaje y magnitud a la distancia nueva)
  // (sólo cuentan como repetidas las del catálogo con un brillo parecido: en el catálogo a veces está sólo la compañera
  // débil, como Aldebarán B o Cástor C, y la brillante no debe perderse)
  const catDirs = stars.filter(s => s.d > 1).map(s => ({
    x: s.p[0] / s.d, y: s.p[1] / s.d, z: s.p[2] / s.d, d: s.d,
    m: (sp => vAbs(sp.lum, sp.teff))(stellarFromSpectral(s.spec)) + 5 * Math.log10((s.d * 0.3066) / 10),
  }));
  for (let i = 0; i < BRIGHT.length; i += 5) {
    const [gx, gy, gz] = eqToGal(BRIGHT[i], BRIGHT[i + 1]);
    const V = BRIGHT[i + 2], dl = BRIGHT[i + 3], teff = BRIGHT[i + 4];
    if (catDirs.some(c => c.x * gx + c.y * gy + c.z * gz > 0.99992 && Math.abs(c.d - dl) < 0.35 * dl && c.m < V + 1.5)) continue;
    const dx = gx * dl - here.x, dy = gy * dl - here.y, dz = gz * dl - here.z, d = Math.hypot(dx, dy, dz);
    push(dx / d, dy / d, dz / d, V + 5 * Math.log10(d / dl), teff);
  }
  const rng = new Rng(hashSeed('campo-estelar'));
  // cúmulos abiertos: perfil de King aproximado y función de luminosidad empinada (muchas débiles, pocas brillantes)
  for (let i = 0; i < CLUSTERS.length; i += 7) {
    const [l, b, dl, rad, n, mB, age] = CLUSTERS.slice(i, i + 7);
    const L = l * Math.PI / 180, B = b * Math.PI / 180;
    const c = new THREE.Vector3(Math.cos(B) * Math.cos(L), Math.cos(B) * Math.sin(L), Math.sin(B));
    const cp = c.multiplyScalar(dl).sub(new THREE.Vector3(here.x, here.y, here.z));
    const dm = 5 * Math.log10(cp.length() / dl), sc = dl / cp.length();
    const dir = cp.normalize();
    const f1 = new THREE.Vector3(-dir.y, dir.x, 0).normalize(), f2 = new THREE.Vector3().crossVectors(dir, f1);
    for (let k = 0; k < n; k++) {
      const u = rng.next(), ph = rng.next() * Math.PI * 2;
      const rr = rad * sc * Math.PI / 180 * 0.45 * Math.sqrt(u / (1.04 - u));   // núcleo denso, halo extendido
      const m = mB + dm + 4.8 * Math.pow(rng.next(), 0.55);
      if (m > 10.5) continue;
      const v = dir.clone().addScaledVector(f1, rr * Math.cos(ph)).addScaledVector(f2, rr * Math.sin(ph)).normalize();
      const w = rng.next();
      // jóvenes: B y A, alguna gigante roja entre las brillantes; viejos: F, G y gigantes K
      const teff = age < 0.5
        ? (w < 0.06 && m < mB + dm + 1.5 ? 3600 + 600 * rng.next() : w < 0.7 ? 10000 + 16000 * rng.next() * (1 - age) : 7000 + 3000 * rng.next())
        : (w < 0.25 ? 4200 + 700 * rng.next() : w < 0.7 ? 5600 + 900 * rng.next() : 6500 + 2500 * rng.next() * (1 - age));
      push(v.x, v.y, v.z, m, teff);
    }
  }
  // estrellas de campo: N(<m) = 5000·10^(0,46(m − 6)) en todo el cielo, desde m = 2,9 (las más brillantes son las
  // reales de la lista de arriba)
  const mMin = 2.9, a = 0.46 * Math.LN10;
  const nTot = Math.round(5000 * (Math.pow(10, 0.46 * (M_LIM - 6)) - Math.pow(10, 0.46 * (mMin - 6))));
  const e0 = Math.exp(a * mMin), e1 = Math.exp(a * M_LIM);
  for (let i = 0; i < nTot; i++) {
    const m = Math.log(e0 + rng.next() * (e1 - e0)) / a;
    // fracción que sigue a la galaxia: casi nada entre las brillantes (vecinas, isótropas), la mayoría entre las débiles
    const fGal = Math.min(0.85, Math.max(0.15, (m - 3) / 5.5));
    let x = 0, y = 0, z = 0;
    for (let tries = 0; tries < 40; tries++) {
      z = rng.next() * 2 - 1; const ph = rng.next() * Math.PI * 2, rr = Math.sqrt(1 - z * z);
      x = rr * Math.cos(ph); y = rr * Math.sin(ph);
      const p = (1 - fGal) * 0.35 + fGal * sky.density(x, y, z) / 2.5;
      if (rng.next() < p) break;
    }
    push(x, y, z, m, fieldTeff(rng, m));
  }
  // estrellas débiles (8,3 < m < 10,5) que dan el grano estelar a la Vía Láctea: sólo en la galaxia (ya no hay vecinas
  // isótropas), muy tenues; con menos de las reales (≈ 1 millón) pero suficientes para que la banda se vea "de estrellas"
  const nFaint = 110000, f0 = Math.exp(a * M_LIM), f1 = Math.exp(a * 10.5);
  for (let i = 0; i < nFaint; i++) {
    const m = Math.log(f0 + rng.next() * (f1 - f0)) / a;
    let x = 0, y = 0, z = 0;
    for (let tries = 0; tries < 60; tries++) {
      z = rng.next() * 2 - 1; const ph = rng.next() * Math.PI * 2, rr = Math.sqrt(1 - z * z);
      x = rr * Math.cos(ph); y = rr * Math.sin(ph);
      if (rng.next() < 0.04 + 0.96 * Math.min(1, sky.density(x, y, z) / 1.6)) break;
    }
    push(x, y, z, m, fieldTeff(rng, m));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('mag', new THREE.Float32BufferAttribute(mag, 1));
  const mat = new THREE.ShaderMaterial({
    // con prueba de profundidad: los planetas y la nave tapan las estrellas (que están "en el infinito", sin escribir profundidad)
    vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uScale: { value: pixelRatio }, uBright: { value: 1 }, uToe: { value: 0 } },
    vertexShader: STAR_VERT, fragmentShader: STAR_FRAG,
  });
  const pts = new THREE.Points(g, mat);
  pts.frustumCulled = false;
  pts.renderOrder = -10;
  return pts;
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
uniform vec3 uColor; uniform float uDisk, uCorona, uGlare, uGlareR, uSeed, uRays;
varying vec2 vP;
float h1(float n){ return fract(sin(n) * 43758.5453); }
float vn1(float x){ float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(h1(i + uSeed), h1(i + 1.0 + uSeed), f); }
void main(){
  #include <logdepthbuf_fragment>
  float r = length(vP);
  if (r >= 1.0) discard;
  float ang = atan(vP.y, vP.x);
  vec3 col = vec3(0.0);
  // corona K: cae con ≈ r^-3 desde el limbo, con serpentinas (streamers) radiales; sólo fuera del disco
  float rd = r / max(uDisk, 1e-5);
  if (uCorona > 0.0 && rd > 0.985) {
    float a = ang / 6.2832 + 0.5;
    // cascos anchos y plumas finas, apenas curvados lejos del limbo (el campo magnético se abre con la distancia)
    float tw = 0.015 * (rd - 1.0);
    float big = vn1((a + tw) * 7.0);
    float fine = vn1((a - tw) * 43.0 + 7.0) * vn1((a + tw) * 17.0 + 3.0);
    float st = 0.3 + 0.9 * big * big + 0.55 * fine;
    st = mix(st, pow(st, 2.5) * 1.6, smoothstep(1.1, 3.5, rd));   // las serpentinas se separan lejos del limbo
    float k = pow(rd, -3.0) * st + 0.06 * pow(rd, -2.0) * (0.6 + 0.4 * big);
    // corona interior y luz dispersa junto al limbo: un anillo brillante y angosto que abraza el disco (lo que en las
    // fotos separa el disco del negro y lo hace «arder»), más cálido que la corona exterior
    // (empieza un pelo adentro del limbo: tapa el borde poligonal de la esfera y no deja una rendija oscura)
    float glow = 0.9 * exp(-max(0.0, rd - 1.0) * 9.0) * (0.75 + 0.25 * big) * smoothstep(0.985, 1.0, rd);
    col += uColor * mix(vec3(1.0), vec3(1.0, 0.95, 1.06), 0.5) * (k * smoothstep(1.0, 1.04, rd) + glow) * uCorona;
  }
  // destello (dispersión en el ojo y en la óptica): núcleo brillante, ala ancha y rayos finos fijos en la pantalla
  if (uGlare > 0.0) {
    float x = r / uGlareR;   // en unidades del radio del destello
    float core = 1.0 / (1.0 + pow(x * 22.0, 2.2));
    float wing = 0.22 / (1.0 + pow(x * 5.0, 1.8)) * (1.0 - smoothstep(0.6, 1.0, x)) + 0.05 * exp(-x * 4.0);
    float a = ang / 6.2832 + 0.5;
    // rayos finos (corona ciliar del ojo): pocos, cortos y tenues; las puntas de difracción las pone el posproceso
    float rays = pow(vn1(a * 180.0), 6.0) * 0.5 + pow(vn1(a * 71.0 + 13.0), 8.0) * 0.4;
    rays *= (0.12 / (1.0 + x * 14.0)) * (1.0 - smoothstep(0.08, 0.3, x));
    float g = core + (wing + rays) * uRays;
    // fuera del disco resuelto: el destello no tapa el disco (el disco ya es lo más brillante)
    g *= mix(1.0, 0.25, 1.0 - smoothstep(0.9, 1.1, rd));
    col += mix(uColor, vec3(1.0), 0.35 * core) * g * uGlare;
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
  private u = { uColor: { value: new THREE.Color(1, 1, 1) }, uDisk: { value: 0.1 }, uCorona: { value: 1 }, uGlare: { value: 1 }, uGlareR: { value: 1 }, uSeed: { value: 3.7 }, uRays: { value: 1 } };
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
    const coronaPx = diskPx * 7;
    const halfPx = Math.max(glarePx, coronaPx, 8);
    const halfW = halfPx / pxPerRad * dist;
    this.mesh.position.copy(pos);
    this.mesh.scale.setScalar(halfW * 2);
    this.u.uDisk.value = diskPx / halfPx;
    this.u.uGlareR.value = glarePx / halfPx;
    // la corona sólo se distingue con el disco resuelto (y apagada junto al deslumbramiento)
    this.u.uCorona.value = diskPx > 3 ? 0.55 * Math.min(1, (diskPx - 3) / 10) : 0;
    // aun a 30 UA la estrella es miles de veces más brillante que cualquier otra: nunca baja de un punto deslumbrante
    // sin «resplandor» queda sólo el núcleo (la estrella sigue siendo un punto deslumbrante), sin ala ni rayos
    // con el disco grande en pantalla, exposición para el disco: el destello baja (como en el posproceso, ver scene.ts)
    this.u.uGlare.value = Math.max(0.35, Math.min(2.0, 0.85 + 0.22 * lf)) * illum / (1 + (diskPx / 40) ** 2);
    this.u.uRays.value = glare ? 1 : 0;
    this.u.uColor.value.setRGB(...rgb);
    this.mesh.visible = illum > 0.01;
  }
}

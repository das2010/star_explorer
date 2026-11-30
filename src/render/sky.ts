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
// núcleo gaussiano de ≈ 0,6 px y halo de dispersión débil. El brillo sale de la magnitud (no el tamaño): las débiles son
// puntos finos y las brillantes saturan el núcleo a blanco con un halo del color de su temperatura. Sin centelleo (en el
// vacío no hay turbulencia) y sin parpadeo al girar: la integración por píxel no depende de dónde cae la estrella.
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
const SKY_GAIN = 0.11;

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
  float prof = 0.18 + 0.55 * c0 + 0.22 * gx(l, 100.0);
  prof += 0.50 * gx(l - 76.0, 14.0) + 0.24 * gx(l - 27.0, 6.0) + 0.22 * gx(l - 50.0, 12.0) + 0.10 * gx(l - 12.0, 5.0);   // Cisne, Escudo, Águila
  prof += 0.30 * gx(l + 73.0, 15.0) + 0.14 * gx(l + 30.0, 9.0) + 0.10 * gx(l + 50.0, 8.0) + 0.08 * gx(l + 100.0, 14.0);  // Carina–Centauro, Norma, Vela
  float h = 2.4 + 2.2 * c0 + 1.8 * gx(l - 75.0, 25.0) + 1.0 * gx(l + 75.0, 25.0);   // los brazos cercanos (Cisne, Carina) se ven más anchos
  float disk = prof * (0.78 * exp(-ab / h) + 0.22 * exp(-ab / (h * 2.6)));
  float bul = 1.4 * exp(-0.5 * (l * l / 64.0 + bm * bm / 30.0)) + 0.38 * exp(-0.5 * (l * l / 290.0 + bm * bm / 120.0));
  float n1 = snoise(w * 5.0), n2 = snoise(w * 14.0), n3 = snoise(w2 * 36.0), n4 = snoise(d * 95.0), n5 = snoise(d * 240.0);
  // nubes estelares: zonas claras con bordes definidos dentro de la banda
  float sc = 0.5 + 0.5 * (0.55 * n1 + 0.30 * n2 + 0.15 * n3);
  float clump = 0.22 + 1.15 * smoothstep(0.25, 0.85, sc);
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
  float m31 = 0.22 * eblob(d, 121.17, -21.57, 1.5, 0.38, 35.0) + 0.5 * eblob(d, 121.17, -21.57, 0.25, 0.1, 35.0);
  float m33 = 0.06 * eblob(d, 133.6, -31.3, 0.35, 0.25, 0.0);
  float ext = (lmc + smc) * (0.8 + 0.25 * n4 + 0.15 * n5) + m31 + m33;

  // ── polvo (profundidad óptica en V) ──
  float f1 = snoise(w * 4.0 + 3.0), f2 = snoise(w2 * 10.0 + 7.0), f3 = snoise(w2 * 24.0 + 1.0), f4 = snoise(w2 * 60.0 + 5.0);
  float D = 0.5 + 0.5 * (0.50 * f1 + 0.28 * f2 + 0.14 * f3 + 0.08 * f4);
  float patches = smoothstep(0.36, 0.70, D);            // nubes oscuras con bordes definidos
  float fil = pow(1.0 - abs(f3), 4.0);                  // filamentos finos
  float fil2 = pow(1.0 - abs(f4), 5.0);
  float dtex = 0.04 + 1.35 * patches + 0.22 * fil * smoothstep(0.3, 0.6, D) + 0.15 * fil2 * patches;
  // la Gran Grieta corre un poco al norte del plano entre el Cisne y Sagitario
  float bd = 2.0 * gx(l - 45.0, 35.0) + 0.6 * gx(l, 12.0) - 0.4 * gx(l + 70.0, 30.0);
  float hd = (1.15 + 1.0 * c0 + 1.4 * gx(l - 50.0, 30.0)) * (0.6 + 0.8 * (0.5 + 0.5 * f1));   // espesor variable (la Gran Grieta es ancha)
  float lane = exp(-abs(b - bd - 0.9 * f2) / hd);
  float riftK = 0.55 + 1.9 * gx(l - 32.0, 46.0) + 0.9 * gx(l + 58.0, 36.0) + 0.4 * gx(l - 120.0, 40.0);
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
  vec3 cDisk = mix(vec3(1.0, 0.90, 0.78), vec3(0.80, 0.90, 1.10), 0.5 + 0.5 * n1);
  vec3 cBul = vec3(1.0, 0.76, 0.50);
  float bulK = bul / (bul + disk + 1e-4);
  vec3 col = starl * mix(cDisk, cBul, bulK) * T;
  col += ext * vec3(0.86, 0.90, 1.05) * T;
  // luz difusa galáctica: el polvo devuelve algo de la luz de las estrellas (tono pardo en las nubes)
  col += vec3(0.50, 0.36, 0.24) * (1.0 - exp(-tau)) * 0.05 * (disk + bul + 0.05);
  // fondo: luz integrada de estrellas débiles de todo el cielo
  col += vec3(0.80, 0.85, 1.0) * 0.012 * (1.0 + 0.8 * exp(-ab / 22.0)) * (0.9 + 0.1 * n2);

  // ── nebulosas de emisión (Hα rojo rosado, con algo de OIII en los núcleos) y de reflexión (azul) ──
  float turb = max(0.0, 0.45 + 0.5 * snoise(w2 * 23.0 + 9.0) + 0.35 * fil);
  float turb2 = max(0.0, 0.3 + 0.7 * fil2 + 0.3 * f4);
  float ha = 0.0, refl = 0.0, oiii = 0.0;
  ha += 1.6 * eblob(d, 6.0, -1.2, 0.45, 0.32, 0.0) + 0.6 * eblob(d, 7.0, -0.3, 0.22, 0.22, 0.0);  // Laguna y Trífida
  ha += 0.7 * eblob(d, 15.1, -0.7, 0.25, 0.18, 0.0) + 0.6 * eblob(d, 17.0, 0.8, 0.3, 0.3, 0.0);   // Omega y Águila
  ha += 1.6 * eblob(d, 287.6, -0.6, 1.2, 0.8, 10.0) * (0.5 + turb) + 0.5 * eblob(d, 287.6, -0.6, 2.6, 1.6, 10.0) * turb;                               // η Carinae
  ha += 0.5 * eblob(d, 294.8, -1.7, 0.6, 0.4, 0.0) + 0.4 * eblob(d, 284.3, -0.3, 0.5, 0.4, 0.0);  // Pollo Corredor, NGC 3247
  ha += 1.5 * eblobC(d, pdir(209.0, -19.4, 1344.0), 0.5, 0.45, 0.0);                                             // M42
  ha += 0.45 * arc(d, pdir(208.0, -19.0, 1400.0), 7.2, 0.8, 65.0, 50.0) * (0.55 + 0.45 * turb);   // lazo de Barnard (arco oriental)
  ha += 0.09 * ringC(d, pdir(195.0, -12.0, 1300.0), 3.8, 1.4) * (0.4 + 0.6 * turb);                                    // λ Orionis
  ha += 0.6 * eblob(d, 206.3, -2.1, 0.6, 0.6, 0.0) * (0.5 + turb);                                // Roseta
  ha += 0.3 * eblobC(d, pdir(160.6, -12.1, 1000.0), 1.7, 0.5, -40.0) * (0.5 + 0.5 * turb);                            // California
  ha += 0.9 * eblob(d, 85.4, -0.9, 1.3, 1.1, 0.0) * (0.4 + turb);                                 // Norteamérica y Pelícano
  ha += 0.7 * eblob(d, 79.5, 1.0, 4.0, 2.4, 0.0) * turb;                                          // Cisne X / Sadr
  ha += 0.45 * eblob(d, 99.3, 3.7, 1.4, 1.4, 0.0) * (0.4 + turb);                                 // IC 1396
  ha += 0.35 * eblob(d, 134.7, 0.9, 0.7, 0.6, 0.0) + 0.3 * eblob(d, 137.6, 1.1, 0.7, 0.6, 0.0);   // Corazón y Alma
  ha += 0.20 * eblobC(d, pdir(258.0, -2.0, 1400.0), 14.0, 12.0, 0.0) * turb2;                                    // Gum
  ha += 0.25 * ringC(d, pdir(263.9, -3.3, 900.0), 3.8, 0.7) * turb2;                                            // resto de Vela
  ha += 0.15 * eblobC(d, pdir(6.0, 23.6, 450.0), 5.0, 5.0, 0.0) * turb;                                         // Sh2-27 (ζ Oph)
  ha += 0.20 * eblob(d, 340.0, 0.0, 30.0, 1.6, 0.0) * turb * turb;                                // regiones HII del brazo de Escudo-Centauro
  ha += 0.20 * eblob(d, 40.0, 0.0, 30.0, 1.4, 0.0) * turb * turb;                                 // y del de Sagitario
  ha += 1.2 * eblob(d, 279.5, -31.7, 0.35, 0.3, 0.0) + 0.25 * lmc * max(0.0, f3);                 // Tarántula y HII de la Nube Grande
  oiii += 0.35 * eblob(d, 287.6, -0.6, 0.5, 0.35, 0.0) + 0.5 * eblobC(d, pdir(209.0, -19.4, 1344.0), 0.25, 0.22, 0.0) + 0.25 * eblob(d, 6.0, -1.2, 0.2, 0.15, 0.0);
  oiii += 0.25 * ring(d, 74.0, -8.6, 1.4, 0.18) * turb2;                                          // Velo del Cisne
  ha += 0.20 * ring(d, 74.0, -8.6, 1.45, 0.2) * turb2;
  refl += 0.9 * eblobC(d, pdir(166.6, -23.5, 444.0), 0.55, 0.45, 0.0) * (0.5 + turb);                           // Pléyades
  refl += 1.1 * eblobC(d, pdir(353.7, 17.7, 450.0), 1.0, 0.8, 0.0) * (0.5 + turb);                              // ρ Ophiuchi (azul)
  float ant = 1.0 * eblobC(d, pdir(351.9, 15.0, 550.0), 1.4, 1.1, 0.0) * (0.5 + turb);
  ha += 0.5 * eblobC(d, pdir(352.5, 16.2, 450.0), 1.0, 0.6, 30.0) * turb;   // el rojo entre Antares y ρ Oph                          // nube de Antares (dorada)
  refl += 0.15 * eblobC(d, pdir(208.0, -16.0, 1350.0), 3.0, 2.0, 0.0) * turb;                                    // reflexión en Orión
  vec3 Ts = exp(-tau * 0.2 * vec3(0.78, 1.0, 1.28));   // las nebulosas están delante de buena parte del polvo
  col += (ha * 1.7 * vec3(1.0, 0.20, 0.30) + oiii * vec3(0.25, 0.85, 0.80) + refl * vec3(0.38, 0.58, 1.0) + ant * vec3(1.0, 0.78, 0.42)) * 0.26 * Ts;
  return col;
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

const SKY_VERT = /* glsl */`
varying vec3 vDir;
void main(){
  vDir = position;
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  gl_Position = p.xyww;   // en el plano lejano: detrás de todo
}`;
const SKY_FRAG = /* glsl */`
uniform samplerCube uCube; uniform vec3 uColor;
varying vec3 vDir;
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
void main(){
  vec3 c = textureCube(uCube, normalize(vDir)).rgb * uColor;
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
  constructor() {
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uCube: { value: null }, uColor: { value: this.color } },
      vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, depthTest: false, toneMapped: false,
    });
    this.mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), this.mat);
    this.mesh.renderOrder = -20;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;   // hasta que esté horneado
  }

  private here = new THREE.Vector3(1e9, 0, 0);
  /** Hornea el cubo si hace falta: 1024 px por cara (≈ 11 px/°), 2048 con la escala de render de calidad ultra; y otra
   *  vez si el observador se movió más de 2 años luz (paralaje de las nubes cercanas). */
  prepare(renderer: THREE.WebGLRenderer, renderScale = 1, here: { x: number; y: number; z: number } = { x: 0, y: 0, z: 0 }) {
    const size = renderScale > 1.1 ? 2048 : 1024;
    const moved = Math.hypot(here.x - this.here.x, here.y - this.here.y, here.z - this.here.z);
    if (size === this.size && this.rt && moved < 2) return;
    this.size = size;
    this.here.set(here.x, here.y, here.z);
    const rt = new THREE.WebGLCubeRenderTarget(size, { type: THREE.UnsignedByteType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
    rt.texture.colorSpace = THREE.SRGBColorSpace;
    const scene = new THREE.Scene();
    const bakeMat = new THREE.ShaderMaterial({ uniforms: { uGain: { value: SKY_GAIN }, uEq: { value: 0 }, uHere: { value: this.here.clone() } }, vertexShader: BAKE_VERT, fragmentShader: BAKE_FRAG, side: THREE.BackSide, depthTest: false, depthWrite: false });
    const box = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), bakeMat);
    scene.add(box);
    const cam = new THREE.CubeCamera(0.1, 10, rt);
    const prevTM = renderer.toneMapping, prevAC = renderer.autoClear, prevRT = renderer.getRenderTarget();
    renderer.toneMapping = THREE.NoToneMapping; renderer.autoClear = true;
    cam.update(renderer, scene);
    if (!this.densMap) this.densMap = bakeDensity(renderer, bakeMat);
    renderer.toneMapping = prevTM; renderer.autoClear = prevAC; renderer.setRenderTarget(prevRT);
    bakeMat.dispose(); box.geometry.dispose();
    this.rt?.dispose();
    this.rt = rt;
    this.mat.uniforms.uCube.value = rt.texture;
    this.mesh.visible = true;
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
const STAR_VERT = /* glsl */`
uniform float uScale; uniform float uBright;
attribute float mag;
varying vec3 vC; varying float vE; varying float vSize; varying float vSig; varying float vSigH;
void main(){
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float s = max(0.7, uScale);
  vSig = 0.58 * s;            // núcleo de la PSF (px del búfer)
  vSigH = 2.4 * s;            // halo de dispersión
  // energía de la estrella (en "píxeles de brillo 1"): pendiente comprimida respecto de la física (×10^-0,4·0,56 por
  // magnitud en vez de ×10^-0,4): la pantalla no tiene el rango del ojo, y así las débiles siguen viéndose
  vE = 0.15 * pow(10.0, -0.224 * (mag - 8.0)) * uBright * s * s;
  vC = color;
  // radio hasta donde la PSF aporta más de 1/512
  float pc = vE / (6.2832 * vSig * vSig), ph = vE * 0.035 / (6.2832 * vSigH * vSigH);
  float rc = vSig * sqrt(2.0 * log(max(1.0, pc * 512.0)));
  float rh = ph * 512.0 > 1.0 ? vSigH * sqrt(2.0 * log(ph * 512.0)) : 0.0;
  float rt = vE > 4.0 ? 3.0 * s * sqrt(vE) : 0.0;   // cola de las más brillantes
  float R = max(max(rc, rh), rt) + 1.0;
  gl_PointSize = clamp(2.0 * R, 3.0, 96.0);
  vSize = gl_PointSize;
  if (vE < 0.004) gl_PointSize = 0.0;
}`;
const STAR_FRAG = /* glsl */`
varying vec3 vC; varying float vE; varying float vSize; varying float vSig; varying float vSigH;
float erf1(float x){ float s = sign(x); x = abs(x); float t = 1.0 / (1.0 + 0.3275911 * x);
  float y = 1.0 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * exp(-x * x); return s * y; }
// gaussiana integrada sobre el píxel (sin aliasing al moverse la estrella menos de un píxel)
float pix(float x, float s){ float k = 0.70710678 / s; return 0.5 * (erf1((x + 0.5) * k) - erf1((x - 0.5) * k)); }
void main(){
  vec2 p = (gl_PointCoord - 0.5) * vSize;
  float r2 = dot(p, p);
  float I = vE * pix(p.x, vSig) * pix(p.y, vSig);
  I += vE * 0.035 * exp(-r2 / (2.0 * vSigH * vSigH)) / (6.2832 * vSigH * vSigH);
  if (vE > 4.0) { float a = 2.2 * vSig; I += vE * 0.0025 / (a * a) * pow(1.0 + r2 / (a * a), -1.6); }
  // saturación suave por canal: el núcleo de las brillantes se vuelve blanco y el halo conserva el color
  vec3 c = 1.0 - exp(-vC * I * 1.15);
  if (max(c.r, max(c.g, c.b)) < 0.0015) discard;
  gl_FragColor = vec4(c, 1.0);
}`;

/** Color de una estrella por su temperatura: cuerpo negro con algo más de saturación y luminancia 1. */
function starColor(teff: number): [number, number, number] {
  const [r, g, b] = blackbodyRGB(teff);
  const lm = 0.3 * r + 0.59 * g + 0.11 * b;
  const k = 1.35;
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
  for (const s of stars) {
    const dx = s.p[0] - here.x, dy = s.p[1] - here.y, dz = s.p[2] - here.z;
    const d = Math.hypot(dx, dy, dz);
    if (d < 0.05) continue; // la estrella local se dibuja aparte
    const sp = stellarFromSpectral(s.spec);
    const m = absMag(sp.lum) + 5 * Math.log10((d * 0.3066) / 10);
    if (m > M_LIM) continue;
    push(dx / d, dy / d, dz / d, m, sp.teff);
  }
  // estrellas de campo: N(<m) = 5000·10^(0,46(m − 6)) en todo el cielo, desde m = 1,5
  const rng = new Rng(hashSeed('campo-estelar'));
  const mMin = 1.5, a = 0.46 * Math.LN10;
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
    uniforms: { uScale: { value: pixelRatio }, uBright: { value: 1 } },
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
  if (uCorona > 0.0 && rd > 1.0) {
    float a = ang / 6.2832 + 0.5;
    float st = 0.45 + 0.55 * vn1(a * 9.0) * vn1(a * 23.0 + 4.0);
    st = mix(st, pow(st, 3.0) * 2.0, smoothstep(1.2, 4.0, rd));   // las serpentinas se separan lejos del limbo
    float k = pow(rd, -3.2) * st + 0.08 * pow(rd, -2.0);
    col += uColor * mix(vec3(1.0), vec3(1.0, 0.95, 1.06), 0.5) * k * uCorona * smoothstep(1.0, 1.04, rd);
  }
  // destello (dispersión en el ojo y en la óptica): núcleo brillante, ala ancha y rayos finos fijos en la pantalla
  if (uGlare > 0.0) {
    float x = r / uGlareR;   // en unidades del radio del destello
    float core = 1.0 / (1.0 + pow(x * 22.0, 2.2));
    float wing = 0.22 / (1.0 + pow(x * 5.0, 1.8)) * (1.0 - smoothstep(0.6, 1.0, x)) + 0.05 * exp(-x * 4.0);
    float a = ang / 6.2832 + 0.5;
    float rays = pow(vn1(a * 180.0), 6.0) * 0.8 + pow(vn1(a * 71.0 + 13.0), 8.0) * 0.6;
    rays *= (0.25 / (1.0 + x * 9.0)) * (1.0 - smoothstep(0.35, 1.0, x));
    // cuatro picos suaves (difracción de la óptica), muy tenues
    float spk = pow(abs(cos(2.0 * (ang - 0.35))), 400.0) * 0.12 / (1.0 + x * 12.0) * (1.0 - smoothstep(0.5, 1.0, x));
    float g = core + (wing + rays + spk) * uRays;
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
    this.u.uGlare.value = Math.max(0.35, Math.min(2.0, 0.85 + 0.22 * lf)) * illum;
    this.u.uRays.value = glare ? 1 : 0;
    this.u.uColor.value.setRGB(...rgb);
    this.mesh.visible = illum > 0.01;
  }
}

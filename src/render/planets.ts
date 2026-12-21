// Planetas y lunas procedurales en la GPU: la superficie se calcula por píxel con ruido 3D sobre la esfera, así que
// tiene detalle a cualquier distancia (también con el telescopio) y no cuesta CPU ni memoria de texturas.
// Marco del objeto: +Y = polo de rotación; +X = meridiano 0 (cara hacia el cuerpo padre en los acoplados por marea).
import * as THREE from 'three';
import { PERF } from './perf.ts';
import { BODY_MAPS } from './bodyMaps.ts';
import type { BodyDef } from '../universe/system.ts';
import { atmosphereOf } from '../universe/atmosphere.ts';
import { streamUltraMap } from './texStream.ts';
import { sleep } from './loadClock.ts';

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
  ocean: number;                       // fracción de la superficie cubierta por agua (0 = sin océanos)
  oceanCol: RGB;
  clouds: number;                      // cobertura de nubes (sólidos)
  cloudCol: RGB;
  glow: number;                        // emisión térmica propia (lava, gigantes muy calientes)
  grs?: boolean;                       // la Gran Mancha Roja (Júpiter)
  rings: { inner: number; outer: number; k: number; style: number; a: RGB; b: RGB } | null;   // en radios del planeta
  maps?: 'earth' | 'moon';             // superficie con mapas reales (Tierra: Blue Marble y Black Marble; Luna: LRO y LOLA)
}
type RGB = [number, number, number];

const hex = (h: number): RGB => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };
const lerpHex = (a: number, b: number, t: number): RGB => { const c = new THREE.Color().lerpColors(new THREE.Color(a), new THREE.Color(b), t); return [c.r, c.g, c.b]; };
/** Generador pseudoaleatorio chico (con la semilla del cuerpo): el mismo planeta se ve siempre igual. */
function prng(seed: number) { let x = (Math.imul(seed + 1, 2654435761) >>> 0) || 1; return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; }; }
/** Color con tono, saturación y luminosidad desplazados al azar (en sRGB, como se elige un color a ojo). */
function jit(h: number, r: () => number, dh = 0.03, ds = 0.12, dl = 0.1): RGB {
  const c = new THREE.Color(h), hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl, THREE.SRGBColorSpace);
  c.setHSL((hsl.h + (r() - 0.5) * 2 * dh + 1) % 1, Math.min(1, Math.max(0, hsl.s * (1 + (r() - 0.5) * 2 * ds))), Math.min(0.95, Math.max(0.02, hsl.l * (1 + (r() - 0.5) * 2 * dl))), THREE.SRGBColorSpace);
  return [c.r, c.g, c.b];
}
const RING_STYLE = { saturn: 0, uranus: 1, bright: 2, dark: 3 } as const;

/** Aspecto de cada mundo según el escenario (composición, albedo, atmósfera). */
function lookFor(b: BodyDef): Look {
  const seed = [...b.id].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) % 997, 7) / 97;
  const base: Look = { kind: 0, c: [hex(0x6b625a), hex(0x8a7f74), hex(0x4a443f), hex(0xb8ada0)], craters: 1, caps: 2, bands: 0, contrast: 0, storms: 0, lineae: 0, south: 0, bump: 1, atmo: null, atmoK: 0, seed,
    ocean: 0, oceanCol: [0, 0, 0], clouds: 0, cloudCol: [1, 1, 1], glow: 0, rings: null };
  const rg = b.surface.rings;
  if (rg) {
    const st = RING_STYLE[rg.style ?? 'bright'];
    const cols: [number, number][] = [[0x9c8668, 0xdcc8a4], [0x303036, 0x64646c], [0xb0a088, 0xe2d8c2], [0x4a443e, 0x7a7068]];
    base.rings = { inner: rg.inner / b.radius, outer: rg.outer / b.radius, k: Math.min(1, rg.opticalDepth), style: st, a: hex(cols[st][0]), b: hex(cols[st][1]) };
  }
  if (b.look) return designedLook(b.look, base);
  switch (b.id) {
    case 'ascua':   // basalto muy oscuro con mares de lava antigua y cráteres de rayos claros
      return { ...base, c: [hex(0x2a2725), hex(0x403a35), hex(0x1a1817), hex(0x7a7068)], craters: 1.1, bump: 1.2 };
    case 'ceniza':  // regolito gris ceniza con llanuras de basalto más oscuras, casquetes de CO₂ y bruma tenue en el limbo
      return { ...base, c: [hex(0x7a756e), hex(0x99938a), hex(0x3e3a35), hex(0xcbc6bd)], craters: 0.95, caps: 0.9, bump: 1.15, atmo: hex(0xcdb896), atmoK: 0.45 };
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
  if (b.surface.composition.includes('CH₄')) return designedLook({ type: 'icegiant', seed: Math.round(seed * 1000) }, base);
  if (gas) return { ...base, kind: 2, c: [hex(0xd0bfa0), hex(0xa88a64), hex(0xe8dcc4), hex(0x8a6a4a)], bands: 13, contrast: 0.5, storms: 2, bump: 0, atmo: hex(0xeedcc0), atmoK: 0.9 };
  if (icy) return { ...base, kind: 1, c: [hex(0xdfe6ea), hex(0xc7d0d6), hex(0x9a8a7a), hex(0xffffff)], craters: 0.6, lineae: 0.6 };
  return base;
}

/**
 * Aspecto por clase visual. Los planetas del Sol, según las imágenes conocidas de cada uno; los generados, por su clase
 * (de la temperatura de equilibrio, la masa y el tipo), con colores y rasgos variados por la semilla del cuerpo.
 */
function designedLook(lk: { type: string; teq?: number; seed: number }, base: Look): Look {
  const r = prng(lk.seed), seed = (lk.seed % 997) / 97;
  const L: Look = { ...base, seed };
  const teq = lk.teq ?? 250;
  const pick = <T>(a: T[]): T => a[Math.floor(r() * a.length) % a.length];
  switch (lk.type) {
    // ── Sistema solar ──
    case 'mercury':   // gris pardo, muy craterizado, rayos claros (MESSENGER)
      return { ...L, c: [hex(0x7f786e), hex(0x9a9286), hex(0x575149), hex(0xcbc2b4)], craters: 1.25, bump: 1.15 };
    case 'venus':     // capa de nubes de ácido sulfúrico: crema amarillenta casi sin rasgos, bandas tenues
      return { ...L, kind: 2, c: [hex(0xe9dcb5), hex(0xd8c391), hex(0xf4ecd2), hex(0xc7ad7a)], bands: 5, contrast: 0.16, storms: 0, bump: 0, atmo: hex(0xf6e7c0), atmoK: 0.9 };
    case 'earth':     // la real: superficie de NASA Blue Marble, luces nocturnas de Black Marble, nubes procedurales en remolinos
      return { ...L, c: [hex(0x3f5a2c), hex(0xb39566), hex(0x2c3b24), hex(0xeeeeee)], craters: 0, bump: 1.5, caps: 2, ocean: 0.71, oceanCol: hex(0x0b2547), clouds: 0.5, cloudCol: hex(0xf4f6f8), atmo: hex(0x6fa2ff), atmoK: 0.75, maps: 'earth' };
    case 'oceanic': { // oceánico templado: vegetación verde, ocre o rojiza; casquetes según la temperatura
        const veg = pick([0x3f5a2c, 0x4a5e2a, 0x5a4a2a, 0x2f4a3a, 0x5a3a3a]);
        return { ...L, c: [jit(veg, r, 0.04, 0.2, 0.2), jit(0xb39566, r), jit(0x2c3b24, r), hex(0xeeeeee)], craters: 0, bump: 0.8,
          caps: Math.min(1.5, Math.max(0.6, 0.92 + (teq - 255) / 120)), ocean: 0.35 + 0.55 * r(), oceanCol: jit(pick([0x0b2547, 0x0d3a4a, 0x10304e]), r),
          clouds: 0.3 + 0.45 * r(), cloudCol: hex(0xf2f4f6), atmo: jit(0x6fa2ff, r, 0.04, 0.1, 0.1), atmoK: 0.55 + 0.25 * r() };
    }
    case 'moon':      // la Luna: tierras altas claras de anortosita, mares de basalto oscuros, cráteres con rayos (Tycho, Copérnico)
      return { ...L, c: [hex(0x7f7b76), hex(0x95918a), hex(0x45433f), hex(0xbab5ac)], craters: 0.6, bump: 1.3, maps: 'moon' };
    case 'mars':      // óxido: llanuras ocres, regiones oscuras, casquetes chicos y polvo en el aire
      return { ...L, c: [hex(0xb0613a), hex(0xc9895a), hex(0x5c3424), hex(0xe0b48a)], craters: 0.55, caps: 0.92, bump: 1.05, atmo: hex(0xe0a07a), atmoK: 0.18 };
    case 'rusty':     // desierto frío y oxidado, con casquetes y aire tenue
      return { ...L, c: [jit(0xb0613a, r, 0.04), jit(0xc9895a, r), jit(0x5c3424, r), jit(0xe0b48a, r)], craters: 0.5 + 0.4 * r(), caps: 0.85 + 0.1 * r(), bump: 1.05, atmo: hex(0xe0a07a), atmoK: 0.1 + 0.15 * r() };
    case 'cloudy': {  // nubes espesas como Venus: crema, ocre, gris, anaranjadas o verdosas (azufre)
      const pal = pick([[0xe9dcb5, 0xd8c391], [0xd8c49a, 0xb89a62], [0xcac6be, 0xa8a29a], [0xe6c294, 0xc4905a], [0xd4d8b8, 0xaab088]]);
      return { ...L, kind: 2, c: [jit(pal[0], r, 0.03, 0.2), jit(pal[1], r, 0.03), jit(pal[0], r, 0.02, 0.1, 0.06), jit(pal[1], r)], bands: 3 + Math.floor(5 * r()), contrast: 0.15 + 0.3 * r(), storms: 0, bump: 0, atmo: jit(pal[0], r), atmoK: 0.9 };
    }
    case 'titan':     // bruma de tolinas: naranja parduzco casi sin rasgos, polo norte algo más oscuro y capa azulada en el limbo
      return { ...L, kind: 2, c: [hex(0xd2964a), hex(0xbf8236), hex(0xe2ab62), hex(0xa36a2a)], bands: 3, contrast: 0.12, storms: 0, bump: 0, atmo: hex(0xd8a868), atmoK: 0.95 };
    case 'jupiter':   // zonas crema, cinturones pardo anaranjados, festones azulados y la Gran Mancha Roja
      return { ...L, kind: 2, c: [hex(0xd6c4a2), hex(0x94603e), hex(0xece2cc), hex(0xb04a2a)], bands: 22, contrast: 0.85, storms: 4, grs: true, bump: 0, atmo: hex(0xf2e2c4), atmoK: 0.5 };
    case 'saturn':    // oro pálido con bandas finas de poco contraste; anillos A, B y C con la división de Cassini
      return { ...L, kind: 2, c: [hex(0xd8c08a), hex(0xb89458), hex(0xe8d6a8), hex(0xa07a48)], bands: 26, contrast: 0.36, storms: 1, bump: 0, atmo: hex(0xf2e4bc), atmoK: 0.55 };
    case 'uranus':    // cian pálido casi sin rasgos (metano), anillos angostos y oscuros
      return { ...L, kind: 2, c: [hex(0x8cc4cc), hex(0x7db8c2), hex(0xa8dce2), hex(0x74aab6)], bands: 6, contrast: 0.07, storms: 0, bump: 0, atmo: hex(0xbdeef2), atmoK: 0.85 };
    case 'neptune':   // azul intenso, bandas suaves, una mancha oscura y nubes altas blancas
      return { ...L, kind: 2, c: [hex(0x3b62c8), hex(0x2d4ead), hex(0xb2c9f2), hex(0x182a6a)], bands: 9, contrast: 0.38, storms: 3, bump: 0, atmo: hex(0x6d8fff), atmoK: 0.7 };
    // ── Generados ──
    case 'lava':      // roca fundida: corteza negra con grietas incandescentes que brillan también de noche
      return { ...L, c: [jit(0x2a2522, r), jit(0x3c322d, r), hex(0x141110), jit(0x6a5a50, r)], craters: 0.25, bump: 1.25, glow: Math.min(1.5, (teq - 900) / 600 + 0.5), atmo: r() < 0.4 ? hex(0xff9a5a) : null, atmoK: 0.25 };
    case 'scorched':  // roca quemada sin aire: gris oscuro, a veces con tinte de azufre o hierro
      return { ...L, c: [jit(pick([0x4f4842, 0x5a4a36, 0x4a3a34]), r), jit(0x6e645a, r), hex(0x2c2724), jit(0xa0968a, r)], craters: 0.9 + 0.4 * r(), bump: 1.2 };
    case 'desert': {  // desierto: arenas ocres, rojizas o grises; con aire tenue la mitad de las veces
      const sand = pick([0xc49a62, 0xb0704a, 0xa89882, 0xc8a878]);
      const dark = jit(sand, r, 0.02, 0.1, 0.1).map(v => v * 0.55) as RGB;   // la misma arena, más oscura (sin manchas pardas)
      return { ...L, c: [jit(sand, r), jit(sand, r, 0.02, 0.2, 0.2), dark, jit(0xe6cfa8, r)], craters: 0.3 + 0.5 * r(), bump: 1.1, atmo: r() < 0.5 ? jit(0xe8c49a, r) : null, atmoK: 0.25 };
    }
    case 'barren':    // roca sin aire, craterizada: gris, parda o rojiza
      return { ...L, c: [jit(pick([0x6b625a, 0x7a6a58, 0x6a5a52, 0x5e5e60]), r), jit(0x8a7f74, r), jit(0x4a443f, r), jit(0xb8ada0, r)], craters: 0.8 + 0.5 * r(), bump: 1 + 0.3 * r() };
    case 'frozen':    // roca helada: escarcha y hielo sucio, con fracturas
      return { ...L, kind: 1, c: [jit(0xdcdde0, r, 0.05, 0.3), jit(0xb8b4b0, r), jit(pick([0x8a7a6a, 0x7a6a7a, 0x6a7a8a]), r), hex(0xffffff)], craters: 0.5 + 0.3 * r(), lineae: 0.3 * r(), bump: 0.8 };
    case 'ice': {     // mundo helado: blanco, beige, azulado o rojizo (tolinas)
      const tint = pick([0xdfe6ea, 0xe2d6c4, 0xcfe0ee, 0xd6b8a6]);
      return { ...L, kind: 1, c: [jit(tint, r), jit(tint, r, 0.02, 0.2, 0.15), jit(pick([0x9a8a7a, 0x8a6a5a, 0x6a7a8a]), r), hex(0xffffff)], craters: 0.4 + 0.5 * r(), lineae: 0.2 + 0.7 * r(), bump: 0.8 };
    }
    case 'hotjupiter': // gigante caliente: nubes oscuras, muy poca luz reflejada, brillo térmico rojizo
      return { ...L, kind: 2, c: [jit(0x3a2a2e, r), jit(0x5a3530, r), jit(0x7a4a3a, r), jit(0x221820, r)], bands: 6 + Math.floor(6 * r()), contrast: 0.3 + 0.2 * r(), storms: Math.floor(2 * r()), bump: 0,
        atmo: jit(0x9a4a6a, r), atmoK: 0.6, glow: Math.min(1, (teq - 900) / 1200 + 0.3) };
    case 'warmgiant': { // gigante templado: nubes de agua blanquecinas, bandas suaves gris azuladas
      const w = pick([0xe6e6e0, 0xdadfe6, 0xe8e0d0]);
      return { ...L, kind: 2, c: [jit(w, r), jit(0xb8b8b0, r, 0.06), jit(0xf8f8f4, r), jit(0x9a9a92, r)], bands: 8 + Math.floor(8 * r()), contrast: 0.15 + 0.2 * r(), storms: Math.floor(3 * r()), bump: 0, atmo: jit(0xe8eef6, r), atmoK: 0.6 };
    }
    case 'coldgiant': { // gigante frío: bandas de amoníaco con su paleta propia (crema y pardo, ocre, gris, rojizo, verdoso)
      const pal = pick([[0xe8dbc0, 0xae7a4c, 0xf6efe2, 0xc05a3a], [0xe2cd9c, 0xc6a366, 0xefe1ba, 0xb08a52], [0xd8d2c8, 0x8a8278, 0xeeeae2, 0x7a5a4a], [0xe6c8a8, 0xb06a48, 0xf2e2cc, 0x8a3a2a], [0xd0d8c8, 0x9aa088, 0xe8ecdc, 0x6a7a5a]]);
      return { ...L, kind: 2, c: [jit(pal[0], r), jit(pal[1], r), jit(pal[2], r), jit(pal[3], r)], bands: 10 + Math.floor(10 * r()), contrast: 0.35 + 0.45 * r(), storms: 1 + Math.floor(3.5 * r()), bump: 0, atmo: jit(pal[2], r), atmoK: 0.5 };
    }
    case 'hotneptune': // subneptuno caliente: bruma espesa y pálida, casi sin bandas
      return { ...L, kind: 2, c: [jit(pick([0xc8c0b0, 0xb8c4cc, 0xd0c0a8]), r), jit(0xa8a498, r), jit(0xe2ded4, r), jit(0x8a8478, r)], bands: 4 + Math.floor(4 * r()), contrast: 0.08 + 0.1 * r(), storms: 0, bump: 0, atmo: jit(0xe0d8c8, r), atmoK: 0.9 };
    case 'icegiant': { // gigante de hielo: metano, del cian pálido (como Urano) al azul intenso (como Neptuno)
      const deep = r();
      return { ...L, kind: 2, c: [lerpHex(0xa9dbe1, 0x3b62c8, deep), lerpHex(0x97cfd7, 0x2d4ead, deep), hex(0xd2e4f6), lerpHex(0x8cc2cc, 0x182a6a, deep)],
        bands: 5 + Math.floor(6 * r()), contrast: 0.06 + 0.35 * deep * r(), storms: Math.floor(3 * deep * r() + 0.3), bump: 0, atmo: lerpHex(0xbdeef2, 0x6d8fff, deep), atmoK: 0.75 };
    }
  }
  return L;
}

export const NOISE = /* glsl */`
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
// iguales en todas las escalas: profundidad ≈ 1/5 del diámetro, como en la Luna). grad acumula la pendiente analítica
// de esa altura ya dividida (d(h/freq)/dp): el relieve sale suave en cada píxel, sin los escalones de 2 × 2 de las
// derivadas de pantalla junto al terminador
vec3 craters(vec3 p, float freq, float density, float rayK, inout vec3 grad){
  vec3 q = p * freq, i = floor(q), f = fract(q);
  float h = 0.0, ej = 0.0, ray = 0.0;
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 o = vec3(float(x), float(y), float(z));
    // rendimiento: primero sólo la componente que decide si hay cráter (el mismo valor que hash3(...).y)
    if (fract(sin(dot(i + o, vec3(269.5, 183.3, 246.1))) * 43758.5453) > density) continue;
    vec3 r = hash3(i + o);
    float rx2 = r.x * r.x;
    float rad = 0.04 + 0.46 * rx2 * r.x;                   // ley de potencias (radios de 0,04 a 0,5 de celda): muchos chicos, pocos grandes
    float age = 0.2 + 0.8 * r.z * r.z;                     // 1 = fresco y nítido · 0,2 = viejo, erosionado y relleno
    vec3 d3 = f - o - r;
    float dl = length(d3);
    if (dl > rad * 2.7 && (rayK == 0.0 || r.z <= 0.9)) continue;   // fuera de su eyecta: no aporta nada
    // cada cráter distinto: profundidad, borde algo poligonal u ovalado (impactos oblicuos, fallas del terreno) y,
    // los chicos, en cuenco; los grandes, de piso plano
    vec3 r2 = hash3(i + o + 17.31);
    vec3 dn = d3 / max(dl, 1e-5), ax = r2 * 2.0 - 1.0;
    float wob = 0.16 * (dot(dn, ax) * dot(dn, ax) - 0.3) * r2.z + 0.045 * sin(dot(dn, ax.zxy) * 9.0 + r2.y * 40.0);
    float radE = rad * (1.0 + wob);
    float dK = 0.6 + 0.8 * r2.x;
    float flo = rad > 0.22 ? 0.45 : 0.12;
    float t = dl / radE, dh = 0.0;
    if (t < 1.0) { float uu = clamp((t - flo) / (1.0 - flo), 0.0, 1.0); h += mix(-0.42, 0.0, uu * uu * (3.0 - 2.0 * uu)) * rad * age * dK; dh += 0.42 * 6.0 * uu * (1.0 - uu) / (1.0 - flo) * rad * age * dK; }
    float rs = mix(3.0, 6.5, age);   // los viejos, con el borde gastado y ancho
    float rim = rad * 0.16 * age * exp(-pow((t - 1.0) * rs, 2.0));
    h += rim; dh -= rim * 2.0 * rs * rs * (t - 1.0);
    if (rad > 0.3) { float pk = rad * 0.14 * age * exp(-t * t * 70.0); h += pk; dh -= pk * 140.0 * t; }
    grad += dh * d3 / (max(dl, 1e-5) * radE);
    ej += (1.0 - smoothstep(1.05, 2.6, t)) * step(1.0, t) * rad * age * age;
    if (rayK > 0.0 && r.z > 0.9) {
      float s = snoise(normalize(d3) * 7.0 + r * 31.0);
      ray += smoothstep(0.35, 0.8, s) * step(1.0, t) * exp(-(t - 1.0) * 0.5) * (1.0 - smoothstep(0.8, 1.35, length(d3))) * rayK;
    }
  }
  return vec3(h, ej, ray);
}
`;

// exposición propia de los cuerpos (uExpo): con el sol a pleno, las nubes de la Tierra y las de los gigantes quedaban en
// el hombro del mapeo de tonos (blancos planos, sin modelado); así conservan la gradación y el mar no se lava. La roca
// oscura (albedo 0,1–0,2) queda como estaba
const EXPO_GLSL = `uniform float uExpo;
#define PLANET_EXPO uExpo`;

const RING_GLSL = /* glsl */`
uniform float uRingIn, uRingOut, uRingK, uRingStyle;
// estructura fina filtrada: cada término se apaga cuando su período es más chico que el píxel (fw: ancho del píxel en
// radios del planeta), así no hay muaré a ninguna distancia
float rfade(float f, float fw){ return 1.0 - smoothstep(0.12, 0.45, fw * f * 0.159155); }
float rnz(float r, float f, float s, float fw){ return snoise(vec3(r * f, s, 0.5)) * rfade(f, fw); }
// escalones: rizos de bordes netos (la transición es ≈ 3 veces más fina que el período: se apaga antes)
// umbral antialiasado: el escalón se ensancha hasta el tamaño del píxel (la pendiente del ruido es ≈ 2,5 por unidad):
// sin esto los anillitos más finos que un píxel se muestreaban a saltos y salían en arcos de puntos blancos
float rsm(float a, float b, float n, float f, float fw){ float c = (a + b) * 0.5, hw = max((b - a) * 0.5, fw * f * 2.5); return smoothstep(c - hw, c + hw, n); }
float rstep(float r, float f, float s, float fw){ return (rsm(-0.22, 0.22, snoise(vec3(r * f, s, 0.5)), f, fw) - 0.5) * 2.0 * rfade(f * 1.8, fw); }
// borde filtrado: 0 antes de e, 1 después
float redge(float r, float e, float w, float fw){ float k = max(w, fw); return smoothstep(e - k, e + k, r); }
// opacidad del anillo (0–1, vista de frente) a la distancia r (radios del planeta) del centro
float ringDensity(float r, float fw){
  if (r < uRingIn || r > uRingOut || uRingK <= 0.0) return 0.0;
  float x = (r - uRingIn) / (uRingOut - uRingIn), d;
  if (uRingStyle < 0.5) {
    // Saturno (en radios de 60 268 km): anillo C tenue (1,239–1,527) con mesetas claras y la división de Maxwell
    // (1,450); B (1,527–1,951), el denso, con su núcleo casi opaco; la división de Cassini (1,951–2,025) con rizos
    // tenues y el hueco de Huygens; A (2,025–2,267) con las divisiones de Encke (2,214) y Keeler (2,265)
    float c = 0.06 + 0.05 * smoothstep(1.24, 1.52, r) + 0.03 * rnz(r, 160.0, 1.0, fw);
    c += 0.13 * rsm(0.35, 0.6, snoise(vec3(r * 55.0, 3.0, 0.5)), 55.0, fw) * smoothstep(1.34, 1.38, r) * rfade(55.0, fw);   // mesetas
    c *= 1.0 - 0.85 * (1.0 - redge(abs(r - 1.4505), 0.0025, 0.0008, fw));
    float bb = mix(0.62, 0.92, smoothstep(1.56, 1.66, r)) + 0.06 * smoothstep(1.72, 1.80, r) - 0.18 * smoothstep(1.88, 1.95, r);
    bb += 0.10 * rnz(r, 90.0, 2.0, fw) + 0.07 * rnz(r, 330.0, 4.0, fw);
    float cas = 0.035 + 0.11 * rsm(0.5, 0.75, snoise(vec3(r * 260.0, 5.0, 0.5)), 260.0, fw) * rfade(260.0, fw) + 0.05 * smoothstep(2.0, 2.025, r);
    cas *= redge(r, 1.9605, 0.0015, fw);   // hueco de Huygens
    float aa = mix(0.62, 0.48, smoothstep(2.03, 2.2, r)) + 0.06 * rnz(r, 140.0, 6.0, fw) + 0.05 * smoothstep(2.235, 2.26, r);
    aa *= redge(abs(r - 2.2135), 0.0028, 0.0005, fw) * redge(abs(r - 2.2648), 0.0006, 0.0002, fw);
    aa *= 1.0 - redge(r, 2.2665, 0.0006, fw);
    d = mix(c, bb, redge(r, 1.527, 0.002, fw));
    d = mix(d, cas, redge(r, 1.951, 0.0015, fw));
    d = mix(d, aa, redge(r, 2.025, 0.002, fw));
    // ondulación fina de todo el sistema (ondas de densidad y rizos, hasta decenas de km) cuando se resuelve
    d *= 1.0 + 0.16 * rnz(r, 1200.0, 7.0, fw) + 0.1 * rnz(r, 4200.0, 8.0, fw) + 0.06 * rnz(r, 14000.0, 9.0, fw);
  } else if (uRingStyle < 1.5) {
    // Urano: anillos angostos y oscuros; el ε, el exterior, más ancho y denso
    float k = abs(fract(x * 8.0 + 0.25) - 0.5);
    d = (1.0 - smoothstep(0.03, 0.06 + fw * 8.0, k)) * 0.55 * step(x, 0.86) + (1.0 - smoothstep(0.02, 0.035 + fw * 4.0, abs(x - 0.93))) * 0.95;
  } else {
    // generados: bandas y huecos según la semilla, bordes suaves
    float sx = 1.0 / (uRingOut - uRingIn);
    d = 0.55 + 0.25 * sin(x * 37.0 + uSeed * 5.0) * rfade(37.0 * sx, fw) + 0.35 * rnz(x, 14.0, uSeed, fw / sx) + 0.15 * rnz(x, 60.0, uSeed + 2.0, fw / sx);
    d *= 1.0 + 0.12 * rnz(r, 900.0, uSeed + 4.0, fw);
    d *= smoothstep(0.0, 0.07, x) * smoothstep(1.0, 0.92, x);
    if (uRingStyle > 2.5) d *= 0.45;
  }
  return clamp(d, 0.0, 0.985) * uRingK;
}
// profundidad óptica normal (la opacidad vista de frente es 1 − e^−τ)
float ringTau(float r, float fw){ return -log(1.0 - ringDensity(r, fw)); }
// fracción de la luz que atraviesa el anillo con un ángulo de coseno mu respecto de su plano
float ringTrans(float r, float mu, float fw){ return exp(-ringTau(r, fw) / max(mu, 0.02)); }
`;

// atmósfera de cada cuerpo (parámetros en atmoParams): coeficientes de dispersión por km al nivel de referencia
// (Rayleigh por canal; Mie, polvo o neblina, con su color: lo que no dispersa lo absorbe), sus alturas de escala y la
// extinción de Rayleigh con el ozono sumado (en la Tierra absorbe el verde y el rojo: el azul profundo sobre la franja
// anaranjada del limbo). La profundidad óptica de un punto hasta el espacio, analítica: la función de Chapman en la
// aproximación de Schüler (GPU Pro 3), también por debajo del horizonte (el rayo que pasa por la sombra del planeta
// se apaga de a poco: el crepúsculo sale solo, sin un corte duro). Marco del cuerpo (radio 1), alturas en km.
const ATMO_GLSL = /* glsl */`
uniform vec3 uBR, uBRe, uBM, uBMe; uniform float uHR, uHM, uMieG;
vec2 sph(vec3 o, vec3 d, float r){ float b = dot(o, d), c = dot(o, o) - r * r, D = b * b - c; if (D < 0.0) return vec2(1e9, -1e9); D = sqrt(D); return vec2(-b - D, -b + D); }
// columna relativa (Ch × e^−h) con X y h en alturas del 50 % (H·ln 2)
float chapH(float X, float h, float mu){
  float c = sqrt(X + h);
  if (mu >= 0.0) return c / (c * mu + 1.0) * exp2(-h);
  float x0 = sqrt(1.0 - mu * mu) * (X + h), c0 = sqrt(x0);
  return 2.0 * c0 * exp2(min(X - x0, 80.0)) - c / (1.0 - c * mu) * exp2(-h);
}
// columnas (km × densidad relativa) de Rayleigh y de Mie desde x hasta el espacio en la dirección L
vec2 odSun(vec3 x, vec3 L){
  float r = length(x), mu = dot(x, L) / r, hk = max(0.0, r - 1.0) * uRkm;
  float kR = 1.4427 / uHR, kM = 1.4427 / uHM;
  return vec2(uHR * chapH(uRkm * kR, hk * kR, mu), uHM * chapH(uRkm * kM, hk * kM, mu));
}
vec3 extinct2(vec2 od){ return uBRe * od.x + uBMe * od.y; }
`;

const VERT = /* glsl */`
#include <common>
#include <logdepthbuf_pars_vertex>
#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
uniform float logDepthBufFC;
#endif
varying vec3 vObj; varying vec3 vNw; varying vec3 vPw; varying float vScale; varying vec3 vEastW; varying vec3 vNorthW;
// achatamiento de los gigantes que rotan rápido (Saturno ≈ 10 %): uObl = radio polar / ecuatorial. La esfera se aplasta
// en el eje del polo (+Y) y la normal es la del elipsoide; los mapas siguen leyéndose con la dirección de la esfera
uniform float uObl;
void main(){
  vObj = normalize(position);
  // direcciones este y norte del mapa (longitud = atan(−z, x)) en el mundo: el relieve de los mapas de elevación se
  // aplica con su pendiente en esa base, sin derivadas de pantalla
  { float lo = atan(-vObj.z, vObj.x), la = asin(clamp(vObj.y, -1.0, 1.0));
    vEastW = normalize(mat3(modelMatrix) * vec3(-sin(lo), 0.0, -cos(lo)));
    vNorthW = normalize(mat3(modelMatrix) * vec3(-sin(la) * cos(lo), cos(la), sin(la) * sin(lo))); }
  vScale = length(modelMatrix[0].xyz);   // radio del cuerpo en unidades de la escena (relieve en unidades reales)
  vNw = normalize(mat3(modelMatrix) * normalize(vec3(normal.x, normal.y / uObl, normal.z)));
  vec4 pw = modelMatrix * vec4(position.x, position.y * uObl, position.z, 1.0); vPw = pw.xyz;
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
${EXPO_GLSL}
uniform int uKind; uniform vec3 uC0, uC1, uC2, uC3;
uniform float uCraters, uCaps, uBands, uContrast, uStorms, uLineae, uSouth, uBump, uSeed, uTime, uGrs;
uniform vec3 uSun; uniform vec3 uSunCol; uniform vec3 uFillDir; uniform vec3 uFillCol;
uniform vec3 uAtmo; uniform float uAtmoK;
uniform float uOcean, uClouds, uGlow; uniform vec3 uOceanCol, uCloudCol, uSunObj;
uniform float uMaps; uniform sampler2D uDay, uLights, uWater, uClouds2, uTopo, uSlope; uniform float uRkm, uTop, uSlopeOn;
uniform float uMapK, uTopoMin, uTopoSpan, uTopoOn, uPartial; uniform vec2 uTopoTexel;
uniform float uScat; uniform vec3 uSkyCol, uCamObj; uniform float uDetail;
uniform float uHex, uLocalK, uObl;
uniform vec3 uFarCol;
varying vec3 vObj; varying vec3 vNw; varying vec3 vPw; varying float vScale; varying vec3 vEastW; varying vec3 vNorthW;
${NOISE}
#ifdef RINGS
${RING_GLSL}
#endif
${ATMO_GLSL}
// mapa equirectangular (+Y polo, +X meridiano 0, este hacia −Z: el sentido en que gira el cuerpo). Las derivadas de la
// longitud se toman de la coordenada que no salta en ±180° (si no, la costura elige el mip más chico: una línea)
const float SLOPE_MAX = 0.5;   // pendiente máxima representable en el mapa de pendientes (rad/rad)
vec2 mapUV(vec3 p){ return vec2(atan(-p.z, p.x) / 6.2831853 + 0.5, 0.5 + asin(clamp(p.y, -1.0, 1.0)) / 3.1415927); }
vec4 mapTex(sampler2D t, vec2 uv){
  float u2 = fract(uv.x + 0.5) - 0.5;
  vec2 dx = vec2(dFdx(uv.x), dFdx(uv.y)), dy = vec2(dFdy(uv.x), dFdy(uv.y));
  vec2 dx2 = vec2(dFdx(u2), dx.y), dy2 = vec2(dFdy(u2), dy.y);
  bool seam = abs(dx.x) + abs(dy.x) > abs(dx2.x) + abs(dy2.x);
  return textureGrad(t, uv, seam ? dx2 : dx, seam ? dy2 : dy);
}
// el mismo mapa k veces más borroso (derivadas agrandadas: el mip de más arriba), para la máscara de enfoque
vec4 mapTexBlur(sampler2D t, vec2 uv, float k){
  float u2 = fract(uv.x + 0.5) - 0.5;
  vec2 dx = vec2(dFdx(uv.x), dFdx(uv.y)), dy = vec2(dFdy(uv.x), dFdy(uv.y));
  vec2 dx2 = vec2(dFdx(u2), dx.y), dy2 = vec2(dFdy(u2), dy.y);
  bool seam = abs(dx.x) + abs(dy.x) > abs(dx2.x) + abs(dy2.x);
  return textureGrad(t, uv, (seam ? dx2 : dx) * k, (seam ? dy2 : dy) * k);
}
// de cerca, el filtro bilineal deja ver los píxeles del mapa (y su derivada, en el relieve, facetas en diagonal):
// B-spline cúbico con 4 lecturas bilineales, suave en el valor y en la pendiente
vec4 mapCubic(sampler2D t, vec2 uv){
  vec2 ts = vec2(textureSize(t, 0)), st = uv * ts - 0.5, i = floor(st), f = st - i;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0, w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0;
  vec2 w2 = (1.0 + 3.0 * f + 3.0 * f * f - 3.0 * f * f * f) / 6.0, w3 = f * f * f / 6.0;
  vec2 g0 = w0 + w1, g1 = w2 + w3;
  vec2 h0 = (i - 0.5 + w1 / g0) / ts, h1 = (i + 1.5 + w3 / g1) / ts;
  return g0.y * (g0.x * textureLod(t, vec2(h0.x, h0.y), 0.0) + g1.x * textureLod(t, vec2(h1.x, h0.y), 0.0))
       + g1.y * (g0.x * textureLod(t, vec2(h0.x, h1.y), 0.0) + g1.x * textureLod(t, vec2(h1.x, h1.y), 0.0));
}
vec4 mapTexHQ(sampler2D t, vec2 uv, float w){ vec4 a = mapTex(t, uv); return w > 0.01 ? mix(a, mapCubic(t, uv), w) : a; }
// cobertura de nubes de la Tierra desde el valor del mapa (ver el uso en las nubes)
float cloudCov(float r){ return pow(clamp((r - 0.035) / 0.8, 0.0, 1.0), 0.62); }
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
  if (dot(normalize(vNw), normalize(uSun)) < -0.2 && uFillCol.r + uFillCol.g + uFillCol.b < 1e-4 && uGlow <= 0.0 && (uMaps < 0.5 || uMaps > 1.5)) {
    vec3 cN = uC0 * 0.006;
#ifdef RINGS
    // los cuerpos con anillos: su lado nocturno lo alumbra la luz de la cara iluminada de los anillos (en las fotos de
    // Cassini se ve claramente); barato, con el color medio del cuerpo y sin la sombra de los anillos
    { vec3 LoN = normalize(uSunObj); float rside = p.y * sign(LoN.y);
      cN += uC0 * uSunCol * uRingK * sqrt(abs(LoN.y)) * (0.11 * smoothstep(-0.02, 0.55, rside) + 0.035 * smoothstep(-0.02, 0.55, -rside))
          * (0.85 + 0.15 * snoise(vec3(asin(clamp(p.y, -1.0, 1.0)) * uBands * 1.9, uSeed, 7.0))) * PLANET_EXPO; }
#endif
    gl_FragColor = vec4(cN, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }
  float lat = asin(clamp(p.y, -1.0, 1.0));
  float pxW = length(fwidth(p));   // tamaño del píxel sobre la esfera (radianes), fuera de toda bifurcación
  vec3 col; float h = 0.0; float zone = 0.5;
  float water = 0.0, cloud = 0.0; vec3 emit = vec3(0.0);
  vec3 mapPert = vec3(0.0); float hHor = 0.0;   // relieve de un mapa de elevación: inclinación de la normal y altura
  vec3 cloudPert = vec3(0.0); float cloudA = 0.0, cloudThick = 0.0;   // nubes de la Tierra: relieve de los topes, opacidad y espesor
  float cloudH = 0.0, cloudDet = 0.0;                                   // altura de los topes con el detalle procedural y el detalle
  float hN = 0.0; vec3 gCr = vec3(0.0);   // la altura sin los cráteres (va por derivadas de pantalla) y la pendiente analítica de los cráteres
#ifdef FAR
  // de lejos (unos pocos píxeles) la superficie es su color medio: la luz, la fase, la atmósfera y la exposición son
  // las mismas. Se usa sólo mientras el programa completo de ese cuerpo se compila de fondo (ver buildPlanet)
  col = uFarCol;
#else
#ifdef GAS
  {
    // gaseoso: bandas zonales deformadas por turbulencia; los vientos arrastran cada latitud a distinta velocidad
    float lon = atan(p.z, p.x) + uTime * (0.6 * sin(lat * 6.0) + 0.25 * sin(lat * 13.0));
    vec3 q = vec3(cos(lat) * cos(lon), sin(lat), cos(lat) * sin(lon));
    float w = fbm(q * vec3(1.8, 9.0, 1.8) + uSeed, 5);
    float bl = lat + w * 0.035;                                        // la turbulencia ondula los bordes de las bandas
    // bandas de ancho irregular (no una sinusoide pareja) y la zona ecuatorial clara
    float band = 0.45 * sin(bl * uBands + uSeed) + 0.65 * snoise(vec3(bl * uBands * 0.42, uSeed, 0.0)) + 0.25 * snoise(vec3(bl * uBands * 1.3, uSeed, 3.0));
    band += 0.5 * exp(-bl * bl / 0.012) - 0.15;
    float fine = fbm(q * vec3(5.0, 34.0, 5.0) + vec3(w * 0.8, 0.0, w * 0.8), 5);   // vetas estiradas en longitud
    float t = 0.5 + 0.5 * band; zone = t;
    col = mix(uC0, uC1, smoothstep(0.25, 0.75, t) * uContrast + (1.0 - uContrast) * 0.5);
    col = mix(col, uC2, smoothstep(0.3, 0.9, fine * 0.7 + 0.45 * band) * 0.35);
    col = mix(col, uC3, smoothstep(0.45, 0.95, -band * 0.7 + fine * 0.4) * 0.3 * uContrast);
    // tormentas ovaladas con remolino
    for (int k = 0; k < 4; k++) {
      if (float(k) >= uStorms) break;
      float sl = (hash3(vec3(float(k), uSeed, 2.0)).x - 0.5) * 1.6, slon = hash3(vec3(float(k), uSeed, 5.0)).y * 6.2832;
      if (k == 0 && uGrs > 0.0) { sl = -0.39; slon = 0.6; }   // la Gran Mancha Roja: 22° S
      vec2 d = vec2(atan(sin(lon - slon), cos(lon - slon)) * cos(lat) * 0.55, lat - sl);
      float r = length(d * vec2(1.0, 1.7));
      float sz = k == 0 && uGrs > 0.0 ? 0.13 : 0.06 + 0.06 * hash3(vec3(float(k), uSeed, 9.0)).z;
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
    if (uGlow > 0.0) emit = uGlow * vec3(0.55, 0.13, 0.04) * (0.35 + 0.65 * (1.0 - zone)) * 0.5;
    if (uMaps > 1.5) {
      // nubes reales (Júpiter, Saturno: Cassini). De cerca el mapa (≈ 100 km por píxel) se ve blando: se le suman vetas
      // finas estiradas por los vientos zonales y ondas en los bordes de las bandas, que aparecen sólo al resolverse
      float pxG = pxW;
      // flujo: la lectura del mapa se tuerce con ruido estirado en longitud (ondas de Kelvin-Helmholtz y remolinos en
      // los bordes de las bandas, donde la cizalladura es máxima); el mapa es suave y sin esto las bandas son rectas
      vec2 uvG = mapUV(p);
      {
        vec3 qw = q * vec3(7.0, 26.0, 7.0) + uSeed;
        float w1 = snoise(qw), w2 = snoise(qw * vec3(2.3, 2.1, 2.3) + 5.3 + w1 * 0.7);
        float shear = 0.5 + 0.5 * abs(sin(lat * uBands * 0.5 + uSeed));
        uvG += vec2((w1 * 0.009 + w2 * 0.004) / max(0.25, cos(lat)), (w2 * 0.0035 + w1 * 0.0015) * shear);
        // remolinos: la lectura se desplaza con el rotor de una función de corriente (flujo sin divergencia: los bordes
        // de las bandas se enrollan en vórtices en vez de borronearse), en dos escalas encadenadas (≈ 3000 y 1000 km),
        // más fuerte donde el color del mapa cambia con la latitud (la cizalladura entre zona y cinturón)
        float lumN = dot(textureLod(uDay, uvG + vec2(0.0, 0.004), 3.0).rgb, vec3(0.333)), lumS = dot(textureLod(uDay, uvG - vec2(0.0, 0.004), 3.0).rgb, vec3(0.333));
        float edgeS = smoothstep(0.01, 0.08, abs(lumN - lumS) * uMapK) * (1.0 - smoothstep(0.75, 0.92, abs(p.y)));
        vec3 eE = normalize(vec3(p.z, 0.0, -p.x) + 1e-5), eN = cross(p, eE);   // este y norte en el marco del cuerpo (aprox.)
        vec3 qs = p;
        for (int k = 0; k < 2; k++) {
          float f = k == 0 ? 19.0 : 58.0, am = (k == 0 ? 0.35 : 0.25) * (0.25 + 0.75 * edgeS);
          vec3 Q = qs * vec3(f, f * 1.9, f) + vec3(uSeed * 3.0 + float(k) * 11.0, 0.0, 0.0);
          float n0 = snoise(Q), e = 0.12;
          vec3 gq = vec3(snoise(Q + vec3(e, 0.0, 0.0)) - n0, snoise(Q + vec3(0.0, e, 0.0)) - n0, snoise(Q + vec3(0.0, 0.0, e)) - n0) / e;
          gq *= vec3(1.0, 1.9, 1.0);   // la pendiente en el espacio del cuerpo (el ruido está estirado en longitud)
          vec2 dv = vec2(dot(gq, eN), -dot(gq, eE)) * am / f;   // rotor (radianes): este, norte; ≈ am × el tamaño del remolino
          qs = normalize(qs + eE * dv.x + eN * dv.y);
          uvG += vec2(dv.x / (6.2831853 * max(0.2, cos(lat))), dv.y / 3.1415927);
        }
      }
      col = mapTexHQ(uDay, uvG, 1.0 - smoothstep(0.0008, 0.0025, pxG)).rgb * uMapK;
      col = max(vec3(0.0), mix(vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), col, 1.2));   // las fotos de Cassini y Hubble, algo lavadas
      // contraste local (máscara de enfoque contra el mismo mapa muy desenfocado): las bandas finas y los óvalos se
      // leen como en las fotos procesadas de Cassini, sin cambiar el color medio de cada latitud
      {
        vec3 colB = textureLod(uDay, vec2(uvG.x, uvG.y), 4.5).rgb * uMapK;
        colB = max(vec3(0.0), mix(vec3(dot(colB, vec3(0.2126, 0.7152, 0.0722))), colB, 1.2));
        // (sobre la luminancia: el color de cada banda queda el del mapa; aplicado por canal viraba al verde oliva)
        float lu = dot(col, vec3(0.2126, 0.7152, 0.0722)), luB = dot(colB, vec3(0.2126, 0.7152, 0.0722));
        col *= max(0.0, luB + (lu - luB) * uLocalK) / max(lu, 1e-4);
      }
      // bandas finas: Cassini muestra decenas de franjas angostas de tono apenas distinto dentro de cada zona y cinturón;
      // el mapa (≈ 100 km por píxel, suavizado) las borra y el globo se veía liso, como de plástico. Se modulan por
      // latitud (ondulada por la misma turbulencia del flujo), en tres escalas, con un leve corrimiento de tono
      {
        float blF = lat + w * 0.022;
        float fb = 0.6 * snoise(vec3(blF * uBands * 1.9, uSeed, 7.0)) + 0.35 * snoise(vec3(blF * uBands * 5.3, uSeed + 2.0, 9.0))
                 + 0.3 * snoise(vec3(blF * uBands * 13.0, uSeed + 4.0, 11.0)) * (1.0 - smoothstep(0.3, 0.9, pxG * uBands * 13.0 * 0.159));
        float kB = min(1.0, uContrast / 0.36) * (1.0 - 0.7 * smoothstep(0.8, 0.95, abs(p.y)));
        col *= 1.0 + vec3(0.12, 0.1, 0.07) * fb * kB;
      }
      // tormentas: óvalos chicos (núcleo claro, borde oscuro y brazos en espiral) sembrados en celdas que viajan con el
      // viento de su latitud, más en los bordes entre bandas (la cizalladura los genera). Sin esto el globo era liso,
      // sin ninguno de los remolinos que muestran las fotos de Cassini (y los gigantes de los simuladores de referencia)
      if (uStorms > 0.0 && pxG < 0.012) {
        vec3 eE2 = normalize(vec3(p.z, 0.0, -p.x) + 1e-5), eN2 = cross(p, eE2);
        const float FS = 15.0;
        vec3 iS = floor(q * FS - 0.5);
        float stCore = 0.0, stRing = 0.0, stSw = 0.0;
        for (int k = 0; k < 8; k++) {
          vec3 cc = iS + vec3(float(k & 1), float((k >> 1) & 1), float((k >> 2) & 1));
          vec3 hS = hash3(cc + uSeed * 7.0);
          if (hS.x > 0.055) continue;
          vec3 cp = (cc + 0.25 + 0.5 * hash3(cc + 3.1)) / FS;
          if (abs(length(cp) - 1.0) > 0.5 / FS) continue;   // sólo las celdas que corta la superficie
          vec3 dq = q - normalize(cp);
          float rr = 0.009 + 0.026 * hS.y * hS.y;          // radios de ≈ 500 a 2100 km en Saturno: muchos chicos
          float de = dot(dq, eE2), dn = dot(dq, eN2);
          float ds = length(vec2(de, dn * 2.1)) / rr;      // estirados en longitud por el viento
          if (ds > 1.6) continue;
          float an = atan(dn * 2.1, de) - ds * 3.5 * sign(hS.z - 0.5);   // espiral (el sentido depende del hemisferio y del azar)
          float sw = snoise(vec3(cos(an) * 1.6, sin(an) * 1.6, hS.z * 40.0 + ds * 2.0)) + 0.5 * snoise(vec3(cos(an) * 4.0, sin(an) * 4.0, hS.z * 40.0 + ds * 5.0));
          float core = 1.0 - smoothstep(0.1, 0.95, ds + sw * 0.2);
          float kS = 0.45 + 0.55 * smoothstep(0.0, 0.3, hS.y);
          stCore = max(stCore, core * kS);
          stRing = max(stRing, exp(-pow((ds - 1.0 - sw * 0.12) * 2.6, 2.0)) * kS);
          stSw += sw * (1.0 - smoothstep(0.7, 1.4, ds)) * kS;
        }
        float luS = dot(col, vec3(0.2126, 0.7152, 0.0722));
        col = mix(col, vec3(luS) * vec3(1.18, 1.13, 1.03) + col * 0.12, stCore * 0.42);
        col *= (1.0 - 0.1 * stRing) * (1.0 + 0.08 * clamp(stSw, -1.0, 1.0));
      }
      if (uHex > 0.0) {
        // el hexágono del polo norte (corriente en chorro a ≈ 77° N, Voyager y Cassini): una línea oscura de seis lados
        // con su interior más azulado y el vórtice del polo con un ojo oscuro
        float th = acos(clamp(p.y, -1.0, 1.0));
        float ah = atan(p.z, p.x) + 0.3, sec = 1.04719755;
        float hexR = 0.866 / cos(mod(ah, sec) - sec * 0.5);
        float rr = th / hexR;
        float jet = exp(-pow((rr - 0.23) / 0.018, 2.0));
        float inside = 1.0 - smoothstep(0.215, 0.245, rr);
        col = mix(col, col * vec3(0.78, 0.86, 1.02), inside * 0.6);
        col *= 1.0 - 0.35 * jet;
        col = mix(col, vec3(0.16, 0.18, 0.2) * uMapK, exp(-th * th / 0.0012) * 0.8);   // el ojo del vórtice polar
        col *= 1.0 + 0.12 * snoise(vec3(rr * 60.0, ah * 3.0, 1.0)) * inside;   // anillos de nubes alrededor del polo
      }
      float wG = 1.0 - smoothstep(0.0015, 0.006, pxG);
      if (wG > 0.01) {
        float s1 = snoise(q * vec3(22.0, 240.0, 22.0) + vec3(w * 3.0, 0.0, w * 3.0));
        float s2 = snoise(q * vec3(70.0, 640.0, 70.0) + vec3(s1 * 0.6, 0.0, 0.0)) * (1.0 - smoothstep(0.0004, 0.0016, pxG));
        col *= 1.0 + (0.075 * s1 + 0.045 * s2) * wG;
      }
    }
  }
#else
  {
    // sólidos: regiones claras y oscuras de gran escala, relieve fractal y cráteres en tres escalas (altura en radios)
#ifndef EARTH
    float big = fbm(sp * 1.6, 4);
    float rel = fbm(sp * 4.0, 6) * 0.5 + ridged(sp * 2.5, 5) * 0.25;
    vec3 g1 = vec3(0.0), g4 = vec3(0.0);
    // la densidad de cráteres cambia de una región a otra (terrenos más viejos, saturados; llanuras más jóvenes, con
    // pocos): sin eso la grilla de celdas se lee como un sello repetido
    float creg = 0.45 + 1.0 * smoothstep(-0.55, 0.55, snoise(sp * 1.7 + 11.0));
    vec3 gB = vec3(0.0);
    vec3 c0 = craters(sp + 13.0, 1.7, 0.3 * uCraters, 0.0, gB);   // cuencas enormes y viejas (relajadas: poco hondas)
    g1 += gB * 0.3;
    vec3 c1 = craters(sp, 4.0, 0.42 * uCraters, 1.0, g1), c2 = craters(sp + 3.0, 11.0, min(0.85, 0.68 * uCraters * creg), 0.6, g1), c3 = craters(sp + 7.0, 30.0, min(0.95, 0.7 * uCraters * creg), 0.0, g1);
    c1.x += c0.x * 0.3 * 4.0 / 1.7;   // (se suma en las unidades de c1: luego se divide por 4)
    // una octava intermedia (las escalas 11 y 30 dejaban un hueco en la distribución de tamaños: todos parecían iguales)
    vec3 c2b = craters(sp + 17.0, 19.0, min(0.92, 0.8 * uCraters * creg), 0.0, g1);
    c2.x += c2b.x * 11.0 / 19.0; c2.y += c2b.y * 0.6;
    // llanuras de lava antigua (como los mares lunares) en las regiones bajas de los mundos rocosos sin aire espeso:
    // más oscuras y lisas (rellenaron y borraron buena parte de los cráteres), con borde irregular
    float mare = uKind == 0 && uOcean <= 0.0 && uGlow <= 0.0 ? smoothstep(0.12, 0.3, fbm(sp * 1.15 + 3.7, 5) - big * 0.35) * min(1.0, uCraters) : 0.0;
    float kMare = 1.0 - 0.6 * mare;
    h = rel * 0.006 + (c1.x / 4.0 + c2.x / 11.0 + c3.x / 30.0) * uCraters * kMare;
    hN = rel * 0.006 * kMare; gCr = g1 * uCraters * kMare;
    float ej = (c1.y * 0.5 + c2.y * 0.35) * uCraters;
    float rays = (c1.z + c2.z * 0.6) * uCraters;
    // sistemas de rayos de unos pocos cráteres grandes y jóvenes (como Tycho y Copérnico en la Luna): se ven en todo el
    // disco y rompen la regularidad de la grilla de cráteres. Cada uno: cuenco fresco y nítido con pico central, manto de
    // eyecta claro y rayos angostos de largo desigual (hasta ≈ 12 radios), más tenues cuanto más lejos
    float yRay = 0.0, yEj = 0.0;
    if (uCraters >= 0.5 && uOcean <= 0.0 && uKind == 0) {
      for (int k = 0; k < 5; k++) {
        vec3 hk = hash3(vec3(float(k), uSeed, 21.0));
        vec3 ck = normalize(hash3(vec3(float(k) + 3.7, uSeed, 23.0)) * 2.0 - 1.0);
        float rk = 0.012 + 0.028 * hk.x * hk.x;
        float cd = dot(p, ck);
        if (cd < cos(min(1.4, rk * 13.0))) continue;   // rendimiento: fuera del alcance de sus rayos
        float dk = acos(clamp(cd, -1.0, 1.0)), t = dk / rk;
        vec3 e1 = normalize(cross(ck, vec3(0.31, 0.95, 0.17))), e2 = cross(ck, e1);
        vec3 tq = p - ck * cd;
        float az = atan(dot(tq, e2), dot(tq, e1));
        vec2 cs2 = vec2(cos(az), sin(az));
        float n1 = snoise(vec3(cs2 * 5.0, hk.y * 50.0)), n2 = snoise(vec3(cs2 * 17.0, hk.z * 50.0 + 3.0)), n3 = snoise(vec3(cs2 * 2.5, hk.x * 50.0 + 7.0));
        float len = 4.0 + 8.0 * (0.5 + 0.5 * n3);
        float ray = smoothstep(0.25, 0.8, n1 * 0.55 + n2 * 0.45) * smoothstep(1.0, 1.4, t) * exp(-(t - 1.0) / len * 2.2) * (1.0 - smoothstep(len * 0.6, len, t));
        yRay += ray * (0.6 + 0.4 * hk.z);
        yEj += (1.0 - smoothstep(1.0, 2.3 + 0.5 * n2, t)) * (t < 1.0 ? 0.55 : 1.0);
        if (t < 1.25) {
          float hb = t < 1.0 ? -0.36 * (1.0 - t * t) + 0.1 * exp(-t * t * 60.0) : 0.0;
          hb += 0.07 * exp(-pow((t - 1.0) * 7.0, 2.0));
          hN += hb * rk; h += hb * rk;
        }
      }
    }
    // detalle fino que aparece sólo cuando la pantalla lo resuelve (cerca o con el telescopio): cráteres chicos y rugosidad.
    // Dos escalas más, cada una cuando un píxel es más chico que sus cráteres (sin ruido de muestreo)
    float px = length(fwidth(p));
    float wD = 1.0 - smoothstep(0.0006, 0.0025, px);
    float wD2 = uDetail >= 4.0 ? 1.0 - smoothstep(0.003, 0.009, px) : 0.0;
    float fineCol = 0.0, hFine = 0.0, hFineN = 0.0;
    if (wD2 > 0.001) {
      vec3 g5 = vec3(0.0);
      vec3 c5 = craters(sp + 5.0, 55.0, min(0.95, 0.55 * uCraters * creg), 0.0, g5);
      float k5 = wD2 * 0.8 * uCraters;
      h += c5.x / 55.0 * k5; gCr += g5 * k5; g4 += g5 * k5;
      fineCol += wD2 * c5.y * 0.3 * uCraters;
    }
    if (wD > 0.001) {
      vec3 g6 = vec3(0.0);
      vec3 c4 = craters(sp + 11.0, 90.0, min(0.9, 0.45 * uCraters * creg), 0.0, g6);
      float fine = fbm(sp * 120.0, 2);
      hFine = wD * (fine * 0.0006 + c4.x / 90.0 * 0.6 * uCraters);
      h += hFine; hFineN = wD * fine * 0.0006; hN += hFineN; gCr += g6 * wD * 0.6 * uCraters; g4 += g6 * wD * 0.6 * uCraters;
      fineCol += wD * (fine * 0.05 + c4.y * 0.25 * uCraters);
    }
    col = mix(uC2, uC0, smoothstep(-0.35, 0.25, big));
    col = mix(col, uC1, smoothstep(0.0, 0.6, rel + big * 0.3) * 0.6);
    col = mix(col, uC2 * mix(0.78, 0.95, smoothstep(-0.3, 0.3, fbm(sp * 9.0, 3))), mare * 0.85);
    col = mix(col, uC3, clamp(ej * 0.7 * kMare, 0.0, 0.45));
    col *= 0.94 + 0.12 * smoothstep(-0.004, 0.004, h);   // el color apenas cambia con la altura: los cráteres se leen por el relieve
#ifdef ICE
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
      h += (ridges * 0.0012 - lines * 0.0006) * uLineae; hN += (ridges * 0.0012 - lines * 0.0006) * uLineae;
      float southK = smoothstep(-0.82, -0.95, p.y) * uSouth;
      float stripes = smoothstep(0.75, 0.95, sin(atan(p.z, p.x) * 2.0 + p.y * 40.0 + fbm(sp * 6.0, 3) * 2.0)) * southK;
      col = mix(col, uC3, stripes * 0.9 + southK * 0.25);
      h -= stripes * 0.0015; hN -= stripes * 0.0015;
    }
#endif
    // meteorización espacial: el terreno maduro se oscurece y enrojece, el fresco queda más claro y azulado; manchas
    // finas de albedo, rayos claros de los cráteres jóvenes y el detalle fino cuando se resuelve
    col *= 0.93 + 0.14 * smoothstep(-0.5, 0.5, fbm(sp * 22.0, 2));
    col *= mix(vec3(1.0), vec3(0.95, 0.985, 1.05), smoothstep(0.15, 0.7, snoise(sp * 3.0 + 5.0) * 0.5) * 0.8);
    col = mix(col, uC3 * 1.08, clamp(rays, 0.0, 1.0) * 0.45);
    col = mix(col, uC3 * 1.12, clamp(yRay, 0.0, 1.0) * 0.5 + clamp(yEj, 0.0, 1.0) * 0.4);
    col *= 1.0 + fineCol;
#else
    // la Tierra: todo sale de los mapas; sólo el grano fino de cerca
    float wD = 1.0 - smoothstep(0.0006, 0.0025, pxW);
    float fineCol = wD > 0.001 ? wD * fbm(sp * 120.0, 2) * 0.05 : 0.0;
#endif
#ifndef EARTH
#ifdef MAPS
    if (uMaps > 1.5) {
      // la Luna: color real (LRO WAC) y elevación real (LOLA, de −9 a +11 km). De cerca, donde el mapa (≈ 2,7 km por
      // píxel en color, 7,6 km en elevación) se vería blando, el relieve suma los cráteres chicos procedurales y el color
      // un grano fino: el regolito tiene cráteres a todas las escalas
      vec2 uv = mapUV(p);
      float wM = 1.0 - smoothstep(0.0006, 0.002, length(fwidth(p)));
      float hProc = h;
      // el mapa está normalizado para verse: uMapK lo lleva a la reflectancia real (Luna ≈ 12 %; Encélado, casi todo)
      vec4 mc = mapTexHQ(uDay, uv, wM);
      vec3 procCol = col;
      col = mc.rgb * uMapK;
      // cobertura parcial (Voyager sólo vio el hemisferio sur de Tritón y de las lunas de Urano): el resto, procedural
      float cov = uPartial > 0.5 ? smoothstep(0.2, 0.8, mc.a) : 1.0;
      col = mix(procCol, col, cov);
      if (wM > 0.01) col *= mix(1.0, 0.86 + 0.28 * (fbm(p * 900.0, 4) * 0.5 + 0.5), wM);
      // la elevación tiene menos píxeles (1440 × 720): se agranda antes que el color y pasa a cúbica antes (reducida, la
      // cúbica sin mipmaps produce aliasing: escalones en el terminador)
      float wT = 1.0 - smoothstep(0.0025, 0.006, length(fwidth(p)));
      float topoKm = uTopoOn > 0.5 ? mapTexHQ(uTopo, uv, wT).r * uTopoSpan + uTopoMin : 0.0;
      // pendiente por diferencias centrales en el mapa (un píxel a cada lado): normal suave en cada píxel de pantalla.
      // Con las derivadas de pantalla (constantes en bloques de 2 × 2) la luz rasante mostraba escalones
      if (uTopoOn < 0.5) {
        // sin mapa de elevación: el relieve de las fotos (la luz quedó en el mosaico) y sólo el detalle fino procedural
        mapPert = vec3(0.0);
      } else if (uSlopeOn > 0.5) {
        // rendimiento: la pendiente viene precalculada (moonSlopeTexture) en una lectura, no en cuatro
        vec2 gg = (mapTexHQ(uSlope, uv, wT).rg - 0.5) * 2.0 * SLOPE_MAX;
        mapPert = -(gg.x * normalize(vEastW) + gg.y * normalize(vNorthW)) * uBump;
      } else {
        float EU = uTopoTexel.x, EV = uTopoTexel.y;
        float hE = mapTexHQ(uTopo, uv + vec2(EU, 0.0), wT).r, hW = mapTexHQ(uTopo, uv - vec2(EU, 0.0), wT).r;
        float hN = mapTexHQ(uTopo, uv + vec2(0.0, EV), wT).r, hS = mapTexHQ(uTopo, uv - vec2(0.0, EV), wT).r;
        float gE = (hE - hW) * uTopoSpan / uRkm / (4.0 * 3.14159265 * EU * max(0.05, cos(lat)));
        float gN = (hN - hS) * uTopoSpan / uRkm / (2.0 * 3.14159265 * EV);
        mapPert = -(gE * normalize(vEastW) + gN * normalize(vNorthW)) * uBump;
      }
      hHor = topoKm / uRkm;
      // sólo el detalle procedural va por derivadas de pantalla (de cerca); donde falta el mapa, el relieve procedural
      h = mix(hProc, uTopoOn > 0.5 ? hProc * 0.35 * wM : hFine, cov);
      if (uTopoOn > 0.5) { float kk = mix(1.0, 0.35 * wM, cov); hN *= kk; gCr *= kk; }
      else { hN = mix(hN, hFineN, cov); gCr = mix(gCr, g4, cov); }
    }
#endif
#else
    {
      // mapas reales: color del día, máscara de agua y luces nocturnas; el relieve fino sólo en tierra
      vec2 uv = mapUV(p);
      // cerca (un píxel de pantalla más chico que uno del mapa): interpolación cúbica y detalle fino sobre el color
      float wM = 1.0 - smoothstep(0.0008, 0.0025, length(fwidth(p)));
      col = mapTexHQ(uDay, uv, wM).rgb;
      water = smoothstep(0.35, 0.65, mapTex(uWater, uv).r);
      // contraste local (máscara de enfoque contra el mismo mapa ≈ 6 veces más borroso): el mosaico es blando y desde la
      // órbita los cauces, las sierras y las costas se veían embarrados; así el suelo se lee nítido sin cambiar el color
      // medio de cada región. En el mar casi nada (el ruido de la compresión saldría como granulado)
      {
        vec3 cB = mapTexBlur(uDay, uv, 6.0).rgb;
        float lu = dot(col, vec3(0.2126, 0.7152, 0.0722)), luB = dot(cB, vec3(0.2126, 0.7152, 0.0722));
        float kU = mix(1.75, 1.15, water);
        col *= clamp((luB + (lu - luB) * kU) / max(lu, 1e-4), 0.55, 1.7);
        col = max(vec3(0.0), mix(vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), col, mix(1.12, 1.05, water)));
      }
      // los desiertos del mosaico (Sahara, Arabia) están cerca del blanco: con el sol alto quedaban en el hombro del mapeo
      // de tonos, casi blancos y sin modelado. Se comprimen las arenas claras y saturadas (no el hielo, que es neutro)
      {
        float lu = dot(col, vec3(0.2126, 0.7152, 0.0722)), mx = max(col.r, max(col.g, col.b));
        float sat = (mx - min(col.r, min(col.g, col.b))) / max(mx, 1e-4);
        col *= 1.0 - 0.3 * smoothstep(0.18, 0.5, lu) * smoothstep(0.12, 0.35, sat) * (1.0 - water);
      }
      if (wM > 0.01) col *= mix(1.0, 0.82 + 0.36 * (fbm(p * 700.0, 4) * 0.5 + 0.5), wM * (1.0 - water));
      // relieve: elevación real (0–1 ≈ 0–8,8 km). La pendiente, por diferencias centrales en el mapa (estable: con las
      // derivadas de pantalla salían bloques de 2 × 2), exagerada para que las cordilleras se lean con el sol bajo como
      // desde la órbita (la luz del mosaico ya trae el sombreado de media mañana); de cerca, rugosidad fina por pantalla
      float topo = mapTexHQ(uTopo, uv, wM).r;
      {
        float EU = uTopoTexel.x * 1.5, EV = uTopoTexel.y * 1.5;
        float hE = mapTex(uTopo, uv + vec2(EU, 0.0)).r, hW = mapTex(uTopo, uv - vec2(EU, 0.0)).r;
        float hN = mapTex(uTopo, uv + vec2(0.0, EV)).r, hS = mapTex(uTopo, uv - vec2(0.0, EV)).r;
        float gE = (hE - hW) * 8.8 / uRkm / (4.0 * 3.14159265 * EU * max(0.05, cos(lat)));
        float gN = (hN - hS) * 8.8 / uRkm / (2.0 * 3.14159265 * EV);
        mapPert = -(gE * normalize(vEastW) + gN * normalize(vNorthW)) * 3.0 * uBump * (1.0 - water);
      }
      hHor = topo * 0.00138 * (1.0 - water);
      h = fineCol * 0.0004 * (0.3 + 2.0 * topo) * (1.0 - water);
      // luces de ciudades: sodio y LED, más cálidas las tenues
      float li = mapTex(uLights, uv).r;
      // de cerca el mapa (≈ 10 km por píxel) se vería en manchas: se desgrana en núcleos y puntos sueltos
      float pxL = length(fwidth(p));
      // (cada octava sólo cuando su período pasa de ≈ 3 px: si no, el grano sale como sal y pimienta)
      float wL = 1.0 - smoothstep(0.1, 0.3, pxL * 1400.0);
      if (wL > 0.001 && li > 0.004) {
        float w2 = 1.0 - smoothstep(0.1, 0.3, pxL * 4200.0);
        float g1 = snoise(p * 1400.0) * 0.5 + 0.5, g2 = mix(0.5, snoise(p * 4200.0 + 7.0) * 0.5 + 0.5, w2);
        // (a medias: del todo, las manchas urbanas se partían en puntos sueltos, como estrellas sobre el suelo)
        li *= mix(1.0, 1.7 * smoothstep(0.42, 0.8, g1 * 0.6 + g2 * 0.4) + 0.12, wL * 0.5);
      }
      emit = vec3(1.0, 0.72, 0.42) * li * li * 0.9 + vec3(1.0, 0.86, 0.66) * li * 0.25;
      // halo: el mismo mapa varios niveles de mip más borroso (la bruma difunde la luz de las ciudades grandes)
      float liB = textureLod(uLights, uv, log2(max(1.0, length(fwidth(uv)) * 4096.0)) + 3.0).r;
      emit += vec3(1.0, 0.6, 0.3) * liB * 0.22;
    }
#endif
#ifndef EARTH
#ifdef OCEAN
    if (uOcean > 0.0) {
      // continentes del ruido de gran escala; el nivel del mar deja cubierta la fracción pedida
      float elev = big * 0.9 + rel * 0.6 + fbm(sp * 9.0, 3) * 0.12;
      float lvl = (uOcean - 0.5) * 0.75;
      water = 1.0 - smoothstep(lvl - 0.006, lvl + 0.012, elev);
      float alt = clamp((elev - lvl) / 0.55, 0.0, 1.0);
      // cinturones desérticos subtropicales (≈ 25°) y algo de azar
      float arid = smoothstep(0.32, 0.05, abs(abs(lat) - 0.45)) * smoothstep(-0.15, 0.3, fbm(sp * 3.0 + 9.0, 4));
      vec3 land = mix(uC0, uC1, clamp(arid + alt * 0.25, 0.0, 1.0));
      land = mix(land, uC2, smoothstep(0.35, 0.7, alt) * 0.55);
      land = mix(land, uC3, smoothstep(0.78, 0.95, alt) * 0.8);
      land *= 0.88 + 0.24 * fbm(sp * 28.0, 3);
      // plataforma continental más clara, fondo más oscuro
      vec3 sea = uOceanCol * (0.7 + 0.7 * smoothstep(lvl - 0.1, lvl, elev));
      col = mix(land, sea, water);
      h *= 1.0 - water; hN *= 1.0 - water; gCr *= 1.0 - water;
    }
#endif
#ifdef GLOW
    if (uGlow > 0.0) {
      // lava: una red de grietas incandescentes y lagos en las regiones bajas (emiten también de noche)
      float crack = ridged(sp * 5.0, 5);
      float hot = smoothstep(0.62, 0.86, crack) * 0.9 + (1.0 - smoothstep(-0.45, -0.15, big)) * 0.8;
      emit = uGlow * vec3(1.0, 0.33, 0.07) * clamp(hot, 0.0, 1.0) * (0.75 + 0.25 * fbm(sp * 40.0, 2));
      col *= 1.0 - 0.6 * clamp(hot, 0.0, 1.0);
    }
#endif
#endif
    // casquetes polares (sólo en los mundos que los tienen: el ruido del borde no se calcula en los demás)
#ifdef CAPS
    if (uCaps < 1.5) {
      // borde irregular y escarcha en manchas (se junta en el fondo de los cráteres y en las laderas frías): sin esto el
      // casquete era un disco blanco recortado que parecía un error
      float capEdge = uCaps + 0.05 * fbm(sp * 9.0, 4) + 0.02 * snoise(sp * 30.0);
      float cap = smoothstep(capEdge - 0.02, capEdge + 0.05, abs(p.y));
      float patchy = smoothstep(-0.4, 0.5, fbm(sp * 14.0 + 2.0, 3) - h * 120.0);
      cap *= mix(patchy, 1.0, smoothstep(capEdge + 0.04, capEdge + 0.12, abs(p.y)));
      col = mix(col, vec3(0.8, 0.8, 0.8) * (0.92 + 0.08 * patchy), cap * 0.72);
      water *= 1.0 - cap;
    }
#endif
#ifdef EARTH
    {
      // nubes reales (mapa de la NASA), con una deriva lenta hacia el este; de cerca, donde el mapa (≈ 10 km por
      // píxel) se vería blando, se les suma textura fina: cúmulos y bordes deshilachados
      // el mapa trae un velo tenue en casi todo el globo: se recorta abajo para que el aire limpio se vea limpio.
      // Paralaje: la capa está a ≈ 9 km; se lee donde el rayo visual la cruza (hacia el limbo, las nubes se separan de
      // su sombra en el suelo)
      vec3 Vo = normalize(uCamObj - p);
      vec3 pc = normalize(p + Vo * (9.0 / uRkm) / max(0.08, dot(p, Vo)));
      vec2 uvc = mapUV(pc) + vec2(uTime * 0.05, 0.0);
      float aD = uTime * 0.05 * 6.2831853, ca = cos(aD), sa = sin(aD);
      vec3 pr = vec3(pc.x * ca + pc.z * sa, pc.y, pc.z * ca - pc.x * sa);   // el marco de la capa de nubes (deriva)
      // de cerca el mapa (≈ 10 km por píxel) se agranda: la lectura se tuerce con un flujo de ruido de pocos píxeles
      // del mapa (remolinos y jirones que siguen el viento), así los bordes salen deshilachados y no borrosos
      float wW = (1.0 - smoothstep(0.0006, 0.003, pxW)) * step(0.5, uDetail);
      vec2 uvr = uvc;
      if (wW > 0.01) {
        vec3 q1 = pr * vec3(150.0, 260.0, 150.0) + uSeed;
        vec2 fl = vec2(snoise(q1), snoise(q1 + 31.7)) + 0.45 * vec2(snoise(pr * 470.0 + 5.1), snoise(pr * 470.0 + 12.3));
        uvr += fl * wW * vec2(1.6 / max(0.2, cos(lat)), 1.0) / 4096.0;
      }
      float raw = mapTexHQ(uClouds2, uvr, 1.0 - smoothstep(0.0008, 0.0025, length(fwidth(p)))).r;
      // cobertura: el mapa guarda los velos (cirros, bordes de los frentes, calles de nubes) en grises de 0,1–0,3; con un
      // umbral lineal quedaban invisibles y sólo se veían los corazones blancos sueltos («bolitas de algodón»). La curva
      // levanta los grises (los velos se ven semitransparentes) y deja limpio el aire realmente despejado
      raw = cloudCov(raw);
      cloud = smoothstep(0.02, 0.8, raw);
      // detalle: el mapa sólo da las masas (de cerca, manchas blandas). Se les suma estructura procedural que viaja con
      // ellas: bordes erosionados en jirones estirados por el viento, topes ondulados en las masas espesas y, de más
      // cerca, campos de cúmulos (ruido «abultado»). Cada octava se apaga cuando su período baja de ≈ 2 px (sin ruido de
      // muestreo): a cualquier distancia se ve sólo el detalle que la pantalla resuelve
      float cDet = 0.0, cEr = 0.0, cBil = 0.0, hC = 0.0, pxC = pxW;
      if (raw > 0.012 && uDetail > 0.0) {
        // flujo: el ruido se tuerce con un campo de baja frecuencia (remolinos y jirones estirados por el viento)
        float wq = snoise(pr * 22.0 + uSeed), wq2 = snoise(pr * 61.0 + uSeed + 4.1);
        vec3 qq = pr + vec3(wq, wq * 0.4, -wq) * 0.01 + vec3(-wq2, wq2 * 0.5, wq2) * 0.0035;
        float amp = 0.5, ae = 0.5, fo = 55.0;
        for (int i = 0; i < 6; i++) {
          if (float(i) >= uDetail) break;
          // (cada octava entra recién cuando su grano mide ≥ 5 px: con 2–3 px salía como sal sobre las masas)
          float fw = 1.0 - smoothstep(0.05, 0.2, pxC * fo);
          if (fw < 0.01) break;
          float nz = snoise(qq * fo * vec3(1.0, 1.7, 1.0) + float(i) * 7.3);
          cDet += amp * fw * (i < 2 ? nz : 0.6 - 1.4 * abs(nz));   // las altas, abultadas (coliflor de los cúmulos)
          if (i >= 2) cBil += amp * fw * (0.55 - 1.4 * abs(nz));       // celdas de cúmulos (para la cobertura)
          // la erosión con todas las octavas (decae más despacio): el contorno es fractal a cualquier distancia, sin el
          // borde liso de «bolita de algodón» que deja el mapa agrandado
          cEr += ae * fw * nz;
          amp *= 0.5; ae *= 0.64; fo *= 2.13;
        }
        // erosión en los bordes y los velos (jirones), nada en el corazón de las masas: ahí el detalle es relieve y
        // brillo. (Con la erosión adentro salían agujeros redondos que dejaban ver la sombra de la masa: manchas azules)
        float edgeK = 1.0 - smoothstep(0.2, 0.65, raw);
        // campos de cúmulos: donde la capa no es espesa, la cobertura se parte en celdas (copos con claros entre ellos)
        float cellK = 1.0 - smoothstep(0.35, 0.85, raw);
        // estrías de los cirros: ruido muy estirado a lo largo del flujo (las «calles» y los jirones de los frentes), sólo
        // en los velos; se ve desde lejos (período de cientos de km) y le da a la capa estructura de fibras y no de manchas
        float fib = 0.0;
        { float fwF = 1.0 - smoothstep(0.05, 0.2, pxC * 90.0);
          if (fwF > 0.01) { vec3 qf = qq * vec3(30.0, 90.0, 30.0) + vec3(wq * 1.4, 0.0, -wq * 1.4); fib = (snoise(qf) * 0.65 + snoise(qf * 2.3 + 3.1) * 0.35) * fwF; } }
        // (las celdas de cúmulos, a media fuerza: enteras partían la capa en copos sueltos con granulado de sal)
        float dens = raw + cEr * 0.22 * edgeK * min(1.0, raw * 5.0) + cDet * 0.05 + cBil * 0.5 * cellK * min(1.0, raw * 4.0)
                   + fib * 0.22 * edgeK * min(1.0, raw * 3.0);
        // umbral ancho: borde blando (los jirones se desvanecen en velo) en vez del recorte duro de copos sueltos
        cloud = smoothstep(0.03, 0.7, dens);
        // abolladura de los topes (km → radios); la forma grande ya la da la pendiente del mapa (cloudPert)
        hC = (cDet + cBil * 0.8) * (0.7 + 1.2 * smoothstep(0.2, 0.6, raw)) / uRkm;   // (más alto, con el sol bajo los corazones quedaban en facetas oscuras)
      }
      // volumen: la altura de los topes crece con el espesor (cúmulos y yunques más altos que los velos); su pendiente
      // inclina la normal de la nube, y con el sol bajo cada masa tiene su lado iluminado y su lado en sombra
      if (cloud > 0.01) {
        float EC = 2.5 / 4096.0;
        float cE = cloudCov(mapTex(uClouds2, uvc + vec2(EC, 0.0)).r), cN = cloudCov(mapTex(uClouds2, uvc + vec2(0.0, EC * 2.0)).r);
        float gE = (cE - raw) * 7.0 / uRkm / (6.2831853 * EC * max(0.05, cos(lat))), gN = (cN - raw) * 7.0 / uRkm / (3.14159265 * EC * 2.0);
        cloudPert = -(gE * normalize(vEastW) + gN * normalize(vNorthW)) * 1.3;
      }
      // opacidad: los velos y bordes dejan ver el suelo (el mar azul a través de los cirros); las masas espesas, casi opacas
      cloudA = cloud * mix(0.45, 0.97, smoothstep(0.08, 0.5, raw));
      cloudThick = raw; cloudH = hC; cloudDet = cDet;
      h *= 1.0 - cloud;
      emit *= 1.0 - 0.75 * cloud;   // las nubes tapan las luces (las difunden: queda un resplandor)
    }
#else
#ifdef CLOUDS
    if (uClouds > 0.0) {
      // nubes: remolinos deformados por el viento, más en el ecuador y en las latitudes medias (frentes), menos en
      // los subtrópicos; tapan el relieve y el brillo del mar
      vec3 cp = vec3(p.x, p.y * 1.7, p.z) * 2.6 + vec3(uSeed * 2.0, 0.0, uTime * 0.3);
      vec3 wv = vec3(fbm(cp * 0.8, 3), fbm(cp * 0.8 + 5.2, 3), fbm(cp * 0.8 + 9.7, 3));
      float cn = fbm(cp + wv * 1.6, 6) + 0.18 * cos(lat * 6.0) - 0.08 * smoothstep(0.2, 0.0, abs(abs(lat) - 0.45));
      // bordes deshilachados y espesor variable: velos finos además de las masas densas
      float wisp = fbm(cp * 4.0 + wv * 3.0, 4);
      // con mapas reales (la Tierra) bordes más suaves y más velos: las masas blancas recortadas parecían algodón
      cloud = smoothstep(0.36 - uClouds * 0.5, 0.75 - uClouds * 0.5, cn + wisp * 0.25) * (0.55 + 0.45 * smoothstep(-0.2, 0.4, wisp));
      col = mix(col, uCloudCol, cloud * 0.9);
      h *= 1.0 - cloud; hN *= 1.0 - cloud; gCr *= 1.0 - cloud;
      emit *= 1.0 - 0.75 * cloud;   // las nubes tapan las luces (las difunden: queda un resplandor)
    }
#endif
#endif
  }
#endif
#endif
#ifdef EARTH
  hN = h;
#else
  {
    // pendiente de los cráteres (analítica, en el marco del cuerpo) llevada a la base este-norte del mundo
    float lo = atan(-p.z, p.x);
    vec3 eO = vec3(-sin(lo), 0.0, -cos(lo)), nO = vec3(-sin(lat) * cos(lo), cos(lat), sin(lat) * sin(lo));
    mapPert -= (dot(gCr, eO) * normalize(vEastW) + dot(gCr, nO) * normalize(vNorthW)) * uBump;
  }
#endif
  vec3 ng = normalize(vNw), n = normalize(ng + mapPert);
  if (uBump > 0.0) n = bumpNormal(n, hN * vScale, uBump);   // el resto del relieve, por derivadas: altura en unidades de la escena
  vec3 L = normalize(uSun), V = normalize(cameraPosition - vPw);
  float ndl = dot(n, L), ndv = max(0.0, dot(ng, V));
  float diff; vec3 extra = vec3(0.0);
#ifdef GAS
  {
    // limbo oscurecido (Minnaert): las zonas (nubes altas y claras) se oscurecen menos hacia el borde que los cinturones
    float nl = max(0.0, dot(ng, L));
    diff = pow(nl, 0.9) * pow(max(ndv, 1e-3), mix(0.5, 0.3, zone)) + 0.04 * smoothstep(-0.15, 0.1, dot(ng, L));
  }
#else
  {
    // regolito: Lommel-Seeliger mezclado con Lambert según la fase (disco "plano" cerca de la oposición, como la Luna
    // llena) y oleada de oposición por ocultamiento de sombras; el hielo, más lambertiano, con un terminador apenas
    // suavizado (luz que se difunde en la capa) y un brillo especular débil
    float mu0 = max(0.0, uKind == 1 ? (ndl + 0.05) / 1.05 : ndl), mu = max(0.02, dot(n, V));
    float g = acos(clamp(dot(L, V), -1.0, 1.0));
    float Lk = (uKind == 1 ? 0.5 : 1.0) * mix(1.0, 0.25, smoothstep(0.0, 2.4, g));
#ifdef EARTH
    // la Tierra (vegetación, suelos, arena) es casi lambertiana: sin esto el disco de día se veía plano, como un mapa pegado
    Lk *= 0.2;
#endif
    diff = mu0 * (2.0 * Lk / (mu0 + mu) + (1.0 - Lk)) * 0.75;   // ≈ mismo brillo medio del disco que el Lambert anterior
    diff *= 1.0 + (uKind == 1 ? 0.2 : 0.35) * exp(-g / 0.07);
    if (uKind == 1) extra = uSunCol * pow(max(0.0, dot(normalize(mix(ng, n, 0.35)), normalize(L + V))), 60.0) * 0.12 * step(0.0, ndl);
    // autosombra del globo: pasado el terminador el terreno queda detrás del horizonte aunque la pendiente local mire al
    // sol. Sólo lo alto (bordes de cráteres grandes, picos) alcanza a tomar luz, tanto más allá cuanto más se eleva
    // (≈ √(2h) rad). Antes cada microcráter del lado nocturno brillaba: una franja de puntos sueltos junto a la sombra.
    float horizon = smoothstep(-0.035, 0.03, dot(ng, L) + max(max(h, hHor), 0.0) * 8.0);
    diff *= horizon; extra *= horizon;
    if (water > 0.0) {
      // el mar: microfacetas (GGX) con Fresnel de Schlick: el reflejo del sol es una mancha ancha y alargada hacia el
      // limbo, más nítida donde el viento calma (rugosidad variable a gran escala) y tapada por las nubes; además el agua
      // refleja el azul del cielo, cada vez más hacia el borde del disco
      vec3 H = normalize(L + V);
      // oleaje resuelto: trenes de olas largas y mar de fondo (pendientes de ruido en la base este-norte, cada escala sólo
      // cuando la pantalla la resuelve; la que no, se suma a la rugosidad): el reflejo se rompe en vetas como en las
      // fotos desde la órbita, en vez de una mancha blanca lisa
      float wk1 = 1.0 - smoothstep(0.1, 0.4, pxW * 700.0), wk2 = 1.0 - smoothstep(0.1, 0.4, pxW * 2600.0);
      vec2 wv = vec2(0.0);
      if (wk1 > 0.01) { vec3 qw = p * vec3(700.0, 1100.0, 700.0) + uSeed; wv += vec2(snoise(qw), snoise(qw + 17.0)) * 0.06 * wk1; }
      if (wk2 > 0.01) { vec3 qw = p * vec3(2600.0, 3900.0, 2600.0) + uSeed + 5.0; wv += vec2(snoise(qw), snoise(qw + 9.0)) * 0.04 * wk2; }
      vec3 nW = normalize(ng + (wv.x * normalize(vEastW) + wv.y * normalize(vNorthW)) * (1.0 - cloud));
      float nh = max(0.0, dot(nW, H)), nl = max(0.0, dot(ng, L)), nv = max(1e-3, dot(ng, V)), vh = max(0.0, dot(V, H));
      // α: rugosidad del oleaje (Cox y Munk dan pendientes de 0,1–0,25 con 1–10 m/s de viento); calmas y vientos en manchas
      // grandes: el reflejo es un núcleo plateado intenso con un halo que se deshace en las zonas ventosas
      float rough = 0.13 + 0.08 * smoothstep(-0.5, 0.7, snoise(p * 7.0 + uSeed)) + 0.025 * snoise(p * 31.0);
      rough = sqrt(rough * rough + 0.0036 * (1.0 - wk1) + 0.0016 * (1.0 - wk2));   // las olas que no se resuelven, como rugosidad

      float a2 = rough * rough, dd = nh * nh * (a2 - 1.0) + 1.0;
      float D = a2 / (3.14159265 * dd * dd);
      float F = 0.02 + 0.98 * pow(1.0 - vh, 5.0), Fv = 0.02 + 0.98 * pow(1.0 - nv, 5.0);
      float kG = rough * 0.5, G = nv / (nv * (1.0 - kG) + kG) * nl / (nl * (1.0 - kG) + kG);
      float spec = 0.7 * 3.14159265 * D * F * G / (4.0 * nv);   // en las unidades del resto (π × radiancia / irradiancia; ×0,7: el núcleo se quemaba a blanco)
      extra += (uSunCol * spec + uSunCol * uSkyCol * Fv * 3.0 * smoothstep(-0.1, 0.3, dot(ng, L))) * water * (1.0 - max(cloud, cloudA));
      diff = mix(diff, max(0.0, dot(ng, L)) * 0.75, water);   // el agua es lambertiana, sin la oleada de oposición
    }
  }
#endif
  vec3 light = uSunCol * diff;
  vec3 lightC = vec3(0.0);   // luz sobre las nubes de la Tierra (con su propia normal y altura)
  vec3 Lo = normalize(uSunObj);
  // el sol en el espacio estirado donde el elipsoide es la esfera unidad (ahí p es el punto de la superficie y vale la
  // atmósfera analítica)
  vec3 LoS = normalize(vec3(Lo.x, Lo.y / uObl, Lo.z));
#ifdef EARTH
  {
    // sombra de las nubes: la capa está a ≈ 9 km; se mira el mapa en el punto donde el rayo al sol la cruza
    // (desplazado hacia el sol, más cuanto más rasante es la luz); bajo una nube espesa la sombra es más honda
    // (≈ 15 km: algo más alto que la capa real, para que la sombra se separe de su nube aun con el sol bastante alto)
    vec3 ps = normalize(p + Lo * (0.0024 / max(0.08, dot(p, Lo))));
    float rs = cloudCov(mapTex(uClouds2, mapUV(ps) + vec2(uTime * 0.05, 0.0)).r);
    // (la opacidad de la nube que hace sombra, con la misma curva que la que se ve: los velos dan sombras tenues)
    float cs = smoothstep(0.06, 0.62, rs) * mix(0.4, 1.0, smoothstep(0.08, 0.5, rs));
    // por los claros que abre el detalle entre las masas pasa el sol (la sombra viene del mapa, sin ese detalle)
    cs *= 1.0 - clamp(smoothstep(0.06, 0.62, cloudThick) - cloud, 0.0, 1.0);
    float sh = 1.0 - 0.78 * cs;
    light *= sh; extra *= sh * sh;
    // las nubes: difusión con la normal de sus topes, envuelta (la luz se difunde dentro de la nube: el lado en sombra
    // no queda negro) y un poco de brillo hacia adelante a contraluz; se iluminan un poco más allá del terminador
    // del suelo (están más altas) y las finas dejan pasar parte de la luz
    vec3 nC = normalize(ng + cloudPert);
    nC = normalize(mix(nC, bumpNormal(nC, cloudH * vScale, 1.0), 0.6));   // topes abollados por el detalle procedural
    float sC = dot(nC, L);
    // envuelta y suave: la luz se difunde dentro de la nube, ninguna cara de un tope queda negra a pleno día
    float dC = (max(0.0, sC + 0.45) / 1.45 * 0.65 + 0.15 * smoothstep(-0.1, 0.3, dot(ng, L)));
    // las finas dejan ver el gris del fondo y las grietas entre cúmulos quedan en penumbra (luz que se pierde adentro)
    dC *= mix(0.78, 1.0, smoothstep(0.1, 0.7, cloudThick)) * (0.74 + 0.28 * smoothstep(-0.4, 0.35, cloudDet));
    // autosombra (volumen): si hacia el sol la capa se espesa, este tope queda a la sombra de la masa vecina (una
    // lectura del mapa ≈ 25 km hacia el sol); con el sol alto el corrimiento es nulo y no cambia nada
    { float rT = cloudCov(mapTex(uClouds2, mapUV(normalize(p + Lo * 0.004)) + vec2(uTime * 0.05, 0.0)).r);
      dC *= 1.0 - 0.32 * clamp((rT - cloudThick) * 2.5, 0.0, 1.0) * (1.0 - smoothstep(0.55, 0.95, dot(ng, L))); }
    // borde plateado: los velos y los bordes deshilachados (poca agua) dispersan hacia adelante (Mie, gotas de ≈ 10 µm):
    // a contraluz y con el sol bajo se encienden, mientras los corazones espesos quedan en su propio gris
    float fwd = max(0.0, dot(-V, L));
    dC += (0.1 * pow(fwd, 4.0) + 0.5 * pow(fwd, 18.0)) * (1.0 - 0.75 * smoothstep(0.2, 0.75, cloudThick));
    vec3 xc = p * (1.0 + 8.0 / uRkm);
    lightC = uSunCol * dC * exp(-(extinct2(odSun(xc, Lo)) - extinct2(odSun(xc, p))));
  }
#endif
  if (uScat > 0.5) {
    // la luz del sol llega después de atravesar el aire: cerca del terminador el camino es de cientos de km y llega
    // anaranjada o roja. Relativa al sol cenital (el color del mapa ya es la reflectancia vista desde arriba)
    vec3 x0 = p * (1.0 + 0.3 / uRkm);
    vec3 tr = exp(-(extinct2(odSun(x0, LoS)) - extinct2(odSun(x0, p))));
    light *= tr; extra *= tr;
    // luz del cielo: de día un poco de azul desde arriba y, pasado el terminador, el resplandor del crepúsculo que
    // todavía ilumina el suelo (se apaga unos 15° más allá)
    float s = dot(ng, L);
    light += uSunCol * uSkyCol * smoothstep(-0.2, 0.04, s) * (1.0 - 0.6 * smoothstep(0.04, 0.5, s));
  } else if (uAtmoK > 0.0) {
    // atmósfera sin dispersión calculada: la luz rasante del terminador llega enrojecida y más allá queda una franja
    // de crepúsculo
    float s = dot(ng, L);
    light *= mix(vec3(1.0), vec3(1.0, 0.72, 0.5), (1.0 - smoothstep(0.0, 0.25, s)) * min(1.0, uAtmoK) * 0.6);
    light += uSunCol * uAtmo * smoothstep(-0.14, 0.0, s) * (1.0 - smoothstep(0.0, 0.2, s)) * uAtmoK * 0.035;
  }
#ifdef RINGS
  if (uRingK > 0.0) {
    // sombra de los anillos: el rayo hacia el sol cruza el plano del anillo (y = 0 del cuerpo); la luz que pasa es la
    // transmisión del anillo en esa dirección (más opaco cuanto más rasante)
    vec3 pE = vec3(p.x, p.y * uObl, p.z);   // el punto sobre el elipsoide (achatado)
    if (abs(Lo.y) > 1e-4) { float tt = -pE.y / Lo.y; if (tt > 0.0) { vec3 q = pE + tt * Lo; float rt = ringTrans(length(q.xz), abs(Lo.y), 0.004); light *= rt; extra *= rt; lightC *= rt; } }
    // luz de los anillos sobre el globo: el hemisferio que mira la cara iluminada recibe su brillo (en las fotos de
    // Cassini el lado nocturno de Saturno se ve claramente alumbrado así); el otro, la luz que los atraviesa, más tenue.
    // Crece hacia el polo (desde el ecuador los anillos se ven de canto)
    float rside = pE.y * sign(Lo.y);
    light += uSunCol * uRingK * sqrt(abs(Lo.y)) * (0.11 * smoothstep(-0.02, 0.55, rside) + 0.035 * smoothstep(-0.02, 0.55, -rside));
  }
#endif
  vec3 amb = uFillCol * max(0.0, dot(ng, normalize(uFillDir))) + vec3(0.006);
  light += amb;
#ifdef EARTH
  {
    // las luces se ven de noche (de día, el sol las tapa), con un halo tenue (el mismo mapa más borroso: el aire y la
    // bruma difunden la luz de las ciudades grandes)
    emit *= smoothstep(0.1, -0.14, dot(ng, L));
    // la luz del cielo sobre los topes: azul de día; en el crepúsculo el cielo que los alumbra ya está rojizo y tenue
    // (con el azul de día los velos cerca del terminador salían magenta: rojo del sol rasante + azul del cielo)
    float sC2 = dot(ng, L);
    lightC += amb + uSunCol * mix(vec3(0.05, 0.025, 0.015), uSkyCol * 0.6, smoothstep(-0.02, 0.2, sC2)) * smoothstep(-0.2, 0.0, sC2);
    vec3 ground = col * light + extra + emit;
    // albedo de la nube según su espesor: los velos, grises; los yunques y frentes espesos, casi blancos
    vec3 cloudRad = uCloudCol * lightC * mix(0.58, 0.8, smoothstep(0.2, 0.8, cloudThick));
    gl_FragColor = vec4(mix(ground, cloudRad + emit * 0.35, cloudA) * PLANET_EXPO, 1.0);
  }
#else
  {
    gl_FragColor = vec4((col * light + extra) * PLANET_EXPO + emit, 1.0);
  }
#endif
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// atmósfera con dispersión simple (Rayleigh y Mie), marchando el rayo visual por la capa y, desde cada muestra, el
// rayo al sol (analítico): limbo azul, velo sobre el disco que lava los colores hacia el borde, terminador anaranjado y
// brillo a contraluz. Todo en el marco del cuerpo (radio 1); coeficientes y alturas de escala de cada cuerpo, por km.
const ATMO_SCAT_FRAG = /* glsl */`
#include <common>
${EXPO_GLSL}
#include <logdepthbuf_pars_fragment>
uniform vec3 uCamObj, uSunObj, uSunI; uniform float uRkm, uTop; uniform int uSteps; uniform float uMS, uAirglow, uViewK, uObl;
varying vec3 vObj; varying vec3 vNw; varying vec3 vPw; varying float vScale;
${ATMO_GLSL}
#ifdef RINGS
uniform float uSeed;
${NOISE}
${RING_GLSL}
#elif defined(AURORA)
${NOISE}
#endif
#ifdef AURORA
uniform vec3 uMagPole; uniform float uAurT, uAurK;
// auroras: cortinas en el óvalo auroral (≈ 67° de latitud geomagnética), del lado de noche, entre ≈ 100 y 350 km: el
// oxígeno da el verde (557,7 nm) abajo y el rojo (630 nm) arriba, con un borde inferior rosado (N₂). Cada cortina es
// una hoja vertical delgada (≈ 10 km) que sigue el óvalo con pliegues a varias escalas; se encuentra donde el rayo la
// cruza (cambio de signo entre muestras) y brilla según el camino dentro de la hoja: de canto (en el limbo) es una
// cinta intensa, de frente un velo tenue. A lo largo de la hoja, rayos verticales finos de altura variable (el brillo
// cambia en la horizontal y casi nada en la vertical); alrededor, el resplandor difuso del óvalo
float aurBase(float mlon, float hemi){
  return 1.17 + 0.035 * snoise(vec3(mlon * 1.6, hemi * 3.0, uAurT * 0.05)) + 0.014 * snoise(vec3(mlon * 6.0, hemi * 7.0, uAurT * 0.09));
}
// emisión por km dentro de una hoja (k: cuál de las cortinas paralelas) a la altura hk
vec3 aurEmit(float mlon, float hk, float hemi, float k){
  float ph = hemi * 3.1 + k * 5.7;
  // rayos: estructura fina a lo largo del óvalo (≈ 5–40 km), que se desliza despacio
  // (dos escalas: haces de ≈ 30–60 km, que se leen de lejos como cortinas rayadas, y rayos finos dentro de cada haz)
  float r0 = 0.5 + 0.5 * snoise(vec3(mlon * 75.0, ph, uAurT * 0.2));
  float r1 = 0.5 + 0.5 * snoise(vec3(mlon * 230.0, ph + 1.0, uAurT * 0.35));
  float r2 = 0.5 + 0.5 * snoise(vec3(mlon * 640.0, ph + 2.0, uAurT * 0.8));
  float rr = r0 * 0.6 + r1 * 0.4;
  float rays = 0.08 + 2.6 * rr * rr * rr * (0.6 + 0.4 * r2);
  // borde inferior neto (≈ 100 km, ondulado) y techo de cada rayo variable: rayos más altos y más bajos
  float base = 98.0 + 10.0 * snoise(vec3(mlon * 40.0, ph, 1.0)) + 4.0 * r2;
  float top = base + 70.0 + 190.0 * rr * (0.6 + 0.4 * snoise(vec3(mlon * 90.0, ph + 4.0, uAurT * 0.15)));
  float x = (hk - base) / max(20.0, top - base);
  // verde del oxígeno abajo (borde inferior neto, techo difuso), rojo del oxígeno arriba y un ribete rosado (N₂) abajo
  float green = smoothstep(-0.03, 0.03, x) * (1.0 - smoothstep(0.15, 1.05, x)) * exp(-max(0.0, x) * 0.9);
  float red = smoothstep(160.0, 240.0, hk) * exp(-max(0.0, hk - 250.0) / 110.0) * (0.3 + 0.7 * rr);
  float pink = exp(-(hk - base + 2.0) * (hk - base + 2.0) / 30.0);
  return vec3(0.10, 1.0, 0.36) * green * rays + vec3(0.8, 0.1, 0.38) * red * 0.55 + vec3(0.85, 0.22, 0.6) * pink * 0.3 * rays;
}
vec3 aurora(vec3 o, vec3 d, vec3 L, float tGround){
  float r1 = 1.0 + 92.0 / uRkm, r2 = 1.0 + 380.0 / uRkm;
  vec2 to = sph(o, d, r2);
  if (to.x > to.y || to.y < 0.0) return vec3(0.0);
  vec2 ti = sph(o, d, r1);
  float a = max(to.x, 0.0), b = to.y;
  if (ti.x < ti.y && ti.x > a) b = ti.x;          // hasta la capa de abajo (del lado de la cámara)
  b = min(b, tGround);
  if (b <= a) return vec3(0.0);
  // rechazo barato: el tramo tiene que pasar cerca del óvalo (latitud geomagnética 55–80°)
  float m0 = abs(dot(normalize(o + d * a), uMagPole)), m1 = abs(dot(normalize(o + d * b), uMagPole)), mm = abs(dot(normalize(o + d * (a + b) * 0.5), uMagPole));
  if (max(max(m0, m1), mm) < 0.8) return vec3(0.0);
  vec3 e1 = normalize(cross(uMagPole, vec3(0.31, 0.12, 0.94))), e2 = cross(uMagPole, e1);
  vec3 acc = vec3(0.0);
  const int NA = 26;
  float dt = (b - a) / float(NA), jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float W = 9.0 / uRkm;                            // espesor de una hoja (radios del cuerpo)
  vec3 fPrev = vec3(0.0); float hPrev = 0.0, lonPrev = 0.0; bool have = false;
  for (int i = 0; i <= NA; i++) {
    float t = a + dt * (float(i) + (i == 0 ? 0.0 : jit - 0.5));
    t = clamp(t, a, b);
    vec3 x = o + d * t;
    float rx = length(x), hk = (rx - 1.0) * uRkm;
    vec3 nx = x / rx;
    float sm = dot(nx, uMagPole), hemi = sign(sm), mlat = asin(clamp(abs(sm), 0.0, 1.0));
    float mlon = atan(dot(nx, e2), dot(nx, e1));
    float night = smoothstep(0.12, -0.18, dot(nx, L));
    float c0 = aurBase(mlon, hemi);
    float dl = mlat - c0;
    if (night <= 0.0 || abs(dl) > 0.09) { have = false; continue; }
    // actividad: el óvalo no brilla parejo, se enciende en arcos de cientos a miles de km
    float act = night * (0.35 + 0.65 * smoothstep(-0.45, 0.5, snoise(vec3(mlon * 2.4, hemi * 5.0, uAurT * 0.02)) + 0.3 * snoise(vec3(mlon * 7.0, hemi, 3.0))));
    // tres cortinas paralelas (hacia el polo, más tenues), con pliegues propios de ≈ 20–200 km
    float fo = 0.005 * snoise(vec3(mlon * 22.0, hemi * 2.0, uAurT * 0.2)) + 0.0022 * snoise(vec3(mlon * 75.0, hemi * 4.0, uAurT * 0.45));
    vec3 f = vec3(dl - fo, dl - 0.02 - fo * 1.4 + 0.004 * snoise(vec3(mlon * 30.0, 9.0, uAurT * 0.3)), dl - 0.046 - fo * 0.8);
    // resplandor difuso alrededor de las hojas (aurora difusa y la luz que esparcen)
    float gl = exp(-dl * dl / 0.0009) * smoothstep(95.0, 115.0, hk) * exp(-max(0.0, hk - 120.0) / 60.0);
    acc += vec3(0.1, 1.0, 0.4) * gl * act * dt * uRkm * 0.015;   // (más tenue: de lejos el resplandor se leía como manchas planas)
    if (have) {
      for (int k = 0; k < 3; k++) {
        float f0 = fPrev[k], f1 = f[k];
        if (f0 * f1 > 0.0) continue;
        float s = f0 / (f0 - f1);
        float hc = mix(hPrev, hk, s), lc = abs(lonPrev - mlon) > 1.0 ? mlon : mix(lonPrev, mlon, s);
        // camino dentro de la hoja: espesor / coseno entre el rayo y su normal (≈ la derivada de la latitud a lo largo
        // del rayo por el radio), con tope de canto
        float cs = abs(f1 - f0) / dt * rx;
        float path = W / max(cs, 0.07) * uRkm;
        acc += aurEmit(lc, hc, hemi, float(k)) * path * act * (k == 0 ? 1.0 : k == 1 ? 0.6 : 0.35);
      }
    }
    fPrev = f; hPrev = hk; lonPrev = mlon; have = true;
  }
  return acc * uAurK;
}
#endif
void main(){
  #include <logdepthbuf_fragment>
  // en el espacio estirado (y / uObl) el elipsoide de un gigante achatado es la esfera unidad y la capa, una cáscara
  // esférica: ahí vale todo lo de abajo (la cámara y el sol se estiran igual)
  vec3 o = vec3(uCamObj.x, uCamObj.y / uObl, uCamObj.z);
  // las dos caras: desde afuera, la de adelante; desde adentro de la capa (aerofrenando), la de atrás (el cielo)
  if (!gl_FrontFacing && dot(o, o) > uTop * uTop) discard;
  vec3 d = normalize(vObj * uTop - o);
  vec2 ta = sph(o, d, uTop);
  if (ta.x > ta.y || ta.y < 0.0) discard;
  vec2 tp = sph(o, d, 1.0);
  float t0 = max(ta.x, 0.0), t1 = ta.y;
  bool ground = tp.x < tp.y && tp.x > 0.0;
  if (ground) t1 = min(t1, tp.x);
  vec3 L = normalize(vec3(uSunObj.x, uSunObj.y / uObl, uSunObj.z));
  // muestras apretadas junto al punto del rayo más cercano al planeta (en el limbo, donde está casi todo el aire; si
  // el rayo toca el suelo, junto al suelo): dos tramos con paso cuadrático. Un poco de ruido por píxel en la posición
  // de las muestras borra las bandas que dejarían pocas muestras fijas
  float tm = clamp(-dot(o, d), t0, t1);
  float N = float(uSteps), jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
  vec2 od = vec2(0.0); vec3 sR = vec3(0.0), sM = vec3(0.0);
  // sobre el suelo visto de arriba, la extinción completa (si no, la bruma lavaba el terreno); hacia el horizonte y en
  // el limbo, uViewK (continuo en el borde: el rayo rasante vale lo mismo de los dos lados)
  float kV = ground ? mix(uViewK, 1.0, smoothstep(0.04, 0.35, -dot(normalize(o + d * tp.x), d))) : uViewK;
  for (int i = 0; i < 32; i++) {
    if (i >= uSteps) break;
    float fi = clamp((float(i) + 0.5 + jit * 0.8) / N, 0.0, 1.0);
    float a = abs(1.0 - fi * 2.0), seg = fi < 0.5 ? tm - t0 : t1 - tm;
    float t = fi < 0.5 ? tm - seg * a * a : tm + seg * a * a;
    float dt = seg * 4.0 * a / N;
    vec3 x = o + d * t;
    float hk = max(0.0, (length(x) - 1.0) * uRkm);
    vec2 dd = vec2(exp(-hk / uHR), exp(-hk / uHM)) * dt * uRkm;
    // (uViewK < 1: la luz dispersada se apaga algo menos camino al ojo; con la extinción completa la base del limbo
    // diurno quedaba en una franja parda anaranjada en vez del blanco azulado de las fotos)
    vec3 att = exp(-extinct2((od + dd * 0.5) * kV + odSun(x, L)));
    od += dd;
    sR += att * dd.x; sM += att * dd.y;
  }
  float mu = dot(d, L), g = uMieG;
  float phR = 0.0597 * (1.0 + mu * mu);
  float phM = 0.1194 * ((1.0 - g * g) * (1.0 + mu * mu)) / ((2.0 + g * g) * pow(1.0 + g * g - 2.0 * g * mu, 1.5));
  // dispersión múltiple (aproximada): una parte de la luz ya dispersada vuelve a dispersarse sin dirección preferida;
  // aclara el azul del día y estira el resplandor del crepúsculo hacia el lado nocturno
  vec3 col = uSunI * (sR * uBR * (phR + uMS * 0.0796) + sM * uBM * (phM + uMS * 0.0796));
  // perspectiva aérea sobre el disco: mirando hacia abajo el velo azul (con la capa engrosada para que el limbo se lea)
  // lavaba el contraste y la saturación de todo el suelo; se concentra hacia el borde, donde el camino óptico es largo
  if (ground) { float cv = -dot(normalize(o + d * tp.x), d); col *= mix(1.0, 0.42, smoothstep(0.15, 0.6, cv)); }
  #ifdef RINGS
  // la sombra de los anillos también cae sobre la bruma (si no, la franja en sombra del disco quedaba azulada por el aire
  // que seguía iluminado): se evalúa una vez, donde el rayo pasa más cerca del planeta (o donde toca las nubes)
  {
    vec3 xs = o + d * (ground ? t1 : tm);
    if (abs(L.y) > 1e-4) { float tt = -xs.y / L.y; if (tt > 0.0) { vec3 q = xs + tt * L; col *= mix(1.0, ringTrans(length(q.xz), abs(L.y), 0.004), 0.9); } }
  }
  #endif
  if (uAirglow > 0.0) {
    // resplandor nocturno (airglow, oxígeno a ≈ 90 km): una capa delgada que de frente no se ve y en el limbo del lado
    // de noche se suma a lo largo de cientos de km: la línea verde tenue sobre el borde (fotos desde la ISS). Analítico:
    // el largo de la cuerda del rayo dentro de la cáscara
    float b2 = dot(o, o) - dot(o, d) * dot(o, d);
    float r1 = 1.0 + 86.0 / uRkm, r2 = 1.0 + 98.0 / uRkm;
    float ch = (sqrt(max(0.0, r2 * r2 - b2)) - sqrt(max(0.0, r1 * r1 - b2))) * (ground ? 1.0 : 2.0) * uRkm;
    vec3 xt = o + d * (ground ? tp.x : tm);
    float night = smoothstep(0.05, -0.25, dot(normalize(xt), L));
    col += vec3(0.32, 1.0, 0.45) * ch * 3.2e-5 * night * uAirglow;
  }
  #ifdef AURORA
  if (uAurK > 0.0) col += aurora(o, d, L, ground ? tp.x : 1e9);
  #endif
  vec3 T = exp(-extinct2(od));
  float alpha = clamp(1.0 - dot(T, vec3(0.3333)), 0.0, 1.0);
  gl_FragColor = vec4(col * PLANET_EXPO, alpha);   // mezcla: color propio + lo de atrás × (1 − a), la extinción del aire
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const RING_VERT = /* glsl */`
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vPos;
void main(){
  vPos = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}`;
const RING_FRAG = /* glsl */`
#include <common>
${EXPO_GLSL}
#include <logdepthbuf_pars_fragment>
uniform vec3 uSunObj, uCamObj, uSunCol, uColA, uColB; uniform float uSeed, uObl; uniform vec3 uShine;
varying vec3 vPos;
${NOISE}
${RING_GLSL}
// color de las partículas según la región (Saturno): el C y la división de Cassini, grises y pardos (más polvo y
// material oscuro); el B, crema; el A, algo más gris
vec3 ringCol(float r, float dens){
  if (uRingStyle < 0.5) {
    // (el B, crema pálido; el A, gris frío; el C y la división de Cassini, gris azulado oscuro: polvo y hielo sucio)
    // (Cassini, color natural: el B es el más claro y el más «durazno»; el A, más gris y ≈ 20 % más oscuro; el C, pardo
    // grisáceo y apagado)
    vec3 cC = vec3(0.36, 0.345, 0.335), cB = vec3(0.88, 0.77, 0.61), cK = vec3(0.42, 0.42, 0.43), cA = vec3(0.66, 0.63, 0.585);
    vec3 c = mix(cC, cB * 0.86, smoothstep(1.50, 1.56, r));
    c = mix(c, mix(cB * vec3(1.04, 1.0, 0.93), cB, smoothstep(1.7, 1.85, r)), smoothstep(1.6, 1.7, r));
    c *= 1.0 - 0.1 * smoothstep(1.86, 1.95, r);   // el borde exterior del B, algo más gris antes de Cassini
    c = mix(c, cK, smoothstep(1.945, 1.96, r));
    c = mix(c, cA, smoothstep(2.015, 2.03, r));
    return c;
  }
  return mix(uColA, uColB, smoothstep(0.2, 0.85, dens));
}
void main(){
  #include <logdepthbuf_fragment>
  float r = length(vPos.xz);
  float fw = max(fwidth(r), 1e-5);
  float dens = ringDensity(r, fw);
  if (dens < 0.003) discard;
  float tau = -log(1.0 - dens);
  vec3 Lo = normalize(uSunObj), Vo = normalize(uCamObj - vPos);
  float mu0 = max(abs(Lo.y), 0.01), mu = max(abs(Vo.y), 0.01);
  // sombra del planeta sobre el anillo: cilindro de radio 1 detrás del planeta, con la penumbra del disco del sol
  // (en el espacio estirado, donde el planeta achatado es una esfera: el anillo está en y = 0 y no cambia)
  vec3 LoS = normalize(vec3(Lo.x, Lo.y / uObl, Lo.z));
  float along = dot(vPos, LoS), sh = 1.0;
  if (along < 0.0) sh = smoothstep(0.985, 1.02, length(vPos - along * LoS));
  // ángulo de fase: las partículas grandes de hielo reflejan más hacia atrás (oposición, sombras ocultas); el polvo
  // fino (abundante en los anillos tenues) dispersa hacia adelante: a contraluz el C, la división de Cassini y los
  // bordes se encienden mientras el B, opaco, se apaga
  float ca = dot(Lo, Vo);
  float pB = 0.85 + 0.6 * exp(-acos(clamp(ca, -1.0, 1.0)) / 0.12) + 0.35 * max(0.0, ca);
  float g = 0.72, hg = (1.0 - g * g) / pow(1.0 + g * g + 2.0 * g * ca, 1.5);   // Henyey-Greenstein hacia adelante (−Vo · Lo)
  float dust = 0.15 + 0.85 * (1.0 - smoothstep(0.05, 0.5, dens));
  // capa de partículas (dispersión simple): la cara iluminada refleja; la otra deja pasar la luz difusa, que sale
  // por donde el anillo es tenue (el B se ve oscuro desde abajo y el C claro)
  bool lit = (Lo.y > 0.0) == (Vo.y > 0.0);
  float I;
  if (lit) I = mu0 / (mu0 + mu) * (1.0 - exp(-tau * (1.0 / mu0 + 1.0 / mu)));
  else I = abs(mu - mu0) < 1e-3 ? tau / mu * exp(-tau / mu) : mu0 / (mu - mu0) * (exp(-tau / mu) - exp(-tau / mu0));
  // albedo de los rizos: el B, opaco, no muestra la densidad (está saturado) pero sí cambios de brillo entre anillitos
  // vecinos, de bordes netos; en varias escalas, cada una sólo cuando la pantalla la resuelve
  float alb = 0.13 * rstep(r, 34.0, uSeed + 13.0, fw) + 0.12 * rstep(r, 125.0, uSeed + 17.0, fw)
            + 0.11 * rstep(r, 460.0, uSeed + 11.0, fw) + 0.1 * rstep(r, 1700.0, uSeed + 19.0, fw) + 0.08 * rnz(r, 6000.0, uSeed + 23.0, fw)
            + 0.06 * rnz(r, 21000.0, uSeed + 29.0, fw);
  // (Saturno, más marcado: en las fotos de Cassini el B se ve como cientos de anillitos de brillo distinto)
  vec3 col = ringCol(r, dens) * max(0.2, 1.0 + alb * (uRingStyle < 0.5 ? 1.85 :uRingStyle < 1.5 ? 1.0 : 0.6));
  float alpha = 1.0 - exp(-tau / mu);
  vec3 rad = col * uSunCol * sh * (I * pB * 1.35 + alpha * dust * hg * 0.05);
  // luz del planeta (su lado de día) sobre el anillo: lo que se ve en la cara nocturna cerca del planeta
  rad += col * uShine * alpha * 0.25 / max(1.0, r * r);
  gl_FragColor = vec4(rad * PLANET_EXPO, alpha);   // mezcla premultiplicada: rad + lo de atrás × (1 − alpha)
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

/**
 * Rendimiento: esferas con la subdivisión que pide su tamaño en pantalla. El error de la silueta de un polígono de N lados
 * inscripto es r·(1 − cos(π/N)): se elige el N más chico de la escala que lo deja por debajo de 0,25 px (un planeta de
 * 20 px no necesita 25 600 triángulos). Arriba de ≈ 2 000 px se usa siempre la esfera más densa (la profundidad
 * logarítmica se calcula por vértice y, de cerca, necesita la malla fina). Geometrías compartidas en caché.
 */
const LOD_STEPS = [16, 32, 64, 112, 160];
const lodCache = new Map<string, THREE.SphereGeometry>();
export function sphereLod(radius: number, diamPx: number, maxSeg: number): THREE.SphereGeometry {
  const r = Math.max(1, diamPx / 2);
  const need = PERF.planetLod ? Math.PI / Math.acos(Math.max(-1, 1 - 0.25 / r)) : maxSeg;
  const seg = !PERF.planetLod ? maxSeg : Math.min(maxSeg, LOD_STEPS.find(s => s >= need) ?? maxSeg);
  const key = `${radius}:${seg}`;
  let g = lodCache.get(key);
  if (!g) { g = new THREE.SphereGeometry(radius, seg, Math.max(8, seg >> 1)); lodCache.set(key, g); }
  return g;
}

export interface PlanetVisual {
  mesh: THREE.Mesh;
  /** El material completo del cuerpo y, si tiene, la variante lejana (color medio de la superficie). */
  full: THREE.ShaderMaterial; far: THREE.ShaderMaterial | null;
  /** Tamaño en pantalla (diámetro, px): elige la subdivisión de la esfera y de su atmósfera. */
  setLod(diamPx: number, surfPx?: number): void;
  /** sunDir: dirección del cuerpo a su estrella (mundo) · sunCol: color×intensidad · fill: luz del planeta padre (lunas). */
  update(sunDir: THREE.Vector3, sunCol: THREE.Color, t: number, fillDir?: THREE.Vector3, fillCol?: THREE.Color): void;
}

/**
 * Octavas de detalle procedural de las nubes de la Tierra (0–6; compartido por todos los materiales). Sólo se calculan
 * las que la pantalla resuelve, pero en una GPU integrada con la Tierra llenando la pantalla conviene bajarlo.
 */
const DETAIL_U = { value: 6 };
/** Tiempo (s, real) de las auroras: las cortinas ondulan aunque el reloj de la simulación esté acelerado o quieto. */
const AUR_T = { value: 0 };
/** Brillo de las auroras de la Tierra (emisión por km de camino en la capa); 0 en la calidad baja. */
const AURORA_K = 0.0008, AUR_K = { value: AURORA_K };
export function setPlanetDetail(level: 'baja' | 'media' | 'alta' | 'ultra' | number) {
  DETAIL_U.value = typeof level === 'number' ? Math.max(0, Math.min(6, level)) : { baja: 2, media: 4, alta: 6, ultra: 6 }[level];
  AUR_K.value = DETAIL_U.value >= 4 ? AURORA_K : 0;   // las auroras (14 muestras con ruido por píxel), desde la calidad media
}


/** Intensidad del sol para la dispersión de la atmósfera (ajustada a ojo contra el brillo de la superficie). */
const SCAT_GAIN = 1.9;

/**
 * Parámetros visuales de la atmósfera de cada cuerpo (no los de la física del aerofrenado, en universe/atmosphere.ts):
 * dispersión de Rayleigh (por canal, por km, al nivel de referencia) y su extinción con el ozono; Mie (polvo o neblina:
 * dispersión por canal y extinción), alturas de escala (km), asimetría de Mie, tope de la capa (km) y la parte de
 * dispersión múltiple. La Tierra, con los coeficientes medidos; los demás, por su aspecto y la presión del escenario.
 */
interface AtmoP { bR: RGB; bRe: RGB; bM: RGB; bMe: RGB; hR: number; hM: number; g: number; top: number; ms: number }
const EARTH_BR: RGB = [5.8e-3, 13.5e-3, 33.1e-3];
function atmoParams(b: BodyDef, L: Look): AtmoP | null {
  if (!L.atmo) return null;
  if (L.maps === 'earth') {
    const bO: RGB = [0.65e-3, 1.881e-3, 0.085e-3];   // ozono (columna ≈ 1,9 veces la de Rayleigh, en su altura de escala)
    // (el ozono real está alto, a 15–40 km; acá sigue el perfil de Rayleigh y teñía de rosa la base del limbo diurno: se
    // usa la mitad de su columna)
    return { bR: EARTH_BR, bRe: [EARTH_BR[0] + bO[0] * 0.9, EARTH_BR[1] + bO[1] * 0.9, EARTH_BR[2] + bO[2] * 0.9],
      bM: [4.0e-3, 4.0e-3, 4.0e-3], bMe: [4.4e-3, 4.4e-3, 4.4e-3], hR: 8, hM: 1.2, g: 0.78, top: 100, ms: 0.3 };
  }
  const c = L.atmo, m = Math.max(c[0], c[1], c[2], 1e-6), tint: RGB = [c[0] / m, c[1] / m, c[2] / m];
  const k = L.atmoK;
  const scaleR = (f: number): RGB => [EARTH_BR[0] * f, EARTH_BR[1] * f, EARTH_BR[2] * f];
  if (L.kind === 2) {
    // gaseosos (la «superficie» es el tope de las nubes): neblina del color de la atmósfera sobre un poco de Rayleigh
    // (más en los gigantes de hielo, azules); Venus y Titán, neblinas espesas y altas
    const venus = b.look?.type === 'venus' || b.look?.type === 'cloudy', titan = b.look?.type === 'titan';
    const H = titan ? 45 : venus ? 6 : Math.min(80, Math.max(15, (atmosphereOf(b)?.H ?? 30e3) / 1e3));
    const blue = tint[2] > tint[0] * 1.08;
    const tauR = titan ? 0.04 : blue ? 0.3 * k : 0.06 * k, tauM = (titan ? 1.6 : venus ? 0.5 : 0.18) * k;
    const bR = scaleR(tauR / (EARTH_BR[1] * H));   // Rayleigh con la forma de la Tierra; tauR: profundidad vertical en el verde
    const bM: RGB = [tauM / H * tint[0] * 0.92, tauM / H * tint[1] * 0.92, tauM / H * tint[2] * 0.92];
    const bMe: RGB = [tauM / H, tauM / H, tauM / H];
    return { bR, bRe: bR, bM, bMe, hR: H, hM: H, g: titan ? 0.55 : 0.68, top: H * (titan ? 14 : 12), ms: 0.3 };
  }
  const blue = tint[2] > tint[0] * 1.08;
  if (blue) {
    // aire de tipo terrestre (oceánicos): Rayleigh según el espesor
    const f = k / 0.75;
    return { bR: scaleR(f), bRe: scaleR(f), bM: [3e-3 * f, 3e-3 * f, 3e-3 * f], bMe: [3.4e-3 * f, 3.4e-3 * f, 3.4e-3 * f], hR: 8, hM: 1.2, g: 0.76, top: 100, ms: 0.35 };
  }
  // aire tenue y polvoriento (Marte, desiertos): polvo que dispersa el rojo y absorbe el azul; con el sol bajo el
  // polvo hacia el sol se ve azulado (las partículas desvían el azul hacia adelante), acá queda en el tono del polvo
  const H = Math.min(20, Math.max(6, (b.surface.atmosphere?.scaleHeight ?? 11e3) / 1e3));
  // profundidad óptica del polvo: tenue (Marte despejado ≈ 0,05 visto desde la órbita; la bruma de Ceniza ≈ 0,13): más
  // espesa velaba todo el disco de naranja y borraba los cráteres
  const tauM = Math.min(0.35, 0.04 + 0.3 * k * k), e = tauM / H;
  const bM: RGB = [e * Math.pow(tint[0], 1.4) * 0.95, e * Math.pow(tint[1], 1.4) * 0.95, e * Math.pow(tint[2], 1.4) * 0.95];
  return { bR: scaleR(0.03), bRe: scaleR(0.03), bM, bMe: [e, e, e], hR: H, hM: H, g: 0.68, top: H * 9, ms: 0.4 };
}
/**
 * Achatamiento visual (1 − polar/ecuatorial) de los gaseosos: los del Sol con el valor medido (Júpiter 0,065, Saturno
 * 0,098, Urano 0,023, Neptuno 0,017); los generados, de su rotación con la aproximación de Darwin-Radau para un gigante
 * (f ≈ 0,66 q, q = ω²R³/GM: da 0,10 en Saturno y 0,06 en Júpiter). Los sólidos, esféricos (la Tierra: 0,3 %, no se ve).
 * Sólo lo visual: la física sigue con la esfera del radio ecuatorial.
 */
function oblateness(b: BodyDef, L: Look): number {
  if (L.kind !== 2) return 0;
  const known: Record<string, number> = { jupiter: 0.0649, saturn: 0.0980, uranus: 0.0229, neptune: 0.0171 };
  const k = b.look?.type ? known[b.look.type] : undefined;
  if (k !== undefined) return k;
  const P = Math.abs(b.surface.rotationPeriod ?? 0);
  if (!P || b.surface.tidallyLocked || !(b.mass > 0)) return 0;
  const w = 2 * Math.PI / P, q = w * w * b.radius ** 3 / (6.674e-11 * b.mass);
  return Math.min(0.12, Math.max(0, 0.66 * q));
}

// mapas de la Tierra (NASA, dominio público), cargados una vez y compartidos; los demás cuerpos usan un píxel vacío
const BLANK = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
BLANK.needsUpdate = true;
const mapCache = new Map<string, THREE.Texture>();
function mapTexture(file: string, srgb: boolean): THREE.Texture {
  let t = mapCache.get(file);
  if (!t) {
    t = new THREE.TextureLoader().load(`${import.meta.env?.BASE_URL ?? '/'}textures/${file}`);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = THREE.RepeatWrapping; t.anisotropy = 8;
    mapCache.set(file, t);
  }
  return t;
}

/**
 * Mapa de pendientes de la Luna (este, norte), calculado una vez al cargar la elevación: diferencias centrales de un
 * píxel a cada lado, en radios por radián, con el factor 1/cos(lat) de la longitud. Codificado en 8 bits alrededor de
 * 0,5 hasta ±SLOPE_MAX (0,5: ≈ 27°; pasos de 0,004). El sombreador lo lee una vez en vez de leer cuatro veces la
 * elevación (con interpolación cúbica de cerca, 16 lecturas menos por píxel).
 */
const SLOPE_MAX = 0.5;
const slopeCache = new Map<string, THREE.DataTexture>();
function slopeTexture(file: string, rKm: number, span: number, W: number, H: number): THREE.DataTexture {
  const hit = slopeCache.get(file);
  if (hit) return hit;
  const data = new Uint8Array(W * H * 4).fill(128);
  const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  slopeCache.set(file, t);
  t.wrapS = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8;
  const img = new Image();
  img.onload = async () => {
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d', { willReadFrequently: true })!; x.drawImage(img, 0, 0, W, H);
    const px = x.getImageData(0, 0, W, H).data;
    const h = (i: number, j: number) => px[((Math.min(H - 1, Math.max(0, j))) * W + ((i + W) % W)) * 4] / 255 * span;   // km
    const dLon = 2 * (2 * Math.PI / W), dLat = 2 * (Math.PI / H);
    // de a tramos de unos milisegundos: de corrido traba el juego casi un segundo por mapa (los del Sistema Solar se piden
    // al empezar un salto hacia allá). Hasta que termina, la superficie se ve sin relieve
    let t0 = performance.now();
    for (let j = 0; j < H; j++) {
      if (performance.now() - t0 > 6) { await sleep(0); t0 = performance.now(); }
      const lat = Math.PI / 2 - (j + 0.5) * Math.PI / H, cl = Math.max(0.05, Math.cos(lat));
      const row = (H - 1 - j) * W;   // la fila 0 de la imagen es el norte; en la textura (sin voltear), v = 1
      for (let i = 0; i < W; i++) {
        const gE = (h(i + 1, j) - h(i - 1, j)) / rKm / (dLon * cl), gN = (h(i, j - 1) - h(i, j + 1)) / rKm / dLat;
        const o = (row + i) * 4;
        data[o] = Math.round(Math.min(1, Math.max(0, gE / SLOPE_MAX * 0.5 + 0.5)) * 255);
        data[o + 1] = Math.round(Math.min(1, Math.max(0, gN / SLOPE_MAX * 0.5 + 0.5)) * 255);
      }
    }
    t.needsUpdate = true;
  };
  img.src = `${import.meta.env?.BASE_URL ?? '/'}textures/${file}`;
  return t;
}

/**
 * Mapas máximos bajo demanda: la versión de resolución nativa (hasta 16384 × 8192, ≈ 0,7 GB de video con sus mipmaps)
 * sólo para el cuerpo que se ve grande; al alejarse vuelve el mapa normal y se libera. A lo sumo dos a la vez. La imagen
 * se decodifica fuera del hilo principal (ImageBitmap, ya volteada como espera el sombreador).
 */
let ultraOn = false;
// criterio: cuántos píxeles de pantalla ocupa un texel del mapa normal en la superficie más cercana a la cámara (el
// diámetro aparente no sirve: se satura cuando el cuerpo llena la pantalla). Se carga si un texel pasa de 1,2 px y se
// suelta por debajo de 0,7 (histéresis)
const ULTRA_MAX = 2, ULTRA_IN = 1.2, ULTRA_OUT = 0.7;
const ULTRA_W_DAY = 12288, ULTRA_W_AUX = 8192;   // ancho máximo en la GPU de los mapas máximos (color / el resto)
/** Un cuerpo con sus mapas máximos: varias texturas (color y, donde hay, elevación, pendientes, agua, luces, nubes). */
interface UltraSlot { tex: THREE.Texture[]; used: number; revert: () => void; pending: number }
const ultraSlots = new Map<string, UltraSlot>();
/** Mapas máximos pedidos que todavía no llegaron (las capturas de desarrollo esperan a que sea 0). */
export function ultraPending(): number { let n = 0; for (const s of ultraSlots.values()) n += s.pending; return n; }
if (import.meta.env?.DEV) (globalThis as unknown as { __ultraPending?: () => number }).__ultraPending = ultraPending;
const bitmapLoader = new THREE.ImageBitmapLoader().setOptions({ imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
function releaseUltra(id: string) {
  const sl = ultraSlots.get(id);
  if (!sl) return;
  sl.revert();
  for (const t of sl.tex) { (t.image as ImageBitmap | undefined)?.close?.(); t.dispose(); }
  ultraSlots.delete(id);
}
export function setUltraMaps(on: boolean) {
  ultraOn = on;
  if (!on) for (const id of [...ultraSlots.keys()]) releaseUltra(id);
}
/** Pide los mapas máximos de un cuerpo (uniforme → archivo); cada uno se aplica en cuanto llega. Sólo el color va en sRGB. */
function requestUltra(id: string, files: Record<string, string>, apply: (u: string, t: THREE.Texture) => void, revert: () => void) {
  const now = performance.now();
  const sl = ultraSlots.get(id);
  if (sl) { sl.used = now; return; }
  // lugar: se suelta el cuerpo usado hace más tiempo
  while (ultraSlots.size >= ULTRA_MAX) {
    let old = '', ot = Infinity;
    for (const [f, x] of ultraSlots) if (x.used < ot) { ot = x.used; old = f; }
    releaseUltra(old);
  }
  const slot: UltraSlot = { tex: [], used: now, revert, pending: Object.keys(files).length };
  ultraSlots.set(id, slot);
  for (const [u, file] of Object.entries(files)) {
    // subida por partes (texStream.ts): primero 4096 px y después el mapa completo, en franjas de un cuadro cada una y
    // con los mipmaps ya hechos (del KTX2 comprimido si está convertido); si no se puede, la subida de siempre
    const url = `${import.meta.env?.BASE_URL ?? '/'}textures/${file}`, alive = () => ultraSlots.get(id) === slot;
    let step: THREE.Texture | null = null;
    streamUltraMap(file, () => bitmapLoader.loadAsync(url), { srgb: u === 'uDay', cap: u === 'uDay' ? ULTRA_W_DAY : ULTRA_W_AUX, anisotropy: 16, channels: u === 'uDay' ? 4 : u === 'uSlope' ? 2 : 1, alive }, (t, final) => {
      if (!alive()) { t.dispose(); return; }
      slot.tex.push(t); apply(u, t);
      if (!final) { step = t; return; }
      slot.pending--;
      if (step) { const s = step; step = null; slot.tex.splice(slot.tex.indexOf(s), 1); s.dispose(); }
    }).then(ok => { if (!ok) loadWhole(u, file); }, e => { console.warn('subida por partes', file, e); loadWhole(u, file); });
  }
  function loadWhole(u: string, file: string) {
    bitmapLoader.load(`${import.meta.env?.BASE_URL ?? '/'}textures/${file}`, async bmp0 => {
      if (ultraSlots.get(id) !== slot) { slot.pending--; bmp0.close(); return; }   // ya no hace falta
      // memoria de video: un mapa de 16384 × 8192 con sus mipmaps ocupa ≈ 0,7 GB; la Tierra pedía cuatro (≈ 2,7 GB) y en
      // una GPU integrada (memoria compartida) se perdía el contexto. El color hasta 12288 px y el resto hasta 8192
      const cap = u === 'uDay' ? ULTRA_W_DAY : ULTRA_W_AUX;
      let bmp = bmp0;
      if (bmp0.width > cap) {
        try { bmp = await createImageBitmap(bmp0, { resizeWidth: cap, resizeHeight: Math.round(cap * bmp0.height / bmp0.width), resizeQuality: 'high' }); bmp0.close(); }
        catch { bmp = bmp0; }
      }
      slot.pending--;
      if (ultraSlots.get(id) !== slot) { bmp.close(); return; }
      const t = new THREE.Texture(bmp);
      t.flipY = false; t.colorSpace = u === 'uDay' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.wrapS = THREE.RepeatWrapping; t.anisotropy = 16;
      t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
      slot.tex.push(t);
      apply(u, t);
    }, undefined, () => { slot.pending--; });
  }
}

/** Color medio del disco de un cuerpo procedural: las mismas mezclas de la paleta que hace el sombreador, con los
 *  valores típicos de sus ruidos (la variante lejana, de pocos píxeles). */
function farColor(L: { kind: number; c: RGB[] }): RGB {
  const [c0, c1, c2, c3] = L.c, mix = (a: RGB, b: RGB, t: number): RGB => [0, 1, 2].map(i => a[i] + (b[i] - a[i]) * t) as RGB;
  if (L.kind === 2) return mix(mix(mix(c0, c1, 0.5), c2, 0.14), c3, 0.09);   // bandas claras y oscuras, manchas
  if (L.kind === 1) return mix(c0, c1, 0.2);                                  // hielo: casi todo claro
  return mix(mix(c2, c0, 0.6), c1, 0.18);                                     // regiones claras y oscuras, relieve
}

export function buildPlanet(b: BodyDef): PlanetVisual {
  const L = lookFor(b);
  const earth = L.maps === 'earth', bm = earth ? undefined : BODY_MAPS[b.id], moon = !!bm;
  if (bm && !bm.partial) L.caps = 2;   // los casquetes, si los hay, ya están en el mapa (Marte)
  const topo = bm?.topo;
  const AP = atmoParams(b, L);
  const v3 = (c: RGB) => new THREE.Vector3(...c);
  const obl = 1 - oblateness(b, L);
  const uniforms = {
    uKind: { value: L.kind }, uC0: { value: new THREE.Vector3(...L.c[0]) }, uC1: { value: new THREE.Vector3(...L.c[1]) }, uC2: { value: new THREE.Vector3(...L.c[2]) }, uC3: { value: new THREE.Vector3(...L.c[3]) },
    uCraters: { value: L.craters }, uCaps: { value: L.caps }, uBands: { value: L.bands }, uContrast: { value: L.contrast }, uStorms: { value: L.storms },
    uLineae: { value: L.lineae }, uSouth: { value: L.south }, uBump: { value: L.bump }, uSeed: { value: L.seed }, uTime: { value: 0 },
    uSun: { value: new THREE.Vector3(1, 0, 0) }, uSunCol: { value: new THREE.Color(1, 1, 1) }, uFillDir: { value: new THREE.Vector3(0, 1, 0) }, uFillCol: { value: new THREE.Color(0, 0, 0) },
    uAtmo: { value: new THREE.Vector3(...(L.atmo ?? [0, 0, 0])) }, uAtmoK: { value: L.atmo ? L.atmoK : 0 },
    uOcean: { value: L.ocean }, uOceanCol: { value: new THREE.Vector3(...L.oceanCol) }, uClouds: { value: L.clouds }, uCloudCol: { value: new THREE.Vector3(...L.cloudCol) },
    uGrs: { value: L.grs ? 1 : 0 }, uGlow: { value: L.glow }, uSunObj: { value: new THREE.Vector3(1, 0, 0) },
    uMaps: { value: earth ? 1 : moon ? 2 : 0 }, uDay: { value: earth ? mapTexture('earth-blue-marble.jpg', true) : bm ? mapTexture(bm.file, true) : BLANK },
    uMapK: { value: bm?.k ?? 1 }, uPartial: { value: bm?.partial ? 1 : 0 },
    uTopoOn: { value: topo ? 1 : 0 }, uTopoMin: { value: topo?.min ?? 0 }, uTopoSpan: { value: topo?.span ?? 1 },
    uTopoTexel: { value: earth ? new THREE.Vector2(1 / 2048, 1 / 1024) : new THREE.Vector2(1 / (topo?.w ?? 1440), 1 / (topo?.h ?? 720)) },
    uLights: { value: earth ? mapTexture('earth-lights.jpg', false) : BLANK }, uWater: { value: earth ? mapTexture('earth-water.png', false) : BLANK },
    uClouds2: { value: earth ? mapTexture('earth-clouds.jpg', false) : BLANK }, uTopo: { value: earth ? mapTexture('earth-topology.png', false) : topo ? mapTexture(topo.file, false) : BLANK },
    uRkm: { value: b.radius / 1e3 }, uTop: { value: 1 + (AP?.top ?? 100) * 1e3 / b.radius },
    // atmósfera con dispersión (compartida con la capa): coeficientes, alturas de escala y luz del cielo sobre el suelo
    uScat: { value: AP ? 1 : 0 }, uBR: { value: v3(AP?.bR ?? [0, 0, 0]) }, uBRe: { value: v3(AP?.bRe ?? [0, 0, 0]) }, uBM: { value: v3(AP?.bM ?? [0, 0, 0]) }, uBMe: { value: v3(AP?.bMe ?? [0, 0, 0]) },
    uHR: { value: AP?.hR ?? 8 }, uHM: { value: AP?.hM ?? 1.2 }, uMieG: { value: AP?.g ?? 0.76 },
    uSkyCol: { value: v3(AP ? [0, 1, 2].map(i => 0.16 * (1 - Math.exp(-(AP.bR[i] * AP.hR + AP.bM[i] * AP.hM)))) as RGB : [0, 0, 0]) },
    uCamObj: { value: new THREE.Vector3(0, 0, 5) }, uDetail: DETAIL_U, uExpo: { value: earth ? 0.74 : L.kind === 2 ? 0.82 : L.kind === 1 ? 0.9 : 1 },
    uSlope: { value: topo ? slopeTexture(topo.file, b.radius / 1e3, topo.span, topo.w, topo.h) : BLANK }, uSlopeOn: { value: topo ? 1 : 0 },
    // gigantes con mapa: contraste local de las bandas y el hexágono polar de Saturno
    uHex: { value: b.look?.type === 'saturn' ? 1 : 0 }, uLocalK: { value: L.kind === 2 && bm ? (b.look?.type === 'saturn' ? 3.2 : 1.6) : 1 },
    uRingIn: { value: L.rings?.inner ?? 0 }, uRingOut: { value: L.rings?.outer ?? 0 }, uRingK: { value: L.rings?.k ?? 0 }, uRingStyle: { value: L.rings?.style ?? 0 },
    uObl: { value: obl },
    uFarCol: { value: v3(farColor(L)) },
  };
  // variantes del sombreador por clase (sólo el código que usa cada cuerpo: compila más rápido y ocupa menos registros)
  const defines: Record<string, number> = {};
  if (L.kind === 2) defines.GAS = 1;
  if (earth) defines.EARTH = 1;
  if (L.rings) defines.RINGS = 1;
  // Ramas de los sólidos que sólo se compilan en los mundos que las usan (las condiciones de adentro siguen siendo las
  // mismas, con los mismos uniformes fijos: la imagen no cambia). El sombreador con todas compilaba en 15–19 s en una
  // GPU integrada (D3D copia el ruido de cada rama); uno sin océano, lava, casquetes, nubes, hielo ni mapas, en ≈ 6 s.
  // Los cuerpos parecidos siguen compartiendo el mismo programa
  if (L.kind !== 2) {
    if (L.caps < 1.5) defines.CAPS = 1;
    if (!earth) {
      if (L.kind === 1) defines.ICE = 1;
      if (moon) defines.MAPS = 1;
      if (L.ocean > 0) defines.OCEAN = 1;
      if (L.glow > 0) defines.GLOW = 1;
      if (L.clouds > 0) defines.CLOUDS = 1;
    }
  }
  const mat = new THREE.ShaderMaterial({ uniforms, defines, vertexShader: VERT, fragmentShader: FRAG });
  // El nombre del material entra en el código del sombreador (#define SHADER_NAME): con uno por cuerpo, cada planeta y
  // cada luna compilaba su propio programa idéntico (13–17 s en una placa integrada, sin pasar por la caché de programas
  // de Chrome, que es por código fuente). Con un nombre común por variante se compila una vez; el cuerpo queda en userData.
  mat.name = 'planeta'; mat.userData.body = b.id;
  // Variante lejana (#define FAR, ver el sombreador): un programa liviano, común a todos los sólidos y otro a todos los
  // gaseosos, para los cuerpos que se ven de unos pocos píxeles mientras su programa completo (≈ 5–10 s en una placa
  // integrada) se compila de fondo. Los cuerpos con mapas (sus colores medios están en la imagen) y la Tierra no la usan.
  const far = earth || bm ? null : new THREE.ShaderMaterial({ uniforms, defines: L.kind === 2 ? { FAR: 1, GAS: 1 } : { FAR: 1 }, vertexShader: VERT, fragmentShader: FRAG });
  if (far) { far.name = 'planeta lejano'; far.userData.body = b.id; }
  const mesh = new THREE.Mesh(sphereLod(1, 4000, 160), mat);
  const lods: [THREE.Mesh, number, number][] = [[mesh, 1, 160]];   // malla, radio, subdivisión máxima
  // la cámara en el marco del cuerpo (paralaje de las nubes de la Tierra)
  mesh.onBeforeRender = (_r, _s, camera) => { uniforms.uCamObj.value.copy(camera.position); mesh.worldToLocal(uniforms.uCamObj.value); };
  let scatU: { uSunI: { value: THREE.Color } } | null = null;
  let atmoMesh: THREE.Mesh | null = null, atmoS = 1;
  if (AP) {
    // atmósfera con dispersión: una esfera hasta el tope de la capa (la misma cámara en el marco del cuerpo); la Tierra,
    // con más muestras (es la que se ve de cerca y con el sol rasante)
    const top = uniforms.uTop.value;
    const su = { uCamObj: uniforms.uCamObj, uSunObj: uniforms.uSunObj, uSunI: { value: new THREE.Color(1, 1, 1) }, uRkm: uniforms.uRkm, uTop: uniforms.uTop,
      uBR: uniforms.uBR, uBRe: uniforms.uBRe, uBM: uniforms.uBM, uBMe: uniforms.uBMe, uHR: uniforms.uHR, uHM: uniforms.uHM, uMieG: uniforms.uMieG,
      uSteps: { value: earth ? 16 : 12 }, uMS: { value: AP.ms }, uViewK: { value: earth ? 0.62 : 1 }, uAirglow: { value: earth ? 1 : 0 }, uExpo: uniforms.uExpo,
      // auroras (Tierra): el polo geomagnético norte (80,7° N, 72,7° O, IGRF 2020) en el marco del cuerpo
      uMagPole: { value: new THREE.Vector3(Math.cos(1.4085) * Math.cos(-1.2689), Math.sin(1.4085), -Math.cos(1.4085) * Math.sin(-1.2689)) },
      uAurT: AUR_T, uAurK: earth ? AUR_K : { value: 0 }, uObl: uniforms.uObl };
    scatU = su;
    if (L.rings) Object.assign(su, { uSeed: uniforms.uSeed, uRingIn: uniforms.uRingIn, uRingOut: uniforms.uRingOut, uRingK: uniforms.uRingK, uRingStyle: uniforms.uRingStyle });
    const am = new THREE.ShaderMaterial({ uniforms: su, vertexShader: VERT, fragmentShader: ATMO_SCAT_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      defines: L.rings ? { RINGS: 1 } : earth ? { AURORA: 1 } : {},
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
    am.name = 'atmósfera'; am.userData.body = b.id;   // un programa por variante (ver el planeta)
    const atmo = new THREE.Mesh(sphereLod(top, 4000, 112), am); lods.push([atmo, top, 112]);
    atmoMesh = atmo;
    // en el marco del planeta (la capa puede estar escalada: ver setLod)
    atmo.onBeforeRender = (_r, _s, camera) => { su.uCamObj.value.copy(camera.position); mesh.worldToLocal(su.uCamObj.value); };
    mesh.add(atmo);
  }
  let ringU: Record<string, { value: unknown }> | null = null;
  if (L.rings) {
    const R = L.rings;
    ringU = {
      uSunObj: uniforms.uSunObj, uCamObj: { value: new THREE.Vector3(0, 5, 0) }, uSunCol: uniforms.uSunCol, uSeed: uniforms.uSeed,
      uColA: { value: new THREE.Vector3(...R.a) }, uColB: { value: new THREE.Vector3(...R.b) },
      uRingIn: uniforms.uRingIn, uRingOut: uniforms.uRingOut, uRingK: uniforms.uRingK, uRingStyle: uniforms.uRingStyle,
      uShine: { value: new THREE.Color(0, 0, 0) }, uExpo: uniforms.uExpo, uObl: uniforms.uObl,
    };
    const g = new THREE.RingGeometry(R.inner, R.outer, 256, 4);
    g.rotateX(-Math.PI / 2);   // en el plano ecuatorial (y = 0 del cuerpo)
    const rm = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms: ringU, vertexShader: RING_VERT, fragmentShader: RING_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor }));
    (rm.material as THREE.ShaderMaterial).name = 'anillos'; (rm.material as THREE.ShaderMaterial).userData.body = b.id;   // ídem
    rm.renderOrder = 2;
    const cam = ringU.uCamObj.value as THREE.Vector3;
    rm.onBeforeRender = (_r, _s, camera) => { cam.copy(camera.position); rm.worldToLocal(cam); };
    mesh.add(rm);
  }
  const rotP = b.surface.rotationPeriod;
  // los mapas normales, para volver a ellos al soltar los máximos
  const ultraFiles = BODY_MAPS[b.id]?.ultra;
  const normals: Record<string, THREE.Texture> = {};
  for (const u of Object.keys(ultraFiles ?? {})) normals[u] = (uniforms as unknown as Record<string, { value: THREE.Texture }>)[u].value;
  const normalTexel = uniforms.uTopoTexel.value.clone();
  const qInv = new THREE.Quaternion();
  let lodPx = -1, lodFlag = PERF.planetLod;
  return {
    mesh, full: mat, far,
    setLod(diamPx: number, surfPx = 0) {
      // mapa máximo: cerca y con la opción encendida; al alejarse (con histéresis) vuelve el normal. surfPx: píxeles por
      // radián de superficie junto a la cámara (pxPorRad × R / altura); un texel del mapa normal abarca 2π/ancho radianes
      if (ultraFiles) {
        const id = b.id, have = ultraSlots.has(id);
        const texelPx = surfPx * (2 * Math.PI) / ((normals.uDay?.image as { width?: number } | null)?.width || 4096);
        if (ultraOn && texelPx > ULTRA_IN) requestUltra(id, ultraFiles, (u, t) => {
          (uniforms as Record<string, { value: unknown }>)[u].value = t;
          if (u === 'uTopo') uniforms.uTopoTexel.value.set(1 / (t.image as ImageBitmap).width, 1 / (t.image as ImageBitmap).height);
          if (u === 'uSlope') uniforms.uSlopeOn.value = 1;
        }, () => {
          for (const [u, v] of Object.entries(normals)) (uniforms as Record<string, { value: unknown }>)[u].value = v;
          uniforms.uTopoTexel.value.copy(normalTexel);
          if (topo) uniforms.uSlopeOn.value = PERF.moonNormalMap ? 1 : 0;
        });
        else if (have && (!ultraOn || texelPx < ULTRA_OUT)) releaseUltra(id);
        else if (have) ultraSlots.get(id)!.used = performance.now();
      }
      if (AP && atmoMesh) {
        // de lejos la capa (≈ 4 alturas de escala visibles) mide menos de un píxel y el limbo azul desaparece: se la
        // engrosa hasta ≈ 5 px (a lo sumo ×3) estirando las alturas de escala y bajando los coeficientes en la misma
        // proporción, así la profundidad óptica vertical (el color del disco y la luz sobre el suelo) no cambia
        // También de cerca se la engrosa un poco (×2,4 la Tierra): con las alturas de escala reales la banda del limbo
        // era un hilo de pocos píxeles desde la órbita baja, más fina de lo que se ve en las fotos (el ojo y la cámara
        // la ensanchan por el brillo) y en los simuladores de referencia
        const bandPx = diamPx * 2 * AP.hR / (b.radius / 1e3);
        const sA = Math.min(3.5, Math.max(earth ? 1.9 : 1.3, 8 / Math.max(1e-3, bandPx)));
        if (Math.abs(sA - atmoS) > 0.02 || (sA === 1 && atmoS !== 1)) {
          atmoS = sA;
          uniforms.uHR.value = AP.hR * sA; uniforms.uHM.value = AP.hM * sA;
          uniforms.uBR.value.set(...AP.bR).divideScalar(sA); uniforms.uBRe.value.set(...AP.bRe).divideScalar(sA);
          uniforms.uBM.value.set(...AP.bM).divideScalar(sA); uniforms.uBMe.value.set(...AP.bMe).divideScalar(sA);
          uniforms.uTop.value = 1 + AP.top * sA * 1e3 / b.radius;
          atmoMesh.scale.setScalar(uniforms.uTop.value / (1 + AP.top * 1e3 / b.radius));
        }
      }
      if (PERF.planetLod === lodFlag && Math.abs(diamPx - lodPx) < Math.max(2, lodPx * 0.1)) return;   // sólo al cambiar de verdad
      lodPx = diamPx; lodFlag = PERF.planetLod;
      for (const [m, r, mx] of lods) { const g = sphereLod(r, diamPx, mx); if (m.geometry !== g) m.geometry = g; }
    },
    update(sunDir, sunCol, t, fillDir, fillCol) {
      uniforms.uSun.value.copy(sunDir);
      if (topo && !ultraSlots.has(b.id)) uniforms.uSlopeOn.value = PERF.moonNormalMap ? 1 : 0;
      uniforms.uSunCol.value.copy(sunCol);
      // el sol en el marco del cuerpo (sombras de los anillos); la orientación ya está puesta en este cuadro
      uniforms.uSunObj.value.copy(sunDir).applyQuaternion(qInv.copy(mesh.quaternion).invert());
      // los gaseosos: los vientos zonales deforman las bandas despacio (tiempo de simulación comprimido)
      uniforms.uTime.value = (L.kind === 2 || L.clouds > 0) && rotP ? ((t / rotP) % 1000) * 0.02 : 0;
      if (fillDir && fillCol) { uniforms.uFillDir.value.copy(fillDir); uniforms.uFillCol.value.copy(fillCol); }
      if (scatU) scatU.uSunI.value.copy(sunCol).multiplyScalar(SCAT_GAIN);
      if (earth) AUR_T.value = (performance.now() / 1000) % 3600;
      if (ringU) {
        // luz del planeta sobre los anillos: su color y albedo, como si se viera medio disco iluminado
        const sc = shineColor(b), sh = ringU.uShine.value as THREE.Color;
        sh.copy(sunCol).multiplyScalar(b.surface.albedo * 0.5); sh.r *= sc[0]; sh.g *= sc[1]; sh.b *= sc[2];
      }
    },
  };
}

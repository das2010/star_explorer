// Planetas y lunas procedurales en la GPU: la superficie se calcula por píxel con ruido 3D sobre la esfera, así que
// tiene detalle a cualquier distancia (también con el telescopio) y no cuesta CPU ni memoria de texturas.
// Marco del objeto: +Y = polo de rotación; +X = meridiano 0 (cara hacia el cuerpo padre en los acoplados por marea).
import * as THREE from 'three';
import { PERF } from './perf.ts';
import { BODY_MAPS } from './bodyMaps.ts';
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

const RING_GLSL = /* glsl */`
uniform float uRingIn, uRingOut, uRingK, uRingStyle;
// opacidad del anillo a la distancia r (radios del planeta) del centro
float ringDensity(float r){
  if (r < uRingIn || r > uRingOut || uRingK <= 0.0) return 0.0;
  float x = (r - uRingIn) / (uRingOut - uRingIn), d;
  if (uRingStyle < 0.5) {
    // Saturno: anillo C tenue (1,24–1,53), B denso (1,53–1,95), división de Cassini, A (2,03–2,27) con la división de Encke
    if (r < 1.525) d = 0.1 + 0.06 * sin(r * 310.0) + 0.04 * sin(r * 97.0);
    else if (r < 1.95) d = 0.78 + 0.12 * sin(r * 170.0) + 0.06 * sin(r * 53.0) + 0.1 * smoothstep(1.6, 1.75, r);
    else if (r < 2.025) d = 0.04 + 0.03 * smoothstep(1.99, 2.02, r);
    else d = (abs(r - 2.214) < 0.0035 ? 0.04 : 0.5 + 0.07 * sin(r * 230.0)) * smoothstep(2.27, 2.25, r);
  } else if (uRingStyle < 1.5) {
    // Urano: anillos angostos y oscuros; el ε, el exterior, más ancho y denso
    float k = abs(fract(x * 8.0 + 0.25) - 0.5);
    d = (1.0 - smoothstep(0.03, 0.06, k)) * 0.55 * step(x, 0.86) + (1.0 - smoothstep(0.02, 0.035, abs(x - 0.93))) * 0.95;
  } else {
    // generados: bandas y huecos según la semilla, bordes suaves
    d = 0.55 + 0.25 * sin(x * 37.0 + uSeed * 5.0) + 0.35 * snoise(vec3(x * 14.0, uSeed, 0.5)) + 0.15 * snoise(vec3(x * 60.0, uSeed, 2.5));
    d *= smoothstep(0.0, 0.07, x) * smoothstep(1.0, 0.92, x);
    if (uRingStyle > 2.5) d *= 0.45;
  }
  return clamp(d, 0.0, 1.0) * uRingK;
}
`;

// atmósfera de la Tierra: coeficientes por km (Rayleigh, Mie y ozono, que absorbe en el verde y el rojo: hace más
// profundo el azul sobre la franja anaranjada del limbo) y la profundidad óptica de un punto hasta el tope en la
// dirección L (6 muestras), en el marco del cuerpo (radio 1)
const ATMO_GLSL = /* glsl */`
const vec3 A_BR = vec3(5.8e-3, 13.5e-3, 33.1e-3);
const float A_BM = 4.0e-3, A_HR = 8.0, A_HM = 1.2;
const vec3 A_BO = vec3(0.65e-3, 1.881e-3, 0.085e-3);
float ozoneD(float hk){ return max(0.0, 1.0 - abs(hk - 25.0) / 15.0); }
vec2 sph(vec3 o, vec3 d, float r){ float b = dot(o, d), c = dot(o, o) - r * r, D = b * b - c; if (D < 0.0) return vec2(1e9, -1e9); D = sqrt(D); return vec2(-b - D, -b + D); }
vec3 odToTop(vec3 x, vec3 L, float top, float rkm){
  float dl = max(0.0, sph(x, L, top).y) / 6.0;
  vec3 od = vec3(0.0);
  for (int j = 0; j < 6; j++) {
    float hy = max(0.0, (length(x + L * (float(j) + 0.5) * dl) - 1.0) * rkm);
    od += vec3(exp(-hy / A_HR), exp(-hy / A_HM), ozoneD(hy)) * dl * rkm;
  }
  return od;
}
vec3 extinct(vec3 od){ return A_BR * od.x + A_BM * 1.11 * od.y + A_BO * od.z; }
`;

const VERT = /* glsl */`
#include <common>
#include <logdepthbuf_pars_vertex>
#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
uniform float logDepthBufFC;
#endif
varying vec3 vObj; varying vec3 vNw; varying vec3 vPw; varying float vScale; varying vec3 vEastW; varying vec3 vNorthW;
void main(){
  vObj = normalize(position);
  // direcciones este y norte del mapa (longitud = atan(−z, x)) en el mundo: el relieve de los mapas de elevación se
  // aplica con su pendiente en esa base, sin derivadas de pantalla
  { float lo = atan(-vObj.z, vObj.x), la = asin(clamp(vObj.y, -1.0, 1.0));
    vEastW = normalize(mat3(modelMatrix) * vec3(-sin(lo), 0.0, -cos(lo)));
    vNorthW = normalize(mat3(modelMatrix) * vec3(-sin(la) * cos(lo), cos(la), sin(la) * sin(lo))); }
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
uniform float uCraters, uCaps, uBands, uContrast, uStorms, uLineae, uSouth, uBump, uSeed, uTime, uGrs;
uniform vec3 uSun; uniform vec3 uSunCol; uniform vec3 uFillDir; uniform vec3 uFillCol;
uniform vec3 uAtmo; uniform float uAtmoK;
uniform float uOcean, uClouds, uGlow; uniform vec3 uOceanCol, uCloudCol, uSunObj;
uniform float uMaps; uniform sampler2D uDay, uLights, uWater, uClouds2, uTopo, uSlope; uniform float uRkm, uTop, uSlopeOn;
uniform float uMapK, uTopoMin, uTopoSpan, uTopoOn, uPartial; uniform vec2 uTopoTexel;
varying vec3 vObj; varying vec3 vNw; varying vec3 vPw; varying float vScale; varying vec3 vEastW; varying vec3 vNorthW;
${NOISE}
${RING_GLSL}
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
    gl_FragColor = vec4(uC0 * 0.006, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }
  float lat = asin(clamp(p.y, -1.0, 1.0));
  vec3 col; float h = 0.0; float zone = 0.5;
  float water = 0.0, cloud = 0.0; vec3 emit = vec3(0.0);
  vec3 mapPert = vec3(0.0); float hHor = 0.0;   // relieve de un mapa de elevación: inclinación de la normal y altura
  if (uKind == 2) {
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
    if (uMaps > 1.5) col = mapTexHQ(uDay, mapUV(p), 1.0 - smoothstep(0.0008, 0.0025, length(fwidth(p)))).rgb * uMapK;   // nubes reales (Júpiter, Cassini)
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
    float fineCol = 0.0, hFine = 0.0;
    if (wD > 0.001) {
      vec3 c4 = craters(sp + 11.0, 90.0, 0.2 * uCraters, 0.0);
      float fine = fbm(sp * 120.0, 2);
      hFine = wD * (fine * 0.0006 + c4.x / 90.0 * 0.6 * uCraters);
      h += hFine;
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
    } else if (uMaps > 0.5) {
      // mapas reales: color del día, máscara de agua y luces nocturnas; el relieve fino sólo en tierra
      vec2 uv = mapUV(p);
      // cerca (un píxel de pantalla más chico que uno del mapa): interpolación cúbica y detalle fino sobre el color
      float wM = 1.0 - smoothstep(0.0008, 0.0025, length(fwidth(p)));
      col = mapTexHQ(uDay, uv, wM).rgb;
      water = smoothstep(0.35, 0.65, mapTex(uWater, uv).r);
      if (wM > 0.01) col *= mix(1.0, 0.82 + 0.36 * (fbm(p * 700.0, 4) * 0.5 + 0.5), wM * (1.0 - water));
      // relieve: elevación real (0–1 ≈ 0–8,8 km, en radios); de cerca, rugosidad fina, mayor donde hay montañas
      float topo = mapTexHQ(uTopo, uv, wM).r;
      h = (topo * 0.00138 + fineCol * 0.0004 * (0.3 + 2.0 * topo)) * (1.0 - water);
      // luces de ciudades: sodio y LED, más cálidas las tenues
      float li = mapTex(uLights, uv).r;
      // de cerca el mapa (≈ 10 km por píxel) se vería en manchas: se desgrana en núcleos y puntos sueltos
      float pxL = length(fwidth(p));
      float wL = 1.0 - smoothstep(0.0004, 0.002, pxL);
      if (wL > 0.001 && li > 0.004) {
        float g1 = snoise(p * 1400.0) * 0.5 + 0.5, g2 = snoise(p * 4200.0 + 7.0) * 0.5 + 0.5;
        li *= mix(1.0, 1.7 * smoothstep(0.42, 0.8, g1 * 0.6 + g2 * 0.4) + 0.12, wL);
      }
      emit = vec3(1.0, 0.72, 0.42) * li * li * 0.9 + vec3(1.0, 0.86, 0.66) * li * 0.25;
    } else if (uOcean > 0.0) {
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
      h *= 1.0 - water;
    }
    if (uGlow > 0.0) {
      // lava: una red de grietas incandescentes y lagos en las regiones bajas (emiten también de noche)
      float crack = ridged(sp * 5.0, 5);
      float hot = smoothstep(0.62, 0.86, crack) * 0.9 + (1.0 - smoothstep(-0.45, -0.15, big)) * 0.8;
      emit = uGlow * vec3(1.0, 0.33, 0.07) * clamp(hot, 0.0, 1.0) * (0.75 + 0.25 * fbm(sp * 40.0, 2));
      col *= 1.0 - 0.6 * clamp(hot, 0.0, 1.0);
    }
    // casquetes polares (sólo en los mundos que los tienen: el ruido del borde no se calcula en los demás)
    if (uCaps < 1.5) {
      float capEdge = uCaps + 0.04 * fbm(sp * 9.0, 4);
      float cap = smoothstep(capEdge, capEdge + 0.03, abs(p.y));
      col = mix(col, vec3(0.86, 0.87, 0.88), cap * 0.8);
      water *= 1.0 - cap;
    }
    if (uMaps > 0.5 && uMaps < 1.5) {
      // nubes reales (mapa de la NASA), con una deriva lenta hacia el este; de cerca, donde el mapa (≈ 10 km por
      // píxel) se vería blando, se les suma textura fina: cúmulos y bordes deshilachados
      // el mapa trae un velo tenue en casi todo el globo: se recorta abajo para que el aire limpio se vea limpio
      cloud = smoothstep(0.04, 0.85, mapTexHQ(uClouds2, mapUV(p) + vec2(uTime * 0.05, 0.0), 1.0 - smoothstep(0.0008, 0.0025, length(fwidth(p)))).r);
      if (wD > 0.001 && cloud > 0.02) {
        float cf = fbm(p * 260.0, 3) + 0.5 * fbm(p * 900.0, 2);
        cloud = clamp(cloud + cf * 1.4 * cloud * (1.0 - cloud) * wD, 0.0, 1.0);
      }
      col = mix(col, uCloudCol, cloud * 0.96);
      h *= 1.0 - cloud;
      emit *= 1.0 - 0.75 * cloud;   // las nubes tapan las luces (las difunden: queda un resplandor)
    } else if (uClouds > 0.0) {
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
      h *= 1.0 - cloud;
      emit *= 1.0 - 0.75 * cloud;   // las nubes tapan las luces (las difunden: queda un resplandor)
    }
  }
  vec3 ng = normalize(vNw), n = normalize(ng + mapPert);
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
    float horizon = smoothstep(-0.035, 0.03, dot(ng, L) + max(max(h, hHor), 0.0) * 8.0);
    diff *= horizon; extra *= horizon;
    if (water > 0.0) {
      // el mar: reflejo especular del sol (un punto nítido y un halo por el oleaje), tapado por las nubes
      vec3 H = normalize(L + V);
      float sp1 = pow(max(0.0, dot(ng, H)), 400.0) * 1.2 + pow(max(0.0, dot(ng, H)), 40.0) * 0.06;
      extra += uSunCol * sp1 * water * (1.0 - cloud) * step(0.0, dot(ng, L));
      diff = mix(diff, max(0.0, dot(ng, L)) * 0.75, water);   // el agua es lambertiana, sin la oleada de oposición
    }
  }
  vec3 light = uSunCol * diff;
  if (uMaps > 0.5 && uMaps < 1.5) {
    // sombra de las nubes: la capa está a ≈ 10 km; se mira el mapa en el punto donde el rayo al sol la cruza
    // (desplazado hacia el sol, más cuanto más rasante es la luz); las nubes mismas no se sombrean
    vec3 Lo = normalize(uSunObj);
    vec3 ps = normalize(p + Lo * (0.0016 / max(0.08, dot(p, Lo))));
    float cs = smoothstep(0.04, 0.85, mapTex(uClouds2, mapUV(ps) + vec2(uTime * 0.05, 0.0)).r);
    float sh = 1.0 - 0.6 * cs * (1.0 - cloud);
    light *= sh; extra *= sh * sh;
    // la luz del sol llega después de atravesar el aire: cerca del terminador el camino es de cientos de km y llega
    // anaranjada o roja. Relativa al sol cenital (el mapa ya es la reflectancia vista desde arriba): al mediodía no cambia
    vec3 x0 = p * (1.0 + 0.5 / uRkm);
    vec3 tr = exp(-(extinct(odToTop(x0, Lo, uTop, uRkm)) - extinct(odToTop(x0, p, uTop, uRkm))));
    light *= tr; extra *= tr;
  }
  if (uAtmoK > 0.0 && uMaps < 0.5) {
    // atmósfera: la luz rasante del terminador llega enrojecida y más allá queda una franja de crepúsculo
    float s = dot(ng, L);
    light *= mix(vec3(1.0), vec3(1.0, 0.72, 0.5), (1.0 - smoothstep(0.0, 0.25, s)) * min(1.0, uAtmoK) * 0.6);
    light += uSunCol * uAtmo * smoothstep(-0.14, 0.0, s) * (1.0 - smoothstep(0.0, 0.2, s)) * uAtmoK * 0.035;
  }
  if (uRingK > 0.0) {
    // sombra de los anillos: el rayo hacia el sol cruza el plano del anillo (y = 0 del cuerpo)
    vec3 Lo = normalize(uSunObj);
    if (abs(Lo.y) > 1e-4) { float tt = -p.y / Lo.y; if (tt > 0.0) { vec3 q = p + tt * Lo; light *= 1.0 - ringDensity(length(q.xz)) * 0.9; extra *= 1.0 - ringDensity(length(q.xz)); } }
  }
  light += uFillCol * max(0.0, dot(ng, normalize(uFillDir))) + vec3(0.006);
  if (uMaps > 0.5 && uMaps < 1.5) emit *= smoothstep(0.08, -0.12, dot(ng, L));   // las luces se ven de noche (de día, el sol las tapa)
  gl_FragColor = vec4(col * light + extra + emit, 1.0);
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

// atmósfera con dispersión simple (Rayleigh y Mie), marchando el rayo visual por la capa y, desde cada muestra, el
// rayo al sol: limbo azul, velo sobre el disco que lava los colores hacia el borde, terminador anaranjado y brillo a
// contraluz. Todo en el marco del cuerpo (radio 1); las alturas de escala y los coeficientes, los de la Tierra (por km).
const ATMO_SCAT_FRAG = /* glsl */`
#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 uCamObj, uSunObj, uSunI; uniform float uRkm, uTop;
varying vec3 vObj; varying vec3 vNw; varying vec3 vPw; varying float vScale;
${ATMO_GLSL}
void main(){
  #include <logdepthbuf_fragment>
  vec3 o = uCamObj, d = normalize(vObj * uTop - o);
  vec2 ta = sph(o, d, uTop);
  if (ta.x > ta.y || ta.y < 0.0) discard;
  vec2 tp = sph(o, d, 1.0);
  float t0 = max(ta.x, 0.0), t1 = ta.y;
  if (tp.x < tp.y && tp.x > 0.0) t1 = min(t1, tp.x);
  vec3 L = normalize(uSunObj);
  float ds = (t1 - t0) / 16.0;
  vec3 od = vec3(0.0), sR = vec3(0.0), sM = vec3(0.0);
  for (int i = 0; i < 16; i++) {
    vec3 x = o + d * (t0 + (float(i) + 0.5) * ds);
    float hk = max(0.0, (length(x) - 1.0) * uRkm);
    float dR = exp(-hk / A_HR) * ds * uRkm, dM = exp(-hk / A_HM) * ds * uRkm;
    od += vec3(dR, dM, ozoneD(hk) * ds * uRkm);
    vec2 tpl = sph(x, L, 1.0);
    if (tpl.x < tpl.y && tpl.y > 0.0) continue;   // la muestra está en la sombra del planeta
    vec3 att = exp(-extinct(od + odToTop(x, L, uTop, uRkm)));
    sR += att * dR; sM += att * dM;
  }
  float mu = dot(d, L), g = 0.8;
  float phR = 0.0597 * (1.0 + mu * mu);
  float phM = 0.1194 * ((1.0 - g * g) * (1.0 + mu * mu)) / ((2.0 + g * g) * pow(1.0 + g * g - 2.0 * g * mu, 1.5));
  vec3 col = uSunI * (sR * A_BR * phR + sM * A_BM * phM);
  vec3 T = exp(-extinct(od));
  float a = clamp(1.0 - dot(T, vec3(0.3333)), 0.0, 1.0);
  gl_FragColor = vec4(col, a);   // mezcla: color propio + lo de atrás × (1 − a), la extinción del aire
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
#include <logdepthbuf_pars_fragment>
uniform vec3 uSunObj, uCamObj, uSunCol, uColA, uColB; uniform float uSeed;
varying vec3 vPos;
${NOISE}
${RING_GLSL}
void main(){
  #include <logdepthbuf_fragment>
  float r = length(vPos.xz);
  float dens = ringDensity(r);
  if (dens < 0.004) discard;
  vec3 Lo = normalize(uSunObj), Vo = normalize(uCamObj - vPos);
  // sombra del planeta sobre el anillo (cilindro de radio 1 detrás del planeta, con penumbra)
  float along = dot(vPos, Lo), sh = 1.0;
  if (along < 0.0) sh = smoothstep(0.97, 1.03, length(vPos - along * Lo));
  // cara iluminada: la luz rasante la oscurece; vista desde el otro lado, sólo la luz que atraviesa las partículas
  bool lit = (Lo.y > 0.0) == (Vo.y > 0.0);
  float mu0 = abs(Lo.y);
  float lum = lit ? 0.25 + 0.75 * sqrt(mu0) : 0.9 * (1.0 - dens) * dens * 2.0 + 0.05;
  vec3 col = mix(uColA, uColB, smoothstep(0.2, 0.85, dens)) * (0.92 + 0.16 * snoise(vec3(r * 80.0, uSeed, 1.0)));
  // dispersión hacia adelante a contraluz (los anillos tenues se encienden)
  lum += pow(max(0.0, dot(-Vo, Lo)), 6.0) * (1.0 - dens) * 0.8;
  gl_FragColor = vec4(col * uSunCol * lum * sh, dens);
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
  /** Tamaño en pantalla (diámetro, px): elige la subdivisión de la esfera y de su atmósfera. */
  setLod(diamPx: number, surfPx?: number): void;
  /** sunDir: dirección del cuerpo a su estrella (mundo) · sunCol: color×intensidad · fill: luz del planeta padre (lunas). */
  update(sunDir: THREE.Vector3, sunCol: THREE.Color, t: number, fillDir?: THREE.Vector3, fillCol?: THREE.Color): void;
}

/** Intensidad del sol para la dispersión de la atmósfera (ajustada a ojo contra el brillo de la superficie). */
const SCAT_GAIN = 2;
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
  img.onload = () => {
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d', { willReadFrequently: true })!; x.drawImage(img, 0, 0, W, H);
    const px = x.getImageData(0, 0, W, H).data;
    const h = (i: number, j: number) => px[((Math.min(H - 1, Math.max(0, j))) * W + ((i + W) % W)) * 4] / 255 * span;   // km
    const dLon = 2 * (2 * Math.PI / W), dLat = 2 * (Math.PI / H);
    for (let j = 0; j < H; j++) {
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
/** Un cuerpo con sus mapas máximos: varias texturas (color y, donde hay, elevación, pendientes, agua, luces, nubes). */
interface UltraSlot { tex: THREE.Texture[]; used: number; revert: () => void }
const ultraSlots = new Map<string, UltraSlot>();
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
  const slot: UltraSlot = { tex: [], used: now, revert };
  ultraSlots.set(id, slot);
  for (const [u, file] of Object.entries(files)) {
    bitmapLoader.load(`${import.meta.env?.BASE_URL ?? '/'}textures/${file}`, bmp => {
      if (ultraSlots.get(id) !== slot) { bmp.close(); return; }   // ya no hace falta
      const t = new THREE.Texture(bmp);
      t.flipY = false; t.colorSpace = u === 'uDay' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.wrapS = THREE.RepeatWrapping; t.anisotropy = 16;
      t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
      slot.tex.push(t);
      apply(u, t);
    });
  }
}

export function buildPlanet(b: BodyDef): PlanetVisual {
  const L = lookFor(b);
  const earth = L.maps === 'earth', bm = earth ? undefined : BODY_MAPS[b.id], moon = !!bm;
  if (bm && !bm.partial) L.caps = 2;   // los casquetes, si los hay, ya están en el mapa (Marte)
  const topo = bm?.topo;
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
    uTopoTexel: { value: new THREE.Vector2(1 / (topo?.w ?? 1440), 1 / (topo?.h ?? 720)) },
    uLights: { value: earth ? mapTexture('earth-lights.jpg', false) : BLANK }, uWater: { value: earth ? mapTexture('earth-water.png', false) : BLANK },
    uClouds2: { value: earth ? mapTexture('earth-clouds.jpg', false) : BLANK }, uTopo: { value: earth ? mapTexture('earth-topology.png', false) : topo ? mapTexture(topo.file, false) : BLANK },
    uRkm: { value: b.radius / 1e3 }, uTop: { value: 1 + 100e3 / b.radius },
    uSlope: { value: topo ? slopeTexture(topo.file, b.radius / 1e3, topo.span, topo.w, topo.h) : BLANK }, uSlopeOn: { value: topo ? 1 : 0 },
    uRingIn: { value: L.rings?.inner ?? 0 }, uRingOut: { value: L.rings?.outer ?? 0 }, uRingK: { value: L.rings?.k ?? 0 }, uRingStyle: { value: L.rings?.style ?? 0 },
  };
  const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG });
  const mesh = new THREE.Mesh(sphereLod(1, 4000, 160), mat);
  const lods: [THREE.Mesh, number, number][] = [[mesh, 1, 160]];   // malla, radio, subdivisión máxima
  let atmoU: { uColor: { value: THREE.Color }; uK: { value: number }; uSun: { value: THREE.Vector3 } } | null = null;
  let scatU: { uCamObj: { value: THREE.Vector3 }; uSunObj: { value: THREE.Vector3 }; uSunI: { value: THREE.Color }; uRkm: { value: number }; uTop: { value: number } } | null = null;
  if (earth) {
    // la Tierra: atmósfera con dispersión (hasta 100 km)
    const top = 1 + 100e3 / b.radius;
    scatU = { uCamObj: { value: new THREE.Vector3(0, 0, 5) }, uSunObj: uniforms.uSunObj, uSunI: { value: new THREE.Color(1, 1, 1) }, uRkm: { value: b.radius / 1e3 }, uTop: { value: top } };
    const am = new THREE.ShaderMaterial({ uniforms: scatU, vertexShader: VERT, fragmentShader: ATMO_SCAT_FRAG, transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
    const atmo = new THREE.Mesh(sphereLod(top, 4000, 112), am); lods.push([atmo, top, 112]);
    const cam = scatU.uCamObj.value;
    atmo.onBeforeRender = (_r, _s, camera) => { cam.copy(camera.position); atmo.worldToLocal(cam); };
    mesh.add(atmo);
  } else if (L.atmo) {
    atmoU = { uColor: { value: new THREE.Color(...L.atmo) }, uK: { value: L.atmoK }, uSun: { value: new THREE.Vector3(1, 0, 0) } };
    const am = new THREE.ShaderMaterial({ uniforms: atmoU, vertexShader: VERT, fragmentShader: ATMO_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const ar = L.kind === 2 ? 1.025 : 1.012;
    const atmo = new THREE.Mesh(sphereLod(ar, 4000, 112), am); lods.push([atmo, ar, 112]);
    mesh.add(atmo);
  }
  let ringU: Record<string, { value: unknown }> | null = null;
  if (L.rings) {
    const R = L.rings;
    ringU = {
      uSunObj: uniforms.uSunObj, uCamObj: { value: new THREE.Vector3(0, 5, 0) }, uSunCol: uniforms.uSunCol, uSeed: uniforms.uSeed,
      uColA: { value: new THREE.Vector3(...R.a) }, uColB: { value: new THREE.Vector3(...R.b) },
      uRingIn: uniforms.uRingIn, uRingOut: uniforms.uRingOut, uRingK: uniforms.uRingK, uRingStyle: uniforms.uRingStyle,
    };
    const g = new THREE.RingGeometry(R.inner, R.outer, 256, 4);
    g.rotateX(-Math.PI / 2);   // en el plano ecuatorial (y = 0 del cuerpo)
    const rm = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms: ringU, vertexShader: RING_VERT, fragmentShader: RING_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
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
    mesh,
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
      if (atmoU) atmoU.uSun.value.copy(sunDir);
      if (scatU) scatU.uSunI.value.copy(sunCol).multiplyScalar(SCAT_GAIN);
    },
  };
}

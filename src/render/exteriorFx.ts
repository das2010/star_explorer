// Detalle de superficie del exterior de la nave (y reutilizable por la estación): microrrelieve procedural en el
// shader, texturas de desgaste, mantas MLI, radiadores, escudo y un atlas de rótulos pequeños.
import * as THREE from 'three';
import { staticTextures } from './staticAssets.ts';

type Ctx2D = CanvasRenderingContext2D;
const canvas = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return { c, x: c.getContext('2d')! as Ctx2D }; };
const rng = (seed: number) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const tex = (c: HTMLCanvasElement, rx = 1, ry = 1, srgb = true) => {
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); t.anisotropy = 16;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t;
};

// ───────────────────────────── microrrelieve procedural ─────────────────────────────
/**
 * Microrrelieve de la superficie, calculado en el shader a partir de la posición en el espacio del objeto (queda
 * pegado a la pieza, sin costuras ni repetición visible): de cerca la pintura muestra piel de naranja, el aluminio el
 * rayado del cepillado y la lámina MLI facetas arrugadas que destellan al moverse el sol. Se desvanece con la
 * distancia (lejos sólo sería ruido de muestreo). La altura está en metros: la pendiente sale de la geometría real.
 *   mode 0 · pintura (piel de naranja + abolladuras suaves)   1 · cepillado (rayas a lo largo del eje X)
 *   mode 2 · lámina arrugada (pliegues en cresta: destellos que se mueven con el sol)
 */
export interface MicroOpts { mode: 0 | 1 | 2; freq: number; amp: number; near?: number; far?: number; rough?: number }
export function microDetail(mat: THREE.MeshStandardMaterial, o: MicroOpts) {
  const near = o.near ?? 1.5, far = o.far ?? 14, rough = o.rough ?? 0;
  const key = `micro-uniform-v1:${o.mode}`;
  // Misma cuantización que los literales anteriores; el modo sigue siendo estático.
  const shape = { value: new THREE.Vector4(+o.freq.toFixed(3), +(o.amp / o.freq).toFixed(6), +near.toFixed(2), +far.toFixed(2)) };
  const grain = { value: new THREE.Vector2(+(o.freq * 0.04).toFixed(3), +rough.toFixed(3)) };
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    sh.uniforms.uMicroShape = shape; sh.uniforms.uMicroGrain = grain;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vMicroPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMicroPos = transformed;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vMicroPos;
uniform vec4 uMicroShape; uniform vec2 uMicroGrain;
float mHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float mNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(mHash(i), mHash(i + vec3(1, 0, 0)), f.x), mix(mHash(i + vec3(0, 1, 0)), mHash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(mHash(i + vec3(0, 0, 1)), mHash(i + vec3(1, 0, 1)), f.x), mix(mHash(i + vec3(0, 1, 1)), mHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float microH(vec3 p) {
  vec3 q = p * uMicroShape.x;
#if ${o.mode} == 0
  return (mNoise(q) * 0.65 + mNoise(q * 2.7) * 0.35) + mNoise(q * 0.13) * 1.6;
#elif ${o.mode} == 1
  return mNoise(q * vec3(0.03, 1.0, 1.0)) * 0.7 + mNoise(q * vec3(0.012, 2.9, 2.9)) * 0.3;
#else
  // arrugas: ruido "en cresta" (pliegues agudos pero continuos: sin saltos que el derivado convierta en rayas)
  return (1.0 - abs(2.0 * mNoise(q) - 1.0)) * 0.7 + (1.0 - abs(2.0 * mNoise(q * 2.3 + 5.1) - 1.0)) * 0.3;
#endif
}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{
  float mFade = 1.0 - smoothstep(uMicroShape.z, uMicroShape.w, length(vViewPosition));
  vec3 dpdx = dFdx(-vViewPosition), dpdy = dFdy(-vViewPosition);
  float h = microH(vMicroPos) * uMicroShape.y;   // metros
  float hx = dFdx(h), hy = dFdy(h);
  vec3 r1 = cross(dpdy, normal), r2 = cross(normal, dpdx);
  float det = dot(dpdx, r1);
  vec3 grad = sign(det) * (hx * r1 + hy * r2);
  normal = normalize(abs(det) * normal - grad * mFade);
}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = clamp(roughnessFactor * (1.0 + (mNoise(vMicroPos * uMicroGrain.x) - 0.5) * uMicroGrain.y), 0.04, 1.0);`);
  };
  const prevKey = mat.customProgramCacheKey.bind(mat);
  mat.customProgramCacheKey = () => prevKey() + key;
  mat.needsUpdate = true;
}

// ───────────────────────────── texturas ─────────────────────────────
/** Color de las mantas MLI: cada manta con su tono (lotes de lámina), cinta de unión en las costuras y lengüetas de
 *  velcro oscuras; la lámina dorada asoma en alguna manta reparada. Se multiplica por el color del material. */
export function mliColor(seed: number, quilt = 128) {
  const W = 512, H = 512, r = rng(seed), { c, x } = canvas(W, H);
  for (let i = 0; i < W / quilt; i++) for (let j = 0; j < H / quilt; j++) {
    const v = 222 + Math.floor(r() * 33), warm = r() < 0.05 ? 14 : Math.floor(r() * 5);
    x.fillStyle = `rgb(${v},${v - warm * 0.4},${v - warm})`; x.fillRect(i * quilt, j * quilt, quilt, quilt);
    // arrugas grandes: bandas de brillo distinto dentro de la manta
    for (let k = 0; k < 3; k++) {
      const gx = i * quilt + r() * quilt, gy = j * quilt + r() * quilt, rr = 20 + r() * 50;
      const gr = x.createRadialGradient(gx, gy, 0, gx, gy, rr); const t = r() < 0.5 ? '255,255,255' : '150,150,150';
      gr.addColorStop(0, `rgba(${t},0.16)`); gr.addColorStop(1, `rgba(${t},0)`); x.fillStyle = gr; x.fillRect(gx - rr, gy - rr, rr * 2, rr * 2);
    }
  }
  // cinta de unión sobre las costuras
  x.fillStyle = 'rgba(236,236,230,0.5)';
  for (let p = 0; p <= W; p += quilt) { x.fillRect(p - 5, 0, 10, H); x.fillRect(0, p - 5, W, 10); }
  x.fillStyle = 'rgba(120,120,116,0.25)';
  for (let p = 0; p <= W; p += quilt) { x.fillRect(p - 5, 0, 1, H); x.fillRect(p + 4, 0, 1, H); x.fillRect(0, p - 5, W, 1); x.fillRect(0, p + 4, W, 1); }
  // lengüetas de velcro y puntos de atado
  for (let i = 0; i <= W / quilt; i++) for (let j = 0; j <= H / quilt; j++) {
    if (r() < 0.12) { x.fillStyle = 'rgba(52,54,58,0.7)'; x.fillRect(i * quilt - 5, j * quilt + quilt * 0.45, 10, 9); }
    x.fillStyle = 'rgba(232,228,216,0.6)'; x.beginPath(); x.arc(i * quilt, j * quilt, 3, 0, 7); x.fill();
  }
  return tex(c);
}

/** Radiador: pintura blanca de baja absorción con tubos de calor pegados, tono por tira (lotes de pintura),
 *  amarilleo leve por la radiación UV, picaduras de micrometeoritos y brillo distinto en tubos y pintura. */
export function radiatorTextures2() {
  const W = 512, H = 512, r = rng(91);
  const col = canvas(W, H), bump = canvas(W, H), rough = canvas(W, H);
  col.x.fillStyle = '#e6e8e6'; col.x.fillRect(0, 0, W, H);
  bump.x.fillStyle = '#808080'; bump.x.fillRect(0, 0, W, H);
  rough.x.fillStyle = 'rgb(118,118,118)'; rough.x.fillRect(0, 0, W, H);
  for (let x0 = 0; x0 < W; x0 += 24) {
    const v = 224 + Math.floor(r() * 18), y = Math.floor(r() * 8);
    col.x.fillStyle = `rgb(${v},${v + 1},${v - y})`; col.x.fillRect(x0, 0, 24, H);
    const rv = 100 + Math.floor(r() * 40); rough.x.fillStyle = `rgb(${rv},${rv},${rv})`; rough.x.fillRect(x0, 0, 24, H);
  }
  // amarilleo: más fuerte en el centro del panel, donde la pintura vio más sol
  { const gr = col.x.createRadialGradient(W / 2, H / 2, 40, W / 2, H / 2, W * 0.7); gr.addColorStop(0, 'rgba(214,196,150,0.16)'); gr.addColorStop(1, 'rgba(214,196,150,0)'); col.x.fillStyle = gr; col.x.fillRect(0, 0, W, H); }
  for (let x0 = 12; x0 < W; x0 += 24) {
    col.x.fillStyle = 'rgba(150,158,166,0.7)'; col.x.fillRect(x0, 0, 5, H);
    col.x.fillStyle = 'rgba(255,255,255,0.35)'; col.x.fillRect(x0 + 1, 0, 1, H);
    bump.x.fillStyle = '#d4d4d4'; bump.x.fillRect(x0, 0, 5, H);
    rough.x.fillStyle = 'rgb(70,70,70)'; rough.x.fillRect(x0, 0, 5, H);   // tubo metálico: más liso
    for (let y = 18 + (x0 % 48 ? 23 : 0); y < H; y += 92) { col.x.fillStyle = 'rgba(140,146,152,0.4)'; col.x.fillRect(x0 - 1, y, 7, 3); bump.x.fillStyle = '#e8e8e8'; bump.x.fillRect(x0 - 2, y, 9, 4); }   // grapas
  }
  for (let k = 0; k < 70; k++) {   // picaduras: cráter oscuro con borde claro
    const px = r() * W, py = r() * H, pr = 0.6 + r() * r() * 2.8;
    col.x.fillStyle = 'rgba(70,66,60,0.75)'; col.x.beginPath(); col.x.arc(px, py, pr, 0, 7); col.x.fill();
    col.x.strokeStyle = 'rgba(255,255,255,0.5)'; col.x.lineWidth = 0.8; col.x.beginPath(); col.x.arc(px, py, pr + 0.8, 0, 7); col.x.stroke();
    bump.x.fillStyle = '#404040'; bump.x.beginPath(); bump.x.arc(px, py, pr, 0, 7); bump.x.fill();
  }
  col.x.strokeStyle = 'rgba(90,96,104,0.8)'; col.x.lineWidth = 4; col.x.strokeRect(2, 2, W - 4, H - 4);
  return { map: tex(col.c), bump: tex(bump.c, 1, 1, false), rough: tex(rough.c, 1, 1, false) };
}

/** Escudo de sombra: aleación torneada (marcas concéntricas finas), rayones de montaje y picaduras de
 *  micrometeoritos (cara expuesta al frente del viaje). */
export function shieldTextures() {
  const W = 512, H = 512, r = rng(13);
  const rough = canvas(W, H), bump = canvas(W, H);
  rough.x.fillStyle = 'rgb(108,108,108)'; rough.x.fillRect(0, 0, W, H);
  bump.x.fillStyle = '#808080'; bump.x.fillRect(0, 0, W, H);
  for (let y = 0; y < H; y += 2) { const v = 96 + Math.floor(r() * 30); rough.x.fillStyle = `rgb(${v},${v},${v})`; rough.x.fillRect(0, y, W, 1 + (r() < 0.3 ? 1 : 0)); }
  for (let k = 0; k < 90; k++) { const x0 = r() * W, y0 = r() * H, l = 10 + r() * 70, a = r() * Math.PI; rough.x.strokeStyle = 'rgba(170,170,170,0.5)'; rough.x.lineWidth = 1; rough.x.beginPath(); rough.x.moveTo(x0, y0); rough.x.lineTo(x0 + Math.cos(a) * l, y0 + Math.sin(a) * l); rough.x.stroke(); }
  for (let k = 0; k < 130; k++) {
    const px = r() * W, py = r() * H, pr = 0.5 + r() * r() * 2.4;
    bump.x.fillStyle = '#3a3a3a'; bump.x.beginPath(); bump.x.arc(px, py, pr, 0, 7); bump.x.fill();
    bump.x.strokeStyle = '#b8b8b8'; bump.x.lineWidth = 1; bump.x.beginPath(); bump.x.arc(px, py, pr + 0.9, 0, 7); bump.x.stroke();
    rough.x.fillStyle = 'rgb(200,200,200)'; rough.x.beginPath(); rough.x.arc(px, py, pr + 1, 0, 7); rough.x.fill();
  }
  return { rough: tex(rough.c, 3, 1, false), bump: tex(bump.c, 3, 1, false) };
}

/** Compuesto de carbono de la celosía: sarga 2×2 en relieve y brillo. */
export function carbonTextures() {
  const W = 128, H = 128, bump = canvas(W, H), rough = canvas(W, H), s = 8;
  for (let i = 0; i < W / s; i++) for (let j = 0; j < H / s; j++) {
    const warp = ((i + Math.floor(j / 2)) % 4) < 2;
    const gr = warp ? bump.x.createLinearGradient(i * s, 0, i * s + s, 0) : bump.x.createLinearGradient(0, j * s, 0, j * s + s);
    gr.addColorStop(0, '#5a5a5a'); gr.addColorStop(0.5, '#c0c0c0'); gr.addColorStop(1, '#5a5a5a');
    bump.x.fillStyle = gr; bump.x.fillRect(i * s, j * s, s, s);
    rough.x.fillStyle = warp ? 'rgb(120,120,120)' : 'rgb(150,150,150)'; rough.x.fillRect(i * s, j * s, s, s);
  }
  return { bump: tex(bump.c, 1, 30, false), rough: tex(rough.c, 1, 30, false) };
}

/** Reflector de la antena de alta ganancia: 12 gajos de panel con remaches en las uniones y anillos de costilla. */
export function dishTexture() {
  const S = 512, r = rng(5), { c, x } = canvas(S, S);
  // LatheGeometry: u alrededor (0..1), v del centro al borde
  x.fillStyle = '#e9e8e2'; x.fillRect(0, 0, S, S);
  for (let i = 0; i < 12; i++) { const v = 228 + Math.floor(r() * 18); x.fillStyle = `rgb(${v},${v},${v - 4})`; x.fillRect(i * S / 12, 0, S / 12, S); }
  x.fillStyle = 'rgba(110,112,116,0.8)';
  for (let i = 0; i <= 12; i++) x.fillRect(i * S / 12 - 1.5, 0, 3, S);
  for (const v of [0.35, 0.7]) x.fillRect(0, S * (1 - v) - 1.5, S, 3);
  x.fillStyle = 'rgba(80,82,86,0.9)';
  for (let i = 0; i <= 12; i++) for (let y = 10; y < S; y += 22) { x.beginPath(); x.arc(i * S / 12 + 4, y, 1.3, 0, 7); x.fill(); }
  { const gr = x.createLinearGradient(0, S, 0, S * 0.75); gr.addColorStop(0, 'rgba(60,60,64,0.6)'); gr.addColorStop(1, 'rgba(60,60,64,0)'); x.fillStyle = gr; x.fillRect(0, S * 0.75, S, S * 0.25); }   // cubo central
  return tex(c);
}

/** Celdas solares monocristalinas (16 × 16 por tesela): octógonos azul oscuro con las esquinas recortadas (asoma el
 *  respaldo claro en rombos), dedos finos y dos barras colectoras por celda, separación de cadena cada 4 filas y tono
 *  apenas distinto por cadena. Rugosidad: el vidrio de cubierta brilla parejo; las barras y el respaldo, menos. */
export function solarCells() {
  const S = 512, n = 16, cs = S / n, r = rng(404), col = canvas(S, S), rough = canvas(S, S);
  col.x.fillStyle = '#6e737c'; col.x.fillRect(0, 0, S, S);
  rough.x.fillStyle = 'rgb(150,150,150)'; rough.x.fillRect(0, 0, S, S);
  const cut = cs * 0.16, pad = 1.2;
  for (let j = 0; j < n; j++) {
    const str = Math.floor(r() * 7);                       // tono de la cadena
    for (let i = 0; i < n; i++) {
      const gap = j % 4 === 0 ? 1.5 : 0;
      const x0 = i * cs + pad, y0 = j * cs + pad + gap, w = cs - pad * 2, h = cs - pad * 2 - gap;
      const p = new Path2D();
      p.moveTo(x0 + cut, y0); p.lineTo(x0 + w - cut, y0); p.lineTo(x0 + w, y0 + cut); p.lineTo(x0 + w, y0 + h - cut);
      p.lineTo(x0 + w - cut, y0 + h); p.lineTo(x0 + cut, y0 + h); p.lineTo(x0, y0 + h - cut); p.lineTo(x0, y0 + cut); p.closePath();
      const v = 12 + str + Math.floor(r() * 4);
      const g = col.x.createLinearGradient(x0, y0, x0 + w, y0 + h);
      g.addColorStop(0, 'rgb(' + (v - 6) + ',' + (v + 6) + ',' + (v + 52) + ')'); g.addColorStop(1, 'rgb(' + (v - 9) + ',' + (v + 1) + ',' + (v + 40) + ')');
      col.x.fillStyle = g; col.x.fill(p);
      rough.x.fillStyle = 'rgb(40,40,40)'; rough.x.fill(p);
      col.x.fillStyle = 'rgba(150,165,200,0.07)';           // dedos de la rejilla
      for (let yy = y0 + 2; yy < y0 + h - 1; yy += 2.5) col.x.fillRect(x0 + 1, yy, w - 2, 0.5);
      col.x.fillStyle = 'rgba(190,198,212,0.38)';            // barras colectoras
      for (const f of [0.3, 0.7]) col.x.fillRect(x0 + w * f - 0.6, y0 + 1, 1.2, h - 2);
    }
  }
  col.x.fillStyle = 'rgba(200,204,212,0.7)';                 // interconexión entre cadenas
  for (let j = 0; j <= n; j += 4) col.x.fillRect(0, j * cs - 1, S, 2.5);
  return { map: tex(col.c, 14, 2), rough: tex(rough.c, 14, 2, false) };
}

/** Reverso de la manta solar: kapton ámbar con el contorno de las celdas, arneses de cable plateados a lo largo y
 *  cinta de fijación cada tanto. */
export function solarBackTex() {
  const W = 512, H = 512, r = rng(406), col = canvas(W, H);
  col.x.fillStyle = '#b48a46'; col.x.fillRect(0, 0, W, H);
  for (let k = 0; k < 900; k++) { col.x.fillStyle = 'rgba(' + (r() < 0.5 ? '255,220,150' : '90,60,20') + ',' + (r() * 0.08).toFixed(3) + ')'; col.x.fillRect(r() * W, r() * H, 2 + r() * 8, 1 + r() * 3); }
  col.x.strokeStyle = 'rgba(80,56,22,0.35)'; col.x.lineWidth = 1;
  for (let p = 0; p <= W; p += 32) { col.x.beginPath(); col.x.moveTo(p, 0); col.x.lineTo(p, H); col.x.stroke(); col.x.beginPath(); col.x.moveTo(0, p); col.x.lineTo(W, p); col.x.stroke(); }
  for (const y of [70, 76, 300, 306, 312]) { col.x.fillStyle = 'rgba(210,214,220,0.85)'; col.x.fillRect(0, y, W, 3); }
  for (let x0 = 40; x0 < W; x0 += 128) { col.x.fillStyle = 'rgba(235,232,222,0.8)'; col.x.fillRect(x0, 60, 14, 30); col.x.fillRect(x0 + 60, 292, 14, 30); }
  return tex(col.c, 14, 2);
}

// ───────────────────────────── atlas de rótulos ─────────────────────────────
export interface StencilCell { u0: number; v0: number; u1: number; v1: number; aspect: number }
/** Atlas de rótulos pequeños (una sola textura y un solo material para todos). Cada celda guarda su rectángulo UV. */
export function stencilAtlas(extraIds: string[] = []) {
  const W = 1024, H = 1536, { c, x } = canvas(W, H);
  const cells: Record<string, StencilCell> = {};
  let cx = 0, cy = 0, rowH = 0;
  const cell = (name: string, w: number, h: number, draw: (x: Ctx2D, w: number, h: number) => void) => {
    if (cx + w > W) { cx = 0; cy += rowH + 4; rowH = 0; }
    x.save(); x.translate(cx, cy); draw(x, w, h); x.restore();
    cells[name] = { u0: cx / W, u1: (cx + w) / W, v0: 1 - (cy + h) / H, v1: 1 - cy / H, aspect: w / h };
    cx += w + 4; rowH = Math.max(rowH, h);
  };
  const text = (t: string, px: number, col: string, w: number, y: number, weight = 800) => { x.fillStyle = col; x.font = `${weight} ${px}px "Segoe UI", Arial, sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(t, w / 2, y); };
  // advertencia de chorro de RCS: triángulo y texto
  cell('rcs', 256, 96, (x, w, h) => {
    x.fillStyle = '#e8b41c'; x.beginPath(); x.moveTo(44, 10); x.lineTo(80, 80); x.lineTo(8, 80); x.closePath(); x.fill();
    x.strokeStyle = '#1a1a1a'; x.lineWidth = 4; x.stroke(); x.fillStyle = '#1a1a1a'; x.fillRect(41, 32, 6, 28); x.fillRect(41, 66, 6, 7);
    x.fillStyle = '#1e2024'; x.font = '800 30px "Segoe UI", Arial'; x.textAlign = 'left'; x.textBaseline = 'middle'; x.fillText('RCS', 96, 34);
    x.font = '700 17px "Segoe UI", Arial'; x.fillText('ZONA DE CHORRO', 96, 64); void w; void h;
  });
  // escotilla EVA: marco de rescate con flecha
  cell('eva', 384, 128, (x, w, h) => {
    x.strokeStyle = '#d0451b'; x.lineWidth = 6; x.strokeRect(6, 6, w - 12, h - 12);
    text('ESCOTILLA EVA', 40, '#d0451b', w, 44); text('GIRAR ▸ PARA ABRIR', 24, '#22252a', w, 88, 700);
  });
  cell('rescue', 256, 96, (x, w, h) => {
    x.fillStyle = '#d0451b'; for (const dx of [0, 34]) { x.beginPath(); x.moveTo(14 + dx, 18); x.lineTo(40 + dx, 48); x.lineTo(14 + dx, 78); x.lineTo(30 + dx, 78); x.lineTo(56 + dx, 48); x.lineTo(30 + dx, 18); x.fill(); }
    x.font = '800 30px "Segoe UI", Arial'; x.textAlign = 'left'; x.textBaseline = 'middle'; x.fillText('RESCATE', 98, 50); void w; void h;
  });
  cell('noTouch', 256, 80, (x, w) => { x.fillStyle = '#c8321e'; x.fillRect(0, 0, w, 80); text('NO AGARRAR', 30, '#ffffff', w, 30); text('ANTENA · RF', 18, '#ffe0d8', w, 62, 700); });
  cell('grapple', 256, 80, (x, w) => { x.strokeStyle = '#22252a'; x.lineWidth = 3; x.strokeRect(3, 3, w - 6, 74); text('PUNTO DE AGARRE', 26, '#22252a', w, 30); text('BRAZO ROBÓTICO · FRGF', 16, '#3a4250', w, 60, 600); });
  cell('vent', 256, 64, (_x, w) => { text('◀ VENTEO · NO OBSTRUIR', 22, '#8a2a1a', w, 32); });
  for (const id of ['Z1-03', 'Z1-07', 'Z2-11', 'Z2-14', ...extraIds]) cell('id_' + id, 128, 48, (_x, w) => { text(id, 28, 'rgba(48,56,74,0.85)', w, 24, 700); });
  cell('flag', 192, 128, (x) => {
    // bandera de la expedición: franjas y golondrina
    x.fillStyle = '#20304a'; x.fillRect(0, 0, 192, 128); x.fillStyle = '#e8e6e0'; x.fillRect(0, 42, 192, 44); x.fillStyle = '#c8641e'; x.fillRect(0, 58, 192, 12);
    x.fillStyle = '#20304a'; x.beginPath(); x.moveTo(70, 64); x.lineTo(110, 50); x.lineTo(98, 64); x.lineTo(120, 78); x.closePath(); x.fill();
  });
  // parches de países (bandera con su ribete, como los de las naves y estaciones reales)
  for (const [code, draw] of Object.entries(FLAGS)) cell('pais_' + code, 200, 125, (x, w, h) => {
    x.save(); x.beginPath(); x.roundRect(3, 3, w - 6, h - 6, 6); x.clip(); draw(x, w, h); x.restore();
    x.strokeStyle = 'rgba(38,40,46,0.9)'; x.lineWidth = 4; x.beginPath(); x.roundRect(3, 3, w - 6, h - 6, 6); x.stroke();
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16;
  return { tex: t, cells };
}

// ───────────────────────────── banderas ─────────────────────────────
type FlagDraw = (x: Ctx2D, w: number, h: number) => void;
const hBands = (cols: string[], weights?: number[]): FlagDraw => (x, w, h) => {
  const ws = weights ?? cols.map(() => 1), tot = ws.reduce((a, b) => a + b, 0); let y = 0;
  cols.forEach((c, i) => { const bh = (h * ws[i]) / tot; x.fillStyle = c; x.fillRect(0, y, w, bh + 1); y += bh; });
};
const vBands = (cols: string[], weights?: number[]): FlagDraw => (x, w, h) => {
  const ws = weights ?? cols.map(() => 1), tot = ws.reduce((a, b) => a + b, 0); let xx = 0;
  cols.forEach((c, i) => { const bw = (w * ws[i]) / tot; x.fillStyle = c; x.fillRect(xx, 0, bw + 1, h); xx += bw; });
};
/** Sol con rayos (Argentina, Uruguay). */
const sun = (x: Ctx2D, cx: number, cy: number, r: number, rays: number, fill: string, line: string) => {
  x.fillStyle = fill; x.strokeStyle = line; x.lineWidth = 1;
  for (let k = 0; k < rays; k++) {
    const a = (k / rays) * Math.PI * 2, l = r * (k % 2 ? 1.75 : 2.05), da = Math.PI / rays * 0.55;
    x.beginPath(); x.moveTo(cx + Math.cos(a - da) * r * 0.9, cy + Math.sin(a - da) * r * 0.9); x.lineTo(cx + Math.cos(a) * l, cy + Math.sin(a) * l); x.lineTo(cx + Math.cos(a + da) * r * 0.9, cy + Math.sin(a + da) * r * 0.9); x.closePath(); x.fill(); x.stroke();
  }
  x.beginPath(); x.arc(cx, cy, r, 0, 7); x.fill(); x.stroke();
};
const star = (x: Ctx2D, cx: number, cy: number, r: number, fill: string) => {
  x.fillStyle = fill; x.beginPath();
  for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + (k * Math.PI) / 5, rr = k % 2 ? r * 0.4 : r; if (k) x.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); else x.moveTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); }
  x.closePath(); x.fill();
};
/** Banderas dibujadas a mano (simplificadas en los escudos, que a esta escala no se leen). */
export const FLAGS: Record<string, FlagDraw> = {
  AR: (x, w, h) => { hBands(['#74acdf', '#ffffff', '#74acdf'])(x, w, h); sun(x, w / 2, h / 2, h * 0.085, 16, '#f6b40e', '#85340a'); },
  BR: (x, w, h) => {
    x.fillStyle = '#009c3b'; x.fillRect(0, 0, w, h);
    x.fillStyle = '#ffdf00'; x.beginPath(); x.moveTo(w * 0.08, h / 2); x.lineTo(w / 2, h * 0.1); x.lineTo(w * 0.92, h / 2); x.lineTo(w / 2, h * 0.9); x.closePath(); x.fill();
    x.fillStyle = '#002776'; x.beginPath(); x.arc(w / 2, h / 2, h * 0.22, 0, 7); x.fill();
    x.strokeStyle = '#ffffff'; x.lineWidth = h * 0.035; x.beginPath(); x.arc(w / 2 - h * 0.05, h * 0.95, h * 0.5, -Math.PI * 0.62, -Math.PI * 0.32); x.stroke();
  },
  CL: (x, w, h) => { hBands(['#ffffff', '#d52b1e'])(x, w, h); x.fillStyle = '#0039a6'; x.fillRect(0, 0, h / 2, h / 2); star(x, h / 4, h / 4, h * 0.13, '#ffffff'); },
  UY: (x, w, h) => {
    for (let k = 0; k < 9; k++) { x.fillStyle = k % 2 ? '#0038a8' : '#ffffff'; x.fillRect(0, (k * h) / 9, w, h / 9 + 1); }
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, (h * 5) / 9, (h * 5) / 9); sun(x, (h * 5) / 18, (h * 5) / 18, h * 0.08, 16, '#fcd116', '#7b3f00');
  },
  MX: (x, w, h) => {
    vBands(['#006847', '#ffffff', '#ce1126'])(x, w, h);
    x.strokeStyle = '#3b7a2a'; x.lineWidth = 3; x.beginPath(); x.arc(w / 2, h / 2, h * 0.17, Math.PI * 0.15, Math.PI * 0.85); x.stroke();
    x.fillStyle = '#7a4a1f'; x.beginPath(); x.ellipse(w / 2, h * 0.47, h * 0.09, h * 0.12, 0, 0, 7); x.fill();
  },
  ES: (x, w, h) => { hBands(['#aa151b', '#f1bf00', '#aa151b'], [1, 2, 1])(x, w, h); x.fillStyle = '#aa151b'; x.fillRect(w * 0.24, h * 0.36, w * 0.09, h * 0.28); x.fillStyle = '#c8a03a'; x.fillRect(w * 0.235, h * 0.33, w * 0.1, h * 0.05); },
  JP: (x, w, h) => { x.fillStyle = '#ffffff'; x.fillRect(0, 0, w, h); x.fillStyle = '#bc002d'; x.beginPath(); x.arc(w / 2, h / 2, h * 0.3, 0, 7); x.fill(); },
  IN: (x, w, h) => {
    hBands(['#ff9933', '#ffffff', '#138808'])(x, w, h);
    x.strokeStyle = '#000080'; x.lineWidth = 1.5; x.beginPath(); x.arc(w / 2, h / 2, h * 0.13, 0, 7); x.stroke();
    for (let k = 0; k < 24; k++) { const a = (k / 24) * Math.PI * 2; x.beginPath(); x.moveTo(w / 2, h / 2); x.lineTo(w / 2 + Math.cos(a) * h * 0.13, h / 2 + Math.sin(a) * h * 0.13); x.stroke(); }
  },
  CA: (x, w, h) => {
    vBands(['#d52b1e', '#ffffff', '#d52b1e'], [1, 2, 1])(x, w, h);
    const leaf = [[0, -1], [0.12, -0.72], [0.3, -0.8], [0.25, -0.45], [0.55, -0.6], [0.48, -0.4], [0.75, -0.35], [0.55, -0.15], [0.62, 0], [0.3, 0.05], [0.35, 0.3], [0.05, 0.25], [0.05, 0.62], [-0.05, 0.62], [-0.05, 0.25], [-0.35, 0.3], [-0.3, 0.05], [-0.62, 0], [-0.55, -0.15], [-0.75, -0.35], [-0.48, -0.4], [-0.55, -0.6], [-0.25, -0.45], [-0.3, -0.8], [-0.12, -0.72]];
    const s = h * 0.36; x.fillStyle = '#d52b1e'; x.beginPath(); leaf.forEach(([a, b], i) => { const px = w / 2 + a * s, py = h * 0.48 + b * s; if (i) x.lineTo(px, py); else x.moveTo(px, py); }); x.closePath(); x.fill();
  },
  FR: vBands(['#002654', '#ffffff', '#ce1126']),
  DE: hBands(['#000000', '#dd0000', '#ffce00']),
  IT: vBands(['#009246', '#ffffff', '#ce2b37']),
};

// ───────────────────────────── PBR procedural de la Golondrina ─────────────────────────────
// Texturas con mapa de normales (no de relieve: el relieve por derivadas de pantalla se vuelve ruido a distancia,
// las normales con mipmaps no) y un mapa ORM empaquetado (G = rugosidad, B = metalicidad, como lo lee three.js), así
// la pintura saltada deja ver aluminio que sí es metal. Todo se genera una vez al construir la nave.

/** Normal en espacio tangente a partir de un campo de alturas (en píxeles), con bordes envolventes. La fila 0 del
 *  lienzo es v = 1 (flipY): por eso la pendiente en v cambia de signo. */
function normalCanvas(h: Float32Array, W: number, H: number, k: number) {
  const { c, x } = canvas(W, H), img = x.createImageData(W, H), d = img.data;
  for (let y = 0; y < H; y++) {
    const ym = ((y - 1 + H) % H) * W, yp = ((y + 1) % H) * W, yr = y * W;
    for (let xx = 0; xx < W; xx++) {
      const xm = (xx - 1 + W) % W, xp = (xx + 1) % W;
      const du = (h[yr + xp] - h[yr + xm]) * 0.5 * k, dv = -(h[yp + xx] - h[ym + xx]) * 0.5 * k;
      const l = 1 / Math.sqrt(du * du + dv * dv + 1), i = (yr + xx) * 4;
      d[i] = (-du * l * 0.5 + 0.5) * 255; d[i + 1] = (-dv * l * 0.5 + 0.5) * 255; d[i + 2] = (l * 0.5 + 0.5) * 255; d[i + 3] = 255;
    }
  }
  x.putImageData(img, 0, 0); return c;
}
/** Ruido de valor periódico (período p celdas) para el desgaste y las ondulaciones grandes. */
function periodicNoise(seed: number, p: number) {
  const r = rng(seed), g = Float32Array.from({ length: p * p }, () => r());
  return (u: number, v: number) => {   // u, v en celdas
    const x0 = Math.floor(u), y0 = Math.floor(v), fx = u - x0, fy = v - y0, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const at = (i: number, j: number) => g[(((j % p) + p) % p) * p + (((i % p) + p) % p)];
    return (at(x0, y0) * (1 - sx) + at(x0 + 1, y0) * sx) * (1 - sy) + (at(x0, y0 + 1) * (1 - sx) + at(x0 + 1, y0 + 1) * sx) * sy;
  };
}
const fbm = (n: (u: number, v: number) => number, u: number, v: number, oct: number) => { let a = 0, s = 0.5, f = 1; for (let o = 0; o < oct; o++) { a += n(u * f, v * f) * s; s *= 0.5; f *= 2; } return a; };
const toSRGB = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(Math.max(0, v), 1 / 2.4) - 0.055);

/**
 * Casco pintado de la Golondrina (tesela de 6,9 × 4 m: dos alrededor del módulo de tripulación). Paneles de anchos
 * distintos y juntas escalonadas fila a fila, como un forro real; cada panel con su lote de pintura (blanco, gris
 * claro y, a lo largo del lomo y la quilla, gris grafito); juntas hundidas con su chaflán, filas de remaches,
 * tapas de acceso con tornillos, picaduras de micrometeoritos, pintura saltada en los cantos que deja ver aluminio
 * (metal), mugre en las juntas y regueros de desgasificación hacia popa. Colores en lineal.
 */
export function hullPaintPBR() { return staticTextures('hullPaintPBR', () => generate_hullPaintPBR()); }
function generate_hullPaintPBR() {
  const W = 2048, H = 1024, r = rng(1207);
  const hgt = new Float32Array(W * H);
  const col = new Float32Array(W * H * 3), ro = new Float32Array(W * H), me = new Float32Array(W * H);
  type Pnl = { x0: number; x1: number; y0: number; y1: number; c: [number, number, number]; rough: number; dark: boolean };
  const panels: Pnl[] = [];
  const rows = 4, rh = H / rows;
  for (let j = 0; j < rows; j++) {
    // anchos de 0,5 a 1,4 m (≈ 297 px/m) que suman la tesela exacta; la primera junta se corre fila a fila
    const ws: number[] = []; let tot = 0;
    while (tot < W - 140) { const w = Math.round(150 + r() * 270); ws.push(w); tot += w; }
    const kk = W / tot; let acc = Math.round(r() * 120);
    for (const w0 of ws) {
      const w = w0 * kk, x0 = acc, x1 = acc + w; acc = x1;
      const uc = ((x0 + x1) / 2 % W) / W;
      const spine = Math.abs(uc - 0.5) < 0.075;               // lomo y quilla (u de la tesela 0,5)
      const t = r();
      let c: [number, number, number], rough = 0.42 + r() * 0.14, dark = false;
      if (spine) { const v = 0.09 + r() * 0.02; c = [v, v * 1.02, v * 1.08]; rough = 0.62 + r() * 0.1; dark = true; }
      else if (t < 0.14) { const v = 0.36 + r() * 0.06; c = [v, v * 1.01, v * 1.04]; }
      // blanco térmico real (albedo ≈ 0,55–0,62 lineal): con el sol de frente no satura y las juntas se siguen leyendo
      else { const v = 0.52 + r() * 0.09, w2 = (r() - 0.5) * 0.025; c = [v + w2, v + w2 * 0.3, v - w2 + 0.012]; }
      panels.push({ x0, x1, y0: j * rh, y1: (j + 1) * rh, c, rough, dark });
    }
  }
  // ruidos de desgaste precalculados a media y a cuarta resolución (el fbm por píxel tardaba más de un segundo)
  const noiseA = periodicNoise(17, 64), noiseB = periodicNoise(29, 32);
  const W2 = W / 2, H2 = H / 2, nA = new Float32Array(W2 * H2), W4 = W / 4, H4 = H / 4, nB = new Float32Array(W4 * H4);
  for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) nA[y * W2 + x] = fbm(noiseA, x / 16, y / 16, 4);
  for (let y = 0; y < H4; y++) for (let x = 0; x < W4; x++) nB[y * W4 + x] = fbm(noiseB, x / 5, y / 5, 3);
  const GW = 3.2;   // media junta (px)
  for (const p of panels) {
    for (let y = Math.floor(p.y0); y < p.y1; y++) for (let xr = Math.floor(p.x0); xr < Math.ceil(p.x1); xr++) {
      const xx = ((xr % W) + W) % W, i = y * W + xx;
      const d = Math.min(xr - p.x0, p.x1 - xr, y - p.y0, p.y1 - y);
      if (d < 0) continue;
      // junta: ranura con chaflán (perfil suave) y el panel apenas abombado hacia el centro
      const groove = d < GW ? -1.6 * (1 - d / GW) * (1 - d / GW) : 0;
      hgt[i] = groove + Math.min(1, d / 40) * 0.25;
      // mugre en la junta y desgaste en los cantos
      const n = nA[(y >> 1) * W2 + (xx >> 1)], wear = d < 16 ? (1 - d / 16) * (n > 0.52 ? (n - 0.52) * 6 : 0) : 0;
      let cr = p.c[0], cg = p.c[1], cb = p.c[2];
      const grime = (d < 20 ? Math.exp(-d / 5) * 0.4 : 0) + Math.max(-0.05, (nB[(y >> 2) * W4 + (xx >> 2)] - 0.42) * 0.5);   // manchas grandes de uso
      cr *= 1 - grime; cg *= 1 - grime * 1.04; cb *= 1 - grime * 1.12;
      // el fondo de la junta queda en sombra: línea oscura que se sigue leyendo de lejos (con los mipmaps)
      if (d < GW + 0.8) { const k = 0.38 + 0.3 * (d / (GW + 0.8)); cr *= k; cg *= k; cb *= k; }
      let rough = p.rough + (n - 0.5) * 0.12 + (d < 16 ? Math.exp(-d / 4) * 0.15 : 0), metal = 0;
      if (wear > 0.5) {   // pintura saltada: imprimación verdosa en el borde del saltado, aluminio en el centro
        if (wear > 1.1) { cr = 0.55; cg = 0.56; cb = 0.58; rough = 0.3; metal = 1; hgt[i] -= 0.35; }
        else { cr = 0.2; cg = 0.24; cb = 0.17; rough = 0.7; hgt[i] -= 0.2; }
      }
      col[i * 3] = cr; col[i * 3 + 1] = cg; col[i * 3 + 2] = cb; ro[i] = rough; me[i] = metal;
    }
  }
  const put = (cx: number, cy: number, rad: number, fh: (q: number) => number, fc?: (i: number, q: number) => void) => {
    for (let y = Math.floor(cy - rad - 1); y <= cy + rad + 1; y++) for (let xr = Math.floor(cx - rad - 1); xr <= cx + rad + 1; xr++) {
      const q = Math.hypot(xr - cx, y - cy) / rad; if (q > 1 || y < 0 || y >= H) continue;
      const i = y * W + ((xr % W) + W) % W; hgt[i] += fh(q); fc?.(i, q);
    }
  };
  const darken = (i: number, k: number) => { col[i * 3] *= k; col[i * 3 + 1] *= k; col[i * 3 + 2] *= k; };
  // remaches a lo largo de los bordes de cada panel (cabeza de domo, metal pintado)
  for (const p of panels) {
    const inset = 8, step = 21;
    const pts: [number, number][] = [];
    for (let x0 = p.x0 + inset; x0 <= p.x1 - inset; x0 += step) pts.push([x0, p.y0 + inset], [x0, p.y1 - inset]);
    for (let y0 = p.y0 + inset + step; y0 <= p.y1 - inset - step * 0.5; y0 += step) pts.push([p.x0 + inset, y0], [p.x1 - inset, y0]);
    for (const [px, py] of pts) put(px, py, 2.3, q => 0.9 * Math.sqrt(1 - q * q), (i, q) => { darken(i, 0.82 + 0.2 * (1 - q)); ro[i] = Math.min(ro[i], 0.38); });
    // tapa de acceso con cuatro tornillos en algunos paneles
    if (r() < 0.38 && p.x1 - p.x0 > 200) {
      const w = 50 + r() * 70, h = 36 + r() * 50, ax = p.x0 + 24 + r() * (p.x1 - p.x0 - w - 48), ay = p.y0 + 24 + r() * (rh - h - 48);
      for (let y = Math.floor(ay - 2); y <= ay + h + 2; y++) for (let xr = Math.floor(ax - 2); xr <= ax + w + 2; xr++) {
        const d = Math.min(Math.abs(xr - ax), Math.abs(xr - ax - w), Math.abs(y - ay), Math.abs(y - ay - h));
        const inside = xr > ax && xr < ax + w && y > ay && y < ay + h;
        const i = y * W + ((xr % W) + W) % W;
        if (d < 1.6) { hgt[i] -= 1.1 * (1 - d / 1.6); darken(i, 0.6); }
        else if (inside) hgt[i] += 0.12;
      }
      for (const [sx, sy] of [[ax + 6, ay + 6], [ax + w - 6, ay + 6], [ax + 6, ay + h - 6], [ax + w - 6, ay + h - 6]]) put(sx, sy, 3, q => q > 0.75 ? 0.3 : -0.25, i => { darken(i, 0.55); me[i] = 0.6; ro[i] = 0.35; });
    }
  }
  // picaduras de micrometeoritos: cráter con labio claro
  for (let k = 0; k < 420; k++) { const px = r() * W, py = r() * H, pr = 0.8 + r() * r() * 3;
    put(px, py, pr * 1.8, q => q < 0.55 ? -0.7 : 0.25 * (1 - q), (i, q) => { if (q < 0.55) { darken(i, 0.3); me[i] = 0.5; } }); }
  // regueros de desgasificación hacia popa (v decreciente = abajo en el lienzo), desde algunas juntas horizontales
  for (let k = 0; k < 150; k++) {
    const x0 = r() * W, y0 = Math.floor(r() * rows) * rh + 3, l = 30 + r() * 200, w = 1.5 + r() * 4, a = 0.1 + r() * 0.16;
    for (let y = Math.floor(y0); y < Math.min(H, y0 + l); y++) for (let dx = -w; dx <= w; dx++) {
      const xr = Math.round(x0 + dx + Math.sin(y * 0.05 + k) * 1.5), i = y * W + ((xr % W) + W) % W;
      const f = a * (1 - (y - y0) / l) * (1 - Math.abs(dx) / (w + 1));
      col[i * 3] *= 1 - f; col[i * 3 + 1] *= 1 - f * 1.1; col[i * 3 + 2] *= 1 - f * 1.3;
    }
  }
  // al lienzo: color (sRGB), normales y ORM
  const cc = canvas(W, H), ci = cc.x.createImageData(W, H), oc = canvas(W, H), oi = oc.x.createImageData(W, H);
  for (let i = 0; i < W * H; i++) {
    ci.data[i * 4] = toSRGB(col[i * 3]); ci.data[i * 4 + 1] = toSRGB(col[i * 3 + 1]); ci.data[i * 4 + 2] = toSRGB(col[i * 3 + 2]); ci.data[i * 4 + 3] = 255;
    oi.data[i * 4] = 255; oi.data[i * 4 + 1] = Math.max(0, Math.min(1, ro[i])) * 255; oi.data[i * 4 + 2] = me[i] * 255; oi.data[i * 4 + 3] = 255;
  }
  cc.x.putImageData(ci, 0, 0); oc.x.putImageData(oi, 0, 0);
  // números de panel pintados (encima, en el color)
  cc.x.font = '600 11px "Segoe UI", Arial, sans-serif';
  for (const p of panels) if (r() < 0.45) { cc.x.fillStyle = p.dark ? 'rgba(200,204,212,0.5)' : 'rgba(52,60,78,0.6)'; cc.x.fillText(`${String.fromCharCode(65 + Math.floor(p.y0 / rh))}${Math.floor(p.x0 / 100)}-${10 + Math.floor(r() * 89)}`, p.x0 + 14, p.y0 + 24); }
  return { map: tex(cc.c, 2, 1), normal: tex(normalCanvas(hgt, W, H, 0.9), 2, 1, false), orm: tex(oc.c, 2, 1, false) };
}

let foilField: { nrm: Float32Array; crease: Float32Array } | null = null;
/** Campo de facetas de la lámina (compartido por la plateada y la dorada: se calcula una sola vez). */
function foilFacets(W: number, H: number) {
  if (foilField) return foilField;
  const nrm = new Float32Array(W * H * 2), crease = new Float32Array(W * H);
  // capas de Voronoi periódico: normal de faceta aleatoria por celda y pliegue agudo en el borde entre celdas.
  // Se recorre por celdas: los nueve puntos vecinos se juntan una vez por celda y no por píxel.
  const layer = (cell: number, tilt: number, wgt: number, sd: number) => {
    const n = W / cell, rr = rng(sd), fx = new Float32Array(n * n), fy = new Float32Array(n * n), nx = new Float32Array(n * n), ny = new Float32Array(n * n);
    for (let k = 0; k < n * n; k++) { fx[k] = rr(); fy[k] = rr(); const a = rr() * 6.2832, t = tilt * Math.sqrt(rr()); nx[k] = Math.cos(a) * t; ny[k] = Math.sin(a) * t; }
    const px = new Float32Array(9), py = new Float32Array(9), pk = new Int32Array(9), w2 = 1 / (0.002 * cell * cell);
    for (let gy = 0; gy < n; gy++) for (let gx = 0; gx < n; gx++) {
      let m = 0;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const cx = gx + i, cy = gy + j, k = (((cy % n) + n) % n) * n + (((cx % n) + n) % n);
        px[m] = (cx + fx[k]) * cell; py[m] = (cy + fy[k]) * cell; pk[m] = k; m++;
      }
      for (let y = gy * cell; y < (gy + 1) * cell; y++) for (let x = gx * cell; x < (gx + 1) * cell; x++) {
        let d1 = 1e9, d2 = 1e9, best = 0;
        for (let q = 0; q < 9; q++) { const dx = px[q] - x, dy = py[q] - y, d = dx * dx + dy * dy; if (d < d1) { d2 = d1; d1 = d; best = pk[q]; } else if (d < d2) d2 = d; }
        const o = y * W + x, e = Math.sqrt(d2) - Math.sqrt(d1);
        nrm[o * 2] += nx[best] * wgt; nrm[o * 2 + 1] += ny[best] * wgt;
        const c = Math.exp(-e * e * w2) * wgt; if (c > crease[o]) crease[o] = c;
      }
    }
  };
  // inclinaciones moderadas: con más, cada faceta reflejaba el negro del espacio o el sol y el tanque se veía camuflado
  // las facetas grandes apenas se inclinan; las chicas, más (el estrujado fino es el que destella)
  layer(64, 0.07, 1, 911);
  layer(32, 0.13, 0.8, 917);
  layer(16, 0.17, 0.8, 913);
  layer(8, 0.12, 0.6, 919);
  return (foilField = { nrm, crease });
}

/**
 * Lámina MLI arrugada: facetas planas de Voronoi en tres escalas (la lámina estrujada y alisada a mano queda en planos
 * con pliegues agudos), ondulación de la manta entre los puntos de atado, cinta en las costuras con su pespunte y
 * velcro. Con metalicidad alta cada faceta refleja el sol o el negro del espacio según su inclinación: centellea al
 * girar la nave. gold: kapton aluminizado ámbar; si no, aluminio.
 */
export function foilPBR(seed: number, gold: boolean, quilt = 256) { return staticTextures(`foilPBR:${JSON.stringify([seed, gold, quilt])}`, () => generate_foilPBR(seed, gold, quilt)); }
function generate_foilPBR(seed: number, gold: boolean, quilt = 256) {
  const W = 1024, H = 1024, r = rng(seed);
  const tint = periodicNoise(seed + 5, 16), wob = periodicNoise(seed + 3, 8);
  const { nrm, crease } = foilFacets(W, H);
  const cc = canvas(W, H), ci = cc.x.createImageData(W, H), nc = canvas(W, H), ni = nc.x.createImageData(W, H), oc = canvas(W, H), oi = oc.x.createImageData(W, H);
  const base: [number, number, number] = gold ? [0.9, 0.56, 0.2] : [0.82, 0.83, 0.85];
  const nq = W / quilt, blanket = Array.from({ length: nq * nq }, () => 0.93 + r() * 0.08);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = y * W + x;
    // la manta se hincha entre las costuras: pendiente de sin·sin por cuadro, deformada con ruido
    const qx = (x % quilt) / quilt + (wob(x / W * 8, y / H * 8) - 0.5) * 0.08, qy = (y % quilt) / quilt;
    const bu = Math.cos(Math.PI * qx) * Math.sin(Math.PI * qy) * 0.26, bv = Math.sin(Math.PI * qx) * Math.cos(Math.PI * qy) * 0.26;
    let nx = nrm[o * 2] - bu, ny = nrm[o * 2 + 1] + bv;
    const ds = Math.min(x % quilt, quilt - (x % quilt), y % quilt, quilt - (y % quilt));
    const tape = ds < 8;
    if (tape) { nx *= 0.12; ny *= 0.12; }
    const l = 1 / Math.sqrt(nx * nx + ny * ny + 1);
    ni.data[o * 4] = (nx * l * 0.5 + 0.5) * 255; ni.data[o * 4 + 1] = (ny * l * 0.5 + 0.5) * 255; ni.data[o * 4 + 2] = (l * 0.5 + 0.5) * 255; ni.data[o * 4 + 3] = 255;
    const bk = blanket[Math.floor(y / quilt) * nq + Math.floor(x / quilt)];
    const tn = 0.96 + 0.08 * tint(x / W * 16, y / H * 16), cr = Math.min(1, crease[o]);
    const k = bk * tn * (1 - 0.14 * cr);
    let cR = base[0] * k, cG = base[1] * k * (gold ? 1 - 0.15 * cr : 1), cB = base[2] * k * (gold ? 1 - 0.35 * cr : 1);
    // lámina casi especular: refleja el sol y el cielo nítidos (los pliegues, más ásperos, cortan los reflejos)
    let rough = 0.16 + 0.24 * cr + 0.08 * (1 - tn), metal = 0.8 - 0.1 * cr;
    if (tape) { const st = ds > 3 && ds < 5 && ((x + y) % 9) < 4; if (st) { cR = cG = cB = 0.05; rough = 0.8; metal = 0; } else { cR = gold ? 0.72 : 0.7; cG = gold ? 0.5 : 0.71; cB = gold ? 0.22 : 0.72; rough = 0.42; metal = 0.85; } }
    ci.data[o * 4] = toSRGB(cR); ci.data[o * 4 + 1] = toSRGB(cG); ci.data[o * 4 + 2] = toSRGB(cB); ci.data[o * 4 + 3] = 255;
    oi.data[o * 4] = 255; oi.data[o * 4 + 1] = Math.min(1, rough) * 255; oi.data[o * 4 + 2] = metal * 255; oi.data[o * 4 + 3] = 255;
  }
  cc.x.putImageData(ci, 0, 0); nc.x.putImageData(ni, 0, 0); oc.x.putImageData(oi, 0, 0);
  // puntos de atado en las esquinas de las mantas y lengüetas de velcro (mate, no metálicas)
  for (let i = 0; i <= nq; i++) for (let j = 0; j <= nq; j++) {
    cc.x.fillStyle = 'rgba(30,30,34,0.9)'; cc.x.beginPath(); cc.x.arc(i * quilt, j * quilt, 6, 0, 7); cc.x.fill();
    if (r() < 0.3) { cc.x.fillStyle = 'rgb(48,50,54)'; cc.x.fillRect(i * quilt - 8, j * quilt + quilt * 0.45, 16, 22); oc.x.fillStyle = 'rgb(255,220,0)'; oc.x.fillRect(i * quilt - 8, j * quilt + quilt * 0.45, 16, 22); }
  }
  return { map: tex(cc.c), normal: tex(nc.c, 1, 1, false), orm: tex(oc.c, 1, 1, false) };
}

/**
 * Radiador: chapa con pintura blanca de alta emisividad, tubos de fluido pegados a lo largo de la envergadura (relieve
 * semicilíndrico, más lisos que la pintura), nervios transversales, grapas, picaduras y amarilleo por UV.
 * BoxGeometry: u a lo largo de la cuerda, v a lo largo de la envergadura.
 */
export function radiatorPBR() { return staticTextures('radiatorPBR', () => generate_radiatorPBR()); }
function generate_radiatorPBR() {
  const W = 512, H = 1024, r = rng(733);
  const hgt = new Float32Array(W * H), col = new Float32Array(W * H), ro = new Float32Array(W * H);
  const n = periodicNoise(41, 16), pitch = W / 24;   // 24 tubos por panel (≈ 12 cm)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, ph = (x % pitch) / pitch - 0.5, tw = 0.16;
    const tube = Math.abs(ph) < tw ? Math.sqrt(1 - (ph / tw) * (ph / tw)) : 0;
    const strip = Math.floor(x / pitch), fade = fbm(n, x / 64, y / 64, 3);
    hgt[i] = tube * 2.6;
    col[i] = 0.7 + 0.04 * Math.sin(strip * 12.9898) - 0.07 * fade - (tube > 0 ? 0.05 : 0) + (tube > 0.85 ? 0.05 : 0);
    ro[i] = tube > 0 ? 0.36 : 0.74 + 0.1 * fade;
  }
  // nervios transversales (unión de las chapas) cada cuarto de panel y grapas sobre los tubos
  for (const yc of [H / 4, H / 2, (3 * H) / 4]) for (let y = yc - 3; y <= yc + 3; y++) for (let x = 0; x < W; x++) { const i = Math.round(y) * W + x; hgt[i] += 1.2 * (1 - Math.abs(y - yc) / 3.5); col[i] *= 0.8; }
  for (let s = 0; s < 24; s++) for (let y = 30 + (s % 2) * 40; y < H - 6; y += 80) {
    const cx = (s + 0.5) * pitch;
    for (let yy = y; yy < y + 6; yy++) for (let x = Math.floor(cx - 7); x <= cx + 7; x++) { const i = yy * W + ((x + W) % W); hgt[i] += 0.8; col[i] *= 0.88; ro[i] = 0.4; }
  }
  for (let k = 0; k < 160; k++) { const px = Math.floor(r() * W), py = Math.floor(r() * H), pr = 1 + Math.floor(r() * r() * 3);
    for (let y = py - pr; y <= py + pr; y++) for (let x = px - pr; x <= px + pr; x++) { if (y < 0 || y >= H) continue; const i = y * W + ((x + W) % W); hgt[i] -= 0.8; col[i] *= 0.4; } }
  const cc = canvas(W, H), ci = cc.x.createImageData(W, H), oc = canvas(W, H), oi = oc.x.createImageData(W, H);
  for (let i = 0; i < W * H; i++) {
    const v = Math.max(0, Math.min(1, col[i])), y = Math.floor(i / W) / H, yel = 0.06 * Math.sin(Math.PI * y);
    ci.data[i * 4] = toSRGB(v); ci.data[i * 4 + 1] = toSRGB(v * (1 - yel * 0.4)); ci.data[i * 4 + 2] = toSRGB(v * (1 - yel * 1.6)); ci.data[i * 4 + 3] = 255;
    oi.data[i * 4] = 255; oi.data[i * 4 + 1] = ro[i] * 255; oi.data[i * 4 + 2] = 0; oi.data[i * 4 + 3] = 255;
  }
  cc.x.putImageData(ci, 0, 0); oc.x.putImageData(oi, 0, 0);
  cc.x.strokeStyle = 'rgba(70,74,82,0.9)'; cc.x.lineWidth = 6; cc.x.strokeRect(3, 3, W - 6, H - 6);
  return { map: tex(cc.c), normal: tex(normalCanvas(hgt, W, H, 0.7), 1, 1, false), orm: tex(oc.c, 1, 1, false) };
}

/**
 * Exterior de la tobera (u alrededor, v de la garganta a la salida; fila 0 = garganta, flipY false): hasta la junta
 * (v ≈ 0,55) la camisa de tubos regenerativos con revenido y anillos de refuerzo; después, la extensión de niobio con
 * recubrimiento de siliciuro, gris azulado mate, marcas del repulsado y dos aros de rigidez. El emisivo lo pone heatGlow.
 */
export function nozzleOuterPBR() { return staticTextures('nozzleOuterPBR', () => generate_nozzleOuterPBR()); }
function generate_nozzleOuterPBR() {
  const W = 1024, H = 512, JOINT = 0.55, jy = Math.round(H * JOINT), N = 180, r = rng(57);
  const hgt = new Float32Array(W * H);
  const cc = canvas(W, H), ci = cc.x.createImageData(W, H), oc = canvas(W, H), oi = oc.x.createImageData(W, H);
  const jit = Array.from({ length: N }, () => r());
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, v = y / H;
    let c: [number, number, number], rough: number, metal: number, h: number;
    if (y < jy) {
      const ph = (x * N / W) % 1, k = Math.floor(x * N / W);
      const crest = Math.sqrt(Math.max(0, Math.sin(Math.PI * ph)));
      h = crest * 1.8;
      const tz = v / JOINT, blue = Math.exp(-Math.pow(tz / 0.3, 2)), straw = Math.exp(-Math.pow((tz - 0.55) / 0.22, 2));
      const b = 0.12 + 0.08 * crest + (jit[k] - 0.5) * 0.03;
      c = [b * (0.95 - 0.3 * blue + 0.45 * straw), b * (0.92 - 0.15 * blue + 0.15 * straw), b * (0.9 + 0.5 * blue - 0.35 * straw)];
      rough = 0.35 + 0.15 * (1 - crest); metal = 0.9;
      for (const ry of [0.12, 0.3, 0.46]) { const d = Math.abs(v - ry) * H; if (d < 5) { h = 3 * (1 - d / 5); c = [0.05, 0.05, 0.048]; rough = 0.5; } }
    } else {
      const ext = (y - jy) / (H - jy);
      const spin = 0.03 * Math.sin(y * 2.3 + Math.sin(x * 0.013) * 3) + 0.015 * Math.sin(y * 9.1);
      h = spin * 6;
      const g = 0.06 + spin * 0.4 + 0.01 * Math.sin(x * 0.02 + y * 0.01);
      c = [g * 0.92, g * 0.97, g * 1.12]; rough = 0.62 + ext * 0.1; metal = 0.5;
      for (const ry of [0.72, 0.9]) { const d = Math.abs(v - ry) * H; if (d < 4) { h = 2.4 * (1 - d / 4); c = [0.08, 0.08, 0.085]; } }
    }
    const dj = y - jy; if (dj >= -7 && dj < 7) { h = Math.abs(dj) < 4 ? 3.5 : 1; c = [0.04, 0.04, 0.042]; rough = 0.45; metal = 0.8; }
    hgt[i] = h;
    ci.data[i * 4] = toSRGB(c[0]); ci.data[i * 4 + 1] = toSRGB(c[1]); ci.data[i * 4 + 2] = toSRGB(c[2]); ci.data[i * 4 + 3] = 255;
    oi.data[i * 4] = 255; oi.data[i * 4 + 1] = rough * 255; oi.data[i * 4 + 2] = metal * 255; oi.data[i * 4 + 3] = 255;
  }
  cc.x.putImageData(ci, 0, 0); oc.x.putImageData(oi, 0, 0);
  for (let k = 0; k < 72; k++) { const x = (k + 0.5) * W / 72; cc.x.fillStyle = '#6c6a66'; cc.x.beginPath(); cc.x.arc(x, jy, 2.4, 0, 7); cc.x.fill(); }
  const mk = (c: HTMLCanvasElement, srgb: boolean) => { const t = tex(c, 1, 1, srgb); t.flipY = false; t.anisotropy = 8; return t; };
  // con flipY false la fila 0 es v = 0: la pendiente en v va al revés que en normalCanvas
  const hf = new Float32Array(W * H); for (let y = 0; y < H; y++) hf.set(hgt.subarray((H - 1 - y) * W, (H - y) * W), y * W);
  const nCan = normalCanvas(hf, W, H, 0.8), nf = canvas(W, H); nf.x.translate(0, H); nf.x.scale(1, -1); nf.x.drawImage(nCan, 0, 0);
  return { map: mk(cc.c, true), normal: mk(nf.c, false), orm: mk(oc.c, false) };
}

/** Perfil de temperatura de la tobera (fila 0 = garganta): la camisa regenerativa queda tibia (la enfría el
 *  hidrógeno), la extensión enfriada por radiación es lo más caliente justo después de la junta y se enfría hacia la
 *  salida, con vetas por tubo. Canal rojo = temperatura relativa. */
export function nozzleHeatProfile(inner: boolean) {
  const W = 256, H = 256, JOINT = 0.55, r = rng(inner ? 77 : 78), { c, x } = canvas(W, H), img = x.createImageData(W, H);
  const streak = Array.from({ length: 64 }, () => (r() - 0.5) * 0.08);
  for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) {
    const v = y / H, s = streak[Math.floor(xx / W * 64)];
    let T = v < JOINT ? (inner ? 0.4 + 0.3 * Math.exp(-v / 0.08) : 0.3) * (1 - 0.15 * v / JOINT) : 0.97 * Math.exp(-(v - JOINT) / 0.5) + 0.03;
    T = Math.max(0, Math.min(1, T + s * (v > JOINT ? 1 : 0.4)));
    const i = (y * W + xx) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = T * 255; img.data[i + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.flipY = false; t.wrapS = THREE.RepeatWrapping; return t;
}

/**
 * Brillo térmico de cuerpo negro en el shader: el mapa emisivo (canal rojo) es la temperatura relativa de cada punto y
 * el uniform devuelto (0..1) la escala. Por debajo del punto de Draper (≈ 800 K) no se ve; después rojo opaco,
 * naranja, amarillo y casi blanco, con la intensidad creciendo como una potencia alta de T.
 */
export function heatGlow(mat: THREE.MeshStandardMaterial, gain = 1) {
  const u = { value: 0 };
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, rr) => {
    prev?.call(mat, sh, rr);
    sh.uniforms.uHeat = u;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uHeat;
vec3 bbColor(float T) {   // T relativo: 0,3 ≈ 900 K · 0,6 ≈ 1500 K · 1 ≈ 2500 K
  vec3 c = mix(vec3(0.0), vec3(0.55, 0.03, 0.0), smoothstep(0.2, 0.4, T));
  c = mix(c, vec3(1.0, 0.26, 0.03), smoothstep(0.38, 0.62, T));
  c = mix(c, vec3(1.0, 0.6, 0.24), smoothstep(0.6, 0.85, T));
  c = mix(c, vec3(1.0, 0.88, 0.72), smoothstep(0.85, 1.0, T));
  return c * pow(max(T, 0.0), 3.0) * ${(4.5 * gain).toFixed(3)};
}`)
      .replace('#include <emissivemap_fragment>', `#ifdef USE_EMISSIVEMAP
  totalEmissiveRadiance = bbColor(texture2D(emissiveMap, vEmissiveMapUv).r * uHeat);
#endif`);
  };
  const pk = mat.customProgramCacheKey.bind(mat);
  mat.customProgramCacheKey = () => pk() + '|heat' + gain;
  mat.needsUpdate = true;
  return u;
}

/**
 * Carcasa del anillo de pliegue (TorusGeometry: u a lo largo del anillo, v alrededor del tubo). 24 segmentos, uno por
 * bobina: pintura gris grafito con su lote (tono y brillo apenas distintos), bridas de unión de metal desnudo con dos
 * filas de pernos, una costura longitudinal por dentro y otra por fuera, tapas de acceso, el número de segmento en
 * blanco, franjas de advertencia junto a cada brida (campo intenso) y desgaste: cantos saltados que dejan ver el
 * titanio, mugre en las juntas y quemaduras azuladas del campo en la cara interior.
 */
export function ringPBR() { return staticTextures('ringPBR', () => generate_ringPBR()); }
function generate_ringPBR() {
  const W = 2048, H = 256, r = rng(5701), seg = W / 24;
  const hgt = new Float32Array(W * H), col = new Float32Array(W * H * 3), ro = new Float32Array(W * H), me = new Float32Array(W * H);
  const nA = periodicNoise(61, 32), nB = periodicNoise(67, 16);
  const lot = Array.from({ length: 24 }, () => [0.15 + r() * 0.05, (r() - 0.5) * 0.01, 0.38 + r() * 0.14]);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, k = Math.floor(x / seg), lx = x - k * seg, v = y / H;
    const n = fbm(nA, x / 48, y / 48, 3), m = nB(x / 128, y / 16);
    const [b, tint, rg] = lot[k];
    // la cara interior (v ≈ 0,5 mira al eje de la nave) se quemó con el campo: tinte azul violáceo, más liso
    const inner = Math.exp(-Math.pow((v - 0.5) / 0.14, 2));
    let cr = b * (1 + tint) * (1 - 0.12 * inner) + 0.02 * inner * m, cg = b * (1 - 0.1 * inner), cb = b * (1.06 - tint) + 0.05 * inner * m;
    let rough = rg + (n - 0.5) * 0.14 - 0.08 * inner, metal = 0, h = 0;
    // bridas de metal desnudo entre segmentos (con chaflán) y dos filas de pernos
    const df = Math.min(lx, seg - lx);
    if (df < 14) {
      const e = df < 2 ? 0.6 : 1;
      cr = cg = 0.42 * e; cb = 0.44 * e; rough = 0.28 + 0.1 * n; metal = 1; h = df < 2 ? -1.5 : 1.4;
      if (df > 4 && df < 11 && (y % 16) > 5 && (y % 16) < 11) { h = 2.4; cr = cg = cb = 0.6; rough = 0.24; }
    } else {
      // franjas de advertencia junto a la brida (sólo por fuera del anillo)
      const outer = (v < 0.16 || v > 0.84) && k % 6 === 0;
      if (outer && df < 30 && df > 22) { const ch = ((x + y * 0.6) % 14) < 7; cr = ch ? 0.62 : 0.02; cg = ch ? 0.42 : 0.02; cb = ch ? 0.04 : 0.02; rough = 0.55; }
      // mugre junto a la brida
      const gm = Math.exp(-(df - 14) / 10) * 0.35 + (n - 0.5) * 0.12; cr *= 1 - gm; cg *= 1 - gm; cb *= 1 - gm;
      h = Math.min(1, (df - 14) / 20) * 0.3;
    }
    // costuras longitudinales (adentro y afuera)
    for (const sv of [0.25, 0.75]) { const d = Math.abs(v - sv) * H; if (d < 2.2 && df >= 14) { h -= 1.2 * (1 - d / 2.2); cr *= 0.55; cg *= 0.55; cb *= 0.55; } }
    // cantos saltados: titanio a la vista
    if (df >= 14 && df < 26 && n > 0.62) { cr = 0.36; cg = 0.36; cb = 0.38; metal = 1; rough = 0.32; h -= 0.3; }
    hgt[i] = h; col[i * 3] = cr; col[i * 3 + 1] = cg; col[i * 3 + 2] = cb; ro[i] = rough; me[i] = metal;
  }
  // tapas de acceso en algunos segmentos
  for (let k = 0; k < 24; k++) {
    if (r() < 0.35) continue;
    const x0 = k * seg + 44 + r() * 8, y0 = H * (0.05 + r() * 0.05), w = 26, h0 = 22;
    for (let y = Math.floor(y0); y <= y0 + h0; y++) for (let x = Math.floor(x0); x <= x0 + w; x++) {
      const d = Math.min(x - x0, x0 + w - x, y - y0, y0 + h0 - y), i = y * W + x;
      if (d < 1.4) { hgt[i] -= 1; col[i * 3] *= 0.5; col[i * 3 + 1] *= 0.5; col[i * 3 + 2] *= 0.5; }
    }
  }
  const cc = canvas(W, H), ci = cc.x.createImageData(W, H), oc = canvas(W, H), oi = oc.x.createImageData(W, H);
  for (let i = 0; i < W * H; i++) {
    ci.data[i * 4] = toSRGB(col[i * 3]); ci.data[i * 4 + 1] = toSRGB(col[i * 3 + 1]); ci.data[i * 4 + 2] = toSRGB(col[i * 3 + 2]); ci.data[i * 4 + 3] = 255;
    oi.data[i * 4] = 255; oi.data[i * 4 + 1] = Math.max(0, Math.min(1, ro[i])) * 255; oi.data[i * 4 + 2] = me[i] * 255; oi.data[i * 4 + 3] = 255;
  }
  cc.x.putImageData(ci, 0, 0); oc.x.putImageData(oi, 0, 0);
  // número de segmento, en blanco, por fuera (dos veces: se lee desde los dos lados del anillo)
  cc.x.font = '700 15px "Segoe UI", Arial, sans-serif'; cc.x.fillStyle = 'rgba(206,208,202,0.6)'; cc.x.textAlign = 'center'; cc.x.textBaseline = 'middle';
  for (let k = 0; k < 24; k++) for (const vy of [0.06, 0.94]) cc.x.fillText(`R-${String(k + 1).padStart(2, '0')}`, k * seg + seg / 2, H * vy);
  return { map: tex(cc.c), normal: tex(normalCanvas(hgt, W, H, 0.8), 1, 1, false), orm: tex(oc.c, 1, 1, false) };
}

/**
 * Bobina superconductora (TorusGeometry: u alrededor de la bobina, v alrededor de su sección). Espiras de cable de
 * cobre bajo una cinta de poliimida ámbar translúcida, con cuatro abrazaderas de acero oscuro; las espiras dan un
 * relieve fino que corre a lo largo de u (brilla en franjas finas, no como un aro de juguete).
 */
export function coilPBR() { return staticTextures('coilPBR', () => generate_coilPBR()); }
function generate_coilPBR() {
  const W = 512, H = 128, r = rng(4421);
  const hgt = new Float32Array(W * H), cc = canvas(W, H), ci = cc.x.createImageData(W, H), oc = canvas(W, H), oi = oc.x.createImageData(W, H);
  const n = periodicNoise(71, 16);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, ph = (y * 22 / H) % 1, turn = Math.sin(Math.PI * ph);
    const u = x / W, clamp = Math.min(...[0.06, 0.31, 0.56, 0.81].map(c => Math.abs(u - c))) * W;
    const tape = 0.5 + 0.5 * Math.sin(x * 0.09 + y * 0.31);   // cinta en hélice
    let c: [number, number, number], rough: number, metal: number, h: number;
    if (clamp < 7) { h = 2.2 * Math.min(1, (7 - clamp) / 2); c = [0.06, 0.062, 0.068]; rough = 0.45; metal = 0.8; }
    else {
      h = turn * 1.3 + tape * 0.25;
      const g = 0.75 + 0.25 * n(x / 32, y / 8) + (r() - 0.5) * 0.04;
      // cobre bajo la cinta: el ámbar la oscurece y la satura
      c = [0.46 * g * (0.7 + 0.3 * turn), 0.27 * g * (0.65 + 0.35 * turn), 0.13 * g * (0.65 + 0.35 * turn)];
      rough = 0.32 + 0.18 * (1 - turn) + 0.1 * tape; metal = 0.85;
    }
    hgt[i] = h;
    ci.data[i * 4] = toSRGB(c[0]); ci.data[i * 4 + 1] = toSRGB(c[1]); ci.data[i * 4 + 2] = toSRGB(c[2]); ci.data[i * 4 + 3] = 255;
    oi.data[i * 4] = 255; oi.data[i * 4 + 1] = rough * 255; oi.data[i * 4 + 2] = metal * 255; oi.data[i * 4 + 3] = 255;
  }
  cc.x.putImageData(ci, 0, 0); oc.x.putImageData(oi, 0, 0);
  return { map: tex(cc.c), normal: tex(normalCanvas(hgt, W, H, 0.9), 1, 1, false), orm: tex(oc.c, 1, 1, false) };
}

/** Destello de luz de navegación: un punto duro que satura (la lente de la luz, de ≈ 3 px a la distancia típica), un
 *  resplandor corto de dispersión en la óptica y una corona ancha muy tenue. Sin rayos de difracción: con las cuatro
 *  puntas se leía como un sprite de estrella genérico pegado encima de la nave. */
export function navFlareTexture() {
  const S = 256, c0 = S / 2, { c, x } = canvas(S, S), img = x.createImageData(S, S);
  for (let y = 0; y < S; y++) for (let xx = 0; xx < S; xx++) {
    const dx = (xx - c0) / c0, dy = (y - c0) / c0, rr = Math.hypot(dx, dy);
    const core = Math.exp(-rr * rr / 0.0035), glow = Math.exp(-rr * rr / 0.03) * 0.32, corona = Math.exp(-rr / 0.22) * 0.07;
    const a = Math.min(1, (core + glow + corona) * Math.max(0, 1 - rr * rr));
    const i = (y * S + xx) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = 255; img.data[i + 3] = a * 255;
  }
  x.putImageData(img, 0, 0);
  return new THREE.CanvasTexture(c);
}

// ───────────────────────────── Golondrina · ronda 2 ─────────────────────────────

/** Trazo en un campo de alturas periódico: pliegue de largo l y medio ancho w, perfil agudo (sharp > 1) o suave, con
 *  las puntas afinadas. amp > 0 cresta, < 0 valle. */
function crease(h: Float32Array, W: number, H: number, x0: number, y0: number, ang: number, l: number, w: number, amp: number, sharp: number) {
  const ca = Math.cos(ang), sa = Math.sin(ang), hx = Math.abs(ca) * l / 2 + w + 1, hy = Math.abs(sa) * l / 2 + w + 1;
  for (let y = Math.floor(y0 - hy); y <= y0 + hy; y++) for (let x = Math.floor(x0 - hx); x <= x0 + hx; x++) {
    const dx = x - x0, dy = y - y0, t = dx * ca + dy * sa, d = Math.abs(-dx * sa + dy * ca);
    if (d >= w || Math.abs(t) > l / 2) continue;
    const taper = Math.sin(Math.PI * (t / l + 0.5));
    const i = (((y % H) + H) % H) * W + (((x % W) + W) % W);
    h[i] += amp * taper * Math.pow(1 - d / w, sharp);
  }
}

/**
 * Manta MLI del tanque (una tesela = un gajo de ≈ 2,44 m alrededor × 4,9 m a lo largo, dos mantas por tesela): lámina
 * de aluminio estrujada y vuelta a estirar al colocarla. Pliegues grandes y suaves que siguen la vuelta del tanque,
 * arrugas medias agudas en todas direcciones y un crujido fino; alrededor de cada punto de atado (botón plástico) las
 * arrugas irradian; cinta de aluminio lisa con su pespunte en las costuras. Metal (lámina) con rugosidad 0,14–0,45:
 * los pliegues, más ásperos, cortan los reflejos. Sin el abombado por manta de antes (se leía como un tablero).
 */
export function mliWrinklePBR(seed: number) { return staticTextures(`mliWrinklePBR:${JSON.stringify([seed])}`, () => generate_mliWrinklePBR(seed)); }
function generate_mliWrinklePBR(seed: number) {
  const W = 1024, H = 2048, r = rng(seed);
  const h = new Float32Array(W * H), cr = new Float32Array(W * H);
  // pliegues grandes y suaves (sobre todo alrededor del tanque: u): la manta de 20 capas es gruesa y forma ondas de
  // decenas de centímetros, no el arrugado menudo del papel de cocina
  for (let k = 0; k < 64; k++) crease(h, W, H, r() * W, r() * H, (r() - 0.5) * 1.1 + (r() < 0.25 ? Math.PI / 2 : 0), 320 + r() * 800, 40 + r() * 90, (r() < 0.5 ? 1 : -1) * (7 + r() * 9), 1.3);
  // arrugas medias: menos, más largas y más anchas (pliegues de 10 a 25 cm)
  for (let k = 0; k < 340; k++) {
    const a = r() * Math.PI, l = 70 + r() * 300, w = 6 + r() * 12, amp = (r() < 0.55 ? 1 : -1) * (1.4 + r() * 2.4);
    const x0 = r() * W, y0 = r() * H; crease(h, W, H, x0, y0, a, l, w, amp, 1.7); crease(cr, W, H, x0, y0, a, l, w * 0.45, 1, 1);
  }
  // crujido fino: sólo la capa exterior, tenue (de cerca da escala; de lejos no debe leerse)
  for (let k = 0; k < 2600; k++) crease(h, W, H, r() * W, r() * H, r() * Math.PI, 8 + r() * 34, 1.4 + r() * 2.2, (r() - 0.5) * 0.9, 1.5);
  // puntos de atado cada ≈ 0,6 m con arrugas radiales
  const tacks: [number, number][] = [];
  for (let ty = 0; ty < 8; ty++) for (let tx = 0; tx < 4; tx++) {
    const x0 = (tx + 0.5) * W / 4 + (r() - 0.5) * 40, y0 = (ty + 0.5) * H / 8 + (r() - 0.5) * 40; tacks.push([x0, y0]);
    for (let y = Math.floor(y0 - 16); y <= y0 + 16; y++) for (let x = Math.floor(x0 - 16); x <= x0 + 16; x++) { const d = Math.hypot(x - x0, y - y0); if (d < 16) h[(((y % H) + H) % H) * W + (((x % W) + W) % W)] -= 6 * (1 - d / 16) * (1 - d / 16); }
    for (let q = 0; q < 9; q++) { const a = q / 9 * Math.PI * 2 + r() * 0.5, l = 40 + r() * 70; crease(h, W, H, x0 + Math.cos(a) * l / 2, y0 + Math.sin(a) * l / 2, a, l, 3 + r() * 3, -(1.5 + r() * 1.5), 1.5); }
  }
  // costuras: la del gajo (u = 0) y la que une las dos mantas (v = 1/2); la cinta aplana la lámina
  const TAPE = 13;
  const seamD = (x: number, y: number) => Math.min(x, W - x, Math.abs(y - H / 2), y, H - y);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const d = seamD(x, y); if (d < TAPE + 10) { const i = y * W + x; h[i] *= d < TAPE ? 0.06 : (d - TAPE) / 10; if (d < TAPE) h[i] += 1.2 * Math.sin(Math.PI * d / TAPE); } }
  const tint = periodicNoise(seed + 9, 8), fine = periodicNoise(seed + 13, 64);
  const cc = canvas(W, H), ci = cc.x.createImageData(W, H), oc = canvas(W, H), oi = oc.x.createImageData(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, d = seamD(x, y), tape = d < TAPE, c = Math.min(1, cr[i]);
    const tn = fbm(tint, x / W * 8, y / H * 8, 2), fn = fine(x / W * 64, y / H * 64);
    const k = 0.8 + 0.1 * tn - 0.12 * c;
    // metalicidad 0,72: a la escala de la imagen, la lámina estrujada dispersa parte del sol como un difusor (en las
    // fotos de órbita las sombras se leen nítidas sobre el MLI); el resto queda como reflejo especular del entorno
    let rough = 0.2 + 0.18 * fn + 0.24 * c, metal = 0.72 - 0.12 * c, cR = k, cG = k * 1.005, cB = k * 1.02;
    if (tape) { const st = Math.abs(d - TAPE * 0.5) < 1.2 && ((x + y) % 10) < 5; cR = cG = cB = st ? 0.06 : 0.7; rough = st ? 0.85 : 0.24; metal = st ? 0 : 1; }
    ci.data[i * 4] = toSRGB(cR); ci.data[i * 4 + 1] = toSRGB(cG); ci.data[i * 4 + 2] = toSRGB(cB); ci.data[i * 4 + 3] = 255;
    oi.data[i * 4] = 255; oi.data[i * 4 + 1] = Math.min(1, rough) * 255; oi.data[i * 4 + 2] = metal * 255; oi.data[i * 4 + 3] = 255;
  }
  cc.x.putImageData(ci, 0, 0); oc.x.putImageData(oi, 0, 0);
  // botones de los puntos de atado (plástico blanco, mate) y el rótulo de cada manta
  for (const [x0, y0] of tacks) { cc.x.fillStyle = '#d8d6cf'; cc.x.beginPath(); cc.x.arc(x0, y0, 5, 0, 7); cc.x.fill(); oc.x.fillStyle = 'rgb(255,200,0)'; oc.x.beginPath(); oc.x.arc(x0, y0, 5, 0, 7); oc.x.fill(); }
  cc.x.font = '700 15px "Segoe UI", Arial, sans-serif'; cc.x.fillStyle = 'rgba(30,34,44,0.85)';
  for (const yy of [H * 0.25, H * 0.75]) cc.x.fillText(`MLI-T${10 + Math.floor(r() * 80)} · 20 CAPAS`, 24, yy);
  return { map: tex(cc.c), normal: tex(normalCanvas(h, W, H, 0.62), 1, 1, false), orm: tex(oc.c, 1, 1, false) };
}

/**
 * Cara activa del radiador: espejos solares ópticos (OSR, cuarzo plateado de ≈ 10 cm) pegados en filas; cada uno
 * queda apenas inclinado (el pegamento no es parejo) y refleja el cielo a su manera: el panel centellea en mosaico al
 * girar. Entre grupos de espejos, la franja pintada sobre el tubo de fluido. Algunos espejos rotos (oscuros) o
 * velados. BoxGeometry: u a lo largo de la cuerda (2,8 m), v de la envergadura (9,8 m).
 */
export function radiatorOSRPBR() {
  const W = 512, H = 2048, r = rng(4242);
  const cc = canvas(W, H), ci = cc.x.createImageData(W, H), oc = canvas(W, H), oi = oc.x.createImageData(W, H), nc = canvas(W, H), ni = nc.x.createImageData(W, H);
  const tw = W / 28, th = H / 98, strips = [7, 14, 21];
  const tiles = new Map<number, { c: number; ro: number; nx: number; ny: number; tint: number }>();
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, ix = Math.floor(x / tw), iy = Math.floor(y / th), lx = x - ix * tw, ly = y - iy * th;
    const strip = strips.includes(ix) && lx < tw * 0.55;
    let cR: number, cG: number, cB: number, ro: number, me: number, nx = 0, ny = 0;
    if (strip) {   // franja pintada sobre el tubo: blanco mate con el tubo en relieve
      const ph = (lx / (tw * 0.55)) - 0.5, tube = Math.max(0, 1 - Math.abs(ph) / 0.35);
      cR = cG = cB = 0.62 - 0.08 * tube; ro = 0.7 - 0.25 * tube; me = 0; nx = tube > 0 ? -Math.sign(ph) * 0.45 * (1 - tube) : 0;
    } else if (lx < 1.3 || ly < 1.3) { cR = cG = cB = 0.05; ro = 0.8; me = 0; }   // junta de adhesivo
    else {
      const key = iy * 64 + ix;
      let t = tiles.get(key);
      if (!t) {
        const u = r();
        t = { c: u < 0.006 ? 0.12 : 0.74 + r() * 0.12, ro: u < 0.006 ? 0.6 : u < 0.03 ? 0.17 + r() * 0.05 : 0.06 + r() * 0.08, nx: (r() - 0.5) * 0.06, ny: (r() - 0.5) * 0.06, tint: u > 0.006 && u < 0.03 ? 1 : 0 };
        tiles.set(key, t);
      }
      cR = t.c * (1 - 0.06 * t.tint); cG = t.c * (1 - 0.03 * t.tint); cB = t.c * (1.03 - 0.12 * t.tint); ro = t.ro; me = 1; nx = t.nx; ny = t.ny;
    }
    const l = 1 / Math.sqrt(nx * nx + ny * ny + 1);
    ni.data[i * 4] = (nx * l * 0.5 + 0.5) * 255; ni.data[i * 4 + 1] = (ny * l * 0.5 + 0.5) * 255; ni.data[i * 4 + 2] = (l * 0.5 + 0.5) * 255; ni.data[i * 4 + 3] = 255;
    ci.data[i * 4] = toSRGB(cR); ci.data[i * 4 + 1] = toSRGB(cG); ci.data[i * 4 + 2] = toSRGB(cB); ci.data[i * 4 + 3] = 255;
    oi.data[i * 4] = 255; oi.data[i * 4 + 1] = ro * 255; oi.data[i * 4 + 2] = me * 255; oi.data[i * 4 + 3] = 255;
  }
  cc.x.putImageData(ci, 0, 0); oc.x.putImageData(oi, 0, 0); nc.x.putImageData(ni, 0, 0);
  // rótulo del panel sobre la franja central
  cc.x.save(); cc.x.translate(strips[1] * tw + 3, 40); cc.x.rotate(Math.PI / 2); cc.x.font = '700 11px "Segoe UI", Arial'; cc.x.fillStyle = 'rgba(40,44,52,0.9)'; cc.x.fillText('RAD · NO PISAR · OSR', 0, 0); cc.x.restore();
  return { map: tex(cc.c), normal: tex(nc.c, 1, 1, false), orm: tex(oc.c, 1, 1, false) };
}

/**
 * Cara activa de los radiadores de la Golondrina, como los de la ISS: chapa de aluminio con pintura blanca de alta
 * emisividad (tipo Z-93, mate y apenas cálida), con los tubos de fluido en relieve a lo largo de la envergadura
 * (≈ 14 cm entre tubos, la cresta un poco más satinada y gris: la pintura es más fina ahí), cuatro bahías separadas
 * por las costillas con su fleje remachado, una banda de refuerzo en los bordes, grapas de los tubos, parches de
 * reparación de otro blanco, picaduras de micrometeoritos, amarilleo por UV a lo largo del centro y una mancha parda de
 * contaminación del RCS junto al borde de fuga (u bajo). BoxGeometry: u a lo largo de la cuerda (2,8 m), v de la
 * envergadura (9,8 m). Colores en lineal.
 */
export function radiatorFaceG() { return staticTextures('radiatorFaceG', () => generate_radiatorFaceG()); }
function generate_radiatorFaceG() {
  const W = 512, H = 2048, r = rng(5311);
  const hgt = new Float32Array(W * H), col = new Float32Array(W * H * 3), ro = new Float32Array(W * H), me = new Float32Array(W * H);
  const nA = periodicNoise(5317, 16), nB = periodicNoise(5323, 64);
  const NT = 20, pitch = W / NT, EDGE = 14, bays = [0, H / 4, H / 2, (3 * H) / 4, H];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, u = x / W, v = y / H;
    const big = fbm(nA, u * 4, v * 16, 3), fine = nB(u * 64, v * 256);
    // tubo: semicilindro bajo la pintura, con la línea de unión (filete de adhesivo) algo hundida a cada lado
    const ph = ((x + pitch / 2) % pitch) / pitch - 0.5, tw = 0.17;
    const tube = Math.abs(ph) < tw ? Math.sqrt(1 - (ph / tw) * (ph / tw)) : 0;
    const bond = Math.abs(Math.abs(ph) - tw) < 0.035 ? 1 : 0;
    let h = tube * 2.2 - bond * 0.5 + (fine - 0.5) * 0.25;
    // blanco Z-93: albedo lineal ≈ 0,7, tono algo cálido; manchas grandes de uso y amarilleo por UV hacia el centro
    const yel = 0.07 * Math.sin(Math.PI * v) * (0.6 + 0.8 * big);
    let k = 0.6 - 0.07 * (big - 0.5) - 0.04 * tube + 0.03 * fine - 0.08 * bond;
    let cR = k, cG = k * (1 - yel * 0.35), cB = k * (1 - yel * 1.3);
    let rough = 0.44 + 0.14 * (big - 0.5) - 0.2 * tube, metal = 0;   // satinada: el sol rasante corre por las crestas de los tubos
    // bandas de refuerzo en los bordes de la chapa (cuerda y envergadura): metal anodizado gris, con remaches
    const dE = Math.min(x, W - 1 - x);
    if (dE < EDGE) { const e = dE < 2 ? 0.45 : 1; cR = cG = cB = 0.34 * e; cB *= 1.04; rough = 0.42; metal = 0.85; h = dE < 2 ? -1 : 1.2;
      if ((y % 22) > 8 && (y % 22) < 13 && dE > 5 && dE < 10) { h = 2.2; cR = cG = cB = 0.55; rough = 0.3; } }
    // costillas entre bahías: fleje con dos filas de remaches
    for (const by of bays) { const d = Math.abs(y - by); if (d < 9 && dE >= EDGE) { cR = cG = cB = 0.5; rough = 0.5; metal = 0.6; h = d < 1.5 ? -1 : 1.4; if (d > 4 && d < 7 && (x % 18) < 4) { h = 2.4; cR = cG = cB = 0.68; } } }
    // contaminación del RCS: parda, densa en el borde de fuga y desvaneciéndose hacia la cuerda (sólo en la pintura)
    if (metal === 0) { const st = Math.exp(-u / 0.12) * (0.25 + 0.5 * big); cR *= 1 - st * 0.35; cG *= 1 - st * 0.45; cB *= 1 - st * 0.62; rough += st * 0.1; }
    hgt[i] = h; col[i * 3] = cR; col[i * 3 + 1] = cG; col[i * 3 + 2] = cB; ro[i] = rough; me[i] = metal;
  }
  // grapas sobre los tubos (abrazaderas de aluminio, escalonadas)
  for (let s = 0; s < NT; s++) for (let y = 60 + (s % 2) * 60; y < H - 20; y += 120) {
    const cx = s * pitch;
    if (cx < EDGE + 6 || cx > W - EDGE - 6) continue;
    for (let yy = y; yy < y + 7; yy++) for (let x = Math.floor(cx - 6); x <= cx + 6; x++) { const i = yy * W + x; hgt[i] += 1.1; col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = 0.5; ro[i] = 0.35; me[i] = 0.8; }
  }
  // parches de reparación: otro blanco (más frío y liso), con su borde de cinta
  for (let k = 0; k < 7; k++) {
    const w = 30 + r() * 60, hh = 40 + r() * 120, x0 = EDGE + 6 + r() * (W - 2 * EDGE - 12 - w), y0 = r() * (H - hh);
    for (let y = Math.floor(y0); y < y0 + hh; y++) for (let x = Math.floor(x0); x < x0 + w; x++) {
      const i = y * W + x, d = Math.min(x - x0, x0 + w - x, y - y0, y0 + hh - y);
      if (d < 2) { hgt[i] += 0.6; col[i * 3] *= 0.86; col[i * 3 + 1] *= 0.86; col[i * 3 + 2] *= 0.86; }
      else { col[i * 3] = 0.76; col[i * 3 + 1] = 0.77; col[i * 3 + 2] = 0.79; ro[i] = 0.5; }
    }
  }
  // picaduras de micrometeoritos (cráter oscuro con el aluminio a la vista y labio claro)
  for (let k = 0; k < 260; k++) {
    const px = r() * W, py = r() * H, pr = 0.8 + r() * r() * 2.6;
    for (let y = Math.floor(py - pr * 2); y <= py + pr * 2; y++) for (let x = Math.floor(px - pr * 2); x <= px + pr * 2; x++) {
      if (y < 0 || y >= H) continue; const q = Math.hypot(x - px, y - py) / pr, i = y * W + ((x + W) % W);
      if (q < 1) { hgt[i] -= 0.8; col[i * 3] = 0.3; col[i * 3 + 1] = 0.3; col[i * 3 + 2] = 0.31; me[i] = 0.7; ro[i] = 0.35; }
      else if (q < 2) hgt[i] += 0.25 * (2 - q);
    }
  }
  const cc = canvas(W, H), ci = cc.x.createImageData(W, H), oc = canvas(W, H), oi = oc.x.createImageData(W, H);
  for (let i = 0; i < W * H; i++) {
    ci.data[i * 4] = toSRGB(col[i * 3]); ci.data[i * 4 + 1] = toSRGB(col[i * 3 + 1]); ci.data[i * 4 + 2] = toSRGB(col[i * 3 + 2]); ci.data[i * 4 + 3] = 255;
    oi.data[i * 4] = 255; oi.data[i * 4 + 1] = Math.max(0, Math.min(1, ro[i])) * 255; oi.data[i * 4 + 2] = me[i] * 255; oi.data[i * 4 + 3] = 255;
  }
  cc.x.putImageData(ci, 0, 0); oc.x.putImageData(oi, 0, 0);
  // rótulos de servicio entre tubos (girados a lo largo de la envergadura) y número de panel
  cc.x.save(); cc.x.font = '700 12px "Segoe UI", Arial'; cc.x.fillStyle = 'rgba(46,52,64,0.85)';
  for (const [yy, t] of [[70, 'RAD · NO PISAR'], [H / 2 + 60, 'ATCS-2 · NH₃ · 26 bar'], [H - 260, 'RAD · NO PISAR']] as [number, string][]) {
    cc.x.save(); cc.x.translate(W / 2 - pitch / 2 + 3, yy); cc.x.rotate(Math.PI / 2); cc.x.fillText(t, 0, 0); cc.x.restore();
  }
  cc.x.fillStyle = 'rgba(150,30,22,0.8)'; cc.x.fillRect(EDGE + 4, H / 2 - 18, 6, 36);
  cc.x.restore();
  return { map: tex(cc.c), normal: tex(normalCanvas(hgt, W, H, 1.3), 1, 1, false), orm: tex(oc.c, 1, 1, false) };
}

/**
 * Tela beta del módulo habitable (fibra de vidrio con teflón, blanca mate): trama fina de sarga, acolchado en rombos
 * cosido (pespunte, apenas hundido: de lejos casi no se ve, de cerca da escala), lotes de tela de tono algo distinto,
 * amarilleo leve y manchas de manipulación. Mapa de color, normales y rugosidad.
 */
export function betaClothG() { return staticTextures('betaClothG', () => generate_betaClothG()); }
function generate_betaClothG() {
  const W = 1024, H = 1024, r = rng(612);
  const h = new Float32Array(W * H), col = new Float32Array(W * H), ro = new Float32Array(W * H);
  const n = periodicNoise(615, 8), m = periodicNoise(617, 32), Q = 128;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    const weave = ((x >> 1) + (y >> 1)) % 4 < 2 ? 0.35 : -0.35;               // sarga 2×2
    // rombos: distancia a las dos familias de diagonales
    const d1 = Math.abs((((x + y) % Q) + Q) % Q - Q / 2), d2 = Math.abs((((x - y) % Q) + Q) % Q - Q / 2);
    const dd = Math.min(Q / 2 - d1, Q / 2 - d2);
    const quilt = dd < 3 ? -2.2 * (1 - dd / 3) : 0.9 * Math.min(1, dd / 26);
    h[i] = weave * 0.5 + quilt;
    const big = fbm(n, x / W * 8, y / H * 8, 3), dirt = fbm(m, x / W * 32, y / H * 32, 2);
    col[i] = 0.66 + 0.05 * (big - 0.5) - 0.08 * Math.max(0, dirt - 0.5) - (dd < 2 ? 0.05 : 0);
    ro[i] = 0.86 + 0.06 * (big - 0.5);
  }
  const cc = canvas(W, H), ci = cc.x.createImageData(W, H), oc = canvas(W, H), oi = oc.x.createImageData(W, H);
  for (let i = 0; i < W * H; i++) {
    const v = col[i];
    ci.data[i * 4] = toSRGB(v); ci.data[i * 4 + 1] = toSRGB(v * 0.995); ci.data[i * 4 + 2] = toSRGB(v * 0.965); ci.data[i * 4 + 3] = 255;
    oi.data[i * 4] = 255; oi.data[i * 4 + 1] = ro[i] * 255; oi.data[i * 4 + 2] = 0; oi.data[i * 4 + 3] = 255;
  }
  cc.x.putImageData(ci, 0, 0); oc.x.putImageData(oi, 0, 0);
  // pespunte sobre las costuras de los rombos (puntadas cortas, apenas más oscuras)
  cc.x.strokeStyle = 'rgba(120,116,104,0.35)'; cc.x.lineWidth = 1; cc.x.setLineDash([3, 3]);
  for (let d = -W; d < W * 2; d += Q) { cc.x.beginPath(); cc.x.moveTo(d, 0); cc.x.lineTo(d + H, H); cc.x.stroke(); cc.x.beginPath(); cc.x.moveTo(d, H); cc.x.lineTo(d + H, 0); cc.x.stroke(); }
  for (let k = 0; k < 18; k++) { const x0 = r() * W, y0 = r() * H, rr = 20 + r() * 50; const gr = cc.x.createRadialGradient(x0, y0, 0, x0, y0, rr); gr.addColorStop(0, 'rgba(110,100,86,0.12)'); gr.addColorStop(1, 'rgba(110,100,86,0)'); cc.x.fillStyle = gr; cc.x.fillRect(x0 - rr, y0 - rr, rr * 2, rr * 2); }
  return { map: tex(cc.c, 3, 1), normal: tex(normalCanvas(h, W, H, 0.35), 3, 1, false), orm: tex(oc.c, 3, 1, false) };
}

/** Perfil de temperatura de la tobera de la Golondrina (fila 0 = garganta): por dentro, lo más caliente es la garganta
 *  y la pared se enfría hacia el labio (blanco amarillento → naranja → rojo opaco); por fuera brilla sólo la
 *  extensión enfriada por radiación, desde la junta, y se apaga hacia la salida. Canal rojo = temperatura relativa. */
export function nozzleHeatProfileG(inner: boolean) { return staticTextures(`nozzleHeatProfileG:${JSON.stringify([inner])}`, () => generate_nozzleHeatProfileG(inner)); }
function generate_nozzleHeatProfileG(inner: boolean) {
  const W = 512, H = 256, JOINT = 0.55, r = rng(inner ? 177 : 178), { c, x } = canvas(W, H), img = x.createImageData(W, H);
  const streak = Array.from({ length: 96 }, () => (r() - 0.5) * 0.07);
  const TUBES = 128;   // pared de tubos de refrigeración regenerativa (por dentro): cada tubo, una costilla más fría
  for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) {
    const v = y / H, s = streak[Math.floor(xx / W * 96)];
    // por dentro: la garganta casi blanca y un descenso rápido hacia el labio (rojo opaco): con el perfil anterior la
    // boca se leía como un disco emisivo parejo
    let T = inner ? 0.24 + 0.82 * Math.exp(-v / 0.2) : (v < JOINT ? 0.3 * (1 - 0.3 * v / JOINT) : 0.74 * Math.exp(-(v - JOINT) / 0.45) + 0.05);
    if (inner && v < JOINT) { const ph = (xx / W) * TUBES % 1; T *= 0.86 + 0.14 * Math.pow(Math.sin(ph * Math.PI), 0.6); }
    T = Math.max(0, Math.min(1, T + s * (0.5 + v)));
    const i = (y * W + xx) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = T * 255; img.data[i + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.flipY = false; t.wrapS = THREE.RepeatWrapping; return t;
}

/**
 * Luz que el motor de render no da y la nave necesita para leerse en el vacío: un piso de relleno difuso (la luz de
 * las estrellas y la Vía Láctea, y algo de rebote), un contraluz de Fresnel muy débil que recorta la silueta contra el
 * negro y, si macro > 0, variación de tono y rugosidad a gran escala en espacio del objeto (rompe la repetición de las
 * teselas). Los uniforms se comparten: la nave los ajusta en cada cuadro.
 *
 * Además reparte el relleno de la escena: la luz «de cielo» (ambiente y hemisféricas con suelo, el relleno genérico)
 * se escala por `sky` (en el vacío el lado en sombra tiene que quedar hondo: con todo el relleno el casco se lavaba en
 * gris), y la luz devuelta por el planeta (la hemisférica sin suelo, con el color del planeta) por `planet`: así la
 * sombra no es gris neutro sino teñida por lo que hay alrededor (azul bajo la Tierra, ocre junto a una luna).
 *
 * weather > 0 (pintura y tela del casco): desgaste a escala de metro en espacio del objeto: regueros de mugre hacia
 * popa y el hollín pardo de los propulsores de control alrededor de cada cuádruple (manchas en cruz siguiendo las
 * cuatro toberas tangenciales), con la pintura algo más áspera donde se manchó.
 */
export interface ShipLookU {
  fill: { value: THREE.Color }; rim: { value: THREE.Color }; sky: { value: number }; planet: { value: number };
  /** cuádruples del RCS sobre el casco: posición (w = intensidad), normal y eje tangente (marco de la nave) */
  sootP: { value: THREE.Vector4[] }; sootN: { value: THREE.Vector3[] }; sootA: { value: THREE.Vector3[] };
  /** Daño de los radiadores por lado (babor, estribor): 0 intacto, 1 fuera de servicio. */
  radDmg: { value: THREE.Vector2 };
  /** Calor del circuito primario por lado: modula el brillo de los paneles. */
  radHeat: { value: THREE.Vector2 };
  /** Multiplicador del hollín del RCS: crece con la hidracina quemada (alquitrán/PSC acumulado). */
  rcsGrime: { value: number };
}
export const SOOT_N = 8;
export function shipLookUniforms(): ShipLookU {
  return {
    fill: { value: new THREE.Color(0, 0, 0) }, rim: { value: new THREE.Color(0, 0, 0) }, sky: { value: 1 }, planet: { value: 1 },
    sootP: { value: Array.from({ length: SOOT_N }, () => new THREE.Vector4(0, 0, 1e4, 0)) },
    sootN: { value: Array.from({ length: SOOT_N }, () => new THREE.Vector3(0, 0, 1)) },
    sootA: { value: Array.from({ length: SOOT_N }, () => new THREE.Vector3(1, 0, 0)) },
    radDmg: { value: new THREE.Vector2() }, radHeat: { value: new THREE.Vector2() }, rcsGrime: { value: 1 },
  };
}
export function shipLook(mat: THREE.MeshStandardMaterial, U: ShipLookU, macro = 0, macroFreq = 0.35, weather = 0, heat = 0, ao = false, radiator = false) {
  const prev = mat.onBeforeCompile;
  const needPos = macro > 0 || weather > 0 || heat > 0 || ao || radiator;
  mat.onBeforeCompile = (sh, rr) => {
    prev?.call(mat, sh, rr);
    sh.uniforms.uShipFill = U.fill; sh.uniforms.uShipRim = U.rim; sh.uniforms.uShipSky = U.sky; sh.uniforms.uShipPlanet = U.planet;
    if (weather > 0) { sh.uniforms.uSootP = U.sootP; sh.uniforms.uSootN = U.sootN; sh.uniforms.uSootA = U.sootA; }
    if (radiator) { sh.uniforms.uRadDmg = U.radDmg; sh.uniforms.uRadHeat = U.radHeat; }
    if (weather > 0) sh.uniforms.uRCSGrime = U.rcsGrime;
    if (needPos) sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vLookPos;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvLookPos = transformed;');
    const noise = needPos ? `varying vec3 vLookPos;
float lkH(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float lkN(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(lkH(i), lkH(i + vec3(1, 0, 0)), f.x), mix(lkH(i + vec3(0, 1, 0)), lkH(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(lkH(i + vec3(0, 0, 1)), lkH(i + vec3(1, 0, 1)), f.x), mix(lkH(i + vec3(0, 1, 1)), lkH(i + vec3(1, 1, 1)), f.x), f.y), f.z); }` : '';
    const soot = weather > 0 ? `uniform vec4 uSootP[${SOOT_N}]; uniform vec3 uSootN[${SOOT_N}]; uniform vec3 uSootA[${SOOT_N}]; uniform float uRCSGrime;` : '';
    const radDmg = radiator ? 'uniform vec2 uRadDmg; uniform vec2 uRadHeat;' : '';
    const vary = macro > 0 ? `float lkM = lkN(vLookPos * ${macroFreq.toFixed(3)}) * 0.65 + lkN(vLookPos * ${(macroFreq * 2.9).toFixed(3)}) * 0.35;
roughnessFactor = clamp(roughnessFactor * (1.0 + (lkM - 0.5) * ${(1.4 * macro).toFixed(3)}), 0.04, 1.0);
diffuseColor.rgb *= 1.0 + (lkM - 0.5) * ${(0.35 * macro).toFixed(3)};` : '';
    const wear = weather > 0 ? `{
  vec3 wp = vLookPos;
  // regueros hacia popa: ruido estirado a lo largo del eje (las gotas de desgasificación y el polvo corren con el flujo
  // del RCS y del acople), más densos en la mitad de abajo
  float st = lkN(vec3(wp.x * 0.32, wp.y * 4.5, wp.z * 4.5)) * lkN(vec3(wp.x * 0.8 + 7.0, wp.y * 11.0, wp.z * 11.0));
  float grime = smoothstep(0.1, 0.42, st) * (0.55 + 0.45 * smoothstep(1.0, -1.5, wp.z));
  // hollín de los propulsores: cruz de manchas a lo largo de las toberas tangenciales, con borde deshilachado
  float sootK = 0.0;
  for (int i = 0; i < ${SOOT_N}; i++) {
    vec3 d = wp - uSootP[i].xyz; float h = dot(d, uSootN[i]); vec3 t = d - h * uSootN[i]; float r = length(t);
    vec3 tn = t / max(r, 1e-4), b = cross(uSootN[i], uSootA[i]);
    float lobe = pow(max(abs(dot(tn, uSootA[i])), abs(dot(tn, b))), 10.0);
    float fray = 0.6 + 0.8 * lkN(wp * 9.0 + float(i) * 3.1);
    sootK += uSootP[i].w * exp(-r / (0.35 + 0.55 * lobe)) * (0.3 + 0.7 * lobe) * smoothstep(0.2, 0.3, r) * step(-0.8, h) * fray;
  }
  sootK = clamp(sootK * uRCSGrime, 0.0, 0.85);   // el alquitrán se acumula con la hidracina quemada, saturando
  float w = grime * ${(0.38 * weather).toFixed(3)};
  diffuseColor.rgb *= (1.0 - w * vec3(0.9, 1.0, 1.15)) * (1.0 - sootK * vec3(0.62, 0.7, 0.8));
  roughnessFactor = clamp(roughnessFactor + sootK * 0.25 + w * 0.3, 0.04, 1.0);
}` : '';
    // revenido del calor alrededor del reactor y la tobera (marco de la nave: garganta en x ≈ −15,25): el metal pasó
    // por cientos de encendidos y queda pajizo-bronce cerca, azul violáceo un poco más lejos, con hollín del contraflujo
    const heatK = heat > 0 ? `{
  float dN = length(vLookPos - vec3(-15.2, 0.0, 0.0));
  float ht = exp(-max(0.0, dN - 0.9) / 1.4) * ${heat.toFixed(3)} * (0.75 + 0.5 * lkN(vLookPos * 2.3));
  vec3 temper = mix(vec3(0.6, 0.52, 1.0), vec3(1.1, 0.83, 0.5), smoothstep(0.35, 0.85, ht));
  diffuseColor.rgb *= mix(vec3(1.0), temper, clamp(ht * 1.3, 0.0, 0.8)) * (1.0 - 0.35 * smoothstep(0.65, 1.1, ht));
  roughnessFactor = clamp(roughnessFactor + ht * 0.18, 0.04, 1.0);
}` : '';
    // daño real de los radiadores (impactos de polvo, lazo con fuga): manchas irregulares y pérdida de blancura
    const radK = radiator ? `{
  float dmg = vLookPos.y > 0.0 ? uRadDmg.x : uRadDmg.y;
  float pock = lkN(vLookPos * 26.0);
  float k = clamp(dmg * (0.55 + 0.45 * pock), 0.0, 0.25);
  diffuseColor.rgb *= 1.0 - k * vec3(1.0, 0.86, 0.72);
  roughnessFactor = clamp(roughnessFactor + dmg * 0.22, 0.04, 1.0);
}` : '';
    // AO de contacto (anillos a lo largo del eje): juntas entre módulos, flejes del tanque, unión tanque-cono y domo
    const aoK = ao ? `{
  const vec4 AOR[11] = vec4[11](vec4(4.6, 0.0, 0.22, 0.45), vec4(9.0, 0.0, 0.2, 0.4), vec4(11.9, 0.0, 0.2, 0.4), vec4(3.0, 0.0, 0.3, 0.5),
    vec4(-6.0, 0.0, 0.11, 0.42), vec4(-3.2, 0.0, 0.11, 0.42), vec4(-0.4, 0.0, 0.11, 0.42), vec4(2.0, 0.0, 0.11, 0.42), vec4(3.6, 0.0, 0.5, 0.25),
    vec4(-9.4, 0.0, 0.35, 0.45), vec4(2.6, 0.0, 0.18, 0.3));
  float ao = 1.0;
  for (int i = 0; i < 11; i++) { float d = (vLookPos.x - AOR[i].x) / AOR[i].z; ao *= 1.0 - AOR[i].w * exp(-d * d); }
  reflectedLight.indirectDiffuse *= ao; reflectedLight.indirectSpecular *= ao;
  reflectedLight.directDiffuse *= mix(1.0, ao, 0.55); reflectedLight.directSpecular *= mix(1.0, ao, 0.4);
}` : '';
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform vec3 uShipFill; uniform vec3 uShipRim; uniform float uShipSky; uniform float uShipPlanet;
${noise}
${soot}
${radDmg}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
${vary}
${wear}
${heatK}
${radK}`)
      .replace('#include <lights_fragment_begin>', `#include <lights_fragment_begin>
#if defined( RE_IndirectDiffuse )
{
  vec3 lkSky = getAmbientLightIrradiance( ambientLightColor );
  #if ( NUM_HEMI_LIGHTS > 0 )
  for ( int i = 0; i < NUM_HEMI_LIGHTS; i ++ ) {
    vec3 hi = getHemisphereLightIrradiance( hemisphereLights[ i ], geometryNormal );
    if ( dot( hemisphereLights[ i ].groundColor, vec3( 1.0 ) ) > 1e-5 ) lkSky += hi; else irradiance += hi * ( uShipPlanet - 1.0 );
  }
  #endif
  irradiance -= lkSky * ( 1.0 - uShipSky );
}
#endif`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
{
  float lkV = saturate(dot(normal, normalize(vViewPosition)));
  reflectedLight.indirectDiffuse += material.diffuseContribution * uShipFill;
  reflectedLight.indirectSpecular += uShipRim * pow(1.0 - lkV, 4.0) * (material.specularColorBlended * 0.7 + material.diffuseContribution * 0.3);
}
${aoK}
${radiator ? `{
  // vLookPos está en el marco del segmento del ala (exterior.ts, wingSegGeo): x = cuerda (borde de ataque en +1,4 m,
  // con el colector de refrigerante), y = envergadura (signo = lado), z = espesor. El refrigerante entra caliente por
  // el colector y se enfría al cruzar la cuerda por los caños, así que el panel está más caliente junto al borde de
  // ataque. (Antes medía la distancia a x = −12,2, la raíz en el marco de la nave, que nunca se alcanza en este marco,
  // y multiplicaba vec3 × vec2: la cara activa no compilaba y no se dibujaba.)
  float rh = vLookPos.y > 0.0 ? uRadHeat.x : uRadHeat.y;
  float lead = exp(-max(0.0, 1.4 - vLookPos.x) * 1.1);
  float tubes = 0.5 + 0.5 * lkN(vLookPos * vec3(7.0, 26.0, 7.0));   // vetas a lo largo de la cuerda, como los caños
  totalEmissiveRadiance += rh * (0.25 + 0.75 * lead) * tubes * vec3(0.95, 0.30, 0.08) * 0.22;
}` : ''}`);
  };
  const pk = mat.customProgramCacheKey.bind(mat);
  mat.customProgramCacheKey = () => pk() + '|look3' + macro + '|' + macroFreq + '|' + weather + '|' + heat + (ao ? '|ao' : '') + (radiator ? '|rad' : '');
  mat.needsUpdate = true;
}

/**
 * Emisión de las plumas de hidrógeno de los motores térmicos (exterior.ts, hornero.ts, albatros.ts): pesos del núcleo,
 * de la capa de mezcla del labio y de la envolvente. El H₂ a ≈ 2700 K casi no emite en el visible: en el vacío la pluma
 * de un motor térmico nuclear es un resplandor tenue pegado a la boca que se pierde en pocos metros, no un chorro
 * blanco largo. (Antes el núcleo pesaba 6,5 y la envolvente 0,11: de costado se leía como la llama de un cohete
 * químico en el aire.)
 */
export const H2_PLUME = { core: 1.4, lip: 0.6, env: 0.016 };

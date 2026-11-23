// Detalle de superficie del exterior de la nave (y reutilizable por la estación): microrrelieve procedural en el
// shader, texturas de desgaste, mantas MLI, radiadores, escudo y un atlas de rótulos pequeños.
import * as THREE from 'three';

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
  const key = `micro${o.mode}|${o.freq}|${o.amp}|${near}|${far}|${rough}`;
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vMicroPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMicroPos = transformed;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vMicroPos;
float mHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float mNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(mHash(i), mHash(i + vec3(1, 0, 0)), f.x), mix(mHash(i + vec3(0, 1, 0)), mHash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(mHash(i + vec3(0, 0, 1)), mHash(i + vec3(1, 0, 1)), f.x), mix(mHash(i + vec3(0, 1, 1)), mHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float microH(vec3 p) {
  vec3 q = p * ${o.freq.toFixed(3)};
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
  float mFade = 1.0 - smoothstep(${near.toFixed(2)}, ${far.toFixed(2)}, length(vViewPosition));
  vec3 dpdx = dFdx(-vViewPosition), dpdy = dFdy(-vViewPosition);
  float h = microH(vMicroPos) * ${(o.amp / o.freq).toFixed(6)};   // metros
  float hx = dFdx(h), hy = dFdy(h);
  vec3 r1 = cross(dpdy, normal), r2 = cross(normal, dpdx);
  float det = dot(dpdx, r1);
  vec3 grad = sign(det) * (hx * r1 + hy * r2);
  normal = normalize(abs(det) * normal - grad * mFade);
}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = clamp(roughnessFactor * (1.0 + (mNoise(vMicroPos * ${(o.freq * 0.04).toFixed(3)}) - 0.5) * ${rough.toFixed(3)}), 0.04, 1.0);`);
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

// Exterior de la ECV-7 *Golondrina* (vista V). Marco de la nave: +X proa, +Y babor (izquierda), +Z arriba, metros.
// La arquitectura sigue la especificación (config.ts): módulo de tripulación con cabina vidriada (las ventanas son las
// mismas que se ven desde adentro), módulo habitable, anillo de pliegue, tanque de LH₂ con aislamiento multicapa,
// escudo de sombra, celosía con alas de radiadores, reactor NTR y tobera. Partes vivas: radiadores (despliegue real),
// anillo (formación y tránsito), tobera (calor), pluma, antena de alta ganancia (apunta a casa) y luces de navegación.
import * as THREE from 'three';
import { makeRcsJets, updateRcsJets } from './rcsJet.ts';
import { staticTextures } from './staticAssets.ts';
import { roundedBoxGeometry } from './staticGeometry.ts';
import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js';
import { mergeStatic } from './merge.ts';
import { lampFlicker, LAMP_K, pointLamp, markerLights, type Marker } from './artificialLight.ts';
import { tankBoilRate } from '../ship/ship.ts';
import { microDetail, shieldTextures, carbonTextures, dishTexture, stencilAtlas, hullPaintPBR, foilPBR, radiatorPBR, nozzleOuterPBR, heatGlow, ringPBR, coilPBR, betaClothG, mliWrinklePBR, radiatorFaceG, nozzleHeatProfileG, shipLook, shipLookUniforms, SOOT_N, H2_PLUME } from './exteriorFx.ts';
import { mergeGeometries as mergeGeoms } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Simulation } from '../sim/simulation.ts';
import { SHIP } from '../ship/config.ts';
import { serviceInterface } from '../ship/service.ts';
import { placeReceptacle } from './fillPort.ts';
import { blackbodyRGB } from '../universe/stellar.ts';

type V = THREE.Vector3;
const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** Ojos del piloto en el marco de la nave (cockpit/model.ts usa este origen). */
const EYE = V3(SHIP.length / 2 - 2, 0, 1.5);
const fromCockpit = (x: number, y: number, z: number) => V3(x, y, z).add(EYE);
/** Capa de los vidrios de la cabina: en la vista externa se dibujan al final, encima del interior que se ve a través. */
export const GLASS_LAYER = 3;

// ═══════════════════════════════ TEXTURAS PROCEDURALES ═══════════════════════════════

export function canvas(w: number, h: number) { const c = document.createElement('canvas'); c.width = w; c.height = h; return { c, x: c.getContext('2d')! }; }
export function rng(seed: number) { return () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }; }
export function tex(c: HTMLCanvasElement, rx = 1, ry = 1, srgb = true) {
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); t.anisotropy = 16;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t;
}

/** Paneles del casco: pintura térmica blanca con juntas, tapas de acceso, remaches y desgaste leve. */
export function hullTextures() {
  const W = 1024, H = 512, r = rng(31);
  const col = canvas(W, H), bump = canvas(W, H);
  col.x.fillStyle = '#d9dcdf'; col.x.fillRect(0, 0, W, H);
  bump.x.fillStyle = '#808080'; bump.x.fillRect(0, 0, W, H);
  // variación sutil de tono por panel
  const cols = 8, rows = 4;
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
    const v = 214 + Math.floor(r() * 16);
    col.x.fillStyle = `rgb(${v},${v + 2},${v + 4})`; col.x.fillRect(i * W / cols + 2, j * H / rows + 2, W / cols - 4, H / rows - 4);
  }
  // juntas
  for (const ctx of [col.x, bump.x]) {
    ctx.strokeStyle = ctx === col.x ? 'rgba(70,74,80,0.55)' : '#3a3a3a'; ctx.lineWidth = 3;
    for (let i = 0; i <= cols; i++) { ctx.beginPath(); ctx.moveTo(i * W / cols, 0); ctx.lineTo(i * W / cols, H); ctx.stroke(); }
    for (let j = 0; j <= rows; j++) { ctx.beginPath(); ctx.moveTo(0, j * H / rows); ctx.lineTo(W, j * H / rows); ctx.stroke(); }
  }
  // tapas de acceso y remaches
  for (let k = 0; k < 14; k++) {
    const x0 = r() * W, y0 = r() * H, w = 30 + r() * 60, h = 20 + r() * 40;
    col.x.strokeStyle = 'rgba(80,84,90,0.5)'; col.x.lineWidth = 2; col.x.strokeRect(x0, y0, w, h);
    bump.x.strokeStyle = '#555'; bump.x.lineWidth = 2; bump.x.strokeRect(x0, y0, w, h);
  }
  for (let i = 0; i <= cols; i++) for (let y = 6; y < H; y += 16) {
    for (const ctx of [col.x, bump.x]) { ctx.fillStyle = ctx === col.x ? 'rgba(120,124,130,0.7)' : '#b0b0b0'; ctx.beginPath(); ctx.arc(i * W / cols + 7, y, 1.6, 0, 7); ctx.fill(); }
  }
  // desgaste: suciedad de escape y micrometeoritos
  for (let k = 0; k < 900; k++) { col.x.fillStyle = `rgba(90,85,80,${r() * 0.12})`; col.x.fillRect(r() * W, r() * H, 1 + r() * 2, 1 + r() * 2); }
  // rugosidad: cada panel con su brillo (lotes de pintura distintos), manchas de manipulación y rayas finas
  const rough = canvas(W, H);
  rough.x.fillStyle = 'rgb(140,140,140)'; rough.x.fillRect(0, 0, W, H);
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) { const v = 118 + Math.floor(r() * 48); rough.x.fillStyle = `rgb(${v},${v},${v})`; rough.x.fillRect(i * W / cols, j * H / rows, W / cols, H / rows); }
  for (let k = 0; k < 60; k++) { const x0 = r() * W, y0 = r() * H, rr = 8 + r() * 40; const gr = rough.x.createRadialGradient(x0, y0, 0, x0, y0, rr); const v = r() < 0.5 ? 90 : 200; gr.addColorStop(0, `rgba(${v},${v},${v},0.35)`); gr.addColorStop(1, `rgba(${v},${v},${v},0)`); rough.x.fillStyle = gr; rough.x.fillRect(x0 - rr, y0 - rr, rr * 2, rr * 2); }
  for (let k = 0; k < 120; k++) { const x0 = r() * W, y0 = r() * H, l = 10 + r() * 50, a = r() * Math.PI; rough.x.strokeStyle = 'rgba(70,70,70,0.4)'; rough.x.lineWidth = 1; rough.x.beginPath(); rough.x.moveTo(x0, y0); rough.x.lineTo(x0 + Math.cos(a) * l, y0 + Math.sin(a) * l); rough.x.stroke(); }
  // ── desgaste de servicio ──
  // mugre acumulada a lo largo de las juntas (difusa, a ambos lados de la línea)
  col.x.save(); col.x.filter = 'blur(4px)'; col.x.strokeStyle = 'rgba(78,74,68,0.22)'; col.x.lineWidth = 10;
  for (let i = 0; i <= cols; i++) { col.x.beginPath(); col.x.moveTo(i * W / cols, 0); col.x.lineTo(i * W / cols, H); col.x.stroke(); }
  for (let j = 0; j <= rows; j++) { col.x.beginPath(); col.x.moveTo(0, j * H / rows); col.x.lineTo(W, j * H / rows); col.x.stroke(); }
  // manchas de manipulación alrededor de las tapas de acceso (guantes de EVA)
  for (let k = 0; k < 26; k++) { const x0 = r() * W, y0 = r() * H, rr = 10 + r() * 26; const gr = col.x.createRadialGradient(x0, y0, 0, x0, y0, rr); gr.addColorStop(0, 'rgba(96,90,82,0.16)'); gr.addColorStop(1, 'rgba(96,90,82,0)'); col.x.fillStyle = gr; col.x.fillRect(x0 - rr, y0 - rr, rr * 2, rr * 2); }
  col.x.restore();
  // regueros de desgasificación desde algunas juntas (a lo largo del eje: la presión empuja hacia popa)
  for (let k = 0; k < 40; k++) {
    const x0 = Math.floor(r() * cols) * W / cols + 4 + r() * 6, y0 = r() * H, l = 20 + r() * 70;
    const gr = col.x.createLinearGradient(0, y0, 0, y0 + l); gr.addColorStop(0, 'rgba(120,100,70,0.12)'); gr.addColorStop(1, 'rgba(120,100,70,0)');
    col.x.fillStyle = gr; col.x.fillRect(x0, y0, 1.5 + r() * 2, l);
  }
  // pintura saltada en los bordes de los paneles: deja ver la imprimación verdosa o el aluminio (más liso)
  for (let k = 0; k < 160; k++) {
    const edgeX = r() < 0.5, i = Math.floor(r() * (edgeX ? cols + 1 : rows + 1));
    const px = edgeX ? i * W / cols + (r() - 0.5) * 14 : r() * W, py = edgeX ? r() * H : i * H / rows + (r() - 0.5) * 14;
    const n = 5 + Math.floor(r() * 4), rr = 1 + r() * r() * 5, bare = r() < 0.35;
    const path = new Path2D(); for (let t = 0; t < n; t++) { const a = t / n * Math.PI * 2, d = rr * (0.5 + r() * 0.8); if (t) path.lineTo(px + Math.cos(a) * d, py + Math.sin(a) * d); else path.moveTo(px + Math.cos(a) * d, py + Math.sin(a) * d); } path.closePath();
    col.x.fillStyle = bare ? 'rgb(176,180,186)' : 'rgb(150,158,140)'; col.x.fill(path);
    bump.x.fillStyle = '#6a6a6a'; bump.x.fill(path);
    rough.x.fillStyle = bare ? 'rgb(70,70,70)' : 'rgb(190,190,190)'; rough.x.fill(path);
  }
  // número de panel, chico, en una esquina de algunos paneles
  col.x.font = '600 9px "Segoe UI", Arial, sans-serif'; col.x.fillStyle = 'rgba(60,68,86,0.55)';
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) if (r() < 0.6) col.x.fillText(`${String.fromCharCode(65 + j)}${i + 1}-${10 + Math.floor(r() * 89)}`, i * W / cols + 12, j * H / rows + 14);
  return { map: tex(col.c, 2, 1), bump: tex(bump.c, 2, 1, false), rough: tex(rough.c, 2, 1, false) };
}

/** Aislamiento multicapa (MLI): lámina arrugada con costuras acolchadas. */
export function mliTextures(seed: number, quilt = 128) {
  const W = 512, H = 512, r = rng(seed);
  const bump = canvas(W, H), rough = canvas(W, H);
  bump.x.fillStyle = '#808080'; bump.x.fillRect(0, 0, W, H);
  rough.x.fillStyle = '#5a5a5a'; rough.x.fillRect(0, 0, W, H);
  // arrugas: trazos irregulares claros y oscuros
  for (let k = 0; k < 1400; k++) {
    const x = r() * W, y = r() * H, l = 6 + r() * 26, a = r() * Math.PI;
    const v = Math.floor(90 + r() * 90);
    bump.x.strokeStyle = `rgb(${v},${v},${v})`; bump.x.lineWidth = 1 + r() * 2.5;
    bump.x.beginPath(); bump.x.moveTo(x, y); bump.x.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); bump.x.stroke();
    const g = Math.floor(40 + r() * 120);
    rough.x.strokeStyle = `rgb(${g},${g},${g})`; rough.x.lineWidth = 2 + r() * 4;
    rough.x.beginPath(); rough.x.moveTo(x, y); rough.x.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); rough.x.stroke();
  }
  // costuras del acolchado
  bump.x.strokeStyle = '#303030'; bump.x.lineWidth = 3;
  for (let x = 0; x <= W; x += quilt) { bump.x.beginPath(); bump.x.moveTo(x, 0); bump.x.lineTo(x, H); bump.x.stroke(); }
  for (let y = 0; y <= H; y += quilt) { bump.x.beginPath(); bump.x.moveTo(0, y); bump.x.lineTo(W, y); bump.x.stroke(); }
  return { bump: tex(bump.c, 1, 1, false), rough: tex(rough.c, 1, 1, false) };
}

/** Tela beta blanca con acolchado en rombos (módulo habitable). */
export function betaClothTextures() {
  const W = 512, H = 512;
  const col = canvas(W, H), bump = canvas(W, H);
  col.x.fillStyle = '#ecebe6'; col.x.fillRect(0, 0, W, H);
  bump.x.fillStyle = '#909090'; bump.x.fillRect(0, 0, W, H);
  const r = rng(77);
  for (let k = 0; k < 4000; k++) { const v = 225 + Math.floor(r() * 25); col.x.fillStyle = `rgb(${v},${v - 1},${v - 5})`; col.x.fillRect(r() * W, r() * H, 2, 2); }
  for (const ctx of [col.x, bump.x]) {
    ctx.strokeStyle = ctx === col.x ? 'rgba(150,148,140,0.6)' : '#404040'; ctx.lineWidth = 2;
    for (let d = -W; d < W * 2; d += 64) {
      ctx.beginPath(); ctx.moveTo(d, 0); ctx.lineTo(d + H, H); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(d, H); ctx.lineTo(d + H, 0); ctx.stroke();
    }
  }
  return { map: tex(col.c, 6, 2), bump: tex(bump.c, 6, 2, false) };
}

/** Radiador: panel blanco con tubos de calor y colector en la raíz. */
export function radiatorTextures() {
  const W = 512, H = 512;
  const col = canvas(W, H), bump = canvas(W, H);
  col.x.fillStyle = '#e9ecef'; col.x.fillRect(0, 0, W, H);
  bump.x.fillStyle = '#808080'; bump.x.fillRect(0, 0, W, H);
  for (let x = 12; x < W; x += 24) {
    col.x.fillStyle = 'rgba(160,168,176,0.65)'; col.x.fillRect(x, 0, 5, H);
    bump.x.fillStyle = '#d0d0d0'; bump.x.fillRect(x, 0, 5, H);
  }
  col.x.strokeStyle = 'rgba(90,96,104,0.8)'; col.x.lineWidth = 4; col.x.strokeRect(2, 2, W - 4, H - 4);
  return { map: tex(col.c), bump: tex(bump.c, 1, 1, false) };
}

/** Tobera: niobio oscuro con tubos de refrigeración regenerativa longitudinales. */
export function nozzleTextures() {
  const W = 1024, H = 128;
  const col = canvas(W, H), bump = canvas(W, H);
  col.x.fillStyle = '#4a4744'; col.x.fillRect(0, 0, W, H);
  for (let x = 0; x < W; x += 8) {
    col.x.fillStyle = x % 16 ? '#55514d' : '#3e3b38'; col.x.fillRect(x, 0, 6, H);
    bump.x.fillStyle = '#a0a0a0'; bump.x.fillRect(x, 0, 5, H); bump.x.fillStyle = '#404040'; bump.x.fillRect(x + 5, 0, 3, H);
  }
  // anillos de refuerzo
  for (const y of [18, 64, 110]) { col.x.fillStyle = '#2f2c2a'; col.x.fillRect(0, y, W, 5); bump.x.fillStyle = '#e0e0e0'; bump.x.fillRect(0, y, W, 5); }
  // revenido: el metal que pasó por cientos de encendidos queda azul-violáceo junto a la garganta (abajo en el lienzo),
  // pajizo-bronce en el medio y gris hacia la salida; con vetas por tubo (cada uno se calentó un poco distinto)
  { const gr = col.x.createLinearGradient(0, H, 0, 0);
    gr.addColorStop(0, 'rgba(70,72,150,0.55)'); gr.addColorStop(0.22, 'rgba(120,80,140,0.42)'); gr.addColorStop(0.45, 'rgba(178,138,70,0.38)'); gr.addColorStop(0.7, 'rgba(150,130,100,0.12)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    col.x.fillStyle = gr; col.x.fillRect(0, 0, W, H);
    const r = rng(41);
    for (let x0 = 0; x0 < W; x0 += 8) { const a = r() * 0.14; col.x.fillStyle = r() < 0.5 ? `rgba(30,30,60,${a})` : `rgba(200,170,110,${a})`; col.x.fillRect(x0, H * (0.2 + r() * 0.5), 6, H); } }
  return { map: tex(col.c), bump: tex(bump.c, 1, 1, false) };
}

/**
 * Interior de la tobera (u alrededor, v de la garganta a la salida; fila 0 = garganta). Arriba, la pared de tubos de
 * refrigeración regenerativa: 360 tubos que corren a lo largo (cada uno, un cilindro con su cresta clara y sus juntas
 * de soldadura oscuras) y que se ensanchan solos hacia la salida, como en las toberas reales, porque son siempre los
 * mismos. Revenido azul y pajizo cerca de la garganta, con vetas por tubo. En v ≈ 0,55, la brida abulonada donde
 * empieza la extensión enfriada por radiación: niobio liso y oscuro con marcas del repulsado.
 */
export function nozzleInnerTextures() { return staticTextures('nozzleInnerTextures', generateNozzleInnerTextures); }
function generateNozzleInnerTextures() {
  const W = 2048, H = 512, N = 360, JOINT = 0.55;
  const col = canvas(W, H), bump = canvas(W, H), rough = canvas(W, H);
  const ci = col.x.createImageData(W, H), bi = bump.x.createImageData(W, H), ri = rough.x.createImageData(W, H);
  const r = rng(907), jit = Array.from({ length: N }, () => r());
  const jy = Math.round(H * JOINT);
  for (let y = 0; y < H; y++) {
    const v = y / H;
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      let cr: number, cg: number, cb: number, h: number, ro: number;
      if (y < jy) {
        const ph = (x * N / W) % 1, k = Math.floor(x * N / W) % N;
        const crest = Math.pow(Math.sin(Math.PI * ph), 0.7);           // el tubo, redondo
        const seam = Math.exp(-Math.pow((ph < 0.5 ? ph : 1 - ph) / 0.06, 2));   // la soldadura entre tubos
        const base = 0.42 + 0.3 * crest - 0.22 * seam + (jit[k] - 0.5) * 0.06;
        // revenido: azul-violáceo junto a la garganta, pajizo-bronce en el medio, metal hacia la junta
        const tz = Math.min(1, v / JOINT);
        const blue = Math.exp(-Math.pow(tz / 0.22, 2)), straw = Math.exp(-Math.pow((tz - 0.45) / 0.2, 2));
        const vj = (jit[(k * 7) % N] - 0.5) * 0.3;
        cr = base * (0.82 - 0.16 * blue + 0.16 * straw * (1 + vj));
        cg = base * (0.8 - 0.12 * blue + 0.08 * straw * (1 + vj));
        cb = base * (0.78 + 0.14 * blue - 0.14 * straw);
        h = 0.25 + 0.7 * crest - 0.4 * seam; ro = 0.32 + 0.2 * seam;
      } else {
        // extensión de niobio: oscura, con marcas circunferenciales del repulsado y un brillo pardo del calor arriba
        const ext = (y - jy) / (H - jy);
        const spin = 0.04 * Math.sin(y * 1.7 + Math.sin(x * 0.01) * 2) + 0.02 * Math.sin(y * 7.3);
        const g0 = 0.3 + spin + 0.05 * (1 - ext);
        cr = g0 * 1.02 + 0.06 * (1 - ext); cg = g0 * 0.98 + 0.02 * (1 - ext); cb = g0 * 1.05;
        h = 0.5 + spin * 3; ro = 0.55;
      }
      // la brida de la junta: banda oscura con su borde claro
      const dj = y - jy;
      if (dj >= -6 && dj < 8) { const e = dj < -3 || dj > 5 ? 0.55 : 0.18; cr = cg = cb = e; h = dj < -3 || dj > 5 ? 0.95 : 0.6; ro = 0.4; }
      ci.data[i] = Math.min(255, cr * 255); ci.data[i + 1] = Math.min(255, cg * 255); ci.data[i + 2] = Math.min(255, cb * 255); ci.data[i + 3] = 255;
      bi.data[i] = bi.data[i + 1] = bi.data[i + 2] = h * 255; bi.data[i + 3] = 255;
      ri.data[i] = ri.data[i + 1] = ri.data[i + 2] = ro * 255; ri.data[i + 3] = 255;
    }
  }
  col.x.putImageData(ci, 0, 0); bump.x.putImageData(bi, 0, 0); rough.x.putImageData(ri, 0, 0);
  // pernos de la brida
  for (let k = 0; k < 96; k++) { const x = (k + 0.5) * W / 96; col.x.fillStyle = '#9a9894'; col.x.beginPath(); col.x.arc(x, jy + 1, 2.2, 0, 7); col.x.fill(); }
  const mk = (c: HTMLCanvasElement, srgb: boolean) => { const t = tex(c, 1, 1, srgb); t.flipY = false; t.anisotropy = 8; t.needsUpdate = true; return t; };
  return { map: mk(col.c, true), bump: mk(bump.c, false), rough: mk(rough.c, false) };
}

/**
 * Cara de salida del núcleo del reactor (vista a través de la garganta): elementos combustibles hexagonales de grafito
 * con sus canales de hidrógeno (siete por elemento a esta escala), juntas oscuras entre elementos y el reflector liso
 * alrededor. El mapa emisivo marca los canales: brillan cuando el motor funciona (≈ 2700 K) y quedan rojos un rato con
 * el calor residual.
 */
function coreFaceTextures() {
  const S = 1024, col = canvas(S, S), em = canvas(S, S), r = rng(311);
  const c = S / 2, Rcore = S * 0.4, Rrefl = S * 0.49;
  col.x.fillStyle = '#1b1b1d'; col.x.fillRect(0, 0, S, S);
  em.x.fillStyle = '#000'; em.x.fillRect(0, 0, S, S);
  // reflector (berilio) alrededor del núcleo: anillo liso algo más claro
  col.x.fillStyle = '#3a3a3c'; col.x.beginPath(); col.x.arc(c, c, Rrefl, 0, 7); col.x.fill();
  col.x.fillStyle = '#161618'; col.x.beginPath(); col.x.arc(c, c, Rcore + 3, 0, 7); col.x.fill();
  const a = 15;                    // lado del hexágono (px)
  const hw = Math.sqrt(3) * a;     // ancho entre caras
  const hexPath = (x: CanvasRenderingContext2D, cx: number, cy: number, s: number) => { x.beginPath(); for (let k = 0; k < 6; k++) { const t = Math.PI / 6 + k * Math.PI / 3; x[k ? 'lineTo' : 'moveTo'](cx + s * Math.cos(t), cy + s * Math.sin(t)); } x.closePath(); };
  for (let row = -40; row <= 40; row++) for (let q = -40; q <= 40; q++) {
    const cx = c + hw * (q + (row & 1) * 0.5), cy = c + row * a * 1.5;
    if (Math.hypot(cx - c, cy - c) > Rcore - a) continue;
    const sh = 40 + r() * 14;
    col.x.fillStyle = 'rgb(' + sh + ',' + sh + ',' + (sh + 3) + ')'; hexPath(col.x, cx, cy, a - 1.2); col.x.fill();
    // brillo residual por elemento (unos más calientes que otros) y sus canales
    const hot = 0.55 + 0.45 * r();
    em.x.fillStyle = 'rgba(255,255,255,' + (0.1 * hot) + ')'; hexPath(em.x, cx, cy, a - 1.2); em.x.fill();
    const holes: [number, number][] = [[0, 0]];
    for (let k = 0; k < 6; k++) { const t = k * Math.PI / 3; holes.push([Math.cos(t) * a * 0.55, Math.sin(t) * a * 0.55]); }
    for (const [hx, hy] of holes) {
      col.x.fillStyle = '#060607'; col.x.beginPath(); col.x.arc(cx + hx, cy + hy, 2.1, 0, 7); col.x.fill();
      em.x.fillStyle = 'rgba(255,255,255,' + hot + ')'; em.x.beginPath(); em.x.arc(cx + hx, cy + hy, 2.3, 0, 7); em.x.fill();
    }
  }
  const t1 = tex(col.c), t2 = tex(em.c);
  t1.anisotropy = t2.anisotropy = 8;
  return { map: t1, emissive: t2 };
}

/** Rótulo pintado (nombre, matrícula, advertencias) sobre fondo transparente. */
export function decalTexture(lines: { text: string; size: number; color: string; weight?: number }[], w = 1024, h = 256, emblem = false) {
  const { c, x } = canvas(w, h);
  x.clearRect(0, 0, w, h);
  let y = 0;
  const total = lines.reduce((s, l) => s + l.size * 1.15, 0);
  y = (h - total) / 2;
  const cx = emblem ? w * 0.58 : w / 2;
  for (const l of lines) {
    x.font = `${l.weight ?? 700} ${l.size}px "Segoe UI", system-ui, sans-serif`; x.fillStyle = l.color; x.textAlign = 'center'; x.textBaseline = 'top';
    x.fillText(l.text, cx, y); y += l.size * 1.15;
  }
  if (emblem) {
    // golondrina estilizada dentro de un círculo
    const ex = w * 0.12, ey = h / 2, R = h * 0.36;
    x.strokeStyle = '#1d3f73'; x.lineWidth = 8; x.beginPath(); x.arc(ex, ey, R, 0, 7); x.stroke();
    x.fillStyle = '#1d3f73'; x.beginPath();
    x.moveTo(ex - R * 0.75, ey + R * 0.05); x.quadraticCurveTo(ex - R * 0.1, ey - R * 0.25, ex + R * 0.2, ey - R * 0.55);
    x.quadraticCurveTo(ex + R * 0.05, ey - R * 0.1, ex + R * 0.75, ey - R * 0.35); x.quadraticCurveTo(ex + R * 0.2, ey + R * 0.05, ex + R * 0.1, ey + R * 0.25);
    x.lineTo(ex + R * 0.45, ey + R * 0.6); x.lineTo(ex - R * 0.05, ey + R * 0.3); x.quadraticCurveTo(ex - R * 0.35, ey + R * 0.25, ex - R * 0.75, ey + R * 0.05);
    x.fill();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16;
  return t;
}

// ═══════════════════════════════ GEOMETRÍA ═══════════════════════════════

/** Casco "lofteado" a lo largo de X: secciones elípticas (radio r, factor vertical kz, centro zc). */
export type Station = { x: number; r: number; kz?: number; zc?: number; top?: number; bot?: number; n?: number };
/** Punto de la sección: mitad superior superelipse de exponente n (techo plano con n > 2), inferior elíptica. */
function sectionPoint(st: Station, a: number): [number, number] {
  const c = Math.cos(a), sn = Math.sin(a);
  const top = st.top ?? st.r * (st.kz ?? 1), bot = st.bot ?? st.r * (st.kz ?? 1);
  const n = sn >= 0 ? (st.n ?? 2) : 2;
  const e = 2 / n;
  return [st.r * Math.sign(c) * Math.pow(Math.abs(c), e), (st.zc ?? 0) + (sn >= 0 ? top : bot) * Math.sign(sn) * Math.pow(Math.abs(sn), e)];
}
export function loft(stations: Station[], seg = 48, uRepeat = 1): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  let acc = 0;
  stations.forEach((s, i) => {
    if (i > 0) acc += Math.hypot(s.x - stations[i - 1].x, s.r - stations[i - 1].r);
    for (let j = 0; j <= seg; j++) {
      const a = (j / seg) * Math.PI * 2;
      const [yy, zz] = sectionPoint(s, a);
      pos.push(s.x, yy, zz);
      uv.push((j / seg) * uRepeat, acc / 4);
    }
  });
  for (let i = 0; i < stations.length - 1; i++) for (let j = 0; j < seg; j++) {
    const a = i * (seg + 1) + j, b = a + seg + 1;
    idx.push(a, a + 1, b, b, a + 1, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}
/**
 * Superficie de revolución partida en gajos (las mantas de un tanque): cada gajo con sus propios vértices, u de 0 a 1
 * en el gajo y v en metros / vLen con un corrimiento al azar por gajo (la misma tesela no queda alineada con la del
 * vecino). Normales analíticas de la superficie de revolución: no hay quiebre de sombreado en las costuras.
 */
export function goreLoft(st: Station[], gores: number, segPer: number, a0: number, vLen: number, seed: number): THREE.BufferGeometry {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [], r = rng(seed);
  const acc = [0]; for (let i = 1; i < st.length; i++) acc.push(acc[i - 1] + Math.hypot(st[i].x - st[i - 1].x, st[i].r - st[i - 1].r));
  const meridian = st.map((_, i) => { const a = st[Math.max(0, i - 1)], b = st[Math.min(st.length - 1, i + 1)]; const tx = b.x - a.x, tr = b.r - a.r, l = Math.hypot(tx, tr) || 1; return [-tr / l, tx / l]; });
  const n = st.length, cols = segPer + 1;
  for (let g = 0; g < gores; g++) {
    const off = r(), base = pos.length / 3;
    for (let i = 0; i < n; i++) for (let j = 0; j <= segPer; j++) {
      const a = a0 + ((g * segPer + j) / (gores * segPer)) * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a);
      pos.push(st[i].x, st[i].r * c, st[i].r * sn);
      const [nx, nr] = meridian[i]; nrm.push(nx, nr * c, nr * sn);
      uv.push(j / segPer, acc[i] / vLen + off);
    }
    for (let i = 0; i < n - 1; i++) for (let j = 0; j < segPer; j++) {
      const p = base + i * cols + j, q = p + cols;
      idx.push(p, p + 1, q, q, p + 1, q + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx);
  return geo;
}
/** Altura del casco (z superior) en (x, y) para una estación interpolada. */
function hullTopAt(stations: Station[], x: number, y: number) {
  let s0 = stations[0], s1 = stations[stations.length - 1];
  for (let i = 0; i < stations.length - 1; i++) if (x >= stations[i].x && x <= stations[i + 1].x) { s0 = stations[i]; s1 = stations[i + 1]; break; }
  const t = Math.max(0, Math.min(1, (x - s0.x) / Math.max(1e-6, s1.x - s0.x)));
  const L = (a: number, b: number) => a + (b - a) * t;
  const r = L(s0.r, s1.r), top = L(s0.top ?? s0.r * (s0.kz ?? 1), s1.top ?? s1.r * (s1.kz ?? 1)), n = L(s0.n ?? 2, s1.n ?? 2), zc = L(s0.zc ?? 0, s1.zc ?? 0);
  return Math.abs(y) >= r ? zc : zc + top * Math.pow(1 - Math.pow(Math.abs(y) / r, n), 1 / n);
}
/** Barra (tubo o perfil) entre dos puntos. */
export function strut(a: V, b: V, r: number, mat: THREE.Material, seg = 8): THREE.Mesh {
  const d = new THREE.Vector3().subVectors(b, a);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), seg), mat);
  m.position.copy(a).addScaledVector(d, 0.5);
  m.quaternion.setFromUnitVectors(V3(0, 1, 0), d.normalize());
  return m;
}

/** Franja de rótulo sobre un cilindro de eje X (lado s = +1 babor / −1 estribor): el texto corre a lo largo del eje
 *  y se lee de izquierda a derecha visto desde afuera. phi0: altura angular del centro; span: alto angular. */
export function decalStrip(x0: number, x1: number, s: number, r: number, span: number, phi0: number): THREE.BufferGeometry {
  const nx = 24, ny = 6, pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    const u = i / nx, v = j / ny;
    // babor: visto desde +Y la derecha de la pantalla es −X; estribor: +X
    const x = s > 0 ? x1 - u * (x1 - x0) : x0 + u * (x1 - x0);
    const phi = phi0 + (v - 0.5) * span;
    pos.push(x, s * r * Math.cos(phi), r * Math.sin(phi));
    uv.push(u, v);
  }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const a = j * (nx + 1) + i, b = a + nx + 1;
    idx.push(a, a + 1, b, a + 1, b + 1, b);   // normal hacia afuera en ambos lados
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals(); return g;
}

// ═══════════════════════════════ NAVE ═══════════════════════════════

export interface ShipExterior {
  group: THREE.Group;
  /** Chorros del RCS (grupo propio: se dibujan en las dos vistas). */
  jets: THREE.Group;
  update(sim: Simulation, dt: number, now: number): void;
  /** cam: posición de la cámara (mundo), para integrar las plumas a lo largo del rayo de vista. */
  updateJets(sim: Simulation, dt: number, now: number, cam: THREE.Vector3): void;
  /** Mapa de entorno (PMREM) para los reflejos; k escala todos los materiales. */
  setEnv(env: THREE.Texture, k: number): void;
  /** Posición de la cámara (mundo) para orientar los destellos de las luces. */
  setCamera(p: THREE.Vector3): void;
  /** Luces que sólo existen mientras están encendidas (chorro, tobera caliente), en el orden en que se encienden:
   *  la escena compila en segundo plano los programas con 1, 2… de ellas (si no, el primer encendido trababa el juego). */
  eventLights: THREE.Light[];
}

export function buildShipExterior(): ShipExterior {
  const g = new THREE.Group();
  const all: THREE.Mesh[] = [];
  const add = <T extends THREE.Object3D>(o: T, parent: THREE.Object3D = g) => { parent.add(o); o.traverse(c => { if ((c as THREE.Mesh).isMesh) all.push(c as THREE.Mesh); }); return o; };

  // ── materiales ──
  // pintura del casco con mapa de normales y ORM (rugosidad y metalicidad: la pintura saltada deja ver aluminio)
  const hullT = hullPaintPBR();
  const M = {
    hull: new THREE.MeshStandardMaterial({ map: hullT.map, normalMap: hullT.normal, normalScale: new THREE.Vector2(1, 1), roughnessMap: hullT.orm, metalnessMap: hullT.orm, roughness: 1, metalness: 1 }),
    beta: (() => { const t = betaClothG(); return new THREE.MeshStandardMaterial({ map: t.map, normalMap: t.normal, roughnessMap: t.orm, roughness: 1, metalness: 0 }); })(),
    // kapton aluminizado (ámbar): flejes, bandeja de cables, sensores (facetas de lámina estrujada)
    mliGold: (() => { const t = foilPBR(23, true); for (const x of [t.map, t.normal, t.orm]) x.repeat.set(2, 2);
      return new THREE.MeshStandardMaterial({ map: t.map, normalMap: t.normal, normalScale: new THREE.Vector2(1, 1), roughnessMap: t.orm, metalnessMap: t.orm, roughness: 1, metalness: 1 }); })(),
    // manta del tanque: lámina arrugada por gajo (ver tankGores), sin el abombado por manta que se leía como tablero
    mliTank: (() => { const t = mliWrinklePBR(31);
      return new THREE.MeshStandardMaterial({ map: t.map, normalMap: t.normal, normalScale: new THREE.Vector2(1, 1), roughnessMap: t.orm, metalnessMap: t.orm, roughness: 1, metalness: 1 }); })(),
    // cara activa de los radiadores: pintura blanca de alta emisividad con los tubos en relieve (como la ISS: se leía
    // como un panel solar con los espejos OSR que reflejaban el negro); el dorso, pintura blanca con los tubos (rad)
    radOSR: (() => { const t = radiatorFaceG(); return new THREE.MeshStandardMaterial({ map: t.map, normalMap: t.normal, roughnessMap: t.orm, metalnessMap: t.orm, roughness: 1, metalness: 1 }); })(),
    alu: new THREE.MeshStandardMaterial({ color: 0xb9bec5, roughness: 0.38, metalness: 0.85 }),
    darkAlu: new THREE.MeshStandardMaterial({ color: 0x4a4f57, roughness: 0.5, metalness: 0.7 }),
    graphite: (() => { const t = carbonTextures(); return new THREE.MeshStandardMaterial({ color: 0x2a2d31, bumpMap: t.bump, bumpScale: 0.6, roughnessMap: t.rough, roughness: 0.9, metalness: 0.3 }); })(),
    black: new THREE.MeshStandardMaterial({ color: 0x111215, roughness: 0.8, metalness: 0.1 }),
    shield: (() => { const t = shieldTextures(); return new THREE.MeshStandardMaterial({ color: 0x6b6d70, bumpMap: t.bump, bumpScale: 0.8, roughnessMap: t.rough, roughness: 0.95, metalness: 0.88 }); })(),
    glass: new THREE.MeshPhysicalMaterial({ color: 0x0c1218, roughness: 0.04, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.02, emissive: 0x081420, emissiveIntensity: 0.35, transparent: true, opacity: 0.6, depthWrite: false }),
    rad: (() => { const t = radiatorPBR(); return new THREE.MeshStandardMaterial({ map: t.map, normalMap: t.normal, roughnessMap: t.orm, roughness: 1, metalness: 0, side: THREE.DoubleSide }); })(),
    // tobera: el brillo es de cuerpo negro según un perfil de temperatura (heatGlow), no un color fijo
    nozzle: (() => {
      const t = nozzleOuterPBR();
      return new THREE.MeshStandardMaterial({ map: t.map, normalMap: t.normal, roughnessMap: t.orm, metalnessMap: t.orm, roughness: 1, metalness: 1, side: THREE.DoubleSide, emissive: 0xffffff, emissiveMap: nozzleHeatProfileG(false) });
    })(),
    nozzleIn: (() => {
      const t = nozzleInnerTextures();
      // la capa de óxido del revenido refleja casi como un dieléctrico: más difusa que el metal pulido (si no, por
      // dentro, con la luz que entra por la boca, se vería negra)
      return new THREE.MeshStandardMaterial({ map: t.map, bumpMap: t.bump, bumpScale: 1.2, roughnessMap: t.rough, roughness: 1, metalness: 0.4, side: THREE.DoubleSide, emissive: 0xffffff, emissiveMap: nozzleHeatProfileG(true) });
    })(),
    throatCu: new THREE.MeshStandardMaterial({ color: 0x8a5a3c, roughness: 0.42, metalness: 0.7, side: THREE.DoubleSide, emissive: 0x000000 }),   // aleación de cobre (GRCop) de la garganta
    coreFace: (() => { const t = coreFaceTextures(); return new THREE.MeshStandardMaterial({ map: t.map, emissiveMap: t.emissive, emissive: 0x000000, roughness: 0.85, metalness: 0.15, side: THREE.DoubleSide }); })(),
    stripe: (() => { const { c, x } = canvas(256, 32); for (let i = -2; i < 20; i++) { x.fillStyle = i % 2 ? '#1a1a1a' : '#e8b41c'; x.beginPath(); x.moveTo(i * 16, 32); x.lineTo(i * 16 + 16, 32); x.lineTo(i * 16 + 32, 0); x.lineTo(i * 16 + 16, 0); x.fill(); } return new THREE.MeshStandardMaterial({ map: tex(c, 6, 1), roughness: 0.6 }); })(),
  };
  // La capota no es un vidrio oscuro: desde fuera tiene que verse el interior real a través de ella. El vidrio de los
  // instrumentos sigue siendo oscuro; el de la cabina es una lámina casi clara con reflejo y un tinte azul muy leve.
  const canopyMat = M.glass.clone();
  canopyMat.color.setHex(0xa8c6df); canopyMat.opacity = 0.16;

  // ── microrrelieve (sólo de cerca): piel de naranja en la pintura, cepillado en el aluminio y, en la lámina MLI,
  // facetas arrugadas que destellan cuando el sol o la cámara se mueven ──
  microDetail(M.hull, { mode: 0, freq: 60, amp: 0.05, far: 9, rough: 0.5 });
  microDetail(M.alu, { mode: 1, freq: 260, amp: 0.05, near: 0.8, far: 5, rough: 0.6 });
  microDetail(M.darkAlu, { mode: 1, freq: 260, amp: 0.04, near: 0.8, far: 5, rough: 0.5 });
  microDetail(M.mliGold, { mode: 2, freq: 12, amp: 0.05, near: 1.5, far: 10, rough: 0.3 });
  const nozzleHeatU = heatGlow(M.nozzle, 1), nozzleInHeatU = heatGlow(M.nozzleIn, 0.8);

  // ── 1 · Casco: módulo de tripulación + módulo habitable (loft continuo) ──
  const nose: Station[] = [
    { x: 4.6, r: 2.2 }, { x: 9.0, r: 2.2 }, { x: 12.0, r: 2.2 }, { x: 12.6, r: 2.15, kz: 0.97, n: 2.1 },
    { x: 13.2, r: 1.76, top: 1.27, bot: 1.42, n: 2.6 }, { x: 13.9, r: 1.56, top: 1.2, bot: 1.27, n: 3.2 }, { x: 14.6, r: 1.38, top: 1.04, bot: 1.08, n: 3.6 },
    { x: 15.1, r: 1.1, top: 0.9, bot: 0.95, n: 2.6 }, { x: 15.4, r: 0.98, kz: 0.85 },
    // hombro que cierra la proa: baja hasta quedar dentro del adaptador de acople (sin ranura hacia el interior)
    { x: 15.47, r: 0.9, kz: 0.92 }, { x: 15.53, r: 0.79, kz: 1 },
  ];
  // uRepeat 1: paneles de ≈ 0,9 × 1 m (con 4 quedaban tiras de 22 cm que hacían moiré a distancia)
  const crew = new THREE.Mesh(loft(nose.slice(1), 64, 1), M.hull);
  add(crew);
  // módulo habitable con tela beta (por fuera del casco) y anillos de unión
  const hab = new THREE.Mesh(new THREE.CylinderGeometry(2.24, 2.24, 4.4, 64, 1, true), M.beta);
  hab.rotation.z = Math.PI / 2; hab.position.x = 6.8; add(hab);
  // anillos de unión entre módulos, semihundidos en el casco (no aros flotantes)
  for (const [x, rr] of [[4.6, 2.22], [9.0, 2.22], [11.9, 2.19]] as [number, number][]) { const ring = new THREE.Mesh(new THREE.TorusGeometry(rr, 0.05, 8, 64), M.alu); ring.rotation.y = Math.PI / 2; ring.position.x = x; add(ring); }
  // mamparo trasero del módulo habitable (cono de unión al tanque)
  const coneMat = M.mliTank.clone();
  for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap'] as const) { const t = (M.mliTank[k] as THREE.Texture).clone(); t.repeat.set(8, 0.82); coneMat[k] = t; }
  const cone = add(new THREE.Mesh(loft([{ x: 3.0, r: 3.12 }, { x: 3.7, r: 2.9 }, { x: 4.6, r: 2.2 }], 64), coneMat));

  // ── cabina vidriada: las mismas ventanas que se ven desde el asiento ──
  const W = {
    baseL: fromCockpit(1.15, 0.92, -0.40), baseR: fromCockpit(1.15, -0.92, -0.40),
    topL: fromCockpit(0.80, 0.82, 0.33), topR: fromCockpit(0.80, -0.82, 0.33),
    roofL: fromCockpit(-0.08, 0.70, 0.60), roofR: fromCockpit(-0.08, -0.70, 0.60),
    sideBL: fromCockpit(-0.22, 1.00, -0.30), sideBR: fromCockpit(-0.22, -1.00, -0.30),
    sillL: fromCockpit(0.95, 1.00, -0.33), sillR: fromCockpit(0.95, -1.00, -0.33),
  };
  const glassPanes: [V, V, V, V][] = [
    [W.baseR, W.baseL, W.topL, W.topR], [W.topR, W.topL, W.roofL, W.roofR],
    [W.baseL, W.sillL, W.topL, W.topL], [W.sillL, W.sideBL, W.roofL, W.topL],
    [W.sillR, W.baseR, W.topR, W.topR], [W.sideBR, W.sillR, W.topR, W.roofR],
  ];
  void glassPanes;
  const skinMat = M.hull.clone(); skinMat.side = THREE.DoubleSide;
  const canopySkinEarly: THREE.Object3D[] = [];
  // ── capota: el revestimiento pasa D por encima del plano de cada vidrio (desplazamiento de Minkowski del poliedro
  // vidriado: caras planas + montantes cilíndricos de radio D en las aristas + esferas en los vértices). En cada cara
  // se abre la ventana con el ancho de los montantes interiores (≈ 12 cm entre dos vidrios), esquinas redondeadas,
  // un burlete oscuro y el vidrio hundido D. Las esquinas de los vidrios son las del interior: la vista del piloto no cambia.
  const D = 0.05, WIN = 0.06, RC = 0.075;
  const topM = W.topL.clone().add(W.topR).multiplyScalar(0.5), roofM = W.roofL.clone().add(W.roofR).multiplyScalar(0.5);
  type Pane = { pts: V[]; inset: number[]; n: V };
  const pane = (pts: V[], inset: number[]): Pane => {
    const c = pts.reduce((a, q) => a.add(q), V3(0, 0, 0)).multiplyScalar(1 / pts.length);
    const n = new THREE.Vector3().crossVectors(pts[1].clone().sub(pts[0]), pts[2].clone().sub(pts[0])).normalize();
    if (n.dot(c.clone().sub(EYE)) < 0) n.negate();
    return { pts, inset, n };
  };
  const panes = {
    ws: pane([W.baseR, W.baseL, W.topL, W.topR], [WIN, WIN, WIN, WIN]),
    roofR: pane([W.topR, topM, roofM, W.roofR], [WIN, 0.028, WIN, WIN]),    // el techo lleva el nervio central del interior
    roofL: pane([topM, W.topL, W.roofL, roofM], [WIN, WIN, WIN, 0.028]),
    lTri: pane([W.baseL, W.sillL, W.topL], [WIN, WIN, WIN]),
    lQuad: pane([W.sillL, W.sideBL, W.roofL, W.topL], [WIN, WIN, WIN, WIN]),
    rTri: pane([W.sillR, W.baseR, W.topR], [WIN, WIN, WIN]),
    rQuad: pane([W.sideBR, W.sillR, W.topR, W.roofR], [WIN, WIN, WIN, WIN]),
  };
  const revealMat = M.darkAlu.clone(); revealMat.side = THREE.DoubleSide; revealMat.color.setHex(0x23262b);
  for (const pn of Object.values(panes)) {
    // marco local: u a lo largo de la primera arista, n hacia afuera; contorno en sentido antihorario visto desde afuera
    let pts = pn.pts, ins = pn.inset;
    const u = pts[1].clone().sub(pts[0]).normalize(), v = new THREE.Vector3().crossVectors(pn.n, u);
    const to2 = (q: V) => new THREE.Vector2(q.clone().sub(pts[0]).dot(u), q.clone().sub(pts[0]).dot(v));
    let P2 = pts.map(to2);
    const area = P2.reduce((a, q, i) => { const r = P2[(i + 1) % P2.length]; return a + q.x * r.y - r.x * q.y; }, 0);
    if (area < 0) { const nn = P2.length; P2 = P2.slice().reverse(); ins = P2.map((_, j) => pn.inset[(nn - 2 - j + nn) % nn]); }
    const nP = P2.length;
    // abertura: aristas desplazadas hacia adentro (cada una con su ancho) e intersecadas
    const lines = P2.map((a, i) => { const b = P2[(i + 1) % nP]; const d = b.clone().sub(a).normalize(); const nin = new THREE.Vector2(-d.y, d.x); return { p: a.clone().addScaledVector(nin, ins[i]), d }; });
    const corner = (l1: { p: THREE.Vector2; d: THREE.Vector2 }, l2: { p: THREE.Vector2; d: THREE.Vector2 }) => {
      const den = l1.d.x * l2.d.y - l1.d.y * l2.d.x; const t = ((l2.p.x - l1.p.x) * l2.d.y - (l2.p.y - l1.p.y) * l2.d.x) / den;
      return l1.p.clone().addScaledVector(l1.d, t);
    };
    const A2 = lines.map((l, i) => corner(lines[(i - 1 + nP) % nP], l));
    // esquinas redondeadas
    const ap: THREE.Vector2[] = [];
    for (let i = 0; i < nP; i++) {
      const c = A2[i], prev = A2[(i - 1 + nP) % nP], next = A2[(i + 1) % nP];
      const a = c.clone().sub(prev).normalize(), b = next.clone().sub(c).normalize();
      const th = Math.PI - Math.acos(Math.max(-1, Math.min(1, a.dot(b))));              // ángulo interior
      let tt = RC / Math.tan(th / 2);
      tt = Math.min(tt, 0.42 * Math.min(c.distanceTo(prev), c.distanceTo(next)));
      const r = tt * Math.tan(th / 2);
      const p0 = c.clone().addScaledVector(a, -tt), bis = b.clone().sub(a).normalize();
      const center = c.clone().addScaledVector(bis, r / Math.sin(th / 2));
      const a0 = Math.atan2(p0.y - center.y, p0.x - center.x), p1 = c.clone().addScaledVector(b, tt), a1 = Math.atan2(p1.y - center.y, p1.x - center.x);
      let da = a1 - a0; while (da < 0) da += Math.PI * 2; while (da > Math.PI * 2) da -= Math.PI * 2;
      for (let k = 0; k <= 6; k++) { const ang = a0 + da * (k / 6); ap.push(new THREE.Vector2(center.x + Math.cos(ang) * r, center.y + Math.sin(ang) * r)); }
    }
    const to3 = (q: THREE.Vector2, h: number) => pts[0].clone().addScaledVector(u, q.x).addScaledVector(v, q.y).addScaledVector(pn.n, h);
    // cara del marco (revestimiento con su textura de paneles)
    const shape = new THREE.Shape(P2); shape.holes.push(new THREE.Path(ap.slice().reverse()));
    const fg = new THREE.ShapeGeometry(shape, 1);
    { const pa = fg.attributes.position as THREE.BufferAttribute, ua = fg.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < pa.count; i++) { const q = to3(new THREE.Vector2(pa.getX(i), pa.getY(i)), D); ua.setXY(i, pa.getX(i) / 13.8, pa.getY(i) / 4); pa.setXYZ(i, q.x, q.y, q.z); }
      fg.computeVertexNormals(); }
    const fm = add(new THREE.Mesh(fg, skinMat)); canopySkinEarly.push(fm);
    // burlete: pared de la abertura, del marco al vidrio
    { const pos: number[] = [], idx: number[] = [];
      ap.forEach((q, i) => { const t = to3(q, D), b = to3(q, 0.002); pos.push(t.x, t.y, t.z, b.x, b.y, b.z); const j = (i + 1) % ap.length; idx.push(2 * i, 2 * i + 1, 2 * j, 2 * j, 2 * i + 1, 2 * j + 1); });
      const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); rg.setIndex(idx); rg.computeVertexNormals();
      add(new THREE.Mesh(rg, revealMat)); }
    // vidrio hundido
    { const gg = new THREE.ShapeGeometry(new THREE.Shape(ap), 1); const pa = gg.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pa.count; i++) { const q = to3(new THREE.Vector2(pa.getX(i), pa.getY(i)), 0.004); pa.setXYZ(i, q.x, q.y, q.z); }
      gg.computeVertexNormals(); const gm = new THREE.Mesh(gg, canopyMat); gm.renderOrder = 2; gm.layers.set(GLASS_LAYER); add(gm); }
  }
  // montantes: cilindros de radio D en las aristas entre caras de distinta normal, y esferas en los vértices
  for (const [a, b] of [[W.topR, W.topL], [W.baseL, W.topL], [W.baseR, W.topR], [W.topL, W.roofL], [W.topR, W.roofR], [W.sillL, W.topL], [W.sillR, W.topR]] as [V, V][]) {
    const m = add(strut(a, b, D, skinMat, 24)); canopySkinEarly.push(m);
  }
  for (const q of [W.topL, W.topR, W.baseL, W.baseR, W.sillL, W.sillR, W.roofL, W.roofR, W.sideBL, W.sideBR]) {
    const sp = add(new THREE.Mesh(new THREE.SphereGeometry(D, 20, 14), skinMat)); sp.position.copy(q); canopySkinEarly.push(sp);
  }
  /** Borde exterior de la capota a lo largo de una cadena de aristas (cada arista con la normal de su cara), con
   *  arcos de radio D en los vértices donde cambia la cara: así el faldón y el carenado empalman sin rendijas. */
  const rim = (edges: [V, V, V][], sub = 4) => {
    const outPts: V[] = [];
    edges.forEach(([a, b, n], k) => {
      if (k > 0) {
        const nPrev = edges[k - 1][2];
        for (let j = 1; j < 4; j++) { const nn = nPrev.clone().lerp(n, j / 4).normalize(); outPts.push(a.clone().addScaledVector(nn, D)); }
      }
      for (let j = 0; j <= sub; j++) { if (k > 0 && j === 0) continue; outPts.push(a.clone().lerp(b, j / sub).addScaledVector(n, D)); }
    });
    return outPts;
  };
  const roofN = panes.roofL.n;
  const canopySkin: THREE.Object3D[] = canopySkinEarly;
  /** Malla de filas de puntos (rows[k][j]) con UV por longitud de arco. */
  const gridMesh = (rows: V[][], mat: THREE.Material) => {
    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    const cols = rows[0].length;
    let vAcc = 0;
    rows.forEach((row, k) => {
      if (k > 0) vAcc += row[Math.floor(cols / 2)].distanceTo(rows[k - 1][Math.floor(cols / 2)]);
      let uAcc = 0;
      row.forEach((q, j) => { if (j > 0) uAcc += q.distanceTo(row[j - 1]); pos.push(q.x, q.y, q.z); uv.push(uAcc / 3.4, vAcc / 4); });
    });
    for (let k = 0; k < rows.length - 1; k++) for (let j = 0; j < cols - 1; j++) { const a = k * cols + j, b = a + cols; idx.push(a, b, a + 1, a + 1, b, b + 1); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx); geo.computeVertexNormals();
    const mesh = add(new THREE.Mesh(geo, mat)); canopySkin.push(mesh); return mesh;
  };
  const hullZ = (x: number, y: number) => hullTopAt(nose, x, y);
  // faldón: del borde inferior de las ventanas al casco, con perfil de filete cóncavo (vertical arriba, tangente al casco abajo)
  const chain = rim([[W.sideBL, W.sillL, panes.lQuad.n], [W.sillL, W.baseL, panes.lTri.n], [W.baseL, W.baseR, panes.ws.n], [W.baseR, W.sillR, panes.rTri.n], [W.sillR, W.sideBR, panes.rQuad.n]]);
  const centroid = V3(14.0, 0, 0);
  const outward = chain.map((q, i) => {
    const prev = chain[Math.max(0, i - 1)], next = chain[Math.min(chain.length - 1, i + 1)];
    const e = V3(next.x - prev.x, next.y - prev.y, 0).normalize();
    let o = V3(e.y, -e.x, 0);
    if (o.dot(V3(q.x - centroid.x, q.y - centroid.y, 0)) < 0) o.negate();
    if (i === 0 || i === chain.length - 1) o = V3(-0.35, Math.sign(q.y), 0).normalize();   // extremos: hacia atrás y afuera
    else if (i < 3 || i > chain.length - 4) o = o.clone().lerp(V3(-0.35, Math.sign(q.y), 0).normalize(), 0.5).normalize();
    return o;
  });
  const skirtFoot = chain.map((q, i) => { const fx = q.x + outward[i].x * 0.2, fy = q.y + outward[i].y * 0.2; return V3(fx, fy, hullZ(fx, fy) - 0.07); });
  {
    const rows: V[][] = [];
    const K = 7;
    for (let k = 0; k <= K; k++) {
      const t = k / K;
      rows.push(chain.map((q, i) => {
        const f = skirtFoot[i], c = V3(q.x, q.y, f.z);     // control en la esquina: filete cóncavo
        return V3((1 - t) ** 2 * q.x + 2 * (1 - t) * t * c.x + t * t * f.x, (1 - t) ** 2 * q.y + 2 * (1 - t) * t * c.y + t * t * f.y, (1 - t) ** 2 * q.z + 2 * (1 - t) * t * c.z + t * t * f.z);
      }));
    }
    gridMesh(rows, skinMat);
  }
  // carenado trasero: desde el borde trasero del techo vidriado hasta fundirse con el lomo del módulo de tripulación
  {
    const front: V[] = [skirtFoot[chain.length - 1], ...rim([[W.sideBR, W.roofR, panes.rQuad.n], [W.roofR, W.roofL, roofN], [W.roofL, W.sideBL, panes.lQuad.n]], 3), skirtFoot[0]];
    // remuestreo del contorno por longitud de arco
    const M2 = 28;
    const lens = [0]; for (let i = 1; i < front.length; i++) lens.push(lens[i - 1] + front[i].distanceTo(front[i - 1]));
    const sample = (u: number) => { const L = u * lens[lens.length - 1]; let i = 1; while (i < lens.length - 1 && lens[i] < L) i++; const t = (L - lens[i - 1]) / Math.max(1e-6, lens[i] - lens[i - 1]); return front[i - 1].clone().lerp(front[i], t); };
    const base = Array.from({ length: M2 + 1 }, (_, j) => sample(j / M2));
    const X_END = 11.2, N = 14;
    const rows: V[][] = [];
    for (let k = 0; k <= N; k++) {
      const t = k / N, e = t * t * (3 - 2 * t);
      let row = base.map(q => {
        const x = q.x + (X_END - q.x) * t;
        const y = q.y * (1 - 0.3 * e);
        // altura absoluta: del borde del vidrio baja (o sube) suavemente hasta quedar 10 cm dentro del lomo del módulo (sin parpadeo de profundidad)
        const hz = hullZ(x, y);
        return V3(x, y, q.z + (hz - 0.1 - q.z) * e);
      });
      // la sección se redondea a medida que se aleja del vidrio (en el borde coincide con el marco)
      for (let it = 0; it < Math.round(t * 12); it++) row = row.map((q, j) => (j === 0 || j === row.length - 1) ? q : q.clone().multiplyScalar(0.5).addScaledVector(row[j - 1], 0.25).addScaledVector(row[j + 1], 0.25));
      rows.push(row);
    }
    gridMesh(rows, skinMat);
  }
  // adaptador de acople en la proa (eje en z = 0, punto de acople en x = L/2)
  const dockBody = new THREE.Mesh(new THREE.CylinderGeometry(0.78, 0.86, 0.7, 40), M.alu); dockBody.rotation.z = Math.PI / 2; dockBody.position.x = 15.65; add(dockBody);
  const dockRing = new THREE.Mesh(new THREE.TorusGeometry(0.82, 0.07, 10, 48), M.darkAlu); dockRing.rotation.y = Math.PI / 2; dockRing.position.x = 16.0; add(dockRing);
  for (let i = 0; i < 3; i++) { // pétalos guía
    const a = (i / 3) * Math.PI * 2 + Math.PI / 2;
    const sh = new THREE.Shape(); sh.moveTo(-0.16, -0.15); sh.lineTo(0.16, -0.15); sh.lineTo(0.08, 0.08); sh.quadraticCurveTo(0.08, 0.15, 0, 0.15); sh.quadraticCurveTo(-0.08, 0.15, -0.08, 0.08); sh.lineTo(-0.16, -0.15);
    const pg = new THREE.ExtrudeGeometry(sh, { depth: 0.04, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 2, curveSegments: 6 });
    pg.translate(0, 0, -0.02); pg.rotateZ(-Math.PI / 2); pg.rotateX(Math.PI / 2);   // alto → X (adelante), ancho → Z (tangente), espesor → Y (radial)
    const p = new THREE.Mesh(pg, M.darkAlu);
    p.position.set(16.08, Math.cos(a) * 0.62, Math.sin(a) * 0.62); p.rotation.x = a; add(p);
  }
  // blanco de acople en la cara del adaptador (cruz negra sobre disco blanco, para la cámara de la estación)
  {
    const { c, x } = canvas(256, 256);
    x.fillStyle = '#e8e8e4'; x.beginPath(); x.arc(128, 128, 126, 0, 7); x.fill();
    x.fillStyle = '#151515'; x.fillRect(118, 24, 20, 208); x.fillRect(24, 118, 208, 20);
    x.strokeStyle = '#151515'; x.lineWidth = 8; x.beginPath(); x.arc(128, 128, 70, 0, 7); x.stroke();
    const target = new THREE.Mesh(new THREE.CircleGeometry(0.5, 40), new THREE.MeshStandardMaterial({ map: new THREE.CanvasTexture(c), roughness: 0.7 }));
    target.position.set(16.02, 0, 0); target.rotation.y = Math.PI / 2; add(target);
  }
  const dockStripe = new THREE.Mesh(new THREE.CylinderGeometry(0.825, 0.825, 0.1, 40, 1, true), M.stripe); dockStripe.rotation.z = Math.PI / 2; dockStripe.position.x = 15.66; add(dockStripe);   // sobre el cuerpo del adaptador

  // ── 4 · Anillo de pliegue sobre la unión tanque–módulo (toroide de 5,6 m con bobinas) ──
  const ringGroup = new THREE.Group(); ringGroup.position.x = 3.6; add(ringGroup);
  // carcasa del anillo: segmentos pintados de grafito con bridas de titanio desnudo, pernos, costuras, números de
  // segmento, franjas de advertencia y desgaste (mapa de normales y ORM: la pintura es dieléctrica, las bridas metal)
  const ringT = ringPBR();
  const ringMat = new THREE.MeshStandardMaterial({ map: ringT.map, normalMap: ringT.normal, roughnessMap: ringT.orm, metalnessMap: ringT.orm, roughness: 1, metalness: 1 });
  const torus = new THREE.Mesh(new THREE.TorusGeometry(5.6, 0.42, 20, 96), ringMat); torus.rotation.y = Math.PI / 2; add(torus, ringGroup);
  // cobre con pátina: cada bobina con su tono (oxidación desigual) y zonas más oscuras donde el campo la calentó más
  const coilT = coilPBR();
  const coilMat = new THREE.MeshStandardMaterial({ map: coilT.map, normalMap: coilT.normal, roughnessMap: coilT.orm, metalnessMap: coilT.orm, roughness: 1, metalness: 1, vertexColors: true });
  const coilRnd = rng(83);
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const cg = new THREE.TorusGeometry(0.47, 0.07, 12, 32), pa = cg.attributes.position, cc = new Float32Array(pa.count * 3);
    const base = 0.8 + coilRnd() * 0.28, hue = coilRnd(), ph = coilRnd() * 6;
    for (let v = 0; v < pa.count; v++) {
      const n = Math.sin(pa.getX(v) * 9.1 + ph) * Math.sin(pa.getY(v) * 7.3 + pa.getZ(v) * 23 + ph * 2);
      const k = base * (1 - 0.22 * Math.max(0, n));
      cc[v * 3] = k * (1 + hue * 0.05); cc[v * 3 + 1] = k * (1 - hue * 0.04); cc[v * 3 + 2] = k * (1 - hue * 0.12 + (n < -0.55 ? 0.12 : 0));
    }
    cg.setAttribute('color', new THREE.BufferAttribute(cc, 3));
    const coil = new THREE.Mesh(cg, coilMat);
    coil.position.set(0, Math.cos(a) * 5.6, Math.sin(a) * 5.6);
    coil.rotation.x = a; add(coil, ringGroup);
  }
  // equipamiento del anillo (detalle a escala de metro y de decímetro, para que el toroide no se lea como un caño liso):
  //  · conducto de potencia por fuera del tubo, del lado de proa, que pasa por adentro de cada bobina, con abrazaderas;
  //  · cajas de conexión de las bobinas en los huecos pares (aluminio oscuro con tapa clara y prensacables);
  //  · pasamanos de EVA amarillos en la cara de proa de los huecos impares (dos patas y la barra), como en la ISS;
  //  · sensores de campo (cilindro corto con tapa dorada) en la cara de popa, cada cuatro huecos.
  {
    const handMat = new THREE.MeshStandardMaterial({ color: 0xc39a2c, roughness: 0.42, metalness: 0.35 });
    const X = V3(1, 0, 0), RR = 5.6, TR = 0.42;
    // punto de la superficie del tubo: ángulo a lo largo del anillo y θ en la sección (0 = afuera, π/2 = proa)
    const surf = (a: number, th: number, off = 0) => { const d = V3(0, Math.cos(a), Math.sin(a)); return d.clone().multiplyScalar(RR + (TR + off) * Math.cos(th)).addScaledVector(X, (TR + off) * Math.sin(th)); };
    const frame = (a: number, th: number) => {   // base local: x tangente, y normal de la superficie, z la otra
      const d = V3(0, Math.cos(a), Math.sin(a)), t = V3(0, -Math.sin(a), Math.cos(a));
      const n = d.clone().multiplyScalar(Math.cos(th)).addScaledVector(X, Math.sin(th)), b = new THREE.Vector3().crossVectors(t, n);
      return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(t, n, b));
    };
    const conduit = new THREE.Mesh(new THREE.TorusGeometry(RR + (TR + 0.05) * Math.cos(0.9), 0.034, 8, 192), M.darkAlu);
    conduit.rotation.y = Math.PI / 2; conduit.position.x = (TR + 0.05) * Math.sin(0.9); add(conduit, ringGroup);
    for (let i = 0; i < 24; i++) {
      const a = ((i + 0.5) / 24) * Math.PI * 2;
      // abrazaderas del conducto (dos por hueco)
      for (const da of [-0.06, 0.06]) { const cl = new THREE.Mesh(roundedBoxGeometry(0.05, 0.1, 0.09, 1, 0.015), M.alu); cl.position.copy(surf(a + da, 0.9, 0.03)); cl.quaternion.copy(frame(a + da, 0.9)); add(cl, ringGroup); }
      if (i % 2 === 0) {
        // caja de conexión: cuerpo, tapa con borde y dos prensacables hacia el conducto
        const q = frame(a, 0.15), box = new THREE.Mesh(roundedBoxGeometry(0.46, 0.16, 0.3, 2, 0.025), M.darkAlu);
        box.position.copy(surf(a, 0.15, 0.07)); box.quaternion.copy(q); add(box, ringGroup);
        const lid = new THREE.Mesh(roundedBoxGeometry(0.4, 0.03, 0.24, 1, 0.01), M.alu); lid.position.copy(surf(a, 0.15, 0.16)); lid.quaternion.copy(q); add(lid, ringGroup);
        for (const s of [-0.12, 0.12]) { const gl = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.034, 0.1, 10), M.black); gl.position.copy(surf(a + s / RR, 0.42, 0.04)); gl.quaternion.copy(frame(a, 0.42)); add(gl, ringGroup); }
      } else {
        // pasamanos de EVA en la cara de proa: barra de 0,5 m sobre dos patas
        const q = frame(a, Math.PI / 2 + 0.25), p0 = surf(a - 0.045, Math.PI / 2 + 0.25, 0.0), p1 = surf(a + 0.045, Math.PI / 2 + 0.25, 0.0);
        const n = V3(0, 1, 0).applyQuaternion(q);
        const top0 = p0.clone().addScaledVector(n, 0.11), top1 = p1.clone().addScaledVector(n, 0.11);
        add(strut(p0, top0, 0.018, handMat, 8), ringGroup); add(strut(p1, top1, 0.018, handMat, 8), ringGroup);
        add(strut(top0.clone().addScaledVector(top0.clone().sub(top1).normalize(), 0.02), top1.clone().addScaledVector(top1.clone().sub(top0).normalize(), 0.02), 0.019, handMat, 8), ringGroup);
        for (const p of [p0, p1]) { const ft = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.02, 10), handMat); ft.position.copy(p); ft.quaternion.copy(q); add(ft, ringGroup); }
      }
      if (i % 4 === 1) {
        // sensor de campo en la cara de popa
        const q = frame(a, -Math.PI / 2 - 0.2), s = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.12, 14), M.alu);
        s.position.copy(surf(a, -Math.PI / 2 - 0.2, 0.05)); s.quaternion.copy(q); add(s, ringGroup);
        const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.02, 14), M.mliGold); cap.position.copy(surf(a, -Math.PI / 2 - 0.2, 0.115)); cap.quaternion.copy(q); add(cap, ringGroup);
      }
    }
  }
  // costura emisiva interior (resplandor del campo)
  const seamMat = new THREE.MeshBasicMaterial({ color: 0x5a46b0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const seam = new THREE.Mesh(new THREE.TorusGeometry(5.16, 0.06, 8, 128), seamMat); seam.rotation.y = Math.PI / 2; add(seam, ringGroup);
  // halo del campo: partículas en la GPU (sin una malla que se vea como un tubo). Cada una es un cuadro orientado en
  // pantalla según su movimiento: una estela corta (desenfoque de movimiento de un obturador de ≈ 1/20 s), con la
  // energía repartida a lo largo, así una chispa rápida se ve como un trazo y no como un punto. Las que miden menos de
  // un píxel no se agrandan: conservan su energía bajando el brillo (si no, titilan como purpurina). Dos poblaciones:
  //  · chispas: plasma atrapado por el campo que gira en espiral alrededor del tubo a 3–12 m/s y deriva a lo largo del
  //    anillo, más denso junto a cada bobina; tamaños en ley de potencia (muchas diminutas, pocas grandes); nacen
  //    calientes (blanco azulado) y se apagan enfriándose hacia el violeta en 1–3 s
  //  · bruma: gas ionizado más afuera, tenue y grande, que se expande y se disuelve en 3–7 s
  // con pulsos que recorren el anillo, así el brillo nunca es parejo
  let haloMesh: THREE.Object3D | null = null;   // animada en la GPU: no entra en la fusión de geometría estática
  const haloMat = (() => {
    const N = 7000, aSeed = new Float32Array(N * 4), aKind = new Float32Array(N);
    const hr = rng(311);
    for (let i = 0; i < N; i++) { aSeed[i * 4] = hr(); aSeed[i * 4 + 1] = hr(); aSeed[i * 4 + 2] = hr(); aSeed[i * 4 + 3] = hr(); aKind[i] = i < N * 0.78 ? 0 : 1; }
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(aSeed, 4));
    g.setAttribute('aKind', new THREE.InstancedBufferAttribute(aKind, 1));
    g.instanceCount = N;
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uK: { value: 0 }, uTime: { value: 0 }, uVP: { value: new THREE.Vector2(400, 400) } },
      vertexShader: `uniform float uK, uTime; uniform vec2 uVP; attribute vec4 aSeed; attribute float aKind;
        varying vec2 vQ; varying float vLen; varying float vA; varying float vHot;
        float h1(float n){ return fract(sin(n * 127.1) * 43758.5453); }
        // posición en el marco del anillo (eje X, radio mayor 5,6 m) a la hora t, para una vida dada
        vec3 at(float t, float spark, float s0, float s1, float s2, float life){
          float A = s0 * 6.2832;
          if (spark > 0.5 && s2 < 0.55) A = (floor(s0 * 24.0) + 0.5 + (s1 - 0.5) * 0.3) / 24.0 * 6.2832;
          A += (spark > 0.5 ? (0.05 + 0.12 * aSeed.w) : 0.012) * t * (aSeed.z < 0.5 ? 1.0 : -1.0);
          float B = s1 * 6.2832 + (spark > 0.5 ? (4.0 + 8.0 * aSeed.z) * (aSeed.w < 0.5 ? 1.0 : -1.0) : 0.15) * t;
          float rr = spark > 0.5 ? mix(0.48, 1.2, s2 * s2) * (1.0 + 0.04 * sin(B * 3.0)) : mix(0.9, 2.2, s2) * (1.0 + 0.55 * life);
          vec3 radial = vec3(0.0, cos(A), sin(A));
          return radial * 5.6 + radial * cos(B) * rr + vec3(sin(B) * rr, 0.0, 0.0);
        }
        void main(){
          float spark = 1.0 - aKind;
          float lifeT = mix(mix(1.0, 3.0, aSeed.y), mix(3.0, 7.0, aSeed.y), aKind);
          float cyc = uTime / lifeT + aSeed.x * 17.0;
          float id = floor(cyc), life = fract(cyc);
          float s0 = h1(id + aSeed.z * 91.7), s1 = h1(id * 1.7 + aSeed.w * 53.1), s2 = h1(id * 2.3 + aSeed.x * 37.9);
          vec3 p1 = at(uTime, spark, s0, s1, s2, life), p0 = at(uTime - 0.05, spark, s0, s1, s2, life);
          float pulse = 0.5 + 0.5 * sin(s0 * 18.85 - uTime * 1.7 + sin(s0 * 44.0 + uTime * 0.6) * 0.8);
          float env = spark > 0.5 ? smoothstep(0.0, 0.08, life) * pow(1.0 - life, 1.6) : sin(3.14159 * life) * sin(3.14159 * life);
          // tamaño en ley de potencia: muchas diminutas, pocas grandes
          float sz = spark > 0.5 ? 0.03 * pow(1.0 / (1.0 - 0.97 * aSeed.y), 0.75) : mix(0.8, 1.8, aSeed.y) * (0.7 + 0.6 * life);
          vA = uK * env * (0.35 + 0.65 * pulse) * (spark > 0.5 ? 5.5 : 0.3);
          vHot = spark * (1.0 - life) * (1.0 - smoothstep(0.5, 1.1, length(p1 - normalize(vec3(0.0, p1.yz)) * 5.6)));
          vec4 c1 = projectionMatrix * modelViewMatrix * vec4(p1, 1.0), c0 = projectionMatrix * modelViewMatrix * vec4(p0, 1.0);
          if (vA < 0.002 || c1.w <= 0.05 || c0.w <= 0.05) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vQ = vec2(0.0); vLen = 0.0; return; }
          vec2 s1p = c1.xy / c1.w * uVP, s0p = c0.xy / c0.w * uVP;
          vec2 d = s1p - s0p; float L = length(d);
          vec2 dir = L > 1e-3 ? d / L : vec2(1.0, 0.0), nr = vec2(-dir.y, dir.x);
          float wpx = sz * projectionMatrix[1][1] * uVP.y / c1.w;
          float w = max(wpx, 0.75);
          vA *= min(1.0, wpx / w) * min(1.0, wpx / w);        // menos de un píxel: misma energía, menos brillo
          vA /= 1.0 + 0.5 * L / w;                             // la energía se reparte a lo largo de la estela
          vLen = 0.5 * L / w;
          float hl = vLen + 1.6;
          vec2 sp = 0.5 * (s0p + s1p) + dir * position.x * hl * w + nr * position.y * 1.6 * w;
          vQ = vec2(position.x * hl, position.y * 1.6);
          gl_Position = vec4(sp / uVP * c1.w, c1.z, c1.w);
        }`,
      fragmentShader: `varying vec2 vQ; varying float vLen; varying float vA; varying float vHot;
        void main(){
          // distancia al segmento de la estela, en anchos; la cabeza (adelante) más brillante que la cola
          float dx = max(0.0, abs(vQ.x) - vLen), d2 = dx * dx + vQ.y * vQ.y;
          float core = exp(-d2 * 2.2), tail = exp(-d2 * 0.6) * 0.18;
          float head = vLen > 0.01 ? mix(0.35, 1.0, smoothstep(-vLen, vLen, vQ.x)) : 1.0;
          float a = vA * (core + tail) * head;
          if (a < 0.0015) discard;
          // nacen calientes (blanco azulado) y se enfrían hacia el violeta; la bruma, azul violácea tenue
          vec3 col = mix(vec3(0.36, 0.34, 1.0), vec3(0.82, 0.88, 1.0), clamp(vHot * core * 1.4, 0.0, 1.0));
          gl_FragColor = vec4(col * a, a);
        }`,
    });
    const pts = new THREE.Mesh(g, mat);
    pts.frustumCulled = false;
    const vb = new THREE.Vector4();
    pts.onBeforeRender = (rnd) => { rnd.getCurrentViewport(vb); mat.uniforms.uVP.value.set(vb.z * 0.5, vb.w * 0.5); };
    ringGroup.add(pts); haloMesh = pts;
    return mat;
  })();
  // brazos: ver la pasada de anclaje al final (entran en el casco con placa y collar)

  // ── tanque de LH₂ (30 t ≈ 424 m³) con aislamiento multicapa y flejes ──
  const tankStations = [{ x: -9.7, r: 0.0 }, { x: -9.55, r: 1.3 }, { x: -9.2, r: 2.2 }, { x: -8.7, r: 2.8 }, { x: -8.1, r: 3.1 }, { x: 2.4, r: 3.1 }, { x: 3.0, r: 3.12 }];
  const tank = add(new THREE.Mesh(goreLoft(tankStations, 8, 10, 0.2, 4.88, 907), M.mliTank));   // 8 gajos de manta, cada uno con su corrimiento
  for (const x of [-6.0, -3.2, -0.4, 2.0]) { const b = new THREE.Mesh(new THREE.TorusGeometry(3.14, 0.05, 6, 64), M.mliGold); b.rotation.y = Math.PI / 2; b.position.x = x; add(b); }
  // líneas de alimentación y venteo a lo largo del tanque: corren por encima de los flejes sobre patas, siguen el domo
  // de popa y entran en la estructura de empuje (las de abajo) o en el domo (el venteo); a proa entran en el tanque.
  // (Antes iban medio enterradas en las mantas y su extremo de popa quedaba en el aire donde el tanque se curva.)
  const tankLine = (ang: number, r: number, mat: THREE.Material, aft: [number, number][]) => {
    const dir = V3(0, Math.cos(ang), Math.sin(ang)), P = (x: number, rr: number) => V3(x, 0, 0).addScaledVector(dir, rr);
    const pts = [P(2.78, 3.05), P(2.6, 3.3), P(-8.1, 3.3), ...aft.map(([x, rr]) => P(x, rr))];
    for (let i = 0; i < pts.length - 1; i++) add(strut(pts[i], pts[i + 1], r, mat, 12));
    for (let i = 1; i < pts.length - 1; i++) { const j = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 8), mat); j.position.copy(pts[i]); add(j); }
    for (const [a0, a1] of [[pts[1], pts[0]], [pts[pts.length - 2], pts[pts.length - 1]]]) {   // pasamuros abulonado donde entra cada extremo
      const d = a1.clone().sub(a0).normalize(), fit = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.7, r * 2.2, 0.09, 16), M.darkAlu);
      fit.position.copy(a1).addScaledVector(d, -0.03); fit.quaternion.setFromUnitVectors(V3(0, 1, 0), d); add(fit);
    }
    for (const x of [1.2, -1.8, -4.6, -7.4]) { add(strut(P(x, 3.3 - r), P(x, 3.08), 0.022, M.darkAlu)); const cl = new THREE.Mesh(new THREE.TorusGeometry(r + 0.012, 0.01, 6, 16), M.darkAlu); cl.position.copy(P(x, 3.3)); cl.rotation.y = Math.PI / 2; add(cl); }
  };
  const intoSkirt: [number, number][] = [[-8.6, 3.05], [-9.05, 2.55], [-9.32, 2.14], [-9.46, 1.8]];
  tankLine(Math.atan2(-2.95, 0.6), 0.09, M.alu, intoSkirt);
  tankLine(Math.atan2(-2.95, -0.6), 0.07, M.mliGold, intoSkirt);
  tankLine(Math.PI / 2, 0.05, M.alu, [[-8.45, 3.08], [-8.7, 2.78]]);
  // venteo de la línea que sube al domo: cuando el LH₂ hierve sale un chorro frío y simétrico por esta boca (no RCS)
  const ventTex = (() => { const { c, x } = canvas(64, 64), gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(225,240,255,0.85)'); gr.addColorStop(0.45, 'rgba(190,220,255,0.25)'); gr.addColorStop(1, 'rgba(190,220,255,0)');
    x.fillStyle = gr; x.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();
  const ventMat = new THREE.SpriteMaterial({ map: ventTex, color: 0xcfe6ff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, opacity: 0 });
  const vent = new THREE.Sprite(ventMat); vent.position.set(-8.7, 0, 2.86); vent.scale.setScalar(0.42); vent.visible = false; g.add(vent);
  // escarcha en el pasamuros frío (depósito de la ventilación, no condensación atmosférica)
  const frostMat = new THREE.MeshStandardMaterial({ color: 0xdfe9f2, roughness: 0.95, metalness: 0, transparent: true, opacity: 0, depthWrite: false });
  const frost = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), frostMat); frost.position.set(-8.7, 0, 2.8); g.add(frost);
  // receptáculo de llenado del tanque (costado de babor, entre dos flejes), donde lo pone la interfaz de servicio
  // (ship/service.ts: GOL tiene las medidas del tanque y del anillo que usa el brazo de las estaciones)
  for (const port of serviceInterface('golondrina').ports) placeReceptacle(g, port);
  // costuras longitudinales de las mantas MLI, bandeja de cables y rótulo del tanque
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.2;
    const sm = new THREE.Mesh(new THREE.BoxGeometry(10.4, 0.05, 0.02), M.darkAlu);
    sm.position.set(-2.8, Math.cos(a) * 3.115, Math.sin(a) * 3.115); sm.rotation.x = a; add(sm);
  }
  const tray = new THREE.Mesh(roundedBoxGeometry(10.6, 0.32, 0.12, 2, 0.04), M.mliGold); tray.position.set(-2.9, 2.35, 2.15); tray.rotation.x = Math.atan2(2.15, 2.35) + Math.PI / 2; add(tray);
  // rótulos del tanque, entre los flejes (antes cruzaban dos flejes y el anillo los tapaba desde popa): la matrícula en
  // letras de 0,8 m, pintadas con plantilla sobre la cinta de la manta (con el desgaste de la plantilla: puentes y
  // saltados), y el contenido con su advertencia
  const stencilText = (lines: { t: string; px: number; col: string; y: number }[], w: number, h: number, seed: number) => {
    const { c, x } = canvas(w, h), rr = rng(seed);
    x.textAlign = 'center'; x.textBaseline = 'middle';
    for (const l of lines) { x.font = `900 ${l.px}px "Arial Black", "Segoe UI", sans-serif`; x.fillStyle = l.col; x.fillText(l.t, w / 2, l.y); }
    // pintura saltada y gastada por el roce (la lámina asoma)
    x.globalCompositeOperation = 'destination-out';
    for (let k = 0; k < 520; k++) { x.globalAlpha = 0.25 + rr() * 0.6; x.beginPath(); x.arc(rr() * w, rr() * h, 1 + rr() * rr() * 4.5, 0, 7); x.fill(); }
    x.globalAlpha = 1; x.globalCompositeOperation = 'source-over';
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16; return t;
  };
  const regTex = stencilText([{ t: 'ECV-7', px: 560, col: 'rgba(18,20,26,0.93)', y: 330 }, { t: 'GOLONDRINA', px: 120, col: 'rgba(18,20,26,0.9)', y: 720 }], 2048, 820, 71);
  const lh2Tex = stencilText([{ t: 'LH₂', px: 420, col: 'rgba(18,20,26,0.93)', y: 270 }, { t: 'CRIOGÉNICO · 20 K', px: 110, col: 'rgba(18,20,26,0.9)', y: 580 }, { t: 'NO PERFORAR · VENTEO A POPA', px: 82, col: 'rgba(150,40,22,0.95)', y: 720 }], 2048, 820, 73);
  for (const [tx, x0, x1] of [[regTex, -5.85, -3.35], [lh2Tex, -3.05, -0.55]] as [THREE.Texture, number, number][]) {
    const mat = new THREE.MeshStandardMaterial({ map: tx, transparent: true, roughness: 0.7, metalness: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    for (const s of [1, -1]) g.add(new THREE.Mesh(decalStrip(x0, x1, s, 3.135, 0.33, 0.3), mat));
  }

  // ── escudo de sombra y celosía trasera ──
  add(Object.assign(new THREE.Mesh(loft([{ x: -10.6, r: 0 }, { x: -10.6, r: 1.2 }, { x: -10.6, r: 1.2 }, { x: -10.2, r: 2.05 }, { x: -9.9, r: 2.05 }, { x: -9.75, r: 1.4 }, { x: -9.75, r: 1.4 }, { x: -9.75, r: 0 }], 48), M.shield)));
  // estructura de empuje: cono de carbono del escudo al domo de popa del tanque (antes se tocaban sólo en el vértice y
  // alrededor quedaba un hueco), con aros de unión abulonados, larguerillos y, sobre la cara trasera del escudo, los
  // herrajes donde apoyan las cuatro esquinas de la celosía
  {
    const xa = -9.76, xb = -9.18, ra = 1.3, rb = 2.22;
    add(new THREE.Mesh(loft([{ x: xa, r: ra }, { x: xb, r: rb }], 48), M.darkAlu));
    for (const [x, rr] of [[xa + 0.02, ra + 0.01], [xb - 0.03, rb - 0.04]] as [number, number][]) { const t = new THREE.Mesh(new THREE.TorusGeometry(rr, 0.035, 8, 64), M.darkAlu); t.rotation.y = Math.PI / 2; t.position.x = x; add(t); }
    for (let k = 0; k < 16; k++) { const a = (k / 16) * Math.PI * 2, d = V3(0, Math.cos(a), Math.sin(a)); add(strut(V3(xa, 0, 0).addScaledVector(d, ra + 0.025), V3(xb, 0, 0).addScaledVector(d, rb - 0.0), 0.02, M.alu, 6)); }
    for (const c of [V3(0, 0.85, 0.85), V3(0, -0.85, 0.85), V3(0, -0.85, -0.85), V3(0, 0.85, -0.85)]) {
      const fit = new THREE.Mesh(roundedBoxGeometry(0.12, 0.24, 0.24, 2, 0.03), M.darkAlu); fit.position.set(-10.64, c.y * 0.97, c.z * 0.97); add(fit);
    }
  }
  // botellas de helio (COPV: liner de titanio con bobinado de carbono) para presurizar el tanque, cuatro a 45° alrededor
  // de la estructura de empuje, cada una con dos cinchas a un soporte en el cono, sus tetones y la línea al domo
  {
    const copvGeo = new THREE.SphereGeometry(0.38, 28, 18).scale(1, 1.22, 1);   // algo oblonga, eje a lo largo de la nave
    for (let k = 0; k < 4; k++) {
      const a = Math.PI / 4 + k * Math.PI / 2, d = V3(0, Math.cos(a), Math.sin(a)), c = V3(-9.6, 0, 0).addScaledVector(d, 2.55);
      const b = new THREE.Mesh(copvGeo, M.graphite); b.position.copy(c); b.rotation.z = Math.PI / 2; add(b);
      for (const s of [1, -1]) {
        const boss = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.1, 16), M.alu); boss.rotation.z = Math.PI / 2; boss.position.copy(c).add(V3(s * 0.47, 0, 0)); add(boss);
        const strap = new THREE.Mesh(new THREE.TorusGeometry(0.385, 0.018, 6, 40), M.darkAlu); strap.rotation.y = Math.PI / 2; strap.position.copy(c).add(V3(s * 0.17, 0, 0)); add(strap);
        { const xs = -9.47 + s * 0.17, rc = 1.3 + (xs + 9.76) / 0.58 * 0.92 - 0.02; add(strut(c.clone().add(V3(s * 0.17, 0, 0)).addScaledVector(d, -0.36), V3(xs, 0, 0).addScaledVector(d, rc), 0.03, M.darkAlu, 8)); }
      }
      add(strut(c.clone().add(V3(0.5, 0, 0)), V3(-9.05, 0, 0).addScaledVector(d, 2.35), 0.022, M.alu, 8));   // línea de presurización al domo
    }
  }
  const trussG = new THREE.Group(); add(trussG);
  const tx0 = -10.6, tx1 = -13.7, h = 0.85;
  const corners = [V3(0, h, h), V3(0, -h, h), V3(0, -h, -h), V3(0, h, -h)];
  for (const c of corners) add(strut(V3(tx0, c.y, c.z), V3(tx1, c.y, c.z), 0.07, M.graphite), trussG);
  for (const x of [tx0, (tx0 + tx1) / 2, tx1]) for (let i = 0; i < 4; i++) {
    const a = corners[i], b = corners[(i + 1) % 4];
    add(strut(V3(x, a.y, a.z), V3(x, b.y, b.z), 0.05, M.graphite), trussG);
  }
  for (let i = 0; i < 4; i++) { const a = corners[i], b = corners[(i + 1) % 4]; add(strut(V3(tx0, a.y, a.z), V3(tx1, b.y, b.z), 0.035, M.graphite), trussG); }
  // nodos de la celosía (herrajes de titanio donde se abulonan los tubos) y collares en los extremos de los largueros
  for (const x of [tx0, (tx0 + tx1) / 2, tx1]) for (const c of corners) {
    const nd = new THREE.Mesh(roundedBoxGeometry(0.22, 0.2, 0.2, 2, 0.04), M.darkAlu); nd.position.set(x === tx0 ? x - 0.08 : x, c.y, c.z); add(nd, trussG);
  }
  // por fuera de las caras de arriba y abajo (libres: las alas van a los costados): bandeja de cables con su tapa,
  // dos líneas envueltas en manta dorada a lo largo de los largueros y una caja de aviónica con aletas en la primera bahía
  for (const sz of [1, -1]) {
    const zf = sz * (h + 0.07);
    const trayT = new THREE.Mesh(roundedBoxGeometry(2.9, 0.22, 0.05, 1, 0.015), M.alu); trayT.position.set((tx0 + tx1) / 2, 0.42, zf); add(trayT, trussG);
    for (const x of [tx0 - 0.4, tx0 - 1.2, tx0 - 2.0, tx0 - 2.8]) { const st = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.26, 0.06), M.darkAlu); st.position.set(x, 0.42, zf - sz * 0.02); add(st, trussG); }
    for (const yy of [-h + 0.12, h - 0.12]) add(strut(V3(tx0 - 0.15, yy, sz * (h + 0.09)), V3(tx1 + 0.1, yy, sz * (h + 0.09)), 0.035, M.mliGold, 10), trussG);
    const av = new THREE.Mesh(roundedBoxGeometry(0.85, 0.5, 0.18, 2, 0.03), M.hull); av.position.set(-11.3, -0.25, sz * (h + 0.14)); add(av, trussG);
    for (let k = 0; k < 7; k++) { const fin = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.012, 0.06), M.darkAlu); fin.position.set(-11.3, -0.46 + k * 0.07, sz * (h + 0.26)); add(fin, trussG); }
    for (const yy of [-0.08, 0.04]) { const cn = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.08, 10), M.black); cn.rotation.z = Math.PI / 2; cn.position.set(-10.83, yy, sz * (h + 0.14)); add(cn, trussG); }
  }

  // ── 5 · reactor NTR, turbobombas y tobera ──
  // el cuerpo del reactor queda abierto atrás alrededor de la garganta: por ella se ve la cámara y la cara del núcleo
  // carcasa del reactor: Inconel con el revenido del calor (pajizo y azul hacia la garganta, a popa), hollín del
  // contraflujo de la pluma en el borde de popa, regueros y bandas de las abrazaderas (v = 1 a popa)
  const reactorMat = (() => {
    const W = 512, H = 256, { c, x } = canvas(W, H), rr = rng(5150), ro = canvas(W, H);
    x.fillStyle = '#5a5e64'; x.fillRect(0, 0, W, H); ro.x.fillStyle = 'rgb(255,120,190)'; ro.x.fillRect(0, 0, W, H);
    for (let k = 0; k < 600; k++) { const v = 80 + rr() * 30; x.fillStyle = `rgba(${v},${v + 2},${v + 6},0.25)`; x.fillRect(rr() * W, rr() * H, 1 + rr() * 30, 1); }
    const gr = x.createLinearGradient(0, 0, 0, H);
    gr.addColorStop(0, 'rgba(40,46,110,0.55)'); gr.addColorStop(0.18, 'rgba(110,70,120,0.4)'); gr.addColorStop(0.38, 'rgba(176,130,60,0.38)'); gr.addColorStop(0.62, 'rgba(150,120,80,0.1)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = gr; x.fillRect(0, 0, W, H);
    const sg = x.createLinearGradient(0, 0, 0, H * 0.3); sg.addColorStop(0, 'rgba(14,12,10,0.75)'); sg.addColorStop(1, 'rgba(14,12,10,0)'); x.fillStyle = sg; x.fillRect(0, 0, W, H * 0.3);
    for (let k = 0; k < 70; k++) { const x0 = rr() * W, l = 20 + rr() * 110; const g2 = x.createLinearGradient(0, 0, 0, l); g2.addColorStop(0, 'rgba(20,16,12,0.45)'); g2.addColorStop(1, 'rgba(20,16,12,0)'); x.fillStyle = g2; x.fillRect(x0, 0, 1.5 + rr() * 4, l); }
    for (const y of [0.3, 0.72]) { x.fillStyle = 'rgba(30,32,36,0.9)'; x.fillRect(0, H * y, W, 7); x.fillStyle = 'rgba(170,174,180,0.5)'; x.fillRect(0, H * y, W, 1.5); ro.x.fillStyle = 'rgb(255,90,230)'; ro.x.fillRect(0, H * y, W, 7); }
    for (let k = 0; k < 20; k++) for (const y of [0.3, 0.72]) { x.fillStyle = '#9a9ea4'; x.beginPath(); x.arc((k + 0.5) * W / 20, H * y + 3.5, 2.2, 0, 7); x.fill(); }
    const sr = ro.x.createLinearGradient(0, 0, 0, H * 0.3); sr.addColorStop(0, 'rgba(255,235,40,0.9)'); sr.addColorStop(1, 'rgba(255,235,40,0)'); ro.x.fillStyle = sr; ro.x.fillRect(0, 0, W, H * 0.3);   // el hollín: áspero y no metálico
    const t = tex(c), to = tex(ro.c, 1, 1, false);
    return new THREE.MeshStandardMaterial({ map: t, roughnessMap: to, metalnessMap: to, roughness: 1, metalness: 1 });
  })();
  const reactor = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.05, 1.5, 40, 1, true), reactorMat); reactor.rotation.z = Math.PI / 2; reactor.position.x = -14.45; add(reactor);
  // tapas: material liso propio (el microrrelieve cepillado del aluminio oscuro se veía en bloques sobre una cara plana)
  { const capMat = new THREE.MeshStandardMaterial({ color: 0x4a4f57, roughness: 0.55, metalness: 0.7 });
    const fc = new THREE.Mesh(new THREE.CircleGeometry(1.05, 40), capMat); fc.rotation.y = Math.PI / 2; fc.position.x = -13.7; add(fc);
    const ac = new THREE.Mesh(new THREE.RingGeometry(0.41, 1.0, 40, 1), capMat); ac.rotation.y = -Math.PI / 2; ac.position.x = -15.2; add(ac);
    for (let k = 0; k < 24; k++) { const a = (k / 24) * Math.PI * 2; const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.03, 8), M.alu); bolt.rotation.z = Math.PI / 2; bolt.position.set(-15.21, Math.cos(a) * 0.93, Math.sin(a) * 0.93); add(bolt); } }
  for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; const b = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8), M.alu); b.position.set(-13.75, Math.cos(a) * 1.0, Math.sin(a) * 1.0); add(b); }
  // turbobombas de LH₂ (2): perfil torneado (entrada, brida, carcasa de bomba, voluta, turbina, escape), lisas a cualquier distancia
  const tpProfile: [number, number][] = [   // [radio, distancia hacia popa desde la brida de entrada]
    [0.0, -0.06], [0.1, -0.06], [0.1, 0.0], [0.19, 0.0], [0.19, 0.035], [0.13, 0.04], [0.16, 0.07], [0.235, 0.12], [0.27, 0.19], [0.28, 0.27],
    [0.27, 0.35], [0.22, 0.4], [0.18, 0.43], [0.18, 0.47], [0.215, 0.48], [0.235, 0.52], [0.24, 0.62], [0.235, 0.7], [0.27, 0.71], [0.27, 0.745],
    [0.2, 0.75], [0.15, 0.8], [0.12, 0.86], [0.12, 0.92], [0.0, 0.92],
  ];
  const tpGeo = new THREE.LatheGeometry(tpProfile.slice().reverse().map(([r, d]) => new THREE.Vector2(r, -d)), 64);   // de popa a proa: normales hacia afuera
  for (const s of [1, -1]) {
    const x0 = -13.02, y0 = s * 0.55, z0 = 1.05;
    const tp = new THREE.Mesh(tpGeo, M.alu); tp.rotation.z = -Math.PI / 2; tp.position.set(x0, y0, z0); add(tp);
    // voluta: anillo de descarga alrededor de la carcasa de la bomba y su caño de salida al reactor
    const vol = new THREE.Mesh(new THREE.TorusGeometry(0.29, 0.07, 20, 64), M.alu); vol.rotation.y = Math.PI / 2; vol.position.set(x0 - 0.27, y0, z0); add(vol);
    add(strut(V3(x0 - 0.27, y0, z0 - 0.33), V3(-13.72, s * 0.42, 0.62), 0.055, M.alu, 20));
    // bridas abulonadas (entrada y escape)
    for (const [d, rr] of [[0.018, 0.19], [0.728, 0.27]] as [number, number][]) for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2; const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.05, 8), M.darkAlu);
      bolt.rotation.z = Math.PI / 2; bolt.position.set(x0 - d, y0 + Math.cos(a) * (rr - 0.025), z0 + Math.sin(a) * (rr - 0.025)); add(bolt);
    }
    // escape de la turbina: codo hacia el cuerpo del reactor
    add(strut(V3(x0 - 0.9, y0, z0), V3(-14.1, s * 0.45, 0.85), 0.1, M.darkAlu, 20));
    // línea de alimentación desde el tanque (lisa: 20 lados) con su brida en la entrada de la bomba
    add(strut(V3(x0 + 0.04, y0, z0), V3(-10.6, s * 0.5, 0.75), 0.075, M.alu, 20));
  }
  const bellPts: THREE.Vector2[] = [];
  for (let i = 0; i <= 24; i++) { const t = i / 24; bellPts.push(new THREE.Vector2(0.34 + 1.12 * Math.pow(t, 0.62), -t * 3.0)); }
  const bell = new THREE.Mesh(new THREE.LatheGeometry(bellPts, 64), M.nozzle);
  bell.rotation.z = -Math.PI / 2; bell.position.x = -15.25; add(bell);   // -Y del torno → -X: la campana se abre hacia popa
  // interior de la campana: la pared de tubos y la extensión (una piel apenas adentro de la exterior, con su textura)
  const bellIn = new THREE.Mesh(new THREE.LatheGeometry(bellPts.map(p => new THREE.Vector2(p.x - 0.012, p.y)), 128), M.nozzleIn);
  bellIn.rotation.z = -Math.PI / 2; bellIn.position.x = -15.25; add(bellIn);
  // garganta de cobre (convergente-divergente corta) y cámara convergente hasta la cara del núcleo
  { const thr: THREE.Vector2[] = []; for (let i = 0; i <= 10; i++) { const t = i / 10, y = 0.07 - t * 0.14; thr.push(new THREE.Vector2(0.33 + 0.018 * Math.pow(Math.abs(y) / 0.07, 2) * 1.5, y)); }
    const th = new THREE.Mesh(new THREE.LatheGeometry(thr, 96), M.throatCu); th.rotation.z = -Math.PI / 2; th.position.x = -15.25; add(th);
    const ch: THREE.Vector2[] = [[0.355, 0.065], [0.4, 0.12], [0.5, 0.2], [0.62, 0.29], [0.72, 0.38], [0.77, 0.45], [0.78, 0.5]].map(([r0, y]) => new THREE.Vector2(r0, y));
    const cham = new THREE.Mesh(new THREE.LatheGeometry(ch, 96), M.nozzleIn); cham.rotation.z = -Math.PI / 2; cham.position.x = -15.25; add(cham);
    const face = new THREE.Mesh(new THREE.CircleGeometry(0.79, 96), M.coreFace); face.rotation.y = -Math.PI / 2; face.position.x = -14.76; add(face); }
  // cono exterior alrededor de la garganta (abierto: sus tapas tapaban la garganta)
  const throat = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.42, 0.5, 32, 1, true), M.darkAlu); throat.rotation.z = Math.PI / 2; throat.position.x = -15.25; add(throat);
  // labio de salida de la campana y dos actuadores del cardán (cilindro + vástago) del reactor a la garganta
  { const lip = new THREE.Mesh(new THREE.TorusGeometry(1.47, 0.045, 10, 64), M.darkAlu); lip.rotation.y = Math.PI / 2; lip.position.x = -18.24; add(lip); }
  for (const a of [Math.PI / 4, Math.PI * 3 / 4]) {
    const from = V3(-14.6, Math.cos(a) * 0.95, Math.sin(a) * 0.95), to = V3(-15.7, Math.cos(a) * 0.8, Math.sin(a) * 0.8), mid = from.clone().lerp(to, 0.55);   // fuera de la campana (r ≈ 0,69 ahí): antes el vástago la atravesaba
    add(strut(from, mid, 0.07, M.alu, 14)); add(strut(mid, to, 0.035, M.alu, 10));
  }
  // pluma de hidrógeno en el vacío, como volumen: un solo cono envolvente (caras traseras) y, por píxel, una marcha de
  // rayo corta (22 pasos con desfase por píxel) que integra la emisión de un modelo axisimétrico. Así se ve igual desde
  // cualquier ángulo, sin siluetas de cilindro ni capas que se cortan. El H₂ a ≈ 2700 K casi no emite en el visible:
  //  · núcleo: el gas más denso y caliente (con trazas de la erosión del núcleo), blanco cálido en la boca → blanco
  //    azulado → azul, de ≈ 0,55 m de radio y unos metros de largo, con la estructura tenue de las ondas de expansión
  //    que se cruzan en el chorro subexpandido (nudos cada ≈ 2,1 m, cada vez más débiles y difusos);
  //  · capa de mezcla en el borde de la boca (la película de refrigeración): un anillo hueco que brilla justo a la salida;
  //  · envolvente: el escape se abre ≈ 15° (de semiángulo, con el borde difuso) y se diluye en turbulencia que corre
  //    aguas abajo; azul violácea, virando al rosado de H-alfa y H-beta en el borde.
  // Todo atado al empuje; el brillo resulta ∝ espesor atravesado (mirando por el eje, el núcleo satura).
  const PLUME_L = 30, PLUME_R0 = 1.75, PLUME_R1 = 10.5, EXIT_X = -18.25;
  const plumeMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.BackSide,
    uniforms: { uT: { value: 0 }, uTime: { value: 0 }, uLen: { value: 1 }, uCam: { value: new THREE.Vector3() }, uSteps: { value: 22 } },
    vertexShader: `#include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vPos;
      void main(){ vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `#include <common>
      #include <logdepthbuf_pars_fragment>
      uniform float uT, uTime, uLen; uniform vec3 uCam; uniform int uSteps; varying vec3 vPos;
      float ph3(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      float pn3(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(ph3(i), ph3(i + vec3(1, 0, 0)), f.x), mix(ph3(i + vec3(0, 1, 0)), ph3(i + vec3(1, 1, 0)), f.x), f.y),
                   mix(mix(ph3(i + vec3(0, 0, 1)), ph3(i + vec3(1, 0, 1)), f.x), mix(ph3(i + vec3(0, 1, 1)), ph3(i + vec3(1, 1, 1)), f.x), f.y), f.z); }
      void main(){
        #include <logdepthbuf_fragment>
        // marco local: eje +Y desde la boca (y = 0) hacia atrás; la cámara en ese marco
        vec3 ro = uCam, rd = normalize(vPos - uCam);
        float tFar = length(vPos - uCam), tNear = 0.0;
        if (ro.y < 0.0) tNear = rd.y > 1e-4 ? -ro.y / rd.y : tFar;
        if (ro.y > ${PLUME_L.toFixed(1)}) tNear = max(tNear, rd.y < -1e-4 ? (${PLUME_L.toFixed(1)} - ro.y) / rd.y : tFar);
        { vec2 o2 = ro.xz, d2 = rd.xz; float a = dot(d2, d2), b = dot(o2, d2), c = dot(o2, o2) - ${(PLUME_R1 * PLUME_R1).toFixed(1)};
          if (c > 0.0 && a > 1e-6) { float disc = b * b - a * c; if (disc > 0.0) tNear = max(tNear, (-b - sqrt(disc)) / a); } }
        if (tNear >= tFar) discard;
        // cantidad de pasos en un uniform: el compilador de D3D no desenrolla el lazo (con un tope constante tardaba
        // minutos en compilar el programa)
        float dt = (tFar - tNear) / float(uSteps);
        float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        vec3 acc = vec3(0.0);
        for (int i = 0; i < uSteps; i++) {
          vec3 p = ro + rd * (tNear + (float(i) + jit) * dt);
          float s = p.y;
          if (s < 0.0) continue;
          float r = length(p.xz), sl = s / uLen;
          // núcleo con nudos de expansión: entre nudos se afina, en cada nudo se ensancha y brilla
          float knot = pow(0.5 + 0.5 * cos(sl * 2.99 + 0.4), 6.0) * exp(-sl * 0.32);
          float rc = 0.55 * (1.0 + 0.12 * sl) * (0.82 + 0.4 * knot);
          float core = exp(-r * r / (rc * rc) * 2.4) * exp(-sl / 4.2) * (0.7 + 1.1 * knot) * smoothstep(0.0, 0.15, s);
          vec3 cc = mix(vec3(1.0, 0.9, 0.8), vec3(0.72, 0.82, 1.0), smoothstep(0.3, 2.5, sl));
          cc = mix(cc, vec3(0.42, 0.5, 1.0), smoothstep(3.0, 8.0, sl));
          // capa de mezcla en el labio: anillo hueco que se apaga en un par de metros
          float lip = exp(-pow((r - 1.25 - 0.18 * s) / 0.22, 2.0)) * exp(-s / 1.6);
          // envolvente turbulenta que se abre y corre aguas abajo
          float we = 1.05 + 0.27 * s;
          float env = exp(-r * r / (we * we) * 1.7) * exp(-sl / 8.5) * smoothstep(0.0, 0.6, s);
          if (env > 0.004) {
            float tu = pn3(vec3(p.x * 0.55, p.z * 0.55, s * 0.32 - uTime * 7.0)) * 0.65 + pn3(vec3(p.x * 1.6 + 3.1, p.z * 1.6, s * 0.9 - uTime * 16.0)) * 0.35;
            env *= 0.35 + 1.3 * tu * tu;
          }
          vec3 ce = mix(vec3(0.34, 0.44, 1.0), vec3(0.62, 0.33, 0.95), smoothstep(0.2, 1.0, r / we) * 0.7 + smoothstep(4.0, 16.0, s) * 0.3);
          acc += (cc * core * ${H2_PLUME.core.toFixed(3)} + vec3(0.75, 0.82, 1.0) * lip * ${H2_PLUME.lip.toFixed(3)} + ce * env * ${H2_PLUME.env.toFixed(3)}) * dt;
        }
        acc *= uT;
        acc /= 1.0 + 0.06 * max(acc.r, max(acc.g, acc.b));   // techo suave: mirando por el eje no explota
        gl_FragColor = vec4(acc, 1.0);
      }`,
  });
  // CylinderGeometry trasladada: y = 0 en la boca, +Y hacia atrás (rotation.z = π/2 lleva +Y a −X)
  const plumeGeo = new THREE.CylinderGeometry(PLUME_R1, PLUME_R0, PLUME_L, 32, 1, false).translate(0, PLUME_L / 2, 0);
  const plume = new THREE.Mesh(plumeGeo, plumeMat);
  plume.rotation.z = Math.PI / 2; plume.position.x = EXIT_X; plume.visible = false; plume.renderOrder = 5; plume.frustumCulled = false; g.add(plume);
  const plumeLayers = [{ m: plume, mat: plumeMat, L: PLUME_L }];
  // resplandor en la boca (sprite aditivo) y luz de la tobera incandescente y del chorro sobre la popa: la celosía, las
  // turbobombas, los radiadores y el escudo se tiñen de naranja (cuerpo negro de la campana) y algo de azul (el chorro)
  const glowTex = (() => {
    const { c, x } = canvas(128, 128);
    const gr = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.15, 'rgba(210,225,255,0.6)'); gr.addColorStop(0.45, 'rgba(120,140,255,0.12)'); gr.addColorStop(1, 'rgba(80,90,255,0)');
    x.fillStyle = gr; x.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  })();
  const exitGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }));
  exitGlow.position.set(-18.9, 0, 0); exitGlow.scale.set(2.0, 2.0, 1); g.add(exitGlow);
  const plumeLight = new THREE.PointLight(0xff8a3c, 0, 45, 1.7); plumeLight.position.set(-16.6, 0, 0); plumeLight.visible = false; g.add(plumeLight);
  const jetLight = new THREE.PointLight(0xdce4ff, 0, 40, 1.8); jetLight.position.set(-21.5, 0, 0); jetLight.visible = false; g.add(jetLight);

  // ── 3 · alas de radiadores (2 alas × 2 segmentos, 110 m² de planta), con despliegue real ──
  // Cada segmento son cuatro paneles separados por una ranura de 12 cm (como los radiadores de la ISS: se ven las
  // estrellas entre panel y panel), de 7 cm de espesor con marco perimetral biselado de aluminio que agarra el
  // especular, unidos por eslabones y por el mecanismo de tijera del dorso, con mangueras flexibles de amoníaco que
  // saltan cada ranura junto al colector. (Antes era una lámina continua de 5 cm: de lejos, un cuadrilátero de papel.)
  const panelL = 2.8, panelW = 9.8;     // cuerda (a lo largo de X) × envergadura: 4 × 27,4 m² ≈ 110 m²
  const SLATS = 4, GAP = 0.12, PITCH = panelW / SLATS, slatW = PITCH - GAP, PT = 0.07;
  const wings: { root: THREE.Group; seg1: THREE.Group; seg2: THREE.Group; s: number }[] = [];
  // marco de los paneles: aluminio anodizado oscuro (con el aluminio desnudo, blanco sobre blanco, no recortaba)
  const radFrameMat = new THREE.MeshStandardMaterial({ color: 0x3c4148, roughness: 0.34, metalness: 0.85 });
  // geometría de un segmento en su marco (y crece hacia s), fusionada por material: cara activa, dorso, marcos y herrajes
  const wingSegGeo = (s: number, root0: boolean) => {
    const face: THREE.BufferGeometry[] = [], back: THREE.BufferGeometry[] = [], frame: THREE.BufferGeometry[] = [], hw: THREE.BufferGeometry[] = [];
    const wr = rng(root0 ? (s > 0 ? 811 : 823) : (s > 0 ? 829 : 839));
    for (let k = 0; k < SLATS; k++) {
      const yc = s * (k * PITCH + PITCH / 2);
      // cada panel queda apenas torcido respecto del vecino (±0,7°, tolerancia de las bisagras y la dilatación): el sol
      // y el cielo se reflejan distinto en cada uno y el ala deja de leerse como una sola lámina
      const tilt = (wr() - 0.5) * 0.025;
      // cara activa (+Z): cada panel toma su cuarto de la textura (las costillas de la textura caen en las ranuras)
      const f = new THREE.PlaneGeometry(panelL, slatW);
      const uv = f.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setY(i, (k + (GAP / 2 + uv.getY(i) * slatW) / PITCH) / SLATS);
      face.push(f.translate(0, yc, PT / 2).rotateY(tilt));
      const b = new THREE.PlaneGeometry(panelL, slatW); const ub = b.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < ub.count; i++) ub.setY(i, (k + (GAP / 2 + ub.getY(i) * slatW) / PITCH) / SLATS);
      back.push(b.rotateY(Math.PI).translate(0, yc, -PT / 2).rotateY(tilt));
      // marco biselado: largueros a lo largo de la cuerda y cabezales en los bordes de ataque y de fuga
      for (const e of [-1, 1]) frame.push(roundedBoxGeometry(panelL + 0.08, 0.08, PT + 0.035, 1, 0.018).translate(0, yc + e * (slatW / 2 - 0.02), 0).rotateY(tilt));
      for (const e of [-1, 1]) frame.push(roundedBoxGeometry(0.08, slatW - 0.06, PT + 0.035, 1, 0.018).translate(e * panelL / 2, yc, 0).rotateY(tilt));
      // mecanismo de tijera en el dorso: una X por panel, con pernos en los cruces y en los extremos
      const zb = -PT / 2 - 0.05, y0 = s * (k * PITCH + 0.12), y1 = s * ((k + 1) * PITCH - 0.12);
      for (const [xa, xb] of [[-0.55, 0.55], [0.55, -0.55]]) {
        const a = V3(xa, y0, zb), c = V3(xb, y1, zb), len = a.distanceTo(c);
        const arm = new THREE.BoxGeometry(0.05, len, 0.025); arm.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), c.clone().sub(a).normalize()));
        hw.push(arm.translate((xa + xb) / 2, (y0 + y1) / 2, zb));
      }
      for (const [px, py] of [[0, (y0 + y1) / 2], [-0.55, y0], [0.55, y0], [-0.55, y1], [0.55, y1]]) hw.push(new THREE.CylinderGeometry(0.03, 0.03, 0.05, 10).rotateX(Math.PI / 2).translate(px, py, zb));
      for (const px of [-0.55, 0.55]) for (const py of [y0, y1]) hw.push(new THREE.BoxGeometry(0.08, 0.06, 0.05).translate(px, py, -PT / 2 - 0.022));   // orejetas al panel
      if (k < SLATS - 1) {
        const yg = s * ((k + 1) * PITCH);
        // eslabones que cruzan la ranura (bordes de ataque y de fuga)
        for (const px of [-panelL / 2 + 0.25, panelL / 2 - 0.25]) hw.push(new THREE.BoxGeometry(0.07, GAP + 0.16, 0.035).translate(px, yg, -PT / 2 - 0.015));
        // mangueras flexibles (ida y vuelta) que saltan la ranura por la cara activa, junto al colector
        for (const px of [panelL / 2 - 0.16, panelL / 2 - 0.32]) {
          const hose = new THREE.TorusGeometry(GAP / 2 + 0.06, 0.022, 6, 14, Math.PI);
          hw.push(hose.rotateZ(-Math.PI / 2).rotateY(-Math.PI / 2).translate(px, yg, PT / 2 + 0.01));
        }
      }
    }
    // colector de refrigerante a lo largo del borde de ataque (cara activa) y, en la raíz, la línea de alimentación
    { const man = new THREE.CylinderGeometry(0.035, 0.035, panelW - 0.1, 10); man.translate(panelL / 2 - 0.24, s * panelW / 2, PT / 2 + 0.035); hw.push(man); }
    if (root0) { const pipe = new THREE.CylinderGeometry(0.06, 0.06, panelL + 0.3, 12); pipe.rotateZ(Math.PI / 2); pipe.translate(0, s * 0.12, PT / 2 + 0.05); hw.push(pipe); }
    const mg = (a: THREE.BufferGeometry[]) => mergeGeoms(a.map(x => x.index ? x.toNonIndexed() : x))!;
    return { face: mg(face), back: mg(back), frame: mg(frame), hw: mg(hw) };
  };
  for (const s of [1, -1]) {
    const root = new THREE.Group(); root.position.set(-12.2, s * 0.9, 0); add(root, trussG);
    const seg1 = new THREE.Group(); root.add(seg1);
    const seg2 = new THREE.Group(); seg2.position.y = s * panelW; seg1.add(seg2);
    for (const [seg, root0] of [[seg1, true], [seg2, false]] as [THREE.Group, boolean][]) {
      const gg = wingSegGeo(s, root0);
      add(new THREE.Mesh(gg.face, M.radOSR), seg); add(new THREE.Mesh(gg.back, M.rad), seg);
      add(new THREE.Mesh(gg.frame, radFrameMat), seg); add(new THREE.Mesh(gg.hw, M.darkAlu), seg);
    }
    // bisagras y brazo de despliegue
    for (const x of [-panelL / 2 + 0.3, panelL / 2 - 0.3]) {
      add(strut(V3(x, 0, -0.08), V3(x, 0, 0.08), 0.08, M.darkAlu), seg1);
      add(strut(V3(x, s * panelW, -0.08), V3(x, s * panelW, 0.08), 0.08, M.darkAlu), seg1);
    }
    add(strut(V3(0, 0, 0), V3(0, s * 0.1, 0), 0.12, M.alu), root);
    wings.push({ root, seg1, seg2, s });
  }
  let radDeploy = 0, firstUpdate = true;

  // ── 6 · RCS: 4 cuádruples a proa (bajo las ventanas laterales y sobre la cabina) y 4 en la celosía ──
  const rcsNozzles: { p: V; d: V }[] = [];
  const rcsQuads: { p: V; dir: V; flush: boolean }[] = [];   // marco de la nave: boca de cada tobera y dirección del escape
  const rcsHulls = [crew, hab, cone, ...canopySkin];
  // piezas del cuádruple, compartidas (se fusionan al final). Diseño: cuerpo de metal oscuro con las aristas
  // achaflanadas, caras forradas con placas térmicas blancas atornilladas; cada tobera sale por una brida negra con
  // pernos, con su cuerpo de válvula y abrazadera, y una campana de bronce cepillado; líneas de propelente de acero
  // con racores desde un colector en la tapa.
  const rcsTiles = (() => {
    const S = 256, { c, x } = canvas(S, S), r = rng(73);
    x.fillStyle = '#e4e0d5'; x.fillRect(0, 0, S, S);
    for (let k = 0; k < 2500; k++) { const v = 205 + Math.floor(r() * 40); x.fillStyle = `rgba(${v},${v - 3},${v - 10},0.35)`; x.fillRect(r() * S, r() * S, 2, 2); }
    // placas: filas con cortes distintos (como un forro de placas recortadas a medida)
    const rows = [0, 92, 176, S], cutsX = [[118], [70, 168], [128]];
    x.strokeStyle = 'rgba(112,106,96,0.85)'; x.lineWidth = 2.2;
    for (let i = 1; i < rows.length - 1; i++) { x.beginPath(); x.moveTo(0, rows[i]); x.lineTo(S, rows[i]); x.stroke(); }
    cutsX.forEach((cs, i) => cs.forEach(cx => { x.beginPath(); x.moveTo(cx, rows[i]); x.lineTo(cx + (i === 1 ? 18 : 0), rows[i + 1]); x.stroke(); }));
    x.strokeStyle = 'rgba(255,255,255,0.5)'; x.lineWidth = 1;
    for (let i = 1; i < rows.length - 1; i++) { x.beginPath(); x.moveTo(0, rows[i] + 2); x.lineTo(S, rows[i] + 2); x.stroke(); }
    // desgaste: regueros, raspones y bordes más sucios
    for (let k = 0; k < 40; k++) { const x0 = r() * S, y0 = r() * S, l = 8 + r() * 40; x.strokeStyle = `rgba(120,92,60,${0.08 + r() * 0.2})`; x.lineWidth = 0.6 + r(); x.beginPath(); x.moveTo(x0, y0); x.lineTo(x0 + (r() - 0.5) * 6, y0 + l); x.stroke(); }
    const eg = x.createRadialGradient(S / 2, S / 2, S * 0.3, S / 2, S / 2, S * 0.75); eg.addColorStop(0, 'rgba(90,80,70,0)'); eg.addColorStop(1, 'rgba(90,80,70,0.35)'); x.fillStyle = eg; x.fillRect(0, 0, S, S);
    // hollín de hidracina alrededor de la tobera (en el centro de cada cara): anillo quemado y regueros hacia afuera
    { const sg = x.createRadialGradient(S / 2, S / 2, S * 0.08, S / 2, S / 2, S * 0.46); sg.addColorStop(0, 'rgba(38,28,18,0.85)'); sg.addColorStop(0.35, 'rgba(70,52,34,0.45)'); sg.addColorStop(1, 'rgba(90,70,50,0)'); x.fillStyle = sg; x.fillRect(0, 0, S, S);
      for (let k = 0; k < 46; k++) { const a = r() * Math.PI * 2, r0 = S * 0.12, l = S * (0.12 + r() * 0.3); x.strokeStyle = `rgba(40,30,20,${0.12 + r() * 0.25})`; x.lineWidth = 1 + r() * 3; x.beginPath(); x.moveTo(S / 2 + Math.cos(a) * r0, S / 2 + Math.sin(a) * r0); x.lineTo(S / 2 + Math.cos(a) * (r0 + l), S / 2 + Math.sin(a) * (r0 + l)); x.stroke(); } }
    // tornillos en las esquinas y a media arista
    for (const [px, py] of [[14, 14], [S - 14, 14], [14, S - 14], [S - 14, S - 14], [S / 2, 10], [S / 2, S - 10], [10, S / 2], [S - 10, S / 2]]) {
      x.fillStyle = '#6c6e72'; x.beginPath(); x.arc(px, py, 5, 0, 7); x.fill();
      x.fillStyle = '#a9acb0'; x.beginPath(); x.arc(px - 1, py - 1, 3, 0, 7); x.fill();
    }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
  })();
  const rcsTileMat = new THREE.MeshStandardMaterial({ map: rcsTiles, roughness: 0.78, metalness: 0.02 });
  const rcsBronze = new THREE.MeshStandardMaterial({ color: 0x8c6d45, roughness: 0.3, metalness: 0.92, side: THREE.DoubleSide });
  const rcsBellMat = rcsBronze;
  const rcsBodyGeo = (() => {
    const hw = 0.18, c0 = 0.05, sh = new THREE.Shape();
    sh.moveTo(-hw + c0, -hw); sh.lineTo(hw - c0, -hw); sh.lineTo(hw, -hw + c0); sh.lineTo(hw, hw - c0); sh.lineTo(hw - c0, hw); sh.lineTo(-hw + c0, hw); sh.lineTo(-hw, hw - c0); sh.lineTo(-hw, -hw + c0); sh.closePath();
    return new THREE.ExtrudeGeometry(sh, { depth: 0.2, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 1 }).translate(0, 0, 0.05);   // z 0,02 … 0,28; caras a ±0,21
  })();
  const rcsBellGeo = (() => {
    const pts = [new THREE.Vector2(0.036, 0), new THREE.Vector2(0.037, 0.004), new THREE.Vector2(0.037, 0.012), new THREE.Vector2(0.035, 0.016)];
    for (let i = 1; i <= 12; i++) { const t = i / 12; pts.push(new THREE.Vector2(0.035 + 0.031 * Math.pow(t, 0.75), 0.016 + 0.11 * t)); }
    return new THREE.LatheGeometry(pts, 28);
  })();
  const RCS_BELL_L = 0.126, RCS_VALVE_L = 0.05;
  const rcsLipGeo = new THREE.TorusGeometry(0.066, 0.0032, 6, 32);
  const rcsFlangeGeo = new THREE.CylinderGeometry(0.064, 0.064, 0.01, 32), rcsRecessGeo = new THREE.CylinderGeometry(0.042, 0.042, 0.012, 24);
  const rcsValveGeo = new THREE.CylinderGeometry(0.03, 0.03, RCS_VALVE_L, 20), rcsClampGeo = new THREE.TorusGeometry(0.033, 0.006, 6, 20);
  const rcsNutGeo = new THREE.CylinderGeometry(0.0075, 0.0075, 0.012, 6), rcsFitGeo = new THREE.CylinderGeometry(0.01, 0.01, 0.016, 6);
  const rcsElbowGeo = new THREE.SphereGeometry(0.0058, 8, 6);
  const rcsBoltGeo = new THREE.CylinderGeometry(0.009, 0.009, 0.012, 6).rotateX(Math.PI / 2);
  /**
   * Cuádruple de RCS. En el casco: busca con un rayo el punto real de la superficie y su normal, apoya una brida
   * abulonada al ras y un cuerpo achaflanado de metal oscuro con placas térmicas blancas atornilladas. Cuatro toberas
   * tangenciales (proa, popa y a los costados), con 10° de inclinación hacia afuera para que el chorro no lama el casco, y
   * una radial en la tapa: cada una sale por una brida negra con pernos, con su cuerpo de válvula, abrazadera y tuercas,
   * y una campana de bronce cepillado con aro. Un colector en la tapa reparte el propelente por líneas de acero con
   * codos y racores hasta cada válvula. En la celosía (sin casco
   * debajo) va sobre un pedestal. roll gira la cruz alrededor de la normal (ningún chorro hacia un instrumento).
   */
  const rcsQuad = (p: V, outDir: V, roll = 0, omit: [number, number][] = []) => {
    const out = outDir.clone().normalize();
    g.updateMatrixWorld(true);
    const ray = new THREE.Raycaster(p.clone().addScaledVector(out, 1.0), out.clone().negate(), 0, 2.5);
    const hit = p.x > 0 ? ray.intersectObjects(rcsHulls, false)[0] : undefined;
    let n = out, base = p.clone();
    if (hit?.face) { n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld); if (n.dot(out) < 0) n.negate(); base = hit.point.clone(); }
    // marco local: Z = normal; X = eje de la nave proyectado sobre el plano tangente (toberas a proa y a popa)
    const ax = V3(1, 0, 0).addScaledVector(n, -n.x).normalize(), ay = n.clone().cross(ax).normalize();
    const q = new THREE.Group(); q.position.copy(base);
    q.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(ax, ay, n));
    if (roll) q.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(V3(0, 0, 1), roll));
    const flush = !!hit;
    rcsQuads.push({ p: base.clone(), dir: n.clone(), flush });
    // brida de montaje abulonada (en el casco entra 1 cm; en la celosía apoya en los puntales)
    q.add(new THREE.Mesh(roundedBoxGeometry(0.5, 0.5, 0.03, 2, 0.01).translate(0, 0, 0.004), M.darkAlu));
    for (let k = 0; k < 12; k++) { const t = (k / 12) * Math.PI * 2, c = Math.cos(t), sn = Math.sin(t), m = 0.225 / Math.max(Math.abs(c), Math.abs(sn));
      q.add(new THREE.Mesh(rcsBoltGeo, M.alu).translateX(c * m).translateY(sn * m).translateZ(0.024)); }
    // cuerpo achaflanado de metal oscuro, con placas térmicas en las cuatro caras y en la tapa
    q.add(new THREE.Mesh(rcsBodyGeo, M.darkAlu));
    const FACE = 0.21, ZC = 0.15, TOP = 0.28;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const pnl = new THREE.Mesh(roundedBoxGeometry(dx ? 0.006 : 0.24, dy ? 0.006 : 0.24, 0.18, 1, 0.002), rcsTileMat);
      pnl.position.set(dx * (FACE + 0.002), dy * (FACE + 0.002), ZC); q.add(pnl);
    }
    q.add(new THREE.Mesh(roundedBoxGeometry(0.26, 0.26, 0.006, 1, 0.002), rcsTileMat).translateZ(TOP + 0.002));
    const tmpQ = new THREE.Quaternion();
    const along = (o: THREE.Object3D, p: V, d: V, from = V3(0, 1, 0)) => { o.position.copy(p); o.quaternion.copy(tmpQ.setFromUnitVectors(from, d)); q.add(o); return o; };
    /** Brida negra con pernos, cuerpo de válvula con abrazadera y tuercas, y campana de bronce con su aro. Devuelve la boca. */
    const thruster = (fc: V, faceN: V, d: V) => {
      along(new THREE.Mesh(rcsFlangeGeo, M.black), fc.clone().addScaledVector(faceN, 0.006), faceN);
      along(new THREE.Mesh(rcsRecessGeo, M.graphite), fc.clone().addScaledVector(faceN, 0.008), faceN);
      const t1 = faceN.clone().cross(Math.abs(faceN.z) > 0.9 ? V3(1, 0, 0) : V3(0, 0, 1)).normalize(), t2 = faceN.clone().cross(t1);
      for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2 + 0.3; along(new THREE.Mesh(rcsBoltGeo, M.alu), fc.clone().addScaledVector(t1, Math.cos(a) * 0.054).addScaledVector(t2, Math.sin(a) * 0.054).addScaledVector(faceN, 0.012), faceN, V3(0, 0, 1)); }
      const v0 = fc.clone().addScaledVector(faceN, 0.01);
      along(new THREE.Mesh(rcsValveGeo, M.darkAlu), v0.clone().addScaledVector(d, RCS_VALVE_L / 2), d);
      const cl = v0.clone().addScaledVector(d, RCS_VALVE_L * 0.55);
      along(new THREE.Mesh(rcsClampGeo, M.alu), cl, d, V3(0, 0, 1));
      const u1 = d.clone().cross(Math.abs(d.z) > 0.9 ? V3(1, 0, 0) : V3(0, 0, 1)).normalize(), u2 = d.clone().cross(u1);
      for (let k = 0; k < 4; k++) { const a = (k / 4) * Math.PI * 2 + Math.PI / 4; const dir = u1.clone().multiplyScalar(Math.cos(a)).addScaledVector(u2, Math.sin(a)); along(new THREE.Mesh(rcsNutGeo, M.alu), cl.clone().addScaledVector(dir, 0.04), dir); }
      const b0 = v0.clone().addScaledVector(d, RCS_VALVE_L);
      along(new THREE.Mesh(rcsBellGeo, rcsBellMat), b0, d);
      const exit = b0.clone().addScaledVector(d, RCS_BELL_L);
      along(new THREE.Mesh(rcsLipGeo, rcsBronze), exit, d, V3(0, 0, 1));
      return exit;
    };
    const cant = (10 * Math.PI) / 180;
    const has = (dx: number, dy: number) => !omit.some(([ox, oy]) => ox === dx && oy === dy);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const fN = V3(dx, dy, 0), fc = V3(dx * FACE, dy * FACE, ZC);
      if (!has(dx, dy)) {                                                         // cara sin tobera: tapa de inspección
        along(new THREE.Mesh(roundedBoxGeometry(0.12, 0.1, 0.01, 1, 0.003), M.darkAlu), fc.clone().addScaledVector(fN, 0.008), fN, V3(0, 0, 1)); continue;
      }
      const d = V3(dx * Math.cos(cant), dy * Math.cos(cant), Math.sin(cant));
      const exit = thruster(fc, fN, d);
      rcsNozzles.push({ p: exit.clone().applyQuaternion(q.quaternion).add(q.position), d: d.clone().applyQuaternion(q.quaternion) });
    }
    { const exit = thruster(V3(0, 0, TOP), V3(0, 0, 1), V3(0, 0, 1));             // radial, en el centro de la tapa
      rcsNozzles.push({ p: exit.clone().applyQuaternion(q.quaternion).add(q.position), d: n.clone() }); }
    // colector de válvulas en la tapa y líneas de propelente de acero con codos y racores hasta cada válvula
    q.add(new THREE.Mesh(roundedBoxGeometry(0.075, 0.11, 0.045, 2, 0.008), M.darkAlu).translateX(-0.135).translateZ(TOP + 0.026));
    const pipe = (pts: V[]) => {
      for (let i = 0; i < pts.length - 1; i++) q.add(strut(pts[i], pts[i + 1], 0.0055, M.alu, 6));
      for (let i = 1; i < pts.length - 1; i++) q.add(new THREE.Mesh(rcsElbowGeo, M.alu).translateX(pts[i].x).translateY(pts[i].y).translateZ(pts[i].z));
      along(new THREE.Mesh(rcsFitGeo, M.alu), pts[0], pts[1].clone().sub(pts[0]).normalize());
      const L = pts.length - 1; along(new THREE.Mesh(rcsFitGeo, M.alu), pts[L], pts[L].clone().sub(pts[L - 1]).normalize());
    };
    const zt = TOP + 0.012;
    // pegadas a las placas: sobre la tapa, por encima del chaflán y bajando por la cara hasta la parte alta de la válvula
    pipe([V3(-0.097, 0, TOP + 0.03), V3(-0.031, 0, TOP + 0.03)]);                                       // radial
    if (has(1, 0)) pipe([V3(-0.097, 0.035, zt + 0.01), V3(0.16, 0.1, zt), V3(0.215, 0.1, 0.255), V3(0.22, 0.1, 0.2), V3(0.235, 0, 0.183)]);
    if (has(-1, 0)) pipe([V3(-0.173, 0, zt + 0.01), V3(-0.218, 0, 0.255), V3(-0.235, 0, 0.183)]);
    for (const sy of [1, -1]) if (has(0, sy)) pipe([V3(-0.135, sy * 0.056, zt + 0.01), V3(-0.135, sy * 0.16, zt), V3(-0.135, sy * 0.218, 0.255), V3(-0.07, sy * 0.222, 0.2), V3(0, sy * 0.235, 0.183)]);
    add(q); q.updateMatrixWorld(true);
  };
  rcsQuad(V3(13.75, 1.62, 0.66), V3(0, 1, -0.15)); rcsQuad(V3(13.75, -1.62, 0.66), V3(0, -1, -0.15));
  rcsQuad(V3(12.9, 0, 2.38), V3(0, 0, 1)); rcsQuad(V3(14.7, 0, -1.31), V3(0.2, 0, -1), Math.PI / 4);   // panza de la nariz: cruz a 45°, los chorros hacia atrás se abren a los flancos (los instrumentos quedan 3,6 m atrás, en el eje)
  // popa: dos cuádruples, arriba y abajo de la celosía, 0,8 m detrás del borde de fuga de los radiadores (x = −13,6) y
  // fuera de su plano. Desplegadas, las alas están en z = 0; plegadas, de pie a y = ±0,9 por encima de la celosía: los
  // chorros laterales pasan por detrás de los paneles en los dos casos. No tienen tobera hacia proa (echaría gas sobre los
  // radiadores, el escudo y el tanque): popa, dos laterales y la radial alcanzan para cabeceo, guiñada, rolido y empuje.
  // Cada uno va sobre cuatro puntales de carbono que nacen del travesaño del cuadro medio de la celosía y corren por el
  // pasillo central (|y| = 0,17), entre las dos turbobombas (desde |y| ≈ 0,27) y por encima del reactor: no atraviesan
  // las bombas, sus volutas ni el reactor, que toca el cuadro de popa. (Antes eran cuatro en las esquinas, sobre la raíz
  // de los radiadores, con chorros diagonales hacia los paneles; y después, puntales cruzando las turbobombas.)
  for (const sz of [1, -1]) {
    rcsQuad(V3(-14.4, 0, sz * 1.6), V3(0, 0, sz), 0, [[1, 0]]);
    const z0 = sz * 1.61, zn = sz * h;
    for (const sy of [1, -1]) {
      const foot = V3((tx0 + tx1) / 2, sy * 0.17, zn);
      add(strut(V3(-14.2, sy * 0.17, z0), foot, 0.035, M.graphite), trussG);
      add(strut(V3(-14.6, sy * 0.17, z0), foot, 0.035, M.graphite), trussG);
      const shoe = new THREE.Mesh(roundedBoxGeometry(0.12, 0.09, 0.05, 2, 0.01), M.darkAlu); shoe.position.copy(foot).add(V3(0, 0, sz * 0.03)); add(shoe, trussG);   // herraje sobre el travesaño
    }
  }
  // hollín de los chorros sobre el casco: donde un escape de proa corre pegado a la superficie, la hidracina deja
  // una mancha alargada en la dirección del chorro (proyectada sobre el casco con DecalGeometry)
  {
    const { c, x } = canvas(256, 128);
    // mancha alargada: densa junto a la boca y desvaneciéndose a lo largo del chorro (elipse 2:1)
    x.save(); x.scale(1, 0.5);
    const gr = x.createRadialGradient(70, 128, 2, 110, 128, 150);
    gr.addColorStop(0, 'rgba(34,27,20,0.6)'); gr.addColorStop(0.4, 'rgba(60,50,38,0.28)'); gr.addColorStop(1, 'rgba(80,70,55,0)');
    x.fillStyle = gr; x.fillRect(0, 0, 256, 256); x.restore();
    const sootMat = new THREE.MeshStandardMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, roughness: 0.95, metalness: 0 });
    sootMat.map!.colorSpace = THREE.SRGBColorSpace;
    crew.updateMatrixWorld(true);
    const ray = new THREE.Raycaster();
    for (const nz of rcsNozzles) {
      if (nz.p.x < 12) continue;
      // dónde toca el chorro el casco: rayo desde un poco más allá de la boca hacia el eje de la nave
      const start = nz.p.clone().addScaledVector(nz.d, 0.5);
      const toAxis = V3(0, -start.y, -start.z).normalize();
      ray.set(start, toAxis); ray.far = 0.8;
      const hit = ray.intersectObject(crew, false)[0];
      if (!hit || !hit.face) continue;
      const n = hit.face.normal.clone();
      if (Math.abs(nz.d.dot(n)) > 0.5) continue;              // el chorro sale hacia afuera: no lame el casco
      const along = nz.d.clone().addScaledVector(n, -nz.d.dot(n)).normalize();
      const basis = new THREE.Matrix4().makeBasis(along, new THREE.Vector3().crossVectors(n, along), n);
      const geo = new DecalGeometry(crew, hit.point.clone().addScaledVector(along, 0.35), new THREE.Euler().setFromRotationMatrix(basis), V3(1.1, 0.45, 0.4));
      // separado 6 mm sobre el casco: con el búfer de profundidad logarítmico el polygonOffset no alcanza y parpadea
      { const pa = geo.attributes.position as THREE.BufferAttribute, na = geo.attributes.normal as THREE.BufferAttribute; for (let i = 0; i < pa.count; i++) pa.setXYZ(i, pa.getX(i) + na.getX(i) * 0.006, pa.getY(i) + na.getY(i) * 0.006, pa.getZ(i) + na.getZ(i) * 0.006); pa.needsUpdate = true; }
      g.add(new THREE.Mesh(geo, sootMat));
    }
  }
  // chorros del RCS: pluma de hidracina integrada en volumen (ver rcsJet.ts). Van en un grupo aparte (visible también
  // desde la cabina, donde el casco no se dibuja). Boca de 6,6 cm de radio.
  const { group: jets, list: jetList } = makeRcsJets(rcsNozzles, { re: 0.066, len: 3.5, gain: 5 });

  // ── 7 · antenas, sensores y luces ──
  // antena de alta ganancia (2,4 m) en un mástil con cardán: apunta a Umbral / al sistema de origen
  const hgaBase = V3(7.6, 0, 2.24);
  add(strut(hgaBase, hgaBase.clone().add(V3(0, 0, 1.4)), 0.08, M.alu));
  const hga = new THREE.Group(); hga.position.copy(hgaBase).add(V3(0, 0, 1.5)); add(hga);
  const dishPts: THREE.Vector2[] = []; for (let i = 0; i <= 16; i++) { const t = i / 16; dishPts.push(new THREE.Vector2(t * 1.2, t * t * 0.32)); }
  const dish = new THREE.Mesh(new THREE.LatheGeometry(dishPts, 48), new THREE.MeshStandardMaterial({ map: dishTexture(), roughness: 0.55, metalness: 0.1, side: THREE.DoubleSide }));
  dish.rotation.x = -Math.PI / 2; dish.position.z = 0; hga.add(dish); all.push(dish);
  const feed = strut(V3(0, 0, 0), V3(0, 0, 0.75), 0.03, M.alu); feed.rotation.x = 0; hga.add(feed);
  for (let i = 0; i < 3; i++) { const a = i / 3 * Math.PI * 2; hga.add(strut(V3(Math.cos(a) * 1.1, Math.sin(a) * 1.1, 0.3), V3(0, 0, 0.78), 0.012, M.alu)); }
  const feedHorn = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.1, 0.16, 12), M.mliGold); feedHorn.rotation.x = Math.PI / 2; feedHorn.position.z = 0.8; hga.add(feedHorn);
  // antenas de baja ganancia (parches) arriba y abajo del módulo de tripulación, y antena látigo de VHF
  for (const z of [1, -1]) {
    const nrm = V3(0, 0.6, z * Math.sqrt(2.2 * 2.2 - 0.36)).normalize();
    const lga = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.06, 20), M.hull); lga.position.set(10.4, 0, 0).addScaledVector(nrm, 2.2 + 0.015); lga.quaternion.setFromUnitVectors(V3(0, 1, 0), nrm); add(lga);
  }
  add(strut(V3(10.0, -0.9, 2.0), V3(10.0, -0.9, 3.1), 0.012, M.black));
  // radar de encuentro en la panza: plato parabólico de 0,9 m con alimentador sobre trípode, en un cardán de dos ejes
  // (plato giratorio de azimut y horquilla de elevación con su motor), sobre un pedestal con placa de apoyo al casco.
  // Mira a proa y 15° hacia abajo. (Antes era un disco macizo de 1,24 m de canto, medio hundido en el casco.)
  const radarDish = (() => {
    const x0 = 8.4, zh = -2.24, zPiv = -2.95;
    const up = (m: THREE.Mesh) => { m.rotation.x = Math.PI / 2; return m; };            // eje del cilindro → Z
    const plate = up(new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.3, 0.05, 28), M.darkAlu)); plate.position.set(x0, 0, zh - 0.01); add(plate);
    for (let k = 0; k < 8; k++) { const a = k / 8 * Math.PI * 2; const b = up(new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.03, 6), M.alu)); b.position.set(x0 + Math.cos(a) * 0.23, Math.sin(a) * 0.23, zh - 0.045); add(b); }
    add(strut(V3(x0, 0, zh - 0.03), V3(x0, 0, -2.58), 0.1, M.hull));                       // pedestal
    const turn = up(new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.15, 0.08, 28), M.darkAlu)); turn.position.set(x0, 0, -2.62); add(turn);   // plato de azimut
    // horquilla: travesaño bajo el plato giratorio y dos brazos que bajan al eje de elevación
    add(strut(V3(x0, -0.19, -2.67), V3(x0, 0.19, -2.67), 0.035, M.alu));
    for (const s of [1, -1]) { add(strut(V3(x0, s * 0.19, -2.67), V3(x0, s * 0.19, zPiv), 0.035, M.alu)); const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.04, 16), M.darkAlu); cap.position.set(x0, s * 0.19, zPiv); add(cap); }
    const motor = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.32, 20), M.darkAlu); motor.position.set(x0, 0, zPiv); add(motor);   // eje y motor de elevación
    // plato: perfil parabólico (profundidad 0,12 m, foco a 0,42 m), borde, cubo trasero, trípode y bocina
    const dir = V3(Math.cos(0.26), 0, -Math.sin(0.26)), q = new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), dir);
    const v0 = V3(x0, 0, zPiv).addScaledVector(dir, 0.2);
    add(strut(V3(x0, 0, zPiv), v0, 0.05, M.darkAlu));
    const prof: THREE.Vector2[] = []; for (let i = 0; i <= 12; i++) { const t = i / 12; prof.push(new THREE.Vector2(t * 0.45, t * t * 0.12)); }
    const d = new THREE.Mesh(new THREE.LatheGeometry(prof, 40), dish.material as THREE.Material); d.position.copy(v0); d.quaternion.copy(q); add(d);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.012, 6, 48), M.alu); rim.position.copy(v0).addScaledVector(dir, 0.12); rim.quaternion.copy(q).multiply(new THREE.Quaternion().setFromAxisAngle(V3(1, 0, 0), Math.PI / 2)); add(rim);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.06, 16), M.darkAlu); hub.position.copy(v0).addScaledVector(dir, 0.01); hub.quaternion.copy(q); add(hub);
    const focus = v0.clone().addScaledVector(dir, 0.42);
    const side = V3(0, 1, 0), upd = dir.clone().cross(side).normalize();
    for (let k = 0; k < 3; k++) { const a = k / 3 * Math.PI * 2 + Math.PI / 2; const foot = v0.clone().addScaledVector(dir, 0.105).addScaledVector(side, Math.cos(a) * 0.4).addScaledVector(upd, Math.sin(a) * 0.4); add(strut(foot, focus, 0.008, M.alu)); }
    const horn = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 0.09, 12), M.mliGold); horn.position.copy(focus); horn.quaternion.copy(q); add(horn);
    return d;
  })();
  // plataforma de instrumentos fijos al casco (cámara, IR, espectrómetro, lidar) en la panza del módulo de tripulación,
  // lejos de los propulsores: a ~3,6 m de la tobera de la panza y fuera de sus chorros (la cruz a 45° los abre hacia los
  // flancos), con vista libre a proa por debajo de la nariz, entre la antena de baja ganancia y el haz del radar. Antes
  // estaba a 2 m del RCS, donde la hidracina contamina la óptica y el chorro la golpea.
  //
  // Es un banco óptico de carbono (estable con la temperatura) colgado del casco por seis puntales con aisladores de
  // vibración, y debajo los instrumentos, todos mirando a proa (marco local: +X proa, +Z hacia el casco):
  //  · telescopio de campo estrecho (Cassegrain de 38 cm): tubo negro con manta dorada atrás, espejo primario al fondo,
  //    secundario sobre una araña de tres brazos, parasol largo con anillos deflectores adentro y tapa abierta con bisagra;
  //  · espectrómetro con su espejo de barrido en un tambor con ventana de ranura;
  //  · cámara infrarroja con lente de germanio, capucha y radiador pasivo con aletas mirando hacia abajo (frío);
  //  · lidar en un cardán de dos ejes, con lente receptora grande y emisor láser chico;
  //  · dos cámaras de campo amplio en las esquinas delanteras;
  //  · unidad electrónica con aletas de disipación, conectores y arneses hasta un pasacables al casco.
  const inst = new THREE.Group(); inst.position.set(11.1, 0, -2.375); add(inst);
  {
    const lensMat = new THREE.MeshPhysicalMaterial({ color: 0x0b1118, roughness: 0.04, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.03, iridescence: 0.85, iridescenceIOR: 1.6, iridescenceThicknessRange: [260, 520] });
    const geMat = new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.12, metalness: 0.9 });          // germanio
    const mirrorMat = new THREE.MeshStandardMaterial({ color: 0xd9dde2, roughness: 0.06, metalness: 1 });
    const shadeMat = M.black.clone(); shadeMat.side = THREE.DoubleSide; shadeMat.roughness = 0.95;              // negro de baja reflexión
    const ax = new THREE.Quaternion().setFromAxisAngle(V3(0, 0, 1), -Math.PI / 2);                             // eje Y del cilindro → +X
    const ay = new THREE.Quaternion();                                                                         // eje Y
    const mk = (g: THREE.BufferGeometry, m: THREE.Material, p: V, q?: THREE.Quaternion) => { const o = new THREE.Mesh(g, m); o.position.copy(p); if (q) o.quaternion.copy(q); add(o, inst); return o; };
    const cylX = (r0: number, r1: number, x0: number, x1: number, y: number, z: number, m: THREE.Material, open = false, seg = 28) => mk(new THREE.CylinderGeometry(r1, r0, x1 - x0, seg, 1, open), m, V3((x0 + x1) / 2, y, z), ax);
    const box = (w: number, d: number, h: number, c: V, m: THREE.Material, rr = 0.012) => mk(roundedBoxGeometry(w, d, h, 2, rr), m, c);
    const rod = (a: V, b: V, r: number, m: THREE.Material) => add(strut(a, b, r, m, 8), inst);
    const hullZ = (y: number) => 2.375 - Math.sqrt(2.2 * 2.2 - y * y);   // casco en el marco local

    // banco óptico y aisladores
    box(2.0, 1.1, 0.05, V3(-0.15, 0, -0.06), M.graphite, 0.015);
    for (const x of [-1.0, -0.15, 0.7]) for (const s of [1, -1]) {
      const top = V3(x, s * 0.5, hullZ(0.5) + 0.03), bot = V3(x, s * 0.44, -0.055);
      rod(top, bot, 0.016, M.alu);
      mk(new THREE.CylinderGeometry(0.045, 0.05, 0.025, 16), M.darkAlu, V3(x, s * 0.5, hullZ(0.5) - 0.005), new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), V3(0, s * 0.5, -2.2).normalize().negate()));
      mk(new THREE.CylinderGeometry(0.03, 0.03, 0.035, 14), M.black, bot.clone().add(V3(0, 0, 0.02)), new THREE.Quaternion().setFromAxisAngle(V3(1, 0, 0), Math.PI / 2));   // aislador
    }

    // telescopio de campo estrecho
    { const y = 0.26, z = -0.32;
      cylX(0.19, 0.19, -0.55, 0.25, y, z, M.black);
      cylX(0.205, 0.205, -0.55, -0.12, y, z, M.mliGold);
      for (const x of [-0.12, -0.55]) mk(new THREE.TorusGeometry(0.205, 0.008, 6, 40), M.alu, V3(x, y, z), new THREE.Quaternion().setFromAxisAngle(V3(0, 1, 0), Math.PI / 2));
      cylX(0.15, 0.13, -0.72, -0.55, y, z, M.darkAlu);                                   // plano focal y su electrónica
      for (let k = 0; k < 6; k++) { const a = k / 6 * Math.PI * 2; mk(new THREE.CylinderGeometry(0.012, 0.012, 0.03, 8), M.alu, V3(-0.735, y + Math.cos(a) * 0.09, z + Math.sin(a) * 0.09), ax); }
      cylX(0.215, 0.235, 0.25, 0.85, y, z, shadeMat, true, 36);                          // parasol
      for (const x of [0.36, 0.5, 0.64, 0.78]) mk(new THREE.RingGeometry(0.15, 0.225, 36), shadeMat, V3(x, y, z), new THREE.Quaternion().setFromAxisAngle(V3(0, 1, 0), Math.PI / 2));   // deflectores
      mk(new THREE.TorusGeometry(0.235, 0.012, 6, 40), M.alu, V3(0.85, y, z), new THREE.Quaternion().setFromAxisAngle(V3(0, 1, 0), Math.PI / 2));
      mk(new THREE.CircleGeometry(0.175, 36), mirrorMat, V3(-0.42, y, z), new THREE.Quaternion().setFromAxisAngle(V3(0, 1, 0), Math.PI / 2));   // primario
      mk(new THREE.CylinderGeometry(0.055, 0.06, 0.04, 20), M.black, V3(0.18, y, z), ax);                          // secundario
      mk(new THREE.CircleGeometry(0.05, 20), mirrorMat, V3(0.159, y, z), new THREE.Quaternion().setFromAxisAngle(V3(0, 1, 0), -Math.PI / 2));
      for (let k = 0; k < 3; k++) { const a = k / 3 * Math.PI * 2 + Math.PI / 2; rod(V3(0.18, y + Math.cos(a) * 0.055, z + Math.sin(a) * 0.055), V3(0.18, y + Math.cos(a) * 0.188, z + Math.sin(a) * 0.188), 0.004, M.black); }
      for (const x of [-0.4, 0.05]) { mk(new THREE.TorusGeometry(0.2, 0.018, 8, 40), M.alu, V3(x, y, z), new THREE.Quaternion().setFromAxisAngle(V3(0, 1, 0), Math.PI / 2)); box(0.05, 0.16, 0.08, V3(x, y, -0.105), M.darkAlu, 0.01); }   // abrazaderas al banco
      // tapa abierta: gira 100° sobre la bisagra de arriba y queda como visera
      const piv = new THREE.Group(); piv.position.set(0.86, y, z + 0.235); piv.rotation.y = -1.75; inst.add(piv);
      const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.235, 0.235, 0.016, 36), M.rad); lid.quaternion.copy(ax); lid.position.set(0.01, 0, -0.235); add(lid, piv);
      const lidRim = new THREE.Mesh(new THREE.TorusGeometry(0.235, 0.01, 6, 36), M.darkAlu); lidRim.rotation.y = Math.PI / 2; lidRim.position.set(0.01, 0, -0.235); add(lidRim, piv);
      mk(new THREE.CylinderGeometry(0.012, 0.012, 0.16, 10), M.alu, V3(0.86, y, z + 0.235), ay);                    // pasador de la bisagra
      box(0.08, 0.06, 0.06, V3(0.8, y + 0.12, z + 0.2), M.darkAlu, 0.01);                                           // motor de la tapa
    }

    // espectrómetro con tambor de barrido
    { const y = -0.33;
      box(0.7, 0.3, 0.26, V3(-0.3, y, -0.215), M.mliGold, 0.03);
      mk(new THREE.CylinderGeometry(0.12, 0.12, 0.28, 28), M.darkAlu, V3(0.18, y, -0.215), ay);
      for (const s of [1, -1]) mk(new THREE.CylinderGeometry(0.128, 0.128, 0.02, 28), M.alu, V3(0.18, y + s * 0.14, -0.215), ay);
      box(0.012, 0.2, 0.045, V3(0.3, y, -0.24), lensMat, 0.004);                                                    // ventana de ranura
      box(0.12, 0.18, 0.08, V3(0.02, y, -0.1), M.darkAlu, 0.012);                                                   // motor del barrido
      for (let k = 0; k < 3; k++) mk(new THREE.CylinderGeometry(0.014, 0.014, 0.03, 8), M.alu, V3(-0.66, y - 0.08 + k * 0.08, -0.22), ax);
    }

    // cámara infrarroja con radiador pasivo
    { const y = -0.33, z = -0.2;
      cylX(0.085, 0.085, 0.38, 0.62, y, z, M.darkAlu);
      cylX(0.1, 0.1, 0.4, 0.46, y, z, M.alu);
      cylX(0.075, 0.1, 0.62, 0.74, y, z, shadeMat, true);                                                           // capucha
      mk(new THREE.CircleGeometry(0.07, 28), geMat, V3(0.63, y, z), new THREE.Quaternion().setFromAxisAngle(V3(0, 1, 0), Math.PI / 2));
      mk(new THREE.TorusGeometry(0.072, 0.008, 6, 28), M.mliGold, V3(0.632, y, z), new THREE.Quaternion().setFromAxisAngle(V3(0, 1, 0), Math.PI / 2));
      box(0.34, 0.26, 0.016, V3(0.5, y, z - 0.13), M.rad, 0.005);                                                   // radiador hacia el espacio frío
      for (let k = 0; k < 6; k++) box(0.32, 0.008, 0.05, V3(0.5, y - 0.11 + k * 0.044, z - 0.162), M.rad, 0.002);
      rod(V3(0.5, y, z - 0.085), V3(0.5, y, z - 0.122), 0.02, M.alu);                                               // correa térmica
    }

    // lidar en cardán de dos ejes
    { const x = 0.45, y = -0.06;
      rod(V3(x, y, -0.085), V3(x, y, -0.5), 0.03, M.alu);
      mk(new THREE.CylinderGeometry(0.06, 0.06, 0.05, 20), M.darkAlu, V3(x, y, -0.5), new THREE.Quaternion().setFromAxisAngle(V3(1, 0, 0), Math.PI / 2));   // azimut
      for (const s of [1, -1]) rod(V3(x, y + s * 0.14, -0.53), V3(x, y + s * 0.14, -0.66), 0.014, M.alu);
      rod(V3(x, y - 0.14, -0.53), V3(x, y + 0.14, -0.53), 0.014, M.alu);
      box(0.24, 0.24, 0.15, V3(x + 0.02, y, -0.66), M.darkAlu, 0.025);
      mk(new THREE.CylinderGeometry(0.015, 0.015, 0.3, 10), M.alu, V3(x, y, -0.66), ay);                           // eje de elevación
      mk(new THREE.CircleGeometry(0.075, 28), lensMat, V3(x + 0.142, y + 0.035, -0.66), new THREE.Quaternion().setFromAxisAngle(V3(0, 1, 0), Math.PI / 2));
      mk(new THREE.TorusGeometry(0.078, 0.01, 6, 28), M.alu, V3(x + 0.142, y + 0.035, -0.66), new THREE.Quaternion().setFromAxisAngle(V3(0, 1, 0), Math.PI / 2));
      cylX(0.022, 0.022, 0.13, 0.19, y - 0.085, -0.66, M.alu).position.x = x + 0.15;                               // emisor láser
      mk(new THREE.CircleGeometry(0.016, 16), lensMat, V3(x + 0.181, y - 0.085, -0.66), new THREE.Quaternion().setFromAxisAngle(V3(0, 1, 0), Math.PI / 2));
    }

    // cámaras de campo amplio en las esquinas delanteras del banco
    for (const s of [1, -1]) {
      box(0.06, 0.06, 0.05, V3(0.78, s * 0.5, -0.11), M.darkAlu, 0.008);
      cylX(0.03, 0.03, 0.8, 0.88, s * 0.5, -0.135, M.black);
      mk(new THREE.CircleGeometry(0.022, 16), lensMat, V3(0.881, s * 0.5, -0.135), new THREE.Quaternion().setFromAxisAngle(V3(0, 1, 0), Math.PI / 2));
    }

    // unidad electrónica: aletas, conectores, arneses y pasacables al casco
    { box(0.36, 0.86, 0.2, V3(-0.95, 0, -0.19), M.darkAlu, 0.02);
      for (let k = 0; k < 9; k++) box(0.34, 0.012, 0.06, V3(-0.95, -0.4 + k * 0.1, -0.32), M.alu, 0.003);
      const plugs: V[] = [];
      for (let k = 0; k < 6; k++) { const p = V3(-0.765, -0.3 + k * 0.12, -0.19); mk(new THREE.CylinderGeometry(0.018, 0.018, 0.03, 10), M.alu, p, ax); plugs.push(p.clone().add(V3(0.02, 0, 0))); }
      const dest = [V3(-0.72, 0.26, -0.24), V3(-0.72, 0.18, -0.36), V3(-0.65, -0.33, -0.2), V3(-0.65, -0.25, -0.26), V3(0.42, -0.06, -0.12), V3(0.4, -0.3, -0.16)];
      plugs.forEach((p, i) => { const d = dest[i], mid = p.clone().add(d).multiplyScalar(0.5).add(V3(0, 0, -0.05)); rod(p, mid, 0.009, M.black); rod(mid, d, 0.009, M.black); });
      rod(V3(-0.95, 0.1, -0.09), V3(-0.95, 0.1, hullZ(0.1) + 0.02), 0.035, M.black);                               // haz principal al casco
      mk(new THREE.CylinderGeometry(0.06, 0.07, 0.03, 16), M.darkAlu, V3(-0.95, 0.1, hullZ(0.1) - 0.01), new THREE.Quaternion().setFromAxisAngle(V3(1, 0, 0), Math.PI / 2));   // pasacables
    }
  }
  // rastreadores estelares (con parasol) sobre el módulo de tripulación
  for (const s of [1, -1]) { const st = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 0.35, 16), M.black); st.position.set(11.2, s * 0.9, 2.1); st.rotation.x = s * 0.5; add(st); }
  // mástil del magnetómetro (6 m) a estribor
  add(strut(V3(6.0, -2.2, 0.3), V3(6.0, -8.2, 0.9), 0.025, M.graphite));
  { const dir = V3(0, -6.0, 0.6).normalize(), q = new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), dir), c = V3(6.0, -8.32, 0.907);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.26, 24), M.mliGold); body.position.copy(c); body.quaternion.copy(q); add(body);
    for (const k of [-1, 1]) { const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.025, 24), M.darkAlu); cap.position.copy(c).addScaledVector(dir, k * 0.13); cap.quaternion.copy(q); add(cap); }
    const fit = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 0.08, 12), M.darkAlu); fit.position.copy(c).addScaledVector(dir, -0.17); fit.quaternion.copy(q); add(fit); }
  // detector de partículas
  {
    const ph = 1.18, nrm = V3(0, Math.cos(ph), Math.sin(ph));   // arriba a babor, entre los asideros y el mástil
    const det = new THREE.Mesh(roundedBoxGeometry(0.5, 0.4, 0.3, 2, 0.04), M.mliGold);
    det.position.set(8.25, 0, 0).addScaledVector(nrm, 2.24 + 0.05 + 0.15); det.rotation.x = ph - Math.PI / 2; add(det);
    const base = new THREE.Mesh(roundedBoxGeometry(0.56, 0.46, 0.1, 2, 0.03), M.darkAlu);
    base.position.set(8.25, 0, 0).addScaledVector(nrm, 2.24 + 0.02); base.rotation.x = ph - Math.PI / 2; add(base);
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.1, 20), M.darkAlu); col.position.set(8.32, 0, 0).addScaledVector(nrm, 2.24 + 0.05 + 0.3 + 0.05); col.quaternion.setFromUnitVectors(V3(0, 1, 0), nrm); add(col);
    const ap = new THREE.Mesh(new THREE.CircleGeometry(0.045, 20), M.black); ap.position.set(8.32, 0, 0).addScaledVector(nrm, 2.24 + 0.05 + 0.3 + 0.101); ap.quaternion.setFromUnitVectors(V3(0, 0, 1), nrm); add(ap);
  }
  // escotilla y asideros del módulo habitable
  // punto de agarre para el brazo robótico de la estación (disco con perno central y levas de guía), arriba a estribor
  {
    const ph = 1.25, nrm = V3(0, -Math.cos(ph), Math.sin(ph)), base = V3(5.25, 0, 0).addScaledVector(nrm, 2.25), q = new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), nrm);
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.34, 0.06, 32), M.alu); disc.position.copy(base); disc.quaternion.copy(q); add(disc);
    const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 0.3, 12), M.darkAlu); pin.position.copy(base).addScaledVector(nrm, 0.15); pin.quaternion.copy(q); add(pin);
    for (let k = 0; k < 3; k++) { const a = k / 3 * Math.PI * 2; const cam = new THREE.Mesh(roundedBoxGeometry(0.08, 0.12, 0.05, 2, 0.015), M.darkAlu); cam.position.copy(base).add(V3(Math.cos(a) * 0.24, 0, Math.sin(a) * 0.24).applyQuaternion(q)).addScaledVector(nrm, 0.06); cam.quaternion.copy(q); add(cam); }
    const tgt = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.02, 20), M.stripe); tgt.position.copy(base).addScaledVector(nrm, 0.31); tgt.quaternion.copy(q); add(tgt);
  }
  // ojos de buey del módulo habitable (camarotes), iluminados desde adentro
  {
    const winMat = new THREE.MeshStandardMaterial({ color: 0x0c1218, roughness: 0.1, metalness: 0.2, emissive: 0xffc890, emissiveIntensity: 0.5 });
    for (const sgn of [1, -1]) for (const x of [5.6, 6.6, 7.6, 8.4]) {
      const ph = sgn > 0 ? 0.05 : -0.1, nrm = V3(0, sgn * Math.cos(ph), Math.sin(ph));
      const q = new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), nrm);
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.05, 24), M.darkAlu); ring.position.set(x, 0, 0).addScaledVector(nrm, 2.25); ring.quaternion.copy(q); add(ring);
      const gl = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.115, 0.02, 24), winMat); gl.position.set(x, 0, 0).addScaledVector(nrm, 2.27); gl.quaternion.copy(q); add(gl);
    }
  }
  // cámara de acople junto al adaptador (mira hacia adelante, al blanco de la estación)
  // sobre el hombro de la proa, por fuera del casco (antes quedaba enterrada en él) y con la lente por encima del anillo de acople
  { const c = V3(15.45, 0.724 * 0.95, 0.614 * 0.95), qx = new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), V3(1, 0, 0));
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.065, 0.22, 20), M.hull); body.position.copy(c); body.quaternion.copy(qx); add(body);
    const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.065, 0.07, 20, 1, true), M.black); shade.position.copy(c).add(V3(0.14, 0, 0)); shade.quaternion.copy(qx); add(shade);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.045, 20), M.glass); lens.position.copy(c).add(V3(0.115, 0, 0)); lens.rotation.y = Math.PI / 2; add(lens);
    const out = V3(0, 0.724, 0.614);
    const brk = new THREE.Mesh(roundedBoxGeometry(0.14, 0.09, 0.06, 2, 0.015), M.darkAlu); brk.position.copy(c).addScaledVector(out, -0.08); brk.quaternion.setFromUnitVectors(V3(0, 1, 0), out); add(brk); }
  // escotilla de EVA (baja, en el flanco de babor) con marco y manija
  {
    const ph = -0.55, hp = V3(6.2, 2.26 * Math.cos(ph), 2.26 * Math.sin(ph));
    const hatch = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.06, 32), M.alu); hatch.position.copy(hp); hatch.rotation.x = ph; add(hatch);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.58, 0.04, 8, 40), M.darkAlu); rim.position.copy(hp); rim.rotation.set(ph + Math.PI / 2, 0, 0); add(rim);
    { const hg = mergeGeoms([
        new THREE.CylinderGeometry(0.02, 0.02, 0.36, 10).rotateZ(Math.PI / 2).translate(0, 0.08, 0),
        new THREE.CylinderGeometry(0.016, 0.016, 0.08, 8).translate(-0.16, 0.04, 0),
        new THREE.CylinderGeometry(0.016, 0.016, 0.08, 8).translate(0.16, 0.04, 0)].map(gg => gg.index ? gg.toNonIndexed() : gg));
      const hh = new THREE.Mesh(hg!, M.stripe); hh.position.copy(hp); hh.rotation.x = ph; add(hh); }
  }
  for (const sy of [1, -1]) for (const x of [5.0, 6.0, 7.0, 8.0]) {
    add(strut(V3(x, sy * 1.4, 1.85), V3(x + 0.6, sy * 1.4, 1.85), 0.025, M.mliGold));
    const nrm = V3(0, sy * 1.4, 1.85).normalize();
    for (const xx of [x + 0.04, x + 0.56]) {
      add(strut(V3(xx, sy * 1.4, 1.85), V3(xx, 0, 0).addScaledVector(nrm, 2.18), 0.018, M.mliGold));
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.03, 10), M.darkAlu); foot.position.set(xx, 0, 0).addScaledVector(nrm, 2.245); foot.quaternion.setFromUnitVectors(V3(0, 1, 0), nrm); add(foot);
    }
  }
  // pasamanos de EVA del módulo de tripulación (amarillos, como en la ISS) a los dos costados: uno alto junto al lomo y
  // otro bajo el ecuador, cada uno sobre tres patas con su pie abulonado (detalle a escala de decímetro en la proa)
  { const hm = new THREE.MeshStandardMaterial({ color: 0xc39a2c, roughness: 0.42, metalness: 0.35 });
    const at = (x: number, ph: number, s: number, r: number) => V3(x, s * r * Math.cos(ph), r * Math.sin(ph));
    for (const s of [1, -1]) for (const [x0, x1, ph] of [[9.2, 10.9, 1.0], [9.5, 11.2, -0.2]] as [number, number, number][]) {
      add(strut(at(x0, ph, s, 2.33), at(x1, ph, s, 2.33), 0.02, hm, 8));
      for (const x of [x0 + 0.04, (x0 + x1) / 2, x1 - 0.04]) {
        add(strut(at(x, ph, s, 2.19), at(x, ph, s, 2.33), 0.016, hm, 8));
        const ft = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.042, 0.02, 10), M.darkAlu); ft.position.copy(at(x, ph, s, 2.205));
        ft.quaternion.setFromUnitVectors(V3(0, 1, 0), V3(0, s * Math.cos(ph), Math.sin(ph))); add(ft);
      }
    } }
  // rótulos
  const name = decalTexture([{ text: 'ECV-7  GOLONDRINA', size: 120, color: '#20304a', weight: 800 }, { text: 'EXPEDICIÓN HR 7703 · GJ 784', size: 44, color: '#20304a', weight: 600 }], 2048, 320, true);
  const nameMat = new THREE.MeshStandardMaterial({ map: name, transparent: true, roughness: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  for (const s of [1, -1]) g.add(new THREE.Mesh(decalStrip(4.85, 8.75, s, 2.258, 0.62, 0.42), nameMat));
  // rótulos operativos: advertencias de chorro junto a cada RCS de proa, marco de la escotilla de EVA y flecha de
  // rescate, "no agarrar" en el mástil de la antena, punto de agarre del brazo, venteo, números de zona y bandera.
  // Todos salen de un único atlas (un material, una llamada de dibujo tras la fusión) y se proyectan sobre el casco.
  {
    const atlas = stencilAtlas();
    const stMat = new THREE.MeshStandardMaterial({ map: atlas.tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, roughness: 0.62, metalness: 0 });
    g.updateMatrixWorld(true);
    const stencil = (target: THREE.Mesh, name: string, p: V, n: V, up: V, height: number) => {
      const c = atlas.cells[name]; if (!c) return;
      const nn = n.clone().normalize(), xx = up.clone().cross(nn).normalize(), yy = nn.clone().cross(xx);
      const geo = new DecalGeometry(target, p, new THREE.Euler().setFromRotationMatrix(new THREE.Matrix4().makeBasis(xx, yy, nn)), V3(height * c.aspect, height, 0.4));
      const pa = geo.attributes.position as THREE.BufferAttribute; if (!pa || !pa.count) return;
      const na = geo.attributes.normal as THREE.BufferAttribute, ua = geo.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < pa.count; i++) {
        pa.setXYZ(i, pa.getX(i) + na.getX(i) * 0.006, pa.getY(i) + na.getY(i) * 0.006, pa.getZ(i) + na.getZ(i) * 0.006);   // 6 mm: búfer logarítmico
        ua.setXY(i, c.u0 + ua.getX(i) * (c.u1 - c.u0), c.v0 + ua.getY(i) * (c.v1 - c.v0));
      }
      g.add(new THREE.Mesh(geo, stMat));
    };
    const onCyl = (x: number, r: number, ph: number, side: number) => ({ p: V3(x, side * r * Math.cos(ph), r * Math.sin(ph)), n: V3(0, side * Math.cos(ph), Math.sin(ph)), up: V3(0, -side * Math.sin(ph), Math.cos(ph)) });
    for (const q of rcsQuads) {
      if (!q.flush || q.p.x < 12) continue;
      const along = V3(-1, 0, 0).addScaledVector(q.dir, q.dir.x).normalize();
      const up = Math.abs(q.dir.z) > 0.8 ? V3(1, 0, 0) : V3(0, 0, 1).addScaledVector(q.dir, -q.dir.z).normalize();
      stencil(crew, 'rcs', q.p.clone().addScaledVector(along, 0.5), q.dir, up, 0.13);
    }
    { const e = onCyl(6.2, 2.24, -0.55 + 0.42, 1); stencil(hab, 'eva', e.p, e.n, e.up, 0.22);
      const rs = onCyl(7.15, 2.24, -0.55, 1); stencil(hab, 'rescue', rs.p, rs.n, rs.up, 0.15); }
    stencil(hab, 'noTouch', V3(7.0, 0, 2.24), V3(0, 0, 1), V3(-1, 0, 0), 0.12);
    { const gp = onCyl(5.25 + 0.62, 2.24, 1.25, -1); stencil(hab, 'grapple', gp.p, gp.n, V3(1, 0, 0), 0.12); }
    stencil(tank, 'vent', V3(1.6, 0.45, 3.09), V3(0, 0.145, 0.99), V3(0, 1, 0), 0.1);
    for (const [id, x, ph, s] of [['Z1-03', 10.6, 0.8, 1], ['Z1-07', 11.5, -0.35, 1], ['Z2-11', 10.2, 0.6, -1], ['Z2-14', 11.3, -0.5, -1]] as [string, number, number, number][]) {
      const o = onCyl(x, 2.2, ph, s); stencil(crew, 'id_' + id, o.p, o.n, o.up, 0.07);
    }
    for (const s of [1, -1]) { const f = onCyl(10.0, 2.2, 0.5, s); stencil(crew, 'flag', f.p, f.n, f.up, 0.3); }
    // parche de Argentina, a popa de la bandera de la expedición, en los dos costados del módulo de tripulación
    for (const s of [1, -1]) { const f = onCyl(9.45, 2.2, 0.5, s); stencil(crew, 'pais_AR', f.p, f.n, f.up, 0.28); }
  }
  // luces de navegación: roja a babor, verde a estribor, estroboscópicas blancas, y de posición en las puntas de los
  // radiadores y en el anillo (marcan la envergadura: dan la escala de la nave de lejos).
  // cada luz: bombilla en su carcasa, destello con tamaño de pantalla casi constante (no se 'pega' al casco), con un
  // núcleo que satura (el posproceso le da resplandor) y una luz puntual débil que tiñe el casco cercano (rojo y verde
  // fijas, blancas al destellar)
  // Un conjunto de puntos por pieza que se mueve (raíz y cada ala): antes cada luz era un sprite + una esfera.
  const markerDefs = new Map<THREE.Object3D, Marker[]>();
  const markerSets: ReturnType<typeof markerLights>[] = [];
  // Las luces que tiñen el casco siguen siendo reales: se guardan aparte para manejarlas por intensidad.
  const tintLights: { kind: 'steady' | 'strobe'; phase: number; p: V; n: V; I: number; par: THREE.Object3D; pl: THREE.PointLight | null }[] = [];
  let strobeLight: THREE.PointLight | null = null;
  const lightHulls = [crew, hab, cone, ...canopySkin];
  const housingMat = M.darkAlu;
  const light = (p0: V, color: number, kind: 'steady' | 'strobe', size = 0.9, phase = 0, I = 0, at?: { n: V; parent: THREE.Object3D }) => {
    // dirección de montaje aproximada y, sobre el casco, el punto real de la superficie con su normal: la base se
    // apoya ahí y la bombilla queda encima (antes la base iba a una altura fija y podía quedar flotando)
    let n = at ? at.n.clone().normalize() : V3(p0.x > 15 ? 1 : 0, p0.x > 15 ? 0 : Math.sign(p0.y), p0.x > 15 || p0.y !== 0 ? 0 : Math.sign(p0.z)).normalize();
    let p = p0.clone(), seat = p0.clone().addScaledVector(n, -0.07);
    if (!at && p0.x > 0 && p0.x < 15) {
      g.updateMatrixWorld(true);
      const h = new THREE.Raycaster(p0.clone().addScaledVector(n, 1.5), n.clone().negate(), 0, 3).intersectObjects(lightHulls, false)[0];
      if (h?.face) { const guess = n.clone(); n = h.face.normal.clone().transformDirection(h.object.matrixWorld); if (n.dot(guess) < 0) n.negate();   // piel de doble cara: la normal hacia afuera
        seat = h.point.clone().addScaledVector(n, 0.03); p = h.point.clone().addScaledVector(n, 0.13); }
    }
    const par = at?.parent ?? g;
    // núcleo y halo: un punto del conjunto de esta pieza (el shader de puntos ya satura el centro y da el halo)
    const list = markerDefs.get(par) ?? markerDefs.set(par, []).get(par)!;
    list.push({ p: p.clone(), color, size, kind: kind === 'strobe' ? 1 : 0, phase, n: n.clone() });
    // carcasa: base corta (la luz no flota sobre el casco)
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.08, 12), housingMat); base.position.copy(seat);
    base.quaternion.setFromUnitVectors(V3(0, 1, 0), n); par.add(base);
    // las fijas tienen su luz; las dos estroboscópicas (nunca destellan juntas) comparten una que salta a la que destella
    let pl: THREE.PointLight | null = null;
    if (I > 0 && kind === 'steady') { pl = pointLamp(color === 0xfff2d0 ? LAMP_K.runway : null, color, I, 4.5); pl.position.copy(p); par.add(pl); }
    if (I > 0 && kind === 'strobe') { strobeLight ??= (() => { const s = pointLamp(LAMP_K.runway, null, 0, 4.5); g.add(s); return s; })(); pl = strobeLight; }
    if (I > 0) tintLights.push({ kind, phase, p: p.clone(), n: n.clone(), I, par, pl });
  };
  light(V3(11.0, 2.33, 0.2), 0xff2a1a, 'steady', 0.9, 0, 1.2); light(V3(11.0, -2.33, 0.2), 0x2aff5a, 'steady', 0.9, 0, 1.2);
  light(V3(12.35, 0, 2.3), 0xffffff, 'strobe', 1.4, 0, 6);   // entre la unión del casco y el RCS de arriba
  light(V3(-13.55, 0, -1.0), 0xffffff, 'strobe', 1.4, 0.6, 6);  // anticolisión de popa, bajo la celosía (destella desfasada)
  light(V3(16.05, 0.55, 0.55), 0xfff2d0, 'steady', 0.7); light(V3(16.05, -0.55, 0.55), 0xfff2d0, 'steady', 0.7);
  // puntas de los radiadores: roja a babor, verde a estribor, y un destello blanco en el borde de fuga (van con el ala)
  for (const w of wings) {
    const tip = V3(0.35, w.s * (panelW - 0.16), 0.11);
    light(tip, w.s > 0 ? 0xff2a1a : 0x2aff5a, 'steady', 0.8, 0, 0, { n: V3(0, 0, 1), parent: w.seg2 });
    light(V3(-panelL / 2 + 0.2, w.s * (panelW - 0.16), 0.11), 0xffffff, 'strobe', 1.1, w.s > 0 ? 0.3 : 0.9, 0, { n: V3(0, 0, 1), parent: w.seg2 });
  }
  // luces de posición ámbar en el anillo (arriba, abajo y a los costados, por fuera del toroide)
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2 + Math.PI / 4, d = V3(0, Math.cos(a), Math.sin(a));
    light(V3(3.6, 0, 0).addScaledVector(d, 6.08), 0xffa630, 'steady', 0.75, 0, 0, { n: d, parent: g });
  }

  for (const [par, list] of markerDefs) { const set = markerLights(list, { minPx: 6, gain: 0.4 }); par.add(set.points); markerSets.push(set); }

  // ── anclaje al casco: cada pieza montada busca con un rayo el punto real de la superficie, entra un poco en ella y
  // lleva placa de apoyo (nada queda flotando ni apoyado de canto sobre una superficie curva) ──
  {
    g.updateMatrixWorld(true);
    const hulls = [crew, hab, cone, tank, ...canopySkin];
    const ray = new THREE.Raycaster();
    const hitHull = (from: V, dir: V, far: number, targets: THREE.Object3D[] = hulls) => {
      ray.set(from, dir); ray.far = far;
      const h = ray.intersectObjects(targets, false)[0];
      if (!h || !h.face) return null;
      const n = h.face.normal.clone().transformDirection(h.object.matrixWorld);
      if (n.dot(dir) > 0) n.negate();
      return { p: h.point.clone(), n };
    };
    const pad = (pt: V, n: V, r: number, h = 0.05, mat: THREE.Material = M.darkAlu) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.15, h, 16), mat);
      m.position.copy(pt).addScaledVector(n, h * 0.3); m.quaternion.setFromUnitVectors(V3(0, 1, 0), n); add(m);
    };
    /** Puntal de a (afuera) hacia b: termina dentro del casco, con placa y collar en el punto de entrada. */
    const anchorStrut = (a: V, b: V, r: number, mat: THREE.Material) => {
      const dir = b.clone().sub(a).normalize();
      const h = hitHull(a, dir, a.distanceTo(b) + 1.5);
      if (!h) { add(strut(a, b, r, mat)); return; }
      add(strut(a, h.p.clone().addScaledVector(dir, 0.25), r, mat));
      pad(h.p, h.n, r * 2.6, 0.06);
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.45, r * 1.6, 0.22, 12), M.darkAlu);
      collar.position.copy(h.p).addScaledVector(dir, -0.09); collar.quaternion.setFromUnitVectors(V3(0, 1, 0), dir.clone().negate()); add(collar);
    };
    const bandMat = M.darkAlu.clone(); bandMat.side = THREE.DoubleSide;   // abrazadera abierta: se ve por dentro y por fuera
    // brazos del anillo de pliegue: del toroide (entran 15 cm en él) al cono de unión y al tanque
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + Math.PI / 6, cy = Math.cos(a), sz = Math.sin(a);
      const ring = (rr: number) => V3(3.6, cy * rr, sz * rr);
      anchorStrut(ring(5.35), V3(4.2, cy * 1.8, sz * 1.8), 0.11, M.alu);   // brazo delantero → cono
      anchorStrut(ring(5.35), V3(2.9, cy * 2.2, sz * 2.2), 0.09, M.alu);   // brazo trasero → tanque
      // horquilla en el toroide
      {
        const rH = V3(0, cy, sz), tH = V3(0, -sz, cy), q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(V3(1, 0, 0), tH, rH.clone().negate()));
        const cT = ring(5.6);   // centro del tubo del toroide
        const band = new THREE.Mesh(new THREE.CylinderGeometry(0.455, 0.455, 0.32, 24, 1, true, -Math.PI / 2, Math.PI), bandMat);
        band.position.copy(cT); band.quaternion.copy(q); add(band);
        const lug = new THREE.Mesh(roundedBoxGeometry(0.5, 0.26, 0.16, 2, 0.04), M.darkAlu); lug.position.copy(cT).addScaledVector(rH, -0.53); lug.quaternion.copy(q); add(lug);
        const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.34, 14), M.alu); pin.position.copy(cT).addScaledVector(rH, -0.53); pin.quaternion.setFromUnitVectors(V3(0, 1, 0), tH); add(pin);
      }
    }
    // cuádruples del RCS: pedestal hasta el casco o hasta el larguero de la celosía
    const trussMeshes: THREE.Object3D[] = []; trussG.traverse(o => { if ((o as THREE.Mesh).isMesh) trussMeshes.push(o); });
    for (const q of rcsQuads) {
      if (q.flush) continue;                                   // apoyado al ras sobre su placa base
      const back = q.dir.clone().negate();
      const h = hitHull(q.p, back, 1.2, q.p.x < 0 ? trussMeshes : hulls);
      if (!h) continue;
      const d = h.p.distanceTo(q.p);
      if (d < 0.13) continue;                                  // ya apoyado
      const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.1, d + 0.06, 12), M.darkAlu);
      ped.position.copy(q.p).addScaledVector(back, (d + 0.06) / 2); ped.quaternion.setFromUnitVectors(V3(0, 1, 0), q.dir); add(ped);
      if (q.p.x > 0) pad(h.p, h.n, 0.16, 0.04);
    }
    // bases de mástiles y antenas que nacen del casco
    for (const [x, y, z] of [[7.6, 0, 2.24], [10.0, -0.9, 2.0], [6.0, -2.2, 0.3], [11.2, 0.9, 2.1], [11.2, -0.9, 2.1]] as [number, number, number][]) {
      const nrm = V3(0, y, z).normalize();
      const h = hitHull(V3(x, 0, 0).addScaledVector(nrm, 3), nrm.clone().negate(), 2);
      if (h) pad(h.p, h.n, x === 7.6 ? 0.22 : 0.09, 0.05);
    }
  }
  for (const m of all) { m.castShadow = true; m.receiveShadow = true; }
  // la piel de la cabina sólo recibe sombra (doble cara + proyectar sombra = acné de sombra moteado)
  for (const m of canopySkin) m.castShadow = false;
  // el reflector es una lámina fina de doble cara: recibir sombra le daba acné moteado (franjas finas)
  dish.receiveShadow = false; radarDish.receiveShadow = false;
  // rendimiento: todo lo que no se mueve se fusiona por material (radiadores, antena, pluma y luces quedan aparte)
  mergeStatic(g, new Set<THREE.Object3D>([hga, ...plumeLayers.map(p => p.m), ...wings.map(w => w.root), ...markerSets.map(s => s.points), ...(haloMesh ? [haloMesh] : [])]));
  for (const p of plumeLayers) p.m.castShadow = p.m.receiveShadow = false;

  // estado de la tobera (calor residual tras un encendido)
  let nozzleHeat = 0;

  // reflejo del entorno por material: los metales pulidos y el vidrio reflejan mucho; la pintura y la tela, poco
  const ENV_K = new Map<THREE.Material, number>([
    [M.alu, 1.0], [M.darkAlu, 0.9], [reactorMat, 0.9], [M.shield, 1.0], [M.mliTank, 1.15], [coneMat, 1.15], [M.radOSR, 1.0], [radFrameMat, 0.9], [M.mliGold, 1.1], [M.nozzle, 0.6], [M.nozzleIn, 0.7], [M.throatCu, 1.0], [M.coreFace, 0.15], [rcsBellMat, 1.0], [rcsTileMat, 0.3], [M.glass, 1.6], [canopyMat, 1.3],
    [M.hull, 0.35], [M.beta, 0.12], [M.rad, 0.45], [M.graphite, 0.35], [M.black, 0.25], [M.stripe, 0.3],
  ]);
  // relleno difuso y contraluz de Fresnel en todos los materiales de la nave; variación a gran escala (en espacio del
  // objeto) en la pintura, la lámina del tanque y los espejos de los radiadores, que rompe la repetición de las teselas
  const lookU = shipLookUniforms(), starCol = new THREE.Color();
  const WEATHER = new Map<THREE.Material, number>([[M.hull, 1.5], [M.beta, 0.9], [ringMat, 0.8], [M.radOSR, 0.5]]);
  const AO = new Set<THREE.Material>([M.hull, M.beta, M.mliTank, coneMat, skinMat]);
  const HEAT = new Map<THREE.Material, number>([[M.alu, 1], [M.darkAlu, 1], [M.graphite, 0.8], [M.shield, 0.6]]);
  { const MACRO = new Map<THREE.Material, [number, number]>([[M.hull, [1.0, 0.45]], [M.beta, [0.6, 0.5]], [M.mliTank, [1, 0.42]], [coneMat, [1, 0.42]], [M.radOSR, [0.5, 0.6]], [M.rad, [0.6, 0.5]]]);
    const seen = new Set<THREE.Material>();
    g.traverse(o => {
      const mm = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (!mm || !(o as THREE.Mesh).isMesh) return;
      for (const m of Array.isArray(mm) ? mm : [mm]) {
        if (seen.has(m) || !(m as THREE.MeshStandardMaterial).isMeshStandardMaterial) continue;
        seen.add(m); const mc = MACRO.get(m); shipLook(m as THREE.MeshStandardMaterial, lookU, mc?.[0] ?? 0, mc?.[1] ?? 0.35, WEATHER.get(m) ?? 0, HEAT.get(m) ?? 0, AO.has(m), m === M.radOSR);
      }
    });
    // hollín: los cuádruples apoyados en el casco (los de la celosía no tienen pintura debajo)
    let n = 0;
    for (const q of rcsQuads) {
      if (!q.flush || n >= SOOT_N) continue;
      const ax = V3(1, 0, 0).addScaledVector(q.dir, -q.dir.x).normalize();
      lookU.sootP.value[n].set(q.p.x, q.p.y, q.p.z, 1.4); lookU.sootN.value[n].copy(q.dir); lookU.sootA.value[n].copy(ax); n++;
    } }
  const camWorld = new THREE.Vector3(), tmpP = new THREE.Vector3();
  let camPos = new THREE.Vector3();
  return {
    group: g,
    jets,
    eventLights: [jetLight, plumeLight],
    setEnv(env: THREE.Texture, k: number) {
      g.traverse(o => {
        const mm = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        if (!mm) return;
        for (const m of Array.isArray(mm) ? mm : [mm]) {
          const st = m as THREE.MeshStandardMaterial;
          if (!st.isMeshStandardMaterial) continue;
          const first = !st.envMap;
          st.envMap = env; st.envMapIntensity = (ENV_K.get(m) ?? 0.4) * k;
          if (first) st.needsUpdate = true;
        }
      });
    },
    updateJets(sim: Simulation, dt: number, now: number, cam: THREE.Vector3) { updateRcsJets(jets, jetList, sim, dt, now, cam); },
    setCamera(p: THREE.Vector3) { camPos = p; },
    update(sim: Simulation, dt: number, now: number) {
      const s = sim.ship, act = sim.lastAct;
      // luz de relleno (estrellas, Vía Láctea y rebote) y contraluz: en el túnel de pliegue los pone el túnel
      // en el vacío el lado en sombra queda hondo: el relleno genérico de cielo baja a la mitad y la luz devuelta por el
      // planeta sube un poco (la sombra se tiñe con su color); acoplada (sala, pasarela) la nave queda con la luz del lugar
      { const transit = sim.warp.phase === 'transit', open = !s.docked && !transit;
        const k = transit ? 0.4 : 1, illum = transit ? 0.4 : THREE.MathUtils.clamp(sim.illumination, 0, 1);
        const sys = sim.u.systems.get(s.systemId), rgb = blackbodyRGB(sys?.star.teff ?? 5778);
        starCol.setRGB(rgb[0], rgb[1], rgb[2], THREE.SRGBColorSpace);
        // el mismo colour de estrella que ilumina la escena tiñe el relleno; en eclipse el lado en sombra se apaga
        lookU.fill.value.copy(starCol).multiplyScalar(0.008 * k * (0.3 + 0.7 * illum));
        lookU.rim.value.copy(starCol).multiplyScalar(0.5 * k * (0.25 + 0.75 * illum));
        lookU.sky.value = open ? 0.22 * (0.35 + 0.65 * illum) : 1; lookU.planet.value = open ? 1.6 : 1; }
      // Daño real de los radiadores: un lazo perforado o aislado pierde blancura y se mancha con el refrigerante
      // que queda; la simulación ya guarda qué segmento falló y cuánto refrigerante hay en cada ala.
      { const dmg = (ids: string[], coolant: number) => {
          let d = 0;
          for (const id of ids) { const c = s.components[id]; if (!c) continue; d = Math.max(d, 1 - c.health); if (c.status !== 'ok') d = Math.max(d, 0.3); if (c.leak) d = Math.max(d, 0.45); }
          return THREE.MathUtils.clamp(d + (1 - coolant) * 0.25, 0, 1);
        };
        lookU.radDmg.value.set(dmg(['rad_p1', 'rad_p2'], s.coolant.port), dmg(['rad_s1', 'rad_s2'], s.coolant.stbd));
        // el circuito primario está en ≈ 640 K: el brillo es tenue y crece con la temperatura y el refrigerante que
        // llega a cada ala; un lazo vacío se ve frío aunque el reactor esté caliente
        const th = THREE.MathUtils.clamp((s.tPrimary - 560) / 200, 0, 1) * THREE.MathUtils.clamp(s.tel.heatPrimaryOut / 1.5e6, 0.25, 1);
        lookU.radHeat.value.set(th * (0.35 + 0.65 * s.coolant.port), th * (0.35 + 0.65 * s.coolant.stbd)); }
      // venteo: la ebullición real del LH₂ (crio apagado o averiado, o mucho sol) sale por la boca del domo
      { const cryoOk = s.cryo && s.components.cryo.status === 'ok';
        const rate = tankBoilRate(s, s.tel.irradiance, s.tel.illuminated, cryoOk, s.tel.tankExposure);
        const k = THREE.MathUtils.clamp(rate / 0.02, 0, 1);
        vent.visible = k > 0.01;
        ventMat.opacity = k * (0.10 + 0.05 * lampFlicker(sim.t, 'vent:golondrina', 3, 0.4));
        // la escarcha se deposita en el pasamuros frío mientras el criocooler enfría y se aviva al ventear
        frostMat.opacity = (s.cryo && cryoOk ? 0.5 : 0.16) * (0.75 + 0.25 * k); }
      // alquitrán/PSC del RCS: crece con la hidracina consumida (fracción determinista y monotónica del estado)
      lookU.rcsGrime.value = 1 + 0.8 * THREE.MathUtils.clamp(1 - s.n2h4 / SHIP.hydrazineMax, 0, 1);
      // radiadores: despliegue en ~10 s siguiendo el estado real (acordeón: el segundo segmento se abre sobre el primero)
      // (la primera vez que se dibuja el exterior toma el estado tal cual: no se ve un despliegue que ya ocurrió)
      if (firstUpdate) { radDeploy = s.radDeployed ? 1 : 0; firstUpdate = false; }
      radDeploy += ((s.radDeployed ? 1 : 0) - radDeploy) * Math.min(1, dt * 0.45);
      const d1 = THREE.MathUtils.smoothstep(radDeploy, 0, 0.6), d2 = THREE.MathUtils.smoothstep(radDeploy, 0.4, 1);
      for (const w of wings) {
        w.seg1.rotation.x = w.s * (1 - d1) * Math.PI / 2;     // plegado: de pie junto a la celosía
        w.seg2.rotation.x = -w.s * (1 - d2) * Math.PI;        // plegado sobre el primero
      }
      // anillo: resplandor durante la formación y el tránsito
      const ph = sim.warp.phase;
      const form = ph === 'forming' ? Math.min(1, sim.warp.formEnergyPaid / 4e9) : 0;
      const k = ph === 'transit' ? 0.85 + 0.15 * Math.sin(now * 2.1) : form * (0.75 + 0.25 * Math.sin(now * 9 * (0.4 + form)));
      seamMat.opacity += (k - seamMat.opacity) * Math.min(1, dt * 4);
      haloMat.uniforms.uK.value = seamMat.opacity; haloMat.uniforms.uTime.value = now;
      ringMat.emissive.setRGB(0.012 * seamMat.opacity, 0.008 * seamMat.opacity, 0.03 * seamMat.opacity);   // el cuerpo apenas se tiñe: la luz es de las partículas
      // tobera y pluma
      const thr = act ? act.thrustMain / SHIP.main.thrust : 0;
      nozzleHeat += ((thr > 0.001 ? 0.66 + 0.34 * thr : 0) - nozzleHeat) * Math.min(1, dt * (thr > 0.001 ? 0.6 : 0.02));   // la extensión de niobio llega al rojo en pocos segundos
      // rojo opaco → naranja con la temperatura (radiación de cuerpo negro de la extensión enfriada por radiación)
      // cada punto de la tobera brilla según su temperatura (perfil × calor): la extensión enfriada por radiación pasa
      // del blanco amarillento junto a la junta al rojo opaco en la salida, y al apagar se enfría hacia el rojo
      nozzleHeatU.value = nozzleHeat; nozzleInHeatU.value = nozzleHeat;
      M.throatCu.emissive.setRGB(0.85 * Math.pow(nozzleHeat, 2.2) + 0.014, 0.28 * Math.pow(nozzleHeat, 2.8) + 0.002, 0.07 * Math.pow(nozzleHeat, 3.5));   // (+ el resplandor del núcleo en reposo)
      { const on = thr > 0.001 ? 0.4 + 0.6 * thr : 0, cool = Math.max(0, nozzleHeat - on);
        // calor de decaimiento: un NTR apagado sigue generando calor (productos de fisión) y el núcleo queda en rojo
        // opaco al fondo de la garganta mientras circula el hidrógeno de enfriamiento posterior
        const decay = 0.05;
        M.coreFace.emissive.setRGB(3.2 * on + 0.9 * cool + decay, 2.6 * on + 0.18 * cool * cool + decay * 0.16, 1.8 * on + 0.02 * cool + decay * 0.02); }
      const tv = thr > 0.001 ? 0.55 + 0.45 * thr : 0;          // a empuje mínimo la pluma igual se ve (el caudal mínimo del NTR es alto)
      // la pluma se alarga con el caudal; el brillo de cada capa sigue al empuje (el hilo caliente, más que lineal)
      const stretch = 0.7 + 0.5 * thr;
      plume.visible = tv > 0;
      if (plume.visible) {
        plumeMat.uniforms.uT.value = tv * (0.96 + 0.04 * Math.sin(now * 37));
        plumeMat.uniforms.uTime.value = now; plumeMat.uniforms.uLen.value = stretch;
        g.updateMatrixWorld(); plume.updateMatrixWorld();
        plumeMat.uniforms.uCam.value.copy(camPos); plume.worldToLocal(plumeMat.uniforms.uCam.value);
      }
      // mirando por el eje desde atrás, el resplandor de la boca no tapa el interior (el hidrógeno es casi transparente)
      // sólo hace falta la matriz del raíz: ningún hijo cambió desde la actualización de la pluma
      g.updateWorldMatrix(true, false); const cL = g.worldToLocal(camWorld.copy(camPos));
      const offAxis = Math.hypot(cL.y, cL.z) / Math.max(0.1, Math.hypot(cL.x + 18.6, cL.y, cL.z));
      const axialK = cL.x < -18.6 ? 0.15 + 0.85 * Math.min(1, offAxis / 0.6) : 1;
      (exitGlow.material as THREE.SpriteMaterial).opacity = tv * 0.28 * axialK * lampFlicker(sim.t, 'exitGlow', 13, 0.08);
      // luz de la campana incandescente (sigue al calor, también al enfriarse) y del chorro (sólo con empuje)
      plumeLight.intensity = 45 * nozzleHeat * nozzleHeat; plumeLight.visible = nozzleHeat > 0.05;   // apagada no cuesta
      jetLight.intensity = 6 * tv * (0.95 + 0.05 * Math.sin(now * 41)); jetLight.visible = tv > 0;
      // antena de alta ganancia: apunta a casa (la estación de partida en su sistema; si no, hacia su estrella)
      let homeW: THREE.Vector3 | null = null;
      const hm = sim.home;
      if (s.systemId === hm.systemId) {
        const u = sim.u.sys(hm.systemId).stateOf(hm.id, sim.t).r;
        homeW = V3(u.x - s.r.x, u.y - s.r.y, u.z - s.r.z);
      } else if (s.systemId !== 'transito') {
        const a = sim.u.galacticMeters(s.systemId, s.r), b = sim.u.galacticMeters(hm.systemId, { x: 0, y: 0, z: 0 });
        homeW = V3(b.x - a.x, b.y - a.y, b.z - a.z);
      }
      if (homeW && homeW.lengthSq() > 1) {
        const qInv = new THREE.Quaternion(s.q.x, s.q.y, s.q.z, s.q.w).invert();
        const dl = homeW.normalize().applyQuaternion(qInv);
        if (dl.z < -0.2) dl.z = -0.2;                         // el cardán no apunta a través del casco
        hga.quaternion.slerp(new THREE.Quaternion().setFromUnitVectors(V3(0, 0, 1), dl.normalize()), Math.min(1, dt * 0.8));
      }
      // El aspecto (núcleo, halo, estrobos) lo dibuja el shader de puntos con el reloj de misión. Las luces reales
      // que tiñen el casco siguen aquí; la estroboscópica es una sola para toda la nave y salta a la que destella.
      g.updateMatrixWorld();
      if (strobeLight) strobeLight.intensity = 0;
      let strobePlaced = false;
      for (const l of tintLights) {
        if (l.kind === 'steady') continue;
        const ts = (sim.t + l.phase) % 1.5;
        if (!(ts < 0.05 || (ts > 0.16 && ts < 0.21)) || strobePlaced || !strobeLight) continue;
        strobeLight.intensity = l.I; strobeLight.position.copy(l.par === g ? l.p : l.par.localToWorld(tmpP.copy(l.p)));
        strobePlaced = true;
      }
      for (const set of markerSets) set.setTime(sim.t);
      // ventanas: resplandor interior según la iluminación de cabina
      canopyMat.emissive.setHex(sim.ship.docked ? 0x0b1824 : 0x081420);
    },
  };
}

// Materiales de la cabina: pintura satinada de los marcos, aluminio anodizado y cepillado, compuesto con pintura
// antideslizante, tapizado del asiento, caucho y cristal. Todo procedural (canvas): color, rugosidad y mapas de normales
// derivados de campos de altura (piel de naranja de la pintura, cepillado, granulado antideslizante, trama de tela).
// Los metales reflejan un entorno propio de la cabina (luminarias, pantallas, paredes) que gira con la nave.
import * as THREE from 'three';
import { Rng, hashSeed } from '../../core/rng.ts';
import { staticTextures } from '../staticAssets.ts';

/** Resolución de las texturas: los lienzos se dibujan en coordenadas lógicas (512 = un mosaico) y se rasterizan a S×.
 *  Los campos de altura se evalúan a S× (detalle real: vetas del cepillado, granulado, rayas más finas) y la pendiente
 *  de los mapas de normales se corrige por S para que el relieve no cambie. Se hornean a disco (staticTextures). */
const S = 2;

function canvasTex(w: number, h: number, draw: (x: CanvasRenderingContext2D, rng: Rng) => void, seed: string, repeat = 1): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = w * S; c.height = h * S;
  const x = c.getContext('2d')!;
  x.scale(S, S);
  draw(x, new Rng(hashSeed(seed)));
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 8;
  return t;
}

// ═══════════════════════════ RUIDO Y RELIEVE ═══════════════════════════

/** Ruido de valor periódico (se repite sin costura cada `per` celdas), en [0, 1]. */
function valueNoise(seed: number) {
  const hash = (i: number, j: number, per: number) => {
    i = ((i % per) + per) % per; j = ((j % per) + per) % per;
    const s = Math.sin(i * 127.1 + j * 311.7 + seed * 74.7) * 43758.5453;
    return s - Math.floor(s);
  };
  return (x: number, y: number, per: number) => {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const a = hash(xi, yi, per), b = hash(xi + 1, yi, per), c = hash(xi, yi + 1, per), d = hash(xi + 1, yi + 1, per);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };
}

/** Campo de altura W×H (periódico) a partir de una función de (u, v) ∈ [0,1)². */
function heightField(W: number, H: number, f: (u: number, v: number) => number): Float32Array {
  const h = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) h[y * W + x] = f(x / W, y / H);
  return h;
}

/** Mapa de normales (espacio tangente) desde un campo de altura periódico W×H (píxeles físicos); `k` = pendiente por
 *  unidad de altura y píxel lógico (se multiplica por S: el mismo relieve con más muestras). */
function normalMap(W: number, H: number, h: Float32Array, k: number, repeat = 1): THREE.CanvasTexture {
  k *= S;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d')!;
  const img = x.createImageData(W, H), d = img.data;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const l = h[j * W + (i + W - 1) % W], r = h[j * W + (i + 1) % W];
    const up = h[((j + H - 1) % H) * W + i], dn = h[((j + 1) % H) * W + i];
    // el lienzo crece hacia abajo y la textura (flipY) hacia arriba: la pendiente en v cambia de signo
    let nx = -(r - l) * 0.5 * k, ny = (dn - up) * 0.5 * k, nz = 1;
    const L = Math.hypot(nx, ny, nz); nx /= L; ny /= L; nz /= L;
    const o = (j * W + i) * 4;
    d[o] = (nx * 0.5 + 0.5) * 255; d[o + 1] = (ny * 0.5 + 0.5) * 255; d[o + 2] = (nz * 0.5 + 0.5) * 255; d[o + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat); t.anisotropy = 8;
  return t;
}

/** Piel de naranja de la pintura (ondulación fina) con rayas y pequeños golpes. */
function paintHeight(seed: number, W = 512 * S) {
  const n = valueNoise(seed), n2 = valueNoise(seed + 9), sc = W / 512;
  const h = heightField(W, W, (u, v) => 0.6 * n(u * 48, v * 48, 48) + 0.4 * n2(u * 96, v * 96, 96));
  const rng = new Rng(seed * 7 + 3);
  // rayas: surcos finos y rectos (herramientas, cierres del traje)
  for (let s = 0; s < 70; s++) {
    // (a S× el surco ocupa la mitad del ancho con el doble de pendiente: de lejos se ve igual, de cerca más nítido)
    let px = rng.next() * W, py = rng.next() * W; const a = rng.next() * Math.PI, L = (10 + rng.next() * 70) * sc, dx = Math.cos(a), dy = Math.sin(a);
    for (let t = 0; t < L; t++) { const ix = Math.floor(px + W) % W, iy = Math.floor(py + W) % W; h[iy * W + ix] -= 1.6; px += dx; py += dy; }
  }
  // golpes: hoyuelos suaves
  for (let s = 0; s < 6; s++) {
    const cx = rng.next() * W, cy = rng.next() * W, r = (2 + rng.next() * 4) * sc, e = Math.ceil(6 * sc);
    for (let y = -e; y <= e; y++) for (let x = -e; x <= e; x++) { const q = Math.hypot(x, y) / r; if (q < 1) { const ix = (Math.floor(cx + x) + W) % W, iy = (Math.floor(cy + y) + W) % W; h[iy * W + ix] -= 0.4 * (1 - q * q); } }
  }
  return h;
}
/** Cepillado: vetas largas a lo largo de u (aluminio y anodizado). */
function brushedHeight(seed: number, W = 512 * S) {
  const n = valueNoise(seed), n2 = valueNoise(seed + 5);
  return heightField(W, W, (u, v) => 0.7 * n(u * 3, v * 420, 420) + 0.3 * n2(u * 8, v * 160, 160));
}
/** Granulado de la pintura antideslizante (texturada): gránulos redondeados irregulares. */
function grainHeight(seed: number, W = 512 * S) {
  const n = valueNoise(seed), n2 = valueNoise(seed + 3), n3 = valueNoise(seed + 17);
  return heightField(W, W, (u, v) => {
    const a = n(u * 90, v * 90, 90), b = n2(u * 170, v * 170, 170);
    return Math.pow(a, 3) * 1.4 + 0.35 * b + 0.25 * n3(u * 24, v * 24, 24);
  });
}
/** Tela del asiento: trama de cesta (2×2) con hilos irregulares y costuras del acolchado. */
function fabricHeight(seed: number, W = 512 * S) {
  const n = valueNoise(seed);
  const cells = 64;
  return heightField(W, W, (u, v) => {
    const cu = u * cells, cv = v * cells, iu = Math.floor(cu), iv = Math.floor(cv), fu = cu - iu, fv = cv - iv;
    const over = ((iu >> 1) + (iv >> 1)) % 2 === 0;
    const thread = over ? Math.sin(fv * Math.PI) * (0.6 + 0.4 * Math.sin(fu * Math.PI)) : Math.sin(fu * Math.PI) * (0.6 + 0.4 * Math.sin(fv * Math.PI));
    // acolchado: costura cada 1/4 de la textura (canal hundido)
    const qu = (u * 4) % 1, qv = (v * 4) % 1;
    const seam = Math.min(1, Math.min(qu, 1 - qu) * 14) * Math.min(1, Math.min(qv, 1 - qv) * 14);
    return thread * 0.5 + 0.15 * n(u * 200, v * 200, 200) + 2.2 * Math.sqrt(seam);
  });
}
/** Cuero granulado (apoyabrazos, puños): celdas irregulares de poros. */
function leatherHeight(seed: number, W = 512 * S) {
  const n = valueNoise(seed), n2 = valueNoise(seed + 11);
  return heightField(W, W, (u, v) => {
    const a = n(u * 60, v * 60, 60), b = n2(u * 140, v * 140, 140);
    return 1 - Math.abs(a - 0.5) * 2 * 0.7 - 0.3 * Math.abs(b - 0.5) * 2;
  });
}

// ═══════════════════════════ COLOR Y RUGOSIDAD ═══════════════════════════

/** Rugosidad: base con manchas de uso (más lisas), rayas y grasa. Canal verde = rugosidad en three.js. */
function wearRoughness(seed: string, base = 0.62, spread = 40) {
  return canvasTex(512, 512, (x, rng) => {
    const g = Math.round(base * 255);
    x.fillStyle = `rgb(${g},${g},${g})`; x.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 5000 * S * S; i++) {
      const v = g + (rng.next() - 0.5) * spread;
      x.fillStyle = `rgba(${v},${v},${v},0.5)`;
      x.fillRect(rng.next() * 512, rng.next() * 512, (1 + rng.next() * 3) / S, (1 + rng.next() * 3) / S);
    }
    // pulido por contacto (zonas más lisas)
    for (let i = 0; i < 10; i++) {
      const cx = rng.next() * 512, cy = rng.next() * 512, r = 40 + rng.next() * 90;
      const gr = x.createRadialGradient(cx, cy, 0, cx, cy, r);
      gr.addColorStop(0, `rgba(${g - 70},${g - 70},${g - 70},0.4)`); gr.addColorStop(1, `rgba(${g - 70},${g - 70},${g - 70},0)`);
      x.fillStyle = gr; x.fillRect(cx - r, cy - r, 2 * r, 2 * r);
    }
    x.lineWidth = 0.8;
    for (let i = 0; i < 160; i++) { const a = rng.next() * 512, b = rng.next() * 512, l = 8 + rng.next() * 70, ang = rng.next() * Math.PI; x.strokeStyle = `rgba(${g - 60},${g - 60},${g - 60},0.4)`; x.beginPath(); x.moveTo(a, b); x.lineTo(a + Math.cos(ang) * l, b + Math.sin(ang) * l); x.stroke(); }
  }, seed, 2);
}

/** Pintura de los marcos: tono base con variación de lotes, mugre en manchas, desconchados (metal claro) y rayas. */
function paintColor(seed: string, rgb: [number, number, number]) {
  return canvasTex(512, 512, (x, rng) => {
    x.fillStyle = `rgb(${rgb.join(',')})`; x.fillRect(0, 0, 512, 512);
    // variación suave (lotes de pintura, sol)
    for (let i = 0; i < 60; i++) {
      const cx = rng.next() * 512, cy = rng.next() * 512, r = 40 + rng.next() * 120, k = (rng.next() - 0.5) * 12;
      const gr = x.createRadialGradient(cx, cy, 0, cx, cy, r);
      gr.addColorStop(0, `rgba(${rgb[0] + k},${rgb[1] + k},${rgb[2] + k},0.35)`); gr.addColorStop(1, `rgba(${rgb[0] + k},${rgb[1] + k},${rgb[2] + k},0)`);
      x.fillStyle = gr; x.fillRect(cx - r, cy - r, 2 * r, 2 * r);
    }
    for (let i = 0; i < 9000 * S * S; i++) { const k = (rng.next() - 0.5) * 10; x.fillStyle = `rgba(${rgb[0] + k},${rgb[1] + k},${rgb[2] + k},0.3)`; x.fillRect(rng.next() * 512, rng.next() * 512, 1 / S, 1 / S); }
    // mugre: velos oscuros, alargados y de borde irregular (racimos de manchas suaves)
    for (let i = 0; i < 14; i++) {
      const cx = rng.next() * 512, cy = rng.next() * 512;
      for (let k = 0; k < 10; k++) {
        const px = cx + (rng.next() - 0.5) * 70, py = cy + (rng.next() - 0.5) * 24, r = 10 + rng.next() * 26;
        const gr = x.createRadialGradient(px, py, 0, px, py, r);
        gr.addColorStop(0, 'rgba(14,14,12,0.045)'); gr.addColorStop(1, 'rgba(14,14,12,0)');
        x.fillStyle = gr; x.fillRect(px - r, py - r, 2 * r, 2 * r);
      }
    }
    // desconchados y rayas: se ve el metal (más claro)
    for (let i = 0; i < 26; i++) {
      x.fillStyle = `rgba(150,152,155,${0.2 + rng.next() * 0.25})`;
      x.beginPath(); x.ellipse(rng.next() * 512, rng.next() * 512, 1 + rng.next() * 4, 0.6 + rng.next() * 1.6, rng.next() * 3, 0, 7); x.fill();
    }
    x.lineWidth = 0.7;
    for (let i = 0; i < 60; i++) { const a = rng.next() * 512, b = rng.next() * 512, l = 6 + rng.next() * 50, ang = rng.next() * Math.PI; x.strokeStyle = `rgba(140,142,146,${0.12 + rng.next() * 0.2})`; x.beginPath(); x.moveTo(a, b); x.lineTo(a + Math.cos(ang) * l, b + Math.sin(ang) * l); x.stroke(); }
  }, seed, 2);
}

/** Dibuja `draw(ox, oy)` en las 9 copias del mosaico vecino: manchas grandes que cruzan el borde no dejan costura. */
function wrap9(draw: (ox: number, oy: number) => void, W = 512, H = 512) {
  for (const oy of [-H, 0, H]) for (const ox of [-W, 0, W]) draw(ox, oy);
}

/**
 * Pintura en polvo satinada de la estructura (marcos, nodos, carcasas): como en las cabinas reales, un acabado parejo y
 * limpio. Lleva sólo una variación de tono muy leve y amplia (periódica: sin costuras al repetirse), el moteado fino del
 * pigmento y alguna marca mínima. El desgaste de aristas y la oclusión junto a sellos y nodos van en colores por vértice
 * (`sweepMember`), donde corresponden; la textura no lleva mugre. Antes tenía velos de grasa, bandas de lote y vetas
 * de cepillado: sobre miembros largos se leían como manchas corridas, sucias y borrosas.
 */
function powderCoat(seed: string, rgb: [number, number, number]) {
  return canvasTex(512, 512, (x, rng) => {
    const c = (k: number, a: number) => `rgba(${rgb[0] + k},${rgb[1] + k},${rgb[2] + k},${a})`;
    x.fillStyle = `rgb(${rgb.join(',')})`; x.fillRect(0, 0, 512, 512);
    // variación amplia y apenas perceptible (espesor de la capa, horneado)
    for (let i = 0; i < 26; i++) {
      const cx = rng.next() * 512, cy = rng.next() * 512, r = 90 + rng.next() * 170, k = (rng.next() - 0.5) * 9;
      wrap9((ox, oy) => {
        const gr = x.createRadialGradient(cx + ox, cy + oy, 0, cx + ox, cy + oy, r);
        gr.addColorStop(0, c(k, 0.3)); gr.addColorStop(1, c(k, 0));
        x.fillStyle = gr; x.fillRect(cx + ox - r, cy + oy - r, 2 * r, 2 * r);
      });
    }
    // moteado fino del pigmento
    for (let i = 0; i < 9000 * S * S; i++) { const k = (rng.next() - 0.5) * 9; x.fillStyle = c(k, 0.28); x.fillRect(rng.next() * 512, rng.next() * 512, 1 / S, 1 / S); }
    // marcas mínimas: algún roce claro y fino (la pintura en polvo no descascara en placas)
    x.lineWidth = 0.5;
    for (let i = 0; i < 14; i++) { const a = rng.next() * 512, b = rng.next() * 512, l = 4 + rng.next() * 22, ang = rng.next() * Math.PI; x.strokeStyle = c(14, 0.06 + rng.next() * 0.08); x.beginPath(); x.moveTo(a, b); x.lineTo(a + Math.cos(ang) * l, b + Math.sin(ang) * l); x.stroke(); }
  }, seed, 2);
}

/** Rugosidad satinada de la pintura en polvo: pareja, con grano fino, una variación amplia leve (periódica) y unos
 *  pocos roces más lisos. Sin las manchas pulidas grandes de `wearRoughness`, que en la pintura daban reflejos a parches. */
function satinRoughness(seed: string, base = 0.5) {
  return canvasTex(512, 512, (x, rng) => {
    const g = Math.round(base * 255), gs = (v: number, a: number) => `rgba(${v},${v},${v},${a})`;
    x.fillStyle = gs(g, 1); x.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 20; i++) {
      const cx = rng.next() * 512, cy = rng.next() * 512, r = 100 + rng.next() * 160, v = Math.round(g + (rng.next() - 0.5) * 30);
      wrap9((ox, oy) => {
        const gr = x.createRadialGradient(cx + ox, cy + oy, 0, cx + ox, cy + oy, r);
        gr.addColorStop(0, gs(v, 0.35)); gr.addColorStop(1, gs(v, 0));
        x.fillStyle = gr; x.fillRect(cx + ox - r, cy + oy - r, 2 * r, 2 * r);
      });
    }
    for (let i = 0; i < 4000 * S * S; i++) { const v = Math.round(g + (rng.next() - 0.5) * 26); x.fillStyle = gs(v, 0.4); x.fillRect(rng.next() * 512, rng.next() * 512, 1 / S, 1 / S); }
    x.lineWidth = 0.6;
    for (let i = 0; i < 30; i++) { const a = rng.next() * 512, b = rng.next() * 512, l = 6 + rng.next() * 40, ang = rng.next() * Math.PI; x.strokeStyle = gs(g - 50, 0.25); x.beginPath(); x.moveTo(a, b); x.lineTo(a + Math.cos(ang) * l, b + Math.sin(ang) * l); x.stroke(); }
  }, seed, 2);
}

/** Rejilla de ventilación (alfa) para paneles perforados. */
export function grilleTexture() {
  return canvasTex(256, 128, x => {
    x.fillStyle = '#fff'; x.fillRect(0, 0, 256, 128);
    x.fillStyle = '#000';
    for (let j = 0; j < 8; j++) for (let i = 0; i < 12; i++) {
      const px = 10 + i * 20, py = 10 + j * 14;
      x.beginPath(); x.roundRect(px, py, 14, 6, 3); x.fill();
    }
  }, 'grille', 1);
}

/** Chapa perforada con agujeros hexagonales (tapas de los parantes, rejillas acústicas): color con el fondo oscuro de
 *  cada agujero y su canto iluminado arriba, y relieve (normales) del chaflán de cada perforación. Celda = 64 px. */
function hexPerforated() {
  const W = 512, cw = 32, H = Math.round(18 * cw * Math.sqrt(3) / 2), ch = H / 18;   // 16 × 18 celdas en tresbolillo: periódica
  const centers: [number, number][] = [];
  for (let j = -1; j * ch < H + ch; j++) for (let i = -1; i * cw < W + cw; i++) centers.push([i * cw + (j % 2 ? cw / 2 : 0), j * ch]);
  const R = cw * 0.36;
  const hexPath = (x: CanvasRenderingContext2D, cx: number, cy: number, r: number) => { x.beginPath(); for (let k = 0; k < 6; k++) { const a = Math.PI / 6 + k * Math.PI / 3; x.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); } x.closePath(); };
  const col = canvasTex(W, H, (x, rng) => {
    x.fillStyle = '#4a4f57'; x.fillRect(0, 0, W, H);
    for (let i = 0; i < 4000 * S * S; i++) { const k = (rng.next() - 0.5) * 16; x.fillStyle = `rgba(${74 + k},${79 + k},${87 + k},0.4)`; x.fillRect(rng.next() * W, rng.next() * H, 1.5 / S, 1.5 / S); }
    for (const [cx, cy] of centers) {
      // chaflán claro (canto iluminado desde arriba) y fondo casi negro (se ve la espuma acústica detrás)
      x.fillStyle = 'rgba(150,156,166,0.55)'; hexPath(x, cx, cy - 0.8, R + 1.6); x.fill();
      x.fillStyle = '#101113'; hexPath(x, cx, cy, R); x.fill();
      x.fillStyle = 'rgba(40,42,46,0.9)'; hexPath(x, cx, cy + 1.2, R * 0.55); x.fill();
    }
  }, 'hexperf', 1);
  col.colorSpace = THREE.SRGBColorSpace;
  // relieve: agujero hundido con chaflán (rampa de 3 px lógicos), evaluado en píxeles físicos
  const PW = W * S, PH = Math.round(H * S);
  const h = new Float32Array(PW * PH).fill(1);
  for (const [cx, cy] of centers) {
    for (let py = Math.floor((cy - R - 4) * S); py <= (cy + R + 4) * S; py++) for (let px = Math.floor((cx - R - 4) * S); px <= (cx + R + 4) * S; px++) {
      if (px < 0 || py < 0 || px >= PW || py >= PH) continue;
      const dx = Math.abs((px + 0.5) / S - cx), dy = Math.abs((py + 0.5) / S - cy);
      const d = Math.max(dx, dx / 2 + dy * Math.sqrt(3) / 2) / (R * Math.sqrt(3) / 2);   // distancia hexagonal normalizada (1 = borde; vértice arriba)
      const v = THREE.MathUtils.clamp((d - 1) * R * 0.33 + 0.5, 0, 1);
      h[py * PW + px] = Math.min(h[py * PW + px], v);
    }
  }
  return { col, normal: normalMap(PW, PH, h, 3.2) };
}

/** Variación de tono de baja frecuencia (lotes de material, sol y uso): manchas grandes y suaves sobre un color base. */
function mottle(seed: string, rgb: [number, number, number], amp = 10, repeat = 1) {
  return canvasTex(512, 512, (x, rng) => {
    x.fillStyle = `rgb(${rgb.join(',')})`; x.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 70; i++) {
      const cx = rng.next() * 512, cy = rng.next() * 512, r = 50 + rng.next() * 130, k = (rng.next() - 0.5) * 2 * amp;
      const gr = x.createRadialGradient(cx, cy, 0, cx, cy, r);
      gr.addColorStop(0, `rgba(${rgb[0] + k},${rgb[1] + k},${rgb[2] + k},0.35)`); gr.addColorStop(1, `rgba(${rgb[0] + k},${rgb[1] + k},${rgb[2] + k},0)`);
      x.fillStyle = gr; x.fillRect(cx - r, cy - r, 2 * r, 2 * r);
    }
    for (let i = 0; i < 12000 * S * S; i++) { const k = (rng.next() - 0.5) * amp; x.fillStyle = `rgba(${rgb[0] + k},${rgb[1] + k},${rgb[2] + k},0.25)`; x.fillRect(rng.next() * 512, rng.next() * 512, 1 / S, 1 / S); }
  }, seed, repeat);
}
/** Rugosidad con huellas: óvalos más brillantes (grasa de los dedos) cerca del centro de las piezas que se tocan. */
function fingerprints(seed: string, base = 0.6, n = 24) {
  return canvasTex(256, 256, (x, rng) => {
    const g = Math.round(base * 255); x.fillStyle = `rgb(${g},${g},${g})`; x.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 3000 * S * S; i++) { const v = g + (rng.next() - 0.5) * 26; x.fillStyle = `rgba(${v},${v},${v},0.5)`; x.fillRect(rng.next() * 256, rng.next() * 256, (1 + rng.next() * 2) / S, (1 + rng.next() * 2) / S); }
    for (let i = 0; i < n; i++) {
      const cx = 40 + rng.next() * 176, cy = 40 + rng.next() * 176, rx = 6 + rng.next() * 7, ry = rx * (1.2 + rng.next() * 0.5), a = rng.next() * 3;
      x.save(); x.translate(cx, cy); x.rotate(a);
      for (let k = 0; k < 7; k++) { x.strokeStyle = `rgba(${g - 70},${g - 70},${g - 70},0.18)`; x.lineWidth = 1.2; x.beginPath(); x.ellipse(0, 0, Math.max(0.5, rx - k * 1.1), Math.max(0.5, ry - k * 1.3), 0, 0, 7); x.stroke(); }
      x.restore();
    }
  }, seed, 1);
}
/** Paneles de pared: chapas con juntas, tornillos, tapa de acceso, rótulos de servicio y mugre en las juntas. */
function wallPanels() {
  const col = canvasTex(1024, 1024, (x, rng) => {
    x.fillStyle = '#2d3036'; x.fillRect(0, 0, 1024, 1024);
    const PW = 512, PH = 342;
    for (let j = 0; j < 3; j++) for (let i = 0; i < 2; i++) {
      const k = (rng.next() - 0.5) * 10, x0 = i * PW + 5, y0 = j * PH + 5, w = PW - 10, h = PH - 10;
      const gr = x.createLinearGradient(0, y0, 0, y0 + h);
      gr.addColorStop(0, `rgb(${50 + k},${54 + k},${60 + k})`); gr.addColorStop(1, `rgb(${40 + k},${43 + k},${48 + k})`);
      x.fillStyle = gr; x.fillRect(x0, y0, w, h);
      // mugre en el borde inferior de cada chapa y huellas de manos
      const gd = x.createLinearGradient(0, y0 + h - 40, 0, y0 + h); gd.addColorStop(0, 'rgba(10,10,8,0)'); gd.addColorStop(1, 'rgba(10,10,8,0.35)');
      x.fillStyle = gd; x.fillRect(x0, y0 + h - 40, w, 40);
      for (let s = 0; s < 6000 * S * S; s++) { const v = (rng.next() - 0.5) * 14; x.fillStyle = `rgba(${128 + v},${128 + v},${128 + v},0.05)`; x.fillRect(x0 + rng.next() * w, y0 + rng.next() * h, 1.5 / S, 1.5 / S); }
      // rótulo de servicio estarcido
      x.fillStyle = 'rgba(190,196,204,0.28)'; x.font = '600 18px "Segoe UI", sans-serif';
      x.fillText(`P-${(j * 2 + i + 11).toString().padStart(3, '0')}`, x0 + 22, y0 + 40);
      x.fillStyle = 'rgba(190,196,204,0.16)'; x.font = '500 12px "Segoe UI", sans-serif'; x.fillText('NO QUITAR CON PRESIÓN', x0 + 22, y0 + 58);
    }
    x.strokeStyle = '#0c0d0f'; x.lineWidth = 6;
    for (let i = 0; i <= 2; i++) { x.beginPath(); x.moveTo(i * PW, 0); x.lineTo(i * PW, 1024); x.stroke(); }
    for (let j = 0; j <= 3; j++) { x.beginPath(); x.moveTo(0, j * PH); x.lineTo(1024, j * PH); x.stroke(); }
    for (let j = 0; j < 3; j++) for (let i = 0; i < 2; i++) for (const [u, v] of [[22, 22], [490, 22], [22, 320], [490, 320], [256, 22], [256, 320]]) {
      const cx = i * PW + u, cy = j * PH + v;
      x.fillStyle = 'rgba(0,0,0,0.5)'; x.beginPath(); x.arc(cx + 1, cy + 1.5, 7.5, 0, 7); x.fill();
      x.fillStyle = '#6a7078'; x.beginPath(); x.arc(cx, cy, 6.5, 0, 7); x.fill();
      x.fillStyle = '#1a1c1f'; x.save(); x.translate(cx, cy); x.rotate(rng.next() * 3); x.fillRect(-4.5, -1, 9, 2); x.fillRect(-1, -4.5, 2, 9); x.restore();
    }
    x.strokeStyle = 'rgba(10,10,12,0.9)'; x.lineWidth = 4; x.strokeRect(600, 440, 300, 180);     // tapa de acceso
    x.fillStyle = '#c9a23a'; x.fillRect(612, 452, 60, 12);
  }, 'wallpanels', 1);
  col.colorSpace = THREE.SRGBColorSpace;
  const N = 512 * S, h = new Float32Array(N * N).fill(1);
  const n = valueNoise(41);
  for (let py = 0; py < N; py++) for (let px = 0; px < N; px++) {
    const x = (px + 0.5) / S, y = (py + 0.5) / S;   // coordenadas lógicas (0–512)
    const jx = Math.min(x % 256, 256 - (x % 256)), jy = Math.min(y % 171, 171 - (y % 171));
    const seam = Math.min(1, Math.min(jx, jy) / 2.5);
    h[py * N + px] = seam + 0.05 * n(x / 6, y / 6, 512 / 6) + ((x > 300 && x < 450 && (Math.abs(y - 220) < 1.5 || Math.abs(y - 310) < 1.5)) || (y > 220 && y < 310 && (Math.abs(x - 300) < 1.5 || Math.abs(x - 450) < 1.5)) ? -0.8 : 0);
  }
  return { col, normal: normalMap(N, N, h, 2.2) };
}

// ═══════════════════════════ ENTORNO DE LA CABINA ═══════════════════════════

/** Lo que ven los metales al reflejar: la propia cabina desde los ojos del piloto (equirrectangular en el marco
 *  "Y arriba": u = 0,5 proa, 0,75 estribor, 0,25 babor; v = 1 cenit). Paredes en penumbra, luminarias del techo
 *  trasero, el resplandor de las pantallas en el tablero y los vidrios (el espacio, negro). */
function cabinEnvTexture(): THREE.CanvasTexture {
  const W = 512, H = 256;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d')!;
  // azimut (grados, 0 = proa, + = estribor) y elevación (grados) → píxel
  const px = (az: number) => ((az / 360 + 0.5) % 1 + 1) % 1 * W, py = (el: number) => (0.5 - el / 180) * H;
  const rect = (az0: number, az1: number, el0: number, el1: number, fill: string | CanvasGradient) => { x.fillStyle = fill; x.fillRect(px(az0), py(el1), px(az1) - px(az0), py(el0) - py(el1)); };
  // paredes: gris azulado en penumbra, más claro arriba (luz de las luminarias)
  const g = x.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#6c7682'); g.addColorStop(0.35, '#4c545e'); g.addColorStop(0.55, '#30363e'); g.addColorStop(1, '#14171b');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  // chapas de las paredes: bandas verticales apenas distintas
  for (let az = -180; az < 180; az += 22) rect(az, az + 1.2, -60, 60, 'rgba(0,0,0,0.25)');
  // vidrios: parabrisas, laterales y techo (el espacio)
  rect(-58, 58, -12, 62, '#05070a');
  rect(-110, -58, -8, 50, '#06080b'); rect(58, 110, -8, 50, '#06080b');
  rect(-50, 50, 62, 90, '#07090c');
  // marcos entre vidrios (claros: los ilumina la cabina)
  for (const az of [-58, 58]) rect(az - 2.5, az + 2.5, -12, 62, '#56606c');
  rect(-58, 58, 60, 64, '#56606c');
  // tablero: compuesto oscuro con las pantallas encendidas (cian, ámbar, azul) y la franja de la fascia
  rect(-62, 62, -55, -12, '#22262c');
  rect(-42, 42, -16, -13, '#3a2a12');
  const scr = (az0: number, az1: number, col: string) => { const gg = x.createLinearGradient(0, py(-24), 0, py(-38)); gg.addColorStop(0, col); gg.addColorStop(1, '#202a33'); rect(az0, az1, -38, -24, gg); };
  scr(-30, -12, '#5d6f80'); scr(-9, 9, '#4f7090'); scr(12, 30, '#7a6a4c');
  // anunciadores sobre la visera
  rect(-42, -30, -14, -6, '#3c4a58'); rect(30, 42, -14, -6, '#3c4a58');
  // luminarias del techo trasero: dos paneles muy claros, y su halo
  for (const az of [150, -150]) {
    const cx = px(az), cy = py(52);
    const halo = x.createRadialGradient(cx, cy, 0, cx, cy, 46); halo.addColorStop(0, 'rgba(230,236,244,0.55)'); halo.addColorStop(1, 'rgba(230,236,244,0)');
    x.fillStyle = halo; x.fillRect(cx - 50, cy - 50, 100, 100);
    x.fillStyle = '#f4f7fb'; x.fillRect(cx - 14, cy - 7, 28, 14);
  }
  // escotilla del mamparo trasero (aluminio) y su anillo de advertencia
  x.fillStyle = '#4a5058'; x.beginPath(); x.ellipse(px(180) - 0.5, py(-6), 22, 26, 0, 0, 7); x.fill();
  x.fillStyle = '#4a5058'; x.beginPath(); x.ellipse(0, py(-6), 22, 26, 0, 0, 7); x.fill();
  // piso
  rect(-180, 180, -90, -62, '#090a0c');
  const t = new THREE.CanvasTexture(c);
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Uniformes compartidos del entorno: rotación mundo → cabina (la nave gira), brillo según la luz de la cabina y el
 *  cuerpo que llena los vidrios (planeta o luna cercanos: su luz se refleja en los metales y en la visera). */
export interface CabinEnv {
  rot: { value: THREE.Matrix3 }; k: { value: number }; tint: { value: THREE.Color };
  /** Radiancia media del disco iluminado del cuerpo (color × brillo), su dirección (marco del entorno) y su radio angular. */
  winCol: { value: THREE.Color }; winDir: { value: THREE.Vector3 }; winAng: { value: number };
}

/** Reflejo del cuerpo visto por los vidrios: disco suavizado por la rugosidad, sólo en direcciones que dan a un vidrio
 *  (sobre el borde del parabrisas, hacia proa y los costados, o el techo). Marco del entorno: x proa, y arriba, z estribor. */
const CAB_WINDOW_GLSL = /* glsl */`
uniform vec3 cabWinCol; uniform vec3 cabWinDir; uniform float cabWinAng;
vec3 cabWindow( vec3 d, float rough ) {
  float win = smoothstep( -0.26, -0.14, d.y ) * max( smoothstep( -0.5, -0.3, d.x ), smoothstep( 0.8, 0.9, d.y ) );
  float a = acos( clamp( dot( d, cabWinDir ), -1.0, 1.0 ) );
  float blur = 0.04 + 1.3 * rough * rough;
  float lobe = 1.0 - smoothstep( cabWinAng - blur * 0.5, cabWinAng + blur, a );
  float r = cabWinAng / max( 1e-4, cabWinAng + 0.5 * blur );
  return cabWinCol * lobe * win * mix( 1.0, r * r, 0.6 );
}
`;

/** Sustituye la rotación del mapa de entorno por la de la cabina, le da un brillo y un tinte comunes y le suma el
 *  reflejo del cuerpo que se ve por los vidrios. */
function useCabinEnv(m: THREE.MeshStandardMaterial, tex: THREE.Texture, env: CabinEnv, intensity: number) {
  m.envMap = tex; m.envMapIntensity = intensity;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.cabEnvRot = env.rot; sh.uniforms.cabEnvK = env.k; sh.uniforms.cabEnvTint = env.tint;
    sh.uniforms.cabWinCol = env.winCol; sh.uniforms.cabWinDir = env.winDir; sh.uniforms.cabWinAng = env.winAng;
    const chunk = CAB_WINDOW_GLSL + THREE.ShaderChunk.envmap_physical_pars_fragment
      .replaceAll('envMapRotation *', 'cabEnvRot *')
      .replaceAll('* envMapIntensity', '* envMapIntensity * cabEnvK * cabEnvTint')
      .replace('return envMapColor.rgb * envMapIntensity * cabEnvK * cabEnvTint;', 'return envMapColor.rgb * envMapIntensity * cabEnvK * cabEnvTint + envMapIntensity * cabWindow( cabEnvRot * reflectVec, roughness );');
    sh.fragmentShader = 'uniform mat3 cabEnvRot;\nuniform float cabEnvK;\nuniform vec3 cabEnvTint;\n' + sh.fragmentShader.replace('#include <envmap_physical_pars_fragment>', chunk);
  };
  m.customProgramCacheKey = () => 'cabEnv';
}

export interface CockpitMaterials {
  metal: THREE.MeshStandardMaterial; metalDark: THREE.MeshStandardMaterial; composite: THREE.MeshStandardMaterial;
  /** Pintura de los marcos barridos (con colores por vértice: aristas gastadas, oclusión junto al vidrio). */
  frame: THREE.MeshStandardMaterial;
  matteBlack: THREE.MeshStandardMaterial; aluminum: THREE.MeshStandardMaterial; rubber: THREE.MeshStandardMaterial;
  fabric: THREE.MeshStandardMaterial; bezel: THREE.MeshStandardMaterial; glass: THREE.MeshPhysicalMaterial;
  bolt: THREE.MeshStandardMaterial; grille: THREE.MeshStandardMaterial; cable: THREE.MeshStandardMaterial;
  stripeYellow: THREE.MeshStandardMaterial; redGuard: THREE.MeshStandardMaterial;
  /** Paneles de pared y techo (juntas, tornillos, tapa de acceso). */
  panel: THREE.MeshStandardMaterial;
  /** Cuero granulado (apoyabrazos, puños, cabezal). */
  leather: THREE.MeshStandardMaterial;
  /** Sello de caucho entre vidrio y marco: negro mate, sin el reflejo del entorno (el cuerpo de los vidrios lo teñía de beige). */
  seal: THREE.MeshStandardMaterial;
  /** Chapa perforada hexagonal (tapas de los parantes, rejillas acústicas). UV en metros × 8 (celda ≈ 1 cm). */
  perf: THREE.MeshStandardMaterial;
  /** Entorno reflejado por los metales (uniformes compartidos que actualiza la cabina). */
  env: CabinEnv;
  /** Aplica el entorno de la cabina a otro material (piezas creadas fuera de este módulo). */
  withEnv: (m: THREE.MeshStandardMaterial, intensity?: number) => THREE.MeshStandardMaterial;
}

export function makeMaterials(): CockpitMaterials {
  const env: CabinEnv = { rot: { value: new THREE.Matrix3() }, k: { value: 1 }, tint: { value: new THREE.Color(1, 1, 1) }, winCol: { value: new THREE.Color(0, 0, 0) }, winDir: { value: new THREE.Vector3(1, 0, 0) }, winAng: { value: 0.1 } };
  const envTex = cabinEnvTexture();
  const withEnv = (m: THREE.MeshStandardMaterial, intensity = 1) => { useCabinEnv(m, envTex, env, intensity); return m; };

  // Todas las texturas en un solo conjunto horneable: en producción se leen de disco (PNG) en vez de generarse
  // (son varios segundos de CPU a 1024²). Cada material recibe clones que comparten los píxeles.
  const T = staticTextures('cockpitMaterials', () => {
    const srgb = <X extends THREE.Texture>(t: X) => { t.colorSpace = THREE.SRGBColorSpace; return t; };
    const wp = wallPanels(), hp = hexPerforated();
    return {
      paintN: normalMap(512 * S, 512 * S, paintHeight(3), 0.9, 2),
      brushN: normalMap(512 * S, 512 * S, brushedHeight(5), 1.4, 2),
      grainN: normalMap(512 * S, 512 * S, grainHeight(7), 2.4, 3),
      flockN: normalMap(512 * S, 512 * S, grainHeight(13), 1.2, 6),
      rubberN: normalMap(256 * S, 256 * S, grainHeight(21, 256 * S), 1.0, 4),
      fabricN: normalMap(512 * S, 512 * S, fabricHeight(9), 1.6, 2),
      leatherN: normalMap(512 * S, 512 * S, leatherHeight(15), 2.0, 3),
      paintMap: srgb(powderCoat('m1', [122, 127, 134])), frameMap: srgb(powderCoat('frame', [138, 143, 149])), darkMap: srgb(paintColor('m2', [54, 58, 64])),
      compMap: srgb(mottle('comp', [60, 64, 70], 9, 2)), flockMap: srgb(mottle('flock', [68, 69, 74], 9, 3)),
      fabMap: srgb(mottle('fab', [58, 62, 68], 7, 3)), leaMap: srgb(mottle('lea', [58, 60, 65], 8, 2)),
      metalR: satinRoughness('metal', 0.5), frameR: satinRoughness('frame', 0.5), metal2R: wearRoughness('metal2', 0.52, 44), aluR: wearRoughness('alu', 0.38, 50),
      leaR: wearRoughness('lea', 0.62, 50), perfR: wearRoughness('perfR', 0.5, 40),
      compR: fingerprints('compR', 0.78, 14), mbR: fingerprints('mbR', 0.95, 10), bezR: fingerprints('bezR', 0.46, 30), panR: fingerprints('panR', 0.66, 8),
      wallCol: wp.col, wallN: wp.normal, hexCol: hp.col, hexN: hp.normal,
      grille: grilleTexture(),
      stripe: srgb(canvasTex(128, 32, x => { for (let i = -4; i < 20; i++) { x.fillStyle = i % 2 ? '#1a1a1a' : '#c29a2e'; x.beginPath(); x.moveTo(i * 12, 32); x.lineTo(i * 12 + 12, 32); x.lineTo(i * 12 + 28, 0); x.lineTo(i * 12 + 16, 0); x.fill(); } }, 'stripe', 1)),
    };
  });
  const { paintN, brushN, grainN, flockN, paintMap, frameMap } = T;
  // marcos, nodos y carcasas: pintura en polvo satinada gris acero con piel de naranja (los bordes gastados: colores por vértice).
  // La pintura no es metálica: con metalness alto el color salía casi todo del reflejo del entorno de la cabina (un mapa
  // genérico que no tiene lo que rodea a cada pieza) y se veía cromado.
  const metal = withEnv(new THREE.MeshStandardMaterial({ map: paintMap, roughness: 1, roughnessMap: T.metalR, metalness: 0.04, normalMap: paintN, normalScale: new THREE.Vector2(0.35, 0.35) }), 1.0);
  // miembros barridos: pintura en polvo satinada (powderCoat), piel de naranja, rugosidad pareja y el desgaste de aristas
  // y la oclusión del sello en colores por vértice. Fue aluminio anodizado cepillado (metalness 0,78, rugosidad en vetas):
  // sobre perfiles largos las vetas reflejaban el entorno en rayas estiradas y se leía como cromo sucio; después, pintura
  // con velos de grasa y bandas de lote, que se leían como manchas corridas. La textura queda en el grano y el relieve.
  const frame = withEnv(new THREE.MeshStandardMaterial({ map: frameMap, roughness: 1, roughnessMap: T.frameR, metalness: 0.04, normalMap: paintN, normalScale: new THREE.Vector2(0.4, 0.4), vertexColors: true }), 1.0);
  // anodizado oscuro cepillado (piezas de máquina, gabinetes, consola)
  const metalDark = withEnv(new THREE.MeshStandardMaterial({ map: T.darkMap, roughness: 1, roughnessMap: T.metal2R, metalness: 0.55, normalMap: brushN, normalScale: new THREE.Vector2(0.3, 0.3) }), 1.0);
  // compuesto con pintura antideslizante texturada: tono con variación, granulado y huellas en la rugosidad
  const composite = withEnv(new THREE.MeshStandardMaterial({ map: T.compMap, roughness: 1, roughnessMap: T.compR, metalness: 0.08, normalMap: grainN, normalScale: new THREE.Vector2(0.55, 0.55) }), 0.8);
  // visera antirreflejo: flocado gris carbón (no negro puro: a la luz se ve la fibra)
  const matteBlack = withEnv(new THREE.MeshStandardMaterial({ map: T.flockMap, roughness: 1, roughnessMap: T.mbR, metalness: 0.0, normalMap: flockN, normalScale: new THREE.Vector2(0.6, 0.6) }), 0.35);
  const aluminum = withEnv(new THREE.MeshStandardMaterial({ color: 0xb2b7bd, roughness: 0.3, roughnessMap: T.aluR, metalness: 0.95, normalMap: brushN, normalScale: new THREE.Vector2(0.25, 0.25) }), 1.3);
  const rubber = withEnv(new THREE.MeshStandardMaterial({ color: 0x1c1d20, roughness: 0.82, metalness: 0, normalMap: T.rubberN, normalScale: new THREE.Vector2(0.4, 0.4) }), 0.4);
  // tapizado del asiento: tela técnica acolchada
  const fabric = withEnv(new THREE.MeshStandardMaterial({ map: T.fabMap, roughness: 0.95, metalness: 0, normalMap: T.fabricN, normalScale: new THREE.Vector2(0.8, 0.8) }), 0.35);
  // cuero granulado gris grafito con brillo leve donde se apoya
  const leather = withEnv(new THREE.MeshStandardMaterial({ map: T.leaMap, roughness: 1, roughnessMap: T.leaR, metalness: 0, normalMap: T.leatherN, normalScale: new THREE.Vector2(0.6, 0.6) }), 0.6);
  // marcos de pantallas: anodizado negro con micro cepillado y huellas
  const bezel = withEnv(new THREE.MeshStandardMaterial({ color: 0x27292d, roughness: 1, roughnessMap: T.bezR, metalness: 0.5, normalMap: brushN, normalScale: new THREE.Vector2(0.15, 0.15) }), 0.9);
  const panel = withEnv(new THREE.MeshStandardMaterial({ map: T.wallCol, normalMap: T.wallN, normalScale: new THREE.Vector2(0.9, 0.9), roughness: 1, roughnessMap: T.panR, metalness: 0.25 }), 0.8);
  // sello: caucho EPDM negro y mate (no se refleja nada en él: con el entorno de la cabina, el planeta lo pintaba de beige)
  const seal = new THREE.MeshStandardMaterial({ color: 0x0e0f11, roughness: 0.93, metalness: 0, normalMap: T.rubberN, normalScale: new THREE.Vector2(0.3, 0.3) });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0xbfd8ff, transparent: true, opacity: 0.045, roughness: 0.04, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05, depthWrite: false, side: THREE.DoubleSide });
  const bolt = withEnv(new THREE.MeshStandardMaterial({ color: 0x5e6369, roughness: 0.5, metalness: 0.6 }), 0.9);
  const grille = withEnv(new THREE.MeshStandardMaterial({ color: 0x33373c, roughness: 0.55, metalness: 0.6, alphaMap: T.grille, transparent: false, alphaTest: 0.5, side: THREE.DoubleSide }), 0.9);
  const cable = withEnv(new THREE.MeshStandardMaterial({ color: 0x24272b, roughness: 0.7, metalness: 0.1 }), 0.5);
  const stripeYellow = withEnv(new THREE.MeshStandardMaterial({ map: T.stripe, roughness: 0.7, metalness: 0.1 }), 0.6);
  const redGuard = withEnv(new THREE.MeshStandardMaterial({ color: 0x8a1c17, roughness: 0.3, metalness: 0.1, transparent: true, opacity: 0.85 }), 1.0);
  const perf = withEnv(new THREE.MeshStandardMaterial({ map: T.hexCol, normalMap: T.hexN, normalScale: new THREE.Vector2(0.8, 0.8), roughness: 1, roughnessMap: T.perfR, metalness: 0.55 }), 1.0);
  return { metal, frame, metalDark, composite, matteBlack, aluminum, rubber, fabric, bezel, glass, bolt, grille, cable, stripeYellow, redGuard, panel, leather, seal, perf, env, withEnv };
}

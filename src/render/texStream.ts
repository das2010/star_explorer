import * as THREE from 'three';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';

/**
 * Subida por partes de los mapas de resolución máxima. Antes un mapa de 12288 × 6144 subía entero en un cuadro y la GPU
 * calculaba ahí mismo sus mipmaps (medido: un cuadro de 12,8 s en una Iris Xe). Ahora:
 *  · la textura se reserva vacía, con todos sus niveles, y se llena en franjas de ≈ 8 MB, una por cuadro para todo el
 *    juego (varios mapas a la vez esperan su turno);
 *  · los mipmaps llegan hechos: del KTX2 (ya comprimidos, BC7 en Windows: 4 veces menos memoria de video) o, del JPEG,
 *    reducidos fuera del hilo principal con createImageBitmap;
 *  · primero se aplica un paso intermedio de 4096 px (pocas franjas), y después el mapa completo.
 * Si falta el renderizador o algo falla, quien llama usa la subida de siempre.
 */
let renderer: THREE.WebGLRenderer | null = null;
let ktx2: KTX2Loader | null = null;
export function setStreamRenderer(r: THREE.WebGLRenderer) { renderer = r; }
export function canStream() { return !!renderer && renderer.capabilities.isWebGL2; }

const BASE = (import.meta.env?.BASE_URL ?? '/');
const STRIP_BYTES = 8 << 20;   // ≈ 8 MB por cuadro: unos pocos ms de subida en una GPU integrada
const STEP_W = 4096;           // ancho del paso intermedio

/** Turnos de subida: una franja por cuadro en todo el juego (los pedidos simultáneos hacen cola). */
let gate: Promise<void> = Promise.resolve();
const nextFrame = () => new Promise<void>(r => requestAnimationFrame(() => r()));
function turn(): Promise<void> { const g = gate.then(nextFrame); gate = g; return g; }

/** Mapas convertidos a KTX2 (dev/ktx2.mjs): archivo original → archivo comprimido. */
let manifest: Promise<Record<string, string>> | null = null;
function ktx2For(file: string): Promise<string | null> {
  manifest ??= fetch(`${BASE}textures/ultra/ktx2/manifest.json`).then(r => r.ok ? r.json() : { files: {} })
    .then((m: { files?: Record<string, string> }) => m.files ?? {}).catch(() => ({}));
  return manifest.then(m => m[file] ?? null);
}

/** channels: canales que lee el sombreador (1: R8, 2: RG8, 4: RGBA8): los mapas de datos grises ocupan 4 veces menos. */
interface Opts { srgb: boolean; cap: number; anisotropy: number; channels?: 1 | 2 | 4; alive: () => boolean }
type Level = { width: number; height: number };

function chain(w: number, h: number): Level[] {
  const out: Level[] = [];
  for (;;) { out.push({ width: w, height: h }); if (w === 1 && h === 1) break; w = Math.max(1, w >> 1); h = Math.max(1, h >> 1); }
  return out;
}
/** Textura reservada en la GPU (todos los niveles, sin datos todavía). */
function allocate<T extends THREE.Texture>(t: T, o: Opts): T {
  t.colorSpace = o.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = THREE.RepeatWrapping; t.anisotropy = o.anisotropy; t.flipY = false; t.generateMipmaps = false;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.source.dataReady = false; t.needsUpdate = true;
  renderer!.initTexture(t);
  return t;
}

// ── desde una imagen (JPEG/PNG ya decodificada en un ImageBitmap) ──
const BMP_OPTS: ImageBitmapOptions = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' };
async function streamBitmapLevels(base: ImageBitmap, o: Opts): Promise<THREE.DataTexture | null> {
  const lv = chain(base.width, base.height);
  const ch = o.channels ?? 4, fmt = ch === 1 ? THREE.RedFormat : ch === 2 ? THREE.RGFormat : THREE.RGBAFormat;
  const t = new THREE.DataTexture(null, base.width, base.height, fmt, THREE.UnsignedByteType);
  t.unpackAlignment = 1;
  t.mipmaps = lv.map(l => ({ data: null, width: l.width, height: l.height })) as unknown as THREE.DataTexture['mipmaps'];
  allocate(t, o);
  const pos = new THREE.Vector2();
  let img: ImageBitmap = base;
  for (let i = 0; i < lv.length; i++) {
    if (i > 0) { const prev = img; img = await createImageBitmap(prev, { ...BMP_OPTS, resizeWidth: lv[i].width, resizeHeight: lv[i].height, resizeQuality: 'high' }); if (prev !== base) prev.close(); }
    const rows = Math.max(4, Math.floor(STRIP_BYTES / (img.width * ch) / 4) * 4);
    for (let y = 0; y < img.height; y += rows) {
      const h = Math.min(rows, img.height - y);
      const part = y === 0 && h === img.height ? img : await createImageBitmap(img, 0, y, img.width, h, BMP_OPTS);
      await turn();
      if (!o.alive()) { if (part !== img) part.close(); if (img !== base) img.close(); t.dispose(); return null; }
      renderer!.copyTextureToTexture(new THREE.Texture(part as unknown as HTMLImageElement), t, null, pos.set(0, y), 0, i);
      if (part !== img) part.close();
    }
  }
  if (img !== base) img.close();
  return t;
}

// ── desde un KTX2 (niveles ya comprimidos, transcodificados en un worker) ──
async function streamCompressedLevels(src: THREE.CompressedTexture, from: number, o: Opts): Promise<THREE.CompressedTexture | null> {
  const lv = (src.mipmaps as unknown as { data: Uint8Array; width: number; height: number }[]).slice(from);
  const t = new THREE.CompressedTexture(lv.map(l => ({ data: null, width: l.width, height: l.height })) as unknown as ImageData[], lv[0].width, lv[0].height, src.format as THREE.CompressedPixelFormat, src.type);
  allocate(t, o);
  const pos = new THREE.Vector2();
  for (let i = 0; i < lv.length; i++) {
    const { data, width, height } = lv[i];
    const bx = Math.ceil(width / 4), by = Math.ceil(height / 4), bpb = data.byteLength / (bx * by);
    const rowBytes = bx * bpb;
    // franjas de filas de bloques; si el formato no es de bloques de 4 × 4 (8 o 16 bytes), el nivel sube entero
    const blockRows = bpb === 8 || bpb === 16 ? Math.max(1, Math.floor(STRIP_BYTES / rowBytes)) : by;
    for (let b = 0; b < by; b += blockRows) {
      const nb = Math.min(blockRows, by - b), y = b * 4, h = Math.min(height - y, nb * 4);
      await turn();
      if (!o.alive()) { t.dispose(); return null; }
      const part = new THREE.CompressedTexture([] as unknown as ImageData[], width, h, src.format as THREE.CompressedPixelFormat, src.type);
      (part.mipmaps as unknown as unknown[])[i] = { data: blockRows === by ? data : data.subarray(b * rowBytes, (b + nb) * rowBytes), width, height: h };
      renderer!.copyTextureToTexture(part, t, null, pos.set(0, y), 0, i);
    }
  }
  return t;
}

/**
 * Carga un mapa máximo por partes. onTexture recibe primero el paso intermedio (final = false) y después el mapa
 * completo (final = true); el intermedio lo libera quien llama al recibir el final. Devuelve false si no pudo (quien
 * llama recurre a la subida de siempre).
 */
export async function streamUltraMap(file: string, bitmap: () => Promise<ImageBitmap>, o: Opts, onTexture: (t: THREE.Texture, final: boolean) => void): Promise<boolean> {
  if (!canStream()) return false;
  // 1 · KTX2 si está convertido y la GPU tiene un formato comprimido que lo reciba
  const kfile = o.srgb ? await ktx2For(file) : null;   // sólo los mapas de color (los de datos no se comprimen: precisión)
  if (kfile) {
    try {
      ktx2 ??= new KTX2Loader().setTranscoderPath(`${BASE}basis/`).detectSupport(renderer!);
      const src = await ktx2.loadAsync(`${BASE}textures/${kfile}`) as THREE.CompressedTexture;
      if (!o.alive()) { src.dispose(); return true; }
      if (src.isCompressedTexture && (src.format as number) !== THREE.RGBAFormat && src.mipmaps && src.mipmaps.length > 1) {
        const mm = src.mipmaps as unknown as Level[];
        let k = 0; while (k < mm.length - 1 && mm[k].width > o.cap) k++;   // por encima del tope no se sube
        let s = k; while (s < mm.length - 1 && mm[s].width > STEP_W) s++;
        if (s > k) { const step = await streamCompressedLevels(src, s, o); if (!step) return true; onTexture(step, false); }
        const full = await streamCompressedLevels(src, k, o);
        src.mipmaps = []; src.dispose();
        if (full) onTexture(full, true);
        return true;
      }
      src.dispose();
    } catch (e) { console.warn('KTX2 no disponible para', file, e); }
  }
  // 2 · la imagen: paso intermedio de 4096 px y después la completa (hasta el tope), con mipmaps hechos fuera del hilo
  let bmp0: ImageBitmap;
  try { bmp0 = await bitmap(); } catch { return false; }
  if (!o.alive()) { bmp0.close(); return true; }
  let bmp = bmp0;
  if (bmp0.width > o.cap) { bmp = await createImageBitmap(bmp0, { ...BMP_OPTS, resizeWidth: o.cap, resizeHeight: Math.round(o.cap * bmp0.height / bmp0.width), resizeQuality: 'high' }); bmp0.close(); }
  if (o.srgb && bmp.width > STEP_W * 1.5) {   // paso intermedio sólo para el color (los de datos ya son livianos)
    const small = await createImageBitmap(bmp, { ...BMP_OPTS, resizeWidth: STEP_W, resizeHeight: Math.round(STEP_W * bmp.height / bmp.width), resizeQuality: 'high' });
    const step = await streamBitmapLevels(small, o); small.close();
    if (!step) { bmp.close(); return true; }
    onTexture(step, false);
  }
  const full = await streamBitmapLevels(bmp, o); bmp.close();
  if (full) onTexture(full, true);
  return true;
}

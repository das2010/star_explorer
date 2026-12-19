import * as THREE from 'three';
import { assetStats, decodeGeometry, geometryTemplates, textureTemplates } from './staticAssets.ts';
import type { AssetFile, AssetManifest, TextureMeta } from './staticAssets.ts';
import { pageHidden } from './loadClock.ts';

export const ASSET_CACHE_PREFIX = 'star-explorer-generated-';
export const ASSET_CACHE_BYTES = 96 * 1024 * 1024;

export function cacheableFiles(files: AssetFile[], budget = ASSET_CACHE_BYTES): Set<string> {
  const selected = new Set<string>(); let bytes = 0;
  for (const f of files) if (!selected.has(f.path) && f.bytes > 0 && bytes + f.bytes <= budget) { selected.add(f.path); bytes += f.bytes; }
  return selected;
}

export async function verifiedBytes(blob: Blob, file: AssetFile): Promise<ArrayBuffer> {
  if (blob.size !== file.bytes) throw new Error('Tamaño de recurso incorrecto');
  const bytes = await blob.arrayBuffer();
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(v => v.toString(16).padStart(2, '0')).join('');
  if (hash !== file.sha256) throw new Error('Recurso corrupto');
  return bytes;
}

function makeTexture(image: HTMLImageElement, m: TextureMeta) {
  if (image.naturalWidth !== m.width || image.naturalHeight !== m.height) throw new Error('Dimensiones incorrectas');
  const t = new THREE.Texture(image);
  Object.assign(t, { colorSpace: m.colorSpace, wrapS: m.wrapS, wrapT: m.wrapT, magFilter: m.magFilter, minFilter: m.minFilter,
    anisotropy: m.anisotropy, flipY: m.flipY, generateMipmaps: m.generateMipmaps, premultiplyAlpha: m.premultiplyAlpha, unpackAlignment: m.unpackAlignment });
  t.repeat.fromArray(m.repeat); t.offset.fromArray(m.offset); t.center.fromArray(m.center); t.rotation = m.rotation;
  t.needsUpdate = true; return t;
}

/** La página se ocultó (o ya lo estaba): resuelve una sola vez, para no acumular escuchas por imagen. */
let hiddenSignal: Promise<void> | null = null;
function whenHidden(): Promise<void> {
  hiddenSignal ??= new Promise<void>(res => {
    if (pageHidden()) { res(); return; }
    const f = () => { if (pageHidden()) { document.removeEventListener('visibilitychange', f); res(); } };
    document.addEventListener('visibilitychange', f);
  });
  return hiddenSignal;
}

/**
 * Imagen cargada y, con la página a la vista, decodificada fuera del hilo principal. Con la pestaña oculta Chrome no
 * resuelve decode() hasta volver a ella (el arranque quedaba detenido): ahí basta con la carga, y la imagen se
 * decodifica al subirla a la GPU.
 */
async function loadImage(url: string): Promise<HTMLImageElement> {
  const image = new Image();
  const loaded = new Promise<void>((res, rej) => { image.onload = () => res(); image.onerror = () => rej(new Error('Imagen ilegible')); });
  image.src = url;
  await loaded;
  await Promise.race([image.decode().catch(() => undefined), whenHidden()]);
  return image;
}

/** Sólo se ejecuta antes de construir la escena. Sin escrituras de caché ni decodificación durante el vuelo. */
export async function loadStaticAssets(revision: string): Promise<void> {
  try { await hydrate(revision); } catch { /* manifiesto dañado: los generadores mantienen el arranque disponible */ }
}

async function hydrate(revision: string): Promise<void> {
  const base = import.meta.env?.BASE_URL ?? '/';
  let manifest: AssetManifest;
  try {
    const response = await fetch(`${base}generated/manifest.json`, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return;
    manifest = await response.json() as AssetManifest;
    if (manifest.schema !== 1 || manifest.revision !== revision) return; // fuente modificada: generadores actuales
    if (!manifest.textures || !manifest.geometries || Object.keys(manifest.textures).length > 256 || Object.keys(manifest.geometries).length > 256) return;
  } catch { return; }
  const files = [...Object.values(manifest.textures).flatMap(t => Object.values(t.maps).map(m => m.file)), ...Object.values(manifest.geometries).map(g => g.file)];
  const keep = cacheableFiles(files);
  let cache: Cache | undefined;
  try {
    const name = ASSET_CACHE_PREFIX + revision;
    cache = await caches.open(name);
    for (const old of await caches.keys()) if (old.startsWith(ASSET_CACHE_PREFIX) && old !== name) await caches.delete(old);
    const allowed = new Set([...keep].map(p => new URL(base + p, location.href).href));
    for (const request of await cache.keys()) if (!allowed.has(request.url)) await cache.delete(request);
  } catch { cache = undefined; } // privado, sin cuota o almacenamiento bloqueado: red y generadores siguen disponibles
  const fetches = new Map<string, Promise<Blob>>();
  const get = (file: AssetFile): Promise<Blob> => {
    const existing = fetches.get(file.path); if (existing) return existing;
    const promise = (async () => {
      if (!/^generated\/[a-f0-9]{64}\.(png|geom)$/.test(file.path)) throw new Error('Ruta de recurso inválida');
      const url = base + file.path;
      const stored = await cache?.match(url).catch(() => undefined);
      if (stored) {
        const blob = await stored.blob();
        try { await verifiedBytes(blob, file); assetStats.diskHits++; return blob; }
        catch { await cache?.delete(url).catch(() => false); }
      }
      const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error(`Recurso no disponible: ${file.path}`);
      const blob = await response.blob(); await verifiedBytes(blob, file); assetStats.downloads++;
      if (keep.has(file.path)) await cache?.put(url, new Response(blob)).catch(() => undefined);
      return blob;
    })();
    fetches.set(file.path, promise); return promise;
  };
  const jobs: (() => Promise<void>)[] = [];
  for (const [key, set] of Object.entries(manifest.textures)) jobs.push(async () => {
    const maps: Record<string, THREE.Texture> = {};
    try {
      for (const [slot, meta] of Object.entries(set.maps)) {
        const url = URL.createObjectURL(await get(meta.file));
        try {
          maps[slot] = makeTexture(await loadImage(url), meta);
        } finally { URL.revokeObjectURL(url); }
      }
      textureTemplates.set(key, set.single ? maps.texture : maps); assetStats.loaded++;
    } catch { Object.values(maps).forEach(t => t.dispose()); } // fallo parcial: no instalar un conjunto incompleto
  });
  for (const [key, meta] of Object.entries(manifest.geometries)) jobs.push(async () => {
    try {
      const compressed = await get(meta.file);
      const raw = await new Response(compressed.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
      geometryTemplates.set(key, decodeGeometry(meta, raw)); assetStats.loaded++;
    } catch { /* la fábrica síncrona conserva el camino original */ }
  });
  let next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => { while (next < jobs.length) await jobs[next++](); }));
}

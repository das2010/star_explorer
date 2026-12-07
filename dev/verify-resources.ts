import * as THREE from 'three';
import revision from 'virtual:static-asset-version';
import { assetStats, textureTemplates, geometryTemplates } from '../src/render/staticAssets.ts';
import { ASSET_CACHE_PREFIX, ASSET_CACHE_BYTES, loadStaticAssets } from '../src/render/loadStaticAssets.ts';

const assert = (ok: unknown, message: string) => { if (!ok) throw new Error(message); };
const maps = (set: THREE.Texture | Record<string, THREE.Texture>) => set instanceof THREE.Texture ? { texture: set } : set;
const reset = () => {
  textureTemplates.clear(); geometryTemplates.clear();
  for (const key of Object.keys(assetStats) as (keyof typeof assetStats)[]) assetStats[key] = 0;
};
const pixels = (t: THREE.Texture) => {
  const canvas = document.createElement('canvas'); canvas.width = t.image.width; canvas.height = t.image.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(t.image, 0, 0); return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
};
const sameBytes = (a: ArrayBufferView, b: ArrayBufferView) => {
  const aa = new Uint8Array(a.buffer, a.byteOffset, a.byteLength), bb = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  return aa.length === bb.length && aa.every((v, i) => v === bb[i]);
};

/** En el navegador aislado del verificador; no usa ni modifica la partida del usuario. */
export async function verify() {
  reset();
  const start = performance.now();
  await (window as unknown as { __bake: { run(): Promise<number> } }).__bake.run();
  const proceduralMs = Math.round(performance.now() - start);
  const expectedTextures = new Map(textureTemplates), expectedGeometry = new Map(geometryTemplates);
  reset();
  const coldAt = performance.now(); await loadStaticAssets(revision);
  const coldMs = Math.round(performance.now() - coldAt), downloads = assetStats.downloads;
  assert(downloads > 0, 'La verificación necesita un perfil nuevo y el paquete vigente');
  assert(textureTemplates.size === expectedTextures.size && geometryTemplates.size === expectedGeometry.size, 'Faltan recursos precalculados: ' + JSON.stringify({
    textures: [...expectedTextures.keys()].filter(k => !textureTemplates.has(k)), geometry: [...expectedGeometry.keys()].filter(k => !geometryTemplates.has(k)), stats: assetStats,
  }));
  let textureCount = 0;
  for (const [key, set] of expectedTextures) for (const [slot, original] of Object.entries(maps(set))) {
    const restored = maps(textureTemplates.get(key)!)[slot]; textureCount++;
    assert(restored.image.width === original.image.width && restored.image.height === original.image.height, 'Dimensiones: ' + key);
    assert(sameBytes(pixels(original), pixels(restored)), 'Píxeles: ' + key + '/' + slot);
    for (const property of ['colorSpace', 'wrapS', 'wrapT', 'magFilter', 'minFilter', 'anisotropy', 'flipY', 'rotation', 'generateMipmaps', 'premultiplyAlpha', 'unpackAlignment'] as const)
      assert(restored[property] === original[property], 'Metadatos: ' + key + '/' + property);
    for (const property of ['repeat', 'offset', 'center'] as const) assert(restored[property].equals(original[property]), 'UV: ' + key);
  }
  for (const [key, original] of expectedGeometry) {
    const restored = geometryTemplates.get(key)!;
    for (const name of Object.keys(original.attributes)) {
      const a = original.getAttribute(name), b = restored.getAttribute(name);
      assert(a.itemSize === b.itemSize && a.normalized === b.normalized && sameBytes(a.array, b.array), 'Geometría: ' + key + '/' + name);
    }
    assert(!original.index || (restored.index && sameBytes(original.index.array, restored.index.array)), 'Índices: ' + key);
    assert(JSON.stringify(original.groups) === JSON.stringify(restored.groups), 'Grupos: ' + key);
  }
  reset();
  const warmAt = performance.now(); await loadStaticAssets(revision);
  const warmMs = Math.round(performance.now() - warmAt);
  assert(assetStats.diskHits === downloads && assetStats.downloads === 0, 'La segunda carga debe reutilizar toda la caché');
  const cache = await caches.open(ASSET_CACHE_PREFIX + revision), keys = await cache.keys();
  let cachedBytes = 0;
  for (const key of keys) cachedBytes += (await (await cache.match(key))!.blob()).size;
  assert(cachedBytes <= ASSET_CACHE_BYTES, 'La caché excedió el presupuesto');
  await cache.put(keys[0], new Response('corrupto'));
  reset(); await loadStaticAssets(revision);
  assert(assetStats.downloads === 1 && assetStats.diskHits === downloads - 1, 'No se reparó el recurso corrupto');
  reset(); await loadStaticAssets('revision-invalida');
  assert(textureTemplates.size === 0 && geometryTemplates.size === 0, 'Se aceptaron recursos de otra revisión');
  // Almacenamiento bloqueado: la carga desde red debe seguir funcionando.
  const descriptor = Object.getOwnPropertyDescriptor(window, 'caches');
  Object.defineProperty(window, 'caches', { configurable: true, get() { throw new Error('Sin permiso de almacenamiento'); } });
  try {
    reset(); await loadStaticAssets(revision);
    assert(assetStats.downloads === downloads && textureTemplates.size === expectedTextures.size && geometryTemplates.size === expectedGeometry.size, 'Falló la carga sin almacenamiento');
  } finally {
    if (descriptor) Object.defineProperty(window, 'caches', descriptor); else Reflect.deleteProperty(window, 'caches');
  }
  return { texturasIdenticas: textureCount, geometríasIdenticas: expectedGeometry.size, archivosUnicos: downloads,
    bytesCache: cachedBytes, preparaciónProceduralMs: proceduralMs, cargaFríaMs: coldMs, cargaCacheMs: warmMs,
    corrupción: 'reparada', revisiónObsoleta: 'rechazada', almacenamientoBloqueado: 'carga desde red correcta' };
}

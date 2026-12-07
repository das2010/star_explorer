import * as THREE from 'three';

export type TextureSet = THREE.Texture | Record<string, THREE.Texture>;
export const textureTemplates = new Map<string, TextureSet>();
export const geometryTemplates = new Map<string, THREE.BufferGeometry>();
export const assetStats = { generatedTextures: 0, textureHits: 0, generatedGeometry: 0, geometryHits: 0, diskHits: 0, downloads: 0, loaded: 0 };
const MAX_TEMPLATES = 256;

/** Cada consumidor conserva sus UV/filtros; Three comparte la Source (píxeles) y la subida compatible. */
export function cloneTextures<T extends TextureSet>(value: T): T {
  return (value instanceof THREE.Texture ? value.clone()
    : Object.fromEntries(Object.entries(value).map(([k, t]) => [k, t.clone()]))) as T;
}

export function staticTextures<T extends TextureSet>(key: string, generate: () => T): T {
  let template = textureTemplates.get(key);
  if (!template) {
    template = generate(); assetStats.generatedTextures++;
    if (textureTemplates.size < MAX_TEMPLATES) textureTemplates.set(key, template);
  } else assetStats.textureHits++;
  return cloneTextures(template) as T;
}

export function staticGeometry(key: string, generate: () => THREE.BufferGeometry): THREE.BufferGeometry {
  let template = geometryTemplates.get(key);
  if (!template) {
    template = generate(); assetStats.generatedGeometry++;
    if (geometryTemplates.size < MAX_TEMPLATES) geometryTemplates.set(key, template);
  } else assetStats.geometryHits++;
  // Las llamadas existentes aplican rotaciones, traslaciones y deformaciones a la geometría.
  return template.clone();
}

export interface AssetFile { path: string; bytes: number; sha256: string }
export interface TextureMeta {
  file: AssetFile; width: number; height: number; colorSpace: THREE.ColorSpace;
  wrapS: THREE.Wrapping; wrapT: THREE.Wrapping; magFilter: THREE.MagnificationTextureFilter;
  minFilter: THREE.MinificationTextureFilter; anisotropy: number; flipY: boolean;
  repeat: [number, number]; offset: [number, number]; center: [number, number]; rotation: number;
  generateMipmaps: boolean; premultiplyAlpha: boolean; unpackAlignment: number;
}
export interface GeometryArray { name: string; type: 'Float32Array' | 'Uint16Array' | 'Uint32Array'; itemSize: number; normalized: boolean; offset: number; length: number }
export interface GeometryMeta { file: AssetFile; arrays: GeometryArray[]; groups: { start: number; count: number; materialIndex?: number }[] }
export interface AssetManifest {
  schema: 1; revision: string;
  textures: Record<string, { single: boolean; maps: Record<string, TextureMeta> }>;
  geometries: Record<string, GeometryMeta>;
}

/** Sin cuantización: Float32 e índices originales, incluso grupos de materiales y normales. */
export function decodeGeometry(meta: GeometryMeta, buffer: ArrayBuffer): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  const types = { Float32Array, Uint16Array, Uint32Array };
  for (const a of meta.arrays) {
    const C = types[a.type];
    if (!C || a.offset < 0 || a.length < 0 || a.offset % C.BYTES_PER_ELEMENT || a.offset + a.length * C.BYTES_PER_ELEMENT > buffer.byteLength) throw new Error('Geometría estática inválida');
    const attribute = new THREE.BufferAttribute(new C(buffer, a.offset, a.length), a.itemSize, a.normalized);
    if (a.name === '$index') geometry.setIndex(attribute); else geometry.setAttribute(a.name, attribute);
  }
  if (!geometry.getAttribute('position')) throw new Error('Geometría sin posiciones');
  for (const g of meta.groups) geometry.addGroup(g.start, g.count, g.materialIndex);
  return geometry;
}

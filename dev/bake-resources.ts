import * as THREE from 'three';
import { buildShipExterior } from '../src/render/exterior.ts';
import { buildAlbatrosExterior } from '../src/render/albatros.ts';
import { buildHorneroExterior } from '../src/render/hornero.ts';
import { buildDepotModel } from '../src/render/depot.ts';
import { buildStationModel } from '../src/render/station.ts';
import { buildStationRoom } from '../src/render/stationRoom.ts';
import { makeMaterials as buildCockpitMaterials } from '../src/render/cockpit/materials.ts';
import { textureTemplates, geometryTemplates } from '../src/render/staticAssets.ts';
import type { GeometryArray } from '../src/render/staticAssets.ts';

function base64(bytes: Uint8Array) {
  let result = '';
  for (let i = 0; i < bytes.length; i += 32768) result += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(result);
}

const items: { kind: 'texture' | 'geometry'; key: string; slot?: string; single?: boolean }[] = [];
const api = {
  async run() {
    await document.fonts.ready;
    for (const [name, build] of [
      ['golondrina', buildShipExterior], ['albatros', buildAlbatrosExterior], ['hornero', buildHorneroExterior], ['depósito', buildDepotModel],
      ['estación umbral', () => buildStationModel('umbral')], ['estación selene', () => buildStationModel('selene')],
      ['sala umbral', () => buildStationRoom('umbral')], ['sala selene', () => buildStationRoom('selene')],
      ['cabina', buildCockpitMaterials],
    ] as const) {
      build(); console.info('RECURSOS ' + name); await new Promise(r => setTimeout(r, 0));
    }
    for (const [key, set] of textureTemplates) {
      const single = set instanceof THREE.Texture;
      for (const slot of Object.keys(single ? { texture: set } : set)) items.push({ kind: 'texture', key, slot, single });
    }
    for (const key of geometryTemplates.keys()) items.push({ kind: 'geometry', key });
    return items.length;
  },
  async asset(index: number) {
    const item = items[index];
    if (item.kind === 'texture') {
      const set = textureTemplates.get(item.key)!;
      const t = set instanceof THREE.Texture ? set : set[item.slot!];
      const canvas = t.image as HTMLCanvasElement;
      const url = canvas.toDataURL('image/png');
      const image = new Image(); image.src = url; await image.decode();
      const check = document.createElement('canvas'); check.width = canvas.width; check.height = canvas.height;
      const ctx = check.getContext('2d', { willReadFrequently: true })!; ctx.drawImage(image, 0, 0);
      const original = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
      const restored = ctx.getImageData(0, 0, check.width, check.height).data;
      if (original.some((value, i) => value !== restored[i])) throw new Error(`PNG alteró píxeles: ${item.key}/${item.slot}`);
      return { ...item, data: url.split(',')[1], meta: {
        width: canvas.width, height: canvas.height, colorSpace: t.colorSpace, wrapS: t.wrapS, wrapT: t.wrapT,
        magFilter: t.magFilter, minFilter: t.minFilter, anisotropy: t.anisotropy, flipY: t.flipY,
        repeat: t.repeat.toArray(), offset: t.offset.toArray(), center: t.center.toArray(), rotation: t.rotation,
        generateMipmaps: t.generateMipmaps, premultiplyAlpha: t.premultiplyAlpha, unpackAlignment: t.unpackAlignment,
      } };
    }
    const g = geometryTemplates.get(item.key)!;
    const attrs = Object.entries(g.attributes) as [string, THREE.BufferAttribute][];
    if (g.index) attrs.push(['$index', g.index]);
    let size = 0;
    const arrays: GeometryArray[] = attrs.map(([name, attr]) => {
      size = Math.ceil(size / 4) * 4;
      const offset = size; size += attr.array.byteLength;
      const type = attr.array.constructor.name as GeometryArray['type'];
      if (!['Float32Array', 'Uint16Array', 'Uint32Array'].includes(type)) throw new Error('Tipo de geometría no compatible');
      return { name, type, itemSize: attr.itemSize, normalized: attr.normalized, offset, length: attr.array.length };
    });
    const packed = new Uint8Array(size);
    attrs.forEach(([, a], i) => packed.set(new Uint8Array(a.array.buffer, a.array.byteOffset, a.array.byteLength), arrays[i].offset));
    return { ...item, data: base64(packed), meta: { arrays, groups: g.groups } };
  },
};
Object.assign(window, { __bake: api });

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { staticTextures, staticGeometry, decodeGeometry, geometryTemplates, textureTemplates } from '../src/render/staticAssets.ts';
import type { GeometryMeta, AssetFile } from '../src/render/staticAssets.ts';
import { cacheableFiles, verifiedBytes } from '../src/render/loadStaticAssets.ts';
import { microDetail } from '../src/render/exteriorFx.ts';

test('Recursos: comparten píxeles sin mezclar UV, color, filtros o disposición de consumidores', () => {
  let calls = 0;
  const make = () => { calls++; const t = new THREE.DataTexture(new Uint8Array([1, 2, 3, 255]), 1, 1); t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; return { map: t }; };
  const a = staticTextures('test:textures', make), b = staticTextures('test:textures', make);
  assert.equal(calls, 1); assert.notEqual(a.map, b.map); assert.equal(a.map.source, b.map.source);
  a.map.repeat.set(9, 7); a.map.offset.set(0.2, 0.3); a.map.colorSpace = THREE.NoColorSpace;
  assert.deepEqual(b.map.repeat.toArray(), [1, 1]); assert.deepEqual(b.map.offset.toArray(), [0, 0]);
  assert.equal(b.map.colorSpace, THREE.SRGBColorSpace); assert.equal(b.map.flipY, false);
  a.map.dispose(); assert.equal(b.map.image.data![0], 1);
  textureTemplates.delete('test:textures');
});

test('Recursos: las transformaciones de una geometría no alteran las siguientes copias', () => {
  let calls = 0;
  const make = () => { calls++; return new RoundedBoxGeometry(1, 2, 3, 2, 0.1); };
  const a = staticGeometry('test:geometry', make), expected = a.getAttribute('position').array.slice();
  a.translate(100, 200, 300);
  const b = staticGeometry('test:geometry', make);
  assert.equal(calls, 1); assert.deepEqual(b.getAttribute('position').array, expected);
  assert.equal(a.getAttribute('position').count, b.getAttribute('position').count);
  a.dispose(); b.dispose(); geometryTemplates.delete('test:geometry');
});

test('Recursos: geometría binaria conserva exactamente valores e índices y rechaza desbordamientos', () => {
  const buffer = new ArrayBuffer(40);
  const positions = new Float32Array(buffer, 0, 6); positions.set([0.123456789, -2.5, 999.125, 1, 2, 3]);
  const indices = new Uint16Array(buffer, 24, 3); indices.set([0, 1, 0]);
  const meta: GeometryMeta = { file: { path: '', bytes: 0, sha256: '' }, groups: [{ start: 0, count: 3, materialIndex: 2 }], arrays: [
    { name: 'position', type: 'Float32Array', itemSize: 3, normalized: false, offset: 0, length: 6 },
    { name: '$index', type: 'Uint16Array', itemSize: 1, normalized: false, offset: 24, length: 3 },
  ] };
  const g = decodeGeometry(meta, buffer);
  assert.deepEqual(g.getAttribute('position').array, positions); assert.deepEqual(g.index?.array, indices); assert.deepEqual(g.groups, meta.groups);
  assert.throws(() => decodeGeometry(meta, new ArrayBuffer(8)), /inválida/);
  g.dispose();
});

test('Caché persistente: presupuesto estricto, deduplicación y verificación de corrupción', async () => {
  const file = (path: string, bytes: number): AssetFile => ({ path, bytes, sha256: '' });
  assert.deepEqual([...cacheableFiles([file('a', 5), file('a', 5), file('large', 100), file('b', 4), file('c', 2)], 10)], ['a', 'b']);
  const blob = new Blob([new Uint8Array([1, 2, 3])]);
  const sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map(v => v.toString(16).padStart(2, '0')).join('');
  const good = { path: 'test', bytes: 3, sha256 };
  assert.deepEqual(new Uint8Array(await verifiedBytes(blob, good)), new Uint8Array([1, 2, 3]));
  await assert.rejects(verifiedBytes(blob, { ...good, bytes: 4 }), /Tamaño/);
  await assert.rejects(verifiedBytes(new Blob([new Uint8Array([3, 2, 1])]), good), /corrupto/);
});

test('Microrrelieve: mismo programa por modo, parámetros independientes y precisión original', () => {
  const a = new THREE.MeshStandardMaterial(), b = new THREE.MeshStandardMaterial(), c = new THREE.MeshStandardMaterial();
  microDetail(a, { mode: 1, freq: 260, amp: 0.05, near: 0.8, far: 5, rough: 0.6 });
  microDetail(b, { mode: 1, freq: 123.45678, amp: 0.04, near: 0.855, far: 9, rough: 0.5 });
  microDetail(c, { mode: 2, freq: 260, amp: 0.05 });
  assert.equal(a.customProgramCacheKey(), b.customProgramCacheKey()); assert.notEqual(a.customProgramCacheKey(), c.customProgramCacheKey());
  const shader = () => ({ uniforms: {}, vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '#include <common>\n#include <normal_fragment_maps>\n#include <roughnessmap_fragment>' } as THREE.WebGLProgramParametersWithUniforms);
  const sa = shader(), sb = shader();
  a.onBeforeCompile(sa, {} as THREE.WebGLRenderer); b.onBeforeCompile(sb, {} as THREE.WebGLRenderer);
  assert.equal(sa.fragmentShader, sb.fragmentShader); assert.equal(sa.vertexShader, sb.vertexShader);
  const ua = sa.uniforms as Record<string, THREE.IUniform>, ub = sb.uniforms as Record<string, THREE.IUniform>;
  assert.deepEqual(ua.uMicroShape.value.toArray(), [260, 0.000192, 0.8, 5]);
  assert.deepEqual(ub.uMicroShape.value.toArray(), [123.457, 0.000324, 0.85, 9]);
  assert.notEqual(ua.uMicroShape, ub.uMicroShape);
  assert.match(sa.fragmentShader, /#if 1 == 0/); // sin ramas dinámicas por modo
  a.dispose(); b.dispose(); c.dispose();
});

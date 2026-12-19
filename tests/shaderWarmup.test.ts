import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { shaderSelection, compileSelection, compileCapture } from '../src/render/shaderWarmup.ts';

test('Precarga: respeta visibilidad y capas sin recortar por la capa del padre ni mover objetos', () => {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  camera.layers.set(1);
  const geometry = new THREE.BoxGeometry(), material = new THREE.MeshStandardMaterial();
  const cockpit = new THREE.Group(), room = new THREE.Group();
  room.visible = false;
  const visible = new THREE.Mesh(geometry, material), hidden = visible.clone(), outside = visible.clone();
  visible.layers.set(1); hidden.layers.set(1); outside.layers.set(0);
  cockpit.add(visible, outside); room.add(hidden); scene.add(cockpit, room, new THREE.DirectionalLight());
  const selected = shaderSelection([scene, cockpit], camera);
  assert.equal(selected.children.length, 1);
  const copy = selected.children[0] as THREE.Mesh;
  assert.notEqual(copy, visible);
  assert.equal(copy.geometry, geometry); assert.equal(copy.material, material);
  assert.equal(visible.parent, cockpit); assert.equal(hidden.parent, room);
  assert.equal(room.visible, false); assert.equal(camera.layers.mask, 2);
  geometry.dispose(); material.dispose();
});

test('Precarga: sólo incluye efectos ocultos cuando sus raíces se piden explícitamente', () => {
  const camera = new THREE.PerspectiveCamera(), effects = new THREE.Group(), room = new THREE.Group();
  effects.visible = room.visible = false;
  const geometry = new THREE.BufferGeometry(), material = new THREE.PointsMaterial();
  const particles = new THREE.Points(geometry, material); particles.visible = false;
  effects.add(particles); room.add(particles.clone());
  assert.equal(shaderSelection([effects], camera).children.length, 0);
  const selection = shaderSelection([effects], camera, true);
  assert.equal(selection.children.length, 1);
  assert.equal((selection.children[0] as THREE.Points).isPoints, true);
  assert.equal(particles.parent, effects); assert.equal(effects.visible, false);
  geometry.dispose(); material.dispose();
});

test('Precarga: conserva instancing, mapas y materiales múltiples para elegir los programas reales', () => {
  const geometry = new THREE.BoxGeometry(), materials = [new THREE.MeshStandardMaterial(), new THREE.MeshBasicMaterial()];
  const mesh = new THREE.InstancedMesh(geometry, materials, 2);
  mesh.setColorAt(0, new THREE.Color('red'));
  const copy = shaderSelection([mesh], new THREE.PerspectiveCamera()).children[0] as THREE.InstancedMesh;
  assert.equal(copy.isInstancedMesh, true); assert.equal(copy.count, 2);
  assert.equal(copy.geometry, geometry); assert.equal(copy.material, materials);
  assert.deepEqual(copy.instanceColor?.array, mesh.instanceColor?.array);
  geometry.dispose(); materials.forEach(m => m.dispose());
});

test('Precarga: espera la compilación paralela y usa la escena real como fuente de luces', async () => {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const mesh = new THREE.Mesh(); scene.add(mesh, new THREE.DirectionalLight());
  let ready = false, complete = false;
  const material = mesh.material as THREE.Material;
  const renderer = {
    compile(selection: THREE.Object3D, actualCamera: THREE.Camera, lights: THREE.Scene) {
      assert.equal(lights, scene); assert.equal(actualCamera, camera);
      assert.equal(selection.children.length, 1);
      return new Set([material]);
    },
    properties: { get: (m: THREE.Material) => ({ currentProgram: { isReady: () => { assert.equal(m, material); return ready; } } }) },
  } as unknown as THREE.WebGLRenderer;
  const pending = compileSelection(renderer, scene, camera).then(() => { complete = true; });
  await new Promise(r => setTimeout(r, 30)); assert.equal(complete, false);
  ready = true; await pending; assert.equal(complete, true);
  mesh.geometry.dispose(); material.dispose();
});

test('Precarga: una compilación fallida restaura destino, cara y mip, y libera el destino temporal', async () => {
  const previous = new THREE.WebGLCubeRenderTarget(8), scene = new THREE.Scene();
  const mesh = new THREE.Mesh(); scene.add(mesh);
  let target: THREE.WebGLRenderTarget | null = previous, face = 3, mip = 2, disposed = false;
  const renderer = {
    getRenderTarget: () => target, getActiveCubeFace: () => face, getActiveMipmapLevel: () => mip,
    setRenderTarget(t: THREE.WebGLRenderTarget | null, f = 0, m = 0) { target = t; face = f; mip = m; },
    compile() {
      assert.notEqual(target, previous);
      target!.addEventListener('dispose', () => { disposed = true; });
      throw new Error('compile failed');
    },
  } as unknown as THREE.WebGLRenderer;
  await assert.rejects(compileCapture(renderer, scene, new THREE.PerspectiveCamera()), /compile failed/);
  assert.equal(target, previous); assert.equal(face, 3); assert.equal(mip, 2); assert.equal(disposed, true);
  previous.dispose(); mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose();
});

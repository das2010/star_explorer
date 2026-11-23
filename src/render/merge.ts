// Fusión de geometría estática por material (rendimiento: menos llamadas de dibujo en todas las pasadas).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Fusiona por material todas las mallas estáticas bajo root (menos los subárboles de keep, que se animan): cientos de
 * llamadas de dibujo pasan a unas pocas decenas, en la pasada principal y en la de sombras.
 */
/** Todo con índices: las primitivas indexadas conservan sus vértices compartidos (la GPU reutiliza los ya
 *  transformados) y las que no tienen índice reciben uno trivial; así se pueden fusionar juntas. Desindexar todo
 *  triplicaba los vértices a transformar en cada pasada (cabina, espejos, interior visto desde afuera). */
export function indexed(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  if (!geo.index) { const n = geo.attributes.position.count, idx = new Uint32Array(n); for (let i = 0; i < n; i++) idx[i] = i; geo.setIndex(new THREE.BufferAttribute(idx, 1)); }
  return geo;
}

export function mergeStatic(root: THREE.Object3D, keep: Set<THREE.Object3D>) {
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert();
  const groups = new Map<string, { mat: THREE.Material; geos: THREE.BufferGeometry[]; src: THREE.Mesh }>();
  const victims: THREE.Mesh[] = [];
  const kept = (o: THREE.Object3D) => { for (let n: THREE.Object3D | null = o; n && n !== root; n = n.parent) if (keep.has(n)) return true; return false; };
  root.traverse(o => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || Array.isArray(m.material) || kept(m) || (m as unknown as { isInstancedMesh?: boolean }).isInstancedMesh) return;
    const geo = indexed(m.geometry.clone().applyMatrix4(inv.clone().multiply(m.matrixWorld)));
    for (const k of Object.keys(geo.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') geo.deleteAttribute(k);
    if (!geo.attributes.normal) geo.computeVertexNormals();
    if (!geo.attributes.uv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2));
    geo.morphAttributes = {};
    const key = `${m.material.uuid}|${m.castShadow}|${m.receiveShadow}|${m.renderOrder}|${m.layers.mask}`;
    (groups.get(key) ?? groups.set(key, { mat: m.material, geos: [], src: m }).get(key)!).geos.push(geo);
    victims.push(m);
  });
  for (const v of victims) v.parent?.remove(v);
  for (const { mat, geos, src } of groups.values()) {
    const merged = mergeGeometries(geos, false);
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = src.castShadow; mesh.receiveShadow = src.receiveShadow; mesh.renderOrder = src.renderOrder; mesh.layers.mask = src.layers.mask;
    root.add(mesh);
  }
}


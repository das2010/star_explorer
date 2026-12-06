import * as THREE from 'three';

type Drawable = THREE.Mesh | THREE.Points | THREE.Line | THREE.Sprite;

/** Mismo formato y tamaño que la captura definitiva: evita compilar primero sin mapa de entorno. */
export function blackEnvironment(renderer: THREE.WebGLRenderer, pmrem: THREE.PMREMGenerator): THREE.WebGLRenderTarget {
  const cube = new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType });
  const empty = new THREE.Scene(); empty.background = new THREE.Color(0x000000);
  try {
    new THREE.CubeCamera(0.05, 1, cube).update(renderer, empty);
    return pmrem.fromCubemap(cube.texture);
  } finally { cube.dispose(); }
}

/** Selección para compileAsync: Three recorre también hijos ocultos y no filtra las capas de las mallas.
 * Las copias no contienen hijos ni cambian los padres, materiales o geometrías de la escena real.
 * No se recorta por frustum: girar la cámara no debe descubrir programas sin preparar. */
export function shaderSelection(roots: THREE.Object3D[], camera: THREE.Camera, includeHidden = false): THREE.Group {
  const selection = new THREE.Group(), seen = new Set<THREE.Object3D>();
  const add = (o: THREE.Object3D) => {
    const mesh = o as Drawable;
    if (seen.has(o) || !o.layers.test(camera.layers) || !mesh.material) return;
    seen.add(o);
    const copy = o.clone(false) as Drawable;
    copy.material = mesh.material;
    // clone(false) conserva el material y la geometría; no duplicar recursos de GPU.
    selection.add(copy);
  };
  for (const root of roots) {
    if (includeHidden) root.traverse(add); else root.traverseVisible(add);
  }
  return selection;
}

/** Las luces y el entorno vienen de la escena real, las mallas sólo de la selección explícita. */
export async function compileSelection(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera,
  roots: THREE.Object3D[] = [scene], includeHidden = false): Promise<void> {
  const selection = shaderSelection(roots, camera, includeHidden);
  if (selection.children.length) await renderer.compileAsync(selection, camera, scene);
}

/** Compila para una captura lineal sin dejar el destino de render cambiado si falla. */
export async function compileCapture(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): Promise<void> {
  const target = renderer.getRenderTarget(), face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
  const scratch = new THREE.WebGLRenderTarget(128, 128, { type: THREE.HalfFloatType });
  try {
    renderer.setRenderTarget(scratch);
    await compileSelection(renderer, scene, camera);
  } finally {
    renderer.setRenderTarget(target, face, mip);
    scratch.dispose();
  }
}

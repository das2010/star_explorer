// Receptáculo normalizado de llenado (ship/service.ts): la misma pieza en todas las naves, para un solo efector en el
// brazo de las estaciones. De la superficie hacia afuera: brida abulonada, columna, placa de asiento con el anillo guía
// biselado (centra la boca del efector), anillo de color del fluido (azul LH₂, ocre N₂H₄), el acople de rotura seca en
// el centro con su tapa guardapolvo y dos marcas blancas de alineación de roll (que la cámara del efector pone a 12).
import * as THREE from 'three';
import { roundedBoxGeometry } from './staticGeometry.ts';
import { STANDOFF, type Fluid, type FillPort } from '../ship/service.ts';

let mats: Record<string, THREE.Material> | null = null;
const M = () => mats ??= {
  dark: new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.55, metalness: 0.7 }),
  alu: new THREE.MeshStandardMaterial({ color: 0xb8bcc2, roughness: 0.35, metalness: 0.9 }),
  lh2: new THREE.MeshStandardMaterial({ color: 0x1c4084, roughness: 0.5, metalness: 0.1 }),
  n2h4: new THREE.MeshStandardMaterial({ color: 0xc08a1e, roughness: 0.5, metalness: 0.1 }),
  white: new THREE.MeshStandardMaterial({ color: 0xe8e8e4, roughness: 0.6, metalness: 0 }),
  // cinta retrorreflectiva: devuelve la luz hacia la fuente (el foco junto a la cámara del efector); se aproxima con un
  // brillo propio tenue, que es lo que ve una cámara con el foco al lado
  tape: new THREE.MeshStandardMaterial({ color: 0x2a5cc4, emissive: 0x0c2a66, emissiveIntensity: 0.6, roughness: 0.4, metalness: 0 }),
};

/** Receptáculo con la cara de asiento en y = 0, la normal hacia +Y y la base a −standoff (sobre la superficie). */
export function fillReceptacle(fluid: Fluid, standoff = STANDOFF): THREE.Group {
  const m = M(), g = new THREE.Group(); g.name = `receptaculo-${fluid}`;
  const at = (geo: THREE.BufferGeometry, mat: THREE.Material, y: number) => { const o = new THREE.Mesh(geo, mat); o.position.y = y; g.add(o); return o; };
  at(new THREE.CylinderGeometry(0.36, 0.38, 0.05, 24), m.dark, -standoff + 0.025);                     // brida
  for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2, b = at(new THREE.CylinderGeometry(0.025, 0.025, 0.04, 6), m.alu, -standoff + 0.065); b.position.x = Math.cos(a) * 0.31; b.position.z = Math.sin(a) * 0.31; }
  at(new THREE.CylinderGeometry(0.2, 0.24, standoff - 0.1, 20), m.alu, -standoff / 2 - 0.0);           // columna
  at(new THREE.CylinderGeometry(0.42, 0.46, 0.08, 32), m.dark, -0.04);                                // placa de asiento
  at(new THREE.CylinderGeometry(0.46, 0.42, 0.05, 32, 1, true), m.alu, 0.02);                         // anillo guía biselado
  const band = at(new THREE.TorusGeometry(0.3, 0.022, 6, 32), m[fluid], 0.004); band.rotation.x = Math.PI / 2;
  at(new THREE.CylinderGeometry(0.075, 0.09, 0.1, 16), m.alu, 0.05);                                  // acople de rotura seca
  at(new THREE.CylinderGeometry(0.082, 0.082, 0.03, 16), m[fluid], 0.11);                             // tapa guardapolvo
  for (const s of [1, -1]) { const t = new THREE.Mesh(roundedBoxGeometry(0.03, 0.006, 0.09, 1, 0.003), m.white); t.position.set(0, 0.003, s * 0.19); g.add(t); }
  return g;
}

/** Coloca un receptáculo en su puerto (marco de la nave) y lo agrega a `parent`. */
export function placeReceptacle(parent: THREE.Object3D, port: FillPort): THREE.Group {
  const g = fillReceptacle(port.fluid, port.standoff), n = new THREE.Vector3(...port.n);
  g.position.set(...port.p);
  g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n);
  parent.add(g); return g;
}

/** Acople de LH₂ sobre la placa de agarre de un tanque desmontable (cara en y = 0, normal +Y): al lado del perno, hacia
 *  la dirección local `side` (unitaria, en el plano de la placa). */
export function gripCoupler(side: THREE.Vector3): THREE.Group {
  const m = M(), g = new THREE.Group();
  const c = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.09, 0.11, 16), m.alu); c.position.copy(side).multiplyScalar(0.2).setY(0.055); g.add(c);
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.082, 0.03, 16), m.tape); cap.position.copy(c.position).setY(0.125); g.add(cap);
  // anillo de identificación: cinta retrorreflectiva azul ancha sobre la placa (a la sombra la ilumina el foco del
  // efector; por eso se ve aunque la placa quede oscura) y su borde en relieve
  const tape = new THREE.Mesh(new THREE.RingGeometry(0.29, 0.39, 40), m.tape); tape.rotation.x = -Math.PI / 2; tape.position.y = 0.003; g.add(tape);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.395, 0.016, 6, 40), m.lh2); ring.rotation.x = Math.PI / 2; ring.position.y = 0.006; g.add(ring);
  return g;
}

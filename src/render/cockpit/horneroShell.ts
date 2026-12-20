// Cabina de la Hornero: cubierta de vuelo de inspiración orbitador. Comparte con la Golondrina las pantallas, los mandos,
// las consolas y el asiento (mismas posiciones: el juego y las consolas HTML dependen de ellas); acá va lo propio:
// ocho vidrios planos (seis en fila al frente y dos cenitales), cada uno en un marco grueso y redondeado de color crema,
// y el casco interior, que es la MISMA cáscara convexa del morro exterior (render/hornero.ts) vista desde adentro: las
// ventanas y los pies salen de render/cabinWindows.ts, así interior y exterior coinciden por construcción.
// Marco de la cabina: origen en los ojos, +X adelante, +Y izquierda, +Z arriba, metros.
import * as THREE from 'three';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import type { Reflector } from 'three/addons/objects/Reflector.js';
import type { CockpitMaterials } from './materials.ts';
import type { SweepOpts } from './structure.ts';
import { filletPath, castNode } from './structure.ts';
import { paneReflector } from './glass.ts';
import type { ShellCtx } from './albatrosShell.ts';
import { horneroWindowCorners, horneroFeetAt } from '../cabinWindows.ts';

type V = THREE.Vector3;
const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const towardEye = (p: V) => p.clone().multiplyScalar(-1).normalize();

/** Vidrios en el orden de horneroWindowCorners: 0 centro, 1 diagonal, 2 lateral, 3 cenital (babor); 4–7 estribor. */
const PANES = () => horneroWindowCorners();
const CENTER = [0, 4], DIAG = [1, 5], SIDE = [2, 6], ROOF = [3, 7];

/** Normal hacia afuera de un vidrio (lejos de los ojos). */
function outward(p: V[]): V {
  const n = new THREE.Vector3().crossVectors(p[1].clone().sub(p[0]), p[3].clone().sub(p[0])).normalize();
  const c = p.reduce((a, q) => a.add(q), V3(0, 0, 0)).multiplyScalar(1 / p.length);
  return n.dot(c) < 0 ? n.negate() : n;
}

/** Tonos crema y gris de la cubierta de vuelo (los materiales son propios de cada cabina armada). */
export function horneroTones(M: CockpitMaterials) {
  M.frame.color.setRGB(0.86, 0.84, 0.78);
  M.panel.color.setRGB(0.8, 0.78, 0.72);
  M.composite.color.setRGB(0.86, 0.85, 0.8);
  M.metal.color.setRGB(0.66, 0.66, 0.64);
}

/** Vidrios y sus capas (polvo en los del frente, escarcha y manchas en todos) y los espejos del tablero en el par central. */
export function horneroGlass(ctx: ShellCtx, fx: { dust: THREE.Material; frost: THREE.Material; smudge: THREE.Material; smudgeTex: THREE.Texture }, uvFront: [number, number, number, number]) {
  const { g, M } = ctx;
  const P = PANES();
  const quad = (q: V[], mat: THREE.Material, inset: number, order: number, uv: [number, number, number, number] = [0, 0, 1, 1]) => {
    const n = outward(q);
    const pts = q.map(p => p.clone().addScaledVector(n, -inset));
    // orden de los vértices: la cara mira hacia afuera, como los vidrios de la Golondrina
    const tri = new THREE.Vector3().crossVectors(pts[1].clone().sub(pts[0]), pts[2].clone().sub(pts[0])).dot(n) > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
    const [u0, v0, u1, v1] = uv, uvs = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(tri.flatMap(i => [pts[i].x, pts[i].y, pts[i].z]), 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(tri.flatMap(i => uvs[i]), 2));
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, mat); m.renderOrder = order; m.raycast = () => {}; g.add(m); return m;
  };
  const uvOf = (i: number): [number, number, number, number] => CENTER.includes(i) ? (i === 0 ? [uvFront[0], uvFront[1], uvFront[2] / 2, uvFront[3]] : [uvFront[2] / 2, uvFront[1], uvFront[2], uvFront[3]])
    : DIAG.includes(i) ? [0.62, i === 1 ? 0.5 : 0, 1, i === 1 ? 1 : 0.5] : SIDE.includes(i) ? [i === 2 ? 0 : 0.31, 0.62, i === 2 ? 0.31 : 0.62, 1] : [0.15, 0.3, 0.55, 0.62];
  P.forEach((q, i) => {
    quad(q, M.glass, 0, 5);
    quad(q, fx.frost, 0.008, 6);
    quad(q, fx.smudge, 0.0045, 6, uvOf(i));
    if (!ROOF.includes(i)) quad(q, fx.dust, 0.004, 6);
  });
  // espejos del tablero: los dos vidrios centrales (la consola se refleja en ellos con su paralaje real)
  const mirrors = CENTER.map(i => paneReflector(P[i], [448, 384], fx.smudgeTex, uvOf(i)) as Reflector);
  for (const m of mirrors) g.add(m);
  return { mirrorFront: mirrors[0], mirrors };
}

/**
 * Marcos: cada vidrio en su marco crema, grueso y de esquinas redondeadas (como las ventanas de una cubierta de vuelo),
 * y el anillo estructural que sube por los parantes entre el par central y los diagonales y cruza sobre el par central
 * (sobre él van las luces de posición y las tapas de servicio, como en la Golondrina). Devuelve ese anillo.
 */
export function horneroFrames(ctx: ShellCtx) {
  const { M, add, bolts, member } = ctx;
  const P = PANES();
  P.forEach((q, i) => {
    const n = outward(q), roof = ROOF.includes(i);
    // base derecha (ex × ey = zin): el marco se extruye hacia los ojos
    const zin = n.clone().negate(), ex = q[1].clone().sub(q[0]).normalize(), ey = new THREE.Vector3().crossVectors(zin, ex).normalize();
    const o = q[0].clone();
    const to2 = (p: V) => new THREE.Vector2(p.clone().sub(o).dot(ex), p.clone().sub(o).dot(ey));
    let poly = q.map(to2);
    // sentido antihorario en el plano
    let area = 0; for (let k = 0; k < poly.length; k++) { const a = poly[k], b = poly[(k + 1) % poly.length]; area += a.x * b.y - b.x * a.y; }
    if (area < 0) poly = poly.reverse();
    // corrimiento de los lados (positivo: hacia afuera del polígono)
    const offset = (pts: THREE.Vector2[], d: number) => pts.map((_, k) => {
      const a = pts[(k + pts.length - 1) % pts.length], b = pts[k], c = pts[(k + 1) % pts.length];
      const n1 = new THREE.Vector2(b.y - a.y, a.x - b.x).normalize(), n2 = new THREE.Vector2(c.y - b.y, b.x - c.x).normalize();
      const m = n1.clone().add(n2).normalize(), cos = m.dot(n1);
      return b.clone().addScaledVector(m, d / Math.max(0.3, cos));
    });
    const outer = offset(poly, roof ? 0.07 : 0.06), inner = offset(poly, -0.008);
    const R = roof ? 0.06 : 0.05;
    const shape = new THREE.Shape(); outer.forEach((p, k) => k ? shape.lineTo(p.x, p.y) : shape.moveTo(p.x, p.y)); shape.closePath();
    // abertura de esquinas redondeadas (el vidrio sigue siendo el polígono: el marco tapa sus esquinas)
    const hole = new THREE.Path();
    inner.forEach((b, k) => {
      const a = inner[(k + inner.length - 1) % inner.length], c = inner[(k + 1) % inner.length];
      const r = Math.min(R, b.distanceTo(a) * 0.45, b.distanceTo(c) * 0.45);
      const p0 = b.clone().add(a.clone().sub(b).normalize().multiplyScalar(r)), p1 = b.clone().add(c.clone().sub(b).normalize().multiplyScalar(r));
      if (k === 0) hole.moveTo(p0.x, p0.y); else hole.lineTo(p0.x, p0.y);
      hole.quadraticCurveTo(b.x, b.y, p1.x, p1.y);
    });
    hole.closePath(); shape.holes.push(hole);
    const depth = roof ? 0.05 : 0.055;
    const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.007, bevelSegments: 3, curveSegments: 8 });
    // UV en metros (la granulación de la pintura conserva su escala)
    { const pa = geo.attributes.position as THREE.BufferAttribute, ua = geo.attributes.uv as THREE.BufferAttribute; for (let k = 0; k < pa.count; k++) ua.setXY(k, pa.getX(k) * 2, (pa.getY(k) + pa.getZ(k)) * 2); }
    const m = new THREE.Mesh(geo, M.frame);
    // el marco arranca 4 mm por dentro del vidrio y crece hacia los ojos
    m.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(ex, ey, zin));
    m.position.copy(o).addScaledVector(zin, 0.004);
    add(m);
    // tornillos en las esquinas del marco, sobre la cara que mira a la cabina
    const face = o.clone().addScaledVector(zin, 0.004 + depth + 0.008);
    for (const p of offset(poly, roof ? 0.035 : 0.03)) bolts.push({ p: face.clone().addScaledVector(ex, p.x).addScaledVector(ey, p.y), n: zin.clone() });
  });
  // anillo estructural: parante entre el par central y el diagonal de babor → sobre el par central → el de estribor
  const mullion = (s: number) => {
    const a = P[s > 0 ? 0 : 4], b = P[s > 0 ? 1 : 5];
    const bot = a[s > 0 ? 1 : 0].clone().add(b[s > 0 ? 0 : 1]).multiplyScalar(0.5), top = a[s > 0 ? 2 : 3].clone().add(b[s > 0 ? 3 : 2]).multiplyScalar(0.5);
    return { bot, top };
  };
  const L = mullion(1), Rr = mullion(-1), apex = V3(0.69, 0, 0.37);
  const arch = filletPath([L.bot.clone().add(V3(0, 0, -0.06)), L.top, apex, Rr.top, Rr.bot.clone().add(V3(0, 0, -0.06))], [0, 0.12, 0.5, 0.12, 0]);
  const archOpts: SweepOpts = { width: () => 0.1, depth: () => 0.075, inward: towardEye, innerRatio: 0.64, groove: true, seams: { every: 0.3, bolts } };
  member(arch, archOpts);
  for (const p of [L.top, Rr.top]) add(new THREE.Mesh(castNode(p, towardEye(p), 0.075, 0.5), M.metal));
  return { arch, archOpts, apex };
}

/** Casco interior: la cáscara convexa del morro (ventanas + pies) sin los vidrios, vista desde adentro. El techo (las
 *  caras que miran hacia abajo, alrededor de las cenitales) lleva `roofMat`: paneles de interruptores retroiluminados. */
export function horneroHull(ctx: ShellCtx, roofMat?: THREE.Material) {
  const { M, add } = ctx;
  const P = PANES(), feet = horneroFeetAt(V3(0, 0, 0));
  const hull = new ConvexGeometry([...P.flat(), ...feet]);
  const planes = P.map(p => { const n = outward(p); return { p, n, d: n.dot(p[0]) }; });
  const inPane = (c: V) => planes.some(({ p, n, d }) => {
    if (Math.abs(n.dot(c) - d) > 0.02) return false;
    let sgn = 0;
    for (let i = 0; i < p.length; i++) { const e = p[(i + 1) % p.length].clone().sub(p[i]), s = Math.sign(new THREE.Vector3().crossVectors(e, c.clone().sub(p[i])).dot(n)); if (s === 0) continue; if (sgn && s !== sgn) return false; sgn = s; }
    return true;
  });
  const pos = hull.attributes.position as THREE.BufferAttribute;
  const wall: number[] = [], floor: number[] = [], roof: number[] = [];
  for (let i = 0; i < pos.count; i += 3) {
    const t = [0, 1, 2].map(j => V3(pos.getX(i + j), pos.getY(i + j), pos.getZ(i + j)));
    const c = t[0].clone().add(t[1]).add(t[2]).multiplyScalar(1 / 3);
    if (inPane(c)) continue;
    // hacia adentro: orden invertido y 6 mm hacia el centro de la cabina (los marcos asoman sobre la piel)
    const n = new THREE.Vector3().crossVectors(t[1].clone().sub(t[0]), t[2].clone().sub(t[0])).normalize();
    const q = [t[0], t[2], t[1]].map(v => v.clone().addScaledVector(n, -0.006));
    (n.z < -0.9 ? floor : roofMat && n.z > 0.55 && c.z > 0.3 ? roof : wall).push(...q.flatMap(v => [v.x, v.y, v.z]));
  }
  const mk = (arr: number[], mat: THREE.Material) => {
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3)); geo.computeVertexNormals();
    const uv = new Float32Array((arr.length / 3) * 2); for (let i = 0; i < arr.length / 3; i++) { uv[i * 2] = arr[i * 3 + 1] * 2; uv[i * 2 + 1] = (arr[i * 3] + arr[i * 3 + 2]) * 2; }
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    add(new THREE.Mesh(geo, mat), false, true);
  };
  mk(wall, M.panel); mk(floor, M.metalDark);
  if (roofMat) mk(roof, roofMat);
}

/** Puntos del parabrisas para la luz que entra por él y el parasol: arriba, el borde alto del par central; abajo, su pie. */
export function horneroWindshieldRefs() {
  const P = PANES();
  const top = P[0][3].clone().add(P[4][2]).multiplyScalar(0.5), base = P[0][0].clone().add(P[4][1]).multiplyScalar(0.5);
  return { top, base };
}

/** Altura del techo de la cabina sobre el eje (entre las ventanas cenitales) en x: el plano del techo menos el marco. */
export const horneroRoofZ = (x: number) => 0.36 + 0.27 * (0.69 - x) + 0.08 * 0.38 - 0.04;

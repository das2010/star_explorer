// Cabina de la Hornero: vidrios, marcos y casco interior (el tablero está en horneroDeck.ts). Siete vidrios planos (un
// parabrisas central de una pieza, dos diagonales, dos laterales y dos cenitales), cada uno en un marco grafito de
// esquinas redondeadas con un filete metálico, y el casco interior, que es la MISMA cáscara convexa del morro exterior (render/hornero.ts) vista desde adentro: las
// ventanas y los pies salen de render/cabinWindows.ts, así interior y exterior coinciden por construcción.
// Marco de la cabina: origen en los ojos, +X adelante, +Y izquierda, +Z arriba, metros.
import * as THREE from 'three';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import type { Reflector } from 'three/addons/objects/Reflector.js';
import type { CockpitMaterials } from './materials.ts';
import { paneReflector } from './glass.ts';
import type { ShellCtx } from './albatrosShell.ts';
import { horneroWindowCorners, horneroFeetAt, HORN_SPINE } from '../cabinWindows.ts';

type V = THREE.Vector3;
const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Vidrios en el orden de horneroWindowCorners: 0 centro; 1 diagonal, 2 lateral, 3 cenital (babor); 4–6 estribor. */
const PANES = () => horneroWindowCorners();
const CENTER = 0, DIAG = [1, 4], SIDE = [2, 5], ROOF = [3, 6];

/** Normal hacia afuera de un vidrio (lejos de los ojos). */
function outward(p: V[]): V {
  const n = new THREE.Vector3().crossVectors(p[1].clone().sub(p[0]), p[3].clone().sub(p[0])).normalize();
  const c = p.reduce((a, q) => a.add(q), V3(0, 0, 0)).multiplyScalar(1 / p.length);
  return n.dot(c) < 0 ? n.negate() : n;
}

/** Tonos grafito de la cubierta de vuelo (los materiales son propios de cada cabina armada). */
export function horneroTones(M: CockpitMaterials) {
  M.frame.color.setRGB(0.3, 0.33, 0.37);
  M.panel.color.setRGB(0.42, 0.43, 0.46);
  M.composite.color.setRGB(0.7, 0.71, 0.74);
  M.metal.color.setRGB(0.4, 0.41, 0.43);
  M.leather.color.setRGB(0.47, 0.54, 0.65);
  M.matteBlack.color.setRGB(0.5, 0.5, 0.52);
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
  const uvOf = (i: number): [number, number, number, number] => i === CENTER ? uvFront
    : DIAG.includes(i) ? [0.62, i === 1 ? 0.5 : 0, 1, i === 1 ? 1 : 0.5] : SIDE.includes(i) ? [i === 2 ? 0 : 0.31, 0.62, i === 2 ? 0.31 : 0.62, 1] : [0.15, 0.3, 0.55, 0.62];
  P.forEach((q, i) => {
    quad(q, M.glass, 0, 5);
    quad(q, fx.frost, 0.008, 6);
    quad(q, fx.smudge, 0.0045, 6, uvOf(i));
    if (!ROOF.includes(i)) quad(q, fx.dust, 0.004, 6);
  });
  // espejo del tablero: el parabrisas central (la consola se refleja en él con su paralaje real)
  const mirrorFront = paneReflector(P[CENTER], [768, 384], fx.smudgeTex, uvFront) as Reflector;
  g.add(mirrorFront);
  return { mirrorFront, mirrors: [mirrorFront] };
}

/** Marcos: cada vidrio en su marco grafito de esquinas redondeadas, con un filete metálico alrededor de la abertura. */
export function horneroFrames(ctx: ShellCtx) {
  const { M, add, bolts } = ctx;
  const trim = M.withEnv(new THREE.MeshStandardMaterial({ color: 0x8a8f96, roughness: 0.34, metalness: 0.85 }), 1.0);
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
    const outer = offset(poly, roof ? 0.05 : 0.06), inner = offset(poly, -0.008);
    const R = roof ? 0.06 : i === CENTER ? 0.1 : 0.07;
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
    const face = o.clone().addScaledVector(zin, 0.004 + depth + 0.008);
    // filete metálico sobre el canto de la abertura
    { const pts = hole.getSpacedPoints(120).slice(0, -1).map(p => face.clone().addScaledVector(ex, p.x).addScaledVector(ey, p.y).addScaledVector(zin, -0.003));
      add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 240, 0.0028, 6, true), trim), false, true); }
    // tornillos en las esquinas del marco, sobre la cara que mira a la cabina
    for (const p of offset(poly, roof ? 0.03 : 0.038)) bolts.push({ p: face.clone().addScaledVector(ex, p.x).addScaledVector(ey, p.y), n: zin.clone() });
  });
}

/** Casco interior: la cáscara convexa del morro (ventanas + pies) sin los vidrios, vista desde adentro. */
export function horneroHull(ctx: ShellCtx) {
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
  const wall: number[] = [], floor: number[] = [];
  for (let i = 0; i < pos.count; i += 3) {
    const t = [0, 1, 2].map(j => V3(pos.getX(i + j), pos.getY(i + j), pos.getZ(i + j)));
    const c = t[0].clone().add(t[1]).add(t[2]).multiplyScalar(1 / 3);
    if (inPane(c)) continue;
    // hacia adentro: orden invertido y 6 mm hacia el centro de la cabina (los marcos asoman sobre la piel)
    const n = new THREE.Vector3().crossVectors(t[1].clone().sub(t[0]), t[2].clone().sub(t[0])).normalize();
    const q = [t[0], t[2], t[1]].map(v => v.clone().addScaledVector(n, -0.006));
    (n.z < -0.9 ? floor : wall).push(...q.flatMap(v => [v.x, v.y, v.z]));
  }
  const mk = (arr: number[], mat: THREE.Material) => {
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3)); geo.computeVertexNormals();
    const uv = new Float32Array((arr.length / 3) * 2); for (let i = 0; i < arr.length / 3; i++) { uv[i * 2] = arr[i * 3 + 1] * 2; uv[i * 2 + 1] = (arr[i * 3] + arr[i * 3 + 2]) * 2; }
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    add(new THREE.Mesh(geo, mat), false, true);
  };
  mk(wall, M.panel); mk(floor, M.matteBlack);
}

/** Puntos del parabrisas para la luz que entra por él y el parasol: arriba, su borde alto; abajo, su pie. */
export function horneroWindshieldRefs() {
  const P = PANES();
  const top = P[CENTER][3].clone().add(P[CENTER][2]).multiplyScalar(0.5), base = P[CENTER][0].clone().add(P[CENTER][1]).multiplyScalar(0.5);
  return { top, base };
}

/** Altura de la piel del techo sobre el eje (entre las ventanas cenitales) en x. */
export const horneroRoofZ = (x: number) => 0.36 + 0.27 * (0.69 - x) - 0.08 * (HORN_SPINE - 0.38) - 0.006;

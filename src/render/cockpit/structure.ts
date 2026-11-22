// Estructura de la cabina: miembros continuos barridos a lo largo de trayectorias con radios de acuerdo,
// sección trapezoidal biselada que se afina con la altura, nodos fundidos en los encuentros y cartelas de refuerzo.
import * as THREE from 'three';

type V = THREE.Vector3;

/** Polilínea con radios de acuerdo en los vértices interiores (rectas + cuadráticas tangentes). */
export function filletPath(pts: V[], radii: number[]): THREE.CurvePath<V> {
  const path = new THREE.CurvePath<V>();
  let cur = pts[0].clone();
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i];
    if (i === pts.length - 1) { path.add(new THREE.LineCurve3(cur, p.clone())); break; }
    const prev = pts[i - 1], next = pts[i + 1];
    const r = radii[i] ?? 0;
    const dIn = prev.distanceTo(p), dOut = next.distanceTo(p);
    const cut = Math.min(r, dIn * 0.45, dOut * 0.45);
    const a = p.clone().add(prev.clone().sub(p).setLength(cut));
    const b = p.clone().add(next.clone().sub(p).setLength(cut));
    if (cur.distanceTo(a) > 1e-4) path.add(new THREE.LineCurve3(cur, a));
    if (cut > 1e-4) path.add(new THREE.QuadraticBezierCurve3(a, p.clone(), b));
    cur = b;
  }
  return path;
}

export interface SweepOpts {
  /** Ancho de la cara visible (del lado del vidrio) en función de la posición. */
  width: (p: V, u: number) => number;
  /** Profundidad de la sección (hacia el interior). */
  depth: (p: V, u: number) => number;
  /** Dirección "hacia el interior de la cabina" en cada punto. */
  inward: (p: V) => V;
  /** Ancho relativo de la cara interior (sección trapezoidal). */
  innerRatio?: number;
}

/** Perfil trapezoidal con esquinas redondeadas, antihorario en (s, q): s = lateral, q = hacia el interior. */
function profile(w: number, d: number, ratio: number): [number, number][] {
  const corners: [number, number][] = [[-w / 2, 0], [w / 2, 0], [w * ratio / 2, d], [-w * ratio / 2, d]];
  const rc = Math.min(w, d) * 0.3;
  const out: [number, number][] = [];
  for (let i = 0; i < 4; i++) {
    const p = corners[i], a = corners[(i + 3) % 4], b = corners[(i + 1) % 4];
    const ta = Math.hypot(a[0] - p[0], a[1] - p[1]), tb = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const pa: [number, number] = [p[0] + (a[0] - p[0]) * rc / ta, p[1] + (a[1] - p[1]) * rc / ta];
    const pb: [number, number] = [p[0] + (b[0] - p[0]) * rc / tb, p[1] + (b[1] - p[1]) * rc / tb];
    for (let k = 0; k <= 3; k++) {
      const t = k / 3, s = 1 - t;
      out.push([s * s * pa[0] + 2 * s * t * p[0] + t * t * pb[0], s * s * pa[1] + 2 * s * t * p[1] + t * t * pb[1]]);
    }
  }
  return out;
}

/** Miembro estructural continuo: barrido del perfil a lo largo de la trayectoria, con tapas en los extremos. */
export function sweepMember(path: THREE.CurvePath<V>, o: SweepOpts): THREE.BufferGeometry {
  const L = path.getLength();
  const n = Math.max(8, Math.ceil(L * 90));
  const ratio = o.innerRatio ?? 0.72;
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  let ringSize = 0;
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    const p = path.getPointAt(u), T = path.getTangentAt(u).normalize();
    const inw = o.inward(p);
    const N = inw.clone().sub(T.clone().multiplyScalar(inw.dot(T))).normalize();
    const B = new THREE.Vector3().crossVectors(T, N).normalize();
    const prof = profile(o.width(p, u), o.depth(p, u), ratio);
    ringSize = prof.length;
    prof.forEach(([s, q], j) => {
      pos.push(p.x + B.x * s + N.x * q, p.y + B.y * s + N.y * q, p.z + B.z * s + N.z * q);
      uv.push(u * L * 3, j / prof.length);
    });
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < ringSize; j++) {
    const a = i * ringSize + j, b = i * ringSize + (j + 1) % ringSize, c = (i + 1) * ringSize + (j + 1) % ringSize, d = (i + 1) * ringSize + j;
    idx.push(a, c, b, a, d, c);
  }
  // tapas
  for (const [ring, flip] of [[0, true], [n, false]] as [number, boolean][]) {
    const base = ring * ringSize;
    let cx = 0, cy = 0, cz = 0;
    for (let j = 0; j < ringSize; j++) { cx += pos[(base + j) * 3]; cy += pos[(base + j) * 3 + 1]; cz += pos[(base + j) * 3 + 2]; }
    const ci = pos.length / 3;
    pos.push(cx / ringSize, cy / ringSize, cz / ringSize); uv.push(0, 0);
    for (let j = 0; j < ringSize; j++) {
      const a = base + j, b = base + (j + 1) % ringSize;
      if (flip) idx.push(ci, a, b); else idx.push(ci, b, a);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Nodo fundido: elipsoide achatado hacia el interior que envuelve los extremos de los miembros que se encuentran. */
export function castNode(center: V, inward: V, radius: number, flat = 0.6): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, 28, 18);
  const z = inward.clone().normalize();
  const x = new THREE.Vector3().crossVectors(Math.abs(z.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0), z).normalize();
  const y = new THREE.Vector3().crossVectors(z, x);
  const m = new THREE.Matrix4().makeBasis(x.multiplyScalar(radius), y.multiplyScalar(radius), z.multiplyScalar(radius * flat));
  m.setPosition(center);
  g.applyMatrix4(m);
  g.computeVertexNormals();
  return g;
}

/**
 * Cartela de refuerzo entre dos miembros que parten de una esquina: placa con borde cóncavo (curva de acuerdo),
 * apoyada sobre la cara interior. Devuelve la geometría y tres puntos para remaches.
 */
export function gusset(corner: V, dirA: V, dirB: V, inward: V, len: number, offset: number, thick = 0.008) {
  const s = new THREE.Shape();
  s.moveTo(0, 0); s.lineTo(1, 0);
  s.quadraticCurveTo(0.22, 0.22, 0, 1);
  s.lineTo(0, 0);
  const g = new THREE.ExtrudeGeometry(s, { depth: thick / len, bevelEnabled: true, bevelThickness: 0.002 / len, bevelSize: 0.003 / len, bevelSegments: 2, curveSegments: 16 });
  const a = dirA.clone().normalize().multiplyScalar(len), b = dirB.clone().normalize().multiplyScalar(len);
  const z = inward.clone().normalize().multiplyScalar(len);
  const m = new THREE.Matrix4().makeBasis(a, b, z);
  m.setPosition(corner.clone().add(inward.clone().normalize().multiplyScalar(offset)));
  g.applyMatrix4(m);
  g.computeVertexNormals();
  const top = inward.clone().normalize().multiplyScalar(offset + thick + 0.0015);
  const rivets = [[0.42, 0.12], [0.12, 0.42], [0.3, 0.3]].map(([u, v]) => corner.clone().add(dirA.clone().normalize().multiplyScalar(len * u)).add(dirB.clone().normalize().multiplyScalar(len * v)).add(top));
  return { geo: g, rivets };
}

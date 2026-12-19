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
  /** Canal central en la cara interior (perfil extruido de aluminio: dos aristas más que captan la luz). */
  groove?: boolean;
  /** Juntas entre tramos de chapa cada `every` metros (un surco fino y oscuro) y tornillería a cada lado de la junta. */
  seams?: { every: number; bolts?: { p: V; n: V }[] };
}

/** Punto, tangente y ejes de la sección de un miembro en la abscisa u (0…1): para montar piezas sobre su cara interior. */
export function memberFrame(path: THREE.CurvePath<V>, o: SweepOpts, u: number) {
  const p = path.getPointAt(u), T = path.getTangentAt(u).normalize();
  const inw = o.inward(p);
  const N = inw.clone().sub(T.clone().multiplyScalar(inw.dot(T))).normalize();
  const B = new THREE.Vector3().crossVectors(T, N).normalize();
  return { p, T, N, B, w: o.width(p, u), d: o.depth(p, u), inner: o.width(p, u) * (o.innerRatio ?? 0.72) };
}

/** Punto del perfil: posición (s, q), normal 2D hacia afuera y "tono" (desgaste de arista, oclusión junto al vidrio). */
interface ProfPt { s: number; q: number; ns: number; nq: number; tone: number }

/** Perfil trapezoidal con biseles redondeados, antihorario en (s, q): s = lateral, q = hacia el interior.
 *  Las normales son analíticas: las caras quedan planas y sólo el bisel gira (aristas nítidas que captan la luz). */
function profile(w: number, d: number, ratio: number, groove = false): ProfPt[] {
  const corners: [number, number][] = [[-w / 2, 0], [w / 2, 0], [w * ratio / 2, d], [-w * ratio / 2, d]];
  const rc = Math.min(w, d) * 0.22;
  const out: ProfPt[] = [];
  /** Canal de la cara interior (de +s a −s): paredes a 45°, fondo plano y oscuro; vértices duplicados en las aristas. */
  const addGroove = () => {
    const gw = w * ratio * 0.26, gd = Math.min(0.005, d * 0.08), h = Math.SQRT1_2;
    const a = gw / 2, b = gw / 2 - gd;
    const pts: [number, number, number, number, number][] = [
      [a, d, 0, 1, 1.12], [a, d, -h, h, 1.05], [b, d - gd, -h, h, 0.62], [b, d - gd, 0, 1, 0.5],
      [-b, d - gd, 0, 1, 0.5], [-b, d - gd, h, h, 0.62], [-a, d, h, h, 1.05], [-a, d, 0, 1, 1.12],
    ];
    for (const [s, q, ns, nq, tone] of pts) out.push({ s, q, ns, nq, tone });
  };
  const edgeN = (a: [number, number], b: [number, number]): [number, number] => { const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy); return [dy / l, -dx / l]; };
  for (let i = 0; i < 4; i++) {
    const p = corners[i], a = corners[(i + 3) % 4], b = corners[(i + 1) % 4];
    const ta = Math.hypot(a[0] - p[0], a[1] - p[1]), tb = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const pa: [number, number] = [p[0] + (a[0] - p[0]) * rc / ta, p[1] + (a[1] - p[1]) * rc / ta];
    const pb: [number, number] = [p[0] + (b[0] - p[0]) * rc / tb, p[1] + (b[1] - p[1]) * rc / tb];
    const nA = edgeN(a, p), nB = edgeN(p, b);
    for (let k = 0; k <= 3; k++) {
      const t = k / 3, s = 1 - t;
      let ns = nA[0] * s + nB[0] * t, nq = nA[1] * s + nB[1] * t; const l = Math.hypot(ns, nq); ns /= l; nq /= l;
      // arista: la pintura se gasta y asoma el metal (más claro); las aristas del lado del vidrio, a la sombra del sello
      const edge = Math.sin(Math.PI * t);
      const glassSide = i < 2 ? 0.82 : 1;
      out.push({ s: s * s * pa[0] + 2 * s * t * p[0] + t * t * pb[0], q: s * s * pa[1] + 2 * s * t * p[1] + t * t * pb[1], ns, nq, tone: glassSide * (1 + 0.45 * edge * (i < 2 ? 0.5 : 1)) * (1 - 0.74 * THREE.MathUtils.smoothstep(Math.abs(ns), 0.7, 0.95)) });   // los flancos (miran al vidrio vecino) llevan la pintura oscura del canal del sello: al sol no forman un filete claro
    }
    if (i === 2 && groove) addGroove();
  }
  return out;
}

/** Miembro estructural continuo: barrido del perfil a lo largo de la trayectoria, con tapas en los extremos.
 *  Lleva colores por vértice (aristas gastadas, mugre junto a los nodos) para el material `frame`. */
export function sweepMember(path: THREE.CurvePath<V>, o: SweepOpts): THREE.BufferGeometry {
  const L = path.getLength();
  const n = Math.max(8, Math.ceil(L * 90));
  const ratio = o.innerRatio ?? 0.72;
  const pos: number[] = [], nor: number[] = [], col: number[] = [], uv: number[] = [], idx: number[] = [];
  let ringSize = 0;
  const rings: { p: V; T: V; B: V; N: V; prof: ProfPt[] }[] = [];
  // abscisas de los anillos: uniformes, más tres por junta (centro hundido y dos bordes a ±1,2 mm) para que el surco
  // sea una línea fina y nítida; antes la junta era un anillo oscurecido y el color se corría ~1 cm a cada lado
  // (los tramos parecían almohadones)
  const S = o.seams?.every ?? 0, GAP = 0.0012;
  const seamAt: number[] = [];
  if (S > 0) for (let k = 1; k * S < L - 0.1; k++) if (k * S > 0.1) seamAt.push(k * S);
  const us: { u: number; seam: boolean }[] = [];
  for (let i = 0; i <= n; i++) { const s = i / n * L; if (!seamAt.some(z => Math.abs(s - z) < GAP * 2)) us.push({ u: i / n, seam: false }); }
  for (const z of seamAt) us.push({ u: (z - GAP) / L, seam: false }, { u: z / L, seam: true }, { u: (z + GAP) / L, seam: false });
  us.sort((a, b) => a.u - b.u);
  for (const { u, seam } of us) {
    const p = path.getPointAt(u), T = path.getTangentAt(u).normalize();
    const inw = o.inward(p);
    const N = inw.clone().sub(T.clone().multiplyScalar(inw.dot(T))).normalize();
    const B = new THREE.Vector3().crossVectors(T, N).normalize();
    const w = o.width(p, u), d = o.depth(p, u);
    const prof = profile(w, d, ratio, !!o.groove);
    ringSize = prof.length;
    rings.push({ p, T, B, N, prof });
    // oclusión de contacto hacia los extremos (encuentros con los nodos y la visera): corta y leve
    const ends = Math.min(1, Math.min(u * L, (1 - u) * L) / 0.06);
    const grime = 0.88 + 0.12 * ends;
    // junta entre tramos: el anillo central se hunde 1,5 mm y se oscurece; a cada lado, dos tornillos
    if (seam && o.seams!.bolts) for (const dl of [-0.022, 0.022]) for (const ss of [-1, 1]) {
      const sOff = ss * w * ratio * 0.19;
      o.seams!.bolts.push({ p: p.clone().addScaledVector(T, dl).addScaledVector(B, sOff).addScaledVector(N, d + 0.0006), n: N.clone() });
    }
    // coordenada v por longitud de arco del perfil (en la misma escala que u): la pintura conserva su grano en los flancos
    let cum = 0;
    prof.forEach(({ s, q, ns, nq, tone }, j) => {
      if (j > 0) cum += Math.hypot(s - prof[j - 1].s, q - prof[j - 1].q);
      const ss = seam ? s * (1 - 0.0015 / Math.max(0.01, w / 2)) : s, qq = seam ? q - 0.0015 * (q / Math.max(1e-3, d)) : q;
      pos.push(p.x + B.x * ss + N.x * qq, p.y + B.y * ss + N.y * qq, p.z + B.z * ss + N.z * qq);
      nor.push(B.x * ns + N.x * nq, B.y * ns + N.y * nq, B.z * ns + N.z * nq);
      const c = Math.min(1.4, tone * grime * (seam ? 0.3 : 1));
      col.push(c, c, c);
      uv.push(u * L * 3, cum * 3);
    });
  }
  const nr = rings.length - 1;
  for (let i = 0; i < nr; i++) for (let j = 0; j < ringSize; j++) {
    const a = i * ringSize + j, b = i * ringSize + (j + 1) % ringSize, c = (i + 1) * ringSize + (j + 1) % ringSize, d = (i + 1) * ringSize + j;
    idx.push(a, c, b, a, d, c);
  }
  // tapas: vértices propios con la normal del extremo
  for (const [ri, flip] of [[0, true], [nr, false]] as [number, boolean][]) {
    const R = rings[ri], nT = R.T.clone().multiplyScalar(flip ? -1 : 1);
    const base = pos.length / 3;
    let cx = 0, cy = 0, cz = 0;
    for (const { s, q } of R.prof) {
      const x = R.p.x + R.B.x * s + R.N.x * q, y = R.p.y + R.B.y * s + R.N.y * q, z = R.p.z + R.B.z * s + R.N.z * q;
      pos.push(x, y, z); nor.push(nT.x, nT.y, nT.z); col.push(0.7, 0.7, 0.7); uv.push(0, 0);
      cx += x; cy += y; cz += z;
    }
    const ci = pos.length / 3;
    pos.push(cx / ringSize, cy / ringSize, cz / ringSize); nor.push(nT.x, nT.y, nT.z); col.push(0.7, 0.7, 0.7); uv.push(0, 0);
    for (let j = 0; j < ringSize; j++) {
      const a = base + j, b = base + (j + 1) % ringSize;
      if (flip) idx.push(ci, a, b); else idx.push(ci, b, a);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** Sello de caucho a lo largo de un miembro, del lado del vidrio: asoma unos milímetros a cada lado del marco. */
export function sealMember(path: THREE.CurvePath<V>, o: SweepOpts, lip = 0.007, thick = 0.005): THREE.BufferGeometry {
  return sweepMember(path, { width: (p, u) => o.width(p, u) + 2 * lip, depth: () => thick, inward: o.inward, innerRatio: 0.9 });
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

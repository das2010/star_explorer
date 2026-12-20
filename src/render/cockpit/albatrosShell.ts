// Cabina de la Albatros: bóveda en arco y tablero envolvente. Comparte con la Golondrina las pantallas, los mandos, las
// consolas y el asiento (mismas posiciones: el juego y las consolas HTML dependen de ellas); acá va lo propio: vidrios
// curvos, marcos que siguen la bóveda, casco interior, visera en medialuna con alas que abrazan las consolas laterales,
// teclas retroiluminadas en ámbar y el marco octogonal de la pantalla táctica.
// Marco de la cabina: origen en los ojos, +X adelante, +Y izquierda, +Z arriba, metros.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { Reflector } from 'three/addons/objects/Reflector.js';
import type { CockpitMaterials } from './materials.ts';
import type { Lamp } from './model.ts';
import type { SweepOpts } from './structure.ts';
import { castNode } from './structure.ts';
import { paneReflector } from './glass.ts';
import { CANOPY, canopyGrid, canopyFrames, paneGeometry, rayHit, dirAzEl, shellF, section, type Pane } from './albatrosCanopy.ts';

type V = THREE.Vector3;
const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const D2R = Math.PI / 180;

export interface ShellCtx {
  g: THREE.Group;
  M: CockpitMaterials;
  bolts: { p: V; n: V }[];
  add: (o: THREE.Object3D, cast?: boolean, recv?: boolean) => THREE.Object3D;
  ao: (center: V, r: V, u: V, n: V, w: number, h: number, k?: number, lift?: number) => THREE.Mesh;
  lamps: Map<string, Lamp>;
  member: (path: THREE.CurvePath<V>, o: SweepOpts, mat?: THREE.Material, seal?: boolean) => THREE.Object3D;
}

/** Curva suave por una polilínea densa (los miembros barridos piden una CurvePath). */
const curve = (pts: V[]) => { const p = new THREE.CurvePath<V>(); p.add(new THREE.CatmullRomCurve3(pts, false, 'centripetal')); return p; };
const towardEye = (p: V) => p.clone().multiplyScalar(-1).normalize();

/** Tono grafito de la Albatros: los materiales son propios de cada cabina armada, así que se oscurecen sin tocar la otra. */
export function albatrosTones(M: CockpitMaterials) {
  M.frame.color.setRGB(0.5, 0.52, 0.56);
  M.metal.color.setRGB(0.55, 0.57, 0.6);
  M.panel.color.setRGB(0.62, 0.64, 0.68);
  M.composite.color.setRGB(0.82, 0.84, 0.88);
}

/** Vidrios curvos y sus capas (polvo, escarcha, manchas) y el espejo del tablero en el parabrisas. */
export function albatrosGlass(ctx: ShellCtx, fx: { dust: THREE.Material; frost: THREE.Material; smudge: THREE.Material; smudgeTex: THREE.Texture }, uvFront: [number, number, number, number]) {
  const { g, M } = ctx;
  const grid = canopyGrid({ nFront: 64, nA: 96 });
  const panes: Pane[] = ['front', 'side', 'roof'];
  const uvRect: Record<Pane, [number, number, number, number]> = { front: uvFront, side: [0.62, 0, 1, 1], roof: [0.15, 0.3, 0.55, 0.62] };
  const remap = (geo: THREE.BufferGeometry, r: [number, number, number, number]) => {
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, r[0] + uv.getX(i) * (r[2] - r[0]), r[1] + uv.getY(i) * (r[3] - r[1]));
    return geo;
  };
  const mesh = (geo: THREE.BufferGeometry, mat: THREE.Material, order: number) => { const m = new THREE.Mesh(geo, mat); m.renderOrder = order; m.raycast = () => {}; g.add(m); return m; };
  for (const k of panes) {
    mesh(paneGeometry(k, grid[k]), M.glass, 5);
    mesh(paneGeometry(k, grid[k], 0.008), fx.frost, 6);
    mesh(remap(paneGeometry(k, grid[k], 0.0045), uvRect[k]), fx.smudge, 6);
    if (k !== 'roof') mesh(paneGeometry(k, grid[k], 0.004), fx.dust, 6);
  }
  // espejo del tablero: el plano de la cuerda baja del parabrisas (por dentro del vidrio curvo, donde se ve la consola
  // reflejada). Sólo el delantero: los laterales curvos no tienen un plano que valga, y es un espejo menos por cuadro
  const at = (az: number, el: number) => rayHit(dirAzEl(az * D2R, el * D2R));
  const mirrorFront = paneReflector([at(-40, -24), at(40, -24), at(34, 12), at(-34, 12)], [768, 384], fx.smudgeTex, uvFront, 0.02);
  g.add(mirrorFront);
  return { mirrorFront, mirrors: [mirrorFront] as Reflector[] };
}

/** Marcos: arco del parabrisas, arco del techo, rieles, umbrales, nervio central y nodos fundidos. Devuelve el arco
 *  (las luces de posición y las tapas de servicio se montan sobre él como en la Golondrina). */
export function albatrosFrames(ctx: ShellCtx) {
  const { M, bolts, member, add } = ctx;
  const F = canopyFrames();
  // el arco baja hasta perderse bajo la visera (lo que queda más abajo está dentro de la consola)
  const archPts = F.arch.filter(p => p.z > CANOPY.z0 - 0.02);
  const arch = curve(archPts);
  const taper = (p: V, base: number, top: number) => top + (base - top) * THREE.MathUtils.clamp((0.42 - p.z) / 0.82, 0, 1);
  const archOpts: SweepOpts = { width: p => taper(p, 0.14, 0.1), depth: p => taper(p, 0.1, 0.075), inward: towardEye, innerRatio: 0.62, groove: true, seams: { every: 0.32, bolts } };
  member(arch, archOpts);
  const roofIn = (p: V) => V3(0.15, 0, -0.1).sub(p).normalize();
  const roofArch = curve(F.roofArch);
  member(roofArch, { width: () => 0.09, depth: () => 0.075, inward: roofIn, innerRatio: 0.64, groove: true, seams: { every: 0.34, bolts } });
  const sideIn = (p: V) => V3(p.x * 0.6, 0, 0.05).sub(p).normalize();
  for (const pts of [...F.rails, ...F.sills]) member(curve(pts), { width: () => 0.072, depth: () => 0.062, inward: sideIn, innerRatio: 0.66, groove: true, seams: { every: 0.3, bolts } });
  member(curve(F.spine), { width: () => 0.05, depth: () => 0.046, inward: roofIn }, M.metalDark, false);
  // nodos fundidos en los encuentros (arco ↔ rieles y umbrales, arco del techo ↔ rieles, umbrales y nervio)
  const nodes: [V, number][] = [[F.apex, 0.062], [F.spine[0], 0.058]];
  for (const r of F.rails) nodes.push([r[0], 0.082], [r[r.length - 1], 0.09]);
  for (const s of F.sills) nodes.push([s[0], 0.08], [s[s.length - 1], 0.092]);
  for (const [p, r] of nodes) add(new THREE.Mesh(castNode(p, towardEye(p), r, 0.5), M.metal));
  return { arch, archOpts, apex: F.apex, spineZ: (x: number) => CANOPY.z0 + section(x).H };
}

/** Casco interior: la piel opaca de la bóveda (umbrales, techo trasero) y las paredes a plomo bajo el ecuador. */
export function albatrosHull(ctx: ShellCtx) {
  const { g, M, add } = ctx;
  const grid = canopyGrid({ nFront: 64, nA: 96 });   // la misma grilla que los vidrios: los bordes encajan sin dientes
  const skin = new THREE.Mesh(paneGeometry('hull', grid.hull), M.panel);
  add(skin, false, true);
  // paredes bajo el ecuador, siguiendo la planta (la parte de proa queda dentro de la consola)
  const zs = [CANOPY.z0 - 0.66, CANOPY.z0 + 0.002];
  for (const s of [1, -1]) {
    const pos: number[] = [], uv: number[] = [];
    const xs: number[] = []; for (let x = CANOPY.xb; x <= 0.8; x += 0.05) xs.push(x);
    for (let i = 0; i < xs.length - 1; i++) {
      const y0 = s * section(xs[i]).Y, y1 = s * section(xs[i + 1]).Y;
      const q = [[xs[i], y0, zs[0]], [xs[i + 1], y1, zs[0]], [xs[i + 1], y1, zs[1]], [xs[i], y0, zs[1]]];
      const tri = s > 0 ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3];
      for (const t of tri) { pos.push(...q[t]); uv.push(q[t][0] * 2, q[t][2] * 2); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.computeVertexNormals();
    add(new THREE.Mesh(geo, M.panel), false, true);
  }
  void g;
}

/** Planta del labio de la visera: recta al centro (sobre las pantallas) y en arco hacia atrás en las alas. */
const R_WING = 0.45, Y_STRAIGHT = 0.5, Y_WING = 0.86;
export function lipPoint(y: number): V {
  const a = Math.abs(y), d = Math.max(0, a - Y_STRAIGHT);
  const x = 0.63 - (R_WING - Math.sqrt(Math.max(0, R_WING * R_WING - d * d)));
  const z = -0.30 + 0.07 * (d / (Y_WING - Y_STRAIGHT)) ** 2;
  return V3(x, y, z);
}
/** Altura del escritorio lateral en y (cara superior inclinada hacia el piloto). */
const deskZ = (y: number) => -0.37 + 0.36 * (Math.abs(y) - 0.63);

/**
 * Visera en medialuna y alas del tablero: la cara superior va del labio al pie del vidrio curvo; en las alas el labio
 * se curva hacia atrás y sube, y bajo él una banda inclinada hacia el piloto lleva dos filas de teclas en ámbar.
 */
export function albatrosHood(ctx: ShellCtx) {
  const { g, M, add, bolts, lamps } = ctx;
  const slope = V3(1, 0, -0.192).normalize();
  /** Del labio hacia proa hasta casi tocar el vidrio. */
  const front = (p: V) => { let a = 0, b = 1.2; for (let i = 0; i < 30; i++) { const m = (a + b) / 2; if (shellF(p.clone().addScaledVector(slope, m)) < 0.97) a = m; else b = m; } return p.clone().addScaledVector(slope, a); };
  const NY = 72, NT = 10;
  const ys: number[] = []; for (let i = 0; i <= NY; i++) ys.push(-Y_WING + 2 * Y_WING * i / NY);
  // cara superior (flocado antirreflejo)
  {
    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    for (const y of ys) { const l = lipPoint(y), f = front(l); for (let j = 0; j <= NT; j++) { const p = l.clone().lerp(f, j / NT); pos.push(p.x, p.y, p.z); uv.push(p.y * 2, p.x * 2); } }
    for (let i = 0; i < NY; i++) for (let j = 0; j < NT; j++) { const a = i * (NT + 1) + j, b = a + NT + 1; idx.push(a, a + 1, b, b, a + 1, b + 1); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx);
    geo.computeVertexNormals();
    if ((geo.attributes.normal as THREE.BufferAttribute).getZ(Math.floor(pos.length / 6)) < 0) { idx.reverse(); geo.setIndex(idx); geo.computeVertexNormals(); }
    add(new THREE.Mesh(geo, M.matteBlack));
  }
  // labio: rollo forrado en cuero a todo lo largo y reborde de aluminio debajo
  {
    const pts = ys.filter((_, i) => i % 3 === 0).map(y => lipPoint(y).add(V3(-0.004, 0, 0.012)));
    add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 96, 0.013, 12), M.leather));
    const trim = ys.filter((_, i) => i % 3 === 0).map(y => lipPoint(y).add(V3(-0.006, 0, -0.006)));
    add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(trim), 96, 0.0055, 8), M.aluminum));
  }
  // alas: banda del labio al escritorio, inclinada hacia el piloto
  const keyA = new THREE.MeshBasicMaterial({ color: 0x000000, toneMapped: false });
  const keyB = new THREE.MeshBasicMaterial({ color: 0x000000, toneMapped: false });
  lamps.set('alb_keysA', { id: 'alb_keysA', mat: keyA, color: new THREE.Color(1.0, 0.62, 0.22), on: false, blink: false, pos: V3(0.55, 0.7, -0.3), powIdle: 0.85 });
  lamps.set('alb_keysB', { id: 'alb_keysB', mat: keyB, color: new THREE.Color(1.0, 0.55, 0.18), on: false, blink: false, pos: V3(0.55, -0.7, -0.3), powIdle: 0.22 });
  const capMat = new THREE.MeshStandardMaterial({ color: 0x0b0c0e, roughness: 0.2, metalness: 0.2 });
  for (const s of [1, -1]) {
    const y0 = 0.555, NW = 18;
    const top = (y: number) => lipPoint(s * y).add(V3(-0.006, 0, -0.012));
    const bot = (y: number) => { const l = lipPoint(s * y); return V3(l.x - 0.035, s * y, deskZ(y) + 0.004); };
    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    for (let i = 0; i <= NW; i++) { const y = y0 + (Y_WING - y0) * i / NW; for (const p of [top(y), bot(y)]) { pos.push(p.x, p.y, p.z); uv.push(p.y * 2, p.z * 2); } }
    for (let i = 0; i < NW; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx);
    geo.computeVertexNormals();
    const n0 = new THREE.Vector3().fromBufferAttribute(geo.attributes.normal as THREE.BufferAttribute, NW);
    if (n0.dot(V3(pos[NW * 3], pos[NW * 3 + 1], pos[NW * 3 + 2]).negate()) < 0) { idx.reverse(); geo.setIndex(idx); geo.computeVertexNormals(); }
    add(new THREE.Mesh(geo, M.composite));
    // tapa del extremo del ala (del labio a la cara superior y al escritorio)
    {
      const l = lipPoint(s * Y_WING), f = front(l), b = bot(Y_WING);
      const cap = new THREE.BufferGeometry();
      const q = [l, f, V3(f.x, f.y, deskZ(Y_WING)), b];
      // las dos caras (se ve desde el asiento y, por el vidrio lateral, desde afuera)
      cap.setAttribute('position', new THREE.Float32BufferAttribute([0, 1, 2, 0, 2, 3, 0, 2, 1, 0, 3, 2].flatMap(i => [q[i].x, q[i].y, q[i].z]), 3));
      cap.computeVertexNormals();
      add(new THREE.Mesh(cap, M.composite));
    }
    // dos filas de teclas: cada una con su tapa de vidrio negro y la leyenda retroiluminada (fila de arriba encendida,
    // fila de abajo en reposo), y una junta hundida a lo largo de la banda
    const keysY = [0.6, 0.632, 0.664, 0.696, 0.728, 0.76, 0.792];
    for (const [row, v] of [[0, 0.36], [1, 0.7]] as [number, number][]) {
      keysY.forEach((y, i) => {
        if (row === 0 && i === keysY.length - 1) return;
        const t = top(y), b = bot(y), c = t.clone().lerp(b, v);
        const du = t.clone().sub(b).normalize();
        const dr = top(y + 0.01).sub(top(y - 0.01)).normalize().multiplyScalar(-s);   // derecha del piloto
        const n = new THREE.Vector3().crossVectors(dr, du).normalize();
        if (n.dot(c.clone().negate()) < 0) n.negate();
        const r = new THREE.Vector3().crossVectors(du, n).normalize();
        const cap = new THREE.Mesh(new RoundedBoxGeometry(0.024, 0.015, 0.004, 2, 0.0015), capMat);
        cap.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(r, du, n)); cap.position.copy(c).addScaledVector(n, 0.002); add(cap);
        const leg = new THREE.Mesh(new THREE.PlaneGeometry(0.018, 0.008), (row === 0) !== (i % 3 === 2) ? keyA : keyB);
        leg.quaternion.copy(cap.quaternion); leg.position.copy(c).addScaledVector(n, 0.0042); leg.raycast = () => {}; g.add(leg);
      });
    }
    { const y = 0.7, t = top(y), b = bot(y), c = t.clone().lerp(b, 0.53); bolts.push({ p: c.clone().add(V3(-0.004, 0, 0)), n: towardEye(c) }); }
  }
  return { lip: lipPoint };
}

/** Marco octogonal de la pantalla táctica (el centro del tablero, como el de la imagen de referencia). */
export function octagonBezel(ctx: ShellCtx, c: V, r: V, u: V, n: V, w: number, h: number) {
  const { M, add, bolts } = ctx;
  const ow = w + 0.06, oh = h + 0.02, ch = 0.026;
  const sh = new THREE.Shape();
  const pts: [number, number][] = [[-ow / 2 + ch, -oh / 2], [ow / 2 - ch, -oh / 2], [ow / 2, -oh / 2 + ch], [ow / 2, oh / 2 - ch], [ow / 2 - ch, oh / 2], [-ow / 2 + ch, oh / 2], [-ow / 2, oh / 2 - ch], [-ow / 2, -oh / 2 + ch]];
  sh.moveTo(...pts[0]); for (const p of pts.slice(1)) sh.lineTo(...p); sh.closePath();
  const iw = w + 0.012, ih = h + 0.012;
  const hole = new THREE.Path(); hole.moveTo(-iw / 2, -ih / 2); hole.lineTo(-iw / 2, ih / 2); hole.lineTo(iw / 2, ih / 2); hole.lineTo(iw / 2, -ih / 2); hole.closePath();
  sh.holes.push(hole);
  // aro anodizado grafito, apenas más claro que el tablero, con bisel que capta la luz del panel
  const geo = new THREE.ExtrudeGeometry(sh, { depth: 0.008, bevelEnabled: true, bevelThickness: 0.0025, bevelSize: 0.003, bevelSegments: 2, curveSegments: 1 });
  const mat = M.withEnv(new THREE.MeshStandardMaterial({ color: 0x3b3f46, roughness: 0.42, metalness: 0.6, normalMap: M.metalDark.normalMap, normalScale: new THREE.Vector2(0.2, 0.2) }), 1.0);
  const m = new THREE.Mesh(geo, mat);
  m.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(r, u, n)); m.position.copy(c).addScaledVector(n, 0.002);
  add(m);
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) bolts.push({ p: c.clone().addScaledVector(r, sx * (ow / 2 - 0.016)).addScaledVector(u, sy * (oh / 2 - 0.012)).addScaledVector(n, 0.0128), n: n.clone() });
}

/** Puntos del parabrisas para la luz que entra por él y el parasol (arriba: el ápice del arco; abajo: el pie). */
export function albatrosWindshieldRefs() {
  const F = canopyFrames();
  return { top: F.apex.clone(), base: rayHit(dirAzEl(0, -22 * D2R)) };
}

// Tablero de la Hornero: puesto de mando envolvente en cuero grafito. Un único vidrio negro reúne las tres pantallas, la
// franja de estado y dos indicadores verticales; dos alas de vidrio (NAVEGACIÓN y SISTEMAS) flanquean la visera; debajo,
// la barra de asistentes, el pedestal metálico con los pulsadores protegidos y, a los lados, dos consolas de cuero con
// una línea de luz ámbar. En el techo, la consola de disyuntores ocupa la franja entre las dos ventanas cenitales.
// Los controles son los mismos que en las otras naves (mismos identificadores y acciones); cambia dónde y cómo se ven.
// Marco de la cabina: origen en los ojos, +X adelante, +Y izquierda, +Z arriba, metros.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { ShellCtx } from './albatrosShell.ts';
import type { Control, Screen, TouchKey } from './model.ts';
import { HORN_SPINE } from '../cabinWindows.ts';

type V = THREE.Vector3;
type P2 = [number, number];
const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Plano de trabajo: centro, derecha del piloto, arriba y normal hacia el piloto. */
export interface Plane { c: V; r: V; u: V; n: V }
const at = (p: Plane, x: number, y: number, z = 0) => p.c.clone().addScaledVector(p.r, x).addScaledVector(p.u, y).addScaledVector(p.n, z);
/** Plano de frente al piloto cuya normal sube `elev` grados sobre el horizonte. */
const facing = (c: V, elev: number): Plane => { const e = THREE.MathUtils.degToRad(elev); return { c, r: V3(0, -1, 0), u: V3(Math.sin(e), 0, Math.cos(e)), n: V3(-Math.cos(e), 0, Math.sin(e)) }; };

/** Piezas del constructor común de la cabina (model.ts) que usa el tablero. */
export interface DeckKit extends ShellCtx {
  slab(center: V, r: V, u: V, n: V, w: number, h: number, t: number, mat: THREE.Material, radius?: number): THREE.Mesh;
  label(text: string, center: V, r: V, u: V, n: V, w: number, h: number, color?: string, size?: number): THREE.Mesh;
  screen(id: string, center: V, r: V, u: V, n: V, wm: number, hm: number, pxW: number, spill?: boolean, flush?: boolean): void;
  touch(id: string, kind: 'touch' | 'ann', center: V, r: V, u: V, n: V, wm: number, hm: number, pxW: number, keys: TouchKey[], flush?: boolean): void;
  guarded(id: string, act: string, v: string, text: string, center: V, r: V, u: V, n: V, color: number): void;
  lamp(id: string, text: string, center: V, r: V, u: V, n: V, color: number, w?: number, h?: number): THREE.Mesh;
  orient(obj: THREE.Object3D, r: V, u: V, n: V, pos: V): void;
  screens: Map<string, Screen>; controls: Control[]; pickables: THREE.Object3D[];
  annCells(side: number): [string, string, string][];
  flightKeys(PW: number, PH: number): TouchKey[];
  lightKeys(PW: number, PH: number): TouchKey[];
}

/** Contorno cerrado de un polígono con las esquinas redondeadas (x, y, recorte de la esquina), en sentido antihorario, con
 *  los tramos rectos subdivididos para que las superficies que nacen de él salgan parejas. */
function roundPoly(pts: [number, number, number][], step = 0.02): THREE.Vector2[] {
  const out: THREE.Vector2[] = [], n = pts.length, v = (i: number) => new THREE.Vector2(pts[(i + n) % n][0], pts[(i + n) % n][1]);
  for (let i = 0; i < n; i++) {
    const c = v(i), a = v(i - 1), b = v(i + 1), d = Math.min(pts[i][2], c.distanceTo(a) * 0.49, c.distanceTo(b) * 0.49);
    const p0 = c.clone().add(a.clone().sub(c).setLength(d)), p1 = c.clone().add(b.clone().sub(c).setLength(d));
    for (let k = 0; k <= 7; k++) { const t = k / 7, s = 1 - t; out.push(new THREE.Vector2(s * s * p0.x + 2 * s * t * c.x + t * t * p1.x, s * s * p0.y + 2 * s * t * c.y + t * t * p1.y)); }
    const dn = Math.min(pts[(i + 1) % n][2], c.distanceTo(b) * 0.49, b.distanceTo(v(i + 2)) * 0.49), q = b.clone().add(c.clone().sub(b).setLength(dn)), L = p1.distanceTo(q), m = Math.floor(L / step);
    for (let k = 1; k < m; k++) out.push(p1.clone().lerp(q, k / m));
  }
  return out;
}
/** Normales hacia afuera de un contorno cerrado antihorario. */
const outNormals = (o: THREE.Vector2[]) => o.map((_, i) => { const a = o[(i + o.length - 1) % o.length], b = o[(i + 1) % o.length]; return new THREE.Vector2(b.y - a.y, a.x - b.x).normalize(); });

/** Superficie entre filas de puntos (todas con la misma cantidad); `flip` da vuelta la cara visible. UV en metros. */
function loft(rows: V[][], closed: boolean, flip = false): THREE.BufferGeometry {
  const N = rows[0].length, W = closed ? N + 1 : N, pos: number[] = [], uv: number[] = [], idx: number[] = [];
  const along: number[] = [0]; for (let i = 1; i < W; i++) along.push(along[i - 1] + rows[0][i % N].distanceTo(rows[0][(i - 1) % N]));
  const cross: number[] = new Array<number>(W).fill(0);
  rows.forEach((row, j) => { for (let i = 0; i < W; i++) { const p = row[i % N]; if (j) cross[i] += p.distanceTo(rows[j - 1][i % N]); pos.push(p.x, p.y, p.z); uv.push(along[i] * 2, cross[i] * 2); } });
  for (let j = 0; j < rows.length - 1; j++) for (let i = 0; i < W - 1; i++) {
    const a = j * W + i, b = a + W, c = a + 1, d = b + 1;
    if (flip) idx.push(a, c, b, c, d, b); else idx.push(a, b, c, c, b, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  g.computeVertexNormals();
  if (closed) {   // la costura del contorno cerrado comparte la normal
    const nn = g.attributes.normal as THREE.BufferAttribute;
    for (let j = 0; j < rows.length; j++) { const a = j * W, b = a + W - 1, m = new THREE.Vector3().fromBufferAttribute(nn, a).add(new THREE.Vector3().fromBufferAttribute(nn, b)).normalize(); nn.setXYZ(a, m.x, m.y, m.z); nn.setXYZ(b, m.x, m.y, m.z); }
  }
  return g;
}
/** Curva suave por puntos de control, muestreada con el parámetro de los controles (dos curvas con igual cantidad de
 *  controles quedan alineadas punto a punto). */
const spline = (pts: V[], N: number) => { const c = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.5); return Array.from({ length: N + 1 }, (_, i) => c.getPoint(i / N)); };

export interface HorneroDeck { sci: V; sciPlane: Plane; pivot: V; desks: { n: V }[]; throttle: V; stick: V; knob: Control }

export function horneroDeck(k: DeckKit): HorneroDeck {
  const { g, M, add, bolts, slab, label, screen, touch, guarded, lamp, orient, controls, pickables, lamps } = k;
  const leather = M.leather, soft = M.withEnv(M.leather.clone(), 0.6); soft.side = THREE.DoubleSide;
  // vidrio negro continuo: apenas azulado, con barniz (capta reflejos largos, no parece un hueco)
  const blackGlass = M.withEnv(new THREE.MeshPhysicalMaterial({ color: 0x020304, roughness: 0.42, metalness: 0, specularIntensity: 0.12 }), 0.3);
  const satin = M.withEnv(new THREE.MeshStandardMaterial({ color: 0x767a80, roughness: 0.36, metalness: 0.8, normalMap: M.aluminum.normalMap, normalScale: new THREE.Vector2(0.12, 0.12) }), 1.1);
  const plate = M.withEnv(new THREE.MeshStandardMaterial({ color: 0x6d675f, roughness: 0.46, metalness: 0.72, normalMap: M.aluminum.normalMap, normalScale: new THREE.Vector2(0.3, 0.3) }), 1.0);
  const thread = new THREE.MeshStandardMaterial({ color: 0x8d9095, roughness: 0.85, metalness: 0 });

  /** Contorno desplazado `d` hacia afuera y `l` hacia el piloto (el borde de abajo del vidrio principal es más fino:
   *  si no, taparía la barra de asistentes). */
  const offs = (p: Plane, o: THREE.Vector2[], d: number, l: number) => { const nn = outNormals(o); return o.map((q, i) => { const e = p === PM && nn[i].y < 0 ? d * (1 + 0.5 * nn[i].y) : d; return at(p, q.x + nn[i].x * e, q.y + nn[i].y * e, p === PM && nn[i].y < 0 ? l * (1 + 0.4 * nn[i].y) : l); }); };
  const PM = facing(V3(0.613, 0, -0.337), 33);
  const ring = (p: Plane, o: THREE.Vector2[], rows: P2[], mat: THREE.Material) => add(new THREE.Mesh(loft(rows.map(([d, l]) => offs(p, o, d, l)), true), mat));
  const glassPlate = (p: Plane, o: THREE.Vector2[], lift: number, mat: THREE.Material = blackGlass) => { const m = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(o)), mat); orient(m, p.r, p.u, p.n, at(p, 0, 0, lift)); add(m, false, true); return m; };
  const tube = (pts: V[], r: number, mat: THREE.Material, closed = false) => add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, closed), pts.length, r, 6, closed), mat), false, true);
  /** Costura: puntadas cortas en relieve a lo largo de una curva (todas en una sola malla instanciada). */
  const stitches: { a: V; b: V }[] = [];
  const stitch = (pts: V[], every = 0.0075) => { const c = new THREE.CatmullRomCurve3(pts), n = Math.floor(c.getLength() / every); for (let i = 0; i < n; i++) stitches.push({ a: c.getPointAt(i / n), b: c.getPointAt((i + 0.62) / n) }); };

  // ══════════ Vidrio principal y su bisel acolchado ══════════
  const main = roundPoly([[-0.43, -0.101, 0.03], [0.43, -0.101, 0.03], [0.535, -0.012, 0.035], [0.45, 0.078, 0.035], [0.365, 0.083, 0.04], [0.28, 0.108, 0.04], [-0.28, 0.108, 0.04], [-0.365, 0.083, 0.04], [-0.45, 0.078, 0.035], [-0.535, -0.012, 0.035]]);
  glassPlate(PM, main, 0.0008);
  ring(PM, main, [[-0.001, 0.0004], [0.004, 0.011], [0.0075, 0.02]], M.matteBlack);
  ring(PM, main, [[0.0075, 0.02], [0.01, 0.0232], [0.0135, 0.0225]], satin);
  ring(PM, main, [[0.0135, 0.0225], [0.018, 0.0262], [0.026, 0.0272], [0.034, 0.0235], [0.04, 0.014]], leather);
  ring(PM, main, [[0.04, 0.014], [0.046, -0.01], [0.044, -0.05], [0.036, -0.1]], leather);
  { const o = offs(PM, main, 0.031, 0.0258); stitch([...o, o[0]]); }

  // pantallas al ras del vidrio
  const S = (id: string, x: number, y: number, w: number, h: number, px: number, spill = false) => screen(id, at(PM, x, y), PM.r, PM.u, PM.n, w, h, px, spill, true);
  S('target', -0.2655, 0.003, 0.24, 0.131, 768, true);
  S('tactical', 0, 0.003, 0.279, 0.131, 896, true);
  S('status', 0.2655, 0.003, 0.24, 0.131, 768, true);
  // franja de arriba: cronómetro, modo y empuje, avisos maestros
  S('chrono', -0.19, 0.0885, 0.155, 0.027, 576); S('strip', 0.03, 0.0885, 0.265, 0.027, 1024);
  // franja de abajo: misión y mensajes, y condiciones del pliegue
  S('mission', -0.2655, -0.0815, 0.24, 0.026, 768); S('fold', 0, -0.0815, 0.279, 0.026, 896);
  // indicadores verticales de los extremos
  S('gauge_dock', -0.438, -0.002, 0.066, 0.125, 256); S('gauge_prop', 0.438, -0.002, 0.066, 0.125, 256);
  const press = (id: string, text: string, x: number, y: number, col: number, w: number, h: number) => {
    const m = lamp(id, text, at(PM, x, y, 0.001), PM.r, PM.u, PM.n, col, w, h);
    m.userData.control = id; pickables.push(m);
    controls.push({ id, act: id, v: '', label: text, mesh: m, cap: null, capMat: null, kind: 'button', lit: false, color: new THREE.Color(col), pos: at(PM, x, y) });
  };
  press('master', 'ALARMA', 0.192, 0.0885, 0xff3b30, 0.05, 0.024);
  lamp('caution', 'PRECAUCIÓN', at(PM, 0.246, 0.0885, 0.001), PM.r, PM.u, PM.n, 0xffb347, 0.05, 0.024);
  press('settings', '⚙ AJUSTES', 0.354, -0.0815, 0xd8ecff, 0.062, 0.022);
  lamps.get('settings')!.idle = 0.42;

  // ══════════ Visera y hombros: del bisel a la pared, por delante y a los costados ══════════
  {
    const O = offs(PM, main, 0.04, 0.014);
    // mitad superior del contorno, del extremo de estribor al de babor
    const li = main.reduce((b, q, i) => q.x < main[b].x ? i : b, 0), ri = main.reduce((b, q, i) => q.x > main[b].x ? i : b, 0);
    const up: V[] = []; for (let i = ri; ; i = (i + 1) % O.length) { up.push(O[i]); if (i === li) break; }
    const edge = spline([V3(0.42, -1.02, -0.36), V3(0.72, -0.9, -0.345), V3(0.95, -0.55, -0.27), V3(1.0, 0, -0.2), V3(0.95, 0.55, -0.27), V3(0.72, 0.9, -0.345), V3(0.42, 1.02, -0.36)], 240);
    const len = [0]; for (let i = 1; i < up.length; i++) len.push(len[i - 1] + up[i].distanceTo(up[i - 1]));
    const B = len.map(l => { const c = l / len[len.length - 1] - 0.5; return edge[Math.round((0.5 + Math.sign(c) * 0.5 * Math.pow(Math.abs(c) * 2, 1.35)) * 240)].clone(); });
    const rows: V[][] = [], NR = 14;
    for (let j = 0; j <= NR; j++) {
      const t = j / NR;
      rows.push(up.map((o, i) => { const m = o.clone().lerp(B[i], 0.28); const lomo = Math.exp(-((o.y / 0.34) ** 4)); m.z = m.z - 0.022 * (1 - lomo) + (Math.max(o.z, B[i].z) + 0.028 - m.z) * lomo; return o.clone().multiplyScalar((1 - t) ** 2).addScaledVector(m, 2 * t * (1 - t)).addScaledVector(B[i], t * t); }));
    }
    add(new THREE.Mesh(loft(rows, false), soft));
    // paños de la visera: dos costuras de proa a popa que delimitan el lomo central
    for (const y of [-0.2, 0.2]) { const i = up.reduce((b, p, q) => Math.abs(p.y - y) < Math.abs(up[b].y - y) ? q : b, 0); stitch(rows.slice(1, 12).map(r => r[i].clone().add(V3(0, 0, 0.0006)))); }
    // cuerpo del tablero (cierra el hueco detrás del vidrio y por debajo)
    const body = new THREE.Mesh(new RoundedBoxGeometry(0.3, 1.0, 0.13, 2, 0.02), M.matteBlack); body.position.set(0.8, 0, -0.42); add(body);
  }

  // ══════════ Alas de vidrio: NAVEGACIÓN (babor) y SISTEMAS (estribor) ══════════
  for (const s of [1, -1]) {
    const c = V3(0.735, s * 0.56, -0.2), n = c.clone().negate().normalize().multiplyScalar(0.8).add(V3(0, 0, 0.22)).normalize();
    const r = V3(0, 0, 1).cross(n).normalize(), u = n.clone().cross(r).normalize(), W: Plane = { c, r, u, n };
    // (el ala es más baja y afinada del lado del tablero)
    const pts: [number, number, number][] = [[-0.235, -0.115, 0.03], [0.235, -0.092, 0.03], [0.13, 0.092, 0.03], [-0.13, 0.092, 0.03]];
    const o = roundPoly(s > 0 ? pts : pts.map(([x, y, q]) => [-x, y, q] as [number, number, number]).reverse());
    glassPlate(W, o, 0.0008);
    ring(W, o, [[-0.001, 0.0004], [0.003, 0.006]], M.matteBlack);
    ring(W, o, [[0.003, 0.006], [0.0052, 0.0085], [0.0075, 0.0078]], satin);
    ring(W, o, [[0.0075, 0.0078], [0.012, 0.0105], [0.02, 0.0095], [0.027, 0.003], [0.031, -0.012]], leather);
    ring(W, o, [[0.031, -0.012], [0.04, -0.045], [0.036, -0.11]], leather);
    { const e = offs(W, o, 0.0215, 0.0092); stitch([...e, e[0]]); }
    const keys: TouchKey[] = k.annCells(s).map(([id, lbl, col], i) => ({ id, act: '', v: '', label: lbl, color: col, x: 20 + (i % 3) * 248, y: 96 + Math.floor(i / 3) * 170, w: 232, h: 150 }));
    touch(s > 0 ? 'ann_nav' : 'ann_sys', 'ann', at(W, -s * 0.006, -0.002), r, u, n, 0.24, 0.14, 768, keys, true);
    // tendencia de temperaturas (primario, anillo y cabina) junto a las alarmas de sistemas
    if (s < 0) screen('trend', at(W, 0.158, -0.047), r, u, n, 0.05, 0.05, 192, false, true);
  }

  // ══════════ Barra de asistentes ══════════
  const PB = facing(V3(0.499, 0, -0.4625), 48);
  {
    const o = roundPoly([[-0.425, -0.042, 0.014], [0.425, -0.042, 0.014], [0.462, 0.04, 0.014], [-0.462, 0.04, 0.014]]);
    glassPlate(PB, o, 0.0008);
    ring(PB, o, [[-0.001, 0.0004], [0.003, 0.005]], M.matteBlack);
    ring(PB, o, [[0.003, 0.005], [0.006, 0.0072], [0.01, 0.0055], [0.014, -0.004], [0.017, -0.03], [0.012, -0.09]], M.composite);
    tube(offs(PB, o, 0.0046, 0.0066), 0.0012, satin, true);
    // la misma placa de las otras naves (0,84 × 0,068 m), al 97 %
    const PW = 3072, PH = Math.round(3072 * 0.068 / 0.84);
    touch('tp_flight', 'touch', at(PB, 0, 0), PB.r, PB.u, PB.n, 0.816, 0.066, PW, k.flightKeys(PW, PH), true);
  }

  // ══════════ Pedestal ══════════
  const PP = facing(V3(0.418, 0, -0.574), 30);
  {
    const o = roundPoly([[-0.112, -0.08, 0.018], [0.112, -0.08, 0.018], [0.142, 0.03, 0.03], [0.142, 0.074, 0.012], [-0.142, 0.074, 0.012], [-0.142, 0.03, 0.03]]);
    glassPlate(PP, o, 0, plate);
    ring(PP, o, [[0, 0], [0.004, -0.001], [0.006, -0.006], [0.004, -0.03], [-0.004, -0.2]], satin);
    const top = [['sw_rad', 'raddeploy', '', 'RADIADORES', '#ffb347'], ['sw_lidar', 'inst', 'lidar', 'LIDAR', '#59d8ff'], ['sw_radar', 'inst', 'radar', 'RADAR', '#59d8ff'], ['btn_fix', 'fix', '', 'FIJAR POS.', '#59d8ff']];
    touch('tp_ped', 'touch', at(PP, 0, 0.044), PP.r, PP.u, PP.n, 0.236, 0.0363, 1024, top.map(([id, act, v, lbl, color], i) => ({ id, act, v, label: lbl, color, x: 12 + i * 252, y: 22, w: 240, h: 114 })));
    guarded('g_undock', 'undock', '', 'DESACOPLE', at(PP, -0.071, -0.037), PP.r, PP.u, PP.n, 0x59d8ff);
    guarded('g_form', 'form', '', 'FORMAR', at(PP, 0, -0.037), PP.r, PP.u, PP.n, 0xb69bff);
    guarded('g_abort', 'abort', '', 'ABORTAR', at(PP, 0.071, -0.037), PP.r, PP.u, PP.n, 0xff3b30);
    label('PLIEGUE', at(PP, 0.0355, 0.0045), PP.r, PP.u, PP.n, 0.08, 0.0135, '#efeaff', 0.85);
    label('PUERTO', at(PP, -0.071, 0.0045), PP.r, PP.u, PP.n, 0.06, 0.0135, '#e2f7ff', 0.85);
    for (const [x, y] of [[-0.131, 0.064], [0.131, 0.064], [-0.131, 0.024], [0.131, 0.024], [-0.104, -0.07], [0.104, -0.07]]) bolts.push({ p: at(PP, x, y, 0.001), n: PP.n.clone() });
    // columna que baja al piso
    const col = new THREE.Mesh(new RoundedBoxGeometry(0.2, 0.23, 0.44, 3, 0.02), M.metalDark); col.position.set(0.46, 0, -0.84); add(col);
  }

  // ══════════ Consolas laterales de cuero, con la línea de luz ámbar ══════════
  const amber = new THREE.MeshBasicMaterial({ color: 0x000000, toneMapped: false });
  const amberHalo = new THREE.MeshBasicMaterial({ color: 0x000000, map: softBand(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
  lamps.set('hor_amber', { id: 'hor_amber', mat: amber, color: new THREE.Color(1.5, 0.78, 0.3), on: false, blink: false, pos: V3(0.4, 0.7, -0.3), powIdle: 1, cabin: true });
  lamps.set('hor_amberHalo', { id: 'hor_amberHalo', mat: amberHalo, color: new THREE.Color(0.5, 0.23, 0.07), on: false, blink: false, pos: V3(0.4, -0.7, -0.3), powIdle: 1, cabin: true });
  const tilt = 0.382, desks: { n: V }[] = [];
  const deskZ = (y: number) => -0.475 + tilt * (y - 0.36);
  let knob!: Control;
  for (const s of [1, -1]) {
    const m = (x: number, y: number, z = deskZ(y)) => V3(x, s * y, z);
    const N = 60, inner = spline([m(0.6, 0.47), m(0.5, 0.41), m(0.34, 0.375), m(0.05, 0.365), m(-0.4, 0.365)], N), outer = spline([m(0.69, 0.6), m(0.58, 0.655), m(0.36, 0.7), m(0.05, 0.725), m(-0.4, 0.735)], N);
    const lerpRow = (t: number, dz: number) => inner.map((p, i) => p.clone().lerp(outer[i], t).add(V3(0, 0, dz)));
    const lip = (dy: number, dz: number) => inner.map(p => p.clone().add(V3(dy * 0.4, -s * dy, dz)));
    // costado del gabinete, canto interior redondeado y cara superior apenas abombada
    const rows = [lip(-0.02, -0.55), lip(-0.004, -0.06), lip(0.002, -0.028), lip(0, -0.008), lerpRow(0.03, 0.002), lerpRow(0.12, 0.004), lerpRow(0.35, 0.006), lerpRow(0.65, 0.006), lerpRow(0.9, 0.003), lerpRow(1, 0)];
    add(new THREE.Mesh(loft(rows, false, s < 0), leather));
    stitch(lerpRow(0.075, 0.0036)); stitch(lerpRow(0.93, 0.0022));
    tube(lip(0.0015, -0.03).filter((_, i) => i % 3 === 0), 0.0035, satin);
    // garganta de luz: difusor ámbar entre la consola y el revestimiento de la pared
    const off = (dy: number, dz: number) => outer.map(p => p.clone().add(V3(0, s * dy, dz)));
    add(new THREE.Mesh(loft([off(0, 0), off(0.004, -0.008), off(0.016, -0.008)], false, s < 0), M.matteBlack));
    g.add(new THREE.Mesh(loft([off(0.005, -0.004), off(0.012, 0.004)], false, s < 0), amber));
    const halo = (a: V[], b: V[], v0: number, v1: number) => { const h = new THREE.Mesh(loft([a, b], false, s < 0), amberHalo); h.renderOrder = 2; h.raycast = () => {}; setBandUV(h.geometry, N + 1, v0, v1); g.add(h); };
    halo(lerpRow(0.7, 0.0075), off(0, 0.0015), 0, 1);
    halo(off(0.021, 0.02), off(0.034, 0.0362), 1, 0.3);
    const wall = (dy: number, z: number) => outer.map((p, i) => V3(p.x, s * Math.min(Math.abs(p.y) + dy, 0.93 + 0.1 * i / N), z));
    add(new THREE.Mesh(loft([off(0.014, -0.006), off(0.02, 0.018), off(0.032, 0.034), off(0.05, 0.04), wall(0.2, -0.29), wall(0.45, -0.28)], false, s < 0), soft));
    const nn = V3(0, -s * tilt, 1).normalize(); desks.push({ n: nn });

    if (s > 0) {
      // iluminación de cabina: placa embutida en el cuero, girada hacia el piloto, con su perilla de brillo
      const r0 = V3(0.96, -0.28, 0), rr = r0.addScaledVector(nn, -r0.dot(nn)).normalize(), uu = nn.clone().cross(rr).normalize();
      const L: Plane = { c: m(0.385, 0.503).addScaledVector(nn, 0.0075), r: rr, u: uu, n: nn };
      const o = roundPoly([[-0.145, -0.043, 0.012], [0.113, -0.043, 0.012], [0.113, 0.043, 0.012], [-0.145, 0.043, 0.012]]);
      glassPlate(L, o, 0, M.bezel); ring(L, o, [[0, 0], [0.002, -0.001], [0.004, -0.01]], satin);
      touch('tp_light', 'touch', at(L, 0.006, -0.006), rr, uu, nn, 0.2, 0.0583, 1024, k.lightKeys(1024, Math.round(1024 * 0.07 / 0.24)), true);
      label('ILUMINACIÓN', at(L, 0.006, 0.0325), rr, uu, nn, 0.1, 0.011);
      const kn = new THREE.Group(); orient(kn, rr, uu, nn, at(L, -0.119, -0.006));
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.0165, 0.018, 0.02, 28).rotateX(Math.PI / 2).translate(0, 0, 0.011), M.rubber);
      const top = new THREE.Mesh(new THREE.CylinderGeometry(0.0135, 0.0145, 0.003, 28).rotateX(Math.PI / 2).translate(0, 0, 0.0225), satin);
      const mark = new THREE.Mesh(new THREE.BoxGeometry(0.0018, 0.009, 0.0008).translate(0, 0.008, 0.0243), new THREE.MeshBasicMaterial({ color: 0xe8eef4, toneMapped: false }));
      const dial = new THREE.Group(); dial.add(cap, top, mark); kn.add(dial);
      add(kn); kn.traverse(q => { q.userData.control = 'knob_dim'; if ((q as THREE.Mesh).isMesh) pickables.push(q); });
      knob = { id: 'knob_dim', act: 'dim', v: '5', label: 'BRILLO', mesh: kn, lever: dial, cap: null, capMat: null, kind: 'lever', lit: false, color: new THREE.Color(0xffffff), pos: kn.position.clone() };
      controls.push(knob);
      for (const [x, y] of [[-0.138, 0.036], [0.106, 0.036], [0.106, -0.036], [-0.138, -0.036]]) bolts.push({ p: at(L, x, y, 0.001), n: nn.clone() });
    }
  }

  // ══════════ Pedales ══════════
  {
    const d = V3(-0.62, 0, 0.78).normalize(), r = V3(0, -1, 0), u = d.clone().cross(r).normalize();
    for (const s of [1, -1]) {
      const c = V3(0.7, s * 0.27, -0.83);
      slab(c, r, u, d, 0.1, 0.23, 0.016, M.metalDark, 0.008);
      for (let i = -4; i <= 4; i++) slab(c.clone().addScaledVector(u, i * 0.023).addScaledVector(d, 0.005), r, u, d, 0.084, 0.011, 0.006, M.rubber, 0.002);
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.3, 10), M.metalDark); orient(arm, r, d.clone().negate(), u, c.clone().addScaledVector(d, -0.16)); add(arm);
    }
  }

  // puntadas instanciadas
  {
    const inst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.00075, 0.00075, 1, 5), thread, stitches.length), q = new THREE.Quaternion(), mt = new THREE.Matrix4(), Y = V3(0, 1, 0);
    stitches.forEach(({ a, b }, i) => { const d = b.clone().sub(a), l = d.length(); q.setFromUnitVectors(Y, d.normalize()); mt.compose(a.clone().add(b).multiplyScalar(0.5), q, V3(1, l, 1)); inst.setMatrixAt(i, mt); });
    inst.raycast = () => {}; g.add(inst);
  }
  const sci = at(PP, 0, -0.17);
  slab(sci.clone().addScaledVector(PP.n, 0.004), PP.r, PP.u, PP.n, 0.22, 0.163, 0.05, M.bezel, 0.006);
  return { sci, sciPlane: PP, pivot: at(PP, 0, -0.25), desks, throttle: V3(0.3, 0.325, -0.5), stick: V3(0.3, -0.325, -0.5), knob };
}

/** Banda difusa: crece de v = 0 (nula) a v = 1 (plena). */
let band: THREE.CanvasTexture | null = null;
function softBand(): THREE.CanvasTexture {
  if (band) return band;
  const c = document.createElement('canvas'); c.width = 4; c.height = 64;
  const x = c.getContext('2d')!, gr = x.createLinearGradient(0, 64, 0, 0);
  for (let i = 0; i <= 16; i++) { const v = Math.round(255 * (i / 16) ** 1.8); gr.addColorStop(i / 16, `rgb(${v},${v},${v})`); }
  x.fillStyle = gr; x.fillRect(0, 0, 4, 64);
  band = new THREE.CanvasTexture(c); band.colorSpace = THREE.SRGBColorSpace;
  return band;
}
/** UV de una banda de dos filas de W puntos: v0 en la primera y v1 en la segunda. */
function setBandUV(geo: THREE.BufferGeometry, W: number, v0: number, v1: number) {
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < W; i++) { uv.setXY(i, 0.5, v0); uv.setXY(W + i, 0.5, v1); }
}

// ══════════════════════════ Consola del techo ══════════════════════════
const OVERHEAD: [string, string[]][] = [
  ['ENERGÍA', ['REACTOR', 'BATERÍA', 'ACUMUL.', 'BUS A', 'BUS B', 'UMBILICAL']],
  ['SOPORTE VITAL', ['OXÍGENO', 'CO₂', 'VENTIL.', 'AGUA', 'TÉRMICO', 'PRESIÓN']],
  ['AVIÓNICA', ['GUIADO', 'INERCIAL', 'RADIO', 'LIDAR', 'RADAR', 'BALIZA']],
  ['PROPULSIÓN', ['MOTOR 1', 'MOTOR 2', 'MOTOR 3', 'MOTOR 4', 'BOMBAS', 'RCS']],
  ['PLIEGUE', ['BOBINA A', 'BOBINA B', 'ANILLO', 'SENSOR', 'CEBADO', 'PURGA']],
  ['INSTRUMENTOS', ['ÓPTICO', 'INFRARR.', 'ESPECTRO', 'MAGNET.', 'PARTÍC.', 'DRON']],
];
/**
 * Consola de disyuntores del techo. Ocupa la franja entre los dos marcos de las ventanas cenitales y se diseña para ese
 * ancho (antes era una textura repetida sobre las caras del techo: los marcos la cortaban y quedaba al revés). Se lee al
 * echar la cabeza hacia atrás: arriba de los rótulos es hacia popa. `roofZ` = altura del techo sobre el eje en x.
 */
export function horneroOverhead(k: DeckKit, roofZ: (x: number) => number) {
  const { g, M, add, bolts, orient } = k;
  const x0 = 0.42, x1 = -0.24, W = 2 * (HORN_SPINE - 0.075), L = Math.hypot(x0 - x1, roofZ(x1) - roofZ(x0));
  const a = V3(x0, 0, roofZ(x0)), b = V3(x1, 0, roofZ(x1)), u = b.clone().sub(a).normalize(), r = V3(0, -1, 0), n = r.clone().cross(u).normalize();
  const P: Plane = { c: a.clone().add(b).multiplyScalar(0.5).addScaledVector(n, 0.03), r, u, n };
  const CW = 1024, CH = Math.round(CW * L / W), px = CW / W, FONT = 'Bahnschrift, "Segoe UI", system-ui, sans-serif';
  const c = document.createElement('canvas'); c.width = CW; c.height = CH;
  const x = c.getContext('2d')!;
  x.fillStyle = '#0d0f12'; x.fillRect(0, 0, CW, CH);
  const toggles: { p: V; on: boolean }[] = [];
  const mX = 30, mY = 34, gap = 24, sw = (CW - 2 * mX - gap) / 2, sh = (CH - 2 * mY - 2 * gap) / 3;
  OVERHEAD.forEach(([name, items], i) => {
    const sx = mX + (i % 2) * (sw + gap), sy = mY + Math.floor(i / 2) * (sh + gap);
    x.fillStyle = '#14171b'; x.beginPath(); x.roundRect(sx, sy, sw, sh, 14); x.fill();
    x.strokeStyle = 'rgba(200,210,220,0.3)'; x.lineWidth = 2; x.stroke();
    x.fillStyle = '#ffb347'; x.fillRect(sx + 20, sy + 24, 6, 34);
    x.fillStyle = '#e6ebf0'; x.font = `600 38px ${FONT}`; x.textAlign = 'left'; x.textBaseline = 'middle'; x.fillText(name, sx + 38, sy + 43);
    x.fillStyle = 'rgba(200,210,220,0.18)'; x.fillRect(sx + 20, sy + 74, sw - 40, 2);
    items.forEach((t, j) => {
      const cw = (sw - 24) / 3, ch = (sh - 90) / 2, cx = sx + 12 + (j % 3 + 0.5) * cw, cy = sy + 82 + Math.floor(j / 3) * ch;
      const on = !(name === 'PLIEGUE' && j > 3) && t !== 'DRON';
      let fs = 28; do { fs--; x.font = `600 ${fs}px ${FONT}`; } while (fs > 16 && x.measureText(t).width > cw - 10);
      x.textAlign = 'center'; x.fillStyle = '#cfd7df'; x.fillText(t, cx, cy + ch - 28);
      x.fillStyle = on ? '#63f59a' : '#ffb347'; x.beginPath(); x.roundRect(cx - 18, cy + 16, 36, 9, 4); x.fill();
      x.fillStyle = '#050607'; x.beginPath(); x.arc(cx, cy + ch * 0.46, 34, 0, 7); x.fill();
      toggles.push({ p: at(P, (cx - CW / 2) / px, (CH / 2 - (cy + ch * 0.46)) / px), on });
    });
  });
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const face = new THREE.Mesh(new THREE.PlaneGeometry(W, L), new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.4, roughness: 0.6, metalness: 0.2 }));
  orient(face, r, u, n, at(P, 0, 0, 0.0004)); g.add(face);
  k.slab(P.c, r, u, n, W + 0.014, L + 0.014, 0.05, M.bezel, 0.008);
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) bolts.push({ p: at(P, sx * (W / 2 - 0.0045), sy * (L / 2 - 0.0045), 0.001), n: n.clone() });
  // interruptores de palanca: tuerca y bastón (hacia arriba, encendido)
  const nut = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.0062, 0.0068, 0.004, 6).rotateX(Math.PI / 2).translate(0, 0, 0.002), M.aluminum, toggles.length);
  const bat = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.0034, 0.0019, 0.022, 10).rotateX(Math.PI / 2).translate(0, 0, 0.013), M.aluminum, toggles.length);
  const base = new THREE.Matrix4().makeBasis(r, u, n);
  toggles.forEach(({ p, on }, i) => {
    nut.setMatrixAt(i, base.clone().setPosition(p));
    bat.setMatrixAt(i, base.clone().multiply(new THREE.Matrix4().makeRotationX(on ? -0.6 : 0.6)).setPosition(p));
  });
  add(nut); add(bat);
}

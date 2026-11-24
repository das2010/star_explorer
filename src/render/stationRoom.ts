// Sala de mando de una estación: un interior que se dibuja en la capa de la cabina (encima del exterior, como la cabina
// de la nave), cerrado salvo por sus ventanas, en el marco de la estación. Desde adentro se ve, por las ventanas, el
// exterior real: la Luna, la Tierra, la nave acoplada, los brazos y radiadores de la estación.
//
// Geometría: un prisma de N caras (paneles de bastidores como los de una estación real: blancos gastados, con velcro,
// rótulos, mazos de cables), con aberturas donde están las ventanas del casco y un marco que llega hasta el casco (sin
// él, por la rendija entre la pared interior y el casco, que desde adentro no se dibuja, se vería el espacio). Mamparos
// en los extremos con sus escotillas. Consola de mando con pantallas de datos vivos, asideros amarillos, estribos para
// los pies, paneles de luz LED, ventilación y bolsas de estiba.
import * as THREE from 'three';
import { COCKPIT_LAYER } from './cockpit/cockpit.ts';
import { canvas, rng } from './exterior.ts';
import type { Simulation } from '../sim/simulation.ts';
import { STATIONS } from '../universe/stations.ts';
import { sub, len, norm, cross, dot } from '../core/vec3.ts';
import { fmtDuration } from '../core/units.ts';
import { orbitSummary } from '../physics/kepler.ts';

type V = THREE.Vector3;
const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const Z = V3(0, 0, 1);

/** Sala: prisma de N caras con apotema R entre z0 y z1 (marco de la estación), girado a0 alrededor de Z. */
export interface RoomSpec {
  N: number; R: number; z0: number; z1: number; a0: number;
  /** Radio del casco por fuera (el marco de cada ventana llega hasta él). */
  hull: number;
  windows: { face: number; z: number; w: number; h: number }[];
  /** Ojo del observador (marco de la estación) y cara de la consola. */
  eye: V; consoleFace: number;
  /** Medio lado del encuadre de la sombra del sol (m): toda la sala. */
  shadowHalf: number;
  kind: 'sci' | 'ring';
}

export const ROOMS: Record<string, RoomSpec> = {
  // Selene: sala de mando en el laboratorio (z 40,6–49,4, radio 2,25): octógono de 1,95 m, dos ventanas sobre la consola
  selene: { N: 8, R: 1.95, z0: 41.3, z1: 48.7, a0: 0, hull: 2.25, kind: 'sci',
    windows: [{ face: 0, z: 45.75, w: 0.8, h: 0.5 }, { face: 0, z: 46.55, w: 0.8, h: 0.5 }, { face: 1, z: 46.15, w: 0.5, h: 0.5 }, { face: 7, z: 46.15, w: 0.5, h: 0.5 }],
    eye: V3(0.25, 0, 45.6), consoleFace: 0, shadowHalf: 4.5 },
  // Umbral: sala de control del cubo (radio 5,8): decágono con las diez ventanas del cubo a la altura de los ojos
  umbral: { N: 10, R: 5.3, z0: 14.2, z1: 19.6, a0: 0.31, hull: 5.8, kind: 'ring',
    windows: Array.from({ length: 10 }, (_, k) => ({ face: k, z: 17.38, w: 0.72, h: 0.4 })),
    eye: V3(2.4 * Math.cos(0.31), 2.4 * Math.sin(0.31), 17.1), consoleFace: 0, shadowHalf: 7 },
};

export interface StationRoom {
  group: THREE.Group;
  spec: RoomSpec;
  /** Marco de la mirada (marco de la estación): +X hacia la consola, +Z arriba (hacia el puerto). */
  frame: THREE.Quaternion;
  update(sim: Simulation, stationId: string, now: number): void;
}

/** Panel de bastidores (textura repetida por metro): blanco gastado, velcro, rótulos, cables y tapas de acceso. */
function rackTexture() {
  const W = 1024, H = 512, { c, x } = canvas(W, H), r = rng(4242);
  x.fillStyle = '#d4d3cc'; x.fillRect(0, 0, W, H);
  const cols = 4;
  for (let i = 0; i < cols; i++) {
    const x0 = (i * W) / cols, w = W / cols;
    const v = 200 + Math.floor(r() * 26); x.fillStyle = `rgb(${v},${v - 1},${v - 6})`; x.fillRect(x0 + 6, 6, w - 12, H - 12);
    x.strokeStyle = 'rgba(70,70,72,0.7)'; x.lineWidth = 3; x.strokeRect(x0 + 6, 6, w - 12, H - 12);
    for (let k = 0; k < 3; k++) { x.fillStyle = 'rgba(60,62,64,0.85)'; x.beginPath(); x.arc(x0 + 20 + k * (w - 40) / 2, 20, 4, 0, 7); x.fill(); x.beginPath(); x.arc(x0 + 20 + k * (w - 40) / 2, H - 20, 4, 0, 7); x.fill(); }
    // tapas de acceso, velcro y rótulos
    for (let k = 0; k < 3; k++) {
      const yy = 40 + k * 150 + r() * 30, hh = 80 + r() * 40;
      x.strokeStyle = 'rgba(90,92,96,0.8)'; x.lineWidth = 2; x.strokeRect(x0 + 22, yy, w - 44, hh);
      if (r() < 0.6) { x.fillStyle = 'rgba(110,108,100,0.55)'; x.fillRect(x0 + 30 + r() * (w - 100), yy + 10 + r() * (hh - 40), 34, 22); }
      x.fillStyle = '#2b3a5c'; x.font = '700 15px sans-serif'; x.fillText(['ECLSS', 'AGUA', 'O₂', 'CO₂', 'POTENCIA', 'DATOS', 'ESTIBA', 'BOTIQUÍN', 'AVIÓNICA'][Math.floor(r() * 9)], x0 + 30, yy + hh - 10);
    }
    // conectores y luces de estado
    for (let k = 0; k < 4; k++) { x.fillStyle = ['#2f9e44', '#d9480f', '#e8b41c', '#1c7ed6'][k]; x.fillRect(x0 + w - 40, 60 + k * 14, 8, 6); }
  }
  // mazo de cables horizontal y cinta amarilla de un asidero
  x.strokeStyle = 'rgba(40,40,44,0.9)'; x.lineWidth = 7; x.beginPath(); x.moveTo(0, H * 0.52); for (let i = 0; i <= 16; i++) x.lineTo((i * W) / 16, H * 0.52 + Math.sin(i * 1.3) * 5); x.stroke();
  x.strokeStyle = 'rgba(150,40,30,0.85)'; x.lineWidth = 3; x.beginPath(); x.moveTo(0, H * 0.55); x.lineTo(W, H * 0.55); x.stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  return t;
}

export function buildStationRoom(id: string): StationRoom {
  const spec = ROOMS[id] ?? ROOMS.selene;
  const { N, R, z0, z1, a0, hull } = spec;
  const group = new THREE.Group(); group.name = `sala-${id}`;
  const rackT = rackTexture(); rackT.repeat.set(1 / 2.0, 1 / 1.0);
  const M = {
    wall: new THREE.MeshStandardMaterial({ map: rackT, roughness: 0.82, metalness: 0.05 }),
    frame: new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.5, metalness: 0.25 }),
    well: new THREE.MeshStandardMaterial({ color: 0xbfc1c0, roughness: 0.7, metalness: 0.2 }),
    bulk: new THREE.MeshStandardMaterial({ color: 0xc9c8c1, roughness: 0.75, metalness: 0.15 }),
    rail: new THREE.MeshStandardMaterial({ color: 0xe0b428, roughness: 0.5, metalness: 0.2 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x34383f, roughness: 0.6, metalness: 0.15 }),
    desk: new THREE.MeshStandardMaterial({ color: 0xa4a9ae, roughness: 0.6, metalness: 0.12 }),
    led: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff1dc, emissiveIntensity: 0.75, roughness: 0.4 }),
    bag: new THREE.MeshStandardMaterial({ color: 0xe9e6da, roughness: 0.95 }),
    strap: new THREE.MeshStandardMaterial({ color: 0x3b4a6b, roughness: 0.9 }),
    hatch: new THREE.MeshStandardMaterial({ color: 0xb8bcc0, roughness: 0.5, metalness: 0.25 }),
    void: new THREE.MeshBasicMaterial({ color: 0x0b0d10 }),
  };
  const face = (k: number) => { const a = a0 + (k / N) * Math.PI * 2; return { n: V3(Math.cos(a), Math.sin(a), 0), t: V3(-Math.sin(a), Math.cos(a), 0) }; };
  const hw = R * Math.tan(Math.PI / N);
  const add = (g: THREE.BufferGeometry, m: THREE.Material, shadow = true) => { const mesh = new THREE.Mesh(g, m); mesh.castShadow = shadow; mesh.receiveShadow = true; group.add(mesh); return mesh; };
  const basis = (k: number) => { const { n, t } = face(k); return new THREE.Matrix4().makeBasis(t.clone().negate(), Z, n.clone().negate()); };   // el frente del panel mira hacia adentro (x hacia la derecha de quien lo mira)

  // ── paredes con aberturas (forma 2D con agujeros en el plano de cada cara) y el pozo de cada ventana hasta el casco ──
  for (let k = 0; k < N; k++) {
    const { n, t } = face(k);
    const sh = new THREE.Shape(); sh.moveTo(-hw, z0); sh.lineTo(hw, z0); sh.lineTo(hw, z1); sh.lineTo(-hw, z1); sh.lineTo(-hw, z0);
    const wins = spec.windows.filter(w => w.face === k);
    for (const w of wins) { const h = new THREE.Path(); h.moveTo(-w.w / 2, w.z - w.h / 2); h.lineTo(-w.w / 2, w.z + w.h / 2); h.lineTo(w.w / 2, w.z + w.h / 2); h.lineTo(w.w / 2, w.z - w.h / 2); h.lineTo(-w.w / 2, w.z - w.h / 2); sh.holes.push(h); }
    const g = new THREE.ShapeGeometry(sh, 4);
    // u, v en metros (la textura se repite cada 2 × 1 m); el plano XY de la forma → (tangente, Z) de la cara, a la apotema
    const p = g.attributes.position, uv = g.attributes.uv;
    const out = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const u = p.getX(i), v = p.getY(i);
      const q = n.clone().multiplyScalar(R).addScaledVector(t, u).setZ(v);
      out[i * 3] = q.x; out[i * 3 + 1] = q.y; out[i * 3 + 2] = q.z; uv.setXY(i, -u + k * 0.37, v);   // visto desde adentro la tangente va hacia la izquierda
    }
    g.setAttribute('position', new THREE.BufferAttribute(out, 3));
    // las caras miran hacia adentro: la forma va en sentido antihorario visto desde afuera → se invierte
    g.setIndex(Array.from(g.index!.array).reverse()); g.computeVertexNormals();
    add(g, M.wall);
    for (const w of wins) {
      const depth = hull - R + 0.04, c = n.clone().multiplyScalar(R + depth / 2).setZ(w.z);
      const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(t, Z, n));
      // pozo: cuatro caras hacia adentro del hueco
      for (const [dx, dy, sx, sy] of [[-w.w / 2, 0, 0.02, w.h], [w.w / 2, 0, 0.02, w.h], [0, -w.h / 2, w.w, 0.02], [0, w.h / 2, w.w, 0.02]] as [number, number, number, number][]) {
        const b = new THREE.BoxGeometry(sx, sy, depth); b.applyMatrix4(new THREE.Matrix4().compose(c.clone().addScaledVector(t, dx).setZ(w.z + dy), q, V3(1, 1, 1))); add(b, M.well);
      }
      // marco en la pared y tapas: el vidrio es el del casco (desde adentro no se dibuja: se ve el espacio)
      const fr = new THREE.Shape(); const W2 = w.w / 2 + 0.07, H2 = w.h / 2 + 0.07;
      fr.moveTo(-W2, -H2); fr.lineTo(W2, -H2); fr.lineTo(W2, H2); fr.lineTo(-W2, H2); fr.lineTo(-W2, -H2);
      const hole = new THREE.Path(); hole.moveTo(-w.w / 2, -w.h / 2); hole.lineTo(-w.w / 2, w.h / 2); hole.lineTo(w.w / 2, w.h / 2); hole.lineTo(w.w / 2, -w.h / 2); hole.lineTo(-w.w / 2, -w.h / 2); fr.holes.push(hole);
      const fg = new THREE.ExtrudeGeometry(fr, { depth: 0.035, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.01, bevelSegments: 1 });
      fg.applyMatrix4(new THREE.Matrix4().compose(n.clone().multiplyScalar(R - 0.03).setZ(w.z), new THREE.Quaternion().setFromRotationMatrix(basis(k)), V3(1, 1, 1)));
      add(fg, M.frame);
    }
  }
  // ── mamparos de los extremos con escotilla (hacia el nodo, abierta: se ve el pasillo; hacia el otro módulo, cerrada) ──
  for (const [z, open] of [[z0, false], [z1, true]] as [number, boolean][]) {
    const sh = new THREE.Shape(); const rc = R / Math.cos(Math.PI / N);
    for (let k = 0; k <= N; k++) { const a = a0 + ((k + 0.5) / N) * Math.PI * 2; (k ? sh.lineTo.bind(sh) : sh.moveTo.bind(sh))(Math.cos(a) * rc, Math.sin(a) * rc); }
    const hole = new THREE.Path(); hole.absarc(0, 0, 0.55, 0, Math.PI * 2, true); sh.holes.push(hole);
    const g = new THREE.ShapeGeometry(sh, 24); g.translate(0, 0, z);
    if (z === z1) g.setIndex(Array.from(g.index!.array).reverse());   // el de arriba mira hacia abajo
    g.computeVertexNormals(); add(g, M.bulk);
    add(new THREE.TorusGeometry(0.6, 0.05, 10, 48).translate(0, 0, z + (z === z1 ? -0.04 : 0.04)), M.hatch);
    // pasillo: un tubo corto oscuro hacia el nodo, o la escotilla cerrada
    if (open) { const tb = new THREE.CylinderGeometry(0.55, 0.55, 1.6, 32, 1, true); tb.rotateX(Math.PI / 2); tb.translate(0, 0, z + 0.8); const wIn = M.well.clone(); wIn.side = THREE.BackSide; add(tb, wIn); add(new THREE.CircleGeometry(0.55, 32).rotateX(Math.PI).translate(0, 0, z + 1.6), M.void, false); }
    else add(new THREE.CylinderGeometry(0.55, 0.55, 0.06, 32).rotateX(Math.PI / 2).translate(0, 0, z + 0.03), M.hatch);
  }
  // ── consola de mando bajo las ventanas: escritorio, cuatro pantallas, teclados, apoyabrazos y estribos ──
  const cf = face(spec.consoleFace), cz = spec.kind === 'sci' ? 44.75 : 16.4;
  const at = (u: number, inward: number, z: number) => cf.n.clone().multiplyScalar(R - inward).addScaledVector(cf.t, -u).setZ(z);   // u hacia la derecha de quien mira la consola
  const qFace = new THREE.Quaternion().setFromRotationMatrix(basis(spec.consoleFace));
  const box = (w: number, h: number, d: number, p: V, m: THREE.Material, tilt = 0) => { const g = new THREE.BoxGeometry(w, h, d); g.applyMatrix4(new THREE.Matrix4().compose(p, qFace.clone().multiply(new THREE.Quaternion().setFromAxisAngle(V3(1, 0, 0), tilt)), V3(1, 1, 1))); return add(g, m); };
  box(2.2 * (hw > 1.2 ? 1.3 : 0.75), 0.06, 0.55, at(0, 0.3, cz - 0.3), M.desk);
  box(2.2 * (hw > 1.2 ? 1.3 : 0.75), 0.5, 0.05, at(0, 0.03, cz - 0.55), M.desk);
  const screens: { mat: THREE.MeshBasicMaterial; cv: { c: HTMLCanvasElement; x: CanvasRenderingContext2D }; tex: THREE.CanvasTexture; kind: number }[] = [];
  const scrW = hw > 1.2 ? 0.5 : 0.34, scrH = scrW * 0.64, nScr = 4;
  for (let i = 0; i < nScr; i++) {
    const u = (i - (nScr - 1) / 2) * (scrW + 0.06), cv = canvas(512, 328), tex = new THREE.CanvasTexture(cv.c); tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
    const p = at(u, 0.14, cz + 0.02);
    box(scrW + 0.04, scrH + 0.04, 0.04, p.clone().addScaledVector(cf.n, 0.025), M.dark, -0.35);
    const pg = new THREE.PlaneGeometry(scrW, scrH); pg.applyMatrix4(new THREE.Matrix4().compose(p, qFace.clone().multiply(new THREE.Quaternion().setFromAxisAngle(V3(1, 0, 0), -0.35)), V3(1, 1, 1)));
    const sm = add(pg, mat, false); sm.castShadow = false;
    screens.push({ mat, cv, tex, kind: i });
  }
  for (const u of [-0.45, 0.45]) box(0.42, 0.025, 0.16, at(u, 0.42, cz - 0.26), M.dark);                 // teclados
  for (const u of [-0.7, 0.7]) { const b = at(u, 0.75, cz - 0.95); const g = new THREE.TorusGeometry(0.12, 0.025, 8, 24); g.applyMatrix4(new THREE.Matrix4().compose(b, new THREE.Quaternion(), V3(1, 1, 1))); add(g, M.strap); }   // estribos
  // ── asideros, paneles LED, ventilación y bolsas de estiba ──
  const rr = new THREE.Matrix4();
  for (let k = 0; k < N; k++) {
    const { n, t } = face(k);
    if (k !== spec.consoleFace) for (const z of [z0 + 0.6, z1 - 0.6]) {
      const a = n.clone().multiplyScalar(R - 0.09).addScaledVector(t, -hw * 0.6).setZ(z), b = n.clone().multiplyScalar(R - 0.09).addScaledVector(t, hw * 0.6).setZ(z);
      const d = b.clone().sub(a), g = new THREE.CylinderGeometry(0.018, 0.018, d.length(), 10);
      g.applyMatrix4(rr.compose(a.clone().addScaledVector(d, 0.5), new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), d.clone().normalize()), V3(1, 1, 1))); add(g, M.rail);
      for (const e of [a, b]) { const s = new THREE.CylinderGeometry(0.014, 0.014, 0.08, 8); s.applyMatrix4(rr.compose(e.clone().addScaledVector(n, 0.04), new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), n), V3(1, 1, 1))); add(s, M.rail); }
    }
    // tiras de luz LED a lo largo de las aristas superiores (en microgravedad «arriba» es por convención)
    if (k % 2 === 0 && k !== spec.consoleFace) { const g = new THREE.BoxGeometry(0.035, z1 - z0 - 0.8, 0.008); g.applyMatrix4(rr.compose(n.clone().multiplyScalar(R - 0.006).addScaledVector(t, hw * 0.92).setZ((z0 + z1) / 2), new THREE.Quaternion().setFromRotationMatrix(basis(k)), V3(1, 1, 1))); add(g, M.led, false); }
  }
  const rb = rng(77);
  for (let i = 0; i < 6; i++) {
    const k = (spec.consoleFace + 2 + Math.floor(rb() * (N - 3))) % N, { n, t } = face(k);
    const w = 0.35 + rb() * 0.3, h = 0.25 + rb() * 0.2, d = 0.25 + rb() * 0.15, z = z0 + 0.7 + rb() * (z1 - z0 - 1.4);
    const g = new THREE.BoxGeometry(w, h, d, 2, 2, 2); const p = g.attributes.position; for (let j = 0; j < p.count; j++) p.setXYZ(j, p.getX(j) * (1 + 0.06 * Math.sin(j)), p.getY(j), p.getZ(j));
    g.computeVertexNormals(); g.applyMatrix4(rr.compose(n.clone().multiplyScalar(R - d / 2 - 0.02).addScaledVector(t, (rb() - 0.5) * hw).setZ(z), new THREE.Quaternion().setFromRotationMatrix(basis(k)), V3(1, 1, 1))); add(g, M.bag);
  }
  // luz de la sala: los paneles LED del techo y de las aristas iluminan de verdad (luces puntuales cálidas, sólo en la
  // pasada de la cabina y sólo mientras la sala se ve: el grupo oculto no las cuenta)
  const nL = spec.kind === 'sci' ? 2 : 4;
  for (let i = 0; i < nL; i++) {
    const L = new THREE.PointLight(0xfff0dc, spec.kind === 'sci' ? 5.5 : 9, 0, 2);
    if (spec.kind === 'sci') L.position.set(-0.6, 0, z0 + (z1 - z0) * (0.3 + 0.4 * i));
    else { const a = a0 + (i / nL) * Math.PI * 2 + 0.4; L.position.set(Math.cos(a) * R * 0.5, Math.sin(a) * R * 0.5, z1 - 0.8); }
    group.add(L);
  }
  // luz de trabajo sobre la consola (un panel LED en el mamparo de arriba, apuntado a los teclados)
  { const p = at(0, 0.55, cz + 1.5); const L = new THREE.PointLight(0xfff4e6, spec.kind === 'sci' ? 1.6 : 4, 0, 2); L.position.copy(p); group.add(L); }
  group.traverse(o => o.layers.set(COCKPIT_LAYER));
  group.visible = false;

  // ── pantallas con datos vivos (4 por segundo) ──
  let last = -1;
  const draw = (sim: Simulation, stationId: string) => {
    const st = STATIONS[stationId], sys = sim.u.sys(st.systemId), t = sim.t;
    const S = sys.stateOf(stationId, t), P = sys.stateOf(st.parent, t), par = sys.byId.get(st.parent)!;
    const rel = { r: sub(S.r, P.r), v: sub(S.v, P.v) }, mu = 6.674e-11 * par.mass, sum = orbitSummary(rel, mu);
    const hgt = len(rel.r) - par.radius, inc = Math.acos(Math.max(-1, Math.min(1, dot(norm(cross(rel.r, rel.v)), { x: 0, y: 0, z: 1 })))) * 57.3;
    const burn = Math.sin((t / 5400) * Math.PI * 2) > 0.45, s = sim.ship;
    for (const sc of screens) {
      const { x } = sc.cv, W = 512, H = 328;
      x.fillStyle = '#05080b'; x.fillRect(0, 0, W, H);
      const title = (tt: string) => { x.fillStyle = '#ffb84d'; x.font = '700 24px monospace'; x.fillText(tt, 18, 34); x.fillStyle = '#3a2a10'; x.fillRect(18, 44, W - 36, 2); };
      const row = (i: number, k: string, v: string, col = '#e9e2d0') => { x.font = '20px monospace'; x.fillStyle = '#9aa3ad'; x.fillText(k, 18, 80 + i * 30); x.fillStyle = col; x.fillText(v, 250, 80 + i * 30); };
      const g = (v: number, d = 0) => v.toLocaleString('es-AR', { maximumFractionDigits: d, minimumFractionDigits: d });
      if (sc.kind === 0) {
        title(`ÓRBITA · ${st.short.toUpperCase()}`);
        row(0, 'altura', `${g(hgt / 1e3, 0)} km`); row(1, 'velocidad', `${g(len(rel.v), 0)} m/s`); row(2, 'período', fmtDuration(sum.T));
        row(3, 'excentricidad', g(sum.e, 4)); row(4, 'inclinación', `${g(inc, 1)}°`); row(5, 'cuerpo central', par.name);
        row(6, 'hora de misión', fmtDuration(t), '#8fd3ff');
      } else if (sc.kind === 1) {
        if (spec.kind === 'sci') {
          title('POTENCIA · PROPULSIÓN');
          row(0, 'reactor', `${burn ? '2,0' : '0,9'} MWe`); row(1, 'radiadores', `${burn ? 870 : 720} K lado caliente`);
          row(2, 'propulsores Hall', burn ? 'MANTENIMIENTO' : 'EN ESPERA', burn ? '#8fd3ff' : '#e9e2d0'); row(3, 'empuje', burn ? '120 N' : '0 N');
          row(4, 'xenón', '82 % · 41 t'); row(5, 'reubicación a LEO', 'Δv 7,6 km/s'); row(6, 'duración estimada', '≈ 15 meses', '#ffb84d');
        } else {
          title('ANILLO · POTENCIA');
          row(0, 'anillo', '2,4 rpm · 0,28 g'); row(1, 'alas solares', '4 × 380 m²'); row(2, 'potencia', '310 kW'); row(3, 'cojinete', 'NOMINAL', '#7be08a');
          row(4, 'tripulación', '46'); row(5, 'reserva de agua', '94 %'); row(6, 'radiación (día)', '0,32 mSv');
        }
      } else if (sc.kind === 2) {
        title('NAVES ACOPLADAS');
        const ours = s.docked === stationId;
        row(0, 'Golondrina', ours ? 'PUERTO CENITAL' : s.systemId === st.systemId ? `a ${g(len(sub(s.r, S.r)) / 1e3, 1)} km` : 'FUERA DEL SISTEMA', ours ? '#7be08a' : '#ffb84d');
        row(1, '  LH₂', `${g(s.lh2 / 1e3, 1)} t`); row(2, '  reactor', `${g(s.reactorSet * 100, 0)} %`); row(3, '  acumulador', `${g(s.accumulator / 1e9, 2)} GJ`);
        row(4, spec.kind === 'sci' ? 'Cóndor' : 'Albatros', spec.kind === 'sci' ? 'PUERTO −Y · LISTO' : 'PUERTO +Y · DESCARGA');
        if (spec.kind === 'sci') row(5, 'Albatros', 'PUERTO +Y · DESCARGA');
        const earth = sys.byId.has('sol-d') && stationId === 'selene' ? len(sub(sys.posOf('sol-d', t), S.r)) : 0;
        if (earth) row(6, 'retardo a la Tierra', `${g(earth / 299792458, 2)} s`, '#8fd3ff');
      } else {
        title(spec.kind === 'sci' ? 'CIENCIA' : 'TRÁFICO');
        if (spec.kind === 'sci') {
          const ph = (t / 600) % 1;
          row(0, 'radar SAR', ph < 0.6 ? `PASADA ${Math.floor(t / 600) % 97 + 1}` : 'CALIBRANDO', '#8fd3ff');
          row(1, 'telescopio', 'CAMPO PROFUNDO · 4 h'); row(2, 'magnetómetro', `${g(3.1 + Math.sin(t / 900) * 0.6, 2)} nT`);
          row(3, 'espectrómetro γ', `${g(410 + Math.sin(t / 77) * 25, 0)} cps`); row(4, 'muestras', '214 en cuarentena');
        } else { row(0, 'GJ 784', 'EXPEDICIÓN EN CURSO'); row(1, 'Petrel', 'SIN SEÑAL · 3,2 a'); row(2, 'Ceniza', 'DESCENSOS: 2/semana'); }
      }
      sc.tex.needsUpdate = true;
    }
  };
  return {
    group, spec,
    frame: new THREE.Quaternion().setFromAxisAngle(Z, a0 + (spec.consoleFace / N) * Math.PI * 2),
    update(sim: Simulation, stationId: string, now: number) { if (now - last > 0.25) { last = now; draw(sim, stationId); } },
  };
}

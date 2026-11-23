// Herramienta de desarrollo: muestra lado a lado los aspectos de planetas y estrellas (los del Sol, los generados con la
// semilla de cada sistema y las estrellas por tipo espectral) sin tener que viajar. No forma parte del juego:
// `npm run dev` y abrir /dev/looks.html.
import * as THREE from 'three';
import catalogJson from '../src/data/catalog.json';
import { systemFromCatalog } from '../src/universe/procedural.ts';
import { buildPlanet } from '../src/render/planets.ts';
import type { PlanetVisual } from '../src/render/planets.ts';
import { buildStar, starLook } from '../src/render/stars.ts';
import type { StarVisual } from '../src/render/stars.ts';
import type { BodyDef } from '../src/universe/system.ts';
import type { Catalog } from '../src/universe/universe.ts';

const catalog = catalogJson as unknown as Catalog;
const HOME = catalog.stars.find(s => s.id === 'hd-191408')!;
const dist = (s: { p: number[] }) => Math.hypot(s.p[0] - HOME.p[0], s.p[1] - HOME.p[1], s.p[2] - HOME.p[2]);
const set = new URLSearchParams(location.search).get('set') ?? 'sol';

/** Cuerpos a mostrar, con una etiqueta y la fila en la que van. */
const items: { b: BodyDef; label: string; sub: string; row: number }[] = [];
const sysOf = (id: string) => systemFromCatalog(catalog.stars.find(s => s.id === id)!);
const planetSub = (b: BodyDef) => `${b.look?.type ?? '—'} · ${b.look?.teq ? Math.round(b.look.teq) + ' K' : ''}${b.surface.rings ? ' · anillos' : ''}`;
if (set === 'sol') {
  const sys = sysOf('sol');
  for (const b of sys.bodies) items.push({ b, label: b.name, sub: b.kind === 'star' ? 'G2V' : planetSub(b), row: b.kind === 'star' ? 0 : 1 });
} else if (set === 'gen') {
  const stars = catalog.stars.filter(s => s.id !== 'sol' && s.id !== HOME.id && s.id !== 'hd-191849').sort((a, b) => dist(a) - dist(b));
  for (const st of stars) {
    const sys = systemFromCatalog(st);
    for (const b of sys.bodies) if (b.kind !== 'star' && items.length < 28) items.push({ b, label: b.name, sub: planetSub(b), row: Math.floor(items.length / 7) });
    if (items.length >= 28) break;
  }
} else if (set === 'stars') {
  const want: [string, RegExp][] = [['O/B', /^B\d/], ['A', /^A\d/], ['F', /^F\d/], ['G', /^G\d\s*V/], ['K', /^K\d\s*V/], ['M temprana', /^M[0-2]/], ['M tardía', /^M[4-9]/], ['gigante', /III/], ['enana blanca', /^D[ABCQZ]/], ['enana marrón', /^[LT]\d/]];
  let k = 0;
  for (const [lbl, re] of want) {
    const st = catalog.stars.filter(s => re.test(s.spec ?? '')).sort((a, b) => dist(a) - dist(b))[0];
    if (!st) continue;
    const b = systemFromCatalog(st).bodies[0];
    const L = starLook(b);
    items.push({ b, label: `${lbl}: ${b.name}`, sub: `${st.spec} · ${Math.round(L.teff)} K · ${L.spots} manchas`, row: Math.floor(k++ / 5) });
  }
} else {
  const stars = catalog.stars.filter(s => s.id !== HOME.id && s.id !== 'hd-191849').sort((a, b) => dist(a) - dist(b)).slice(0, 5);   // GJ 784 es del escenario
  stars.forEach((st, row) => { for (const b of systemFromCatalog(st).bodies.slice(0, 7)) items.push({ b, label: b.name, sub: b.kind === 'star' ? st.spec : planetSub(b), row }); });
}

const renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(20, 1, 1, 1e4);

const rows = Math.max(...items.map(i => i.row)) + 1;
const perRow = Array.from({ length: rows }, (_, r) => items.filter(i => i.row === r).length);
const cols = Math.max(...perRow);
const CELL = 5.2;
const planets: { pv: PlanetVisual; mesh: THREE.Object3D; tilt: THREE.Quaternion }[] = [];
const stars: StarVisual[] = [];
const labels: { el: HTMLDivElement; pos: THREE.Vector3 }[] = [];
const idxInRow = new Map<number, number>();
for (const it of items) {
  const i = idxInRow.get(it.row) ?? 0; idxInRow.set(it.row, i + 1);
  const x = (i - (perRow[it.row] - 1) / 2) * CELL, y = ((rows - 1) / 2 - it.row) * CELL;
  let mesh: THREE.Object3D;
  if (it.b.kind === 'star') { const sv = buildStar(it.b); stars.push(sv); mesh = sv.mesh; mesh.scale.setScalar(1.6); }
  else {
    const pv = buildPlanet(it.b); mesh = pv.mesh;
    // el polo inclinado hacia la cámara (se ven los anillos) más la inclinación propia del eje
    const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.38).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.min(it.b.surface.obliquity ?? 0, Math.PI / 2) * 0.5));
    planets.push({ pv, mesh, tilt });
  }
  mesh.position.set(x, y, 0);
  scene.add(mesh);
  const el = document.createElement('div'); el.className = 'lbl'; el.innerHTML = `${it.label}<br><small>${it.sub}</small>`;
  document.body.appendChild(el);
  labels.push({ el, pos: new THREE.Vector3(x, y - 1.75, 0) });
}

let az = -0.9, dragging = false, lastX = 0;
addEventListener('pointerdown', e => { dragging = true; lastX = e.clientX; });
addEventListener('pointerup', () => { dragging = false; });
addEventListener('pointermove', e => { if (dragging) { az += (e.clientX - lastX) * 0.01; lastX = e.clientX; } });

function resize() {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  const w = cols * CELL + 1, h = rows * CELL + 1.5;
  const fov = THREE.MathUtils.degToRad(camera.fov);
  camera.position.set(0, 0, Math.max(h / 2 / Math.tan(fov / 2), w / 2 / Math.tan(fov / 2) / camera.aspect) * 1.05);
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize); resize();

let t = 0;
const sunCol = new THREE.Color(1.9, 1.9, 1.9);
function frame() {
  const sun = new THREE.Vector3(Math.sin(az), 0.25, Math.cos(az)).normalize();
  for (const p of planets) { p.mesh.quaternion.copy(p.tilt); p.pv.update(sun, sunCol, t); }
  for (const s of stars) s.update(t * 20);
  renderer.render(scene, camera);
  for (const l of labels) {
    const v = l.pos.clone().project(camera);
    l.el.style.left = `${(v.x * 0.5 + 0.5) * innerWidth}px`; l.el.style.top = `${(-v.y * 0.5 + 0.5) * innerHeight}px`;
  }
}
renderer.setAnimationLoop(() => { t += 1800; frame(); });
// captura para revisar sin la ventana visible: un cuadro a tamaño fijo, enviado a un receptor local de desarrollo
(window as unknown as { __shot: (n: string, w?: number, h?: number, light?: number, focus?: number) => Promise<string> }).__shot = async (n, w = 1500, h = 900, light, focus) => {
  if (light !== undefined) az = light;
  renderer.setPixelRatio(1); renderer.setSize(w, h, false); camera.aspect = w / h;
  const cw = cols * CELL + 1, ch = rows * CELL + 1.5, fov = THREE.MathUtils.degToRad(camera.fov);
  if (focus !== undefined) {
    // primer plano de un cuerpo (índice en el orden de la lista)
    const m = [...planets.map(p => p.mesh), ...stars.map(s => s.mesh)].sort((a, b) => a.id - b.id)[focus];
    camera.position.set(m.position.x, m.position.y, 7.5 * Math.max(1, m.scale.x) * 0.9); camera.lookAt(m.position);
  } else { camera.position.set(0, 0, Math.max(ch / 2 / Math.tan(fov / 2), cw / 2 / Math.tan(fov / 2) / camera.aspect) * 1.05); camera.lookAt(0, 0, 0); }
  camera.updateProjectionMatrix();
  frame();
  const url = renderer.domElement.toDataURL('image/jpeg', 0.9);
  return (await fetch(`http://127.0.0.1:5199/?n=${n}`, { method: 'POST', body: url })).text();
};

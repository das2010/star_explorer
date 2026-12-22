// Desarrollo: sólo el cielo, las estrellas y la óptica del pliegue (warpFold.ts, foldSky.ts), sin el resto del juego:
// carga en segundos. Abrir /dev/transito.html (?ext=1 vista externa, ?yaw=grados, ?storm=1); con dev/shoot.mjs y el
// preset transito-hoja, una hoja con varias tomas.
import * as THREE from 'three';
import catalogJson from '../src/data/catalog.json';
import type { CatalogStar } from '../src/universe/procedural.ts';
import { SkyBackground, UNTOE, computeStarField, loadBakedSky, starFieldPoints } from '../src/render/sky.ts';
import { WarpFold } from '../src/render/warpFold.ts';
import { FOLD_U } from '../src/render/foldSpace.ts';
import { FoldSky } from '../src/render/foldSky.ts';
import type { WarpState } from '../src/ship/warp.ts';
import { WARP } from '../src/ship/config.ts';

const Q = new URLSearchParams(location.search), HI = Q.get('hi') !== '0';   // ?hi=0: los cubos de las calidades bajas
const r = new THREE.WebGLRenderer({ antialias: false, reversedDepthBuffer: true, preserveDrawingBuffer: true });
r.domElement.id = 'gl'; r.setSize(innerWidth, innerHeight); document.body.append(r.domElement);
const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.05, 1e12);
const sky = new SkyBackground(), fold = new WarpFold(), lens = new FoldSky(UNTOE);
const baked = (await loadBakedSky('hr7703'))!;
if (!sky.useBaked(baked)) throw new Error('sin cielo horneado');
const [x, y, z] = baked.here;
const stars = starFieldPoints(await computeStarField((catalogJson as unknown as { stars: CatalogStar[] }).stars, { x, y, z }, sky.densityMap), 1);
scene.add(sky.mesh, stars, fold.group, lens.mesh);
// silueta de la nave, para leer la escala desde afuera
const ship = new THREE.Mesh(new THREE.CapsuleGeometry(2.2, 12, 8, 24).rotateZ(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x8a8f98 }));
scene.add(ship);
// rumbo del salto: ni al centro galáctico ni fuera del plano (un caso típico); ?rumbo=x,y,z
const axis = new THREE.Vector3(...(Q.get('rumbo') ?? '-0.45,0.85,0.22').split(',').map(Number) as [number, number, number]).normalize();
const q0 = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), axis);
// un planeta de mentira, a un costado de la proa: tiene que curvarse con el cielo
const planet = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), new THREE.ShaderMaterial({
  vertexShader: 'varying vec3 vN; void main(){ vN = normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: 'varying vec3 vN; void main(){ float l = max(0.0, dot(vN, normalize(vec3(0.3, 0.2, 0.9)))); gl_FragColor = vec4(mix(vec3(0.5, 0.3, 0.2), vec3(0.8, 0.7, 0.6), 0.5 + 0.5 * sin(vN.z * 30.0)) * l, 1.0);\n#include <colorspace_fragment>\n }' }));
planet.position.set(1e6, 0.38e6, 0.1e6).applyQuaternion(q0); planet.scale.setScalar(1.4e5); scene.add(planet);
const bodies = { key: 'a', objects: [planet as THREE.Object3D], near: 1e5 };
export interface Shot { ext?: boolean; yaw?: number; pitch?: number; fov?: number; storm?: number; env?: number; dist?: number; amp?: number; eta?: number }
/** Segundos reales desde que empieza la formación (15 s) y sigue el tránsito. */
let T = 100;
const w = { phase: 'transit' } as unknown as WarpState;
function phase(dt: number) {
  T += dt; w.phase = T < 15 ? 'forming' : 'transit'; w.formEnergyPaid = WARP.formationEnergy * Math.min(1, T / 15);
}
function frame(dt: number, o: Shot) {
  phase(dt);
  const yaw = (o.yaw ?? 0) * Math.PI / 180, pitch = (o.pitch ?? 0) * Math.PI / 180;
  const dir = new THREE.Vector3(Math.cos(pitch) * Math.cos(yaw), Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch)).applyQuaternion(q0);
  cam.up.set(0, 0, 1).applyQuaternion(q0); ship.quaternion.copy(q0); cam.fov = o.fov ?? (o.ext ? 42 : 70); cam.updateProjectionMatrix();
  if (o.ext) cam.position.copy(dir).multiplyScalar(-(o.dist ?? 70)); else cam.position.set(0, 0, 0);
  cam.lookAt(cam.position.clone().add(dir)); cam.updateMatrixWorld(true);
  ship.visible = !!o.ext;
  sky.color.setRGB(1, 1, 1); sky.toe = 0;
  fold.update(w, dt, q0, axis, o.ext ? cam.position : null, o.env ?? 0.8, o.storm ?? 0, Infinity);
  if (o.amp !== undefined) fold.lensAmp *= o.amp;
  if (o.eta !== undefined) FOLD_U.uFoldEta.value = o.eta;
  stars.children[0].visible = false;
  const k = lens.update(r, scene, cam, sky.mesh, stars, fold, true, HI, sky.color, sky.toe, dt, w.phase === 'forming' ? bodies : null);
  fold.lensReady = lens.ready;
  sky.mesh.visible = stars.visible = planet.visible = k < 1;
  if (w.phase === 'transit') planet.visible = false;
  r.render(scene, cam);
  sky.mesh.visible = stars.visible = planet.visible = true;
}
const wait = (ms: number) => new Promise(ok => setTimeout(ok, ms));
/** Hoja de tomas (en columnas): cada una, tras avanzar `skip` segundos. */
async function sheet(shots: Shot[], cols: number, skip: number) {
  live = false;
  const rows = Math.ceil(shots.length / cols), W = Math.floor(innerWidth / cols), H = Math.floor(innerHeight / rows);
  r.setSize(W, H); cam.aspect = W / H;
  for (let i = 0; i < 400 && (!lens.ready || fold.k < 1); i++) { frame(0.05, shots[0]); await wait(5); }
  const c = document.createElement('canvas'); c.width = innerWidth; c.height = innerHeight; c.style.cssText = 'position:fixed;inset:0';
  const g = c.getContext('2d')!;
  for (let i = 0; i < shots.length; i++) {
    for (let k = 0; k < skip / 0.05; k++) fold.update(w, 0.05, q0, axis, null, shots[i].env ?? 0.8, shots[i].storm ?? 0, Infinity);
    frame(0.016, shots[i]); g.drawImage(r.domElement, (i % cols) * W, Math.floor(i / cols) * H, W - 2, H - 2);
  }
  document.body.append(c);
}
/** La transición entera: una toma en cada uno de los `times` (s desde que empieza la formación). */
async function form(times: number[], cols: number, o: Shot = {}) {
  live = false; T = 0; fold.k = 0;
  const rows = Math.ceil(times.length / cols), W = Math.floor(innerWidth / cols), H = Math.floor(innerHeight / rows);
  r.setSize(W, H); cam.aspect = W / H;
  lens.update(r, scene, cam, sky.mesh, stars, fold, false, HI, sky.color, 0, 0);   // cubos nuevos, para este tamaño
  for (let i = 0; i < 400 && !(lens.ready && i > 20); i++) { T = 0; frame(0.0001, o); await wait(5); }
  const c = document.createElement('canvas'); c.width = innerWidth; c.height = innerHeight; c.style.cssText = 'position:fixed;inset:0';
  const g = c.getContext('2d')!, lums: string[] = []; T = 0;
  for (let i = 0; i < times.length; i++) {
    while (T < times[i] - 1e-6) frame(Math.min(0.05, times[i] - T), o);
    frame(0.0001, o);
    g.drawImage(r.domElement, (i % cols) * W, Math.floor(i / cols) * H, W - 2, H - 2);
    g.fillStyle = '#fff'; g.font = '16px sans-serif'; g.fillText(times[i].toFixed(1) + ' s', (i % cols) * W + 8, Math.floor(i / cols) * H + 20);
    { const d = g.getImageData((i % cols) * W, Math.floor(i / cols) * H, W - 2, H - 2).data; let s = 0, b = 0; for (let k = 0; k < d.length; k += 4) { const l = (d[k] + d[k + 1] + d[k + 2]) / 3; s += l; if (l > 120) b++; } lums.push(`${times[i]} s: ${(s / d.length * 4).toFixed(1)} · ${(b / d.length * 400).toFixed(2)} %`); }
    await wait(1);
  }
  document.body.append(c); console.warn('luz media y píxeles claros · ' + lums.join(' | '));
}
let live = true, last = performance.now();
const loop = () => { if (!live) return; const n = performance.now(); frame(Math.min(0.05, (n - last) / 1000), { ext: Q.get('ext') === '1', yaw: +(Q.get('yaw') ?? 0), storm: +(Q.get('storm') ?? 0) }); last = n; requestAnimationFrame(loop); };
loop();
Object.assign(window, { __dbg: { scene: { starsJob: null }, frames: async () => {}, sheet, form, lens, fold } });

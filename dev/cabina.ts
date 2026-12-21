// Herramienta de desarrollo: la cabina sola (sin planetas, estaciones ni cielo), para ajustar su forma y sus luces sin
// esperar la escena completa. `npm run dev` y abrir /dev/cabina.html?ship=hornero. Arrastrar gira la cabeza.
// Parámetros: ship, yaw, pitch y fov (grados), start (estación de partida), libre=1 (desacoplada), sol=x,y,z (dirección
// del sol en el marco de la nave; sol=0 lo apaga), noche=1.
import * as THREE from 'three';
import catalogJson from '../src/data/catalog.json';
import { Simulation } from '../src/sim/simulation.ts';
import type { Catalog } from '../src/universe/universe.ts';
import { Cockpit, COCKPIT_LAYER } from '../src/render/cockpit/cockpit.ts';

const q = new URLSearchParams(location.search), num = (k: string, d: number) => q.has(k) ? +q.get(k)! : d;
const ship = q.get('ship') ?? 'hornero';
const sim = new Simulation(catalogJson as unknown as Catalog, 7703, q.get('start') ?? 'dep-tierra', ship);
if (q.get('libre') === '1') sim.undock();
const cockpit = new Cockpit();
cockpit.useModel(ship); cockpit.night = q.get('noche') === '1';
cockpit.boot(-10);
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.shadowMap.enabled = true;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x04060a);
const camera = new THREE.PerspectiveCamera(num('fov', 66), 1, 0.02, 100); camera.layers.enable(COCKPIT_LAYER);
const amb = new THREE.HemisphereLight(0x26303f, 0x26303f, 0.4); amb.layers.enable(COCKPIT_LAYER); scene.add(amb);
const dir = (q.get('sol') ?? '0.75,0.55,0.6').split(',').map(Number);
if (dir.length === 3) {
  const sun = new THREE.DirectionalLight(0xfff2e2, 2.2), d = new THREE.Vector3(dir[0], dir[1], dir[2]).normalize();
  sun.position.copy(d).multiplyScalar(6); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0006;
  sun.shadow.camera.left = sun.shadow.camera.bottom = -1.8; sun.shadow.camera.right = sun.shadow.camera.top = 1.8; sun.shadow.camera.layers.enable(COCKPIT_LAYER);
  sun.layers.enable(COCKPIT_LAYER); scene.add(sun); cockpit.sunDirLocal = d;
}
scene.add(cockpit.rig); scene.traverse(o => o.layers.enable(COCKPIT_LAYER));
let t = 0;
const frame = (dt: number) => {
  t += dt; sim.advance(dt);
  cockpit.view.fovDeg = camera.fov; cockpit.view.update(dt, { accelBody: new THREE.Vector3(), mainFrac: 0, rcs: false, forming: false, transit: false });
  cockpit.update(sim, dt, t, false, false); cockpit.masterActive = false;
  camera.position.copy(cockpit.view.localPos()); camera.quaternion.copy(cockpit.view.localQuat());
  renderer.render(scene, camera);
};
const resize = () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); };
addEventListener('resize', resize); resize();
/** Fija la mirada (grados) y dibuja `n` cuadros. */
const look = (yaw: number, pitch: number, n = 40, fov = camera.fov) => {
  camera.fov = fov; camera.updateProjectionMatrix(); cockpit.view.recenter();
  cockpit.view.look(-yaw * Math.PI / 180 / 0.0032, (THREE.MathUtils.radToDeg(cockpit.view.restPitch) - pitch) * Math.PI / 180 / 0.0032);
  for (let i = 0; i < n; i++) frame(0.05);
};
addEventListener('pointermove', e => { if (e.buttons) cockpit.view.look(e.movementX, e.movementY); });
Object.assign(window, { __cab: { cockpit, sim, look, frame, camera, scene, renderer, THREE } });
look(num('yaw', 0), num('pitch', THREE.MathUtils.radToDeg(cockpit.view.restPitch)), 60);
if (!q.has('quieto')) renderer.setAnimationLoop(() => frame(1 / 60));
document.title = 'cabina lista';

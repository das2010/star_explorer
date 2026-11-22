// Arranque: catálogo → simulación → ventana, HUD, paneles, audio y entrada.
import catalogJson from './data/catalog.json';
import type { Catalog } from './universe/universe.ts';
import { Simulation, WARP_LEVELS } from './sim/simulation.ts';
import { CockpitScene } from './render/scene.ts';
import { drawHud } from './ui/hud.ts';
import { Panels } from './ui/panels.ts';
import { ShipAudio } from './audio/audio.ts';
import { v3 } from './core/vec3.ts';

const catalog = catalogJson as unknown as Catalog;
let sim = new Simulation(catalog);
const glCanvas = document.getElementById('gl') as HTMLCanvasElement;
const hudCanvas = document.getElementById('hud') as HTMLCanvasElement;
const hudCtx = hudCanvas.getContext('2d')!;
const scene = new CockpitScene(glCanvas);
let panels = new Panels(sim);
const audio = new ShipAudio();
const logEl = document.getElementById('log')!;
const assistEl = document.getElementById('assist')!;
const alertEl = document.getElementById('alert')!;
const frame = document.getElementById('cockpit-frame')!;

function wirePanels() {
  panels.onSave = () => {
    try { localStorage.setItem('star-explorer-save', sim.save()); sim.say('info', 'Expedición guardada.'); }
    catch { sim.say('aviso', 'No se pudo guardar en este navegador.'); }
  };
  panels.onLoad = () => {
    let json: string | null = null;
    try { json = localStorage.getItem('star-explorer-save'); } catch { json = null; }
    if (!json) { sim.say('aviso', 'No hay una expedición guardada.'); return; }
    sim = Simulation.load(json, catalog);
    const tab = panels.tab;
    panels = new Panels(sim); panels.tab = tab; wirePanels();
    sim.say('info', 'Expedición restaurada.');
  };
  panels.audioToggle = () => { audio.start(); audio.enabled = !audio.enabled; };
  panels.sonifyToggle = () => { audio.sonifyParticles = !audio.sonifyParticles; sim.say('info', `Sonificación del detector de partículas ${audio.sonifyParticles ? 'activada' : 'desactivada'} (cuentas convertidas en clics).`); };
}
wirePanels();
if (import.meta.env.DEV) Object.assign(window, { __se: () => sim, __pn: () => panels });

// ── entrada ──
const keys = new Set<string>();
window.addEventListener('keydown', e => {
  if ((e.target as HTMLElement).tagName === 'INPUT' || (e.target as HTMLElement).tagName === 'SELECT') return;
  keys.add(e.code);
  switch (e.code) {
    case 'Comma': sim.setWarp(sim.warpIdx - 1); break;
    case 'Period': sim.setWarp(sim.warpIdx + 1); break;
    case 'Slash': sim.setWarp(0); break;
    case 'KeyZ': sim.pilot.throttle = 1; break;
    case 'KeyX': sim.pilot.throttle = 0; if (sim.ap.burn) sim.ap.burn.active = false; break;
    case 'KeyT': sim.ap.point = 'hold'; sim.ap.holdQ = null; break;
    case 'KeyR': sim.ap.point = 'killrot'; break;
    case 'KeyB': sim.ap.point = 'prograde'; break;
    case 'KeyG': sim.ap.point = 'retrograde'; break;
    case 'KeyV': scene.external = !scene.external; frame.classList.toggle('ext', scene.external); break;
    case 'KeyF': scene.fovDeg = scene.fovDeg > 40 ? 8 : 70; break;
    case 'Equal': case 'NumpadAdd': scene.fovDeg = Math.max(1, scene.fovDeg * 0.7); break;
    case 'Minus': case 'NumpadSubtract': scene.fovDeg = Math.min(90, scene.fovDeg / 0.7); break;
  }
  if (['Space', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
});
window.addEventListener('keyup', e => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());

let dragging = false, lx = 0, ly = 0;
glCanvas.addEventListener('pointerdown', e => { dragging = true; lx = e.clientX; ly = e.clientY; audio.start(); });
window.addEventListener('pointerup', () => { dragging = false; });
window.addEventListener('pointermove', e => {
  if (!dragging || !scene.external) return;
  scene.extYaw -= (e.clientX - lx) * 0.006; scene.extPitch = Math.max(-1.4, Math.min(1.4, scene.extPitch + (e.clientY - ly) * 0.006));
  lx = e.clientX; ly = e.clientY;
});
glCanvas.addEventListener('wheel', e => { if (scene.external) { scene.extDist = Math.max(30, Math.min(2000, scene.extDist * (e.deltaY > 0 ? 1.12 : 0.89))); e.preventDefault(); } }, { passive: false });

function readPilot(dt: number) {
  const k = (c: string) => (keys.has(c) ? 1 : 0);
  const p = sim.pilot;
  p.rot = v3(k('KeyE') - k('KeyQ'), k('KeyS') - k('KeyW'), k('KeyA') - k('KeyD'));
  p.trans = v3(k('KeyH') - k('KeyN'), k('KeyJ') - k('KeyL'), k('KeyI') - k('KeyK'));
  if (keys.has('ShiftLeft') || keys.has('ShiftRight')) p.throttle = Math.min(1, p.throttle + dt * 0.5);
  if (keys.has('ControlLeft') || keys.has('ControlRight')) p.throttle = Math.max(0, p.throttle - dt * 0.5);
}

// ── intro ──
const intro = document.getElementById('intro')!;
intro.innerHTML = `<div class="card">
  <h1>STAR - EXPLORER</h1><h2>EXPEDICIÓN GOLONDRINA · HR 7703 → GJ 784</h2>
  <p>Hace tres años y dos meses la sonda automática <b>Petrel</b> llegó a GJ 784, una enana roja a 3,22 años luz de la estación Umbral. Su último mensaje —que tardó todo ese tiempo en llegar— hablaba de un gigante gaseoso, dos lunas y <i>calor inexplicable</i> en una de ellas. Después, silencio.</p>
  <p>La <b>Golondrina</b> puede cruzar esa distancia en tres días. Lo que sabés de tu destino, no: es luz vieja, un catálogo y un mensaje de hace años. El motor de pliegue sólo une puntos de igual potencial gravitatorio y conserva tu velocidad relativa; todo lo demás es física.</p>
  <div class="keys"><b>W/S A/D Q/E</b> rotar · <b>H/N J/L I/K</b> trasladar (RCS)<br><b>Shift/Ctrl</b> acelerador · <b>Z/X</b> máximo/corte<br><b>T</b> mantener actitud · <b>R</b> anular rotación<br><b>, . /</b> aceleración temporal · <b>V</b> vista exterior<br><b>F, +, −</b> campo visual (telescopio de ventana)<br>Paneles a la derecha: MISIÓN, NAV, PLIEGUE, CIENCIA, SIS, GALAXIA</div>
  <p class="note">Estrellas: catálogo real (SIMBAD vía Imperial). Planetas, lunas, estación y sonda: generados para esta misión. El motor de pliegue es ficción; sus reglas están en docs/DESIGN.md.</p>
  <div class="row"><button class="big on" id="start-a">Comenzar — modo Asistido</button><button class="big" id="start-e">Comenzar — modo Experto</button></div></div>`;
const begin = (assisted: boolean) => { sim.settings.assisted = assisted; intro.style.display = 'none'; audio.start(); panels.render(true); };
document.getElementById('start-a')!.onclick = () => begin(true);
document.getElementById('start-e')!.onclick = () => begin(false);

// ── bucle ──
function resize() {
  const r = glCanvas.parentElement!.getBoundingClientRect();
  scene.resize(r.width, r.height);
  const dpr = Math.min(2, window.devicePixelRatio);
  hudCanvas.width = r.width * dpr; hudCanvas.height = r.height * dpr;
  hudCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener('resize', resize);
resize();

let last = performance.now();
let logSig = '';
function loop(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (intro.style.display === 'none') {
    readPilot(dt);
    sim.advance(dt);
    sim.tryDock();
  }
  scene.render(sim, dt);
  const r = glCanvas.parentElement!.getBoundingClientRect();
  drawHud(hudCtx, sim, scene, r.width, r.height);
  panels.render();
  audio.update(sim, dt);
  assistEl.textContent = `ASISTENTE: ${sim.ap.status}${WARP_LEVELS[sim.warpIdx] > 1 ? `  ·  ×${WARP_LEVELS[sim.warpIdx].toLocaleString('es-AR')}` : ''}`;
  const recent = sim.log.slice(-7);
  const sig = recent.map(l => l.t + l.text).join('|');
  if (sig !== logSig) {
    logSig = sig;
    logEl.innerHTML = recent.map(l => `<div class="${l.level}">${l.text.replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]!))}</div>`).join('');
  }
  const lastAlarm = [...sim.log].reverse().find(l => l.level === 'alarma');
  if (lastAlarm && sim.t - lastAlarm.t < 20 && WARP_LEVELS[sim.warpIdx] <= 10) { alertEl.style.display = 'block'; alertEl.textContent = lastAlarm.text; }
  else alertEl.style.display = 'none';
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

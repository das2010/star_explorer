// Arranque: catálogo → simulación → cabina 3D (exterior, cabina, instrumentos, consolas), audio y entrada.
import * as THREE from 'three';
import catalogJson from './data/catalog.json';
import type { Catalog } from './universe/universe.ts';
import { Simulation } from './sim/simulation.ts';
import { orbitRadiusFor } from './sim/orbiter.ts';
import { PERF } from './render/perf.ts';
import { setUltraMaps } from './render/planets.ts';
import { preloadGame, prepareViewNow } from './render/preload.ts';
import { holdWhile, pageHidden } from './render/loadClock.ts';
import { setStreamRenderer } from './render/texStream.ts';
import { STATIONS } from './universe/stations.ts';
import { CockpitScene } from './render/scene.ts';
import { Cockpit } from './render/cockpit/cockpit.ts';
import { technicalLines } from './render/cockpit/instruments.ts';
import { Panels } from './ui/panels.ts';
import type { Prefs } from './ui/panels.ts';
import { ConsoleLayer } from './ui/consoles.ts';
import type { ConsoleDef } from './ui/consoles.ts';
import { ShipAudio } from './audio/audio.ts';
import { SettingsMenu } from './ui/settings.ts';
import { tipFor, tipForScreen, tipForConsole } from './ui/tooltips.ts';
import type { TipInfo } from './ui/tooltips.ts';
import { tipForPanelEl } from './ui/paneltips.ts';
import { v3, len, sub } from './core/vec3.ts';
import { SHIP } from './ship/config.ts';
import assetRevision from 'virtual:static-asset-version';
import { loadStaticAssets } from './render/loadStaticAssets.ts';
import { assetStats } from './render/staticAssets.ts';

// Los constructores siguen siendo síncronos: sus recursos ya están decodificados antes de crear la cabina.
const assetsAt = performance.now();
if (!(import.meta.env.DEV && new URLSearchParams(location.search).has('procedural'))) await loadStaticAssets(assetRevision);
performance.measure('arranque: recursos estáticos', { start: assetsAt, end: performance.now() });
if (import.meta.env.DEV) Object.assign(window, { __assets: assetStats });

const catalog = catalogJson as unknown as Catalog;
let sim = new Simulation(catalog);
const view = document.getElementById('view')!;
const glCanvas = document.getElementById('gl') as HTMLCanvasElement;
const techCanvas = document.getElementById('tech') as HTMLCanvasElement;
const techCtx = techCanvas.getContext('2d')!;
const fpsEl = document.createElement('div'); fpsEl.id = 'fps'; view.appendChild(fpsEl);
// paso a la sala de mando de la estación: fundido a negro con rótulo y un botón con la tecla G
const fadeEl = document.createElement('div');
fadeEl.style.cssText = 'position:absolute;inset:0;background:#000;opacity:0;pointer-events:none;display:flex;align-items:flex-end;justify-content:center;padding-bottom:18%;color:#d8d2c2;font:500 15px system-ui,sans-serif;letter-spacing:.08em;z-index:30';
view.appendChild(fadeEl);
const roomBtn = document.createElement('button');
roomBtn.style.cssText = 'position:absolute;left:50%;transform:translateX(-50%);bottom:calc(36% + 6px);z-index:25;display:none;padding:6px 14px;border-radius:6px;border:1px solid #6b5a33;background:rgba(10,12,16,.72);color:#ffcf7a;font:600 13px system-ui,sans-serif;cursor:pointer';
view.appendChild(roomBtn);
const toggleRoom = async () => {
  if (scene.transfer || !started) return;
  if (scene.stationView) scene.beginTransfer(scene.stationView, false);
  else if (sim.ship.docked && STATIONS[sim.ship.docked]) {
    // la primera vez, la sala (y el exterior, que se ve en el paso por la escotilla) se preparan antes de cruzar
    const id = sim.ship.docked;
    if (!(await ensureView(`sala:${id}`, 'PREPARANDO LA SALA DE MANDO')) || sim.ship.docked !== id || scene.transfer || scene.stationView) return;
    scene.beginTransfer(id, true);
  } else return;
  audio.hatch();
};
roomBtn.onclick = () => void toggleRoom();
/** Vista exterior (V): la primera vez se prepara antes de mostrarla. */
async function toggleExterior() {
  if (!scene.external && !(await ensureView('ext', 'PREPARANDO LA VISTA EXTERIOR'))) return;
  scene.external = !scene.external;
}
const cockpit = new Cockpit();
// el suavizado MSAA se fija al crear el contexto WebGL: se lee de las preferencias guardadas antes de crearlo
const PREF_KEY = 'star-explorer-prefs';
let msaaBoot = true;
try { msaaBoot = (JSON.parse(localStorage.getItem(PREF_KEY) ?? '{}') as Partial<Prefs>).msaa ?? true; } catch { /* sin preferencias */ }
// (en desarrollo, …/?msaa=0 arranca sin MSAA: para comparar imágenes píxel a píxel entre caminos de dibujo)
if (import.meta.env.DEV && new URLSearchParams(location.search).get('msaa') === '0') msaaBoot = false;
const scene = new CockpitScene(glCanvas, cockpit, { antialias: msaaBoot });
setStreamRenderer(scene.renderer);   // mapas máximos de los planetas: subida por partes
const audio = new ShipAudio();

// ── consolas (las antiguas pestañas, ahora en la cabina) ──
const DEFS: ConsoleDef[] = [
  { id: 'nav', title: 'NAVEGACIÓN', key: '1', tabs: ['nav', 'warp', 'gal'], pxW: 470 },
  { id: 'sys', title: 'SISTEMAS', key: '2', tabs: ['sys'], pxW: 440 },
  { id: 'sci', title: 'CIENCIA', key: '3', tabs: ['sci'], pxW: 640 },
  { id: 'log', title: 'BITÁCORA', key: '4', tabs: ['mis'], pxW: 420 },
];
const consoles = new ConsoleLayer(view, cockpit.model.anchors, DEFS, cockpit.model.deployed);
// marco y brazo articulado de la pantalla de ciencia siguen su pose (guardada ↔ desplegada)
consoles.onPose = (id, a, t) => {
  if (id !== 'sci') return;
  const { bezel, arm, pivot } = cockpit.model.sciArm;
  const show = t > 0.02;
  bezel.visible = show; arm.visible = show;
  if (!show) return;
  bezel.position.copy(a.pos).addScaledVector(a.normal, -0.012);
  bezel.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(a.right, a.up, a.normal));
  bezel.scale.set(a.widthM + 0.026, a.heightM + 0.026, 1);
  const foot = a.pos.clone().addScaledVector(a.up, -a.heightM / 2).addScaledVector(a.normal, -0.02);
  const d = foot.clone().sub(pivot);
  arm.position.copy(pivot).addScaledVector(d, 0.5);
  arm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
  arm.scale.set(1, Math.max(0.001, d.length()), 1);
};
const panels = new Panels(sim, DEFS.map(d => ({ id: d.id, title: d.title, key: `[${d.key}]`, tabs: d.tabs, root: consoles.items.get(d.id)!.el })));
panels.powered = id => cockpit.consolePowered(sim, id);
scene.onResize = () => { cockpit.pxH = scene.bufferSize().h; };   // también cuando la resolución dinámica cambia el búfer

try { Object.assign(panels.prefs, JSON.parse(localStorage.getItem(PREF_KEY) ?? '{}') as Partial<Prefs>); } catch { /* sin preferencias guardadas */ }
const applyPrefs = () => {
  cockpit.view.effects = panels.prefs.effects;
  audio.enabled = panels.prefs.sound; audio.volume = panels.prefs.volume;
  const P = panels.prefs;
  scene.setGraphics({ renderScale: P.renderScale, shadows: P.shadows, exposure: P.exposure, glow: P.glow, fovScale: P.fovScale, particles: P.particles });
  scene.setDynamic(P.dynRes ?? true, P.fpsCap > 0 ? P.fpsCap : 60, P.dynMin ?? 0.5);
  setUltraMaps((P.planetMaps ?? 'normal') === 'max');
  cockpit.night = !!P.night; cockpit.dimLevel = P.screenDim ?? 5;
  cockpit.glassFx = P.glassFx; cockpit.reflections = P.reflections ?? 2; cockpit.particles = P.particles;
  scene.fold.calm = !!P.foldCalm;
  cockpit.pxH = scene.bufferSize().h;
  fpsEl.style.display = P.showFps ? 'block' : 'none';
  techCanvas.style.display = panels.prefs.technical ? 'block' : 'none';
  try { localStorage.setItem(PREF_KEY, JSON.stringify(panels.prefs)); } catch { /* almacenamiento no disponible */ }
};
panels.onPrefs = applyPrefs;
applyPrefs();

/** Momento (reloj real) del último guardado, manual o automático: para no perder la expedición al cerrar la pestaña. */
let lastSaveMs = 0;
// Ctrl baja el acelerador y Ctrl+W cierra la pestaña: antes de cerrar o recargar con progreso sin guardar, el navegador
// pregunta. Sólo en la versión publicada (en desarrollo, Vite recarga la página solo)
window.addEventListener('beforeunload', e => {
  if (import.meta.env.DEV || !started || (lastSaveMs > 0 && performance.now() - lastSaveMs < 30_000)) return;
  e.preventDefault(); e.returnValue = '';
});
panels.onSave = () => {
  try { localStorage.setItem('star-explorer-save', sim.save()); lastSaveMs = performance.now(); sim.say('info', 'Expedición guardada.'); }
  catch { sim.say('aviso', 'No se pudo guardar en este navegador.'); }
};
panels.onLoad = () => {
  let json: string | null = null;
  try { json = localStorage.getItem('star-explorer-save'); } catch { json = null; }
  if (!json) { sim.say('aviso', 'No hay una expedición guardada.'); return; }
  sim = Simulation.load(json, catalog);
  panels.sim = sim;
  sim.say('info', 'Expedición restaurada.');
};
panels.audioToggle = () => { audio.start(); panels.prefs.sound = !panels.prefs.sound; applyPrefs(); };
// ajustes del juego: pulsador AJUSTES del tablero, tecla O o la bitácora; la simulación queda en pausa mientras está abierto
// ── ayuda de controles (F1) ──
const helpEl = document.createElement('div');
helpEl.id = 'help';
const HK = (rows: [string, string][]) => `<div class="hk">${rows.map(([k, d]) => `<b>${k}</b><span>${d}</span>`).join('')}</div>`;
helpEl.innerHTML = `<div class="help-card" role="dialog" aria-label="Controles"><h2>CONTROLES · F1</h2><div class="help-cols"><div>
  <h3>Actitud y empuje</h3>${HK([['W/S A/D Q/E', 'cabeceo · guiñada · rolido'], ['H/N J/L I/K', 'trasladar con RCS'], ['Shift / Ctrl', 'subir / bajar el acelerador'], ['Z / X', 'empuje máximo / corte (X también con una consola abierta)'], ['T · R', 'mantener actitud · anular rotación'], ['B · G', 'apuntar prógrado · retrógrado (acoplada, G: sala de mando)'], ['U', 'sombra del tanque: popa al Sol (el LH₂ casi no hierve)']])}
  <h3>Objetivo y piloto IA</h3>${HK([['Tab · Shift+Tab', 'objetivo siguiente · anterior (por distancia)'], ['clic en el cielo', 'el contacto más cercano al puntero'], ['Y', 'piloto IA: ir al objetivo o desconectarlo (también con una consola abierta)']])}
  <h3>Tiempo</h3>${HK([[', · .', 'menos · más aceleración temporal'], ['/', 'tiempo real'], ['Mayús + .', 'saltar una espera larga a la vez (ventana de partida, corrección o encendido) o, en un pliegue, adelantar hasta 15 s antes de la salida; también en NAV [1]']])}
  </div><div>
  <h3>Consolas</h3>${HK([['1 · 2 · 3 · 4', 'navegación · sistemas · ciencia · bitácora (la misma tecla vuelve al frente)'], ['Esc', 'cerrar la consola y mirar al frente'], ['clic', 'teclas, pulsadores, pantallas y consolas']])}
  <h3>Vista</h3>${HK([['arrastrar', 'mirar · rueda: inclinarse hacia lo que se mira'], ['doble clic', 'volver al frente'], ['C', 'vista libre con el ratón'], ['V', 'vista exterior (arrastrar: orbitar · rueda: distancia)'], ['F · + · −', 'telescopio · acercar · alejar'], ['P', 'parasol'], ['M', 'telemetría extensa']])}
  <h3>Partida</h3>${HK([['O', 'ajustes'], ['F1', 'esta ayuda']])}
  </div></div><p class="note">Con una consola abierta, los mandos de vuelo del teclado quedan bloqueados (salvo X y Y) para no maniobrar sin querer.</p></div>`;
document.body.appendChild(helpEl);
const toggleHelp = (open = !helpEl.classList.contains('open')) => helpEl.classList.toggle('open', open);
helpEl.addEventListener('pointerdown', () => toggleHelp(false));

const settings = new SettingsMenu({ panels, audio, applyPrefs, gfxInfo: () => ({ ...scene.bufferSize(), fov: scene.baseFov, msaaActive: msaaBoot }), onToggle: open => { cockpit.settingsOpen = open; if (open) { keys.clear(); focusConsole(null); } } });
panels.onSettings = () => settings.toggle();
panels.sonifyToggle = () => { audio.sonifyParticles = !audio.sonifyParticles; sim.say('info', `Sonificación del detector de partículas ${audio.sonifyParticles ? 'activada' : 'desactivada'} (cuentas convertidas en clics).`); };
if (import.meta.env.DEV) Object.assign(window, { __perf: PERF, __se: () => sim, __pn: () => panels, __ck: () => cockpit, __sc: () => scene, __au: () => audio });

// ── consulta de consolas y pantallas ──
let started = false;
function focusConsole(id: string | null) {
  if (id && consoles.focused === id) id = null;            // la misma tecla vuelve al frente
  consoles.setFocused(id);
  if (!id) lockNoticeFor = null;
  for (const h of panels.hosts) h.focused = h.id === id;
  if (id) {
    const a = cockpit.model.deployed.get(id) ?? cockpit.model.anchors.get(id)!;
    cockpit.view.focusOn(id, { pos: a.pos, normal: a.normal, heightM: a.heightM, widthM: a.widthM }, 0.86);
    panels.render(true);
  } else cockpit.view.recenter();
}
function focusScreen(id: string) {
  const scr = cockpit.model.screens.get(id);
  if (!scr) return;
  if (cockpit.view.focus === `scr:${id}`) { cockpit.view.recenter(); return; }
  consoles.setFocused(null); for (const h of panels.hosts) h.focused = false;
  const g = (scr.mesh.geometry as THREE.PlaneGeometry).parameters;
  cockpit.view.focusOn(`scr:${id}`, { pos: scr.center, normal: scr.normal, heightM: g.height, widthM: g.width }, 0.7);
}
const flightLocked = () => !!consoles.focused;
/** Consola para la que ya se avisó que bloquea los mandos de vuelo (se vuelve a avisar al abrir otra). */
let lockNoticeFor: string | null = null;

// ── teclado ──
const keys = new Set<string>();
window.addEventListener('keydown', e => {
  const tag = (e.target as HTMLElement).tagName;
  if (settings.open) {
    // con los ajustes abiertos sólo valen Esc y O (cerrar); el resto del teclado es del panel
    if ((e.code === 'Escape' || e.code === 'KeyO') && !e.repeat) { e.preventDefault(); settings.close(); }
    return;
  }
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') { if (e.code === 'Escape') (e.target as HTMLElement).blur(); return; }
  if (!started) return;
  // ayuda de controles: F1 la abre y la cierra; Esc también la cierra (el resto del teclado sigue andando)
  if (e.code === 'F1') { e.preventDefault(); if (!e.repeat) toggleHelp(); return; }
  if (e.code === 'Escape' && helpEl.classList.contains('open')) { toggleHelp(false); return; }
  if (e.code === 'Escape' && scene.external) { scene.extTarget.set(0, 0, 0); scene.extDist = scene.extHome; return; }
  if (e.code === 'Escape') {
    if (document.pointerLockElement) document.exitPointerLock();
    focusConsole(null); cockpit.view.recenter(); return;
  }
  if (!e.code && (e.key === 'º' || e.key === '`')) { panels.runAction('technical'); return; }
  // consolas y vista: siempre disponibles (las teclas que alternan ignoran la repetición automática)
  if (e.repeat && ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Backquote', 'IntlBackslash', 'KeyM', 'KeyC', 'KeyV', 'KeyF'].includes(e.code)) return;
  switch (e.code) {
    case 'Digit1': focusConsole('nav'); return;
    case 'Digit2': focusConsole('sys'); return;
    case 'Digit3': focusConsole('sci'); return;
    case 'Digit4': focusConsole('log'); return;
    case 'Backquote': case 'IntlBackslash': case 'KeyM': panels.runAction('technical'); return;
    case 'KeyC': if (document.pointerLockElement) document.exitPointerLock(); else { focusConsole(null); void glCanvas.requestPointerLock(); } return;
    case 'KeyV': if (!e.repeat) void toggleExterior(); return;
    case 'KeyG': if (scene.stationView || scene.transfer || (sim.ship.docked && STATIONS[sim.ship.docked]?.crewed !== false)) { if (!e.repeat) void toggleRoom(); return; } break;   // acoplada: sala de mando; libre: apuntar retrógrado
    case 'KeyP': if (!e.repeat) cockpit.visorTarget = cockpit.visorTarget > 0.5 ? 0 : 1; return;
    case 'KeyO': if (!e.repeat) settings.toggle(); return;
    case 'KeyF': scene.fovDeg = scene.fovDeg > 40 ? 8 : scene.baseFov; return;
    case 'Equal': case 'NumpadAdd': scene.fovDeg = Math.max(1, scene.fovDeg * 0.7); return;
    case 'Minus': case 'NumpadSubtract': scene.fovDeg = Math.min(90, scene.fovDeg / 0.7); return;
    case 'Comma': sim.setWarp(sim.warpIdx - 1); cockpit.flashKey('warp', '-1', performance.now() / 1000); return;
    case 'Period': if (e.shiftKey) { if (!e.repeat) panels.runAction('skip'); return; } sim.setWarp(sim.warpIdx + 1); cockpit.flashKey('warp', '1', performance.now() / 1000); return;
    case 'Slash': sim.setWarp(0); cockpit.flashKey('warp', '0', performance.now() / 1000); return;
    case 'Tab': e.preventDefault(); if (!e.repeat) { const d = e.shiftKey ? '-1' : '1'; panels.runAction('tgt', d); cockpit.flashKey('tgt', d, performance.now() / 1000); } return;
    // órdenes, no mandos de vuelo: también con una consola abierta (la de NAV ofrece «Piloto IA · tecla Y», y cortar
    // el empuje es la orden de seguridad)
    case 'KeyY': if (!e.repeat) { panels.runAction('ai', 'toggle'); cockpit.flashKey('ai', 'toggle', performance.now() / 1000); } return;
    case 'KeyX': sim.manualOverride('corte de empuje.'); sim.pilot.throttle = 0; if (sim.ap.burn) sim.ap.burn.active = false; return;
  }
  // mandos de vuelo: bloqueados mientras se opera una consola (sin maniobras accidentales); la primera vez que se aprieta
  // uno con la consola abierta se dice por qué no responde (una vez por consola abierta)
  if (flightLocked()) {
    const FLIGHT = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyH', 'KeyN', 'KeyJ', 'KeyL', 'KeyI', 'KeyK', 'KeyZ', 'KeyT', 'KeyR', 'KeyB', 'KeyG', 'KeyU', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight'];
    if (!e.repeat && FLIGHT.includes(e.code) && lockNoticeFor !== consoles.focused) {
      lockNoticeFor = consoles.focused;
      sim.say('info', 'Consola abierta: los mandos de vuelo del teclado están bloqueados para no maniobrar sin querer (X corta el empuje y Y maneja el piloto IA igual). Esc vuelve al frente.');
    }
    return;
  }
  keys.add(e.code);
  switch (e.code) {
    case 'KeyZ': sim.manualOverride('empuje manual.'); sim.pilot.throttle = 1; break;
    case 'KeyT': sim.manualOverride('orden de actitud manual.'); sim.ap.point = 'hold'; sim.ap.holdQ = null; cockpit.flashKey('point', 'hold', performance.now() / 1000); break;
    case 'KeyR': sim.manualOverride('orden de actitud manual.'); sim.ap.point = 'killrot'; cockpit.flashKey('point', 'killrot', performance.now() / 1000); break;
    case 'KeyB': sim.manualOverride('orden de actitud manual.'); sim.ap.point = 'prograde'; cockpit.flashKey('point', 'prograde', performance.now() / 1000); break;
    case 'KeyG': sim.manualOverride('orden de actitud manual.'); sim.ap.point = 'retrograde'; cockpit.flashKey('point', 'retrograde', performance.now() / 1000); break;
    case 'KeyU': sim.manualOverride('orden de actitud manual.'); sim.ap.point = 'sombra'; cockpit.flashKey('point', 'sombra', performance.now() / 1000); break;
  }
  if (['Space', 'ArrowUp', 'ArrowDown', 'Tab'].includes(e.code)) e.preventDefault();
});
window.addEventListener('keyup', e => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());

/** Deflexión del controlador de rotación (−1…1 por eje: rolido, cabeceo, guiñada); vuelve a 0 al soltarlo. */
const stickDefl = { x: 0, y: 0, z: 0 };
let stickDrag: { x: number; y: number } | null = null;
function readPilot(dt: number) {
  const p = sim.pilot;
  if (flightLocked()) { p.rot = v3(); p.trans = v3(); keys.clear(); stickDrag = null; stickDefl.x = stickDefl.y = stickDefl.z = 0; return; }
  const k = (c: string) => (keys.has(c) ? 1 : 0);
  // teclado + deflexión del controlador de rotación agarrado con el ratón
  const cl = (x: number) => Math.max(-1, Math.min(1, x));
  p.rot = v3(cl(k('KeyE') - k('KeyQ') + stickDefl.x), cl(k('KeyS') - k('KeyW') + stickDefl.y), cl(k('KeyA') - k('KeyD') + stickDefl.z));
  p.trans = v3(k('KeyH') - k('KeyN'), k('KeyJ') - k('KeyL'), k('KeyI') - k('KeyK'));
  if (keys.has('ShiftLeft') || keys.has('ShiftRight')) p.throttle = Math.min(1, p.throttle + dt * 0.5);
  if (keys.has('ControlLeft') || keys.has('ControlRight')) p.throttle = Math.max(0, p.throttle - dt * 0.5);
  // empuje a mano durante un encuentro del piloto IA: el piloto toma el mando
  if (p.throttle > 0 && sim.ai.active && sim.ai.goal !== 'orient') sim.manualOverride('empuje manual.');
}

// ── ratón: mirar (botón derecho / vista libre), operar controles (izquierdo) ──
const ray = new THREE.Raycaster();
ray.layers.set(1);
let lastHit: THREE.Intersection | null = null;
function pick(clientX: number, clientY: number): THREE.Object3D | null {
  const r = glCanvas.getBoundingClientRect();
  const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, scene.camera);
  const room = scene.stationView && !scene.transfer ? scene.currentRoom : null;   // en la sala: los controles de su consola
  const hits = ray.intersectObjects(room ? room.pickables : cockpit.model.pickables, false);
  lastHit = hits[0] ?? null;
  return hits[0]?.object ?? null;
}
/** Tecla de un panel táctil bajo el último rayo (por coordenada de textura). */
function touchKeyAt(screenId: string) {
  const uv = lastHit?.uv;
  return uv ? cockpit.keyAt(screenId, uv.x, uv.y) : null;
}
function controlOf(o: THREE.Object3D | null) {
  let n: THREE.Object3D | null = o;
  while (n) { if (n.userData.control || n.userData.screen || n.userData.console) return n.userData; n = n.parent; }
  return null;
}
let looking = false, lx = 0, ly = 0;
let leverDrag: { y: number; thr: number } | null = null;
let visorDrag: { y: number; s: number; moved: boolean } | null = null;
/**
 * Pulsación pendiente: al soltar sin haber movido el puntero se resuelve como clic (operar un control, abrir una
 * consola o una pantalla); si el puntero se desplaza más de unos píxeles, es un arrastre y mueve la cabeza.
 */
let press: { x: number; y: number; act: (() => void) | null; dragged: boolean } | null = null;
const DRAG_PX = 6;

/** Qué haría un clic en este punto (se decide al apretar, se ejecuta al soltar). */
function clickAction(clientX: number, clientY: number): (() => void) | null {
  const ud = controlOf(pick(clientX, clientY));
  if (!ud) return null;
  if (ud.console) { const id = ud.console as string; return consoles.focused !== id ? () => focusConsole(id) : null; }
  if (ud.screen) {
    const scr = cockpit.model.screens.get(ud.screen as string);
    if (scr?.kind === 'touch') {
      const k = touchKeyAt(scr.id);
      const pt = lastHit ? cockpit.rig.worldToLocal(lastHit.point.clone()) : null;
      return k ? () => { if (pt) audio.touch(pt); panels.runAction(k.act, k.v); cockpit.flashKey(k.act, k.v, performance.now() / 1000); } : null;
    }
    const id = ud.screen as string;
    return () => focusScreen(id);
  }
  const ctl = cockpit.model.controls.find(c => c.id === ud.control);
  if (!ctl) return null;
  return () => {
    audio.relay({ x: ctl.pos.x, y: ctl.pos.y, z: ctl.pos.z });
    if (ctl.act === 'master') { cockpit.masterActive = false; return; }
    panels.runAction(ctl.act, ctl.v);
  };
}
/** Sala de mando: qué haría un clic sobre la consola de la estación (nada fuera de sus controles). */
function roomAction(clientX: number, clientY: number): () => void {
  const room = scene.currentRoom, id = room?.controlAt(pick(clientX, clientY)) ?? null;
  if (!room || !id) return () => { /* clic sobre la sala: nada */ };
  return () => { const snd = room.press(id); if (snd === 'switch') audio.relay({ x: 0.7, y: -0.3, z: -0.4 }); else if (snd === 'key') audio.touch({ x: 0.7, y: 0, z: -0.4 }); };
}
/** Clic sobre el cielo (sin control debajo): el contacto más cercano al puntero pasa a ser el objetivo. */
function skyPick(clientX: number, clientY: number) {
  const r = glCanvas.getBoundingClientRect();
  if (scene.external && scene.pickShip(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1)) return; // clic sobre la nave
  const id = scene.pickContact(sim, clientX - r.left, clientY - r.top, r.width, r.height);
  if (id && id !== sim.targetId) { panels.runAction('tgt', id); audio.touch({ x: 0.3, y: 0, z: -0.3 }); }
}
function beginPress(e: PointerEvent, act: (() => void) | null) {
  press = { x: e.clientX, y: e.clientY, act, dragged: false };
  lx = e.clientX; ly = e.clientY;
}

glCanvas.addEventListener('contextmenu', e => e.preventDefault());
glCanvas.addEventListener('pointerdown', e => {
  audio.start();
  if (!started) return;
  if (scene.external && e.button === 0) { beginPress(e, null); return; } // arrastre: orbitar; clic: elegir objetivo
  // en la sala de mando: un clic opera la consola de la estación; un arrastre mueve la cabeza
  if (scene.stationView && !scene.transfer && e.button === 0 && !document.pointerLockElement) { beginPress(e, roomAction(e.clientX, e.clientY)); return; }
  if (scene.external || scene.stationView || scene.transfer || e.button === 2 || document.pointerLockElement) { looking = true; lx = e.clientX; ly = e.clientY; view.classList.add('looking'); return; }
  if (e.button !== 0) return;
  const ud = controlOf(pick(e.clientX, e.clientY));
  if (ud?.control === 'throttle') { leverDrag = { y: e.clientY, thr: sim.pilot.throttle }; glCanvas.setPointerCapture(e.pointerId); return; }
  if (ud?.control === 'visor') { visorDrag = { y: e.clientY, s: cockpit.visorTarget, moved: false }; glCanvas.setPointerCapture(e.pointerId); return; }
  if (ud?.control === 'stick' && !flightLocked()) { stickDrag = { x: e.clientX, y: e.clientY }; glCanvas.setPointerCapture(e.pointerId); view.classList.add('looking'); return; }
  beginPress(e, clickAction(e.clientX, e.clientY));
});
// consola en reposo: un clic la abre; un arrastre que empieza sobre ella mueve la cabeza
consoles.onPress = (id, e) => beginPress(e, () => focusConsole(id));
window.addEventListener('pointerup', () => {
  if (press && !press.dragged) { if (press.act) press.act(); else skyPick(press.x, press.y); }
  // parasol: un clic sin arrastre lo sube o lo baja del todo
  if (visorDrag && !visorDrag.moved) cockpit.visorTarget = cockpit.visorTarget > 0.5 ? 0 : 1;
  visorDrag = null;
  press = null; looking = false; leverDrag = null;
  stickDrag = null; stickDefl.x = stickDefl.y = stickDefl.z = 0; // el controlador vuelve al centro (resorte)
  view.classList.remove('looking');
});
window.addEventListener('pointermove', e => {
  if (stickDrag) {
    // deflexión proporcional: plena a ~90 px, con zona muerta; arriba = empujar (nariz abajo), abajo = tirar
    const dz = (d: number) => Math.abs(d) < 6 ? 0 : Math.max(-1, Math.min(1, (d - Math.sign(d) * 6) / 84));
    const dx = dz(e.clientX - stickDrag.x), dy = dz(e.clientY - stickDrag.y);
    stickDefl.y = dy;
    if (e.altKey) { stickDefl.x = dx; stickDefl.z = 0; } else { stickDefl.z = -dx; stickDefl.x = 0; }
    return;
  }
  if (leverDrag) { sim.pilot.throttle = Math.max(0, Math.min(1, leverDrag.thr + (leverDrag.y - e.clientY) / 160)); return; }
  if (visorDrag) {
    // la barra sigue al puntero: hacia abajo despliega
    const d = e.clientY - visorDrag.y;
    if (Math.abs(d) > 4) visorDrag.moved = true;
    if (visorDrag.moved) cockpit.visorTarget = Math.max(0, Math.min(1, visorDrag.s + d / 260));
    return;
  }
  if (document.pointerLockElement === glCanvas) { cockpit.view.look(e.movementX, e.movementY, panels.prefs.sensitivity); return; }
  if (press && !press.dragged && Math.hypot(e.clientX - press.x, e.clientY - press.y) > DRAG_PX) {
    press.dragged = true; looking = true; view.classList.add('looking');
    window.getSelection()?.removeAllRanges();
  }
  if (looking) {
    const dx = e.clientX - lx, dy = e.clientY - ly; lx = e.clientX; ly = e.clientY;
    if (scene.external) { scene.extYaw -= dx * 0.006; scene.extPitch = Math.max(-1.4, Math.min(1.4, scene.extPitch + dy * 0.006)); }
    else { consoles.setFocused(null); for (const h of panels.hosts) h.focused = false; const k = panels.prefs.invertDrag ? -1 : 1; cockpit.view.look(k * dx, k * dy, panels.prefs.sensitivity); } // por omisión se "toma" la escena (la vista libre C sigue como ratón normal)
    return;
  }
  hoverX = e.clientX; hoverY = e.clientY;
});
let hoverX = -1, hoverY = -1, hoverT = 0;
let hoverConsole: string | null = null;
// posición del cursor en toda la ventana (también sobre las consolas y los ajustes, para la ayuda por opción)
window.addEventListener('pointermove', e => { hoverX = e.clientX; hoverY = e.clientY; }, true);
// las consolas en reposo también muestran su ayuda
for (const [id, it] of consoles.items) {
  it.el.addEventListener('pointerenter', () => { hoverConsole = consoles.focused === id ? null : id; });
  it.el.addEventListener('pointerleave', () => { hoverConsole = null; });
  it.el.addEventListener('pointermove', e => { hoverX = e.clientX; hoverY = e.clientY; });
}
const tipEl = document.createElement('div');
tipEl.id = 'tip';
document.body.appendChild(tipEl);   // por encima de las consolas y del menú de ajustes
let tipKey = '';
function showTip(t: TipInfo | null, lit: boolean) {
  if (!t) { tipEl.style.display = 'none'; tipKey = ''; return; }
  const key = t.title + t.body + lit;
  if (key !== tipKey) {
    tipKey = key;
    tipEl.innerHTML = `<b>${t.title}</b>${lit ? ' <span class="on">· activo</span>' : ''}<div>${t.body}</div>${t.key ? `<span class="k">${t.key}</span>` : ''}`;
  }
  tipEl.style.display = 'block';
  const x = Math.min(hoverX + 18, window.innerWidth - tipEl.offsetWidth - 8), y = Math.min(hoverY + 20, window.innerHeight - tipEl.offsetHeight - 8);
  tipEl.style.transform = `translate(${x}px, ${y}px)`;
}
glCanvas.addEventListener('dblclick', e => {
  if (!started) return;
  if (scene.external) {
    // vista externa: centrar la órbita en la parte de la nave bajo el puntero (y acercarse un poco)
    const r = glCanvas.getBoundingClientRect();
    const hit = scene.pickShip(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    if (hit) { scene.extTarget.copy(hit); scene.extDist = Math.max(9, Math.min(scene.extDist, 24)); }
    return;
  }
  focusConsole(null); cockpit.view.recenter();
});
// rueda: en cabina, inclinar el torso hacia donde se mira (acercarse a leer un panel); en vista exterior, distancia
glCanvas.addEventListener('wheel', e => {
  if (scene.external) scene.extDist = Math.max(9, Math.min(2000, scene.extDist * (e.deltaY > 0 ? 1.12 : 0.89)));
  else if (started) cockpit.view.leanBy(Math.max(-0.12, Math.min(0.12, -e.deltaY * (e.deltaMode === 1 ? 0.013 : 0.0004))));
  e.preventDefault();
}, { passive: false });
document.addEventListener('pointerlockchange', () => view.classList.toggle('freelook', document.pointerLockElement === glCanvas));

// ── intro ──
const intro = document.getElementById('intro')!;
// estación de partida: Umbral (el escenario original, a 3,22 ly de GJ 784) o Selene (órbita lunar, a 20 ly, con escalas)
const STARTS: Record<string, { h2: string; p1: string; p2: string }> = {
  umbral: {
    h2: 'EXPEDICIÓN GOLONDRINA · HR 7703 → GJ 784',
    p1: 'Hace tres años y dos meses la sonda automática <b>Petrel</b> llegó a GJ 784, una enana roja a 3,22 años luz de la estación Umbral. Su último mensaje —que tardó todo ese tiempo en llegar— hablaba de un gigante gaseoso, dos lunas y <i>calor inexplicable</i> en una de ellas. Después, silencio.',
    p2: 'La <b>Golondrina</b> puede cruzar esa distancia en tres días. Lo que sabés de tu destino, no: es luz vieja, un catálogo y un mensaje de hace años. El motor de pliegue sólo une puntos de igual potencial gravitatorio y conserva tu velocidad relativa; todo lo demás es física.',
  },
  selene: {
    h2: 'EXPEDICIÓN GOLONDRINA · SOL → GJ 784',
    p1: 'La <b>Estación Selene</b> es una estación científica autopropulsada en órbita de la Luna: radar, telescopio y laboratorios, y un reactor con motores eléctricos para cambiar de órbita o volver a la Tierra. Es también el puerto de partida hacia las estrellas cercanas. La sonda automática <b>Petrel</b> llegó a GJ 784, una enana roja a 20 años luz, y su último mensaje hablaba de un gigante gaseoso, dos lunas y <i>calor inexplicable</i> en una de ellas. Después, silencio.',
    p2: 'El pliegue de la <b>Golondrina</b> alcanza 12 años luz por salto: hacen falta escalas y semanas. El motor sólo une puntos de igual potencial gravitatorio y conserva tu velocidad relativa; volver a la Luna, que está en otro nivel de energía que el resto del universo conocido, es el último desafío.',
  },
  'dep-tierra': {
    h2: 'DEPÓSITO TIERRA–LUNA L1 · SISTEMA SOLAR',
    p1: 'El <b>depósito Tierra–Luna</b> es una estación automática en el punto L1 de la Tierra y la Luna: tanques de LH₂, suministros y un brazo robótico que cambia los tanques de las naves. Mantiene la posición con sus propulsores (el punto es inestable).',
    p2: 'La <b>Golondrina</b> parte acoplada a él, con los tanques llenos. Desde acá el piloto IA planifica los viajes dentro del Sistema Solar; volver a las estrellas pide alejarse de la marea de la Tierra y la Luna.',
  },
  cuerpo: {
    h2: 'VIAJE LIBRE · SISTEMA SOLAR',
    p1: 'La <b>Golondrina</b> empieza en órbita del planeta o la luna que elijas, con los tanques llenos y sin guion: vos elegís el destino y el piloto IA planifica el viaje. Los planetas tienen sus órbitas reales y las lunas principales también; están donde los pone la fecha de la partida.',
    p2: 'La mecánica orbital manda: una ventana de lanzamiento puede estar a meses o años, y un destino puede pedir más Δv del que lleva la nave (≈ 4 km/s). Las lunas chicas muy adentro del pozo de su planeta (Fobos, Deimos, Mimas) no tienen órbita estable a su alrededor.',
  },
};
/** Textos de la partida con la Albatros (larga distancia: depósitos en el Sistema Solar y motor de pliegue). */
const STARTS_ALB: Record<string, { h2: string; p1: string; p2: string }> = {
  umbral: {
    h2: 'EXPEDICIÓN ALBATROS · HR 7703 → GJ 784',
    p1: 'Hace tres años y dos meses la sonda automática <b>Petrel</b> llegó a GJ 784, una enana roja a 3,22 años luz de la estación Umbral. Su último mensaje hablaba de un gigante gaseoso, dos lunas y <i>calor inexplicable</i> en una de ellas. Después, silencio.',
    p2: 'La <b>Albatros</b> (ECL-2) lleva un motor de pliegue para una burbuja doce veces la de la Golondrina: 48 GJ para formarla, un acumulador de 120 GJ que tarda un día y medio en cargarse y ≈ 200 c sin vaciarlo (3,22 años luz en unos seis días). Y ≈ 17 km/s de Δv con sus tanques desmontables, soporte vital para diez años y depósitos en el Sistema Solar.',
  },
  'dep-tierra': {
    h2: 'ALBATROS · DEPÓSITO TIERRA–LUNA → NEPTUNO → TIERRA',
    p1: 'La <b>Albatros</b> (ECL-2) parte acoplada al <b>depósito Tierra–Luna L1</b>, con el tanque central de 160 t y los doce tanques desmontables de 46 t llenos (≈ 17 km/s de Δv). Ocho motores nucleares térmicos, cuatro tripulantes, soporte vital para diez años y motor de pliegue.',
    p2: 'El depósito de <b>Neptuno</b> está en el L1 de Neptuno y Tritón: elegilo como objetivo y el piloto IA planifica el viaje (unos nueve años), la captura y el encuentro; ahí se cambian los tanques y se reponen los suministros para volver. La mecánica orbital decide todo lo demás.',
  },
  selene: {
    h2: 'ALBATROS · TIERRA → NEPTUNO → TIERRA',
    p1: 'La <b>Albatros</b> (ECL-2) es la nave de larga distancia del Sistema Solar: ocho motores nucleares térmicos, un tanque central de 160 t de LH₂ y doce tanques desmontables de 46 t que suelta al vaciarlos. Cuatro tripulantes, soporte vital para diez años y un motor de pliegue para ir a otras estrellas.',
    p2: 'En los puntos de Lagrange de la Tierra y la Luna, de Marte y de las lunas grandes de los gigantes hay <b>depósitos</b> con tanques llenos y suministros: se encuentran por su baliza, se acopla y se cambian los tanques vacíos por llenos. Un tramo hasta Neptuno dura unos nueve años y pide unos 16 km/s; la mecánica orbital decide todo lo demás.',
  },
  cuerpo: {
    h2: 'ALBATROS · VIAJE LIBRE POR EL SISTEMA SOLAR',
    p1: 'La <b>Albatros</b> empieza en órbita del planeta o la luna que elijas, con el tanque central y los doce desmontables llenos (≈ 17 km/s de Δv). Vos elegís el destino y el piloto IA planifica el viaje, con asistencias gravitatorias si hacen falta.',
    p2: 'Los depósitos de los puntos de Lagrange reponen tanques y suministros. Sin suministros la tripulación aguanta 60 días; sin LH₂, la nave sigue su trayectoria.',
  },
};
/** Textos de la partida con la Hornero (carguero mediano de pliegue: carga entre estaciones). */
const STARTS_HOR: Record<string, { h2: string; p1: string; p2: string }> = {
  umbral: {
    h2: 'HORNERO · CARGUERO DE LA FRONTERA · HR 7703',
    p1: 'La <b>Hornero</b> (ECM-4) es un carguero mediano de hardware a la vista: un morro de cabina con losetas térmicas, un habitáculo para tres tripulantes y una celosía abierta con cuatro tanques de LH₂ y el contenedor de carga de 25 t. Cuatro motores nucleares térmicos de 35 kN. Parte acoplada a la estación <b>Umbral</b>, en órbita de Ceniza.',
    p2: 'Su burbuja de pliegue es chica (la mitad que la de la Golondrina: 2 GJ para formarla), pero el reactor queda en 450 kW. Δv ≈ 4,4 km/s vacía y ≈ 3,7 km/s con 15 t de carga. El tablón de la estación ofrece contratos de transporte.',
  },
  selene: {
    h2: 'HORNERO · ESTACIÓN SELENE · SISTEMA SOLAR',
    p1: 'La <b>Hornero</b> (ECM-4) parte acoplada a <b>Selene</b>, en órbita de la Luna, con sus cuatro tanques de LH₂ llenos (42 t). Lleva carga entre las estaciones y los depósitos del Sistema Solar y, con su motor de pliegue, hasta Umbral.',
    p2: 'Las alas de radiadores viajan plegadas contra la celosía: así rechazan poco calor, y hay que desplegarlas antes de desacoplar. La mecánica orbital decide el resto.',
  },
  'dep-tierra': {
    h2: 'HORNERO · DEPÓSITO TIERRA–LUNA L1',
    p1: 'La <b>Hornero</b> (ECM-4) parte acoplada al <b>depósito Tierra–Luna L1</b>, con los tanques llenos (≈ 4,4 km/s de Δv sin carga). Cuatro motores nucleares térmicos, contenedor de carga de 25 t y tres tripulantes con soporte vital para dos años.',
    p2: 'Desde acá alcanza la Luna, Venus o el depósito de Marte con carga liviana; volver a las estrellas pide alejarse de la marea de la Tierra y la Luna antes de formar la burbuja.',
  },
  cuerpo: {
    h2: 'HORNERO · VIAJE LIBRE POR EL SISTEMA SOLAR',
    p1: 'La <b>Hornero</b> empieza en órbita del planeta o la luna que elijas, con los tanques llenos y sin carga (≈ 4,4 km/s de Δv). Vos elegís el destino y el piloto IA planifica el viaje.',
    p2: 'Un carguero no es una nave de exploración: los destinos lejanos pueden pedir más Δv del que lleva. Los depósitos de los puntos de Lagrange reponen el LH₂.',
  },
};
type StartShip = 'golondrina' | 'albatros' | 'hornero';
let startAt = 'umbral', shipAt: StartShip = 'golondrina';
/** Cuerpos del sistema solar desde los que se puede partir: cada planeta seguido de sus lunas; las que no admiten una
 *  órbita estable (esfera de Hill demasiado chica) quedan deshabilitadas, con el motivo. */
function bodyOptions(): string {
  const sid = sim.u.catalog ? sim.u.ensureCatalogSystem('sol') : null;
  if (!sid) return '<option disabled>Sin catálogo estelar</option>';
  const sys = sim.u.sys(sid);
  const opt = (id: string, name: string, indent: boolean) => {
    const b = sys.byId.get(id)!, ok = orbitRadiusFor(sim, id) >= 1.05 * b.radius + 10e3;
    return `<option value="${id}"${ok ? '' : ' disabled'}${id === 'sol-d' ? ' selected' : ''}>${indent ? '\u00a0\u00a0\u00a0' : ''}${name}${ok ? '' : ' — sin órbita estable'}</option>`;
  };
  return sys.order.filter(b => b.kind === 'planet').map(p => {
    const moons = sys.order.filter(m => m.kind === 'moon' && m.parent === p.id);
    return opt(p.id, p.name, false) + moons.map(m => opt(m.id, m.name, true)).join('');
  }).join('');
}
intro.innerHTML = `<div class="card">
  <h1>STAR - EXPLORER</h1><h2 id="intro-h2">${STARTS.umbral.h2}</h2>
  <div class="row"><span class="lbl">Nave</span><button class="on" id="sh-golondrina">Golondrina · entre estrellas (pliegue)</button><button id="sh-albatros">Albatros · larga distancia (depósitos y pliegue)</button><button id="sh-hornero">Hornero · carguero mediano (pliegue)</button></div>
  <div class="row"><span class="lbl">Partir de</span><button class="on" id="st-umbral">Estación Umbral · órbita de Ceniza (HR 7703)</button><button id="st-selene">Estación Selene · órbita de la Luna (Sol)</button><button id="st-dep-tierra">Depósito Tierra–Luna L1 (Sol)</button><button id="st-cuerpo">Planeta o luna (Sistema Solar)</button>
    <select id="st-body" style="display:none" title="Cuerpo de partida: la nave empieza en su órbita estándar">${bodyOptions()}</select></div>
  <p id="intro-p1">${STARTS.umbral.p1}</p>
  <p id="intro-p2">${STARTS.umbral.p2}</p>
  <div class="keys"><b>W/S A/D Q/E</b> rotar · <b>H/N J/L I/K</b> trasladar (RCS)<br><b>Shift/Ctrl</b> acelerador · <b>Z/X</b> máximo/corte<br><b>T</b> mantener actitud · <b>R</b> anular rotación<br><b>Tab</b> o clic en el cielo: objetivo · <b>Y</b> piloto IA<br><b>, . /</b> aceleración temporal<br><b>Arrastrar</b> con el ratón: mirar · <b>rueda</b>: inclinarse · <b>Esc</b> al frente<br><b>1–4</b> consolas: navegación, sistemas, ciencia, bitácora<br><b>Clic</b> en teclas, pulsadores y pantallas · <b>C</b> vista libre · <b>V</b> exterior · <b>M</b> modo técnico<br><b>F1</b> todos los controles, en el juego</div>
  <p class="note">Estrellas: catálogo real (SIMBAD vía Imperial). Sistema Solar: planetas y lunas principales con sus órbitas reales. Los demás planetas y lunas, las estaciones y la sonda: generados para esta misión. El motor de pliegue es ficción; sus reglas están en docs/DESIGN.md.</p>
  <div class="row"><button class="big on" id="start-a">Tomar el mando — modo Asistido</button><button class="big" id="start-e">Modo Experto</button></div>
  <div class="row" id="resume-row"></div></div>`;
const pickStart = (id: string) => {
  startAt = id;
  for (const k of Object.keys(STARTS)) document.getElementById(`st-${k}`)!.classList.toggle('on', k === id);
  const txt = (shipAt === 'albatros' ? STARTS_ALB[id] : shipAt === 'hornero' ? STARTS_HOR[id] : undefined) ?? STARTS[id];
  document.getElementById('intro-h2')!.innerHTML = txt.h2;
  document.getElementById('intro-p1')!.innerHTML = txt.p1;
  document.getElementById('intro-p2')!.innerHTML = txt.p2;
  (document.getElementById('st-body') as HTMLSelectElement).style.display = id === 'cuerpo' ? '' : 'none';
};
for (const k of Object.keys(STARTS)) document.getElementById(`st-${k}`)!.onclick = () => pickStart(k);
for (const m of ['golondrina', 'albatros', 'hornero'] as const) document.getElementById(`sh-${m}`)!.onclick = () => {
  shipAt = m;
  for (const k of ['golondrina', 'albatros', 'hornero']) document.getElementById(`sh-${k}`)!.classList.toggle('on', k === m);
  pickStart(startAt);   // las dos naves parten de cualquier lado (la Albatros tiene pliegue)
};
// ── pantalla de carga: texturas, salas y sombreadores se preparan al tomar el mando (no la primera vez que hacen falta) ──
const loadEl = document.createElement('div');
loadEl.style.cssText = 'position:fixed;inset:0;z-index:1000;display:none;flex-direction:column;align-items:center;justify-content:center;gap:14px;background:#05070a;color:#d8d2c2;font:500 14px system-ui,sans-serif;letter-spacing:.12em';
loadEl.innerHTML = '<div>PREPARANDO LA NAVE</div><div style="width:300px;height:3px;background:#1c2128;border-radius:2px;overflow:hidden"><div style="height:100%;width:0;background:#ffcf7a;transition:width .25s"></div></div><div style="font-size:12px;color:#8a8576;letter-spacing:.04em;min-height:1.4em"></div>';
document.body.appendChild(loadEl);
/**
 * Precarga en segundo plano desde que aparece la presentación, no desde el clic: el rato de elegir nave y partida ya
 * cuenta como carga. La vista 3D está oculta mientras tanto (style.css). Si la partida elegida cambia algo que ya se
 * preparó (otra nave, otra estación u otro sistema), se repite: lo ya compilado no vuelve a costar.
 * Avanza también con la pestaña oculta (loadClock.ts).
 */
let preloadRun: Promise<void> | null = null, preparedKey = '';
const prepKey = () => `${sim.homeId}|${sim.ship.model ?? 'golondrina'}|${sim.ship.systemId}|${sim.ship.docked ?? ''}`;
const loadTitle = loadEl.children[0] as HTMLElement, loadBar = loadEl.children[1].firstElementChild as HTMLElement, loadSub = loadEl.children[2] as HTMLElement;
const showProgress = (st: { label: string; k: number }) => { loadBar.style.width = `${Math.round(st.k * 100)}%`; loadSub.textContent = st.label; };
function preloadInBackground(): Promise<void> {
  preloadRun ??= holdWhile((async () => {
    for (let pass = 0; pass < 3 && preparedKey !== prepKey(); pass++) {
      const key = prepKey();
      try { await preloadGame(scene, () => sim, showProgress); }
      catch (e) { console.warn('precarga', e); }
      preparedKey = key;
    }
    announceReady();
  })()).finally(() => { preloadRun = null; });
  return preloadRun;
}
/**
 * Ya jugando, de fondo: los efectos de vuelo (chorros, partículas, túnel del pliegue) y los programas de la vista
 * exterior, para que la primera vez que se piden (V, la sala) la espera sea corta o nula.
 */
let extWarm: Promise<void> | null = null, restRun: Promise<void> | null = null;
/** Capturas de desarrollo (dev/shoot.mjs agrega ?shot): ni precarga ni preparación de fondo que compitan con el preset. */
const SHOT = import.meta.env.DEV && new URLSearchParams(location.search).has('shot');
/** Efectos de vuelo y exterior; después, la sala de la estación donde está acoplada. Devuelve la parte pedida. */
function prepareRest(part: 'ext' | 'todo' = 'todo'): Promise<void> {
  if (SHOT) return Promise.resolve();
  extWarm ??= (async () => {
    try { await scene.prepareFlightEffects(); await scene.warmExterior(() => sim); }
    catch (e) { console.warn('preparación de fondo', e); }
  })();
  restRun ??= extWarm.then(async () => {
    try { if (sim.ship.docked) await scene.warmRoom(() => sim, sim.ship.docked); }
    catch (e) { console.warn('preparación de fondo', e); }
  });
  return part === 'ext' ? extWarm : restRun;
}
/** Vista que se prepara ahora (bajo el aviso): la partida queda en pausa y no se aceptan otros cambios de vista. */
let viewPrep = false;
/** La primera vez que se pide una vista todavía sin preparar: aviso a pantalla completa mientras se termina. */
async function ensureView(view: string, title: string): Promise<boolean> {
  if (!started || scene.prepared.has(view)) return true;
  if (viewPrep) return false;
  viewPrep = true;
  loadTitle.textContent = title; showProgress({ label: '', k: 0 }); loadEl.style.display = 'flex';
  try { await prepareRest(view === 'ext' ? 'ext' : 'todo'); await prepareViewNow(scene, () => sim, view, showProgress); }
  catch (e) { console.warn('vista', e); }
  finally { viewPrep = false; loadEl.style.display = 'none'; loadTitle.textContent = 'PREPARANDO LA NAVE'; }
  return true;
}
/** Con la pestaña oculta, el título avisa que el juego está listo hasta que se vuelve a ella. */
function announceReady() {
  if (!pageHidden() || document.title.startsWith('● Listo')) return;
  const title = document.title;
  document.title = '● Listo · ' + title;
  document.addEventListener('visibilitychange', () => { document.title = title; }, { once: true });
}
/** Termina la precarga (pantalla de carga sólo si todavía falta algo) y luego arranca la partida. */
async function prepareThen(go: () => void) {
  if (preloadRun || preparedKey !== prepKey()) {
    loadEl.style.display = 'flex';
    await preloadInBackground();
    // la secuencia de encendido de la cabina se ve al volver a la pestaña, no mientras está oculta
    while (pageHidden()) await new Promise(res => document.addEventListener('visibilitychange', res, { once: true }));
    loadEl.style.display = 'none';
  }
  go();
}
const begin = (assisted: boolean, preload = true) => {
  // la partida por omisión ya está creada (Umbral); otra estación de partida crea una nueva
  if (startAt === 'cuerpo') {
    // viaje libre: desde el sistema solar (la casa es Selene), con la nave trasladada a la órbita del cuerpo elegido
    sim = new Simulation(catalog, 7703, 'selene', shipAt); panels.sim = sim;
    sim.startInOrbit((document.getElementById('st-body') as HTMLSelectElement).value);
  } else if (startAt !== sim.homeId || shipAt !== (sim.ship.model ?? 'golondrina')) { sim = new Simulation(catalog, 7703, startAt, shipAt); panels.sim = sim; }
  sim.settings.assisted = assisted; intro.style.display = 'none';
  audio.start();   // dentro del clic: el navegador sólo deja activar el audio con un gesto del usuario
  const go = () => { started = true; cockpit.boot(performance.now() / 1000); panels.render(true); void prepareRest(); };
  if (preload) void prepareThen(go); else go();
};
document.getElementById('start-a')!.onclick = () => begin(true);
document.getElementById('start-e')!.onclick = () => begin(false);

// ── continuar: la última expedición (autoguardado) o la guardada a mano ──
const AUTOSAVE_KEY = 'star-explorer-autosave', AUTOSAVE_EVERY = 120_000;
let lastAutoMs = 0;
function readSave(key: string): { json: string; t: number; at: number } | null {
  try { const json = localStorage.getItem(key); if (!json) return null; const d = JSON.parse(json) as { t?: number; savedAt?: number }; return { json, t: d.t ?? 0, at: d.savedAt ?? 0 }; }
  catch { return null; }
}
const ago = (ms: number) => { const m = Math.round((Date.now() - ms) / 60000); return !ms ? '' : m < 1 ? 'hace un momento' : m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.round(m / 60)} h` : `hace ${Math.round(m / 1440)} d`; };
function resumeFrom(json: string, what: string) {
  try { sim = Simulation.load(json, catalog); } catch { sim.say('aviso', 'No se pudo leer la expedición guardada.'); return; }
  sim.warpIdx = 0;   // se retoma en tiempo real: la aceleración guardada sorprendería al volver
  panels.sim = sim; intro.style.display = 'none';
  audio.start();
  void prepareThen(() => {
    started = true; lastSaveMs = performance.now(); void prepareRest();
    cockpit.boot(performance.now() / 1000); panels.render(true);
    sim.say('info', `Expedición restaurada (${what}).`);
  });
}
{
  const row = document.getElementById('resume-row')!;
  const auto = readSave(AUTOSAVE_KEY), man = readSave('star-explorer-save');
  const btns: string[] = [];
  if (auto) btns.push(`<button class="big" id="resume-auto">Continuar la última expedición${auto.at ? ` <span class="note">· autoguardado ${ago(auto.at)}</span>` : ''}</button>`);
  if (man) btns.push(`<button id="resume-man">Cargar la guardada a mano${man.at ? ` <span class="note">· ${ago(man.at)}</span>` : ''}</button>`);
  row.innerHTML = btns.join('');
  document.getElementById('resume-auto')?.addEventListener('click', () => resumeFrom(auto!.json, 'autoguardado'));
  document.getElementById('resume-man')?.addEventListener('click', () => resumeFrom(man!.json, 'guardada a mano'));
}
// las capturas de desarrollo (dev/shoot.mjs agrega ?shot) arman la escena al instante: sin precarga de fondo que compita
if (!SHOT) void preloadInBackground();
/** Autoguardado cada 2 minutos de juego en su propia ranura (no pisa la guardada a mano). */
function autosave(nowMs: number) {
  if (!started || nowMs - lastAutoMs < AUTOSAVE_EVERY || sim.warp.phase === 'forming') return;
  lastAutoMs = nowMs;
  try { localStorage.setItem(AUTOSAVE_KEY, sim.save()); lastSaveMs = nowMs; } catch { /* sin almacenamiento: se sigue sin autoguardado */ }
}

// ── bucle ──
function resize() {
  const r = view.getBoundingClientRect();
  scene.resize(r.width, r.height);
  cockpit.pxH = scene.bufferSize().h;
  cockpit.view.aspect = r.width / Math.max(1, r.height);
  consoles.setSize(r.width, r.height);
  const dpr = Math.min(2, window.devicePixelRatio);
  techCanvas.width = r.width * dpr; techCanvas.height = r.height * dpr;
  techCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener('resize', resize);
resize();

let last = performance.now();
function frame(nowMs: number) {
  const dt = Math.min(0.1, Math.max(0, (nowMs - last) / 1000));
  last = nowMs;
  // presentación o pantalla de carga: la vista 3D no se ve y la precarga es la única que dibuja
  if (!started && (intro.style.display !== 'none' || loadEl.style.display !== 'none')) return;
  const now = nowMs / 1000;
  if (started && !settings.open && !viewPrep) { readPilot(dt); sim.advance(dt); sim.tryDock(); autosave(nowMs); }
  // efectos de presencia: aceleración propia en el marco de la nave
  const act = sim.lastAct;
  const mass = sim.ship.tel.mass || 72_000;
  const accelBody = new THREE.Vector3(act ? act.thrustMain / mass : 0, 0, 0);
  if (act && act.mdotRcs > 1e-5) accelBody.add(new THREE.Vector3(sim.pilot.trans.x, sim.pilot.trans.y, sim.pilot.trans.z).multiplyScalar(0.006));
  // tormenta de plasma en el tránsito: sacudones de cámara y golpes en la estructura
  const storm = sim.warp.phase === 'transit' ? scene.warpStorm : 0;
  const jolt = scene.takeWarpJolt();
  if (jolt > 0) { cockpit.view.impulse(0.8 + 2.2 * jolt); audio.hullImpact(jolt); }
  {
    // vibración muy intensa: alarma (aviso maestro y tono), a lo sumo una cada 25 s; avisa también cuando remite.
    // Aceleración de pico estimada del bamboleo de la estructura: ≈ 2,8 g con la tormenta al máximo
    const tNow = performance.now() / 1000, peakG = storm * 2.8 + jolt * 1.2;
    if (sim.warp.phase === 'transit' && (storm > 0.72 || jolt > 0.85) && tNow - vibAlarmAt > 25) {
      vibAlarmAt = tNow; vibAlarmOn = true;
      sim.say('alarma', `Vibración estructural severa: ≈ ${peakG.toFixed(1).replace('.', ',')} g de pico por la tormenta de plasma del túnel. Tripulación sujeta; la estructura soporta la carga.`, true);
    } else if (vibAlarmOn && (storm < 0.2 || sim.warp.phase !== 'transit')) {
      vibAlarmOn = false;
      if (sim.warp.phase === 'transit') sim.say('aviso', 'La vibración remitió: la tormenta de plasma amainó.');
    }
  }
  audio.setStorm(storm);
  cockpit.view.update(dt, { accelBody, mainFrac: act ? Math.min(1, act.thrustMain / SHIP.main.thrust) : 0,   // fracción del empuje de ESTA nave (60 kN fijos daban ×40 con la Albatros)
    rcs: !!act && act.mdotRcs > 1e-5, forming: sim.warp.phase === 'forming', transit: sim.warp.phase === 'transit', storm });
  if (sim.ship.docked === null && prevDocked) cockpit.view.impulse(0.6);
  prevDocked = sim.ship.docked;
  // rango de la pantalla táctica: lo que importa ahora (objetivo o referencia)
  const nav = sim.navCtx;
  const ref = sim.ship.systemId !== 'transito' ? sim.reference() : null;
  const want = nav?.target ? Math.max(2e3, len(nav.target.rRel) * 2.2) : ref ? Math.max(1e5, len(sub(sim.shipEst().r, ref.p)) * 2.5) : 1e9;
  cockpit.tactical.range += (want - cockpit.tactical.range) * Math.min(1, dt * 2);
  cockpit.update(sim, dt, now, panels.prefs.technical, scene.external);
  scene.render(sim, dt);
  consoles.render(scene.camera, cockpit.rig.matrixWorld, started && !scene.external && !scene.stationView && !scene.transfer, id => cockpit.consolePowered(sim, id), dt);
  fadeEl.style.opacity = String(scene.transferFade); fadeEl.textContent = scene.transferFade > 0.6 ? scene.transferLabel : '';
  { const docked = !!sim.ship.docked && !!STATIONS[sim.ship.docked] && STATIONS[sim.ship.docked].crewed !== false && !scene.external && !scene.transfer && started;
    roomBtn.style.display = docked ? 'block' : 'none';
    if (docked) roomBtn.textContent = scene.stationView ? 'G · volver a la cabina de la nave' : `G · pasar a la sala de mando de ${STATIONS[sim.ship.docked!].short}`;
    // en la sala el botón va arriba: abajo está la consola que se opera con el puntero
    const top = scene.stationView ? '14px' : 'auto', bottom = scene.stationView ? 'auto' : 'calc(36% + 6px)';
    if (roomBtn.style.top !== top) { roomBtn.style.top = top; roomBtn.style.bottom = bottom; } }
  consoles.markLooked(cockpit.view.localPos(), cockpit.view.lookDir());
  for (const [id, it] of consoles.items) it.el.classList.toggle('guide', cockpit.guide?.where === 'console' && cockpit.guide.id === id && consoles.focused !== id);
  // dentro de la consola abierta, resaltar el control exacto que pide el paso
  for (const el of document.querySelectorAll('.guide-el')) el.classList.remove('guide-el');
  if (cockpit.guide?.where === 'console' && cockpit.guide.sel && consoles.focused === cockpit.guide.id) for (const el of consoles.items.get(cockpit.guide.id)!.el.querySelectorAll(cockpit.guide.sel)) el.classList.add('guide-el');
  panels.render();
  // controles bajo el cursor (descubrimiento)
  // ayuda por opción: en la consola abierta y en los ajustes, la del control bajo el cursor
  const pel = hoverX >= 0 && now - hoverT > 0.08 ? document.elementFromPoint(hoverX, hoverY) : null;
  const conEl = pel?.closest('.console') as HTMLElement | null;
  const inPanel = !!pel && ((settings.open && !!pel.closest('#settings')) || (!!conEl && consoles.focused === conEl.dataset.console));
  if (inPanel && !looking && !press) {
    hoverT = now;
    cockpit.setHover(null); cockpit.setHoverKey(null, null);
    const pt = tipForPanelEl(pel!);
    showTip(pt?.tip ?? null, pt?.lit ?? false);
  } else if (settings.open) { if (now - hoverT > 0.08) { hoverT = now; showTip(null, false); } }
  else if (started && scene.stationView && scene.currentRoom && !scene.transfer) {
    // sala de mando: el control de la consola bajo el cursor se resalta y explica
    if (now - hoverT > 0.08 && !looking && !press && !document.pointerLockElement) {
      hoverT = now;
      const room = scene.currentRoom, id = hoverX >= 0 ? room.controlAt(pick(hoverX, hoverY)) : null;
      room.hover(id); cockpit.setHover(null); cockpit.setHoverKey(null, null);
      glCanvas.style.cursor = id ? 'pointer' : 'grab';
      showTip(id ? room.tip(id) : null, false);
    } else if (looking || press || document.pointerLockElement) { scene.currentRoom.hover(null); showTip(null, false); }
  }
  else if (started && now - hoverT > 0.08 && !looking && !press && !document.pointerLockElement) {
    hoverT = now;
    const ud = hoverX >= 0 ? controlOf(pick(hoverX, hoverY)) : null;
    cockpit.setHover(ud?.control as string ?? null);
    const tscr = ud?.screen ? cockpit.model.screens.get(ud.screen as string) : null;
    const tk = tscr?.kind === 'touch' ? touchKeyAt(tscr.id) : null;
    cockpit.setHoverKey(tk ? tscr!.id : null, tk?.id ?? null);
    glCanvas.style.cursor = ud && (tscr?.kind !== 'touch' || tk) ? 'pointer' : 'grab';
    // ayuda contextual: nombre, efecto, atajo y estado
    let tip: TipInfo | null = null, lit = false;
    if (tk) { tip = tipFor(tk.id, tk.act, tk.v); lit = cockpit.keyLit(sim, tk.act, tk.v); }
    else if (ud?.control) { const c = cockpit.model.controls.find(q => q.id === ud.control); if (c) { tip = tipFor(c.id, c.act, c.v); lit = c.lit; } }
    else if (ud?.screen && tscr?.kind !== 'touch') tip = tipForScreen(ud.screen as string);
    else if (ud?.console) tip = tipForConsole(ud.console as string);
    else if (hoverConsole) tip = tipForConsole(hoverConsole);
    showTip(tip, lit);
  } else if (looking || press || document.pointerLockElement) showTip(null, false);
  const lf = cockpit.view.lookDir();
  audio.setHead({ x: lf.x, y: lf.y, z: lf.z }, { x: 0, y: 0, z: 1 });
  audio.inRoom = !!scene.stationView;
  audio.update(sim, dt, started);
  // la guía cambió de control: aviso sonoro breve
  const gk = cockpit.guide ? cockpit.guide.id + cockpit.guide.text : '';
  if (gk !== guideKey) { if (guideKey && gk) audio.guideChanged(); guideKey = gk; }
  drawTechnical();
}
// límite de cuadros opcional (ahorro de energía) y contador de rendimiento
let lastShown = 0, fpsN = 0, fpsT = performance.now(), fpsWork = 0;
function loop(nowMs: number) {
  requestAnimationFrame(loop);
  const cap = panels.prefs.fpsCap;
  if (cap > 0 && nowMs - lastShown < 1000 / cap - 2) return;
  lastShown = nowMs;
  const t0 = performance.now();
  frame(nowMs);
  fpsWork += performance.now() - t0; fpsN++;
  if (panels.prefs.showFps && nowMs - fpsT > 500) {
    const b = scene.bufferSize();
    fpsEl.textContent = `${Math.round(fpsN * 1000 / (nowMs - fpsT))} FPS · ${(fpsWork / fpsN).toFixed(1)} ms · ${b.w}×${b.h}${scene.dynRes && scene.dynScale < 1 ? ` (${Math.round(scene.dynScale * 100)} %)` : ''}`;
    fpsN = 0; fpsWork = 0; fpsT = nowMs;
  } else if (!panels.prefs.showFps) { fpsN = 0; fpsWork = 0; fpsT = nowMs; }
}
// verificación en desarrollo: avanzar cuadros aunque el navegador frene la animación de una pestaña oculta
if (import.meta.env.DEV) Object.assign(window, { __frames: (n: number, dtMs = 33) => { last = Math.max(last, performance.now() - dtMs); for (let i = 0; i < n; i++) frame(last + dtMs); } });
// herramienta de capturas (dev/shoot.mjs): acceso a la partida, la escena y la cabina, y arranque con nave y partida elegidas
if (import.meta.env.DEV) Object.assign(window, {
  __dbg: {
    get sim() { return sim; }, get scene() { return scene; }, get cockpit() { return cockpit; }, get panels() { return panels; },
    THREE, STATIONS,
    start(o: { at?: string; ship?: StartShip; body?: string; assisted?: boolean } = {}) {
      if (started) return;
      shipAt = o.ship ?? 'golondrina';
      if (o.body) { startAt = 'cuerpo'; (document.getElementById('st-body') as HTMLSelectElement).value = o.body; }
      else startAt = o.at ?? 'umbral';
      begin(o.assisted ?? true, false);   // las capturas arrancan al instante (sin pantalla de carga)
    },
    frames(n: number, dtMs = 33) { last = Math.max(last, performance.now() - dtMs); for (let i = 0; i < n; i++) frame(last + dtMs); },
  },
});
let prevDocked: string | null = sim.ship.docked;
// alarma de vibración estructural en las tormentas de plasma (tiempo real del último aviso y si está activa)
let vibAlarmAt = -1e9, vibAlarmOn = false;
let guideKey = '';

/** Modo técnico opcional: telemetría extensa en un recuadro discreto. */
function drawTechnical() {
  if (!panels.prefs.technical) return;
  const r = view.getBoundingClientRect();
  techCtx.clearRect(0, 0, r.width, r.height);
  const lines = technicalLines(sim);
  techCtx.font = '12px ui-monospace, Consolas, monospace';
  const w = Math.max(...lines.map(l => techCtx.measureText(l).width)) + 20;
  techCtx.fillStyle = 'rgba(4,8,12,0.62)'; techCtx.fillRect(14, 14, w, lines.length * 16 + 12);
  techCtx.fillStyle = '#c9d6e6';
  lines.forEach((l, i) => techCtx.fillText(l, 24, 32 + i * 16));
}
requestAnimationFrame(loop);
// verificación en desarrollo: escenas de prueba reproducibles (nave libre cerca de Ceniza, mirando una dirección galáctica)
if (import.meta.env.DEV) Object.assign(window, {
  __testScene: (dir: [number, number, number] = [1, 0, 0], opts: { docked?: boolean } = {}) => {
    if (!started) begin(true, false);
    if (!opts.docked && sim.ship.docked) { panels.runAction('raddeploy'); sim.undock(); }
    const c = sim.u.sys('hr7703').stateOf('ceniza', sim.t);
    if (!opts.docked) { sim.ship.r = { x: c.r.x + 40e6, y: c.r.y + 150e6, z: c.r.z + 20e6 }; sim.ship.v = { ...c.v }; }
    const f = new THREE.Vector3(...dir).normalize(), up = new THREE.Vector3(0, 0, 1);
    const yv = new THREE.Vector3().crossVectors(up, f).normalize(), zv = new THREE.Vector3().crossVectors(f, yv);
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(f, yv, zv));
    if (!opts.docked) { sim.ship.q = { x: q.x, y: q.y, z: q.z, w: q.w }; sim.ship.w = v3(); sim.ap.point = 'hold'; sim.ap.holdQ = null; }
    cockpit.masterActive = false; cockpit.view.recenter();
    sim.log.push({ t: sim.t - 100, level: 'info', text: '·' });
    for (let i = 0; i < 40; i++) frame(Math.max(last, performance.now()) + 50);
  },
});

// Herramienta de desarrollo: capturas reproducibles del juego sin dependencias (Chrome DevTools Protocol sobre el
// WebSocket de Node 22+). Requiere `npm run dev` en marcha.
//
//   node dev/shoot.mjs <preset> [--out archivo.png] [--w 1600] [--h 900] [--port 9301] [--url http://localhost:5173/]
//                               [--frames 60] [--quality ultra|alta|media|baja] [--eval "js extra"]
//   node dev/shoot.mjs --list
//
// Cada preset es un archivo dev/shots/<preset>.js con el cuerpo de una función async que recibe `D` (window.__dbg:
// sim, scene, cockpit, panels, THREE, STATIONS, start(o), frames(n)) y prepara la escena. Agregar un preset = agregar
// un archivo. Imprime en stdout la ruta de la captura y los errores de consola de la página.
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync, mkdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SHOTS = join(HERE, 'shots');
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
if (argv.includes('--list')) { console.log(readdirSync(SHOTS).filter(f => f.endsWith('.js')).map(f => f.slice(0, -3)).join('\n')); process.exit(0); }
const preset = argv.find(a => !a.startsWith('--') && argv[argv.indexOf(a) - 1]?.startsWith('--') !== true) ?? 'cockpit';
const W = +opt('w', 1600), H = +opt('h', 900), PORT = +opt('port', 9300 + Math.floor((process.pid % 600))), URL0 = opt('url', 'http://localhost:5173/');
const FRAMES = +opt('frames', 60), QUALITY = opt('quality', 'ultra'), EXTRA = opt('eval', '');
const OUT = resolve(opt('out', join(tmpdir(), `star-${preset}-${Date.now()}.png`)));
const presetFile = join(SHOTS, preset + '.js');
if (!existsSync(presetFile)) { console.error(`No existe el preset ${preset} (dev/shots/${preset}.js). Usá --list.`); process.exit(2); }
const body = readFileSync(presetFile, 'utf8');

const CHROME = [process.env.CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p => p && existsSync(p));
if (!CHROME) { console.error('No se encontró Chrome ni Edge (variable CHROME).'); process.exit(2); }
// cola entre procesos: a lo sumo SLOTS capturas a la vez (una GPU integrada no aguanta más sin agotar tiempos)
const SLOTS = +(process.env.SHOOT_SLOTS ?? 2), LOCKDIR = join(tmpdir(), 'star-shoot-locks');
mkdirSync(LOCKDIR, { recursive: true });
let lockFile = null;
const tQueue = Date.now();
while (!lockFile) {
  for (let i = 0; i < SLOTS && !lockFile; i++) {
    const f = join(LOCKDIR, `slot${i}`);
    try { writeFileSync(f, String(process.pid), { flag: 'wx' }); lockFile = f; }
    catch {   // ocupado: se libera si el dueño murió o lleva más de 6 min
      try { const pid = +readFileSync(f, 'utf8'); let alive = true; try { process.kill(pid, 0); } catch { alive = false; }
        if (!alive || Date.now() - statSync(f).mtimeMs > 360_000) rmSync(f, { force: true }); } catch { /* carrera */ }
    }
  }
  if (!lockFile) await new Promise(r => setTimeout(r, 1000));
}
const unlock = () => { try { if (lockFile) rmSync(lockFile, { force: true }); } catch { /* ya liberado */ } lockFile = null; };
process.on('exit', unlock);
if (Date.now() - tQueue > 2000) console.error(`(esperó ${Math.round((Date.now() - tQueue) / 1000)} s en la cola de capturas)`);
const profile = mkdtempSync(join(tmpdir(), 'star-shoot-'));
const proc = spawn(CHROME, [`--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--headless=new', `--window-size=${W},${H}`,
  '--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=d3d11', '--enable-webgl', '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--no-first-run', '--no-default-browser-check', '--mute-audio', 'about:blank'], { stdio: 'ignore' });
const cleanup = () => { unlock(); try { proc.kill(); } catch { /* ya cerrado */ } setTimeout(() => { try { rmSync(profile, { recursive: true, force: true }); } catch { /* bloqueado */ } }, 500); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const die = (m) => { console.error(m); try { if (logs.length) console.error('Consola:' + String.fromCharCode(10) + [...new Set(logs)].slice(-30).join(String.fromCharCode(10))); } catch { /* aún sin consola */ } cleanup(); process.exit(1); };
const TMO = +(process.env.SHOOT_TIMEOUT ?? 300); setTimeout(() => die(`Tiempo agotado (${TMO} s).`), TMO * 1000).unref();
const T0 = Date.now(); const tick = (m) => { if (process.env.SHOOT_VERBOSE) console.error(`${((Date.now() - T0) / 1000).toFixed(1)} s · ${m}`); };

let target;
for (let i = 0; i < 100 && !target; i++) {
  try { const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); target = list.find(t => t.type === 'page'); } catch { /* arrancando */ }
  if (!target) await sleep(150);
}
if (!target) die('Chrome no abrió el puerto de depuración.');
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let seq = 0; const pending = new Map(); const logs = [];
ws.onmessage = ev => {
  const m = JSON.parse(ev.data);
  if (process.env.SHOOT_VERBOSE && m.method === 'Runtime.consoleAPICalled' && m.params.args[0]?.value?.startsWith?.('PRECARGA')) console.error(m.params.args[0].value);
  if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.j(new Error(m.error.message)) : p.r(m.result); return; }
  if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'warning')) logs.push(`[${m.params.type}] ` + m.params.args.map(a => a.value ?? a.description ?? '').join(' ').slice(0, 400));
  if (m.method === 'Runtime.exceptionThrown') logs.push('[exception] ' + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).slice(0, 600));
};
const send = (method, params = {}) => new Promise((r, j) => { const id = ++seq; pending.set(id, { r, j }); ws.send(JSON.stringify({ id, method, params })); });
const evaluate = async (expr) => {
  const res = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text);
  return res.result.value;
};
await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
// preferencias: calidad pedida, sin límite de cuadros ni resolución dinámica (capturas nítidas y deterministas)
const Q = { ultra: { renderScale: 1, shadows: 2, particles: 1, planetMaps: 'max', reflections: 2, glassFx: true }, alta: { renderScale: 1, shadows: 2, particles: 1, reflections: 2, glassFx: true }, media: { renderScale: 0.85, shadows: 1, particles: 0.6, reflections: 1, glassFx: true }, baja: { renderScale: 0.6, shadows: 0, particles: 0.3, reflections: 0, glassFx: false } }[QUALITY] ?? {};
const prefs = JSON.stringify({ ...Q, dynRes: false, fpsCap: 0, showFps: false, sound: false });
// sin recarga en caliente: con varios agentes editando a la vez, Vite recargaba la página en medio de la captura
// ("target navigated"). El socket de HMR (protocolo 'vite-hmr') se reemplaza por uno mudo que nunca abre ni cierra.
await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { const WS = window.WebSocket; window.WebSocket = function (url, proto) {
  if (proto === 'vite-hmr' || (Array.isArray(proto) && proto.includes('vite-hmr'))) { const s = new EventTarget(); s.readyState = 0; s.send = () => {}; s.close = () => {}; return s; }
  return new WS(url, proto); }; window.WebSocket.prototype = WS.prototype; Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 }); })();` });
await send('Page.addScriptToEvaluateOnNewDocument', { source: `try{localStorage.setItem('star-explorer-prefs', ${JSON.stringify(prefs)});localStorage.removeItem('star-explorer-autosave');localStorage.removeItem('star-explorer-save')}catch(e){}` });
// ?shot: la página no arranca la precarga de fondo de la presentación (competiría con la escena que arma el preset)
const shotUrl = new URL(URL0); shotUrl.searchParams.set('shot', '1');
await send('Page.navigate', { url: shotUrl.href });
for (let i = 0; i < 200; i++) { try { if (await evaluate('!!window.__dbg && document.readyState === "complete"')) break; } catch { /* cargando */ } await sleep(150); }
tick('página cargada');
if (!(await evaluate('!!window.__dbg').catch(() => false))) die('La página no expuso window.__dbg (¿está `npm run dev` en marcha en ' + URL0 + '?).\n' + logs.join('\n'));
try {
  await evaluate(`(async () => { const D = window.__dbg; const wait = ms => new Promise(r => setTimeout(r, ms)); ${body}\n })()`);
  tick('preset listo');
  // el campo de estrellas se calcula en un Worker (sky.ts): sin precarga, el primer cuadro compila todo y la respuesta
  // llega tarde; la captura espera a que esté (a lo sumo 90 s)
  await evaluate(`(async () => { const S = window.__dbg.scene; for (let i = 0; i < 900 && S.starsJob; i++) { await window.__dbg.frames(1, 16); await new Promise(r => setTimeout(r, 100)); } })()`);
  if (EXTRA) await evaluate(`(async () => { const D = window.__dbg; ${EXTRA}\n })()`);
  // dejar que carguen texturas y shaders, y avanzar cuadros reales
  await sleep(1500);
  await evaluate(`window.__dbg.frames(${FRAMES}, 33)`);
  await sleep(400);
  await evaluate(`window.__dbg.frames(2, 16)`);
} catch (e) { logs.push('[preset] ' + e.message); }
tick('cuadros listos');
// captura inválida: el juego no arrancó (pantalla de inicio todavía visible) o Vite muestra un error de compilación
// (otro archivo a medio editar). Se avisa y se sale con código 3 para que no se juzgue una imagen rota como buena.
const broken = await evaluate(`(() => {
  const ov = document.querySelector('vite-error-overlay');
  if (ov) { const t = ov.shadowRoot && ov.shadowRoot.querySelector('.message, .file'); return 'error de Vite: ' + (ov.shadowRoot ? ov.shadowRoot.textContent.replace(/\\s+/g, ' ').slice(0, 400) : ''); }
  const intro = document.getElementById('intro');
  if (intro && getComputedStyle(intro).display !== 'none' && !/^station-room|^intro/.test(${JSON.stringify(preset)})) return 'el juego no arrancó (sigue la pantalla de inicio)';
  return '';
})()`).catch(e => 'no se pudo evaluar la página: ' + e.message);
if (broken) {
  console.log('CAPTURA INVÁLIDA: ' + broken);
  if (logs.length) console.log('Consola:\n' + [...new Set(logs)].slice(0, 30).join('\n'));
  console.log('Probablemente otro agente dejó un archivo roto un momento: esperá 1–2 min y repetí la captura (no edites archivos ajenos).');
  ws.close(); cleanup(); setTimeout(() => process.exit(3), 700);
  await new Promise(() => {});
}
const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, Buffer.from(shot.data, 'base64'));
const gl = await evaluate(`(() => { const c = document.getElementById('gl'); const g = c && (c.getContext('webgl2') || c.getContext('webgl')); const d = g && g.getExtension('WEBGL_debug_renderer_info'); return d ? g.getParameter(d.UNMASKED_RENDERER_WEBGL) : '?'; })()`).catch(() => '?');
console.log(OUT);
console.log('GPU: ' + gl);
if (logs.length) console.log('Consola:\n' + [...new Set(logs)].slice(0, 30).join('\n'));
ws.close(); cleanup();
setTimeout(() => process.exit(0), 700);

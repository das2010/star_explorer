// Hornea sin conexión el cielo (Vía Láctea y nebulosas) de los sistemas de partida y lo guarda en public/sky/<sistema>/:
// seis caras de 2048 px (WebP) y el mapa de densidad (PNG), con la huella del sombreador (meta.json). En el juego,
// la precarga usa estas imágenes en vez de compilar el programa de horneado (≈ 26 s por variante en una Iris Xe).
// Hay que volver a correrlo si cambia el sombreador del cielo (el juego avisa en la consola de desarrollo y hornea él).
// Requiere `npm run dev` en marcha.
//
//   node dev/bake-sky.mjs [--quality 0.97] [--format webp|png] [--out dir] [--only umbral] [--url http://localhost:5173/]
// (0,97: ≈ 0,7 MB por sistema y error medio ≈ 0,6/255, el tamaño del tramado; con 1 es WebP sin pérdida, idéntico al
// horneado en el juego, pero ≈ 15 MB por sistema; png/--out sólo para verificar)
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const QUALITY = +opt('quality', 0.97), URL0 = opt('url', 'http://localhost:5173/'), FORMAT = opt('format', 'webp'), OUT = opt('out', null);
// estación de partida → se hornea el cielo del sistema donde empieza
const STARTS = opt('only', null)?.split(',') ?? ['umbral', 'selene'];
const CHROME = [process.env.CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome'].find(p => p && existsSync(p));
if (!CHROME) { console.error('No se encontró Chrome ni Edge (variable CHROME).'); process.exit(2); }

const PORT = 9700 + process.pid % 200, profile = mkdtempSync(join(tmpdir(), 'star-bake-sky-'));
const proc = spawn(CHROME, [`--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--headless=new', '--window-size=1600,900',
  '--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=d3d11', '--enable-webgl', '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding', '--no-first-run', '--mute-audio', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const cleanup = () => { try { proc.kill(); } catch { } try { rmSync(profile, { recursive: true, force: true }); } catch { } };
try {
  let target;
  for (let i = 0; i < 80 && !target; i++) { try { target = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find(t => t.type === 'page'); } catch { } await sleep(250); }
  if (!target) throw new Error('Chrome no respondió');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let seq = 0; const pending = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  const send = (method, params = {}) => new Promise(r => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async expr => {
    const m = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (m.result?.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description ?? m.result.exceptionDetails.text);
    return m.result?.result?.value;
  };
  await send('Page.enable'); await send('Runtime.enable');
  // sin HMR (Vite recargaría la página a mitad del horneado) y calidad Alta: caras de 2048 px
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { const WS = window.WebSocket; window.WebSocket = function (url, proto) { if (proto === 'vite-hmr') return { addEventListener(){}, removeEventListener(){}, send(){}, close(){}, readyState: 0 }; return new WS(url, proto); }; })();
    try { localStorage.setItem('star-explorer-prefs', JSON.stringify({ renderScale: 1, dynRes: false, fpsCap: 0, sound: false })); localStorage.removeItem('star-explorer-autosave'); } catch (e) {}` });
  const url = new URL(URL0); url.searchParams.set('shot', '1');
  for (const at of STARTS) {
    await send('Page.navigate', { url: url.href });
    for (let i = 0; i < 1200; i++) { if (await ev('!!window.__dbg && document.readyState === "complete"').catch(() => false)) break; await sleep(250); }
    const t0 = Date.now();
    const sid = await ev(`(async () => { const D = window.__dbg; D.start({ at: ${JSON.stringify(at)} });
      for (let i = 0; i < 3000 && !D.scene.sky.ready; i++) { D.frames(1, 33); await new Promise(r => setTimeout(r, 5)); }
      if (!D.scene.sky.ready) throw new Error('el cielo no terminó de hornearse');
      return D.sim.ship.systemId; })()`);
    const out = await ev(`(async () => {
      const D = window.__dbg, b = D.scene.sky.exportBake(D.scene.renderer);
      if (!b) throw new Error('sin horneado para exportar');
      const enc = async (w, h, px, type, quality) => {
        const c = new OffscreenCanvas(w, h); c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, px.byteLength), w, h), 0, 0);
        const bytes = new Uint8Array(await (await c.convertToBlob({ type, quality })).arrayBuffer());
        let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return btoa(s);
      };
      const faces = [];
      for (const f of b.faces) faces.push(await enc(b.size, b.size, f, 'image/${FORMAT}', ${QUALITY}));
      return { key: b.key, size: b.size, here: b.here, faces, dens: await enc(b.dens.w, b.dens.h, b.dens.d, 'image/png') };
    })()`);
    const dir = OUT ? join(OUT, sid) : join(ROOT, 'public', 'sky', sid);
    mkdirSync(dir, { recursive: true });
    let bytes = 0;
    out.faces.forEach((f, i) => { const b = Buffer.from(f, 'base64'); bytes += b.length; writeFileSync(join(dir, `${i}.${FORMAT}`), b); });
    const dens = Buffer.from(out.dens, 'base64'); bytes += dens.length;
    writeFileSync(join(dir, 'dens.png'), dens);
    writeFileSync(join(dir, 'meta.json'), JSON.stringify({ key: out.key, size: out.size, here: out.here }) + '\n');
    console.log(`${sid}: ${out.size} px, ${(bytes / 1024 / 1024).toFixed(1)} MiB (horneado en ${((Date.now() - t0) / 1000).toFixed(0)} s) → public/sky/${sid}`);
  }
  ws.close();
} finally { cleanup(); }

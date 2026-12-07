import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, existsSync, renameSync, unlinkSync, rmSync } from 'node:fs';
import { resolve, join, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { assetRevision } from './asset-revision.mjs';

const root = process.cwd(), out = resolve('public/generated'), manifestPath = join(out, 'manifest.json');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
if (process.argv.includes('--check')) {
  const m = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (m.revision !== assetRevision(root)) throw new Error('Recursos desactualizados: ejecutar npm run assets:bake con Vite activo.');
  const files = [...Object.values(m.textures).flatMap(t => Object.values(t.maps).map(m => m.file)), ...Object.values(m.geometries).map(g => g.file)];
  for (const f of files) {
    if (!/^generated\/[a-f0-9]{64}\.(png|geom)$/.test(f.path)) throw new Error('Ruta inválida');
    const bytes = readFileSync(join(root, 'public', f.path));
    if (bytes.length !== f.bytes || hash(bytes) !== f.sha256) throw new Error('Recurso corrupto: ' + f.path);
  }
  console.log(`${files.length} recursos verificados; revisión ${m.revision.slice(0, 12)}`);
  process.exit(0);
}
const url = process.env.ASSET_BAKE_URL ?? 'http://localhost:5173/dev/bake-resources.html';
const chrome = [process.env.CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome'].find(p => p && existsSync(p));
if (!chrome) throw new Error('No se encontró Chrome/Edge; indicar CHROME.');
mkdirSync(out, { recursive: true }); mkdirSync('.shots', { recursive: true });
const profile = mkdtempSync(resolve('.shots/bake-profile-')), port = 9600 + process.pid % 300;
const revision = assetRevision(root);
const proc = spawn(chrome, [`--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--headless=new', '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore', windowsHide: true });
let ws;
const sleep = ms => new Promise(r => setTimeout(r, ms));
try {
  let target;
  for (let i = 0; i < 100 && !target; i++) {
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(t => t.type === 'page'); } catch {}
    if (!target) await sleep(150);
  }
  if (!target) throw new Error('Chrome no abrió el puerto de prueba.');
  ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pending = new Map();
  ws.onmessage = event => {
    const m = JSON.parse(event.data);
    if (m.id) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p?.reject(new Error(m.error.message)) : p?.resolve(m.result); }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.args[0]?.value?.startsWith?.('RECURSOS')) console.log(m.params.args[0].value);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => { pending.set(++id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async expression => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  await send('Runtime.enable'); await send('Page.enable');
  await send('Page.navigate', { url });
  for (let i = 0; i < 100 && !await evaluate('!!window.__bake'); i++) await sleep(150);
  if (process.argv.includes('--verify')) {
    console.log(JSON.stringify(await evaluate("import('/dev/verify-resources.ts').then(m => m.verify())"), null, 2));
  } else {
  const count = await evaluate('window.__bake.run()');
  const manifest = { schema: 1, revision, textures: {}, geometries: {} };
  let total = 0;
  for (let i = 0; i < count; i++) {
    const asset = await evaluate(`window.__bake.asset(${i})`);
    let bytes = Buffer.from(asset.data, 'base64');
    if (asset.kind === 'geometry') bytes = gzipSync(bytes, { level: 9 });
    // Extensión propia: .gz hace que algunos servidores descompriman el cuerpo HTTP automáticamente.
    const sha256 = hash(bytes), path = `generated/${sha256}.${asset.kind === 'texture' ? 'png' : 'geom'}`;
    writeFileSync(join(root, 'public', path), bytes);
    total += bytes.length;
    const meta = { ...asset.meta, file: { path, bytes: bytes.length, sha256 } };
    if (asset.kind === 'texture') (manifest.textures[asset.key] ??= { single: asset.single, maps: {} }).maps[asset.slot] = meta;
    else manifest.geometries[asset.key] = meta;
  }
  if (revision !== assetRevision(root)) throw new Error('Cambió el código durante la preparación; repetir el comando.');
  const previous = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : null;
  writeFileSync(manifestPath + '.tmp', JSON.stringify(manifest, null, 2) + '\n'); renameSync(manifestPath + '.tmp', manifestPath);
  if (previous) {
    const used = new Set([...Object.values(manifest.textures).flatMap(t => Object.values(t.maps).map(m => m.file.path)), ...Object.values(manifest.geometries).map(g => g.file.path)]);
    const old = [...Object.values(previous.textures).flatMap(t => Object.values(t.maps).map(m => m.file.path)), ...Object.values(previous.geometries).map(g => g.file.path)];
    for (const p of new Set(old)) if (!used.has(p) && /^generated\/[a-f0-9]{64}\.(png|geom|bin\.gz)$/.test(p)) { const f = join(root, 'public', p); if (existsSync(f)) unlinkSync(f); }
  }
  console.log(`${count} recursos: ${(total / 1048576).toFixed(1)} MiB. Texturas verificadas píxel a píxel; geometrías sin cuantización.`);
  }
} finally {
  ws?.close(); proc.kill(); await sleep(700);
  // Sólo el perfil temporal creado por esta ejecución, dentro de .shots.
  if (resolve(profile).startsWith(resolve('.shots') + sep) && profile.includes('bake-profile-')) {
    try { rmSync(profile, { recursive: true, force: true }); } catch { /* Windows puede tardar en liberar el perfil */ }
  }
}

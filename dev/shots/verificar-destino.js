// Verificación numérica (no es una captura para juzgar): la imagen armada en el búfer propio (mainTarget.ts) tiene que
// ser la del lienzo. Con la simulación quieta se dibuja el mismo cuadro por los dos caminos y se comparan los píxeles;
// la diferencia entre dos cuadros iguales (tramado, polvo) es el piso. Para comparar píxel a píxel hay que arrancar sin
// MSAA (--url "http://localhost:5173/?msaa=0"): con MSAA el lienzo de este arranque no tiene muestras y sólo difieren
// los bordes. Vistas: cabina, cámara externa y sala de mando; con resolución dinámica al 70 % al final.
const S = D.scene, R = S.renderer, gl = R.getContext(), sim = window.__se(), M = S.mainTarget;
const out = (k, o) => console.warn(`VISTA ${k} ${typeof o === 'string' ? o : JSON.stringify(o)}`);
if (!M) { out('error', 'sin búfer propio (PERF.hdrTarget apagado)'); return; }
D.start(globalThis.__inicio ?? { at: globalThis.__donde ?? 'umbral' });
await wait(7000);
S.dynRes = false; S.applyScale(1);
const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
out('equipo', `búfer ${W}×${H} · muestras del lienzo ${gl.getParameter(gl.SAMPLES)} · búfer propio ${M.float ? 'de coma flotante' : 'de 8 bits'}`);
const shot = (own) => { M.ok = own; for (let i = 0; i < 3; i++) S.render(sim, 0); const a = new Uint8Array(W * H * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, a); const ok = M.ok; M.ok = true; return own && !ok ? null : a; };
const diff = (a, b) => {
  let s = 0, big = 0, mid = 0, mx = 0, lit = 0;
  for (let i = 0; i < a.length; i += 4) {
    const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])); s += d;
    if (d > mx) mx = d; if (d > 24) big++; if (d > 3) mid++;
    if (a[i] + a[i + 1] + a[i + 2] > 24) lit++;
  }
  const n = a.length / 4;
  return `media ${(s / n).toFixed(3)} · máx ${mx} · más de 3 niveles ${(100 * mid / n).toFixed(3)} % · más de 24 niveles ${(100 * big / n).toFixed(3)} % · imagen con contenido ${(100 * lit / n).toFixed(0)} %`;
};
// mapa grueso de dónde caen las diferencias de más de 8 niveles (32 × 18 celdas; cada dígito: centenas de píxeles, 9 = 900 o más)
const mapa = (a, b) => {
  const GX = 32, GY = 18, g = new Array(GX * GY).fill(0); let up = 0, down = 0;
  for (let i = 0, p = 0; i < a.length; i += 4, p++) {
    if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) > 8) { const x = p % W, y = H - 1 - ((p / W) | 0); g[((y * GY / H) | 0) * GX + ((x * GX / W) | 0)]++; if (a[i] + a[i + 1] + a[i + 2] > b[i] + b[i + 1] + b[i + 2]) up++; else down++; }
  }
  const rows = []; for (let y = 0; y < GY; y++) rows.push(g.slice(y * GX, (y + 1) * GX).map(v => v === 0 ? '.' : String(Math.min(9, Math.ceil(v / 100)))).join(''));
  return { rows, txt: `más de 8 niveles: ${up} píxeles más claros con el búfer propio · ${down} más oscuros` };
};
const check = (name) => {
  const a1 = shot(true), a2 = shot(true), b1 = shot(false), b2 = shot(false);
  if (!a1 || !a2) { out(`${name} · error`, 'el búfer propio se desactivó solo'); return; }
  out(`${name} · piso (propio contra propio)`, diff(a1, a2));
  out(`${name} · piso (lienzo contra lienzo)`, diff(b1, b2));
  out(`${name} · propio contra lienzo`, diff(a2, b1));
  if (globalThis.__sinMapa) return;
  const m = mapa(a2, b1); out(`${name} · sentido`, m.txt); m.rows.forEach((r, i) => out(`${name} · mapa ${String(i).padStart(2, '0')}`, r));
  (globalThis.__tomas ??= {})[name] = { own: a2, canvas: b1 };
};
check('cabina');
S.external = true; await wait(6000);
check('cámara externa');
S.extS.dist = 20; await wait(1500);
check('cámara externa a 20 m');
S.external = false; await wait(6000);
if (globalThis.__corto) return;
S.applyScale(0.7); await wait(800);
check('cabina al 70 % de resolución');
S.applyScale(1); await wait(500);
if (sim.ship.docked) {
  S.beginTransfer(sim.ship.docked, true);
  for (let i = 0; i < 300 && (!S.currentRoom || S.transfer); i++) await wait(100);
  await wait(2000);
  check('sala de mando');
}

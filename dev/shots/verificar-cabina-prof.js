// Verificación numérica (no es una captura para juzgar): la cabina con profundidad normal (PERF.cabinStdDepth) tiene
// que dar la misma imagen que con la logarítmica. Con la simulación quieta se dibuja el mismo cuadro con el interruptor
// encendido y apagado y se comparan los píxeles; la diferencia entre dos cuadros iguales (polvo, parpadeos) es el piso.
// Vistas: cabina, cámara externa (el interior a través de los vidrios), vuelta a la cabina y sala de mando.
const S = D.scene, R = S.renderer, gl = R.getContext(), P = window.__perf, sim = window.__se();
const out = (k, o) => console.warn(`VISTA ${k} ${typeof o === 'string' ? o : JSON.stringify(o)}`);
D.start({ at: globalThis.__donde ?? 'umbral' });
await wait(7000);
S.dynRes = false; S.applyScale(1);
const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
const shot = (flag) => { P.cabinStdDepth = flag; for (let i = 0; i < 3; i++) S.render(sim, 0); const a = new Uint8Array(W * H * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, a); return a; };
const diff = (a, b) => {
  let s = 0, big = 0, x0 = W, y0 = H, x1 = -1, y1 = -1, lit = 0;
  for (let i = 0, p = 0; i < a.length; i += 4, p++) {
    const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])); s += d;
    if (a[i] + a[i + 1] + a[i + 2] > 24) lit++;
    if (d > 24) { big++; const x = p % W, y = (p / W) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  const n = a.length / 4;
  return `media ${(s / n).toFixed(3)} · píxeles con más de 24 niveles de diferencia ${(100 * big / n).toFixed(3)} %${big ? ` (zona x ${x0}–${x1}, y ${y0}–${y1})` : ''} · imagen con contenido ${(100 * lit / n).toFixed(0)} %`;
};
// mapa grueso de dónde caen las diferencias (32 × 18 celdas; cada dígito: decenas de píxeles distintos, 9 = 90 o más)
// y hacia dónde van (cuántos quedaron más claros y cuántos más oscuros con la profundidad normal)
const mapa = (a, b) => {
  const GX = 32, GY = 18, g = new Array(GX * GY).fill(0); let up = 0, down = 0;
  for (let i = 0, p = 0; i < a.length; i += 4, p++) {
    const da = a[i] + a[i + 1] + a[i + 2], db = b[i] + b[i + 1] + b[i + 2];
    if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) > 24) { const x = p % W, y = H - 1 - ((p / W) | 0); g[((y * GY / H) | 0) * GX + ((x * GX / W) | 0)]++; if (da > db) up++; else down++; }
  }
  const rows = []; for (let y = 0; y < GY; y++) rows.push(g.slice(y * GX, (y + 1) * GX).map(v => v === 0 ? '.' : String(Math.min(9, Math.ceil(v / 10)))).join(''));
  return { rows, txt: `más claros con la normal ${up} · más oscuros ${down}` };
};
const check = (name, detail = true) => {
  const on1 = shot(true), on2 = shot(true), off = shot(false), off2 = shot(false);
  out(`${name} · piso (normal contra normal)`, diff(on1, on2));
  out(`${name} · piso (logarítmica contra logarítmica)`, diff(off, off2));
  out(`${name} · normal contra logarítmica`, diff(on2, off));
  if (detail) { const m = mapa(on2, off); out(`${name} · sentido`, m.txt); m.rows.forEach((r, i) => out(`${name} · mapa ${String(i).padStart(2, '0')}`, r)); }
  if (globalThis.__guardar) (globalThis.__tomas ??= {})[name] = { on: on2, off };
};
// estado: cuántos materiales de la capa de cabina tienen la definición de profundidad normal después de dibujar
const estado = (name) => { S.render(sim, 0); let n = 0, on = 0; const seen = new Set(); S.scene.traverse(o => { if (!o.material || !o.layers.isEnabled(1)) return; for (const m of Array.isArray(o.material) ? o.material : [o.material]) { if (seen.has(m)) continue; seen.add(m); n++; if (m.defines && 'CABIN_DEPTH' in m.defines) on++; } }); out(`${name} · estado`, `${on} de ${n} materiales de la capa de cabina con profundidad normal`); };
estado('cabina');
if (globalThis.__soloEstado) { S.external = true; await wait(1500); estado('cámara externa'); S.external = false; await wait(1500); estado('cabina (de vuelta)'); P.cabinStdDepth = false; estado('cabina con el interruptor apagado'); P.cabinStdDepth = true; estado('cabina con el interruptor encendido'); return; }
check('cabina');
S.external = true; await wait(6000);
out('cámara externa', `distancia ${S.extS?.dist?.toFixed?.(1)} m`);
check('cámara externa', false);
S.external = false; await wait(6000);
check('cabina (de vuelta)', false);
if (sim.ship.docked) {
  S.beginTransfer(sim.ship.docked, true);
  for (let i = 0; i < 200 && (!S.currentRoom || S.transfer); i++) await wait(100);
  await wait(1500);
  out('sala', `sala ${S.stationView} · ${S.currentRoom ? 'armada' : 'sin armar'}`);
  check('sala de mando');
}
P.cabinStdDepth = true;

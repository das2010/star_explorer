// Comparación visual de depuración: recortes de la cabina con profundidad normal, con logarítmica y su diferencia
// (×6), uno debajo del otro, para las zonas donde verificar-cabina-prof.js encuentra píxeles distintos.
// globalThis.__zonas: [[x, y, ancho, alto, aumento], …] con el origen arriba a la izquierda.
const S = D.scene, R = S.renderer, gl = R.getContext(), P = window.__perf, sim = window.__se();
// globalThis.__preset: nombre de otro preset que prepara la escena (en lugar del arranque en Umbral)
if (globalThis.__preset) { const pre = await fetch(`/dev/shots/${globalThis.__preset}.js`).then(r => r.text()); await new (Object.getPrototypeOf(async function () {}).constructor)('D', 'wait', pre)(D, wait); await wait(3000); }
else { D.start({ at: globalThis.__donde ?? 'umbral' }); await wait(7000); }
S.dynRes = false; S.applyScale(1);
if (globalThis.__antes) await globalThis.__antes(S, D, wait);
const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
const alternar = globalThis.__alternar ?? ((f) => { P.cabinStdDepth = f; });
const shot = (flag) => { alternar(flag, S); for (let i = 0; i < 3; i++) S.render(sim, 0); const a = new Uint8Array(W * H * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, a); return a; };
const on = shot(true), off = shot(false); alternar(true, S);
const img = (a, mode) => { const d = new ImageData(W, H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const s = ((H - 1 - y) * W + x) * 4, t = (y * W + x) * 4; for (let c = 0; c < 3; c++) d.data[t + c] = mode ? Math.min(255, Math.abs(a[s + c] - off[s + c]) * 6) : a[s + c]; d.data[t + 3] = 255; } return d; };
const full = [img(on, 0), img(off, 0), img(on, 1)].map(d => { const c = document.createElement('canvas'); c.width = W; c.height = H; c.getContext('2d').putImageData(d, 0, 0); return c; });
const cv = document.createElement('canvas'); cv.width = innerWidth; cv.height = innerHeight;
cv.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483647;background:#202428';
const x = cv.getContext('2d'); x.imageSmoothingEnabled = false; x.font = '13px monospace';
const zonas = globalThis.__zonas ?? [[0, H - 70, W, 70, 1], [820, 130, 420, 230, 1.25]];
let y = 4;
for (const [zx, zy, zw, zh, k] of zonas) {
  const names = globalThis.__nombres ?? ['normal', 'logarítmica', 'diferencia ×6'];
  const perRow = Math.max(1, Math.floor(innerWidth / (zw * k + 6)));
  full.forEach((c, i) => { if (globalThis.__zonasSoloDif?.includes(zonas.findIndex(z => z[4] === k && z[0] === zx && z[1] === zy)) && i < 2) return; const col = i % perRow, row = Math.floor(i / perRow); const px = 4 + col * (zw * k + 6), py = y + row * (zh * k + 18); x.fillStyle = '#e8eef4'; x.fillText(names[i], px, py + 12); x.drawImage(c, zx, zy, zw, zh, px, py + 16, zw * k, zh * k); });
  y += Math.ceil(3 / perRow) * (zh * k + 18) + 8;
}
document.body.appendChild(cv);
await wait(300);

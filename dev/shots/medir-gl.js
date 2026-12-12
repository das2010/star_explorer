// Qué le llega a la placa (no es una captura para juzgar): cuenta, con el bucle real corriendo, las llamadas de WebGL
// que suben o copian texturas, generan mipmaps, leen píxeles o copian búferes, con sus tamaños. Resolución dinámica
// apagada. Resultados por console.warn con el prefijo VISTA. globalThis.__donde: arranque; globalThis.__ext: exterior.
const S = D.scene, R = S.renderer, gl = R.getContext();
const out = (k, o) => console.warn(`VISTA ${k} ${typeof o === 'string' ? o : JSON.stringify(o)}`);
D.start({ at: globalThis.__donde ?? 'umbral' });
if (globalThis.__ext) S.external = true;
await wait(6000);
S.dynRes = false; S.applyScale(1);
let rec = null;
const note = (k, px = 0) => { if (!rec) return; const e = rec[k] ??= { n: 0, mpx: 0 }; e.n++; e.mpx += px / 1e6; };
const dim = (a) => { for (const v of a) if (v && typeof v === 'object' && 'width' in v && 'height' in v) return v.width * v.height; return 0; };
const wrap = (name, size) => { const f = gl[name].bind(gl); gl[name] = (...a) => { note(name + (size ? ` ${size(a)}` : ''), 0); if (rec && size) { const k = name + ` ${size(a)}`; rec[k].mpx += sizePx(name, a) / 1e6; } return f(...a); }; };
const sizePx = (name, a) => {
  if (name === 'texImage2D') return a.length >= 9 ? a[3] * a[4] : dim(a);
  if (name === 'texSubImage2D') return a.length >= 9 ? a[4] * a[5] : dim(a);
  if (name === 'compressedTexSubImage2D') return a[4] * a[5];
  if (name === 'texStorage2D') return a[3] * a[4];
  if (name === 'copyTexSubImage2D' || name === 'copyTexImage2D') return a[name === 'copyTexImage2D' ? 5 : 6] * a[name === 'copyTexImage2D' ? 6 : 7];
  if (name === 'blitFramebuffer') return Math.abs(a[2] - a[0]) * Math.abs(a[3] - a[1]);
  if (name === 'readPixels') return a[2] * a[3];
  if (name === 'renderbufferStorageMultisample') return a[3] * a[4];
  return 0;
};
const label = (name) => (a) => { const px = sizePx(name, a); return px >= 1e6 ? '≥1 Mpx' : px >= 6e4 ? '≥0,06 Mpx' : 'chicas'; };
for (const n of ['texImage2D', 'texSubImage2D', 'compressedTexSubImage2D', 'texStorage2D', 'copyTexSubImage2D', 'copyTexImage2D', 'blitFramebuffer', 'readPixels', 'renderbufferStorageMultisample']) wrap(n, label(n));
for (const n of ['generateMipmap', 'bufferData', 'bufferSubData', 'getBufferSubData', 'clientWaitSync', 'fenceSync', 'compileShader', 'linkProgram', 'bindFramebuffer', 'clear', 'drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'useProgram', 'deleteTexture', 'createTexture', 'finish', 'flush']) wrap(n, null);
const run = (ms) => new Promise(res => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < ms) requestAnimationFrame(f); else res(n); }; requestAnimationFrame(f); });
for (let rep = 0; rep < 2; rep++) {
  rec = {}; const frames = await run(6000); const r = rec; rec = null;
  out(`vuelta ${rep + 1}`, `${frames} cuadros en 6 s · texturas ${R.info.memory.textures} · programas ${(R.info.programs ?? []).length}`);
  for (const [k, e] of Object.entries(r).sort((a, b) => b[1].mpx - a[1].mpx || b[1].n - a[1].n)) out(`vuelta ${rep + 1} · ${k}`, `${(e.n / frames).toFixed(1)} por cuadro${e.mpx ? ` · ${(e.mpx / frames).toFixed(2)} Mpx por cuadro` : ''}`);
}

// Cadencia real (no es una captura para juzgar): el juego corre con su bucle normal y se mide el intervalo entre
// cuadros (requestAnimationFrame) durante unos segundos por configuración, alternando A B A B. Resolución dinámica
// apagada, escala 1. Resultados por console.warn con el prefijo VISTA.
// globalThis.__donde: arranque (por defecto Umbral); globalThis.__configs(S, D): [[rótulo, aplicar → deshacer], …];
// globalThis.__ext: vista exterior.
eval(await fetch('/dev/bench.js').then(r => r.text()));
const B = window.__bench, S = D.scene, R = S.renderer, gl = R.getContext();
const out = (k, o) => console.warn(`VISTA ${k} ${typeof o === 'string' ? o : JSON.stringify(o)}`);
D.start({ at: globalThis.__donde ?? 'umbral' });
if (globalThis.__ext) S.external = true;
await wait(globalThis.__calentar ?? 8000);
S.dynRes = false; S.applyScale(1); B.attach();
const cadencia = (ms) => new Promise(res => {
  const ts = []; const t0 = performance.now();
  const f = (t) => { ts.push(t); if (performance.now() - t0 < ms) requestAnimationFrame(f); else res(ts); };
  requestAnimationFrame(f);
});
const stats = (ts) => {
  const d = []; for (let i = 1; i < ts.length; i++) d.push(ts[i] - ts[i - 1]);
  const o = [...d].sort((a, b) => a - b), q = p => o[Math.min(o.length - 1, Math.floor(o.length * p))];
  // por segundo: mediana del intervalo (para ver si cambia con el tiempo)
  const per = []; let k = 0;
  for (let s = 0; ; s++) { const seg = []; while (k < d.length && ts[k + 1] - ts[0] < (s + 1) * 1000) seg.push(d[k++]); if (!seg.length) break; seg.sort((a, b) => a - b); per.push(Math.round(seg[seg.length >> 1])); }
  const m = k => { const v = [...(B.s[k] ?? [])].sort((a, b) => a - b); return v.length ? Math.round(v[v.length >> 1]) : 0; };
  return { fps: +(1000 / (d.reduce((a, b) => a + b, 0) / d.length)).toFixed(1), 'ms por cuadro': +(d.reduce((a, b) => a + b, 0) / d.length).toFixed(0), med: +q(0.5).toFixed(0), p95: +q(0.95).toFixed(0), llamadas: m('llamadas'), 'triángulos (k)': m('triángulos (k)'), 'CPU escena': m('escena'), 'por segundo': per.join(' ') };
};
const configs = globalThis.__configs?.(S, D) ?? [
  ['con sombras', () => () => {}],
  ['sin sombras', () => { S.sunLight.castShadow = false; return () => { S.sunLight.castShadow = true; S.shadowDirty = true; }; }],
];
const dbg = gl.getExtension('WEBGL_debug_renderer_info');
out('equipo', { placa: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '?', bufer: `${gl.drawingBufferWidth}x${gl.drawingBufferHeight}`, nivel: S.tier, visible: document.visibilityState });
for (let rep = 0; rep < (globalThis.__reps ?? 2); rep++) {
  for (const [label, apply] of configs) {
    const undo = apply();
    await wait(1500);   // el primer segundo tras el cambio (compilación de variantes) no se cuenta
    B.s = {}; B.on = true; const ts = await cadencia(globalThis.__ms ?? 8000); B.on = false;
    out(`${label} · vuelta ${rep + 1}`, stats(ts));
    undo?.();
  }
}

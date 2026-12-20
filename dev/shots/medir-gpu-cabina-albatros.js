// Costo de GPU de la cabina de la Albatros (bóveda en arco) contra la cabina de antes (la de la Golondrina, que la
// Albatros usaba hasta dic-2026), en el mismo lugar y con la misma nave: alterna las dos cabinas armadas (A B A B) con
// el medidor por pasadas (medir-gpu-pasadas.js). Resultados por console.warn con el prefijo VISTA.
globalThis.__inicio = { at: 'dep-tierra', ship: 'albatros' };
globalThis.__calentar = 30000;
globalThis.__detalle = true;
globalThis.__configs = (S) => [
  ['albatros (bóveda)', () => { S.useCockpit('albatros'); return () => {}; }],
  ['golondrina (cabina de antes)', () => { S.useCockpit('golondrina'); return () => S.useCockpit('albatros'); }],
];
// (lo que sigue es medir-gpu-pasadas.js: un preset no puede importar otro)
// Tiempo de GPU por pasada (no es una captura para juzgar): con el bucle real, cada llamada de primer nivel a
// renderer.render se mide con una consulta de temporizador de la placa (EXT_disjoint_timer_query_webgl2), que no
// depende de gl.finish (en Chrome no espera) ni de la cadencia del navegador. Las llamadas anidadas (espejos,
// pantallas) quedan dentro de la que las dispara. Resolución dinámica apagada.
// Resultados por console.warn con el prefijo VISTA. globalThis.__donde: arranque; globalThis.__ext: vista exterior;
// globalThis.__configs(S, D): [[rótulo, aplicar → deshacer], …]; globalThis.__inicio: argumento de D.start;
// globalThis.__antes(S, D, wait): preparación tras el arranque (pasar a la sala, ubicar la cámara…).
const S = D.scene, R = S.renderer, gl = R.getContext(), ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
const out = (k, o) => console.warn(`VISTA ${k} ${typeof o === 'string' ? o : JSON.stringify(o)}`);
D.start(globalThis.__inicio ?? { at: globalThis.__donde ?? 'umbral' });
if (globalThis.__ext) S.external = true;
await wait(globalThis.__calentar ?? 9000);
if (globalThis.__antes) await globalThis.__antes(S, D, wait);
S.dynRes = false; S.applyScale(1);
if (!ext) { out('error', 'sin EXT_disjoint_timer_query_webgl2'); return; }
let rec = null, depth = 0, frameNo = 0; const pend = [];
const render0 = R.render.bind(R);
const collect = () => { while (pend.length && gl.getQueryParameter(pend[0].q, gl.QUERY_RESULT_AVAILABLE)) { const p = pend.shift(); const ns = gl.getQueryParameter(p.q, gl.QUERY_RESULT), bad = gl.getParameter(ext.GPU_DISJOINT_EXT); gl.deleteQuery(p.q); if (!bad && p.rec) { const e = p.rec.keys[p.key] ??= { ms: 0, n: 0 }; e.ms += ns / 1e6; e.n++; } } };
R.render = (scene, cam) => {
  if (!rec || depth > 0 || pend.length > 400) { depth++; try { return render0(scene, cam); } finally { depth--; } }
  const rt = R.getRenderTarget();
  const key = (rt ? (rt.isWebGLCubeRenderTarget ? 'cubo' : `destino ${rt.width}×${rt.height}`) : 'lienzo') + (scene === S.scene ? ` · capas ${cam.layers.mask}` : ' · posproceso') + (scene.overrideMaterial ? ' · material único' : '');
  const q = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q); depth++;
  try { return render0(scene, cam); } finally { depth--; gl.endQuery(ext.TIME_ELAPSED_EXT); pend.push({ q, key, rec }); }
};
const run = (ms) => new Promise(res => { const t0 = performance.now(); let n = 0; const f = () => { n++; collect(); if (performance.now() - t0 < ms) requestAnimationFrame(f); else res(n); }; requestAnimationFrame(f); });
const configs = globalThis.__configs?.(S, D) ?? [['referencia', () => () => {}]];
const MS = globalThis.__ms ?? 7000;
const ventana = async (ms = MS) => { const r = rec = { keys: {} }; const n = await run(ms); rec = null; await wait(500); collect(); let tot = 0; for (const e of Object.values(r.keys)) tot += e.ms; return { r, n, tot, fps: n / (ms / 1000) }; };
const corto = (v) => { const k = v.r.keys, g = (name) => (k[name] ? k[name].ms / v.n : 0).toFixed(0); return `${v.fps.toFixed(1)} c/s · GPU ${(v.tot / v.n).toFixed(0)} ms (cabina ${g('lienzo · capas 2')} · exterior ${g('lienzo · capas 1')})`; };
// asentamiento: la misma referencia en ventanas seguidas, hasta que el costo deja de moverse
if (globalThis.__asentar) { const serie = []; for (let i = 0; i < globalThis.__asentar; i++) serie.push(corto(await ventana(6000))); out('asentamiento (ventanas de 6 s)', serie.join(' | ')); }
const acc = new Map();
for (let rep = 0; rep < (globalThis.__reps ?? 2); rep++) {
  for (const [label, apply] of configs) {
    let undo = null;
    try {
      undo = apply();
      await wait(1500);
      const v = await ventana();
      out(`${label} · vuelta ${rep + 1}`, corto(v));
      if (globalThis.__detalle) for (const [k, e] of Object.entries(v.r.keys).sort((a, b) => b[1].ms - a[1].ms)) if (e.ms / v.n >= 0.3) out(`${label} · vuelta ${rep + 1} · ${k}`, `${(e.ms / v.n).toFixed(1)} ms por cuadro (${(e.n / v.n).toFixed(1)} llamadas por cuadro)`);
    } catch (e) { out(`${label} · error`, String(e?.stack ?? e).slice(0, 300)); }
    try { undo?.(); } catch (e) { out(`${label} · error al deshacer`, String(e)); }
  }
}

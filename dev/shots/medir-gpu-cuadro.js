// Tiempo de GPU del cuadro entero (no es una captura para juzgar): una consulta de temporizador de la placa alrededor
// de todo lo que la escena dibuja en un cuadro (pasadas, copias y posproceso), con el bucle real y la resolución
// dinámica apagada. Para comparar caminos que se eligen al arrancar (…/?hdrTarget=0, …/?hdrFloat=0, …/?msaa=0): una
// corrida por camino, alternándolas. globalThis.__inicio: argumento de D.start; globalThis.__ext: vista exterior.
const S = D.scene, R = S.renderer, gl = R.getContext(), ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
const out = (k, o) => console.warn(`VISTA ${k} ${typeof o === 'string' ? o : JSON.stringify(o)}`);
if (!ext) { out('error', 'sin EXT_disjoint_timer_query_webgl2'); return; }
D.start(globalThis.__inicio ?? { at: 'umbral' });
if (globalThis.__ext) S.external = true;
await wait(globalThis.__calentar ?? 25000);
S.dynRes = false; S.applyScale(1);
out('camino', `${S.mainTarget ? (S.mainTarget.float ? 'búfer propio de coma flotante' : 'búfer propio de 8 bits') : 'lienzo'} · muestras del lienzo ${gl.getParameter(gl.SAMPLES)} · ${gl.drawingBufferWidth}×${gl.drawingBufferHeight}`);
let rec = null; const pend = [];
const finish0 = S.finish.bind(S);
S.finish = (dt) => { if (!rec || pend.length > 60) return finish0(dt); const q = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q); try { return finish0(dt); } finally { gl.endQuery(ext.TIME_ELAPSED_EXT); pend.push({ q, rec }); } };
const collect = () => { while (pend.length && gl.getQueryParameter(pend[0].q, gl.QUERY_RESULT_AVAILABLE)) { const p = pend.shift(); const ns = gl.getQueryParameter(p.q, gl.QUERY_RESULT), bad = gl.getParameter(ext.GPU_DISJOINT_EXT); gl.deleteQuery(p.q); if (!bad) p.rec.push(ns / 1e6); } };
const run = (ms) => new Promise(res => { const t0 = performance.now(); let n = 0; const f = () => { n++; collect(); if (performance.now() - t0 < ms) requestAnimationFrame(f); else res(n); }; requestAnimationFrame(f); });
const serie = [], all = [];
for (let i = 0; i < (globalThis.__ventanas ?? 6); i++) {
  const r = rec = []; const n = await run(6000); rec = null; await wait(400); collect();
  const o = [...r].sort((a, b) => a - b), med = o.length ? o[o.length >> 1] : NaN;
  serie.push(`${(n / 6).toFixed(1)} c/s · ${med.toFixed(1)} ms`); all.push(med);
}
out('ventanas de 6 s (cuadros por segundo · GPU del cuadro, mediana)', serie.join(' | '));
const o = [...all].sort((a, b) => a - b); out('GPU del cuadro', `${o[o.length >> 1].toFixed(1)} ms (mediana de las ventanas)`);

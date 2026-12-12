// Perfil del bucle real (no es una captura para juzgar): el juego corre con su bucle normal y se mide, cuadro por
// cuadro, la CPU de la simulación, la cabina, la escena y los paneles, el tiempo de GPU de las pasadas, el intervalo
// entre cuadros y cada regeneración del mapa de entorno. Resolución dinámica apagada, escala 1.
// Resultados por console.warn con el prefijo VISTA. globalThis.__donde: arranque; globalThis.__ext: vista exterior.
eval(await fetch('/dev/bench.js').then(r => r.text()));
const B = window.__bench, S = D.scene, R = S.renderer, gl = R.getContext();
const out = (k, o) => console.warn(`VISTA ${k} ${typeof o === 'string' ? o : JSON.stringify(o)}`);
D.start({ at: globalThis.__donde ?? 'umbral' });
if (globalThis.__ext) S.external = true;
await wait(5000);
S.dynRes = false; S.applyScale(1);
B.attach();
// regeneraciones del mapa de entorno (PMREM) y del mapa de sombras
let envN = 0; const envMs = [];
const pm = S.pmrem ?? (S.pmrem = new D.THREE.PMREMGenerator(R)), from0 = pm.fromScene.bind(pm);
pm.fromScene = (...a) => { const t = performance.now(); const r = from0(...a); envN++; envMs.push(performance.now() - t); return r; };
let smN = 0; const sm = R.shadowMap, smR0 = sm.render.bind(sm);
sm.render = (l, s, c) => { if (sm.enabled && (sm.autoUpdate || sm.needsUpdate)) smN++; return smR0(l, s, c); };
const run = (ms) => new Promise(res => {
  const ts = []; const t0 = performance.now();
  const f = (t) => { ts.push(t); if (performance.now() - t0 < ms) requestAnimationFrame(f); else res(ts); };
  requestAnimationFrame(f);
});
const q = (a, p) => { const o = [...a].sort((x, y) => x - y); return o.length ? o[Math.min(o.length - 1, Math.floor(o.length * p))] : 0; };
for (let rep = 0; rep < (globalThis.__reps ?? 2); rep++) {
  B.s = {}; envN = 0; envMs.length = 0; smN = 0; B.on = true;
  const ts = await run(globalThis.__ms ?? 10000);
  B.on = false;
  const d = []; for (let i = 1; i < ts.length; i++) d.push(ts[i] - ts[i - 1]);
  out(`vuelta ${rep + 1} · intervalo entre cuadros`, `med ${q(d, 0.5).toFixed(0)} · p95 ${q(d, 0.95).toFixed(0)} · máx ${Math.max(...d).toFixed(0)} ms · ${(1000 * d.length / (ts[ts.length - 1] - ts[0])).toFixed(1)} cuadros/s · ${d.length} cuadros`);
  for (const [k, v] of Object.entries(B.s)) out(`vuelta ${rep + 1} · ${k}`, k === 'llamadas' || k.startsWith('tri') ? `${Math.round(q(v, 0.5))}` : `med ${q(v, 0.5).toFixed(1)} · p95 ${q(v, 0.95).toFixed(1)} · máx ${Math.max(...v).toFixed(1)} ms (${v.length})`);
  out(`vuelta ${rep + 1} · mapa de entorno`, `${envN} regeneraciones · ${envMs.map(x => Math.round(x)).join(' ')} ms de CPU`);
  out(`vuelta ${rep + 1} · mapa de sombras`, `${smN} veces en ${d.length} cuadros`);
  out(`vuelta ${rep + 1} · serie de intervalos`, d.map(x => Math.round(x)).join(' '));
  out(`vuelta ${rep + 1} · serie de la escena (CPU)`, (B.s.escena ?? []).map(x => Math.round(x)).join(' '));
}

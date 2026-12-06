// Medición de la precarga (no es una captura para juzgar): arranca por el botón real (con pantalla de carga), mide
// cuánto dura y luego el primer cuadro de cada acción, que ya no debería compilar ni subir nada.
const S = D.scene, R = S.renderer;
const progs = () => (R.info.programs ?? []).length;
const tex = () => R.info.memory.textures;
const el = [...document.body.children].find(e => e.textContent.startsWith('PREPARANDO'));
const t0 = performance.now();
let phase = '';
const observer = new MutationObserver(() => {
  const label = el.children[2].textContent;
  if (label === phase) return;
  phase = label;
  console.warn(`PRECARGA ${Math.round(performance.now() - t0)} ms · ${phase} · programas ${progs()}`);
});
observer.observe(el, { subtree: true, childList: true });
document.getElementById('start-a').click();
// el bucle de la página no corre en segundo plano: se empujan cuadros a mano mientras dura la pantalla de carga
while (el.style.display !== 'none' && performance.now() - t0 < 360_000) { D.frames(1, 33); await wait(40); }
observer.disconnect();
if (el.style.display !== 'none') throw new Error(`La precarga no terminó: ${phase}`);
console.warn('PRECARGA etapas ' + JSON.stringify(performance.getEntriesByType('measure').filter(e => e.name.startsWith('precarga:')).map(e => ({ etapa: e.name, ms: Math.round(e.duration) }))));
console.warn(`TIRON precarga ${Math.round(performance.now() - t0)} ms · pantalla ${el.style.display} · programas ${progs()} · texturas ${tex()}`);
const step = (name, fn, n = 3) => {
  const p0 = progs(), t1 = tex();
  fn?.();
  const ts = [];
  for (let i = 0; i < n; i++) { const a = performance.now(); D.frames(1, 33); R.getContext().finish(); ts.push(Math.round(performance.now() - a)); }
  console.warn(`TIRON ${name.padEnd(22)} cuadros ${ts.join(' / ')} ms · programas +${progs() - p0} · texturas +${tex() - t1}`);
};
step('cabina (estable)', null);
step('vista exterior', () => { S.external = true; }, 5);
step('vuelta a cabina', () => { S.external = false; });
S.beginTransfer('umbral', true);
for (let i = 0; i < 80 && (S.transfer || !S.currentRoom); i++) { const a = performance.now(); D.frames(1, 50); const d = performance.now() - a; if (d > 80) console.warn(`TIRON paso a sala (cuadro ${i}) ${Math.round(d)} ms · programas ${progs()}`); await wait(30); }
step('sala (estable)', null);
console.warn(`TIRON total programas ${progs()} · texturas ${tex()}`);

// Medición de la precarga (no es una captura para juzgar): arranca por el botón real (con pantalla de carga), mide
// cuánto dura y luego el primer cuadro de cada acción, que ya no debería compilar ni subir nada.
const S = D.scene, R = S.renderer;
const progs = () => (R.info.programs ?? []).length;
const tex = () => R.info.memory.textures;
const el = [...document.body.children].find(e => e.textContent.startsWith('PREPARANDO'));
const t0 = performance.now();
document.getElementById('start-a').click();
// el bucle de la página no corre en segundo plano: se empujan cuadros a mano mientras dura la pantalla de carga
for (let i = 0; i < 600 && el.style.display !== 'none'; i++) { D.frames(1, 33); await wait(40); }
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

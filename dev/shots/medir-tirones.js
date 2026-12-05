// Medición de tirones (no es una captura para juzgar): cuánto tarda el primer cuadro de cada acción nueva y cuántos
// programas de sombreado se compilan en ella. Los resultados salen por console.warn (shoot.mjs los imprime).
const S = D.scene, R = S.renderer;
const progs = () => (R.info.programs ?? []).length;
const tex = () => R.info.memory.textures;
const step = (name, fn, n = 3) => {
  const p0 = progs(), t0 = tex();
  fn?.();
  const ts = [];
  for (let i = 0; i < n; i++) { const a = performance.now(); D.frames(1, 33); R.getContext().finish(); ts.push(Math.round(performance.now() - a)); }
  console.warn(`TIRON ${name.padEnd(22)} cuadros ${ts.join(' / ')} ms · programas +${progs() - p0} · texturas +${tex() - t0}`);
};
step('menú (en marcha)', null);
step('inicio umbral', () => D.start({ at: 'umbral' }), 5);
step('cabina (estable)', null);
step('vista exterior', () => { S.external = true; }, 5);
step('exterior (estable)', null);
step('vuelta a cabina', () => { S.external = false; });
// paso a la sala: el módulo se carga aparte, se espera a que exista y se mide su primer cuadro
S.beginTransfer('umbral', true);
for (let i = 0; i < 60 && !S.currentRoom; i++) { const a = performance.now(); D.frames(1, 50); const d = performance.now() - a; if (d > 80) console.warn(`TIRON paso a sala (cuadro ${i}) ${Math.round(d)} ms · programas ${progs()}`); await wait(60); }
step('sala (primer cuadro)', null, 5);
for (let i = 0; i < 80 && S.transfer; i++) { D.frames(1, 50); await wait(30); }
step('sala (estable)', null);
step('salida de la sala', () => S.beginTransfer('umbral', false), 2);
for (let i = 0; i < 80 && S.transfer; i++) { const a = performance.now(); D.frames(1, 50); const d = performance.now() - a; if (d > 80) console.warn(`TIRON salida sala (cuadro ${i}) ${Math.round(d)} ms`); await wait(30); }
step('cabina tras sala', null);
console.warn(`TIRON total programas ${progs()} · texturas ${tex()} · geometrías ${R.info.memory.geometries}`);

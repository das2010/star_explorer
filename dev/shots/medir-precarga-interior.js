// Tras medir-precarga.js: en la vista externa, cuánto tarda en compilarse de fondo la variante del interior visto por
// los vidrios y qué cuesta el primer cuadro al acercar la cámara a menos de 45 m.
const src = await fetch('/dev/shots/medir-precarga.js').then(r => r.text());
await new (Object.getPrototypeOf(async function () {}).constructor)('D', 'wait', src)(D, wait);
const S2 = D.scene, R2 = S2.renderer, progs2 = () => (R2.info.programs ?? []).length;
S2.external = true;
const t0 = performance.now(), serie = [];
for (let i = 0; i < 150; i++) { const a = performance.now(); D.frames(1, 33); const d = performance.now() - a; if (i % 10 === 0 || d > 60) serie.push(`${Math.round(performance.now() - t0)} ms: ${progs2()} programas${d > 60 ? ` (cuadro de ${Math.round(d)} ms)` : ''}`); await wait(30); }
console.warn('TIRON fondo exterior · ' + serie.join(' · '));
const p0 = progs2(); S2.extS.dist = 20;
const ts = []; for (let i = 0; i < 5; i++) { const a = performance.now(); D.frames(1, 33); R2.getContext().finish(); ts.push(Math.round(performance.now() - a)); }
console.warn(`TIRON acercar a 20 m     cuadros ${ts.join(' / ')} ms · programas +${progs2() - p0}`);

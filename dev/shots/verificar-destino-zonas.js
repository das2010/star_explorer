// Comparación visual de depuración (ver verificar-cabina-zonas.js): el búfer propio con MSAA contra el lienzo (que en
// este arranque no tiene muestras): los bordes deben verse alisados en el primero y el resto, igual.
globalThis.__alternar = (f, S) => { S.mainTarget.ok = f; };
globalThis.__nombres = ['búfer propio (MSAA)', 'lienzo (sin muestras)', 'diferencia ×6'];
globalThis.__zonas = globalThis.__zonasDestino ?? [[0, 0, 1600, 900, 0.33], [560, 330, 260, 150, 2]];
const src = await fetch('/dev/shots/verificar-cabina-zonas.js').then(r => r.text());
await new (Object.getPrototypeOf(async function () {}).constructor)('D', 'wait', src)(D, wait);

// Comparación visual de depuración: el sol de frente en la cabina, búfer propio contra lienzo (ver verificar-destino-zonas.js).
// globalThis.__parasol: baja el parasol antes de comparar.
globalThis.__preset = 'posproceso-cabina-sol';
globalThis.__antes = async (S, D, wait) => { if (globalThis.__parasol) { window.__ck().visorTarget = 1; await wait(4000); } };
globalThis.__zonasDestino = [[0, 0, 1600, 900, 0.5]];
const src0 = await fetch('/dev/shots/verificar-destino-zonas.js').then(r => r.text());
await new (Object.getPrototypeOf(async function () {}).constructor)('D', 'wait', src0)(D, wait);

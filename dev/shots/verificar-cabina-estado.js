// Estado del interruptor de profundidad de la cabina en cada vista (ver verificar-cabina-prof.js), sin comparar imágenes.
globalThis.__soloEstado = true;
const src = await fetch('/dev/shots/verificar-cabina-prof.js').then(r => r.text());
await new (Object.getPrototypeOf(async function () {}).constructor)('D', 'wait', src)(D, wait);

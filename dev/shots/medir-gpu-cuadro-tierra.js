// medir-gpu-cuadro.js en la cabina sobre la Tierra.
globalThis.__inicio = { body: 'sol-d' };
const s2 = await fetch('/dev/shots/medir-gpu-cuadro.js').then(r => r.text());
await new (Object.getPrototypeOf(async function () {}).constructor)('D', 'wait', s2)(D, wait);

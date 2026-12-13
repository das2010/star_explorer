// medir-gpu-cuadro.js en la vista exterior.
globalThis.__ext = true;
const s1 = await fetch('/dev/shots/medir-gpu-cuadro.js').then(r => r.text());
await new (Object.getPrototypeOf(async function () {}).constructor)('D', 'wait', s1)(D, wait);

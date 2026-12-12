// medir-gpu-prof.js en la vista «sala».
globalThis.__vista = 'sala';
const src1 = await fetch('/dev/shots/medir-gpu-prof.js').then(r => r.text());
await new (Object.getPrototypeOf(async function () {}).constructor)('D', 'wait', src1)(D, wait);

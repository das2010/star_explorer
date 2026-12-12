// medir-gpu-prof.js en la vista «tierra».
globalThis.__vista = 'tierra';
const src1 = await fetch('/dev/shots/medir-gpu-prof.js').then(r => r.text());
await new (Object.getPrototypeOf(async function () {}).constructor)('D', 'wait', src1)(D, wait);

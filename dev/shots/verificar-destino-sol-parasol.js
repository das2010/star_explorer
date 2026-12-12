// verificar-destino-sol.js con el parasol bajado.
globalThis.__parasol = true;
const src9 = await fetch('/dev/shots/verificar-destino-sol.js').then(r => r.text());
await new (Object.getPrototypeOf(async function () {}).constructor)('D', 'wait', src9)(D, wait);

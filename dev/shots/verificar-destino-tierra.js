// verificar-destino.js sobre la Tierra (exterior iluminado; de cerca, el interior a través de los vidrios).
globalThis.__inicio = { body: 'sol-d' }; globalThis.__corto = true; globalThis.__sinMapa = true;
const src = await fetch('/dev/shots/verificar-destino.js').then(r => r.text());
await new (Object.getPrototypeOf(async function () {}).constructor)('D', 'wait', src)(D, wait);

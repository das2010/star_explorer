// Cuánto gana la cabina con profundidad normal (PERF.cabinStdDepth): tiempo de GPU por pasada con el interruptor
// apagado y encendido, alternando tres veces tras dejar asentar el juego (ver medir-gpu-pasadas.js).
// globalThis.__vista: 'cabina' (por defecto, acoplado en Umbral), 'sala' o 'tierra' (cabina en órbita baja).
const vista = globalThis.__vista ?? 'cabina';
globalThis.__reps = 3; globalThis.__ms = 6000; globalThis.__asentar = 5;
if (vista === 'tierra') globalThis.__inicio = { body: 'sol-d' };
if (vista === 'sala') globalThis.__antes = async (S, D, wait) => { S.beginTransfer(window.__se().ship.docked, true); for (let i = 0; i < 300 && (!S.currentRoom || S.transfer); i++) await wait(100); await wait(2000); };
globalThis.__configs = () => { const P = window.__perf; return [
  ['profundidad logarítmica (antes)', () => { P.cabinStdDepth = false; return () => { P.cabinStdDepth = true; }; }],
  ['profundidad normal (ahora)', () => () => {}],
]; };
const src = await fetch('/dev/shots/medir-gpu-pasadas.js').then(r => r.text());
await new (Object.getPrototypeOf(async function () {}).constructor)('D', 'wait', src)(D, wait);

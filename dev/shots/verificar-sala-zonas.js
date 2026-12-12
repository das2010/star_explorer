// Comparación visual de depuración en la sala de mando (ver verificar-cabina-zonas.js): cuadro entero reducido.
globalThis.__zonas = globalThis.__zonasSala ?? [[0, 0, 1600, 900, 0.33], [0, 0, 1600, 900, 0.66]];
globalThis.__antes = async (S, D, wait) => {
  const sim = window.__se();
  S.beginTransfer(sim.ship.docked, true);
  for (let i = 0; i < 300 && (!S.currentRoom || S.transfer); i++) await wait(100);
  await wait(2500);
};
const src = await fetch('/dev/shots/verificar-cabina-zonas.js').then(r => r.text());
await new (Object.getPrototypeOf(async function () {}).constructor)('D', 'wait', src)(D, wait);

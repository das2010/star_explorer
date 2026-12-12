// Cadencia real por partes (no es una captura para juzgar): cuántos cuadros por segundo da el juego corriendo normal
// al sacar, de a una, cada parte de la imagen. La referencia se repite al principio, al medio y al final.
// globalThis.__donde: arranque (por defecto Umbral); globalThis.__ext: vista exterior.
globalThis.__reps = 1; globalThis.__ms = 6000;
globalThis.__configs = (S, D) => {
  const P = window.__perf, ck = window.__ck();
  const hide = (list) => () => { const l = list().filter(o => o && o.visible); l.forEach(o => { o.visible = false; }); return () => l.forEach(o => { o.visible = true; }); };
  const flag = (k) => () => { P[k] = false; return () => { P[k] = true; }; };
  const base = ['referencia', () => () => {}];
  return [
    base,
    ['sin estaciones', hide(() => [...S.stations.values()].map(s => s.group))],
    ['sin casco de la nave', hide(() => [S.shipMesh])],
    ['sin cabina', () => { const o = []; ck.rig.traverse(c => { if (c.layers.isEnabled(1)) { o.push(c); c.layers.disable(1); } }); return () => o.forEach(c => c.layers.enable(1)); }],
    ['sin planetas', hide(() => [...S.bodies.values()])],
    ['sin cielo ni estrellas', hide(() => [S.sky.mesh, S.stars])],
    base,
    ['sin sombras', () => { S.sunLight.castShadow = false; return () => { S.sunLight.castShadow = true; S.shadowDirty = true; }; }],
    ['sin oclusión ambiental', flag('ssao')],
    ['sin posproceso', flag('postFx')],
    ['mitad de resolución', () => { S.applyScale(0.5); return () => { S.applyScale(1); }; }],
    base,
  ];
};
const src = await fetch('/dev/shots/medir-cadencia.js').then(r => r.text());
await new (Object.getPrototypeOf(async function () {}).constructor)('D', 'wait', src)(D, wait);

// Costo de GPU del plegado del espacio (warpFold.ts): mide con medir-gpu-pasadas.js la cabina en vuelo libre fuera de
// la zona de marea, sin plegado, con el campo a medio formar y en tránsito (simulación congelada).
globalThis.__antes = async (S, D, wait) => {
  const sim = D.sim;
  if (sim.ship.docked) { D.panels.runAction('raddeploy'); sim.undock(); }
  const c = sim.u.sys(sim.ship.systemId).stateOf('ceniza', sim.t);
  sim.ship.r = { x: c.r.x + 9e6, y: c.r.y + 30e6, z: c.r.z + 4e6 }; sim.ship.v = { ...c.v };
  D.cockpit.view.recenter(); await wait(2000);
  sim.advance = () => {};
};
globalThis.__configs = (S, D) => [
  ['sin plegado', () => () => {}],
  ['formación (0,6)', () => { const w = D.sim.warp; w.phase = 'forming'; w.plan = { destSystem: 'gj784', exit: { x: 0, y: 0, z: 0 }, vEffC: 400 }; w.formEnergyPaid = 0.6 * 4e9; return () => { w.phase = 'idle'; w.plan = null; }; }],
  ['tránsito', () => { const w = D.sim.warp; w.phase = 'transit'; S.fold.k = 1; return () => { w.phase = 'idle'; w.plan = null; S.fold.k = 0; S.fold.prev = 'idle'; }; }],
];
const body = await (await fetch('/dev/shots/medir-gpu-pasadas.js')).text();
await new (Object.getPrototypeOf(async function () {}).constructor)('D', 'wait', body)(D, wait);

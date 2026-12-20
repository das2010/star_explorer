// Plegado del espacio al formar el campo (warpFold.ts), con la simulación congelada en un punto exacto.
// Variables: globalThis.__f (0…1: avance del plegado de los últimos 15 s; por omisión 0,5), globalThis.__ext (vista
// externa), globalThis.__fase ('forming' | 'transit' | 'exit'; en 'transit' y 'exit', __s = segundos reales desde la
// entrada al túnel o desde la llegada), globalThis.__calm (movimiento reducido). También por la URL (--url): ?f=0.5&ext=1&fase=exit&s=2&calm=1
const Q = new URLSearchParams(location.search), q = (k) => Q.get(k);
for (const k of ['f', 's']) if (q(k) !== null && globalThis['__' + k] === undefined) globalThis['__' + k] = +q(k);
for (const k of ['ext', 'calm']) if (q(k) === '1' && globalThis['__' + k] === undefined) globalThis['__' + k] = true;
if (q('fase') && globalThis.__fase === undefined) globalThis.__fase = q('fase');
D.start({ at: 'umbral' });
const sim = D.sim;
if (sim.ship.docked) { D.panels.runAction('raddeploy'); sim.undock(); }
const c = sim.u.sys(sim.ship.systemId).stateOf('ceniza', sim.t);
sim.ship.r = { x: c.r.x + 9e6, y: c.r.y + 30e6, z: c.r.z + 4e6 }; sim.ship.v = { ...c.v };
D.cockpit.masterActive = false; D.cockpit.view.recenter();
D.scene.fold.calm = !!globalThis.__calm;
if (globalThis.__ext) { D.scene.external = true; D.scene.extDist = 70; }
D.frames(20, 50); await wait(1500);
sim.advance = () => {};                       // congelada: el plegado sigue la energía de formación que fijamos
const fase = globalThis.__fase ?? 'forming';
const setForm = (f) => { sim.warp.phase = 'forming'; sim.warp.plan = sim.warp.plan ?? { destSystem: 'gj784', exit: { x: 0, y: 0, z: 0 }, vEffC: 400 };
  const left = 15 * (1 - f); sim.warp.formEnergyPaid = (1 - left / 90) * 4e9; };
const run = async (sec) => { const n = Math.round(sec / 0.05); for (let i = 0; i < n; i += 10) { D.frames(Math.min(10, n - i), 50); await wait(30); } };
if (fase === 'forming') { setForm(globalThis.__f ?? 0.5); await run(1.5); }
else {
  setForm(1); await run(1.0);
  sim.warp.phase = 'transit';
  if (fase === 'transit') await run(globalThis.__s ?? 0.3);
  else { await run(2); sim.warp.phase = 'idle'; await run(globalThis.__s ?? 1.5); }
}

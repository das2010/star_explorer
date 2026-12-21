// Un salto real de punta a punta con la simulación corriendo (de umbral a GJ 784 o a ?dest=), para ver las transiciones del plegado.
// La formación va a ×10 y sus últimos 15 s a ×1; a los ?t= segundos (6) de entrar se
// adelanta con la misma acción que el botón y Mayús + . (hasta 15 s antes de la salida). Deja en globalThis.__log la
// fase, el plegado y el cuadro más largo de cada segundo, y en __largas las tareas de más de 0,5 s.
const dur = +(new URLSearchParams(location.search).get('t') ?? 6);
D.start({ at: 'umbral' }); const sim = D.sim;
for (let i = 0; i < 80 && !D.scene.stars; i++) await wait(300);
if (sim.ship.docked) { D.panels.runAction('raddeploy'); sim.undock(); }
const c = sim.u.sys(sim.ship.systemId).stateOf('ceniza', sim.t);
sim.ship.r = { x: c.r.x + 9e6, y: c.r.y + 90e6, z: c.r.z + 4e6 }; sim.ship.v = { ...c.v }; sim.ship.w = { x: 0, y: 0, z: 0 };
sim.ship.accumulator = Math.max(sim.ship.accumulator, 9e9);
// (?dest=sistema &junto=astro: sale a 40 radios de ese astro; &ext=1: desde la vista externa)
const Q = new URLSearchParams(location.search), dest = Q.get('dest') ?? 'gj784', junto = Q.get('junto');
let exit = { x: 3e11, y: 1e11, z: 2e10 };
if (junto) { const S = sim.u.sys(dest), p = S.posOf(junto, sim.t + 100), R = S.order.find(b => b.id === junto).radius; exit = { x: p.x + 40 * R, y: p.y, z: p.z }; }
sim.warpBlockers = () => [];   // sin los límites del motor: el Sistema Solar está a dos saltos
if (Q.get('ext') === '1') { D.scene.external = true; await wait(+(Q.get('prep') ?? 12) * 1000); }
sim.armWarp({ destSystem: dest, exit, vEffC: 400 }, exit, 1e6);
if (!sim.formWarp()) throw new Error(sim.warpBlockers().join(' '));
D.cockpit.view.recenter(); sim.warpIdx = 3;
const log = globalThis.__log = [], t0 = performance.now(), seg = () => ((performance.now() - t0) / 1000).toFixed(1);
const largas = globalThis.__largas = [];
new PerformanceObserver(l => { for (const e of l.getEntries()) if (e.duration > 500) largas.push(`${((e.startTime - t0) / 1000).toFixed(1)} s: ${Math.round(e.duration)} ms`); }).observe({ entryTypes: ['longtask'] });
let last = performance.now(), max = 0; const raf = () => { const n = performance.now(); max = Math.max(max, n - last); last = n; requestAnimationFrame(raf); }; raf();
setInterval(() => { const F = D.scene.fold; log.push(`${seg()} ${sim.warp.phase} k ${F.k.toFixed(2)} envuelve ${F.engulf.toFixed(2)} ×${sim.warpLevel} ${sim.ship.systemId} cuadro ${Math.round(max)} ms`); max = 0; }, 1000);
while (sim.warp.phase === 'forming') await wait(100);
// el astro se movió durante el viaje: la salida va junto a donde va a estar al llegar
if (junto) { const S = sim.u.sys(dest), tr = sim.warp.transit, p = S.posOf(junto, tr.tArrive), R = S.byId.get(junto).radius; tr.plan.exit = { x: p.x + 40 * R, y: p.y, z: p.z }; }
await wait(dur * 1000); sim.warpIdx = 0;
{ const t = performance.now(); for (let i = 0; i < 6 && sim.warp.phase === 'transit' && sim.warp.transit.tArrive - sim.t > 16; i++) D.panels.runAction('skip');
  log.push(`${seg()} ADELANTO en ${Math.round(performance.now() - t)} ms: faltan ${(sim.warp.transit.tArrive - sim.t).toFixed(1)} s`); }
while (sim.warp.phase === 'transit') await wait(100);
await wait(9000); globalThis.__fin = true;

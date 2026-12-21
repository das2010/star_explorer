// Un salto real de punta a punta con la simulación corriendo (umbral → GJ 784), para ver las transiciones del plegado.
// La formación va a ×10 y sus últimos 15 s a ×1; el tránsito se acorta a ?t= segundos (8). Deja en globalThis.__log la
// fase, el plegado y el cuadro más largo de cada segundo, y en __largas las tareas de más de 0,5 s.
const dur = +(new URLSearchParams(location.search).get('t') ?? 8);
D.start({ at: 'umbral' }); const sim = D.sim;
for (let i = 0; i < 80 && !D.scene.stars; i++) await wait(300);
if (sim.ship.docked) { D.panels.runAction('raddeploy'); sim.undock(); }
const c = sim.u.sys(sim.ship.systemId).stateOf('ceniza', sim.t);
sim.ship.r = { x: c.r.x + 9e6, y: c.r.y + 90e6, z: c.r.z + 4e6 }; sim.ship.v = { ...c.v }; sim.ship.w = { x: 0, y: 0, z: 0 };
sim.ship.accumulator = Math.max(sim.ship.accumulator, 9e9);
const exit = { x: 3e11, y: 1e11, z: 2e10 };
sim.armWarp({ destSystem: 'gj784', exit, vEffC: 400 }, exit, 1e6);
if (!sim.formWarp()) throw new Error(sim.warpBlockers().join(' '));
D.cockpit.view.recenter(); sim.warpIdx = 3;
const log = globalThis.__log = [], t0 = performance.now(), seg = () => ((performance.now() - t0) / 1000).toFixed(1);
const largas = globalThis.__largas = [];
new PerformanceObserver(l => { for (const e of l.getEntries()) if (e.duration > 500) largas.push(`${((e.startTime - t0) / 1000).toFixed(1)} s: ${Math.round(e.duration)} ms`); }).observe({ entryTypes: ['longtask'] });
let last = performance.now(), max = 0; const raf = () => { const n = performance.now(); max = Math.max(max, n - last); last = n; requestAnimationFrame(raf); }; raf();
setInterval(() => { const F = D.scene.fold; log.push(`${seg()} ${sim.warp.phase} k ${F.k.toFixed(2)} envuelve ${F.engulf.toFixed(2)} ×${sim.warpLevel} ${sim.ship.systemId} cuadro ${Math.round(max)} ms`); max = 0; }, 1000);
while (sim.warp.phase === 'forming') await wait(100);
sim.warpIdx = 0; { const tr = sim.warp.transit, d = tr.tArrive - sim.t - dur; tr.tStart -= d; tr.tArrive -= d; }
while (sim.warp.phase === 'transit') await wait(100);
await wait(9000); globalThis.__fin = true;

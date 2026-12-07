// Verifica el arranque con el paquete estático y recorre cabina, sala y exterior antes de capturar.
const { preloadGame } = await import('/src/render/preload.ts');
const start = performance.now();
await preloadGame(D.scene, () => D.sim, s => console.info('PRECARGA ' + s.label));
console.warn('RECURSOS ' + JSON.stringify(window.__assets));
console.warn('PRECARGA_MS ' + Math.round(performance.now() - start));
const resources = performance.getEntriesByName('arranque: recursos estáticos')[0];
console.warn('RECURSOS_MS ' + Math.round(resources?.duration ?? 0));
D.start({ at: 'umbral' });
const S = D.scene;
for (const view of ['cabina', 'sala', 'exterior']) {
  S.external = view === 'exterior'; S.stationView = view === 'sala' ? 'umbral' : null;
  const before = S.renderer.info.programs.length;
  D.frames(2, 16);
  console.warn('VISTA ' + view + ' programas nuevos: ' + (S.renderer.info.programs.length - before));
}
const sim = D.sim;
if (sim.ship.docked) { D.panels.runAction('raddeploy'); sim.undock(); }
const c = sim.u.sys(sim.ship.systemId).stateOf('ceniza', sim.t);
sim.ship.r = { x: c.r.x + 9e6, y: c.r.y + 30e6, z: c.r.z + 4e6 }; sim.ship.v = { ...c.v };
S.external = true; S.extYaw = 2.5; S.extPitch = 0.3;
D.frames(10, 50);

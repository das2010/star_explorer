// Túnel de pliegue visto desde la cabina (fase de tránsito forzada para la captura)
D.start({ at: 'umbral' });
const sim = D.sim;
if (sim.ship.docked) { D.panels.runAction('raddeploy'); sim.undock(); }
sim.warp.phase = 'transit';
for (let i = 0; i < 8; i++) { D.frames(15, 33); await wait(100); }

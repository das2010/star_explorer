// Túnel de pliegue visto desde afuera de la nave (cámara detrás y algo arriba), lejos de la estación
D.start({ at: 'umbral' });
const sim = D.sim;
if (sim.ship.docked) { D.panels.runAction('raddeploy'); sim.undock(); }
const c = sim.u.sys(sim.ship.systemId).stateOf('ceniza', sim.t);
sim.ship.r = { x: c.r.x + 9e6, y: c.r.y + 30e6, z: c.r.z + 4e6 }; sim.ship.v = { ...c.v };
const S = D.scene; S.external = true; S.extYaw = 2.75; S.extPitch = 0.18;
sim.warp.phase = 'transit';
for (let i = 0; i < 8; i++) { D.frames(15, 33); await wait(100); }

// Golondrina de tres cuartos desde proa: cabina vidriada, módulo de tripulación, luces de navegación y RCS de proa
D.start({ at: 'umbral' });
const sim = D.sim;
if (sim.ship.docked) { D.panels.runAction('raddeploy'); sim.undock(); }
const c = sim.u.sys(sim.ship.systemId).stateOf('ceniza', sim.t);
sim.ship.r = { x: c.r.x + 9e6, y: c.r.y + 30e6, z: c.r.z + 4e6 }; sim.ship.v = { ...c.v };
const S = D.scene; S.external = true; S.extYaw = 0.35; S.extPitch = 0.18; S.extDist = 30;
D.frames(60, 50);

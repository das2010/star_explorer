// Golondrina con el motor principal encendido y el RCS disparando, vista de tres cuartos desde popa
D.start({ at: 'umbral' });
const sim = D.sim;
if (sim.ship.docked) { D.panels.runAction('raddeploy'); sim.undock(); }
const c = sim.u.sys(sim.ship.systemId).stateOf('ceniza', sim.t);
sim.ship.r = { x: c.r.x + 9e6, y: c.r.y + 30e6, z: c.r.z + 4e6 }; sim.ship.v = { ...c.v };
const S = D.scene; S.external = true; S.extYaw = 3.6; S.extPitch = 0.22; S.extDist = 40;
D.frames(40, 50);
sim.pilot.throttle = 1; sim.pilot.trans = { x: 0, y: 0.8, z: 0 };
D.frames(40, 50);

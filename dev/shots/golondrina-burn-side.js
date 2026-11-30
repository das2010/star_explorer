// Golondrina con el motor principal a pleno, vista de costado desde popa: la pluma entera, la tobera incandescente y la
// luz del escape sobre la celosía y los radiadores
D.start({ at: 'umbral' });
const sim = D.sim;
if (sim.ship.docked) { D.panels.runAction('raddeploy'); sim.undock(); }
const c = sim.u.sys(sim.ship.systemId).stateOf('ceniza', sim.t);
sim.ship.r = { x: c.r.x + 9e6, y: c.r.y + 30e6, z: c.r.z + 4e6 }; sim.ship.v = { ...c.v };
const S = D.scene; S.external = true; S.extYaw = 2.05; S.extPitch = 0.16; S.extDist = 46;
D.frames(40, 50);
sim.pilot.throttle = 1;
D.frames(40, 50);

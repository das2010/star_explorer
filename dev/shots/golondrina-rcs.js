// Golondrina de cerca con el RCS disparando (traslación a babor y arriba, y cabeceo): chorros de proa y luces.
// Las teclas quedan apretadas hasta la captura (el teclado se lee en cada cuadro).
D.start({ at: 'umbral' });
const sim = D.sim;
if (sim.ship.docked) { D.panels.runAction('raddeploy'); sim.undock(); }
const c = sim.u.sys(sim.ship.systemId).stateOf('ceniza', sim.t);
sim.ship.r = { x: c.r.x + 9e6, y: c.r.y + 30e6, z: c.r.z + 4e6 }; sim.ship.v = { ...c.v };
const S = D.scene; S.external = true; S.extYaw = 0.75; S.extPitch = 0.3; S.extDist = 24;
D.frames(60, 50);
for (const code of ['KeyJ', 'KeyI', 'KeyS']) window.dispatchEvent(new KeyboardEvent('keydown', { code }));
D.frames(10, 33);

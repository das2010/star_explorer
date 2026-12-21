// Proa de la Hornero muy de cerca: las ventanas de la cubierta de vuelo con el interior (marcos grafito) a la vista
D.start({ at: 'selene', ship: 'hornero' });
const sim = D.sim, S = D.scene;
sim.ship.docked = null; sim.ship.radDeployed = true;
sim.ship.r = { x: sim.ship.r.x + 400, y: sim.ship.r.y - 250, z: sim.ship.r.z + 120 };
S.external = true; S.extYaw = globalThis.__yaw ?? 0.6; S.extPitch = globalThis.__pitch ?? 0.3; S.extDist = globalThis.__dist ?? 5;
S.extTarget.set(14.6, 0, 1.5);
D.frames(40, 50);

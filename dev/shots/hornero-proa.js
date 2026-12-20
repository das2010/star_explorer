// Proa de la Hornero de cerca, lejos de la estación: el morro, las ventanas de la cabina (con el interior a la vista)
// y las losetas térmicas de la panza
D.start({ at: 'selene', ship: 'hornero' });
const sim = D.sim, S = D.scene;
sim.ship.docked = null; sim.ship.radDeployed = true;
sim.ship.r = { x: sim.ship.r.x + 400, y: sim.ship.r.y - 250, z: sim.ship.r.z + 120 };
S.exteriors?.get?.('hornero')?.group?.userData?.settle?.(true);
S.external = true; S.extYaw = 0.55; S.extPitch = 0.22; S.extDist = 12; S.extTarget.set(14.2, 0, 1.0);
D.frames(20, 50);

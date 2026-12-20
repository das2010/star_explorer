// Hornero recién desacoplada de Selene, ya a 400 m de la estación: alas de radiadores desplegadas, motores a bajo
// empuje (plumas y gargantas encendidas); tres cuartos de proa desde arriba, el encuadre de la imagen de referencia
D.start({ at: 'selene', ship: 'hornero' });
const sim = D.sim, S = D.scene;
sim.ship.docked = null; sim.ship.radDeployed = true;
sim.ship.r = { x: sim.ship.r.x + 400, y: sim.ship.r.y - 250, z: sim.ship.r.z + 120 };
S.exteriors?.get?.('hornero')?.group?.userData?.settle?.(true, 0.7);
S.external = true; S.extYaw = 0.7; S.extPitch = 0.38; S.extDist = 40; S.extTarget.set(0.5, 0, 0);
D.frames(12, 50);
sim.pilot.throttle = 0.3;
S.exteriors?.get?.('hornero')?.group?.userData?.settle?.(true, 0.7);
D.frames(12, 50);

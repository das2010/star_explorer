// Albatros recién desacoplada del depósito Tierra–Luna L1: radiadores del primario desplegados (caños de calor rojo
// opaco a la sombra), reactores a bajo empuje (plumas y gargantas encendidas), cuarto trasero con el sol de costado
D.start({ at: 'dep-tierra', ship: 'albatros' });
const sim = D.sim, S = D.scene;
sim.ship.docked = null; sim.ship.radDeployed = true;
S.exteriors?.get?.('albatros')?.group?.userData?.settle?.(true, 0.7);
S.external = true; S.extYaw = 2.45; S.extPitch = 0.3; S.extDist = 95; S.extTarget.set(-8, 0, 0);
D.frames(30, 50);
sim.pilot.throttle = 0.25;
S.exteriors?.get?.('albatros')?.group?.userData?.settle?.(true, 0.7);
D.frames(30, 50);

// Hornero desde popa con el RCS encendido (traslación): para ver cómo se diluyen los chorros. ?giro / ?alto / ?dist
const q = new URLSearchParams(location.search);
D.start({ at: 'selene', ship: 'hornero' });
const sim = D.sim, S = D.scene;
sim.ship.docked = null; sim.ship.radDeployed = true;
sim.ship.r = { x: sim.ship.r.x + 400, y: sim.ship.r.y - 250, z: sim.ship.r.z + 120 };
S.exteriors?.get?.('hornero')?.group?.userData?.settle?.(true, 1);
S.external = true; S.extYaw = +(q.get('giro') ?? 3.05); S.extPitch = +(q.get('alto') ?? 0.12); S.extDist = +(q.get('dist') ?? 42); S.extTarget.set(-4, 0, 0);
D.frames(12, 50);
for (const code of ['KeyJ', 'KeyI']) window.dispatchEvent(new KeyboardEvent('keydown', { code }));
D.frames(12, 50);

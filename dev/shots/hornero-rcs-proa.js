// Morro de la Hornero de cerca con el RCS de proa encendido (cabeceo, guiñada y traslación vertical): las bocas en las
// losetas y los chorros que salen de ellas. ?giro / ?alto / ?dist / ?teclas=KeyS,KeyA,KeyI
const q = new URLSearchParams(location.search);
D.start({ at: 'selene', ship: 'hornero' });
const sim = D.sim, S = D.scene;
sim.ship.docked = null; sim.ship.radDeployed = true;
sim.ship.r = { x: sim.ship.r.x + 400, y: sim.ship.r.y - 250, z: sim.ship.r.z + 120 };
S.external = true; S.extYaw = +(q.get('giro') ?? 0.75); S.extPitch = +(q.get('alto') ?? 0.25); S.extDist = +(q.get('dist') ?? 9);
S.extTarget.set(14.2, 0, 0.6);
D.frames(20, 50);
for (const code of (q.get('teclas') ?? 'KeyS,KeyA,KeyI').split(',')) window.dispatchEvent(new KeyboardEvent('keydown', { code }));
D.frames(6, 50);

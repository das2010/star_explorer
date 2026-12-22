// El tránsito en el juego real, en una sola carga: hoja con fin de la formación, entrada (1,5 y 3 s), pleno tránsito
// desde la cabina y desde afuera, y la llegada (2 s). La simulación queda congelada; el pliegue se anima en tiempo real.
D.start({ at: 'umbral' });
const sim = D.sim, S = D.scene;
if (sim.ship.docked) { D.panels.runAction('raddeploy'); sim.undock(); }
const c = sim.u.sys(sim.ship.systemId).stateOf('ceniza', sim.t), home = sim.ship.systemId;
sim.ship.r = { x: c.r.x + 9e6, y: c.r.y + 30e6, z: c.r.z + 4e6 }; sim.ship.v = { ...c.v };
D.cockpit.view.recenter(); D.frames(10, 50); await wait(1000);
for (let i = 0; i < 600 && S.starsJob; i++) { D.frames(1, 16); await wait(100); }
sim.advance = () => {};
const plan = { destSystem: 'gj784', exit: { x: 0, y: 0, z: 0 }, vEffC: 400 };
sim.warp.plan = plan; sim.warp.phase = 'forming'; sim.warp.formEnergyPaid = 4e9;
const gl = document.getElementById('gl'), sheet = document.createElement('canvas'), W = innerWidth / 3 | 0, H = innerHeight / 2 | 0;
sheet.width = innerWidth; sheet.height = innerHeight; sheet.style.cssText = 'position:fixed;inset:0;z-index:99999';
const g = sheet.getContext('2d'); let n = 0;
const snap = () => { g.drawImage(gl, (n % 3) * W, (n / 3 | 0) * H, W - 2, H - 2); n++; };
const run = async (s) => { for (let i = 0; i < s / 0.1; i += 5) { D.frames(5, 100); await wait(10); } };
await run(1); for (let i = 0; i < 300 && !S.foldSky.ready; i++) { D.frames(1, 16); await wait(100); }
console.warn('lente lista: ' + S.foldSky.ready);
snap();
sim.warp.phase = 'transit'; sim.ship.systemId = 'transito';
await run(1.5); snap(); await run(1.5); snap(); await run(5); snap();
S.external = true; S.extDist = 70; await run(2.5); snap();
S.external = false; await run(0.5); sim.warp.phase = 'idle'; sim.ship.systemId = home; await run(2); snap();
document.body.append(sheet);

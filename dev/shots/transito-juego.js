// La transición al espacio plegado en el juego real, en una sola carga: hoja de nueve tomas con el antes, la formación
// (15 s), el paso al tránsito, el pleno tránsito y la llegada. ?ext=1: desde afuera. La simulación queda congelada: el
// avance de la formación lo fija el preset. Conviene --quality media (≈ 1 min).
D.start({ at: 'umbral' });
const sim = D.sim, S = D.scene, ext = new URLSearchParams(location.search).get('ext') === '1';
if (sim.ship.docked) { D.panels.runAction('raddeploy'); sim.undock(); }
const c = sim.u.sys(sim.ship.systemId).stateOf('ceniza', sim.t), home = sim.ship.systemId;
sim.ship.r = { x: c.r.x + 9e6, y: c.r.y + 30e6, z: c.r.z + 4e6 }; sim.ship.v = { ...c.v };
D.cockpit.view.recenter(); D.frames(10, 50); await wait(1000);
for (let i = 0; i < 600 && !(S.stars && !S.starsJob && S.sky.mesh.visible); i++) { D.frames(1, 16); await wait(100); }
sim.advance = () => {};
if (ext) { S.external = true; S.extDist = 70; D.frames(10, 50); }
const plan = { destSystem: 'gj784', exit: { x: 0, y: 0, z: 0 }, vEffC: 400 };
const gl = document.getElementById('gl'), sheet = document.createElement('canvas'), W = innerWidth / 3 | 0, H = innerHeight / 3 | 0;
sheet.width = innerWidth; sheet.height = innerHeight; sheet.style.cssText = 'position:fixed;inset:0;z-index:99999';
const g = sheet.getContext('2d'); g.font = '16px sans-serif'; g.fillStyle = '#fff'; let n = 0;
const snap = (s) => { const x = (n % 3) * W, y = (n / 3 | 0) * H; g.drawImage(gl, x, y, W - 2, H - 2); g.fillText(s, x + 8, y + 20); n++; };
let T = 0;
const to = async (t) => { while (T < t - 1e-6) { const h = Math.min(0.05, t - T); T += h; if (T >= 15 && sim.warp.phase === 'forming') { sim.warp.phase = 'transit'; sim.ship.systemId = 'transito'; } else if (T < 15) sim.warp.formEnergyPaid = 4e9 * T / 15; D.frames(1, h * 1000); } await wait(5); };
snap('antes');
sim.warp.plan = plan; sim.warp.phase = 'forming'; sim.warp.formEnergyPaid = 0;
for (let i = 0; i < 300 && !(S.foldSky.ready && i > 15); i++) { D.frames(1, 16); await wait(30); }
console.warn('lente lista: ' + S.foldSky.ready);
for (const t of [1.5, 5, 9, 14.9, 15.1, 20]) { await to(t); snap(t + ' s'); }
sim.warp.phase = 'idle'; sim.ship.systemId = home;
D.frames(50, 50); snap('llegada 2,5 s'); D.frames(90, 50); snap('llegada 7 s');
document.body.append(sheet);

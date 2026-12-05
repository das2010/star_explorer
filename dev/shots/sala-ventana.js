// Sala de mando de Umbral: diagnóstico de la ventana (qué hay afuera: el sol, el planeta) y vista asomada al vidrio.
const S = D.scene, T3 = D.THREE;
D.start({ at: 'umbral' });
D.frames(2, 50);
await S.loadRooms();
S.stationView = 'umbral';
D.frames(1, 50);
for (let i = 0; i < 40 && !S.currentRoom; i++) { D.frames(1, 50); await wait(100); }
D.frames(10, 50);
const sim = D.sim, st = D.STATIONS.umbral, pose = S.stationPose(sim, 'umbral');
const n = new T3.Vector3(Math.cos(0.31), Math.sin(0.31), 0).applyQuaternion(pose.q), ax = new T3.Vector3(0, 0, 1).applyQuaternion(pose.q);
const sys = sim.u.sys(sim.ship.systemId), f = v => v.toArray().map(x => x.toFixed(2)).join(',');
const p = sys.posOf(st.parent, sim.t), r = sim.ship.r, d = new T3.Vector3(p.x - r.x, p.y - r.y, p.z - r.z);
const dn = d.clone().normalize(), sun = S.sunWorld;
console.warn(`ventana n=${f(n)} eje=${f(ax)} sol=${sun ? f(sun) : '-'} ang(sol,n)=${sun ? (Math.acos(sun.dot(n)) * 57.3).toFixed(1) : '-'} planeta=${st.parent} ${(d.length() / 1e3).toFixed(0)} km ang(pl,n)=${(Math.acos(dn.dot(n)) * 57.3).toFixed(1)} ang(pl,eje)=${(Math.acos(dn.dot(ax)) * 57.3).toFixed(1)}`);
D.cockpit.view.leanBy(0.32); D.cockpit.view.look(0, -60);
D.frames(30, 50);

// Cabina de la Albatros: cabeza girada a la izquierda y abajo (consola lateral, bóveda, apoyabrazos y mando de empuje), en vuelo
// libre cerca de Ceniza con la estrella entrando por los vidrios
D.start({ at: 'umbral', ship: 'albatros' });
const sim = D.sim, T = D.THREE;
if (sim.ship.docked) { D.panels.runAction('raddeploy'); sim.undock(); }
const sys = sim.u.sys(sim.ship.systemId), c = sys.stateOf('ceniza', sim.t);
sim.ship.r = { x: c.r.x + 9e6, y: c.r.y + 30e6, z: c.r.z + 4e6 }; sim.ship.v = { ...c.v };
const sp = sys.posOf(sys.star.id, sim.t);
const f = new T.Vector3(sp.x - sim.ship.r.x, sp.y - sim.ship.r.y, sp.z - sim.ship.r.z).normalize();
const up0 = new T.Vector3(0, 0, 1), y0 = new T.Vector3().crossVectors(up0, f).normalize();
f.applyAxisAngle(new T.Vector3(0, 0, 1), 0.9).applyAxisAngle(y0, 0.5).normalize();
const yv = new T.Vector3().crossVectors(up0, f).normalize(), zv = new T.Vector3().crossVectors(f, yv);
const q = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(f, yv, zv));
sim.ship.q = { x: q.x, y: q.y, z: q.z, w: q.w }; sim.ship.w = { x: 0, y: 0, z: 0 }; sim.ap.point = 'hold'; sim.ap.holdQ = null;
D.cockpit.masterActive = false; D.cockpit.view.recenter();
D.cockpit.view.look(-260, 95);
D.frames(40, 50);

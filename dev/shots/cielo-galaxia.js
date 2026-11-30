// Cielo: cabina en vuelo libre cerca de Ceniza mirando al centro galáctico (Sagitario, l = 0°) con el plano horizontal
D.start({ at: 'umbral' });
const sim = D.sim, T = D.THREE;
if (sim.ship.docked) { D.panels.runAction('raddeploy'); sim.undock(); }
const c = sim.u.sys(sim.ship.systemId).stateOf('ceniza', sim.t);
sim.ship.r = { x: c.r.x + 40e6, y: c.r.y + 150e6, z: c.r.z + 20e6 }; sim.ship.v = { ...c.v };
const f = new T.Vector3(1, 0.05, 0.1).normalize(), up = new T.Vector3(0, 0, 1);
const yv = new T.Vector3().crossVectors(up, f).normalize(), zv = new T.Vector3().crossVectors(f, yv);
const q = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(f, yv, zv));
sim.ship.q = { x: q.x, y: q.y, z: q.z, w: q.w }; sim.ship.w = { x: 0, y: 0, z: 0 }; sim.ap.point = 'hold'; sim.ap.holdQ = null;
D.cockpit.masterActive = false; D.cockpit.view.recenter();
D.frames(40, 50);

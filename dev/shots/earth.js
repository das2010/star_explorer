// Cabina de la Golondrina en órbita de la Tierra, mirando al planeta (limbo en el parabrisas)
D.start({ body: 'sol-d' });
const sim = D.sim, T = D.THREE;
const st = sim.u.sys(sim.ship.systemId).stateOf('sol-d', sim.t);
const d = new T.Vector3(st.r.x - sim.ship.r.x, st.r.y - sim.ship.r.y, st.r.z - sim.ship.r.z);
const f = d.clone().normalize();
const up0 = new T.Vector3(0, 0, 1), side = new T.Vector3().crossVectors(up0, f).normalize();
f.applyAxisAngle(side, -0.42);   // apuntar por encima del centro: se ve el limbo y el espacio
const yv = new T.Vector3().crossVectors(up0, f).normalize(), zv = new T.Vector3().crossVectors(f, yv);
const q = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(f, yv, zv));
sim.ship.q = { x: q.x, y: q.y, z: q.z, w: q.w }; sim.ship.w = { x: 0, y: 0, z: 0 }; sim.ap.point = 'hold'; sim.ap.holdQ = null;
D.cockpit.masterActive = false; D.cockpit.view.recenter();
D.frames(40, 50);

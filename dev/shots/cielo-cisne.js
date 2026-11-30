// Cielo: vista exterior de la Golondrina con el Cisne y la Gran Grieta detrás (l ≈ 60°…90°), lejos del sol
D.start({ at: 'umbral' });
const sim = D.sim, T = D.THREE;
if (sim.ship.docked) { D.panels.runAction('raddeploy'); sim.undock(); }
const c = sim.u.sys(sim.ship.systemId).stateOf('ceniza', sim.t);
sim.ship.r = { x: c.r.x + 40e6, y: c.r.y + 150e6, z: c.r.z + 20e6 }; sim.ship.v = { ...c.v };
// la cámara exterior mira la nave desde atrás de su proa: la proa apunta lejos de l = 70°
const f = new T.Vector3(-Math.cos(1.2), -Math.sin(1.2), -0.1).normalize(), up = new T.Vector3(0, 0, 1);
const yv = new T.Vector3().crossVectors(up, f).normalize(), zv = new T.Vector3().crossVectors(f, yv);
const q = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(f, yv, zv));
sim.ship.q = { x: q.x, y: q.y, z: q.z, w: q.w }; sim.ship.w = { x: 0, y: 0, z: 0 }; sim.ap.point = 'hold'; sim.ap.holdQ = null;
const S = D.scene; S.external = true; S.extYaw = 0.0; S.extPitch = 0.12; S.extDist = S.extDist * 1.6;
D.frames(60, 50);

// Posproceso: vista exterior de la Golondrina a contraluz, con el sol (HR 7703) asomando junto al casco
D.start({ at: 'umbral' });
const sim = D.sim, T = D.THREE, S = D.scene;
if (sim.ship.docked) { D.panels.runAction('raddeploy'); sim.undock(); }
const sys = sim.u.sys(sim.ship.systemId), c = sys.stateOf('ceniza', sim.t);
sim.ship.r = { x: c.r.x + 9e6, y: c.r.y + 30e6, z: c.r.z + 4e6 }; sim.ship.v = { ...c.v };
const sp = sys.posOf(sys.star.id, sim.t);
const sd = new T.Vector3(sp.x - sim.ship.r.x, sp.y - sim.ship.r.y, sp.z - sim.ship.r.z).normalize();
const q = new T.Quaternion(sim.ship.q.x, sim.ship.q.y, sim.ship.q.z, sim.ship.q.w);
const sl = sd.clone().applyQuaternion(q.clone().invert()).negate();
S.external = true; S.extYaw = Math.atan2(sl.y, sl.x) + 0.2; S.extPitch = Math.asin(sl.z) - 0.08;
D.frames(60, 50);

// Planetas: cabina en vuelo libre a 4200 km de Ceniza (HR 7703), con el sol de costado: el disco a medio iluminar llena
// el parabrisas y el terminador muestra el relieve (cráteres a varias escalas, casquete de CO₂ y la bruma del limbo).
D.start({ at: 'umbral' });
const sim = D.sim, T = D.THREE;
if (sim.ship.docked) { D.panels.runAction('raddeploy'); sim.undock(); }
const sys = sim.u.sys(sim.ship.systemId), c = sys.stateOf('ceniza', sim.t), Su = sys.stateOf(sys.star.id, sim.t), R = sys.byId.get('ceniza').radius;
const s = new T.Vector3(Su.r.x - c.r.x, Su.r.y - c.r.y, Su.r.z - c.r.z).normalize();
const t = new T.Vector3().crossVectors(s, new T.Vector3(0, 0, 1)).normalize();
const PH = 1.62, DIST = R + 4200e3;   // ángulo de fase (desde el sol) y distancia al centro
const u = s.clone().multiplyScalar(Math.cos(PH)).addScaledVector(t, Math.sin(PH)).addScaledVector(new T.Vector3(0, 0, 1), 0.25).normalize();
sim.ship.r = { x: c.r.x + u.x * DIST, y: c.r.y + u.y * DIST, z: c.r.z + u.z * DIST }; sim.ship.v = { ...c.v };
const up = new T.Vector3(0, 0, 1);
const f = u.clone().negate().applyAxisAngle(new T.Vector3().crossVectors(up, u).normalize(), 0.1).normalize();
const yv = new T.Vector3().crossVectors(up, f).normalize(), zv = new T.Vector3().crossVectors(f, yv);
const q = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(f, yv, zv));
sim.ship.q = { x: q.x, y: q.y, z: q.z, w: q.w }; sim.ship.w = { x: 0, y: 0, z: 0 }; sim.ap.point = 'hold'; sim.ap.holdQ = null;
D.cockpit.masterActive = false; D.cockpit.view.recenter();
D.frames(40, 50);

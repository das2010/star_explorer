// Planetas: la Tierra de día desde 1500 km, con el reflejo del sol en el mar y el limbo azul; vista exterior.
D.start({ body: 'sol-d' });
const sim = D.sim, T = D.THREE, S = D.scene;
const sys = sim.u.sys(sim.ship.systemId);
const E = sys.stateOf('sol-d', sim.t), Su = sys.stateOf(sys.star.id, sim.t), R = sys.byId.get('sol-d').radius;
const s = new T.Vector3(Su.r.x - E.r.x, Su.r.y - E.r.y, Su.r.z - E.r.z).normalize();
const t = new T.Vector3().crossVectors(s, new T.Vector3(0, 0, 1)).normalize();
const PH = 0.55, ALT = 1500e3, TILT = 0.62;
const u = s.clone().multiplyScalar(Math.cos(PH)).addScaledVector(t, Math.sin(PH));
// mirando hacia el lado opuesto al sol (el reflejo queda entre la nave y el punto subsolar, abajo en el cuadro)
const away = t.clone().addScaledVector(u, -t.dot(u)).normalize();
sim.ship.r = { x: E.r.x + u.x * (R + ALT), y: E.r.y + u.y * (R + ALT), z: E.r.z + u.z * (R + ALT) }; sim.ship.v = { ...E.v };
const f = u.clone().negate().multiplyScalar(Math.cos(TILT)).addScaledVector(away, -Math.sin(TILT)).normalize();
const yv = new T.Vector3().crossVectors(u, f).normalize(), zv = new T.Vector3().crossVectors(f, yv);
const q = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(f, yv, zv));
sim.ship.q = { x: q.x, y: q.y, z: q.z, w: q.w }; sim.ship.w = { x: 0, y: 0, z: 0 }; sim.ap.point = 'hold'; sim.ap.holdQ = null;
S.external = true; S.extYaw = Math.PI - 0.2; S.extPitch = 0.1; S.extDist = 260;
D.frames(60, 50);

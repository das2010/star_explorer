// Planetas: la Tierra desde 900 km sobre el terminador, mirando a lo largo de él (día a un lado, noche con luces al
// otro, la franja rojiza del crepúsculo y el limbo azul). Vista exterior con la nave chica.
D.start({ body: 'sol-d' });
const sim = D.sim, T = D.THREE, S = D.scene;
const sys = sim.u.sys(sim.ship.systemId);
const E = sys.stateOf('sol-d', sim.t), Su = sys.stateOf(sys.star.id, sim.t), R = sys.byId.get('sol-d').radius;
const s = new T.Vector3(Su.r.x - E.r.x, Su.r.y - E.r.y, Su.r.z - E.r.z).normalize();
const t = new T.Vector3().crossVectors(s, new T.Vector3(0, 0, 1)).normalize();
const PH = 1.62, ALT = 900e3, TILT = 0.95;   // ángulo desde el punto subsolar, altitud, inclinación hacia el horizonte
const u = s.clone().multiplyScalar(Math.cos(PH)).addScaledVector(t, Math.sin(PH));
const side = new T.Vector3().crossVectors(u, s).normalize();   // a lo largo del terminador
sim.ship.r = { x: E.r.x + u.x * (R + ALT), y: E.r.y + u.y * (R + ALT), z: E.r.z + u.z * (R + ALT) }; sim.ship.v = { ...E.v };
const f = u.clone().negate().multiplyScalar(Math.cos(TILT)).addScaledVector(side, Math.sin(TILT)).normalize();
const yv = new T.Vector3().crossVectors(u, f).normalize(), zv = new T.Vector3().crossVectors(f, yv);
const q = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(f, yv, zv));
sim.ship.q = { x: q.x, y: q.y, z: q.z, w: q.w }; sim.ship.w = { x: 0, y: 0, z: 0 }; sim.ap.point = 'hold'; sim.ap.holdQ = null;
S.external = true; S.extYaw = Math.PI + 0.25; S.extPitch = 0.12; S.extDist = 260;
D.frames(60, 50);

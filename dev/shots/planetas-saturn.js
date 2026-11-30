// Planetas: Saturno entero con sus anillos, desde 6 radios, del lado iluminado de los anillos, el sol de costado
// (sombra del planeta sobre los anillos y de los anillos sobre el planeta).
D.start({ body: 'sol-g' });
const sim = D.sim, T = D.THREE, S = D.scene;
D.frames(2, 50);
const sys = sim.u.sys(sim.ship.systemId);
const P = sys.stateOf('sol-g', sim.t), Su = sys.stateOf(sys.star.id, sim.t), R = sys.byId.get('sol-g').radius;
const s = new T.Vector3(Su.r.x - P.r.x, Su.r.y - P.r.y, Su.r.z - P.r.z).normalize();
const pole = new T.Vector3(0, 1, 0).applyQuaternion(S.planetVis.get('sol-g').mesh.quaternion).normalize();
const sp = s.clone().addScaledVector(pole, -s.dot(pole)).normalize(), w = new T.Vector3().crossVectors(pole, sp);
const AZ = 1.15, EL = 0.36 * Math.sign(s.dot(pole) || 1), DIST = 6.2;   // azimut desde el sol, elevación sobre el plano de los anillos, distancia (radios)
const u = sp.clone().multiplyScalar(Math.cos(AZ) * Math.cos(EL)).addScaledVector(w, Math.sin(AZ) * Math.cos(EL)).addScaledVector(pole, Math.sin(EL)).normalize();
sim.ship.r = { x: P.r.x + u.x * R * DIST, y: P.r.y + u.y * R * DIST, z: P.r.z + u.z * R * DIST }; sim.ship.v = { ...P.v };
const f = u.clone().negate();
const yv = new T.Vector3().crossVectors(pole, f).normalize(), zv = new T.Vector3().crossVectors(f, yv);
const q = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(f, yv, zv));
sim.ship.q = { x: q.x, y: q.y, z: q.z, w: q.w }; sim.ship.w = { x: 0, y: 0, z: 0 }; sim.ap.point = 'hold'; sim.ap.holdQ = null;
S.external = true; S.extYaw = Math.PI + 0.12; S.extPitch = 0.08; S.extDist = 300;
D.frames(60, 50);

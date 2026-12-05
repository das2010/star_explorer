// Planetas: la Golondrina del lado NOCTURNO de los anillos de Saturno (el sol del otro lado del plano): la sombra de los
// anillos cruza el globo, el anillo B, opaco, se ve oscuro y el C y la división de Cassini brillan por la luz que los
// atraviesa (dispersión hacia adelante del polvo), como en las fotos de Cassini.
D.start({ body: 'sol-g' });
const sim = D.sim, T = D.THREE, S = D.scene;
D.frames(2, 50);
const sys = sim.u.sys(sim.ship.systemId);
const P = sys.stateOf('sol-g', sim.t), Su = sys.stateOf(sys.star.id, sim.t), R = sys.byId.get('sol-g').radius;
const s = new T.Vector3(Su.r.x - P.r.x, Su.r.y - P.r.y, Su.r.z - P.r.z).normalize();
const pole = new T.Vector3(0, 1, 0).applyQuaternion(S.planetVis.get('sol-g').mesh.quaternion).normalize();
const sp = s.clone().addScaledVector(pole, -s.dot(pole)).normalize(), w = new T.Vector3().crossVectors(pole, sp);
const sg = Math.sign(s.dot(pole) || 1);
console.warn(`elevación del sol sobre los anillos ${(Math.asin(s.dot(pole)) * 180 / Math.PI).toFixed(1)}°`);
const AZ = 1.2, EL = -0.32 * sg, DIST = 4.4, TURN = -0.45;   // azimut desde el sol, elevación sobre los anillos, distancia (radios), giro de la proa
const u = sp.clone().multiplyScalar(Math.cos(AZ) * Math.cos(EL)).addScaledVector(w, Math.sin(AZ) * Math.cos(EL)).addScaledVector(pole, Math.sin(EL)).normalize();
sim.ship.r = { x: P.r.x + u.x * R * DIST, y: P.r.y + u.y * R * DIST, z: P.r.z + u.z * R * DIST }; sim.ship.v = { ...P.v };
const f = u.clone().negate().applyAxisAngle(pole, TURN).normalize();
const yv = new T.Vector3().crossVectors(pole, f).normalize().multiplyScalar(sg), zv = new T.Vector3().crossVectors(f, yv);
const q = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(f, yv, zv));
sim.ship.q = { x: q.x, y: q.y, z: q.z, w: q.w }; sim.ship.w = { x: 0, y: 0, z: 0 }; sim.ap.point = 'hold'; sim.ap.holdQ = null;
S.external = true; S.extYaw = Math.PI - 0.38; S.extPitch = -0.28; S.extDist = 50;   // la cámara del lado del sol respecto de la nave: se ve su cara iluminada
D.frames(12, 50);

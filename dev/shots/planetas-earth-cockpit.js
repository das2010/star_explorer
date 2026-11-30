// Planetas: cabina de la Golondrina a 1100 km sobre el norte de África al atardecer, mirando al norte a lo largo del
// terminador: el Mediterráneo y Europa con el día a la izquierda (sol a ≈ 90° de la visual), la noche con las luces de
// las ciudades a la derecha, la franja del crepúsculo y el limbo azul arriba.
D.start({ body: 'sol-d' });
const sim = D.sim, T = D.THREE, S = D.scene;
const sys = sim.u.sys(sim.ship.systemId), R = sys.byId.get('sol-d').radius, rp = sys.byId.get('sol-d').surface.rotationPeriod;
const LAT = 31 * Math.PI / 180, LON = 13 * Math.PI / 180, SUN_EL = 12 * Math.PI / 180, ALT = 1100e3, TILT = 0.9, AZ = -0.12;
const geo = (la, lo) => new T.Vector3(Math.cos(la) * Math.cos(lo), Math.sin(la), -Math.cos(la) * Math.sin(lo));
// la hora: se corre el reloj hasta que el sol quede a SUN_EL sobre el horizonte del punto, por la tarde
for (let it = 0; it < 4; it++) {
  D.frames(2, 16);
  const E = sys.stateOf('sol-d', sim.t), Su = sys.stateOf(sys.star.id, sim.t);
  const q = S.planetVis.get('sol-d').mesh.quaternion.clone().invert();
  const s = new T.Vector3(Su.r.x - E.r.x, Su.r.y - E.r.y, Su.r.z - E.r.z).normalize().applyQuaternion(q);
  const dec = Math.asin(s.y), lsub = Math.atan2(-s.z, s.x);
  const cH = (Math.sin(SUN_EL) - Math.sin(LAT) * Math.sin(dec)) / (Math.cos(LAT) * Math.cos(dec));
  const H = Math.acos(Math.max(-1, Math.min(1, cH)));
  let dl = (LON - H) - lsub; dl = Math.atan2(Math.sin(dl), Math.cos(dl));
  if (Math.abs(dl) < 1e-4) break;
  sim.t += -dl / (2 * Math.PI) * rp;
}
D.frames(2, 16);
const E = sys.stateOf('sol-d', sim.t), mq = S.planetVis.get('sol-d').mesh.quaternion;
const u = geo(LAT, LON).applyQuaternion(mq).normalize();
const north = new T.Vector3(0, 1, 0).applyQuaternion(mq); north.addScaledVector(u, -north.dot(u)).normalize();
const east = new T.Vector3().crossVectors(north, u).normalize();
const hz = north.clone().multiplyScalar(Math.cos(AZ)).addScaledVector(east, Math.sin(AZ));
sim.ship.r = { x: E.r.x + u.x * (R + ALT), y: E.r.y + u.y * (R + ALT), z: E.r.z + u.z * (R + ALT) }; sim.ship.v = { ...E.v };
const f = u.clone().negate().multiplyScalar(Math.cos(TILT)).addScaledVector(hz, Math.sin(TILT)).normalize();
const yv = new T.Vector3().crossVectors(u, f).normalize(), zv = new T.Vector3().crossVectors(f, yv);
const qq = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(f, yv, zv));
sim.ship.q = { x: qq.x, y: qq.y, z: qq.z, w: qq.w }; sim.ship.w = { x: 0, y: 0, z: 0 }; sim.ap.point = 'hold'; sim.ap.holdQ = null;
D.cockpit.masterActive = false; D.cockpit.view.recenter();
sim.flags.inTidal = true;   // ya adentro de la zona de marea: sin la alarma de entrada en el cuadro
D.frames(40, 50);

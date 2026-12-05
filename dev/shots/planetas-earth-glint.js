// Planetas: cabina de la Golondrina a ≈ 420 km sobre el Atlántico, al este de las Antillas, por la tarde, mirando hacia el sol (que queda arriba,
// fuera del parabrisas): el reflejo del sol en el mar (sunglint) entre las nubes, la bruma azul hacia el horizonte y la
// banda ancha del limbo diurno. Parámetros opcionales en globalThis.__planetasGlint (lat, lon, sunEl, alt, tilt, az).
D.start({ body: 'sol-d' });
const sim = D.sim, T = D.THREE, S = D.scene;
const sys = sim.u.sys(sim.ship.systemId), R = sys.byId.get('sol-d').radius, rp = sys.byId.get('sol-d').surface.rotationPeriod;
const rad = Math.PI / 180, P = globalThis.__planetasGlint ?? {};
const LAT = (P.lat ?? 13) * rad, LON = (P.lon ?? -57) * rad, SUN_EL = (P.sunEl ?? 24) * rad, ALT = (P.alt ?? 420) * 1e3;
const DOWN = (P.down ?? 30) * rad, AZ = (P.az ?? 0) * rad;   // la visual: grados por debajo de la horizontal; azimut desde el sol
const geo = (la, lo) => new T.Vector3(Math.cos(la) * Math.cos(lo), Math.sin(la), -Math.cos(la) * Math.sin(lo));
// la hora: el sol a SUN_EL sobre el horizonte del punto, por la tarde (subsolar al oeste)
for (let it = 0; it < 5; it++) {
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
const E = sys.stateOf('sol-d', sim.t), Su = sys.stateOf(sys.star.id, sim.t), mq = S.planetVis.get('sol-d').mesh.quaternion;
const u = geo(LAT, LON).applyQuaternion(mq).normalize();
const sw = new T.Vector3(Su.r.x - E.r.x, Su.r.y - E.r.y, Su.r.z - E.r.z).normalize();
const hs = sw.clone().addScaledVector(u, -sw.dot(u)).normalize();   // el sol, proyectado en el horizonte local
const hz = hs.clone().applyAxisAngle(u, AZ);
sim.ship.r = { x: E.r.x + u.x * (R + ALT), y: E.r.y + u.y * (R + ALT), z: E.r.z + u.z * (R + ALT) }; sim.ship.v = { ...E.v };
const f = hz.clone().multiplyScalar(Math.cos(DOWN)).addScaledVector(u, -Math.sin(DOWN)).normalize();
const yv = new T.Vector3().crossVectors(u, f).normalize(), zv = new T.Vector3().crossVectors(f, yv);
const qq = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(f, yv, zv));
sim.ship.q = { x: qq.x, y: qq.y, z: qq.z, w: qq.w }; sim.ship.w = { x: 0, y: 0, z: 0 }; sim.ap.point = 'hold'; sim.ap.holdQ = null;
D.cockpit.masterActive = false; D.cockpit.view.recenter();
sim.flags.inTidal = true;   // ya adentro de la zona de marea: sin la alarma de entrada en el cuadro
D.frames(30, 50);
for (let i = 0; i < 80 && (globalThis.__ultraPending?.() ?? 0) > 0; i++) { await wait(250); D.frames(1, 16); }
D.frames(20, 50);

// Golondrina: plano de exhibición en órbita baja de la Tierra. La nave en diagonal sobre el tercio superior, la Tierra
// de día con su limbo ocupando el tercio inferior (luz de rebote azulada desde abajo), el sol de costado y algo por
// detrás (sombras propias del anillo y los puntales sobre el tanque, contraluz en la silueta) y el motor a bajo empuje
// con el RCS de traslación pulsando. Se puede usar solo o como --eval de earth-exterior (parámetros en window.__hero).
{
  const P = Object.assign({ alt: 520e3, sunEl: 34, az: 150, yaw: 2.32, pitch: 0.33, dist: 46, roll: -0.2, thr: 0.3, tx: -6, ty: 0, tz: -2.5, rcs: true }, window.__hero || {});
  if (!window.__heroNoStart) D.start({ body: 'sol-d' });
  const sim = D.sim, T = D.THREE, S = D.scene, sys = sim.u.sys(sim.ship.systemId);
  const E = sys.stateOf('sol-d', sim.t), Su = sys.stateOf(sys.star.id, sim.t), R = sys.byId.get('sol-d').radius;
  const sun = new T.Vector3(Su.r.x - E.r.x, Su.r.y - E.r.y, Su.r.z - E.r.z).normalize();
  // vertical del lugar: el sol a sunEl grados sobre el horizonte
  const ax0 = new T.Vector3().crossVectors(sun, new T.Vector3(0, 0, 1)).normalize();
  const u = sun.clone().applyAxisAngle(ax0, (90 - P.sunEl) * Math.PI / 180).normalize();
  sim.ship.r = { x: E.r.x + u.x * (R + P.alt), y: E.r.y + u.y * (R + P.alt), z: E.r.z + u.z * (R + P.alt) };
  // velocidad orbital circular (la nave sigue en órbita durante la captura)
  const vdir = new T.Vector3().crossVectors(new T.Vector3(0, 0, 1), u).normalize(), vc = Math.sqrt(3.986e14 / (R + P.alt));
  sim.ship.v = { x: E.v.x + vdir.x * vc, y: E.v.y + vdir.y * vc, z: E.v.z + vdir.z * vc };
  // proa en el horizonte, az grados a partir de la dirección horizontal del sol; rolido para la diagonal
  const sh = sun.clone().addScaledVector(u, -sun.dot(u)).normalize();
  const f = sh.clone().applyAxisAngle(u, P.az * Math.PI / 180).normalize();
  let yv = new T.Vector3().crossVectors(u, f).normalize(), zv = u.clone();
  yv.applyAxisAngle(f, P.roll); zv.applyAxisAngle(f, P.roll);
  const q = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(f, yv, zv));
  sim.ship.q = { x: q.x, y: q.y, z: q.z, w: q.w }; sim.ship.w = { x: 0, y: 0, z: 0 }; sim.ap.point = 'hold'; sim.ap.holdQ = null;
  if (sim.flags) sim.flags.inTidal = true;
  S.external = true; S.extYaw = P.yaw; S.extPitch = P.pitch; S.extDist = P.dist; S.extTarget.set(P.tx, P.ty, P.tz);
  D.frames(10, 50);
  sim.pilot.throttle = P.thr;
  if (P.rcs) for (const code of ['KeyJ', 'KeyI']) window.dispatchEvent(new KeyboardEvent('keydown', { code }));
  D.frames(10, 50);
}

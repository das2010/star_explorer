// Golondrina: plano de exhibición en vuelo libre sobre Ceniza (HR 7703). La nave en diagonal, el planeta de día con
// su limbo abajo, el sol de costado y algo por detrás (sombras propias y contraluz), el motor a bajo empuje y el RCS
// pulsando. Se puede usar solo o como --eval de exterior-golondrina (parámetros en window.__hero).
{
  const P = Object.assign({ alt: 320e3, sunEl: 30, az: 150, yaw: 2.32, pitch: 0.34, dist: 36, roll: -0.2, thr: 0.3, tx: -6, ty: 0, tz: -2.6, rcs: true }, window.__hero || {});
  if (!window.__heroNoStart) D.start({ at: 'umbral' });
  const sim = D.sim, T = D.THREE, S = D.scene;
  if (sim.ship.docked) { D.panels.runAction('raddeploy'); sim.undock(); }
  const sys = sim.u.sys(sim.ship.systemId);
  const B = sys.stateOf('ceniza', sim.t), Su = sys.stateOf(sys.star.id, sim.t), R = sys.byId.get('ceniza').radius;
  const sun = new T.Vector3(Su.r.x - B.r.x, Su.r.y - B.r.y, Su.r.z - B.r.z).normalize();
  const ax0 = new T.Vector3().crossVectors(sun, new T.Vector3(0, 0, 1)).normalize();
  const u = sun.clone().applyAxisAngle(ax0, (90 - P.sunEl) * Math.PI / 180).normalize();
  sim.ship.r = { x: B.r.x + u.x * (R + P.alt), y: B.r.y + u.y * (R + P.alt), z: B.r.z + u.z * (R + P.alt) }; sim.ship.v = { ...B.v };
  const sh = sun.clone().addScaledVector(u, -sun.dot(u)).normalize();
  const f = sh.clone().applyAxisAngle(u, P.az * Math.PI / 180).normalize();
  const yv = new T.Vector3().crossVectors(u, f).normalize(), zv = u.clone();
  yv.applyAxisAngle(f, P.roll); zv.applyAxisAngle(f, P.roll);
  const q = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(f, yv, zv));
  sim.ship.q = { x: q.x, y: q.y, z: q.z, w: q.w }; sim.ship.w = { x: 0, y: 0, z: 0 }; sim.ap.point = 'hold'; sim.ap.holdQ = null;
  S.external = true; S.extYaw = P.yaw; S.extPitch = P.pitch; S.extDist = P.dist; S.extTarget.set(P.tx, P.ty, P.tz);
  D.frames(10, 50);
  sim.pilot.throttle = P.thr;
  if (P.rcs) for (const code of ['KeyJ', 'KeyI']) window.dispatchEvent(new KeyboardEvent('keydown', { code }));
  D.frames(10, 50);
}

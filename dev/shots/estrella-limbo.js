// Estrella muy de cerca: la nave en primer plano y el limbo de la estrella al costado, para ver la fotosfera resuelta,
// la cromosfera, las espículas y los bucles y prominencias que sobresalen del borde.
// Para otra toma, con --eval: await window.__limbo({ R: radios, yaw, pitch, dt: segundos a adelantar, dir: [x,y,z] })
D.start({ at: 'umbral' });
const sim = D.sim, T = D.THREE;
if (sim.ship.docked) { D.panels.runAction('raddeploy'); sim.undock(); }
window.__limbo = async (o = {}) => {
  if (o.dt) sim.t += o.dt;
  const sys = sim.u.sys(sim.ship.systemId), st = sys.star, sp = sys.posOf(st.id, sim.t);
  const k = (o.R ?? 1.6) * st.radius;
  const off = new T.Vector3(...(o.dir ?? [0.35, -1, 0.25])).normalize();
  sim.ship.r = { x: sp.x + off.x * k, y: sp.y + off.y * k, z: sp.z + off.z * k }; sim.ship.v = { x: 0, y: 0, z: 0 };
  // la proa mira al centro de la estrella; la cámara exterior, detrás de la nave y girada para poner el limbo en cuadro
  const f = off.clone().negate(), up = new T.Vector3(0, 0, 1);
  const yv = new T.Vector3().crossVectors(up, f).normalize(), zv = new T.Vector3().crossVectors(f, yv);
  const q = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(f, yv, zv));
  sim.ship.q = { x: q.x, y: q.y, z: q.z, w: q.w }; sim.ship.w = { x: 0, y: 0, z: 0 }; sim.ap.point = 'hold'; sim.ap.holdQ = null;
  const S = D.scene; S.external = true; S.extYaw = Math.PI + (o.yaw ?? 0.62); S.extPitch = o.pitch ?? 0.05;
  if (!window.__limboDist0) window.__limboDist0 = S.extDist;
  S.extDist = window.__limboDist0 * (o.dist ?? 1.3);
  return D.frames(50, 50);
};
await window.__limbo();

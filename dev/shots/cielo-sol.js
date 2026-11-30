// Cielo: la estrella HR 7703 de cerca (≈ 25 radios), vista exterior de la Golondrina con la estrella detrás y a un
// costado: disco con oscurecimiento del limbo y granulación, corona con serpentinas y destello; la nave en contraluz.
D.start({ at: 'umbral' });
const sim = D.sim, T = D.THREE;
if (sim.ship.docked) { D.panels.runAction('raddeploy'); sim.undock(); }
const sys = sim.u.sys(sim.ship.systemId), st = sys.star, sp = sys.posOf(st.id, sim.t);
const k = 25 * st.radius;
const off = new T.Vector3(0.35, -1, 0.25).normalize();
sim.ship.r = { x: sp.x + off.x * k, y: sp.y + off.y * k, z: sp.z + off.z * k }; sim.ship.v = { x: 0, y: 0, z: 0 };
// la proa mira a la estrella; la cámara exterior queda detrás de la nave (la estrella al fondo, corrida a un lado)
const f = off.clone().negate(), up = new T.Vector3(0, 0, 1);
const yv = new T.Vector3().crossVectors(up, f).normalize(), zv = new T.Vector3().crossVectors(f, yv);
const q = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(f, yv, zv));
sim.ship.q = { x: q.x, y: q.y, z: q.z, w: q.w }; sim.ship.w = { x: 0, y: 0, z: 0 }; sim.ap.point = 'hold'; sim.ap.holdQ = null;
const S = D.scene; S.external = true; S.extYaw = Math.PI + 0.32; S.extPitch = 0.1; S.extDist = S.extDist * 1.5;
D.frames(50, 50);

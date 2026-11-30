// Estaciones: Selene en toma de presentación. La cámara se ubica a 'dist' del centro de la estación y busca (en una
// grilla de direcciones alrededor de la del planeta) el encuadre que deja la estación en C y el planeta en P (NDC),
// con el sol de costado (luz rasante y terminador). window.__hero(o) se puede volver a llamar desde --eval.
D.start({ at: 'selene' });
D.frames(4, 50);
window.__hero = (o) => {
  const S = D.scene, T = D.THREE;
  const st = S.stations.get(o.id).group; st.updateMatrixWorld(true);
  const c = new T.Vector3(...o.center).applyMatrix4(st.matrixWorld);
  const P = S.bodies.get(o.planet).position.clone(), toP = P.clone().sub(c).normalize();
  const sun = S.sunWorld ? S.sunWorld.clone() : new T.Vector3(1, 0, 0);
  const cam = S.camera.clone(); cam.fov = 42; cam.aspect = innerWidth / innerHeight; cam.updateProjectionMatrix();
  const up = S.camera.up.clone(), tanV = Math.tan(21 * Math.PI / 180), tanH = tanV * cam.aspect;
  const e1 = new T.Vector3().crossVectors(toP, sun).normalize(), e2 = new T.Vector3().crossVectors(e1, toP).normalize();
  let best = null;
  for (let ir = 0; ir < 72; ir++) for (let io = 0; io <= 24; io++) {
    const roll = (ir / 72) * Math.PI * 2, off = o.offMin + ((o.offMax - o.offMin) * io) / 24;
    const ax = e1.clone().multiplyScalar(Math.cos(roll)).addScaledVector(e2, Math.sin(roll));
    const d = toP.clone().applyAxisAngle(ax, off), pos = c.clone().addScaledVector(d, -o.dist);
    cam.position.copy(pos); cam.up.copy(up); cam.lookAt(c); cam.updateMatrixWorld();
    const right = new T.Vector3().setFromMatrixColumn(cam.matrixWorld, 0), upv = new T.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
    const tgt = c.clone().addScaledVector(right, -o.C[0] * tanH * o.dist).addScaledVector(upv, -o.C[1] * tanV * o.dist);
    cam.lookAt(tgt); cam.updateMatrixWorld();
    // (direcciones: delante de la cámara si su z en el marco de la cámara es negativa; la profundidad NDC de un punto
    // lejano queda pegada a 1 y no sirve para eso)
    const front = (dir) => dir.clone().transformDirection(cam.matrixWorldInverse).z < 0;
    const toPc = P.clone().sub(pos).normalize();
    if (!front(toPc)) continue;
    const pn = pos.clone().add(toPc.clone().multiplyScalar(1000)).project(cam), sn = pos.clone().add(sun.clone().multiplyScalar(1000)).project(cam);
    const sunIn = front(sun) && Math.abs(sn.x) < 1.1 && Math.abs(sn.y) < 1.1;
    const sv = sun.angleTo(d);
    const px = o.mirror ? Math.sign(pn.x || 1) * Math.abs(o.P[0]) : o.P[0], py = o.mirror ? Math.sign(pn.y || 1) * Math.abs(o.P[1]) : o.P[1];
    const score = (pn.x - px) ** 2 + (pn.y - py) ** 2 + o.wSun * (sv - o.sunV) ** 2 + (sunIn && !o.sunOk ? 10 : 0);
    if (!best || score < best.score) best = { score, pos, tgt, pn: [+pn.x.toFixed(2), +pn.y.toFixed(2)], sv: +sv.toFixed(2), roll: +roll.toFixed(2), off: +off.toFixed(2), sunIn };
  }
  const q = S.shipMesh.quaternion.clone().invert(), sp = S.shipMesh.position;
  const tl = best.tgt.clone().sub(sp).applyQuaternion(q), ol = best.pos.clone().sub(best.tgt).applyQuaternion(q);
  S.external = true; S.extTarget.copy(tl);
  S.extYaw = Math.atan2(ol.y, ol.x); S.extPitch = Math.asin(ol.z / ol.length()); S.extDist = ol.length();
  Object.assign(S.extS, { yaw: S.extYaw, pitch: S.extPitch, dist: S.extDist }); S.extS.target.copy(tl);
  return { dt: window.__heroDt, score: +best.score.toFixed(3), pn: best.pn, sv: best.sv, roll: best.roll, off: best.off, sunIn: best.sunIn, sunP: +sun.angleTo(toP).toFixed(2) };
};
window.__heroOpts = { id: 'selene', planet: 'luna', center: [0, 0, -14], dist: 150, C: [-0.08, -0.18], P: [0.74, 0.66], mirror: true, offMin: 0.3, offMax: 1.1, sunV: 1.75, wSun: 0.5, sunOk: false, sunP: 2.25, dtStep: 90, nSteps: 420 };
// la hora de la toma: el reloj se corre (a lo sumo una órbita) hasta que, visto desde la estación, el sol y el planeta
// queden a sunP: con el sol de costado y algo detrás de la cámara, el planeta del fondo se ve en fase gibosa
window.__heroTime = (o) => {
  const sim = D.sim, sys = sim.u.sys(sim.ship.systemId), T = D.THREE, v = (r) => new T.Vector3(r.x, r.y, r.z), t0 = sim.t;
  const cand = [];
  for (let k = -o.nSteps; k <= o.nSteps; k++) {
    const tt = t0 + k * o.dtStep, s = v(sys.stateOf(o.id, tt).r);
    const a = v(sys.stateOf(sys.star.id, tt).r).sub(s).angleTo(v(sys.stateOf(o.planet, tt).r).sub(s));
    cand.push({ e: Math.abs(a - o.sunP) + Math.abs(k) * 1e-5, k });
  }
  cand.sort((a, b) => a.e - b.e);
  // (descarta las horas en que la estación está a la sombra de su planeta o de otro cuerpo: un eclipse no es la toma)
  const tried = [];
  for (const c of cand) {
    if (c.e > 0.25 || tried.length > 8) break;
    if (tried.some(k => Math.abs(k - c.k) < 12)) continue;
    tried.push(c.k);
    sim.t = t0 + c.k * o.dtStep; D.frames(2, 33);
    if (sim.illumination > 0.97) return c.k * o.dtStep;
  }
  sim.t = t0; D.frames(2, 33);
  return 0;
};
if (window.__heroOpts.sunP) { window.__heroDt = window.__heroTime(window.__heroOpts); D.frames(6, 33); }
window.__heroInfo = window.__hero(window.__heroOpts);
D.frames(20, 50);
window.__heroInfo = window.__hero(window.__heroOpts);
D.frames(20, 50);

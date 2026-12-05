// Planetas: vista exterior de la Golondrina a ≈ 600 km sobre el golfo de San Lorenzo, a la mañana, mirando al noreste
// hacia el mar de Labrador y Groenlandia: el ciclón del mapa de nubes al sol rasante, la noche con las ciudades de
// Quebec y Nueva Inglaterra abajo a la izquierda, el limbo azul y las auroras sobre el horizonte del lado de noche
// (como las vistas de la órbita baja de SpaceEngine). La deriva de las nubes se pone en cero (fecha múltiplo de 1000
// días): el mapa coincide con la geografía de la foto. Al final verifica que la Tierra llene buena parte del cuadro.
D.start({ body: 'sol-d' });
const sim = D.sim, T = D.THREE, S = D.scene;
const sys = sim.u.sys(sim.ship.systemId), R = sys.byId.get('sol-d').radius, rp = sys.byId.get('sol-d').surface.rotationPeriod;
const rad = Math.PI / 180;
const P = globalThis.__planetasEarthOrbit ?? {};
const LATc = (P.latc ?? 58) * rad, LONc = (P.lonc ?? -57) * rad, SUN_EL = (P.sunEl ?? 5) * rad;   // dónde y a qué altura está el sol
const LAT = (P.lat ?? 47) * rad, LON = (P.lon ?? -70) * rad, ALT = (P.alt ?? 600) * 1e3, TILT = P.tilt ?? 1.2, AZ = (P.az ?? 38) * rad;
const geo = (la, lo) => new T.Vector3(Math.cos(la) * Math.cos(lo), Math.sin(la), -Math.cos(la) * Math.sin(lo));
// fecha: la deriva de las nubes (uTime × 0,05 vueltas) vuelve a cero cada 1000 días de rotación
sim.t = Math.ceil(sim.t / (1000 * rp)) * 1000 * rp + (P.dayOff ?? 0) * rp;
// la estación: de los próximos cuatro múltiplos de 1000 días (cada uno corre la fecha ≈ 270 días en el año) el que deja
// el sol más cerca de DEC (verano boreal: Groenlandia al sol de la mañana, el sudoeste todavía de noche)
{
  D.frames(2, 16);
  const DEC = (P.dec ?? 14) * rad;
  let best = sim.t, bd = Infinity;
  for (let k = 0; k < 4; k++) {
    const tk = sim.t + k * 1000 * rp;
    const E = sys.stateOf('sol-d', tk), Su = sys.stateOf(sys.star.id, tk);
    // el eje de la Tierra en el mundo: el +Y de la malla (fijo en el espacio, salvo la precesión)
    const pole = new T.Vector3(0, 1, 0).applyQuaternion(S.planetVis.get('sol-d').mesh.quaternion);
    const dec = Math.asin(new T.Vector3(Su.r.x - E.r.x, Su.r.y - E.r.y, Su.r.z - E.r.z).normalize().dot(pole));
    if (Math.abs(dec - DEC) < bd) { bd = Math.abs(dec - DEC); best = tk; }
  }
  sim.t = best;
}
// la hora: el sol a SUN_EL sobre el horizonte del ciclón, por la mañana (subsolar al este)
for (let it = 0; it < 5; it++) {
  D.frames(2, 16);
  const E = sys.stateOf('sol-d', sim.t), Su = sys.stateOf(sys.star.id, sim.t);
  const q = S.planetVis.get('sol-d').mesh.quaternion.clone().invert();
  const s = new T.Vector3(Su.r.x - E.r.x, Su.r.y - E.r.y, Su.r.z - E.r.z).normalize().applyQuaternion(q);
  const dec = Math.asin(s.y), lsub = Math.atan2(-s.z, s.x);
  const cH = (Math.sin(SUN_EL) - Math.sin(LATc) * Math.sin(dec)) / (Math.cos(LATc) * Math.cos(dec));
  const H = Math.acos(Math.max(-1, Math.min(1, cH)));
  let dl = (LONc + H) - lsub; dl = Math.atan2(Math.sin(dl), Math.cos(dl));
  if (it === 0) console.warn(`declinación del sol ${(dec / rad).toFixed(1)}°`);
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
S.external = true; S.extYaw = Math.PI + (P.yaw ?? 0.42); S.extPitch = P.pitch ?? 0.3; S.extDist = P.dist ?? 150;
sim.flags.inTidal = true;   // ya adentro de la zona de marea: sin la alarma de entrada en el cuadro
D.frames(30, 50);
// mapas máximos: esperar a que lleguen (hasta 25 s)
for (let i = 0; i < 100 && (globalThis.__ultraPending?.() ?? 0) > 0; i++) { await wait(250); D.frames(1, 16); }
D.frames(30, 50);
// aserción: la Tierra tiene que ocupar más del 20 % del cuadro (rayos de una grilla contra la esfera)
{
  const cam = S.camera, m = S.planetVis.get('sol-d').mesh, c = m.getWorldPosition(new T.Vector3()), r = m.getWorldScale(new T.Vector3()).x;
  let hit = 0, n = 0;
  for (let j = 0; j < 18; j++) for (let i = 0; i < 32; i++) {
    const v = new T.Vector3((i + 0.5) / 16 - 1, (j + 0.5) / 9 - 1, 0.5).unproject(cam).sub(cam.position).normalize();
    const oc = cam.position.clone().sub(c), b = oc.dot(v), cc = oc.lengthSq() - r * r;
    if (b * b - cc > 0 && -b - Math.sqrt(b * b - cc) > 0) hit++; n++;
  }
  if (hit / n < 0.2) console.error(`ASERCIÓN: la Tierra ocupa sólo el ${(100 * hit / n).toFixed(0)} % del cuadro`);
  else console.warn(`la Tierra ocupa el ${(100 * hit / n).toFixed(0)} % del cuadro`);
}

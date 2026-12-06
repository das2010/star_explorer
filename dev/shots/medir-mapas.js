// Medición (no es una captura para juzgar): cuánto congela la llegada de los mapas máximos de la Tierra. Primero se
// calientan los sombreadores con los mapas normales; después se activan los máximos y se cronometra cada cuadro
// (con gl.finish, para incluir la subida a la GPU y los mipmaps) hasta que llegan todos.
const PL = await import('/src/render/planets.ts');
PL.setUltraMaps(false);
D.start({ body: 'sol-d' });
const sim = D.sim, T = D.THREE, S = D.scene, R = S.renderer, gl = R.getContext();
const sys = sim.u.sys(sim.ship.systemId), Rad = sys.byId.get('sol-d').radius, rad = Math.PI / 180;
D.frames(2, 16);
// órbita baja (600 km) sobre el Atlántico norte, vista exterior mirando la Tierra
const E = sys.stateOf('sol-d', sim.t), mq = S.planetVis.get('sol-d').mesh.quaternion;
const geo = (la, lo) => new T.Vector3(Math.cos(la) * Math.cos(lo), Math.sin(la), -Math.cos(la) * Math.sin(lo));
const u = geo(47 * rad, -70 * rad).applyQuaternion(mq).normalize(), ALT = 600e3;
const north = new T.Vector3(0, 1, 0).applyQuaternion(mq); north.addScaledVector(u, -north.dot(u)).normalize();
const east = new T.Vector3().crossVectors(north, u).normalize();
const hz = north.clone().multiplyScalar(Math.cos(38 * rad)).addScaledVector(east, Math.sin(38 * rad));
sim.ship.r = { x: E.r.x + u.x * (Rad + ALT), y: E.r.y + u.y * (Rad + ALT), z: E.r.z + u.z * (Rad + ALT) }; sim.ship.v = { ...E.v };
const f = u.clone().negate().multiplyScalar(Math.cos(1.2)).addScaledVector(hz, Math.sin(1.2)).normalize();
const yv = new T.Vector3().crossVectors(u, f).normalize(), zv = new T.Vector3().crossVectors(f, yv);
const qq = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(f, yv, zv));
sim.ship.q = { x: qq.x, y: qq.y, z: qq.z, w: qq.w }; sim.ship.w = { x: 0, y: 0, z: 0 }; sim.ap.point = 'hold'; sim.ap.holdQ = null;
S.external = true; S.extYaw = Math.PI + 0.42; S.extPitch = 0.3; S.extDist = 150;
sim.flags.inTidal = true;
// calentamiento: sombreadores y mapas normales
console.warn('MAPAS inicio listo'); for (let i = 0; i < 40; i++) { D.frames(1, 33); if (i % 10 === 9) await wait(50); }
console.warn('MAPAS calentamiento listo');
const timed = () => { const a = performance.now(); D.frames(1, 33); gl.finish(); return performance.now() - a; };
const base = []; for (let i = 0; i < 10; i++) base.push(timed());
base.sort((a, b) => a - b);
console.warn(`MAPAS cuadro normal (mediana) ${Math.round(base[5])} ms · texturas ${R.info.memory.textures}`);
// mapas máximos: se activan y se cronometra cada cuadro hasta que lleguen todos (y 20 más)
PL.setUltraMaps(true);
const t0 = performance.now();
let maxPend = 0, after = 0, worst = 0, slow = 0, total = 0;
for (let i = 0; i < 2000; i++) {
  const pend = PL.ultraPending(); maxPend = Math.max(maxPend, pend);
  const tx0 = R.info.memory.textures, d = timed(); total++;
  worst = Math.max(worst, d);
  if (d > 100) { slow++; console.warn(`MAPAS cuadro ${i} · ${Math.round(d)} ms · pendientes ${pend} · texturas ${tx0}→${R.info.memory.textures} · t=${((performance.now() - t0) / 1000).toFixed(1)} s`); }
  if (maxPend > 0 && pend === 0 && ++after > 20) break;
  if (performance.now() - t0 > 150_000) { console.warn('MAPAS: tiempo agotado esperando los mapas'); break; }
  await wait(30);
}
console.warn(`MAPAS fin: pedidos ${maxPend} · cuadros ${total} · lentos (>100 ms) ${slow} · peor ${Math.round(worst)} ms · ${((performance.now() - t0) / 1000).toFixed(1)} s · texturas ${R.info.memory.textures}`);

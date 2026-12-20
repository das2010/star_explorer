// Brazo del depósito sirviendo un puerto de carga de la nave acoplada (ship/armPlan.ts). Parámetros en la URL:
// ?nave=golondrina|hornero|albatros&puerto=<id>&fase=out|dwell|back&f=<0..1>&dist=<m>&giro=<rad>&alto=<rad>&alas=1
// (fase dwell: en contacto). La cámara mira el puerto desde afuera, corrida `giro` hacia proa (donde está el depósito).
const q = new URLSearchParams(location.search), nave = q.get('nave') ?? 'albatros', id = q.get('puerto') ?? 'slot:0:grip';
const fase = q.get('fase') ?? 'dwell', f = +(q.get('f') ?? 0.1), dist = +(q.get('dist') ?? 30), giro = +(q.get('giro') ?? 0.9), alto = +(q.get('alto') ?? 0.3);
const { serviceInterface } = await import('/src/ship/service.ts');
D.start({ at: 'dep-tierra', ship: nave });
const sim = D.sim, S = D.scene;
if (q.get('alas')) sim.ship.radDeployed = true;
// la planificación va de a un puerto por cuadro
D.frames(40, 33);
const st = S.stations.get('dep-tierra');
let r = '';
for (let i = 0; i < 20; i++) { r = st.group.userData.armSeek(id, fase, f); if (r === 'ok') break; D.frames(5, 33); }
if (r !== 'ok') throw new Error(`armSeek: ${r} (acoplada: ${sim.ship.docked})`);
const port = serviceInterface(nave).ports.find(p => p.id === id);
const n = port.n, d = [n[0] + giro, n[1], n[2] + alto], l = Math.hypot(...d);
S.external = true; S.extDist = dist; S.extYaw = Math.atan2(d[1] / l, d[0] / l); S.extPitch = Math.asin(d[2] / l);
S.extTarget.set(port.p[0] + 4, port.p[1], port.p[2]);
D.frames(30, 33);
st.group.userData.armSeek(id, fase, f);

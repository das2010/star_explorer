// Primer plano de un puerto de carga de propulsante (receptáculo de llenado o agarre de un desmontable), tomado de la
// interfaz de servicio (src/ship/service.ts). Parámetros en la URL: ?nave=golondrina|hornero|albatros&puerto=<id>
// (por ejemplo lh2, lh2:0, n2h4:1, core:lh2, n2h4, slot:0:grip) y opcionalmente &dist=<m>&giro=<rad>&alas=1.
// La cámara mira el puerto desde afuera, a lo largo de su normal, corrida `giro` rad hacia proa.
const q = new URLSearchParams(location.search), nave = q.get('nave') ?? 'hornero', id = q.get('puerto') ?? 'lh2:0';
const dist = +(q.get('dist') ?? 4), giro = +(q.get('giro') ?? 0.5);
const { serviceInterface } = await import('/src/ship/service.ts');
await D.start({ at: nave === 'albatros' ? 'dep-tierra' : 'selene', ship: nave });
const sim = D.sim, S = D.scene;
if (nave !== 'albatros' && sim.ship.docked) { sim.ship.docked = null; sim.ship.r = { x: sim.ship.r.x + 400, y: sim.ship.r.y - 250, z: sim.ship.r.z + 120 }; }
if (q.get('alas')) sim.ship.radDeployed = true;
const port = serviceInterface(nave).ports.find(p => p.id === id);
if (!port) throw new Error(`no hay puerto ${id} en ${nave}: ${serviceInterface(nave).ports.map(p => p.id).join(', ')}`);
// dirección de la cámara: la normal, inclinada `giro` hacia proa (+X) y un poco hacia arriba
const n = port.n, d = [n[0] + giro, n[1], n[2] + 0.25], l = Math.hypot(...d);
S.external = true; S.extDist = dist;
S.extYaw = Math.atan2(d[1] / l, d[0] / l); S.extPitch = Math.asin(d[2] / l);
S.extTarget.set(...port.p);
D.frames(50, 50);

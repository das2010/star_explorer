// Primer plano del efector del brazo del depósito tomado del agarre de un tanque de la Albatros acoplada.
// ?puerto=slot:<0..11>:grip (por defecto el del tanque de 15°) · ?fase=out|dwell|back y ?f=0..1 (por defecto, en
// contacto). El brazo sigue el plan de ship/armPlan.ts; armSeek lo lleva directo al tramo pedido.
const q = new URLSearchParams(location.search), id = q.get('puerto') ?? 'slot:0:grip', fase = q.get('fase') ?? 'dwell', f = +(q.get('f') ?? 0.1);
const { serviceInterface } = await import('/src/ship/service.ts');
D.start({ at: 'dep-tierra', ship: 'albatros' });
D.frames(40, 33);
const st = D.scene.stations.get('dep-tierra');
let r = '';
for (let i = 0; i < 20; i++) { r = st.group.userData.armSeek(id, fase, f); if (r === 'ok') break; D.frames(5, 33); }
if (r !== 'ok') throw new Error(`armSeek: ${r}`);
const p = serviceInterface('albatros').ports.find(x => x.id === id), n = p.n;
const S = D.scene; S.external = true; S.extDist = 9;
const d = [n[0] + 0.45, n[1] + 0.3 * n[2], n[2] - 0.3 * n[1]], l = Math.hypot(...d);
S.extYaw = Math.atan2(d[1] / l, d[0] / l); S.extPitch = Math.asin(d[2] / l);
S.extTarget.set(p.p[0] + 0.4, p.p[1] + n[1] * 0.6, p.p[2] + n[2] * 0.6);
D.frames(10, 33);
st.group.userData.armSeek(id, fase, f);

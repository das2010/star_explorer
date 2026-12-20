// Focos de aproximación del nodo de un depósito. ?vista=cabina (por defecto: desde la cabina de la Golondrina acoplada,
// mirando al frente) o ?vista=cerca (de afuera, cerca del anillo de proa del nodo).
const q = new URLSearchParams(location.search), vista = q.get('vista') ?? 'cabina';
D.start({ at: 'dep-tierra', ship: q.get('nave') ?? 'golondrina' });
if (vista === 'cabina') { D.cockpit.masterActive = false; D.cockpit.view.recenter(); }
else {
  const { SHIPS } = await import('/src/ship/config.ts');
  const L = SHIPS[D.sim.ship.model ?? 'golondrina'].length, a = 135 * Math.PI / 180;
  // marco del depósito → marco de la nave: x = 45 + L/2 − z, y = −x, z = y
  const S = D.scene; S.external = true; S.extDist = +(q.get('dist') ?? 7); S.extYaw = +(q.get('giro') ?? 2.3); S.extPitch = +(q.get('alto') ?? 0.35);
  S.extTarget.set(45 + L / 2 - 43.7, -Math.cos(a) * 2.45, Math.sin(a) * 2.45);
}
D.frames(40, 50);

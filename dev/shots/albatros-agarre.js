// Primer plano del efector del brazo del depósito tomado del agarre de un tanque de la Albatros acoplada.
// El brazo sigue un ciclo de 96 s según el reloj de la página: el preset espera a que llegue la fase pedida
// (?fase=0..1 del ciclo; 0,285 = contacto con el tanque de 15°, 0,5 = cambiando de tanque, 0,785 = contacto con el de −15°).
// (correr performance.now en vez de esperar deja un paso de tiempo enorme que rompe el audio y los instrumentos)
const fase = +(new URLSearchParams(location.search).get('fase') ?? 0.285);
await D.start({ at: 'dep-tierra', ship: 'albatros' });
const S = D.scene, side = fase > 0.5 ? -1 : 1; S.external = true; S.extYaw = 0.25; S.extPitch = 1.05 * side; S.extDist = 9;
S.extTarget.set(11.5, 12.9, 3.6 * side);
// shoot.mjs dibuja 60 cuadros a 33 ms después del preset (≈ 2 s): se apunta un poco antes
for (let i = 0; i < 400; i++) { const ph = (performance.now() / 1000) % 96 / 96, d = ((fase - 0.02 - ph) % 1 + 1) % 1; if (d < 0.01) break; await wait(300); }
D.frames(10, 33);

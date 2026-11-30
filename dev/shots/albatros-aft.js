// Albatros acoplada al depósito: popa de cerca (escudo, reactores, toberas, radiadores del primario)
D.start({ at: 'dep-tierra', ship: 'albatros' });
const S = D.scene; S.external = true; S.extYaw = 2.75; S.extPitch = 0.22; S.extDist = 38; S.extTarget.set(-22, 0, 0);
D.frames(60, 50);

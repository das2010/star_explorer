// Brazo robótico del depósito trabajando sobre los tanques de la Albatros acoplada
D.start({ at: 'dep-tierra', ship: 'albatros' });
const S = D.scene; S.external = true; S.extYaw = 1.9; S.extPitch = 0.35; S.extDist = 55; S.extTarget.set(26, 0, 0);
D.frames(60, 50);

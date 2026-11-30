// Vista exterior de la Albatros acoplada al depósito Tierra–Luna L1
D.start({ at: 'dep-tierra', ship: 'albatros' });
const S = D.scene; S.external = true; S.extYaw = 2.3; S.extPitch = 0.28;
D.frames(60, 50);

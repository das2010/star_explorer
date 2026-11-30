// Depósito Tierra–Luna L1 con la Albatros acoplada: plano abierto del depósito entero (brazo, tanques, paneles)
D.start({ at: 'dep-tierra', ship: 'albatros' });
const S = D.scene; S.external = true; S.extYaw = 2.6; S.extPitch = 0.55; S.extDist = 120; S.extTarget.set(80, 0, 0);
D.frames(60, 50);

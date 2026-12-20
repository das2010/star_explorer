// Proa de la Albatros muy de cerca: uniones de los marcos de la cúpula con el casco
D.start({ at: 'dep-tierra', ship: 'albatros' });
const S = D.scene; S.external = true; S.extYaw = globalThis.__yaw ?? 0.7; S.extPitch = globalThis.__pitch ?? 0.2; S.extDist = globalThis.__dist ?? 5;
S.extTarget.set(33.6, 0, 1.4);
D.frames(60, 50);

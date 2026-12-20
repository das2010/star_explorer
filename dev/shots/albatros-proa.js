// Proa de la Albatros de cerca: cúpula de la cabina, ventanas y el interior visto a través de ellas
D.start({ at: 'dep-tierra', ship: 'albatros' });
const S = D.scene; S.external = true; S.extYaw = globalThis.__yaw ?? 0.7; S.extPitch = globalThis.__pitch ?? 0.3; S.extDist = globalThis.__dist ?? 11;
S.extTarget.set(33.6, 0, 1.4);
D.frames(60, 50);

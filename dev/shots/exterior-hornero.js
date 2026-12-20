// Vista exterior de la Hornero acoplada a la estación Umbral (alas de radiadores plegadas contra la celosía)
D.start({ at: 'umbral', ship: 'hornero' });
const S = D.scene; S.external = true; S.extYaw = 2.3; S.extPitch = 0.28;
D.frames(60, 50);

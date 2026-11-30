// Vista exterior: la Golondrina acoplada a la Estación Umbral, encuadre amplio de la estación
D.start({ at: 'umbral' });
const S = D.scene; S.external = true; S.extYaw = 2.0; S.extPitch = 0.35; S.extDist = S.extDist * 4;
D.frames(60, 50);

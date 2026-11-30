// Vista exterior: la Golondrina acoplada a la Estación Selene en órbita lunar
D.start({ at: 'selene' });
const S = D.scene; S.external = true; S.extYaw = 2.0; S.extPitch = 0.3; S.extDist = S.extDist * 4;
D.frames(60, 50);

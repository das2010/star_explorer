// Vista exterior de la Golondrina en órbita de Saturno, con los anillos
D.start({ body: 'sol-g' });
const S = D.scene; S.external = true; S.extYaw = 2.6; S.extPitch = 0.18; S.extDist = S.extDist * 1.4;
D.frames(60, 50);

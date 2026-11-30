// Vista exterior de la Golondrina en órbita de la Tierra, con el planeta detrás
D.start({ body: 'sol-d' });
const sim = D.sim, S = D.scene;
S.external = true; S.extYaw = 2.2; S.extPitch = 0.25;
D.frames(60, 50);

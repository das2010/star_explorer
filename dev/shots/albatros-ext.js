// Igual que exterior-albatros (Albatros acoplada al depósito Tierra–Luna L1, mismo encuadre) con menos cuadros de
// asentamiento: para iterar rápido cuando la cola de capturas está cargada
D.start({ at: 'dep-tierra', ship: 'albatros' });
const S = D.scene; S.external = true; S.extYaw = 2.3; S.extPitch = 0.28;
D.frames(24, 50);

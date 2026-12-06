// Estaciones (ronda 3): como station-umbral pero con menos cuadros de calentamiento (máquina cargada)
D.start({ at: 'umbral' });
const S = D.scene; S.external = true; S.extYaw = 2.0; S.extPitch = 0.35; S.extDist = S.extDist * 4;
D.frames(12, 50);

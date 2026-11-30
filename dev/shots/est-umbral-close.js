// Estaciones: Umbral de cerca, desde el lado del anillo (detalle de módulos, ventanas y equipos)
D.start({ at: 'umbral' });
const S = D.scene; S.external = true; S.extYaw = -0.9; S.extPitch = 0.15; S.extDist = S.extDist * 2.2;
D.frames(60, 50);

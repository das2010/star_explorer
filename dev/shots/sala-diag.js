// Sala de mando (diagnóstico): entra directo a la sala de Umbral y deja en la consola cuánto tarda cada paso
// (construcción, primer cuadro con la compilación de los sombreadores, captura del entorno, cuadros siguientes).
const t0 = performance.now(), S = D.scene, T = () => ((performance.now() - t0) / 1000).toFixed(1);
D.start({ at: 'umbral' });
console.warn(`diag: start ${T()} s`);
D.frames(2, 50); console.warn(`diag: 2 cuadros ${T()} s`);
await S.loadRooms(); console.warn(`diag: módulo ${T()} s`);
S.stationView = 'umbral';
D.frames(1, 50); console.warn(`diag: primer cuadro con sala ${T()} s sala=${!!S.currentRoom}`);
D.frames(1, 50); console.warn(`diag: segundo cuadro ${T()} s`);
D.frames(4, 50); console.warn(`diag: 4 cuadros más ${T()} s`);

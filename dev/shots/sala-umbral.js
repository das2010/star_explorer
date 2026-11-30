// Sala de mando de la Estación Umbral, directo (sin el recorrido por la escotilla): carga el módulo de la sala, entra y
// deja que el mapa de entorno se capture. Deja en la consola cuánto tardó cada paso.
const t0 = performance.now(), S = D.scene, T = () => Math.round(performance.now() - t0);
D.start({ at: 'umbral' });
D.frames(2, 50);
await S.loadRooms();
const tLoad = T();
S.stationView = 'umbral';
D.frames(1, 50);
const tBuild = T();
for (let i = 0; i < 40 && !S.currentRoom; i++) { D.frames(1, 50); await wait(100); }
D.frames(10, 50);
console.warn(`sala-umbral: módulo ${tLoad} ms, primer cuadro ${tBuild} ms, total ${T()} ms, sala=${!!S.currentRoom} docked=${D.sim.ship.docked}`);

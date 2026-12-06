// Sala de mando de Umbral, el mismo encuadre que station-room pero entrando directo (sin el recorrido por el túnel de
// acople, que con la GPU cargada a veces voltea la página): carga el módulo, entra, captura el entorno y deja correr.
const S = D.scene;
D.start({ at: 'umbral' });
D.frames(2, 50);
await S.loadRooms();
S.stationView = 'umbral';
D.frames(1, 50);
for (let i = 0; i < 40 && !S.currentRoom; i++) { D.frames(1, 50); await wait(100); }
D.frames(20, 50);

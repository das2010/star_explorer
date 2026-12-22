// Hoja de tomas de la óptica del tránsito, con la página liviana:
//   node dev/shoot.mjs transito-hoja --url http://localhost:5173/dev/transito.html
// Arriba: a proa en tres instantes. Abajo: al costado, a popa y desde afuera.
await D.sheet([{}, {}, {}, { yaw: 75 }, { yaw: 180 }, { ext: true, yaw: 150, pitch: -15 }], 3, 1.1);

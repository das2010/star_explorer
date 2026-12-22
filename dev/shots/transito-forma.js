// La transición del espacio normal al plegado, entera (formación de 15 s y entrada al tránsito), con la página liviana:
//   node dev/shoot.mjs transito-forma --url "http://localhost:5173/dev/transito.html[?ext=1][&yaw=90]"
const Q = new URLSearchParams(location.search);
await D.form([0, 1, 3, 5, 7, 9, 11, 13, 14.9, 15.2, 17, 20], 4, { ext: Q.get('ext') === '1', yaw: +(Q.get('yaw') ?? 0) });

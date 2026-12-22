// Mira el plegado desde el panel del navegador, sin shoot.mjs: corre el preset pliegue-plegado (parámetros por la URL),
// espera las estrellas y deja window.__mira(rumbo, inclinación) y window.__fuera(distancia, rumbo, inclinación).
globalThis.__mira = async (yaw, pitch = 0) => { D.scene.external = false; const v = D.cockpit.view; v.tYaw = v.yaw = yaw; v.tPitch = v.pitch = pitch; await wait(900); };
globalThis.__fuera = async (dist, yaw, pitch) => { const S = D.scene; S.external = true; S.extDist = dist; S.extYaw = yaw; S.extPitch = pitch; await wait(2200); };
await new (Object.getPrototypeOf(async function () {}).constructor)('D', 'wait', await (await fetch('/dev/shots/pliegue-plegado.js')).text())(D, wait);
for (let i = 0; i < 120 && !(D.scene.stars && (D.sim.warp.phase !== 'transit' || D.scene.fold.lensAmp >= 1)); i++) await wait(300);
globalThis.__listo = true;

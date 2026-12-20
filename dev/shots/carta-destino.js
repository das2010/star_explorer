// CARTA con un destino en otro sistema: acoplada en Umbral (HR 7703), consola de navegación abierta en la pestaña
// CARTA y el Sol elegido como destino (dos saltos). Variables: globalThis.__dest (id de estrella del catálogo, por
// omisión 'sol'), globalThis.__final (objetivo de «Al llegar», p. ej. el id de la Tierra), globalThis.__q (búsqueda).
D.start({ at: globalThis.__donde ?? 'umbral' });
D.cockpit.masterActive = false; D.cockpit.view.recenter();
D.frames(30, 50);
await wait(1500);
const P = D.panels;
P.tab = 'gal';
window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit1', key: '1' }));
P.gal.q = globalThis.__q ?? '';
P.runAction('galpick', globalThis.__dest ?? 'sol');
if (globalThis.__final) P.runAction('galbody', globalThis.__final);
P.render(true);
D.frames(40, 50);
await wait(1200);
P.render(true);
D.frames(10, 50);

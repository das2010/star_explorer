// Cabina acoplada a Umbral con la consola de navegación (1) abierta: diseño de las consolas HTML
D.start({ at: 'umbral' });
D.cockpit.masterActive = false; D.cockpit.view.recenter();
D.frames(20, 50);
window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit1', key: '1', bubbles: true }));
D.frames(40, 50);

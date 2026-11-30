// Cabina acoplada a Umbral con la consola de sistemas (2) abierta
D.start({ at: 'umbral' });
D.cockpit.masterActive = false; D.cockpit.view.recenter();
D.frames(20, 50);
window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit2', key: '2', bubbles: true }));
D.frames(40, 50);

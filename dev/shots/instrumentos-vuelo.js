// HUD en vuelo: desacoplada de Umbral, con objetivo y empuje del principal, la cabeza girada un poco a la izquierda
// (cinta de rumbo, escalera de cabeceo, arcos de empuje y velocidad, marcador del objetivo; otro ángulo de las pantallas)
D.start({ at: 'umbral' });
const sim = D.sim;
if (sim.ship.docked) { D.panels.runAction('raddeploy'); sim.undock(); }
D.frames(10, 50);
sim.pilot.throttle = 0.6;
D.cockpit.masterActive = false; D.cockpit.view.recenter();
D.cockpit.view.look(-90, 30);
D.frames(40, 50);

// Cabina acoplada a Selene, mirando la Luna por el parabrisas lateral (cabeza girada)
D.start({ at: 'selene' });
D.cockpit.masterActive = false; D.cockpit.view.recenter();
D.frames(40, 50);

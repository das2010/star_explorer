// Cabina de la Albatros acoplada al depósito Tierra–Luna L1, mirando al frente
D.start({ at: 'dep-tierra', ship: 'albatros' });
D.cockpit.masterActive = false; D.cockpit.view.recenter();
D.frames(40, 50);

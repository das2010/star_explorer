// Sala de mando de la Estación Umbral (paso desde la nave acoplada): espera a que la sala se construya y el fundido termine
D.start({ at: 'umbral' });
D.scene.beginTransfer('umbral', true);
for (let i = 0; i < 480; i++) {
  D.frames(4, 50); await wait(250);
  const S = D.scene;
  if (S.stationView === 'umbral' && !S.transfer && S.transferFade === 0 && S.currentRoom) break;
}
D.frames(20, 50);

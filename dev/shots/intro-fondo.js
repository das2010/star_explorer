// Fondo de la presentación (public/intro-fondo.webp): la cabina apagada en Umbral, tal como se veía el lienzo 3D detrás
// de la presentación. Sin arrancar la partida; se oculta la presentación para dibujar la vista.
//   node dev/shoot.mjs intro-fondo --w 1920 --h 1080 --quality alta
// y convertir la captura a WebP (calidad ≈ 78; la actual pesa ≈ 75 KB).
document.getElementById('intro').style.display = 'none';

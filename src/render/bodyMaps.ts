// Mapas reales de la superficie (public/textures/), de dominio público (NASA, JPL, USGS): equirectangulares, longitud
// este, 0° al centro, norte arriba (los originales que venían centrados en 180° se recentraron; los colores realzados de
// Cassini se llevaron a casi naturales y los mapas grises se colorearon con el tono real). k: factor de reflectancia, tal
// que la media de la textura dé el albedo geométrico del cuerpo (como la Luna: ≈ 12 %). partial: la cobertura va en el
// canal alfa (Voyager sólo vio el hemisferio sur de Tritón y de las lunas de Urano); lo que falta lo pone el procedural.
// Generado por el script de procesamiento (ver docs/DESIGN.md, «Mapas reales»); Ío bajado a 1,5: con el factor de su
// albedo (2,45) el azufre amarillo y naranja se lavaba a crema.
export interface BodyMap {
  file: string; k: number; partial?: boolean; topo?: { file: string; min: number; span: number; w: number; h: number };
  /** Mapas máximos (public/textures/ultra/), hasta 16384 px, por uniforme del sombreador: uDay (color), uTopo
   *  (elevación), uSlope (pendientes precalculadas), uWater, uLights, uClouds2 (Tierra). Se cargan sólo cerca, con
   *  «mapas máximos». */
  ultra?: Record<string, string>;
}

export const BODY_MAPS: Record<string, BodyMap> = {
  // la Tierra va por su propio camino en el sombreador (mapas de la NASA de three-globe); acá sólo sus mapas máximos:
  // Blue Marble NG de julio (21600 -> 16384), elevación GEBCO, agua (batimetría + elevación + color) y Black Marble 2016
  'sol-d': { file: 'earth-blue-marble.jpg', k: 1, ultra: { uDay: 'ultra/earth-color.jpg', uTopo: 'ultra/earth-topology.jpg', uWater: 'ultra/earth-water.png', uLights: 'ultra/earth-lights.jpg' } },
  luna: { file: 'moon-color.jpg', k: 0.62, topo: { file: 'moon-elevation.png', min: -9, span: 20, w: 1440, h: 720 }, ultra: { uDay: 'ultra/moon-color.jpg', uSlope: 'ultra/moon-slope.jpg' } },   // LROC WAC; LOLA (CGI Moon Kit)
  'sol-b': { file: 'mercury-color.jpg', k: 0.882, ultra: { uDay: 'ultra/mercury-color.jpg' } },   // MESSENGER MDIS, mosaico global en color (USGS), llevado a casi natural
  'sol-e': { file: 'mars-color.jpg', k: 0.94, topo: { file: 'mars-elevation.png', min: -9.0, span: 31.0, w: 1440, h: 720 }, ultra: { uDay: 'ultra/mars-color.jpg', uSlope: 'ultra/mars-slope.jpg' } },   // Viking, mosaico en color (USGS); relieve MGS MOLA (PDS, MEGDR 4 px/°)
  'io': { file: 'io-color.jpg', k: 1.5, ultra: { uDay: 'ultra/io-color.jpg' } },   // Galileo SSI y Voyager, color (USGS)
  'europa': { file: 'europa-color.jpg', k: 1.306, ultra: { uDay: 'ultra/europa-color.jpg' } },   // Voyager y Galileo SSI, gris (USGS), coloreado beige con lineae pardo rojizas
  'ganimedes': { file: 'ganymede-color.jpg', k: 2.406, ultra: { uDay: 'ultra/ganymede-color.jpg' } },   // Voyager y Galileo SSI, color (USGS)
  'calisto': { file: 'callisto-color.jpg', k: 1.732, ultra: { uDay: 'ultra/callisto-color.jpg' } },   // Voyager y Galileo SSI, gris (USGS), coloreado pardo grisáceo
  'mimas': { file: 'mimas-color.jpg', k: 2.5, ultra: { uDay: 'ultra/mimas-color.jpg' } },   // Cassini ISS, PIA18437 (2014), color realzado llevado a casi natural
  'encelado': { file: 'enceladus-color.jpg', k: 2.5, ultra: { uDay: 'ultra/enceladus-color.jpg' } },   // Cassini ISS, PIA18435 (2014), ídem
  'tetis': { file: 'tethys-color.jpg', k: 2.5, ultra: { uDay: 'ultra/tethys-color.jpg' } },   // Cassini ISS, PIA18439 (2014), ídem
  'dione': { file: 'dione-color.jpg', k: 2.5, ultra: { uDay: 'ultra/dione-color.jpg' } },   // Cassini ISS, PIA18434 (2014), ídem
  'rea': { file: 'rhea-color.jpg', k: 2.5, ultra: { uDay: 'ultra/rhea-color.jpg' } },   // Cassini ISS, PIA18438 (2014), ídem
  'japeto': { file: 'iapetus-color.jpg', k: 1.533, ultra: { uDay: 'ultra/iapetus-color.jpg' } },   // Cassini ISS, PIA18436 (2014), ídem
  'triton': { file: 'triton-color.png', k: 2.337, partial: true, ultra: { uDay: 'ultra/triton-color.webp' } },   // Voyager 2, PIA18668 (sólo el hemisferio sur)
  'ariel': { file: 'ariel-color.png', k: 2.5, partial: true },   // Voyager 2, USGS/JPL (sólo el hemisferio sur)
  'umbriel': { file: 'umbriel-color.png', k: 1.245, partial: true },   // Voyager 2 (sólo el hemisferio sur)
  'titania': { file: 'titania-color.png', k: 1.289, partial: true },   // Voyager 2 (sólo el hemisferio sur)
  'oberon': { file: 'oberon-color.png', k: 1.425, partial: true },   // Voyager 2 (sólo el hemisferio sur)
  'miranda': { file: 'miranda-color.png', k: 2.071, partial: true },   // Voyager 2 (sólo el hemisferio sur)
  'sol-f': { file: 'jupiter-color.jpg', k: 1.427 },   // Cassini ISS, PIA07782 (nubes, diciembre de 2000)
  'sol-g': { file: 'saturn-color.jpg', k: 0.692 },   // Cassini ISS RGB, 11 de agosto de 2011 (PDS Atmospheres, DOI 10.17189/rkkb-6y30): la tormenta de 35° N
  'sol-h': { file: 'uranus-color.jpg', k: 0.7 },   // Hubble OPAL 2026a (NASA/ESA/OPAL): el norte; el sur, reflejado
  'sol-i': { file: 'neptune-color.jpg', k: 0.934 },   // Hubble OPAL 2026a (NASA/ESA/OPAL), al norte de ≈ 30° N relleno con el color medio
};

// Estaciones de servicio del Sistema Solar: una estación automática en órbita de cada planeta y de cada luna principal
// (escenario). Venden LH₂, hidracina, suministros y refrigerante, reparan con robots y dan baliza de navegación, con el
// mismo puerto, brazo y modelo que los depósitos de los puntos de Lagrange, pero sin tanques desmontables: los de la
// Albatros sólo se cambian en los depósitos.
//
// La órbita de cada una sale de la física del cuerpo que orbita:
// * planetas rocosos: 400 km de altitud (como la ISS), por encima de la alta atmósfera (atmoTop: ≈ 170 km en Venus, la
//   Tierra y Marte);
// * gigantes: lejos de sus cinturones de radiación y de sus anillos, por fuera de las lunas grandes. Es la ubicación que
//   se estudia para una base tripulada en Júpiter (cerca de Calisto, fuera de la radiación de Ío y Europa);
// * lunas: altitud de una décima del radio, entre 20 y 300 km, y 200 km por encima de la alta atmósfera (Titán, ≈ 1 400 km).
//   Además la órbita tiene que quedar dentro de 0,45 radios de Hill de la luna (el límite de las órbitas prógradas
//   estables, Hamilton y Burns): si no entra, la luna no tiene estación. Fobos y Deimos quedan afuera: su esfera de Hill
//   (16 y 21 km de radio) apenas supera su tamaño (11 y 6 km), así que nada puede orbitarlas.
// La Luna no lleva una: la Estación Selene, tripulada, ya la orbita.
import type { BodyDef } from './system.ts';
import { atmosphereOf, atmoTop } from './atmosphere.ts';

/** Cuerpos con estación de servicio: [id del cuerpo, nombre con artículo para los textos]. */
export const SOL_SERVICE: [string, string][] = [
  ['sol-b', 'Mercurio'], ['sol-c', 'Venus'], ['sol-d', 'la Tierra'], ['sol-e', 'Marte'],
  ['sol-f', 'Júpiter'], ['sol-g', 'Saturno'], ['sol-h', 'Urano'], ['sol-i', 'Neptuno'],
  ['io', 'Ío'], ['europa', 'Europa'], ['ganimedes', 'Ganimedes'], ['calisto', 'Calisto'],
  ['mimas', 'Mimas'], ['encelado', 'Encélado'], ['tetis', 'Tetis'], ['dione', 'Dione'], ['rea', 'Rea'], ['titan', 'Titán'], ['japeto', 'Jápeto'],
  ['miranda', 'Miranda'], ['ariel', 'Ariel'], ['umbriel', 'Umbriel'], ['titania', 'Titania'], ['oberon', 'Oberón'],
  ['triton', 'Tritón'], ['nereida', 'Nereida'],
];

/** Id de la estación de servicio de un cuerpo. */
export const serviceId = (bodyId: string) => `srv-${bodyId}`;
/** Nombre corto del cuerpo para el de la estación («Tierra», no «la Tierra»). */
export const bareName = (withArticle: string) => withArticle.replace(/^la /, '');

/** Radio de la órbita de los gigantes (m): fuera de las lunas grandes, los anillos y los cinturones. */
const GIANT_ORBIT: Record<string, number> = {
  'sol-f': 2.5e9,   // Júpiter: 35 radios, por fuera de Calisto (1,88 millones de km)
  'sol-g': 2.0e9,   // Saturno: entre Titán (1,22 millones de km) y Jápeto, fuera del anillo E
  'sol-h': 7.0e8,   // Urano: por fuera de Oberón (584 000 km)
  'sol-i': 5.0e8,   // Neptuno: por fuera de Tritón (355 000 km) y dentro del periastro de Nereida (1,37 millones)
};
/** Altitud de las estaciones en órbita de los planetas rocosos (m). */
export const ROCKY_ALT = 400e3;
/** Límite de las órbitas prógradas estables, en radios de Hill. */
export const HILL_FRAC = 0.45;

/** Radio de Hill de un cuerpo respecto de su padre, en el periastro (m). */
export function hillRadius(b: BodyDef, parent: BodyDef): number {
  const el = b.elements!;
  return el.a * (1 - el.e) * Math.cbrt(b.mass / (3 * parent.mass));
}

/**
 * Radio (m, desde el centro del cuerpo) de la órbita de su estación de servicio, o null si no puede tener una (la órbita
 * no entra en su esfera de Hill).
 */
export function serviceOrbitRadius(b: BodyDef, parent: BodyDef): number | null {
  if (GIANT_ORBIT[b.id]) return GIANT_ORBIT[b.id];
  const atm = atmosphereOf(b);
  let h = b.kind === 'planet' ? ROCKY_ALT : Math.min(300e3, Math.max(20e3, 0.1 * b.radius));
  if (atm) h = Math.max(h, atmoTop(atm) + 200e3);
  const r = b.radius + h;
  if (b.kind === 'moon' && r > HILL_FRAC * hillRadius(b, parent)) return null;
  return r;
}

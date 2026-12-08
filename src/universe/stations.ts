// Estaciones orbitales con puerto de acople: dónde están, su puerto y lo que se dice de ellas. La partida empieza
// acoplada a una de ellas (se elige al iniciar); el acople, las balizas, el remolque y el regreso valen para todas.
import { SOL_SERVICE, serviceId, bareName } from './serviceStations.ts';

export interface StationDef {
  id: string;
  name: string;            // «Estación Umbral»
  short: string;           // «Umbral»
  systemId: string;        // sistema (id del universo)
  starId: string;          // estrella del catálogo
  parent: string;          // cuerpo que orbita: el puerto mira en sentido opuesto (cenit, estabilizada por gradiente)
  parentName: string;
  /** Distancia del centro de la estación al plano de acople, sobre el eje del puerto (m). */
  port: number;
  /** Alcance de sus balizas de navegación (m): fijación de ±8 m dentro de él. */
  beaconRange: number;
  /** Dónde está, para los mensajes: «órbita de Ceniza (HR 7703)». */
  place: string;
  /** Distancia de partida a la que no se forma el pliegue (radio de marea, km) y altura de la órbita (km), para el guion. */
  tidalKm: number;
  orbitKm: number;
  /** Tiene tripulación y sala de mando (los depósitos son automáticos). */
  crewed?: boolean;
  /** Depósito de combustible: tanques desmontables llenos, LH₂ y suministros para las naves de larga distancia. */
  depot?: boolean;
  /** Estación de servicio automática en órbita de un planeta o una luna (serviceStations.ts): el puerto y los servicios
   *  de un depósito, sin tanques desmontables, sin tablón de contratos ni mejoras. */
  service?: boolean;
}

/** Depósito automático en un punto de Lagrange (puerto a 45 m del centro, baliza de 1 millón de km). */
const depot = (id: string, name: string, short: string, parent: string, parentName: string, place: string): StationDef => ({
  id, name, short, systemId: 'sol', starId: 'sol', parent, parentName, port: 45, beaconRange: 1e9, place, tidalKm: 0, orbitKm: 0, crewed: false, depot: true,
});

export const STATIONS: Record<string, StationDef> = {
  umbral: {
    id: 'umbral', name: 'Estación Umbral', short: 'Umbral', systemId: 'hr7703', starId: 'hd-191408', parent: 'ceniza', parentName: 'Ceniza',
    port: 60, beaconRange: Infinity, place: 'órbita de Ceniza (HR 7703)', tidalKm: 44_000, orbitKm: 20_000, crewed: true,
  },
  selene: {
    id: 'selene', name: 'Estación Selene', short: 'Selene', systemId: 'sol', starId: 'sol', parent: 'luna', parentName: 'la Luna',
    port: 60, beaconRange: 3e9, place: 'órbita de la Luna (Sistema Solar)', tidalKm: 21_000, orbitKm: 5_000, crewed: true,
  },
  // depósitos de los puntos de Lagrange (el «padre» es el primario del par: su movimiento lo manda él)
  'dep-tierra': depot('dep-tierra', 'Depósito Tierra–Luna L1', 'Depósito Tierra–Luna', 'sol-d', 'la Tierra', 'L1 de la Tierra y la Luna'),
  'dep-marte': depot('dep-marte', 'Depósito Sol–Marte L1', 'Depósito Marte', 'sol', 'el Sol', 'L1 del Sol y Marte'),
  'dep-jupiter': depot('dep-jupiter', 'Depósito Júpiter–Calisto L1', 'Depósito Júpiter', 'sol-f', 'Júpiter', 'L1 de Júpiter y Calisto'),
  'dep-saturno': depot('dep-saturno', 'Depósito Saturno–Titán L1', 'Depósito Saturno', 'sol-g', 'Saturno', 'L1 de Saturno y Titán'),
  'dep-urano': depot('dep-urano', 'Depósito Urano–Titania L1', 'Depósito Urano', 'sol-h', 'Urano', 'L1 de Urano y Titania'),
  'dep-neptuno': depot('dep-neptuno', 'Depósito Neptuno–Tritón L1', 'Depósito Neptuno', 'sol-i', 'Neptuno', 'L1 de Neptuno y Tritón'),
  // estaciones de servicio en órbita de cada planeta y luna principal del Sol (el padre es el cuerpo que orbitan)
  ...Object.fromEntries(SOL_SERVICE.map(([body, label]): [string, StationDef] => {
    const id = serviceId(body), bare = bareName(label);
    return [id, {
      id, name: `Estación de servicio ${bare}`, short: `Servicio ${bare}`, systemId: 'sol', starId: 'sol', parent: body, parentName: label,
      port: 45, beaconRange: 1e9, place: `órbita de ${label} (Sistema Solar)`, tidalKm: 0, orbitKm: 0, crewed: false, depot: true, service: true,
    }];
  })),
};

export const stationDef = (id: string | null | undefined): StationDef | null => (id && STATIONS[id]) || null;

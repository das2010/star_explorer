// Estaciones orbitales con puerto de acople: dónde están, su puerto y lo que se dice de ellas. La partida empieza
// acoplada a una de ellas (se elige al iniciar); el acople, las balizas, el remolque y el regreso valen para todas.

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
}

export const STATIONS: Record<string, StationDef> = {
  umbral: {
    id: 'umbral', name: 'Estación Umbral', short: 'Umbral', systemId: 'hr7703', starId: 'hd-191408', parent: 'ceniza', parentName: 'Ceniza',
    port: 60, beaconRange: Infinity, place: 'órbita de Ceniza (HR 7703)', tidalKm: 44_000, orbitKm: 20_000,
  },
  selene: {
    id: 'selene', name: 'Estación Selene', short: 'Selene', systemId: 'sol', starId: 'sol', parent: 'luna', parentName: 'la Luna',
    port: 60, beaconRange: 3e9, place: 'órbita de la Luna (Sistema Solar)', tidalKm: 21_000, orbitKm: 5_000,
  },
};

export const stationDef = (id: string | null | undefined): StationDef | null => (id && STATIONS[id]) || null;

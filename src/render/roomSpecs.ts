// Dimensiones y vista de las salas de mando de las estaciones (stationRoom.ts las construye). Módulo liviano aparte:
// el modelo exterior y la escena lo usan siempre, mientras que la sala (con las tablas de las luces de área) se carga
// recién la primera vez que el piloto pasa por la escotilla.
import * as THREE from 'three';

type V = THREE.Vector3;
const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const Z = V3(0, 0, 1);

// ── Selene: sección del laboratorio (z 40,6–49,4, casco de 2,25 m) ──
export const SA = 1.5, SB = 1.85 * Math.SQRT2 - 1.5;            // caras principales a 1,5 m del eje; diagonales a 1,85 m
export const SZ0 = 41.3, SZ1 = 48.7, SL = (SZ1 - SZ0) / 7;      // siete ranuras de bastidor a lo largo del módulo
export const SZC = SZ0 + 5 * SL;                                 // centro de la consola (ranuras 4 y 5)
/** Ventanas sobre la consola (z de sus centros): el modelo exterior las pone en el mismo lugar del casco. */
export const SELENE_WINDOWS_Z = [SZC - 0.4, SZC + 0.4];
/** Las ventanas van de 0,05 a 0,75 m sobre el eje (1,55–2,25 m sobre el piso), 0,5 m de ancho. */
export const SWIN = { s0: 0.05, s1: 0.75, w: 0.5 };

// ── Umbral: sala del cubo (casco de 5,8 m) ──
export const UN = 10, UR = 5.3, UA0 = 0.31, UZ0 = 15.45, UZ1 = 18.95, UWZ = 17.38;

export interface RoomSpec {
  kind: 'sci' | 'ring';
  /** Sección (marco de la estación, plano XY), antihoraria: la cara k va del vértice k al k + 1. */
  poly: [number, number][];
  z0: number; z1: number;
  hull: number;
  /** Mirada de reposo y «arriba» del piloto (marco de la estación). */
  fwd: V; up: V;
  /** Ojo del observador (marco de la estación). */
  eye: V;
  /** Medio lado del encuadre de la sombra del sol (m): toda la sala. */
  shadowHalf: number;
}

const decagon = (): [number, number][] => Array.from({ length: UN }, (_, k) => {
  const a = UA0 + ((k - 0.5) / UN) * Math.PI * 2, rc = UR / Math.cos(Math.PI / UN);
  return [Math.cos(a) * rc, Math.sin(a) * rc] as [number, number];
});

export const ROOMS: Record<string, RoomSpec> = {
  selene: {
    kind: 'sci', poly: [[SA, -SB], [SA, SB], [SB, SA], [-SB, SA], [-SA, SB], [-SA, -SB], [-SB, -SA], [SB, -SA]],
    z0: SZ0, z1: SZ1, hull: 2.25, fwd: V3(1, 0, 0), up: V3(0, 1, 0), eye: V3(SA - 1.1, -SA + 1.62, SZC), shadowHalf: 4.5,
  },
  umbral: {
    kind: 'ring', poly: decagon(), z0: UZ0, z1: UZ1, hull: 5.8, fwd: V3(Math.cos(UA0), Math.sin(UA0), 0), up: Z.clone(),
    eye: V3(Math.cos(UA0) * (UR - 1.1), Math.sin(UA0) * (UR - 1.1), UZ0 + 1.62), shadowHalf: 7,
  },
};


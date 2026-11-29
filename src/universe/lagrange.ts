// Puntos de Lagrange colineales L1 y L2 de un par primario–secundario (un planeta y su luna, o el Sol y un planeta), para
// los depósitos de combustible. En el juego el primario va sobre rieles (no se mueve por la atracción del secundario), así
// que el equilibrio se plantea en el marco del primario que gira con el secundario, a la velocidad angular de su órbita:
//   L1 (entre los dos):    ω²·r = μ₁/r² − μ₂/(d − r)²
//   L2 (más allá):         ω²·r = μ₁/r² + μ₂/(r − d)²
// con ω² = μ_órbita/d³. La marea del Sol (para los pares planeta–luna) queda afuera. El equilibrio es inestable: un objeto
// suelto se aleja en días o semanas. Los depósitos mantienen la posición con sus propulsores (lo declara el juego); la
// nave que se acerca siente la gravedad real.
import type { Vec3 } from '../core/vec3.ts';
import { add, sub, scale } from '../core/vec3.ts';

export type LPoint = 1 | 2;

/** Distancia del primario al punto, como fracción de la distancia primario–secundario. */
export function lagrangeRatio(mu1: number, mu2: number, point: LPoint, muOrbit = mu1 + mu2): number {
  // en unidades de d = 1: ω² = μ_órbita
  const f = (x: number) => point === 1 ? muOrbit * x - mu1 / (x * x) + mu2 / ((1 - x) * (1 - x)) : muOrbit * x - mu1 / (x * x) - mu2 / ((x - 1) * (x - 1));
  let lo = point === 1 ? 0.3 : 1 + 1e-9, hi = point === 1 ? 1 - 1e-9 : 1.7;
  // f crece con x en los dos intervalos
  for (let k = 0; k < 80; k++) { const m = 0.5 * (lo + hi); if (f(m) < 0) lo = m; else hi = m; }
  return 0.5 * (lo + hi);
}

/** Estado absoluto del punto a partir de los estados del primario y del secundario. */
export function lagrangeState(p: { r: Vec3; v: Vec3 }, s: { r: Vec3; v: Vec3 }, mu1: number, mu2: number, point: LPoint): { r: Vec3; v: Vec3 } {
  const d = sub(s.r, p.r), dv = sub(s.v, p.v);
  const k = lagrangeRatio(mu1, mu2, point);
  return { r: add(p.r, scale(d, k)), v: add(p.v, scale(dv, k)) };
}

/** Distancia del punto al secundario (m). */
export const lagrangeOffset = (d: number, mu1: number, mu2: number, point: LPoint) => Math.abs(1 - lagrangeRatio(mu1, mu2, point)) * d;

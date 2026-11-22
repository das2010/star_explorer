// Problema de Lambert (una revolución), variables universales (Bate–Mueller–White / Curtis, alg. 5.2).
import type { Vec3 } from '../core/vec3.ts';
import { len, dot, cross, sub, scale } from '../core/vec3.ts';

function stumpC(z: number): number {
  if (z > 1e-8) return (1 - Math.cos(Math.sqrt(z))) / z;
  if (z < -1e-8) return (Math.cosh(Math.sqrt(-z)) - 1) / -z;
  return 0.5 - z / 24;
}
function stumpS(z: number): number {
  if (z > 1e-8) { const s = Math.sqrt(z); return (s - Math.sin(s)) / (s * s * s); }
  if (z < -1e-8) { const s = Math.sqrt(-z); return (Math.sinh(s) - s) / (s * s * s); }
  return 1 / 6 - z / 120;
}

/**
 * Velocidades en r1 y r2 de la cónica que une r1→r2 en el tiempo tof.
 * `normal`: sentido de giro deseado (momento angular aproximado); elige entre el arco corto y el largo.
 */
export function lambert(r1v: Vec3, r2v: Vec3, tof: number, mu: number, normal: Vec3): { v1: Vec3; v2: Vec3 } | null {
  const r1 = len(r1v), r2 = len(r2v);
  if (tof <= 0 || r1 === 0 || r2 === 0) return null;
  let dth = Math.acos(Math.max(-1, Math.min(1, dot(r1v, r2v) / (r1 * r2))));
  if (dot(cross(r1v, r2v), normal) < 0) dth = 2 * Math.PI - dth;
  if (Math.abs(1 - Math.cos(dth)) < 1e-10) return null; // geometría degenerada (0° o 360°)
  const A = Math.sin(dth) * Math.sqrt((r1 * r2) / (1 - Math.cos(dth)));
  if (Math.abs(A) < 1e-9) return null;
  const y = (z: number) => r1 + r2 + (A * (z * stumpS(z) - 1)) / Math.sqrt(stumpC(z));
  const F = (z: number) => {
    const yz = y(z);
    if (yz < 0) return NaN;
    return Math.pow(yz / stumpC(z), 1.5) * stumpS(z) + A * Math.sqrt(yz) - Math.sqrt(mu) * tof;
  };
  // F crece con z en una revolución: muestrear hasta el cambio de signo y bisecar
  const zMax = 4 * Math.PI * Math.PI - 1e-6;
  let lo = NaN, hi = NaN, fPrev = NaN, zPrev = NaN;
  const n = 600;
  for (let i = 0; i <= n; i++) {
    const z = -60 + (zMax + 60) * (i / n);
    const f = F(z);
    if (!Number.isFinite(f)) continue;
    if (Number.isFinite(fPrev) && fPrev <= 0 && f > 0) { lo = zPrev; hi = z; break; }
    fPrev = f; zPrev = z;
  }
  if (!Number.isFinite(lo)) return null;
  for (let k = 0; k < 100; k++) {
    const m = 0.5 * (lo + hi);
    const f = F(m);
    if (!Number.isFinite(f) || f <= 0) lo = m; else hi = m;
  }
  const z = 0.5 * (lo + hi);
  const yz = y(z);
  const f = 1 - yz / r1, g = A * Math.sqrt(yz / mu), gd = 1 - yz / r2;
  const v1 = scale(sub(r2v, scale(r1v, f)), 1 / g);
  const v2 = scale(sub(scale(r2v, gd), r1v), 1 / g);
  return { v1, v2 };
}

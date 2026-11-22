// Álgebra lineal mínima para el EKF (matrices densas fila-mayor en Float64Array).
export type Mat = { n: number; m: number; d: Float64Array };
export const mat = (n: number, m: number, d?: ArrayLike<number>): Mat => ({ n, m, d: d ? Float64Array.from(d) : new Float64Array(n * m) });
export const eye = (n: number, s = 1): Mat => { const M = mat(n, n); for (let i = 0; i < n; i++) M.d[i * n + i] = s; return M; };
export const get = (A: Mat, i: number, j: number) => A.d[i * A.m + j];
export const set = (A: Mat, i: number, j: number, v: number) => { A.d[i * A.m + j] = v; };
export function mul(A: Mat, B: Mat): Mat {
  const C = mat(A.n, B.m);
  for (let i = 0; i < A.n; i++) for (let k = 0; k < A.m; k++) {
    const a = A.d[i * A.m + k];
    if (a === 0) continue;
    for (let j = 0; j < B.m; j++) C.d[i * B.m + j] += a * B.d[k * B.m + j];
  }
  return C;
}
export function T(A: Mat): Mat { const C = mat(A.m, A.n); for (let i = 0; i < A.n; i++) for (let j = 0; j < A.m; j++) C.d[j * A.n + i] = A.d[i * A.m + j]; return C; }
export function addM(A: Mat, B: Mat, s = 1): Mat { const C = mat(A.n, A.m); for (let i = 0; i < A.d.length; i++) C.d[i] = A.d[i] + s * B.d[i]; return C; }
/** Inversa por Gauss-Jordan (matrices pequeñas). */
export function inv(A: Mat): Mat {
  const n = A.n, M = Float64Array.from(A.d), I = eye(n).d;
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r * n + c]) > Math.abs(M[p * n + c])) p = r;
    if (Math.abs(M[p * n + c]) < 1e-300) throw new Error('Matriz singular');
    if (p !== c) for (let j = 0; j < n; j++) { [M[c * n + j], M[p * n + j]] = [M[p * n + j], M[c * n + j]]; [I[c * n + j], I[p * n + j]] = [I[p * n + j], I[c * n + j]]; }
    const piv = M[c * n + c];
    for (let j = 0; j < n; j++) { M[c * n + j] /= piv; I[c * n + j] /= piv; }
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r * n + c];
      if (f === 0) continue;
      for (let j = 0; j < n; j++) { M[r * n + j] -= f * M[c * n + j]; I[r * n + j] -= f * I[c * n + j]; }
    }
  }
  return { n, m: n, d: I };
}
export const symmetrize = (A: Mat): Mat => { const C = mat(A.n, A.n); for (let i = 0; i < A.n; i++) for (let j = 0; j < A.n; j++) C.d[i * A.n + j] = 0.5 * (A.d[i * A.n + j] + A.d[j * A.n + i]); return C; };

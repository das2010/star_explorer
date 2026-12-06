// Integradores numéricos genéricos sobre vectores de estado (Float64Array).
export type Deriv = (t: number, y: Float64Array, out: Float64Array) => void;

/** Paso RK4 clásico (para fases con empuje, paso fijo corto). */
export function rk4Step(f: Deriv, t: number, y: Float64Array, h: number): Float64Array {
  const n = y.length;
  const k1 = new Float64Array(n), k2 = new Float64Array(n), k3 = new Float64Array(n), k4 = new Float64Array(n);
  const tmp = new Float64Array(n);
  f(t, y, k1);
  for (let i = 0; i < n; i++) tmp[i] = y[i] + (h / 2) * k1[i];
  f(t + h / 2, tmp, k2);
  for (let i = 0; i < n; i++) tmp[i] = y[i] + (h / 2) * k2[i];
  f(t + h / 2, tmp, k3);
  for (let i = 0; i < n; i++) tmp[i] = y[i] + h * k3[i];
  f(t + h, tmp, k4);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = y[i] + (h / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
  return out;
}

// Coeficientes de Dormand–Prince 5(4)
const c2 = 1 / 5, c3 = 3 / 10, c4 = 4 / 5, c5 = 8 / 9;
const a21 = 1 / 5;
const a31 = 3 / 40, a32 = 9 / 40;
const a41 = 44 / 45, a42 = -56 / 15, a43 = 32 / 9;
const a51 = 19372 / 6561, a52 = -25360 / 2187, a53 = 64448 / 6561, a54 = -212 / 729;
const a61 = 9017 / 3168, a62 = -355 / 33, a63 = 46732 / 5247, a64 = 49 / 176, a65 = -5103 / 18656;
const b1 = 35 / 384, b3 = 500 / 1113, b4 = 125 / 192, b5 = -2187 / 6784, b6 = 11 / 84;
const e1 = 71 / 57600, e3 = -71 / 16695, e4 = 71 / 1920, e5 = -17253 / 339200, e6 = 22 / 525, e7 = -1 / 40;

export interface Dopri5Result { y: Float64Array; err: number }

/** Un intento de paso DOPRI5. err = norma escalada del error local (≤1 aceptable). */
export function dopri5Attempt(f: Deriv, t: number, y: Float64Array, h: number, atol: Float64Array | number, rtol: number): Dopri5Result {
  const n = y.length;
  const k1 = new Float64Array(n), k2 = new Float64Array(n), k3 = new Float64Array(n), k4 = new Float64Array(n);
  const k5 = new Float64Array(n), k6 = new Float64Array(n), k7 = new Float64Array(n);
  const tmp = new Float64Array(n);
  f(t, y, k1);
  for (let i = 0; i < n; i++) tmp[i] = y[i] + h * a21 * k1[i];
  f(t + c2 * h, tmp, k2);
  for (let i = 0; i < n; i++) tmp[i] = y[i] + h * (a31 * k1[i] + a32 * k2[i]);
  f(t + c3 * h, tmp, k3);
  for (let i = 0; i < n; i++) tmp[i] = y[i] + h * (a41 * k1[i] + a42 * k2[i] + a43 * k3[i]);
  f(t + c4 * h, tmp, k4);
  for (let i = 0; i < n; i++) tmp[i] = y[i] + h * (a51 * k1[i] + a52 * k2[i] + a53 * k3[i] + a54 * k4[i]);
  f(t + c5 * h, tmp, k5);
  for (let i = 0; i < n; i++) tmp[i] = y[i] + h * (a61 * k1[i] + a62 * k2[i] + a63 * k3[i] + a64 * k4[i] + a65 * k5[i]);
  f(t + h, tmp, k6);
  const yn = new Float64Array(n);
  for (let i = 0; i < n; i++) yn[i] = y[i] + h * (b1 * k1[i] + b3 * k3[i] + b4 * k4[i] + b5 * k5[i] + b6 * k6[i]);
  f(t + h, yn, k7);
  let errSq = 0;
  for (let i = 0; i < n; i++) {
    const ei = h * (e1 * k1[i] + e3 * k3[i] + e4 * k4[i] + e5 * k5[i] + e6 * k6[i] + e7 * k7[i]);
    const at = typeof atol === 'number' ? atol : atol[i];
    const sc = at + rtol * Math.max(Math.abs(y[i]), Math.abs(yn[i]));
    errSq += (ei / sc) * (ei / sc);
  }
  return { y: yn, err: Math.sqrt(errSq / n) };
}

/**
 * Integra de t0 a t1 con DOPRI5 adaptativo. hInit sugiere el primer paso; hMax lo limita.
 * Devuelve el estado final y el último paso aceptado (para reusar como sugerencia). Un paso que ya está en hMin se
 * acepta aunque su error pase la tolerancia (si no, el control de paso se trabaría): `forced` cuenta esos pasos y
 * `errMax` es el mayor error escalado aceptado (≤ 1 si todo quedó dentro de la tolerancia). Antes se aceptaban en
 * silencio: un periastro rasante o un cruce de esfera podía salir de la tolerancia sin que nada lo indicara.
 */
export function dopri5Integrate(
  f: Deriv, t0: number, y0: Float64Array, t1: number,
  opts: { atol: Float64Array | number; rtol: number; hInit: number; hMax: number; hMin?: number; maxSteps?: number },
): { y: Float64Array; h: number; steps: number; forced: number; errMax: number } {
  let t = t0, y = y0, h = Math.min(opts.hInit, opts.hMax, t1 - t0);
  const hMin = opts.hMin ?? 1e-6;
  const maxSteps = opts.maxSteps ?? 200_000;
  let steps = 0, forced = 0, errMax = 0;
  if (t1 <= t0) return { y: y0, h: opts.hInit, steps, forced, errMax };
  let lastH = h;
  while (t < t1 && steps < maxSteps) {
    if (t + h > t1) h = t1 - t;
    const res = dopri5Attempt(f, t, y, h, opts.atol, opts.rtol);
    steps++;
    if (res.err <= 1 || h <= hMin) {
      if (res.err > 1) forced++;
      if (res.err > errMax) errMax = res.err;
      t += h; y = res.y; lastH = h;
      const fac = res.err > 0 ? Math.min(5, Math.max(0.2, 0.9 * Math.pow(res.err, -0.2))) : 5;
      h = Math.min(opts.hMax, h * fac);
    } else {
      h = Math.max(hMin, h * Math.max(0.1, 0.9 * Math.pow(res.err, -0.25)));
    }
  }
  return { y, h: lastH, steps, forced, errMax };
}

// DOPRI5: los pasos aceptados en el mínimo fuera de la tolerancia se cuentan (antes pasaban en silencio).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dopri5Integrate } from '../src/physics/integrators.ts';
import type { Deriv } from '../src/physics/integrators.ts';

test('DOPRI5: un problema que pide pasos menores que hMin fuerza pasos y lo informa; uno normal, no', () => {
  // y' = −λ·y: el método explícito es estable con h·λ < 3,3. Con λ = 10⁶ haría falta h < 3 µs y el mínimo es 1 ms
  const stiff = (lam: number): Deriv => (_t, y, o) => { o[0] = -lam * y[0]; };
  const opts = { atol: 1e-9, rtol: 1e-10, hInit: 0.1, hMax: 1, hMin: 1e-3, maxSteps: 1e5 };
  const bad = dopri5Integrate(stiff(1e6), 0, Float64Array.from([1]), 0.01, opts);
  assert.ok(bad.forced > 0, `pasos forzados: ${bad.forced}`);
  assert.ok(bad.errMax > 1);
  const ok = dopri5Integrate(stiff(1), 0, Float64Array.from([1]), 2, opts);
  assert.equal(ok.forced, 0);
  assert.ok(ok.errMax <= 1);
  assert.ok(Math.abs(ok.y[0] - Math.exp(-2)) < 1e-8);
});

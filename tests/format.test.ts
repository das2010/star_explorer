import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fmtKm } from '../src/sim/simulation.ts';
import { fmt, LY } from '../src/core/units.ts';

/** `fmtKm` usa los formateadores compartidos: la salida es idéntica a la de un `Intl.NumberFormat` nuevo por llamada. */
test('fmtKm: mismos decimales y separadores que antes en todos los rangos', () => {
  const old = (m: number) => {
    const g = (x: number, d = 0) => new Intl.NumberFormat('es-AR', { maximumFractionDigits: d, minimumFractionDigits: d }).format(x);
    const a = Math.abs(m);
    if (a < 1000) return `${g(m, a < 10 ? 1 : 0)} m`;
    if (a < 1e9) return `${g(m / 1e3, a < 1e4 ? 1 : 0)} km`;
    if (a < 0.05 * 1.495978707e11) return `${g(m / 1e9, 2)} M km`;
    return `${g(m / 1.495978707e11, 3)} UA`;
  };
  for (const m of [0, 5, 9.99, 999, 1000, 1234, 15000, 2.5e8, 1e9, 1e10, 3.22 * LY]) assert.equal(fmtKm(m), old(m), `${m} m`);
  assert.equal(fmtKm(NaN), '—');
  assert.equal(fmtKm(Infinity), '—');
  assert.equal(fmt(1234.5, 2), '1.234,50');
});

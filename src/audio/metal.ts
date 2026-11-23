// Sonidos de la estructura de la nave bajo carga, por síntesis modal. Una estructura grande (vigas, mamparos, paneles
// remachados, juntas) tiene muchísimos modos de vibración, densos y MUY amortiguados por las uniones: cada golpecito se
// apaga en milésimas de segundo. Por eso cruje y no suena como una campana (pocos modos aislados que quedan sonando).
// Lo que cambia de un sonido a otro es cómo se excita:
//  · groan (torsión): piezas grandes que se tuercen con fricción a tirones (stick-slip) de 8–30 Hz, más el roce
//    continuo; la tensión cambia y los modos se corren. Grave, áspero y largo.
//  · creak (crujido): el mismo mecanismo más rápido (20–60 Hz) en piezas medianas: el «crrrk» de una junta.
//  · pop (expansión o contracción térmica): un panel que salta: un «tac» seco, corto, sin campanilla.
//  · bang (estampido): una pieza grande que se acomoda de golpe: un golpe sordo y grave con un roce breve.
//  · thunk (golpe): el sacudón de una tormenta: golpe grave, sordo, con algo de vibración del panel.
// Todo se genera como muestras (pocas por tipo, reutilizadas con otra velocidad de reproducción), sin dependencias.

export type MetalKind = 'groan' | 'creak' | 'pop' | 'bang' | 'thunk';

interface Mode { f: number; tau: number; a: number }

/** Modos densos: n frecuencias repartidas al azar (en escala logarítmica) entre fLo y fHi, muy amortiguados. */
function denseModes(n: number, fLo: number, fHi: number, tau: number, tilt: number, r: () => number): Mode[] {
  const out: Mode[] = [];
  for (let i = 0; i < n; i++) {
    const u = r(), f = fLo * Math.pow(fHi / fLo, u);
    out.push({ f, tau: tau * (0.5 + r()) * Math.pow(fLo / f, 0.35), a: Math.pow(fLo / f, tilt) * (0.4 + 0.8 * r()) });
  }
  return out;
}

/** Banco de resonadores excitado por `x`; `bend(t)` multiplica las frecuencias (la tensión cambia mientras suena). */
function resonate(x: Float32Array, sr: number, modes: Mode[], bend?: (t: number) => number): Float32Array {
  const y = new Float32Array(x.length);
  for (const m of modes) {
    if (m.f >= sr * 0.45) continue;
    const rr = Math.exp(-1 / (m.tau * sr)), c2 = rr * rr, g = (1 - rr) * m.a;   // ganancia ~ ancho de banda: modos anchos, mismo peso
    let c1 = 2 * rr * Math.cos((2 * Math.PI * m.f) / sr), y1 = 0, y2 = 0;
    for (let n = 0; n < x.length; n++) {
      if (bend && (n & 63) === 0) c1 = 2 * rr * Math.cos((2 * Math.PI * m.f * bend(n / sr)) / sr);
      const v = x[n] * g + c1 * y1 - c2 * y2;
      y2 = y1; y1 = v; y[n] += v;
    }
  }
  return y;
}

/** Normaliza, agrega una saturación leve (la aspereza de piezas que rozan) y un paso bajo de un polo. */
function finish(y: Float32Array, sr: number, lpHz: number): Float32Array {
  let lp = 0; const a = Math.exp((-2 * Math.PI * lpHz) / sr);
  for (let n = 0; n < y.length; n++) { lp = a * lp + (1 - a) * y[n]; y[n] = lp; }
  let peak = 1e-9; for (let n = 0; n < y.length; n++) peak = Math.max(peak, Math.abs(y[n]));
  const k = 2.2, t = Math.tanh(k);
  for (let n = 0; n < y.length; n++) y[n] = (Math.tanh((y[n] / peak) * k) / t) * 0.9;
  // borde suave al final (sin clic)
  const nf = Math.min(y.length, Math.floor(0.02 * sr));
  for (let i = 0; i < nf; i++) y[y.length - 1 - i] *= i / nf;
  return y;
}

/** Fricción a tirones: cada tirón es una ráfaga breve de ruido (el roce no es un punto) con amplitud que sigue env. */
function stickSlip(x: Float32Array, sr: number, rate: (t: number) => number, env: (t: number) => number, jitter: number, burstMs: number, r: () => number) {
  let t = 0;
  const dur = x.length / sr, nb = Math.max(2, Math.floor((burstMs / 1000) * sr));
  while (t < dur) {
    const n = Math.floor(t * sr), a = env(t) * (0.35 + 0.65 * r());
    for (let k = 0; k < nb && n + k < x.length; k++) x[n + k] += a * (r() * 2 - 1) * Math.exp(-k / (nb * 0.35));
    t += (1 / Math.max(1, rate(t))) * (1 + (r() - 0.5) * 2 * jitter);
  }
}

/** Roce continuo: ruido de banda ancha que sigue env (la textura entre tirones). */
function friction(x: Float32Array, sr: number, env: (t: number) => number, level: number, r: () => number) {
  for (let n = 0; n < x.length; n++) x[n] += (r() * 2 - 1) * level * env(n / sr);
}

const fade = (t: number, dur: number, att: number, rel: number) => Math.min(1, t / att) * Math.min(1, Math.max(0, (dur - t) / rel));

export function synthMetal(kind: MetalKind, sr: number, r: () => number = Math.random): Float32Array {
  switch (kind) {
    case 'groan': {
      const dur = 1.4 + r() * 2.2, x = new Float32Array(Math.floor(dur * sr));
      const r0 = 7 + r() * 6, r1 = 14 + r() * 16, ph = r() * 6.28;
      const env = (t: number) => fade(t, dur, 0.3, 0.6) * (0.65 + 0.35 * Math.sin(t * 2.7 + ph));
      stickSlip(x, sr, t => r0 + (r1 - r0) * Math.sin(Math.PI * t / dur), env, 0.35, 3, r);
      friction(x, sr, env, 0.18, r);
      const bend = 0.04 + r() * 0.06, dir = r() < 0.5 ? 1 : -1;
      return finish(resonate(x, sr, denseModes(56, 45 + r() * 30, 1800, 0.012, 0.3, r), t => 1 + dir * bend * Math.sin(Math.PI * t / dur * 0.8)), sr, 1600);
    }
    case 'creak': {
      const dur = 0.3 + r() * 0.8, x = new Float32Array(Math.floor(dur * sr));
      const r0 = 20 + r() * 25, r1 = r0 * (0.6 + r() * 1.0);
      const env = (t: number) => fade(t, dur, 0.04, 0.15);
      stickSlip(x, sr, t => r0 + (r1 - r0) * (t / dur), env, 0.2, 1.5, r);
      friction(x, sr, env, 0.08, r);
      return finish(resonate(x, sr, denseModes(56, 120 + r() * 80, 3500, 0.006, 0.2, r), t => 1 - 0.04 * (t / dur)), sr, 3200);
    }
    case 'pop': {
      // un panel que salta por la dilatación: un «tac» seco (golpe breve de ruido en modos muy amortiguados)
      const dur = 0.25 + r() * 0.15, x = new Float32Array(Math.floor(dur * sr));
      const nb = Math.floor(0.0015 * sr);
      for (let k = 0; k < nb; k++) x[k] = (r() * 2 - 1) * (1 - k / nb);
      if (r() < 0.35) { const n0 = Math.floor((0.02 + r() * 0.06) * sr); for (let k = 0; k < nb; k++) x[n0 + k] += 0.4 * (r() * 2 - 1) * (1 - k / nb); }   // a veces un segundo tac
      return finish(resonate(x, sr, denseModes(56, 220 + r() * 250, 5000, 0.004 + r() * 0.004, 0.12, r)), sr, 5000);
    }
    case 'bang': {
      const dur = 0.8 + r() * 0.5, x = new Float32Array(Math.floor(dur * sr));
      const nb = Math.floor(0.025 * sr);
      for (let k = 0; k < nb; k++) x[k] = (r() * 2 - 1) * Math.exp(-k / (nb * 0.3));
      // la pieza se asienta: un roce breve después del golpe
      friction(x, sr, t => (t > 0.01 && t < 0.25 ? Math.exp(-(t - 0.01) / 0.07) : 0), 0.25, r);
      return finish(resonate(x, sr, denseModes(56, 40 + r() * 30, 1500, 0.02, 0.3, r)), sr, 1400);
    }
    case 'thunk': {
      const dur = 0.7 + r() * 0.4, x = new Float32Array(Math.floor(dur * sr));
      const nb = Math.floor(0.03 * sr);
      for (let k = 0; k < nb; k++) x[k] = (r() * 2 - 1) * Math.exp(-k / (nb * 0.25));
      return finish(resonate(x, sr, denseModes(56, 30 + r() * 20, 1100, 0.018, 0.35, r)), sr, 1000);
    }
  }
}

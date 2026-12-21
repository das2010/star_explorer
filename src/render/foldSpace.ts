// Deformación del cielo mientras se pliega el espacio (ficción del motor, como el motor mismo; ver warpFold.ts).
// Todo se calcula con t = tan(θ/2), θ = ángulo desde la proa: ahí cada efecto es una cuenta corta y con inversa exacta.
//  · Aberración con rapidez η: t' = t·e^−η (la fórmula relativista), con su factor Doppler D = γ(1 + β cos θ).
//    En la formación junta el cielo en una esfera adelante.
//  · Lentes en los dos polos de la burbuja (tránsito): t' = (t + √(t² + 4T²))/2 a proa, y lo mismo con 1/t a popa. Cada
//    una deja una sombra de radio T rodeada por su anillo: contracción adelante y horizonte atrás.
//  · Pliegues: ondas del espacio en todas las direcciones (el gradiente de un potencial suave), que corren alrededor de
//    la nave y hacia popa. Son lo que hace que la deformación envuelva y no quede sólo adelante.
//  · Flujo: las estrellas pasan de proa a popa sin fin. Su altura sobre el eje avanza y da la vuelta escondida en las
//    sombras de los polos; como en una esfera esa altura es uniforme, la densidad del campo no cambia.
//  · Vista externa: la lente está centrada en la burbuja (eje cámara → nave). El fondo se curva a su alrededor y adentro
//    de su contorno se ve la imagen secundaria, dada vuelta, como a través de una esfera de vidrio.
// Lo comparten el cielo de fondo (sky.ts, la inversa: de lo que se ve al cubo), las estrellas (la directa, en el vértice),
// la envoltura (warpFold.ts) y los astros (foldDir, en TypeScript).
import * as THREE from 'three';

/** Uniformes compartidos (los mismos objetos en todos los materiales: se actualizan una vez por cuadro). */
export const FOLD_U = {
  uFoldOn: { value: 0 },                               // 1 = hay algo que deformar
  uFoldAxis: { value: new THREE.Vector3(1, 0, 0) },   // proa, en el marco de la escena
  uFoldEta: { value: 0 },                              // rapidez de la aberración
  uFoldTwist: { value: 0 },                            // rad de giro junto al borde de la esfera (acotado)
  uFoldRipple: { value: 0 },                           // rad de amplitud de las ondas de la formación
  uFoldTime: { value: 0 },
  uFoldDim: { value: 0 },                              // 0…1: cuánto se oscurece el fondo difuso
  uFoldDimIn: { value: 0.5 },                          // parte de ese oscurecimiento que toca dentro de la esfera
  uFoldLimb: { value: 0.48 },                          // rad: borde de la esfera (de 0,48 a π cuando envuelve la nave)
  uFoldFore: { value: 0 }, uFoldAft: { value: 0 },     // T de las lentes de proa y de popa
  uFoldWave: { value: 0 },                             // amplitud de los pliegues
  uFoldFlow: { value: 0 },                             // 0…1: avance de las estrellas hacia popa (da la vuelta)
  uFoldPhase: { value: 0 }, uFoldSlide: { value: 0 },  // flujo del cielo: fase 0…1 y su rapidez máxima
  uFoldExtAxis: { value: new THREE.Vector3(1, 0, 0) }, // vista externa: dirección cámara → nave
  uFoldExt: { value: 0 },                              // T de la lente de la burbuja vista desde afuera (0 = desde adentro)
};

/** Direcciones y pesos de los pliegues (el cuarto corre a lo largo de la nave, hacia popa). */
const WAVES: [number, number, number, number, number][] = [   // kx, ky, kz, ω, peso
  [2.1, 3.4, -1.3, 0.9, 1], [-3.2, 1.1, 3.9, 1.3, 0.8], [1.7, -5.1, 3.3, 1.9, 0.55],
];
const AX_K = 6.5, AX_W = 2.4, AX_P = 0.6;
const f = (x: number) => x.toFixed(4);

export const FOLD_GLSL = /* glsl */`
uniform float uFoldOn, uFoldEta, uFoldTwist, uFoldRipple, uFoldTime, uFoldDim, uFoldDimIn, uFoldLimb, uFoldFore, uFoldAft, uFoldWave, uFoldFlow, uFoldPhase, uFoldSlide, uFoldExt;
uniform vec3 uFoldAxis, uFoldExtAxis;
vec3 foldPerp(vec3 a){ return normalize(abs(a.x) < 0.9 ? cross(a, vec3(1.0, 0.0, 0.0)) : cross(a, vec3(0.0, 1.0, 0.0))); }
// 0 dentro de la esfera, 1 afuera: ahí el espacio queda casi negro
float foldOutside(vec3 d2){ return smoothstep(0.96, 1.17, acos(clamp(dot(d2, uFoldAxis), -1.0, 1.0)) / uFoldLimb); }
vec3 foldRot(vec3 v, vec3 a, float ang){ float c = cos(ang), s = sin(ang); return v * c + cross(a, v) * s + a * dot(a, v) * (1.0 - c); }
// d ↔ (t = tan(θ/2), e = dirección perpendicular al eje)
float foldT(vec3 d, vec3 a, out vec3 e){
  float c = clamp(dot(d, a), -1.0, 1.0); vec3 p = d - a * c; float pl = length(p);
  e = pl > 1e-6 ? p / pl : foldPerp(a);
  return clamp(c > 0.0 ? pl / (1.0 + c) : (1.0 - c) / max(pl, 1e-6), 1e-6, 1e6);
}
vec3 foldD(float t, vec3 a, vec3 e){ float q = 1.0 / (1.0 + t * t); return a * ((1.0 - t * t) * q) + e * (2.0 * t * q); }
float foldTw(float t){ float u = (2.0 * atan(t) - 0.48) / 0.22; return uFoldTwist * exp(-u * u); }
float foldRip(float t){ float th = 2.0 * atan(t); return uFoldRipple * sin(th * 9.0 - uFoldTime * 2.6) * sin(th); }
float foldBoost(float cSrc){ return cosh(uFoldEta) * (1.0 + tanh(uFoldEta) * cSrc); }
// pliegues: corrimiento tangente en d, y en k cuánto se estira (+) o se junta (−) el espacio ahí
vec3 foldWave(vec3 d, out float k){
  vec3 o = vec3(0.0), w; float ph; k = 0.0;
${WAVES.map(([x, y, z, om, p]) => { const l = Math.hypot(x, y, z); return `  w = vec3(${f(x)}, ${f(y)}, ${f(z)}); ph = dot(w, d) - uFoldTime * ${f(om)}; o += w * (${f(p / l)} * cos(ph)); k -= ${f(p * l)} * sin(ph);`; }).join('\n')}
  ph = -${f(AX_K)} * dot(uFoldAxis, d) - uFoldTime * ${f(AX_W)}; o -= uFoldAxis * (${f(AX_P)} * cos(ph)); k -= ${f(AX_P * AX_K)} * sin(ph);
  k *= uFoldWave;
  return (o - d * dot(o, d)) * uFoldWave;
}
// lente de la burbuja vista desde afuera, inversa (adentro del contorno, la imagen secundaria)
vec3 foldExtInv(vec3 d2){
  if (uFoldExt <= 0.0) return d2;
  vec3 e; float t = foldT(d2, uFoldExtAxis, e); t -= uFoldExt * uFoldExt / t;
  return foldD(max(abs(t), 1e-6), uFoldExtAxis, t < 0.0 ? -e : e);
}
// directa: dirección real d → dirección en que se ve; D, el brillo. img = 1: la imagen secundaria de la vista externa
vec3 foldFwd(vec3 d, float img, out float D){
  D = 1.0;
  if (uFoldOn < 0.5) return d;
  vec3 a = uFoldAxis, e; float t = foldT(d, a, e);
  float c = (1.0 - t * t) / (1.0 + t * t);
  if (uFoldFlow > 0.0) {
    float u = fract((1.0 - c) * 0.5 + uFoldFlow);
    D *= smoothstep(0.0, 0.006, u) * smoothstep(1.0, 0.994, u);
    c = 1.0 - 2.0 * u; t = sqrt(max(1e-12, u / max(1e-6, 1.0 - u)));
  }
  D *= foldBoost(c);
  t *= exp(-uFoldEta);
  if (uFoldRipple > 0.0) t = tan(clamp(atan(t) + 0.5 * foldRip(t), 0.0, 1.5707));
  if (uFoldWave > 0.0) {
    vec3 q = foldD(t, a, e); float k;
    vec3 q1 = normalize(q - foldWave(q, k)); q1 = normalize(q - foldWave(q1, k));
    D *= clamp(1.0 - 0.8 * k, 0.35, 2.0);
    t = foldT(q1, a, e);
  }
  if (uFoldFore > 0.0) t = 0.5 * (t + sqrt(t * t + 4.0 * uFoldFore * uFoldFore));
  if (uFoldAft > 0.0) { float s = 1.0 / t; t = 2.0 / (s + sqrt(s * s + 4.0 * uFoldAft * uFoldAft)); }
  if (uFoldTwist != 0.0) e = foldRot(e, a, foldTw(t));
  vec3 r = foldD(t, a, e);
  if (uFoldExt > 0.0) {
    t = foldT(r, uFoldExtAxis, e);
    float q = sqrt(t * t + 4.0 * uFoldExt * uFoldExt), ti = 0.5 * (img > 0.5 ? q - t : q + t), m = pow(uFoldExt / ti, 4.0);
    D *= img > 0.5 ? min(1.0, 1.0 / max(1e-3, m - 1.0)) : min(2.0, 1.0 / max(1e-3, 1.0 - m));
    r = foldD(ti, uFoldExtAxis, img > 0.5 ? -e : e);
  }
  return r;
}
// inversa: dirección en que se ve → dirección real, con una rapidez extra s (el flujo del cielo)
vec3 foldInv(vec3 d2, float s, out float D){
  D = 1.0;
  if (uFoldOn < 0.5) return d2;
  vec3 a = uFoldAxis, e; float t = foldT(foldExtInv(d2), a, e);
  if (uFoldTwist != 0.0) e = foldRot(e, a, -foldTw(t));
  if (uFoldAft > 0.0) { float q = 1.0 / t; D *= smoothstep(1.0, 1.06, q / uFoldAft); q -= uFoldAft * uFoldAft / q; t = 1.0 / max(q, 1e-6); }
  if (uFoldFore > 0.0) { D *= smoothstep(1.0, 1.04, t / uFoldFore); t = max(t - uFoldFore * uFoldFore / t, 1e-6); }
  if (uFoldWave > 0.0) {
    vec3 q = foldD(t, a, e); float k; q = normalize(q + foldWave(q, k));
    D *= clamp(1.0 - 1.1 * k, 0.12, 2.4);   // la luz se junta en las crestas y se vacía en los valles
    t = foldT(q, a, e);
  }
  if (uFoldRipple > 0.0) t = tan(clamp(atan(t) - 0.5 * foldRip(t), 0.0, 1.5707));
  t *= exp(uFoldEta);
  D *= foldBoost((1.0 - t * t) / (1.0 + t * t));
  return foldD(t * exp(-s), a, e);
}`;

const tA = new THREE.Vector3(), tE = new THREE.Vector3(), tQ = new THREE.Vector3(), tO = new THREE.Vector3(), tK = new THREE.Vector3();
const toT = (d: THREE.Vector3, a: THREE.Vector3, e: THREE.Vector3) => {
  const c = Math.max(-1, Math.min(1, d.dot(a)));
  e.copy(d).addScaledVector(a, -c); const pl = e.length();
  if (pl > 1e-9) e.divideScalar(pl); else e.set(Math.abs(a.x) < 0.9 ? 1 : 0, Math.abs(a.x) < 0.9 ? 0 : 1, 0).cross(a).normalize();
  return Math.max(1e-9, Math.min(1e9, c > 0 ? pl / (1 + c) : (1 - c) / Math.max(pl, 1e-9)));
};
const fromT = (t: number, a: THREE.Vector3, e: THREE.Vector3, out: THREE.Vector3) => { const q = 1 / (1 + t * t); return out.copy(a).multiplyScalar((1 - t * t) * q).addScaledVector(e, 2 * t * q); };
const wave = (d: THREE.Vector3, a: THREE.Vector3, out: THREE.Vector3) => {
  const T = FOLD_U.uFoldTime.value; out.set(0, 0, 0);
  for (const [x, y, z, om, p] of WAVES) { tK.set(x, y, z); out.addScaledVector(tK, p / tK.length() * Math.cos(tK.dot(d) - T * om)); }
  out.addScaledVector(a, -AX_P * Math.cos(-AX_K * a.dot(d) - T * AX_W));
  return out.addScaledVector(d, -out.dot(d)).multiplyScalar(FOLD_U.uFoldWave.value);
};

/** Versión en TypeScript de foldFwd para los astros (sin el flujo: en tránsito no se dibujan). Deforma `d` (unitario,
 *  marco de la escena) en el lugar y devuelve el factor Doppler de la aberración (el tamaño aparente va con 1/D). */
export function foldDir(d: THREE.Vector3): number {
  const U = FOLD_U;
  if (U.uFoldOn.value < 0.5) return 1;
  const a = tA.copy(U.uFoldAxis.value), eta = U.uFoldEta.value;
  let t = toT(d, a, tE);
  const D = Math.cosh(eta) * (1 + Math.tanh(eta) * (1 - t * t) / (1 + t * t));
  t *= Math.exp(-eta);
  if (U.uFoldRipple.value > 0) { const th = 2 * Math.atan(t); t = Math.tan(Math.max(0, Math.min(1.5707, 0.5 * (th + U.uFoldRipple.value * Math.sin(th * 9 - U.uFoldTime.value * 2.6) * Math.sin(th))))); }
  if (U.uFoldWave.value > 0) {
    fromT(t, a, tE, tQ); d.copy(tQ).sub(wave(tQ, a, tO)).normalize(); d.copy(tQ.sub(wave(d, a, tO))).normalize();
    t = toT(d, a, tE);
  }
  const F = U.uFoldFore.value, A = U.uFoldAft.value, X = U.uFoldExt.value;
  if (F > 0) t = 0.5 * (t + Math.sqrt(t * t + 4 * F * F));
  if (A > 0) { const s = 1 / t; t = 2 / (s + Math.sqrt(s * s + 4 * A * A)); }
  tE.applyAxisAngle(a, U.uFoldTwist.value * Math.exp(-(((2 * Math.atan(t) - 0.48) / 0.22) ** 2)));
  fromT(t, a, tE, d);
  if (X > 0) { a.copy(U.uFoldExtAxis.value); t = toT(d, a, tE); fromT(0.5 * (t + Math.sqrt(t * t + 4 * X * X)), a, tE, d); }
  return D;
}

// Deformación del cielo mientras se pliega el espacio (ficción del motor, como el motor mismo; ver warpFold.ts).
// Es la aberración de quien se mueve a velocidad relativista a lo largo de la proa, con rapidez η: una dirección a θ del
// eje se ve a θ' con cos θ' = (cos θ + β)/(1 + β cos θ), β = tanh η, y su brillo cambia con el factor Doppler
// D = 1/(γ(1 − β cos θ')). Con η ≈ 2 casi todo el cielo, también buena parte de lo que está detrás, se junta dentro de
// una esfera de ≈ 28° adelante; afuera quedan pocas estrellas, tenues. Encima, un giro alrededor del eje (máximo en el
// borde de la esfera, donde la luz se estira en arcos) y ondas que corren hacia ella: el espacio se comprime y se retuerce.
// Los mismos uniformes los comparten el cielo de fondo (sky.ts, que necesita la inversa: de la dirección que se ve a la
// del cubo) y las estrellas (la directa, en el vértice); los astros usan la versión en TypeScript (foldDir).
import * as THREE from 'three';

/** Uniformes compartidos (los mismos objetos en todos los materiales: se actualizan una vez por cuadro). */
export const FOLD_U = {
  uFoldAxis: { value: new THREE.Vector3(1, 0, 0) },   // proa, en el marco de la escena
  uFoldEta: { value: 0 },                              // rapidez de la aberración
  uFoldTwist: { value: 0 },                            // rad de giro junto al eje
  uFoldRipple: { value: 0 },                           // rad de amplitud de las ondas
  uFoldTime: { value: 0 },
  uFoldDim: { value: 0 },                              // 0…1: cuánto se oscurece el fondo difuso (la Vía Láctea)
};

/** Giro alrededor del eje según el ángulo aparente (rad): máximo en el borde de la esfera (≈ 0,48 rad), casi nada en
 *  su centro y lejos de ella: la luz se estira en arcos alrededor del borde. */
const twistAt = (tw: number, th: number) => tw * Math.exp(-(((th - 0.48) / 0.22) ** 2));
/** Ondas que corren hacia la esfera (se anulan en el eje y atrás). */
const rippleAt = (amp: number, time: number, th: number) => amp * Math.sin(th * 9 - time * 2.6) * Math.sin(th);

export const FOLD_GLSL = /* glsl */`
uniform vec3 uFoldAxis; uniform float uFoldEta; uniform float uFoldTwist; uniform float uFoldRipple; uniform float uFoldTime; uniform float uFoldDim;
vec3 foldPerp(vec3 a){ return normalize(abs(a.x) < 0.9 ? cross(a, vec3(1.0, 0.0, 0.0)) : cross(a, vec3(0.0, 1.0, 0.0))); }
// 0 dentro de la esfera de la proa (≈ 28°), 1 afuera: ahí el espacio queda casi negro
float foldOutside(vec3 d2){ return smoothstep(0.46, 0.56, acos(clamp(dot(d2, uFoldAxis), -1.0, 1.0))); }
vec3 foldRot(vec3 v, vec3 a, float ang){ float c = cos(ang), s = sin(ang); return v * c + cross(a, v) * s + a * dot(a, v) * (1.0 - c); }
float foldRip(float th){ return uFoldRipple * sin(th * 9.0 - uFoldTime * 2.6) * sin(th); }
float foldTw(float th){ float u = (th - 0.48) / 0.22; return uFoldTwist * exp(-u * u); }
// directa: dirección real d → dirección en que se ve; D, el factor Doppler
vec3 foldFwd(vec3 d, out float D){
  D = 1.0;
  if (uFoldEta < 1e-4 && uFoldRipple < 1e-6) return d;
  vec3 a = uFoldAxis; float b = tanh(uFoldEta), g = cosh(uFoldEta);
  float c = clamp(dot(d, a), -1.0, 1.0);
  vec3 p = d - a * c; float pl = length(p); vec3 e = pl > 1e-6 ? p / pl : foldPerp(a);
  float c2 = (c + b) / (1.0 + b * c);
  D = 1.0 / (g * (1.0 - b * c2));
  float th = acos(clamp(c2, -1.0, 1.0));
  th = clamp(th + foldRip(th), 0.0, 3.14159265);
  e = foldRot(e, a, foldTw(th));
  return a * cos(th) + e * sin(th);
}
// inversa: dirección en que se ve → dirección real (las ondas, a primer orden: son chicas)
vec3 foldInv(vec3 d2, out float D){
  D = 1.0;
  if (uFoldEta < 1e-4 && uFoldRipple < 1e-6) return d2;
  vec3 a = uFoldAxis; float b = tanh(uFoldEta), g = cosh(uFoldEta);
  float c2 = clamp(dot(d2, a), -1.0, 1.0);
  vec3 p = d2 - a * c2; float pl = length(p); vec3 e = pl > 1e-6 ? p / pl : foldPerp(a);
  float th2 = acos(c2);
  e = foldRot(e, a, -foldTw(th2));
  float th = clamp(th2 - foldRip(th2), 0.0, 3.14159265);
  c2 = cos(th);
  D = 1.0 / (g * (1.0 - b * c2));
  float c = (c2 - b) / (1.0 - b * c2);
  return a * c + e * sqrt(max(0.0, 1.0 - c * c));
}`;

const tmpA = new THREE.Vector3(), tmpE = new THREE.Vector3(), tmpC = new THREE.Vector3();

/** Versión en TypeScript de foldFwd: deforma `d` (unitario, marco de la escena) en el lugar y devuelve el factor Doppler. */
export function foldDir(d: THREE.Vector3): number {
  const U = FOLD_U, eta = U.uFoldEta.value;
  if (eta < 1e-4 && U.uFoldRipple.value < 1e-6) return 1;
  const a = tmpA.copy(U.uFoldAxis.value), b = Math.tanh(eta), g = Math.cosh(eta);
  const c = Math.max(-1, Math.min(1, d.dot(a)));
  const e = tmpE.copy(d).addScaledVector(a, -c);
  if (e.lengthSq() < 1e-12) e.set(Math.abs(a.x) < 0.9 ? 1 : 0, Math.abs(a.x) < 0.9 ? 0 : 1, 0).cross(a);
  e.normalize();
  const c2 = (c + b) / (1 + b * c);
  const D = 1 / (g * (1 - b * c2));
  let th = Math.acos(Math.max(-1, Math.min(1, c2)));
  th = Math.max(0, Math.min(Math.PI, th + rippleAt(U.uFoldRipple.value, U.uFoldTime.value, th)));
  e.applyAxisAngle(a, twistAt(U.uFoldTwist.value, th));
  d.copy(a).multiplyScalar(Math.cos(th)).add(tmpC.copy(e).multiplyScalar(Math.sin(th)));
  return D;
}

// Ventanas de la cabina compartida, en el marco de los ojos del piloto (origen en los ojos, +X adelante, +Y babor,
// +Z arriba, metros). Es la copia de las esquinas de `cockpit/model.ts` (objeto W de la estructura) para que un
// exterior tome las ventanas de un único lugar: el casco por fuera tiene que abrir exactamente estas ventanas, porque
// por ellas la escena dibuja el interior (capa GLASS_LAYER). Si la cabina cambia sus ventanas, hay que cambiarlas acá
// (y, cuando la cabina deje de estar en obra, que `cockpit/model.ts` las importe de este archivo).
import * as THREE from 'three';

type V = THREE.Vector3;
const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Esquinas de las ventanas (marco de los ojos). */
export function cabinWindowCorners() {
  return {
    baseL: V3(1.15, 0.92, -0.40), baseR: V3(1.15, -0.92, -0.40),
    topL: V3(0.80, 0.82, 0.33), topR: V3(0.80, -0.82, 0.33),
    roofL: V3(-0.08, 0.70, 0.60), roofR: V3(-0.08, -0.70, 0.60),
    sideBL: V3(-0.22, 1.00, -0.30), sideBR: V3(-0.22, -1.00, -0.30),
    sillL: V3(0.95, 1.00, -0.33), sillR: V3(0.95, -1.00, -0.33),
  };
}
export type CabinWindows = ReturnType<typeof cabinWindowCorners>;

/** Las esquinas llevadas al marco de la nave: los ojos están en `eye` (en la nave, (largo/2 − 2, 0, 1,5)). */
export function cabinWindowsAt(eye: V): CabinWindows {
  const w = cabinWindowCorners();
  for (const k of Object.keys(w) as (keyof CabinWindows)[]) w[k].add(eye);
  return w;
}

/** Los vidrios como polígonos (los mismos seis de la cabina): parabrisas, techo, y dos por costado. Los triángulos
 *  laterales delanteros van con su tercer vértice repetido en la cabina; acá quedan como triángulos. */
export function cabinPanes(W: CabinWindows): V[][] {
  return [
    [W.baseR, W.baseL, W.topL, W.topR],                 // parabrisas
    [W.topR, W.topL, W.roofL, W.roofR],                 // techo
    [W.baseL, W.sillL, W.topL], [W.sillL, W.sideBL, W.roofL, W.topL],   // babor
    [W.sillR, W.baseR, W.topR], [W.sideBR, W.sillR, W.topR, W.roofR],   // estribor
  ];
}

// ── Hornero (ECM-4): cubierta de vuelo de inspiración orbitador ──
// Cinco ventanas en fila al frente (un parabrisas central de una pieza, dos en diagonal y dos laterales), facetas de un
// tronco de pirámide: el borde de abajo (a 15 cm bajo los ojos) y el de arriba (34 cm sobre los ojos) son homotéticos
// respecto de un punto 0,8 m detrás de los ojos (factor 0,82), así cada faceta es plana y el conjunto convexo. Entre
// ventana y ventana, un parante de 10 cm. Arriba, dos ventanas cenitales, cada una en su plano (techo a dos aguas apenas
// marcado), separadas por una franja de 50 cm: ahí va la consola del techo, entera entre los dos marcos. Todas
// son caras del poliedro convexo del morro: cualquier punto del casco tiene que quedar del lado de adentro.
const HORN_Q: [number, number][] = [[0.99, 0.56], [0.60, 1.06], [-0.10, 1.20]];
const HORN_C: [number, number] = [-0.8, 0], HORN_K = 0.82, HORN_Z0 = -0.15, HORN_H = 0.49, HORN_MULLION = 0.05;
/** Medio ancho de la franja opaca entre las dos ventanas cenitales. */
export const HORN_SPINE = 0.25;
/** Plano de la ventana cenital de babor: z = 0,36 + 0,27·(0,69 − x) − 0,08·(y − 0,38) (estribor, espejado). */
const hornRoofZ = (x: number, y: number) => 0.36 + 0.27 * (0.69 - x) - 0.08 * (y - 0.38);

/** Ventanas de la Hornero en el marco de los ojos: siete polígonos (cuatro esquinas cada uno, en orden):
 *  0 parabrisas central; 1 diagonal, 2 lateral y 3 cenital de babor; 4, 5 y 6, los mismos de estribor. */
export function horneroWindowCorners(): V[][] {
  const top = (q: [number, number]): [number, number] => [HORN_C[0] + HORN_K * (q[0] - HORN_C[0]), HORN_C[1] + HORN_K * (q[1] - HORN_C[1])];
  const out: V[][] = [];
  const facet = (q0: [number, number], q1: [number, number]) => {
    const t0 = top(q0), t1 = top(q1);
    const b0 = V3(q0[0], q0[1], HORN_Z0), b1 = V3(q1[0], q1[1], HORN_Z0), u0 = V3(t0[0], t0[1], HORN_Z0 + HORN_H), u1 = V3(t1[0], t1[1], HORN_Z0 + HORN_H);
    const L = Math.hypot(q1[0] - q0[0], q1[1] - q0[1]), a = HORN_MULLION / L, b = 1 - a;
    const at = (u: number, v: number) => b0.clone().lerp(b1, u).lerp(u0.clone().lerp(u1, u), v);
    return [at(a, 0), at(b, 0), at(b, 1), at(a, 1)];
  };
  const side = (q: [number, number], s: number): [number, number] => [q[0], s * q[1]];
  out.push(facet(side(HORN_Q[0], -1), HORN_Q[0]));   // parabrisas central, de estribor a babor
  for (const s of [1, -1]) {
    for (let i = 0; i < 2; i++) {
      const w = facet(side(HORN_Q[i], s), side(HORN_Q[i + 1], s));
      out.push(s > 0 ? w : [w[1], w[0], w[3], w[2]]);
    }
    // cenital
    const c = (x: number, y: number) => V3(x, s * y, hornRoofZ(x, y));
    const w = [c(0.44, HORN_SPINE), c(0.44, 0.6), c(-0.34, 0.6), c(-0.34, HORN_SPINE)];
    out.push(s > 0 ? w : [w[1], w[0], w[3], w[2]]);
  }
  return out;
}
/** Las ventanas de la Hornero llevadas al marco de la nave (ojos en `eye`). */
export function horneroWindowsAt(eye: V): V[][] {
  return horneroWindowCorners().map(p => p.map(q => q.add(eye)));
}
/** Pies del poliedro de la cabina de la Hornero (marco de los ojos; los de y ≠ 0 van a los dos lados): junto con las
 *  ventanas arman la cáscara convexa que es a la vez el morro por fuera (hornero.ts) y el casco por dentro
 *  (cockpit/horneroShell.ts). Todos quedan del lado de adentro de cada vidrio. Los de z = −1,05 bajan al piso de la
 *  cabina (por fuera quedan dentro del lomo del morro). */
export const HORNERO_FEET: [number, number, number][] = [
  [-0.4, 0, 0.62], [-0.4, 0.7, 0.58], [-0.6, 0.95, 0.38], [-1.2, 0, 0.8], [-1.2, 0.85, 0.72], [-1.2, 1.1, 0.3], [-1.2, 1.35, -0.7],
  [1.06, 0, -0.3], [1.02, 0.58, -0.35], [0.62, 1.09, -0.5], [-0.1, 1.24, -0.7],
  [1.06, 0, -1.05], [0.95, 1.15, -1.05], [-1.2, 1.35, -1.05], [-1.2, 0, -1.05],
];
/** Los pies llevados al marco de la nave (ojos en `eye`), con los dos lados. */
export function horneroFeetAt(eye: V): V[] {
  return HORNERO_FEET.flatMap(([x, y, z]) => (y ? [V3(x, y, z), V3(x, -y, z)] : [V3(x, y, z)]).map(p => p.add(eye)));
}

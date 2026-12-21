// Interfaz de servicio de cada nave: dónde están los puertos de carga de propulsante de cada tanque, por dónde se llega
// a cada uno (corredor de aproximación) y qué volúmenes no puede tocar el brazo robótico de una estación (zonas
// prohibidas). Es la única fuente de esas medidas: los modelos 3D (render/albatros.ts, hornero.ts, exterior.ts) dibujan
// los receptáculos donde dice acá, el brazo del depósito planifica con esto y tests/service.test.ts verifica que cada
// tanque tenga un puerto con su corredor libre en todos los estados de la nave.
//
// Marco de la nave (el de los tres modelos): +X proa, +Y babor, +Z arriba, metros, origen en el centro de la nave.
// radial(a) = (0, cos a, sin a), como en los modelos.
//
// Receptáculo normalizado de llenado: el mismo en todas las naves (un solo efector en el brazo). Placa de 0,46 m de
// radio con anillo guía, el acople de rotura seca en el centro y el anillo de color del fluido (azul LH₂, ocre N₂H₄).
// `p` es el centro de la cara de asiento (donde apoya la boca del efector) y `n` su normal hacia afuera: el corredor es
// el cilindro de radio CORRIDOR.radius que sale de la cara a lo largo de `n` por CORRIDOR.length; por ahí entra el
// efector en la aproximación final, así que nada de la nave (salvo el propio tanque, detrás de la cara) puede quedar
// a menos de CLEARANCE de él. En los tanques desmontables de la Albatros el puerto es la placa de agarre misma (el
// acople de LH₂ va en la placa): con la misma conexión el brazo cambia el tanque o lo llena donde está.
import type { ShipModel } from './config.ts';

export type Vec = readonly [number, number, number];
export type Fluid = 'lh2' | 'n2h4';

/** Corredor de aproximación final del efector (m): largo y radio (boca de la trampa, 0,5 m). */
export const CORRIDOR = { length: 3.0, radius: 0.5 } as const;
/** Holgura mínima entre el corredor y cualquier zona prohibida (m). */
export const CLEARANCE = 0.25;
/** Altura normal del receptáculo sobre la superficie del tanque (m): columna, placa y anillo guía. */
export const STANDOFF = 0.35;

export interface FillPort {
  id: string;
  /** Tanque que alimenta (ver ServiceInterface.tanks). */
  tank: string;
  fluid: Fluid;
  /** 'receptacle': receptáculo fijo de la nave; 'grip': placa de agarre de un tanque desmontable (se mueve con él). */
  kind: 'receptacle' | 'grip';
  p: Vec;
  n: Vec;
  /** Distancia de la cara a la superficie donde se monta (m). */
  standoff: number;
}

/** Zonas prohibidas, en el marco de la nave. `tag` dice qué es; `owner` (si lo hay) el tanque al que pertenece. */
export type KeepOut =
  | { kind: 'sphere'; c: Vec; r: number; tag: string; owner?: string }
  | { kind: 'capsule'; a: Vec; b: Vec; r: number; tag: string; owner?: string }
  /** Cilindro de eje paralelo a X: centro (y, z) de la sección, de x0 a x1 (x0 < x1). */
  | { kind: 'cylX'; y: number; z: number; x0: number; x1: number; r: number; tag: string; owner?: string }
  /** Cilindro de eje paralelo a Z: centro (x, y) de la sección, de z0 a z1 (en el marco del depósito, adonde van a
   *  parar los cilindros de la nave acoplada). */
  | { kind: 'cylZ'; x: number; y: number; z0: number; z1: number; r: number; tag: string; owner?: string }
  /** Caja alineada con los ejes de la nave: centro y medias medidas. */
  | { kind: 'box'; c: Vec; h: Vec; tag: string; owner?: string };

export interface ServiceTank { id: string; fluid: Fluid; label: string }
export interface ServiceInterface { tanks: ServiceTank[]; ports: FillPort[]; keepOut: KeepOut[] }

/** Estado de la nave que cambia lo que ocupa: alas de radiadores (Hornero) y puestos de la cuna con tanque (Albatros). */
export interface ServiceState { wings?: 'stowed' | 'deployed'; tankSlots?: readonly number[] }
/** Lo que la simulación le pide al depósito (sim/stationOps.ts): trasvases activos y el puesto de la cuna del próximo
 *  paso del cambio de tanques (null: no hay cambio en curso). */
export interface ServiceDemand { lh2: boolean; n2h4: boolean; swapSlot: number | null }
/** La nave acoplada, como la ve el brazo del depósito. */
export interface DockedShip { model: ShipModel; state: ServiceState; demand?: ServiceDemand }
/** Clave del estado (los puestos ordenados: el mismo conjunto da la misma clave). */
export const serviceStateKey = (st: ServiceState) => `${st.wings ?? ''}|${st.tankSlots ? [...st.tankSlots].sort((a, b) => a - b).join(',') : '*'}`;

// ───────────────────────────── medidas de las naves (las usan también los modelos 3D) ─────────────────────────────

/** ECL-2 Albatros (render/albatros.ts). */
export const ALB = {
  NOSE: 36,
  CORE_R: 4.75, CORE_X0: 17.95, CORE_X1: -16.0,
  RING_R: 10.5, TANK_R: 2.57, TANK_X0: 17.0, TANK_X1: -15.0,
  FRAMES: [14.0, 1.0, -12.0] as readonly number[],
  OUT_R: 13.4,
  /** Orden de los tanques: puesto p de la cuna → rayo TANK_ORDER[p] (ángulo 15° + 30°·k). */
  TANK_ORDER: [0, 6, 3, 9, 1, 7, 4, 10, 2, 8, 5, 11] as readonly number[],
  /** Agarre normalizado de los desmontables: x de la base y radio de la cara de la placa desde el eje de la nave
   *  (anillo de tanques a 10,5 m, tanque de 2,57 m, placa de 8 cm). */
  GRIP_X: 11.5, GRIP_R: 10.5 + 2.57 + 0.08,
  /** Receptáculo del tanque central: en un soporte del faldón de proa, por fuera de él, mirando a proa (por delante de
   *  los domos de los desmontables y entre las alas fijas de radiadores, que están en el plano y = 0). */
  CORE_PORT: { x: 17.15, r: 5.7, ang: 0 },
  /** Receptáculo de hidracina: en el costado de estribor del módulo de servicio (los tanques de N₂H₄ van adentro). */
  N2H4_PORT: { x: 19.6, r: 3.5, ang: Math.PI, standoff: 0.62 },
} as const;
/** Ángulo del tanque desmontable del rayo k (rad). */
export const albTankAng = (k: number) => (k / 12) * Math.PI * 2 + Math.PI / 12;

/** ECM-4 Hornero (render/hornero.ts). */
export const HOR = {
  NOSE: 16,
  HAB_R: 2.2, HAB_X0: 6.0, HAB_X1: 10.0,
  TRUSS_X0: -9.8, TRUSS_X1: 5.8, LONG_R: 1.4,
  TANK_R: 1.85, TANK_C: 2.35, TANK_X0: -8.2, TANK_X1: 4.2, DOME: 0.7,
  SPH_R: 0.72, SPH_D: 3.6,
  WING_Y: 5.25, WING_X0: -8.0, WING_X1: 2.0, SEG_W: 2.2,
  /** Anillo de pliegue: alrededor del arranque del módulo habitable, delante de los domos de los tanques (x = 5,5) y del
   *  cuadro de proa de la celosía (x = 5,8); su radio deja adentro el haz de tanques (5,2 m) visto de frente. */
  RING_X: 6.3, RING_R: 5.6, RING_TUBE: 0.4,
  ENG_D: 2.6, ENG_X0: -10.0, ENG_X1: -12.8, ENG_R: 0.85,
  /** Receptáculos de LH₂: del lado de afuera de cada tanque, delante de las alas plegadas (que llegan a x = 2). */
  LH2_PORT_X: 3.0,
  /** Las esferas de proa (x = 0) de arriba y de abajo son las de hidracina; las de los costados, las de agua. */
  N2H4_ANGS: [Math.PI / 2, Math.PI * 1.5] as readonly number[],
} as const;

/** ECV-7 Golondrina (render/exterior.ts). */
export const GOL = {
  NOSE: 15.5,
  TANK_R: 3.1, TANK_X0: 3.0, TANK_X1: -8.1, TANK_TAIL: -9.7,
  RING_X: 3.6, RING_R: 5.6, RING_TUBE: 0.42,
  /** Receptáculo de LH₂: costado de babor, entre los flejes de −3,2 y −0,4, apenas debajo del rótulo «LH₂» (que va de
   *  8° a 27° sobre la horizontal) y lejos de las líneas (arriba y abajo) y de la bandeja de cables (a 42°). */
  LH2_PORT: { x: -1.8, ang: -0.22 },
} as const;

// ───────────────────────────── construcción ─────────────────────────────

const radial = (a: number, r: number, x: number): Vec => [x, Math.cos(a) * r, Math.sin(a) * r];
const dirR = (a: number): Vec => [0, Math.cos(a), Math.sin(a)];
const ringSpheres = (x: number, R: number, r: number, n: number, tag: string): KeepOut[] =>
  Array.from({ length: n }, (_, i) => ({ kind: 'sphere' as const, c: radial((i / n) * Math.PI * 2, R, x), r, tag }));

function albatros(st: ServiceState): ServiceInterface {
  const A = ALB, tanks: ServiceTank[] = [], ports: FillPort[] = [], keepOut: KeepOut[] = [];
  const present = new Set(st.tankSlots ?? A.TANK_ORDER.map((_, i) => i));
  // tanques desmontables: el puerto es la placa de agarre, hacia afuera, en el extremo de proa
  for (let slot = 0; slot < 12; slot++) {
    const k = A.TANK_ORDER[slot], a = albTankAng(k), id = `slot:${slot}`;
    tanks.push({ id, fluid: 'lh2', label: `T-${String(k + 1).padStart(2, '0')}` });
    if (!present.has(slot)) continue;
    ports.push({ id: `${id}:grip`, tank: id, fluid: 'lh2', kind: 'grip', p: radial(a, A.GRIP_R, A.GRIP_X), n: dirR(a), standoff: 0.08 });
    const cy = Math.cos(a) * A.RING_R, cz = Math.sin(a) * A.RING_R;
    keepOut.push({ kind: 'capsule', a: [A.TANK_X1 + A.TANK_R, cy, cz], b: [A.TANK_X0 - A.TANK_R, cy, cz], r: A.TANK_R + 0.03, tag: `tanque ${id}`, owner: id });
  }
  // tanque central y su receptáculo
  tanks.push({ id: 'core', fluid: 'lh2', label: 'central' });
  { const c = A.CORE_PORT; ports.push({ id: 'core:lh2', tank: 'core', fluid: 'lh2', kind: 'receptacle', p: radial(c.ang, c.r, c.x), n: [1, 0, 0], standoff: STANDOFF }); }
  keepOut.push({ kind: 'cylX', y: 0, z: 0, x0: A.CORE_X1 - 0.6, x1: A.TANK_X0, r: A.CORE_R + 0.15, tag: 'tanque central y faldones', owner: 'core' });
  keepOut.push({ kind: 'cylX', y: 0, z: 0, x0: A.TANK_X0, x1: 17.5, r: A.CORE_R, tag: 'domo de proa del central', owner: 'core' });
  keepOut.push({ kind: 'cylX', y: 0, z: 0, x0: 17.5, x1: A.CORE_X0, r: 3.7, tag: 'domo de proa del central', owner: 'core' });
  // hidracina (tanques internos del módulo de servicio)
  tanks.push({ id: 'n2h4', fluid: 'n2h4', label: 'hidracina' });
  { const c = A.N2H4_PORT; ports.push({ id: 'n2h4', tank: 'n2h4', fluid: 'n2h4', kind: 'receptacle', p: radial(c.ang, c.r, c.x), n: dirR(c.ang), standoff: c.standoff }); }
  // proa: mamparo, módulo de servicio, habitáculo con sus radiadores adosados, adaptador de acople
  keepOut.push({ kind: 'cylX', y: 0, z: 0, x0: 17.95, x1: 22.6, r: 3.2, tag: 'módulo de servicio', owner: 'n2h4' });
  keepOut.push({ kind: 'cylX', y: 0, z: 0, x0: 22.1, x1: 31.0, r: 3.55, tag: 'habitáculo y radiadores de cabina' });
  keepOut.push({ kind: 'cylX', y: 0, z: 0, x0: 31.0, x1: A.NOSE + 0.3, r: 3.0, tag: 'proa y adaptador de acople' });
  for (let k = 0; k < 4; k++) keepOut.push({ kind: 'sphere', c: radial(k * Math.PI / 2 + Math.PI / 4, 2.9, 20.3), r: 0.7, tag: 'RCS de proa' });
  for (const s of [1, -1]) keepOut.push({ kind: 'box', c: [23.1, 0.3, s * 23.5], h: [4.7, 0.7, 20.2], tag: 'ala fija de radiadores' });
  // cuna: rayos y accesorios de los tres cuadros, largueros exteriores, reflectores en mástil
  for (const x of A.FRAMES) for (let k = 0; k < 12; k++) { const a = (k / 12) * Math.PI * 2;
    keepOut.push({ kind: 'capsule', a: radial(a, A.CORE_R + 0.2, x), b: radial(a, A.OUT_R, x), r: 0.28, tag: 'rayo de la cuna' }); }
  for (let k = 0; k < 12; k++) { const a = (k / 12) * Math.PI * 2;
    keepOut.push({ kind: 'capsule', a: radial(a, A.OUT_R + 0.45, A.FRAMES[0] + 0.25), b: radial(a, A.OUT_R + 0.45, A.FRAMES[2] - 0.25), r: 0.6, tag: 'larguero exterior' }); }
  for (const deg of [0, 90, 180, 270]) { const a = deg * Math.PI / 180;
    keepOut.push({ kind: 'capsule', a: radial(a, A.OUT_R, A.FRAMES[0]), b: radial(a, A.OUT_R + 2.6, A.FRAMES[0] + 0.2), r: 0.3, tag: 'reflector de la cuna' }); }
  // popa: colector, anillo de pliegue, RCS de popa, escudo, reactores y toberas
  keepOut.push({ kind: 'cylX', y: 0, z: 0, x0: -16.8, x1: -14.8, r: 6.6, tag: 'colector de LH₂' });
  keepOut.push(...ringSpheres(-16.0, 12.0, 0.9, 32, 'anillo de pliegue'));
  for (let k = 0; k < 4; k++) keepOut.push({ kind: 'sphere', c: radial(k * Math.PI / 2, A.OUT_R + 0.1, A.FRAMES[2]), r: 0.7, tag: 'RCS de popa' });
  keepOut.push({ kind: 'cylX', y: 0, z: 0, x0: -37.0, x1: -16.6, r: 6.4, tag: 'celosía de popa, escudo y motores' });
  return { tanks, ports, keepOut };
}

function hornero(st: ServiceState): ServiceInterface {
  const H = HOR, tanks: ServiceTank[] = [], ports: FillPort[] = [], keepOut: KeepOut[] = [];
  const cR = H.TANK_C * Math.SQRT2;
  for (let k = 0; k < 4; k++) {
    const a = Math.PI / 4 + k * Math.PI / 2, id = `lh2:${k}`, c = radial(a, cR, 0);
    tanks.push({ id, fluid: 'lh2', label: `LH₂ ${k + 1}` });
    ports.push({ id: `${id}`, tank: id, fluid: 'lh2', kind: 'receptacle', p: radial(a, cR + H.TANK_R + STANDOFF, H.LH2_PORT_X), n: dirR(a), standoff: STANDOFF });
    keepOut.push({ kind: 'cylX', y: c[1], z: c[2], x0: H.TANK_X0 - H.DOME * H.TANK_R, x1: H.TANK_X1 + H.DOME * H.TANK_R, r: H.TANK_R + 0.06, tag: `tanque ${id}`, owner: id });
  }
  // esferas: hidracina (arriba y abajo) y agua (costados) a proa, helio a popa
  for (const x of [0.0, -5.5]) for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2, isN2 = x === 0 && H.N2H4_ANGS.some(b => Math.abs(b - a) < 1e-6), id = isN2 ? `n2h4:${k}` : undefined;
    if (id) {
      tanks.push({ id, fluid: 'n2h4', label: `N₂H₄ ${a < Math.PI ? 'superior' : 'inferior'}` });
      ports.push({ id, tank: id, fluid: 'n2h4', kind: 'receptacle', p: radial(a, H.SPH_D + H.SPH_R + STANDOFF, x), n: dirR(a), standoff: STANDOFF });
    }
    keepOut.push({ kind: 'sphere', c: radial(a, H.SPH_D, x), r: H.SPH_R + 0.05, tag: id ? `esfera ${id}` : 'esfera', owner: id });
  }
  keepOut.push({ kind: 'cylX', y: 0, z: 0, x0: -9.8, x1: 5.0, r: 1.5, tag: 'contenedor de carga y largueros' });
  for (const x of [H.TRUSS_X1, H.TRUSS_X0]) keepOut.push({ kind: 'cylX', y: 0, z: 0, x0: x - 0.12, x1: x + 0.12, r: 5.0, tag: 'cuadro extremo' });
  keepOut.push({ kind: 'cylX', y: 0, z: 0, x0: H.TRUSS_X1, x1: H.HAB_X1, r: H.HAB_R + 0.25, tag: 'módulo habitable' });
  keepOut.push({ kind: 'cylX', y: 0, z: 0, x0: H.HAB_X1, x1: H.NOSE + 0.3, r: 2.8, tag: 'morro y collar de acople' });
  keepOut.push({ kind: 'cylX', y: 0, z: 0, x0: -15.6, x1: H.TRUSS_X0, r: H.ENG_D + 1.05, tag: 'motores' });
  keepOut.push(...ringSpheres(H.RING_X, H.RING_R, H.RING_TUBE + 0.15, 32, 'anillo de pliegue'));
  // alas de radiadores: brazos de la raíz y, según el estado, los paneles plegados (de pie) o desplegados (en z = 0)
  const xc = (H.WING_X0 + H.WING_X1) / 2, hx = (H.WING_X1 - H.WING_X0) / 2 + 0.15;
  for (const s of [1, -1]) {
    keepOut.push({ kind: 'box', c: [xc, s * (H.LONG_R + H.WING_Y) / 2, 0.45], h: [hx, (H.WING_Y - H.LONG_R) / 2 + 0.1, 0.6], tag: 'raíz del ala' });
    if ((st.wings ?? 'stowed') === 'stowed') keepOut.push({ kind: 'box', c: [xc, s * H.WING_Y, H.SEG_W / 2], h: [hx, 0.3, H.SEG_W / 2 + 0.15], tag: 'ala plegada' });
    else keepOut.push({ kind: 'box', c: [xc, s * (H.WING_Y + 1.5 * H.SEG_W), 0], h: [hx, 1.5 * H.SEG_W + 0.15, 0.2], tag: 'ala desplegada' });
  }
  return { tanks, ports, keepOut };
}

function golondrina(): ServiceInterface {
  const G = GOL, c = G.LH2_PORT;
  const tanks: ServiceTank[] = [{ id: 'lh2', fluid: 'lh2', label: 'LH₂' }];
  // (la hidracina de la Golondrina va en el módulo de tripulación y se carga por la línea del puerto de acople)
  const ports: FillPort[] = [{ id: 'lh2', tank: 'lh2', fluid: 'lh2', kind: 'receptacle', p: radial(c.ang, G.TANK_R + 0.04 + STANDOFF, c.x), n: dirR(c.ang), standoff: STANDOFF }];
  const keepOut: KeepOut[] = [
    { kind: 'cylX', y: 0, z: 0, x0: G.TANK_TAIL, x1: G.TANK_X0, r: G.TANK_R + 0.3, tag: 'tanque de LH₂ y sus líneas', owner: 'lh2' },
    { kind: 'cylX', y: 0, z: 0, x0: G.TANK_X0, x1: G.NOSE + 0.3, r: 3.2, tag: 'módulos de tripulación y habitable' },
    ...ringSpheres(G.RING_X, G.RING_R, G.RING_TUBE + 0.1, 32, 'anillo de pliegue'),
    // escudo, celosía, alas de radiadores y reactor: todo lo de popa del tanque, holgado
    { kind: 'box', c: [-25, 0, 0], h: [15.3, 15, 15], tag: 'popa: escudo, radiadores y motor' },
  ];
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    keepOut.push({ kind: 'capsule', a: radial(a, 5.35, G.RING_X), b: radial(a, 1.8, 4.2), r: 0.15, tag: 'brazo del anillo' });
    keepOut.push({ kind: 'capsule', a: radial(a, 5.35, G.RING_X), b: radial(a, 2.2, 2.9), r: 0.13, tag: 'brazo del anillo' }); }
  return { tanks, ports, keepOut };
}

/** Interfaz de servicio de la nave en el estado dado. */
export function serviceInterface(model: ShipModel, st: ServiceState = {}): ServiceInterface {
  return model === 'albatros' ? albatros(st) : model === 'hornero' ? hornero(st) : golondrina();
}

// ───────────────────────────── distancias ─────────────────────────────

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
function segPoint(a: Vec, b: Vec, p: Vec): number {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const l2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2], t = l2 > 0 ? clamp((ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / l2, 0, 1) : 0;
  return Math.hypot(ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t);
}
/** Distancia con signo de un punto a la superficie de la zona (negativa adentro). */
export function keepOutDistance(k: KeepOut, p: Vec): number {
  switch (k.kind) {
    case 'sphere': return Math.hypot(p[0] - k.c[0], p[1] - k.c[1], p[2] - k.c[2]) - k.r;
    case 'capsule': return segPoint(k.a, k.b, p) - k.r;
    case 'cylX': {
      const dr = Math.hypot(p[1] - k.y, p[2] - k.z) - k.r, dx = Math.max(k.x0 - p[0], p[0] - k.x1);
      return Math.min(Math.max(dr, dx), 0) + Math.hypot(Math.max(dr, 0), Math.max(dx, 0));
    }
    case 'cylZ': {
      const dr = Math.hypot(p[0] - k.x, p[1] - k.y) - k.r, dz = Math.max(k.z0 - p[2], p[2] - k.z1);
      return Math.min(Math.max(dr, dz), 0) + Math.hypot(Math.max(dr, 0), Math.max(dz, 0));
    }
    case 'box': {
      const q = [0, 1, 2].map(i => Math.abs(p[i] - k.c[i]) - k.h[i]);
      return Math.min(Math.max(q[0], q[1], q[2]), 0) + Math.hypot(Math.max(q[0], 0), Math.max(q[1], 0), Math.max(q[2], 0));
    }
  }
}
/** Distancia de un segmento a la zona, muestreada cada `step` m (exacta para el uso: error < step/2). */
export function segmentDistance(k: KeepOut, a: Vec, b: Vec, step = 0.02): number {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), n = Math.max(1, Math.ceil(L / step));
  let m = Infinity;
  for (let i = 0; i <= n; i++) { const t = i / n; m = Math.min(m, keepOutDistance(k, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t])); }
  return m;
}
/** Holgura del corredor de un puerto: la menor distancia de su superficie a las zonas prohibidas (menos las del propio
 *  tanque, que quedan detrás de la cara) y qué zona la da. */
export function corridorClearance(port: FillPort, keepOut: readonly KeepOut[]): { clearance: number; tag: string } {
  const { radius: r, length: L } = CORRIDOR, n = port.n;
  const a: Vec = [port.p[0] + n[0] * r, port.p[1] + n[1] * r, port.p[2] + n[2] * r];
  const b: Vec = [port.p[0] + n[0] * L, port.p[1] + n[1] * L, port.p[2] + n[2] * L];
  let best = { clearance: Infinity, tag: '' };
  for (const k of keepOut) {
    if (k.owner === port.tank) continue;
    const d = segmentDistance(k, a, b) - r;
    if (d < best.clearance) best = { clearance: d, tag: k.tag };
  }
  return best;
}

// Brazo de abastecimiento de los depósitos: cinemática, chequeo de colisiones y planificación de trayectorias hasta los
// puertos de carga de la nave acoplada (ship/service.ts). Sin three.js: lo usan el modelo del depósito
// (render/depot.ts), que lo anima, y tests/armPlan.test.ts, que verifica cada trayectoria de cada nave.
//
// Marco del depósito: +Z = eje del puerto de acople (plano de acople en z = DEPOT_PORT_Z), +Y = el «arriba» con que se
// acopla la nave. La nave acoplada queda con la proa en el puerto, su +X hacia −Z, su +Y hacia −X y su +Z hacia +Y.
//
// El brazo: dos plumas de 18 m y una muñeca con el efector de 2,6 m, con el hombro sobre un carro que recorre un riel
// circular alrededor del nodo (base giratoria, como la base móvil del brazo de la ISS): así llega a cualquier ángulo
// alrededor de la nave. Entre puerto y puerto viaja plegado (el codo hacia afuera, en el plano del riel, detrás del
// plano de acople, donde no hay nada de la nave). Cada viaje a un puerto es:
//   plegado → A (sale en el plano del riel hasta el radio de trabajo) → B (avanza a lo largo de la nave por fuera de
//   ella, a ese radio, girando el efector hacia el puerto) → P (boca del corredor de aproximación) → C (contacto: la
//   aproximación final recorre el corredor, que la interfaz de servicio garantiza libre) y la vuelta por el mismo camino.
// El planificador prueba ángulos de la base, radios de trabajo y giros del codo alrededor del eje hombro–muñeca hasta
// encontrar un camino en el que el brazo (plumas, articulaciones y efector como cápsulas) no se acerque a menos de
// ARM.MARGIN de la nave ni de la estación en ningún punto.
import { serviceInterface, keepOutDistance, serviceStateKey, CORRIDOR, type KeepOut, type FillPort, type Vec, type ServiceState, type ServiceDemand } from './service.ts';
import { SHIPS, type ShipModel } from './config.ts';

export type V = [number, number, number];

/** Plano de acople del depósito (m sobre el eje, desde su centro). */
export const DEPOT_PORT_Z = 45;
/** Medidas del depósito que el brazo tiene que esquivar (las usa también render/depot.ts). */
export const DEPOT = {
  /** Nodo de transferencia (cilindro) y adaptador de acople. */
  NZ0: 34.4, NZ1: 43.6, NR: 2.2,
  /** Esferas de hidracina a los costados del nodo (±Y). */
  N2H4_Y: 3.75, N2H4_Z: 36.8, N2H4_R: 1.25,
  /** Cargador de tanques desmontables: radio de los ejes, z de la popa, largo y radio de cada tanque, puestos. */
  MAG_R: 6.5, MZ0: 2.2, TL: 32, TR: 2.57, MAG_DEG: [30, 90, 150, 210, 270, 330] as readonly number[], MAG_EMPTY: 270,
  /** Celosía central (medio lado). */
  TW: 1.6,
} as const;

export const ARM = {
  L1: 18, L2: 18, LW: 2.6,
  /** Riel circular alrededor del nodo: altura, radio del riel y radio del hombro (sobre el carro). */
  RAIL_Z: 40.6, RAIL_R: 3.05, SH_R: 3.9,
  /** Ángulo de la base donde queda guardado sin nave (el costado −X, como el pedestal de antes). */
  HOME: Math.PI,
  /** Plegado: la muñeca a esta distancia del hombro, hacia la nave (el codo queda a 18 m, hacia afuera). */
  FOLD_LIFT: 0.6,
  /** Radios de las cápsulas del brazo (con motores, cajas y la cámara del efector). */
  R_BOOM1: 0.5, R_BOOM2: 0.48, R_JOINT: 0.95, R_WRIST: 0.7, R_EFF: 0.55,
  /** En contacto, la punta del efector queda 4,5 cm detrás de la cara (la boca, a 7,5 cm de la punta, asienta a 3 cm). */
  CONTACT: -0.045,
  /** Holgura mínima del brazo a cualquier zona prohibida. */
  MARGIN: 0.3,
  /** Velocidades (m/s de la muñeca, rad/s de la base) y permanencia en contacto (s). */
  V_MOVE: 0.6, V_FINAL: 0.2, W_ROT: 5 * Math.PI / 180, W_ELBOW: 10 * Math.PI / 180, DWELL: 20,
} as const;

// ───────────────────────────── vectores ─────────────────────────────
const add = (a: Vec, b: Vec): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec, b: Vec): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: Vec, k: number): V => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: Vec) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: Vec): V => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const lerp = (a: Vec, b: Vec, t: number): V => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const Z: V = [0, 0, 1];
const pol = (az: number, r: number, z: number): V => [Math.cos(az) * r, Math.sin(az) * r, z];
const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** Interpolación de direcciones (normalizada; si son casi opuestas, pasa por `via`). */
function nlerp(a: Vec, b: Vec, t: number, via: Vec = Z): V {
  if (dot(a, b) < -0.95) return t < 0.5 ? norm(lerp(a, via, t * 2)) : norm(lerp(via, b, t * 2 - 1));
  return norm(lerp(a, b, t));
}

// ───────────────────────────── marco de la nave → marco del depósito ─────────────────────────────
/** Punto de la nave acoplada (marco de la nave) en el marco del depósito. */
export const shipToDepot = (model: ShipModel, p: Vec): V => [-p[1], p[2], DEPOT_PORT_Z + SHIPS[model].length / 2 - p[0]];
/** Dirección de la nave acoplada en el marco del depósito. */
export const shipDirToDepot = (n: Vec): V => [-n[1], n[2], -n[0]];
/** Zona prohibida de la nave, llevada al marco del depósito. */
export function keepOutToDepot(model: ShipModel, k: KeepOut): KeepOut {
  const P = (p: Vec) => shipToDepot(model, p), z0 = DEPOT_PORT_Z + SHIPS[model].length / 2;
  switch (k.kind) {
    case 'sphere': return { ...k, c: P(k.c) };
    case 'capsule': return { ...k, a: P(k.a), b: P(k.b) };
    case 'cylX': return { kind: 'cylZ', x: -k.y, y: k.z, z0: z0 - k.x1, z1: z0 - k.x0, r: k.r, tag: k.tag, owner: k.owner };
    case 'box': return { ...k, c: P(k.c), h: [k.h[1], k.h[2], k.h[0]] };
    case 'cylZ': throw new Error('cylZ no es una forma del marco de la nave');
  }
}

/** Zonas prohibidas del propio depósito (lo que el brazo tiene alrededor de su riel y por debajo). */
export function stationKeepOut(): KeepOut[] {
  const D = DEPOT, out: KeepOut[] = [
    { kind: 'cylZ', x: 0, y: 0, z0: D.NZ0, z1: D.NZ1 + 0.8, r: D.NR + 0.2, tag: 'nodo de transferencia' },
    { kind: 'cylZ', x: 0, y: 0, z0: D.NZ1 + 0.8, z1: DEPOT_PORT_Z, r: 1.5, tag: 'adaptador de acople' },
    { kind: 'cylZ', x: 0, y: 0, z0: -40.5, z1: D.NZ0, r: D.TW * Math.SQRT2 + 0.15, tag: 'celosía central' },
    { kind: 'sphere', c: [0, D.NR + 0.55, 39.0], r: 0.4, tag: 'baliza' },
    // (todo lo de popa del cargador: módulo criogénico, tanques de granel, bus y alas solares; el brazo no baja de z ≈ 38)
    { kind: 'cylZ', x: 0, y: 0, z0: -80, z1: D.MZ0, r: 20, tag: 'popa del depósito' },
  ];
  for (let k = 0; k < 4; k++) out.push({ kind: 'sphere', c: pol((45 + 90 * k) * Math.PI / 180, D.NR + 0.3, 43.7), r: 0.35, tag: 'foco de aproximación' });
  for (const s of [1, -1]) out.push({ kind: 'sphere', c: [0, s * D.N2H4_Y, D.N2H4_Z], r: D.N2H4_R + 0.15, tag: 'esfera de hidracina' });
  for (const deg of D.MAG_DEG) {
    if (deg === D.MAG_EMPTY) continue;
    const a = deg * Math.PI / 180, mz = D.MZ0 + D.TL / 2;
    out.push({ kind: 'capsule', a: pol(a, D.MAG_R, D.MZ0 + D.TR), b: pol(a, D.MAG_R, D.MZ0 + D.TL - D.TR), r: D.TR + 0.1, tag: 'tanque del cargador' });
    out.push({ kind: 'sphere', c: pol(a, D.MAG_R + D.TR + 0.3, mz + 6), r: 0.55, tag: 'agarre de un tanque del cargador' });
  }
  return out;
}

// ───────────────────────────── cinemática ─────────────────────────────
/** Pose objetivo: muñeca W, dirección del efector D y lado del codo: la tangente del riel en el ángulo de la base,
 *  girada psi alrededor del eje hombro–muñeca. La tangente es perpendicular a ese eje mientras el brazo trabaja en su
 *  plano (salir hacia afuera, avanzar a lo largo de la nave), así que el codo nunca queda indefinido; con el eje hacia
 *  la nave, psi = −90° pone el codo hacia afuera (el plegado). */
export interface Key { W: V; D: V; psi: number }
export interface ArmState { az: number; S: V; E: V; W: V; tip: V; D: V; axis: V; reach: number }

export const shoulder = (az: number): V => pol(az, ARM.SH_R, ARM.RAIL_Z);
export const foldKey = (az: number): Key => ({ W: add(shoulder(az), [0, 0, ARM.FOLD_LIFT]), D: [0, 0, 1], psi: -Math.PI / 2 });
const T = (az: number): V => [-Math.sin(az), Math.cos(az), 0];

/** Cinemática inversa: hombro en el riel (ángulo az), dos tramos y la muñeca apuntando el efector según D. `reach` es
 *  cuánto le faltó a la muñeca para llegar a W (0 si llega). */
export function solveArm(az: number, k: Key): ArmState {
  const { L1, L2, LW } = ARM, S = shoulder(az), sw = sub(k.W, S), d0 = len(sw), e = norm(sw);
  const d = clamp(d0, Math.abs(L1 - L2) + 0.05, L1 + L2 - 0.05);
  const a = (L1 * L1 - L2 * L2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
  const p0 = T(az);
  let p = sub(p0, mul(e, dot(p0, e)));
  if (len(p) < 1e-6) p = Math.abs(e[2]) < 0.9 ? cross(e, Z) : cross(e, [1, 0, 0]);
  p = norm(p);
  p = add(mul(p, Math.cos(k.psi)), mul(cross(e, p), Math.sin(k.psi)));
  const E = add(add(S, mul(e, a)), mul(p, h)), W = add(S, mul(e, d)), D = norm(k.D);
  return { az, S, E, W, tip: add(W, mul(D, LW)), D, axis: norm(cross(p, e)), reach: Math.abs(d0 - d) };
}

// ───────────────────────────── trayectorias ─────────────────────────────
export type Seg =
  /** phase: 'out' ida al puerto, 'dwell' en contacto, 'back' vuelta al plegado. final: dentro del corredor del puerto. */
  | { kind: 'move'; az: number; a: Key; b: Key; dur: number; final?: boolean; port?: string; phase?: 'out' | 'dwell' | 'back' }
  | { kind: 'rotate'; az0: number; az1: number; dur: number };

const smooth = (t: number) => t * t * (3 - 2 * t);
function lerpKey(a: Key, b: Key, t: number): Key {
  return { W: lerp(a.W, b.W, t), D: nlerp(a.D, b.D, t), psi: a.psi + (b.psi - a.psi) * t };
}
/** Pose del brazo en la fracción t (0…1) de un tramo (con arranque y frenado suaves). */
export function segState(s: Seg, t: number): ArmState {
  const u = smooth(clamp(t, 0, 1));
  if (s.kind === 'rotate') { const az = s.az0 + wrapPi(s.az1 - s.az0) * u; return solveArm(az, foldKey(az)); }
  return solveArm(s.az, lerpKey(s.a, s.b, u));
}

// ───────────────────────────── colisiones ─────────────────────────────
export interface Prep { k: KeepOut; c: V; r: number }
function prep(k: KeepOut): Prep {
  switch (k.kind) {
    case 'sphere': return { k, c: [...k.c] as V, r: k.r };
    case 'capsule': return { k, c: lerp(k.a, k.b, 0.5), r: len(sub(k.b, k.a)) / 2 + k.r };
    case 'cylX': return { k, c: [(k.x0 + k.x1) / 2, k.y, k.z], r: Math.hypot(k.r, (k.x1 - k.x0) / 2) };
    case 'cylZ': return { k, c: [k.x, k.y, (k.z0 + k.z1) / 2], r: Math.hypot(k.r, (k.z1 - k.z0) / 2) };
    case 'box': return { k, c: [...k.c] as V, r: len(k.h) };
  }
}
function segPoint(a: Vec, b: Vec, p: Vec): number {
  const ab = sub(b, a), l2 = dot(ab, ab), t = l2 > 0 ? clamp(dot(sub(p, a), ab) / l2, 0, 1) : 0;
  return len(sub(p, add(a, mul(ab, t))));
}
function segSeg(p1: Vec, q1: Vec, p2: Vec, q2: Vec): number {
  const d1 = sub(q1, p1), d2 = sub(q2, p2), r = sub(p1, p2), a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r);
  let s = 0, t = 0;
  if (a < 1e-12 && e < 1e-12) return len(r);
  if (a < 1e-12) t = clamp(f / e, 0, 1);
  else {
    const c = dot(d1, r);
    if (e < 1e-12) s = clamp(-c / a, 0, 1);
    else {
      const b = dot(d1, d2), den = a * e - b * b;
      s = den > 1e-12 ? clamp((b * f - c * e) / den, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = clamp(-c / a, 0, 1); } else if (t > 1) { t = 1; s = clamp((b - c) / a, 0, 1); }
    }
  }
  return len(sub(add(p1, mul(d1, s)), add(p2, mul(d2, t))));
}
/** Distancia de una cápsula del brazo (a–b, radio r) a la superficie de una zona. */
function capsuleTo(p: Prep, a: V, b: V, r: number, cap: number): number {
  const lb = segPoint(a, b, p.c) - p.r - r;
  if (lb > cap) return lb;
  const k = p.k;
  if (k.kind === 'sphere') return segPoint(a, b, k.c) - k.r - r;
  if (k.kind === 'capsule') return segSeg(a, b, k.a, k.b) - k.r - r;
  const L = len(sub(b, a)), step = 0.25, n = Math.max(1, Math.ceil(L / step));
  let m = Infinity;
  for (let i = 0; i <= n; i++) m = Math.min(m, keepOutDistance(k, lerp(a, b, i / n)));
  return m - r - step / 2;
}
/** Partes del brazo como cápsulas (la del hombro no: va montada en el carro del riel). */
export function armShapes(s: ArmState): { a: V; b: V; r: number; part: string }[] {
  return [
    { a: s.S, b: s.E, r: ARM.R_BOOM1, part: 'pluma 1' },
    { a: s.E, b: s.W, r: ARM.R_BOOM2, part: 'pluma 2' },
    { a: s.E, b: s.E, r: ARM.R_JOINT, part: 'codo' },
    { a: s.W, b: s.W, r: ARM.R_WRIST, part: 'muñeca' },
    { a: s.W, b: s.tip, r: ARM.R_EFF, part: 'efector' },
  ];
}
export interface Hit { clearance: number; part: string; tag: string }
/** Menor holgura del brazo a las zonas (las de `skipOwner` no cuentan: el tanque cuyo puerto toca el efector). */
export function armClearance(s: ArmState, zones: readonly Prep[], skipOwner?: string, cap = 3): Hit {
  let best: Hit = { clearance: cap, part: '', tag: '' };
  for (const sh of armShapes(s)) for (const z of zones) {
    if (skipOwner && z.k.owner === skipOwner) continue;
    const d = capsuleTo(z, sh.a, sh.b, sh.r, best.clearance);
    if (d < best.clearance) best = { clearance: d, part: sh.part, tag: z.k.tag };
  }
  return best;
}
/** Peor holgura a lo largo de un tramo (muestreado cada ≈ 0,4 m de la muñeca o 2° de la base), y si la muñeca llega. */
export function segClearance(s: Seg, zones: readonly Prep[], skipOwner?: string): Hit & { reach: number } {
  const n = s.kind === 'rotate' ? Math.max(2, Math.ceil(Math.abs(wrapPi(s.az1 - s.az0)) / (2 * Math.PI / 180)))
    : Math.max(4, Math.ceil(Math.max(len(sub(s.b.W, s.a.W)), ARM.LW * len(sub(s.b.D, s.a.D))) / 0.4));
  let worst: Hit & { reach: number } = { clearance: Infinity, part: '', tag: '', reach: 0 };
  for (let i = 0; i <= n; i++) {
    const st = segState(s, i / n), h = armClearance(st, zones, s.kind === 'move' && s.final ? skipOwner : undefined);
    if (h.clearance < worst.clearance) worst = { ...h, reach: worst.reach };
    worst.reach = Math.max(worst.reach, st.reach);
  }
  return worst;
}

// ───────────────────────────── planificador ─────────────────────────────
export interface PortPlan {
  port: FillPort;
  /** Cara del puerto y su normal en el marco del depósito. */
  p: V; n: V;
  az: number;
  /** Del plegado (en az) al contacto, y del contacto al plegado. */
  out: Seg[]; back: Seg[];
  clearance: number;
}
export interface ServicePlan { model: ShipModel; ports: PortPlan[]; failed: { port: string; why: string }[]; zones: Prep[] }

const DEG = Math.PI / 180;
const AZ_OFF = [0, 10, -10, 20, -20, 30, -30].map(d => d * DEG);
const EXTRA = [0, 1.5, 3, 5, 8];
const PSI = [-90, -60, -120, -30, -150, 0, 180, 30, 150, 60, 120, 90].map(d => d * DEG);
/** Lado del codo al salir (de costado en el plano del riel, hacia uno u otro lado). */
const SIDE = [0, Math.PI];

/** Zonas de la nave (en su estado) y de la estación, listas para el chequeo. */
export function zonesFor(model: ShipModel, st: ServiceState = {}): Prep[] {
  return [...serviceInterface(model, st).keepOut.map(k => keepOutToDepot(model, k)), ...stationKeepOut()].map(prep);
}

/** Camino del plegado a un puerto y de vuelta (o por qué no lo hay). Exportada para planificar de a un puerto por cuadro. */
export function planPort(model: ShipModel, port: FillPort, zones: Prep[]): PortPlan | string {
  const p = shipToDepot(model, port.p), n = shipDirToDepot(port.n), Din = mul(n, -1);
  const tipC = add(p, mul(n, ARM.CONTACT)), tipP = add(p, mul(n, CORRIDOR.length));
  const WC = add(tipC, mul(n, ARM.LW)), WP = add(tipP, mul(n, ARM.LW));
  const azP = Math.atan2(p[1], p[0]), azW = Math.atan2(WP[1], WP[0]), rW = Math.hypot(WP[0], WP[1]);
  let why = 'sin alcance';
  for (const off of AZ_OFF) {
    const az = azP + off;
    if (len(sub(WC, shoulder(az))) > ARM.L1 + ARM.L2 - 0.1 || len(sub(WP, shoulder(az))) > ARM.L1 + ARM.L2 - 0.1) continue;
    for (const extra of EXTRA) for (const side of SIDE) {
      const rM = Math.max(rW + extra, ARM.SH_R + 2);
      for (const psi of PSI) {
        // plegado → el codo gira de costado en el plano del riel (F0) → la muñeca sale hacia afuera en ese plano (A) →
        // avanza a lo largo de la nave por fuera (B) → boca del corredor (P) → contacto (C)
        const F = foldKey(az), F0: Key = { ...F, psi: side };
        const A: Key = { W: pol(az, rM, ARM.RAIL_Z + ARM.FOLD_LIFT), D: [0, 0, 1], psi: side };
        const B: Key = { W: pol(azW, rM, WP[2]), D: Din, psi };
        const P: Key = { W: WP, D: Din, psi };
        const C: Key = { W: WC, D: Din, psi };
        // primero las poses clave (barato), después los tramos enteros
        const keys = [A, B, P, C].map(k => solveArm(az, k));
        if (keys.some(s => s.reach > 0.01)) { why = 'sin alcance'; continue; }
        const kc = keys.map((s, i) => armClearance(s, zones, i === 3 ? port.tank : undefined));
        const bad = kc.find(h => h.clearance < ARM.MARGIN);
        if (bad) { why = `${bad.part} contra ${bad.tag}`; continue; }
        const dist = (a: Key, b: Key) => len(sub(b.W, a.W));
        const mv = (a: Key, b: Key, v: number, final = false): Seg => ({ kind: 'move', az, a, b, final, port: port.id, phase: 'out',
          dur: Math.max(3, dist(a, b) / v + Math.abs(b.psi - a.psi) / ARM.W_ELBOW + (1 - dot(a.D, b.D)) * 6) });
        const out: Seg[] = [mv(F, F0, ARM.V_MOVE), mv(F0, A, ARM.V_MOVE), ...(dist(A, B) > 0.01 ? [mv(A, B, ARM.V_MOVE)] : []), ...(dist(B, P) > 0.01 ? [mv(B, P, ARM.V_MOVE)] : []), mv(P, C, ARM.V_FINAL, true)];
        let worst = Infinity, fail: (Hit & { reach: number }) | null = null;
        for (const s of out) { const h = segClearance(s, zones, port.tank); if (h.reach > 0.01 || h.clearance < ARM.MARGIN) { fail = h; break; } worst = Math.min(worst, h.clearance); }
        if (fail) { why = fail.reach > 0.01 ? 'sin alcance en el camino' : `${fail.part} contra ${fail.tag}`; continue; }
        const back: Seg[] = out.slice().reverse().map(s => s.kind === 'move' ? { ...s, a: s.b, b: s.a, phase: 'back' as const } : s);
        return { port, p, n, az, out, back, clearance: worst };
      }
    }
  }
  return why;
}

/** Planifica el servicio de la nave acoplada: un camino libre del plegado a cada puerto de carga, en orden de ángulo
 *  alrededor del eje (para que la base gire lo menos posible). */
export function planService(model: ShipModel, st: ServiceState = {}, only?: (p: FillPort) => boolean): ServicePlan {
  const zones = zonesFor(model, st), ports: PortPlan[] = [], failed: { port: string; why: string }[] = [];
  for (const port of serviceInterface(model, st).ports) {
    if (only && !only(port)) continue;
    const r = planPort(model, port, zones);
    if (typeof r === 'string') failed.push({ port: port.id, why: r }); else ports.push(r);
  }
  const key = (a: number) => ((a - ARM.HOME) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
  ports.sort((a, b) => key(a.az) - key(b.az));
  return { model, ports, failed, zones };
}

/** Recorrido completo: desde el guardado, cada puerto (ida, contacto, vuelta) y de nuevo al guardado. */
export function serviceTimeline(plan: ServicePlan): Seg[] {
  const out: Seg[] = [];
  let az = ARM.HOME;
  const rot = (to: number) => { const d = wrapPi(to - az); if (Math.abs(d) > 1e-4) out.push({ kind: 'rotate', az0: az, az1: az + d, dur: Math.max(2, Math.abs(d) / ARM.W_ROT) }); az = to; };
  for (const pp of plan.ports) {
    rot(pp.az);
    out.push(...pp.out);
    const c = (pp.out[pp.out.length - 1] as Extract<Seg, { kind: 'move' }>).b;
    out.push({ kind: 'move', az: pp.az, a: c, b: c, dur: ARM.DWELL, final: true, port: pp.port.id, phase: 'dwell' });
    out.push(...pp.back);
  }
  rot(ARM.HOME);
  return out;
}

/** Orden de visita: por ángulo alrededor del eje, a partir del guardado (la base gira lo menos posible). */
export function sortPorts(ports: PortPlan[]): PortPlan[] {
  const key = (a: number) => ((a - ARM.HOME) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
  return ports.slice().sort((a, b) => key(a.az) - key(b.az));
}

/** Pose en la fracción t de un tramo, como Key (para empezar un repliegue desde ahí). */
export function segKey(s: Seg, t: number): { az: number; k: Key } {
  const u = smooth(clamp(t, 0, 1));
  if (s.kind === 'rotate') { const az = s.az0 + wrapPi(s.az1 - s.az0) * u; return { az, k: foldKey(az) }; }
  return { az: s.az, k: lerpKey(s.a, s.b, u) };
}

/**
 * Repliegue: la nave se va (o cambia) con el brazo en el tramo i del recorrido, en la fracción t. Devuelve los tramos
 * para volver al guardado por el camino conocido: en la ida, desanda lo recorrido desde la pose actual; en contacto o
 * en la vuelta, sigue la vuelta (el primer tramo de la lista es el actual: se continúa desde t); girando la base, gira
 * de ahí al guardado. `resume` dice si el primer tramo es el actual (seguir desde t) o uno nuevo (desde 0).
 */
export function retreat(tl: readonly Seg[], i: number, t: number): { segs: Seg[]; resume: boolean } {
  const s = tl[i], home = (az: number): Seg[] => { const d = wrapPi(ARM.HOME - az); return Math.abs(d) > 1e-4 ? [{ kind: 'rotate', az0: az, az1: az + d, dur: Math.max(2, Math.abs(d) / ARM.W_ROT) }] : []; };
  if (!s) return { segs: [], resume: false };
  if (s.kind === 'rotate') { const { az } = segKey(s, t); return { segs: home(az), resume: false }; }
  if (s.phase === 'out') {
    const { az, k } = segKey(s, t), segs: Seg[] = [{ ...s, a: k, b: s.a, phase: 'back', dur: Math.max(2, s.dur * t) }];
    for (let j = i - 1; j >= 0 && tl[j].kind === 'move' && (tl[j] as { port?: string }).port === s.port; j--) { const q = tl[j] as Extract<Seg, { kind: 'move' }>; segs.push({ ...q, a: q.b, b: q.a, phase: 'back' }); }
    return { segs: [...segs, ...home(az)], resume: false };
  }
  const segs: Seg[] = [];
  let j = i; while (j < tl.length && tl[j].kind === 'move' && (tl[j] as { port?: string }).port === s.port) segs.push(tl[j++]);
  return { segs: [...segs, ...home(s.az)], resume: true };
}

// ───────────────────────────── servicio según lo que pide la simulación ─────────────────────────────
/** Un trabajo del brazo: un puerto y el estado de la nave contra el que se planifica su camino. `key` incluye el estado,
 *  así que un plan nunca se reusa con otra nave en otro estado. */
export interface Job { key: string; port: FillPort; st: ServiceState }

/** Lo que el brazo dejó de atender en un puerto con otros trabajos pendientes (s): entonces pasa al siguiente. */
export const DWELL_FEED = 90;

/**
 * Trabajos del brazo para lo que pide la simulación. El cambio de tanques tiene prioridad (el brazo sostiene el tanque
 * hasta dejarlo en su puesto): un tanque nuevo todavía no está en la cuna, así que su agarre se planifica con el tanque
 * ya puesto, que es donde el brazo lo deja. Sin cambio en curso, los receptáculos de cada fluido que se está trasvasando
 * (la hidracina de la Golondrina va por la línea del puerto de acople: no necesita el brazo).
 */
export function serviceJobs(model: ShipModel, st: ServiceState, dem: ServiceDemand): Job[] {
  const jobs: Job[] = [];
  const add = (port: FillPort, s: ServiceState) => jobs.push({ key: `${port.id}@${serviceStateKey(s)}`, port, st: s });
  const st0: ServiceState = { wings: st.wings, tankSlots: st.tankSlots?.slice() };
  if (dem.swapSlot != null) {
    const sl = st0.tankSlots, s2: ServiceState = sl && !sl.includes(dem.swapSlot) ? { ...st0, tankSlots: [...sl, dem.swapSlot] } : st0;
    const p = serviceInterface(model, s2).ports.find(q => q.id === `slot:${dem.swapSlot}:grip`);
    if (p) { add(p, s2); return jobs; }
  }
  const ports = serviceInterface(model, st0).ports;
  for (const f of ['lh2', 'n2h4'] as const) if (dem[f]) for (const p of ports) if (p.fluid === f && p.kind === 'receptacle') add(p, st0);
  return jobs;
}

type Move = Extract<Seg, { kind: 'move' }>;
const dwellSeg = (pp: PortPlan, dur = Infinity): Move => {
  const c = (pp.out[pp.out.length - 1] as Move).b;
  return { kind: 'move', az: pp.az, a: c, b: c, dur, final: true, port: pp.port.id, phase: 'dwell' };
};
const rotSeg = (from: number, to: number): Seg[] => {
  const d = wrapPi(to - from);
  return Math.abs(d) > 1e-4 ? [{ kind: 'rotate', az0: from, az1: from + d, dur: Math.max(2, Math.abs(d) / ARM.W_ROT) }] : [];
};

/**
 * Secuencia del brazo en tiempo real: va al puerto de un trabajo pedido, queda en contacto mientras se lo pida y vuelve
 * al plegado; con varios trabajos los atiende por turnos (DWELL_FEED cada uno); sin ninguno se guarda. Si un trabajo deja
 * de pedirse a mitad de la ida, desanda lo recorrido. Pura: la anima render/depot.ts y la verifica tests/armPlan.test.ts.
 */
export class ArmSequencer {
  segs: Seg[] = []; i = 0; t = 0;
  /** Ángulo de la base con el brazo plegado al vaciarse la cola. */
  az = ARM.HOME;
  /** Trabajo en curso (desde que sale hacia el puerto hasta que vuelve al plegado). */
  cur: { key: string; plan: PortPlan } | null = null;
  /** Tiempo en contacto con el puerto actual (s). */
  dwellT = 0;
  private last = '';

  get seg(): Seg | undefined { return this.segs[this.i]; }
  /** Con el brazo en contacto con un puerto: su id. */
  get contact(): string | null { const s = this.seg; return s?.kind === 'move' && s.phase === 'dwell' ? s.port ?? null : null; }
  get busy() { return this.segs.length > 0; }

  state(): ArmState {
    const s = this.seg;
    return s ? segState(s, Number.isFinite(s.dur) ? this.t / s.dur : 0) : solveArm(this.az, foldKey(this.az));
  }

  private load(segs: Seg[], t = 0) { this.segs = segs; this.i = 0; this.t = t; }

  /**
   * Avanza dt segundos. jobs: claves de los trabajos pedidos, en orden de prioridad; plan(k): su camino (undefined:
   * todavía se está planificando; null: no tiene).
   */
  step(dt: number, jobs: readonly string[], plan: (k: string) => PortPlan | null | undefined) {
    for (let guard = 0; guard < 16; guard++) {
      const s = this.seg;
      if (!s) { if (!this.next(jobs, plan)) return; continue; }
      const wanted = !!this.cur && jobs.includes(this.cur.key);
      if (s.kind === 'move' && s.phase === 'dwell' && this.cur) {
        this.dwellT += dt; dt = 0;
        const others = jobs.some(k => k !== this.cur!.key && plan(k));
        if (wanted && !(others && this.dwellT >= DWELL_FEED)) return;
        this.load((this.cur!.plan.back).slice());
        continue;
      }
      if (this.cur && !wanted) {
        // el trabajo dejó de pedirse: girando hacia él, se queda donde está; en la ida, desanda lo recorrido
        if (s.kind === 'rotate') { this.az = segKey(s, this.t / s.dur).az; this.cur = null; this.load([]); continue; }
        if (s.phase === 'out') {
          const r = retreat(this.segs, this.i, this.t / s.dur).segs;
          if (r.length && r[r.length - 1].kind === 'rotate') r.pop();
          this.cur = null; this.load(r); continue;
        }
      }
      this.t += dt; dt = 0;
      if (this.t < s.dur) return;
      dt = this.t - s.dur; this.t = 0; this.i++;
      this.az = s.kind === 'rotate' ? s.az1 : s.az;
      if (this.i >= this.segs.length) {
        this.load([]);
        if (s.kind === 'move' && s.phase === 'back') this.cur = null;
      }
    }
  }

  /** Con el brazo plegado: el próximo trabajo (por turno, a partir del último), o guardarse si no hay ninguno. */
  private next(jobs: readonly string[], plan: (k: string) => PortPlan | null | undefined): boolean {
    const from = jobs.indexOf(this.last);
    for (let n = 0; n < jobs.length; n++) {
      const k = jobs[(from + 1 + n) % jobs.length], pp = plan(k);
      if (!pp) continue;
      this.cur = { key: k, plan: pp }; this.last = k; this.dwellT = 0;
      this.load([...rotSeg(this.az, pp.az), ...pp.out, dwellSeg(pp)]);
      return true;
    }
    this.cur = null;
    // (un trabajo que se está planificando: esperar plegado donde está, en vez de ir a guardarse y volver)
    if (jobs.some(k => plan(k) === undefined)) return false;
    const home = rotSeg(this.az, ARM.HOME);
    if (!home.length) return false;
    this.load(home);
    return true;
  }

  /** La nave se va: el brazo vuelve al guardado por el camino conocido (desde el contacto, por la vuelta). */
  abort() {
    const s = this.seg;
    this.cur = null; this.last = '';
    if (!s) return;
    if (s.kind === 'move' && s.phase === 'dwell') {
      const r = this.i + 1 < this.segs.length ? retreat(this.segs, this.i + 1, 0).segs : rotSeg(s.az, ARM.HOME);
      this.load(r);
      return;
    }
    const r = retreat(this.segs, this.i, this.t / s.dur);
    this.load(r.segs, r.resume ? this.t : 0);
  }

  /** Capturas de desarrollo: el brazo en un tramo del camino a un puerto (fase y fracción del primer tramo de esa fase). */
  seek(pp: PortPlan, phase: 'out' | 'dwell' | 'back', f: number) {
    const segs = [...pp.out, dwellSeg(pp, ARM.DWELL), ...pp.back];
    const i = Math.max(0, segs.findIndex(s => s.kind === 'move' && s.phase === phase));
    this.cur = null; this.segs = segs; this.i = i; this.t = f * segs[i].dur; this.az = pp.az;
  }
}

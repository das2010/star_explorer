// VERDAD de la nave: estado físico y sistemas interconectados (energía, calor, soporte vital, averías).
import type { Vec3 } from '../core/vec3.ts';
import { v3, add, sub, scale, len, dot, norm } from '../core/vec3.ts';
import type { Quat } from '../core/quat.ts';
import { qIdentity, qRotate, qRotateInv } from '../core/quat.ts';
import { SHIP, MAIN_VE, RCS_VE } from './config.ts';
import type { ShipModel } from './config.ts';
import { SIGMA_SB, clamp } from '../core/units.ts';

export type ComponentStatus = 'ok' | 'degradado' | 'falla' | 'aislado';
export interface Component {
  id: string; name: string; health: number; status: ComponentStatus; note: string;
  leak?: number;  // fracción de refrigerante perdida por segundo (radiadores)
}

export interface Controls {
  rot: Vec3;      // demanda de rotación por eje nave (−1…1): x rolido, y cabeceo, z guiñada
  trans: Vec3;    // demanda de traslación RCS (−1…1)
  throttle: number;
}
export const zeroControls = (): Controls => ({ rot: v3(), trans: v3(), throttle: 0 });

export type InstrumentId = 'cam' | 'ir' | 'spec' | 'radar' | 'lidar' | 'mag' | 'particles';
export const INSTRUMENT_POWER: Record<InstrumentId, number> = {
  cam: 400, ir: 2_000, spec: 1_200, radar: 25_000, lidar: 3_000, mag: 100, particles: 300,
};

export interface ShipState {
  /** Qué nave es (la especificación activa, SHIP, es la de este modelo). */
  model?: ShipModel;
  /** LH₂ de cada tanque desmontable acoplado (kg). El motor los vacía primero y se sueltan al vaciarse. */
  tanks?: number[];
  /** Puesto físico en la cuna (0…11) de cada tanque de `tanks` (los pares opuestos son 2j y 2j+1). */
  tankSlots?: number[];
  /** Liberación de tanques en curso (sim/tankRelease.ts): puestos que se sueltan, hora, paso, descripción y LH₂ que se va. */
  tankRelease?: { slots: number[]; t0: number; step: number; desc: string; lh2: number } | null;
  /** Tanques soltados hace poco, como cuerpos libres: puesto en la cuna, hora y orientación de la nave al soltarlos, y lo
   *  que se apartaron del movimiento de la nave por el empuje de ella (desplazamiento y velocidad, marco inercial). */
  jettisoned?: { slot: number; t: number; q0: Quat; dp: Vec3; dv: Vec3 }[];
  /** Días que la tripulación lleva sin suministros (con más de 60, no sobrevive). */
  hunger?: number;
  systemId: string;            // sistema actual o 'transito'
  r: Vec3; v: Vec3;            // marco del sistema (m, m/s)
  q: Quat; w: Vec3;            // actitud y velocidad angular (marco nave, rad/s)
  hw: Vec3;                    // momento angular de ruedas (marco nave)
  lh2: number; n2h4: number;   // kg
  battery: number;             // J
  accumulator: number;         // J
  reactorSet: number;          // 0…1 de la potencia eléctrica máxima
  accChargeSet: number;        // W solicitados para cargar el acumulador
  tPrimary: number; tRing: number; tCabin: number; // K
  coolant: { port: number; stbd: number };          // fracción de refrigerante en cada ala
  lastBurnEnd: number;         // s MT
  burnHeatIntegral: number;    // J térmicos del último encendido (para calor de decaimiento)
  dose: number;                // Sv acumulados
  doseRate: number;            // Sv/s actual
  supplies: number;            // días de soporte vital
  shelter: boolean;
  cryo: boolean;
  instruments: Record<InstrumentId, boolean>;
  irCool: number;              // 0…1 enfriamiento del detector IR
  components: Record<string, Component>;
  docked: string | null;       // id de la estación si está acoplada
  dockOffset: Vec3;            // posición relativa al acoplar
  probes: number; drone: 'bay' | 'out' | 'lost';
  /** Drones de repuesto en la bahía (mejora instalada en un puerto). */
  spareDrone?: number;
  mt: number;                  // tiempo MT del estado
  properTimeOffset: number;    // s: diferencia reloj de a bordo − MT por relatividad ordinaria
  boiloff: number;             // kg perdidos por ebullición
  cargo: number;               // kg de carga (p. ej. la Petrel recuperada)
  radDeployed: boolean;        // alas de radiadores desplegadas
  coolantReserve: number;      // recargas de refrigerante disponibles (fracción de un ala)
  impacts: number;             // impactos de polvo registrados
  // telemetría derivada (último paso)
  tel: Telemetry;
}

export interface Telemetry {
  mass: number;
  thrustN: number;
  powerGen: number; powerLoad: number; powerShed: string[];
  /** Potencia que realmente entra al acumulador (limitada al excedente de generación). */
  accChargeActual: number;
  heatPrimaryIn: number; heatPrimaryOut: number; heatCabinIn: number; heatCabinOut: number;
  radArea: number;
  irradiance: number;          // W/m² estelar en la nave
  illuminated: number;         // 0…1
  accel: number;               // m/s² propia (no gravitatoria)
  wheelSat: number;            // 0…1
  rcsUse: number; mainUse: number; // kg/s
  tankHeat: number;
  /** Fracción del tanque al sol respecto de tenerlo de costado (1): con la popa al Sol, ≈ 0,22. */
  tankExposure: number;
  /** Calor aerodinámico (W/m²) en la alta atmósfera de un cuerpo (aerofrenado); 0 fuera de ella. */
  aeroQ: number;
  dustFlux: number;            // impactos/m²/s
  particleRate: number;        // cuentas/s (detector)
  bField: Vec3;                // T, marco del sistema
}

const COMPONENTS: [string, string][] = [
  ['reactor', 'Reactor bimodal'], ['main', 'Motor principal NTR'], ['rcs', 'RCS de hidracina'], ['wheels', 'Ruedas de reacción'],
  ['battery', 'Batería'], ['accumulator', 'Acumulador de campo'], ['ring', 'Anillo de pliegue'],
  ['rad_p1', 'Radiador babor A'], ['rad_p2', 'Radiador babor B'], ['rad_s1', 'Radiador estribor A'], ['rad_s2', 'Radiador estribor B'],
  ['rad_cabin', 'Radiador de cabina'], ['cryo', 'Criocooler LH₂'], ['life', 'Soporte vital'], ['comms', 'Comunicaciones'],
  ['nav', 'Computadora de navegación'],
  ['cam', 'Cámara óptica'], ['ir', 'Infrarrojo térmico'], ['spec', 'Espectrómetro'], ['radar', 'Radar'], ['lidar', 'Lidar'],
  ['mag', 'Magnetómetro'], ['particles', 'Detector de partículas'], ['drone', 'Dron de servicio'], ['probe_bay', 'Bahía de sondas'],
];

export function newShip(systemId: string, r: Vec3, v: Vec3, mt: number): ShipState {
  const components: Record<string, Component> = {};
  for (const [id, name] of COMPONENTS) components[id] = { id, name, health: 1, status: 'ok', note: '' };
  return {
    model: SHIP.id, tanks: Array.from({ length: SHIP.dropTank.slots }, () => SHIP.dropTank.lh2), tankSlots: Array.from({ length: SHIP.dropTank.slots }, (_, i) => i), hunger: 0,
    systemId, r, v, q: qIdentity(), w: v3(), hw: v3(),
    lh2: SHIP.lh2Max, n2h4: SHIP.hydrazineMax,
    battery: SHIP.battery.capacity * 0.95, accumulator: 0.82 * SHIP.accumulator.capacity,
    reactorSet: SHIP.reactorSet0, accChargeSet: 0,
    tPrimary: 330, tRing: 285, tCabin: 294,
    coolant: { port: 1, stbd: 1 },
    lastBurnEnd: -1e9, burnHeatIntegral: 0,
    dose: 0.0, doseRate: 0, supplies: SHIP.life.supplyDays, shelter: false, cryo: true,
    instruments: { cam: true, ir: false, spec: false, radar: false, lidar: false, mag: true, particles: true },
    irCool: 0,
    components, docked: null, dockOffset: v3(), probes: 2, drone: 'bay', mt, properTimeOffset: 0, boiloff: 0, impacts: 0, cargo: 0, radDeployed: false, coolantReserve: 0.8,
    tel: emptyTel(),
  };
}

export function emptyTel(): Telemetry {
  return { mass: 0, thrustN: 0, powerGen: 0, powerLoad: 0, powerShed: [], accChargeActual: 0, heatPrimaryIn: 0, heatPrimaryOut: 0, heatCabinIn: 0, heatCabinOut: 0,
    radArea: 0, irradiance: 0, illuminated: 1, accel: 0, wheelSat: 0, rcsUse: 0, mainUse: 0, tankHeat: 0, tankExposure: 1, aeroQ: 0, dustFlux: 0, particleRate: 0, bField: v3() };
}

export const shipMass = (s: ShipState) => SHIP.dryMass + s.lh2 + s.n2h4 + s.cargo + tanksMass(s.tanks);

/** Masa de los tanques desmontables acoplados (estructura y LH₂). */
export const tanksMass = (tanks: number[] | undefined) => (tanks ?? []).reduce((a, t) => a + SHIP.dropTank.dry + t, 0);
/** LH₂ total a bordo: tanque central y desmontables. */
export const lh2Total = (s: { lh2: number; tanks?: number[] }) => s.lh2 + (s.tanks ?? []).reduce((a, t) => a + t, 0);
/** Capacidad total de LH₂ (con todos los tanques desmontables llenos). */
export const lh2Capacity = () => SHIP.lh2Max + SHIP.dropTank.slots * SHIP.dropTank.lh2;

/**
 * Saca LH₂: primero del último tanque desmontable que tiene (los de afuera), después del tanque central. Los vacíos
 * quedan acoplados hasta que se los suelta (sim/tankRelease.ts). Devuelve cuántos se vaciaron ahora.
 */
export function drawLH2(s: ShipState, kg: number): number {
  let left = kg, emptied = 0;
  const T = s.tanks ?? [];
  for (let i = T.length - 1; i >= 0 && left > 0; i--) {
    if (T[i] <= 0) continue;
    const q = Math.min(T[i], left);
    T[i] -= q; left -= q;
    if (T[i] <= 0.5) { T[i] = 0; emptied++; }
  }
  if (left > 0) s.lh2 = Math.max(0, s.lh2 - left);
  return emptied;
}

/**
 * Propulsante para planificar: masa sin LH₂ (seca, hidracina, carga), tanque central y desmontables. Con funciones
 * puras para el Δv de un encendido con los tanques que se sueltan al vaciarse (relación de masas por etapas).
 */
export interface FuelState { base: number; core: number; tanks: number[] }
export const fuelState = (s: ShipState): FuelState => ({ base: SHIP.dryMass + s.n2h4 + s.cargo, core: s.lh2, tanks: [...(s.tanks ?? [])] });
export const fsMass = (f: FuelState) => f.base + f.core + tanksMass(f.tanks);
export const fsLH2 = (f: FuelState) => f.core + f.tanks.reduce((a, t) => a + t, 0);
/** Lo que hierve sale de los desmontables primero. */
export function fsBoil(f: FuelState, kg: number): FuelState {
  const g: FuelState = { base: f.base, core: f.core, tanks: [...f.tanks] };
  let left = kg;
  while (left > 0 && g.tanks.length) { const i = g.tanks.length - 1, q = Math.min(g.tanks[i], left); g.tanks[i] -= q; left -= q; if (g.tanks[i] <= 0.5) g.tanks.pop(); else break; }
  g.core = Math.max(0, g.core - left);
  return g;
}
/** Estado después de un encendido de Δv, sin tocar `reserve` kg del tanque central. Null si no alcanza. */
export function fsBurn(f: FuelState, dv: number, reserve = 0): FuelState | null {
  const g: FuelState = { base: f.base, core: f.core, tanks: [...f.tanks] };
  let need = dv;
  while (need > 1e-6) {
    const m = fsMass(g);
    if (g.tanks.length) {
      const i = g.tanks.length - 1, avail = MAIN_VE * Math.log(m / (m - g.tanks[i]));
      if (avail >= need) { g.tanks[i] -= m * (1 - Math.exp(-need / MAIN_VE)); need = 0; if (g.tanks[i] <= 0.5) g.tanks.pop(); }
      else { need -= avail; g.tanks.pop(); }
    } else {
      const usable = Math.max(0, g.core - reserve), avail = usable > 0 ? MAIN_VE * Math.log(m / (m - usable)) : 0;
      if (avail + 1e-6 < need) return null;
      g.core -= m * (1 - Math.exp(-need / MAIN_VE)); need = 0;
    }
  }
  return g;
}
/** Δv disponible con los tanques que se sueltan al vaciarse y la reserva de la nave (fracción del central). */
export function fsDv(f: FuelState, reserveFrac = SHIP.reserveFrac): number {
  const g: FuelState = { base: f.base, core: f.core, tanks: [...f.tanks] };
  let dv = 0;
  while (g.tanks.length) { const m = fsMass(g), i = g.tanks.length - 1; dv += MAIN_VE * Math.log(m / (m - g.tanks[i])); g.tanks.pop(); }
  const m = fsMass(g), usable = (1 - reserveFrac) * g.core;
  return dv + (usable > 0 ? MAIN_VE * Math.log(m / (m - usable)) : 0);
}

/**
 * Ebullición del LH₂ (kg/s): fuga térmica del tanque más la luz que absorbe (área efectiva 40 m² × α), menos lo que
 * extrae el criocooler. Cerca de la Tierra (1361 W/m²) el criocooler da abasto; en Venus (≈ 2600 W/m²) hierven ≈ 250 kg
 * por día al sol y los tanques se vacían en meses. La usan el sistema y el piloto IA (que la descuenta al esperar).
 */
export function tankBoilRate(s: ShipState, irradiance: number, illuminated: number, cryoOn: boolean, exposure = 1): number {
  const T = SHIP.thermal;
  const heat = T.tankLeakBase + T.tankAbsorb * irradiance * 40 * illuminated * exposure;
  const cooling = cryoOn && ok(s, 'cryo') ? T.cryoCooling * health(s, 'cryo') : 0;
  return Math.max(0, heat - cooling) / T.h2Vaporization;
}

/**
 * Cuánto del tanque de LH₂ ve el Sol según la actitud, relativo a tenerlo de costado: el área proyectada del cilindro
 * (domo de punta · |cos θ| + costado · sen θ, con θ el ángulo entre el eje de la nave y el Sol). De punta, el domo queda
 * en gran parte a la sombra del módulo habitable (proa al Sol) o del escudo del reactor (popa al Sol): con la popa al Sol
 * llega ≈ 22 % de la luz, como las etapas criogénicas que se orientan para viajes largos. Unos grados de error ya
 * cuentan (a 10°, ≈ 39 %).
 */
export function tankSunExposure(q: Quat, starDir: Vec3): number {
  const S = SHIP.thermal.tankShade, c = dot(qRotate(q, v3(1, 0, 0)), starDir), sn = Math.sqrt(Math.max(0, 1 - c * c));
  return ((c > 0 ? S.endFwd : S.endAft) * Math.abs(c) + S.side * sn) / S.side;
}
/** Exposición del tanque con la popa al Sol y el error de apuntado típico del asistente (≈ 2°). */
export const SHADE_EXPOSURE = (SHIP.thermal.tankShade.endAft * Math.cos(2 * Math.PI / 180) + SHIP.thermal.tankShade.side * Math.sin(2 * Math.PI / 180)) / SHIP.thermal.tankShade.side;

/** Tensor de inercia en ejes nave: la diagonal (x, y, z) y el elemento I_yz = −Σ m·y·z (los productos con x son nulos:
 *  los desmontables van de a pares opuestos y sus centros a la misma x). */
export interface Inertia extends Vec3 { yz: number }

/**
 * Tensor de inercia en ejes nave: seca + LH₂ del tanque central + cada desmontable acoplado (su estructura y lo que le
 * queda de LH₂) en su puesto de la cuna. `inertiaTank` es un desmontable lleno promediado sobre la cuna; cada puesto
 * suma lo que se aparta de ese promedio (Steiner con su ángulo a): m·R²·(sen²a − ½) en y, m·R²·(cos²a − ½) en z y el
 * producto −m·R²·sen a·cos a. Con la cuna llena o vacía se anula; con un solo par (o cualquier ocupación parcial) el
 * tensor deja de ser axisimétrico: un par a 10,5 m aporta ≈ 1,1·10⁷ kg·m² en un solo plano transversal, que cambia la
 * actitud de equilibrio del gradiente y el eje intermedio. Antes se promediaba siempre (I_y = I_z, sin productos).
 * El centro de masa se sigue suponiendo fijo en el eje (aproximación declarada), también con un par desparejo de LH₂.
 */
export function inertia(s: ShipState): Inertia {
  const D = SHIP.inertiaDry, P = SHIP.inertiaPropFull, T = SHIP.inertiaTank, f = s.lh2 / SHIP.lh2Max, DT = SHIP.dropTank;
  const tanks = s.tanks ?? [], sl = s.tankSlots && s.tankSlots.length === tanks.length ? s.tankSlots : null;
  const mR2 = (DT.lh2 + DT.dry) * DT.arm * DT.arm;
  let x = D[0] + f * P[0], y = D[1] + f * P[1], z = D[2] + f * P[2], yz = 0;
  tanks.forEach((t, i) => {
    const k = (t + DT.dry) / (DT.lh2 + DT.dry), a = DT.angles[sl ? sl[i] : i];
    x += k * T[0]; y += k * T[1]; z += k * T[2];
    if (a === undefined) return;
    const c = Math.cos(a), sn = Math.sin(a);
    y += k * mR2 * (sn * sn - 0.5); z += k * mR2 * (c * c - 0.5); yz -= k * mR2 * sn * c;
  });
  return { x, y, z, yz };
}

/** I·ω con el tensor completo. */
export function inertiaMul(I: Inertia, w: Vec3): Vec3 {
  return v3(I.x * w.x, I.y * w.y + I.yz * w.z, I.yz * w.y + I.z * w.z);
}

/** I⁻¹·L con el tensor completo (el bloque yz se invierte aparte). */
export function inertiaSolve(I: Inertia, L: Vec3): Vec3 {
  const det = I.y * I.z - I.yz * I.yz;
  return v3(L.x / I.x, (I.z * L.y - I.yz * L.z) / det, (I.y * L.z - I.yz * L.y) / det);
}

/**
 * Ejes principales: giro φ alrededor de x que diagonaliza el bloque yz (|φ| ≤ 45°, sin intercambiar ejes: con el tensor
 * diagonal, φ = 0) y los momentos principales. Un vector en ejes nave pasa a principales con
 * (x, c·y + s·z, −s·y + c·z), c = cos φ, s = sen φ.
 */
export function principalAxes(I: Inertia): { I: Vec3; c: number; s: number } {
  if (I.yz === 0) return { I: v3(I.x, I.y, I.z), c: 1, s: 0 };
  const phi = I.y === I.z ? Math.sign(I.yz) * Math.PI / 4 : 0.5 * Math.atan((2 * I.yz) / (I.y - I.z));
  const c = Math.cos(phi), s = Math.sin(phi);
  return { I: v3(I.x, c * c * I.y + 2 * s * c * I.yz + s * s * I.z, s * s * I.y - 2 * s * c * I.yz + c * c * I.z), c, s };
}

const ok = (s: ShipState, id: string) => s.components[id].status !== 'falla' && s.components[id].status !== 'aislado';
const health = (s: ShipState, id: string) => (ok(s, id) ? s.components[id].health : 0);

/** Fuerzas y torques que efectivamente producen los actuadores para unos controles dados. */
export interface Actuation { forceBody: Vec3; torqueRcs: Vec3; torqueWheel: Vec3; mdotMain: number; mdotRcs: number; thrustMain: number }

/** Torque con el que el RCS desatura las ruedas (N·m): 150 en la Golondrina, a escala del momento máximo en la Albatros. */
export const desatTorque = () => 0.006 * SHIP.wheels.hMax;

/**
 * Las ruedas (4 en pirámide, redundantes) se modelan con envolvente esférica: |h| ≤ hMax y |τ| ≤ torque, en la dirección
 * pedida. Antes eran tres ruedas independientes con tope por eje (un cubo: hasta √3 veces más momento en diagonal).
 * `desat = false`: sin la desaturación automática (sobre rieles se dosifica aparte, `desatOnRails`).
 */
export function actuate(s: ShipState, c: Controls, desat = true): Actuation {
  const R = SHIP.rcs;
  const rcsOk = ok(s, 'rcs') && s.n2h4 > 0;
  const rcsH = health(s, 'rcs');
  // traslación RCS
  const fx = rcsOk ? clamp(c.trans.x, -1, 1) * R.thrust * R.perAxisFwd * rcsH : 0;
  const fy = rcsOk ? clamp(c.trans.y, -1, 1) * R.thrust * R.perAxis * rcsH : 0;
  const fz = rcsOk ? clamp(c.trans.z, -1, 1) * R.thrust * R.perAxis * rcsH : 0;
  // rotación: ruedas primero, RCS para el resto
  const W = SHIP.wheels;
  const wOk = ok(s, 'wheels');
  const tauMaxRcs = v3(2 * R.thrust * R.armRoll, 2 * R.thrust * R.armPitchYaw, 2 * R.thrust * R.armPitchYaw);
  const want = v3(clamp(c.rot.x, -1, 1), clamp(c.rot.y, -1, 1), clamp(c.rot.z, -1, 1));
  const demand = v3(want.x * (tauMaxRcs.x + W.torque), want.y * (tauMaxRcs.y + W.torque), want.z * (tauMaxRcs.z + W.torque));
  let tw = wOk ? v3(clamp(demand.x, -W.torque, W.torque), clamp(demand.y, -W.torque, W.torque), clamp(demand.z, -W.torque, W.torque)) : v3();
  const twl = len(tw);
  if (twl > W.torque) tw = scale(tw, W.torque / twl);
  // saturación: con |h| en el tope, la componente del torque que lo haría crecer (ḣ = −τ) no se puede dar
  const hl = len(s.hw), u = hl > 0 ? scale(s.hw, 1 / hl) : v3();
  if (wOk && hl >= W.hMax * (1 - 1e-9)) { const k = dot(tw, u); if (k < 0) tw = add(tw, scale(u, -k)); }
  const tr = v3();
  for (const ax of ['x', 'y', 'z'] as const) {
    let rest = demand[ax] - tw[ax];
    if (Math.abs(rest) < 5) rest = 0;
    tr[ax] = rcsOk ? clamp(rest, -tauMaxRcs[ax], tauMaxRcs[ax]) * rcsH : 0;
  }
  // desaturación automática: la rueda devuelve momento mientras el RCS compensa (torque neto nulo sobre el casco)
  if (desat && wOk && rcsOk && hl > 0.8 * W.hMax) {
    const d = Math.min(desatTorque(), W.torque - len(tw));
    if (d > 0) { tw = add(tw, scale(u, d)); tr.x -= u.x * d; tr.y -= u.y * d; tr.z -= u.z * d; }
  }
  // consumo de hidracina: cada N de empuje cuesta 1/ve kg/s (torque/brazo = empuje de un par)
  const rcsThrust = Math.abs(fx) + Math.abs(fy) + Math.abs(fz)
    + Math.abs(tr.x) / R.armRoll + Math.abs(tr.y) / R.armPitchYaw + Math.abs(tr.z) / R.armPitchYaw;
  const mainOk = ok(s, 'main') && lh2Total(s) > 0 && ok(s, 'reactor');
  const thrustMain = mainOk ? clamp(c.throttle, 0, 1) * SHIP.main.thrust * health(s, 'main') : 0;
  return {
    forceBody: v3(fx + thrustMain, fy, fz),
    torqueRcs: tr, torqueWheel: tw,
    mdotMain: thrustMain / MAIN_VE,
    mdotRcs: rcsOk ? rcsThrust / RCS_VE : 0,
    thrustMain,
  };
}

/** Cuerpo que ejerce marea sobre la nave: su μ y la posición de la nave respecto de él (marco inercial) al principio y
 *  al final del paso (en el medio se interpola). */
export interface TidalSource { mu: number; r0: Vec3; r1: Vec3 }

/**
 * Torque de gradiente gravitatorio en el marco nave: τ = Σ 3μ/|r|⁵ · (r_b × I·r_b), con r_b la posición de la nave
 * respecto de cada cuerpo, en ejes nave (Hughes, *Spacecraft Attitude Dynamics*; Orbiter lo modela igual). Lleva el eje
 * de menor inercia hacia la vertical local. En órbita baja de la Tierra, fuera del equilibrio, es ≈ 1,5·n²·ΔI: ≈ 6 N·m
 * en la Golondrina, ≈ 150 N·m en la Albatros cargada; sin él las ruedas no se cargaban nunca y las estaciones radiales
 * no tenían por qué estar así. `f` es la fracción del paso (0…1).
 */
export function gravityGradientTorque(q: Quat, I: Vec3 & { yz?: number }, src: readonly TidalSource[] | undefined, f = 0): Vec3 {
  const Iyz = I.yz ?? 0;
  let tx = 0, ty = 0, tz = 0;
  if (!src) return v3();
  for (const c of src) {
    // dirección interpolada sobre la cuerda y distancia interpolada aparte (con la cuerda sola, en 300 s de órbita baja
    // la distancia a mitad del paso salía un 1,4 % corta y el torque un 4 % largo)
    const l0 = len(c.r0), l1 = len(c.r1);
    let p = v3(c.r0.x + (c.r1.x - c.r0.x) * f, c.r0.y + (c.r1.y - c.r0.y) * f, c.r0.z + (c.r1.z - c.r0.z) * f);
    const lp = len(p);
    if (lp > 0) p = scale(p, (l0 + (l1 - l0) * f) / lp);
    const r = qRotateInv(q, p);
    const r2 = r.x * r.x + r.y * r.y + r.z * r.z, k = (3 * c.mu) / (r2 * r2 * Math.sqrt(r2));
    const ix = I.x * r.x, iy = I.y * r.y + Iyz * r.z, iz = Iyz * r.y + I.z * r.z;
    tx += k * (r.y * iz - r.z * iy); ty += k * (r.z * ix - r.x * iz); tz += k * (r.x * iy - r.y * ix);
  }
  return v3(tx, ty, tz);
}

export interface AttitudeOpts {
  /** Cuerpos cuyo gradiente gravitatorio se aplica (torque externo, como el del RCS). */
  tidal?: readonly TidalSource[];
  /** Giro libre (sin actuadores, a gran aceleración temporal): subpasos de 4.º orden según la escala de tiempo más corta
   *  del movimiento (la rotación más rápida que permite la energía, o la libración por marea), de 0,05 a 10 s, en vez
   *  de 0,05 s fijos. */
  free?: boolean;
  /** Tope del subpaso del giro libre (s; por omisión 10). El salto de tiempo lo sube: con la nave casi quieta, la escala
   *  de la libración en órbita baja es de minutos. */
  hsMax?: number;
  /** Piso del subpaso del giro libre (s; por omisión 0,05; nunca más de 1,5 rad de giro por subpaso): el salto de tiempo
   *  acota así su costo. */
  hsMin?: number;
}

/**
 * Avanza la actitud dt segundos: ecuaciones de Euler con ruedas, I·ω̇ = τ_RCS + τ_marea + τ_ruedas − ω × (I·ω + h_ruedas).
 * Se integra el momento angular total (casco + ruedas) en el marco nave, L_b = I·ω + h, que sólo cambia por los torques
 * externos (el RCS y el gradiente gravitatorio; el de las ruedas es interno: pasa momento del rotor al casco). Cada
 * subpaso es medio impulso, giro libre y medio impulso. El giro libre es la partición de Lie–Poisson por ejes (Touma y
 * Wisdom 1994; McLachlan 1993): H = Σ (L_i − h_i)²/2I_i se parte en sus tres términos, y cada uno es una rotación exacta
 * alrededor de un eje del cuerpo (gira la nave y, en sentido contrario, L_b), en el orden simétrico x½ y½ z y½ x½.
 * Así |L| se conserva exactamente y la energía no deriva (el error queda acotado): el punto medio de antes inventaba un
 * 42 % de energía por día en un tumbo cerca del eje intermedio con los subpasos largos del giro libre, y el Euler
 * explícito de antes de eso, un 12 % en 4 h. En el giro libre, los subpasos se componen a 4.º orden (Yoshida 1990).
 * La rueda no pasa de su momento máximo (|h| ≤ hMax): el torque que no puede dar no llega al casco.
 */
export function stepAttitude(s: ShipState, act: Actuation, dt: number, opts: AttitudeOpts = {}) {
  // se integra en ejes principales (un giro φ alrededor de x; con el tensor diagonal, φ = 0): q_p = q ⊗ R(x, φ) y los
  // vectores del marco nave pasan a principales; al final se vuelve al marco nave
  const P = principalAxes(inertia(s)), I = P.I, Ix = I.x, Iy = I.y, Iz = I.z, pc = P.c, ps = P.s;
  const toP = (v: Vec3) => (ps === 0 ? v : v3(v.x, pc * v.y + ps * v.z, -ps * v.y + pc * v.z));
  const fromP = (x: number, y: number, z: number) => (ps === 0 ? v3(x, y, z) : v3(x, pc * y - ps * z, ps * y + pc * z));
  const ch = Math.sqrt((1 + pc) / 2), sh = ps / (2 * ch);
  const hMax = SHIP.wheels.hMax;
  const tidal = opts.tidal && opts.tidal.length ? opts.tidal : undefined;
  let qw = s.q.w * ch - s.q.x * sh, qx = s.q.x * ch + s.q.w * sh, qy = s.q.y * ch + s.q.z * sh, qz = s.q.z * ch - s.q.y * sh;
  const hw0 = toP(s.hw), w0 = toP(s.w);
  let hx = hw0.x, hy = hw0.y, hz = hw0.z;
  let Lx = Ix * w0.x + hx, Ly = Iy * w0.y + hy, Lz = Iz * w0.z + hz;
  let hs = 0.05;
  if (opts.free) {
    // la rotación más rápida que permite la energía del casco (en un tumbo, ω pasa de un eje a otro: con la ω inicial
    // los subpasos quedaban largos cuando el giro se volcaba hacia el eje de menor inercia) y la libración por marea
    let tid = 0;
    for (const c of tidal ?? []) { const r = len(c.r0); tid += c.mu / (r * r * r); }
    const ke2 = (Lx - hx) ** 2 / Ix + (Ly - hy) ** 2 / Iy + (Lz - hz) ** 2 / Iz;
    const rate = Math.sqrt(ke2 / Math.min(Ix, Iy, Iz)) + Math.sqrt(3 * tid);
    // el piso nunca pasa de 1,5 rad por subpaso: cerca de π la partición se vuelve inestable (un tumbo de 0,03 rad/s
    // cerca del eje intermedio con subpasos de 26 s pasaba en 30 días a 0,37 rad/s sobre el eje menor)
    const lo = Math.max(0.05, Math.min(opts.hsMin ?? 0.05, 1.5 / Math.max(rate, 1e-12)));
    hs = clamp(0.5 / Math.max(rate, 1e-12), lo, Math.max(lo, opts.hsMax ?? 10));
  }
  const n = Math.min(20_000, Math.max(1, Math.ceil(dt / hs)));
  const h = dt / n;
  const tw = toP(act.torqueWheel), tr = toP(act.torqueRcs);
  // medio paso de actuadores: torques externos (RCS, marea) al total; el de las ruedas mueve h_ruedas (con su tope)
  const kick = (hk: number, f: number) => {
    let ex = tr.x, ey = tr.y, ez = tr.z;
    if (tidal) { const g = gravityGradientTorque({ w: qw, x: qx, y: qy, z: qz }, I, tidal, f); ex += g.x; ey += g.y; ez += g.z; }
    Lx += ex * hk; Ly += ey * hk; Lz += ez * hk;
    if (tw.x === 0 && tw.y === 0 && tw.z === 0) return;
    const nx = hx - tw.x * hk, ny = hy - tw.y * hk, nz = hz - tw.z * hk;
    const m = Math.max(hMax, Math.hypot(hx, hy, hz)), l = Math.hypot(nx, ny, nz), k = l > m ? m / l : 1;
    hx = nx * k; hy = ny * k; hz = nz * k;
  };
  // rotaciones exactas alrededor de cada eje del cuerpo: q ← q ⊗ R(e_i, θ) y L_b ← R(e_i, −θ)·L_b, θ = (L_i − h_i)/I_i·τ
  const rx = (tau: number) => {
    const th = ((Lx - hx) / Ix) * tau, c = Math.cos(th), sn = Math.sin(th), y = Ly, z = Lz;
    Ly = c * y + sn * z; Lz = c * z - sn * y;
    const cw = Math.cos(th / 2), sw = Math.sin(th / 2), w = qw, x = qx, yy = qy, zz = qz;
    qw = w * cw - x * sw; qx = w * sw + x * cw; qy = yy * cw + zz * sw; qz = zz * cw - yy * sw;
  };
  const ry = (tau: number) => {
    const th = ((Ly - hy) / Iy) * tau, c = Math.cos(th), sn = Math.sin(th), x = Lx, z = Lz;
    Lx = c * x - sn * z; Lz = sn * x + c * z;
    const cw = Math.cos(th / 2), sw = Math.sin(th / 2), w = qw, xx = qx, yy = qy, zz = qz;
    qw = w * cw - yy * sw; qx = xx * cw - zz * sw; qy = w * sw + yy * cw; qz = xx * sw + zz * cw;
  };
  const rz = (tau: number) => {
    const th = ((Lz - hz) / Iz) * tau, c = Math.cos(th), sn = Math.sin(th), x = Lx, y = Ly;
    Lx = c * x + sn * y; Ly = c * y - sn * x;
    const cw = Math.cos(th / 2), sw = Math.sin(th / 2), w = qw, xx = qx, yy = qy, zz = qz;
    qw = w * cw - zz * sw; qx = xx * cw + yy * sw; qy = yy * cw - xx * sw; qz = w * sw + zz * cw;
  };
  const leap = (tau: number, fa: number, fb: number) => {
    kick(tau / 2, fa);
    rx(tau / 2); ry(tau / 2); rz(tau); ry(tau / 2); rx(tau / 2);
    const l = Math.hypot(qw, qx, qy, qz); qw /= l; qx /= l; qy /= l; qz /= l;
    kick(tau / 2, fb);
  };
  const W1 = 1 / (2 - Math.cbrt(2)), W0 = 1 - 2 * W1;
  for (let k = 0; k < n; k++) {
    const f0 = k / n, f1 = (k + 1) / n;
    if (!opts.free) leap(h, f0, f1);
    else {
      const fa = f0 + W1 / n, fb = fa + W0 / n;
      leap(W1 * h, f0, fa); leap(W0 * h, fa, fb); leap(W1 * h, fb, f1);
    }
  }
  s.hw = fromP(hx, hy, hz);
  s.q = { w: qw * ch + qx * sh, x: qx * ch - qw * sh, y: qy * ch - qz * sh, z: qz * ch + qy * sh };
  s.w = fromP((Lx - hx) / Ix, (Ly - hy) / Iy, (Lz - hz) / Iz);
}

/** ¿Le queda a la nave con qué mover su actitud? Ruedas sanas y no saturadas, o RCS con hidracina. */
export function attitudeAuthority(s: ShipState): boolean {
  return (ok(s, 'wheels') && len(s.hw) < 0.99 * SHIP.wheels.hMax) || (ok(s, 'rcs') && s.n2h4 > 0);
}

/**
 * Desaturación sobre rieles (aceleración temporal > ×100): el RCS devuelve el momento de las ruedas que pasa del 80 % del
 * máximo, a lo sumo `desatTorque()`·dt y sin pasarse (con pasos de 300 s, el torque constante del actuador lo llevaba al
 * otro lado del tope). Antes, a gran aceleración temporal se cobraba la hidracina de la desaturación pero las ruedas no se
 * descargaban: ≈ 500 kg por día, el tanque entero de la Golondrina en poco más de un día. Torque neto nulo sobre el casco.
 * Devuelve el torque medio del RCS (marco nave) y su consumo.
 */
export function desatOnRails(s: ShipState, dt: number): { torqueRcs: Vec3; torqueWheel: Vec3; mdotRcs: number } {
  const W = SHIP.wheels, R = SHIP.rcs, hl = len(s.hw), lim = 0.8 * W.hMax;
  if (!(dt > 0) || hl <= lim || !ok(s, 'wheels') || !ok(s, 'rcs') || s.n2h4 <= 0) return { torqueRcs: v3(), torqueWheel: v3(), mdotRcs: 0 };
  const d = Math.min(hl - lim, desatTorque() * dt), u = scale(s.hw, 1 / hl);
  s.hw = scale(s.hw, (hl - d) / hl);
  const tr = scale(u, -d / dt);
  const thrust = Math.abs(tr.x) / R.armRoll + Math.abs(tr.y) / R.armPitchYaw + Math.abs(tr.z) / R.armPitchYaw;
  return { torqueRcs: tr, torqueWheel: scale(tr, -1), mdotRcs: thrust / RCS_VE };
}

/**
 * Actitud sostenida sobre rieles (aceleración temporal > ×100 con un asistente de apuntado ya convergido: aproximación
 * declarada). El asistente fija la orientación qT y la velocidad angular ωT (marco nave; en las actitudes LVLH, el giro
 * del marco orbital) y las ruedas guardan todo el momento angular que sobra: h = qT⁻¹·L − I·ωT, con L el momento total
 * (inercial) que ya incluye el torque externo del paso. Así nada se crea ni se borra: el giro residual del casco al
 * entrar en rieles y el gradiente gravitatorio pasan a las ruedas, y en una actitud LVLH el momento guardado gira en el
 * marco nave (el término giroscópico ω × h). Antes el casco quedaba quieto sin cargar las ruedas (se borraba su
 * momento angular gratis) y el gradiente se sumaba a h en el marco nave aunque la nave girara. Lo que pase del 80 % del
 * máximo lo desatura el RCS a su ritmo, cobrando la hidracina; sin ruedas, el RCS sostiene todo. Si ni así alcanza
 * (ruedas saturadas, sin RCS o sin hidracina), el sobrante queda en el casco, que empieza a girar: `held` = false.
 */
export function holdOnRails(s: ShipState, L: Vec3, qT: Quat, wT: Vec3, dt: number): { torqueRcs: Vec3; torqueWheel: Vec3; mdotRcs: number; held: boolean } {
  const I = inertia(s), W = SHIP.wheels, R = SHIP.rcs;
  const wOk = ok(s, 'wheels'), rOk = ok(s, 'rcs') && s.n2h4 > 0;
  const hw0 = s.hw;
  let hw = sub(qRotateInv(qT, L), inertiaMul(I, wT));
  const cap = wOk ? W.hMax : 0, lim = wOk ? 0.8 * W.hMax : 0;
  let tr = v3(), mdot = 0;
  const hl = len(hw);
  if (rOk && dt > 0 && hl > lim) {
    const u = scale(hw, 1 / hl);
    // kg de hidracina por N·m·s devuelto (torque/brazo = empuje de un par) y ritmo: el de la desaturación o, sin ruedas,
    // el del RCS entero
    const per = (Math.abs(u.x) / R.armRoll + Math.abs(u.y) / R.armPitchYaw + Math.abs(u.z) / R.armPitchYaw) / RCS_VE;
    const rate = wOk ? desatTorque() : 2 * R.thrust * Math.min(R.armRoll, R.armPitchYaw) * health(s, 'rcs');
    const d = Math.max(0, Math.min(hl - lim, rate * dt, s.n2h4 / per));
    hw = scale(hw, (hl - d) / hl);
    tr = scale(u, -d / dt); mdot = (d * per) / dt;
  }
  let w = wT, held = true;
  const l2 = len(hw);
  if (l2 > cap * (1 + 1e-12) + 1e-9) {
    const k = cap / l2, ex = scale(hw, 1 - k);
    hw = scale(hw, k); w = add(wT, inertiaSolve(I, ex));
    held = len(sub(w, wT)) < 1e-5;   // un sobrante ínfimo (el redondeo, el error de la navegación) no cuenta como perderla
  }
  s.q = qT; s.w = w; s.hw = hw;
  return { torqueRcs: tr, torqueWheel: dt > 0 ? scale(sub(hw, hw0), -1 / dt) : v3(), mdotRcs: mdot, held };
}

/** Aceleración propia en el marco inercial producida por la actuación (sin gravedad). */
export function thrustAccelInertial(s: ShipState, act: Actuation, mass: number): Vec3 {
  return scale(qRotate(s.q, act.forceBody), 1 / mass);
}

// ── Entorno que los sistemas necesitan (calculado por la simulación desde la verdad) ──
export interface Environment {
  irradiance: number;          // W/m² de la estrella en la posición de la nave (con sombra)
  starDir: Vec3;               // unitario hacia la estrella (marco sistema)
  illuminated: number;         // 0…1
  planetIR: number;            // W/m² infrarrojo de planetas cercanos
  doseRateExt: number;         // Sv/s sin blindaje
  dustDensity: number;         // partículas/m³
  dustRelSpeed: number;        // m/s relativa al polvo
  bField: Vec3;
  particleBase: number;        // cuentas/s del detector por radiación
}

export interface SystemsInput {
  act: Actuation;
  warpPowerDraw: number;       // W que el motor de pliegue toma del bus (sostén durante el tránsito)
  warpHeatToRing: number;      // W de calor directo al anillo
  stationUmbilical: boolean;   // acoplado: la estación provee energía y refrigeración
}

const RAD_SEGMENTS = ['rad_p1', 'rad_p2', 'rad_s1', 'rad_s2'];

/** Área efectiva de radiadores primarios (m² de planta, dos caras) según daño y refrigerante. */
export function primaryRadArea(s: ShipState): number {
  const seg = SHIP.thermal.radPrimaryArea / 4;
  let a = 0;
  for (const id of RAD_SEGMENTS) {
    const c = s.components[id];
    if (c.status === 'falla' || c.status === 'aislado') continue;
    const wing = id.startsWith('rad_p') ? s.coolant.port : s.coolant.stbd;
    a += seg * c.health * clamp((wing - 0.35) / 0.65, 0, 1);
  }
  return s.radDeployed ? a : a * 0.08;
}

/**
 * Avanza energía, calor, soporte vital y masa de propulsante dt segundos.
 * Devuelve eventos de texto para el registro (averías automáticas, desconexiones).
 */
export function stepSystems(s: ShipState, env: Environment, inp: SystemsInput, dt: number, rand: () => number): string[] {
  const events: string[] = [];
  const T = SHIP.thermal;
  const burning = inp.act.thrustMain > 0;

  // ── Propulsante ──
  const dropped = drawLH2(s, inp.act.mdotMain * dt);
  if (dropped) events.push(`Tanque desmontable vacío (sigue acoplado: se suelta de a pares desde SISTEMAS).`);
  s.n2h4 = Math.max(0, s.n2h4 - inp.act.mdotRcs * dt);

  // ── Generación eléctrica ──
  const reactorOk = ok(s, 'reactor');
  const pMaxE = SHIP.reactor.maxElectric * health(s, 'reactor');
  // protección térmica: el reactor se reduce solo si el primario se acerca al límite
  let tripFactor = 1;
  if (s.tPrimary > T.primaryTrip) tripFactor = clamp(1 - (s.tPrimary - T.primaryTrip) / (T.primaryMax - T.primaryTrip), 0, 1);
  let pGen = 0;
  if (reactorOk) pGen = burning ? Math.min(SHIP.reactor.thrustModeElectric, pMaxE) : pMaxE * clamp(s.reactorSet, 0, 1) * tripFactor;
  const reactorWaste = burning ? 0 : (pGen / SHIP.reactor.efficiency) * (1 - SHIP.reactor.efficiency);
  if (burning) s.burnHeatIntegral = SHIP.reactor.thrustThermal * clamp(inp.act.thrustMain / SHIP.main.thrust, 0, 1);
  if (burning) s.lastBurnEnd = s.mt;
  const decay = (s.mt - s.lastBurnEnd) < 5 * SHIP.reactor.decayTau
    ? SHIP.reactor.decayFrac * s.burnHeatIntegral * Math.exp(-(s.mt - s.lastBurnEnd) / SHIP.reactor.decayTau) : 0;

  // ── Cargas ──
  const L = SHIP.loads;
  // el criorrefrigerador regula su potencia según el calor que tiene que extraer (fuga del aislamiento y Sol sobre los
  // tanques), con un piso del 15 % para mantener girando las turbinas; a plena extracción pide cryoPower
  const tankExposure = env.irradiance > 0 ? tankSunExposure(s.q, env.starDir) : 1;
  const tankHeat = T.tankLeakBase + T.tankAbsorb * env.irradiance * 40 * env.illuminated * tankExposure;
  const cryoDuty = clamp(tankHeat / T.cryoCooling, 0.15, 1);
  type Load = { id: string; p: number; prio: number; heat: 'cabin' | 'primary' | 'ring' };
  const loads: Load[] = [
    { id: 'Soporte vital', p: ok(s, 'life') ? L.lifeSupport : 0, prio: 0, heat: 'cabin' },
    { id: 'Aviónica', p: L.avionics, prio: 0, heat: 'cabin' },
    { id: 'Bombas', p: L.pumps, prio: 1, heat: 'primary' },
    { id: 'Ruedas', p: SHIP.wheels.powerBase + SHIP.wheels.powerPerNm * (Math.abs(inp.act.torqueWheel.x) + Math.abs(inp.act.torqueWheel.y) + Math.abs(inp.act.torqueWheel.z)), prio: 1, heat: 'cabin' },
    { id: 'Criocooler', p: s.cryo && ok(s, 'cryo') ? T.cryoPower * cryoDuty : 0, prio: 2, heat: 'cabin' },
    { id: 'Comunicaciones', p: ok(s, 'comms') ? L.comms * 0.3 : 0, prio: 3, heat: 'cabin' },
    { id: 'Laboratorio', p: L.lab, prio: 4, heat: 'cabin' },
    { id: 'Pliegue (sostén)', p: inp.warpPowerDraw, prio: 1, heat: 'primary' }, // intercambiador activo del anillo → primario
  ];
  for (const id of Object.keys(INSTRUMENT_POWER) as InstrumentId[]) {
    // el transmisor del radar se refrigera con el circuito primario; el resto de los instrumentos, con el de cabina
    if (s.instruments[id] && ok(s, id)) loads.push({ id: `Instr. ${id}`, p: INSTRUMENT_POWER[id], prio: 3, heat: id === 'radar' ? 'primary' : 'cabin' });
  }
  const accRoom = SHIP.accumulator.capacity - s.accumulator;
  const accCharge = ok(s, 'accumulator') ? Math.min(s.accChargeSet, SHIP.accumulator.maxCharge, accRoom / dt) : 0;
  loads.push({ id: 'Carga acumulador', p: Math.max(0, accCharge), prio: 5, heat: 'primary' });

  let supply = pGen + (inp.stationUmbilical ? 500_000 : 0);
  const batAvail = ok(s, 'battery') ? Math.min(SHIP.battery.maxRate, s.battery / dt) : 0;
  // asignación por prioridad
  loads.sort((a, b) => a.prio - b.prio);
  let used = 0;
  const shed: string[] = [];
  const served: Load[] = [];
  for (const ld of loads) {
    if (ld.p <= 0) continue;
    // el acumulador se carga sólo con el excedente de generación (o el umbilical), nunca con la batería; recortar su
    // carga es regulación normal, no una desconexión: no dispara el aviso de ENERGÍA
    if (ld.id === 'Carga acumulador') {
      const room = Math.max(0, Math.min(ld.p, supply - used));
      if (room > 0) { served.push({ ...ld, p: room }); used += room; }
      continue;
    }
    if (used + ld.p <= supply + batAvail) { used += ld.p; served.push(ld); }
    else {
      // la carga del acumulador y laboratorio se recortan parcialmente
      const room = supply + batAvail - used;
      if (room > 0 && (ld.prio >= 4)) { served.push({ ...ld, p: room }); used += room; }
      shed.push(ld.id);
    }
  }
  const batFlow = supply - used; // + carga batería, − descarga
  if (batFlow >= 0) s.battery = Math.min(SHIP.battery.capacity, s.battery + Math.min(batFlow, SHIP.battery.maxRate) * dt * 0.95);
  else s.battery = Math.max(0, s.battery + batFlow * dt);
  const accServed = served.find(l => l.id === 'Carga acumulador')?.p ?? 0;
  s.accumulator = Math.min(SHIP.accumulator.capacity, s.accumulator + accServed * SHIP.accumulator.chargeEfficiency * dt);
  if (shed.length && !s.tel.powerShed.length) events.push(`Desconexión de cargas por falta de potencia: ${shed.join(', ')}`);

  // ── Calor ──
  let heatCabin = 0, heatPrimary = reactorWaste + decay, heatRing = inp.warpHeatToRing;
  for (const ld of served) {
    if (ld.heat === 'cabin') heatCabin += ld.p;
    else if (ld.heat === 'primary') heatPrimary += ld.id === 'Carga acumulador' ? ld.p * (1 - SHIP.accumulator.chargeEfficiency) : ld.p;
    else heatRing += ld.p;
  }
  heatCabin += 300; // piloto + metabolismo de equipos menores

  // radiadores primarios (dos caras). La cara iluminada absorbe según el coseno con la estrella.
  const area = primaryRadArea(s);
  const radNormal = qRotate(s.q, v3(0, 0, 1)); // las alas yacen en el plano X–Y de la nave; normal = ±Z
  const cosSun = Math.abs(dot(radNormal, env.starDir));
  const tSink4 = Math.pow(4, 4) + env.planetIR / (SIGMA_SB);
  const qRadOut = T.radPrimaryEps * SIGMA_SB * 2 * area * (Math.pow(s.tPrimary, 4) - tSink4);
  const qRadSun = T.radPrimaryAlpha * env.irradiance * area * cosSun;
  // el anillo se enfría radiando por su superficie; sólo vuelca al primario si está más caliente que él (válvula)
  const qRingXfer = T.ringToPrimaryK * Math.max(0, s.tRing - s.tPrimary) * (ok(s, 'ring') ? 1 : 0.5);
  const qRingRad = T.ringEps * SIGMA_SB * T.ringArea * (Math.pow(s.tRing, 4) - tSink4) - T.ringAlpha * env.irradiance * T.ringArea * 0.25;
  if (inp.stationUmbilical) heatPrimary -= Math.min(heatPrimary, 300_000);
  s.tPrimary += ((heatPrimary + qRingXfer + qRadSun - qRadOut) / T.primaryC) * dt;
  s.tRing += ((heatRing - qRingXfer - qRingRad) / T.ringC) * dt;
  s.tPrimary = Math.max(4, s.tPrimary); s.tRing = Math.max(4, s.tRing);

  // radiador de cabina
  const cabA = T.radCabinArea * health(s, 'rad_cabin');
  const cosSunCab = Math.abs(dot(qRotate(s.q, v3(0, 1, 0)), env.starDir));
  const qCabOut = T.radCabinEps * SIGMA_SB * 2 * cabA * (Math.pow(s.tCabin, 4) - tSink4) * 0.5;
  const qCabSun = T.radCabinAlpha * env.irradiance * cabA * cosSunCab * 0.5;
  // termostato: válvulas de derivación reducen el rechazo si la cabina se enfría
  const bypass = s.tCabin < 291 ? clamp((s.tCabin - 270) / 21, 0.05, 1) : 1;
  if (inp.stationUmbilical) heatCabin -= Math.min(heatCabin, 80_000);
  const prevCab = s.tCabin;
  s.tCabin += ((heatCabin + qCabSun - qCabOut * bypass) / T.cabinC) * dt;

  // fugas de refrigerante en radiadores perforados
  for (const id of RAD_SEGMENTS) {
    const c = s.components[id];
    if (c.leak && c.status !== 'aislado') {
      if (id.startsWith('rad_p')) s.coolant.port = Math.max(0, s.coolant.port - c.leak * dt);
      else s.coolant.stbd = Math.max(0, s.coolant.stbd - c.leak * dt);
    }
  }

  // ── Tanque de LH₂: fuga térmica y ebullición ──
  // la luz que recibe depende de la actitud: con la popa al Sol, el escudo y la estructura de empuje tapan casi todo
  const boil = Math.min(lh2Total(s), tankBoilRate(s, env.irradiance, env.illuminated, s.cryo && served.some(l => l.id === 'Criocooler'), tankExposure) * dt);
  if (drawLH2(s, boil)) events.push('Tanque desmontable vacío por ebullición (sigue acoplado).');
  s.boiloff += boil;

  // ── Radiación ──
  // acoplada, la tripulación vive en los módulos blindados de la estación (como en el refugio de tormentas)
  const shield = s.shelter || inp.stationUmbilical ? SHIP.life.shelterFactor : SHIP.life.normalFactor;
  s.doseRate = env.doseRateExt * shield;
  s.dose += s.doseRate * dt;
  // suministros: sin ellos la tripulación aguanta semanas (agua del reciclado, raciones de emergencia), no más
  const sup0 = s.supplies;
  s.supplies = Math.max(0, s.supplies - dt / 86_400);
  if (s.supplies <= 0) {
    const h0 = s.hunger ?? 0;
    s.hunger = h0 + dt / 86_400;
    if (sup0 > 0) events.push('Suministros agotados: la tripulación pasa a raciones de emergencia. Sin reponerlos (una estación o un depósito), no sobrevive más de 60 días.');
    for (const d of [20, 40, 55]) if (h0 < d && s.hunger >= d) events.push(`Tripulación sin suministros hace ${d} días: ${d < 40 ? 'desnutrición' : d < 55 ? 'desnutrición grave' : 'estado crítico'}.`);
  } else if ((s.hunger ?? 0) > 0) s.hunger = Math.max(0, (s.hunger ?? 0) - dt / 86_400);

  // ── Polvo: impactos (proceso de Poisson) ──
  const flux = env.dustDensity * env.dustRelSpeed; // partículas/m²/s
  const exposed = 40 + area * 1.0; // m² de sección expuesta (casco + radiadores de canto)
  const lambda = flux * exposed * dt * 1e-3; // sólo ~0,1 % de las partículas tiene energía para perforar
  if (lambda > 0 && rand() < 1 - Math.exp(-lambda)) {
    s.impacts++;
    const radFrac = area / exposed;
    if (rand() < radFrac) {
      const live = RAD_SEGMENTS.filter(id => s.components[id].status === 'ok' || s.components[id].status === 'degradado');
      // radiadores reforzados (mejora): la lámina de Whipple detiene una parte de los impactos (con los de serie no se
      // sortea nada más: la secuencia aleatoria queda igual)
      if (live.length && SHIP.radArmor < 1 && rand() >= SHIP.radArmor) events.push('Impacto de polvo en un radiador: la lámina de refuerzo lo detuvo, sin perforación.');
      else if (live.length) {
        const id = live[Math.floor(rand() * live.length)];
        const c = s.components[id];
        c.status = 'falla'; c.health = Math.max(0, c.health - 0.6);
        c.leak = 1 / 1800; // pierde el lazo en ~30 min si no se aísla
        c.note = `Perforación por micrometeoroide (${(env.dustRelSpeed / 1000).toFixed(1)} km/s relativa al polvo). Fuga de refrigerante.`;
        events.push(`¡IMPACTO! ${c.name} perforado: fuga de refrigerante en el lazo ${id.startsWith('rad_p') ? 'de babor' : 'de estribor'}.`);
      }
    } else {
      events.push('Impacto de polvo en el casco (blindaje Whipple: sin daño).');
    }
  }

  // ── Telemetría ──
  const m = shipMass(s);
  s.tel = {
    mass: m, thrustN: inp.act.thrustMain,
    powerGen: pGen, powerLoad: used, powerShed: shed, accChargeActual: served.find(l => l.id === 'Carga acumulador')?.p ?? 0,
    heatPrimaryIn: heatPrimary + qRadSun + Math.max(0, qRingXfer), heatPrimaryOut: qRadOut,
    heatCabinIn: heatCabin + qCabSun, heatCabinOut: qCabOut * bypass,
    radArea: area, irradiance: env.irradiance, illuminated: env.illuminated,
    accel: len(inp.act.forceBody) / m,
    wheelSat: len(s.hw) / SHIP.wheels.hMax,
    rcsUse: inp.act.mdotRcs, mainUse: inp.act.mdotMain, tankHeat, tankExposure, aeroQ: 0, dustFlux: flux,
    particleRate: env.particleBase + flux * 0.5 * (s.instruments.particles ? 1 : 0), bField: env.bField,
  };

  // ── Límites duros ──
  if (s.tCabin > 308 && prevCab <= 308 && s.components.life.status === 'ok') events.push('Cabina a 308 K y subiendo: reducí cargas eléctricas (instrumentos, criocooler) u orientá los radiadores de canto a la estrella.');
  if (s.tCabin > T.cabinMax && s.components.life.status === 'ok') { s.components.life.status = 'degradado'; s.components.life.note = 'Cabina sobre 318 K.'; events.push('Temperatura de cabina excesiva: soporte vital degradado.'); }
  if (s.tCabin < 300 && s.components.life.status === 'degradado' && s.components.life.note === 'Cabina sobre 318 K.') { s.components.life.status = 'ok'; s.components.life.note = ''; events.push('Cabina de nuevo en rango: soporte vital nominal.'); }
  if (s.tRing > 600 && s.components.ring.status !== 'falla') { s.components.ring.health = Math.max(0, s.components.ring.health - 0.2); s.components.ring.status = 'degradado'; s.components.ring.note = 'Sobretemperatura del anillo.'; }
  return events;
}

/** Desatura ruedas con RCS: devuelve torque de RCS necesario (comando −1…1 por eje). */
export function desatCommand(s: ShipState): Vec3 {
  const k = 1 / SHIP.wheels.hMax;
  return v3(clamp(s.hw.x * k * 4, -1, 1), clamp(s.hw.y * k * 4, -1, 1), clamp(s.hw.z * k * 4, -1, 1));
}

export const bodyToInertial = (s: ShipState, v: Vec3) => qRotate(s.q, v);
export const inertialToBody = (s: ShipState, v: Vec3) => qRotateInv(s.q, v);
export { norm };

// Especificaciones de las naves: la ECV-7 *Golondrina* (exploración entre estrellas, con motor de pliegue), la ECL-2
// *Albatros* (larga distancia dentro del Sistema Solar, con tanques desmontables) y la ECM-4 *Hornero* (carguero mediano). Física establecida salvo el motor de
// pliegue (ficción). La nave de la partida se elige al empezar: `selectShip` copia su especificación en SHIP (el resto
// del código lee SHIP y MAIN_VE, que son de la nave activa).
import { G0 } from '../core/units.ts';

const GOLONDRINA = {
  id: 'golondrina' as ShipModel,
  title: 'ECV-7 Golondrina',
  name: 'Golondrina',
  dryMass: 42_000,            // kg (incluye anillo de pliegue 9 t)
  lh2Max: 30_000,             // kg de hidrógeno líquido
  hydrazineMax: 600,          // kg para RCS
  length: 31,                 // m
  main: { thrust: 60_000, isp: 900, gimbal: 0 },                     // NTR bimodal
  rcs: { thrust: 2250, isp: 220, armPitchYaw: 12, armRoll: 2.6, perAxis: 2, perAxisFwd: 4 },
  // 4 giróscopos de control de momento (CMG) en pirámide, uno redundante: por sus cifras son CMG, de la clase del conjunto
  // de la ISS (4 × 4760 N·m·s, 258 N·m cada uno), no ruedas de reacción (0,1–1 N·m). En el código y la telemetría se
  // llaman «ruedas». Se modelan con envolvente de momento esférica |h| ≤ hMax y torque ≤ `torque` en cualquier dirección
  // (ship.ts): las singularidades geométricas de los cardanes no se modelan (aproximación declarada)
  wheels: { torque: 800, hMax: 25_000, powerBase: 120, powerPerNm: 1.5 },
  // tensor de inercia (diagonal) kg·m²: [rollo X, cabeceo Y, guiñada Z]
  inertiaDry: [1.4e5, 3.2e6, 3.3e6] as [number, number, number],
  inertiaPropFull: [0.9e5, 1.6e6, 1.6e6] as [number, number, number],
  /** Inercia de UN tanque desmontable lleno (promedio sobre su anillo: se sueltan de a pares opuestos). */
  inertiaTank: [0, 0, 0] as [number, number, number],
  reactor: { maxElectric: 600_000, efficiency: 0.25, thrustModeElectric: 150_000, thrustThermal: 2.9e8, decayFrac: 0.002, decayTau: 300 },
  battery: { capacity: 1.5e9, maxRate: 300_000 },
  accumulator: { capacity: 10e9, maxCharge: 450_000, chargeEfficiency: 0.92 },
  thermal: {
    primaryC: 4.0e6, ringC: 9.0e6, cabinC: 2.5e6,
    primaryNominal: 640, primaryMax: 760, primaryTrip: 720,
    ringToPrimaryK: 4_500,      // W/K intercambiador anillo → primario (sólo si el anillo está más caliente)
    ringArea: 100, ringEps: 0.85, ringAlpha: 0.3, // superficie radiante propia del anillo (toroide de 5,6 m)
    radPrimaryArea: 110,        // m² de planta (2 alas × 2 segmentos), dos caras
    radPrimaryEps: 0.88, radPrimaryAlpha: 0.22,
    radCabinArea: 160, radCabinEps: 0.9, radCabinAlpha: 0.18,
    cabinNominal: 295, cabinMax: 318,
    tankLeakBase: 350,          // W de fuga térmica del tanque de LH₂
    tankAbsorb: 0.04,           // fracción de la irradiancia sobre el tanque (área efectiva 40 m² × α, de costado al Sol)
    // área del tanque (cilindro de 3,1 m de radio y 12,7 m) que ve el Sol: de costado, 78,7 m²; de punta, el domo menos lo
    // que tapa adelante el módulo habitable (2,2 m de radio) o atrás el escudo de sombra del reactor (2,05 m)
    tankShade: { side: 78.7, endFwd: 15.0, endAft: 17.0 },
    cryoCooling: 3_200, cryoPower: 22_000,
    h2Vaporization: 446_000,    // J/kg
  },
  loads: {
    lifeSupport: 15_000, avionics: 8_000, pumps: 12_000, comms: 10_000, lab: 4_000,
  },
  // dos tripulantes: 900 días de soporte vital (alcanza para ir a Marte o a Venus y volver; las estaciones reponen)
  life: { supplyDays: 900, shelterFactor: 0.25, normalFactor: 0.8 },
  // aerofrenado: la nave atraviesa la alta atmósfera con las alas de radiadores de frente (Cd·A ≈ 2,2 × 150 m²). Calor
  // de molécula libre q = ½ρv³ (W/m²): el piloto IA apunta a 0,25 W/cm² por pasada (como MGS y MRO); desde 0,5 avisa,
  // desde 1 W/cm² los radiadores se dañan y a 10 W/cm² (o 3 kPa de presión dinámica) la nave no sobrevive: no tiene
  // escudo térmico, así que una aerocaptura de una sola pasada (cientos de W/cm²) le está vedada.
  aero: { cdA: 330, qTarget: 2_500, qWarn: 5_000, qDamage: 10_000, qBreak: 100_000, pBreak: 3_000, budgetDays: 120 },
  /** Motor de pliegue (anillo de 9 t en la masa seca). */
  warp: true,
  /** Volumen de la burbuja de pliegue respecto del de la Golondrina (≈ 20,5 m de radio: las alas de radiadores). */
  warpVolume: 1,
  /** Tanques desmontables: cuántos puede llevar, LH₂ y masa seca de cada uno (la Golondrina no lleva). */
  /** Tanques desmontables: puestos, LH₂ y estructura de cada uno, distancia de su eje al de la nave (m) y ángulo de cada
   *  puesto de la cuna alrededor del eje x (rad, desde +y hacia +z). */
  dropTank: { slots: 0, lh2: 0, dry: 0, arm: 0, angles: [] as number[] },
  crew: 2,
  /** Reserva de LH₂ que el piloto IA no planifica gastar (fracción del tanque central). */
  reserveFrac: 0.1,
  /** Potencia eléctrica del reactor al arrancar (fracción de la máxima). */
  reactorSet0: 0.15,
  /** Mejoras instaladas en un puerto (economy/upgrades.ts): fracción de los impactos de polvo en un radiador que lo
   *  perforan (1: paneles de serie), ruido del detector infrarrojo relativo al de serie y sondas que entran en la bahía. */
  radArmor: 1,
  irNoise: 1,
  probesMax: 2,
};

export type ShipModel = 'golondrina' | 'albatros' | 'hornero';
export type ShipSpec = Omit<typeof GOLONDRINA, 'inertiaDry' | 'inertiaPropFull' | 'inertiaTank'> & { inertiaDry: [number, number, number]; inertiaPropFull: [number, number, number]; inertiaTank: [number, number, number] };

/**
 * ECL-2 *Albatros*: hasta Neptuno y de vuelta con recargas en los depósitos de los puntos de Lagrange planeta–luna.
 * Dimensionada con el presupuesto de Δv del viaje (docs/DESIGN.md): un tramo de ≈ 9 años entre el depósito Tierra–Luna y
 * el de Neptuno–Tritón pide ≈ 16 km/s (bajar el periastro desde el depósito ≈ 1,1, salida en el perigeo ≈ 7, captura en
 * Neptuno ≈ 4,9 y ≈ 2,6 para igualar al depósito, que gira con Tritón a 340 000 km, más las correcciones). Con motores
 * nucleares térmicos avanzados (Isp 950 s) hace falta una relación de masas de ≈ 6: núcleo de 106 t con 160 t de LH₂ en el
 * tanque central y doce tanques desmontables de 46 t (5,5 t de estructura cada uno) que se sueltan al vaciarse. Cargada
 * pesa ≈ 810 t: ≈ 17 km/s por recarga (con el 4 % del tanque central de reserva). Ocho motores de 300 kN (2,4 MN): la salida por el perigeo
 * (≈ 7 km/s) dura ≈ 25 min, dentro del paso por el perigeo (más larga, se pierde buena parte del efecto Oberth).
 * Motor de pliegue con un anillo de 30 t (burbuja 12 veces la de la Golondrina). Cuatro tripulantes con soporte vital para diez años.
 */
const ALBATROS: ShipSpec = {
  ...GOLONDRINA,
  id: 'albatros', title: 'ECL-2 Albatros', name: 'Albatros',
  dryMass: 121_000,           // kg: ocho motores, módulo de cuatro tripulantes con refugio, radiadores, tanque central, la
                              // celosía abierta de los doce tanques desmontables y el anillo de pliegue de 15 t (bobinas y un
                              // sumidero de calor de litio: la burbuja es 12 veces la de la Golondrina)
  lh2Max: 160_000,            // kg en el tanque central
  hydrazineMax: 3_000,
  length: 72,
  main: { thrust: 2_400_000, isp: 950, gimbal: 0 },
  // brazos según el modelo exterior: cuádruples a proa (x = 20,3) y a popa (x = −14, a 12,6 m del eje, fuera de los tanques)
  rcs: { thrust: 9_000, isp: 220, armPitchYaw: 17, armRoll: 12.6, perAxis: 2, perAxisFwd: 4 },
  // CMG a escala de la inercia (≈ 10⁸ kg·m², 20 veces la Golondrina): la misma aceleración angular, ≈ 2·10⁻⁴ rad/s²
  wheels: { torque: 25_000, hMax: 900_000, powerBase: 400, powerPerNm: 0.3 },
  // inercias de la geometría del modelo exterior (render/albatros.ts): seca, LH₂ del tanque central (r 4,75 × 34 m) y cada
  // desmontable lleno. Los doce desmontables dominan el rolido: cargada, 7,7·10⁷ kg·m²
  // seca: el núcleo (1,9·10⁶ de rolido, 6,5·10⁷ transversal) más el anillo de pliegue, un aro de 15 t de 12 m de radio a
  // 16 m detrás del centro de masa: m·r² de rolido, m·(r²/2 + d²) transversal (Steiner)
  inertiaDry: [1.9e6 + 15_000 * 12 ** 2, 6.5e7 + 15_000 * (12 ** 2 / 2 + 16 ** 2), 6.5e7 + 15_000 * (12 ** 2 / 2 + 16 ** 2)],
  inertiaPropFull: [1.8e6, 1.3e7, 1.3e7],
  // un desmontable lleno (46 t de LH₂ + 5,52 t), cilindro macizo de 2,57 m de radio y 32 m con el centro a 10,5 m del eje y
  // 1 m delante del centro de masa: m·(R² + a²/2) de rolido y, promediado sobre la cuna, m·(L²/12 + a²/4 + R²/2 + x²)
  // transversal. Antes 8,0·10⁶ transversal: un 8 % de más. `inertia` le suma la parte que depende del puesto
  // (m·R²·(sen² − ½), m·R²·(cos² − ½) y el producto −m·R²·sen·cos): con la cuna incompleta el tensor no es axisimétrico
  inertiaTank: [51_520 * (10.5 ** 2 + 2.57 ** 2 / 2), 51_520 * (32 ** 2 / 12 + 2.57 ** 2 / 4 + 10.5 ** 2 / 2 + 1), 51_520 * (32 ** 2 / 12 + 2.57 ** 2 / 4 + 10.5 ** 2 / 2 + 1)],
  reactor: { maxElectric: 1_200_000, efficiency: 0.25, thrustModeElectric: 300_000, thrustThermal: 1.1e10, decayFrac: 0.002, decayTau: 300 },
  battery: { capacity: 4e9, maxRate: 600_000 },
  // acumulador: dos formaciones de 48 GJ (salto y aborto, R9) más la nivelación de 807 t (≈ 16 GJ con ΔΦ = 2·10⁴ J/kg);
  // carga con hasta 1 MW del reactor (≈ 36 h de vacío a lleno)
  accumulator: { capacity: 120e9, maxCharge: 1_000_000, chargeEfficiency: 0.92 },
  thermal: {
    ...GOLONDRINA.thermal,
    primaryC: 6.0e7, cabinC: 6.0e6,
    // anillo de 12 m de radio detrás de la cuna (no la encierra: los tanques se sueltan sin tocarlo), con un sumidero de
    // litio (3,6 kJ/kg·K; se funde a 454 K, por encima del límite de formación): los calores de formación y de salida
    // escalan con la burbuja (×12) y la capacidad, ×6, así que cada formación lo calienta ≈ 130 K y cada salida ≈ 90 K (el
    // doble que a la Golondrina). Intercambiador al tamaño del sostén (3 MW a 400 c); superficie radiante del toroide
    // (4π²·12·0,6 ≈ 285 m²)
    ringC: 5.4e7, ringToPrimaryK: 54_000, ringArea: 285,
    radPrimaryArea: 900,
    // cabina (≈ 55 kW) + criorrefrigeradores (hasta 175 kW) cerca de la Tierra, con su luz y su infrarrojo: ≈ 760 m² de
    // planta (dos alas fijas de 9 × 40 m arriba y abajo del módulo de servicio y los paneles adosados al habitáculo)
    radCabinArea: 760,
    tankLeakBase: 900,
    tankAbsorb: 0.04,
    tankShade: { side: 78.7, endFwd: 15.0, endAft: 17.0 },
    // criorrefrigeradores Brayton inversos: 3,5 kW de extracción a 20 K (la fuga de ≈ 7.000 m² de aislamiento multicapa
    // más el Sol de costado a 1 UA) con un rendimiento de ≈ 28 % del de Carnot (COP 0,02): 175 kW eléctricos.
    // (9 kW con 60 kW, como antes, superaba el límite de Carnot a 20 K: COP 0,071)
    cryoCooling: 3_500, cryoPower: 175_000,
  },
  loads: { lifeSupport: 30_000, avionics: 12_000, pumps: 30_000, comms: 15_000, lab: 6_000 },
  life: { supplyDays: 3_650, shelterFactor: 0.25, normalFactor: 0.8 },
  aero: { ...GOLONDRINA.aero, cdA: 1_500 },
  // motor de pliegue: la burbuja tiene que encerrar la nave con las alas de radiadores desplegadas (94 m de punta a
  // punta: ≈ 47,5 m de radio contra ≈ 20,5 m de la Golondrina) → 12 veces el volumen. Por R12: 48 GJ para formarla y
  // 3 MW de sostén a 400 c; con ≈ 840 kW de excedente del reactor, viaja a ≈ 200 c sin vaciar el acumulador
  warp: true,
  warpVolume: 12,
  // 46 t (no 40): con el anillo de pliegue en la masa seca, 40 t dejaban 15,2 km/s; así vuelve a ≈ 16,8
  // puesto p de la cuna → rayo TANK_ORDER[p] (render/albatros.ts: [0, 6, 3, 9, 1, 7, 4, 10, 2, 8, 5, 11]), a 15° + 30°·k:
  // los pares 2j y 2j+1 quedan opuestos
  dropTank: { slots: 12, lh2: 46_000, dry: 5_520, arm: 10.5, angles: [0, 6, 3, 9, 1, 7, 4, 10, 2, 8, 5, 11].map(k => (15 + 30 * k) * Math.PI / 180) },
  crew: 4,
  reserveFrac: 0.04,
  /** Potencia eléctrica del reactor al arrancar (fracción de la máxima): los criorrefrigeradores piden 175 kW. */
  reactorSet0: 0.3,
};

/**
 * ECM-4 *Hornero*: carguero mediano de la frontera (docs/DESIGN.md §6.2). Hardware a la vista, sin casco cerrado
 * alrededor de la carga (32 m): morro romo de cabina con losetas térmicas, módulo habitable cilíndrico y una celosía
 * abierta de 16 m con el contenedor presurizado de carga (25 t) sobre el eje y cuatro tanques de LH₂ con manta
 * multicapa alrededor; atrás, cuatro módulos NTR de 35 kN (Isp 900 s). Los radiadores del primario son dos alas en
 * acordeón (88 m² de planta, dos caras) que viajan plegadas contra la celosía: limitan el reactor a 450 kWe, pero la
 * burbuja de pliegue queda en ≈ 16,3 m de radio (0,5 veces la de la Golondrina): formarla cuesta 2 GJ. 42 t de LH₂:
 * ≈ 4,4 km/s vacía y ≈ 3,7 km/s con 15 t de carga. Tres tripulantes con soporte vital para dos años.
 */
const HORNERO: ShipSpec = {
  ...GOLONDRINA,
  id: 'hornero', title: 'ECM-4 Hornero', name: 'Hornero',
  dryMass: 64_000,            // kg: morro, habitáculo y cabina 12 t, celosía 6 t, contenedor de carga 3 t, cuatro tanques
                              // 5 t, esferas 1,5 t, cuatro NTR con sus escudos 16 t, unidad Brayton 3 t, alas de radiadores
                              // 4 t, bobinas de pliegue 6 t (en los cuadros extremos) y 7,5 t de sistemas y reserva
  lh2Max: 42_000,             // kg en cuatro tanques de 3,7 × 15 m (≈ 150 m³ cada uno, con manta multicapa)
  hydrazineMax: 1_200,
  length: 32,
  main: { thrust: 140_000, isp: 900, gimbal: 0 },                    // cuatro NTR de 35 kN
  // RCS: puertos en la nariz (x ≈ 15) y cuatro bloques en el cuadro de empuje (x ≈ −10, a 5 m del eje)
  rcs: { thrust: 3000, isp: 220, armPitchYaw: 12.5, armRoll: 3, perAxis: 2, perAxisFwd: 4 },
  // CMG a escala de la inercia (≈ 5,7·10⁶ kg·m² cargada): la misma aceleración angular que la Golondrina
  wheels: { torque: 1_200, hMax: 35_000, powerBase: 150, powerPerNm: 1.2 },
  // seca: 64 t a lo largo de 32 m, con los motores y el morro en las puntas (≈ 0,85·m·L²/12 transversal); el rolido,
  // de los tanques vacíos, la celosía y las alas plegadas a 3–5 m del eje
  inertiaDry: [6.0e5, 4.6e6, 4.6e6],
  // LH₂: cuatro cilindros de 1,85 m de radio con el centro a 3,32 m del eje: m·(d² + R²/2) de rolido y
  // m·(L²/12 + R²/4 + d²/2) transversal
  inertiaPropFull: [5.3e5, 1.05e6, 1.05e6],
  // 450 kWe: el calor del reactor (1,35 MW con 25 % de rendimiento) más el de las bombas es lo que rechazan los
  // 88 m² de paneles del primario a 640 K (≈ 1,47 MW por las dos caras)
  reactor: { maxElectric: 450_000, efficiency: 0.25, thrustModeElectric: 120_000, thrustThermal: 6.7e8, decayFrac: 0.002, decayTau: 300 },
  battery: { capacity: 1.2e9, maxRate: 250_000 },
  // acumulador: formación (2 GJ), salida alternativa y nivelación de ≈ 130 t (2,6 GJ con ΔΦ = 2·10⁴ J/kg)
  accumulator: { capacity: 6e9, maxCharge: 300_000, chargeEfficiency: 0.92 },
  thermal: {
    ...GOLONDRINA.thermal,
    primaryC: 3.5e6, cabinC: 3.0e6,
    // bobinas en los dos cuadros octogonales extremos de la celosía: los calores escalan con la burbuja (×0,5), y la
    // capacidad y la superficie, con los cuadros
    ringC: 4.5e6, ringToPrimaryK: 2_000, ringArea: 50,
    radPrimaryArea: 88,         // dos paneles de 2,2 × 10 m por ala
    radPrimaryEps: 0.88, radPrimaryAlpha: 0.22,
    // radiadores de cabina: el panel de la raíz de cada ala (2 × 22 m², dos caras) y dos bandas sobre el habitáculo
    // (≈ 52 m²): 140 m² que irradian, ≈ 54 kW a 295 K
    radCabinArea: 140,
    // cuatro tanques a la vista: la manta deja pasar como la de la Golondrina; de costado al Sol se ven ≈ 2 tanques
    // (110 m²); de punta, el habitáculo tapa adelante y los módulos de motor atrás
    tankLeakBase: 420,
    tankAbsorb: 0.04,
    tankShade: { side: 110, endFwd: 14, endAft: 16 },
    cryoCooling: 3_000, cryoPower: 21_000,
  },
  loads: { lifeSupport: 18_000, avionics: 8_000, pumps: 10_000, comms: 8_000, lab: 2_000 },
  life: { supplyDays: 720, shelterFactor: 0.25, normalFactor: 0.8 },
  // de costado contra el flujo: 32 m × ≈ 10 m de tanques, celosía y alas plegadas (Cd ≈ 2,2, en parte abierta)
  aero: { ...GOLONDRINA.aero, cdA: 420 },
  // burbuja: con las alas desplegadas (puntas a 9,7 m del eje) lo más lejano es la nariz, a 16 m → ≈ 16,3 m de radio:
  // (16,3 / 20,5)³ ≈ 0,5
  warp: true,
  warpVolume: 0.5,
  dropTank: { slots: 0, lh2: 0, dry: 0, arm: 0, angles: [] as number[] },
  crew: 3,
  reserveFrac: 0.1,
  reactorSet0: 0.2,
};

export const SHIPS: Record<ShipModel, ShipSpec> = { golondrina: GOLONDRINA as ShipSpec, albatros: ALBATROS, hornero: HORNERO };

/** Especificación de la nave activa (se reemplaza con `selectShip`). */
export const SHIP: ShipSpec = structuredClone(GOLONDRINA) as ShipSpec;
export let MAIN_VE = SHIP.main.isp * G0;
export let RCS_VE = SHIP.rcs.isp * G0;

/** Pone como activa la especificación de una nave. */
export function selectShip(model: ShipModel = 'golondrina') {
  Object.assign(SHIP, structuredClone(SHIPS[model] ?? GOLONDRINA));
  MAIN_VE = SHIP.main.isp * G0;
  RCS_VE = SHIP.rcs.isp * G0;
  Object.assign(WARP, WARP_BASE);
  for (const k of WARP_BY_VOLUME) WARP[k] = WARP_BASE[k] * SHIP.warpVolume;
}

/** Motor de pliegue — POSTULADOS FICTICIOS (ver docs/DESIGN.md §5). Valores de la Golondrina (burbuja de referencia). */
const WARP_BASE = {
  tauMax: 1e-9,               // s⁻² (≈ 44 000 km de Ceniza; con 1e-10 eran ≈ 96 000 km y ≈ 33 h de escape)
  formationTime: 15,          // s (en tiempo real: es lo que tarda en plegarse el espacio, render/warpFold.ts)
  formationEnergy: 4e9,       // J
  formationHeatFrac: 0.15,
  maxOmegaDeg: 0.1,           // °/s durante la formación
  ringFormMaxT: 420,          // K
  ringFailT: 600,             // K
  maxRangeLy: 12,
  phiTolerance: 2e4,          // J/kg (×70 t ≈ 1,4 GJ como máximo)
  pRef: 250_000,              // W
  vRefC: 400,
  vMinC: 50, vMaxC: 2000,
  precisionK: 2e-8,
  exitHeat: 0.4e9, forcedHeat: 1.6e9, forcedRingDamage: 0.3, forcedDispersionMul: 20,
  altExitEnergy: 0.5e9,
  tensionSensingFrac: 0.15,
  minRange: 1e8,              // m: el campo no se estabiliza en tramos más cortos
};
/** Motor de pliegue de la nave activa: por R12, la energía de formación, la potencia de sostén y los calores de salida
 *  escalan con el volumen de la burbuja (`SHIP.warpVolume`, relativo a la de la Golondrina); la nivelación (R4) escala
 *  sola con la masa. Se reemplaza con `selectShip`. */
export const WARP = { ...WARP_BASE };
const WARP_BY_VOLUME = ['formationEnergy', 'pRef', 'exitHeat', 'forcedHeat', 'altExitEnergy'] as const;

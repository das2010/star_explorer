// Especificación de la ECV-7 *Golondrina*. Física establecida salvo el motor de pliegue (ficción).
import { G0 } from '../core/units.ts';

export const SHIP = {
  name: 'Golondrina',
  dryMass: 42_000,            // kg (incluye anillo de pliegue 9 t)
  lh2Max: 30_000,             // kg de hidrógeno líquido
  hydrazineMax: 600,          // kg para RCS
  length: 31,                 // m
  main: { thrust: 60_000, isp: 900, gimbal: 0 },                     // NTR bimodal
  rcs: { thrust: 2250, isp: 220, armPitchYaw: 12, armRoll: 2.6, perAxis: 2, perAxisFwd: 4 },
  wheels: { torque: 800, hMax: 25_000, powerBase: 120, powerPerNm: 1.5 },   // 4 giróscopos de control de momento (CMG)
  // tensor de inercia (diagonal) kg·m²: [rollo X, cabeceo Y, guiñada Z]
  inertiaDry: [1.4e5, 3.2e6, 3.3e6] as [number, number, number],
  inertiaPropFull: [0.9e5, 1.6e6, 1.6e6] as [number, number, number],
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
    tankAbsorb: 0.04,           // fracción de la irradiancia sobre el tanque (área efectiva 40 m² × α)
    cryoCooling: 3_200, cryoPower: 22_000,
    h2Vaporization: 446_000,    // J/kg
  },
  loads: {
    lifeSupport: 15_000, avionics: 8_000, pumps: 12_000, comms: 10_000, lab: 4_000,
  },
  life: { supplyDays: 140, shelterFactor: 0.25, normalFactor: 0.8 },
} as const;

export const MAIN_VE = SHIP.main.isp * G0;
export const RCS_VE = SHIP.rcs.isp * G0;

/** Motor de pliegue — POSTULADOS FICTICIOS (ver docs/DESIGN.md §5). */
export const WARP = {
  tauMax: 1e-9,               // s⁻² (≈ 44 000 km de Ceniza; con 1e-10 eran ≈ 96 000 km y ≈ 33 h de escape)
  formationTime: 90,          // s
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
} as const;

// Precios y calibración de la economía: TODO lo que vale algo sale de este único objeto (ECON). Los precios dependen de
// la estación: una estación de frontera (Umbral, a 3 ly de cualquier otra) produce poco y lo trae todo por pliegue,
// así que cobra más que Selene (LH₂ del hielo de los cráteres polares de la Luna) o los depósitos automáticos de los
// puntos de Lagrange. Las relaciones que la calibración tiene que cumplir están en docs/DESIGN.md («Economía de
// contratos») y se verifican en tests/economy.test.ts.
import { fmt } from '../core/units.ts';
import { STATIONS } from '../universe/stations.ts';

export type PriceClass = 'frontera' | 'solar' | 'deposito' | 'servicio';

export interface StationPrices {
  /** ₡/kg de hidrógeno líquido entregado por la línea criogénica. */
  lh2: number;
  /** ₡/kg de hidracina. */
  n2h4: number;
  /** ₡ por día de soporte vital y tripulante (agua, oxígeno, raciones, filtros). */
  supplyDay: number;
  /** ₡ por recarga completa de un lazo de refrigerante (fracción 1 de un ala). */
  coolant: number;
  /** ₡ por sonda de muestreo. */
  probe: number;
  /** ₡ por dron de servicio. */
  drone: number;
  /** ₡ por la estructura de un tanque desmontable nuevo (el LH₂ se cobra aparte). */
  dropTank: number;
  /** Tasa de puerto, ₡ por día acoplado (amarre, umbilical, energía y refrigeración). */
  portDay: number;
  /** Remolque: fijo (preparación del remolcador) + ₡/h de servicio + ₡/km de distancia hasta la nave. */
  tow: { fixed: number; perHour: number; perKm: number };
  /** Multiplicador de las reparaciones (mano de obra y repuestos importados en la frontera). */
  repairMul: number;
}

export const ECON = {
  symbol: '₡',
  /** Saldo de apertura: fondo de operación de la tripulación al empezar. */
  openingBalance: 20_000,
  classOf: { umbral: 'frontera', selene: 'solar' } as Record<string, PriceClass>,
  prices: {
    frontera: { lh2: 2.0, n2h4: 20, supplyDay: 45, coolant: 12_000, probe: 26_000, drone: 65_000, dropTank: 30_000, portDay: 600, tow: { fixed: 50_000, perHour: 500, perKm: 0.05 }, repairMul: 1.5 },
    solar: { lh2: 1.2, n2h4: 12, supplyDay: 30, coolant: 8_000, probe: 18_000, drone: 45_000, dropTank: 20_000, portDay: 400, tow: { fixed: 40_000, perHour: 400, perKm: 0.04 }, repairMul: 1.0 },
    deposito: { lh2: 1.0, n2h4: 12, supplyDay: 30, coolant: 8_000, probe: 18_000, drone: 45_000, dropTank: 20_000, portDay: 150, tow: { fixed: 40_000, perHour: 400, perKm: 0.04 }, repairMul: 1.0 },
    // estaciones de servicio automáticas en órbita de planetas y lunas: abastecidas desde los depósitos (el LH₂ y la
    // hidracina llevan el flete), y las reparaciones las hacen robots, más lentas y caras que un taller con personal
    servicio: { lh2: 1.4, n2h4: 15, supplyDay: 36, coolant: 9_500, probe: 21_000, drone: 52_000, dropTank: 20_000, portDay: 200, tow: { fixed: 45_000, perHour: 450, perKm: 0.045 }, repairMul: 1.3 },
  } satisfies Record<PriceClass, StationPrices>,
  /** Reparación en puerto por componente (₡, antes del multiplicador de la estación). Un componente degradado cuesta
   *  la mitad. El dron en vuelo sólo gasta repuestos: `droneRepairFrac` del precio, a reponer en el próximo puerto. */
  repair: {
    rad_p1: 14_000, rad_p2: 14_000, rad_s1: 14_000, rad_s2: 14_000, rad_cabin: 12_000, ring: 120_000, reactor: 90_000,
    main: 60_000, rcs: 15_000, wheels: 25_000, battery: 20_000, accumulator: 40_000, cryo: 18_000, life: 30_000,
    comms: 12_000, nav: 15_000, cam: 15_000, ir: 20_000, spec: 18_000, radar: 25_000, lidar: 12_000, mag: 8_000,
    particles: 8_000, drone: 15_000, probe_bay: 8_000,
  } as Record<string, number>,
  repairDefault: 10_000,
  droneRepairFrac: 0.3,
  /** Seguro opcional por contrato: prima (fracción del valor del contrato) y franquicia por siniestro. */
  insurance: { premiumFrac: 0.04, deductible: 10_000 },
  /** Licencia médica por dosis: por encima del límite de misión, días sin aceptar contratos nuevos. */
  medical: { limitSv: 0.25, baseDays: 30, daysPerMSv: 0.2, repeatSv: 0.05 },
  /** Expedición Golondrina (primer contrato). */
  golondrina: {
    client: 'Consorcio de Exploración de la Frontera (CEF)',
    advance: 60_000,
    pays: { transito: 30_000, masa: 40_000, cierzo: 50_000, ambar: 60_000, regreso: 40_000 },
    /** Valor declarado de la Petrel y fracción que paga su salvamento. */
    petrelValue: 150_000, salvageFrac: 0.4,
    deadlineDays: 365, graceDays: 365,
    lateFee: { perDay: 400, cap: 40_000 },
    /** Los datos transmitidos son productos comprimidos (sin los registros crudos) y llegan años después. */
    transmitFactor: 0.35,
    cierzoSigma: 1.5e8,
    /** Prima por calidad: tope sobre el pago del hito. */
    primeCap: 0.25,
  },
  /** Albatros: relevo del depósito de Neptuno y regreso. */
  albatros: {
    client: 'Compañía de Depósitos del Sistema Exterior (CDSE)',
    advance: 500_000,
    pays: { neptuno: 1_400_000, vuelta: 1_200_000 },
    deadlineDays: 25 * 365, graceDays: 5 * 365,
    lateFee: { perDay: 200, cap: 150_000 },
  },
  /** Tablón de contratos de cada estación. */
  board: {
    periodDays: 30, radiusLy: 15, candidates: 30, min: 3, max: 5,
    /** Pago base por tipo (se multiplica por 1 + dificultad). Transporte: ₡/kg. */
    base: { efemerides: 35_000, masa: 30_000, corredor: 70_000, transporte: 10 },
    transmitFactor: { efemerides: 0.4, masa: 0.5, corredor: 0.3 },
    /** Regalía del corredor: fracción del pago por período de uso, cada cuánto (días) y cuántas veces (el tope). */
    royalty: { frac: 0.04, everyDays: 120, count: 10 },
    /** Contratos de más valor: licitación con antecedentes. */
    tenderAbove: 100_000, tenderN: 2,
    lateFrac: { perDay: 0.01, cap: 0.3 },
  },
  /** Mejoras de la nave: precio (₡) y días de instalación acoplada. */
  upgrades: {
    tanque: { price: 110_000, days: 6 },
    radiadores: { price: 65_000, days: 3 },
    ir: { price: 45_000, days: 2 },
    dron: { price: 50_000, days: 1 },
    sondas: { price: 40_000, days: 1 },
  },
};

export function priceClass(stationId: string): PriceClass {
  const st = STATIONS[stationId];
  return ECON.classOf[stationId] ?? (st?.service ? 'servicio' : st?.depot ? 'deposito' : 'solar');
}
export const pricesAt = (stationId: string): StationPrices => ECON.prices[priceClass(stationId)];

/** Reparación de un componente en el puerto de esa estación (₡). */
export function repairPrice(stationId: string, compId: string, status: string): number {
  const base = ECON.repair[compId] ?? ECON.repairDefault;
  return Math.round(base * pricesAt(stationId).repairMul * (status === 'degradado' ? 0.5 : 1));
}

/** «₡ 12.345». */
export const fmtCr = (x: number) => `${x < 0 ? '−' : ''}${ECON.symbol} ${fmt(Math.abs(Math.round(x)), 0)}`;
/** Precio unitario con decimales: «₡ 1,20/kg». */
export const fmtUnit = (x: number, unit: string) => `${ECON.symbol} ${fmt(x, x < 10 ? 2 : 0)}/${unit}`;

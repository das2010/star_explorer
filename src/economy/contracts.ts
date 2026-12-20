// Contratos: una agencia o un consorcio encarga un trabajo y paga contra entregables verificables con el estado de la
// simulación, como los pasos de la misión (mission.ts) pero con su precio, su plazo y su estación de entrega. El
// contrato se guarda como datos (ContractSpec); sus condiciones (funciones puras sobre `sim`) se reconstruyen con
// `defOf`, así que la partida guardada no lleva funciones y cargar reproduce el mismo contrato.
//
// Los hitos de datos se cumplen donde se miden, pero valen cuando llegan a quien los compró: van «a bordo» hasta que
// la nave acopla en la estación de entrega (pago completo) o hasta que se transmiten (una fracción, cobrada cuando
// llega la señal: d/c). Ver economy.ts.
import type { Simulation } from '../sim/simulation.ts';
import type { CatalogStar } from '../universe/universe.ts';
import type { ShipModel } from '../ship/config.ts';
import type { EntryKind } from './ledger.ts';
import { ECON } from './prices.ts';
import { STATIONS } from '../universe/stations.ts';
import { systemFromCatalog, sysIdForStar, displayName } from '../universe/procedural.ts';
import { stellarFromSpectral } from '../universe/stellar.ts';
import { planRoute } from '../nav/route.ts';
import { Rng, hashSeed } from '../core/rng.ts';
import { DAY, fmt } from '../core/units.ts';

export type ContractType = 'expedicion' | 'efemerides' | 'masa' | 'corredor' | 'investigacion' | 'salvamento' | 'transporte' | 'despliegue' | 'asistencia';
export type Delivery = 'puerto' | 'transmisión' | 'ambas';
export type ContractStatus = 'ofrecido' | 'aceptado' | 'cumplido' | 'vencido' | 'rescindido';
export type Risk = 'bajo' | 'medio' | 'alto';

export interface MilestoneSpec {
  id: string; text: string; pay: number;
  /** Entregable de datos: se puede transmitir (si el contrato lo admite). Si no, sólo se entrega en el puerto. */
  data: boolean;
  /** No hace falta para cumplir el contrato (el salvamento de la Petrel). */
  optional?: boolean;
  /** Concepto del asiento (hito por omisión; salvamento). */
  kind?: EntryKind;
  /** Estación de entrega propia del hito (la Albatros entrega el relevo en Neptuno). */
  station?: string;
  /** Tiene prima por calidad de la medición. */
  prime?: boolean;
}

export interface ContractSpec {
  id: string;
  /** Guion especial (la Expedición Golondrina, el viaje de la Albatros); los generados no lo tienen. */
  script?: 'golondrina' | 'albatros';
  type: ContractType;
  client: string; title: string; desc: string;
  /** Sistema del trabajo y estación de entrega. */
  system: string; station: string;
  advance: number;
  /** Plazo (s MT) y gracia: después del plazo la entrega se acepta con multa por día, hasta el tope; pasada la gracia,
   *  el contrato vence. */
  deadline: number; grace: number;
  delivery: Delivery; transmitFactor: number;
  lateFee: { perDay: number; cap: number };
  /** Si se abandona o vence: se devuelve la parte del anticipo no justificada por lo entregado, o se retiene. */
  failure: 'devolver' | 'retener';
  risk: Risk;
  requires?: { types: ContractType[]; n: number; text: string };
  milestones: MilestoneSpec[];
  /** Parámetros del entregable. */
  p: {
    body?: string; bodyName?: string; n?: number; sigma?: number; massFrac?: number; minBodies?: number;
    /** σ relativa del radio de la estrella (caracterización: masa y radio). */
    radiusFrac?: number;
    kg?: number; dest?: string; royalty?: { amount: number; every: number; count: number };
  };
  /** Seguro opcional: prima y franquicia. */
  premium: number; deductible: number;
  offeredAt?: string; period?: number;
}

export interface Milestone extends MilestoneSpec {
  /** Condición pura sobre el estado de la simulación (y del propio contrato, para los que dependen de otro hito). */
  cond: (sim: Simulation, c: ContractState) => boolean;
  /** Prima por calidad: fracción del pago del hito (0…tope) según la medición. */
  quality?: (sim: Simulation) => number;
}
export interface ContractDef extends ContractSpec { ms: Milestone[] }

export interface ContractState {
  spec: ContractSpec;
  status: ContractStatus;
  tAccept: number; tClose?: number;
  /** Hitos cumplidos (MT). */
  met: Record<string, number>;
  /** Entregables a bordo, con la mejor calidad medida mientras viajan. */
  aboard: Record<string, { t: number; q: number }>;
  /** Entregados: cuándo (llegada al cliente), cómo y cuánto (bruto). */
  delivered: Record<string, { t: number; how: 'puerto' | 'transmisión'; amount: number }>;
  insured: boolean;
  /** Multa por demora ya cobrada (tope por contrato). */
  lateCharged: number;
  /** Carga del contrato a bordo (kg). */
  cargo?: number;
  warned?: boolean;
  /** Las regalías del contrato ya se programaron (se programan una sola vez, con la primera entrega). */
  royalty?: boolean;
}

// ── Verificación con el estado de la simulación ─────────────────────────────────────────────────────────────────
/** σ relativa de la masa de una estrella en el modelo. */
export const relMass = (sim: Simulation, sid: string) => { const m = sim.kb.starMass.get(sid); return m && m.v > 0 ? m.s / m.v : Infinity; };
/** σ relativa del radio de una estrella en el modelo: el catálogo lo da por el tipo espectral (10–15 %); la cámara lo
 *  mide con el diámetro aparente y la distancia, ya dentro del sistema (desde otra estrella no se resuelve el disco). */
export const relRadius = (sim: Simulation, sid: string) => { const r = sim.kb.tracks.get(sid)?.radius; return r && r.v > 0 ? r.s / r.v : Infinity; };
/** σ (m) del modelo de un cuerpo observado (Infinity si no está observado). */
export function ephemSigma(sim: Simulation, id: string): number {
  const tr = sim.kb.tracks.get(id);
  if (!tr || tr.status !== 'observado') return Infinity;
  return sim.kb.predict(id, sim.t)?.sigma ?? Infinity;
}
/** Planetas del sistema observados con σ ≤ sigma. */
const planetsWithin = (sim: Simulation, sid: string, sigma: number) =>
  [...sim.kb.tracks.values()].filter(t => t.systemId === sid && t.kind === 'planet' && ephemSigma(sim, t.id) <= sigma).length;
const knownPlanets = (sim: Simulation, sid: string) => [...sim.kb.tracks.values()].filter(t => t.systemId === sid && t.kind === 'planet');
/** Hipótesis resueltas: fuertemente apoyadas o descartadas. */
export const hypResolved = (sim: Simulation) => sim.science.hypotheses.filter(h => h.status === 'fuertemente apoyada' || h.status === 'descartada').length;
/** Instrumentos propios distintos que aportaron evidencia (el registro de la Petrel no cuenta: no es medición propia). */
export const evidenceInstruments = (sim: Simulation) => new Set(sim.science.evidence.map(e => e.instrument.split(/[ (/]/)[0]).filter(x => x && x !== 'Registro')).size;
/** Prima acotada por la razón pedido/obtenido: 0 en el límite, el tope a 100 veces mejor. */
export const primeFromRatio = (r: number, cap: number) => Math.max(0, Math.min(cap, 0.125 * Math.log10(Math.max(1, r))));

const T = (cond: Milestone['cond'], quality?: Milestone['quality']) => ({ cond, quality });

function behaviour(spec: ContractSpec, m: MilestoneSpec): Pick<Milestone, 'cond' | 'quality'> {
  const p = spec.p, cap = ECON.golondrina.primeCap;
  if (spec.script === 'golondrina') {
    switch (m.id) {
      case 'transito': return T(sim => sim.ship.systemId === 'gj784');
      case 'masa': return T(sim => relMass(sim, 'gj784') < 0.01);
      case 'cierzo': return T(sim => ephemSigma(sim, 'cierzo') < p.sigma!, sim => primeFromRatio(p.sigma! / ephemSigma(sim, 'cierzo'), cap));
      case 'ambar': return T(sim => hypResolved(sim) >= 2 && evidenceInstruments(sim) >= 2, sim => Math.max(0, Math.min(cap, (hypResolved(sim) - 2) / 2 * cap)));
      case 'regreso': return T((sim, c) => sim.ship.docked === spec.station && c.met.transito !== undefined);
      case 'petrel': return T(sim => sim.petrelRecovered);
    }
  }
  if (spec.script === 'albatros') {
    switch (m.id) {
      case 'neptuno': return T(sim => sim.flags['alb:neptuno'] !== undefined);
      case 'vuelta': return T(sim => sim.flags['alb:vuelta'] !== undefined);
    }
  }
  switch (spec.type) {
    case 'efemerides':
      return p.body
        ? T(sim => ephemSigma(sim, p.body!) <= p.sigma!, sim => primeFromRatio(p.sigma! / ephemSigma(sim, p.body!), 0.2))
        : T(sim => planetsWithin(sim, spec.system, p.sigma!) >= (p.n ?? 1));
    // la masa la da la salida del pliegue; el radio pide una observación deliberada con la cámara dentro del sistema
    // (una escala de paso mide la masa pero no el radio). Los contratos guardados antes de pedir el radio no lo exigen.
    case 'masa': return T(sim => relMass(sim, spec.system) <= p.massFrac! && (p.radiusFrac === undefined || relRadius(sim, spec.system) <= p.radiusFrac),
      sim => primeFromRatio(p.massFrac! / relMass(sim, spec.system), 0.2));
    case 'corredor':
      // umbral explícito para saltar con seguridad: masa de la estrella (nivel Φ de la salida) y la órbita de todos los
      // planetas conocidos del sistema (sus pozos y su marea junto a la salida), con un mínimo de planetas relevados
      return T(sim => relMass(sim, spec.system) <= p.massFrac! && planetsWithin(sim, spec.system, p.sigma!) >= (p.minBodies ?? 0)
        && knownPlanets(sim, spec.system).every(t => ephemSigma(sim, t.id) <= p.sigma!));
    case 'transporte': return T((sim, c) => sim.ship.docked === p.dest && (c.cargo ?? 0) > 0);
  }
  return T(() => false);
}

/** Contrato completo (con sus condiciones) a partir de sus datos. */
export const defOf = (spec: ContractSpec): ContractDef => ({ ...spec, ms: spec.milestones.map(m => ({ ...m, ...behaviour(spec, m) })) });

export const totalPay = (spec: ContractSpec) => spec.advance + spec.milestones.filter(m => !m.optional).reduce((a, m) => a + m.pay, 0);
const insuranceOf = (total: number) => ({ premium: Math.round(total * ECON.insurance.premiumFrac / 100) * 100, deductible: ECON.insurance.deductible });

// ── Contratos de guion ──────────────────────────────────────────────────────────────────────────────────────────
/** La Expedición Golondrina como contrato: los pasos de mission.ts con sus hitos pagos. */
export function golondrinaSpec(sim: Simulation, tAccept: number): ContractSpec {
  const G = ECON.golondrina, h = sim.home, P = G.pays;
  const milestones: MilestoneSpec[] = [
    { id: 'transito', text: 'Tránsito a GJ 784 (registro del pliegue y de la salida)', pay: P.transito, data: true },
    { id: 'masa', text: 'Masa de GJ 784 medida al salir del pliegue (σ < 1 %)', pay: P.masa, data: true },
    { id: 'cierzo', text: `Efemérides de Cierzo con σ < ${fmt(G.cierzoSigma / 1e3, 0)} km`, pay: P.cierzo, data: true, prime: true },
    { id: 'ambar', text: 'Hipótesis de Ámbar resueltas (≥ 2, con evidencia de ≥ 2 instrumentos)', pay: P.ambar, data: true, prime: true },
    { id: 'regreso', text: `Regreso al puerto de ${h.short} con la nave y el informe`, pay: P.regreso, data: false },
    { id: 'petrel', text: `Salvamento de la Petrel y su registrador (${Math.round(G.salvageFrac * 100)} % de su valor declarado)`, pay: Math.round(G.petrelValue * G.salvageFrac), data: false, optional: true, kind: 'salvamento' },
  ];
  const spec: ContractSpec = {
    id: 'golondrina', script: 'golondrina', type: 'expedicion', client: G.client,
    title: `Expedición ${sim.ship.model === 'albatros' ? 'Albatros' : 'Golondrina'}: relevamiento de GJ 784`,
    desc: `Primer viaje tripulado a GJ 784 (3,2 ly de Umbral). El consorcio compra la masa de la estrella, las efemérides de Cierzo y la respuesta a la pregunta de la Petrel sobre Ámbar. Entrega en ${h.name}. El propulsante y los suministros de la carga inicial los provee el cliente.`,
    system: 'gj784', station: h.id, advance: G.advance,
    deadline: tAccept + G.deadlineDays * DAY, grace: G.graceDays * DAY,
    delivery: 'ambas', transmitFactor: G.transmitFactor, lateFee: { ...G.lateFee }, failure: 'retener', risk: 'medio',
    milestones, p: { sigma: G.cierzoSigma, body: 'cierzo' }, premium: 0, deductible: 0,
  };
  return { ...spec, ...insuranceOf(totalPay(spec)) };
}

/** El viaje de la Albatros (Neptuno y vuelta) como contrato de transporte: el relevo del depósito de Neptuno. */
export function albatrosSpec(tAccept: number): ContractSpec {
  const A = ECON.albatros;
  const spec: ContractSpec = {
    id: 'albatros', script: 'albatros', type: 'transporte', client: A.client,
    title: 'Relevo del depósito de Neptuno',
    desc: 'Llevar al depósito Neptuno–Tritón el equipo de relevo y los repuestos de su brazo robótico, y volver al depósito Tierra–Luna con los registros de mantenimiento. La carga (1,2 t) ya está en la masa seca de la Albatros: el contrato no cambia su presupuesto de Δv.',
    system: 'sol', station: 'dep-tierra', advance: A.advance,
    deadline: tAccept + A.deadlineDays * DAY, grace: A.graceDays * DAY,
    delivery: 'puerto', transmitFactor: 0, lateFee: { ...A.lateFee }, failure: 'retener', risk: 'medio',
    milestones: [
      { id: 'neptuno', text: 'Relevo entregado en el depósito de Neptuno', pay: A.pays.neptuno, data: false, station: 'dep-neptuno' },
      { id: 'vuelta', text: 'Regreso al depósito Tierra–Luna con los registros', pay: A.pays.vuelta, data: false, station: 'dep-tierra' },
    ],
    p: {}, premium: 0, deductible: 0,
  };
  return { ...spec, ...insuranceOf(totalPay(spec)) };
}

// ── Tablón de contratos generados ──────────────────────────────────────────────────────────────────────────────
const CLIENTS: Record<string, string[]> = {
  efemerides: ['Instituto Cartográfico de la Frontera', 'Oficina de Navegación del Consorcio', 'Servicio de Efemérides de Selene'],
  masa: ['Observatorio Astrométrico de Umbral', 'Cátedra de Astrofísica Estelar de Selene', 'Fundación para el Catálogo Estelar'],
  corredor: ['Autoridad de Corredores de Pliegue', 'Cooperativa de Transporte Interestelar del Sur'],
  transporte: ['Cooperativa de Abastecimiento de Umbral', 'Compañía de Depósitos del Sistema Exterior', 'Mutual de Repuestos de Selene'],
};
/** Estaciones entre las que cada nave lleva carga (la Golondrina no tiene Δv para ir entre planetas del Sol). */
const CARGO_STOPS: Record<ShipModel, string[]> = {
  golondrina: ['umbral', 'selene', 'dep-tierra'],
  albatros: ['umbral', 'selene', 'dep-tierra', 'dep-marte', 'dep-jupiter', 'dep-saturno', 'dep-urano', 'dep-neptuno'],
  // el Hornero: carguero de pliegue entre estaciones, con Δv para llegar hasta el depósito de Marte
  hornero: ['umbral', 'selene', 'dep-tierra', 'dep-marte'],
};

export const boardPeriod = (t: number) => Math.floor(t / (ECON.board.periodDays * DAY));

interface Candidate { starId: string; name: string; spec: string; dLy: number; star: CatalogStar | null }
const planetCache = new Map<string, { id: string; name: string }[]>();
/** Planetas del sistema de una estrella: los del escenario, o los del generador (la misma semilla fija por estrella). */
function planetsOf(sim: Simulation, c: Candidate) {
  const sid = sysIdForStar(c.starId);
  if (sim.u.systems.has(sid)) return sim.u.sys(sid).def.bodies.filter(b => b.kind === 'planet').map(b => ({ id: b.id, name: b.name }));
  if (!planetCache.has(c.starId)) planetCache.set(c.starId, c.star ? systemFromCatalog(c.star).bodies.filter(b => b.kind === 'planet').map(b => ({ id: b.id, name: b.name })) : []);
  return planetCache.get(c.starId)!;
}
/** Dificultad por el tipo espectral: las enanas M y K son las conocidas; gigantes, enanas blancas y estrellas calientes
 *  tienen masas peor determinadas y entornos de radiación más duros. */
function spectralFactor(spec: string): number {
  const sp = stellarFromSpectral(spec);
  if (sp.cls === 'wd' || sp.cls === 'giant' || sp.cls === 'bd') return 0.8;
  const L = (spec.trim()[0] ?? 'M').toUpperCase();
  return ({ M: 0, K: 0.1, G: 0.2, F: 0.3, A: 0.5, B: 0.7, O: 0.8 } as Record<string, number>)[L] ?? 0.3;
}
/**
 * Estrella múltiple (36 Ophiuchi: K2V+K1V+K5V). El generador de sistemas modela una sola estrella, así que la salida del
 * pliegue mediría la masa de todo el sistema y no la de una componente: el tablón no ofrece masa ni corredor para ellas.
 */
export const isMultiple = (star: Pick<CatalogStar, 'spec' | 'comp'> | null | undefined) => !!star && (!!star.comp?.length || star.spec.includes('+'));
const round500 = (x: number) => Math.max(500, Math.round(x / 500) * 500);
const routeLegs = (sim: Simulation, from: string, to: string) => {
  if (from === to) return 0;
  const cat = sim.u.catalog;
  if (!cat) return from === 'hd-191408' && to === 'hd-191849' ? 1 : Infinity;
  return planRoute(cat, from, to)?.legs.length ?? Infinity;
};

const boardCache = new Map<string, ContractSpec[]>();
/**
 * Ofertas vigentes en el tablón de una estación: de 3 a 5, renovadas cada período (30 días MT). Dependen sólo de la
 * estación, del período, de la nave y del catálogo (con la semilla fija de cada estrella): dos partidas nuevas, o una
 * guardada y cargada, ven el mismo tablón.
 */
export function boardFor(sim: Simulation, stationId: string, t = sim.t): ContractSpec[] {
  // las estaciones de servicio son automáticas: no hay agentes ni tablón
  if (STATIONS[stationId]?.service) return [];
  const k = boardPeriod(t), model = sim.ship.model ?? 'golondrina';
  const key = `${stationId}:${k}:${model}:${sim.u.catalog ? 1 : 0}`;
  let b = boardCache.get(key);
  if (!b) {
    b = generateBoard(sim, stationId, k, model);
    if (boardCache.size > 64) boardCache.clear();
    boardCache.set(key, b);
  }
  return b;
}

function candidatesFor(sim: Simulation, home: string): Candidate[] {
  const cat = sim.u.catalog, B = ECON.board;
  if (!cat) return home === 'hd-191408' ? [{ starId: 'hd-191849', name: 'GJ 784', spec: 'M0V', dLy: 3.22, star: null }] : [];
  const me = cat.stars.find(s => s.id === home);
  if (!me) return [];
  return cat.stars.filter(s => s.id !== home && s.id !== 'sol')
    .map(s => ({ s, d: Math.hypot(s.p[0] - me.p[0], s.p[1] - me.p[1], s.p[2] - me.p[2]) }))
    .filter(x => x.d <= B.radiusLy).sort((a, b) => a.d - b.d).slice(0, B.candidates)
    .map(({ s, d }) => ({ starId: s.id, name: sim.u.systems.get(sysIdForStar(s.id))?.def.name ?? displayName(s.name), spec: s.spec, dLy: d, star: s }));
}

export function generateBoard(sim: Simulation, stationId: string, k: number, model: ShipModel): ContractSpec[] {
  const st = STATIONS[stationId], B = ECON.board;
  if (!st) return [];
  const tk = k * B.periodDays * DAY;
  const rng = new Rng(hashSeed(`${stationId}:tablon:${k}`));
  const cands = candidatesFor(sim, st.starId);
  const n = B.min + Math.floor(rng.next() * (B.max - B.min + 1));
  const out: ContractSpec[] = [];
  const used = new Set<string>();
  // una estrella que no admite ningún trabajo (múltiple y sin planetas, o sin ruta) cede su lugar a otra: el tablón
  // sigue ofreciendo n contratos mientras haya candidatas (i numera los intentos, así que los id no se repiten)
  for (let i = 0; out.length < n && i < n + 12 && cands.length; i++) {
    // las estrellas cercanas se ofrecen más: peso 1/(1 + d/4)
    let c: Candidate | null = null;
    for (let tries = 0; tries < 8 && !c; tries++) {
      const w = cands.map(x => 1 / (1 + x.dLy / 4)), W = w.reduce((a, b) => a + b, 0);
      let u = rng.next() * W, j = 0;
      while (j < w.length - 1 && u > w[j]) { u -= w[j]; j++; }
      if (!used.has(cands[j].starId)) c = cands[j];
    }
    if (!c) break;
    used.add(c.starId);
    // cada estrella con su semilla fija (la del generador de su sistema) y el período
    const r = new Rng(hashSeed(`${c.starId}:contratos:${k}`));
    const legs = routeLegs(sim, st.starId, c.starId);
    if (!Number.isFinite(legs)) continue;
    // dificultad: cada escala suma preparación y riesgo; la distancia, años de luz vieja en el modelo; el tipo espectral
    const D = 0.6 * legs + c.dLy / 10 + spectralFactor(c.spec);
    const planets = planetsOf(sim, c);
    const types: ContractType[] = isMultiple(c.star) ? [] : ['masa', 'corredor'];
    if (planets.length) types.push('efemerides', 'efemerides');
    if (r.next() < 0.3) types.push('transporte', 'transporte');
    if (!types.length) continue;
    const type = types[Math.floor(r.next() * types.length)];
    const spec = type === 'transporte'
      ? cargoOffer(sim, stationId, k, i, tk, r, model)
      : surveyOffer(sim, stationId, k, i, tk, r, type, c, legs, D, planets);
    if (spec) out.push(spec);
  }
  return out;
}

function common(stationId: string, k: number, i: number, type: ContractType, client: string, total: number, D: number, deadline: number) {
  const B = ECON.board, risk: Risk = D < 1.5 ? 'bajo' : D < 3 ? 'medio' : 'alto';
  const advance = round500(total * (risk === 'bajo' ? 0.1 : risk === 'medio' ? 0.15 : 0.2));
  return {
    id: `${stationId}:${k}:${i}`, type, client, station: stationId, advance, deadline,
    lateFee: { perDay: Math.round(total * B.lateFrac.perDay), cap: Math.round(total * B.lateFrac.cap) },
    grace: Math.ceil(B.lateFrac.cap / B.lateFrac.perDay) * DAY, failure: 'devolver' as const, risk,
    offeredAt: stationId, period: k, ...insuranceOf(total),
  };
}

function surveyOffer(sim: Simulation, stationId: string, k: number, i: number, tk: number, r: Rng, type: ContractType, c: Candidate, legs: number, D: number, planets: { id: string; name: string }[]): ContractSpec | null {
  const B = ECON.board, sid = sysIdForStar(c.starId), here = STATIONS[stationId];
  const base = B.base[type as 'efemerides' | 'masa' | 'corredor'] * (1 + D) * (0.9 + 0.2 * r.next());
  const deadline = tk + (60 + 30 * legs + 5 * c.dLy) * DAY;
  const client = CLIENTS[type][Math.floor(r.next() * CLIENTS[type].length)];
  const where = `${c.name} (${fmt(c.dLy, 1)} ly, ${legs} ${legs === 1 ? 'salto' : 'saltos'})`;
  let title = '', desc = '', ms: MilestoneSpec[] = [], p: ContractSpec['p'] = {};
  let total = round500(base);
  if (type === 'efemerides') {
    const sigma = [5e7, 2e7, 5e6][Math.floor(r.next() * 3)];
    // un planeta con nombre (catalogado o del escenario) se pide por su nombre; si no, un relevamiento de N planetas
    const named = !!c.star?.pl?.length || sim.u.systems.has(sid);
    if (named) {
      const b = planets[Math.floor(r.next() * planets.length)];
      p = { body: b.id, bodyName: b.name, sigma };
      title = `Efemérides de ${b.name}`;
      desc = `Órbita de ${b.name} (${where}) con incertidumbre de posición ≤ ${fmt(sigma / 1e3, 0)} km, medida con luz fresca desde el sistema.`;
    } else {
      const nB = Math.min(2, planets.length);
      p = { n: nB, sigma };
      title = `Levantamiento de efemérides en ${c.name}`;
      desc = `Órbitas de ${nB} ${nB === 1 ? 'planeta' : 'planetas'} de ${where} con σ ≤ ${fmt(sigma / 1e3, 0)} km. Sus planetas no se conocen: hay que encontrarlos (barrido con la cámara).`;
      total = round500(total * (1 + 0.3 * (nB - 1)));
    }
    total = round500(total * (sigma <= 5e6 ? 1.4 : sigma <= 2e7 ? 1.15 : 1));
    ms = [{ id: 'orbita', text: title + ` (σ ≤ ${fmt(sigma / 1e3, 0)} km)`, pay: 0, data: true, prime: !!p.body }];
  } else if (type === 'masa') {
    const massFrac = r.next() < 0.5 ? 0.005 : 0.003, radiusFrac = 0.01;
    p = { massFrac, radiusFrac };
    title = `Masa y radio de ${c.name}`;
    desc = `Caracterización de la estrella ${where} — ${c.spec || 'tipo desconocido'}: masa con σ ≤ ${fmt(massFrac * 100, 1)} %, que la mide la salida del pliegue (nivel Φ y gradiente de marea), y radio con σ ≤ ${fmt(radiusFrac * 100, 0)} %, con la cámara apuntada a la estrella desde dentro del sistema (diámetro aparente y distancia). Con las dos, la densidad media dice en qué etapa de su evolución está.`;
    ms = [{ id: 'masa', text: `Masa estelar con σ ≤ ${fmt(massFrac * 100, 1)} % y radio con σ ≤ ${fmt(radiusFrac * 100, 0)} %`, pay: 0, data: true, prime: true }];
  } else {
    const minBodies = Math.min(2, planets.length), sigma = 5e7;
    p = { massFrac: 0.003, sigma, minBodies };
    title = `Corredor ${here.short} – ${c.name}`;
    desc = `Apertura de un corredor de navegación hacia ${where}: masa de la estrella con σ ≤ 0,3 % y la órbita de todos los planetas conocidos del sistema con σ ≤ ${fmt(sigma / 1e3, 0)} km${minBodies ? ` (al menos ${minBodies})` : ''}. Con eso, una nave puede saltar con salidas seguras. Paga además una regalía por uso.`;
    ms = [{ id: 'corredor', text: `Efemérides del corredor (masa ≤ 0,3 %, planetas ≤ ${fmt(sigma / 1e3, 0)} km)`, pay: 0, data: true }];
  }
  const cm = common(stationId, k, i, type, client, total, D, deadline);
  ms[0].pay = total - cm.advance;
  if (type === 'corredor') p.royalty = { amount: round500(total * B.royalty.frac), every: B.royalty.everyDays * DAY, count: B.royalty.count };
  const tender = total >= B.tenderAbove ? B.tenderN : type === 'corredor' ? 1 : 0;
  const requires = tender ? { types: ['efemerides', 'masa', 'corredor', 'expedicion'] as ContractType[], n: tender, text: `se requieren ${tender} ${tender === 1 ? 'levantamiento cumplido' : 'levantamientos cumplidos'} a tiempo` } : undefined;
  return {
    ...cm, title, desc: `${desc} Entrega en ${here.name} antes del plazo; transmitido paga el ${Math.round(B.transmitFactor[type as 'masa'] * 100)} %, cuando llega la señal.`,
    system: sid, delivery: 'ambas', transmitFactor: B.transmitFactor[type as 'efemerides' | 'masa' | 'corredor'],
    milestones: ms, p, ...(requires ? { requires } : {}),
  };
}

function cargoOffer(sim: Simulation, stationId: string, k: number, i: number, tk: number, r: Rng, model: ShipModel): ContractSpec | null {
  const B = ECON.board, here = STATIONS[stationId];
  if (!CARGO_STOPS[model].includes(stationId)) return null;
  const stops = CARGO_STOPS[model].filter(s => s !== stationId && STATIONS[s] && (sim.u.catalog || STATIONS[s].systemId === here.systemId));
  if (!stops.length) return null;
  const dest = STATIONS[stops[Math.floor(r.next() * stops.length)]];
  const legs = routeLegs(sim, here.starId, dest.starId);
  if (!Number.isFinite(legs)) return null;
  const D = 0.6 * legs + (legs === 0 ? 0.3 : 0);
  const kg = model === 'albatros' ? 4_000 + 500 * Math.floor(r.next() * 33) : model === 'hornero' ? 2_000 + 500 * Math.floor(r.next() * 27) : 400 + 100 * Math.floor(r.next() * 21);
  const total = round500(kg * B.base.transporte * (1 + D));
  const client = CLIENTS.transporte[Math.floor(r.next() * CLIENTS.transporte.length)];
  const cm = common(stationId, k, i, 'transporte', client, total, D, tk + (45 + 30 * legs) * DAY);
  return {
    ...cm, title: `Transporte a ${dest.short}: ${fmt(kg, 0)} kg`,
    desc: `Llevar ${fmt(kg, 0)} kg de carga (repuestos, instrumental y víveres) de ${here.name} a ${dest.name}${legs ? ` (${legs} ${legs === 1 ? 'salto' : 'saltos'})` : ' (mismo sistema)'}. La carga sube a bordo al aceptar y pesa: baja el Δv. Se paga al entregarla en el puerto.`,
    system: dest.systemId, delivery: 'puerto', transmitFactor: 0,
    milestones: [{ id: 'entrega', text: `Carga entregada en ${dest.short}`, pay: total - cm.advance, data: false, station: dest.id }],
    p: { kg, dest: dest.id },
  };
}

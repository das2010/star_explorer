// Economía de contratos: estado (libro, contratos, antecedentes, mejoras, licencia, cuenta de puerto) y su avance con
// la simulación. La economía LEE la simulación: no cambia su física salvo en las acciones explícitas del jugador
// (comprar consumibles, pagar reparaciones, instalar mejoras, subir o bajar la carga de un contrato de transporte).
//
// La regla central: la información vale cuando llega. Un hito de datos se cumple donde se mide (MT de la medición) y
// queda a bordo; vale el total si se entrega acoplando en la estación de entrega antes del plazo, o una fracción si se
// transmite, cobrada cuando la señal llega al cliente: MT + d/c (de GJ 784 a Umbral, 3,22 años).
import type { Simulation } from '../sim/simulation.ts';
import type { Ledger, EntryKind } from './ledger.ts';
import { newLedger, credit, debit, schedule, settleDue } from './ledger.ts';
import type { ContractSpec, ContractState, ContractDef, ContractType } from './contracts.ts';
import { defOf, golondrinaSpec, albatrosSpec, boardFor, totalPay } from './contracts.ts';
import { ECON, fmtCr } from './prices.ts';
import { portOpen, portClose, tugArrived } from './costs.ts';
import { applyUpgrades, upgradeDef, upgradePrice, upgradeDays } from './upgrades.ts';
import { SHIP } from '../ship/config.ts';
import { STATIONS } from '../universe/stations.ts';
import { C, DAY, fmt, fmtDate, fmtDuration } from '../core/units.ts';

export interface PortTab {
  station: string; t0: number;
  /** Suministros a bordo al acoplar. */
  sup0: number;
  /** Lo transferido por cada línea y todavía no facturado. */
  lh2: number; n2h4: number; tankLh2: number; tanks: number;
  quoted: { lh2?: boolean; n2h4?: boolean };
}

export interface RecordItem {
  t: number; contractId: string; title: string; type: ContractType;
  outcome: 'cumplido' | 'vencido' | 'rescindido' | 'remolque';
  onTime: boolean; note?: string;
}

export interface Economy {
  ledger: Ledger;
  /** Contratos aceptados (en curso y cerrados). */
  contracts: ContractState[];
  /** Ofertas rechazadas (no vuelven a mostrarse). */
  declined: string[];
  /** Antecedentes: contratos cumplidos, vencidos o rescindidos y remolques. */
  record: RecordItem[];
  /** Mejoras instaladas, en orden. */
  upgrades: string[];
  install: { id: string; station: string; t0: number; tEnd: number } | null;
  medical: { until: number; dose: number } | null;
  port: PortTab | null;
  /** Repuestos (₡, antes del multiplicador de la estación) que el dron usó en vuelo. */
  spares: number; sparesNote: string[];
  tug: { t: number; km: number; from: string } | null;
  /** Última revisión de los hitos (MT): se revisan cada minuto de misión. */
  lastEval: number;
}

const blank = (): Economy => ({ ledger: newLedger(), contracts: [], declined: [], record: [], upgrades: [], install: null, medical: null, port: null, spares: 0, sparesNote: [], tug: null, lastEval: -Infinity });

/** Economía de una partida nueva: saldo de apertura, la cuenta del puerto donde está acoplada y el contrato del guion. */
export function newEconomy(sim: Simulation): Economy {
  const e = blank();
  sim.economy = e;
  credit(e.ledger, sim.t, ECON.openingBalance, 'apertura', 'Saldo de apertura: fondo de operación de la tripulación');
  if (sim.ship.docked && STATIONS[sim.ship.docked]) portOpen(sim, sim.ship.docked);
  const spec = scriptSpec(sim, sim.t);
  if (spec) acceptContract(sim, spec, false);
  return e;
}

/** El contrato que representa el guion de la partida: la Albatros desde el Sistema Solar, la Expedición si no es un
 *  viaje libre. */
function scriptSpec(sim: Simulation, tAccept: number): ContractSpec | null {
  if (sim.ship.model === 'albatros' && sim.home.systemId === 'sol') return albatrosSpec(tAccept);
  if (!sim.mission.free) return golondrinaSpec(sim, tAccept);
  return null;
}

const defCache = new WeakMap<ContractSpec, ContractDef>();
export const defFor = (c: ContractState) => { let d = defCache.get(c.spec); if (!d) { d = defOf(c.spec); defCache.set(c.spec, d); } return d; };
export const active = (e: Economy) => e.contracts.filter(c => c.status === 'aceptado');
export const contractById = (e: Economy, id: string) => e.contracts.find(c => c.spec.id === id) ?? null;
const stationName = (id: string) => STATIONS[id]?.name ?? id;

// ── Aceptar, rechazar, rescindir ─────────────────────────────────────────────────────────────────────────────────
/** Antecedentes que cuentan para una licitación: cumplidos a tiempo de esos tipos. */
export const goodRecord = (e: Economy, types: ContractType[]) => e.record.filter(r => r.outcome === 'cumplido' && r.onTime && types.includes(r.type)).length;

/** Por qué no se puede aceptar una oferta del tablón (o null). */
export function offerBlocker(sim: Simulation, spec: ContractSpec): string | null {
  const e = sim.economy;
  if (contractById(e, spec.id)) return 'ya lo aceptaste';
  if (spec.offeredAt && sim.ship.docked !== spec.offeredAt) return `se acepta acoplada en ${STATIONS[spec.offeredAt]?.short}`;
  if (e.medical && sim.t < e.medical.until) return `la tripulación está de licencia médica (${fmtDuration(e.medical.until - sim.t)} más)`;
  if (e.ledger.balance < 0 && spec.risk !== 'bajo') return 'con saldo negativo sólo se aceptan contratos de bajo riesgo';
  if (spec.requires && goodRecord(e, spec.requires.types) < spec.requires.n) return spec.requires.text;
  if (sim.t > spec.deadline) return 'el plazo ya venció';
  return null;
}

/** Ofertas del tablón de la estación que se pueden ver: sin las aceptadas ni las rechazadas; con saldo negativo, sólo
 *  las de bajo riesgo. */
export function boardOffers(sim: Simulation, sid: string): ContractSpec[] {
  const e = sim.economy;
  return boardFor(sim, sid).filter(o => !contractById(e, o.id) && !e.declined.includes(o.id) && (e.ledger.balance >= 0 || o.risk === 'bajo'));
}

export function acceptContract(sim: Simulation, spec: ContractSpec, insured: boolean): ContractState {
  const e = sim.economy;
  const c: ContractState = { spec, status: 'aceptado', tAccept: sim.t, met: {}, aboard: {}, delivered: {}, insured, lateCharged: 0 };
  e.contracts.push(c);
  credit(e.ledger, sim.t, spec.advance, 'anticipo', `Anticipo: «${spec.title}» (${spec.client})`, spec.id);
  if (insured && spec.premium) debit(e.ledger, sim.t, spec.premium, 'seguro', `Prima del seguro de «${spec.title}» (franquicia ${fmtCr(spec.deductible)})`, spec.id);
  if (spec.p.kg && spec.type === 'transporte' && !spec.script) { c.cargo = spec.p.kg; sim.ship.cargo += spec.p.kg; }
  sim.say('mision', `Contrato aceptado: ${spec.title} (${spec.client}). Anticipo ${fmtCr(spec.advance)}${insured ? `, seguro ${fmtCr(spec.premium)}` : ''}. Entrega en ${stationName(spec.station)}; plazo ${fmtDate(spec.deadline)} (en ${fmtDuration(spec.deadline - sim.t)}).${c.cargo ? ` La carga (${fmt(c.cargo, 0)} kg) está a bordo.` : ''}`);
  return c;
}

export function acceptOffer(sim: Simulation, id: string, insured: boolean): boolean {
  const sid = sim.ship.docked;
  const spec = sid ? boardOffers(sim, sid).find(o => o.id === id) : null;
  if (!spec) return false;
  const why = offerBlocker(sim, spec);
  if (why) { sim.say('aviso', `No se puede aceptar «${spec.title}»: ${why}.`); return false; }
  acceptContract(sim, spec, insured);
  return true;
}

export function declineOffer(sim: Simulation, id: string) {
  if (!sim.economy.declined.includes(id)) sim.economy.declined.push(id);
}

/** Asegurar un contrato en curso antes de cumplir su primer hito (acoplada en su estación). */
export function insureContract(sim: Simulation, id: string): boolean {
  const c = contractById(sim.economy, id);
  if (!c || c.status !== 'aceptado' || c.insured || Object.keys(c.met).length || sim.ship.docked !== c.spec.station) return false;
  c.insured = true;
  debit(sim.economy.ledger, sim.t, c.spec.premium, 'seguro', `Prima del seguro de «${c.spec.title}» (franquicia ${fmtCr(c.spec.deductible)})`, c.spec.id);
  sim.say('info', `Seguro contratado para «${c.spec.title}»: ${fmtCr(c.spec.premium)}. Cubre reparaciones y remolque mientras dure el contrato, con franquicia de ${fmtCr(c.spec.deductible)}.`);
  return true;
}

/** Cierre sin cumplir: se cobra lo entregado y, si el contrato lo dice, se devuelve la parte del anticipo no justificada. */
function closeUnfulfilled(sim: Simulation, c: ContractState, outcome: 'vencido' | 'rescindido') {
  const e = sim.economy, spec = c.spec;
  c.status = outcome; c.tClose = sim.t;
  const req = spec.milestones.filter(m => !m.optional), tot = req.reduce((a, m) => a + m.pay, 0);
  const done = req.filter(m => c.delivered[m.id]).reduce((a, m) => a + m.pay, 0);
  const back = spec.failure === 'devolver' && tot > 0 ? Math.round(spec.advance * (1 - done / tot)) : 0;
  if (back > 0) debit(e.ledger, sim.t, back, 'anticipo', `Devolución de la parte no justificada del anticipo de «${spec.title}»`, spec.id);
  e.record.push({ t: sim.t, contractId: spec.id, title: spec.title, type: spec.type, outcome, onTime: false });
  sim.say('aviso', `Contrato ${outcome}: ${spec.title}.${back > 0 ? ` Se devuelve ${fmtCr(back)} del anticipo.` : ''}${c.cargo ? ' La carga se devuelve al agente del cliente en el próximo puerto.' : ''}`);
}

export function rescind(sim: Simulation, id: string): boolean {
  const c = contractById(sim.economy, id);
  if (!c || c.status !== 'aceptado' || c.spec.script) return false;
  closeUnfulfilled(sim, c, 'rescindido');
  return true;
}

// ── Hitos, entregas y transmisión ────────────────────────────────────────────────────────────────────────────────
/** Multa por demora: por día de atraso de cada entrega, acumulada por contrato hasta su tope. */
function applyLate(sim: Simulation, c: ContractState, tDel: number) {
  const spec = c.spec;
  if (tDel <= spec.deadline) return;
  const days = (tDel - spec.deadline) / DAY;
  const due = Math.min(spec.lateFee.cap, Math.round(spec.lateFee.perDay * days));
  const extra = due - c.lateCharged;
  if (extra < 1) return;
  c.lateCharged = due;
  debit(sim.economy.ledger, Math.max(sim.t, tDel), extra, 'multa', `Multa por demora en «${spec.title}»: ${fmt(days, 1)} días después del plazo (${fmtCr(spec.lateFee.perDay)}/día, tope ${fmtCr(spec.lateFee.cap)})`, spec.id);
  sim.say('aviso', `Multa por demora en «${spec.title}»: ${fmtCr(extra)}.`);
}

/** Regalías por uso del corredor: se programan una sola vez por contrato, desde la primera entrega de sus datos (en el
 *  puerto o cuando llega la señal), aunque el contrato tenga más de un hito. */
function scheduleRoyalty(sim: Simulation, c: ContractState, t0: number) {
  const r = c.spec.p.royalty;
  if (!r || c.royalty) return;
  c.royalty = true;
  for (let k = 1; k <= r.count; k++) schedule(sim.economy.ledger, { tArrive: t0 + k * r.every, amount: r.amount, concept: `Regalía del ${c.spec.title.toLowerCase()} (${k}/${r.count})`, contractId: c.spec.id, kind: 'regalía', tSent: t0 });
}

function checkComplete(sim: Simulation, c: ContractState) {
  const req = c.spec.milestones.filter(m => !m.optional);
  if (c.status !== 'aceptado' || !req.every(m => c.delivered[m.id])) return;
  c.status = 'cumplido'; c.tClose = sim.t;
  const onTime = req.every(m => c.delivered[m.id].t <= c.spec.deadline);
  sim.economy.record.push({ t: sim.t, contractId: c.spec.id, title: c.spec.title, type: c.spec.type, outcome: 'cumplido', onTime });
  sim.say('mision', `Contrato cumplido: ${c.spec.title}${onTime ? ', a tiempo' : ', fuera de plazo'}.`);
}

/** Entrega en el puerto de todo lo que está a bordo para esta estación. */
function deliverAt(sim: Simulation, c: ContractState, sid: string) {
  const d = defFor(c), e = sim.economy, got: string[] = [];
  let sum = 0;
  for (const m of d.ms) {
    const a = c.aboard[m.id];
    if (!a || c.delivered[m.id] || (m.station ?? c.spec.station) !== sid) continue;
    const kind: EntryKind = m.kind ?? 'hito';
    credit(e.ledger, sim.t, m.pay, kind, `${c.spec.title}: ${m.text}`, c.spec.id);
    const prime = m.prime ? Math.round(m.pay * a.q) : 0;
    if (prime > 0) credit(e.ledger, sim.t, prime, 'prima', `Prima por calidad (+${fmt(a.q * 100, 0)} %): ${m.text}`, c.spec.id);
    c.delivered[m.id] = { t: sim.t, how: 'puerto', amount: m.pay + prime };
    delete c.aboard[m.id];
    sum += m.pay + prime; got.push(m.text);
    if (c.spec.p.royalty) scheduleRoyalty(sim, c, sim.t);
    // la carga cambia de manos en el puerto
    if (c.spec.script === 'golondrina' && m.id === 'petrel') sim.ship.cargo = Math.max(0, sim.ship.cargo - 1150);
    if (c.cargo && m.id === 'entrega') { sim.ship.cargo = Math.max(0, sim.ship.cargo - c.cargo); c.cargo = 0; }
  }
  if (!got.length) return;
  sim.say('mision', `Entrega en ${STATIONS[sid]?.short ?? sid} — ${c.spec.title}: ${got.join('; ')}. Cobrado ${fmtCr(sum)}.`);
  applyLate(sim, c, sim.t);
  checkComplete(sim, c);
}

/** Lo que pagaría transmitir ahora los datos a bordo de un contrato, y cuánto tarda la señal. */
export function transmitQuote(sim: Simulation, c: ContractState): { amount: number; delay: number; n: number; why: string | null } {
  const spec = c.spec, s = sim.ship;
  const items = defFor(c).ms.filter(m => m.data && c.aboard[m.id] && !c.delivered[m.id]);
  const amount = items.reduce((a, m) => a + Math.round(m.pay * (1 + (m.prime ? c.aboard[m.id].q : 0)) * spec.transmitFactor), 0);
  const st = STATIONS[spec.station];
  let why: string | null = null, delay = 0;
  if (c.status !== 'aceptado') why = 'el contrato no está en curso';
  else if (spec.delivery === 'puerto') why = 'este contrato sólo acepta entregas en el puerto';
  else if (!items.length) why = 'no hay datos a bordo para entregar';
  else if (s.systemId === 'transito') why = 'dentro de la burbuja de pliegue no hay enlace';
  else if (s.components.comms && (s.components.comms.status === 'falla' || s.components.comms.status === 'aislado')) why = 'las comunicaciones están fuera de servicio';
  else if (!st || !sim.u.systems.has(st.systemId)) why = 'no se conoce la posición de la estación de entrega';
  if (st && sim.u.systems.has(st.systemId) && s.systemId !== 'transito') {
    const d = sim.u.distanceBetween(s.systemId, s.r, st.systemId, sim.u.sys(st.systemId).posOf(st.id, sim.t));
    delay = d / C;
  }
  return { amount, delay, n: items.length, why };
}

/** Orden «Transmitir datos»: los entregables viajan a c y se cobran, con descuento, cuando llegan. */
export function transmitData(sim: Simulation, id: string): boolean {
  const c = contractById(sim.economy, id);
  if (!c) return false;
  const q = transmitQuote(sim, c);
  if (q.why) { sim.say('aviso', `No se pueden transmitir los datos de «${c.spec.title}»: ${q.why}.`); return false; }
  const tArrive = sim.t + q.delay, f = c.spec.transmitFactor;
  for (const m of defFor(c).ms) {
    const a = c.aboard[m.id];
    if (!m.data || !a || c.delivered[m.id]) continue;
    const amount = Math.round(m.pay * (1 + (m.prime ? a.q : 0)) * f);
    schedule(sim.economy.ledger, { tArrive, amount, concept: `${c.spec.title}: ${m.text} (transmitido, ${Math.round(f * 100)} %)`, contractId: c.spec.id, kind: 'hito', milestone: m.id, tSent: sim.t });
    c.delivered[m.id] = { t: tArrive, how: 'transmisión', amount };
    delete c.aboard[m.id];
    if (c.spec.p.royalty) scheduleRoyalty(sim, c, tArrive);
  }
  sim.say('mision', `Datos de «${c.spec.title}» transmitidos a ${stationName(c.spec.station)}: ${q.n} ${q.n === 1 ? 'entregable' : 'entregables'} por ${fmtCr(q.amount)} (el ${Math.round(f * 100)} % de su valor en el puerto). La señal tarda ${fmtDuration(q.delay)}: el cobro queda pendiente hasta ${fmtDate(tArrive)}.${tArrive > c.spec.deadline ? ' Llega después del plazo: habrá multa por demora.' : ''}`);
  checkComplete(sim, c);
  return true;
}

/** Revisa los hitos de los contratos en curso, entrega lo que corresponde si la nave está acoplada y controla plazos. */
function evaluate(sim: Simulation) {
  const e = sim.economy, t = sim.t;
  e.lastEval = t;
  for (const c of active(e)) {
    for (const m of defFor(c).ms) {
      if (c.met[m.id] === undefined) {
        if (!m.cond(sim, c)) continue;
        c.met[m.id] = t;
        c.aboard[m.id] = { t, q: m.quality?.(sim) ?? 0 };
        const where = stationName(m.station ?? c.spec.station);
        sim.say('mision', m.data
          ? `Hito cumplido — ${c.spec.title}: ${m.text}. Los datos van a bordo: valen ${fmtCr(m.pay)} entregados en ${where}${c.spec.delivery !== 'puerto' ? `, o el ${Math.round(c.spec.transmitFactor * 100)} % transmitidos` : ''}.`
          : `Hito cumplido — ${c.spec.title}: ${m.text} (${fmtCr(m.pay)} al entregarse en ${where}).`);
      } else if (c.aboard[m.id] && m.quality) c.aboard[m.id].q = Math.max(c.aboard[m.id].q, m.quality(sim));
    }
    if (sim.ship.docked) deliverAt(sim, c, sim.ship.docked);
    if (c.status !== 'aceptado') continue;
    if (t > c.spec.deadline + c.spec.grace) closeUnfulfilled(sim, c, 'vencido');
    else if (!c.warned && c.spec.deadline > t && c.spec.deadline - t < DAY) {
      c.warned = true;
      sim.say('aviso', `El plazo de «${c.spec.title}» vence en ${fmtDuration(c.spec.deadline - t)}: después, multa de ${fmtCr(c.spec.lateFee.perDay)} por día (tope ${fmtCr(c.spec.lateFee.cap)}).`);
    }
  }
}

// ── Avance con la simulación ─────────────────────────────────────────────────────────────────────────────────────
/** Se llama al final de cada avance y de cada salto de tiempo. */
export function econTick(sim: Simulation) {
  const e = sim.economy;
  if (!e) return;
  const s = sim.ship;
  // la cuenta de puerto sigue al acople (también si otro código acopla o suelta la nave sin pasar por los ganchos)
  if (e.port && s.docked !== e.port.station) portClose(sim);
  if (!e.port && s.docked && STATIONS[s.docked]) econDocked(sim, s.docked);
  for (const { p, e: en } of settleDue(e.ledger, sim.t)) {
    if (!en) continue;
    sim.say('mision', `Cobro acreditado: ${p.concept}, ${fmtCr(p.amount)} (la señal llegó ${fmtDate(p.tArrive)}).`);
    const c = contractById(e, p.contractId);
    if (c && p.milestone) applyLate(sim, c, p.tArrive);
  }
  const ins = e.install;
  if (ins && sim.t >= ins.tEnd && s.docked === ins.station) finishInstall(sim);
  if (sim.t - e.lastEval >= 60) evaluate(sim);
}

/** Al acoplar (por sus medios o con el remolque): cuenta de puerto, entregas y devolución de cargas de contratos cerrados. */
export function econDocked(sim: Simulation, sid: string) {
  const e = sim.economy;
  if (!e) return;
  if (e.port && e.port.station !== sid) portClose(sim);
  if (!e.port) portOpen(sim, sid);
  for (const c of e.contracts) if (c.status !== 'aceptado' && c.cargo) { sim.ship.cargo = Math.max(0, sim.ship.cargo - c.cargo); c.cargo = 0; }
  evaluate(sim);
}

export function econUndocked(sim: Simulation) { if (sim.economy) portClose(sim); }

/** El remolque llegó y acopló la nave: factura y, como en todo acople, la entrega de lo que esté a bordo. */
export function econTugArrived(sim: Simulation, sid: string) {
  if (!sim.economy) return;
  tugArrived(sim);
  econDocked(sim, sid);
}

// ── Mejoras ──────────────────────────────────────────────────────────────────────────────────────────────────────
export function installBlocker(sim: Simulation, id: string): string | null {
  const e = sim.economy, u = upgradeDef(id), sid = sim.ship.docked;
  if (!u) return 'mejora desconocida';
  if (e.upgrades.includes(id)) return 'ya está instalada';
  if (!u.ships.includes(sim.ship.model ?? 'golondrina')) return `no se ofrece para la ${SHIP.name}`;
  if (!sid || !u.stations.includes(sid)) return `se instala en ${u.stations.map(x => STATIONS[x]?.short).join(' o ')}`;
  if (e.install) return 'ya hay una instalación en curso';
  if (e.ledger.balance < 0) return 'con saldo negativo la estación no vende mejoras';
  if (e.ledger.balance < upgradePrice(id)) return `el saldo no alcanza (${fmtCr(upgradePrice(id))})`;
  return null;
}

/** Paga la mejora y empieza el trabajo: la nave queda acoplada hasta terminarla (corre el MT y la tasa de puerto). */
export function startInstall(sim: Simulation, id: string): boolean {
  const why = installBlocker(sim, id);
  if (why) { sim.say('aviso', `No se puede instalar: ${why}.`); return false; }
  const e = sim.economy, u = upgradeDef(id)!, sid = sim.ship.docked!, days = upgradeDays(id);
  debit(e.ledger, sim.t, upgradePrice(id), 'mejora', `${u.name}: equipo e instalación en ${STATIONS[sid].short}`, undefined);
  e.install = { id, station: sid, t0: sim.t, tEnd: sim.t + days * DAY };
  sim.say('mision', `${STATIONS[sid].short}: empieza la instalación de «${u.name}» (${days} ${days === 1 ? 'día' : 'días'} acoplada; la tasa de puerto corre). ${fmtCr(upgradePrice(id))}.`);
  return true;
}

function finishInstall(sim: Simulation) {
  const e = sim.economy, ins = e.install!, u = upgradeDef(ins.id)!;
  e.install = null;
  e.upgrades.push(ins.id);
  applyUpgrades(sim.ship.model ?? 'golondrina', e.upgrades);
  if (ins.id === 'sondas') sim.ship.probes = Math.max(sim.ship.probes, SHIP.probesMax);
  if (ins.id === 'dron') sim.ship.spareDrone = 1;
  sim.say('mision', `Instalación terminada: ${u.name}.`);
}

/** Una instalación en curso retiene la nave en el puerto. */
export const installHolds = (sim: Simulation) => !!sim.economy?.install && sim.ship.docked === sim.economy.install.station;

// ── Liquidación ──────────────────────────────────────────────────────────────────────────────────────────────────
export function liquidation(sim: Simulation, id: string) {
  const e = sim.economy, income: Record<string, number> = {}, costs: Record<string, number> = {};
  for (const en of e.ledger.entries) {
    if (en.ref !== id) continue;
    const bag = en.amount > 0 ? income : costs;
    bag[en.kind] = (bag[en.kind] ?? 0) + en.amount;
  }
  const pending = e.ledger.pending.filter(p => p.contractId === id).reduce((a, p) => a + p.amount, 0);
  const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
  return { income, costs, pending, net: sum(income) + sum(costs) };
}

/** Hitos del contrato de la expedición que corresponden a cada paso de la misión guiada (modo Asistido). */
export const STEP_MILESTONES: Record<string, string[]> = { transit: ['transito'], model: ['masa', 'cierzo'], investigate: ['ambar'], return: ['regreso'] };

// ── Guardado y partidas viejas ───────────────────────────────────────────────────────────────────────────────────
export function loadEconomy(sim: Simulation, d: Economy): Economy {
  const e: Economy = { ...blank(), ...d, ledger: { ...newLedger(), ...d.ledger } };
  sim.economy = e;
  applyUpgrades(sim.ship.model ?? 'golondrina', e.upgrades);
  return e;
}

/**
 * Partida guardada antes de la economía (v ≤ 2): saldo de apertura, el contrato del guion aceptado al principio (MT 0)
 * con su anticipo, y los hitos que la misión ya registra (mission.done, las banderas de la Albatros) cumplidos y
 * acreditados una sola vez, como si sus informes ya se hubieran liquidado. Lo que todavía no se entregó físicamente
 * (la Petrel sin volver al puerto) queda a bordo.
 */
export function migrateEconomy(sim: Simulation): Economy {
  const e = blank();
  sim.economy = e;
  const t = sim.t, note = ' (partida anterior a la economía)';
  credit(e.ledger, t, ECON.openingBalance, 'apertura', 'Saldo de apertura: fondo de operación de la tripulación' + note);
  if (sim.ship.docked && STATIONS[sim.ship.docked]) e.port = { station: sim.ship.docked, t0: t, sup0: sim.ship.supplies, lh2: 0, n2h4: 0, tankLh2: 0, tanks: 0, quoted: {} };
  const spec = scriptSpec(sim, 0);
  if (!spec) return e;
  const c: ContractState = { spec, status: 'aceptado', tAccept: 0, met: {}, aboard: {}, delivered: {}, insured: false, lateCharged: 0 };
  e.contracts.push(c);
  credit(e.ledger, t, spec.advance, 'anticipo', `Anticipo: «${spec.title}» (${spec.client})${note}`, spec.id);
  const m = sim.mission, F = sim.flags;
  const doneAt: Record<string, number | undefined> = spec.script === 'albatros'
    ? { neptuno: F['alb:neptuno'] as number | undefined, vuelta: F['alb:vuelta'] as number | undefined }
    : { transito: m.done.transit, masa: m.done.model, cierzo: m.done.model, ambar: m.done.investigate, regreso: m.done.return, petrel: m.optional.petrel };
  for (const ms of spec.milestones) {
    const at = doneAt[ms.id];
    if (at === undefined) continue;
    c.met[ms.id] = at;
    if (ms.id === 'petrel' && m.done.return === undefined) { c.aboard[ms.id] = { t: at, q: 0 }; continue; }
    credit(e.ledger, t, ms.pay, ms.kind ?? 'hito', `${spec.title}: ${ms.text}${note}`, spec.id);
    c.delivered[ms.id] = { t: at, how: 'puerto', amount: ms.pay };
    if (ms.id === 'petrel') sim.ship.cargo = Math.max(0, sim.ship.cargo - 1150);
  }
  checkComplete(sim, c);
  e.lastEval = t;
  return e;
}

export { totalPay };

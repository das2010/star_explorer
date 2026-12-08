// Costos de operación: se cobra sólo cuando hay una transacción real, con lo que la estación efectivamente entrega o
// hace. La cuenta de puerto se abre al acoplar y junta lo transferido por las líneas (LH₂, hidracina, tanques del
// brazo robótico); cada línea se factura al detenerse su trasvase, y al desacoplar se liquidan los suministros repuestos
// y la tasa de puerto por los días acoplada. Reparaciones, refrigerante, sondas y dron se pagan al pedirlos. El remolque
// se factura al llegar al puerto. La ebullición y el propulsante gastado de más no se cobran aparte: se pagan al
// reponerlos (y la liquidación del contrato los muestra).
import type { Simulation } from '../sim/simulation.ts';
import type { Economy, PortTab } from './economy.ts';
import { credit, debit } from './ledger.ts';
import { ECON, pricesAt, repairPrice, fmtCr, fmtUnit } from './prices.ts';
import { SHIP } from '../ship/config.ts';
import { STATIONS } from '../universe/stations.ts';
import { DAY, fmt, fmtMass, fmtDuration } from '../core/units.ts';

const E = (sim: Simulation): Economy => sim.economy;
/** Contrato al que se imputan los costos: el primero aceptado que sigue en curso; si no hay, el que se cerró en esta
 *  escala (lo que se repone al volver es costo del trabajo que terminó en este puerto). */
export function primaryRef(sim: Simulation): string | undefined {
  const e = E(sim), a = e.contracts.find(c => c.status === 'aceptado');
  if (a) return a.spec.id;
  const p = e.port;
  return p ? e.contracts.find(c => c.status === 'cumplido' && c.tClose !== undefined && c.tClose >= p.t0 && c.spec.station === p.station)?.spec.id : undefined;
}
/** Contrato asegurado en curso (su póliza cubre reparaciones y remolque). */
const insurer = (sim: Simulation) => E(sim).contracts.find(c => c.status === 'aceptado' && c.insured) ?? null;

/** La póliza devuelve el siniestro menos la franquicia. */
function reimburse(sim: Simulation, cost: number, what: string) {
  const c = insurer(sim);
  if (!c) return 0;
  const back = Math.max(0, Math.round(cost) - c.spec.deductible);
  if (back > 0) {
    credit(E(sim).ledger, sim.t, back, 'seguro', `Seguro del contrato «${c.spec.title}»: ${what} (franquicia ${fmtCr(c.spec.deductible)})`, c.spec.id);
    sim.say('info', `El seguro cubre ${fmtCr(back)} de ${what} (franquicia ${fmtCr(c.spec.deductible)}).`);
  }
  return back;
}

// ── Cuenta de puerto ──────────────────────────────────────────────────────────────────────────────────────────────
export function portOpen(sim: Simulation, sid: string) {
  const e = E(sim);
  e.port = { station: sid, t0: sim.t, sup0: sim.ship.supplies, lh2: 0, n2h4: 0, tankLh2: 0, tanks: 0, quoted: {} };
  // los repuestos que el dron gastó en vuelo se reponen en el primer puerto
  if (e.spares > 0) {
    const amt = Math.round(e.spares * pricesAt(sid).repairMul);
    debit(e.ledger, sim.t, amt, 'reparación', `Reposición en ${STATIONS[sid].short} de repuestos usados por el dron en vuelo (${e.sparesNote.join(', ')})`, primaryRef(sim));
    sim.say('info', `${STATIONS[sid].short}: repuestos del dron repuestos, ${fmtCr(amt)}.`);
    e.spares = 0; e.sparesNote = [];
  }
  medicalCheck(sim);
}

/** Lo que entregan las líneas del puerto en cada paso (stationOps.stationService). */
export function portFeed(sim: Simulation, what: 'lh2' | 'n2h4' | 'tankLh2' | 'tanks', amount: number) {
  const tab = E(sim)?.port;
  if (tab && amount > 0) tab[what] += amount;
}

const lineLH2 = (sim: Simulation, tab: PortTab, kg: number, label: string) => {
  const p = pricesAt(tab.station).lh2;
  debit(E(sim).ledger, sim.t, kg * p, 'compra', `${label}: ${fmtMass(kg)} × ${fmtUnit(p, 'kg')} en ${STATIONS[tab.station].short}`, primaryRef(sim));
  return Math.round(kg * p);
};

/** Factura las líneas que ya terminaron (trasvase detenido o completo) y avisa el costo de las que empiezan. */
export function portAfterService(sim: Simulation, sid: string, feedLH2: boolean, feedN2H4: boolean, swap: boolean) {
  const tab = E(sim)?.port;
  if (!tab || tab.station !== sid) return;
  const P = pricesAt(sid), name = STATIONS[sid].short, s = sim.ship;
  if (feedLH2 && !tab.quoted.lh2) {
    tab.quoted.lh2 = true;
    const need = Math.max(0, SHIP.lh2Max - s.lh2);
    sim.say('info', `${name}: LH₂ a ${fmtUnit(P.lh2, 'kg')}. Llenar los ${fmtMass(need)} que faltan costaría ${fmtCr(need * P.lh2)}; se cobra lo transferido al detener o completar el trasvase.`);
  }
  if (feedN2H4 && !tab.quoted.n2h4) {
    tab.quoted.n2h4 = true;
    const need = Math.max(0, SHIP.hydrazineMax - s.n2h4);
    sim.say('info', `${name}: hidracina a ${fmtUnit(P.n2h4, 'kg')}. Llenar los ${fmtMass(need)} que faltan costaría ${fmtCr(need * P.n2h4)}.`);
  }
  if (!feedLH2) {
    tab.quoted.lh2 = false;
    if (tab.lh2 >= 0.5) { const a = lineLH2(sim, tab, tab.lh2, 'LH₂ al tanque central'); sim.say('info', `Factura de ${name}: ${fmtMass(tab.lh2)} de LH₂, ${fmtCr(a)}.`); tab.lh2 = 0; }
  }
  if (!feedN2H4) {
    tab.quoted.n2h4 = false;
    if (tab.n2h4 >= 0.05) {
      const amt = Math.round(tab.n2h4 * P.n2h4);
      debit(E(sim).ledger, sim.t, amt, 'compra', `Hidracina: ${fmt(tab.n2h4, 1)} kg × ${fmtUnit(P.n2h4, 'kg')} en ${name}`, primaryRef(sim));
      sim.say('info', `Factura de ${name}: ${fmt(tab.n2h4, 1)} kg de hidracina, ${fmtCr(amt)}.`);
      tab.n2h4 = 0;
    }
  }
  if (!swap && (tab.tankLh2 >= 0.5 || tab.tanks > 0)) {
    let amt = 0;
    if (tab.tankLh2 >= 0.5) amt += lineLH2(sim, tab, tab.tankLh2, 'LH₂ en tanques desmontables');
    if (tab.tanks > 0) {
      amt += Math.round(tab.tanks * P.dropTank);
      debit(E(sim).ledger, sim.t, tab.tanks * P.dropTank, 'compra', `${tab.tanks} ${tab.tanks === 1 ? 'tanque desmontable nuevo' : 'tanques desmontables nuevos'} (estructura) × ${fmtCr(P.dropTank)} en ${name}`, primaryRef(sim));
    }
    sim.say('info', `Factura de ${name}: cambio de tanques, ${fmtCr(amt)}.`);
    tab.tankLh2 = 0; tab.tanks = 0;
  }
}

/** Al desacoplar: las líneas pendientes, los suministros repuestos y la tasa de puerto. */
export function portClose(sim: Simulation) {
  const e = E(sim), tab = e.port;
  if (!tab) return;
  portAfterService(sim, tab.station, false, false, false);
  const P = pricesAt(tab.station), name = STATIONS[tab.station]?.short ?? tab.station;
  const parts: string[] = [];
  // suministros: lo que subió la reserva de a bordo (lo que la tripulación consume acoplada lo cubre la tasa de puerto)
  const days = Math.max(0, sim.ship.supplies - tab.sup0);
  if (days >= 0.5) {
    const amt = Math.round(days * SHIP.crew * P.supplyDay);
    debit(e.ledger, sim.t, amt, 'compra', `Soporte vital: ${fmt(days, 0)} días × ${SHIP.crew} tripulantes × ${fmtCr(P.supplyDay)} en ${name}`, primaryRef(sim));
    parts.push(`suministros ${fmtCr(amt)}`);
  }
  const dd = Math.max(0, (sim.t - tab.t0) / DAY);
  const fee = Math.round(dd * P.portDay);
  if (fee > 0) {
    debit(e.ledger, sim.t, fee, 'tasa', `Tasa de puerto de ${name}: ${fmt(dd, 2)} días × ${fmtCr(P.portDay)}/día`, primaryRef(sim));
    parts.push(`tasa de puerto ${fmtCr(fee)} (${fmtDuration(sim.t - tab.t0)} acoplada)`);
  }
  if (parts.length) sim.say('info', `Factura del puerto de ${name}: ${parts.join(', ')}.`);
  e.port = null;
}

// ── Servicios pedidos en el puerto ────────────────────────────────────────────────────────────────────────────────
const dockedAt = (sim: Simulation) => { const id = sim.ship.docked; return id && STATIONS[id] ? id : null; };

export function repairQuote(sim: Simulation, compId: string): number {
  const sid = dockedAt(sim), c = sim.ship.components[compId];
  return sid && c && c.status !== 'ok' ? repairPrice(sid, compId, c.status) : 0;
}

/** Reparación de un componente en el puerto: queda como nuevo. */
export function repairComponent(sim: Simulation, compId: string): boolean {
  const sid = dockedAt(sim), c = sim.ship.components[compId];
  if (!sid || !c || c.status === 'ok') return false;
  const amt = repairQuote(sim, compId);
  debit(E(sim).ledger, sim.t, amt, 'reparación', `Reparación en ${STATIONS[sid].short}: ${c.name} (${c.status})`, primaryRef(sim));
  c.health = 1; c.status = 'ok'; c.leak = 0; c.note = `Reparado en ${STATIONS[sid].short}.`;
  sim.say('info', `${STATIONS[sid].short}: ${c.name} reparado, ${fmtCr(amt)}.`);
  reimburse(sim, amt, `la reparación de ${c.name}`);
  return true;
}

/** Refrigerante que falta: la reserva (0,8 de un ala) y los dos lazos. */
export const coolantNeed = (sim: Simulation) => { const s = sim.ship; return Math.max(0, 0.8 - s.coolantReserve) + Math.max(0, 1 - s.coolant.port) + Math.max(0, 1 - s.coolant.stbd); };

export function buyCoolant(sim: Simulation): boolean {
  const sid = dockedAt(sim), need = coolantNeed(sim);
  if (!sid || need < 0.01) return false;
  const amt = Math.round(need * pricesAt(sid).coolant), s = sim.ship;
  debit(E(sim).ledger, sim.t, amt, 'compra', `Refrigerante: ${fmt(need * 100, 0)} % de un lazo × ${fmtCr(pricesAt(sid).coolant)} en ${STATIONS[sid].short}`, primaryRef(sim));
  s.coolantReserve = Math.max(s.coolantReserve, 0.8); s.coolant.port = 1; s.coolant.stbd = 1;
  sim.say('info', `${STATIONS[sid].short}: lazos y reserva de refrigerante recargados, ${fmtCr(amt)}.`);
  return true;
}

export const probesNeed = (sim: Simulation) => Math.max(0, SHIP.probesMax - sim.ship.probes);
export function buyProbes(sim: Simulation): boolean {
  const sid = dockedAt(sim), n = probesNeed(sim);
  if (!sid || !n) return false;
  const amt = n * pricesAt(sid).probe;
  debit(E(sim).ledger, sim.t, amt, 'compra', `${n} ${n === 1 ? 'sonda' : 'sondas'} de muestreo × ${fmtCr(pricesAt(sid).probe)} en ${STATIONS[sid].short}`, primaryRef(sim));
  sim.ship.probes += n;
  sim.say('info', `${STATIONS[sid].short}: ${n} ${n === 1 ? 'sonda cargada' : 'sondas cargadas'} en la bahía, ${fmtCr(amt)}.`);
  return true;
}

/** Drones que faltan: el de servicio perdido y, con la mejora, el de repuesto ya usado. */
export const dronesNeed = (sim: Simulation) => (sim.ship.drone === 'lost' ? 1 : 0) + (E(sim).upgrades.includes('dron') && !(sim.ship.spareDrone ?? 0) ? 1 : 0);
export function buyDrone(sim: Simulation): boolean {
  const sid = dockedAt(sim), n = dronesNeed(sim);
  if (!sid || !n) return false;
  const amt = n * pricesAt(sid).drone;
  debit(E(sim).ledger, sim.t, amt, 'compra', `${n === 1 ? 'Dron de servicio' : 'Dos drones de servicio'} × ${fmtCr(pricesAt(sid).drone)} en ${STATIONS[sid].short}`, primaryRef(sim));
  if (sim.ship.drone === 'lost') sim.ship.drone = 'bay';
  if (E(sim).upgrades.includes('dron')) sim.ship.spareDrone = 1;
  sim.say('info', `${STATIONS[sid].short}: dron de servicio repuesto, ${fmtCr(amt)}.`);
  return true;
}

// ── Dron, remolque y dosis ───────────────────────────────────────────────────────────────────────────────────────
/** El parche del dron en vuelo gasta repuestos de a bordo: se reponen (y se pagan) en el próximo puerto. */
export function droneParts(sim: Simulation, compId: string) {
  const e = E(sim);
  if (!e) return;
  const c = sim.ship.components[compId];
  e.spares += Math.round((ECON.repair[compId] ?? ECON.repairDefault) * ECON.droneRepairFrac);
  e.sparesNote.push(c?.name ?? compId);
}

export function tugRequested(sim: Simulation, distM: number, from: string) {
  const e = E(sim);
  if (e) e.tug = { t: sim.t, km: distM / 1e3, from };
}

/** Factura del remolque al acoplar: fijo + horas de servicio (del pedido a la llegada) + distancia hasta la nave. */
export function tugArrived(sim: Simulation): number {
  const e = E(sim);
  if (!e?.tug) return 0;
  const T = pricesAt(e.tug.from).tow, h = Math.max(0, (sim.t - e.tug.t) / 3600);
  const amt = Math.round(T.fixed + T.perHour * h + T.perKm * e.tug.km);
  const name = STATIONS[e.tug.from]?.short ?? e.tug.from;
  debit(e.ledger, sim.t, amt, 'remolque', `Remolque de ${name}: ${fmtCr(T.fixed)} + ${fmt(h, 1)} h × ${fmtCr(T.perHour)} + ${fmt(e.tug.km, 0)} km × ${fmtUnit(T.perKm, 'km')}`, primaryRef(sim));
  sim.say('mision', `Factura del remolque de ${name}: ${fmtCr(amt)} (${fmt(e.tug.km, 0)} km, ${fmt(h, 1)} h de servicio).`);
  e.record.push({ t: sim.t, contractId: primaryRef(sim) ?? '', title: `Remolque de ${name}`, type: 'asistencia', outcome: 'remolque', onTime: true, note: `${fmt(e.tug.km, 0)} km` });
  reimburse(sim, amt, 'el remolque');
  e.tug = null;
  return amt;
}

/** Por encima del límite de dosis de misión, la tripulación queda en licencia médica: días sin aceptar contratos. */
export function medicalCheck(sim: Simulation) {
  const e = E(sim), M = ECON.medical, d = sim.ship.dose;
  if (d <= M.limitSv || (e.medical && d - e.medical.dose < M.repeatSv)) return;
  const days = Math.round(M.baseDays + M.daysPerMSv * (d - M.limitSv) * 1e3);
  e.medical = { until: sim.t + days * DAY, dose: d };
  sim.say('aviso', `Licencia médica: la dosis acumulada (${fmt(d * 1e3, 0)} mSv) supera el límite de misión de ${fmt(M.limitSv * 1e3, 0)} mSv. La tripulación no puede aceptar contratos nuevos durante ${days} días.`);
}

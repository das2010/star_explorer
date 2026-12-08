// Libro contable de la nave: todo crédito que entra o sale es un asiento con su concepto, su fecha de misión (MT) y su
// número de comprobante. Funciones puras sobre el libro: el saldo es siempre la suma de los asientos (se verifica en
// las pruebas), y un cobro que viaja con la luz queda pendiente hasta que llega (MT ≥ tArrive), una sola vez.

export type EntryKind =
  | 'apertura' | 'anticipo' | 'hito' | 'prima' | 'regalía' | 'salvamento'
  | 'compra' | 'tasa' | 'reparación' | 'remolque' | 'seguro' | 'multa' | 'mejora';

export interface LedgerEntry {
  /** Número de comprobante (correlativo del libro). */
  n: number;
  /** Fecha de misión del movimiento (s MT). Un cobro pendiente se asienta a la hora en que llegó la señal. */
  t: number;
  /** Créditos enteros: positivo entra, negativo sale. */
  amount: number;
  kind: EntryKind;
  concept: string;
  /** Contrato al que se imputa. */
  ref?: string;
}

/** Cobro que viaja con la luz (datos transmitidos, regalías): se acredita cuando MT alcanza tArrive. */
export interface PendingPayment {
  tArrive: number;
  amount: number;
  concept: string;
  contractId: string;
  kind: EntryKind;
  /** Hito transmitido (para aplicar la multa por demora si llega después del plazo). */
  milestone?: string;
  /** Cuándo se envió (MT). */
  tSent: number;
}

export interface Ledger { balance: number; entries: LedgerEntry[]; pending: PendingPayment[]; seq: number }

export const newLedger = (): Ledger => ({ balance: 0, entries: [], pending: [], seq: 0 });

/** Asienta un movimiento (redondeado a créditos enteros). Un movimiento nulo no se asienta. */
export function post(l: Ledger, t: number, amount: number, kind: EntryKind, concept: string, ref?: string): LedgerEntry | null {
  const a = Math.round(amount);
  if (!a) return null;
  const e: LedgerEntry = { n: ++l.seq, t, amount: a, kind, concept, ...(ref ? { ref } : {}) };
  l.entries.push(e);
  l.balance += a;
  return e;
}

export const credit = (l: Ledger, t: number, amount: number, kind: EntryKind, concept: string, ref?: string) => post(l, t, Math.abs(amount), kind, concept, ref);
export const debit = (l: Ledger, t: number, amount: number, kind: EntryKind, concept: string, ref?: string) => post(l, t, -Math.abs(amount), kind, concept, ref);

/** Programa un cobro que llega con la luz. */
export function schedule(l: Ledger, p: PendingPayment) {
  if (Math.round(p.amount) > 0) l.pending.push({ ...p, amount: Math.round(p.amount) });
}

/**
 * Liquida los cobros cuya señal ya llegó (tArrive ≤ t), en orden de llegada, asentados a la hora de llegada. Salen de
 * la lista al asentarse: un salto de tiempo de años los acredita todos, cada uno una vez.
 */
export function settleDue(l: Ledger, t: number): { p: PendingPayment; e: LedgerEntry | null }[] {
  const due = l.pending.filter(p => p.tArrive <= t).sort((a, b) => a.tArrive - b.tArrive);
  if (!due.length) return [];
  l.pending = l.pending.filter(p => p.tArrive > t);
  return due.map(p => ({ p, e: credit(l, p.tArrive, p.amount, p.kind, p.concept, p.contractId) }));
}

export const sumEntries = (l: Ledger) => l.entries.reduce((a, e) => a + e.amount, 0);
export const pendingTotal = (l: Ledger) => l.pending.reduce((a, p) => a + p.amount, 0);

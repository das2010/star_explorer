// Unidades internas: SI (m, s, kg, J, W, K). Constantes físicas y de conversión.
export const G = 6.674_30e-11;
export const C = 299_792_458;
export const SIGMA_SB = 5.670_374e-8;
export const G0 = 9.806_65;
export const AU = 1.495_978_707e11;
export const LY = 9.460_730_472_580_8e15;
export const PC = 3.085_677_581e16;
export const YEAR = 3.155_76e7; // año juliano
export const DAY = 86_400;
export const HOUR = 3_600;
export const M_SUN = 1.988_47e30;
export const R_SUN = 6.957e8;
export const L_SUN = 3.828e26;
export const T_SUN = 5_772;
export const M_EARTH = 5.972_2e24;
export const R_EARTH = 6.371e6;
export const M_JUP = 1.898_2e27;
export const R_JUP = 6.991_1e7;
/** Aceleración galáctica local aproximada hacia el centro (m/s²). Aproximación declarada. */
export const G_GALACTIC = 2.0e-10;

export const DEG = Math.PI / 180;
export const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
export const lerpN = (a: number, b: number, t: number) => a + (b - a) * t;

// ── Formateo para la interfaz (español, notación con coma decimal) ──────────────
const nf = (d: number) => new Intl.NumberFormat('es-AR', { maximumFractionDigits: d, minimumFractionDigits: d });
const NF = [0, 1, 2, 3, 4].map(nf);
export const fmt = (x: number, d = 1): string => (Number.isFinite(x) ? NF[Math.max(0, Math.min(4, d))].format(x) : '—');

export function fmtDist(m: number): string {
  const a = Math.abs(m);
  if (!Number.isFinite(a)) return '—';
  if (a < 1_000) return `${fmt(m, a < 10 ? 2 : 1)} m`;
  if (a < 1e6) return `${fmt(m / 1e3, a < 1e4 ? 2 : 1)} km`;
  if (a < 0.01 * AU) return `${fmt(m / 1e3, 0)} km`;
  if (a < 0.05 * LY) return `${fmt(m / AU, a < 10 * AU ? 3 : 1)} UA`;
  return `${fmt(m / LY, 2)} ly`;
}

export function fmtSpeed(ms: number): string {
  const a = Math.abs(ms);
  if (a < 100) return `${fmt(ms, 2)} m/s`;
  return `${fmt(ms / 1e3, a < 1e4 ? 3 : 2)} km/s`;
}

export function fmtDuration(s: number): string {
  if (!Number.isFinite(s)) return '—';
  const neg = s < 0; s = Math.abs(s);
  let out: string;
  if (s < 60) out = `${fmt(s, s < 10 ? 1 : 0)} s`;
  else if (s < HOUR) out = `${Math.floor(s / 60)} min ${Math.floor(s % 60)} s`;
  else if (s < DAY) out = `${Math.floor(s / HOUR)} h ${Math.floor((s % HOUR) / 60)} min`;
  else if (s < YEAR) out = `${Math.floor(s / DAY)} d ${Math.floor((s % DAY) / HOUR)} h`;
  else out = `${fmt(s / YEAR, 2)} años`;
  return neg ? `−${out}` : out;
}

export function fmtEnergy(j: number): string {
  const a = Math.abs(j);
  if (a >= 1e9) return `${fmt(j / 1e9, 2)} GJ`;
  if (a >= 1e6) return `${fmt(j / 1e6, 1)} MJ`;
  if (a >= 1e3) return `${fmt(j / 1e3, 1)} kJ`;
  return `${fmt(j, 0)} J`;
}

export function fmtPower(w: number): string {
  const a = Math.abs(w);
  if (a >= 1e6) return `${fmt(w / 1e6, 2)} MW`;
  if (a >= 1e3) return `${fmt(w / 1e3, 1)} kW`;
  return `${fmt(w, 0)} W`;
}

export function fmtMass(kg: number): string {
  const a = Math.abs(kg);
  if (a >= 1e4) return `${fmt(kg / 1e3, 1)} t`;
  return `${fmt(kg, 0)} kg`;
}

/** Fecha de campaña: año 0 de la expedición = 2384.0 (ficticio). */
export const EPOCH_YEAR = 2384;
export function fmtDate(t: number): string {
  const y = EPOCH_YEAR + t / YEAR;
  const yi = Math.floor(y);
  const doy = (y - yi) * 365.25;
  const d = Math.floor(doy) + 1;
  const hh = Math.floor((doy % 1) * 24);
  const mm = Math.floor((((doy % 1) * 24) % 1) * 60);
  return `${yi}.${String(d).padStart(3, '0')} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

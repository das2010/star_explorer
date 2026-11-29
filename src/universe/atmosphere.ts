// VERDAD: alta atmósfera de los cuerpos, exponencial por encima de una altitud de referencia. Es la capa donde se
// aerofrena (Magellan en Venus a ≈ 135 km, Mars Global Surveyor y MRO en Marte a ≈ 100–110 km): la densidad a la altitud de
// referencia y la altura de escala son las de esa franja (modelos VIRA, MSIS y Mars-GRAM, valores medios), no las del suelo.
// Los gigantes, desde el nivel de 1 bar (su radio).
import type { BodyDef } from './system.ts';
import { G } from '../core/units.ts';

export interface Atmosphere {
  /** Densidad (kg/m³) a la altitud de referencia h0 (m) y altura de escala H (m) de la franja de aerofrenado. */
  rho0: number; h0: number; H: number;
}

/** Sistema Solar: Venus, Tierra, Marte, los cuatro gigantes y Titán. */
const SOL: Record<string, Atmosphere> = {
  'sol-c': { rho0: 1.0e-4, h0: 100e3, H: 4.5e3 },     // Venus (CO₂ frío por encima de las nubes)
  'sol-d': { rho0: 5.6e-7, h0: 100e3, H: 7.0e3 },     // Tierra
  'sol-e': { rho0: 6.0e-8, h0: 100e3, H: 7.5e3 },     // Marte
  'sol-f': { rho0: 0.16, h0: 0, H: 27e3 },            // Júpiter (1 bar)
  'sol-g': { rho0: 0.19, h0: 0, H: 59.5e3 },          // Saturno
  'sol-h': { rho0: 0.42, h0: 0, H: 27.7e3 },          // Urano
  'sol-i': { rho0: 0.45, h0: 0, H: 19.7e3 },          // Neptuno
  titan: { rho0: 1.4e-10, h0: 1000e3, H: 70e3 },      // Titán (Cassini, INMS: N₂ a 1000 km)
};

/** Atmósfera de un cuerpo, o null si no tiene (o es tan tenue que no frena). */
export function atmosphereOf(b: BodyDef | undefined): Atmosphere | null {
  if (!b || b.kind === 'star' || b.kind === 'station' || b.kind === 'probe') return null;
  const sol = SOL[b.id];
  if (sol) return sol;
  // del escenario: presión en el suelo y altura de escala (equilibrio hidrostático: ρ = p / (g·H))
  const a = b.surface.atmosphere;
  if (a && a.pressure > 1) return { rho0: a.pressure / ((G * b.mass / (b.radius * b.radius)) * a.scaleHeight), h0: 0, H: a.scaleHeight };
  // gigantes generados (hidrógeno y helio): una genérica desde 1 bar
  if (b.kind === 'planet' && b.mass > 5e25 && b.surface.composition.includes('H₂')) return { rho0: 0.2, h0: 0, H: 30e3 };
  return null;
}

/** Densidad (kg/m³) a la altitud h (m). */
export const density = (a: Atmosphere, h: number) => a.rho0 * Math.exp(-(h - a.h0) / a.H);

/** Altitud por encima de la cual el arrastre no cuenta (ρ < 10⁻¹¹ kg/m³: menos de 1 m/s en meses). */
export const atmoTop = (a: Atmosphere) => a.h0 + a.H * Math.log(a.rho0 / 1e-11);

/** Altitud con la densidad ρ. */
export const altitudeFor = (a: Atmosphere, rho: number) => a.h0 + a.H * Math.log(a.rho0 / rho);

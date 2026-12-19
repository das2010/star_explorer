// Worker del campo de estrellas: calcula starFieldData fuera del hilo principal y devuelve los arreglos transferidos.
import { starFieldData } from './starField.ts';
import type { DensityMap } from './starField.ts';
import type { CatalogStar } from '../universe/universe.ts';

interface Job { id: number; stars: CatalogStar[]; here: { x: number; y: number; z: number }; dens: DensityMap | null; rich: boolean }
const ctx = self as unknown as { onmessage: ((e: MessageEvent<Job>) => void) | null; postMessage(m: unknown, transfer: Transferable[]): void };

ctx.onmessage = (e) => {
  const { id, stars, here, dens, rich } = e.data;
  try {
    const d = starFieldData(stars, here, dens, rich);
    ctx.postMessage({ id, data: d }, [d.pos.buffer, d.col.buffer, d.mag.buffer]);
  } catch (err) {
    ctx.postMessage({ id, error: String(err) }, []);
  }
};

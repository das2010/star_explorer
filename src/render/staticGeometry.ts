import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { staticGeometry } from './staticAssets.ts';

export function roundedBoxGeometry(...args: ConstructorParameters<typeof RoundedBoxGeometry>) {
  return staticGeometry(`rounded-box:${JSON.stringify(args)}`, () => new RoundedBoxGeometry(...args));
}

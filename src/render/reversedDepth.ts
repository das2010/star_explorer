import * as THREE from 'three';

/**
 * Arreglo de three.js r184 para la profundidad invertida: el filtro de sombras que usa el juego (PCF, la variante con
 * comparación por hardware) suma el sesgo de la sombra con el signo de la profundidad normal. Las otras dos variantes
 * (básica y VSM) ya lo restan cuando la profundidad está invertida; ésta no. Con el sesgo al revés, en lugar de separar
 * la superficie de su propia sombra la hunde en ella: las caras rasantes al sol (la campana de la tobera, los rebordes
 * de los ojos de buey, las costuras) salían más oscuras.
 *
 * Se corrige el trozo del sombreador una sola vez, antes de compilar nada. Si una versión futura ya lo trae bien (el
 * texto no coincide), no se toca.
 */
let done = false;
export function patchReversedShadowBias() {
  if (done) return;
  done = true;
  const chunks = THREE.ShaderChunk as Record<string, string>, src = chunks.shadowmap_pars_fragment;
  const head = 'float getShadow( sampler2DShadow shadowMap,', bias = 'shadowCoord.z += shadowBias;';
  const at = typeof src === 'string' ? src.indexOf(head) : -1, b = at >= 0 ? src.indexOf(bias, at) : -1;
  // (sólo si el sesgo sin condición está dentro de esa función: unas pocas líneas después del encabezado)
  if (at < 0 || b < 0 || b - at > 400) return;
  chunks.shadowmap_pars_fragment = src.slice(0, b)
    + '#ifdef USE_REVERSED_DEPTH_BUFFER\n\t\t\t\tshadowCoord.z -= shadowBias;\n\t\t\t#else\n\t\t\t\tshadowCoord.z += shadowBias;\n\t\t\t#endif'
    + src.slice(b + bias.length);
}

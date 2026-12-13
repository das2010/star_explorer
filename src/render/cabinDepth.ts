import * as THREE from 'three';

/**
 * Profundidad de la pasada de cabina.
 *
 * El renderizador usa profundidad logarítmica (una nave a centímetros y un planeta a millones de km en la misma
 * imagen), y three.js la escribe en el fragmento (gl_FragDepth). Un sombreador que escribe la profundidad impide que la
 * GPU descarte antes de sombrear lo que queda tapado: cada fragmento del asiento detrás de la consola, de la pared
 * detrás del tablero, pagaba sus luces, sus sombras y su reflejo para después perder la prueba de profundidad.
 *
 * La cabina y las salas no la necesitan: se dibujan sobre un búfer de profundidad recién limpiado y todo lo suyo está
 * entre 2 cm y unos metros (con 24 bits y el plano cercano a 2 cm, la profundidad normal resuelve ≈ 0,05 mm a 4 m).
 * Con la definición CABIN_DEPTH el material no escribe gl_FragDepth y la GPU vuelve a descartar antes de sombrear.
 * Medido con el temporizador de la placa (Iris Xe, calidad Alta, 1600 × 900; dev/shots/medir-gpu-prof.js): la pasada
 * interior baja de 35 a 26 ms por cuadro en la cabina acoplada en Umbral, de 56–70 a 40–42 en la sala de mando y de
 * 35–50 a 25–31 en la cabina sobre la Tierra.
 *
 * De paso, lo que en la cabina y las salas nunca usó la profundidad logarítmica (el vidrio de las pantallas de la sala,
 * un sombreador propio sin los trozos de three.js) deja de perder siempre la prueba de profundidad: su reflejo ahora
 * se ve. Y polygonOffset, que con gl_FragDepth no hacía nada, vuelve a separar las calcomanías de su soporte.
 *
 * (Con la profundidad de coma flotante invertida, PERF.floatDepth, nada escribe gl_FragDepth y esto no se usa: queda
 * para cuando esa profundidad no está disponible y el renderizador vuelve a la logarítmica.)
 *
 * La excepción es la cámara externa de cerca: ahí el interior se dibuja a través de los vidrios CONTRA la profundidad
 * del exterior (el casco lo tapa), que es logarítmica; las dos convenciones no se pueden comparar, así que en esa vista
 * los materiales vuelven a la logarítmica. Cambiar de vista cambia la definición y el programa: los de la cabina y
 * las salas los compila la preparación de cada vista; la variante del interior visto de afuera se compila de fondo al
 * entrar a la vista externa (scene.ts, warmEventLights), para no alargar la carga (≈ 20 s más si se hacía ahí).
 */
const DEFINE = 'CABIN_DEPTH';
const CHUNK_IF = '#if defined( USE_LOGARITHMIC_DEPTH_BUFFER )';

let patched: boolean | null = null;
/** El trozo de three.js que escribe la profundidad logarítmica, con el interruptor por material. Una sola vez. */
function patchChunk(): boolean {
  if (patched !== null) return patched;
  const chunks = THREE.ShaderChunk as Record<string, string>, src = chunks.logdepthbuf_fragment;
  patched = typeof src === 'string' && src.includes(CHUNK_IF);
  if (patched) chunks.logdepthbuf_fragment = src.replace(CHUNK_IF, `${CHUNK_IF} && ! defined( ${DEFINE} )`);
  // otra versión de three.js cambió el trozo: se sigue con la profundidad logarítmica de siempre (correcto, más lento)
  else console.warn('cabinDepth: logdepthbuf_fragment no tiene la forma esperada; la cabina queda con profundidad logarítmica');
  return patched;
}

export class CabinDepth {
  /** Modo aplicado: true = profundidad normal en los materiales de la capa. */
  private std = false;
  private warned = new WeakSet<THREE.Material>();
  private readonly layer: number;
  constructor(layer: number) { this.layer = layer; patchChunk(); }

  /**
   * Deja los materiales de la capa en el modo pedido. Al cambiar de modo (o con full) recorre toda la escena, también
   * lo oculto (la cabina está oculta en la vista externa hasta el momento de dibujarla); si no, en profundidad normal
   * repasa sólo lo visible, por lo que haya aparecido desde el cuadro anterior (marcas del HUD, una sala recién armada).
   */
  apply(scene: THREE.Object3D, std: boolean, full = false) {
    if (!patched) return;
    const all = full || std !== this.std;
    this.std = std;
    if (!all && !std) return;
    const visit = (o: THREE.Object3D) => {
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (!m || !o.layers.isEnabled(this.layer)) return;
      if (Array.isArray(m)) for (const x of m) this.set(x, std, o); else this.set(m, std, o);
    };
    if (all) scene.traverse(visit); else scene.traverseVisible(visit);
  }

  private set(m: THREE.Material, std: boolean, o: THREE.Object3D) {
    const d = (m.defines ??= {}) as Record<string, unknown>;
    if ((DEFINE in d) === std) return;
    if (std) {
      // un objeto que además se dibuja en la pasada exterior necesita la logarítmica: no se toca
      if (o.layers.isEnabled(0)) { if (import.meta.env?.DEV && !this.warned.has(m)) { this.warned.add(m); console.warn('cabinDepth: objeto en la capa de cabina y en la exterior', o.name || o.type); } return; }
      d[DEFINE] = '';
    } else delete d[DEFINE];
    m.needsUpdate = true;
  }
}

// Interruptores de las optimizaciones de render (todas encendidas). En desarrollo se exponen como window.__perf para
// medir cada una con dev/bench.js en la misma sesión (apagada / encendida), sin recargar.
export const PERF = {
  /** Estaciones: piezas finas (< 30 cm) sólo donde medirían ≥ 1,5 px. */
  fineLod: true,
  /** Alas solares de las estaciones: una malla instanciada por material en vez de una malla por ala. */
  wingInstancing: true,
  /** Planetas y lunas: esfera con la resolución que pide su tamaño en pantalla. */
  planetLod: true,
  /** Sombras y mapa de entorno: se recalculan cuando cambia lo que muestran, no a ritmo fijo. */
  lazyShadowEnv: true,
  /** Luna: relieve desde un mapa de normales precalculado (2 lecturas cúbicas en vez de 5). */
  moonNormalMap: true,
  /**
   * Resolución dinámica sin redimensionar el lienzo: se dibuja en un rectángulo reducido del búfer y se estira a toda la
   * pantalla con una copia. Redimensionar el lienzo reasigna el búfer del navegador (con MSAA y esténcil): 12–200 ms
   * de tirón en cada cambio de escala.
   */
  viewportScale: true,
  /**
   * Posproceso (effects.ts → PostFX): resplandor sobre la luz de escena estimada (inversa de la curva fílmica, con la
   * dispersión del objetivo sin umbral en la cola ancha, que conserva la energía), destello
   * del sol (y su velo cuando queda apenas fuera de cuadro), pie de la curva, gradación, viñeteo, tramado, FXAA sin MSAA
   * y enfoque adaptativo con resolución reducida.
   * Una copia del lienzo y unas pasadas a media resolución o menos; con la resolución dinámica también hace el estirado.
   */
  postFx: true,
  /**
   * Oclusión ambiental en pantalla (con el posproceso): una pasada de normales y profundidad de la nave, la estación
   * cercana o la cabina a media resolución, 8–16 muestras por píxel y un suavizado que respeta los bordes. La misma
   * máscara alimenta el fotómetro de la vista externa (exposición medida sobre el sujeto, lectura asíncrona).
   */
  ssao: true,
  /** Sombras de la estación cercana en la vista externa (Alta y Ultra): el encuadre de la sombra la abarca. */
  stationShadows: true,
  /**
   * Cabina y salas con profundidad normal en lugar de logarítmica (cabinDepth.ts): sus sombreadores dejan de escribir
   * gl_FragDepth y la GPU descarta lo tapado antes de sombrearlo. La pasada interior, entre 25 y 35 % menos de GPU
   * (Iris Xe: 35 → 26 ms en la cabina, 56–70 → 40–42 en la sala).
   */
  cabinStdDepth: true,
  /**
   * La escena se dibuja en un búfer propio de coma flotante (mainTarget.ts) en lugar del lienzo de 8 bits: el
   * posproceso recibe la imagen sin redondear (altas luces sin escalones, degradados oscuros enteros hasta el tramado).
   * El búfer propio cuesta lo mismo que el lienzo; el formato flotante, ≈ 7 % más de GPU (Iris Xe: 54,6 → 57,5–59,5 ms).
   * Se decide al arrancar (con él, el lienzo se pide sin MSAA: las muestras son las del búfer propio).
   */
  hdrTarget: true,
  /** Con hdrTarget: 16 bits en coma flotante desde la calidad Alta (false: siempre 8 bits, como el lienzo). */
  hdrFloat: true,
  /**
   * Profundidad de coma flotante invertida en lugar de la logarítmica (necesita hdrTarget y la extensión
   * EXT_clip_control; se decide al arrancar). Con la logarítmica cada sombreador escribía la profundidad y la GPU no
   * podía descartar lo tapado antes de sombrearlo; la invertida de 32 bits tiene la misma precisión de cerca y de lejos
   * (≈ 6 µm a 100 m, ≈ 6 cm a 1000 km) sin escribirla. Con ella la cabina no necesita su propio interruptor.
   * Medido (Iris Xe, calidad Alta, 1600 × 900, GPU del cuadro entero): cabina acoplada en Umbral 60–62 → 49–52 ms;
   * cámara externa en Umbral 25 → 21–22 ms; precarga con ≈ 30 programas menos. Sobre la Tierra, sin diferencia clara.
   */
  floatDepth: true,
  /** Con floatDepth: polygonOffset sin efecto, como con la profundidad logarítmica (ver scene.ts). Se decide al arrancar. */
  floatDepthNoOffset: true,
  /** Esténcil en el búfer propio (sólo para medir lo que cuesta: sin él el interior visto desde la cámara externa no se
   *  recorta a los vidrios). Con la profundidad flotante el búfer de profundidad pasa de 4 a 8 bytes por muestra; una
   *  primera medición sugiere unos 5 ms menos sin esténcil, sin confirmar (pendiente: pedirlo sólo en esa vista). */
  mainStencil: true,
};
// en desarrollo, cada interruptor se puede fijar desde la dirección (…/?hdrTarget=0&ssao=0) para medir desde el arranque
if (import.meta.env?.DEV && typeof location !== 'undefined') {
  for (const [k, v] of new URLSearchParams(location.search)) if (k in PERF) (PERF as Record<string, boolean>)[k] = v !== '0' && v !== 'false';
}

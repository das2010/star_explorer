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
   * Posproceso (effects.ts → PostFX): resplandor, destello del sol, gradación, viñeteo, tramado y FXAA sin MSAA. Una
   * copia del lienzo y unas pasadas a media resolución o menos; con la resolución dinámica también hace el estirado.
   */
  postFx: true,
};

/**
 * Reloj de la carga: los pasos de la precarga avanzan también con la pestaña en segundo plano.
 *
 * Con la pestaña oculta el navegador detiene requestAnimationFrame y lleva los setTimeout del hilo principal a uno por
 * segundo (y a uno por minuto tras cinco minutos). Los temporizadores de un Worker no tienen ese freno: las esperas de
 * la carga (cuadros para pintar el progreso, sondeo de la compilación paralela de sombreadores) usan ese reloj.
 */

let worker: Worker | null | undefined;
const pending = new Map<number, () => void>();
let seq = 0;

function timerWorker(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    const src = 'onmessage = e => setTimeout(() => postMessage(e.data[0]), e.data[1]);';
    const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
    worker = new Worker(url);
    URL.revokeObjectURL(url);
    worker.onmessage = (e: MessageEvent<number>) => { const done = pending.get(e.data); pending.delete(e.data); done?.(); };
    worker.onerror = () => {   // bloqueado (política de contenido) o caído: temporizadores comunes, sin perder las esperas en curso
      worker = null;
      for (const done of pending.values()) setTimeout(done, 0);
      pending.clear();
    };
  } catch { worker = null; }
  return worker;
}

export const pageHidden = (): boolean => typeof document !== 'undefined' && document.visibilityState === 'hidden';

/** Espera `ms` sin el freno de los temporizadores de una pestaña oculta. */
export function sleep(ms: number): Promise<void> {
  const w = typeof Worker !== 'undefined' ? timerWorker() : null;
  if (!w) return new Promise(res => setTimeout(res, ms));
  return new Promise(res => { const id = ++seq; pending.set(id, res); w.postMessage([id, ms]); });
}

/**
 * Con la página a la vista, `n` cuadros (el navegador pinta el progreso entre pasos). Oculta, 10 ms por cuadro: no hay
 * nada que pintar y los cuadros no llegan, pero los bucles que esperan algo (el horneado del cielo) no deben girar sin
 * pausa. Si requestAnimationFrame se demora (ventana tapada, navegador sin pintar), cada cuadro espera a lo sumo 100 ms.
 */
export function frames(n: number): Promise<void> {
  if (typeof requestAnimationFrame === 'undefined' || pageHidden()) return sleep(10 * n);
  return new Promise(res => {
    let done = false, i = 0;
    const finish = () => { if (!done) { done = true; res(); } };
    const f = () => { if (done) return; if (++i >= n) void sleep(0).then(finish); else requestAnimationFrame(f); };
    requestAnimationFrame(f);
    void sleep(100 * n).then(finish);
  });
}

/**
 * Marca la página como ocupada mientras dure `work`: Chrome evita congelar en segundo plano (ahorro de energía o de
 * memoria) las pestañas que tienen un Web Lock tomado. No impide que el navegador la descarte en un caso extremo.
 */
export function holdWhile<T>(work: Promise<T>): Promise<T> {
  try {
    const locks = (typeof navigator !== 'undefined' ? navigator.locks : undefined) as LockManager | undefined;
    void locks?.request('star-explorer-carga', () => work.then(() => undefined, () => undefined)).catch(() => undefined);
  } catch { /* sin Web Locks: la carga sigue igual */ }
  return work;
}

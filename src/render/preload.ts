import * as THREE from 'three';
import type { CockpitScene } from './scene.ts';
import { frames } from './loadClock.ts';
import type { StationRoom } from './stationRoom.ts';
import type { Simulation } from '../sim/simulation.ts';

/** Precarga de texturas y programas por vista, antes de permitir el primer cuadro de cada una.
 * Se conservan cuadros reales para preparar sombras, geometrías y posproceso. Los mapas máximos
 * de planetas siguen bajo demanda para no agotar la memoria de video. */
export interface PreloadStep { label: string; k: number }

// frames(): cede al navegador para pintar el progreso; el render 3D queda bajo control del precargador. Con la pestaña
// oculta no espera cuadros (que no llegan): la carga sigue en segundo plano (ver loadClock.ts).

/** Todas las texturas que usa la escena: propiedades de los materiales y uniformes de los sombreadores propios. */
function sceneTextures(root: THREE.Object3D): Set<THREE.Texture> {
  const out = new Set<THREE.Texture>();
  const add = (v: unknown) => {
    if (v instanceof THREE.Texture) { if (!(v as THREE.Texture & { isRenderTargetTexture?: boolean }).isRenderTargetTexture) out.add(v); }
    else if (Array.isArray(v)) for (const x of v) if (x instanceof THREE.Texture) add(x);
  };
  root.traverse(o => {
    const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    if (!m) return;
    for (const mat of Array.isArray(m) ? m : [m]) {
      for (const v of Object.values(mat)) add(v);
      const u = (mat as THREE.ShaderMaterial).uniforms;
      if (u) for (const k in u) add(u[k]?.value);
    }
  });
  return out;
}

/** Acceso a la parte privada de la escena que guarda las salas (sin tocar scene.ts); si cambió, se omite ese paso. */
interface RoomInternals { rooms?: Map<string, StationRoom>; buildRoom?: ((id: string) => StationRoom) | null; roomLoad?: Promise<void> }

export async function preloadGame(scene: CockpitScene, sim: () => Simulation, progress: (s: PreloadStep) => void): Promise<void> {
  const R = scene.renderer, S = scene as unknown as RoomInternals;
  const t0 = performance.now(), wasExt = scene.external, wasRoom = scene.stationView;
  const wasPreloading = scene.preloading;
  const wasCockpitStarted = scene.cockpit.started;
  let phase = '', phaseAt = t0;
  const recordPhase = () => {
    if (phase) performance.measure(`precarga: ${phase}`, { start: phaseAt, end: performance.now() });
  };
  const step = async (label: string, k: number) => {
    recordPhase(); phase = label; phaseAt = performance.now();
    progress({ label, k }); await frames(2);
  };
  const warmFrames = async (n: number) => {
    for (let i = 0; i < n; i++) { scene.preloadFrame(sim()); await frames(1); }
  };
  scene.preloading = true;
  try {
    // Preparar la cabina con alimentación: al encenderse aparece la luz del tablero y cambia el
    // programa de sus materiales. go() reinicia la secuencia visual al quitar la pantalla de carga.
    scene.cockpit.boot(performance.now() / 1000);
    await step('Armando el sistema y la nave', 0.05);
    scene.prepareFrame(sim());
    scene.preloadSky(sim());   // el horneado del cielo empieza a compilarse ya, en paralelo con las salas y las texturas

    await step('Construyendo las salas de mando', 0.15);
    const m = await import('./stationRoom.ts');
    if (S.rooms instanceof Map) {
      S.buildRoom ??= m.buildStationRoom;
      S.roomLoad ??= Promise.resolve();
      for (const id of Object.keys(m.ROOMS)) {
        if (S.rooms.has(id)) continue;
        const room = m.buildStationRoom(id);
        room.group.visible = false;
        S.rooms.set(id, room); scene.scene.add(room.group);
        await frames(1);
      }
    }

    await step('Cargando texturas', 0.3);
    const deadline = performance.now() + 20_000;
    let tex = sceneTextures(scene.scene);
    while (performance.now() < deadline && [...tex].some(t => t.version === 0 && !t.image)) {
      await frames(4); tex = sceneTextures(scene.scene);
    }
    let i = 0;
    for (const t of tex) {
      try { R.initTexture(t); } catch { /* imagen aún no disponible: se intentará al dibujar */ }
      if (++i % 6 === 0) { progress({ label: 'Subiendo texturas a la GPU', k: 0.3 + 0.3 * i / tex.size }); await frames(1); }
    }

    await step('Preparando el cielo', 0.6);
    while (!scene.preloadSky(sim())) await frames(1);

    await step('Preparando la vista exterior', 0.62);
    scene.stationView = null; scene.external = true;
    await scene.prepareView(sim());
    await warmFrames(3);

    const docked = sim().ship.docked;
    if (docked && S.rooms?.has(docked)) {
      await step('Preparando la sala de mando', 0.72);
      scene.external = false; scene.stationView = docked;
      await scene.prepareView(sim());
      await warmFrames(4);
    }

    await step('Preparando la cabina', 0.82);
    scene.external = false; scene.stationView = null;
    await scene.prepareView(sim());
    await step('Preparando efectos de vuelo', 0.9);
    await scene.prepareEffects();
    await warmFrames(2);
    for (const t of sceneTextures(scene.scene)) {
      try { R.initTexture(t); } catch { /* ídem: no bloquear el resto de la precarga */ }
    }
    await step('Listo', 1);
    scene.eventWarmOn = true;   // desde ahora, las luces de evento se compilan de fondo en cada vista (ver scene.ts)
  } finally {
    recordPhase();
    scene.external = wasExt; scene.stationView = wasRoom;
    scene.cockpit.started = wasCockpitStarted;
    scene.preloading = wasPreloading;
  }
  if (import.meta.env?.DEV) console.info(`precarga: ${Math.round(performance.now() - t0)} ms · ${(R.info.programs ?? []).length} programas · ${R.info.memory.textures} texturas`);
}

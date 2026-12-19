import * as THREE from 'three';
import type { CockpitScene } from './scene.ts';
import { frames } from './loadClock.ts';
import { programsReady } from './shaderWarmup.ts';
import type { StationRoom } from './stationRoom.ts';
import type { Simulation } from '../sim/simulation.ts';

/** Precarga de texturas y programas por vista, antes de permitir el primer cuadro de cada una.
 * Se conservan cuadros reales para preparar sombras, geometrías y posproceso. Los mapas máximos
 * de planetas siguen bajo demanda para no agotar la memoria de video.
 * Antes de entrar sólo se prepara la cabina (la vista inicial): la vista exterior y las salas se preparan la primera
 * vez que se piden (prepareViewNow, bajo un aviso), con sus programas ya compilados de fondo si dio el tiempo. */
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

interface Runner {
  step(label: string, k: number): Promise<void>;
  warmFrames(n: number): Promise<void>;
  uploadTextures(from: number, to: number): Promise<void>;
}

/** Guarda y restaura la vista, el arranque de la cabina y el control del render; mide cada paso. */
async function run(scene: CockpitScene, sim: () => Simulation, progress: (s: PreloadStep) => void, body: (r: Runner) => Promise<void>): Promise<void> {
  const R = scene.renderer;
  const t0 = performance.now(), wasExt = scene.external, wasRoom = scene.stationView;
  const wasPreloading = scene.preloading;
  const wasCockpitStarted = scene.cockpit.started;
  let phase = '', phaseAt = t0;
  const recordPhase = () => {
    if (phase) performance.measure(`precarga: ${phase}`, { start: phaseAt, end: performance.now() });
  };
  const runner: Runner = {
    async step(label, k) {
      recordPhase(); phase = label; phaseAt = performance.now();
      progress({ label, k }); await frames(2);
    },
    async warmFrames(n) {
      for (let i = 0; i < n; i++) { scene.preloadFrame(sim()); await frames(1); }
    },
    async uploadTextures(from, to) {
      const deadline = performance.now() + 20_000;
      let tex = sceneTextures(scene.scene);
      while (performance.now() < deadline && [...tex].some(t => t.version === 0 && !t.image)) {
        await frames(4); tex = sceneTextures(scene.scene);
      }
      let i = 0;
      for (const t of tex) {
        try { R.initTexture(t); } catch { /* imagen aún no disponible: se intentará al dibujar */ }
        if (++i % 6 === 0) { progress({ label: 'Subiendo texturas a la GPU', k: from + (to - from) * i / tex.size }); await frames(1); }
      }
    },
  };
  scene.preloading = true;
  try {
    await body(runner);
  } finally {
    recordPhase();
    scene.external = wasExt; scene.stationView = wasRoom;
    scene.cockpit.started = wasCockpitStarted;
    scene.preloading = wasPreloading;
  }
  if (import.meta.env?.DEV) console.info(`precarga: ${Math.round(performance.now() - t0)} ms · ${(R.info.programs ?? []).length} programas · ${R.info.memory.textures} texturas`);
}

/** Lo necesario para entrar: el cielo y la cabina encendida. */
export async function preloadGame(scene: CockpitScene, sim: () => Simulation, progress: (s: PreloadStep) => void): Promise<void> {
  await run(scene, sim, progress, async ({ step, warmFrames, uploadTextures }) => {
    // Preparar la cabina con alimentación: al encenderse aparece la luz del tablero y cambia el
    // programa de sus materiales. go() reinicia la secuencia visual al quitar la pantalla de carga.
    scene.cockpit.boot(performance.now() / 1000);
    await step('Armando el sistema y la nave', 0.05);
    // cielo horneado sin conexión (public/sky) si lo hay para este sistema; si no, se hornea acá (compilación paralela)
    await scene.loadBakedSky(sim());
    scene.external = false; scene.stationView = null;
    scene.prepareFrame(sim());
    scene.preloadSky(sim());   // pide el campo de estrellas (Worker)
    // las estaciones se ven por el parabrisas: con su mapa de entorno puesto antes de compilar la cabina
    scene.prepareEnvFormat();
    // Los programas de la cabina se piden ya y se compilan de fondo mientras llegan las estrellas y suben las texturas:
    // antes cada paso esperaba al anterior (≈ 10 s de compilación detrás de ≈ 7 s de CPU). prepareView los encuentra
    // armados y sólo espera lo que falte.
    const programs = scene.kickCabinPrograms();

    await step('Cargando texturas', 0.2);
    await uploadTextures(0.2, 0.5);

    await step('Preparando el cielo', 0.5);
    while (!scene.preloadSky(sim())) await frames(1);

    await step('Preparando la cabina', 0.6);
    scene.external = false; scene.stationView = null;
    await scene.prepareView(sim());
    await step('Preparando el tablero', 0.85);
    await scene.prepareCabinEffects();
    await programsReady(scene.renderer, programs);
    await warmFrames(2);
    for (const t of sceneTextures(scene.scene)) {
      try { scene.renderer.initTexture(t); } catch { /* ídem: no bloquear el resto de la precarga */ }
    }
    scene.prepared.add('cabina');
    await step('Listo', 1);
    scene.eventWarmOn = true;   // desde ahora, las luces de evento se compilan de fondo en cada vista (ver scene.ts)
  });
}

/**
 * Prepara una vista la primera vez que se pide: 'ext' (exterior) o 'sala:<estación>' (incluye el exterior, que se ve en
 * el paso por la escotilla). El render del juego queda en pausa mientras tanto (bajo un aviso a pantalla completa).
 */
export async function prepareViewNow(scene: CockpitScene, sim: () => Simulation, view: string, progress: (s: PreloadStep) => void): Promise<void> {
  const S = scene as unknown as RoomInternals;
  const roomId = view.startsWith('sala:') ? view.slice(5) : null;
  await run(scene, sim, progress, async ({ step, warmFrames, uploadTextures }) => {
    if (!scene.prepared.has('ext')) {
      await step('Preparando la vista exterior', 0.1);
      scene.stationView = null; scene.external = true;
      await scene.prepareView(sim());
      await warmFrames(3);
      scene.prepared.add('ext');
    }
    if (roomId && sim().ship.docked === roomId) {
      await step('Construyendo la sala de mando', 0.5);
      const m = await import('./stationRoom.ts');
      if (S.rooms instanceof Map && !S.rooms.has(roomId) && m.ROOMS[roomId]) {
        S.buildRoom ??= m.buildStationRoom;
        S.roomLoad ??= Promise.resolve();
        const room = m.buildStationRoom(roomId);
        room.group.visible = false;
        S.rooms.set(roomId, room); scene.scene.add(room.group);
      }
      await uploadTextures(0.55, 0.7);
      if (S.rooms?.has(roomId)) {
        await step('Preparando la sala de mando', 0.7);
        scene.external = false; scene.stationView = roomId;
        await scene.prepareView(sim());
        await warmFrames(4);
      }
      scene.prepared.add(view);
    }
    await step('Listo', 1);
  });
}

import * as THREE from 'three';
import type { CockpitScene } from './scene.ts';
import type { StationRoom } from './stationRoom.ts';
import type { Simulation } from '../sim/simulation.ts';

/**
 * Precarga al tomar el mando, detrás de la pantalla de carga: lo que antes se hacía la primera vez que hacía falta (y
 * congelaba el navegador en ese momento) se hace todo acá.
 *  · salas de mando de las estaciones: el módulo y su construcción (texturas pintadas por código incluidas);
 *  · un par de cuadros reales en cada configuración (vista exterior, sala si la nave está acoplada a una estación con
 *    sala): compila los sombreadores con las luces de verdad de cada una, sombras y reflejos incluidos;
 *  · los sombreadores de todo lo que todavía está oculto (efectos del pliegue, telescopio…), en paralelo con
 *    KHR_parallel_shader_compile donde el navegador lo ofrece;
 *  · las texturas (las imágenes de los planetas esperan a terminar de bajar) subidas a la GPU de una vez.
 * Los mapas máximos de resolución nativa (hasta 0,7 GB de video cada uno) siguen bajo demanda: precargarlos agotaría la
 * memoria de una GPU integrada.
 */
export interface PreloadStep { label: string; k: number }

/** Cuadros del bucle principal (que sigue dibujando detrás de la pantalla de carga). */
const frames = (n: number) => new Promise<void>(res => {
  let i = 0;
  const f = () => { if (++i >= n) setTimeout(res, 0); else requestAnimationFrame(f); };
  requestAnimationFrame(f);
});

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
  const t0 = performance.now();
  const step = async (label: string, k: number) => { progress({ label, k }); await frames(2); };

  // 1 · la escena arma los cuerpos del sistema, las estaciones y la nave elegida en sus primeros cuadros
  await step('Armando el sistema y la nave', 0.05);

  // 2 · salas de mando: el módulo aparte y las dos salas construidas (ocultas hasta que se entra)
  await step('Construyendo las salas de mando', 0.15);
  try {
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
  } catch (e) { console.warn('precarga: salas', e); }

  // 3 · texturas: espera a que bajen las imágenes y las sube a la GPU una por una (cada subida es un tirón, acá oculto)
  await step('Cargando texturas', 0.3);
  const deadline = performance.now() + 20_000;
  let tex = sceneTextures(scene.scene);
  while (performance.now() < deadline && [...tex].some(t => t.version === 0 && !t.image)) { await frames(4); tex = sceneTextures(scene.scene); }
  let i = 0;
  for (const t of tex) {
    try { R.initTexture(t); } catch { /* textura que no se puede subir aún: se subirá al dibujarla */ }
    if (++i % 6 === 0) { progress({ label: 'Subiendo texturas a la GPU', k: 0.3 + 0.3 * i / tex.size }); await frames(1); }
  }

  // 4 · cuadros reales en cada configuración: compila con las luces, sombras y reflejos de cada una
  await step('Preparando la vista exterior', 0.62);
  const wasExt = scene.external;
  scene.external = true; await frames(3);
  scene.external = wasExt; await frames(2);
  const docked = sim().ship.docked;
  if (docked && S.rooms?.has(docked) && !scene.stationView) {
    await step('Preparando la sala de mando', 0.72);
    scene.stationView = docked; await frames(4);
    scene.stationView = null; await frames(2);
  }

  // 5 · los sombreadores de lo que sigue oculto: cada sala con su propia luz y luego la escena entera
  await step('Compilando sombreadores', 0.8);
  if (S.rooms) for (const room of S.rooms.values()) {
    room.group.visible = true;
    const ready = R.compileAsync(room.group, scene.camera, scene.scene);
    room.group.visible = false;   // compile() junta las luces al llamarlo; la espera es sólo por la compilación paralela
    await ready.catch(() => undefined);
  }
  await R.compileAsync(scene.scene, scene.camera).catch(() => undefined);
  // texturas creadas en los pasos 4 y 5 (reflejos de la sala, efectos recién armados)
  for (const t of sceneTextures(scene.scene)) { try { R.initTexture(t); } catch { /* ídem */ } }
  await step('Listo', 1);
  if (import.meta.env?.DEV) console.info(`precarga: ${Math.round(performance.now() - t0)} ms · ${(R.info.programs ?? []).length} programas · ${R.info.memory.textures} texturas`);
}

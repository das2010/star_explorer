import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { preloadGame, prepareViewNow } from '../src/render/preload.ts';
import type { CockpitScene } from '../src/render/scene.ts';
import type { Simulation } from '../src/sim/simulation.ts';

async function exercise(fail: boolean) {
  const raf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = cb => { setImmediate(() => cb(performance.now())); return 1; };
  const events: string[] = [], prepared = new Set<string>();
  const scene = {
    scene: new THREE.Scene(), external: false, stationView: 'original', preloading: false, prepared: new Set<string>(),
    cockpit: { started: false, boot() { this.started = true; } },
    renderer: { initTexture() {}, compileAsync() { throw new Error('compilación global prohibida'); } },
    async loadBakedSky() { return false; },
    prepareEnvFormat() { events.push('env'); },
    kickCabinPrograms() { assert.equal(this.external, false); events.push('kick'); return new Set<THREE.Material>(); },
    prepareFrame() { assert.equal(this.preloading, true); },
    preloadSky() { return true; },
    async prepareView() {
      assert.equal(this.cockpit.started, true);
      if (fail) throw new Error('GPU failure');
      const view = this.external ? 'exterior' : 'cabina';
      prepared.add(view); events.push(`compile:${view}`);
    },
    preloadFrame() {
      const view = this.external ? 'exterior' : 'cabina';
      assert.ok(prepared.has(view), 'cada vista debe compilarse antes de dibujar');
      assert.equal(this.preloading, true); events.push(`render:${view}`);
    },
    async prepareCabinEffects() { events.push('effects'); },
  };
  const sim = () => ({ ship: { docked: null } }) as unknown as Simulation;
  try {
    const run = preloadGame(scene as unknown as CockpitScene, sim, () => {});
    if (fail) await assert.rejects(run, /GPU failure/); else await run;
    assert.equal(scene.external, false); assert.equal(scene.stationView, 'original');
    assert.equal(scene.preloading, false); assert.equal(scene.cockpit.started, false);
    if (!fail) {
      // antes de entrar, sólo la cabina (con el entorno de las estaciones ya puesto)
      assert.ok(events.indexOf('env') < events.indexOf('compile:cabina'));
      // los programas se piden de entrada (con el entorno ya puesto), antes de esperar la compilación de la vista
      assert.ok(events.indexOf('env') < events.indexOf('kick') && events.indexOf('kick') < events.indexOf('compile:cabina'));
      assert.ok(events.includes('effects'));
      assert.equal(events.filter(e => e.endsWith(':exterior')).length, 0);
      assert.equal(events.filter(e => e === 'render:cabina').length, 2);
      assert.ok(scene.prepared.has('cabina'));
      // la vista exterior, a pedido, ya jugando (cabina encendida)
      events.length = 0; scene.cockpit.started = true;
      await prepareViewNow(scene as unknown as CockpitScene, sim, 'ext', () => {});
      assert.equal(events.filter(e => e === 'render:exterior').length, 3);
      assert.ok(scene.prepared.has('ext'));
      assert.equal(scene.external, false); assert.equal(scene.preloading, false); assert.equal(scene.cockpit.started, true);
    }
  } finally { globalThis.requestAnimationFrame = raf; }
}

test('Precarga: compila antes de dibujar y devuelve el control en la vista original', () => exercise(false));
test('Precarga: restaura vista, arranque y control del render si falla la GPU', () => exercise(true));

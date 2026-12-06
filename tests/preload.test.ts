import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { preloadGame } from '../src/render/preload.ts';
import type { CockpitScene } from '../src/render/scene.ts';
import type { Simulation } from '../src/sim/simulation.ts';

async function exercise(fail: boolean) {
  const raf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = cb => { setImmediate(() => cb(performance.now())); return 1; };
  const events: string[] = [], prepared = new Set<string>();
  const scene = {
    scene: new THREE.Scene(), external: false, stationView: 'original', preloading: false,
    cockpit: { started: false, boot() { this.started = true; } },
    renderer: { initTexture() {}, compileAsync() { throw new Error('compilación global prohibida'); } },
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
    async prepareEffects() { events.push('effects'); },
  };
  try {
    const run = preloadGame(scene as unknown as CockpitScene, () => ({ ship: { docked: null } }) as Simulation, () => {});
    if (fail) await assert.rejects(run, /GPU failure/); else await run;
    assert.equal(scene.external, false); assert.equal(scene.stationView, 'original');
    assert.equal(scene.preloading, false); assert.equal(scene.cockpit.started, false);
    if (!fail) {
      assert.ok(events.includes('effects'));
      assert.equal(events.filter(e => e === 'render:exterior').length, 3);
      assert.equal(events.filter(e => e === 'render:cabina').length, 2);
    }
  } finally { globalThis.requestAnimationFrame = raf; }
}

test('Precarga: compila antes de dibujar y devuelve el control en la vista original', () => exercise(false));
test('Precarga: restaura vista, arranque y control del render si falla la GPU', () => exercise(true));

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Simulation } from '../src/sim/simulation.ts';
import { engageAi } from '../src/sim/aipilot.ts';
import { qLookAt, qRotate } from '../src/core/quat.ts';
import { v3, sub, norm, add, scale, dot, cross, len } from '../src/core/vec3.ts';

/** Nave libre cerca de Umbral: `behind` m detrás en la órbita, `below` m hacia Ceniza, con velocidad relativa `dv` (m/s, a lo largo). */
function nearUmbral(seed: number, behind: number, below: number, dv: number) {
  const sim = new Simulation(null, seed);
  const home = sim.u.sys('hr7703');
  const um = home.stateOf('umbral', 0), cz = home.stateOf('ceniza', 0);
  const along = norm(sub(um.v, cz.v)), up = norm(sub(um.r, cz.r));
  sim.ship.docked = null; sim.ship.radDeployed = true; sim.ship.reactorSet = 0.6;
  sim.ship.r = add(um.r, add(scale(along, -behind), scale(up, -below)));
  sim.ship.v = add(um.v, scale(along, dv));
  sim.ship.q = qLookAt(scale(up, -1), along);
  sim.navFix();
  sim.ship.instruments.lidar = true;
  return sim;
}

function run(sim: Simulation, maxSimS: number, warpIdx: number) {
  const t0 = sim.t;
  let docked = false;
  while (!docked && sim.t - t0 < maxSimS && sim.ai.active) {
    sim.warpIdx = warpIdx; sim.advance(0.1); docked = sim.tryDock();
    assert.ok(!sim.flags.crashed, 'la nave se estrelló');
  }
  return docked;
}

test('Objetivo: Tab recorre los contactos por distancia y el objetivo elegido queda fijado', () => {
  const sim = nearUmbral(5, 3000, 0, 0);
  sim.setTarget(null);
  sim.cycleTarget(1);
  const list = sim.targetCandidates();
  assert.equal(sim.targetId, list[0].tr.id, 'el primero es el más cercano');
  assert.equal(sim.targetId, 'umbral');
  sim.cycleTarget(1); assert.equal(sim.targetId, list[1].tr.id);
  sim.cycleTarget(-1); sim.cycleTarget(-1); assert.equal(sim.targetId, list[list.length - 1].tr.id, 'da la vuelta');
  assert.ok(list.every(x => x.tr.kind !== 'star'));
});

test('Piloto IA · orientar: gira la proa al objetivo sin RCS', () => {
  const sim = nearUmbral(6, 60_000, 0, 0);
  sim.setTarget('bruma');
  const n0 = sim.ship.n2h4;
  engageAi(sim, 'orient');
  assert.equal(sim.ai.active, true);
  for (let k = 0; k < 9000; k++) { sim.warpIdx = 3; sim.advance(0.1); }
  const nav = sim.computeNav();
  const err = Math.acos(dot(qRotate(sim.ship.q, v3(1, 0, 0)), norm(nav.target!.rRel))) * 57.3;
  assert.ok(err < 1, `error de apuntado ${err.toFixed(2)}°`);
  assert.ok(n0 - sim.ship.n2h4 < 5, `hidracina ${(n0 - sim.ship.n2h4).toFixed(1)} kg`);
});

test('Piloto IA · ir a un cuerpo masivo con la inserción en órbita desactivada: cae a orientar y lo explica', () => {
  const sim = nearUmbral(7, 60_000, 0, 0);
  sim.settings.aiOrbitInsert = false;
  sim.setTarget('ceniza');
  engageAi(sim, 'goto');
  assert.equal(sim.ai.goal, 'orient');
  assert.ok(sim.log.some(l => l.text.includes('cuerpo masivo')));
});

test('Piloto IA · ir a Umbral desde 3 km: aproximación final y acople', () => {
  const sim = nearUmbral(12, 3000, 500, 0.1);
  sim.setTarget('umbral');
  const n0 = sim.ship.n2h4;
  engageAi(sim, 'goto');
  const docked = run(sim, 6 * 3600, 3);
  assert.ok(docked, `no acopló: fase ${sim.ai.phase} · ${sim.ai.note} · ${sim.ap.status}`);
  assert.equal(sim.ai.active, false, 'devuelve el mando al acoplar');
  assert.ok(n0 - sim.ship.n2h4 < 300, `hidracina ${(n0 - sim.ship.n2h4).toFixed(0)} kg`);
});

test('Piloto IA · ir a Umbral desde 40 km con 15 m/s: iguala con el motor, salta y acopla', () => {
  const sim = nearUmbral(13, 40_000, 2000, 15);
  sim.setTarget('umbral');
  const lh0 = sim.ship.lh2, n0 = sim.ship.n2h4;
  engageAi(sim, 'goto');
  const docked = run(sim, 14 * 3600, 3);
  const phases = sim.log.filter(l => l.text.startsWith('Piloto IA')).map(l => l.text);
  if (process.env.VERBOSE) console.log(phases.join('\n'), `\nLH2 ${(lh0 - sim.ship.lh2).toFixed(0)} kg, N2H4 ${(n0 - sim.ship.n2h4).toFixed(0)} kg, ${(sim.t / 3600).toFixed(1)} h`);
  assert.ok(docked, `no acopló: fase ${sim.ai.phase} · ${sim.ai.note}\n${phases.join('\n')}`);
  assert.ok(lh0 - sim.ship.lh2 > 0, 'usó el motor principal');
  assert.ok(n0 - sim.ship.n2h4 < 500, `hidracina ${(n0 - sim.ship.n2h4).toFixed(0)} kg`);
});

test('Piloto IA · ir a Umbral desde 600 km: transferencia, corrección, salto CW y acople', () => {
  const sim = nearUmbral(21, 600_000, 80_000, 0);
  sim.setTarget('umbral');
  engageAi(sim, 'goto');
  const docked = run(sim, 48 * 3600, 6);
  const said = sim.log.filter(l => l.text.startsWith('Piloto IA')).map(l => l.text);
  assert.ok(docked, `no acopló: fase ${sim.ai.phase} · ${sim.ai.note}\n${said.join('\n')}`);
  assert.ok(said.some(t => t.includes('corrección de trayectoria')), 'hizo una corrección a mitad de camino');
  assert.ok(said.some(t => t.includes('salto corto')), 'terminó con un salto corto');
});

test('Piloto IA: una orden manual de actitud lo desconecta', () => {
  const sim = nearUmbral(14, 40_000, 0, 0);
  sim.setTarget('umbral');
  engageAi(sim, 'goto');
  assert.equal(sim.ai.active, true);
  sim.manualOverride('actitud manual');
  assert.equal(sim.ai.active, false);
  assert.equal(sim.ap.burn, null);
});

test('Piloto IA · ir a Umbral alejándose a 84 m/s desde 20 km: gira rápido, frena, vuelve y acopla', () => {
  const sim = nearUmbral(7, -20_000, 0, 84);   // 20 km por delante en la órbita, alejándose
  sim.setTarget('umbral');
  engageAi(sim, 'goto');
  const docked = run(sim, 3 * 3600, 3);
  const said = sim.log.filter(l => l.text.startsWith('Piloto IA')).map(l => l.text);
  assert.ok(docked, `no acopló: fase ${sim.ai.phase} · ${sim.ai.note}\n${said.join('\n')}`);
  assert.ok(sim.t < 1.6 * 3600, `tardó ${(sim.t / 60).toFixed(0)} min`);
});

test('Piloto IA · re-acople inmediato tras desacoplar (lidar apagado): retrocede al punto de espera, se arma la captura y acopla sin bucle', () => {
  // antes: la captura sólo se armaba a 30 m, el guiado retrocedía hasta 0,8 m y entraba y salía del anillo sin fin
  const sim = new Simulation(null, 5);
  sim.ship.radDeployed = true; sim.ship.instruments.lidar = false;
  sim.undock();
  sim.setTarget('umbral');
  engageAi(sim, 'goto');
  let changes = 0, last = '';
  const t0 = sim.t;
  let docked = false;
  while (!docked && sim.t - t0 < 1800 && sim.ai.active) {
    sim.warpIdx = 3; sim.advance(0.1); docked = sim.tryDock();
    const lab = (sim.ap.status.split('· ')[1] ?? '').split(':')[0];
    if (lab !== last) { changes++; last = lab; }
  }
  assert.ok(docked, `no acopló en 30 min: ${sim.ap.status}`);
  assert.ok(changes < 12, `${changes} cambios de guiado (bucle de correcciones)`);
  assert.equal(sim.ship.instruments.lidar, true, 'el piloto IA enciende el lidar para la aproximación final');
});

test('Acople continuo: la captura ocurre al contacto de los anillos y la retracción no produce saltos', () => {
  // antes: la captura se disparaba con la nariz a hasta 4 m y la nave aparecía acoplada en un cuadro
  const sim = new Simulation(null, 22);
  const um = sim.u.sys('hr7703').stateOf('umbral', 0); const ax = sim.portAxis(0);
  const side = norm(cross(v3(0, 0, 1), ax)), fwd = norm(add(scale(ax, -Math.cos(0.1)), scale(side, Math.sin(0.1))));
  sim.ship.docked = null; sim.ship.radDeployed = true;
  sim.ship.r = sub(add(add(um.r, scale(ax, 66)), scale(side, 0.5)), scale(fwd, 15.5)); sim.ship.v = add(um.v, scale(ax, -0.15));
  sim.ship.q = qLookAt(fwd, v3(0, 0, 1)); sim.navFix(); sim.ship.instruments.lidar = true; sim.flags.dockArmed = true;
  sim.setTarget('umbral'); engageAi(sim, 'goto');
  const rel = () => sub(sim.ship.r, sim.u.sys('hr7703').stateOf('umbral', sim.t).r);
  let prev = rel(), maxStep = 0, dAtCapture = -1, tCap = -1;
  const t0 = sim.t;
  while (sim.t - t0 < 1800 && (tCap < 0 || sim.t - tCap < 7)) {
    const near = len(sub(sim.portPos(sim.t), sim.shipNose())) < 2 || !!sim.ship.docked;
    const before = len(sub(sim.portPos(sim.t), sim.shipNose()));
    sim.warpIdx = near ? 0 : 3; sim.advance(near ? 1 / 60 : 0.1);
    if (!sim.ship.docked && tCap < 0) { if (sim.tryDock()) { tCap = sim.t; dAtCapture = before; } }
    const r = rel(); if (near) maxStep = Math.max(maxStep, len(sub(r, prev))); prev = r;
  }
  assert.ok(tCap > 0, `no acopló: ${sim.ap.status}`);
  assert.ok(dAtCapture < 0.45, `captura con la nariz a ${dAtCapture.toFixed(2)} m del anillo`);
  assert.ok(maxStep < 0.02, `salto de ${(maxStep * 100).toFixed(1)} cm en un cuadro`);
  assert.equal(sim.dockCapture, null, 'la retracción termina en el acople rígido');
});

test('Aproximación final: desde 8 m, desviada 1,2 m e inclinada 12°, espera, se alinea al eje y acopla derecha', () => {
  const sim = new Simulation(null, 22);
  const home = sim.u.sys('hr7703'); const um = home.stateOf('umbral', 0); const ax = sim.portAxis(0);
  const side = norm(cross(v3(0, 0, 1), ax)), tilt = 12 / 57.3;
  const fwd = norm(add(scale(ax, -Math.cos(tilt)), scale(side, Math.sin(tilt))));
  const nose = add(add(um.r, scale(ax, 68)), scale(side, 1.2));
  sim.ship.docked = null; sim.ship.radDeployed = true;
  sim.ship.r = sub(nose, scale(fwd, 15.5)); sim.ship.v = add(um.v, scale(ax, -0.3));
  sim.ship.q = qLookAt(fwd, v3(0, 0, 1)); sim.navFix(); sim.ship.instruments.lidar = true; sim.flags.dockArmed = true;
  sim.setTarget('umbral'); engageAi(sim, 'goto');
  const docked = run(sim, 3600, 3);
  assert.ok(docked, `no acopló: ${sim.ap.status}`);
  const m = sim.log.find(l => l.text.startsWith('Contacto'))!.text.match(/, ([\d.]+)°\)/);
  assert.ok(m && +m[1] < 2, `ángulo de captura ${m?.[1]}°`);
});

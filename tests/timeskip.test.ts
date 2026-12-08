// Salto de tiempo hasta una ventana de lanzamiento: la espera de meses o años en la órbita de estacionamiento se salta
// (muestra simulada entera + órbita sobre rieles + consumos extrapolados) y el piloto IA sigue con la salida.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Simulation } from '../src/sim/simulation.ts';
import { engageAi } from '../src/sim/aipilot.ts';
import { skipTarget, skipHint } from '../src/sim/timeskip.ts';
import { orbitSummary } from '../src/physics/kepler.ts';
import { sub, add, scale, v3 } from '../src/core/vec3.ts';
import { DAY } from '../src/core/units.ts';
import type { Catalog } from '../src/universe/universe.ts';

const catalog = JSON.parse(readFileSync(new URL('../src/data/catalog.json', import.meta.url), 'utf8')) as Catalog;
const G = 6.674e-11;

function moonOrbit(sim: Simulation) {
  const sys = sim.u.sys('sol'), m = sys.stateOf('luna', sim.t), def = sys.byId.get('luna')!;
  return orbitSummary({ r: sub(sim.ship.r, m.r), v: sub(sim.ship.v, m.v) }, G * def.mass);
}

for (const [to, name] of [['sol-e', 'Marte']] as const) {
  test(`De Selene a ${name}: el piloto IA espera la ventana acoplado, el salto llega al desacople y arma la salida`, () => {
    const sim = new Simulation(catalog, 41, 'selene');
    sim.settings.aiUndock = true;
    sim.setTarget(to); engageAi(sim, 'goto');
    for (let i = 0; i < 30 && sim.ai.active; i++) { sim.warpIdx = 8; sim.advance(0.1); }
    assert.equal(sim.ai.active, true, sim.log.slice(-2).map(l => l.text).join(' | '));
    assert.ok(sim.ship.docked, `espera acoplada: ${sim.ai.note}`);
    assert.match(sim.ai.note, /Acoplada a Selene, esperando/);
    const tg = skipTarget(sim);
    assert.ok(tg, 'hay un salto disponible');
    // el mismo salto se anuncia en la fascia y en el HUD (sin abrir NAV)
    const hint = skipHint(sim);
    assert.ok(hint && hint.startsWith('⏩ Saltar'), `aviso: ${hint}`);
    assert.match(hint, /Mayús \+ \. o NAV \[1\]/, hint);
    assert.ok(hint.includes('hasta'), hint);
    const span = tg!.t - sim.t;
    assert.ok(span > 100 * DAY, `espera de ${(span / DAY).toFixed(0)} d`);
    const lh0 = sim.ship.lh2;
    assert.equal(sim.timeSkip(tg!.t, tg!.what), true, sim.log.at(-1)?.text);
    assert.ok(Math.abs(sim.t - tg!.t) < 1, 'llega a la hora pedida');
    assert.equal(skipHint(sim), null, 'se acabó la espera: el aviso desaparece');
    const msg = sim.log.filter(l => l.text.startsWith('Salto de tiempo')).map(l => l.text);
    assert.match(msg[0] ?? '', /la estación mantuvo los suministros/, msg.join(' | '));
    assert.ok(sim.ship.supplies > 135, `suministros ${sim.ship.supplies.toFixed(0)} d: la estación los repone`);
    assert.ok(lh0 - sim.ship.lh2 < 0.1 * lh0, `LH₂ ${lh0.toFixed(0)} → ${sim.ship.lh2.toFixed(0)}`);
    // al terminar la espera: desacople y la salida de la Luna hacia el perigeo terrestre en los días siguientes
    const t1 = sim.t;
    while (sim.ai.active && sim.t - t1 < 4 * DAY && !sim.ap.burn?.active) { sim.warpIdx = sim.ship.docked ? 5 : 7; sim.advance(0.1); }
    assert.equal(sim.ai.active, true, sim.log.slice(-3).map(l => l.text).join(' | '));
    assert.equal(sim.ship.docked, null, 'desacopló');
    assert.ok(sim.ap.burn?.active && /salida de Luna/.test(sim.ap.burn.label), `encendido armado: ${sim.ap.burn?.label ?? 'ninguno'} · ${sim.ai.note}`);
    const o = moonOrbit(sim);
    assert.ok(o.bound, 'en órbita de la Luna');
  });
}

test('De Selene a Marte saltando todas las esperas: ventana, crucero entre correcciones y aproximación, hasta la órbita de Marte', () => {
  const sim = new Simulation(catalog, 41, 'selene');
  sim.settings.aiUndock = true;
  sim.setTarget('sol-e'); engageAi(sim, 'goto');
  const t0 = sim.t, kinds: string[] = [];
  let frames = 0;
  while (sim.ai.active && sim.t - t0 < 4 * 365.25 * DAY && frames < 20000) {
    const tg = skipTarget(sim);
    if (tg && !sim.skipBlocker(tg.t) && sim.timeSkip(tg.t, tg.what)) { kinds.push(tg.what); continue; }
    sim.setWarp(8); sim.advance(0.1); frames++;
    assert.ok(!sim.flags.crashed, 'la nave se estrelló');
  }
  assert.equal(sim.ai.active, false, `sigue activa: ${sim.ai.note}`);
  assert.ok(sim.log.some(l => l.text.includes('en órbita de Marte')), sim.log.slice(-3).map(l => l.text).join(' | '));
  assert.ok(kinds.some(k => k.includes('corrección de trayectoria')), `saltos: ${kinds.join(' · ')}`);
  assert.ok(kinds.some(k => k.includes('antes de la llegada a Marte')), `saltos: ${kinds.join(' · ')}`);
  // la primera corrección es la del error del encendido de salida, no del salto (sobre rieles sumaba ≈ 90 m/s más)
  const tcm1 = Number(/hacia Marte: ([\d.]+) m\/s/.exec(sim.log.find(l => l.text.includes('corrección de trayectoria hacia Marte'))?.text ?? '')?.[1] ?? 999);
  assert.ok(tcm1 < 80, `primera corrección ${tcm1} m/s`);
  assert.ok(frames < 3000, `cuadros simulados enteros: ${frames}`);
});

test('El salto se niega con motivo (trayectoria abierta, encendido antes) y avisa si los suministros no alcanzan', () => {
  const sim = new Simulation(catalog, 41, 'selene');
  sim.ship.radDeployed = true;
  sim.undock();
  assert.equal(sim.ship.docked, null);
  for (let i = 0; i < 20; i++) { sim.warpIdx = 5; sim.advance(0.1); }
  assert.equal(sim.skipBlocker(sim.t + 30 * DAY), null, 'en la órbita de Selene se puede');
  assert.match(sim.skipBlocker(sim.t + 600) ?? '', /falta poco/);
  // los suministros que no alcanzan no impiden el salto: lo avisan (acoplada, la estación los repone)
  sim.ship.supplies = 10;
  assert.equal(sim.skipBlocker(sim.t + 30 * DAY), null);
  assert.match(sim.skipWarning(sim.t + 30 * DAY) ?? '', /suministros de a bordo alcanzan para 10 días/);
  sim.ship.supplies = 140;
  sim.ap.burn = { active: true, dvRemaining: { x: 1, y: 0, z: 0 }, tStart: sim.t + 5 * DAY, label: 'prueba' };
  assert.match(sim.skipBlocker(sim.t + 30 * DAY) ?? '', /encendido/);
  sim.ap.burn = null;
  // sin asistente de actitud, el giro libre se integra en el salto (stationframe.test.ts); sólo un tumbo de más de
  // 0,5 °/s lo impide, por costo
  sim.ap.point = 'off'; sim.ship.w = v3(0, 0, 0.002);
  assert.equal(sim.skipBlocker(sim.t + 30 * DAY), null);
  sim.ship.w = v3(0, 0, 0.01);
  assert.match(sim.skipBlocker(sim.t + 30 * DAY) ?? '', /tumba sin asistente/);
  // con asistente pero todavía girando, tampoco: antes el salto congelaba la actitud y borraba el giro gratis; ahora el
  // asistente tiene que frenarlo (con las ruedas y el RCS, pagando la hidracina) antes de ir sobre rieles
  sim.ap.point = 'hold'; sim.ap.holdQ = null;
  assert.match(sim.skipBlocker(sim.t + 30 * DAY) ?? '', /asistente de actitud todavía/);
  for (let i = 0; i < 100 && sim.attitudeUnsettled(); i++) { sim.warpIdx = 5; sim.advance(0.1); }
  assert.equal(sim.skipBlocker(sim.t + 30 * DAY), null);
  const m = sim.u.sys('sol').stateOf('luna', sim.t);
  sim.ship.v = add(m.v, scale(sub(sim.ship.v, m.v), 2));   // al doble de la velocidad orbital: escape
  assert.match(sim.skipBlocker(sim.t + 30 * DAY) ?? '', /no es una órbita cerrada/);
  const t0 = sim.t;
  assert.equal(sim.timeSkip(sim.t + 30 * DAY, 'prueba'), false);
  assert.equal(sim.t, t0, 'no avanzó');
});

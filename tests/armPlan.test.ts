// Brazo de abastecimiento de los depósitos (src/ship/armPlan.ts): llega a todos los puertos de carga de las tres naves
// sin acercarse a menos de ARM.MARGIN de la nave ni del depósito en ningún punto del recorrido (giros de la base
// incluidos), el recorrido es continuo, el contacto cae sobre la cara del puerto y el repliegue (la nave se va a mitad
// del servicio) también es libre y termina guardado.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planService, serviceTimeline, segState, segClearance, retreat, solveArm, foldKey, armClearance, zonesFor, ARM, type ArmState } from '../src/ship/armPlan.ts';
import { serviceInterface, type ServiceState } from '../src/ship/service.ts';
import type { ShipModel } from '../src/ship/config.ts';

const CASES: [ShipModel, ServiceState][] = [
  ['golondrina', {}],
  ['hornero', { wings: 'stowed' }],
  ['hornero', { wings: 'deployed' }],
  ['albatros', {}],
  ['albatros', { tankSlots: [0, 1, 4, 5, 8, 11] }],
];
const label = (m: ShipModel, st: ServiceState) => `${m}${st.wings ? ` alas ${st.wings}` : ''}${st.tankSlots ? ` ${st.tankSlots.length} desmontables` : ''}`;
const gap = (a: ArmState, b: ArmState) => Math.max(...(['S', 'E', 'W', 'tip'] as const).map(k => Math.hypot(a[k][0] - b[k][0], a[k][1] - b[k][1], a[k][2] - b[k][2])));

test('el brazo tiene camino a todos los puertos de carga de las tres naves', () => {
  for (const [m, st] of CASES) {
    const plan = planService(m, st);
    assert.deepEqual(plan.failed, [], `${label(m, st)}: ${JSON.stringify(plan.failed)}`);
    assert.equal(plan.ports.length, serviceInterface(m, st).ports.length, label(m, st));
  }
});

test(`el recorrido completo es continuo y nunca pasa a menos de ${ARM.MARGIN} m de la nave ni del depósito`, () => {
  for (const [m, st] of CASES) {
    const plan = planService(m, st), tl = serviceTimeline(plan);
    // empieza y termina guardado
    assert.ok(gap(segState(tl[0], 0), solveArm(ARM.HOME, foldKey(ARM.HOME))) < 1e-6, `${label(m, st)}: no arranca guardado`);
    assert.ok(gap(segState(tl[tl.length - 1], 1), solveArm(ARM.HOME, foldKey(ARM.HOME))) < 1e-6, `${label(m, st)}: no termina guardado`);
    for (let i = 0; i < tl.length; i++) {
      const s = tl[i], h = segClearance(s, plan.zones, s.kind === 'move' ? s.port && serviceInterface(m, st).ports.find(p => p.id === s.port)?.tank : undefined);
      assert.ok(h.reach < 0.01, `${label(m, st)} tramo ${i}: la muñeca no llega`);
      assert.ok(h.clearance >= ARM.MARGIN, `${label(m, st)} tramo ${i} (${s.kind === 'move' ? `${s.port} ${s.phase}` : 'giro'}): ${h.part} a ${h.clearance.toFixed(2)} m de «${h.tag}»`);
      if (i > 0) assert.ok(gap(segState(tl[i - 1], 1), segState(s, 0)) < 1e-6, `${label(m, st)}: salto entre los tramos ${i - 1} y ${i}`);
    }
  }
});

test('en contacto, la punta del efector asienta sobre la cara del puerto, alineada con su normal', () => {
  for (const [m, st] of CASES) for (const pp of planService(m, st).ports) {
    const c = segState(pp.out[pp.out.length - 1], 1);
    const want = pp.p.map((v, i) => v + pp.n[i] * ARM.CONTACT);
    assert.ok(Math.hypot(...c.tip.map((v, i) => v - want[i])) < 1e-6, `${label(m, st)} ${pp.port.id}: la punta no llega a la cara`);
    assert.ok(c.D.every((v, i) => Math.abs(v + pp.n[i]) < 1e-9), `${label(m, st)} ${pp.port.id}: el efector no está alineado`);
  }
});

test('el planificador detecta una colisión (el brazo plegado metido en el nodo)', () => {
  const zones = zonesFor('albatros'), st = solveArm(ARM.HOME, { ...foldKey(ARM.HOME), W: [0, 0, 40] });
  const h = armClearance(st, zones);
  assert.ok(h.clearance < 0, `${h.clearance} ${h.part} ${h.tag}`);
});

test('si la nave se va a mitad del servicio, el repliegue es continuo, libre y termina guardado', () => {
  for (const [m, st] of CASES.filter(([m]) => m !== 'golondrina')) {
    const plan = planService(m, st), tl = serviceTimeline(plan), tanks = new Map(serviceInterface(m, st).ports.map(p => [p.id, p.tank]));
    for (let i = 0; i < tl.length; i += 3) for (const t of [0.3, 0.8]) {
      const now = segState(tl[i], t), r = retreat(tl, i, t);
      if (!r.segs.length) continue;
      const first = segState(r.segs[0], r.resume ? t : 0);
      assert.ok(gap(now, first) < 1e-6, `${label(m, st)}: el repliegue desde el tramo ${i} salta`);
      for (let j = 0; j < r.segs.length; j++) {
        const s = r.segs[j], h = segClearance(s, plan.zones, s.kind === 'move' && s.port ? tanks.get(s.port) : undefined);
        assert.ok(h.clearance >= ARM.MARGIN, `${label(m, st)}: repliegue desde el tramo ${i}: ${h.part} contra «${h.tag}»`);
        if (j > 0) assert.ok(gap(segState(r.segs[j - 1], 1), segState(s, 0)) < 1e-6, `${label(m, st)}: salto en el repliegue desde el tramo ${i}`);
      }
      assert.ok(gap(segState(r.segs[r.segs.length - 1], 1), solveArm(ARM.HOME, foldKey(ARM.HOME))) < 1e-6, `${label(m, st)}: el repliegue desde el tramo ${i} no termina guardado`);
    }
  }
});

test('planificar un puerto cuesta poco (el depósito planifica uno por cuadro)', () => {
  // (el mejor de tres: con la suite entera corriendo en paralelo, una sola medición sale el doble o el triple)
  let per = Infinity;
  for (let k = 0; k < 3; k++) { const t0 = performance.now(), plan = planService('albatros'); per = Math.min(per, (performance.now() - t0) / plan.ports.length); }
  assert.ok(per < 150, `${per.toFixed(1)} ms por puerto`);
});

// ───────────────────────────── etapa (c): el brazo atiende lo que pide la simulación ─────────────────────────────
import { serviceJobs, planPort, ArmSequencer, DWELL_FEED, type Job, type PortPlan } from '../src/ship/armPlan.ts';
import { serviceStateKey, type ServiceDemand } from '../src/ship/service.ts';

const NO: ServiceDemand = { lh2: false, n2h4: false, swapSlot: null };

test('los trabajos del brazo salen de lo que pide la simulación', () => {
  const ids = (m: ShipModel, st: ServiceState, d: Partial<ServiceDemand>) => serviceJobs(m, st, { ...NO, ...d }).map(j => j.port.id);
  assert.deepEqual(ids('golondrina', {}, { lh2: true, n2h4: true }), ['lh2'], 'la hidracina de la Golondrina va por el puerto de acople');
  assert.deepEqual(ids('hornero', { wings: 'stowed' }, { lh2: true }).length, 4);
  assert.deepEqual(ids('hornero', { wings: 'stowed' }, { n2h4: true }).length, 2);
  assert.deepEqual(ids('albatros', {}, { lh2: true, n2h4: true }), ['core:lh2', 'n2h4'], 'los desmontables no se cargan por el agarre');
  assert.deepEqual(ids('albatros', {}, {}), []);
  // cambio de tanques: tiene prioridad; un tanque nuevo se planifica con el tanque ya en su puesto
  const st: ServiceState = { tankSlots: [0, 1, 4, 5] };
  const [j, ...rest] = serviceJobs('albatros', st, { lh2: true, n2h4: false, swapSlot: 2 });
  assert.equal(rest.length, 0);
  assert.equal(j.port.id, 'slot:2:grip');
  assert.equal(serviceStateKey(j.st), serviceStateKey({ tankSlots: [0, 1, 2, 4, 5] }));
  assert.deepEqual(st.tankSlots, [0, 1, 4, 5], 'no toca el estado de la nave');
  // el mismo conjunto de puestos en otro orden (el cambio los agrega adelante) da la misma clave
  assert.equal(serviceJobs('albatros', { tankSlots: [2, 0, 1, 4, 5] }, { ...NO, swapSlot: 2 })[0].key, j.key);
});

/** Corre la secuencia con pedidos que cambian en el tiempo y verifica cada pose: continuidad y distancia a la nave. */
function runSeq(m: ShipModel, script: { at: number; st: ServiceState; d: ServiceDemand }[], T: number, seq = new ArmSequencer()) {
  const plans = new Map<string, PortPlan | null>(), dt = 0.1;
  let jobs: Job[] = [], prev = seq.state(), k = 0, worst = Infinity;
  const contacts: string[] = [], zonesBy = new Map<string, ReturnType<typeof zonesFor>>();
  for (let t = 0; t < T; t += dt) {
    while (k < script.length && script[k].at <= t) { jobs = serviceJobs(m, script[k].st, script[k].d); k++; }
    for (const j of jobs) if (!plans.has(j.key)) {
      const zk = serviceStateKey(j.st); if (!zonesBy.has(zk)) zonesBy.set(zk, zonesFor(m, j.st));
      const r = planPort(m, j.port, zonesBy.get(zk)!); plans.set(j.key, typeof r === 'string' ? null : r);
    }
    seq.step(dt, jobs.map(j => j.key), q => plans.get(q));
    const s = seq.state(), sg = seq.seg;
    assert.ok(gap(prev, s) < 0.6, `${m} t=${t.toFixed(1)}: salto de ${gap(prev, s).toFixed(2)} m`);
    // contra el estado de la nave de los trabajos actuales (el del tanque nuevo, durante un cambio)
    const z = zonesBy.get(jobs[0] ? serviceStateKey(jobs[0].st) : '') ?? zonesFor(m, script[Math.max(0, k - 1)].st);
    const owner = sg?.kind === 'move' && sg.port ? serviceInterface(m, jobs[0]?.st ?? script[Math.max(0, k - 1)].st).ports.find(p => p.id === sg.port)?.tank : undefined;
    worst = Math.min(worst, armClearance(s, z, owner).clearance);
    if (seq.contact && contacts[contacts.length - 1] !== seq.contact) contacts.push(seq.contact);
    prev = s;
  }
  return { seq, contacts, worst };
}
const atHome = (seq: ArmSequencer) => !seq.busy && Math.abs(Math.atan2(Math.sin(seq.az - ARM.HOME), Math.cos(seq.az - ARM.HOME))) < 1e-3;

test('con dos trasvases el brazo atiende los receptáculos por turnos y al terminar se guarda', () => {
  const st: ServiceState = { wings: 'stowed' };
  const { seq, contacts, worst } = runSeq('hornero', [
    { at: 0, st, d: { lh2: true, n2h4: true, swapSlot: null } },
    { at: 2400, st, d: NO },
  ], 3200);
  assert.ok(new Set(contacts).size >= 3, `contactos: ${contacts.join(', ')}`);
  assert.ok(worst >= ARM.MARGIN - 0.02, `distancia mínima ${worst.toFixed(2)} m`);
  assert.ok(atHome(seq), 'sin pedidos queda guardado');
});

test('con un solo puerto pedido el brazo se queda conectado', () => {
  const { seq, contacts } = runSeq('golondrina', [{ at: 0, st: {}, d: { ...NO, lh2: true } }], 600 + DWELL_FEED * 3);
  assert.deepEqual(contacts, ['lh2']);
  assert.equal(seq.contact, 'lh2');
});

test('cambio de tanques: el brazo deja cada tanque nuevo en su puesto y pasa al siguiente', () => {
  const { seq, contacts, worst } = runSeq('albatros', [
    { at: 0, st: { tankSlots: [0, 1, 4, 5] }, d: { lh2: true, n2h4: false, swapSlot: 2 } },
    { at: 500, st: { tankSlots: [2, 0, 1, 4, 5] }, d: { lh2: true, n2h4: false, swapSlot: 3 } },
    { at: 1000, st: { tankSlots: [3, 2, 0, 1, 4, 5] }, d: { lh2: true, n2h4: false, swapSlot: null } },
  ], 1500);
  assert.deepEqual(contacts.slice(0, 3), ['slot:2:grip', 'slot:3:grip', 'core:lh2']);
  assert.equal(seq.contact, 'core:lh2');
  assert.ok(worst >= ARM.MARGIN - 0.02, `distancia mínima ${worst.toFixed(2)} m`);
});

test('si el pedido se corta en la ida, el brazo desanda; si la nave se va, se guarda desde donde esté', () => {
  // corte en la ida (a mitad de la aproximación a lo largo de la nave)
  const st: ServiceState = { wings: 'deployed' }, d = { ...NO, n2h4: true };
  const pre = runSeq('hornero', [{ at: 0, st, d }], 1);
  while (!(pre.seq.seg?.kind === 'move' && pre.seq.seg.phase === 'out' && pre.seq.i >= 3)) runSeq('hornero', [{ at: 0, st, d }], 0.5, pre.seq);
  assert.equal(pre.seq.contact, null);
  const a = runSeq('hornero', [{ at: 0, st, d: NO }], 600, pre.seq);
  assert.deepEqual(a.contacts, [], 'no llega a conectarse');
  assert.ok(atHome(a.seq));
  // la nave se va en la ida, en contacto y en la vuelta
  for (const T of [60, 400, 700]) {
    const r = runSeq('albatros', [{ at: 0, st: {}, d: { ...NO, n2h4: true, lh2: true } }], T);
    r.seq.abort();
    const z = zonesFor('albatros', {});
    let prev = r.seq.state();
    for (let t = 0; t < 900; t += 0.1) {
      r.seq.step(0.1, [], () => undefined);
      const s = r.seq.state(); assert.ok(gap(prev, s) < 0.6, `T=${T}: salto en el repliegue`); prev = s;
      assert.ok(armClearance(s, z, 'core').clearance >= ARM.MARGIN - 0.02 || armClearance(s, z, 'n2h4').clearance >= ARM.MARGIN - 0.02);
    }
    assert.ok(atHome(r.seq), `T=${T}: termina guardado`);
  }
});

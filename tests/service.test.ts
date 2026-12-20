// Interfaz de servicio de las naves (src/ship/service.ts): cada tanque de cada nave tiene al menos un puerto de carga y
// el corredor de aproximación de cada puerto queda libre (con holgura) de todo lo demás de la nave, en todos sus
// estados: alas de radiadores plegadas o desplegadas, cuna de la Albatros llena, con huecos o vacía.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serviceInterface, corridorClearance, keepOutDistance, CLEARANCE, ALB, type ServiceState, type ServiceInterface } from '../src/ship/service.ts';
import type { ShipModel } from '../src/ship/config.ts';

const STATES: [ShipModel, ServiceState][] = [
  ['golondrina', {}],
  ['hornero', { wings: 'stowed' }],
  ['hornero', { wings: 'deployed' }],
  ['albatros', {}],
  ['albatros', { tankSlots: [0, 1, 2, 3, 6, 7, 10] }],
  ['albatros', { tankSlots: [] }],
];
const name = (m: ShipModel, st: ServiceState) => `${m}${st.wings ? ` (alas ${st.wings === 'stowed' ? 'plegadas' : 'desplegadas'})` : ''}${st.tankSlots ? ` (${st.tankSlots.length} desmontables)` : ''}`;

test('cada tanque presente tiene al menos un puerto de carga de su fluido', () => {
  for (const [m, st] of STATES) {
    const si = serviceInterface(m, st), present = new Set(st.tankSlots ?? ALB.TANK_ORDER.map((_, i) => i));
    for (const t of si.tanks) {
      if (t.id.startsWith('slot:') && !present.has(Number(t.id.slice(5)))) continue;
      const ps = si.ports.filter(p => p.tank === t.id);
      assert.ok(ps.length > 0, `${name(m, st)}: el tanque ${t.label} no tiene puerto`);
      for (const p of ps) assert.equal(p.fluid, t.fluid, `${name(m, st)}: ${p.id} es de otro fluido`);
    }
    for (const p of si.ports) assert.ok(si.tanks.some(t => t.id === p.tank), `${p.id}: tanque desconocido`);
  }
});

test('los puertos tienen normal unitaria y la cara fuera de toda zona prohibida ajena', () => {
  for (const [m, st] of STATES) {
    const si = serviceInterface(m, st);
    for (const p of si.ports) {
      assert.ok(Math.abs(Math.hypot(...p.n) - 1) < 1e-9, `${p.id}: normal`);
      for (const k of si.keepOut) if (k.owner !== p.tank) assert.ok(keepOutDistance(k, p.p) > 0, `${name(m, st)}: la cara de ${p.id} queda dentro de «${k.tag}»`);
    }
  }
});

test(`el corredor de aproximación de cada puerto queda a más de ${CLEARANCE} m de todo`, () => {
  const report: string[] = [];
  for (const [m, st] of STATES) {
    const si: ServiceInterface = serviceInterface(m, st);
    for (const p of si.ports) {
      const c = corridorClearance(p, si.keepOut);
      report.push(`${name(m, st)} ${p.id}: ${c.clearance.toFixed(2)} m (${c.tag})`);
      assert.ok(c.clearance >= CLEARANCE, `${name(m, st)}: el corredor de ${p.id} pasa a ${c.clearance.toFixed(2)} m de «${c.tag}»`);
    }
  }
  if (process.env.STAR_VERBOSE) console.log(report.join('\n'));
});

test('el agarre de los desmontables está donde lo busca el brazo del depósito (ALB.GRIP_X, ALB.GRIP_R)', () => {
  for (const g of serviceInterface('albatros').ports.filter(p => p.kind === 'grip')) {
    assert.equal(g.p[0], ALB.GRIP_X);
    assert.ok(Math.abs(Math.hypot(g.p[1], g.p[2]) - ALB.GRIP_R) < 1e-9);
  }
});

test('el control detecta un corredor bloqueado (puerto del central girado hacia un ala de radiadores)', () => {
  const si = serviceInterface('albatros'), p = si.ports.find(q => q.id === 'core:lh2')!;
  const bad = { ...p, p: [20, 0, 2.6] as const, n: [0, 0, 1] as const };
  const c = corridorClearance(bad, si.keepOut);
  assert.ok(c.clearance < 0 && c.tag === 'ala fija de radiadores', `${c.clearance} ${c.tag}`);
});

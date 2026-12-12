// Conocimiento previo de la tripulación al partir. Se GENERA una sola vez desde la verdad con errores
// representativos de cada fuente (catálogo local, catálogo estelar, velocidad radial remota, mensaje de la Petrel).
import { KnowledgeBase, SOL_EPHEMERIS } from '../nav/knowledge.ts';
import type { Universe } from '../universe/universe.ts';
import { stateAt, elementsFromState, propagate } from '../physics/kepler.ts';
import { v3, add, scale, sub, len, norm, cross, anyPerp } from '../core/vec3.ts';
import { qRotate } from '../core/quat.ts';
import { G, M_JUP, DAY, YEAR, DEG, LY, C } from '../core/units.ts';
import type { Rng } from '../core/rng.ts';
import { DEST_STAR_MASS_PRIOR, PETREL_LAST_MSG_EMIT, PETREL_LAST_MSG_RECV, PETREL_REPORTED, REMOTE_RV, LIGHT_TIME_DEST } from '../universe/scenario.ts';
import { stellarFromSpectral } from '../universe/stellar.ts';

export function buildPriors(u: Universe, rng: Rng): KnowledgeBase {
  const kb = new KnowledgeBase();
  // ── Sistema propio: relevado durante décadas ──
  const home = u.sys('hr7703');
  // GM del sistema propio: décadas de telemetría por radar → precisión de efemérides (~10⁻⁷).
  // Hace falta: el nivel Φ ≈ −8·10⁸ J/kg y el pozo de Ceniza en la ventana de salida vale sólo ~10⁵ J/kg.
  kb.starMass.set('hr7703', { v: home.star.mass * (1 + rng.gauss(0, 1e-7)), s: home.star.mass * 2e-7 });
  kb.planeNormal.set('hr7703', qRotate(home.def.plane, v3(0, 0, 1)));
  for (const b of home.order) {
    const tr = kb.addTrack({ id: b.id, name: b.name, kind: b.kind, parent: b.parent, systemId: 'hr7703', provenance: b.kind === 'star' ? 'Catálogo estelar' : 'Catálogo local de Umbral (décadas de observación)' });
    tr.radius = { v: b.radius, s: b.radius * 0.002 };
    if (b.mass > 1e18) tr.mass = { v: b.mass * (1 + rng.gauss(0, 1e-5)), s: b.mass * 2e-5 };
    tr.status = 'observado'; tr.lastEmit = -600; tr.lastRecv = -500; tr.nObs = 1000;
    if (b.elements && b.parent) {
      const s = stateAt(b.elements, 0);
      const r = qRotate(home.def.plane, s.r), vv = qRotate(home.def.plane, s.v);
      const sr = b.kind === 'station' ? 5 : 2_000;
      kb.initOrbit(b.id, { r: add(r, v3(rng.gauss(0, sr), rng.gauss(0, sr), rng.gauss(0, sr))), v: vv }, 0, sr, b.kind === 'station' ? 0.005 : 0.01);
      tr.status = 'observado';
    }
    tr.facts.push({ key: 'origen', label: 'Procedencia', value: b.provenance === 'catalogo' ? 'Catálogo (SIMBAD vía Imperial)' : 'Generado por el juego (ficticio)', source: b.provenance === 'catalogo' ? 'catalogo' : 'inferido', tEmit: 0, tRecv: 0 });
  }

  // ── Destino: GJ 784 ──
  const dest = u.sys('gj784');
  const sp = stellarFromSpectral('M0V');
  const starTr = kb.addTrack({ id: 'gj784', name: 'GJ 784', kind: 'star', parent: null, systemId: 'gj784', provenance: 'Catálogo (SIMBAD vía Imperial): HD 191849, M0V' });
  starTr.status = 'observado';
  starTr.lastEmit = -LIGHT_TIME_DEST - 0.05 * YEAR; starTr.lastRecv = -0.05 * YEAR;
  starTr.radius = { v: sp.radius, s: sp.radius * 0.1 };
  kb.starMass.set('gj784', { v: DEST_STAR_MASS_PRIOR, s: DEST_STAR_MASS_PRIOR * 0.1 });
  starTr.facts.push(
    { key: 'tipo', label: 'Tipo espectral', value: 'M0V (enana roja)', source: 'catalogo', tEmit: starTr.lastEmit, tRecv: starTr.lastRecv },
    { key: 'masa', label: 'Masa (por tipo espectral)', value: '0,60 ± 0,06 M☉', source: 'inferido', tEmit: starTr.lastEmit, tRecv: starTr.lastRecv, note: 'Relación masa–espectro de secuencia principal; ±10 %.' },
    { key: 'dist', label: 'Distancia a Umbral', value: '3,22 ly (luz de hace 3,22 años)', source: 'catalogo', tEmit: starTr.lastEmit, tRecv: starTr.lastRecv },
    { key: 'act', label: 'Actividad', value: 'Fulguraciones moderadas (curva de luz de Umbral)', source: 'remoto', tEmit: starTr.lastEmit, tRecv: starTr.lastRecv },
  );

  // Cierzo: velocidad radial remota → región inferida (período, m·sen i), fase de hace 3,6 años, plano desconocido
  const cz = dest.byId.get('cierzo')!;
  const tObs = -REMOTE_RV.lastObsAge - LIGHT_TIME_DEST;
  const czState = dest.stateOf('cierzo', tObs);
  const nrmTrue = qRotate(dest.def.plane, v3(0, 0, 1));
  const muPrior = G * DEST_STAR_MASS_PRIOR;
  const Ptrue = 2 * Math.PI * Math.sqrt(cz.elements!.a ** 3 / cz.elements!.mu);
  const Pmeas = Ptrue + rng.gauss(0, REMOTE_RV.periodSigmaDays * DAY);
  const aInf = Math.cbrt(muPrior * (Pmeas / (2 * Math.PI)) ** 2);
  const e1 = norm(cross(nrmTrue, Math.abs(nrmTrue.z) < 0.9 ? v3(0, 0, 1) : v3(1, 0, 0)));
  const e2 = cross(nrmTrue, e1);
  void e2;
  const czTr = kb.addTrack({ id: 'cierzo', name: 'Cierzo (GJ 784 b)', kind: 'planet', parent: 'gj784', systemId: 'gj784', provenance: 'Velocidad radial remota (Umbral) + informe Petrel' });
  // longitud verdadera en el plano supuesto: el plano real no se conoce; usamos el plano del cielo como supuesto
  kb.planeNormal.set('gj784', norm(add(nrmTrue, v3(rng.gauss(0, 0.35), rng.gauss(0, 0.35), rng.gauss(0, 0.35)))));
  const nrmAssumed = kb.planeNormal.get('gj784')!;
  const a1 = anyPerp(nrmAssumed);
  const a2 = cross(nrmAssumed, a1);
  // proyección de la posición verdadera en el plano supuesto + error de fase
  const lonTrue = Math.atan2(czState.r.x * a2.x + czState.r.y * a2.y + czState.r.z * a2.z, czState.r.x * a1.x + czState.r.y * a1.y + czState.r.z * a1.z);
  // anyPerp en knowledge.ts usa la misma construcción que a1
  czTr.inferred = {
    a: aInf, aSig: aInf * 0.035, lon0: lonTrue + rng.gauss(0, REMOTE_RV.phaseSigmaDeg * DEG) * 0.6, lonSig: REMOTE_RV.phaseSigmaDeg * DEG,
    n: 2 * Math.PI / Pmeas, nSig: (2 * Math.PI / Pmeas) * (REMOTE_RV.periodSigmaDays * DAY / Pmeas), epoch: tObs, planeKnown: false,
    note: 'Velocidad radial: período y m·sen i; inclinación y nodo desconocidos.',
  };
  czTr.status = 'inferido';
  czTr.mass = { v: 0.33 * M_JUP, s: 0.03 * M_JUP };
  czTr.radius = { v: 0.85 * 69.9e6, s: 0.1 * 69.9e6 };
  czTr.lastEmit = tObs; czTr.lastRecv = -REMOTE_RV.lastObsAge;
  czTr.facts.push(
    { key: 'rv', label: 'Período (VR)', value: `${(Pmeas / DAY).toFixed(1)} ± ${REMOTE_RV.periodSigmaDays} d`, source: 'remoto', tEmit: tObs, tRecv: czTr.lastRecv },
    { key: 'msini', label: 'm·sen i (VR)', value: '0,31 ± 0,05 M♃', source: 'remoto', tEmit: tObs, tRecv: czTr.lastRecv },
    { key: 'masa', label: 'Masa (Petrel, por órbitas de lunas)', value: '0,33 ± 0,03 M♃', source: 'petrel', tEmit: PETREL_LAST_MSG_EMIT, tRecv: PETREL_LAST_MSG_RECV },
    { key: 'plano', label: 'Plano orbital', value: 'desconocido (VR no da la inclinación)', source: 'inferido', tEmit: tObs, tRecv: czTr.lastRecv },
  );

  // Lunas según el último mensaje de la Petrel (estado relativo a Cierzo con error, época de emisión)
  for (const id of ['ambar', 'plomo']) {
    const b = dest.byId.get(id)!;
    const s = stateAt(b.elements!, PETREL_LAST_MSG_EMIT);
    const r = qRotate(dest.def.plane, s.r), vv = qRotate(dest.def.plane, s.v);
    const sr = 600e3, sv = 0.6;
    const tr = kb.addTrack({ id, name: b.name, kind: 'moon', parent: 'cierzo', systemId: 'gj784', provenance: 'Último mensaje de la Petrel (hace 3,4 años)' });
    kb.initOrbit(id, { r: add(r, v3(rng.gauss(0, sr), rng.gauss(0, sr), rng.gauss(0, sr))), v: add(vv, v3(rng.gauss(0, sv), rng.gauss(0, sv), rng.gauss(0, sv))) }, PETREL_LAST_MSG_EMIT, sr, sv);
    tr.status = 'inferido';
    tr.nominalA = b.elements!.a * (1 + rng.gauss(0, 0.02));
    tr.planeN = norm(add(norm(cross(r, vv)), v3(rng.gauss(0, 0.01), rng.gauss(0, 0.01), rng.gauss(0, 0.01))));
    tr.radius = { v: b.radius * (1 + rng.gauss(0, 0.03)), s: b.radius * 0.05 };
    tr.mass = { v: b.mass * (1 + rng.gauss(0, 0.15)), s: b.mass * 0.2 };
    tr.lastEmit = PETREL_LAST_MSG_EMIT; tr.lastRecv = PETREL_LAST_MSG_RECV;
    tr.facts.push({ key: 'petrel', label: 'Informe Petrel', value: id === 'ambar' ? '“Emisión térmica inexplicable en el polo sur.”' : 'Luna helada oscura, órbita externa a Ámbar.', source: 'petrel', tEmit: PETREL_LAST_MSG_EMIT, tRecv: PETREL_LAST_MSG_RECV });
  }

  // La Petrel: sus propios elementos reportados (antes de los encuentros con Ámbar que la perturbaron)
  {
    const R = PETREL_REPORTED;
    const muC = G * dest.byId.get('cierzo')!.mass;
    const el = { a: R.a, e: R.e, i: R.i * DEG, raan: R.raan * DEG, argp: R.argp * DEG, M0: R.M0atEmit, epoch: PETREL_LAST_MSG_EMIT, mu: muC };
    const s = stateAt(el, PETREL_LAST_MSG_EMIT);
    const tr = kb.addTrack({ id: 'petrel', name: 'Petrel (sonda)', kind: 'probe', parent: 'cierzo', systemId: 'gj784', provenance: 'Telemetría de la propia sonda (último mensaje)' });
    kb.initOrbit('petrel', { r: qRotate(dest.def.plane, s.r), v: qRotate(dest.def.plane, s.v) }, PETREL_LAST_MSG_EMIT, 2_000e3, 5);
    tr.status = 'inferido';
    tr.radius = { v: 2.5, s: 0.1 };
    tr.lastEmit = PETREL_LAST_MSG_EMIT; tr.lastRecv = PETREL_LAST_MSG_RECV;
    tr.facts.push(
      { key: 'msg', label: 'Último mensaje', value: '“Inicio inmersión a través de la pluma de Ámbar para muestreo directo.”', source: 'petrel', tEmit: PETREL_LAST_MSG_EMIT, tRecv: PETREL_LAST_MSG_RECV },
      { key: 'rtg', label: 'Fuente de energía', value: 'RTG de 2,2 kW térmicos (debería seguir tibio)', source: 'petrel', tEmit: 0, tRecv: 0 },
    );
  }
  void elementsFromState; void propagate; void sub; void len; void scale; void LY; void C;
  kb.invalidatePredictions();
  return kb;
}

/**
 * Conocimiento de una estrella del catálogo a la que todavía no fue nadie: sólo lo que da el catálogo (posición y tipo
 * espectral) y la luz que llega de ella, de hace tantos años como años luz la separan. Masa y radio por la relación de
 * secuencia principal, con su incertidumbre; el plano de sus planetas y los planetas mismos se desconocen (se
 * descubren al llegar). Se agrega al elegirla como escala o destino de un viaje.
 */
export function addCatalogPriors(kb: KnowledgeBase, u: Universe, sid: string, t: number, fromSid: string) {
  if (sid === 'sol') addSolEphemerides(kb, u, t);
  if (kb.starMass.has(sid)) return;
  const sys = u.sys(sid), st = u.catalogStarOf(sid);
  const sp = stellarFromSpectral(st?.spec ?? sys.star.spectral ?? '');
  const from = u.systems.get(fromSid)?.def.galPos ?? sys.def.galPos;
  const g = sys.def.galPos, dLy = Math.hypot(g.x - from.x, g.y - from.y, g.z - from.z);
  const tr = kb.addTrack({ id: sid, name: sys.def.name, kind: 'star', parent: null, systemId: sid, provenance: `Catálogo (SIMBAD vía Imperial): ${st?.name ?? sys.def.name}, ${st?.spec ?? '?'}` });
  tr.status = 'observado';
  tr.lastRecv = t; tr.lastEmit = t - dLy * YEAR;
  tr.radius = { v: sp.radius, s: sp.radius * 0.15 };
  kb.starMass.set(sid, { v: sp.mass, s: sp.mass * sp.massSigmaFrac });
  if (!kb.planeNormal.has(sid)) kb.planeNormal.set(sid, v3(0, 0, 1));   // desconocido: se supone el plano galáctico hasta observar planetas
  tr.facts.push(
    { key: 'tipo', label: 'Tipo espectral', value: `${st?.spec ?? '?'} (${sp.label})`, source: 'catalogo', tEmit: tr.lastEmit, tRecv: t },
    { key: 'masa', label: 'Masa (por tipo espectral)', value: `${(sp.mass / 1.98847e30).toFixed(2)} ± ${(sp.mass * sp.massSigmaFrac / 1.98847e30).toFixed(2)} M☉`, source: 'inferido', tEmit: tr.lastEmit, tRecv: t, note: 'Relación masa–espectro; se mide al salir del pliegue.' },
    { key: 'dist', label: 'Distancia', value: `${dLy.toFixed(2)} ly (luz de hace ${dLy.toFixed(1)} años)`, source: 'catalogo', tEmit: tr.lastEmit, tRecv: t },
    { key: 'planetas', label: 'Planetas', value: st?.pl?.length ? `${st.pl.length} catalogados (órbitas desconocidas)` : 'ninguno registrado', source: 'catalogo', tEmit: tr.lastEmit, tRecv: t },
  );
  kb.invalidatePredictions();
}

/**
 * El sistema solar es el de la humanidad: sus planetas tienen efemérides precisas (las mismas tablas de siempre,
 * propagadas). Se conocen sus órbitas, masas y radios desde antes de partir, así que se pueden elegir como destino
 * de un viaje (por ejemplo, «Sol → órbita de la Tierra») sin descubrirlos al llegar. El sistema se genera aparte.
 */
export function addSolEphemerides(kb: KnowledgeBase, u: Universe, t: number) {
  const sid = u.ensureCatalogSystem('sol');
  if (!sid) return;   // sólo agrega lo que falta (partidas de antes: sin las lunas de los planetas, o sin el sistema solar)
  const sys = u.sys(sid);
  kb.starMass.set(sid, { v: sys.star.mass, s: sys.star.mass * 1e-6 });
  kb.planeNormal.set(sid, qRotate(sys.def.plane, v3(0, 0, 1)));
  if (!kb.tracks.has(sid)) {
    const st = kb.addTrack({ id: sid, name: 'Sol', kind: 'star', parent: null, systemId: sid, provenance: 'Catálogo estelar · el Sol' });
    st.status = 'observado'; st.radius = { v: sys.star.radius, s: sys.star.radius * 1e-4 };
  }
  for (const b of sys.order) {
    if (b.kind === 'star' || !b.elements || !b.parent || kb.tracks.has(b.id)) continue;
    const tr = kb.addTrack({ id: b.id, name: b.name, kind: b.kind, parent: b.parent, systemId: sid, provenance: SOL_EPHEMERIS });
    const s0 = stateAt(b.elements, t);
    kb.initOrbit(b.id, { r: qRotate(sys.def.plane, s0.r), v: qRotate(sys.def.plane, s0.v) }, t, 200, 0.001);
    tr.status = 'observado'; tr.nObs = 1000;
    tr.radius = { v: b.radius, s: b.radius * 1e-4 };
    tr.mass = { v: b.mass, s: b.mass * 1e-6 };
    tr.facts.push({ key: 'origen', label: 'Procedencia', value: 'Efemérides del sistema solar (órbitas, masas y radios conocidos)', source: 'catalogo', tEmit: t, tRecv: t });
  }
  // depósitos en los puntos de Lagrange: conocidos por su baliza (posición respecto del par planeta–luna)
  for (const b of sys.order) {
    if (!b.lagrange || kb.tracks.has(b.id)) continue;
    const tr = kb.addTrack({ id: b.id, name: b.name, kind: b.kind, parent: b.parent, systemId: sid, provenance: 'Depósito de combustible con baliza (escenario)' });
    tr.lagrange = { ...b.lagrange };
    tr.status = 'observado'; tr.nObs = 1000;
    tr.radius = { v: b.radius, s: 1 };
    tr.facts.push({ key: 'origen', label: 'Procedencia', value: `Depósito en el punto L${b.lagrange.point} (baliza de radio)`, source: 'catalogo', tEmit: t, tRecv: t });
  }
  kb.invalidatePredictions();
}

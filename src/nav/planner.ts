// MODELO: predicción de trayectorias, maniobras y planificación de pliegues usando SÓLO la base de conocimiento.
import type { Vec3 } from '../core/vec3.ts';
import { v3, add, sub, scale, len, norm, cross, dot } from '../core/vec3.ts';
import type { KnowledgeBase, Track } from './knowledge.ts';
import { G, LY, G_GALACTIC, C } from '../core/units.ts';
import { dopri5Integrate } from '../physics/integrators.ts';
import type { Deriv } from '../physics/integrators.ts';
import { orbitSummary, propagate } from '../physics/kepler.ts';
import { lambert } from '../physics/lambert.ts';
import { WARP } from '../ship/config.ts';
import { exitSigma, transitTime, holdPower, holdBudget, isoOnRay } from '../ship/warp.ts';

export interface ModelBody { id: string; name: string; mu: number; muSig: number; p: Vec3; v: Vec3; r: number; sigma: number; kind: string }

export interface NavSystemInfo { id: string; galPos: Vec3; name: string }

/** Cuerpos masivos del modelo en t (estrella + pistas con masa estimada). */
/** `sigma` = false: sin la incertidumbre (sigma = 0), con las mismas posiciones y siete veces menos cuentas. */
export function modelBodies(kb: KnowledgeBase, sid: string, t: number, sigma = true): ModelBody[] {
  const out: ModelBody[] = [];
  for (const tr of kb.tracks.values()) {
    if (tr.systemId !== sid) continue;
    let mu = 0, muSig = 0;
    if (tr.kind === 'star') { const m = kb.starMass.get(sid); if (!m) continue; mu = G * m.v; muSig = G * m.s; }
    else if (tr.mass && tr.mass.v > 1e18) { mu = G * tr.mass.v; muSig = G * tr.mass.s; }
    else continue;
    const p = sigma ? kb.predict(tr.id, t) : kb.predictRV(tr.id, t);
    if (!p) continue;
    out.push({ id: tr.id, name: tr.name, mu, muSig, p: p.r, v: p.v, r: tr.radius?.v ?? 1e3, sigma: 'sigma' in p ? p.sigma as number : 0, kind: tr.kind });
  }
  return out;
}

export function modelPhi(kb: KnowledgeBase, sys: NavSystemInfo, x: Vec3, t: number, bodies?: ModelBody[]): number {
  const bs = bodies ?? modelBodies(kb, sys.id, t);
  let phi = -G_GALACTIC * (sys.galPos.x * LY + x.x);
  for (const b of bs) phi -= b.mu / len(sub(x, b.p));
  return phi;
}

export function modelTau(bodies: ModelBody[], x: Vec3): number {
  let tau = 0;
  for (const b of bodies) { const r = len(sub(x, b.p)); tau += (2 * b.mu) / (r * r * r); }
  return tau;
}

/** Esfera de influencia en el modelo (Laplace) — requiere padre y masa estimados. */
export function modelSoi(kb: KnowledgeBase, tr: Track, t: number): number {
  if (!tr.parent || !tr.mass) return Infinity;
  const par = kb.tracks.get(tr.parent)!;
  const mPar = par.kind === 'star' ? kb.starMass.get(tr.systemId)?.v ?? 1 : par.mass?.v ?? 1;
  const p = kb.predictRV(tr.id, t), pp = kb.predictRV(par.id, t);
  if (!p || !pp) return Infinity;
  const a = len(sub(p.r, pp.r));
  return a * Math.pow(tr.mass.v / mPar, 0.4);
}

/** Cuerpo de referencia según el modelo. */
/**
 * Referencia para planificar un encuentro con `tgt`: la de la esfera de influencia donde está la nave, salvo para un
 * depósito en un punto de Lagrange, que se planifica siempre alrededor de su primario (el L1 Tierra–Luna queda apenas
 * dentro de la esfera de la Luna, pero su movimiento lo manda la Tierra).
 */
export function targetReference(kb: KnowledgeBase, sid: string, tgt: Track, x: Vec3, t: number): { id: string; name: string; p: Vec3; v: Vec3; mu: number } {
  if (tgt.lagrange && tgt.parent) {
    const tr = kb.tracks.get(tgt.parent), p = kb.predict(tgt.parent, t);
    if (tr && p) return { id: tr.id, name: tr.name, p: p.r, v: p.v, mu: tr.kind === 'star' ? G * (kb.starMass.get(sid)?.v ?? 0) : G * (tr.mass?.v ?? 0) };
  }
  return modelReference(kb, sid, x, t);
}

export function modelReference(kb: KnowledgeBase, sid: string, x: Vec3, t: number): { id: string; name: string; p: Vec3; v: Vec3; mu: number } {
  // La misma referencia se pide varias veces por cuadro (simulación, HUD, piloto IA, consolas). El resultado se guarda
  // en la base de conocimiento y se devuelve copiado: nadie puede cambiar la caché, y se invalida con las predicciones.
  const key = `${sid}|${t}|${x.x},${x.y},${x.z}`;
  const hit = kb.refCache.get(key);
  if (hit) return { ...hit, p: { ...hit.p }, v: { ...hit.v } };
  const star = [...kb.tracks.values()].find(tr => tr.systemId === sid && tr.kind === 'star')!;
  let best = { id: star.id, name: star.name, p: v3(), v: v3(), mu: G * (kb.starMass.get(sid)?.v ?? 0) };
  let parent = star.id;
  for (let depth = 0; depth < 3; depth++) {
    let found: Track | null = null;
    for (const tr of kb.tracks.values()) {
      if (tr.systemId !== sid || tr.parent !== parent || !tr.mass || tr.mass.v < 1e18) continue;
      const p = kb.predictRV(tr.id, t);
      if (!p) continue;
      if (len(sub(x, p.r)) < modelSoi(kb, tr, t)) { found = tr; best = { id: tr.id, name: tr.name, p: p.r, v: p.v, mu: G * tr.mass.v }; break; }
    }
    if (!found) break;
    parent = found.id;
  }
  if (kb.refCache.size > 2000) kb.refCache.clear();
  kb.refCache.set(key, best);
  return { ...best, p: { ...best.p }, v: { ...best.v } };
}

// ── Predicción de trayectoria ─────────────────────────────────────────────────────
export interface Maneuver {
  id: number; t: number; dv: Vec3; frame: 'orbital'; refId: string; // dv = (prógrado, normal, radial)
  auto?: boolean;          // el asistente la arma solo cuando se acerca
  matchTarget?: string;    // al armarla, recalcular dv para igualar la velocidad de este objetivo en t
  armed?: boolean;
}

export interface TrajPoint { t: number; r: Vec3 }
export interface TrajEvent { t: number; kind: 'impacto' | 'periapsis' | 'maniobra' | 'aproximacion' | 'soi'; text: string; r: Vec3; bodyId?: string; value?: number }

/** Convierte un Δv orbital (prógrado, normal, radial hacia afuera) a inercial. */
export function orbitalToInertial(dvo: Vec3, rRel: Vec3, vRel: Vec3): Vec3 {
  const pro = norm(vRel);
  const nrm = norm(cross(rRel, vRel));
  const rad = cross(pro, nrm); // apunta aproximadamente hacia afuera (+ = radial afuera)
  return add(add(scale(pro, dvo.x), scale(nrm, dvo.y)), scale(rad, dvo.z));
}

export function predictTrajectory(kb: KnowledgeBase, sid: string, r0: Vec3, v0: Vec3, t0: number, duration: number, maneuvers: Maneuver[], opts: { samples?: number; targetId?: string } = {}) {
  const pts: TrajPoint[] = [{ t: t0, r: r0 }];
  const events: TrajEvent[] = [];
  const samples = opts.samples ?? 400;
  let y: Float64Array = Float64Array.from([r0.x, r0.y, r0.z, v0.x, v0.y, v0.z]);
  let t = t0;
  const dtS = duration / samples;
  const mans = maneuvers.filter(m => m.t >= t0 && m.t <= t0 + duration).sort((a, b) => a.t - b.t);
  let bodiesCache: { t: number; b: ModelBody[] } = { t: NaN, b: [] };
  const getBodies = (tt: number) => {
    // (escrito como «no está cerca» para que el NaN inicial también cargue los cuerpos: con «> umbral» el caché no se
    // llenaba nunca y el pronóstico salía sin gravedad, en línea recta)
    if (!(Math.abs(tt - bodiesCache.t) <= Math.max(30, dtS * 0.25))) bodiesCache = { t: tt, b: modelBodies(kb, sid, tt, false) };   // el pronóstico no usa la σ
    return bodiesCache.b;
  };
  // entre dos lecturas del modelo (hasta 30 s), cada cuerpo avanza con su velocidad: sin eso, la Tierra saltaba ≈ 900 km
  // de una lectura a la siguiente y una órbita baja se deshacía en el pronóstico
  const f: Deriv = (tt, yy, out) => {
    const bs = getBodies(tt), dt = tt - bodiesCache.t;
    let ax = 0, ay = 0, az = 0;
    for (const b of bs) {
      const dx = b.p.x + b.v.x * dt - yy[0], dy = b.p.y + b.v.y * dt - yy[1], dz = b.p.z + b.v.z * dt - yy[2];
      const r2 = dx * dx + dy * dy + dz * dz, rr = Math.sqrt(r2), k = b.mu / (r2 * rr);
      ax += dx * k; ay += dy * k; az += dz * k;
    }
    out[0] = yy[3]; out[1] = yy[4]; out[2] = yy[5]; out[3] = ax; out[4] = ay; out[5] = az;
  };
  let h = Math.min(60, dtS);
  let prevD: Record<string, number> = {};
  let prevDd: Record<string, number> = {};
  let closestTarget = { d: Infinity, t: 0, r: v3() };
  for (let i = 1; i <= samples; i++) {
    const t1 = t0 + i * dtS;
    while (mans.length && mans[0].t <= t1) {
      const m = mans.shift()!;
      const res = dopri5Integrate(f, t, y, m.t, { atol: 1, rtol: 1e-9, hInit: h, hMax: dtS });
      y = res.y; t = m.t; h = res.h;
      const ref = kb.predict(m.refId, t) ?? { r: v3(), v: v3() };
      const rr = sub(v3(y[0], y[1], y[2]), ref.r), vr = sub(v3(y[3], y[4], y[5]), ref.v);
      const dv = orbitalToInertial(m.dv, rr, vr);
      y[3] += dv.x; y[4] += dv.y; y[5] += dv.z;
      events.push({ t, kind: 'maniobra', text: `Maniobra Δv ${len(m.dv).toFixed(1)} m/s`, r: v3(y[0], y[1], y[2]) });
    }
    const res = dopri5Integrate(f, t, y, t1, { atol: 1, rtol: 1e-9, hInit: h, hMax: dtS, maxSteps: 4000 });
    y = res.y; t = t1; h = res.h;
    const r = v3(y[0], y[1], y[2]);
    pts.push({ t, r });
    for (const b of getBodies(t)) {
      const d = len(sub(r, add(b.p, scale(b.v, t - bodiesCache.t))));
      if (d < b.r) { events.push({ t, kind: 'impacto', text: `Impacto previsto con ${b.name}`, r, bodyId: b.id }); return { pts, events, closestTarget }; }
      const pd = prevD[b.id];
      if (pd !== undefined && prevDd[b.id] !== undefined && prevDd[b.id] < 0 && d - pd >= 0 && b.kind !== 'star') {
        events.push({ t, kind: 'periapsis', text: `Máx. acercamiento a ${b.name}`, r, bodyId: b.id, value: pd - b.r });
      }
      if (pd !== undefined) prevDd[b.id] = d - pd;
      prevD[b.id] = d;
    }
    if (opts.targetId) {
      const tp = kb.predict(opts.targetId, t);
      if (tp) { const d = len(sub(r, tp.r)); if (d < closestTarget.d) closestTarget = { d, t, r }; }
    }
  }
  return { pts, events, closestTarget, final: { r: v3(y[0], y[1], y[2]), v: v3(y[3], y[4], y[5]) } };
}

/** Elementos de la órbita de la nave respecto del cuerpo de referencia del modelo. */
export function shipOrbit(kb: KnowledgeBase, sid: string, r: Vec3, v: Vec3, t: number) {
  const ref = modelReference(kb, sid, r, t);
  const rr = sub(r, ref.p), vr = sub(v, ref.v);
  return { ref, rRel: rr, vRel: vr, sum: orbitSummary({ r: rr, v: vr }, ref.mu) };
}

// ── Planificación de pliegue ─────────────────────────────────────────────────────
export interface WarpSolution {
  ok: boolean; problems: string[]; warnings: string[];
  exit: Vec3; phiEntry: number; distance: number; tTransit: number; tArrive: number;
  sigmaDisp: number; sigmaModel: number; sigmaTotal: number;
  refName: string; refId: string; vRel: Vec3; tauExit: number;
  orbit: ReturnType<typeof orbitSummary> | null;
  energy: number; holdP: number; heatEstimate: number;
}

/**
 * Resuelve el punto de salida sobre la superficie isopotencial del destino a lo largo de un rayo desde un cuerpo,
 * con el modelo actual. dir: dirección en el marco del sistema destino.
 */
export function solveWarp(kb: KnowledgeBase, from: NavSystemInfo, shipR: Vec3, shipV: Vec3, tDep: number,
  dest: NavSystemInfo, centerId: string, dir: Vec3, vEffC: number, shipMassKg: number, reservePlanned: boolean): WarpSolution {
  const problems: string[] = [];
  const bFrom = modelBodies(kb, from.id, tDep);
  const phiEntry = modelPhi(kb, from, shipR, tDep, bFrom);
  const refDep = modelReference(kb, from.id, shipR, tDep);
  const vRel = sub(shipV, refDep.v);
  const sameSys = from.id === dest.id;
  // primera estimación del tiempo de llegada
  const galA = add(scale(from.galPos, LY), shipR);
  const centerPred0 = kb.predict(centerId, tDep);
  if (!centerPred0) return failed('El cuerpo elegido no tiene posición en el modelo.');
  let tArr = tDep + WARP.formationTime + len(sub(add(scale(dest.galPos, LY), centerPred0.r), galA)) / (vEffC * C);
  let exit = v3();
  for (let it = 0; it < 3; it++) {
    const bodies = modelBodies(kb, dest.id, tArr);
    const cp = kb.predict(centerId, tArr);
    if (!cp) return failed('Sin predicción del cuerpo central.');
    const cb = bodies.find(b => b.id === centerId);
    // primero el primer cruce fuera de la zona de marea del cuerpo; si no hay, el más cercano (se informa como problema)
    const rTidal = cb ? Math.cbrt((2 * cb.mu) / WARP.tauMax) * 1.02 : 1e7;
    const rMin = cb ? Math.max(cb.r * 1.5, rTidal * 0.5) : 1e7;
    const phiF = (x: Vec3) => modelPhi(kb, dest, x, tArr, bodies);
    const r = isoOnRay(phiF, cp.r, dir, phiEntry, Math.max(rMin, rTidal), 2e13) ?? isoOnRay(phiF, cp.r, dir, phiEntry, rMin, 2e13);
    if (r === null) return failed('El nivel de partida no corta ese rayo en el destino (cambiá la dirección o el nivel).');
    exit = add(cp.r, scale(norm(dir), r));
    const D = len(sub(add(scale(dest.galPos, LY), exit), galA));
    tArr = tDep + WARP.formationTime + transitTime(D, vEffC);
  }
  const bodies = modelBodies(kb, dest.id, tArr);
  const D = len(sub(add(scale(dest.galPos, LY), exit), galA));
  if (D > WARP.maxRangeLy * LY) problems.push('Tramo mayor que el alcance del campo.');
  if (D < WARP.minRange) problems.push('Tramo demasiado corto.');
  const tau = modelTau(bodies, exit);
  if (tau >= WARP.tauMax) problems.push(`La salida cae en zona de marea (τ = ${tau.toExponential(1)}).`);
  const ref = modelReference(kb, dest.id, exit, tArr);
  const orbit = ref.mu > 0 ? orbitSummary({ r: sub(exit, ref.p), v: vRel }, ref.mu) : null;
  const warnings: string[] = [];
  if (orbit && orbit.rp < (bodies.find(b => b.id === ref.id)?.r ?? 0) * 1.05) {
    const aImp = (len(sub(exit, ref.p)) + orbit.rp) / 2;
    const tImp = Math.PI * Math.sqrt(Math.max(aImp, 1) ** 3 / ref.mu);
    const msg = `La órbita de llegada cae hacia ${ref.name} (impacto en ~${(tImp / 86400).toFixed(1)} d si no maniobrás).`;
    if (tImp < 2 * 86400) problems.push(msg); else warnings.push(msg);
  }
  const sigmaDisp = exitSigma(D, vEffC);
  // error del modelo: masa de la estrella (desliza radialmente) + posición del cuerpo central
  const star = bodies.find(b => b.kind === 'star');
  const rStar = len(exit);
  const radialFromMass = star && star.mu > 0 ? rStar * (star.muSig / star.mu) : 0;
  const cpS = kb.predict(centerId, tArr)?.sigma ?? 0;
  const sigmaModel = Math.hypot(radialFromMass, cpS, kb.ship.sigR * (sameSys ? 1 : 0));
  const tT = transitTime(D, vEffC);
  const holdP = holdPower(vEffC);
  const energy = WARP.formationEnergy + Math.max(0, holdP - holdBudget()) * tT + (reservePlanned ? WARP.formationEnergy : 0);
  const heatEstimate = holdP * tT; // calor de sostén que debe rechazar el circuito primario
  void shipMassKg;
  return {
    ok: problems.length === 0, problems, warnings, exit, phiEntry, distance: D, tTransit: tT, tArrive: tArr,
    sigmaDisp, sigmaModel, sigmaTotal: Math.hypot(sigmaDisp, sigmaModel), refName: ref.name, refId: ref.id, vRel, tauExit: tau,
    orbit, energy, holdP, heatEstimate,
  };
  function failed(msg: string): WarpSolution {
    return { ok: false, problems: [msg], warnings: [], exit: v3(), phiEntry, distance: 0, tTransit: 0, tArrive: tDep, sigmaDisp: 0, sigmaModel: 0, sigmaTotal: 0,
      refName: '', refId: '', vRel, tauExit: 0, orbit: null, energy: 0, holdP: 0, heatEstimate: 0 };
  }
}

/** Dirección unitaria desde azimut/elevación en el marco local de un cuerpo: x̂ = opuesto a la estrella. */
export function localDir(centerPos: Vec3, azDeg: number, elDeg: number, planeNormal: Vec3): Vec3 {
  const away = len(centerPos) > 1 ? norm(centerPos) : v3(1, 0, 0);
  const nrm = norm(sub(planeNormal, scale(away, dot(planeNormal, away))));
  const side = cross(nrm, away);
  const az = azDeg * Math.PI / 180, el = elDeg * Math.PI / 180;
  return norm(add(add(scale(away, Math.cos(el) * Math.cos(az)), scale(side, Math.cos(el) * Math.sin(az))), scale(nrm, Math.sin(el))));
}

// ── Encuentro orbital (asistente) ─────────────────────────────────────────────────
export interface RendezvousPlan {
  ok: boolean; reason?: string; refId: string; refName: string;
  t1: number; dv1: Vec3; t2: number; dv2: Vec3; dvTotal: number; rpTransfer: number;
}

/** Δv inercial → (prógrado, normal, radial hacia afuera) respecto del estado relativo dado. */
export function inertialToOrbital(dv: Vec3, rRel: Vec3, vRel: Vec3): Vec3 {
  const pro = norm(vRel);
  const nrm = norm(cross(rRel, vRel));
  const rad = cross(pro, nrm);
  return v3(dot(dv, pro), dot(dv, nrm), dot(dv, rad));
}

/**
 * Transferencia de dos encendidos hacia un objetivo que orbita el mismo cuerpo que la nave (modelo kepleriano
 * alrededor del cuerpo padre del objetivo). Barre el instante del primer encendido y el tiempo de vuelo
 * y elige el menor Δv total con periastro de transferencia seguro. Devuelve Δv inerciales.
 */
/** opts.horizon: ventana del primer encendido (s; por omisión, un período del objetivo, entre 6 h y 3 días) ·
 *  opts.timeCost: penalización por duración (m/s por s; por omisión 1e-4, pensada para encuentros cercanos). */
export function planRendezvous(kb: KnowledgeBase, sid: string, targetId: string, shipR: Vec3, shipV: Vec3, t: number, opts: { horizon?: number; timeCost?: number } = {}): RendezvousPlan {
  const fail = (reason: string): RendezvousPlan => ({ ok: false, reason, refId: '', refName: '', t1: t, dv1: v3(), t2: t, dv2: v3(), dvTotal: 0, rpTransfer: 0 });
  const tgt = kb.tracks.get(targetId);
  if (!tgt || tgt.systemId !== sid || !tgt.parent) return fail('El objetivo no tiene órbita conocida en este sistema.');
  const ref = targetReference(kb, sid, tgt, shipR, t);
  if (ref.id !== tgt.parent) return fail(`La nave no está en la esfera de influencia de ${kb.tracks.get(tgt.parent)?.name ?? tgt.parent} (referencia actual: ${ref.name}).`);
  const mu = ref.mu;
  const refR = kb.tracks.get(ref.id)?.radius?.v ?? 0;
  const relAt = (id: string, tt: number) => {
    const p = kb.predict(id, tt), q = kb.predict(ref.id, tt);
    return p && q ? { r: sub(p.r, q.r), v: sub(p.v, q.v) } : null;
  };
  const tgt0 = relAt(targetId, t);
  if (!tgt0) return fail('Sin predicción del objetivo.');
  const ship0 = { r: sub(shipR, ref.p), v: sub(shipV, ref.v) };
  const hShip = cross(ship0.r, ship0.v), hT = cross(tgt0.r, tgt0.v);
  const normal = hT; // transferencia en el sentido de giro del objetivo
  void hShip;
  const aT = orbitSummary(tgt0, mu).a;
  const PT = 2 * Math.PI * Math.sqrt(Math.abs(aT) ** 3 / mu);
  const aH = (len(ship0.r) + len(tgt0.r)) / 2;
  const PH = 2 * Math.PI * Math.sqrt(aH ** 3 / mu);
  let best: RendezvousPlan | null = null;
  const tryOne = (t1: number, tof: number) => {
    const s1 = propagate(ship0, mu, t1 - t);
    const tg = relAt(targetId, t1 + tof);
    if (!tg) return;
    const sol = lambert(s1.r, tg.r, tof, mu, normal);
    if (!sol) return;
    const sum = orbitSummary({ r: s1.r, v: sol.v1 }, mu);
    // periastro sólo si se recorre durante la transferencia: aproximación conservadora
    if (sum.rp < refR * 1.15) return;
    const dv1 = sub(sol.v1, s1.v), dv2 = sub(tg.v, sol.v2);
    // penalización por duración (≈0,36 m/s por hora): irrelevante en transferencias grandes; de cerca prefiere
    // tramos cortos, donde las perturbaciones que el modelo kepleriano ignora tienen menos tiempo de actuar
    const cost = len(dv1) + len(dv2) + (opts.timeCost ?? 1e-4) * (t1 + tof - t);
    if (!best || cost < best.dvTotal) best = { ok: true, refId: ref.id, refName: ref.name, t1, dv1, t2: t1 + tof, dv2, dvTotal: cost, rpTransfer: sum.rp };
  };
  const horizon = opts.horizon ?? Math.min(Math.max(PT, 6 * 3600), 3 * 86400);
  for (let i = 0; i <= 48; i++) for (let j = 0; j <= 40; j++) tryOne(t + 600 + horizon * (i / 48), PH * (0.03 + 1.2 * (j / 40)));
  if (!best) return fail('No se encontró una transferencia segura.');
  // refinamiento local
  let b = best as RendezvousPlan;
  let st1 = horizon / 48, stof = PH * 1.2 / 40;
  for (let it = 0; it < 30; it++) {
    const c = b;
    for (const [d1, d2] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) tryOne(Math.max(t + 300, c.t1 + d1 * st1), Math.max(600, c.t2 - c.t1 + d2 * stof));
    b = best as RendezvousPlan;
    if (b === c) { st1 /= 2; stof /= 2; }
  }
  b.dvTotal = len(b.dv1) + len(b.dv2);
  return b;
}

export interface InterceptPlan { ok: boolean; reason?: string; refId: string; tBurn: number; tArrive: number; dv1: Vec3; dv2: Vec3 }

/**
 * Un solo arco de Lambert (modelo kepleriano alrededor del cuerpo de referencia): encender en tBurn para llegar en
 * tArrive al objetivo desplazado en `aim` (marco inercial). Sirve para correcciones a mitad de camino (misma llegada)
 * y para los saltos cortos de acercamiento. dv1: Δv inercial del encendido; dv2: el que iguala la velocidad al llegar.
 */
export function planIntercept(kb: KnowledgeBase, sid: string, targetId: string, shipR: Vec3, shipV: Vec3, t: number, tBurn: number, tArrive: number, aim: Vec3 = v3()): InterceptPlan {
  const fail = (reason: string): InterceptPlan => ({ ok: false, reason, refId: '', tBurn, tArrive, dv1: v3(), dv2: v3() });
  const tgt = kb.tracks.get(targetId);
  if (!tgt || tgt.systemId !== sid || !tgt.parent) return fail('El objetivo no tiene órbita conocida en este sistema.');
  const ref = targetReference(kb, sid, tgt, shipR, t);
  if (ref.id !== tgt.parent) return fail(`fuera de la esfera de influencia de ${kb.tracks.get(tgt.parent)?.name ?? tgt.parent}`);
  const p = kb.predict(targetId, tArrive), q = kb.predict(ref.id, tArrive);
  if (!p || !q || tArrive <= tBurn) return fail('Sin predicción del objetivo.');
  const s1 = propagate({ r: sub(shipR, ref.p), v: sub(shipV, ref.v) }, ref.mu, tBurn - t);
  const r2 = add(sub(p.r, q.r), aim);
  const sol = lambert(s1.r, r2, tArrive - tBurn, ref.mu, cross(s1.r, s1.v));
  if (!sol) return fail('Geometría degenerada.');
  const refR = kb.tracks.get(ref.id)?.radius?.v ?? 0;
  // el arco no debe cruzar el cuerpo de referencia (muestreo del tramo recorrido)
  for (let k = 1; k < 8; k++) if (len(propagate({ r: s1.r, v: sol.v1 }, ref.mu, ((tArrive - tBurn) * k) / 8).r) < refR * 1.03) return fail('El arco cruza el cuerpo de referencia.');
  return { ok: true, refId: ref.id, tBurn, tArrive, dv1: sub(sol.v1, s1.v), dv2: sub(sub(p.v, q.v), sol.v2) };
}

/**
 * Salto corto de encuentro con las ecuaciones de Clohessy-Wiltshire (marco orbital local del objetivo: x radial hacia
 * afuera, y a lo largo de la órbita, z normal). Robusto a pocos km, donde Lambert queda casi degenerado.
 * Estados absolutos en el mismo marco que `ref`; se propagan (dos cuerpos) hasta tB y desde ahí se resuelve el arco
 * que llega en tArr al punto `aimLvlh` relativo al objetivo. dv1: Δv inercial en tB; dv2: frenado (módulo) al llegar.
 */
export function planHopCW(ship: { r: Vec3; v: Vec3 }, tgt: { r: Vec3; v: Vec3 }, ref: { p: Vec3; v: Vec3; mu: number }, t: number, tB: number, tArr: number, aimLvlh: Vec3): { dv1: Vec3; dv2: number; period: number } | null {
  const s1 = propagate({ r: sub(ship.r, ref.p), v: sub(ship.v, ref.v) }, ref.mu, tB - t);
  const g1 = propagate({ r: sub(tgt.r, ref.p), v: sub(tgt.v, ref.v) }, ref.mu, tB - t);
  const rT = len(g1.r);
  const h = cross(g1.r, g1.v);
  const n = len(h) / (rT * rT);
  const X = norm(g1.r), Z = norm(h), Y = cross(Z, X);
  const rr = sub(s1.r, g1.r);
  const vRot = sub(sub(s1.v, g1.v), cross(scale(Z, n), rr));
  const x0 = dot(rr, X), y0 = dot(rr, Y), z0 = dot(rr, Z);
  const vx0 = dot(vRot, X), vy0 = dot(vRot, Y), vz0 = dot(vRot, Z);
  const T = tArr - tB, nt = n * T, c = Math.cos(nt), s = Math.sin(nt);
  // en el plano: [xf, yf] = Φrr·[x0, y0] + M·[vx, vy]
  const ax = aimLvlh.x - (4 - 3 * c) * x0;
  const ay = aimLvlh.y - (6 * (s - nt) * x0 + y0);
  const m11 = s / n, m12 = (2 * (1 - c)) / n, m21 = (2 * (c - 1)) / n, m22 = (4 * s - 3 * nt) / n;
  const det = m11 * m22 - m12 * m21;
  if (Math.abs(det) < 1e-9 * T * T || Math.abs(s) < 1e-6) return null;
  const vx = (m22 * ax - m12 * ay) / det, vy = (-m21 * ax + m11 * ay) / det;
  const vz = ((aimLvlh.z - c * z0) * n) / s;
  const dvL = v3(vx - vx0, vy - vy0, vz - vz0);
  const dv1 = add(add(scale(X, dvL.x), scale(Y, dvL.y)), scale(Z, dvL.z));
  // velocidad relativa al llegar (marco rotante) = lo que hay que frenar
  const vxf = 3 * n * s * x0 + c * vx + 2 * s * vy;
  const vyf = -6 * n * (1 - c) * x0 - 2 * s * vx + (4 * c - 3) * vy;
  const vzf = -n * s * z0 + c * vz;
  return { dv1, dv2: Math.hypot(vxf, vyf, vzf), period: (2 * Math.PI) / n };
}

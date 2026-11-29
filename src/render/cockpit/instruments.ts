// Instrumentos de la cabina dibujados en texturas dinámicas. Leen sólo el MODELO (base de conocimiento),
// la telemetría propia y el estado de los asistentes: nunca la verdad del universo.
import { PHASE_LABEL, aiTripLines } from '../../sim/aipilot.ts';
import type { Simulation } from '../../sim/simulation.ts';
import { fmtKm, WARP_LEVELS, DOCK_CONTACT } from '../../sim/simulation.ts';
import type { Screen } from './model.ts';
import { sub, len, norm, dot, cross, scale, add, v3 } from '../../core/vec3.ts';
import type { Vec3 } from '../../core/vec3.ts';
import { qRotateInv, qRotate } from '../../core/quat.ts';
import { fmt, fmtSpeed, fmtDuration, fmtDate, G } from '../../core/units.ts';
import { SHIP, WARP } from '../../ship/config.ts';
import { shipMass, lh2Total, lh2Capacity, fuelState, fsDv } from '../../ship/ship.ts';
import { transitProgress } from '../../ship/warp.ts';
import { propagate } from '../../physics/kepler.ts';
import { STEPS } from '../../mission/mission.ts';
import { INSTRUMENTS } from '../../sensors/instruments.ts';
import { stationDef } from '../../universe/stations.ts';

// Paleta: ámbar = principal, blanco = esencial, cian = navegación, rojo = emergencia, violeta = pliegue (ficción).
export const COL = { bg: '#050604', amber: '#ffb347', amberDim: '#7a5a2c', amberFaint: '#3a2c16', white: '#eef2f5', grey: '#8e969c', cyan: '#59d8ff', cyanDim: '#245e70', red: '#ff4a3d', violet: '#b69bff', green: '#8be3a0' };
const MONO = '"Cascadia Mono", Consolas, ui-monospace, monospace';
const SANS = '"Segoe UI", system-ui, sans-serif';

type Ctx = CanvasRenderingContext2D;

function frame(scr: Screen, title: string, titleCol = COL.amberDim) {
  const x = scr.ctx, W = scr.w, H = scr.h;
  x.fillStyle = COL.bg; x.fillRect(0, 0, W, H);
  // trama de píxeles muy tenue (pantalla real, no pegatina)
  x.fillStyle = 'rgba(255,180,90,0.025)';
  for (let y = 0; y < H; y += 4) x.fillRect(0, y, W, 1);
  if (title) {
    x.font = `600 ${Math.round(H * 0.075)}px ${SANS}`; x.fillStyle = titleCol; x.textBaseline = 'top'; x.textAlign = 'left';
    x.fillText(title, W * 0.025, H * 0.035);
    x.fillStyle = COL.amberFaint; x.fillRect(W * 0.025, H * 0.13, W * 0.95, 2);
  }
  return x;
}

function txt(x: Ctx, s: string, px: number, py: number, size: number, col: string, align: CanvasTextAlign = 'left', font = MONO, weight = 500) {
  x.font = `${weight} ${Math.round(size)}px ${font}`; x.fillStyle = col; x.textAlign = align; x.textBaseline = 'alphabetic';
  x.fillText(s, px, py);
}

function fitText(x: Ctx, s: string, maxW: number): string {
  if (x.measureText(s).width <= maxW) return s;
  let t = s;
  while (t.length > 3 && x.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return t + '…';
}

function bar(x: Ctx, px: number, py: number, w: number, h: number, f: number, col: string, mark?: number) {
  x.fillStyle = COL.amberFaint; x.fillRect(px, py, w, h);
  x.fillStyle = col; x.fillRect(px, py, w * Math.max(0, Math.min(1, f)), h);
  if (mark !== undefined) { x.fillStyle = COL.white; x.fillRect(px + w * mark - 1, py - 3, 2, h + 6); }
}

/** Encendido/arranque: atenúa y muestra la secuencia de arranque. Devuelve false si la pantalla está apagada. */
export function powerOverlay(scr: Screen, now: number): boolean {
  const x = scr.ctx;
  if (scr.power <= 0.02) { x.fillStyle = '#000'; x.fillRect(0, 0, scr.w, scr.h); return false; }
  const age = now - scr.bootAt;
  if (age < 1.1) {
    x.fillStyle = COL.bg; x.fillRect(0, 0, scr.w, scr.h);
    const k = Math.min(1, age / 0.9);
    x.fillStyle = COL.amberDim; x.fillRect(0, scr.h * (1 - k) * 0.5, scr.w, Math.max(2, scr.h * k));
    txt(x, 'AUTOPRUEBA…', scr.w / 2, scr.h * 0.55, scr.h * 0.14, COL.amber, 'center');
    return false;
  }
  return true;
}

export function dimOverlay(scr: Screen) {
  if (scr.power < 0.999) { scr.ctx.fillStyle = `rgba(0,0,0,${(1 - scr.power) * 0.85})`; scr.ctx.fillRect(0, 0, scr.w, scr.h); }
}

// ── OBJETIVO (frente izquierdo) ─────────────────────────────────────────────────
export function drawTarget(scr: Screen, sim: Simulation) {
  const x = frame(scr, 'OBJETIVO');
  const W = scr.w, H = scr.h;
  const s = sim.ship;
  const tr = sim.targetId ? sim.kb.tracks.get(sim.targetId) : null;
  const nav = sim.navCtx;
  if (!tr || !nav?.target || s.systemId === 'transito') {
    txt(x, s.systemId === 'transito' ? 'EN TRÁNSITO' : 'SIN OBJETIVO', W / 2, H * 0.52, H * 0.13, COL.amber, 'center', SANS, 600);
    txt(x, s.systemId === 'transito' ? '' : 'Tab o clic sobre él en el cielo', W / 2, H * 0.68, H * 0.075, COL.grey, 'center', SANS);
    return;
  }
  const t = nav.target;
  const d = len(t.rRel);
  const vrel = len(t.vRel);
  const closing = -dot(t.vRel, norm(t.rRel)) * -1 * -1; // >0: acercándose
  const cl = dot(scale(t.vRel, -1), norm(t.rRel));
  void closing;
  x.font = `600 ${Math.round(H * 0.1)}px ${SANS}`;
  txt(x, fitText(x, tr.name.toUpperCase(), W * 0.6), W * 0.25, H * 0.1, H * 0.075, COL.white, 'left', SANS, 600);
  // valores principales
  const L = W * 0.03, colV = W * 0.6;
  const rows: [string, string, string][] = [
    ['DIST', fmtKm(d), COL.white],
    ['V REL', fmtSpeed(vrel), COL.white],
    ['CIERRE', `${cl >= 0 ? '▼ ' : '▲ '}${fmtSpeed(Math.abs(cl))}`, cl >= 0 ? COL.cyan : COL.amber],
  ];
  rows.forEach(([k, v, c], i) => {
    const y = H * (0.33 + i * 0.165);
    txt(x, k, L, y, H * 0.065, COL.amberDim, 'left', SANS, 600);
    txt(x, v, colV, y, H * 0.12, c, 'right', MONO, 600);
  });
  // estado de encuentro / acople
  let state = '', stCol = COL.amber;
  const burn = sim.ap.burn;
  const pending = sim.maneuvers.find(m => m.t > sim.t && (!m.armed || burn?.active));
  if (sim.ai.active) {
    state = 'IA · ' + PHASE_LABEL[sim.ai.phase]; stCol = COL.cyan;
  } else if (sim.ap.trans === 'approach' || sim.ap.trans === 'station') {
    const ph = sim.ap.status.split('· ')[1]?.split(':')[0] ?? 'Aproximación';
    state = ph.toUpperCase(); stCol = COL.cyan;
  } else if (burn?.active) {
    state = sim.t < burn.tStart ? `ENCENDIDO EN ${fmtDuration(burn.tStart - sim.t)}` : 'ENCENDIDO EN CURSO';
  } else if (pending?.auto) {
    state = `FRENADO EN ${fmtDuration(pending.t - sim.t)}`;
  } else if (s.docked) { state = 'ACOPLADA'; stCol = COL.cyan; }
  else if (d < 5e3 && stationDef(sim.targetId)) state = 'LISTO PARA APROXIMACIÓN';
  else if (d < 2e7 && tr.parent) state = 'ENCUENTRO: usar NAV [1]';
  if (state) txt(x, fitText(x, state, W * 0.62), L, H * 0.86, H * 0.07, stCol, 'left', SANS, 600);
  // criterios de captura (sólo cerca del puerto)
  if (stationDef(sim.targetId) && d < 150 && !s.docked) {
    const fwd = qRotate(s.q, v3(1, 0, 0));
    const ang = t.portAxis ? Math.acos(Math.max(-1, Math.min(1, dot(fwd, scale(norm(t.portAxis), -1))))) * 57.3 : 99;
    const ok = [d < DOCK_CONTACT, vrel < 0.35, ang < 10];
    ['CONTACTO', 'VEL <0,35', 'ÁNG <10°'].forEach((k, i) => txt(x, `${ok[i] ? '■' : '□'} ${k}`, L + i * W * 0.21, H * 0.96, H * 0.055, ok[i] ? COL.cyan : COL.grey, 'left', SANS, 600));
  } else {
    const p = sim.kb.predict(tr.id, sim.t);
    const age = sim.t - tr.lastEmit;
    const ageTxt = !Number.isFinite(age) ? '' : age > 3e7 ? `dato de hace ${fmt(age / 3.15576e7, 1)} años` : age > 3600 ? `dato de hace ${fmtDuration(age)}` : 'dato reciente';
    txt(x, `σ ${p ? fmtKm(p.sigma) : '—'} · ${ageTxt}${tr.status !== 'observado' ? ' · ' + tr.status.toUpperCase() : ''}`, L, H * 0.96, H * 0.05, tr.status === 'observado' ? COL.grey : COL.violet, 'left', SANS);
  }
  // representación del objetivo + esfera de marcación (dónde está respecto de la proa)
  const cx = W * 0.82, cy = H * 0.5, R = H * 0.2;
  drawIcon(x, tr.kind, cx, cy - R * 0.55, R * 0.62, tr.id);
  const rb = qRotateInv(s.q, norm(t.rRel)); // marco nave: x adelante, y izq, z arriba
  const off = Math.acos(Math.max(-1, Math.min(1, rb.x)));
  const r2 = Math.hypot(rb.y, rb.z) || 1;
  const bx = cx + (-rb.y / r2) * Math.min(1, off / Math.PI) * R * 0.95, by = cy + R * 0.95 + (-rb.z / r2) * Math.min(1, off / Math.PI) * R * 0.95;
  x.strokeStyle = COL.amberDim; x.lineWidth = 2;
  x.beginPath(); x.arc(cx, cy + R * 0.95, R * 0.95, 0, 7); x.stroke();
  x.beginPath(); x.arc(cx, cy + R * 0.95, R * 0.475, 0, 7); x.stroke();
  x.fillStyle = rb.x >= 0 ? COL.cyan : COL.amber;
  x.beginPath(); x.arc(bx, by, H * 0.025, 0, 7); x.fill();
  txt(x, `${fmt(off * 57.3, 0)}° de la proa`, cx, H * 0.985, H * 0.045, COL.grey, 'center', SANS);
}

function drawIcon(x: Ctx, kind: string, cx: number, cy: number, r: number, id: string) {
  x.save();
  x.strokeStyle = COL.amber; x.fillStyle = COL.amberFaint; x.lineWidth = 2;
  if (kind === 'station') {
    x.beginPath(); x.ellipse(cx, cy, r, r * 0.35, 0, 0, 7); x.stroke();
    x.fillRect(cx - r * 0.12, cy - r * 0.55, r * 0.24, r * 1.1); x.strokeRect(cx - r * 0.12, cy - r * 0.55, r * 0.24, r * 1.1);
    x.beginPath(); x.moveTo(cx, cy - r * 0.55); x.lineTo(cx, cy - r * 0.85); x.stroke();
    x.fillStyle = COL.cyan; x.beginPath(); x.arc(cx, cy - r * 0.88, 3, 0, 7); x.fill();
  } else if (kind === 'probe') {
    x.strokeRect(cx - r * 0.25, cy - r * 0.2, r * 0.5, r * 0.4);
    x.beginPath(); x.arc(cx, cy - r * 0.45, r * 0.35, Math.PI, 0); x.stroke();
    x.beginPath(); x.moveTo(cx + r * 0.25, cy); x.lineTo(cx + r * 0.7, cy); x.stroke();
  } else {
    const g = x.createRadialGradient(cx - r * 0.4, cy - r * 0.3, r * 0.1, cx, cy, r);
    g.addColorStop(0, kind === 'star' ? '#fff3d0' : '#c89a5a'); g.addColorStop(1, kind === 'star' ? '#a06a20' : '#1a120a');
    x.fillStyle = g; x.beginPath(); x.arc(cx, cy, r * 0.75, 0, 7); x.fill();
    x.stroke();
    if (id === 'cierzo') { x.beginPath(); x.ellipse(cx, cy, r, r * 0.22, -0.3, 0, 7); x.stroke(); }
  }
  x.restore();
}

// ── TÁCTICA (centro) ────────────────────────────────────────────────────────────
export interface TacticalView { range: number }

export function drawTactical(scr: Screen, sim: Simulation, view: TacticalView) {
  const x = frame(scr, 'TÁCTICA · MODELO', COL.cyanDim);
  const W = scr.w, H = scr.h;
  const s = sim.ship;
  if (s.systemId === 'transito') {
    const tr = sim.warp.transit;
    txt(x, 'BURBUJA DE PLIEGUE', W / 2, H * 0.42, H * 0.11, COL.violet, 'center', SANS, 600);
    if (tr) {
      const p = transitProgress(tr, sim.t);
      bar(x, W * 0.15, H * 0.55, W * 0.7, H * 0.05, p, COL.violet);
      txt(x, `${sim.u.sys(tr.plan.destSystem).def.name} · ${fmt(p * 100, 1)} % · llegada en ${fmtDuration(tr.aborted ? 0 : tr.tArrive - sim.t)}`, W / 2, H * 0.72, H * 0.065, COL.white, 'center', SANS);
      txt(x, 'Sensores convencionales ciegos. Trayectoria recta en el Marco de Tránsito.', W / 2, H * 0.84, H * 0.05, COL.grey, 'center', SANS);
    }
    return;
  }
  const est = sim.shipEst();
  const ref = sim.reference();
  // marco de la vista: plano del sistema (normal del modelo), adelante = proa proyectada
  const nrm = norm(sim.kb.planeNormal.get(s.systemId) ?? v3(0, 0, 1));
  const fwd = qRotate(s.q, v3(1, 0, 0));
  let ex = sub(fwd, scale(nrm, dot(fwd, nrm)));
  if (len(ex) < 1e-3) ex = sub(qRotate(s.q, v3(0, 0, 1)), scale(nrm, dot(qRotate(s.q, v3(0, 0, 1)), nrm)));
  ex = norm(ex);
  const ey = cross(nrm, ex);
  const cx = W * 0.5, cy = H * 0.58;
  const Rpx = H * 0.4;
  const range = view.range;
  const comp = (d: number) => Math.log10(1 + d / (range * 1e-3)) / Math.log10(1 + 1e3);
  const proj = (rel: Vec3) => {
    const d = len(rel);
    if (d < 1e-6) return { x: cx, y: cy, base: cy, d };
    const k = Math.min(1.15, comp(d)) * Rpx / d;
    const a = dot(rel, ex) * k, b = dot(rel, ey) * k, c = dot(rel, nrm) * k;
    const px = cx - b * 1.35, base = cy - a * 0.55;
    return { x: px, y: base - c * 0.8, base, d };
  };
  // anillos de distancia (logarítmicos) en el plano
  x.lineWidth = 1.5;
  let lastLx = -1e9;
  for (const f of [1e-3, 1e-2, 0.1, 1]) {
    const rr = comp(range * f) * Rpx;
    x.strokeStyle = f === 1 ? COL.cyanDim : 'rgba(36,94,112,0.55)';
    x.beginPath(); x.ellipse(cx, cy, rr * 1.35, rr * 0.55, 0, 0, 7); x.stroke();
    // rótulo en el extremo derecho del anillo, sólo si no se pisa con el anterior
    const lx = cx + rr * 1.35 + 4;
    if (lx - lastLx > H * 0.2 && lx < W * 0.9) { txt(x, fmtKm(range * f), lx, cy + H * 0.015, H * 0.04, COL.cyanDim, 'left', SANS); lastLx = lx; }
  }
  // trayectoria prevista alrededor de la referencia (Kepler del modelo)
  if (ref && ref.mu > 0) {
    const rel0 = { r: sub(est.r, ref.p), v: sub(est.v, ref.v) };
    const e = len(rel0.v) ** 2 / 2 - ref.mu / len(rel0.r);
    const T = e < 0 ? 2 * Math.PI * Math.sqrt((-ref.mu / (2 * e)) ** 3 / ref.mu) : 2 * 86400;
    const span = Math.min(T, 4 * 86400);
    x.strokeStyle = COL.cyan; x.setLineDash([6, 6]); x.beginPath();
    for (let i = 0; i <= 64; i++) {
      const st = propagate(rel0, ref.mu, (i / 64) * span);
      const p = proj(sub(add(st.r, ref.p), est.r));
      if (i === 0) x.moveTo(p.x, p.y); else x.lineTo(p.x, p.y);
    }
    x.stroke(); x.setLineDash([]);
    // vector velocidad relativa a la referencia
    const vr = norm(rel0.v);
    const vp = proj(scale(vr, range * 0.12));
    x.strokeStyle = COL.cyan; x.lineWidth = 3; x.beginPath(); x.moveTo(cx, cy); x.lineTo(vp.x, vp.y); x.stroke();
    txt(x, `v ${fmtSpeed(len(rel0.v))} rel. ${ref.name}`, W * 0.03, H * 0.96, H * 0.05, COL.cyan, 'left', SANS);
  }
  // contactos conocidos (posición predicha + elipse de incertidumbre)
  const items: { p: ReturnType<typeof proj>; name: string; col: string; sig: number; isT: boolean; dash: boolean }[] = [];
  for (const tr of sim.kb.tracks.values()) {
    if (tr.systemId !== s.systemId) continue;
    const pr = sim.kb.predict(tr.id, sim.t);
    if (!pr) continue;
    const rel = sub(pr.r, est.r);
    const p = proj(rel);
    const isT = tr.id === sim.targetId;
    const col = isT ? COL.amber : tr.status === 'observado' ? COL.white : COL.violet;
    const sigPx = p.d > 0 ? Math.min(Rpx, (pr.sigma / p.d) * Math.hypot(p.x - cx, p.y - cy)) : 0;
    items.push({ p, name: tr.name, col, sig: sigPx, isT, dash: tr.status !== 'observado' });
  }
  items.sort((a, b) => a.p.base - b.p.base);
  for (const it of items) {
    x.strokeStyle = it.col; x.globalAlpha = 0.55; x.lineWidth = 1.5;
    x.beginPath(); x.moveTo(it.p.x, it.p.base); x.lineTo(it.p.x, it.p.y); x.stroke();
    x.beginPath(); x.ellipse(it.p.x, it.p.base, 5, 2, 0, 0, 7); x.stroke();
    x.globalAlpha = 1;
    if (it.sig > 5) { x.setLineDash([4, 4]); x.beginPath(); x.arc(it.p.x, it.p.y, it.sig, 0, 7); x.stroke(); x.setLineDash([]); }
    x.fillStyle = it.col;
    if (it.isT) { x.lineWidth = 2.5; x.strokeRect(it.p.x - 9, it.p.y - 9, 18, 18); }
    x.beginPath(); x.arc(it.p.x, it.p.y, it.isT ? 5 : 4, 0, 7); if (it.dash) x.stroke(); else x.fill();
  }
  // rótulos sin superposición: primero el objetivo y los más cercanos; los que no entran quedan como punto
  const placed: { x0: number; y0: number; x1: number; y1: number }[] = [{ x0: cx - 14, y0: cy - 16, x1: cx + 14, y1: cy + 12 }];
  for (const it of [...items].sort((a, b) => (b.isT ? 1 : 0) - (a.isT ? 1 : 0) || a.p.d - b.p.d)) {
    const size = H * (it.isT ? 0.055 : 0.045);
    x.font = `${it.isT ? 600 : 400} ${Math.round(size)}px ${SANS}`;
    const w = x.measureText(it.name).width;
    let lx = it.p.x + 10, ly = it.p.y - 8;
    const fits = (X: number, Y: number) => X + w < W - 4 && X > 2 && Y - size > H * 0.14 && Y < H * 0.92 && !placed.some(r => X < r.x1 && X + w > r.x0 && Y - size < r.y1 && Y > r.y0);
    if (!fits(lx, ly)) { lx = it.p.x - 10 - w; if (!fits(lx, ly)) { lx = it.p.x + 10; ly = it.p.y + size + 4; if (!fits(lx, ly)) continue; } }
    placed.push({ x0: lx - 2, y0: ly - size, x1: lx + w + 2, y1: ly + 3 });
    txt(x, it.name, lx, ly, size, it.col, 'left', SANS, it.isT ? 600 : 400);
  }
  // la nave: posición y orientación (proa siempre hacia arriba en esta vista)
  x.fillStyle = COL.white; x.strokeStyle = COL.white; x.lineWidth = 2;
  x.beginPath(); x.moveTo(cx, cy - 13); x.lineTo(cx + 8, cy + 8); x.lineTo(cx, cy + 3); x.lineTo(cx - 8, cy + 8); x.closePath(); x.fill();
  const upB = qRotate(s.q, v3(0, 0, 1));
  const tilt = dot(fwd, nrm);
  txt(x, `proa ${tilt >= 0 ? '+' : ''}${fmt(Math.asin(Math.max(-1, Math.min(1, tilt))) * 57.3, 0)}° sobre el plano · techo ${dot(upB, nrm) >= 0 ? 'arriba' : 'abajo'}`, W * 0.97, H * 0.96, H * 0.045, COL.grey, 'right', SANS);
  txt(x, `alcance ${fmtKm(range)}`, W * 0.97, H * 0.1, H * 0.05, COL.cyanDim, 'right', SANS);
  // vector de maniobra activo
  if (sim.ap.burn?.active) {
    const p = proj(scale(norm(sim.ap.burn.dvRemaining), range * 0.1));
    x.strokeStyle = COL.amber; x.lineWidth = 3; x.beginPath(); x.moveTo(cx, cy); x.lineTo(p.x, p.y); x.stroke();
  }
}

// ── NAVE (frente derecho) ───────────────────────────────────────────────────────
export function warnings(sim: Simulation): { text: string; level: 'red' | 'amber'; comp?: string }[] {
  const s = sim.ship;
  const out: { text: string; level: 'red' | 'amber'; comp?: string }[] = [];
  if (s.tPrimary > 735) out.push({ text: `PRIMARIO ${fmt(s.tPrimary, 0)} K`, level: 'red', comp: 'primary' });
  else if (s.tPrimary > 700) out.push({ text: `PRIMARIO ${fmt(s.tPrimary, 0)} K`, level: 'amber', comp: 'primary' });
  if (s.tRing > WARP.ringFailT * 0.92) out.push({ text: `ANILLO ${fmt(s.tRing, 0)} K`, level: 'red', comp: 'ring' });
  else if (s.tRing > WARP.ringFormMaxT) out.push({ text: `ANILLO ${fmt(s.tRing, 0)} K (formación < ${WARP.ringFormMaxT})`, level: 'amber', comp: 'ring' });
  if (s.tCabin > 308) out.push({ text: `CABINA ${fmt(s.tCabin, 1)} K`, level: s.tCabin > 318 ? 'red' : 'amber', comp: 'cabin' });
  for (const c of Object.values(s.components)) if (c.status !== 'ok') out.push({ text: `${c.name.toUpperCase()}: ${c.status}`, level: c.status === 'degradado' ? 'amber' : 'red', comp: c.id });
  if (s.tel.powerShed.length) out.push({ text: `DESCONEXIÓN: ${s.tel.powerShed.join(', ')}`, level: 'amber', comp: 'power' });
  if (s.doseRate * 3600 > 2e-3) out.push({ text: `RADIACIÓN ${fmt(s.doseRate * 3.6e6, 1)} mSv/h`, level: 'red', comp: 'rad' });
  if (!s.radDeployed && !s.docked) out.push({ text: 'RADIADORES PLEGADOS', level: 'amber', comp: 'radiators' });
  if (lh2Total(s) < 0.07 * lh2Capacity()) out.push({ text: `LH₂ BAJO ${fmt(lh2Total(s), 0)} kg`, level: 'amber' });
  if ((s.hunger ?? 0) > 0 || (s.supplies < 15 && !s.docked)) out.push({ text: s.supplies <= 0 ? `SIN SUMINISTROS ${fmt(s.hunger ?? 0, 0)} d` : `SUMINISTROS ${fmt(s.supplies, 0)} d`, level: s.supplies <= 0 ? 'red' : 'amber' });
  return out;
}

export function drawStatus(scr: Screen, sim: Simulation) {
  const x = frame(scr, 'NAVE');
  const W = scr.w, H = scr.h;
  const s = sim.ship, t = s.tel;
  // Δv por etapas (los tanques desmontables se sueltan al vaciarse), sin la reserva
  const dv = fsDv(fuelState(s), 0);
  const L = W * 0.03, C2 = W * 0.52;
  const row = (col: number, i: number, k: string, v: string, f: number | null, c = COL.white, mark?: number, barCol = COL.amber) => {
    const y = H * (0.25 + i * 0.155);
    txt(x, k, col, y, H * 0.055, COL.amberDim, 'left', SANS, 600);
    txt(x, v, col + W * 0.44, y, H * 0.085, c, 'right', MONO, 600);
    if (f !== null) bar(x, col, y + H * 0.02, W * 0.44, H * 0.022, f, barCol, mark);
  };
  row(L, 0, 'POTENCIA', `${fmt(t.powerGen / 1e3, 0)}/${fmt(t.powerLoad / 1e3, 0)} kW`, t.powerLoad / Math.max(1, t.powerGen + (s.docked ? 500e3 : 0)), t.powerShed.length ? COL.red : COL.white);
  row(L, 1, 'BATERÍA', `${fmt(s.battery / SHIP.battery.capacity * 100, 0)} %`, s.battery / SHIP.battery.capacity);
  if (SHIP.warp) row(L, 2, 'ACUMULADOR', `${fmt(s.accumulator / 1e9, 2)} GJ`, s.accumulator / SHIP.accumulator.capacity, s.accumulator >= WARP.formationEnergy ? COL.white : COL.amber, WARP.formationEnergy / SHIP.accumulator.capacity, COL.violet);
  else row(L, 2, 'TANQUES', `${s.tanks?.length ?? 0}/${SHIP.dropTank.slots} · ${fmt(s.supplies, 0)} d`, (s.tanks?.length ?? 0) / Math.max(1, SHIP.dropTank.slots));
  // con pliegue y tanques desmontables (Albatros), la cuenta de tanques va en la fila del LH₂
  if (SHIP.warp && SHIP.dropTank.slots) row(L, 3, `LH₂ · Δv · TANQ. ${s.tanks?.length ?? 0}/${SHIP.dropTank.slots}`, `${fmt(lh2Total(s) / 1e3, 0)} t · ${fmt(dv / 1e3, 1)} km/s`, lh2Total(s) / lh2Capacity());
  else row(L, 3, 'LH₂ · Δv', `${fmt(lh2Total(s) / 1e3, 1)} t · ${fmt(dv / 1e3, 2)} km/s`, lh2Total(s) / lh2Capacity());
  row(C2, 0, 'PRIMARIO', `${fmt(s.tPrimary, 0)} K`, s.tPrimary / 760, s.tPrimary > 735 ? COL.red : s.tPrimary > 700 ? COL.amber : COL.white, 735 / 760, s.tPrimary > 735 ? COL.red : COL.amber);
  row(C2, 1, 'ANILLO', `${fmt(s.tRing, 0)} K`, s.tRing / WARP.ringFailT, s.tRing > WARP.ringFormMaxT ? COL.amber : COL.white, WARP.ringFormMaxT / WARP.ringFailT, s.tRing > WARP.ringFormMaxT ? COL.red : COL.amber);
  row(C2, 2, 'CABINA', `${fmt(s.tCabin, 1)} K`, (s.tCabin - 270) / 60, s.tCabin > 308 ? COL.red : COL.white, (308 - 270) / 60);
  row(C2, 3, 'HIDRACINA', `${fmt(s.n2h4, 0)} kg`, s.n2h4 / SHIP.hydrazineMax);
  const ws = warnings(sim);
  if (ws.length) {
    const w0 = ws.sort((a, b) => (a.level === 'red' ? 0 : 1) - (b.level === 'red' ? 0 : 1))[0];
    x.fillStyle = w0.level === 'red' ? 'rgba(255,74,61,0.18)' : 'rgba(255,179,71,0.12)'; x.fillRect(0, H * 0.86, W, H * 0.14);
    x.font = `600 ${Math.round(H * 0.07)}px ${SANS}`;
    txt(x, fitText(x, `${w0.level === 'red' ? '▲ ' : '△ '}${w0.text}${ws.length > 1 ? `  (+${ws.length - 1})` : ''}`, W * 0.94), L, H * 0.955, H * 0.07, w0.level === 'red' ? COL.red : COL.amber, 'left', SANS, 600);
  } else txt(x, s.docked ? `Umbilical de ${stationDef(s.docked)?.short ?? 'la estación'} conectado` : 'Sin advertencias', L, H * 0.955, H * 0.06, COL.grey, 'left', SANS);
}

// ── FRANJA DE PROPULSIÓN Y PLIEGUE (fascia) ─────────────────────────────────────
export function warpReadiness(sim: Simulation) {
  const s = sim.ship;
  const tau = s.systemId === 'transito' ? 0 : sim.u.tau(s.systemId, s.r, sim.t);
  return [
    { k: 'PLAN', ok: !!sim.warp.plan },
    { k: 'ACUM', ok: s.accumulator >= WARP.formationEnergy },
    { k: 'ANILLO', ok: s.tRing < WARP.ringFormMaxT },
    { k: 'MAREA', ok: tau < WARP.tauMax },
    { k: 'QUIETO', ok: len(s.w) * 57.3 < WARP.maxOmegaDeg && !s.docked },
  ];
}

export function drawStrip(scr: Screen, sim: Simulation) {
  const x = frame(scr, '');
  const W = scr.w, H = scr.h;
  const s = sim.ship;
  const act = sim.lastAct;
  const applied = act ? act.thrustMain / SHIP.main.thrust : 0;
  const rcs = act ? act.mdotRcs > 1e-5 : false;
  const fs = H * 0.42;
  // empuje solicitado / aplicado
  txt(x, 'EMPUJE', W * 0.008, H * 0.42, H * 0.3, COL.amberDim, 'left', SANS, 600);
  bar(x, W * 0.008, H * 0.55, W * 0.15, H * 0.15, sim.pilot.throttle, COL.amberDim);
  bar(x, W * 0.008, H * 0.75, W * 0.15, H * 0.15, applied, COL.white);
  txt(x, `${fmt(applied * 100, 0)} %`, W * 0.16, H * 0.42, fs, applied > 0 ? COL.white : COL.grey, 'right', MONO, 600);
  // modo de propulsión
  const mode = applied > 0 ? 'PRINCIPAL' : rcs ? 'RCS' : s.docked ? 'ACOPLADA' : 'INERCIAL';
  txt(x, mode, W * 0.228, H * 0.68, fs * 0.78, applied > 0 ? COL.white : rcs ? COL.cyan : s.docked ? COL.cyan : COL.grey, 'center', SANS, 600);
  // asistentes
  const ap = sim.ap;
  const ptLabel: Record<string, string> = { off: 'MANUAL', hold: 'MANTENER', killrot: 'ANULAR ROT', prograde: 'PRÓGRADO', retrograde: 'RETRÓGRADO', normal: 'NORMAL', antinormal: 'ANTINORMAL', radialout: 'RADIAL +', radialin: 'RADIAL −', target: 'OBJETIVO', antitarget: 'OPUESTO OBJ', node: 'NODO', custom: 'DIRECCIÓN', sombra: 'SOMBRA LH₂' };
  let asst = ptLabel[ap.point] ?? ap.point.toUpperCase();
  if (sim.ai.active) asst = 'IA ' + PHASE_LABEL[sim.ai.phase];
  if (ap.trans !== 'off') asst += ` · ${ap.trans === 'approach' ? 'APROX' : ap.trans === 'matchvel' ? 'IGUALAR' : 'ESTACIÓN'}`;
  if (ap.burn?.active) asst += sim.t < ap.burn.tStart ? ` · ENC. ${fmtDuration(ap.burn.tStart - sim.t)}` : ` · Δv ${fmt(len(ap.burn.dvRemaining), 1)}`;
  x.font = `600 ${Math.round(fs * 0.8)}px ${SANS}`;
  txt(x, fitText(x, asst, W * 0.25), W * 0.3, H * 0.68, fs * 0.8, COL.amber, 'left', SANS, 600);
  // pliegue
  const X0 = W * 0.585;
  if (sim.warp.phase === 'forming') {
    const f = sim.warp.formEnergyPaid / WARP.formationEnergy;
    txt(x, 'FORMANDO CAMPO', X0, H * 0.45, fs * 0.75, COL.violet, 'left', SANS, 600);
    bar(x, X0, H * 0.62, W * 0.3, H * 0.22, f, COL.violet);
  } else if (sim.warp.phase === 'transit' && sim.warp.transit) {
    const p = transitProgress(sim.warp.transit, sim.t);
    txt(x, `TRÁNSITO ${fmt(p * 100, 1)} %`, X0, H * 0.45, fs * 0.75, COL.violet, 'left', SANS, 600);
    bar(x, X0, H * 0.62, W * 0.3, H * 0.22, p, COL.violet);
  } else {
    const rd = warpReadiness(sim);
    rd.forEach((r, i) => {
      const px = X0 + i * W * 0.06;
      x.fillStyle = r.ok ? 'rgba(182,155,255,0.25)' : COL.amberFaint; x.fillRect(px, H * 0.2, W * 0.056, H * 0.62);
      x.font = `600 ${Math.round(fs * 0.62)}px ${SANS}`;
      let f2 = fs * 0.62; while (f2 > fs * 0.4 && x.measureText(r.k).width > W * 0.052) { f2 -= 1; x.font = `600 ${Math.round(f2)}px ${SANS}`; }
      txt(x, r.k, px + W * 0.028, H * 0.62, f2, r.ok ? COL.violet : COL.grey, 'center', SANS, 600);
    });
    const all = rd.every(r => r.ok);
    txt(x, all ? 'PLIEGUE LISTO' : 'PLIEGUE', X0 + W * 0.305, H * 0.62, fs * 0.6, all ? COL.violet : COL.grey, 'left', SANS, 600);
  }
  // aceleración temporal
  const wl = WARP_LEVELS[sim.warpIdx];
  txt(x, `×${wl.toLocaleString('es-AR')}`, W * 0.995, H * 0.68, fs, wl > 1 ? COL.amber : COL.grey, 'right', MONO, 600);
}

// ── MISIÓN / MENSAJES y CRONÓMETRO (fascia) ─────────────────────────────────────
export function drawMission(scr: Screen, sim: Simulation, nowReal: number, lastMsg: { text: string; level: string; at: number } | null, guideText: string | null = null) {
  const x = frame(scr, '');
  const W = scr.w, H = scr.h;
  if (lastMsg && nowReal - lastMsg.at < 9) {
    const col = lastMsg.level === 'alarma' ? COL.red : lastMsg.level === 'aviso' ? COL.amber : lastMsg.level === 'mision' ? COL.white : lastMsg.level === 'ciencia' ? COL.violet : COL.cyan;
    x.font = `500 ${Math.round(H * 0.5)}px ${SANS}`;
    const tw = x.measureText(lastMsg.text).width;
    const age = nowReal - lastMsg.at;
    const scroll = tw > W * 0.96 ? Math.min(tw - W * 0.96, Math.max(0, (age - 1.2) * W * 0.18)) : 0;
    x.save(); x.beginPath(); x.rect(0, 0, W, H); x.clip();
    txt(x, lastMsg.text, W * 0.02 - scroll, H * 0.68, H * 0.5, col, 'left', SANS, 500);
    x.restore();
    return;
  }
  const m = sim.mission;
  const step = STEPS[m.idx];
  if (guideText && !m.finished) {
    x.font = `600 ${Math.round(H * 0.44)}px ${SANS}`;
    txt(x, fitText(x, '▸ ' + guideText, W * 0.86), W * 0.02, H * 0.68, H * 0.44, COL.cyan, 'left', SANS, 600);
    txt(x, '[4]', W * 0.98, H * 0.68, H * 0.42, COL.amberDim, 'right', SANS, 600);
    return;
  }
  const t = m.free ? `VIAJE LIBRE DESDE ${m.free.toUpperCase()} · destino + piloto IA (Y)` : m.finished ? 'EXPEDICIÓN COMPLETADA' : step.title.replace(/^\d+ · /, `${m.idx + 1}/${STEPS.length} · `);
  x.font = `600 ${Math.round(H * 0.46)}px ${SANS}`;
  txt(x, fitText(x, t, W * 0.8), W * 0.02, H * 0.68, H * 0.46, COL.amber, 'left', SANS, 600);
  txt(x, '[4]', W * 0.98, H * 0.68, H * 0.42, COL.amberDim, 'right', SANS, 600);
}

export function drawChrono(scr: Screen, sim: Simulation) {
  const x = frame(scr, '');
  const W = scr.w, H = scr.h;
  txt(x, `MT ${fmtDate(sim.t)}`, W * 0.03, H * 0.68, H * 0.46, COL.white, 'left', MONO, 500);
  const off = sim.ship.properTimeOffset * 1e3;
  txt(x, `τ${off < 0 ? '−' : '+'}${fmt(Math.abs(off), 2)}ms`, W * 0.97, H * 0.68, H * 0.36, COL.grey, 'right', MONO, 500);
}

// ── Texto técnico opcional (telemetría extensa) ─────────────────────────────────
export function technicalLines(sim: Simulation): string[] {
  const s = sim.ship;
  if (s.systemId === 'transito') return ['EN TRÁNSITO', ...aiTripLines(sim)];
  const est = sim.shipEst();
  const ref = sim.reference();
  const lines: string[] = [];
  if (ref) {
    const vr = sub(est.v, ref.v), rr = sub(est.r, ref.p);
    lines.push(`VEL ${fmtSpeed(len(vr))} rel. ${ref.name}${ref.auto ? ' (auto)' : ''}`);
    lines.push(`DIST ${fmtKm(len(rr))} al centro de ${ref.name}`);
    if (ref.mu > 0) {
      const e = len(vr) ** 2 / 2 - ref.mu / len(rr);
      lines.push(`ε ${fmt(e / 1e6, 3)} MJ/kg · μ ${(ref.mu / G).toExponential(3)} kg`);
    }
  }
  lines.push(...aiTripLines(sim));
  lines.push(`ROT ${fmt(len(s.w) * 57.2958, 2)} °/s · ruedas ${fmt(s.tel.wheelSat * 100, 0)} % · acel ${fmt(s.tel.accel, 3)} m/s²`);
  lines.push(`POS ±${fmtKm(sim.kb.ship.sigR)} (estimada) · τ ${sim.u.tau(s.systemId, s.r, sim.t).toExponential(1)} s⁻²`);
  lines.push(`Masa ${fmt(shipMass(s) / 1e3, 2)} t · reactor ${fmt(s.reactorSet * 100, 0)} % · radiadores ${fmt(s.tel.radArea, 0)} m²`);
  lines.push(`Calor primario ${fmt(s.tel.heatPrimaryIn / 1e3, 0)}→${fmt(s.tel.heatPrimaryOut / 1e3, 0)} kW · cabina ${fmt(s.tel.heatCabinIn / 1e3, 1)}→${fmt(s.tel.heatCabinOut / 1e3, 1)} kW`);
  lines.push(`Irradiancia ${fmt(s.tel.irradiance, 0)} W/m² · dosis ${fmt(s.dose * 1e3, 2)} mSv · partículas ${fmt(s.tel.particleRate, 0)}/s`);
  if (sim.obs) lines.push(`${INSTRUMENTS[sim.obs.inst].name}: ${sim.obs.status} (${fmt(sim.obs.elapsed, 0)}/${fmt(sim.obs.duration, 0)} s)`);
  lines.push(`ASISTENTE: ${sim.ap.status}`);
  return lines;
}

// ── Paneles táctiles de vidrio y anunciadores ───────────────────────────────────
function roundRect(x: Ctx, px: number, py: number, w: number, h: number, r: number) {
  x.beginPath(); x.roundRect(px, py, w, h, r);
}

function rgba(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/**
 * Teclas virtuales: inactiva = contorno fino y texto gris claro; activa = relleno tenue del color de estado,
 * barra inferior brillante y texto blanco; bajo el cursor = contorno más claro. Encabezados de grupo arriba.
 */
export function drawTouch(scr: Screen, lit: (act: string, v: string) => boolean, avail: (act: string) => boolean, guideId: string | null = null, pulse = 0, now = 0) {
  const x = scr.ctx, W = scr.w, H = scr.h;
  x.fillStyle = '#030405'; x.fillRect(0, 0, W, H);
  const keys = scr.keys ?? [];
  // encabezados de grupo: a la izquierda de la primera tecla del grupo, alineados a la derecha
  const seen = new Set<string>();
  for (const k of keys) {
    if (!k.group || seen.has(k.group)) continue;
    seen.add(k.group);
    const fsH = Math.round(Math.min(30, k.h * 0.26));
    x.font = `600 ${fsH}px ${SANS}`; x.fillStyle = 'rgba(190,200,210,0.6)'; x.textBaseline = 'middle';
    x.textAlign = 'right';
    x.fillText(k.group, k.x - 16, k.y + k.h / 2);
  }
  for (const k of keys) {
    const on = lit(k.act, k.v);
    const ok = avail(k.act);
    const hov = scr.hover === k.id;
    const r = Math.min(10, k.h * 0.16);
    roundRect(x, k.x, k.y, k.w, k.h, r);
    x.fillStyle = on ? rgba(k.color, 0.2) : hov ? 'rgba(255,255,255,0.09)' : 'rgba(255,255,255,0.025)';
    x.fill();
    x.lineWidth = on || hov ? 2.5 : 1.5;
    x.strokeStyle = on ? rgba(k.color, 0.9) : hov ? 'rgba(235,240,245,0.8)' : 'rgba(200,210,220,0.22)';
    x.stroke();
    if (on) { x.fillStyle = k.color; x.fillRect(k.x + k.w * 0.18, k.y + k.h - Math.max(8, k.h * 0.09), k.w * 0.64, Math.max(4, k.h * 0.05)); }
    // destello de confirmación al tocarla (o al usar su atajo de teclado): relleno claro que se apaga en ~0,35 s
    const pr = scr.pressed && scr.pressed.id === k.id ? Math.max(0, 1 - (now - scr.pressed.t) / 0.35) : 0;
    if (pr > 0) { roundRect(x, k.x, k.y, k.w, k.h, r); x.fillStyle = rgba(ok ? k.color : '#ff6a5a', 0.55 * pr); x.fill(); }
    // atajo de teclado: chip discreto en la esquina superior derecha
    if (k.hint) {
      const cs = Math.max(20, Math.round(k.h * 0.26));
      const cx = k.x + k.w - cs - 8, cy = k.y + 7;
      roundRect(x, cx, cy, cs, cs, 4);
      x.lineWidth = 1.5; x.strokeStyle = 'rgba(200,210,220,0.35)'; x.stroke();
      x.font = '600 ' + Math.round(cs * 0.7) + 'px ' + SANS; x.fillStyle = 'rgba(210,220,230,0.6)'; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillText(k.hint, cx + cs / 2, cy + cs / 2 + 1);
    }
    if (k.id === guideId) {
      // guía del modo Asistido: halo cian pulsante alrededor de la tecla a tocar
      const a = 0.45 + 0.55 * pulse;
      x.save(); x.shadowColor = `rgba(89,216,255,${a})`; x.shadowBlur = 18;
      roundRect(x, k.x - 4, k.y - 4, k.w + 8, k.h + 8, Math.min(14, k.h * 0.2));
      x.lineWidth = 4; x.strokeStyle = `rgba(89,216,255,${a})`; x.stroke(); x.restore();
    }
    // tamaño uniforme; sólo se reduce si la leyenda no entra en la tecla
    let fs = Math.round(k.h * (k.label.length > 3 ? 0.31 : 0.42));
    x.font = `${on ? 700 : 600} ${fs}px ${SANS}`;
    while (fs > k.h * 0.2 && x.measureText(k.label).width > k.w - 24) { fs--; x.font = `${on ? 700 : 600} ${fs}px ${SANS}`; }
    x.fillStyle = !ok ? 'rgba(180,190,200,0.28)' : on ? '#ffffff' : 'rgba(225,232,238,0.82)';
    x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(fitText(x, k.label, k.w - 10), k.x + k.w / 2, k.y + k.h * 0.45);
  }
}

/** Anunciador: celdas oscuras con la leyenda apenas visible; al activarse, relleno de color y texto oscuro. */
export function drawAnn(scr: Screen, title: string, state: (id: string) => { on: boolean; blink: boolean }, blinkOn: boolean) {
  const x = scr.ctx, W = scr.w;
  x.fillStyle = '#030405'; x.fillRect(0, 0, W, scr.h);
  x.font = `600 30px ${SANS}`; x.fillStyle = 'rgba(190,200,210,0.6)'; x.textAlign = 'left'; x.textBaseline = 'alphabetic';
  x.fillText(title, 22, 62);
  for (const k of scr.keys ?? []) {
    const st = state(k.id);
    const lit = st.on && (!st.blink || blinkOn);
    roundRect(x, k.x, k.y, k.w, k.h, 12);
    x.fillStyle = lit ? k.color : 'rgba(255,255,255,0.03)';
    x.fill();
    x.lineWidth = 2; x.strokeStyle = lit ? k.color : 'rgba(200,210,220,0.16)'; x.stroke();
    x.font = `700 ${k.label.length > 9 ? 30 : 36}px ${SANS}`;
    x.fillStyle = lit ? '#08090a' : 'rgba(200,210,220,0.22)';
    x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(k.label, k.x + k.w / 2, k.y + k.h / 2 + 2);
  }
}

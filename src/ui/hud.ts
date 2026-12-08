// HUD sobre la ventana: sólo información del MODELO y de la telemetría propia.
import type { Simulation } from '../sim/simulation.ts';
import { fmtKm } from '../sim/simulation.ts';
import type { CockpitScene } from '../render/scene.ts';
import { sub, len, norm, scale, cross, v3, dot } from '../core/vec3.ts';
import { qRotate } from '../core/quat.ts';
import { fmtSpeed } from '../core/units.ts';
import { INSTRUMENTS } from '../sensors/instruments.ts';
import { stationDef } from '../universe/stations.ts';
import { aiTripLines } from '../sim/aipilot.ts';
import { skipHint } from '../sim/timeskip.ts';

/** Tipografía de instrumento (la misma de las pantallas de la cabina y las consolas). */
const HUDF = 'Bahnschrift, "DIN Alternate", "Segoe UI", system-ui, sans-serif';

export function drawHud(ctx: CanvasRenderingContext2D, sim: Simulation, sc: CockpitScene, w: number, h: number) {
  ctx.clearRect(0, 0, w, h);
  const s = sim.ship;
  ctx.font = `13px ${HUDF}`;
  ctx.lineWidth = 1.5;
  if (s.systemId === 'transito') {
    const tr = sim.warp.transit;
    ctx.fillStyle = 'rgba(182,155,255,.9)';
    ctx.textAlign = 'center';
    ctx.font = `600 17px ${HUDF}`;
    ctx.fillText('EN TRÁNSITO — sensores convencionales ciegos', w / 2, h * 0.42);
    if (tr) {
      ctx.font = `14px ${HUDF}`;
      ctx.fillText(`${sim.u.sys(tr.plan.destSystem).def.name} · ${tr.plan.vEffC.toFixed(0)} c${tr.aborted ? ' · ABORTANDO' : ''}`, w / 2, h * 0.42 + 24);
    }
    ctx.textAlign = 'left';
    return;
  }
  const ref = sim.reference();
  const est = sim.shipEst();
  // retícula de proa (+X) y campo del instrumento activo
  const fwd = qRotate(s.q, v3(1, 0, 0));
  const c = sc.project(fwd, w, h);
  if (c && !sc.external) {
    ctx.strokeStyle = 'rgba(111,227,154,.7)';
    ctx.beginPath(); ctx.moveTo(c.x - 18, c.y); ctx.lineTo(c.x - 6, c.y); ctx.moveTo(c.x + 6, c.y); ctx.lineTo(c.x + 18, c.y);
    ctx.moveTo(c.x, c.y - 18); ctx.lineTo(c.x, c.y - 6); ctx.moveTo(c.x, c.y + 6); ctx.lineTo(c.x, c.y + 18); ctx.stroke();
    if (sim.obs) {
      const fov = INSTRUMENTS[sim.obs.inst].fovDeg * Math.PI / 180;
      const rpx = (fov / 2) * sc.pxPerRad(h);
      ctx.strokeStyle = 'rgba(182,155,255,.8)';
      ctx.beginPath(); ctx.arc(c.x, c.y, Math.max(4, rpx), 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = 'rgba(182,155,255,.9)'; ctx.fillText(`${INSTRUMENTS[sim.obs.inst].name}: ${sim.obs.status}`, c.x + Math.max(8, rpx) + 6, c.y - 6);
    }
  }
  if (ref) {
    const vr = sub(est.v, ref.v), rr = sub(est.r, ref.p);
    if (len(vr) > 1e-3) {
      marker(ctx, sc, norm(vr), w, h, 'pro', '#6fe39a');
      marker(ctx, sc, norm(scale(vr, -1)), w, h, 'retro', '#6fe39a');
      const nrm = norm(cross(rr, vr));
      marker(ctx, sc, nrm, w, h, 'normal', '#b69bff');
      marker(ctx, sc, scale(nrm, -1), w, h, 'antinormal', '#b69bff');
      marker(ctx, sc, norm(rr), w, h, 'radial', '#59d8ff');
      marker(ctx, sc, norm(scale(rr, -1)), w, h, 'antiradial', '#59d8ff');
    }
  }
  // cuerpos del modelo: etiquetas y elipses de incertidumbre (antigüedad incluida)
  for (const tr of sim.kb.tracks.values()) {
    if (tr.systemId !== s.systemId) continue;
    const p = sim.kb.predict(tr.id, sim.t);
    if (!p) continue;
    const rel = sub(p.r, est.r);
    const d = len(rel);
    if (d < 1) continue;
    const scr = sc.project(norm(rel), w, h);
    if (!scr) continue;
    const isT = tr.id === sim.targetId;
    const col = tr.status === 'observado' ? (isT ? '#ffbf4d' : 'rgba(201,214,230,.85)') : 'rgba(182,155,255,.85)';
    ctx.strokeStyle = col; ctx.fillStyle = col;
    const sigPx = Math.min(w, (p.sigma / d) * sc.pxPerRad(h));
    if (sigPx > 6) { ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.arc(scr.x, scr.y, sigPx, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); }
    ctx.beginPath(); ctx.rect(scr.x - 5, scr.y - 5, 10, 10); if (isT) ctx.stroke(); else { ctx.globalAlpha = 0.6; ctx.stroke(); ctx.globalAlpha = 1; }
    const age = sim.t - tr.lastEmit;
    const ageTxt = !Number.isFinite(age) ? '' : age > 3e7 ? ` · dato de hace ${(age / 3.15576e7).toFixed(1)} años` : age > 86400 ? ` · ${(age / 86400).toFixed(0)} d` : age > 3600 ? ` · ${(age / 3600).toFixed(1)} h` : '';
    ctx.fillText(`${tr.name}${tr.status === 'inferido' ? ' (inferido)' : ''}`, scr.x + 9, scr.y - 3);
    ctx.fillStyle = 'rgba(113,135,161,.95)';
    ctx.fillText(`${fmtKm(d)}${p.sigma > 0 ? ' ±' + fmtKm(p.sigma) : ''}${ageTxt}`, scr.x + 9, scr.y + 11);
  }
  // vector de maniobra
  const node = sim.ap.burn?.active ? norm(sim.ap.burn.dvRemaining) : null;
  if (node) marker(ctx, sc, node, w, h, 'nodo', '#ffbf4d');
  // panel de vuelo (arriba a la izquierda)
  const lines: string[] = [];
  if (ref) {
    const vr = sub(est.v, ref.v);
    lines.push(`VEL ${fmtSpeed(len(vr))} rel. ${ref.name.toUpperCase()}${ref.auto ? ' (auto)' : ''}`);
    lines.push(`DIST ${fmtKm(len(sub(est.r, ref.p)))} al centro de ${ref.name}`);
  }
  if (sim.targetId) {
    const nav = sim.computeNav();
    if (nav.target) lines.push(`OBJ ${sim.kb.tracks.get(sim.targetId)?.name}: ${fmtKm(len(nav.target.rRel))}, ${fmtSpeed(len(nav.target.vRel))} · cierre ${(-dot(nav.target.vRel, norm(nav.target.rRel))).toFixed(2)} m/s`);
  }
  lines.push(`ROT ${(len(s.w) * 57.2958).toFixed(2)} °/s · ruedas ${(s.tel.wheelSat * 100).toFixed(0)} % · acel. ${(s.tel.accel).toFixed(3)} m/s²`);
  lines.push(`POS ±${fmtKm(sim.kb.ship.sigR)} (estimada) · τ ${sim.u.tau(s.systemId, s.r, sim.t).toExponential(1)} s⁻²`);
  lines.push(...aiTripLines(sim));
  const sh = skipHint(sim);
  if (sh) lines.push(sh);
  // panel de telemetría: vidrio oscuro con encabezado y acento cian (mismo lenguaje que las consolas)
  ctx.font = `13px ${HUDF}`;
  const nL = lines.length + (s.docked ? 1 : 0);
  const wPanel = Math.max(300, ...lines.map(l => ctx.measureText(l).width + 28));
  const hPanel = 34 + nL * 17 + 8;
  ctx.fillStyle = 'rgba(4,9,14,.72)'; ctx.beginPath(); ctx.roundRect(22, 22, wPanel, hPanel, 3); ctx.fill();
  ctx.strokeStyle = 'rgba(89,216,255,.22)'; ctx.lineWidth = 1; ctx.stroke();
  ctx.fillStyle = 'rgba(89,216,255,.85)'; ctx.fillRect(22, 28, 3, hPanel - 12);
  ctx.fillStyle = 'rgba(89,216,255,.08)'; ctx.fillRect(25, 23, wPanel - 4, 20);
  ctx.font = `700 11px ${HUDF}`; ctx.fillStyle = '#59d8ff';
  ctx.letterSpacing = '2px'; ctx.fillText('TELEMETRÍA · MODO TÉCNICO', 34, 37); ctx.letterSpacing = '0px';
  ctx.font = `13px ${HUDF}`;
  ctx.fillStyle = '#d4e0ec';
  lines.forEach((l, i) => {
    if (l.startsWith('⏩') || l.startsWith('SALTO BLOQUEADO')) ctx.fillStyle = l.startsWith('⏩') ? '#ffbf4d' : '#ff6b57';
    ctx.fillText(l, 34, 58 + i * 17);
    ctx.fillStyle = '#d4e0ec';
  });
  if (s.docked) { ctx.fillStyle = '#59d8ff'; ctx.fillText(`ACOPLADA — umbilical de ${stationDef(s.docked)?.short ?? 'la estación'} conectado`, 34, 58 + lines.length * 17); }
}

function marker(ctx: CanvasRenderingContext2D, sc: CockpitScene, dir: ReturnType<typeof v3>, w: number, h: number, kind: string, col: string) {
  const p = sc.project(dir, w, h);
  if (!p) return;
  ctx.strokeStyle = col; ctx.fillStyle = col;
  ctx.beginPath();
  const r = 9;
  switch (kind) {
    case 'pro': ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.moveTo(p.x, p.y - r); ctx.lineTo(p.x, p.y - r - 7); ctx.moveTo(p.x - r, p.y); ctx.lineTo(p.x - r - 7, p.y); ctx.moveTo(p.x + r, p.y); ctx.lineTo(p.x + r + 7, p.y); break;
    case 'retro': ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.moveTo(p.x - 6, p.y - 6); ctx.lineTo(p.x + 6, p.y + 6); ctx.moveTo(p.x + 6, p.y - 6); ctx.lineTo(p.x - 6, p.y + 6); break;
    case 'normal': case 'antinormal': ctx.moveTo(p.x, p.y - r); ctx.lineTo(p.x + r, p.y + r * 0.7); ctx.lineTo(p.x - r, p.y + r * 0.7); ctx.closePath(); if (kind === 'normal') { ctx.stroke(); ctx.beginPath(); ctx.arc(p.x, p.y + 1, 2, 0, 7); ctx.fill(); } break;
    case 'radial': case 'antiradial': ctx.arc(p.x, p.y, r * 0.8, 0, Math.PI * 2); if (kind === 'radial') { ctx.moveTo(p.x, p.y - 3); ctx.lineTo(p.x, p.y - r - 4); ctx.moveTo(p.x, p.y + 3); ctx.lineTo(p.x, p.y + r + 4); } else { ctx.moveTo(p.x - r - 4, p.y); ctx.lineTo(p.x - 3, p.y); ctx.moveTo(p.x + 3, p.y); ctx.lineTo(p.x + r + 4, p.y); } break;
    case 'nodo': ctx.moveTo(p.x, p.y - 12); ctx.lineTo(p.x + 12, p.y); ctx.lineTo(p.x, p.y + 12); ctx.lineTo(p.x - 12, p.y); ctx.closePath(); break;
  }
  ctx.stroke();
}

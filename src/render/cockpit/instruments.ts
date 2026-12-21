// Instrumentos de la cabina dibujados en texturas dinámicas. Leen sólo el MODELO (base de conocimiento),
// la telemetría propia y el estado de los asistentes: nunca la verdad del universo.
import { PHASE_LABEL, aiTripLines } from '../../sim/aipilot.ts';
import { skipHint } from '../../sim/timeskip.ts';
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
export const COL = { bg: '#050604', amber: '#ffb347', amberDim: '#b88c4c', amberFaint: '#3a2c16', white: '#eef2f5', grey: '#a4acb3', cyan: '#59d8ff', cyanDim: '#3e8aa3', red: '#ff4a3d', violet: '#b69bff', green: '#8be3a0' };
// Una sola familia para todas las pantallas (rótulos y valores): DIN de pantalla, cifras tabulares, nítida a tamaño chico.
const SANS = 'Bahnschrift, "DIN Alternate", "Segoe UI", system-ui, sans-serif';
const MONO = SANS;

type Ctx = CanvasRenderingContext2D;

function rgba(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
/** Negro del vidrio continuo del tablero de la Hornero (las pantallas al ras se funden con él). */
const GLASS = '#040607';
/** Mezcla de dos colores hexadecimales (k = peso del segundo) con opacidad. */
function mix(a: string, b: string, k: number, alpha = 1) {
  const p = parseInt(a.slice(1), 16), q = parseInt(b.slice(1), 16);
  const ch = (s: number) => Math.round(((p >> s) & 255) * (1 - k) + ((q >> s) & 255) * k);
  return `rgba(${ch(16)},${ch(8)},${ch(0)},${alpha})`;
}

/**
 * Fondo y marco de una pantalla multifunción: negro profundo con la retroiluminación apenas desigual de un panel real,
 * retícula de fondo casi invisible, banda de título con acento de color y escuadras en las esquinas.
 */
function frame(scr: Screen, title: string, titleCol: string = COL.amber, right = '', rightCol: string = COL.grey) {
  const x = scr.ctx, W = scr.w, H = scr.h;
  x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; x.setLineDash([]); x.letterSpacing = '0px';
  const g = x.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#0a0c0d'); g.addColorStop(1, '#030404');
  x.fillStyle = scr.flush && !title ? GLASS : g; x.fillRect(0, 0, W, H);
  const rg = x.createRadialGradient(W * 0.5, H * 0.42, 0, W * 0.5, H * 0.42, Math.max(W, H) * 0.65);
  rg.addColorStop(0, rgba(titleCol, 0.05)); rg.addColorStop(1, rgba(titleCol, 0));
  x.fillStyle = rg; x.fillRect(0, 0, W, H);
  // retícula de fondo (paso fijo en píxeles): da textura de instrumento sin competir con los datos
  if (H > 160) {
    const step = Math.round(H * 0.1);
    x.fillStyle = 'rgba(255,255,255,0.022)';
    for (let gx = step; gx < W; gx += step) x.fillRect(gx, 0, 1, H);
    for (let gy = step; gy < H; gy += step) x.fillRect(0, gy, W, 1);
  }
  if (title) {
    const hh = H * 0.125;
    const hg = x.createLinearGradient(0, 0, 0, hh);
    hg.addColorStop(0, rgba(titleCol, 0.2)); hg.addColorStop(1, rgba(titleCol, 0.05));
    x.fillStyle = hg; x.fillRect(0, 0, W, hh);
    x.fillStyle = rgba(titleCol, 0.75); x.fillRect(0, hh - 2, W, 2);
    x.fillStyle = titleCol; x.fillRect(W * 0.016, hh * 0.22, Math.max(4, W * 0.006), hh * 0.56);
    x.font = `700 ${Math.round(hh * 0.58)}px ${SANS}`; x.letterSpacing = `${Math.round(hh * 0.07)}px`;
    x.fillStyle = titleCol; x.textAlign = 'left'; x.textBaseline = 'middle';
    x.fillText(title, W * 0.034, hh * 0.54);
    const tw = x.measureText(title).width;
    x.letterSpacing = '0px';
    if (right) {
      x.font = `600 ${Math.round(hh * 0.56)}px ${SANS}`;
      x.fillStyle = rightCol; x.textAlign = 'right';
      x.fillText(fitText(x, right, W * 0.94 - tw - W * 0.08), W * 0.976, hh * 0.54);
    }
  }
  // escuadras de las esquinas inferiores
  const cl = Math.min(W, H) * 0.06, m = 5;
  x.strokeStyle = rgba(titleCol, 0.4); x.lineWidth = 2;
  x.beginPath();
  x.moveTo(m, H - m - cl); x.lineTo(m, H - m); x.lineTo(m + cl, H - m);
  x.moveTo(W - m - cl, H - m); x.lineTo(W - m, H - m); x.lineTo(W - m, H - m - cl);
  x.stroke();
  x.textBaseline = 'alphabetic';
  return x;
}

function txt(x: Ctx, s: string, px: number, py: number, size: number, col: string, align: CanvasTextAlign = 'left', font = MONO, weight = 500) {
  x.font = `${weight} ${Math.round(size)}px ${font}`; x.fillStyle = col; x.textAlign = align; x.textBaseline = 'alphabetic';
  x.fillText(s, px, py);
}

/** Color de los rótulos secundarios: más tenue que el valor pero con contraste ≥ 4,5:1 sobre el negro del panel aun
 *  después del tonemapping (el ámbar apagado de las barras quedaba ilegible en las letras chicas). */
const LABEL = '#d0a266';
/** Rótulo de dato: versalitas espaciadas, tenues (jerarquía clara frente al valor). */
function label(x: Ctx, s: string, px: number, py: number, size: number, col: string = LABEL, align: CanvasTextAlign = 'left') {
  x.letterSpacing = `${Math.max(1, Math.round(size * 0.1))}px`;
  txt(x, s, px, py, size, col, align, SANS, 600);
  x.letterSpacing = '0px';
}

/**
 * Valor con su unidad separada (número grande en monoespaciada, unidad chica y tenue), alineado a la derecha en `right`.
 * Si no entra en `maxW`, se achica. Devuelve el ancho usado.
 */
function value(x: Ctx, s: string, right: number, py: number, size: number, col: string, maxW = 1e9, unitCol = 'rgba(255,200,130,0.72)'): number {
  const sp = s.lastIndexOf(' ');
  let num = s, unit = '';
  if (sp > 0 && !/\d/.test(s.slice(sp + 1))) { num = s.slice(0, sp); unit = s.slice(sp + 1); }
  const meas = (k: number) => {
    x.font = `600 ${Math.round(size * k)}px ${MONO}`; const a = x.measureText(num).width;
    x.font = `600 ${Math.round(size * k * 0.6)}px ${SANS}`; const b = unit ? x.measureText(unit).width + size * k * 0.16 : 0;
    return a + b;
  };
  let k = 1, w = meas(1);
  while (w > maxW && k > 0.55) { k -= 0.05; w = meas(k); }
  const sz = size * k;
  let ux = right;
  if (unit) {
    txt(x, unit, right, py, sz * 0.6, unitCol, 'right', SANS, 600);
    x.font = `600 ${Math.round(sz * 0.6)}px ${SANS}`;
    ux = right - x.measureText(unit).width - sz * 0.16;
  }
  txt(x, num, ux, py, sz, col, 'right', MONO, 600);
  return w;
}

/** Recuadro de estado: relleno tenue del color, borde fino y barra de acento a la izquierda. */
function chip(x: Ctx, px: number, py: number, w: number, h: number, col: string, a = 0.13) {
  x.fillStyle = rgba(col, a); x.beginPath(); x.roundRect(px, py, w, h, Math.min(6, h * 0.2)); x.fill();
  x.strokeStyle = rgba(col, 0.35); x.lineWidth = 1.5; x.stroke();
  x.fillStyle = col; x.fillRect(px, py + h * 0.15, Math.max(3, h * 0.07), h * 0.7);
}

// ── Acabado de pantalla: resplandor del fósforo (bloom suave) y caída de brillo hacia los bordes ────────────────
// El texto y los trazos brillantes "sangran" luz como en una pantalla real vista a través del vidrio. Se calcula con
// dos copias reducidas del propio lienzo (1/4 y 1/10) sumadas encima: barato (sólo escalados en la GPU del lienzo).
const GLOW = new WeakMap<HTMLCanvasElement, HTMLCanvasElement[]>();
let screenFx = true;
/** Activa o desactiva el acabado de pantallas (resplandor y viñeta). */
export function setScreenFx(on: boolean) { screenFx = on; }

function finish(scr: Screen, k = 1) {
  if (!screenFx) return;
  const x = scr.ctx, W = scr.w, H = scr.h;
  let lv = GLOW.get(scr.canvas);
  if (!lv) {
    lv = [2, 4, 10].map(d => { const c = document.createElement('canvas'); c.width = Math.max(2, Math.round(W / d)); c.height = Math.max(2, Math.round(H / d)); return c; });
    GLOW.set(scr.canvas, lv);
  }
  let src: HTMLCanvasElement = scr.canvas;
  for (const c of lv) {
    const cx = c.getContext('2d')!;
    cx.globalCompositeOperation = 'copy'; cx.imageSmoothingEnabled = true;
    cx.drawImage(src, 0, 0, c.width, c.height);
    src = c;
  }
  x.save();
  x.globalCompositeOperation = 'lighter'; x.imageSmoothingEnabled = true;
  // el halo cercano (1/4) va bajo: con más, el texto chico se veía blando de cerca; el amplio (1/10) da la emisión
  x.globalAlpha = 0.075 * k; x.drawImage(lv[1], 0, 0, W, H);
  x.globalAlpha = 0.24 * k; x.drawImage(lv[2], 0, 0, W, H);
  x.restore();
  // estructura de píxeles del panel (rejilla oscura de 3 px con las columnas de subpíxel apenas teñidas): de lejos se
  // promedia en el mipmap y no se ve; de cerca, la pantalla se lee como una matriz real y no como una calcomanía
  x.save(); x.fillStyle = pixelPattern(x); x.fillRect(0, 0, W, H); x.restore();
  // viñeta elíptica: la retroiluminación cae un poco hacia los bordes
  x.save();
  x.translate(W / 2, H / 2); x.scale(W / 2, H / 2);
  const vg = x.createRadialGradient(0, 0, 0.55, 0, 0, 1.5);
  vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.5)');
  x.fillStyle = vg; x.fillRect(-1, -1, 2, 2);
  x.restore();
}

let pixCanvas: HTMLCanvasElement | null = null;
function pixelPattern(x: Ctx): CanvasPattern | string {
  if (!pixCanvas) {
    const c = document.createElement('canvas'); c.width = 3; c.height = 3;
    const g = c.getContext('2d')!;
    g.fillStyle = 'rgba(255,40,30,0.018)'; g.fillRect(0, 0, 1, 2);
    g.fillStyle = 'rgba(40,255,60,0.012)'; g.fillRect(1, 0, 1, 2);
    g.fillStyle = 'rgba(40,90,255,0.02)'; g.fillRect(2, 0, 1, 2);
    g.fillStyle = 'rgba(0,0,0,0.16)'; g.fillRect(0, 2, 3, 1);
    pixCanvas = c;
  }
  let pt = PIX.get(x);
  if (!pt) { pt = x.createPattern(pixCanvas, 'repeat') ?? 'rgba(0,0,0,0)'; PIX.set(x, pt); }
  return pt;
}
const PIX = new WeakMap<Ctx, CanvasPattern | string>();

function fitText(x: Ctx, s: string, maxW: number): string {
  if (x.measureText(s).width <= maxW) return s;
  let t = s;
  while (t.length > 3 && x.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return t + '…';
}

/** Barra segmentada (indicador de instrumento): celdas con separación, la última encendida en proporción; marca opcional. */
function bar(x: Ctx, px: number, py: number, w: number, h: number, f: number, col: string, mark?: number) {
  const fc = Math.max(0, Math.min(1, f));
  const n = Math.max(6, Math.min(40, Math.round(w / Math.max(6, h * 1.5))));
  const gap = Math.max(1.5, (w / n) * 0.2), sw = (w - gap * (n - 1)) / n;
  const lit = fc * n;
  for (let i = 0; i < n; i++) {
    const sx = px + i * (sw + gap);
    x.fillStyle = rgba(col, 0.13); x.fillRect(sx, py, sw, h);
    const a = Math.max(0, Math.min(1, lit - i));
    if (a > 0) { x.fillStyle = col; x.fillRect(sx, py, sw * a, h); }
  }
  if (mark !== undefined) {
    const mx = px + w * mark;
    x.fillStyle = '#000'; x.fillRect(mx - 3, py - 3, 6, h + 6);
    x.fillStyle = COL.white; x.fillRect(mx - 1.5, py - 3, 3, h + 6);
  }
}

/** Encendido/arranque: atenúa y muestra la secuencia de arranque. Devuelve false si la pantalla está apagada. */
export function powerOverlay(scr: Screen, now: number): boolean {
  const x = scr.ctx;
  if (scr.power <= 0.02) { x.fillStyle = '#000'; x.fillRect(0, 0, scr.w, scr.h); return false; }
  const age = now - scr.bootAt;
  if (age < 1.1) {
    const W = scr.w, H = scr.h;
    x.fillStyle = COL.bg; x.fillRect(0, 0, W, H);
    const k = Math.min(1, age / 0.9);
    // barrido de encendido de la retroiluminación y barra de autoprueba segmentada
    x.fillStyle = rgba(COL.amber, 0.08); x.fillRect(0, H * (1 - k) * 0.5, W, Math.max(2, H * k));
    x.fillStyle = rgba(COL.amber, 0.6); x.fillRect(0, H * 0.5 - 1, W * k, 2);
    const tall = H > 160;
    txt(x, 'AUTOPRUEBA', W / 2, H * (tall ? 0.45 : 0.7), H * (tall ? 0.1 : 0.5), COL.amber, 'center', SANS, 700);
    if (tall) bar(x, W * 0.3, H * 0.56, W * 0.4, H * 0.035, k, COL.amber);
    finish(scr, 0.8);
    return false;
  }
  return true;
}

export function dimOverlay(scr: Screen) {
  finish(scr);
  if (scr.power < 0.999) { scr.ctx.fillStyle = `rgba(0,0,0,${(1 - scr.power) * 0.85})`; scr.ctx.fillRect(0, 0, scr.w, scr.h); }
}

// ── OBJETIVO (frente izquierdo) ─────────────────────────────────────────────────
export function drawTarget(scr: Screen, sim: Simulation) {
  const W = scr.w, H = scr.h;
  const s = sim.ship;
  const tr = sim.targetId ? sim.kb.tracks.get(sim.targetId) : null;
  const nav = sim.navCtx;
  if (!tr || !nav?.target || s.systemId === 'transito') {
    const x = frame(scr, 'OBJETIVO');
    // sin objetivo pero con contactos en el modelo: los más cercanos, para elegir uno (Tab o clic en el cielo)
    if (s.systemId !== 'transito' && sim.kb.tracks.size) {
      const est = sim.shipEst();
      const near: { name: string; d: number; st: string }[] = [];
      for (const t of sim.kb.tracks.values()) {
        if (t.systemId !== s.systemId) continue;
        const p = sim.kb.predict(t.id, sim.t);
        if (p) near.push({ name: t.name, d: len(sub(p.r, est.r)), st: t.status });
      }
      near.sort((a, b) => a.d - b.d);
      if (near.length) {
        const L = W * 0.035, Rr = W * 0.965;
        txt(x, 'SIN OBJETIVO', L, H * 0.27, H * 0.095, COL.amber, 'left', SANS, 700);
        txt(x, 'Tab o clic sobre él en el cielo', Rr, H * 0.27, H * 0.06, COL.grey, 'right', SANS, 500);
        label(x, 'CONTACTOS MÁS CERCANOS', L, H * 0.375, H * 0.052);
        x.fillStyle = 'rgba(255,190,110,0.16)'; x.fillRect(L, H * 0.395, Rr - L, 1.5);
        near.slice(0, 5).forEach((c, i) => {
          const y = H * (0.49 + i * 0.105);
          const col = c.st === 'observado' ? COL.white : COL.violet;
          x.fillStyle = col; x.beginPath(); x.moveTo(L + H * 0.02, y - H * 0.055); x.lineTo(L + H * 0.04, y - H * 0.035); x.lineTo(L + H * 0.02, y - H * 0.015); x.lineTo(L, y - H * 0.035); x.closePath();
          if (c.st === 'observado') x.fill(); else { x.strokeStyle = col; x.lineWidth = 1.5; x.stroke(); }
          x.font = `500 ${Math.round(H * 0.068)}px ${SANS}`;
          txt(x, fitText(x, c.name, W * 0.5), L + H * 0.07, y, H * 0.068, i === 0 ? COL.white : '#d6dade', 'left', SANS, 500);
          value(x, fmtKm(c.d), Rr, y, H * 0.072, i === 0 ? COL.white : '#d6dade', W * 0.36);
          if (i < 4) { x.fillStyle = 'rgba(255,190,110,0.07)'; x.fillRect(L, y + H * 0.028, Rr - L, 1); }
        });
        return;
      }
    }
    // retícula vacía de fondo: la pantalla "espera" un objetivo
    const cx = W / 2, cy = H * 0.56, r = H * 0.3;
    x.strokeStyle = rgba(COL.amber, 0.12); x.lineWidth = 2;
    x.beginPath(); x.arc(cx, cy, r, 0, 7); x.stroke();
    x.beginPath(); x.arc(cx, cy, r * 0.55, 0, 7); x.stroke();
    x.beginPath(); x.moveTo(cx - r * 1.25, cy); x.lineTo(cx - r * 0.2, cy); x.moveTo(cx + r * 0.2, cy); x.lineTo(cx + r * 1.25, cy); x.stroke();
    txt(x, s.systemId === 'transito' ? 'EN TRÁNSITO' : 'SIN OBJETIVO', W / 2, H * 0.55, H * 0.12, COL.amber, 'center', SANS, 700);
    txt(x, s.systemId === 'transito' ? '' : 'Tab o clic sobre él en el cielo', W / 2, H * 0.68, H * 0.065, COL.grey, 'center', SANS, 500);
    return;
  }
  const x = frame(scr, 'OBJETIVO', COL.amber, tr.name.toUpperCase(), COL.white);
  const t = nav.target;
  const d = len(t.rRel);
  const vrel = len(t.vRel);
  const cl = dot(scale(t.vRel, -1), norm(t.rRel)); // >0: acercándose
  // valores principales
  const L = W * 0.035, colV = W * 0.61;
  const rows: [string, string, string][] = [
    ['DIST', fmtKm(d), COL.white],
    ['V REL', fmtSpeed(vrel), COL.white],
    ['CIERRE', `${cl >= 0 ? '▼ ' : '▲ '}${fmtSpeed(Math.abs(cl))}`, cl >= 0 ? COL.cyan : COL.amber],
  ];
  rows.forEach(([k, v, c], i) => {
    const y = H * (0.33 + i * 0.165);
    label(x, k, L, y, H * 0.066);
    value(x, v, colV, y, H * 0.13, c, colV - L - W * 0.15);
    x.fillStyle = 'rgba(255,190,110,0.09)'; x.fillRect(L, y + H * 0.04, colV - L, 1.5);
  });
  // separador entre datos y gráfico
  x.fillStyle = 'rgba(255,190,110,0.12)'; x.fillRect(W * 0.655, H * 0.17, 1.5, H * 0.75);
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
  if (state) {
    x.font = `700 ${Math.round(H * 0.062)}px ${SANS}`;
    const st = fitText(x, state, W * 0.56);
    chip(x, L - W * 0.008, H * 0.795, Math.min(W * 0.6, x.measureText(st).width + W * 0.05), H * 0.095, stCol);
    txt(x, st, L + W * 0.016, H * 0.865, H * 0.062, stCol, 'left', SANS, 700);
  }
  // criterios de captura (sólo cerca del puerto)
  if (stationDef(sim.targetId) && d < 150 && !s.docked) {
    const fwd = qRotate(s.q, v3(1, 0, 0));
    const ang = t.portAxis ? Math.acos(Math.max(-1, Math.min(1, dot(fwd, scale(norm(t.portAxis), -1))))) * 57.3 : 99;
    const ok = [d < DOCK_CONTACT, vrel < 0.35, ang < 10];
    ['CONTACTO', 'VEL <0,35', 'ÁNG <10°'].forEach((k, i) => txt(x, `${ok[i] ? '■' : '□'} ${k}`, L + i * W * 0.21, H * 0.965, H * 0.064, ok[i] ? COL.cyan : COL.grey, 'left', SANS, 600));
  } else {
    const p = sim.kb.predict(tr.id, sim.t);
    const age = sim.t - tr.lastEmit;
    const ageTxt = !Number.isFinite(age) ? '' : age > 3e7 ? `dato de hace ${fmt(age / 3.15576e7, 1)} años` : age > 3600 ? `dato de hace ${fmtDuration(age)}` : 'dato reciente';
    x.font = `500 ${Math.round(H * 0.062)}px ${SANS}`;
    txt(x, fitText(x, `σ ${p ? fmtKm(p.sigma) : '—'} · ${ageTxt}${tr.status !== 'observado' ? ' · ' + tr.status.toUpperCase() : ''}`, W * 0.6), L, H * 0.965, H * 0.062, tr.status === 'observado' ? COL.grey : COL.violet, 'left', SANS);
  }
  // representación del objetivo + esfera de marcación (dónde está respecto de la proa)
  const cx = W * 0.82, cy = H * 0.5, R = H * 0.2;
  drawIcon(x, tr.kind, cx, cy - R * 0.55, R * 0.62, tr.id);
  const rb = qRotateInv(s.q, norm(t.rRel)); // marco nave: x adelante, y izq, z arriba
  const off = Math.acos(Math.max(-1, Math.min(1, rb.x)));
  const r2 = Math.hypot(rb.y, rb.z) || 1;
  const bx = cx + (-rb.y / r2) * Math.min(1, off / Math.PI) * R * 0.95, by = cy + R * 0.95 + (-rb.z / r2) * Math.min(1, off / Math.PI) * R * 0.95;
  // esfera de marcación: fondo, anillos (90° y 180° de la proa), cruz y marcas cada 45°
  const bcx = cx, bcy = cy + R * 0.95, BR = R * 0.95;
  const bg = x.createRadialGradient(bcx, bcy - BR * 0.3, BR * 0.1, bcx, bcy, BR);
  bg.addColorStop(0, 'rgba(255,179,71,0.1)'); bg.addColorStop(1, 'rgba(255,179,71,0.02)');
  x.fillStyle = bg; x.beginPath(); x.arc(bcx, bcy, BR, 0, 7); x.fill();
  x.strokeStyle = COL.amberDim; x.lineWidth = 2;
  x.beginPath(); x.arc(bcx, bcy, BR, 0, 7); x.stroke();
  x.strokeStyle = rgba(COL.amber, 0.3); x.lineWidth = 1.5;
  x.beginPath(); x.arc(bcx, bcy, BR * 0.5, 0, 7); x.stroke();
  x.beginPath(); x.moveTo(bcx - BR, bcy); x.lineTo(bcx + BR, bcy); x.moveTo(bcx, bcy - BR); x.lineTo(bcx, bcy + BR); x.stroke();
  x.strokeStyle = COL.amberDim; x.lineWidth = 2;
  x.beginPath();
  for (let a = 0; a < 360; a += 45) { const c = Math.cos(a * Math.PI / 180), sn = Math.sin(a * Math.PI / 180); x.moveTo(bcx + c * BR, bcy + sn * BR); x.lineTo(bcx + c * BR * 0.9, bcy + sn * BR * 0.9); }
  x.stroke();
  const dotCol = rb.x >= 0 ? COL.cyan : COL.amber;
  x.strokeStyle = rgba(dotCol, 0.5); x.lineWidth = 2;
  x.beginPath(); x.arc(bx, by, H * 0.045, 0, 7); x.stroke();
  x.fillStyle = dotCol;
  x.beginPath(); x.arc(bx, by, H * 0.024, 0, 7); x.fill();
  txt(x, `${fmt(off * 57.3, 0)}° PROA`, cx, H * 0.965, H * 0.062, COL.grey, 'center', SANS, 600);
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
  const s = sim.ship;
  const x = frame(scr, 'TÁCTICA · MODELO', COL.cyan, s.systemId === 'transito' ? '' : `alcance ${fmtKm(view.range)}`, '#86cde3');
  const W = scr.w, H = scr.h;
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
  // plano del sistema: disco iluminado, radios cada 30° y escala de marcación cada 10° en el anillo exterior
  {
    const RR = comp(range) * Rpx;
    x.save(); x.translate(cx, cy); x.scale(1.35, 0.55);
    const pg = x.createRadialGradient(0, 0, 0, 0, 0, RR);
    pg.addColorStop(0, 'rgba(89,216,255,0.09)'); pg.addColorStop(0.7, 'rgba(89,216,255,0.035)'); pg.addColorStop(1, 'rgba(89,216,255,0.0)');
    x.fillStyle = pg; x.beginPath(); x.arc(0, 0, RR, 0, 7); x.fill();
    x.restore();
    x.strokeStyle = 'rgba(89,216,255,0.1)'; x.lineWidth = 1.5; x.beginPath();
    for (let a = 0; a < 360; a += 30) { const c = Math.cos(a * Math.PI / 180), sn = Math.sin(a * Math.PI / 180); x.moveTo(cx, cy); x.lineTo(cx + c * RR * 1.35, cy + sn * RR * 0.55); }
    x.stroke();
    x.strokeStyle = 'rgba(89,216,255,0.45)'; x.lineWidth = 1.5; x.beginPath();
    for (let a = 0; a < 360; a += 10) {
      const c = Math.cos(a * Math.PI / 180), sn = Math.sin(a * Math.PI / 180), k = a % 30 === 0 ? 0.93 : 0.965;
      x.moveTo(cx + c * RR * 1.35, cy + sn * RR * 0.55); x.lineTo(cx + c * RR * 1.35 * k, cy + sn * RR * 0.55 * k);
    }
    x.stroke();
    // proa: hacia arriba en esta vista
    x.fillStyle = COL.cyan; x.beginPath(); x.moveTo(cx, cy - RR * 0.55 - 2); x.lineTo(cx - 7, cy - RR * 0.55 - 13); x.lineTo(cx + 7, cy - RR * 0.55 - 13); x.closePath(); x.fill();
  }
  // anillos de distancia (logarítmicos) en el plano
  x.lineWidth = 1.5;
  let lastLx = -1e9;
  for (const f of [1e-3, 1e-2, 0.1, 1]) {
    const rr = comp(range * f) * Rpx;
    x.strokeStyle = f === 1 ? COL.cyanDim : 'rgba(36,94,112,0.55)';
    x.beginPath(); x.ellipse(cx, cy, rr * 1.35, rr * 0.55, 0, 0, 7); x.stroke();
    // rótulo en el extremo derecho del anillo, sólo si no se pisa con el anterior
    const lx = cx + rr * 1.35 + 4;
    if (lx - lastLx > H * 0.24 && lx < W * 0.88) { txt(x, fmtKm(range * f), lx, cy + H * 0.02, H * 0.055, '#5fb0c8', 'left', SANS, 600); lastLx = lx; }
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
    label(x, 'V', W * 0.03, H * 0.965, H * 0.058, COL.cyanDim);
    txt(x, `${fmtSpeed(len(rel0.v))} · ${ref.name}`, W * 0.03 + H * 0.07, H * 0.965, H * 0.066, COL.cyan, 'left', SANS, 600);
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
    const size = H * (it.isT ? 0.068 : 0.058);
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
  txt(x, `PROA ${tilt >= 0 ? '+' : ''}${fmt(Math.asin(Math.max(-1, Math.min(1, tilt))) * 57.3, 0)}° · TECHO ${dot(upB, nrm) >= 0 ? '▲' : '▼'}`, W * 0.97, H * 0.965, H * 0.06, COL.grey, 'right', SANS, 600);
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
  const s = sim.ship, t = s.tel;
  const x = frame(scr, scr.flush ? 'SISTEMAS NAVE' : 'NAVE', COL.amber, (s.model ?? 'golondrina').toUpperCase(), COL.grey);
  const W = scr.w, H = scr.h;
  // Δv por etapas (los tanques desmontables se sueltan al vaciarse), sin la reserva
  const dv = fsDv(fuelState(s), 0);
  const L = W * 0.035, C2 = W * 0.525;
  const CW = W * 0.44;
  const row = (col: number, i: number, k: string, v: string, f: number | null, c = COL.white, mark?: number, barCol = COL.amber) => {
    const y = H * (0.255 + i * 0.152);
    const ls = H * 0.056;
    label(x, k, col, y, ls);
    x.letterSpacing = `${Math.max(1, Math.round(ls * 0.1))}px`; x.font = `600 ${Math.round(ls)}px ${SANS}`;
    const lw = x.measureText(k).width; x.letterSpacing = '0px';
    value(x, v, col + CW, y, H * 0.1, c, CW - lw - W * 0.02);
    if (f !== null) bar(x, col, y + H * 0.028, CW, H * 0.028, f, barCol, mark);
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
    const wc = w0.level === 'red' ? COL.red : COL.amber;
    chip(x, W * 0.02, H * 0.86, W * 0.96, H * 0.12, wc, w0.level === 'red' ? 0.2 : 0.13);
    x.font = `700 ${Math.round(H * 0.065)}px ${SANS}`;
    txt(x, fitText(x, `${w0.level === 'red' ? '▲ ' : '△ '}${w0.text}${ws.length > 1 ? `  (+${ws.length - 1})` : ''}`, W * 0.9), L + W * 0.01, H * 0.945, H * 0.065, wc, 'left', SANS, 700);
  } else {
    const ok = s.docked ? `Umbilical de ${stationDef(s.docked)?.short ?? 'la estación'} conectado` : 'Sin advertencias';
    x.fillStyle = s.docked ? COL.cyan : COL.green; x.beginPath(); x.arc(L + H * 0.018, H * 0.935, H * 0.016, 0, 7); x.fill();
    txt(x, ok, L + H * 0.055, H * 0.958, H * 0.066, COL.grey, 'left', SANS, 500);
  }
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

const POINT_LABEL: Record<string, string> = { off: 'MANUAL', hold: 'MANTENER', killrot: 'ANULAR ROT', prograde: 'PRÓGRADO', retrograde: 'RETRÓGRADO', normal: 'NORMAL', antinormal: 'ANTINORMAL', radialout: 'RADIAL +', radialin: 'RADIAL −', target: 'OBJETIVO', antitarget: 'OPUESTO OBJ', node: 'NODO', custom: 'DIRECCIÓN', sombra: 'SOMBRA LH₂' };
export function drawStrip(scr: Screen, sim: Simulation) {
  const x = frame(scr, '');
  const W = scr.w, H = scr.h;
  const s = sim.ship;
  const act = sim.lastAct;
  const applied = act ? act.thrustMain / SHIP.main.thrust : 0;
  const rcs = act ? act.mdotRcs > 1e-5 : false;
  const fs = H * 0.42;
  // separadores de grupo (empuje · modo y asistente · pliegue)
  x.fillStyle = 'rgba(255,190,110,0.16)';
  for (const sx of [0.172, 0.575]) x.fillRect(W * sx, H * 0.16, 2, H * 0.68);
  // empuje solicitado / aplicado
  label(x, 'EMPUJE', W * 0.008, H * 0.42, H * 0.31);
  bar(x, W * 0.008, H * 0.55, W * 0.15, H * 0.15, sim.pilot.throttle, COL.amberDim);
  bar(x, W * 0.008, H * 0.75, W * 0.15, H * 0.15, applied, COL.white);
  txt(x, `${fmt(applied * 100, 0)} %`, W * 0.16, H * 0.42, fs, applied > 0 ? COL.white : COL.grey, 'right', MONO, 600);
  // modo de propulsión
  const mode = applied > 0 ? 'PRINCIPAL' : rcs ? 'RCS' : s.docked ? 'ACOPLADA' : 'INERCIAL';
  txt(x, mode, W * 0.228, H * 0.68, fs * 0.78, applied > 0 ? COL.white : rcs ? COL.cyan : s.docked ? COL.cyan : COL.grey, 'center', SANS, 600);
  // asistentes
  const ap = sim.ap;
  const ptLabel = POINT_LABEL;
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
      x.beginPath(); x.roundRect(px, H * 0.2, W * 0.056, H * 0.62, H * 0.08);
      x.fillStyle = r.ok ? 'rgba(182,155,255,0.24)' : 'rgba(255,190,110,0.06)'; x.fill();
      x.lineWidth = 1.5; x.strokeStyle = r.ok ? 'rgba(182,155,255,0.75)' : 'rgba(255,190,110,0.18)'; x.stroke();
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

// ── Tablero de la Hornero: franja compacta, condiciones del pliegue, indicadores verticales y tendencia ──
/** Nombre corto del asistente de actitud o traslación en curso. */
function assistLabel(sim: Simulation): string {
  const ap = sim.ap;
  if (sim.ai.active) return 'IA ' + PHASE_LABEL[sim.ai.phase];
  if (ap.burn?.active) return sim.t < ap.burn.tStart ? `ENC. ${fmtDuration(ap.burn.tStart - sim.t)}` : `Δv ${fmt(len(ap.burn.dvRemaining), 1)}`;
  if (ap.trans !== 'off') return ap.trans === 'approach' ? 'APROX' : ap.trans === 'matchvel' ? 'IGUALAR' : 'ESTACIÓN';
  return POINT_LABEL[ap.point] ?? ap.point.toUpperCase();
}

/** Modo de propulsión y asistente en un recuadro, empuje solicitado y aplicado, y aceleración temporal. */
export function drawStripCompact(scr: Screen, sim: Simulation) {
  const x = frame(scr, ''), W = scr.w, H = scr.h, act = sim.lastAct, s = sim.ship;
  const applied = act ? act.thrustMain / SHIP.main.thrust : 0, rcs = act ? act.mdotRcs > 1e-5 : false;
  const mode = applied > 0 ? 'PRINCIPAL' : rcs ? 'RCS' : s.docked ? 'ACOPLADA' : 'INERCIAL';
  const col = applied > 0 ? COL.amber : COL.cyan;
  x.fillStyle = rgba(col, 0.1); x.beginPath(); x.roundRect(W * 0.01, H * 0.12, W * 0.55, H * 0.76, H * 0.1); x.fill();
  x.strokeStyle = rgba(col, 0.75); x.lineWidth = 2.5; x.stroke();
  let fs = H * 0.44; const t = `${mode} · ${assistLabel(sim)}`;
  x.font = `600 ${Math.round(fs)}px ${SANS}`;
  while (fs > H * 0.3 && x.measureText(t).width > W * 0.52) { fs -= 1; x.font = `600 ${Math.round(fs)}px ${SANS}`; }
  txt(x, fitText(x, t, W * 0.52), W * 0.285, H * 0.5 + fs * 0.35, fs, '#dff6ff', 'center', SANS, 600);
  label(x, 'EMPUJE', W * 0.595, H * 0.5, H * 0.3, '#c3ccd4');
  txt(x, `${fmt(applied * 100, 0)} %`, W * 0.84, H * 0.52, H * 0.42, applied > 0 ? COL.white : COL.grey, 'right', MONO, 600);
  bar(x, W * 0.595, H * 0.64, W * 0.245, H * 0.1, sim.pilot.throttle, COL.amberDim);
  bar(x, W * 0.595, H * 0.78, W * 0.245, H * 0.1, applied, COL.white);
  const wl = WARP_LEVELS[sim.warpIdx];
  txt(x, `×${wl >= 1e6 ? fmt(wl / 1e6, 0) + ' M' : wl.toLocaleString('es-AR')}`, W * 0.99, H * 0.66, H * (wl >= 1e4 ? 0.34 : 0.44), wl > 1 ? COL.amber : COL.grey, 'right', MONO, 600);
}

/** Condiciones del pliegue (o avance de la formación y del tránsito). */
export function drawFold(scr: Screen, sim: Simulation) {
  const x = frame(scr, ''), W = scr.w, H = scr.h;
  const forming = sim.warp.phase === 'forming', tr = sim.warp.phase === 'transit' ? sim.warp.transit : null;
  if (forming || tr) {
    const f = tr ? transitProgress(tr, sim.t) : sim.warp.formEnergyPaid / WARP.formationEnergy;
    txt(x, `${tr ? 'TRÁNSITO' : 'FORMANDO CAMPO'} ${fmt(f * 100, tr ? 1 : 0)} %`, W * 0.02, H * 0.66, H * 0.42, COL.violet, 'left', SANS, 600);
    bar(x, W * 0.45, H * 0.32, W * 0.53, H * 0.36, f, COL.violet);
    return;
  }
  const rd = warpReadiness(sim), all = rd.every(r => r.ok);
  label(x, all ? 'PLIEGUE LISTO' : 'PLIEGUE', W * 0.015, H * 0.63, H * 0.34, all ? COL.violet : COL.grey);
  const x0 = W * (all ? 0.27 : 0.17), w = (W * 0.99 - x0) / rd.length;
  rd.forEach((r, i) => {
    x.beginPath(); x.roundRect(x0 + i * w + 4, H * 0.17, w - 8, H * 0.66, H * 0.1);
    x.fillStyle = r.ok ? 'rgba(182,155,255,0.2)' : 'rgba(200,210,220,0.04)'; x.fill();
    x.lineWidth = 2; x.strokeStyle = r.ok ? 'rgba(182,155,255,0.7)' : 'rgba(200,210,220,0.16)'; x.stroke();
    txt(x, r.k, x0 + (i + 0.5) * w, H * 0.63, H * 0.36, r.ok ? '#dccfff' : COL.grey, 'center', SANS, 600);
  });
}

/** Escala vertical graduada con números a la izquierda. */
function vScale(x: Ctx, sx: number, y0: number, y1: number, n: number, text: (i: number) => string, size: number) {
  x.strokeStyle = 'rgba(200,210,220,0.55)'; x.lineWidth = 2; x.beginPath();
  for (let i = 0; i <= n; i++) { const y = y0 + (y1 - y0) * i / n, big = i % 2 === 0; x.moveTo(sx - (big ? 16 : 9), y); x.lineTo(sx, y); }
  x.stroke();
  for (let i = 0; i <= n; i += 2) txt(x, text(i), sx - 22, y0 + (y1 - y0) * i / n + size * 0.36, size, COL.grey, 'right', SANS, 500);
}

/** Alineación con el objetivo: cuánto se aparta de la proa en altura y de costado (±20°), para apuntar y acoplar. */
export function drawGaugeDock(scr: Screen, sim: Simulation) {
  const x = frame(scr, ''), W = scr.w, H = scr.h, s = sim.ship, t = sim.navCtx?.target;
  txt(x, 'ACOPLE', W * 0.52, H * 0.07, H * 0.055, '#c3ccd4', 'center', SANS, 600);
  const y0 = H * 0.12, y1 = H * 0.88, cy = (y0 + y1) / 2, cx = W * 0.62, hw = W * 0.26;
  x.strokeStyle = 'rgba(200,210,220,0.25)'; x.lineWidth = 2; x.strokeRect(cx - hw, y0, hw * 2, y1 - y0);
  vScale(x, cx - hw, y0, y1, 8, i => String(20 - i * 5), H * 0.042);
  x.strokeStyle = 'rgba(200,210,220,0.3)'; x.beginPath(); x.moveTo(cx - hw, cy); x.lineTo(cx + hw, cy); x.moveTo(cx, y0); x.lineTo(cx, y1); x.stroke();
  if (s.docked) {
    x.strokeStyle = COL.amber; x.lineWidth = 3; x.beginPath(); x.moveTo(cx - hw * 0.8, cy); x.lineTo(cx + hw * 0.8, cy); x.moveTo(cx, cy - hw * 0.8); x.lineTo(cx, cy + hw * 0.8); x.stroke();
    txt(x, 'FIJADA', W * 0.52, H * 0.965, H * 0.055, COL.cyan, 'center', SANS, 700);
    return;
  }
  if (!t || s.systemId === 'transito') { txt(x, 'SIN OBJ.', W * 0.52, H * 0.965, H * 0.055, COL.grey, 'center', SANS, 600); return; }
  const d = qRotateInv(s.q, norm(t.rRel)), el = Math.asin(Math.max(-1, Math.min(1, d.z))) * 57.3, az = Math.atan2(-d.y, d.x) * 57.3;
  const k = (v: number) => Math.max(-1, Math.min(1, v / 20)), px = cx + k(az) * hw, py = cy - k(el) * (y1 - y0) / 2, ok = Math.abs(az) < 2 && Math.abs(el) < 2;
  x.strokeStyle = ok ? COL.cyan : COL.amber; x.fillStyle = x.strokeStyle; x.lineWidth = 3;
  x.beginPath(); x.moveTo(cx - hw, py); x.lineTo(cx + hw, py); x.moveTo(px, y0); x.lineTo(px, y1); x.stroke();
  x.beginPath(); x.moveTo(px, py - 8); x.lineTo(px + 8, py); x.lineTo(px, py + 8); x.lineTo(px - 8, py); x.fill();
  txt(x, d.x < 0 ? 'ATRÁS' : ok ? 'EN EJE' : 'DESVÍO', W * 0.52, H * 0.965, H * 0.055, ok ? COL.cyan : COL.grey, 'center', SANS, 600);
}

/** Propelente: hidrógeno líquido (columna ancha) e hidracina (columna fina), en fracción de la capacidad. */
export function drawGaugeProp(scr: Screen, sim: Simulation) {
  const x = frame(scr, ''), W = scr.w, H = scr.h, s = sim.ship;
  txt(x, 'LH₂', W * 0.54, H * 0.07, H * 0.055, '#c3ccd4', 'center', SANS, 600);
  const y0 = H * 0.12, y1 = H * 0.88, f = Math.max(0, Math.min(1, lh2Total(s) / lh2Capacity())), h = Math.max(0, Math.min(1, s.n2h4 / SHIP.hydrazineMax));
  vScale(x, W * 0.4, y0, y1, 10, i => String(100 - i * 10), H * 0.042);
  const col = (px: number, w: number, k: number, c: string) => {
    x.strokeStyle = 'rgba(200,210,220,0.3)'; x.lineWidth = 2; x.strokeRect(px, y0, w, y1 - y0);
    const g = x.createLinearGradient(px, 0, px + w, 0); g.addColorStop(0, rgba(c, 0.55)); g.addColorStop(0.5, rgba(c, 0.95)); g.addColorStop(1, rgba(c, 0.55));
    x.fillStyle = g; x.fillRect(px + 3, y1 - (y1 - y0 - 6) * k - 3, w - 6, (y1 - y0 - 6) * k);
  };
  col(W * 0.45, W * 0.24, f, f < 0.07 ? COL.red : f < 0.2 ? COL.amber : '#9fe6cf');
  col(W * 0.77, W * 0.11, h, h < 0.1 ? COL.red : COL.amber);
  txt(x, 'RCS', W * 0.825, H * 0.07, H * 0.045, COL.grey, 'center', SANS, 600);
  txt(x, 'PROPELENTE', W * 0.52, H * 0.965, H * 0.055, '#c3ccd4', 'center', SANS, 600);
}

/** Tendencia de temperaturas: últimos ~2 min de pantalla del primario, el anillo y la cabina, cada uno en su rango. */
const TREND = new WeakMap<Screen, { t: number; v: number[][] }>();
export function drawTrend(scr: Screen, sim: Simulation, now: number) {
  const x = frame(scr, ''), W = scr.w, H = scr.h, s = sim.ship;
  let h = TREND.get(scr); if (!h) { h = { t: -1e9, v: [[], [], []] }; TREND.set(scr, h); }
  if (now - h.t > 1) { h.t = now; [s.tPrimary / 760, s.tRing / WARP.ringFailT, (s.tCabin - 270) / 60].forEach((q, i) => { h.v[i].push(Math.max(0, Math.min(1, q))); if (h.v[i].length > 120) h.v[i].shift(); }); }
  txt(x, 'TEMP.', W * 0.06, H * 0.14, H * 0.12, '#c3ccd4', 'left', SANS, 600);
  const x0 = W * 0.08, y0 = H * 0.2, y1 = H * 0.92;
  x.strokeStyle = 'rgba(200,210,220,0.45)'; x.lineWidth = 2; x.beginPath(); x.moveTo(x0, y0); x.lineTo(x0, y1); x.lineTo(W * 0.96, y1); x.stroke();
  [COL.amber, COL.violet, COL.cyan].forEach((c, i) => {
    const v = h.v[i]; x.strokeStyle = c; x.lineWidth = 3; x.beginPath();
    if (v.length < 2) { const y = y1 - (v[0] ?? 0) * (y1 - y0); x.moveTo(x0, y); x.lineTo(W * 0.96, y); }
    else v.forEach((q, j) => { const px = x0 + (W * 0.96 - x0) * (j + 120 - v.length) / 119, y = y1 - q * (y1 - y0); if (j) x.lineTo(px, y); else x.moveTo(px, y); });
    x.stroke();
  });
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
    x.fillStyle = col; x.fillRect(0, H * 0.18, Math.max(4, W * 0.006), H * 0.64);
    x.save(); x.beginPath(); x.rect(W * 0.012, 0, W, H); x.clip();
    txt(x, lastMsg.text, W * 0.02 - scroll, H * 0.68, H * 0.5, col, 'left', SANS, 500);
    x.restore();
    return;
  }
  const m = sim.mission;
  const step = STEPS[m.idx];
  // una espera larga del piloto IA se anuncia en la fascia: el salto es la acción obvia y no hace falta abrir NAV
  const wait = skipHint(sim);
  if (wait && (sim.ai.active || sim.ap.burn?.active || sim.warp.phase === 'transit')) {
    x.fillStyle = wait.startsWith('⏩') ? COL.cyan : COL.red;
    x.fillRect(0, H * 0.18, Math.max(4, W * 0.006), H * 0.64);
    marquee(x, wait, W * 0.02, W * 0.86, H * 0.68, H * 0.44, wait.startsWith('⏩') ? COL.cyan : COL.red, nowReal, W);
    txt(x, '[1]', W * 0.98, H * 0.68, H * 0.42, COL.amberDim, 'right', SANS, 600);
    return;
  }
  if (guideText && !m.finished) {
    x.fillStyle = COL.cyan; x.fillRect(0, H * 0.18, Math.max(4, W * 0.006), H * 0.64);
    marquee(x, '▸ ' + guideText, W * 0.02, W * 0.86, H * 0.68, H * 0.44, COL.cyan, nowReal, W);
    txt(x, '[4]', W * 0.98, H * 0.68, H * 0.42, COL.amberDim, 'right', SANS, 600);
    return;
  }
  const t = m.free ? `VIAJE LIBRE DESDE ${m.free.toUpperCase()} · destino + piloto IA (Y)` : m.finished ? 'EXPEDICIÓN COMPLETADA' : step.title.replace(/^\d+ · /, `${m.idx + 1}/${STEPS.length} · `);
  x.fillStyle = COL.amber; x.fillRect(0, H * 0.18, Math.max(4, W * 0.006), H * 0.64);
  marquee(x, t, W * 0.02, W * 0.86, H * 0.68, H * 0.46, COL.amber, nowReal, W);
  txt(x, '[4]', W * 0.98, H * 0.68, H * 0.42, COL.amberDim, 'right', SANS, 600);
}

/**
 * Texto de una línea que no se trunca: si no entra en `maxW`, se desplaza de ida y vuelta (pausa al principio y al
 * final) dentro de una ventana recortada con los bordes fundidos, como el rótulo de un anunciador de mensajes.
 */
function marquee(x: Ctx, s: string, x0: number, maxW: number, y: number, size: number, col: string, now: number, W: number) {
  // primero se achica un poco (hasta el 80 %); recién si igual no entra, se desplaza
  let tw = 0;
  for (let k = 1; k >= 0.79; k -= 0.035) { x.font = `600 ${Math.round(size * k)}px ${SANS}`; tw = x.measureText(s).width; if (tw <= maxW) { size *= k; break; } if (k - 0.035 < 0.79) size *= k; }
  if (tw <= maxW) { txt(x, s, x0, y, size, col, 'left', SANS, 600); return; }
  // no entra ni achicado: se parte en páginas por los « · » y se alternan cada ~3 s con un fundido corto; en cualquier
  // instante se lee una página completa desde su comienzo (nunca un texto cortado a la mitad)
  x.font = `600 ${Math.round(size)}px ${SANS}`;
  const parts = s.split(' · '), pages: string[] = [];
  for (const p of parts) {
    const last = pages.length ? pages[pages.length - 1] : null;
    if (last !== null && x.measureText(last + ' · ' + p).width <= maxW) pages[pages.length - 1] = last + ' · ' + p;
    else pages.push(p);
  }
  // la primera página (el comienzo del mensaje) queda más tiempo que las continuaciones, que llevan «…» adelante
  const durs = pages.map((_, k) => k === 0 ? 7 : 2.4), cyc = durs.reduce((p, q) => p + q, 0);
  let t = now % cyc, i = 0;
  while (i < pages.length - 1 && t >= durs[i]) { t -= durs[i]; i++; }
  const ph = t / durs[i], a = Math.min(1, ph * 12, (1 - ph) * 12);
  x.save(); x.globalAlpha = Math.max(0.15, a);
  txt(x, fitText(x, (i ? '… ' : '') + pages[i], maxW), x0, y, size, col, 'left', SANS, 600);
  x.restore();
  // indicador de página: puntos chicos al final de la ventana
  for (let k = 0; k < pages.length; k++) { x.fillStyle = k === i ? col : rgba(col, 0.25); x.fillRect(x0 + maxW + W * 0.004 + k * W * 0.008, y - size * 0.95, W * 0.005, W * 0.005); }
  void W;
}

export function drawChrono(scr: Screen, sim: Simulation) {
  const x = frame(scr, '');
  const W = scr.w, H = scr.h;
  // el desfase de tiempo propio a la derecha; la fecha se achica si hace falta para no pisarlo
  const off = sim.ship.properTimeOffset * 1e3;
  const tau = `τ${off < 0 ? '−' : '+'}${fmt(Math.abs(off), 2)}ms`;
  x.font = `500 ${Math.round(H * 0.27)}px ${MONO}`;
  const tw = x.measureText(tau).width;
  txt(x, tau, W * 0.975, H * 0.66, H * 0.27, COL.grey, 'right', MONO, 500);
  label(x, 'MT', W * 0.025, H * 0.66, H * 0.26);
  x.letterSpacing = `${Math.max(1, Math.round(H * 0.026))}px`; x.font = `600 ${Math.round(H * 0.26)}px ${SANS}`;
  const x0 = W * 0.04 + x.measureText('MT').width; x.letterSpacing = '0px';
  const date = fmtDate(sim.t);
  const maxW = W * 0.975 - tw - W * 0.025 - x0;
  let sz = H * 0.46;
  x.font = `600 ${Math.round(sz)}px ${MONO}`;
  while (sz > H * 0.25 && x.measureText(date).width > maxW) { sz -= 1; x.font = `600 ${Math.round(sz)}px ${MONO}`; }
  txt(x, date, x0, H * 0.68, sz, COL.white, 'left', MONO, 600);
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
  const hint = skipHint(sim);
  if (hint) lines.push(hint);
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

/** Grano fino del aluminio anodizado de la placa (patrón precalculado: ruido + cepillado horizontal). */
let plateCanvas: HTMLCanvasElement | null = null;
function platePattern(x: Ctx): CanvasPattern | string {
  if (!plateCanvas) {
    const S = 128, c = document.createElement('canvas'); c.width = c.height = S;
    const g = c.getContext('2d')!;
    g.fillStyle = '#07080a'; g.fillRect(0, 0, S, S);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 1400; i++) { const v = 8 + rnd() * 10; g.fillStyle = `rgba(${v + 4},${v + 6},${v + 9},0.55)`; g.fillRect(rnd() * S, rnd() * S, 1 + rnd() * 2, 1); }
    for (let yy = 0; yy < S; yy += 2) { g.fillStyle = `rgba(255,255,255,${0.006 + rnd() * 0.01})`; g.fillRect(0, yy, S, 1); }
    plateCanvas = c;
  }
  return x.createPattern(plateCanvas, 'repeat') ?? '#07080a';
}

/** Pozo de la tecla: hueco en la placa (sombra de contacto arriba, filo de luz abajo). */
function keyWell(x: Ctx, px: number, py: number, w: number, h: number, r: number, m: number) {
  roundRect(x, px - m, py - m, w + 2 * m, h + 2 * m, r + m * 0.6);
  x.fillStyle = '#010102'; x.fill();
  x.fillStyle = 'rgba(255,255,255,0.07)'; x.fillRect(px - m + r, py + h + m - 1.5, w + 2 * m - 2 * r, 1.5);
}

/** Lente de la tecla: vidrio ahumado con oclusión del bisel arriba y reflejo especular en la mitad superior. */
function keyGlass(x: Ctx, px: number, py: number, w: number, h: number, r: number, lit: boolean) {
  x.save(); roundRect(x, px, py, w, h, r); x.clip();
  const ao = x.createLinearGradient(0, py, 0, py + h * 0.22);
  ao.addColorStop(0, lit ? 'rgba(0,0,0,0.32)' : 'rgba(0,0,0,0.65)'); ao.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = ao; x.fillRect(px, py, w, h * 0.22);
  const sp = x.createLinearGradient(0, py, 0, py + h * 0.5);
  sp.addColorStop(0, lit ? 'rgba(255,255,255,0.2)' : 'rgba(255,255,255,0.06)'); sp.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = sp; x.beginPath(); x.ellipse(px + w / 2, py - h * 0.1, w * 0.62, h * 0.48, 0, 0, 7); x.fill();
  x.restore();
}

/**
 * Teclas virtuales: inactiva = lente ahumada con la leyenda retroiluminada tenue; activa = lente retroiluminada del
 * color de estado, barra inferior brillante y texto blanco; bajo el cursor = contorno más claro. Encabezados de grupo.
 */
export function drawTouch(scr: Screen, lit: (act: string, v: string) => boolean, avail: (act: string) => boolean, guideId: string | null = null, pulse = 0, now = 0) {
  const x = scr.ctx, W = scr.w, H = scr.h;
  x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; x.letterSpacing = '0px';
  x.fillStyle = scr.flush ? GLASS : platePattern(x); x.fillRect(0, 0, W, H);
  const keys = scr.keys ?? [];
  // encabezados de grupo: a la izquierda de la primera tecla del grupo, alineados a la derecha (serigrafía)
  const seen = new Set<string>();
  for (const k of keys) {
    if (!k.group || seen.has(k.group)) continue;
    seen.add(k.group);
    const fsH = Math.round(Math.min(30, k.h * 0.26));
    x.font = `600 ${fsH}px ${SANS}`; x.textBaseline = 'middle'; x.textAlign = 'right'; x.letterSpacing = `${Math.round(fsH * 0.12)}px`;
    x.fillStyle = 'rgba(0,0,0,0.7)'; x.fillText(k.group, k.x - 16, k.y + k.h / 2 + 1.5);
    x.fillStyle = 'rgba(200,208,216,0.62)'; x.fillText(k.group, k.x - 16, k.y + k.h / 2);
    x.letterSpacing = '0px';
  }
  for (const k of keys) {
    const on = lit(k.act, k.v);
    const ok = avail(k.act);
    const hov = scr.hover === k.id;
    const r = Math.min(10, k.h * 0.16);
    keyWell(x, k.x, k.y, k.w, k.h, r, Math.max(3, k.h * 0.05));
    roundRect(x, k.x, k.y, k.w, k.h, r);
    // lente: apagada, vidrio negro ahumado; encendida, retroiluminación del color más intensa arriba
    const kg = x.createLinearGradient(0, k.y, 0, k.y + k.h);
    if (on) { kg.addColorStop(0, rgba(k.color, 0.42)); kg.addColorStop(0.55, rgba(k.color, 0.26)); kg.addColorStop(1, rgba(k.color, 0.14)); }
    else if (hov) { kg.addColorStop(0, '#1d2127'); kg.addColorStop(1, '#101317'); }
    else { kg.addColorStop(0, '#13161a'); kg.addColorStop(1, '#0a0c0e'); }
    x.fillStyle = kg;
    x.fill();
    if (!on && ok) { x.fillStyle = rgba(k.color, 0.045); x.fill(); }
    x.lineWidth = on || hov ? 2.5 : 1.5;
    x.strokeStyle = on ? rgba(k.color, 0.95) : hov ? 'rgba(235,240,245,0.8)' : 'rgba(210,218,226,0.16)';
    x.stroke();
    keyGlass(x, k.x, k.y, k.w, k.h, r, on);
    if (on) {
      x.save(); x.shadowColor = k.color; x.shadowBlur = 14;
      x.fillStyle = k.color; x.fillRect(k.x + k.w * 0.18, k.y + k.h - Math.max(8, k.h * 0.09), k.w * 0.64, Math.max(4, k.h * 0.05));
      x.restore();
    }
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
    x.textAlign = 'center'; x.textBaseline = 'middle';
    const lt = fitText(x, k.label, k.w - 10), ly = k.y + k.h * 0.46;
    if (on) { x.save(); x.shadowColor = rgba(k.color, 0.9); x.shadowBlur = 10; x.fillStyle = '#ffffff'; x.fillText(lt, k.x + k.w / 2, ly); x.restore(); }
    else {
      // leyenda grabada con la retroiluminación apenas filtrándose (se lee aunque esté apagada)
      x.fillStyle = 'rgba(0,0,0,0.65)'; x.fillText(lt, k.x + k.w / 2, ly + 1.5);
      x.save(); x.shadowColor = rgba(ok ? '#dfe8f0' : '#8a949e', 0.35); x.shadowBlur = 6;
      x.fillStyle = !ok ? 'rgba(180,190,200,0.3)' : 'rgba(228,234,240,0.86)'; x.fillText(lt, k.x + k.w / 2, ly); x.restore();
    }
  }
}

/**
 * Anunciador: placa de aluminio oscuro con celdas hundidas. Apagada, lente ahumada con la leyenda grabada apenas
 * retroiluminada en su color; encendida, retroiluminación pareja del color (más intensa al centro) y texto oscuro.
 */
export function drawAnn(scr: Screen, title: string, state: (id: string) => { on: boolean; blink: boolean }, blinkOn: boolean) {
  const x = scr.ctx, W = scr.w, H = scr.h;
  x.globalAlpha = 1; x.globalCompositeOperation = 'source-over';
  x.fillStyle = scr.flush ? GLASS : platePattern(x); x.fillRect(0, 0, W, H);
  // serigrafía del título con su acento
  x.fillStyle = 'rgba(255,179,71,0.85)'; x.fillRect(22, 40, 5, 28);
  x.font = `700 30px ${SANS}`; x.letterSpacing = '4px'; x.textAlign = 'left'; x.textBaseline = 'alphabetic';
  x.fillStyle = 'rgba(0,0,0,0.7)'; x.fillText(title, 38, 66);
  x.fillStyle = 'rgba(214,222,230,0.78)'; x.fillText(title, 38, 64);
  x.fillStyle = 'rgba(255,255,255,0.06)'; x.fillRect(22, 80, W - 44, 1.5);
  x.letterSpacing = '1px';
  for (const k of scr.keys ?? []) {
    const st = state(k.id);
    const lit = st.on && (!st.blink || blinkOn);
    keyWell(x, k.x, k.y, k.w, k.h, 10, 6);
    roundRect(x, k.x, k.y, k.w, k.h, 10);
    if (lit && scr.flush) {
      // vidrio continuo: celda teñida con su contorno encendido (no un bloque pleno, que encandila en el ala)
      const g = x.createLinearGradient(0, k.y, 0, k.y + k.h); g.addColorStop(0, rgba(k.color, 0.36)); g.addColorStop(1, rgba(k.color, 0.16));
      x.fillStyle = g; x.save(); x.shadowColor = rgba(k.color, 0.7); x.shadowBlur = 16; x.fill(); x.restore();
    } else if (lit) {
      const g = x.createRadialGradient(k.x + k.w / 2, k.y + k.h * 0.45, k.h * 0.1, k.x + k.w / 2, k.y + k.h / 2, k.w * 0.62);
      g.addColorStop(0, rgba(k.color, 1)); g.addColorStop(1, rgba(k.color, 0.72));
      x.fillStyle = g; x.save(); x.shadowColor = rgba(k.color, 0.8); x.shadowBlur = 22; x.fill(); x.restore();
    } else {
      const g = x.createLinearGradient(0, k.y, 0, k.y + k.h);
      g.addColorStop(0, '#121519'); g.addColorStop(1, '#090a0c');
      x.fillStyle = g; x.fill();
      x.fillStyle = rgba(k.color, 0.05); x.fill();
    }
    x.lineWidth = 2; x.strokeStyle = lit ? (scr.flush ? k.color : 'rgba(255,255,255,0.6)') : 'rgba(210,218,226,0.13)'; x.stroke();
    keyGlass(x, k.x, k.y, k.w, k.h, 10, lit);
    x.font = `700 ${k.label.length > 9 ? 30 : 36}px ${SANS}`;
    x.textAlign = 'center'; x.textBaseline = 'middle';
    const cx = k.x + k.w / 2, cy = k.y + k.h / 2 + 2;
    if (lit && scr.flush) {
      x.fillStyle = 'rgba(0,0,0,0.6)'; x.fillText(k.label, cx + 1, cy + 2); x.fillStyle = '#ffffff'; x.fillText(k.label, cx, cy);
      x.fillStyle = k.color; x.fillRect(k.x + k.w * 0.2, k.y + k.h - 11, k.w * 0.6, 5);
    } else if (lit) { x.fillStyle = 'rgba(255,255,255,0.35)'; x.fillText(k.label, cx, cy + 1.5); x.fillStyle = '#0a0806'; x.fillText(k.label, cx, cy); }
    else {
      // leyenda apagada: grabada en la lente con su color aclarado hacia el blanco (el rojo puro sobre el negro
      // ahumado quedaba casi ilegible tras el tonemapping) y una barra fina del color de la alarma debajo
      x.fillStyle = 'rgba(0,0,0,0.75)'; x.fillText(k.label, cx + 1, cy + 2);
      x.save(); x.shadowColor = rgba(k.color, 0.5); x.shadowBlur = 8;
      x.fillStyle = mix(k.color, '#f4f1ea', 0.42, 0.9); x.fillText(k.label, cx, cy); x.restore();
      x.fillStyle = rgba(k.color, 0.55); x.fillRect(k.x + k.w * 0.3, k.y + k.h - 9, k.w * 0.4, 3);
    }
  }
  x.letterSpacing = '0px';
}

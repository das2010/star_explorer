// Simbología proyectada (colimada) en el parabrisas: marcadores en direcciones del mundo, ocluidos por los marcos.
// Por defecto sólo: retícula, objetivo, dirección del movimiento, referencias de aproximación y avisos.
// El modo técnico agrega todas las etiquetas de contactos y los vectores orbitales.
import * as THREE from 'three';
import { PHASE_LABEL } from '../../sim/aipilot.ts';
import type { Simulation } from '../../sim/simulation.ts';
import { fmtKm, WARP_LEVELS } from '../../sim/simulation.ts';
import { sub, len, norm, scale, cross, v3, dot } from '../../core/vec3.ts';
import type { Vec3 } from '../../core/vec3.ts';
import { qRotate, qRotateInv } from '../../core/quat.ts';
import { fmtSpeed, fmt } from '../../core/units.ts';
import { INSTRUMENTS } from '../../sensors/instruments.ts';
import { stationDef } from '../../universe/stations.ts';
import { SHIP } from '../../ship/config.ts';

const DIST = 25;          // m: los símbolos "viven" lejos (colimados) para que el movimiento de la cabeza no los desplace
const HUD_LAYER = 1;
const FONT = 'Bahnschrift, "DIN Alternate", "Segoe UI", system-ui, sans-serif';
const C_NAV = '#8af0ff', C_AMB = '#ffbf5c', C_RED = '#ff5a4a', C_WHITE = '#eef6ff', C_DIM = 'rgba(200,214,230,0.75)', C_VIO = '#c4b0ff';

type Shape = 'reticle' | 'pro' | 'retro' | 'normal' | 'antinormal' | 'radial' | 'antiradial' | 'box' | 'node' | 'diamond' | 'ring' | 'dot' | 'cross';

function shapeTexture(shape: Shape, col: string): THREE.CanvasTexture {
  const S = 128, c = document.createElement('canvas'); c.width = c.height = S;
  const x = c.getContext('2d')!;
  const m = S / 2;
  // luz proyectada: halo oscuro difuso (contraste sobre fondos claros), resplandor del color y trazo nítido encima
  const stroke = () => {
    x.save(); x.lineCap = 'round'; x.lineJoin = 'round';
    x.shadowColor = 'rgba(0,0,0,0.8)'; x.shadowBlur = 8; x.lineWidth = 10; x.strokeStyle = 'rgba(0,0,0,0.42)'; x.stroke();
    x.shadowColor = col; x.shadowBlur = 12; x.lineWidth = 6; x.strokeStyle = col; x.globalAlpha = 0.5; x.stroke();
    x.shadowBlur = 0; x.globalAlpha = 1; x.lineWidth = 4.6; x.stroke();
    x.restore();
  };
  x.beginPath();
  switch (shape) {
    case 'reticle':
      // mira de proa: alas con caída, hueco central y punto (la cruz no tapa lo que se apunta)
      x.moveTo(m - 50, m); x.lineTo(m - 18, m); x.lineTo(m - 11, m + 8);
      x.moveTo(m + 50, m); x.lineTo(m + 18, m); x.lineTo(m + 11, m + 8);
      x.moveTo(m, m - 12); x.lineTo(m, m - 26);
      x.moveTo(m + 2.5, m); x.arc(m, m, 2.5, 0, 7); break;
    case 'pro': x.arc(m, m, 22, 0, 7); x.moveTo(m, m - 22); x.lineTo(m, m - 40); x.moveTo(m - 22, m); x.lineTo(m - 40, m); x.moveTo(m + 22, m); x.lineTo(m + 40, m); break;
    case 'retro': x.arc(m, m, 22, 0, 7); x.moveTo(m - 15, m - 15); x.lineTo(m + 15, m + 15); x.moveTo(m + 15, m - 15); x.lineTo(m - 15, m + 15); break;
    case 'normal': case 'antinormal': x.moveTo(m, m - 26); x.lineTo(m + 24, m + 18); x.lineTo(m - 24, m + 18); x.closePath(); if (shape === 'normal') x.moveTo(m + 4, m + 2), x.arc(m, m + 2, 4, 0, 7); break;
    case 'radial': x.arc(m, m, 20, 0, 7); x.moveTo(m, m - 8); x.lineTo(m, m - 36); x.moveTo(m, m + 8); x.lineTo(m, m + 36); break;
    case 'antiradial': x.arc(m, m, 20, 0, 7); x.moveTo(m - 36, m); x.lineTo(m - 8, m); x.moveTo(m + 8, m); x.lineTo(m + 36, m); break;
    case 'box': x.rect(m - 30, m - 30, 60, 60); x.moveTo(m - 44, m); x.lineTo(m - 30, m); x.moveTo(m + 30, m); x.lineTo(m + 44, m); break;
    case 'node': x.moveTo(m, m - 34); x.lineTo(m + 34, m); x.lineTo(m, m + 34); x.lineTo(m - 34, m); x.closePath(); x.moveTo(m + 4, m); x.arc(m, m, 4, 0, 7); break;
    case 'diamond': x.moveTo(m, m - 20); x.lineTo(m + 20, m); x.lineTo(m, m + 20); x.lineTo(m - 20, m); x.closePath(); break;
    case 'ring': x.arc(m, m, 56, 0, 7); break;
    case 'dot': x.arc(m, m, 6, 0, 7); break;
    case 'cross': x.moveTo(m - 30, m); x.lineTo(m + 30, m); x.moveTo(m, m - 30); x.lineTo(m, m + 30); break;
  }
  stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

class TextSprite {
  sprite: THREE.Sprite; private c: HTMLCanvasElement; private x: CanvasRenderingContext2D; private tex: THREE.CanvasTexture; private last = ''; private lastUp = -1;
  private aspect = 4; private hgt = 0.05; private h = 96;
  constructor() {
    this.c = document.createElement('canvas'); this.c.width = 512; this.c.height = this.h;
    this.x = this.c.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(this.c); this.tex.colorSpace = THREE.SRGBColorSpace;
    this.sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex, sizeAttenuation: false, depthWrite: false, depthTest: true, transparent: true, toneMapped: false }));
    this.sprite.center.set(0, 0.5);
    this.sprite.layers.set(HUD_LAYER);
    this.sprite.renderOrder = 20;
  }
  /** Contenido: el ancho del lienzo se ajusta al texto medido (sin recortes). */
  set(lines: { t: string; c: string; size?: number }[], align: 'left' | 'center' = 'left') {
    const key = align + lines.map(l => l.t + l.c + (l.size ?? 1)).join('|');
    // a lo sumo ~12 subidas por segundo por rótulo: los números que cambian en cada cuadro no se suben en cada cuadro
    const nowS = performance.now() / 1000;
    if (key !== this.last && nowS - this.lastUp >= 0.08) {
      this.last = key; this.lastUp = nowS;
      const x = this.x;
      const lh = this.h / Math.max(1, lines.length);
      const font = (l: { size?: number }) => `600 ${Math.round(lh * 0.72 * (l.size ?? 1))}px ${FONT}`;
      let wMax = 64;
      x.letterSpacing = '1px';
      for (const l of lines) { x.font = font(l); wMax = Math.max(wMax, x.measureText(l.t).width + 28); }
      // ancho en pasos de 128 px: los números que cambian no obligan a recrear la textura en la GPU a cada rato
      const W = Math.min(4096, Math.ceil(wMax / 128) * 128);
      if (this.c.width !== W) { this.c.width = W; this.tex.dispose(); this.tex = new THREE.CanvasTexture(this.c); this.tex.colorSpace = THREE.SRGBColorSpace; (this.sprite.material as THREE.SpriteMaterial).map = this.tex; (this.sprite.material as THREE.SpriteMaterial).needsUpdate = true; }
      x.clearRect(0, 0, W, this.h);
      x.letterSpacing = '1px';   // el cambio de tamaño del lienzo reinicia el estado del contexto
      lines.forEach((l, i) => {
        x.font = font(l);
        x.textAlign = align; x.textBaseline = 'middle';
        const px = align === 'center' ? W / 2 : 8, py = lh * (i + 0.5);
        // símbolo proyectado: sombra difusa (legible sobre un planeta iluminado), resplandor del color y letra nítida
        x.save();
        x.shadowColor = 'rgba(0,0,0,0.9)'; x.shadowBlur = 10; x.fillStyle = 'rgba(0,0,0,0.5)'; x.fillText(l.t, px, py + 1); x.fillText(l.t, px, py + 1);
        x.shadowBlur = 0; x.lineJoin = 'round'; x.lineWidth = Math.max(3, lh * 0.09); x.strokeStyle = 'rgba(0,0,0,0.55)'; x.strokeText(l.t, px, py);
        x.shadowColor = l.c; x.shadowBlur = 9; x.globalAlpha = 0.5; x.fillStyle = l.c; x.fillText(l.t, px, py);
        x.restore();
        x.fillStyle = l.c; x.fillText(l.t, px, py);
      });
      this.tex.needsUpdate = true;
      this.aspect = W / this.h;
    }
    this.sprite.center.set(align === 'center' ? 0.5 : 0, 0.5);
    this.sprite.scale.set(this.hgt * this.aspect, this.hgt, 1);
  }
  /** Alto angular (unidades de tangente). */
  height(h: number) { this.hgt = h; this.sprite.scale.set(h * this.aspect, h, 1); }
}

/** Datos de vuelo que dibuja el bloque central del HUD. */
interface DeckData {
  /** Cabeceo y alabeo respecto del horizonte local de la referencia (grados); null sin referencia. */
  att: { pitch: number; roll: number; hdg: number; hdgSign: number; ref: string } | null;
  speed: string; speedSub: string; speedF: number;
  thrReq: number; thrApp: number; rcs: boolean;
  close: string | null;
}

/**
 * Bloque central del HUD (colimado, centrado en la proa): cinta de rumbo, escalera de cabeceo conforme al horizonte
 * de la referencia, arco de empuje a la izquierda y de velocidad a la derecha. Un solo lienzo, redibujado a ≤ 20 Hz
 * sólo si cambió algo. Trazo con contorno oscuro (se lee sobre un planeta iluminado) y resplandor del color.
 */
class FlightDeck {
  sprite: THREE.Sprite;
  private c: HTMLCanvasElement; private x: CanvasRenderingContext2D; private tex: THREE.CanvasTexture;
  private key = ''; private lastUp = -1;
  /** Tamaño angular (unidades de tangente) y resolución del lienzo. */
  static TW = 0.74; static TH = 0.46; static PW = 1280; static PH = 796;
  constructor() {
    this.c = document.createElement('canvas'); this.c.width = FlightDeck.PW; this.c.height = FlightDeck.PH;
    this.x = this.c.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(this.c); this.tex.colorSpace = THREE.SRGBColorSpace;
    this.sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex, sizeAttenuation: false, depthWrite: false, depthTest: true, transparent: true, toneMapped: false }));
    this.sprite.layers.set(HUD_LAYER); this.sprite.renderOrder = 19;
    this.sprite.scale.set(FlightDeck.TW, FlightDeck.TH, 1);
  }

  draw(d: DeckData) {
    const r1 = (v: number, k: number) => Math.round(v * k);
    const key = d.att ? `${r1(d.att.pitch, 10)}|${r1(d.att.roll, 5)}|${r1(d.att.hdg, 5)}|${d.att.hdgSign}|${d.att.ref}` : '-';
    const k2 = `${key}|${d.speed}|${d.speedSub}|${r1(d.speedF, 100)}|${r1(d.thrReq, 100)}|${r1(d.thrApp, 100)}|${d.rcs}|${d.close}`;
    const nowS = performance.now() / 1000;
    if (k2 === this.key || nowS - this.lastUp < 0.05) return;
    this.key = k2; this.lastUp = nowS;
    const x = this.x, W = this.c.width, H = this.c.height, cx = W / 2, cy = H / 2;
    const K = W / FlightDeck.TW;        // píxeles por unidad de tangente (conforme con el mundo en el centro)
    const D = Math.PI / 180;
    x.clearRect(0, 0, W, H);
    x.lineCap = 'round'; x.lineJoin = 'round';
    // tinte del combinador: un velo oscuro muy suave detrás de la simbología (contraste sobre un planeta iluminado)
    {
      x.save(); x.translate(cx, cy); x.scale(1, 0.62);
      const tg = x.createRadialGradient(0, 0, 0, 0, 0, W * 0.36);
      tg.addColorStop(0, 'rgba(0,6,10,0.26)'); tg.addColorStop(0.7, 'rgba(0,6,10,0.16)'); tg.addColorStop(1, 'rgba(0,6,10,0)');
      x.fillStyle = tg; x.fillRect(-W / 2, -H, W, 2 * H); x.restore();
    }
    // trazado en tres pasadas: contorno oscuro, resplandor y línea nítida
    const ink = (path: Path2D, col: string, w: number, alpha = 1) => {
      x.save(); x.globalAlpha = alpha;
      x.shadowColor = 'rgba(0,0,0,0.85)'; x.shadowBlur = 10; x.strokeStyle = 'rgba(0,0,0,0.6)'; x.lineWidth = w + 10; x.stroke(path);
      x.shadowBlur = 0; x.strokeStyle = 'rgba(0,0,0,0.5)'; x.lineWidth = w + 5; x.stroke(path);
      x.shadowColor = col; x.shadowBlur = 14; x.strokeStyle = col; x.lineWidth = w; x.stroke(path);
      x.shadowBlur = 0; x.stroke(path);
      x.restore();
    };
    const text = (t: string, px: number, py: number, size: number, col: string, align: CanvasTextAlign = 'center', weight = 600, alpha = 1) => {
      x.save(); x.globalAlpha = alpha;
      x.font = `${weight} ${Math.round(size)}px ${FONT}`; x.textAlign = align; x.textBaseline = 'middle'; x.letterSpacing = `${Math.round(size * 0.06)}px`;
      x.shadowColor = 'rgba(0,0,0,0.9)'; x.shadowBlur = 12; x.lineWidth = Math.max(6, size * 0.3); x.strokeStyle = 'rgba(0,0,0,0.6)'; x.strokeText(t, px, py);
      x.shadowBlur = 0; x.lineWidth = Math.max(3, size * 0.14); x.strokeStyle = 'rgba(0,0,0,0.75)'; x.strokeText(t, px, py);
      x.shadowColor = col; x.shadowBlur = 10; x.fillStyle = col; x.fillText(t, px, py);
      x.shadowBlur = 0; x.fillText(t, px, py);
      x.restore();
    };
    const panel = (px: number, py: number, w: number, h: number, col: string) => {
      x.save();
      x.fillStyle = 'rgba(2,8,12,0.55)'; x.beginPath(); x.roundRect(px, py, w, h, 4); x.fill();
      const p = new Path2D(); p.roundRect(px, py, w, h, 4);
      x.restore();
      ink(p, col, 3.6, 0.9);
    };

    // ── escalera de cabeceo (rota con el alabeo) ──
    if (d.att) {
      const a = d.att;
      x.save();
      x.beginPath(); x.rect(cx - 330, 132, 660, H - 250); x.clip();          // ventana de la escalera
      x.translate(cx, cy); x.rotate(-a.roll * D);
      const solid = new Path2D(), dashed = new Path2D();
      const labels: [string, number, number][] = [];
      const p0 = Math.ceil((a.pitch - 16) / 5) * 5;
      for (let p = p0; p <= a.pitch + 16; p += 5) {
        if (p < -90 || p > 90) continue;
        const dp = (p - a.pitch) * D;
        if (Math.abs(dp) > 0.5) continue;
        const y = -Math.tan(dp) * K;
        if (p === 0) {
          // horizonte: línea larga con hueco central (la retícula queda libre)
          solid.moveTo(-320, y); solid.lineTo(-100, y); solid.moveTo(100, y); solid.lineTo(320, y);
          continue;
        }
        const major = p % 10 === 0, w0 = 84, w1 = major ? 188 : 140;
        const tick = (p > 0 ? 1 : -1) * 14;          // patas hacia el horizonte
        const path = p > 0 ? solid : dashed;
        path.moveTo(-w1, y + tick); path.lineTo(-w1, y); path.lineTo(-w0, y);
        path.moveTo(w1, y + tick); path.lineTo(w1, y); path.lineTo(w0, y);
        if (major) labels.push([String(Math.abs(p)), y, p]);
      }
      ink(solid, C_NAV, 5.5, 0.95);
      x.setLineDash([20, 14]); ink(dashed, C_NAV, 5.5, 0.9); x.setLineDash([]);
      for (const [t, y] of labels) { text(t, -212, y, 41, C_NAV, 'right', 700); text(t, 212, y, 41, C_NAV, 'left', 700); }
      x.restore();

      // ── cinta de rumbo (arriba) ──
      const tw = 620, ty = 64, ppd = 10.5;
      const tape = new Path2D();
      tape.moveTo(cx - tw / 2, ty + 30); tape.lineTo(cx + tw / 2, ty + 30);
      const names: Record<number, string> = { 0: 'PRO', 90: 'NOR', 180: 'RET', 270: 'A-NOR' };
      const h0 = Math.floor((a.hdg - 32) / 5) * 5;
      x.save(); x.beginPath(); x.rect(cx - tw / 2 - 2, 0, tw + 4, H); x.clip();
      for (let h = h0; h <= a.hdg + 32; h += 5) {
        const px = cx + a.hdgSign * (h - a.hdg) * ppd;
        if (Math.abs(px - cx) > tw / 2) continue;
        const hh = ((h % 360) + 360) % 360;
        const big = hh % 10 === 0;
        tape.moveTo(px, ty + 30); tape.lineTo(px, ty + 30 - (big ? 20 : 11));
        if (big && Math.abs(px - cx) > (names[hh] ? 112 : 92)) text(names[hh] ?? String(hh).padStart(3, '0'), px, ty - 6, names[hh] ? 32 : 30, names[hh] ? C_WHITE : C_NAV, 'center', 700, 0.95);
      }
      x.restore();
      ink(tape, C_NAV, 4.4, 0.9);
      // ventana del rumbo actual con el índice
      panel(cx - 60, ty - 34, 120, 56, C_NAV);
      text(String(Math.round(((a.hdg % 360) + 360) % 360)).padStart(3, '0'), cx, ty - 5, 44, C_WHITE, 'center', 700);
      const idx = new Path2D(); idx.moveTo(cx - 12, ty + 38); idx.lineTo(cx, ty + 26); idx.lineTo(cx + 12, ty + 38);
      ink(idx, C_NAV, 4.4);
      text(`REF ${a.ref.toUpperCase()}`, cx + tw / 2, ty + 60, 31, C_NAV, 'right', 700, 1);
      text(`CAB ${a.pitch >= 0 ? '+' : '−'}${Math.abs(a.pitch).toFixed(0).padStart(2, '0')}°`, cx - tw / 2, ty + 60, 31, C_NAV, 'left', 700, 1);
    }

    // ── arcos laterales: empuje (izquierda) y velocidad (derecha) ──
    const R = 352, A0 = 26 * D;           // semiapertura del arco
    // ángulos matemáticos (y hacia arriba): derecha 0, izquierda π; t creciente = hacia arriba
    const angL = (t: number) => Math.PI + A0 - 2 * A0 * t;
    const angR = (t: number) => -A0 + 2 * A0 * t;
    const drawArc = (angF: (t: number) => number, f: number, col: string, mark: number | null) => {
      const rail = new Path2D();
      for (let i = 0; i <= 24; i++) {
        const an = -angF(i / 24), r1 = R + (i % 6 === 0 ? 18 : 9);
        rail.moveTo(cx + Math.cos(an) * R, cy + Math.sin(an) * R);
        rail.lineTo(cx + Math.cos(an) * r1, cy + Math.sin(an) * r1);
      }
      const spine = new Path2D(); spine.arc(cx, cy, R, -angF(0), -angF(1), angF(1) > angF(0));
      rail.addPath(spine);
      ink(rail, C_NAV, 3.4, 0.7);
      const lit = new Path2D(); const nSeg = 30, fc = Math.max(0, Math.min(1, f));
      for (let i = 0; i < Math.ceil(nSeg * fc - 1e-6); i++) {
        const t0 = i / nSeg + 0.006, t1 = Math.min(fc, (i + 1) / nSeg) - 0.006;
        if (t1 <= t0) continue;
        const a0 = -angF(t0), a1 = -angF(t1);
        lit.moveTo(cx + Math.cos(a0) * (R - 13), cy + Math.sin(a0) * (R - 13));
        lit.arc(cx, cy, R - 13, a0, a1, a1 < a0);
      }
      x.lineCap = 'butt'; ink(lit, col, 14, 0.95); x.lineCap = 'round';
      if (mark !== null) {
        const am = -angF(Math.max(0, Math.min(1, mark))), ux = Math.cos(am), uy = Math.sin(am);
        const m = new Path2D(); m.moveTo(cx + ux * (R - 28), cy + uy * (R - 28)); m.lineTo(cx + ux * (R + 6), cy + uy * (R + 6));
        ink(m, C_WHITE, 5.5);
      }
    };
    drawArc(angL, d.thrApp, C_WHITE, d.thrReq);
    drawArc(angR, d.speedF, C_NAV, null);
    const yLo = cy + Math.sin(A0) * R + 44;
    // velo oscuro difuso detrás de cada lectura (empuje y velocidad): sobre el casco blanco de una estación al sol o un
    // planeta iluminado, los números quedaban lavados aun con contorno; el velo no tiene borde (no es un recuadro)
    for (const sx of [-1, 1]) {
      const bx = cx + sx * (R * Math.cos(A0) + 4), by = yLo + (sx > 0 && d.close ? 52 : 36);
      x.save(); x.translate(bx, by); x.scale(1, sx > 0 && d.close ? 0.62 : 0.5);
      const vg = x.createRadialGradient(0, 0, 0, 0, 0, 150);
      vg.addColorStop(0, 'rgba(0,5,9,0.5)'); vg.addColorStop(0.6, 'rgba(0,5,9,0.32)'); vg.addColorStop(1, 'rgba(0,5,9,0)');
      x.fillStyle = vg; x.fillRect(-150, -150, 300, 300); x.restore();
    }
    text('EMPUJE', cx - R * Math.cos(A0) - 4, yLo, 28, C_NAV, 'center', 700, 1);
    text(`${Math.round(d.thrApp * 100)} %${d.rcs ? ' · RCS' : ''}`, cx - R * Math.cos(A0) - 4, yLo + 36, 36, d.thrApp > 0 ? C_WHITE : C_NAV, 'center', 700);
    text('VELOCIDAD', cx + R * Math.cos(A0) + 4, yLo, 28, C_NAV, 'center', 700, 1);
    text(d.speed, cx + R * Math.cos(A0) + 4, yLo + 36, 36, C_WHITE, 'center', 700);
    text(d.speedSub, cx + R * Math.cos(A0) + 4, yLo + 70, 26, C_NAV, 'center', 700, 1);
    // cierre sobre el puerto: debajo de la velocidad (el centro inferior lo ocupa el escáner holográfico)
    if (d.close) text(d.close, cx + R * Math.cos(A0) + 4, yLo + 106, 30, C_AMB, 'center', 700);
    this.tex.needsUpdate = true;
  }
}

/** Textura radial para el cuerpo del holograma: velo oscuro de contraste o resplandor del borde. */
function radialTex(stops: [number, string][]): THREE.CanvasTexture {
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S;
  const x = c.getContext('2d')!;
  const g = x.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  for (const [o, col] of stops) g.addColorStop(o, col);
  x.fillStyle = g; x.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * Escáner holográfico 3D (colimado, fijo a la nave, debajo del bloque central): un disco en perspectiva en el plano
 * horizontal de la nave con los contactos del MODELO como puntos sobre tallos (arriba o abajo del plano), a escala
 * logarítmica (10³, 10⁶ y 10⁹ km en los anillos). Geometría real en el mundo, no un dibujo plano: se ve con volumen y se
 * mueve con la nave. Barato: un puñado de líneas y puntos con mezcla aditiva.
 */
class HoloScanner {
  group = new THREE.Group();
  static MAXC = 48;
  private stalkPos = new Float32Array(HoloScanner.MAXC * 6); private stalkCol = new Float32Array(HoloScanner.MAXC * 6);
  private dotPos = new Float32Array(HoloScanner.MAXC * 3); private dotCol = new Float32Array(HoloScanner.MAXC * 3);
  private footPos = new Float32Array(HoloScanner.MAXC * 3);
  private stalks: THREE.LineSegments; private dots: THREE.Points; private feet: THREE.Points;
  private tmpM = new THREE.Matrix4(); private tmpC = new THREE.Color();

  constructor() {
    const add = (o: THREE.Object3D, order: number) => { o.layers.set(HUD_LAYER); o.renderOrder = order; o.frustumCulled = false; this.group.add(o); };
    const lineMat = (op: number) => new THREE.LineBasicMaterial({ color: C_NAV, transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    // velo oscuro (contraste sobre un planeta iluminado) y cuerpo del holograma: resplandor que crece hacia el borde
    const veil = new THREE.Mesh(new THREE.CircleGeometry(1.12, 72), new THREE.MeshBasicMaterial({ map: radialTex([[0, 'rgba(0,8,14,0.34)'], [0.8, 'rgba(0,8,14,0.26)'], [1, 'rgba(0,8,14,0)']]), transparent: true, depthWrite: false, toneMapped: false }));
    add(veil, 17);
    const body = new THREE.Mesh(new THREE.CircleGeometry(1, 72), new THREE.MeshBasicMaterial({ map: radialTex([[0, 'rgba(138,240,255,0.05)'], [0.7, 'rgba(138,240,255,0.07)'], [0.95, 'rgba(138,240,255,0.2)'], [1, 'rgba(138,240,255,0)']]), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    add(body, 18);
    // anillos, marcas del borde, radios y cuña del campo visual del parabrisas
    const bright: number[] = [], dim: number[] = [];
    const ring = (r: number, out: number[], n = 120) => { for (let i = 0; i < n; i++) { const a0 = i / n * Math.PI * 2, a1 = (i + 1) / n * Math.PI * 2; out.push(Math.cos(a0) * r, Math.sin(a0) * r, 0, Math.cos(a1) * r, Math.sin(a1) * r, 0); } };
    ring(1, bright); ring(0.667, dim); ring(0.333, dim); ring(0.04, bright, 24);
    for (let a = 0; a < 360; a += 10) {
      const c = Math.cos(a * Math.PI / 180), sn = Math.sin(a * Math.PI / 180), k = a % 30 === 0 ? 0.9 : 0.95;
      (a % 30 === 0 ? bright : dim).push(c * k, sn * k, 0, c, sn, 0);
    }
    for (let a = 0; a < 360; a += 45) { const c = Math.cos(a * Math.PI / 180), sn = Math.sin(a * Math.PI / 180); dim.push(c * 0.06, sn * 0.06, 0, c * 0.88, sn * 0.88, 0); }
    // proa hacia +Y local (adelante): cuña de ±35° y flecha en el borde
    for (const a of [55, 125]) { const c = Math.cos(a * Math.PI / 180), sn = Math.sin(a * Math.PI / 180); bright.push(c * 0.06, sn * 0.06, 0, c, sn, 0); }
    bright.push(0, 1.02, 0, -0.05, 1.1, 0, 0, 1.02, 0, 0.05, 1.1, 0);
    // la propia nave en el centro (flecha)
    bright.push(0, 0.07, 0, 0.045, -0.05, 0, 0.045, -0.05, 0, 0, -0.02, 0, 0, -0.02, 0, -0.045, -0.05, 0, -0.045, -0.05, 0, 0, 0.07, 0);
    const mk = (arr: number[], op: number) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3)); return new THREE.LineSegments(g, lineMat(op)); };
    add(mk(dim, 0.32), 19); add(mk(bright, 0.85), 19);
    // tallos y contactos (dinámicos)
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(this.stalkPos, 3)); sg.setAttribute('color', new THREE.BufferAttribute(this.stalkCol, 3));
    this.stalks = new THREE.LineSegments(sg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    add(this.stalks, 19);
    const dotTex = radialTex([[0, 'rgba(255,255,255,1)'], [0.35, 'rgba(255,255,255,0.95)'], [0.55, 'rgba(255,255,255,0.35)'], [1, 'rgba(255,255,255,0)']]);
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.BufferAttribute(this.dotPos, 3)); dg.setAttribute('color', new THREE.BufferAttribute(this.dotCol, 3));
    this.dots = new THREE.Points(dg, new THREE.PointsMaterial({ size: 11, sizeAttenuation: false, vertexColors: true, map: dotTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    add(this.dots, 20);
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.BufferAttribute(this.footPos, 3)); fg.setAttribute('color', new THREE.BufferAttribute(this.dotCol, 3));
    this.feet = new THREE.Points(fg, new THREE.PointsMaterial({ size: 5, sizeAttenuation: false, vertexColors: true, map: dotTex, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    add(this.feet, 20);
  }

  /** Radio normalizado (0..1) a escala logarítmica: 10³ km → 1/3, 10⁶ km → 2/3, 10⁹ km → 1. */
  static rad(d: number) { return Math.min(1, Math.log10(1 + d / 1e3) / 9); }

  update(sim: Simulation, eye: THREE.Vector3, est: { r: Vec3 }) {
    const s = sim.ship, q = s.q;
    const fwd = qRotate(q, v3(1, 0, 0)), up = qRotate(q, v3(0, 0, 1)), right = qRotate(q, v3(0, -1, 0));
    // el disco se inclina hacia el piloto (más legible que visto de canto) y vive debajo del bloque central
    const tilt = 0.24, c = Math.cos(tilt), sn = Math.sin(tilt);
    const ly = new THREE.Vector3(fwd.x * c + up.x * sn, fwd.y * c + up.y * sn, fwd.z * c + up.z * sn);
    const lz = new THREE.Vector3(up.x * c - fwd.x * sn, up.y * c - fwd.y * sn, up.z * c - fwd.z * sn);
    const lx = new THREE.Vector3(right.x, right.y, right.z);
    const dir = new THREE.Vector3(fwd.x - up.x * 0.238, fwd.y - up.y * 0.238, fwd.z - up.z * 0.238).normalize();
    const R = DIST * 0.13;
    this.group.position.copy(eye).addScaledVector(dir, DIST);
    this.tmpM.makeBasis(lx, ly, lz);
    this.group.quaternion.setFromRotationMatrix(this.tmpM);
    this.group.scale.set(R, R, R);
    // contactos del modelo (el objetivo primero)
    const list: { b: Vec3; d: number; col: string }[] = [];
    for (const tr of sim.kb.tracks.values()) {
      if (tr.systemId !== s.systemId) continue;
      const p = sim.kb.predict(tr.id, sim.t);
      if (!p) continue;
      const rel = sub(p.r, est.r), d = len(rel);
      if (d < 1) continue;
      const it = { b: qRotateInv(q, scale(rel, 1 / d)), d, col: tr.id === sim.targetId ? C_AMB : tr.status === 'observado' ? C_WHITE : C_VIO };
      if (tr.id === sim.targetId) list.unshift(it); else list.push(it);
    }
    let n = 0;
    for (const it of list) {
      if (n >= HoloScanner.MAXC) break;
      const r = HoloScanner.rad(it.d);
      // marco local: x derecha (= −y de la nave), y adelante (x de la nave), z arriba
      const px = -it.b.y * r, py = it.b.x * r, pz = it.b.z * r;
      this.tmpC.set(it.col);
      const k = n * 3, k2 = n * 6;
      this.dotPos[k] = px; this.dotPos[k + 1] = py; this.dotPos[k + 2] = pz;
      this.footPos[k] = px; this.footPos[k + 1] = py; this.footPos[k + 2] = 0;
      this.dotCol[k] = this.tmpC.r; this.dotCol[k + 1] = this.tmpC.g; this.dotCol[k + 2] = this.tmpC.b;
      this.stalkPos.set([px, py, 0, px, py, pz], k2);
      this.stalkCol.set([this.tmpC.r * 0.45, this.tmpC.g * 0.45, this.tmpC.b * 0.45, this.tmpC.r, this.tmpC.g, this.tmpC.b], k2);
      n++;
    }
    for (const o of [this.stalks, this.dots, this.feet]) {
      const g = o.geometry; g.setDrawRange(0, o === this.stalks ? n * 2 : n);
      (g.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      (g.attributes.color as THREE.BufferAttribute).needsUpdate = true;
    }
    return { center: this.group.position, lx, ly, R };
  }
}

export class HudLayer {
  group = new THREE.Group();
  private camRight = new THREE.Vector3(1, 0, 0); private camUp = new THREE.Vector3(0, 1, 0);
  /** Horizonte local de la referencia y marcas de rumbo (líneas colimadas, ocluidas por los marcos). */
  private horizon: THREE.LineSegments;
  private horizonPos = new Float32Array(2 * 3 * 400);
  private tex = new Map<string, THREE.CanvasTexture>();
  private pool: THREE.Sprite[] = []; private used = 0;
  private texts: TextSprite[] = []; private usedT = 0;
  private deck = new FlightDeck();
  private scanner = new HoloScanner();

  /** Opacidad de toda la simbología (0…1): se apaga mientras el espacio se pliega, porque sus marcas señalan direcciones que
   *  dejan de ser las que se ven. */
  fade = 1;
  private fadeWas = 1;
  private applyFade() {
    const f = this.fade;
    // los de la reserva recuperan su opacidad en cada cuadro; los fijos guardan la suya
    for (let i = 0; i < this.used; i++) (this.pool[i].material as THREE.SpriteMaterial).opacity *= f;
    for (let i = 0; i < this.usedT; i++) (this.texts[i].sprite.material as THREE.SpriteMaterial).opacity *= f;
    if (f === this.fadeWas) return;
    this.fadeWas = f;
    for (const root of [this.horizon, this.deck.sprite, this.scanner.group]) root.traverse(o => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (m) m.opacity = (m.userData.op ??= m.opacity) * f;
    });
  }

  constructor() {
    this.group.name = 'hud';
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.horizonPos, 3));
    this.horizon = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x7fe7ff, transparent: true, opacity: 0.32, depthWrite: false, toneMapped: false }));
    this.horizon.frustumCulled = false; this.horizon.layers.set(HUD_LAYER); this.horizon.renderOrder = 19;
    this.group.add(this.horizon);
    this.group.add(this.deck.sprite);
    this.group.add(this.scanner.group);
  }

  /** Coloca un objeto en una dirección desplazada en el plano de la pantalla (unidades de tangente). */
  private placeOff(o: THREE.Object3D, eye: THREE.Vector3, dir: Vec3, ox: number, oy: number) {
    const d = new THREE.Vector3(dir.x, dir.y, dir.z).normalize().add(this.camRight.clone().multiplyScalar(ox)).add(this.camUp.clone().multiplyScalar(oy)).normalize();
    o.position.copy(eye).addScaledVector(d, DIST);
  }

  private sprite(shape: Shape, col: string): THREE.Sprite {
    const key = shape + col;
    let t = this.tex.get(key);
    if (!t) { t = shapeTexture(shape, col); this.tex.set(key, t); }
    let s = this.pool[this.used];
    if (!s) {
      s = new THREE.Sprite(new THREE.SpriteMaterial({ sizeAttenuation: false, depthWrite: false, depthTest: true, transparent: true, toneMapped: false }));
      s.layers.set(HUD_LAYER); s.renderOrder = 20;
      this.pool.push(s); this.group.add(s);
    }
    const mat = s.material as THREE.SpriteMaterial;
    if (mat.map !== t) { mat.map = t; mat.needsUpdate = true; }
    mat.opacity = 1; mat.rotation = 0;
    s.visible = true;
    this.used++;
    return s;
  }
  private text(): TextSprite {
    let t = this.texts[this.usedT];
    if (!t) { t = new TextSprite(); this.texts.push(t); this.group.add(t.sprite); }
    t.sprite.visible = true;
    t.sprite.center.set(0.5, 0.5); (t.sprite.material as THREE.SpriteMaterial).opacity = 1; // el pool se reutiliza
    this.usedT++;
    return t;
  }

  private place(o: THREE.Object3D, eye: THREE.Vector3, dir: Vec3, dist = DIST) { o.position.set(eye.x + dir.x * dist, eye.y + dir.y * dist, eye.z + dir.z * dist); }

  /** Actualiza la simbología. `eye`: posición de diseño de los ojos (mundo). */
  update(sim: Simulation, eye: THREE.Vector3, technical: boolean, fovDeg: number, visible: boolean, camQ?: THREE.Quaternion) {
    this.used = 0; this.usedT = 0;
    if (camQ) { this.camRight.set(1, 0, 0).applyQuaternion(camQ); this.camUp.set(0, 1, 0).applyQuaternion(camQ); }
    this.horizon.visible = false;
    this.deck.sprite.visible = false;
    this.scanner.group.visible = false;
    const s = sim.ship;
    if (visible && s.systemId !== 'transito') this.build(sim, eye, technical, fovDeg);
    else if (visible) {
      const t = this.text(); this.place(t.sprite, eye, qRotate(s.q, norm(v3(1, 0, 0.28))));
      t.set([{ t: 'EN TRÁNSITO — sensores convencionales ciegos', c: C_VIO }], 'center'); t.height(0.03);
    }
    for (let i = this.used; i < this.pool.length; i++) this.pool[i].visible = false;
    for (let i = this.usedT; i < this.texts.length; i++) this.texts[i].sprite.visible = false;
    this.applyFade();
  }

  /**
   * Horizonte local de la referencia (plano perpendicular a la vertical del cuerpo) con rumbo medido desde el
   * prógrado horizontal: 0° PRO, 90° NOR (normal a la órbita), 180° RET, 270° A-NOR. Da orientación sin ocupar el centro.
   */
  private drawHorizon(sim: Simulation, eye: THREE.Vector3, fwd: Vec3, est: { r: Vec3; v: Vec3 }, ref: { p: Vec3; v: Vec3; name: string }): DeckData['att'] {
    const R = sub(est.r, ref.p), Vr = sub(est.v, ref.v);
    if (len(R) < 1) return null;
    const up = norm(R);
    let P = sub(Vr, scale(up, dot(Vr, up)));
    if (len(P) < 1e-3) P = cross(up, Math.abs(up.z) < 0.9 ? v3(0, 0, 1) : v3(1, 0, 0));
    P = norm(P);
    const A = norm(cross(up, P));
    const dirAt = (psi: number, e = 0) => { const c = Math.cos(e); return v3(c * (Math.cos(psi) * P.x + Math.sin(psi) * A.x) + Math.sin(e) * up.x, c * (Math.cos(psi) * P.y + Math.sin(psi) * A.y) + Math.sin(e) * up.y, c * (Math.cos(psi) * P.z + Math.sin(psi) * A.z) + Math.sin(e) * up.z); };
    const pos = this.horizonPos;
    let k = 0;
    const seg = (a: Vec3, b: Vec3) => {
      if (k + 6 > pos.length) return;
      pos[k++] = eye.x + a.x * DIST; pos[k++] = eye.y + a.y * DIST; pos[k++] = eye.z + a.z * DIST;
      pos[k++] = eye.x + b.x * DIST; pos[k++] = eye.y + b.y * DIST; pos[k++] = eye.z + b.z * DIST;
    };
    const D = Math.PI / 180;
    for (let a = 0; a < 360; a += 4) seg(dirAt(a * D), dirAt((a + 2) * D));            // línea discontinua
    for (let a = 0; a < 360; a += 10) seg(dirAt(a * D), dirAt(a * D, (a % 30 === 0 ? 1.4 : 0.7) * D));
    this.horizon.geometry.setDrawRange(0, k / 3);
    (this.horizon.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    this.horizon.visible = true;
    const names: Record<number, string> = { 0: 'PRO', 90: 'NOR', 180: 'RET', 270: 'A-NOR' };
    for (let a = 0; a < 360; a += 30) {
      const dir = dirAt(a * D, 2.6 * D);
      if (dot(dir, fwd) < 0.2) continue;                                                   // sólo los que están adelante
      const t = this.text(); t.set([{ t: names[a] ?? String(a).padStart(3, '0'), c: names[a] ? C_NAV : 'rgba(127,231,255,0.7)', size: names[a] ? 1 : 0.85 }], 'center'); t.height(0.027);
      this.place(t.sprite, eye, dir);
    }
    // actitud para el bloque central: cabeceo, rumbo (con el sentido en que crece en pantalla) y alabeo
    const pitch = Math.asin(Math.max(-1, Math.min(1, dot(fwd, up)))) / D;
    const psi = Math.atan2(dot(fwd, A), dot(fwd, P));
    let hdg = psi / D; if (hdg < 0) hdg += 360;
    const q = sim.ship.q;
    const dH = qRotateInv(q, v3(-Math.sin(psi) * P.x + Math.cos(psi) * A.x, -Math.sin(psi) * P.y + Math.cos(psi) * A.y, -Math.sin(psi) * P.z + Math.cos(psi) * A.z));
    const upB = qRotateInv(q, up);                         // marco nave: x proa, y izquierda, z techo
    const roll = Math.hypot(upB.y, upB.z) > 0.05 ? -Math.atan2(-upB.y, upB.z) / D : 0;
    return { pitch, roll, hdg, hdgSign: -dH.y >= 0 ? 1 : -1, ref: ref.name };
  }

  private build(sim: Simulation, eye: THREE.Vector3, technical: boolean, fovDeg: number) {
    const s = sim.ship;
    const radPerUnit = 1; // con sizeAttenuation=false, la escala está en unidades de tangente
    void radPerUnit; void fovDeg;
    const fwd = qRotate(s.q, v3(1, 0, 0));
    /** ¿La dirección cae dentro de la ventana de la escalera de cabeceo (plano tangente a la proa)? */
    const inDeck = (d: Vec3) => {
      const c = dot(d, fwd); if (c < 0.5) return false;
      const rx = d.x / c - fwd.x, ry = d.y / c - fwd.y, rz = d.z / c - fwd.z;
      const u = rx * this.camRight.x + ry * this.camRight.y + rz * this.camRight.z, w = rx * this.camUp.x + ry * this.camUp.y + rz * this.camUp.z;
      return Math.abs(u) < 0.2 && Math.abs(w) < 0.17;
    };
    // retícula de proa
    const ret = this.sprite('reticle', C_NAV); this.place(ret, eye, fwd); ret.scale.set(0.1, 0.1, 1);
    if (sim.obs) {
      const fov = INSTRUMENTS[sim.obs.inst].fovDeg * Math.PI / 180;
      const ring = this.sprite('ring', C_VIO); this.place(ring, eye, fwd); const k = Math.max(0.03, Math.tan(fov / 2) * 2 * 128 / 112); ring.scale.set(k, k, 1);
      const t = this.text(); this.place(t.sprite, eye, norm(add3(fwd, qRotate(s.q, v3(0, -0.06, -0.03)))));
      t.set([{ t: `${INSTRUMENTS[sim.obs.inst].name}: ${sim.obs.status}`, c: C_VIO }]); t.height(0.056);
    }
    const est = sim.shipEst();
    const ref = sim.reference();
    const att = ref ? this.drawHorizon(sim, eye, fwd, est, ref) : null;
    // dirección del movimiento (respecto de la referencia; con un objetivo cercano, respecto del objetivo)
    const nav = sim.navCtx;
    let vMove: Vec3 | null = null, moveLbl = '';
    if (nav?.target && len(nav.target.rRel) < 50e3) { vMove = scale(nav.target.vRel, -1); moveLbl = 'obj'; }
    else if (ref) { vMove = sub(est.v, ref.v); moveLbl = ref.name; }
    if (vMove && len(vMove) > 1e-3) {
      const d = norm(vMove);
      const p = this.sprite('pro', C_NAV); this.place(p, eye, d); p.scale.set(0.06, 0.06, 1);
      const r = this.sprite('retro', C_NAV); this.place(r, eye, scale(d, -1)); r.scale.set(0.055, 0.055, 1);
    }
    // bloque central: cinta de rumbo, escalera de cabeceo y arcos de empuje y velocidad
    {
      const v = vMove ? len(vMove) : 0;
      const act = sim.lastAct;
      const near = nav?.target && sim.targetId && stationDef(sim.targetId) && len(nav.target.rRel) < 3000 && !s.docked;
      const cl = near ? dot(scale(nav!.target!.vRel, -1), norm(nav!.target!.rRel)) : 0;
      this.deck.draw({
        att, speed: fmtSpeed(v), speedSub: moveLbl === 'obj' ? 'REL. OBJETIVO' : moveLbl ? `REL. ${moveLbl.toUpperCase()}` : '',
        speedF: v > 0.1 ? Math.min(1, Math.log10(v / 0.1) / 6) : 0,
        thrReq: sim.pilot.throttle, thrApp: act ? Math.min(1, act.thrustMain / SHIP.main.thrust) : 0, rcs: !!act && act.mdotRcs > 1e-5,
        close: near ? `CIERRE ${cl >= 0 ? '▼' : '▲'} ${fmtSpeed(Math.abs(cl))}` : null,
      });
      this.place(this.deck.sprite, eye, fwd); this.deck.sprite.visible = true;
    }
    // escáner holográfico 3D debajo del bloque central, con los rótulos de escala de sus anillos
    {
      const sc = this.scanner.update(sim, eye, est); this.scanner.group.visible = true;
      // rótulo a la izquierda del disco: qué es y la escala de sus anillos (logarítmica)
      const t = this.text();
      t.set([{ t: 'ESCÁNER', c: C_NAV }, { t: 'anillos 1 Mm · 1 Gm · 1 Tm', c: 'rgba(170,236,255,0.92)', size: 0.8 }], 'center'); t.height(0.046);
      t.sprite.position.copy(sc.center).addScaledVector(sc.lx, -sc.R * 1.8).addScaledVector(sc.ly, -sc.R * 0.1);
    }
    // marcador del objetivo
    // (acoplada al propio objetivo, el marcador no dice nada: está a 0 m, detrás de la cabina)
    if (sim.targetId && nav?.target && s.docked !== sim.targetId) {
      const tr = sim.kb.tracks.get(sim.targetId)!;
      const dir = norm(nav.target.rRel);
      const d = len(nav.target.rRel);
      const b = this.sprite('box', C_AMB); this.place(b, eye, dir); b.scale.set(0.064, 0.064, 1);
      const pr = sim.kb.predict(sim.targetId, sim.t);
      if (pr && d > 500 && pr.sigma / d > 0.01) { const r = this.sprite('ring', C_AMB); this.place(r, eye, dir); const k = Math.min(1.5, 2 * pr.sigma / d * 128 / 112); r.scale.set(k, k, 1); (r.material as THREE.SpriteMaterial).opacity = 0.6; }
      const t = this.text(); this.place(t.sprite, eye, dir);
      const cl = dot(scale(nav.target.vRel, -1), dir);
      t.set([{ t: tr.name.toUpperCase(), c: C_AMB }, { t: `${fmtKm(d)} · ${cl >= 0 ? '▼' : '▲'}${fmtSpeed(Math.abs(cl))}`, c: C_WHITE, size: 0.85 }]); t.height(0.058);
      this.placeOff(t.sprite, eye, dir, 0.042, 0);
      // fuera del campo: flecha en el borde de la retícula señalando hacia el objetivo
      const off = Math.acos(Math.max(-1, Math.min(1, dot(dir, fwd))));
      if (off > 0.45) {
        const side = norm(sub(dir, scale(fwd, dot(dir, fwd))));
        const a = this.sprite('diamond', C_AMB); this.place(a, eye, norm(add3(fwd, scale(side, 0.12)))); a.scale.set(0.025, 0.025, 1);
        // rótulo con flecha: hacia dónde girar, cuánto y a qué distancia está (marco de la nave: y a la izquierda, z arriba)
        const sb = qRotateInv(s.q, side);
        const ARROWS = ['→', '↗', '↑', '↖', '←', '↙', '↓', '↘'];
        const arrow = ARROWS[((Math.round(Math.atan2(sb.z, -sb.y) / (Math.PI / 4)) % 8) + 8) % 8];
        const lt = this.text(); this.place(lt.sprite, eye, norm(add3(fwd, scale(side, 0.17))));
        lt.set([{ t: `${arrow} ${tr.name}`, c: C_AMB, size: 0.85 }, { t: `${fmt(off * 57.2958, 0)}° · ${fmtKm(d)}`, c: C_WHITE, size: 0.75 }], 'center'); lt.height(0.042);
      }
      // referencias de aproximación al puerto: eje del corredor y alineación
      if (stationDef(sim.targetId) && nav.target.portAxis && d < 3000 && d > 6 && !s.docked) {
        const axisIn = norm(scale(nav.target.portAxis, -1));
        const al = this.sprite('cross', C_NAV); this.place(al, eye, axisIn); al.scale.set(0.05, 0.05, 1);
        const pt = this.sprite('diamond', C_NAV); this.place(pt, eye, dir); pt.scale.set(0.02, 0.02, 1);
        const capR = Math.min(0.2, Math.atan2(4, d));
        const cap = this.sprite('ring', C_NAV); this.place(cap, eye, dir); const k = Math.max(0.012, Math.tan(capR) * 2 * 128 / 112); cap.scale.set(k, k, 1); (cap.material as THREE.SpriteMaterial).opacity = 0.45;
        const t2 = this.text(); this.place(t2.sprite, eye, axisIn);
        t2.set([{ t: 'EJE DEL PUERTO', c: C_NAV, size: 0.8 }]); t2.height(0.037); t2.sprite.center.set(-0.15, 1.2);
      }
    }
    // vector de maniobra activo
    if (sim.ap.burn?.active) { const n = this.sprite('node', C_AMB); this.place(n, eye, norm(sim.ap.burn.dvRemaining)); n.scale.set(0.055, 0.055, 1); }
    // aviso relevante (alarma reciente), arriba en el parabrisas
    const last = [...sim.log].reverse().find(l => l.level === 'alarma');
    if (last && sim.t - last.t < 20 && WARP_LEVELS[sim.warpIdx] <= 10) {
      const t = this.text(); this.place(t.sprite, eye, qRotate(s.q, norm(v3(1, 0, 0.27))));
      t.set([{ t: last.text.length > 110 ? last.text.slice(0, 108) + '…' : last.text, c: C_RED }], 'center'); t.height(0.034);
    }
    // piloto IA: por qué no hizo lo que se le pidió (si no, «Ir al objetivo» parecía no responder)
    const nt = sim.aiNotice;
    if (!sim.ai.active && nt && Date.now() - nt.wall < 15_000) {
      const t = this.text(); this.place(t.sprite, eye, qRotate(s.q, norm(v3(1, 0, 0.215))));
      const body = nt.text.length > 150 ? nt.text.slice(0, 148) + '…' : nt.text;
      t.set([{ t: 'PILOTO IA · NO PUEDE', c: C_AMB, size: 0.85 }, { t: body, c: C_WHITE, size: 0.75 }], 'center'); t.height(0.05);
    }
    // piloto IA: fase y lo que está haciendo, arriba del parabrisas
    if (sim.ai.active) {
      const t = this.text(); this.place(t.sprite, eye, qRotate(s.q, norm(v3(1, 0, 0.215))));
      t.set([{ t: `PILOTO IA · ${PHASE_LABEL[sim.ai.phase]}`, c: C_NAV, size: 0.85 }, { t: sim.ai.note.length > 120 ? sim.ai.note.slice(0, 118) + '…' : sim.ai.note, c: C_WHITE, size: 0.75 }], 'center'); t.height(0.05);
    }
    // ── modo técnico: vectores orbitales y todos los contactos con incertidumbre y antigüedad ──
    if (ref && technical) {
      const vr = sub(est.v, ref.v), rr = sub(est.r, ref.p);
      if (len(vr) > 1e-3) {
        const nrm = norm(cross(rr, vr));
        for (const [shape, dir, col] of [['normal', nrm, '#c4b0ff'], ['antinormal', scale(nrm, -1), '#c4b0ff'], ['radial', norm(rr), C_NAV], ['antiradial', norm(scale(rr, -1)), C_NAV]] as [Shape, Vec3, string][]) {
          const m = this.sprite(shape, col); this.place(m, eye, dir); m.scale.set(0.04, 0.04, 1);
        }
      }
    }
    for (const tr of sim.kb.tracks.values()) {
      if (tr.systemId !== s.systemId || tr.id === sim.targetId) continue;
      const p = sim.kb.predict(tr.id, sim.t);
      if (!p) continue;
      const rel = sub(p.r, est.r);
      const d = len(rel);
      if (d < 1) continue;
      const dir = norm(rel);
      const col = tr.status === 'observado' ? C_DIM : C_VIO;
      if (!technical) {
        // modo normal: sólo un rombo tenue con el nombre (clic sobre él para elegirlo como objetivo)
        const m = this.sprite('diamond', col); this.place(m, eye, dir); m.scale.set(0.016, 0.016, 1); (m.material as THREE.SpriteMaterial).opacity = 0.55;
        // dentro de la ventana de la escalera de cabeceo el nombre se omite (pisaba el horizonte y la retícula); el
        // rombo queda y el nombre vuelve apenas el contacto sale del bloque central
        if (inDeck(dir)) continue;
        const t = this.text(); this.place(t.sprite, eye, dir);
        t.set([{ t: tr.name, c: col, size: 0.8 }]); t.height(0.026); t.sprite.center.set(-0.1, 0.5); (t.sprite.material as THREE.SpriteMaterial).opacity = 0.6;
        continue;
      }
      const m = this.sprite('diamond', col); this.place(m, eye, dir); m.scale.set(0.022, 0.022, 1);
      if (p.sigma / d > 0.01) { const r = this.sprite('ring', col); this.place(r, eye, dir); const k = Math.min(1.5, 2 * p.sigma / d * 128 / 112); r.scale.set(k, k, 1); (r.material as THREE.SpriteMaterial).opacity = 0.4; }
      const age = sim.t - tr.lastEmit;
      const ageTxt = !Number.isFinite(age) ? '' : age > 3e7 ? ` · hace ${fmt(age / 3.15576e7, 1)} a` : age > 86400 ? ` · ${fmt(age / 86400, 0)} d` : '';
      const t = this.text(); this.place(t.sprite, eye, dir);
      t.set([{ t: `${tr.name}${tr.status === 'inferido' ? ' (inferido)' : ''}`, c: col }, { t: `${fmtKm(d)}${p.sigma > 0 ? ' ±' + fmtKm(p.sigma) : ''}${ageTxt}`, c: 'rgba(160,175,195,0.9)', size: 0.8 }]);
      t.height(0.049); t.sprite.center.set(-0.08, 0.5);
    }
  }
}

function add3(a: Vec3, b: Vec3): Vec3 { return v3(a.x + b.x, a.y + b.y, a.z + b.z); }

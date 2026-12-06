// Texturas procedurales de los interiores de estación (PBR): color, relieve → mapa de normales, rugosidad y emisión
// (luces de estado). Un «pintor» dibuja cada elemento en los cuatro lienzos a la vez, así el relieve, el brillo y el
// color siempre coinciden: una manija sobresale, brilla como metal anodizado y proyecta su borde en la normal.
//
// Atlas de bastidores (2048 × 2048): 4 × 2 celdas de 512 × 1024 px, cada una un frente de bastidor de 1,024 × 2,048 m
// (≈ el estándar internacional de 1,05 × 2 m): cajones, aviónica, armarios de estiba, soporte vital, tapa de cierre,
// guantera científica, rejillas de ventilación y distribución de potencia.
import * as THREE from 'three';
import { canvas, rng } from './exterior.ts';

export const ATLAS = { W: 2048, H: 2048, cw: 512, ch: 1024, cols: 4, pxPerM: 500 };
export const RACK = { DRAWERS: 0, AVIONICS: 1, LOCKERS: 2, ECLSS: 3, CLOSEOUT: 4, GLOVEBOX: 5, GRILLE: 6, POWER: 7 } as const;

type Ctx = CanvasRenderingContext2D;
/** Pintor de cuatro capas: a color, h relieve (gris 0…255), r rugosidad (gris), e emisión. */
export class Painter {
  a: Ctx; h: Ctx; r: Ctx; e: Ctx;
  cs: HTMLCanvasElement[];
  W: number; H: number;
  constructor(W: number, H: number, base = '#c9c9c4', baseH = 128, baseR = 170) {
    this.W = W; this.H = H;
    const L = [canvas(W, H), canvas(W, H), canvas(W, H), canvas(W, H)];
    [this.a, this.h, this.r, this.e] = L.map(l => l.x); this.cs = L.map(l => l.c);
    this.a.fillStyle = base; this.a.fillRect(0, 0, W, H);
    this.h.fillStyle = gray(baseH); this.h.fillRect(0, 0, W, H);
    this.r.fillStyle = gray(baseR); this.r.fillRect(0, 0, W, H);
    this.e.fillStyle = '#000'; this.e.fillRect(0, 0, W, H);
  }
  /** Rectángulo con color, altura y rugosidad (bisel: escalones de altura hacia el borde). */
  rect(x: number, y: number, w: number, h: number, col: string | null, ht: number | null, rough: number | null, bevel = 0) {
    if (col) { this.a.fillStyle = col; this.a.fillRect(x, y, w, h); }
    if (ht !== null) {
      if (bevel > 0) for (let i = 0; i <= bevel; i++) { this.h.fillStyle = gray(ht - (bevel - i) * 9); this.h.fillRect(x + i, y + i, w - 2 * i, h - 2 * i); }
      else { this.h.fillStyle = gray(ht); this.h.fillRect(x, y, w, h); }
    }
    if (rough !== null) { this.r.fillStyle = gray(rough); this.r.fillRect(x, y, w, h); }
  }
  /** Contorno (ranura o junta): color y altura sólo en el trazo. */
  stroke(x: number, y: number, w: number, h: number, col: string, ht: number, lw = 2) {
    this.a.strokeStyle = col; this.a.lineWidth = lw; this.a.strokeRect(x, y, w, h);
    this.h.strokeStyle = gray(ht); this.h.lineWidth = lw; this.h.strokeRect(x, y, w, h);
  }
  circle(x: number, y: number, rad: number, col: string | null, ht: number | null, rough: number | null) {
    for (const [c, s] of [[this.a, col], [this.h, ht === null ? null : gray(ht)], [this.r, rough === null ? null : gray(rough)]] as [Ctx, string | null][]) {
      if (!s) continue; c.fillStyle = s; c.beginPath(); c.arc(x, y, rad, 0, Math.PI * 2); c.fill();
    }
  }
  /** Tornillo o sujetador de cuarto de vuelta: cabeza abombada con ranura. */
  screw(x: number, y: number, rad = 5, quarter = false) {
    this.circle(x, y, rad + 1.5, 'rgba(60,62,66,0.55)', 118, null);
    for (let i = 0; i < 3; i++) this.circle(x, y, rad - i * 1.3, i ? '#a3a6aa' : '#8c9095', 150 + i * 16, 90);
    this.a.strokeStyle = '#3a3c40'; this.a.lineWidth = quarter ? 2.2 : 1.4; this.h.strokeStyle = gray(120); this.h.lineWidth = 1.6;
    for (const c of [this.a, this.h]) { c.beginPath(); c.moveTo(x - rad * 0.8, y); c.lineTo(x + rad * 0.8, y); c.stroke(); }
  }
  /** Manija en U: el hueco oscuro y la barra en relieve. */
  handle(x: number, y: number, w: number, vertical = false) {
    const [hw, hh] = vertical ? [14, w] : [w, 14];
    this.rect(x - 3, y - 3, hw + 6, hh + 6, '#2c2e31', 92, 200);
    this.rect(x, y, hw, hh, '#5f646b', 230, 70, 3);
    this.a.fillStyle = 'rgba(255,255,255,0.25)'; this.a.fillRect(x + 2, y + 2, vertical ? 3 : hw - 4, vertical ? hh - 4 : 3);
    // donde se apoyan los dedos: pintura lustrada (rugosidad baja) y apenas más oscura
    const cx = x + hw / 2, cy = y + hh / 2, rad = Math.max(hw, hh) * 0.75;
    for (const [c, col, col0] of [[this.r, 'rgba(70,70,70,0.45)', 'rgba(70,70,70,0)'], [this.a, 'rgba(60,54,44,0.07)', 'rgba(60,54,44,0)']] as [Ctx, string, string][]) {
      const g = c.createRadialGradient(cx, cy, 0, cx, cy, rad); g.addColorStop(0, col); g.addColorStop(1, col0);
      c.fillStyle = g; c.fillRect(cx - rad, cy - rad, 2 * rad, 2 * rad);
    }
  }
  text(s: string, x: number, y: number, size: number, col = '#1d2733', weight = 600, align: CanvasTextAlign = 'left', font = 'Arial, sans-serif') {
    this.a.fillStyle = col; this.a.font = `${weight} ${size}px ${font}`; this.a.textAlign = align; this.a.textBaseline = 'alphabetic'; this.a.fillText(s, x, y); this.a.textAlign = 'left';
  }
  /** Etiqueta adhesiva: fondo, texto chico y, a veces, código de barras. */
  label(x: number, y: number, w: number, h: number, lines: string[], R: () => number, bg = '#f2f1ea', fg = '#1a1f26') {
    this.rect(x, y, w, h, bg, 133, 120);
    this.a.strokeStyle = 'rgba(0,0,0,0.25)'; this.a.lineWidth = 1; this.a.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    const fs = Math.max(8, Math.min(13, (h - 4) / Math.max(1, lines.length) - 1));
    lines.forEach((l, i) => this.text(l, x + 4, y + 3 + fs * (i + 1), fs, fg, 600, 'left', '"Arial Narrow", Arial, sans-serif'));
    if (w > 90 && R() < 0.55) { this.a.fillStyle = fg; let bx = x + w - 46; for (let i = 0; i < 22 && bx < x + w - 4; i++) { const bw = R() < 0.5 ? 1 : 2; this.a.fillRect(bx, y + 3, bw, h - 6); bx += bw + 1 + (R() < 0.4 ? 1 : 0); } }
    // etiqueta vieja: amarillenta y sucia hacia un costado, con el borde gastado
    const ag = this.a.createLinearGradient(x, y, x + w, y + h); ag.addColorStop(0, `rgba(150,120,60,${0.04 + R() * 0.08})`); ag.addColorStop(1, `rgba(90,80,60,${0.02 + R() * 0.1})`);
    this.a.fillStyle = ag; this.a.fillRect(x, y, w, h);
    this.a.strokeStyle = 'rgba(80,70,50,0.18)'; this.a.lineWidth = 2; this.a.strokeRect(x + 1, y + 1, w - 2, h - 2);
  }
  /** Franja de seguridad amarilla y negra (diagonales a 45°). */
  hazard(x: number, y: number, w: number, h: number, step = 18) {
    this.rect(x, y, w, h, '#d9b02b', 150, 150);
    const a = this.a; a.save(); a.beginPath(); a.rect(x, y, w, h); a.clip(); a.fillStyle = '#1b1b1b';
    for (let k = -h; k < w; k += step * 2) { a.beginPath(); a.moveTo(x + k, y + h); a.lineTo(x + k + h, y); a.lineTo(x + k + h + step, y); a.lineTo(x + k + step, y + h); a.closePath(); a.fill(); }
    a.restore();
  }
  /** Saltaduras de pintura en los cantos de un panel (imprimación gris y aluminio desnudo), más en las esquinas. */
  edgeWear(R: () => number, x: number, y: number, w: number, h: number, k = 1) {
    const n = Math.round((w + h) * 0.09 * k);
    for (let i = 0; i < n; i++) {
      const side = Math.floor(R() * 4), t = R() < 0.5 ? R() ** 3 : 1 - R() ** 3, ins = R() ** 2 * 7;
      const px = side < 2 ? x + t * w : side === 2 ? x + ins : x + w - ins, py = side < 2 ? (side === 0 ? y + ins : y + h - ins) : y + t * h;
      const metal = R() < 0.45, s = 0.8 + R() * 2.6 * k;
      for (let j = 0; j < 3; j++) {
        const ox = (R() - 0.5) * s * 2, oy = (R() - 0.5) * s * 2, rr = s * (0.5 + R() * 0.6);
        this.circle(px + ox, py + oy, rr, metal ? '#a7aaab' : '#6f726f', 140, metal ? 70 : 205);
      }
    }
  }
  /** Mugre: se junta abajo y en nubes tenues; regueros que bajan de tornillos y juntas. */
  grime(R: () => number, x: number, y: number, w: number, h: number, k = 1) {
    const a = this.a, g = a.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, 'rgba(60,52,40,0)'); g.addColorStop(0.65, 'rgba(60,52,40,0.035)'); g.addColorStop(1, `rgba(48,42,32,${0.12 * k})`);
    a.fillStyle = g; a.fillRect(x, y, w, h);
    const area = (w * h) / (512 * 1024);
    for (let i = 0; i < 26 * k * area; i++) {
      const px = x + R() * w, py = y + R() * h, s = 30 + R() * 110, al = 0.02 + R() * 0.05;
      for (const [c, rgb, al2] of [[a, '55,48,38', al], [this.r, '235,235,235', al * 2.5]] as [Ctx, string, number][]) {
        const rg = c.createRadialGradient(px, py, 0, px, py, s); rg.addColorStop(0, `rgba(${rgb},${al2})`); rg.addColorStop(1, `rgba(${rgb},0)`);
        c.fillStyle = rg; c.fillRect(px - s, py - s, 2 * s, 2 * s);
      }
    }
    for (let i = 0; i < 16 * k * area; i++) {
      const px = x + R() * w, py = y + R() * h * 0.9, L = 30 + R() * 160, sw = 1.5 + R() * 4;
      const sg = a.createLinearGradient(0, py, 0, py + L); sg.addColorStop(0, `rgba(50,44,36,${0.05 + R() * 0.07})`); sg.addColorStop(1, 'rgba(50,44,36,0)');
      a.fillStyle = sg; a.fillRect(px, py, sw, L);
    }
  }
  led(x: number, y: number, col: string, on = true, rad = 3) {
    this.circle(x, y, rad + 2, '#202225', 140, 120);
    this.circle(x, y, rad, on ? col : '#3a3c3f', 160, 40);
    if (on) { this.e.fillStyle = col; this.e.beginPath(); this.e.arc(x, y, rad, 0, Math.PI * 2); this.e.fill(); }
  }
  /** Rejilla perforada (agujeros en relieve hacia adentro). */
  perforated(x: number, y: number, w: number, h: number, pitch = 9, rad = 2.6) {
    this.rect(x, y, w, h, '#b9bbb9', 140, 160);
    for (let yy = y + pitch / 2; yy < y + h; yy += pitch) for (let xx = x + pitch / 2 + ((yy / pitch) % 2 ? pitch / 2 : 0); xx < x + w - 1; xx += pitch) this.circle(xx, yy, rad, '#2a2b2d', 70, 220);
  }
  /** Conector circular militar con su tuerca y, a veces, el cable que sale hacia abajo. */
  connector(x: number, y: number, rad: number, cable: string | null, R: () => number) {
    this.circle(x, y, rad + 4, '#6b6f75', 170, 80);
    for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2; this.circle(x + Math.cos(a) * (rad + 3), y + Math.sin(a) * (rad + 3), 2, '#8a8e94', 180, 80); }
    this.circle(x, y, rad, '#3c3f44', 200, 60); this.circle(x, y, rad * 0.55, '#24262a', 185, 140);
    if (cable) {
      const len = 60 + R() * 200, sw = 10 + R() * 18;
      for (const [c, s, lw] of [[this.a, cable, rad * 0.9], [this.h, gray(205), rad * 0.9], [this.r, gray(150), rad * 0.9]] as [Ctx, string, number][]) {
        c.strokeStyle = s; c.lineWidth = lw; c.lineCap = 'round'; c.beginPath(); c.moveTo(x, y); c.bezierCurveTo(x, y + len * 0.4, x + sw, y + len * 0.7, x + sw * 0.6, y + len); c.stroke();
      }
      this.a.strokeStyle = 'rgba(255,255,255,0.18)'; this.a.lineWidth = 1.5; this.a.beginPath(); this.a.moveTo(x - rad * 0.25, y); this.a.bezierCurveTo(x - rad * 0.25, y + len * 0.4, x + sw - rad * 0.25, y + len * 0.7, x + sw * 0.6 - rad * 0.25, y + len); this.a.stroke();
    }
  }
  /** Parche de velcro (rugoso, levemente en relieve). */
  velcro(x: number, y: number, w: number, h: number) { this.rect(x, y, w, h, '#a49c86', 140, 250); }
  /** Desgaste: motas, rayones y manchas tenues en el color y en la rugosidad. */
  wear(R: () => number, x = 0, y = 0, w = this.W, h = this.H, k = 1) {
    for (let i = 0; i < 260 * k * (w * h) / (512 * 1024); i++) {
      const px = x + R() * w, py = y + R() * h, s = 1 + R() * 3;
      this.a.fillStyle = `rgba(${R() < 0.5 ? '40,38,34' : '255,255,250'},${0.04 + R() * 0.08})`; this.a.fillRect(px, py, s, s);
    }
    for (let i = 0; i < 26 * k * (w * h) / (512 * 1024); i++) {
      const px = x + R() * w, py = y + R() * h, l = 8 + R() * 40, a = R() * Math.PI;
      this.a.strokeStyle = `rgba(255,255,255,${0.05 + R() * 0.06})`; this.a.lineWidth = 0.8; this.a.beginPath(); this.a.moveTo(px, py); this.a.lineTo(px + Math.cos(a) * l, py + Math.sin(a) * l); this.a.stroke();
      this.r.strokeStyle = gray(120); this.r.lineWidth = 1; this.r.beginPath(); this.r.moveTo(px, py); this.r.lineTo(px + Math.cos(a) * l, py + Math.sin(a) * l); this.r.stroke();
    }
    // manchas de manos: la rugosidad baja (lustre) y el color se oscurece apenas
    for (let i = 0; i < 6 * k; i++) {
      const px = x + R() * w, py = y + R() * h, s = 20 + R() * 60;
      const g = this.a.createRadialGradient(px, py, 0, px, py, s); g.addColorStop(0, 'rgba(70,62,50,0.07)'); g.addColorStop(1, 'rgba(70,62,50,0)');
      this.a.fillStyle = g; this.a.fillRect(px - s, py - s, 2 * s, 2 * s);
    }
  }
  /** Las cuatro texturas (relieve → normales con la intensidad dada). */
  textures(normalK = 2.2, repeat = false): { map: THREE.Texture; normalMap: THREE.Texture; roughnessMap: THREE.Texture; emissiveMap: THREE.Texture } {
    const mk = (c: HTMLCanvasElement, srgb: boolean) => {
      const t = new THREE.CanvasTexture(c); t.anisotropy = 16; if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
      return t;
    };
    return { map: mk(this.cs[0], true), normalMap: mk(heightToNormal(this.cs[1], normalK), false), roughnessMap: mk(this.cs[2], false), emissiveMap: mk(this.cs[3], true) };
  }
}

const gray = (v: number) => { const g = Math.max(0, Math.min(255, Math.round(v))); return `rgb(${g},${g},${g})`; };

/** Relieve (gris) → mapa de normales en el espacio tangente (convención OpenGL: +v hacia arriba en la imagen). */
export function heightToNormal(hc: HTMLCanvasElement, k: number): HTMLCanvasElement {
  const W = hc.width, H = hc.height, b = canvas(W, H);
  b.x.filter = 'blur(1.1px)'; b.x.drawImage(hc, 0, 0); b.x.filter = 'none';
  const src = b.x.getImageData(0, 0, W, H).data, out = canvas(W, H), img = out.x.createImageData(W, H), d = img.data;
  const s = k / 255;
  for (let y = 0; y < H; y++) {
    const y0 = (y > 0 ? y - 1 : y) * W, y1 = (y < H - 1 ? y + 1 : y) * W, yr = y * W;
    for (let x = 0; x < W; x++) {
      const x0 = x > 0 ? x - 1 : x, x1 = x < W - 1 ? x + 1 : x;
      const dx = (src[(yr + x1) * 4] - src[(yr + x0) * 4]) * s, dy = (src[(y1 + x) * 4] - src[(y0 + x) * 4]) * s;
      const nx = -dx, ny = dy, il = 1 / Math.sqrt(nx * nx + ny * ny + 1), o = (yr + x) * 4;
      d[o] = (nx * il * 0.5 + 0.5) * 255; d[o + 1] = (ny * il * 0.5 + 0.5) * 255; d[o + 2] = (il * 0.5 + 0.5) * 255; d[o + 3] = 255;
    }
  }
  out.x.putImageData(img, 0, 0);
  return out.c;
}

// ── atlas de bastidores ─────────────────────────────────────────────────────────
const WHITE = ['#cfd0cb', '#d4d4cf', '#c9cac6', '#d8d7d0'];
const CODE = () => `${['LAB', 'NOD', 'HAB'][Math.floor(Math.random() * 3)]}${Math.floor(1 + Math.random() * 9)}${'SPOD'[Math.floor(Math.random() * 4)]}${Math.floor(1 + Math.random() * 6)}`;

function rackFrame(P: Painter, x0: number, y0: number, R: () => number) {
  const { cw, ch } = ATLAS;
  P.rect(x0, y0, cw, ch, '#5a5f66', 150, 110);                       // marco anodizado
  P.rect(x0 + 2, y0 + 2, cw - 4, ch - 4, '#666b72', 156, 105, 2);
  P.rect(x0 + 14, y0 + 14, cw - 28, ch - 28, '#2b2d30', 96, 200);       // hueco entre el marco y el equipo
  for (const [x, y] of [[22, 22], [cw - 22, 22], [22, ch - 22], [cw - 22, ch - 22], [cw / 2, 22], [cw / 2, ch - 22]]) P.screw(x0 + x, y0 + y, 4);
  P.label(x0 + 34, y0 + 4, 120, 10, [`${CODE()}  ·  ${Math.floor(R() * 900 + 100)}`], R, '#5a5f66', '#e8e6de');
}

/** Panel blanco con sujetadores perimetrales (base de casi todos los frentes). */
function panel(P: Painter, x: number, y: number, w: number, h: number, R: () => number, fasteners = true, col?: string) {
  P.rect(x, y, w, h, col ?? WHITE[Math.floor(R() * WHITE.length)], 152, 165, 3);
  P.stroke(x + 0.5, y + 0.5, w - 1, h - 1, 'rgba(40,42,46,0.6)', 110, 1.5);
  if (fasteners) { const n = Math.max(2, Math.round(w / 110)); for (let i = 0; i < n; i++) { const xx = x + 12 + (i * (w - 24)) / (n - 1); P.screw(xx, y + 11, 3.6, true); P.screw(xx, y + h - 11, 3.6, true); } }
  P.edgeWear(R, x, y, w, h);
}

const LABELS = ['ECLSS', 'AGUA POTABLE', 'O₂ · N₂', 'CO₂ REMOV.', 'BOTIQUÍN', 'AVIÓNICA', 'DATOS', 'ESTIBA', 'POTENCIA', 'MUESTRAS', 'FILTRO HEPA', 'EXTINTOR', 'REPUESTOS', 'CÁMARAS', 'HERRAMIENTAS'];

function cellDrawers(P: Painter, x0: number, y0: number, R: () => number) {
  let y = y0 + 40;
  while (y < y0 + ATLAS.ch - 120) {
    const h = [90, 110, 140, 170][Math.floor(R() * 4)];
    if (y + h > y0 + ATLAS.ch - 30) break;
    panel(P, x0 + 22, y, ATLAS.cw - 44, h - 6, R, false);
    P.handle(x0 + 52, y + h / 2 - 10, 60); P.handle(x0 + ATLAS.cw - 112, y + h / 2 - 10, 60);
    P.label(x0 + ATLAS.cw / 2 - 70, y + 10, 140, 26, [LABELS[Math.floor(R() * LABELS.length)], `CAJÓN ${Math.floor(R() * 12 + 1)} · ${CODE()}`], R);
    for (const xx of [x0 + 36, x0 + ATLAS.cw - 36]) P.screw(xx, y + h / 2, 5, true);
    if (R() < 0.35) P.velcro(x0 + ATLAS.cw / 2 - 20, y + h - 34, 40, 18);
    y += h;
  }
  panel(P, x0 + 22, y, ATLAS.cw - 44, y0 + ATLAS.ch - 24 - y, R);
}

function cellAvionics(P: Painter, x0: number, y0: number, R: () => number) {
  const cw = ATLAS.cw;
  P.rect(x0 + 22, y0 + 40, cw - 44, 380, '#3c4047', 150, 140, 3);
  P.label(x0 + 36, y0 + 52, 180, 26, ['UNIDAD DE AVIÓNICA', `MDM ${Math.floor(R() * 8 + 1)} · BUS 1553 A/B`], R, '#e9e6d8');
  for (let i = 0; i < 6; i++) { const cx = x0 + 70 + (i % 3) * 150, cy = y0 + 140 + Math.floor(i / 3) * 120; P.connector(cx, cy, 16, R() < 0.7 ? ['#1d1f22', '#2b2f36', '#d6d2c4', '#3a4a66'][Math.floor(R() * 4)] : null, R); }
  for (let i = 0; i < 8; i++) P.led(x0 + 60 + i * 18, y0 + 395, ['#38d26b', '#38d26b', '#f2b233', '#38d26b'][i % 4], R() < 0.8, 2.6);
  panel(P, x0 + 22, y0 + 430, cw - 44, 330, R);
  P.label(x0 + 40, y0 + 450, 150, 30, ['NO ABRIR', 'ALTO VOLTAJE · 120 VCC'], R, '#e9c43a');
  P.perforated(x0 + 40, y0 + 790, cw - 80, 180, 10, 3);
}

function cellLockers(P: Painter, x0: number, y0: number, R: () => number) {
  const cw = ATLAS.cw, w = (cw - 54) / 2, h = (ATLAS.ch - 70) / 4;
  for (let j = 0; j < 4; j++) for (let i = 0; i < 2; i++) {
    const x = x0 + 22 + i * (w + 10), y = y0 + 36 + j * h;
    panel(P, x, y, w, h - 8, R, false);
    for (const [fx, fy] of [[14, 14], [w - 14, 14], [14, h - 22], [w - 14, h - 22]]) P.screw(x + fx, y + fy, 5, true);
    P.label(x + 28, y + 28, w - 56, 28, [LABELS[Math.floor(R() * LABELS.length)], `ARM. ${CODE()}`], R);
    if (R() < 0.5) P.velcro(x + w / 2 - 25, y + h - 60, 50, 22);
    P.handle(x + w / 2 - 28, y + h / 2 + 6, 56);
  }
}

function cellEclss(P: Painter, x0: number, y0: number, R: () => number) {
  const cw = ATLAS.cw;
  P.rect(x0 + 22, y0 + 40, cw - 44, 250, '#3a3e44', 150, 140, 3);
  P.rect(x0 + 44, y0 + 62, 170, 100, '#0b0f12', 140, 30, 2);       // pantallita
  P.e.fillStyle = '#1e7a46'; P.e.font = '600 15px Consolas, monospace'; P.e.fillText('O₂ 21,3 %', x0 + 54, y0 + 92); P.e.fillText('CO₂ 2,6 mmHg', x0 + 54, y0 + 114); P.e.fillText('HR 46 %', x0 + 54, y0 + 136);
  P.a.fillStyle = '#1e7a46'; P.a.font = '600 15px Consolas, monospace'; P.a.fillText('O₂ 21,3 %', x0 + 54, y0 + 92); P.a.fillText('CO₂ 2,6 mmHg', x0 + 54, y0 + 114); P.a.fillText('HR 46 %', x0 + 54, y0 + 136);
  for (let i = 0; i < 5; i++) { P.rect(x0 + 250 + i * 40, y0 + 80, 16, 30, '#1f2124', 175, 90, 2); P.rect(x0 + 254 + i * 40, y0 + 76, 8, 14, '#c9ccd0', 215, 60); P.led(x0 + 258 + i * 40, y0 + 130, i === 2 ? '#f2b233' : '#38d26b', true, 2.6); }
  P.label(x0 + 44, y0 + 190, 200, 26, ['SOPORTE VITAL · CONTROL', 'VENTILADOR · VÁLV. N₂ · O₂'], R, '#e9e6d8');
  panel(P, x0 + 22, y0 + 300, cw - 44, 330, R);
  P.perforated(x0 + 60, y0 + 330, cw - 120, 260, 11, 3.6);
  P.circle(x0 + cw / 2, y0 + 460, 110, null, 120, null);
  panel(P, x0 + 22, y0 + 640, cw - 44, 360, R);
  for (let i = 0; i < 4; i++) { const cx = x0 + 90 + i * 110, cy = y0 + 780; P.circle(cx, cy, 22, '#8d9298', 190, 60); P.circle(cx, cy, 14, ['#2f6fb6', '#e2b42c', '#2f6fb6', '#cf3e2e'][i], 215, 110); P.text(['AGUA', 'N₂', 'AGUA', 'O₂'][i], cx - 18, cy + 46, 13, '#1d2733', 700); }
  P.label(x0 + 44, y0 + 880, 220, 26, ['CONEXIONES RÁPIDAS', 'VERIFICAR PRESIÓN ANTES DE ABRIR'], R, '#e9c43a');
}

function cellCloseout(P: Painter, x0: number, y0: number, R: () => number) {
  const cw = ATLAS.cw, ch = ATLAS.ch;
  // dos paneles con una junta horizontal y sujetadores de cuarto de vuelta en hilera por los bordes
  panel(P, x0 + 22, y0 + 36, cw - 44, 470, R, false);
  panel(P, x0 + 22, y0 + 514, cw - 44, ch - 550, R, false);
  for (const [ya, yb] of [[36, 506], [514, ch - 36]]) for (let yy = ya + 30; yy < yb - 10; yy += 140) for (const xx of [38, cw - 38]) P.screw(x0 + xx, y0 + yy, 3.6, true);
  // costillas de rigidez estampadas
  for (const yy of [250, 760]) { P.rect(x0 + 60, y0 + yy, cw - 120, 14, 'rgba(0,0,0,0.05)', 166, null, 3); P.rect(x0 + 60, y0 + yy + 14, cw - 120, 2, 'rgba(0,0,0,0.12)', 140, null); }
  P.label(x0 + 60, y0 + 90, 220, 34, ['TAPA DE CIERRE', `${CODE()} · NO RETIRAR`, 'SALVO PROCED. 2.114'], R);
  // código de ubicación en esténcil grande, gastado
  P.text(`${['U', 'S', 'N'][Math.floor(R() * 3)]}${Math.floor(1 + R() * 4)}-${String(Math.floor(1 + R() * 40)).padStart(2, '0')}`, x0 + 64, y0 + 200, 34, 'rgba(38,46,58,0.32)', 800, 'left', 'Impact, "Arial Black", sans-serif');
  P.wear(R, x0 + 60, y0 + 166, 160, 44, 2);
  // puerto de extintor: tapa a presión con anillo rojo y su rótulo
  const fx = x0 + cw - 96, fy = y0 + 866;
  P.circle(fx, fy, 38, '#b5b6b2', 176, 120); P.circle(fx, fy, 30, '#cf3e2e', 168, 110); P.circle(fx, fy, 22, '#2a2b2d', 96, 230); P.circle(fx, fy, 7, '#8d9095', 150, 80);
  P.label(fx - 186, fy - 12, 128, 24, ['PUERTO EXTINTOR', 'PFE · EMPUJAR'], R, '#e9c43a');
  for (let i = 0; i < 2; i++) P.velcro(x0 + 60 + (i % 2) * 280, y0 + 330 + Math.floor(i / 2) * 330, 60 + R() * 40, 20 + R() * 20);
  P.handle(x0 + cw / 2 - 40, y0 + 560, 80);
  P.perforated(x0 + 70, y0 + 650, cw - 140, 90, 10, 2.8);
  P.hazard(x0 + 40, y0 + ch - 96, cw - 200, 18);
}

function cellGlovebox(P: Painter, x0: number, y0: number, R: () => number) {
  const cw = ATLAS.cw;
  panel(P, x0 + 22, y0 + 36, cw - 44, 140, R);
  P.label(x0 + 40, y0 + 56, 240, 34, ['GUANTERA CIENCIA (GC-2)', 'MUESTRAS LUNARES · NIVEL 2'], R, '#e9e6d8');
  for (let i = 0; i < 4; i++) P.led(x0 + 330 + i * 22, y0 + 80, ['#38d26b', '#38d26b', '#f2b233', '#38d26b'][i]);
  P.rect(x0 + 22, y0 + 186, cw - 44, 520, '#3d4249', 150, 130, 3);
  P.rect(x0 + 44, y0 + 206, cw - 88, 330, '#0e1318', 175, 18, 4);      // vidrio
  const gl = P.a.createLinearGradient(x0 + 44, y0 + 206, x0 + cw - 44, y0 + 536); gl.addColorStop(0, 'rgba(255,255,255,0.10)'); gl.addColorStop(0.5, 'rgba(255,255,255,0)'); gl.addColorStop(1, 'rgba(255,255,255,0.05)');
  P.a.fillStyle = gl; P.a.fillRect(x0 + 44, y0 + 206, cw - 88, 330);
  for (const cx of [x0 + 150, x0 + cw - 150]) { P.circle(cx, y0 + 620, 62, '#2b2e33', 205, 90); P.circle(cx, y0 + 620, 48, '#121315', 120, 240); P.circle(cx, y0 + 620, 54, null, 230, null); }
  panel(P, x0 + 22, y0 + 716, cw - 44, 290, R);
  P.perforated(x0 + 50, y0 + 760, cw - 100, 120, 9, 2.6);
}

function cellGrille(P: Painter, x0: number, y0: number, R: () => number) {
  const cw = ATLAS.cw;
  panel(P, x0 + 22, y0 + 36, cw - 44, ATLAS.ch - 72, R);
  for (let i = 0; i < 2; i++) {
    const cy = y0 + 270 + i * 420;
    P.rect(x0 + 60, cy - 170, cw - 120, 340, '#b4b6b4', 140, 160, 3);
    for (let k = 0; k < 15; k++) P.rect(x0 + 72, cy - 158 + k * 22, cw - 144, 9, '#232427', 82, 220);   // lamas
    P.label(x0 + 70, cy + 178, 170, 24, [i ? 'RETORNO DE AIRE' : 'IMPULSIÓN DE AIRE', 'NO OBSTRUIR'], R);
  }
}

function cellPower(P: Painter, x0: number, y0: number, R: () => number) {
  const cw = ATLAS.cw;
  P.rect(x0 + 22, y0 + 40, cw - 44, 600, '#3b3f46', 150, 140, 3);
  P.label(x0 + 40, y0 + 54, 260, 26, [`DISTRIBUCIÓN DE POTENCIA · RPCM ${Math.floor(R() * 4 + 1)}`, '120 VCC · 18 CANALES'], R, '#e9e6d8');
  // tres columnas de interruptores remotos (entran enteras en los 0,77 m de los bastidores angostos de Umbral: el
  // montante corta en el hueco entre la tercera columna y la barra de distribución) y la barra vertical a la derecha
  for (let j = 0; j < 6; j++) for (let i = 0; i < 3; i++) {
    const x = x0 + 50 + i * 112, y = y0 + 110 + j * 84;
    P.rect(x - 4, y - 4, 72, 52, 'rgba(0,0,0,0.25)', 120, 160);
    P.rect(x, y, 64, 44, '#1b1d20', 185, 90, 3); P.rect(x + 24, y + 8, 16, 28, R() < 0.9 ? '#e8e6de' : '#cf3e2e', 225, 70, 1);
    P.text(`${String.fromCharCode(65 + j)}${i + 1}`, x + 68, y + 30, 13, '#d6d3c8', 700);
    P.led(x + 86, y + 12, R() < 0.92 ? '#38d26b' : '#f2b233', true, 2.4);
  }
  P.rect(x0 + 438, y0 + 100, 50, 520, '#2a2d31', 160, 110, 2);
  for (let j = 0; j < 6; j++) { const y = y0 + 128 + j * 84; P.circle(x0 + 463, y, 13, '#8d9298', 185, 70); P.circle(x0 + 463, y, 8, '#1d1f22', 175, 150); P.led(x0 + 463, y + 28, '#38d26b', R() < 0.9, 2.2); }
  panel(P, x0 + 22, y0 + 650, cw - 44, 350, R);
  for (let i = 0; i < 3; i++) P.connector(x0 + 110 + i * 150, y0 + 760, 18, ['#1d1f22', '#cf3e2e', '#1d1f22'][i], R);
  P.label(x0 + 40, y0 + 920, 200, 26, ['¡PELIGRO! 120 VCC', 'DESCONECTAR ANTES DE ABRIR'], R, '#e9c43a');
}

const CELLS = [cellDrawers, cellAvionics, cellLockers, cellEclss, cellCloseout, cellGlovebox, cellGrille, cellPower];

let atlasCache: ReturnType<Painter['textures']> | null = null;
/** Atlas de frentes de bastidor (una vez por sesión: lo comparten todas las salas). */
export function rackAtlas() {
  if (atlasCache) return atlasCache;
  const P = new Painter(ATLAS.W, ATLAS.H, '#2b2d30', 96, 200), R = rng(9091);
  CELLS.forEach((draw, i) => {
    const x0 = (i % ATLAS.cols) * ATLAS.cw, y0 = Math.floor(i / ATLAS.cols) * ATLAS.ch;
    rackFrame(P, x0, y0, R); draw(P, x0, y0, R);
    P.wear(R, x0 + 14, y0 + 14, ATLAS.cw - 28, ATLAS.ch - 28);
    P.grime(R, x0 + 14, y0 + 14, ATLAS.cw - 28, ATLAS.ch - 28);
  });
  atlasCache = P.textures(2.4);
  return atlasCache;
}

/** Rectángulo (u0, v0, u1, v1) de la celda i del atlas a escala física: w × h metros desde un origen de la celda. */
export function atlasRect(i: number, w: number, h: number, ox = 0, oy = 0): [number, number, number, number] {
  const { W, H, cw, ch, cols, pxPerM } = ATLAS;
  const k = Math.min(1, (cw - 2) / (w * pxPerM), (ch - 2) / (h * pxPerM));
  const pw = w * pxPerM * k, ph = h * pxPerM * k;
  const x0 = (i % cols) * cw + 1 + Math.min(ox, cw - 2 - pw), y0 = Math.floor(i / cols) * ch + 1 + Math.min(oy, ch - 2 - ph);
  // canvas y hacia abajo → v hacia arriba (flipY)
  return [x0 / W, 1 - (y0 + ph) / H, (x0 + pw) / W, 1 - y0 / H];
}

// ── otras superficies ────────────────────────────────────────────────────────────
/** Pintura de la consola y los mamparos: gris azulado con piel de naranja muy suave y uso en los bordes. */
export function paintSet(col: string, seed: number, baseR = 150) {
  const P = new Painter(512, 512, col, 128, baseR), R = rng(seed);
  for (let i = 0; i < 9000; i++) { const x = R() * 512, y = R() * 512; P.h.fillStyle = gray(118 + R() * 20); P.h.fillRect(x, y, 2, 2); }
  P.wear(R, 0, 0, 512, 512, 2);
  return P.textures(0.8, true);
}

/** Tela de las bolsas de carga (Nomex blanco): trama, costuras y correas azules. */
export function fabricSet() {
  const P = new Painter(512, 512, '#e4e1d6', 128, 235), R = rng(515);
  for (let y = 0; y < 512; y += 3) { P.h.fillStyle = gray(y % 6 ? 120 : 138); P.h.fillRect(0, y, 512, 1); }
  for (let x = 0; x < 512; x += 3) { P.h.fillStyle = 'rgba(160,160,160,0.35)'; P.h.fillRect(x, 0, 1, 512); }
  for (const x of [70, 430]) { P.rect(x, 0, 36, 512, '#2e3f63', 150, 230); for (let y = 6; y < 512; y += 8) { P.a.fillStyle = 'rgba(255,255,255,0.12)'; P.a.fillRect(x + 4, y, 28, 1); } }
  for (const y of [40, 470]) { P.a.strokeStyle = 'rgba(90,88,80,0.6)'; P.a.setLineDash([5, 4]); P.a.lineWidth = 1.5; P.a.beginPath(); P.a.moveTo(0, y); P.a.lineTo(512, y); P.a.stroke(); P.a.setLineDash([]); }
  P.label(170, 200, 170, 60, ['BOLSA DE CARGA M', `CTB · ${CODE()}`, 'ROPA · TRIPULANTE 2'], R, '#f6f4ec');
  P.rect(170, 270, 170, 50, 'rgba(255,255,255,0.08)', 135, 60);
  P.wear(R, 0, 0, 512, 512, 3);
  return P.textures(1.4, true);
}

/** Piso de la cubierta (Umbral): placas grises con antideslizante y tornillos. */
export function deckSet() {
  const P = new Painter(1024, 1024, '#5b5f64', 128, 200), R = rng(733);
  for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
    const x = i * 512 + 6, y = j * 512 + 6;
    P.rect(x, y, 500, 500, ['#62676d', '#5d6268', '#666a70'][Math.floor(R() * 3)], 150, 190, 3);
    for (let k = 0; k < 2600; k++) { const px = x + 10 + R() * 480, py = y + 10 + R() * 480; P.circle(px, py, 1.6, null, 175, 255); }
    for (const [sx, sy] of [[14, 14], [486, 14], [14, 486], [486, 486], [250, 14], [250, 486], [14, 250], [486, 250]]) P.screw(x + sx, y + sy, 5);
  }
  P.wear(R, 0, 0, 1024, 1024, 4);
  return P.textures(1.8, true);
}

/** Vidrio de las ventanas: rugosidad casi nula con huellas, rayas finas y polvo (sólo se notan en el reflejo). */
export function paneSet() {
  const c = canvas(512, 512), x = c.x, R = rng(404);
  x.fillStyle = gray(8); x.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 14; i++) {
    const px = R() * 512, py = R() * 512, s = 20 + R() * 60, g = x.createRadialGradient(px, py, 0, px, py, s);
    g.addColorStop(0, `rgba(48,48,48,${0.12 + R() * 0.2})`); g.addColorStop(1, 'rgba(48,48,48,0)'); x.fillStyle = g; x.fillRect(px - s, py - s, 2 * s, 2 * s);
  }
  x.strokeStyle = 'rgba(90,90,90,0.4)'; x.lineWidth = 0.7;
  for (let i = 0; i < 12; i++) { const px = R() * 512, py = R() * 512, a = R() * Math.PI, l = 10 + R() * 70; x.beginPath(); x.moveTo(px, py); x.lineTo(px + Math.cos(a) * l, py + Math.sin(a) * l); x.stroke(); }
  // polvo: pocas motas y tenues (con 900 el reflejo del vidrio era un granulado que se confundía con las estrellas)
  for (let i = 0; i < 110; i++) { x.fillStyle = gray(24 + R() * 30); x.fillRect(R() * 512, R() * 512, 1, 1); }
  const t = new THREE.CanvasTexture(c.c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4;
  return { roughnessMap: t, roughness: 1 };
}

/** Carpeta del escritorio: laminado gris verdoso semimate (refleja apenas las pantallas), con rayas, el lustre de los
 *  antebrazos al frente, restos de cinta y marcas de birome. 2048 × 256 px para 1,72 × 0,21 m. */
export function deskMatSet() {
  const P = new Painter(2048, 256, '#262b2d', 128, 92), R = rng(2207);
  for (let i = 0; i < 14000; i++) { const x = R() * 2048, y = R() * 256; P.h.fillStyle = gray(120 + R() * 16); P.h.fillRect(x, y, 2, 2); }
  // lustre de los antebrazos (borde de adelante = abajo del lienzo) y del ratón de bola
  for (const [cx, w] of [[760, 520], [1340, 300]]) {
    const g = P.r.createRadialGradient(cx, 256, 0, cx, 256, w); g.addColorStop(0, 'rgba(40,40,40,0.55)'); g.addColorStop(1, 'rgba(40,40,40,0)');
    P.r.fillStyle = g; P.r.fillRect(cx - w, 0, 2 * w, 256);
  }
  // rayas finas: más ásperas y apenas más claras que el laminado
  for (let i = 0; i < 260; i++) {
    const x = R() * 2048, y = R() * 256, a = (R() - 0.5) * 0.6 + (R() < 0.5 ? 0 : Math.PI), l = 10 + R() * 90;
    for (const [c, st] of [[P.a, `rgba(200,205,205,${0.04 + R() * 0.07})`], [P.r, 'rgba(190,190,190,0.6)']] as [Ctx, string][]) {
      c.strokeStyle = st; c.lineWidth = 0.7; c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); c.stroke();
    }
  }
  // restos de cinta (rectángulos de pegamento opaco) y marcas de birome
  for (const [x, y, w, h] of [[180, 40, 120, 26], [1620, 60, 90, 22], [1880, 150, 70, 30]]) P.rect(x, y, w, h, 'rgba(120,118,100,0.12)', 131, 200);
  for (let i = 0; i < 5; i++) {
    const x = 300 + R() * 1500, y = 40 + R() * 170; P.a.strokeStyle = 'rgba(40,60,120,0.35)'; P.a.lineWidth = 1.2; P.a.beginPath(); P.a.moveTo(x, y);
    for (let k = 0; k < 6; k++) P.a.lineTo(x + k * 6 + R() * 4, y + (R() - 0.5) * 8); P.a.stroke();
  }
  P.wear(R, 0, 0, 2048, 256, 3);
  // canto: banda más clara y gastada a lo largo del borde de adelante
  P.rect(0, 246, 2048, 10, '#3a4043', 118, 140);
  return P.textures(1.2);
}

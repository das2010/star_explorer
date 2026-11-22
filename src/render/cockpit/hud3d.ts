// Simbología proyectada (colimada) en el parabrisas: marcadores en direcciones del mundo, ocluidos por los marcos.
// Por defecto sólo: retícula, objetivo, dirección del movimiento, referencias de aproximación y avisos.
// El modo técnico agrega todas las etiquetas de contactos y los vectores orbitales.
import * as THREE from 'three';
import type { Simulation } from '../../sim/simulation.ts';
import { fmtKm, WARP_LEVELS } from '../../sim/simulation.ts';
import { sub, len, norm, scale, cross, v3, dot } from '../../core/vec3.ts';
import type { Vec3 } from '../../core/vec3.ts';
import { qRotate } from '../../core/quat.ts';
import { fmtSpeed, fmt } from '../../core/units.ts';
import { INSTRUMENTS } from '../../sensors/instruments.ts';

const DIST = 25;          // m: los símbolos "viven" lejos (colimados) para que el movimiento de la cabeza no los desplace
const HUD_LAYER = 1;
const C_NAV = '#7fe7ff', C_AMB = '#ffbf5c', C_RED = '#ff5a4a', C_WHITE = '#eef6ff', C_DIM = 'rgba(200,214,230,0.75)', C_VIO = '#c4b0ff';

type Shape = 'reticle' | 'pro' | 'retro' | 'normal' | 'antinormal' | 'radial' | 'antiradial' | 'box' | 'node' | 'diamond' | 'ring' | 'dot' | 'cross';

function shapeTexture(shape: Shape, col: string): THREE.CanvasTexture {
  const S = 128, c = document.createElement('canvas'); c.width = c.height = S;
  const x = c.getContext('2d')!;
  const m = S / 2;
  const stroke = () => { x.lineWidth = 9; x.strokeStyle = 'rgba(0,0,0,0.55)'; x.stroke(); x.lineWidth = 4.5; x.strokeStyle = col; x.stroke(); };
  x.beginPath();
  switch (shape) {
    case 'reticle': x.moveTo(m - 46, m); x.lineTo(m - 14, m); x.moveTo(m + 14, m); x.lineTo(m + 46, m); x.moveTo(m, m + 14); x.lineTo(m, m + 34); x.arc(m, m, 3, 0, 7); break;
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
  sprite: THREE.Sprite; private c: HTMLCanvasElement; private x: CanvasRenderingContext2D; private tex: THREE.CanvasTexture; private last = '';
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
    if (key !== this.last) {
      this.last = key;
      const x = this.x;
      const lh = this.h / Math.max(1, lines.length);
      const font = (l: { size?: number }) => `600 ${Math.round(lh * 0.72 * (l.size ?? 1))}px "Segoe UI", system-ui, sans-serif`;
      let wMax = 64;
      for (const l of lines) { x.font = font(l); wMax = Math.max(wMax, x.measureText(l.t).width + 16); }
      const W = Math.min(4096, Math.ceil(wMax));
      if (this.c.width !== W) { this.c.width = W; this.tex.dispose(); this.tex = new THREE.CanvasTexture(this.c); this.tex.colorSpace = THREE.SRGBColorSpace; (this.sprite.material as THREE.SpriteMaterial).map = this.tex; (this.sprite.material as THREE.SpriteMaterial).needsUpdate = true; }
      x.clearRect(0, 0, W, this.h);
      lines.forEach((l, i) => {
        x.font = font(l);
        x.textAlign = align; x.textBaseline = 'middle';
        const px = align === 'center' ? W / 2 : 6;
        x.lineWidth = 5; x.strokeStyle = 'rgba(0,0,0,0.6)'; x.strokeText(l.t, px, lh * (i + 0.5));
        x.fillStyle = l.c; x.fillText(l.t, px, lh * (i + 0.5));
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

export class HudLayer {
  group = new THREE.Group();
  private tex = new Map<string, THREE.CanvasTexture>();
  private pool: THREE.Sprite[] = []; private used = 0;
  private texts: TextSprite[] = []; private usedT = 0;

  constructor() { this.group.name = 'hud'; }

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
    this.usedT++;
    return t;
  }

  private place(o: THREE.Object3D, eye: THREE.Vector3, dir: Vec3, dist = DIST) { o.position.set(eye.x + dir.x * dist, eye.y + dir.y * dist, eye.z + dir.z * dist); }

  /** Actualiza la simbología. `eye`: posición de diseño de los ojos (mundo). */
  update(sim: Simulation, eye: THREE.Vector3, technical: boolean, fovDeg: number, visible: boolean) {
    this.used = 0; this.usedT = 0;
    const s = sim.ship;
    if (visible && s.systemId !== 'transito') this.build(sim, eye, technical, fovDeg);
    else if (visible) {
      const t = this.text(); this.place(t.sprite, eye, qRotate(s.q, norm(v3(1, 0, 0.28))));
      t.set([{ t: 'EN TRÁNSITO — sensores convencionales ciegos', c: C_VIO }], 'center'); t.height(0.094);
    }
    for (let i = this.used; i < this.pool.length; i++) this.pool[i].visible = false;
    for (let i = this.usedT; i < this.texts.length; i++) this.texts[i].sprite.visible = false;
  }

  private build(sim: Simulation, eye: THREE.Vector3, technical: boolean, fovDeg: number) {
    const s = sim.ship;
    const radPerUnit = 1; // con sizeAttenuation=false, la escala está en unidades de tangente
    void radPerUnit; void fovDeg;
    const fwd = qRotate(s.q, v3(1, 0, 0));
    // retícula de proa
    const ret = this.sprite('reticle', C_NAV); this.place(ret, eye, fwd); ret.scale.set(0.07, 0.07, 1);
    if (sim.obs) {
      const fov = INSTRUMENTS[sim.obs.inst].fovDeg * Math.PI / 180;
      const ring = this.sprite('ring', C_VIO); this.place(ring, eye, fwd); const k = Math.max(0.03, Math.tan(fov / 2) * 2 * 128 / 112); ring.scale.set(k, k, 1);
      const t = this.text(); this.place(t.sprite, eye, norm(add3(fwd, qRotate(s.q, v3(0, -0.06, -0.03)))));
      t.set([{ t: `${INSTRUMENTS[sim.obs.inst].name}: ${sim.obs.status}`, c: C_VIO }]); t.height(0.056);
    }
    const est = sim.shipEst();
    const ref = sim.reference();
    // dirección del movimiento (respecto de la referencia; con un objetivo cercano, respecto del objetivo)
    const nav = sim.navCtx;
    let vMove: Vec3 | null = null, moveLbl = '';
    if (nav?.target && len(nav.target.rRel) < 50e3) { vMove = scale(nav.target.vRel, -1); moveLbl = 'obj'; }
    else if (ref) { vMove = sub(est.v, ref.v); moveLbl = ref.name; }
    if (vMove && len(vMove) > 1e-3) {
      const d = norm(vMove);
      const p = this.sprite('pro', C_NAV); this.place(p, eye, d); p.scale.set(0.05, 0.05, 1);
      const r = this.sprite('retro', C_NAV); this.place(r, eye, scale(d, -1)); r.scale.set(0.05, 0.05, 1);
      const t = this.text(); this.place(t.sprite, eye, rotateToward(d, fwd, 0.035));
      t.set([{ t: `${fmtSpeed(len(vMove))} ${moveLbl === 'obj' ? 'rel. objetivo' : ''}`, c: C_NAV }]); t.height(0.04);
      t.sprite.position.copy(p.position).add(new THREE.Vector3(0, 0, 0));
      t.sprite.center.set(-0.18, 1.6);
    }
    // marcador del objetivo
    if (sim.targetId && nav?.target) {
      const tr = sim.kb.tracks.get(sim.targetId)!;
      const dir = norm(nav.target.rRel);
      const d = len(nav.target.rRel);
      const b = this.sprite('box', C_AMB); this.place(b, eye, dir); b.scale.set(0.055, 0.055, 1);
      const pr = sim.kb.predict(sim.targetId, sim.t);
      if (pr && d > 500 && pr.sigma / d > 0.01) { const r = this.sprite('ring', C_AMB); this.place(r, eye, dir); const k = Math.min(1.5, 2 * pr.sigma / d * 128 / 112); r.scale.set(k, k, 1); (r.material as THREE.SpriteMaterial).opacity = 0.6; }
      const t = this.text(); this.place(t.sprite, eye, dir);
      const cl = dot(scale(nav.target.vRel, -1), dir);
      t.set([{ t: tr.name, c: C_AMB }, { t: `${fmtKm(d)} · ${cl >= 0 ? '▼' : '▲'}${fmtSpeed(Math.abs(cl))}`, c: C_WHITE, size: 0.85 }]); t.height(0.056);
      t.sprite.center.set(-0.12, 0.5);
      // fuera del campo: flecha en el borde de la retícula señalando hacia el objetivo
      const off = Math.acos(Math.max(-1, Math.min(1, dot(dir, fwd))));
      if (off > 0.45) {
        const side = norm(sub(dir, scale(fwd, dot(dir, fwd))));
        const a = this.sprite('diamond', C_AMB); this.place(a, eye, norm(add3(fwd, scale(side, 0.12)))); a.scale.set(0.025, 0.025, 1);
      }
      // referencias de aproximación al puerto: eje del corredor y alineación
      if (sim.targetId === 'umbral' && nav.target.portAxis && d < 3000 && d > 6 && !s.docked) {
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
    if (!technical) return;
    // ── modo técnico: vectores orbitales y todos los contactos con incertidumbre y antigüedad ──
    if (ref) {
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
function rotateToward(a: Vec3, b: Vec3, k: number): Vec3 { return norm(add3(a, scale(sub(b, a), k))); }

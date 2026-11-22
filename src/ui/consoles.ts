// Consolas laterales: las pantallas HTML de operación montadas en la geometría de la cabina.
// Cada pantalla se proyecta con la cámara del piloto: sus cuatro esquinas 3D → una homografía 2D (matrix3d)
// sobre un elemento plano. Se ve con perspectiva y paralaje y, a diferencia de un contexto CSS 3D anidado,
// el navegador detecta los clics con exactitud. Al consultarla, la cámara la encara y se vuelve operable.
import * as THREE from 'three';
import type { ConsoleAnchor } from '../render/cockpit/model.ts';
import type { Tab } from './panels.ts';

export interface ConsoleDef { id: string; title: string; key: string; tabs: Tab[]; pxW: number }

interface Item { el: HTMLElement; anchor: ConsoleAnchor; pxW: number; pxH: number; stowed: ConsoleAnchor; deployed?: ConsoleAnchor; t: number }

/** Homografía que lleva el rectángulo [0,W]×[0,H] al cuadrilátero p0..p3 (sentido: sup-izq, sup-der, inf-der, inf-izq). */
function homography(W: number, H: number, p: { x: number; y: number }[]): string {
  const [p0, p1, p2, p3] = p;
  const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, dx3 = p0.x - p1.x + p2.x - p3.x;
  const dy1 = p1.y - p2.y, dy2 = p3.y - p2.y, dy3 = p0.y - p1.y + p2.y - p3.y;
  let g = 0, h = 0;
  const den = dx1 * dy2 - dx2 * dy1;
  if (Math.abs(dx3) > 1e-9 || Math.abs(dy3) > 1e-9) { g = (dx3 * dy2 - dx2 * dy3) / den; h = (dx1 * dy3 - dx3 * dy1) / den; }
  const a = p1.x - p0.x + g * p1.x, b = p3.x - p0.x + h * p3.x, c = p0.x;
  const d = p1.y - p0.y + g * p1.y, e = p3.y - p0.y + h * p3.y, f = p0.y;
  const A = a / W, B = b / H, D = d / W, E = e / H, Gx = g / W, Hy = h / H;
  return `matrix3d(${A},${D},0,${Gx},${B},${E},0,${Hy},0,0,1,0,${c},${f},0,1)`;
}

export class ConsoleLayer {
  root: HTMLElement;
  items = new Map<string, Item>();
  focused: string | null = null;
  /** Pulsación sobre una consola en reposo (clic = abrir; arrastre = mover la cabeza). */
  onPress: (id: string, e: PointerEvent) => void = () => {};
  private w = 1; private h = 1;

  /** Aviso de la pose actual de una consola móvil (para mover su marco y brazo 3D). */
  onPose: (id: string, a: ConsoleAnchor, t: number) => void = () => {};

  constructor(container: HTMLElement, anchors: Map<string, ConsoleAnchor>, defs: ConsoleDef[], deployed: Map<string, ConsoleAnchor> = new Map()) {
    this.root = document.createElement('div');
    this.root.id = 'consoles';
    container.appendChild(this.root);
    for (const d of defs) {
      const a = anchors.get(d.id);
      if (!a) continue;
      const pxH = Math.round(d.pxW * a.heightM / a.widthM);
      const el = document.createElement('div');
      el.className = 'console dim';
      el.dataset.console = d.id;
      el.style.width = `${d.pxW}px`; el.style.height = `${pxH}px`;
      // un clic en una consola en reposo sólo la abre: no se dispara ninguna operación por accidente
      el.addEventListener('pointerdown', e => { if (this.focused !== d.id) { e.preventDefault(); e.stopPropagation(); this.onPress(d.id, e); } }, true);
      el.addEventListener('click', e => { if (this.focused !== d.id) { e.preventDefault(); e.stopPropagation(); } }, true);
      this.root.appendChild(el);
      this.items.set(d.id, { el, anchor: { ...a }, pxW: d.pxW, pxH, stowed: a, deployed: deployed.get(d.id), t: 0 });
    }
  }

  setSize(w: number, h: number) { this.w = w; this.h = h; }

  /** Realza la consola que se está mirando (sin abrirla): se ilumina para poder leerla desde el asiento. */
  markLooked(eye: THREE.Vector3, look: THREE.Vector3) {
    for (const [id, it] of this.items) {
      const to = it.anchor.pos.clone().sub(eye).normalize();
      const ang = Math.acos(THREE.MathUtils.clamp(to.dot(look), -1, 1));
      it.el.classList.toggle('looked', this.focused !== id && ang < 0.42);
    }
  }

  setFocused(id: string | null) {
    this.focused = id;
    for (const [k, it] of this.items) { it.el.classList.toggle('focused', k === id); it.el.classList.toggle('dim', k !== id); }
  }

  render(camera: THREE.PerspectiveCamera, rigWorld: THREE.Matrix4, visible: boolean, powered: (id: string) => boolean, dtReal = 0.016) {
    this.root.style.display = visible ? '' : 'none';
    if (this.root.scrollTop || this.root.scrollLeft) { this.root.scrollTop = 0; this.root.scrollLeft = 0; }
    if (!visible) return;
    const vp = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    for (const [id, it] of this.items) {
      if (it.deployed) {
        // pantalla desplegable: sube al abrirla y vuelve al pedestal al cerrarla (suavizado)
        const goal = this.focused === id ? 1 : 0;
        it.t += (goal - it.t) * Math.min(1, dtReal * 5);
        const k = it.t * it.t * (3 - 2 * it.t);
        const S = it.stowed, D = it.deployed;
        it.anchor = { id, pos: S.pos.clone().lerp(D.pos, k), right: S.right.clone().lerp(D.right, k).normalize(), up: S.up.clone().lerp(D.up, k).normalize(), normal: S.normal.clone().lerp(D.normal, k).normalize(), widthM: S.widthM + (D.widthM - S.widthM) * k, heightM: S.heightM + (D.heightM - S.heightM) * k };
        this.onPose(id, it.anchor, k);
      }
      const a = it.anchor;
      const hw = a.widthM / 2, hh = a.heightM / 2;
      const corners = [[-hw, hh], [hw, hh], [hw, -hh], [-hw, -hh]].map(([u, v]) =>
        a.pos.clone().add(a.right.clone().multiplyScalar(u)).add(a.up.clone().multiplyScalar(v)).applyMatrix4(rigWorld));
      let ok = true;
      const scr = corners.map(p => {
        const q = new THREE.Vector4(p.x, p.y, p.z, 1).applyMatrix4(vp);
        if (q.w < 0.02) ok = false;
        return { x: (q.x / q.w * 0.5 + 0.5) * this.w, y: (-q.y / q.w * 0.5 + 0.5) * this.h };
      });
      // cara trasera (mirando la pantalla desde atrás) o detrás de la cámara: no se dibuja
      const cross = (scr[1].x - scr[0].x) * (scr[3].y - scr[0].y) - (scr[1].y - scr[0].y) * (scr[3].x - scr[0].x);
      if (!ok || cross <= 0) { it.el.style.display = 'none'; continue; }
      it.el.style.display = '';
      if (it.el.scrollTop || it.el.scrollLeft) { it.el.scrollTop = 0; it.el.scrollLeft = 0; } // el marco no se desplaza (sólo el cuerpo)
      it.el.style.transform = homography(it.pxW, it.pxH, scr);
      it.el.classList.toggle('off', !powered(id));
    }
  }
}

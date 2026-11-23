// Materiales de la cabina: metal oscuro, compuesto de grafito, aluminio, caucho y cristal.
// Texturas procedurales en canvas (sin recursos externos): rugosidad con desgaste y tramas de superficie.
import * as THREE from 'three';
import { Rng, hashSeed } from '../../core/rng.ts';

function canvasTex(w: number, h: number, draw: (x: CanvasRenderingContext2D, rng: Rng) => void, seed: string, repeat = 1): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d')!;
  draw(x, new Rng(hashSeed(seed)));
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 4;
  return t;
}

/** Rugosidad: base media con manchas de uso (más lisas) y rayas finas. Canal verde = rugosidad en three.js. */
function wearRoughness(seed: string, base = 0.62) {
  return canvasTex(256, 256, (x, rng) => {
    const g = Math.round(base * 255);
    x.fillStyle = `rgb(${g},${g},${g})`; x.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 1600; i++) {
      const v = g + (rng.next() - 0.5) * 40;
      x.fillStyle = `rgba(${v},${v},${v},0.5)`;
      x.fillRect(rng.next() * 256, rng.next() * 256, 1 + rng.next() * 3, 1 + rng.next() * 3);
    }
    // pulido por contacto (zonas más lisas)
    for (let i = 0; i < 6; i++) {
      const cx = rng.next() * 256, cy = rng.next() * 256, r = 20 + rng.next() * 50;
      const gr = x.createRadialGradient(cx, cy, 0, cx, cy, r);
      gr.addColorStop(0, 'rgba(70,70,70,0.45)'); gr.addColorStop(1, 'rgba(70,70,70,0)');
      x.fillStyle = gr; x.fillRect(cx - r, cy - r, 2 * r, 2 * r);
    }
    x.strokeStyle = 'rgba(40,40,40,0.35)'; x.lineWidth = 0.6;
    for (let i = 0; i < 90; i++) { const a = rng.next() * 256, b = rng.next() * 256, l = 8 + rng.next() * 40, ang = rng.next() * Math.PI; x.beginPath(); x.moveTo(a, b); x.lineTo(a + Math.cos(ang) * l, b + Math.sin(ang) * l); x.stroke(); }
  }, seed, 2);
}

/** Trama de compuesto (sarga 2×2) como mapa de relieve. */
function weaveBump() {
  return canvasTex(128, 128, x => {
    for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) {
      const on = ((i + j) >> 1) % 2 === 0;
      const gr = on ? x.createLinearGradient(i * 8, 0, i * 8 + 8, 0) : x.createLinearGradient(0, j * 8, 0, j * 8 + 8);
      gr.addColorStop(0, '#606060'); gr.addColorStop(0.5, '#b0b0b0'); gr.addColorStop(1, '#606060');
      x.fillStyle = gr; x.fillRect(i * 8, j * 8, 8, 8);
    }
  }, 'weave', 6);
}

/** Color del metal oscuro con suciedad en los bordes y algo de pintura gastada. */
function metalColor(seed: string, rgb: [number, number, number]) {
  return canvasTex(256, 256, (x, rng) => {
    x.fillStyle = `rgb(${rgb.join(',')})`; x.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 2500; i++) {
      const k = (rng.next() - 0.5) * 14;
      x.fillStyle = `rgba(${rgb[0] + k},${rgb[1] + k},${rgb[2] + k},0.35)`;
      x.fillRect(rng.next() * 256, rng.next() * 256, 2, 2);
    }
    // marcas de pintura gastada (metal claro debajo)
    for (let i = 0; i < 14; i++) {
      x.fillStyle = `rgba(150,150,150,${0.05 + rng.next() * 0.08})`;
      x.beginPath(); x.ellipse(rng.next() * 256, rng.next() * 256, 2 + rng.next() * 9, 1 + rng.next() * 3, rng.next() * 3, 0, 7); x.fill();
    }
  }, seed, 2);
}

/** Rejilla de ventilación (alfa) para paneles perforados. */
export function grilleTexture() {
  return canvasTex(256, 128, x => {
    x.fillStyle = '#fff'; x.fillRect(0, 0, 256, 128);
    x.fillStyle = '#000';
    for (let j = 0; j < 8; j++) for (let i = 0; i < 12; i++) {
      const px = 10 + i * 20, py = 10 + j * 14;
      x.beginPath(); x.roundRect(px, py, 14, 6, 3); x.fill();
    }
  }, 'grille', 1);
}

/** Variación de tono de baja frecuencia (lotes de material, sol y uso): manchas grandes y suaves sobre un color base. */
function mottle(seed: string, rgb: [number, number, number], amp = 10, repeat = 1) {
  return canvasTex(256, 256, (x, rng) => {
    x.fillStyle = `rgb(${rgb.join(',')})`; x.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 40; i++) {
      const cx = rng.next() * 256, cy = rng.next() * 256, r = 30 + rng.next() * 70, k = (rng.next() - 0.5) * 2 * amp;
      const gr = x.createRadialGradient(cx, cy, 0, cx, cy, r);
      gr.addColorStop(0, `rgba(${rgb[0] + k},${rgb[1] + k},${rgb[2] + k},0.35)`); gr.addColorStop(1, `rgba(${rgb[0] + k},${rgb[1] + k},${rgb[2] + k},0)`);
      x.fillStyle = gr; x.fillRect(cx - r, cy - r, 2 * r, 2 * r);
    }
    for (let i = 0; i < 3000; i++) { const k = (rng.next() - 0.5) * amp; x.fillStyle = `rgba(${rgb[0] + k},${rgb[1] + k},${rgb[2] + k},0.25)`; x.fillRect(rng.next() * 256, rng.next() * 256, 1, 1); }
  }, seed, repeat);
}
/** Rugosidad con huellas: óvalos más brillantes (grasa de los dedos) cerca del centro de las piezas que se tocan. */
function fingerprints(seed: string, base = 0.6, n = 24) {
  return canvasTex(256, 256, (x, rng) => {
    const g = Math.round(base * 255); x.fillStyle = `rgb(${g},${g},${g})`; x.fillRect(0, 0, 256, 256);
    for (let i = 0; i < n; i++) {
      const cx = 40 + rng.next() * 176, cy = 40 + rng.next() * 176, rx = 6 + rng.next() * 7, ry = rx * (1.2 + rng.next() * 0.5), a = rng.next() * 3;
      x.save(); x.translate(cx, cy); x.rotate(a);
      for (let k = 0; k < 7; k++) { x.strokeStyle = `rgba(${g - 70},${g - 70},${g - 70},0.18)`; x.lineWidth = 1.2; x.beginPath(); x.ellipse(0, 0, Math.max(0.5, rx - k * 1.1), Math.max(0.5, ry - k * 1.3), 0, 0, 7); x.stroke(); }
      x.restore();
    }
  }, seed, 1);
}
/** Paneles de pared: chapas con juntas, tornillos y una tapa de acceso (color, relieve). */
function wallPanels() {
  const col = canvasTex(512, 512, (x, rng) => {
    x.fillStyle = '#25282d'; x.fillRect(0, 0, 512, 512);
    for (let j = 0; j < 3; j++) for (let i = 0; i < 2; i++) { const k = (rng.next() - 0.5) * 8; x.fillStyle = `rgb(${36 + k},${39 + k},${44 + k})`; x.fillRect(i * 256 + 3, j * 171 + 3, 250, 165); }
    x.strokeStyle = '#0d0e10'; x.lineWidth = 3;
    for (let i = 0; i <= 2; i++) { x.beginPath(); x.moveTo(i * 256, 0); x.lineTo(i * 256, 512); x.stroke(); }
    for (let j = 0; j <= 3; j++) { x.beginPath(); x.moveTo(0, j * 171); x.lineTo(512, j * 171); x.stroke(); }
    for (let j = 0; j < 3; j++) for (let i = 0; i < 2; i++) for (const [u, v] of [[12, 12], [244, 12], [12, 159], [244, 159], [128, 12], [128, 159]]) { x.fillStyle = '#5a5f66'; x.beginPath(); x.arc(i * 256 + u, j * 171 + v, 3.2, 0, 7); x.fill(); x.fillStyle = '#1a1c1f'; x.fillRect(i * 256 + u - 2, j * 171 + v - 0.5, 4, 1); }
    x.strokeStyle = 'rgba(10,10,12,0.9)'; x.lineWidth = 2; x.strokeRect(300, 220, 150, 90);     // tapa de acceso
    x.fillStyle = '#c9a23a'; x.fillRect(306, 226, 30, 6);
  }, 'wallpanels', 1);
  col.colorSpace = THREE.SRGBColorSpace;
  const bump = canvasTex(512, 512, x => {
    x.fillStyle = '#909090'; x.fillRect(0, 0, 512, 512); x.strokeStyle = '#303030'; x.lineWidth = 4;
    for (let i = 0; i <= 2; i++) { x.beginPath(); x.moveTo(i * 256, 0); x.lineTo(i * 256, 512); x.stroke(); }
    for (let j = 0; j <= 3; j++) { x.beginPath(); x.moveTo(0, j * 171); x.lineTo(512, j * 171); x.stroke(); }
    x.lineWidth = 2; x.strokeRect(300, 220, 150, 90);
  }, 'wallpanelsB', 1);
  return { col, bump };
}

export interface CockpitMaterials {
  metal: THREE.MeshStandardMaterial; metalDark: THREE.MeshStandardMaterial; composite: THREE.MeshStandardMaterial;
  matteBlack: THREE.MeshStandardMaterial; aluminum: THREE.MeshStandardMaterial; rubber: THREE.MeshStandardMaterial;
  fabric: THREE.MeshStandardMaterial; bezel: THREE.MeshStandardMaterial; glass: THREE.MeshPhysicalMaterial;
  bolt: THREE.MeshStandardMaterial; grille: THREE.MeshStandardMaterial; cable: THREE.MeshStandardMaterial;
  stripeYellow: THREE.MeshStandardMaterial; redGuard: THREE.MeshStandardMaterial;
  /** Paneles de pared y techo (juntas, tornillos, tapa de acceso). */
  panel: THREE.MeshStandardMaterial;
}

export function makeMaterials(): CockpitMaterials {
  const rough = wearRoughness('metal');
  const metal = new THREE.MeshStandardMaterial({ map: metalColor('m1', [52, 56, 61]), roughness: 1, roughnessMap: rough, metalness: 0.55 });
  const metalDark = new THREE.MeshStandardMaterial({ map: metalColor('m2', [32, 35, 39]), roughness: 1, roughnessMap: wearRoughness('metal2', 0.7), metalness: 0.5 });
  // compuesto con variación de tono (lotes, uso) y huellas en la rugosidad; negro mate con zonas pulidas por el uso
  const compMap = mottle('comp', [29, 31, 35], 9, 2); compMap.colorSpace = THREE.SRGBColorSpace;
  const composite = new THREE.MeshStandardMaterial({ map: compMap, roughness: 1, roughnessMap: fingerprints('compR', 0.74, 14), metalness: 0.15, bumpMap: weaveBump(), bumpScale: 0.6 });
  const matteBlack = new THREE.MeshStandardMaterial({ color: 0x0e0f11, roughness: 1, roughnessMap: fingerprints('mbR', 0.95, 10), metalness: 0.0 });
  const aluminum = new THREE.MeshStandardMaterial({ color: 0xa3a8ae, roughness: 0.32, roughnessMap: wearRoughness('alu', 0.35), metalness: 0.92 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x17181a, roughness: 0.93, metalness: 0 });
  const fabMap = mottle('fab', [44, 48, 54], 7, 3); fabMap.colorSpace = THREE.SRGBColorSpace;
  const fabric = new THREE.MeshStandardMaterial({ map: fabMap, roughness: 0.98, metalness: 0, bumpMap: weaveBump(), bumpScale: 0.25 });
  const bezel = new THREE.MeshStandardMaterial({ color: 0x141517, roughness: 1, roughnessMap: fingerprints('bezR', 0.62, 30), metalness: 0.35 });
  const wp = wallPanels();
  const panel = new THREE.MeshStandardMaterial({ map: wp.col, bumpMap: wp.bump, bumpScale: 1.2, roughness: 1, roughnessMap: fingerprints('panR', 0.72, 8), metalness: 0.25 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0xbfd8ff, transparent: true, opacity: 0.045, roughness: 0.04, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05, depthWrite: false, side: THREE.DoubleSide });
  const bolt = new THREE.MeshStandardMaterial({ color: 0x8a8f95, roughness: 0.4, metalness: 0.9 });
  const grille = new THREE.MeshStandardMaterial({ color: 0x2a2d31, roughness: 0.7, metalness: 0.5, alphaMap: grilleTexture(), transparent: false, alphaTest: 0.5, side: THREE.DoubleSide });
  const cable = new THREE.MeshStandardMaterial({ color: 0x1f2226, roughness: 0.85, metalness: 0.1 });
  const stripeYellow = new THREE.MeshStandardMaterial({ map: canvasTex(128, 32, x => { for (let i = -4; i < 20; i++) { x.fillStyle = i % 2 ? '#1a1a1a' : '#b8902a'; x.beginPath(); x.moveTo(i * 12, 32); x.lineTo(i * 12 + 12, 32); x.lineTo(i * 12 + 28, 0); x.lineTo(i * 12 + 16, 0); x.fill(); } }, 'stripe', 1), roughness: 0.8, metalness: 0.1 });
  const redGuard = new THREE.MeshStandardMaterial({ color: 0x8a1c17, roughness: 0.45, metalness: 0.1, transparent: true, opacity: 0.85 });
  return { metal, metalDark, composite, matteBlack, aluminum, rubber, fabric, bezel, glass, bolt, grille, cable, stripeYellow, redGuard, panel };
}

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

export interface CockpitMaterials {
  metal: THREE.MeshStandardMaterial; metalDark: THREE.MeshStandardMaterial; composite: THREE.MeshStandardMaterial;
  matteBlack: THREE.MeshStandardMaterial; aluminum: THREE.MeshStandardMaterial; rubber: THREE.MeshStandardMaterial;
  fabric: THREE.MeshStandardMaterial; bezel: THREE.MeshStandardMaterial; glass: THREE.MeshPhysicalMaterial;
  bolt: THREE.MeshStandardMaterial; grille: THREE.MeshStandardMaterial; cable: THREE.MeshStandardMaterial;
  stripeYellow: THREE.MeshStandardMaterial; redGuard: THREE.MeshStandardMaterial;
}

export function makeMaterials(): CockpitMaterials {
  const rough = wearRoughness('metal');
  const metal = new THREE.MeshStandardMaterial({ map: metalColor('m1', [52, 56, 61]), roughness: 1, roughnessMap: rough, metalness: 0.55 });
  const metalDark = new THREE.MeshStandardMaterial({ map: metalColor('m2', [32, 35, 39]), roughness: 1, roughnessMap: wearRoughness('metal2', 0.7), metalness: 0.5 });
  const composite = new THREE.MeshStandardMaterial({ color: 0x1d1f23, roughness: 0.72, metalness: 0.15, bumpMap: weaveBump(), bumpScale: 0.6 });
  const matteBlack = new THREE.MeshStandardMaterial({ color: 0x0e0f11, roughness: 0.97, metalness: 0.0 });
  const aluminum = new THREE.MeshStandardMaterial({ color: 0xa3a8ae, roughness: 0.32, roughnessMap: wearRoughness('alu', 0.35), metalness: 0.92 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x17181a, roughness: 0.93, metalness: 0 });
  const fabric = new THREE.MeshStandardMaterial({ color: 0x2c3036, roughness: 0.98, metalness: 0, bumpMap: weaveBump(), bumpScale: 0.25 });
  const bezel = new THREE.MeshStandardMaterial({ color: 0x141517, roughness: 0.6, metalness: 0.35 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0xbfd8ff, transparent: true, opacity: 0.045, roughness: 0.04, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05, depthWrite: false, side: THREE.DoubleSide });
  const bolt = new THREE.MeshStandardMaterial({ color: 0x8a8f95, roughness: 0.4, metalness: 0.9 });
  const grille = new THREE.MeshStandardMaterial({ color: 0x2a2d31, roughness: 0.7, metalness: 0.5, alphaMap: grilleTexture(), transparent: false, alphaTest: 0.5, side: THREE.DoubleSide });
  const cable = new THREE.MeshStandardMaterial({ color: 0x1f2226, roughness: 0.85, metalness: 0.1 });
  const stripeYellow = new THREE.MeshStandardMaterial({ map: canvasTex(128, 32, x => { for (let i = -4; i < 20; i++) { x.fillStyle = i % 2 ? '#1a1a1a' : '#b8902a'; x.beginPath(); x.moveTo(i * 12, 32); x.lineTo(i * 12 + 12, 32); x.lineTo(i * 12 + 28, 0); x.lineTo(i * 12 + 16, 0); x.fill(); } }, 'stripe', 1), roughness: 0.8, metalness: 0.1 });
  const redGuard = new THREE.MeshStandardMaterial({ color: 0x8a1c17, roughness: 0.45, metalness: 0.1, transparent: true, opacity: 0.85 });
  return { metal, metalDark, composite, matteBlack, aluminum, rubber, fabric, bezel, glass, bolt, grille, cable, stripeYellow, redGuard };
}

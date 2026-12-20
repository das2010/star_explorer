// Detalles de una cabina usada: objetos de trabajo, ventilación, arnés, sujeciones de pie, mazos de cables, luminarias,
// señalización del piso y equipo de emergencia. Todo procedural y fusionable (estático), en el marco de la cabina:
// origen en los ojos del piloto, +X adelante, +Y a la izquierda, +Z arriba.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { CockpitMaterials } from './materials.ts';

type V = THREE.Vector3;
const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export interface DetailCtx {
  add: (o: THREE.Object3D) => THREE.Object3D;
  label: (text: string, center: V, r: V, u: V, n: V, w: number, h: number, color?: string, size?: number) => THREE.Mesh;
  orient: (obj: THREE.Object3D, r: V, u: V, n: V, pos: V) => void;
  M: CockpitMaterials;
}

function canvasTexture(w: number, h: number, draw: (x: CanvasRenderingContext2D) => void, srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

/** Cinta plana (correas, cintas de sujeción) a lo largo de una curva, con la cara hacia `facing`. */
function ribbon(points: V[], width: number, facing: V, thickness = 0.003): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points);
  const N = Math.max(8, points.length * 10), pos: number[] = [], idx: number[] = [];
  for (let i = 0; i <= N; i++) {
    const p = curve.getPoint(i / N), t = curve.getTangent(i / N);
    const side = t.clone().cross(facing).normalize().multiplyScalar(width / 2);
    const off = facing.clone().normalize().multiplyScalar(thickness / 2);
    for (const [s, o] of [[1, 1], [-1, 1], [-1, -1], [1, -1]] as [number, number][]) { const q = p.clone().addScaledVector(side, s).addScaledVector(off, o); pos.push(q.x, q.y, q.z); }
    if (i < N) for (let k = 0; k < 4; k++) { const a = i * 4 + k, b = i * 4 + (k + 1) % 4, c = a + 4, d = b + 4; idx.push(a, c, b, b, c, d); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

export function addCabinDetails(ctx: DetailCtx): { domeMat: THREE.MeshStandardMaterial; floorGlow: THREE.MeshBasicMaterial; relabel: (model: string) => void } {
  const { add, label, orient, M } = ctx;
  const mesh = (geo: THREE.BufferGeometry, mat: THREE.Material) => add(new THREE.Mesh(geo, mat)) as THREE.Mesh;
  const placed = (geo: THREE.BufferGeometry, mat: THREE.Material, r: V, u: V, n: V, pos: V) => { const m = new THREE.Mesh(geo, mat); orient(m, r, u, n, pos); add(m); return m; };
  const L = { r: V3(1, 0, 0), u: V3(0, 0, 1), n: V3(0, -1, 0) };     // pared izquierda (y ≈ +0,96), vista desde adentro
  const R = { r: V3(-1, 0, 0), u: V3(0, 0, 1), n: V3(0, 1, 0) };     // pared derecha (y ≈ −0,96)
  const B = { r: V3(0, -1, 0), u: V3(0, 0, 1), n: V3(1, 0, 0) };     // mamparo trasero (x ≈ −0,98)

  let card!: THREE.CanvasTexture, patch!: THREE.CanvasTexture;
  let drawCard!: (x: CanvasRenderingContext2D, model: string) => void, drawPatch!: (x: CanvasRenderingContext2D, model: string) => void;
  // ── ola 4 · lista de verificación en su sujetapapeles y lapicera atada (pared izquierda, al alcance) ──
  {
    drawCard = (x: CanvasRenderingContext2D, model: string) => {
      x.fillStyle = '#e9e6dc'; x.fillRect(0, 0, 256, 340);
      x.fillStyle = '#1d2a44'; x.font = '700 20px "Segoe UI", sans-serif'; x.fillText('LISTA · ACOPLE', 16, 34);
      x.fillStyle = '#7a1d14'; x.font = '600 12px "Segoe UI", sans-serif'; x.fillText(model === 'albatros' ? 'ALBATROS ECL-2 · REV. 2' : model === 'hornero' ? 'HORNERO ECM-4 · REV. 1' : 'GOLONDRINA ECV-7 · REV. 4', 16, 54);
      x.strokeStyle = '#1d2a44'; x.lineWidth = 1;
      const items = ['Lidar ENCENDIDO', 'Radiadores DESPLEGADOS', 'Asistente APROXIMACIÓN', 'Velocidad < 0,35 m/s', 'Ángulo < 10°', 'Captura blanda', 'Retracción · pestillos', 'Presión igualada', 'Abrir escotilla'];
      items.forEach((t, i) => { const y = 84 + i * 27; x.strokeRect(16, y - 12, 12, 12); if (i < 3) { x.beginPath(); x.moveTo(18, y - 6); x.lineTo(22, y - 2); x.lineTo(27, y - 11); x.stroke(); } x.fillStyle = '#20242c'; x.font = '500 14px "Segoe UI", sans-serif'; x.fillText(t, 36, y - 1); });
      x.fillStyle = 'rgba(60,40,20,0.12)'; x.beginPath(); x.ellipse(190, 300, 40, 16, 0.4, 0, 7); x.fill();   // mancha de dedo
    };
    card = canvasTexture(256, 340, x => drawCard(x, 'golondrina'));
    const c0 = V3(-0.62, 0.957, -0.12);
    placed(new RoundedBoxGeometry(0.17, 0.235, 0.008, 2, 0.004), M.composite, L.r, L.u, L.n, c0.clone().addScaledVector(L.n, 0.004));
    placed(new THREE.PlaneGeometry(0.15, 0.2), new THREE.MeshStandardMaterial({ map: card, roughness: 0.92, metalness: 0 }), L.r, L.u, L.n, c0.clone().addScaledVector(L.n, 0.0092).addScaledVector(L.u, -0.01));
    placed(new RoundedBoxGeometry(0.08, 0.025, 0.012, 2, 0.004), M.aluminum, L.r, L.u, L.n, c0.clone().addScaledVector(L.u, 0.105).addScaledVector(L.n, 0.012));   // pinza
    const penC = V3(-0.49, 0.95, -0.14);
    placed(new RoundedBoxGeometry(0.025, 0.07, 0.004, 2, 0.0015), M.rubber, L.r, L.u, L.n, V3(-0.49, 0.9575, -0.14));                                            // abrojo
    void penC;   // la lapicera y su cordón están en cabinLife.ts: flotan y siguen a la aceleración
  }

  // ── ola 5 · rejillas orientables de ventilación (paredes, a la altura de la cabeza) dirigidas al piloto ──
  for (const s of [1, -1]) {
    const W = s > 0 ? L : R, c = V3(-0.3, s * 0.957, 0.08), toPilot = V3(0, 0, 0).sub(c).normalize();
    placed(new THREE.TorusGeometry(0.034, 0.007, 8, 28), M.metalDark, W.r, W.u, W.n, c.clone().addScaledVector(W.n, 0.004));
    placed(new THREE.CylinderGeometry(0.036, 0.04, 0.01, 28).rotateX(Math.PI / 2), M.matteBlack, W.r, W.u, W.n, c.clone().addScaledVector(W.n, 0.002));
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.027, 20, 14), M.aluminum); ball.position.copy(c).addScaledVector(W.n, 0.012); add(ball);
    const noz = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.013, 0.02, 14), M.matteBlack); noz.position.copy(c).addScaledVector(W.n, 0.012).addScaledVector(toPilot, 0.024); noz.quaternion.setFromUnitVectors(V3(0, 1, 0), toPilot); add(noz);
  }

  // ── ola 6 · arnés de cinco puntos guardado sobre el asiento ──
  {
    const web = new THREE.MeshStandardMaterial({ map: canvasTexture(16, 128, x => { x.fillStyle = '#2b3446'; x.fillRect(0, 0, 16, 128); x.fillStyle = 'rgba(255,255,255,0.06)'; for (let i = 0; i < 128; i += 3) x.fillRect(0, i, 16, 1); x.fillStyle = '#3a4560'; x.fillRect(0, 0, 2, 128); x.fillRect(14, 0, 2, 128); }), roughness: 0.95, metalness: 0 });
    const fwd = V3(Math.cos(0.2), 0, Math.sin(0.2));
    for (const s of [1, -1]) {
      mesh(ribbon([V3(-0.43, s * 0.09, 0.18), V3(-0.36, s * 0.1, 0.13), V3(-0.315, s * 0.11, -0.02), V3(-0.26, s * 0.12, -0.32), V3(-0.2, s * 0.12, -0.58), V3(-0.11, s * 0.1, -0.684)], 0.045, fwd), web);
      mesh(ribbon([V3(-0.14, s * 0.27, -0.705), V3(-0.08, s * 0.18, -0.688), V3(-0.01, s * 0.05, -0.686)], 0.045, V3(0, 0, 1)), web);
      placed(new RoundedBoxGeometry(0.03, 0.05, 0.008, 2, 0.003), M.aluminum, V3(0, 1, 0), fwd.clone().cross(V3(0, 1, 0)).negate(), fwd, V3(-0.29, s * 0.115, -0.2));   // regulador
    }
    placed(new RoundedBoxGeometry(0.06, 0.07, 0.014, 2, 0.006), M.aluminum, V3(1, 0, 0), V3(0, 1, 0), V3(0, 0, 1), V3(0.005, 0, -0.68));                        // hebilla central
    placed(new THREE.CylinderGeometry(0.016, 0.016, 0.006, 20).rotateX(Math.PI / 2), M.redGuard, V3(1, 0, 0), V3(0, 1, 0), V3(0, 0, 1), V3(0.005, 0, -0.672));   // botón de apertura
  }

  // ── ola 7 · pisadas antideslizantes y lazos de pie (a los lados del pedestal) ──
  {
    const tread = new THREE.MeshStandardMaterial({ color: 0x1a1c1f, roughness: 0.95, bumpMap: canvasTexture(64, 64, x => { x.fillStyle = '#404040'; x.fillRect(0, 0, 64, 64); x.fillStyle = '#c0c0c0'; for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) if ((i + j) % 2) x.fillRect(i * 8 + 1, j * 8 + 3, 6, 2); else x.fillRect(i * 8 + 3, j * 8 + 1, 2, 6); }, false), bumpScale: 1.2 });
    (tread.bumpMap as THREE.Texture).wrapS = (tread.bumpMap as THREE.Texture).wrapT = THREE.RepeatWrapping; (tread.bumpMap as THREE.Texture).repeat.set(3, 4);
    for (const s of [1, -1]) {
      mesh(new RoundedBoxGeometry(0.2, 0.15, 0.008, 2, 0.003).translate(0.56, s * 0.25, -1.026), tread);
      const loop = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.011, 8, 20, Math.PI), M.fabric); loop.rotation.set(0, 0, 0); loop.rotateX(0); loop.position.set(0.56, s * 0.25, -1.022); loop.rotation.y = Math.PI / 2; loop.rotation.x = 0; add(loop);
      for (const dy of [-0.06, 0.06]) mesh(new RoundedBoxGeometry(0.03, 0.02, 0.008, 2, 0.003).translate(0.56, s * 0.25 + dy, -1.024), M.aluminum);
    }
  }

  // ── ola 8 · mazos de cables con precintos y abrazaderas, junto al piso ──
  for (const s of [1, -1]) {
    const y = s * 0.92, x0 = -0.95, x1 = -0.3;
    for (const [k, r] of [[0, 0.009], [1, 0.007], [2, 0.006]] as [number, number][]) mesh(new THREE.CylinderGeometry(r, r, x1 - x0, 8).rotateZ(Math.PI / 2).translate((x0 + x1) / 2, y - s * k * 0.013, -0.995 + (k === 2 ? 0.012 : 0)), k === 1 ? new THREE.MeshStandardMaterial({ color: 0x5a3b18, roughness: 0.8 }) : M.cable);
    for (let x = x0 + 0.08; x < x1; x += 0.13) {
      mesh(new THREE.TorusGeometry(0.019, 0.0025, 5, 14).rotateY(Math.PI / 2).translate(x, y - s * 0.013, -0.992), M.matteBlack);   // precinto
      if (Math.round((x - x0) / 0.13) % 2 === 0) mesh(new RoundedBoxGeometry(0.018, 0.05, 0.01, 2, 0.003).translate(x + 0.03, y - s * 0.013, -1.026), M.aluminum);   // abrazadera al piso
    }
  }

  // ── ola 9 · luminarias del techo (se encienden con la luz de cabina) y franjas fotoluminiscentes del piso ──
  const domeMat = new THREE.MeshStandardMaterial({ color: 0xd8dde4, roughness: 0.4, metalness: 0, emissive: 0xe8eef8, emissiveIntensity: 0.6 });
  for (const s of [1, -1]) {
    mesh(new RoundedBoxGeometry(0.24, 0.1, 0.014, 2, 0.005).translate(-0.8, s * 0.38, 0.654), M.bezel);
    mesh(new THREE.PlaneGeometry(0.21, 0.075).rotateX(Math.PI).translate(-0.8, s * 0.38, 0.6465), domeMat);
  }
  const floorGlow = new THREE.MeshBasicMaterial({ color: 0x3aa86a, toneMapped: false, transparent: true, opacity: 0.55 });
  for (const s of [1, -1]) mesh(new THREE.PlaneGeometry(1.25, 0.012).translate(-0.33, s * 0.895, -1.0265), floorGlow);

  // ── ola 10 · equipo de emergencia: máscara de O₂ con su manguera, linterna, botiquín y parche de misión ──
  {
    const orange = new THREE.MeshStandardMaterial({ color: 0xc8641e, roughness: 0.9, metalness: 0, normalMap: M.fabric.normalMap, normalScale: new THREE.Vector2(0.6, 0.6) });
    const pc = V3(-0.86, 0.95, -0.1);
    placed(new RoundedBoxGeometry(0.12, 0.15, 0.05, 3, 0.018), orange, L.r, L.u, L.n, pc.clone().addScaledVector(L.n, 0.02));
    label('O₂  MÁSCARA', pc.clone().addScaledVector(L.n, 0.046).addScaledVector(L.u, 0.035), L.r, L.u, L.n, 0.09, 0.02, '#ffe2c4');
    const outlet = V3(-0.86, 0.955, -0.36);
    placed(new THREE.CylinderGeometry(0.014, 0.016, 0.02, 14).rotateX(Math.PI / 2), M.aluminum, L.r, L.u, L.n, outlet.clone().addScaledVector(L.n, 0.008));
    mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([outlet.clone().addScaledVector(L.n, 0.016), V3(-0.84, 0.925, -0.3), V3(-0.88, 0.918, -0.22), pc.clone().addScaledVector(L.n, 0.03).add(V3(0, 0, -0.075))]), 30, 0.006, 8), new THREE.MeshStandardMaterial({ color: 0xc9d3dc, roughness: 0.5, metalness: 0 }));
    // linterna en su soporte (pared derecha)
    const fl = V3(-0.66, -0.94, -0.04);
    for (const dx of [-0.05, 0.05]) placed(new THREE.TorusGeometry(0.018, 0.004, 6, 16, Math.PI * 1.3), M.aluminum, R.r.clone().negate(), R.n, R.u, fl.clone().add(V3(dx, 0, 0)));
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.17, 16).rotateZ(Math.PI / 2), M.matteBlack); body.position.copy(fl); add(body);
    const head = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.017, 0.035, 16).rotateZ(Math.PI / 2), M.aluminum); head.position.copy(fl).add(V3(0.1, 0, 0)); add(head);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.019, 16).rotateY(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x9fb4c8, roughness: 0.1, metalness: 0.2 })); lens.position.copy(fl).add(V3(0.118, 0, 0)); add(lens);
    // botiquín de tela con cruz, sujeto con dos correas al mamparo trasero
    const kitTex = canvasTexture(128, 96, x => { x.fillStyle = '#e6e3dc'; x.fillRect(0, 0, 128, 96); x.fillStyle = '#b3241c'; x.fillRect(52, 18, 24, 60); x.fillRect(34, 36, 60, 24); x.fillStyle = '#20242c'; x.font = '600 11px "Segoe UI", sans-serif'; x.fillText('PRIMEROS AUXILIOS', 12, 92); });
    const kc = V3(-0.95, 0.6, 0.15);
    placed(new RoundedBoxGeometry(0.22, 0.16, 0.06, 3, 0.02), new THREE.MeshStandardMaterial({ color: 0xe6e3dc, roughness: 0.92 }), B.r, B.u, B.n, kc);
    placed(new THREE.PlaneGeometry(0.2, 0.15), new THREE.MeshStandardMaterial({ map: kitTex, roughness: 0.92 }), B.r, B.u, B.n, kc.clone().addScaledVector(B.n, 0.0305));
    for (const dz of [-0.05, 0.05]) placed(new RoundedBoxGeometry(0.24, 0.02, 0.066, 2, 0.006), M.cable, B.r, B.u, B.n, kc.clone().add(V3(0, 0, dz)));
    // parche de la misión (pared derecha)
    drawPatch = (x: CanvasRenderingContext2D, model: string) => {
      x.clearRect(0, 0, 256, 256);
      const g = x.createRadialGradient(128, 128, 20, 128, 128, 128); g.addColorStop(0, '#16233f'); g.addColorStop(1, '#0b1224'); x.fillStyle = g; x.beginPath(); x.arc(128, 128, 124, 0, 7); x.fill();
      x.strokeStyle = '#c9a23a'; x.lineWidth = 8; x.beginPath(); x.arc(128, 128, 118, 0, 7); x.stroke();
      x.fillStyle = '#e8eef4';
      if (model === 'albatros') {
        // albatros: alas largas y finas, planeando
        x.beginPath(); x.moveTo(30, 122); x.quadraticCurveTo(80, 104, 120, 124); x.quadraticCurveTo(128, 116, 136, 124); x.quadraticCurveTo(176, 104, 226, 122); x.quadraticCurveTo(176, 118, 140, 136); x.lineTo(132, 150); x.lineTo(124, 136); x.quadraticCurveTo(80, 118, 30, 122); x.fill();
        x.fillStyle = '#7fa6c9'; x.beginPath(); x.arc(196, 174, 10, 0, 7); x.fill();   // Neptuno
        x.fillStyle = '#4a7fc0'; x.beginPath(); x.arc(62, 172, 7, 0, 7); x.fill();     // Tierra
      } else if (model === 'hornero') {
        // hornero: el nido de barro (cúpula con su entrada) y el pájaro parado arriba
        x.fillStyle = '#b07a4a'; x.beginPath(); x.ellipse(128, 160, 62, 40, 0, Math.PI, 0); x.lineTo(190, 172); x.lineTo(66, 172); x.closePath(); x.fill();
        x.fillStyle = '#0b1224'; x.beginPath(); x.ellipse(110, 158, 12, 15, 0, 0, 7); x.fill();
        x.fillStyle = '#e8eef4'; x.beginPath(); x.ellipse(132, 106, 20, 11, -0.2, 0, 7); x.fill(); x.beginPath(); x.arc(152, 96, 8, 0, 7); x.fill();
        x.beginPath(); x.moveTo(158, 95); x.lineTo(170, 97); x.lineTo(158, 99); x.fill(); x.beginPath(); x.moveTo(114, 108); x.lineTo(96, 116); x.lineTo(116, 114); x.fill();
        x.strokeStyle = '#e8eef4'; x.lineWidth = 3; x.beginPath(); x.moveTo(130, 116); x.lineTo(128, 122); x.moveTo(138, 116); x.lineTo(140, 122); x.stroke();
      } else {
        x.beginPath(); x.moveTo(60, 140); x.quadraticCurveTo(110, 100, 128, 128); x.quadraticCurveTo(150, 90, 200, 96); x.quadraticCurveTo(160, 120, 140, 140); x.lineTo(170, 182); x.lineTo(128, 150); x.quadraticCurveTo(100, 160, 60, 140); x.fill();   // golondrina
      }
      x.fillStyle = '#c9a23a'; x.font = '700 22px "Segoe UI", sans-serif'; x.textAlign = 'center'; x.fillText(model === 'albatros' ? 'ALBATROS' : model === 'hornero' ? 'HORNERO' : 'GOLONDRINA', 128, 62); x.font = '600 16px "Segoe UI", sans-serif'; x.fillText(model === 'albatros' ? 'TIERRA · NEPTUNO' : model === 'hornero' ? 'UMBRAL · SELENE · L1' : 'HR 7703 · GJ 784', 128, 214);
    };
    patch = canvasTexture(256, 256, x => drawPatch(x, 'golondrina'));
    placed(new THREE.CircleGeometry(0.05, 32), new THREE.MeshStandardMaterial({ map: patch, roughness: 0.85 }), R.r, R.u, R.n, V3(-0.45, -0.9555, -0.25));
  }
  // rotulación según la nave: la cabina se arma antes de elegirla
  const relabel = (model: string) => {
    for (const [tex, draw] of [[card, drawCard], [patch, drawPatch]] as [THREE.CanvasTexture, (x: CanvasRenderingContext2D, m: string) => void][]) {
      draw((tex.image as HTMLCanvasElement).getContext('2d')!, model); tex.needsUpdate = true;
    }
  };
  return { domeMat, floorGlow, relabel };
}

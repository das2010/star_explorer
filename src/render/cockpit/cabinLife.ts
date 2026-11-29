// Vida de la cabina: objetos que responden al estado real de la nave. En el marco de la cabina: origen en los ojos del
// piloto, +X adelante, +Y a la izquierda, +Z arriba; metros.
//  · lapicera atada que flota en ingravidez y se va hacia popa con el empuje (y vibra con los motores);
//  · bolsa de bebida en su abrojo, que se mece con la aceleración;
//  · cinta en la rejilla de ventilación: flamea con el aire del soporte vital y queda floja si se corta;
//  · dosímetro personal con la dosis acumulada real;
//  · instrumentos analógicos de respaldo (presión, temperatura y CO₂ de cabina) con agujas;
//  · extintor de incendios en su soporte y objetos personales (foto, notas).
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { Simulation } from '../../sim/simulation.ts';
import type { DetailCtx } from './details.ts';

type V = THREE.Vector3;
const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export interface CabinLife {
  /** Piezas animadas (quedan fuera de la fusión de lo estático). */
  live: THREE.Object3D[];
  update(sim: Simulation, dt: number, now: number, accel: V, powered: boolean, burning: boolean): void;
}

function canvasTex(w: number, h: number, draw: (x: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

export function addCabinLife(ctx: DetailCtx): CabinLife {
  const { add, label, orient, M } = ctx;
  const live: THREE.Object3D[] = [];
  const placed = (geo: THREE.BufferGeometry, mat: THREE.Material, r: V, u: V, n: V, pos: V) => { const m = new THREE.Mesh(geo, mat); orient(m, r, u, n, pos); add(m); return m; };
  const L = { r: V3(1, 0, 0), u: V3(0, 0, 1), n: V3(0, -1, 0) };     // pared izquierda, vista desde adentro
  const R = { r: V3(-1, 0, 0), u: V3(0, 0, 1), n: V3(0, 1, 0) };     // pared derecha

  // ── lapicera atada (cordón de la pinza del sujetapapeles): masa puntual con la cuerda como restricción ──
  const anchor = V3(-0.58, 0.95, -0.015), cordL = 0.2, penLen = 0.13;
  const pen = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.004, penLen, 10), new THREE.MeshStandardMaterial({ color: 0x23356b, roughness: 0.4, metalness: 0.3 }));
  const clip = new THREE.Mesh(new THREE.BoxGeometry(0.003, 0.04, 0.006), M.aluminum); clip.position.set(0.006, 0.035, 0); pen.add(clip);
  add(pen); live.push(pen);
  const penP = V3(-0.49, 0.94, -0.14), penV = V3(0, 0, 0);
  const cordGeo = new THREE.BufferGeometry(); cordGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(25 * 3), 3));
  const cord = new THREE.Line(cordGeo, new THREE.LineBasicMaterial({ color: 0x2a2d33 })); cord.frustumCulled = false; add(cord); live.push(cord);

  // ── bolsa de bebida con pajita, en un abrojo de la pared izquierda: gira sobre su lengüeta superior ──
  const pouchBase = new THREE.Group(); orient(pouchBase, L.r, L.u, L.n, V3(-0.70, 0.952, -0.27)); add(pouchBase); live.push(pouchBase);
  const pouchPivot = new THREE.Group(); pouchBase.add(pouchPivot);
  {
    const tex = canvasTex(128, 192, x => {
      x.fillStyle = '#d9dde2'; x.fillRect(0, 0, 128, 192);
      x.fillStyle = 'rgba(150,90,40,0.55)'; x.fillRect(8, 70, 112, 116);                    // café adentro (bolsa translúcida)
      x.fillStyle = '#1d2a44'; x.font = '700 16px "Segoe UI", sans-serif'; x.fillText('CAFÉ', 12, 40);
      x.font = '500 11px "Segoe UI", sans-serif'; x.fillText('c/ azúcar · 250 ml', 12, 58);
      x.strokeStyle = 'rgba(80,90,100,0.6)'; x.lineWidth = 2; x.strokeRect(2, 2, 124, 188);
    });
    const bag = new THREE.Mesh(new RoundedBoxGeometry(0.075, 0.11, 0.018, 3, 0.008), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.35, metalness: 0.05 }));
    bag.position.set(0, -0.065, 0.012); pouchPivot.add(bag);
    const tab = new THREE.Mesh(new RoundedBoxGeometry(0.03, 0.025, 0.004, 2, 0.002), M.rubber); tab.position.set(0, 0, 0.002); pouchPivot.add(tab);
    const straw = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 0.07, 8), new THREE.MeshStandardMaterial({ color: 0xe8e8e8, roughness: 0.5 }));
    straw.position.set(0.024, -0.005, 0.016); straw.rotation.z = -0.2; pouchPivot.add(straw);
    const clamp = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.01, 0.008), new THREE.MeshStandardMaterial({ color: 0x2a6fb0, roughness: 0.6 })); clamp.position.set(0.026, 0.0, 0.016); pouchPivot.add(clamp);
    placed(new RoundedBoxGeometry(0.032, 0.03, 0.003, 2, 0.0015), M.rubber, L.r, L.u, L.n, V3(-0.70, 0.9555, -0.27));   // abrojo en la pared
  }
  let pouchAng = 0, pouchW = 0;

  // ── cinta en la boquilla de la rejilla izquierda: muestra el aire del soporte vital ──
  const ventC = V3(-0.3, 0.957, 0.08), toPilot = V3(0, 0, 0).sub(ventC).normalize();
  const ribbonRoot = ventC.clone().addScaledVector(V3(0, -1, 0), 0.012).addScaledVector(toPilot, 0.036);
  const SEG = 14, ribbonLen = 0.16, ribbonW = 0.011;
  const ribGeo = new THREE.BufferGeometry();
  ribGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((SEG + 1) * 2 * 3), 3));
  { const idx: number[] = []; for (let i = 0; i < SEG; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } ribGeo.setIndex(idx); }
  const ribbon = new THREE.Mesh(ribGeo, new THREE.MeshStandardMaterial({ color: 0xc8261e, roughness: 0.8, side: THREE.DoubleSide }));
  ribbon.frustumCulled = false; add(ribbon); live.push(ribbon);
  const ribDir: V[] = Array.from({ length: SEG }, () => toPilot.clone());

  // ── dosímetro personal (pared izquierda, a la altura del hombro) con pantalla de cristal líquido ──
  const doseCanvas = document.createElement('canvas'); doseCanvas.width = 192; doseCanvas.height = 96;
  const doseTex = new THREE.CanvasTexture(doseCanvas); doseTex.colorSpace = THREE.SRGBColorSpace;
  {
    const c = V3(-0.36, 0.956, -0.33);
    placed(new RoundedBoxGeometry(0.075, 0.05, 0.016, 3, 0.006), new THREE.MeshStandardMaterial({ color: 0xe0b73a, roughness: 0.6 }), L.r, L.u, L.n, c.clone().addScaledVector(L.n, 0.008));
    const lcd = placed(new THREE.PlaneGeometry(0.052, 0.026), new THREE.MeshBasicMaterial({ map: doseTex, toneMapped: false }), L.r, L.u, L.n, c.clone().addScaledVector(L.n, 0.0165).addScaledVector(L.u, 0.004));
    live.push(lcd);
    label('DOSÍMETRO', c.clone().addScaledVector(L.n, 0.0165).addScaledVector(L.u, -0.019), L.r, L.u, L.n, 0.05, 0.008, '#3a2a08');
  }
  let doseT = -1;

  // ── instrumentos analógicos de respaldo (presión, temperatura, CO₂): funcionan sin el bus de aviónica ──
  const needles: { pivot: THREE.Group; min: number; max: number }[] = [];
  const dial = (c: V, title: string, unit: string, min: number, max: number, ticks: number[], red?: [number, number]) => {
    const face = canvasTex(256, 256, x => {
      x.fillStyle = '#121418'; x.beginPath(); x.arc(128, 128, 126, 0, 7); x.fill();
      const ang = (v: number) => Math.PI * 0.75 + ((v - min) / (max - min)) * Math.PI * 1.5;
      if (red) { x.strokeStyle = '#b3241c'; x.lineWidth = 14; x.beginPath(); x.arc(128, 128, 96, ang(red[0]), ang(red[1])); x.stroke(); }
      x.strokeStyle = '#e8eef4'; x.fillStyle = '#e8eef4'; x.lineWidth = 3; x.font = '600 22px "Segoe UI", sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
      for (const t of ticks) { const a = ang(t); x.beginPath(); x.moveTo(128 + Math.cos(a) * 104, 128 + Math.sin(a) * 104); x.lineTo(128 + Math.cos(a) * 88, 128 + Math.sin(a) * 88); x.stroke(); x.fillText(String(t), 128 + Math.cos(a) * 68, 128 + Math.sin(a) * 68); }
      x.font = '700 22px "Segoe UI", sans-serif'; x.fillText(title, 128, 176); x.font = '500 18px "Segoe UI", sans-serif'; x.fillText(unit, 128, 200);
    });
    placed(new THREE.CylinderGeometry(0.038, 0.04, 0.02, 32).rotateX(Math.PI / 2), M.metalDark, L.r, L.u, L.n, c.clone().addScaledVector(L.n, 0.01));
    placed(new THREE.CircleGeometry(0.033, 32), new THREE.MeshStandardMaterial({ map: face, roughness: 0.6 }), L.r, L.u, L.n, c.clone().addScaledVector(L.n, 0.0205));
    placed(new THREE.CircleGeometry(0.034, 32), new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.06, roughness: 0.05, metalness: 0.5 }), L.r, L.u, L.n, c.clone().addScaledVector(L.n, 0.024));
    const base = new THREE.Group(); orient(base, L.r, L.u, L.n, c.clone().addScaledVector(L.n, 0.022)); add(base); live.push(base);
    const pivot = new THREE.Group(); base.add(pivot);
    const nd = new THREE.Mesh(new THREE.BoxGeometry(0.0022, 0.027, 0.001), new THREE.MeshBasicMaterial({ color: 0xffb020, toneMapped: false })); nd.position.y = 0.011; pivot.add(nd);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.002, 12).rotateX(Math.PI / 2), M.aluminum); pivot.add(hub);
    needles.push({ pivot, min, max });
  };
  dial(V3(-0.68, 0.955, 0.15), 'PRESIÓN', 'kPa', 60, 120, [60, 80, 100, 120], [60, 70]);
  dial(V3(-0.78, 0.955, 0.15), 'TEMP.', '°C', 0, 50, [0, 10, 20, 30, 40, 50], [35, 50]);
  dial(V3(-0.88, 0.955, 0.15), 'CO₂', 'kPa', 0, 2, [0, 0.5, 1, 1.5, 2], [1, 2]);
  label('RESPALDO · CABINA', V3(-0.78, 0.955 - 0.012, 0.205), L.r, L.u, L.n, 0.12, 0.012, '#d8dde4');
  let co2 = 0.4;

  // ── extintor (agua nebulizada) en su soporte de la pared derecha, con rótulo ──
  {
    const red = new THREE.MeshStandardMaterial({ color: 0xb3241c, roughness: 0.45, metalness: 0.3 });
    const c = V3(-0.85, -0.905, -0.25);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.28, 24), red); body.position.copy(c); add(body);
    const top = new THREE.Mesh(new THREE.SphereGeometry(0.045, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), red); top.position.copy(c).add(V3(0, 0, 0.14)); top.rotation.x = Math.PI / 2; add(top);
    const valve = new THREE.Mesh(new RoundedBoxGeometry(0.03, 0.04, 0.05, 2, 0.006), M.metalDark); valve.position.copy(c).add(V3(0, 0, 0.19)); add(valve);
    const lever = new THREE.Mesh(new RoundedBoxGeometry(0.09, 0.012, 0.008, 2, 0.003), M.aluminum); lever.position.copy(c).add(V3(0.035, 0, 0.215)); lever.rotation.y = -0.25; add(lever);
    const pin = new THREE.Mesh(new THREE.TorusGeometry(0.008, 0.0015, 5, 12), new THREE.MeshStandardMaterial({ color: 0xe8c11e, roughness: 0.5 })); pin.position.copy(c).add(V3(-0.01, 0.018, 0.2)); add(pin);
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.014, 0.05, 10), M.matteBlack); nozzle.position.copy(c).add(V3(0.03, 0, 0.21)); nozzle.rotation.z = -Math.PI / 2; add(nozzle);
    for (const dz of [-0.08, 0.06]) { const band = new THREE.Mesh(new THREE.TorusGeometry(0.047, 0.005, 6, 28), M.aluminum); band.position.copy(c).add(V3(0, 0, dz)); add(band);
      placed(new RoundedBoxGeometry(0.03, 0.02, 0.05, 2, 0.004), M.aluminum, R.r, R.u, R.n, V3(-0.85, -0.948, -0.25 + dz)); }
    label('EXTINTOR · AGUA NEBULIZADA', V3(-0.85, -0.9535, -0.07), R.r, R.u, R.n, 0.13, 0.016, '#ffd9cf');
  }

  // ── objetos personales en la pared derecha: una foto de casa y notas adhesivas ──
  {
    const photo = canvasTex(256, 192, x => {
      x.fillStyle = '#f4f2ec'; x.fillRect(0, 0, 256, 192);
      const g = x.createLinearGradient(0, 14, 0, 150); g.addColorStop(0, '#7fb2e0'); g.addColorStop(0.55, '#cfe2f0'); g.addColorStop(0.56, '#2f6f8f'); g.addColorStop(1, '#1d4a62'); x.fillStyle = g; x.fillRect(14, 14, 228, 136);
      x.fillStyle = '#d8c79a'; x.beginPath(); x.moveTo(14, 150); x.quadraticCurveTo(120, 118, 242, 132); x.lineTo(242, 150); x.fill();
      for (const [px, h] of [[96, 34], [116, 40], [140, 30]]) { x.fillStyle = '#2b2b33'; x.fillRect(px, 140 - h, 9, h); x.beginPath(); x.arc(px + 4.5, 136 - h, 7, 0, 7); x.fill(); }
      x.fillStyle = '#3a3f48'; x.font = 'italic 500 16px "Segoe UI", sans-serif'; x.fillText('¡Te esperamos!', 70, 178);
    });
    placed(new THREE.PlaneGeometry(0.1, 0.075), new THREE.MeshStandardMaterial({ map: photo, roughness: 0.55 }), R.r, R.u, R.n, V3(-0.5, -0.9548, 0.05));
    placed(new RoundedBoxGeometry(0.018, 0.012, 0.002, 2, 0.001), M.rubber, R.r, R.u, R.n, V3(-0.5, -0.9551, 0.083));
    const note = (pos: V, color: string, lines: string[], rot: number) => {
      const t = canvasTex(128, 128, x => { x.fillStyle = color; x.fillRect(0, 0, 128, 128); x.fillStyle = 'rgba(0,0,0,0.06)'; x.fillRect(0, 0, 128, 18); x.fillStyle = '#1d2238'; x.font = '500 15px "Segoe Print", "Comic Sans MS", cursive'; lines.forEach((l, i) => x.fillText(l, 8, 42 + i * 22)); });
      const m = placed(new THREE.PlaneGeometry(0.058, 0.058), new THREE.MeshStandardMaterial({ map: t, roughness: 0.85 }), R.r, R.u, R.n, pos);
      m.rotateZ(rot);
    };
    note(V3(-0.63, -0.9549, 0.07), '#f2e27a', ['Filtro CO₂', 'cada 90 días', '(próx.: d 412)'], 0.06);
    note(V3(-0.36, -0.9549, -0.1), '#f4a9b8', ['Llamar a casa', 'domingo', '18:00 UTC ♥'], -0.08);
  }

  const tmp = V3(0, 0, 0), up = V3(0, 0, 1);
  return {
    live,
    update(sim, dt, now, accel, powered, burning) {
      const h = Math.min(dt, 0.05), s = sim.ship;
      // aceleración aparente: con empuje hacia proa, los objetos sueltos se van hacia popa
      const app = accel.clone().negate();
      const air = powered && s.components['life']?.status !== 'falla' && s.components['life']?.status !== 'aislado';
      // lapicera: integra con la cuerda como restricción y la pared como tope; el aire la hace derivar despacio
      for (let k = 0; k < 4; k++) {
        const dtk = h / 4;
        const drift = air ? V3(Math.sin(now * 0.37) * 0.004, Math.cos(now * 0.23) * 0.002 - 0.001, Math.sin(now * 0.31 + 1) * 0.004) : V3(0, 0, 0);
        penV.addScaledVector(app, dtk).addScaledVector(drift, dtk);
        if (burning) penV.add(V3((Math.random() - 0.5) * 0.004, (Math.random() - 0.5) * 0.004, (Math.random() - 0.5) * 0.004));   // vibración fina del motor (unos mm/s)
        penV.multiplyScalar(1 - 0.6 * dtk);                       // roce del aire
        penP.addScaledVector(penV, dtk);
        tmp.copy(penP).sub(anchor);
        if (tmp.length() > cordL) { tmp.setLength(cordL); penP.copy(anchor).add(tmp); const n = tmp.clone().normalize(), vn = penV.dot(n); if (vn > 0) penV.addScaledVector(n, -vn * 1.3); }
        if (penP.y > 0.945) { penP.y = 0.945; if (penV.y > 0) penV.y *= -0.3; }
        if (penP.z < -0.33) { penP.z = -0.33; if (penV.z < 0) penV.z *= -0.3; }
      }
      // la lapicera se alinea con la cuerda cuando está tensa; si no, gira despacio
      // (penP es la punta atada; el cuerpo sigue a la cuerda si está tensa, si no gira despacio)
      const toPen = penP.clone().sub(anchor), taut = toPen.length() > cordL * 0.97;
      const axis = taut ? toPen.clone().normalize() : V3(Math.sin(now * 0.2), Math.cos(now * 0.17) * 0.3 - 0.2, Math.cos(now * 0.2)).normalize();
      pen.quaternion.slerp(new THREE.Quaternion().setFromUnitVectors(V3(0, -1, 0), axis), Math.min(1, h * (taut ? 6 : 0.6)));
      const bodyDir = V3(0, -1, 0).applyQuaternion(pen.quaternion);
      pen.position.copy(penP).addScaledVector(bodyDir, penLen / 2);
      const penTop = penP;
      // cordón: cuerda floja que cuelga hacia la aceleración aparente (o una curva suave en ingravidez)
      const pos = cordGeo.attributes.position as THREE.BufferAttribute, slack = Math.max(0, cordL - anchor.distanceTo(penTop)) * 0.8;
      const sagDir = app.lengthSq() > 1e-4 ? app.clone().normalize() : V3(0, -0.3, -0.2).normalize();
      for (let i = 0; i <= 24; i++) { const f = i / 24; tmp.copy(anchor).lerp(penTop, f).addScaledVector(sagDir, Math.sin(Math.PI * f) * slack); pos.setXYZ(i, tmp.x, tmp.y, tmp.z); }
      pos.needsUpdate = true;
      // bolsa: péndulo con el abrojo como resorte; el ángulo es en el plano de la pared (eje: normal de la pared)
      // par de la aceleración aparente sobre la bolsa que cuelga de su lengüeta: (sen φ, −cos φ) × (aₓ, a_z) en el plano de la pared
      const tq = Math.sin(pouchAng) * app.z + Math.cos(pouchAng) * app.x;
      pouchW += (tq * 6 - pouchAng * 9 - pouchW * 2.5) * h; pouchAng += pouchW * h; pouchAng = Math.max(-1.2, Math.min(1.2, pouchAng));
      pouchPivot.rotation.z = pouchAng;   // rotación local: alrededor de la normal de la pared
      // cinta: con aire, extendida hacia el piloto y flameando; sin aire, cuelga hacia la aceleración o se enrula
      const rp = ribGeo.attributes.position as THREE.BufferAttribute;
      let p = ribbonRoot.clone();
      const sideBase = new THREE.Vector3().crossVectors(toPilot, up).normalize();
      for (let i = 0; i <= SEG; i++) {
        const side = sideBase.clone().multiplyScalar(ribbonW / 2);
        rp.setXYZ(i * 2, p.x + side.x, p.y + side.y, p.z + side.z); rp.setXYZ(i * 2 + 1, p.x - side.x, p.y - side.y, p.z - side.z);
        if (i === SEG) break;
        const f = i / SEG;
        let want: V;
        if (air) want = toPilot.clone().addScaledVector(sideBase, Math.sin(now * 23 - f * 9) * 0.5 * f).addScaledVector(up, Math.sin(now * 17 - f * 7) * 0.35 * f);
        else if (app.lengthSq() > 1e-3) want = app.clone().normalize().addScaledVector(toPilot, 0.3 * (1 - f));
        else want = toPilot.clone().addScaledVector(up, Math.sin(f * 4 + now * 0.3) * 0.8).addScaledVector(sideBase, Math.cos(f * 3) * 0.5);
        ribDir[i].lerp(want.normalize(), Math.min(1, h * (air ? 12 : 1.5))).normalize();
        p = p.clone().addScaledVector(ribDir[i], ribbonLen / SEG);
      }
      rp.needsUpdate = true; ribGeo.computeVertexNormals();
      // dosímetro: dosis acumulada y tasa (se redibuja cada 2 s; tiene pila propia)
      if (now - doseT > 2) {
        doseT = now;
        const x = doseCanvas.getContext('2d')!, mSv = s.dose * 1e3, rate = s.doseRate * 3.6e9;
        x.fillStyle = '#9fae8a'; x.fillRect(0, 0, 192, 96);
        x.fillStyle = '#1d2418'; x.font = '700 34px "Consolas", monospace'; x.textAlign = 'right';
        x.fillText(mSv < 1000 ? mSv.toFixed(mSv < 100 ? 2 : 1) : (mSv / 1000).toFixed(2), 150, 44);
        x.font = '600 16px "Consolas", monospace'; x.fillText(mSv < 1000 ? 'mSv' : 'Sv', 186, 44);
        x.font = '600 18px "Consolas", monospace'; x.fillText(`${rate < 100 ? rate.toFixed(1) : rate.toFixed(0)} µSv/h`, 186, 80);
        if (rate > 500) { x.textAlign = 'left'; x.fillText('▲', 8, 80); }
        doseTex.needsUpdate = true;
      }
      // instrumentos de respaldo: presión estable, temperatura real de la cabina, CO₂ que sube sin el depurador
      co2 += ((air ? 0.4 : 2.2) - co2) * Math.min(1, h * (air ? 0.02 : 0.002));
      const vals = [101.3 + Math.sin(now * 0.05) * 0.15, s.tCabin - 273.15, co2];
      needles.forEach((nd, i) => {
        const f = Math.max(0, Math.min(1, (vals[i] - nd.min) / (nd.max - nd.min)));
        const target = -(Math.PI * 0.75 + f * Math.PI * 1.5) - Math.PI / 2;   // ángulo de la esfera (horario, y hacia abajo) → giro de la aguja (antihorario desde arriba)
        nd.pivot.rotation.z += (target - nd.pivot.rotation.z) * Math.min(1, h * 3);
      });
    },
  };
}

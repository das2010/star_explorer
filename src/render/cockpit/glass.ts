// Vida del cristal y del aire de la cabina: manchas en los vidrios, polvo en suspensión que deriva con la
// ventilación y la aceleración de la nave, y reflejos reales del tablero en el parabrisas (espejo planar).
import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';

type V = THREE.Vector3;

// ═══════════════════════════════ MANCHAS ═══════════════════════════════

/** Manchas del cristal: huellas, roces de la palma, restos de gotas secas, vetas de limpieza y grasa junto a los
 *  sellos. Canal de luz (blanco sobre negro): se ven al dispersar luz, sobre todo a contraluz. */
export function glassSmudgeTexture(): THREE.CanvasTexture {
  const W = 2048, H = 1024;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d')!;
  x.fillStyle = '#000'; x.fillRect(0, 0, W, H);
  let seed = 4242;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const soft = (cx: number, cy: number, r: number, a: number) => {
    const g = x.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, `rgba(255,252,246,${a})`); g.addColorStop(1, 'rgba(255,252,246,0)');
    x.fillStyle = g; x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.fill();
  };
  // velo de grasa junto a los bordes (donde se apoyan manos y paños)
  for (let i = 0; i < 26; i++) {
    const edge = rnd() < 0.5 ? (rnd() < 0.5 ? rnd() * 120 : W - rnd() * 120) : rnd() * W;
    const ey = edge < 130 || edge > W - 130 ? rnd() * H : (rnd() < 0.7 ? H - rnd() * 140 : rnd() * 90);
    soft(edge, ey, 60 + rnd() * 140, 0.035 + rnd() * 0.04);
  }
  // vetas de limpieza: bandas curvas con estrías finas de la fibra del paño
  for (let i = 0; i < 7; i++) {
    const cx = rnd() * W, cy = H * (0.5 + rnd() * 0.9), r = 260 + rnd() * 520, a0 = Math.PI * (1.08 + rnd() * 0.35), da = 0.35 + rnd() * 0.5;
    const width = 60 + rnd() * 90;
    for (let k = 0; k < 22; k++) {
      x.strokeStyle = `rgba(255,252,246,${0.012 + rnd() * 0.03})`;
      x.lineWidth = 1 + rnd() * 3;
      const rr = r + (k / 22 - 0.5) * width;
      x.beginPath(); x.arc(cx, cy, rr, a0 + rnd() * 0.05, a0 + da - rnd() * 0.08); x.stroke();
    }
  }
  // huellas: crestas concéntricas elípticas, en grupos donde un piloto apoyaría la mano (zona baja y laterales)
  const fingerprint = (fx: number, fy: number, s: number, rot: number, a: number) => {
    x.save(); x.translate(fx, fy); x.rotate(rot); x.scale(1, 1.35);
    soft(0, 0, s * 1.15, a * 0.5);
    x.lineWidth = 0.55;
    for (let r = s * 0.18; r < s; r += 1.25) {
      x.strokeStyle = `rgba(255,252,246,${a * (1 - r / s * 0.6)})`;
      const gap = rnd() * Math.PI * 2;
      x.beginPath(); x.arc(0, 0, r, gap, gap + Math.PI * (1.4 + rnd() * 0.55)); x.stroke();
    }
    x.restore();
  };
  for (let gI = 0; gI < 14; gI++) {
    const gx = 100 + rnd() * (W - 200), gy = gI < 9 ? H - 40 - rnd() * 220 : 60 + rnd() * 380;
    const base = rnd() * Math.PI;
    const n = 2 + Math.floor(rnd() * 4);
    for (let k = 0; k < n; k++) fingerprint(gx + (k - n / 2) * (13 + rnd() * 6), gy + (rnd() - 0.5) * 14 - Math.abs(k - n / 2) * 4, 5.5 + rnd() * 2, base + (rnd() - 0.5) * 0.6, 0.14 + rnd() * 0.1);
  }
  // roce de palma: mancha ancha con arrastre
  for (let i = 0; i < 3; i++) {
    const px = 200 + rnd() * (W - 400), py = H - 120 - rnd() * 260, an = rnd() * Math.PI * 2;
    for (let k = 0; k < 12; k++) soft(px + Math.cos(an) * k * 4, py + Math.sin(an) * k * 4, 30 - k * 1.6, 0.03);
  }
  // restos de gotas secas (condensación): anillos con borde marcado, agrupados abajo
  for (let i = 0; i < 110; i++) {
    const dx = rnd() * W, dy = H - Math.pow(rnd(), 2.2) * H * 0.32, r = 1.2 + Math.pow(rnd(), 3) * 6;
    x.strokeStyle = `rgba(255,252,246,${0.05 + rnd() * 0.09})`; x.lineWidth = 0.7 + r * 0.12;
    x.beginPath(); x.arc(dx, dy, r, 0, Math.PI * 2); x.stroke();
    if (r > 5) soft(dx, dy, r, 0.04);
  }
  // micro-rayas: surcos capilares del paño y del polvo abrasivo (rectos o apenas curvos, en familias paralelas);
  // casi invisibles salvo cuando una luz fuerte las roza
  for (let fam = 0; fam < 9; fam++) {
    const fx = rnd() * W, fy = H * (0.35 + rnd() * 0.65), ang = (rnd() - 0.5) * 1.2, n = 6 + Math.floor(rnd() * 14);
    for (let k = 0; k < n; k++) {
      const px = fx + (rnd() - 0.5) * 220, py = fy + (rnd() - 0.5) * 120, L = 40 + rnd() * 260, a = ang + (rnd() - 0.5) * 0.12, bend = (rnd() - 0.5) * 18;
      x.strokeStyle = `rgba(255,252,246,${0.06 + rnd() * 0.1})`; x.lineWidth = 0.45 + rnd() * 0.4;
      x.beginPath(); x.moveTo(px, py);
      x.quadraticCurveTo(px + Math.cos(a) * L / 2 - Math.sin(a) * bend, py + Math.sin(a) * L / 2 + Math.cos(a) * bend, px + Math.cos(a) * L, py + Math.sin(a) * L);
      x.stroke();
    }
  }
  for (let i = 0; i < 160; i++) {   // rayas sueltas cortas
    const px = rnd() * W, py = rnd() * H, L = 6 + rnd() * 40, a = rnd() * Math.PI;
    x.strokeStyle = `rgba(255,252,246,${0.05 + rnd() * 0.08})`; x.lineWidth = 0.5;
    x.beginPath(); x.moveTo(px, py); x.lineTo(px + Math.cos(a) * L, py + Math.sin(a) * L); x.stroke();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

// ═══════════════════════════════ POLVO EN SUSPENSIÓN ═══════════════════════════════

const DUST_N = 160;
// volumen de aire visible: entre los ojos y el parabrisas, de lado a lado de la cabina
const BOX = { x0: -0.55, x1: 1.12, y0: -0.95, y1: 0.95, z0: -0.48, z1: 0.6 };

export interface DustInputs {
  /** Aceleración propia de la cabina (marco de la nave, m/s²): el polvo se rezaga y deriva al revés. */
  accel: V;
  /** Dirección al sol (marco de la nave) o null; y cuánto entra su luz por los vidrios (0…1). */
  sun: V | null; sunK: number;
  /** Posición de los ojos (marco de la nave). */
  eye: V;
  /** Fracción de partículas visibles (ajuste gráfico). */
  density: number;
  /** Brillo de las pantallas (0…1): ilumina tenuemente el polvo sobre el tablero. */
  glow: number;
}

/** Motas de polvo y pelusa en microgravedad: las lleva la corriente de ventilación (remolinos lentos que cambian
 *  con el tiempo), se rezagan cuando la nave acelera y destellan al girar cuando el sol las ilumina de frente. */
export class CabinDust {
  points: THREE.Points;
  private pos = new Float32Array(DUST_N * 3);
  private vel = new Float32Array(DUST_N * 3);
  private mat: THREE.ShaderMaterial;
  private t = 0;
  private rnd: () => number;

  constructor() {
    let seed = 99;
    this.rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const seedA = new Float32Array(DUST_N), sizeA = new Float32Array(DUST_N);
    for (let i = 0; i < DUST_N; i++) {
      this.respawn(i);
      seedA[i] = this.rnd();
      sizeA[i] = 0.00035 + Math.pow(this.rnd(), 3) * 0.0016;   // muchas motas finas, pocas pelusas
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seedA, 1));
    g.setAttribute('aSize', new THREE.BufferAttribute(sizeA, 1));
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
      uniforms: {
        uSun: { value: new THREE.Vector3(1, 0, 0) }, uSunK: { value: 0 }, uEye: { value: new THREE.Vector3() },
        uTime: { value: 0 }, uDensity: { value: 1 }, uPx: { value: 900 }, uGlow: { value: 0 },
      },
      vertexShader: /* glsl */`
        #include <common>
        #include <logdepthbuf_pars_vertex>
        uniform vec3 uSun; uniform float uSunK; uniform vec3 uEye; uniform float uTime; uniform float uDensity; uniform float uPx; uniform float uGlow;
        attribute float aSeed; attribute float aSize;
        varying float vA; varying vec3 vCol; varying float vBlur;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          #include <logdepthbuf_vertex>
          float dist = max(0.05, -mv.z);
          vec3 d = normalize(position - uEye);
          // dispersión hacia adelante (Henyey-Greenstein, g = 0,6): brilla la mota que está entre el ojo y el sol
          float c = dot(d, uSun), g = 0.6;
          float hg = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * c, 1.5) / 12.566;
          // destello: las pelusas giran y reflejan por instantes
          float glint = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(uTime * (0.6 + aSeed * 2.4) + aSeed * 61.0), 8.0);
          float sun = uSunK * (0.55 + hg * 4.0) * glint;
          // luz de las pantallas sobre el tablero (tenue, fría)
          float desk = uGlow * 0.07 * smoothstep(0.9, 0.2, length(position - vec3(0.62, 0.0, -0.38)));
          // cantidad visible: varía lentamente (ciclos de ventilación) y según el ajuste de partículas
          float on = step(aSeed, uDensity * (0.72 + 0.28 * sin(uTime * 0.07 + aSeed * 3.0)));
          // fuera de foco (el ojo enfoca lejos): cerca se ve como un disco tenue y grande
          float blur = clamp((0.45 - dist) / 0.4, 0.0, 1.0);
          float px = uPx * aSize / dist;
          float size = max(2.2, px * (1.0 + blur * 9.0));
          gl_PointSize = size;
          vBlur = blur;
          // una mota menor que un píxel se ve más tenue (no más grande); fuera de foco, el disco reparte su luz
          vA = on * (sun + desk) * sqrt(min(1.0, px)) * mix(1.0, 0.35, blur) * smoothstep(0.06, 0.16, dist);
          vCol = mix(vec3(1.0, 0.96, 0.88), vec3(0.6, 0.85, 1.0), desk / max(1e-4, sun + desk));
        }`,
      fragmentShader: /* glsl */`
        #include <logdepthbuf_pars_fragment>
        varying float vA; varying vec3 vCol; varying float vBlur;
        void main() {
          #include <logdepthbuf_fragment>
          vec2 p = gl_PointCoord - 0.5;
          float r = length(p) * 2.0;
          if (r > 1.0) discard;
          float core = 1.0 - r * r;   // perfil plano: una mota de 2 px no se pierde entre muestras
          float disc = smoothstep(1.0, 0.75, r) * (0.55 + 0.45 * r);   // bokeh: disco con borde algo más claro
          float a = mix(core, disc * 0.6, vBlur) * vA;
          gl_FragColor = vec4(vCol * a, a);
        }`,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 7;
  }

  private respawn(i: number, from?: 'front' | 'back') {
    const r = this.rnd;
    const x = from === 'front' ? BOX.x1 - r() * 0.15 : from === 'back' ? BOX.x0 + r() * 0.15 : BOX.x0 + r() * (BOX.x1 - BOX.x0);
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = BOX.y0 + r() * (BOX.y1 - BOX.y0); this.pos[i * 3 + 2] = BOX.z0 + r() * (BOX.z1 - BOX.z0);
    this.vel[i * 3] = this.vel[i * 3 + 1] = this.vel[i * 3 + 2] = 0;
  }

  /** Velocidad del aire (m/s): circulación general (sube por la rejilla del piso, avanza bajo el parabrisas,
   *  vuelve por el techo) más remolinos lentos que se deforman con el tiempo. */
  private air(x: number, y: number, z: number, t: number, out: number[]) {
    const loop = 0.012;
    out[0] = loop * Math.sin((z - 0.05) * 2.6) + 0.008 * Math.sin(y * 3.1 + t * 0.21) + 0.006 * Math.sin(z * 4.3 - t * 0.13);
    out[1] = 0.007 * Math.sin(z * 2.7 + t * 0.17 + 1.0) + 0.005 * Math.sin(x * 3.7 - t * 0.11);
    out[2] = -loop * Math.sin((x - 0.3) * 2.2) * 0.8 + 0.007 * Math.sin(x * 2.9 + t * 0.15 + 2.0) + 0.004 * Math.sin(y * 4.1 + t * 0.09);
  }

  update(dt: number, inp: DustInputs, pxScale: number) {
    dt = Math.min(dt, 0.05);
    this.t += dt;
    const P = this.pos, Vv = this.vel, a = inp.accel, air = [0, 0, 0];
    const tau = 1.2;                 // respuesta de una mota al aire (s)
    const kick = 0.0025 * Math.sqrt(dt);
    for (let i = 0; i < DUST_N; i++) {
      const j = i * 3;
      this.air(P[j], P[j + 1], P[j + 2], this.t, air);
      // el aire arrastra la mota; la aceleración de la nave la deja atrás (aceleración aparente −a)
      for (let k = 0; k < 3; k++) {
        const ak = k === 0 ? a.x : k === 1 ? a.y : a.z;
        Vv[j + k] += ((air[k] - Vv[j + k]) / tau - ak) * dt + (this.rnd() - 0.5) * kick;
        P[j + k] += Vv[j + k] * dt;
      }
      // nunca dentro de la cabeza del piloto
      const ex = P[j] - inp.eye.x, ey = P[j + 1] - inp.eye.y, ez = P[j + 2] - inp.eye.z, e2 = ex * ex + ey * ey + ez * ez;
      if (e2 < 0.012) { const k = 0.11 / Math.sqrt(e2 + 1e-9); P[j] = inp.eye.x + ex * k; P[j + 1] = inp.eye.y + ey * k; P[j + 2] = inp.eye.z + ez * k; }
      // fuera del volumen: entra otra por el lado de donde viene la corriente
      if (P[j] < BOX.x0 || P[j] > BOX.x1 || P[j + 1] < BOX.y0 || P[j + 1] > BOX.y1 || P[j + 2] < BOX.z0 || P[j + 2] > BOX.z1)
        this.respawn(i, Math.abs(a.x) > 0.05 ? (a.x > 0 ? 'front' : 'back') : undefined);
    }
    (this.points.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    const u = this.mat.uniforms;
    if (inp.sun) u.uSun.value.copy(inp.sun);
    u.uSunK.value = inp.sun ? inp.sunK : 0;
    u.uEye.value.copy(inp.eye);
    u.uTime.value = this.t;
    u.uDensity.value = inp.density;
    u.uGlow.value = inp.glow;
    u.uPx.value = pxScale;
  }
}

// ═══════════════════════════════ REFLEJOS DEL TABLERO ═══════════════════════════════

const MIRROR_SHADER = {
  name: 'CockpitGlassReflection',
  uniforms: {
    color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null },
    uStrength: { value: 1 }, tSmudge: { value: null }, uUvRect: { value: new THREE.Vector4(0, 0, 1, 1) },
  },
  vertexShader: /* glsl */`
    #include <common>
    #include <logdepthbuf_pars_vertex>
    uniform mat4 textureMatrix;
    varying vec4 vProj; varying vec2 vUv; varying vec3 vWorld; varying vec3 vNormalW;
    void main() {
      vProj = textureMatrix * vec4(position, 1.0);
      vUv = uv;
      vec4 w = modelMatrix * vec4(position, 1.0);
      vWorld = w.xyz;
      vNormalW = normalize(mat3(modelMatrix) * vec3(0.0, 0.0, 1.0));
      gl_Position = projectionMatrix * viewMatrix * w;
      #include <logdepthbuf_vertex>
    }`,
  fragmentShader: /* glsl */`
    #include <logdepthbuf_pars_fragment>
    uniform sampler2D tDiffuse; uniform sampler2D tSmudge; uniform float uStrength; uniform vec4 uUvRect;
    varying vec4 vProj; varying vec2 vUv; varying vec3 vWorld; varying vec3 vNormalW;
    void main() {
      #include <logdepthbuf_fragment>
      vec2 p = vProj.xy / vProj.w;
      // cristal laminado: dos superficies apenas desplazadas y un leve desenfoque (no es un espejo perfecto)
      vec2 o = vec2(0.0018, 0.0026);
      vec3 c = texture2D(tDiffuse, p).rgb * 0.4
             + texture2D(tDiffuse, p + o).rgb * 0.2 + texture2D(tDiffuse, p - o).rgb * 0.2
             + texture2D(tDiffuse, p + vec2(0.006, 0.009)).rgb * 0.2;
      // Fresnel (Schlick, R0 = 0,04): más reflejo cuanto más rasante se mira el vidrio
      float cosT = abs(dot(normalize(cameraPosition - vWorld), vNormalW));
      float fres = 0.04 + 0.96 * pow(1.0 - cosT, 5.0);
      // las manchas dispersan y apagan algo el reflejo; los bordes del vidrio se funden con el marco
      float smudge = texture2D(tSmudge, mix(uUvRect.xy, uUvRect.zw, vUv)).r;
      vec2 e = min(vUv, 1.0 - vUv);
      float edge = smoothstep(0.0, 0.05, min(e.x, e.y));
      gl_FragColor = vec4(c * fres * uStrength * edge * (1.0 - smudge * 0.35), 1.0);
    }`,
};

/** Espejo planar sobre un vidrio (cuatro o tres esquinas coplanares, en el marco de la cabina). Refleja sólo la
 *  cabina: el reflejo del tablero y las pantallas se ve sobre el negro del espacio. */
/**
 * El Reflector de three.js (r184) recorta lo que queda detrás del espejo cambiando la fila de profundidad de la
 * proyección (plano de recorte oblicuo, Lengyel) con las cuentas de la profundidad de −1 a 1. Con la profundidad
 * invertida (de 1 en el plano cercano a 0 en el lejano) esa fila queda mal: el espejo recortaba la mitad cercana de la
 * escena y resolvía al revés lo que tapa a qué. Acá se la rehace para la convención invertida justo antes de que el
 * espejo dibuje: fila = (0, 0, −1, 0) − C / (C·Q), con C el plano del espejo en el marco de la cámara reflejada y Q la
 * esquina del plano lejano opuesta al plano (profundidad 1 sobre el espejo, 0 en Q).
 */
function reversedClip(m: Reflector, clipBias: number) {
  const orig = m.onBeforeRender.bind(m);
  const plane = new THREE.Plane(), n = new THREE.Vector3(), pos = new THREE.Vector3(), rot = new THREE.Matrix4();
  type Render = THREE.WebGLRenderer['render'];
  m.onBeforeRender = (renderer, scene, camera, ...rest) => {
    const r = renderer as THREE.WebGLRenderer;
    if (!r.capabilities?.reversedDepthBuffer) { orig(renderer, scene, camera, ...rest); return; }
    const render = r.render, far = (camera as THREE.PerspectiveCamera).far;
    (r as { render: Render }).render = (s, cam) => {
      (r as { render: Render }).render = render;   // sólo la llamada del espejo
      const e = cam.projectionMatrix.elements, e0 = camera.projectionMatrix.elements;
      pos.setFromMatrixPosition(m.matrixWorld); n.set(0, 0, 1).applyMatrix4(rot.extractRotation(m.matrixWorld));
      plane.setFromNormalAndCoplanarPoint(n, pos).applyMatrix4(cam.matrixWorldInverse);
      const cx = plane.normal.x, cy = plane.normal.y, cz = plane.normal.z, cw = plane.constant;
      const qx = (Math.sign(cx) + e0[8]) / e0[0], qy = (Math.sign(cy) + e0[9]) / e0[5];
      const k = 1 / (cx * qx + cy * qy - cz + cw / far);
      e[2] = -cx * k; e[6] = -cy * k; e[10] = -1 - cz * k + clipBias * 0.5; e[14] = -cw * k;
      // (la cámara reflejada ya tiene la proyección invertida: que three.js no se la rehaga con sus valores por defecto)
      (cam as unknown as { _reversedDepth: boolean })._reversedDepth = true;
      render.call(r, s, cam);
    };
    try { orig(renderer, scene, camera, ...rest); } finally { (r as { render: Render }).render = render; }
  };
}

export function paneReflector(corners: V[], res: [number, number], smudge: THREE.Texture, uvRect: [number, number, number, number], inset = 0.0035, mirrorNormal?: V): Reflector {
  const c0 = corners[0], c1 = corners[1], c2 = corners[2];
  // normal hacia el interior (hacia los ojos, en el origen)
  const n = new THREE.Vector3().crossVectors(new THREE.Vector3().subVectors(c1, c0), new THREE.Vector3().subVectors(c2, c0)).normalize();
  const centroid = corners.reduce((s, p) => s.add(p), new THREE.Vector3()).multiplyScalar(1 / corners.length);
  if (n.dot(centroid.clone().multiplyScalar(-1)) < 0) n.negate();
  const origin = centroid.clone().addScaledVector(n, inset);
  // plano de reflexión: el del vidrio, o uno ajustado (la malla sigue sobre el vidrio real; sólo cambia el espejo)
  const nm = mirrorNormal ? mirrorNormal.clone().normalize() : n;
  const r = new THREE.Vector3().subVectors(c1, c0); r.addScaledVector(nm, -r.dot(nm)).normalize();
  const u = new THREE.Vector3().crossVectors(nm, r).normalize();
  const local = corners.map(p => { const d = p.clone().addScaledVector(n, inset).sub(origin); return [d.dot(r), d.dot(u), d.dot(nm)]; });
  const xs = local.map(l => l[0]), ys = local.map(l => l[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const tri = local.length === 3 ? [0, 1, 2] : [0, 1, 2, 0, 2, 3];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(tri.flatMap(i => [local[i][0], local[i][1], local[i][2]]), 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(tri.flatMap(i => [(local[i][0] - minX) / (maxX - minX), (local[i][1] - minY) / (maxY - minY)]), 2));
  const m = new Reflector(geo, { textureWidth: res[0], textureHeight: res[1], clipBias: 0.002, multisample: 0, shader: MIRROR_SHADER });
  reversedClip(m, 0.002);
  const mat = m.material as THREE.ShaderMaterial;
  mat.transparent = true; mat.blending = THREE.AdditiveBlending; mat.depthWrite = false; mat.side = THREE.DoubleSide;
  mat.uniforms.tSmudge.value = smudge;
  (mat.uniforms.uUvRect.value as THREE.Vector4).set(...uvRect);
  m.position.copy(origin);
  m.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(r, u, nm));
  m.renderOrder = 6;
  return m;
}

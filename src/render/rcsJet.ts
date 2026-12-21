// Chorros del RCS: la pluma de un propulsor de hidracina que se expande al vacío.
//
// Física que se representa (y por qué el cono de antes se veía falso):
//  · Al vacío, el gas sale subexpandido y se abre en abanico (expansión de Prandtl-Meyer): no hay un cono de borde
//    duro, sino una densidad que cae con el ángulo desde el eje y con el cuadrado de la distancia a la boca. Se usa
//    el modelo de Simons: ρ(r, θ) ∝ cos(π/2 · θ/θ_lím)^(2/(γ−1)) / r², con γ ≈ 1,37 para los productos de la
//    hidracina (N₂, H₂, NH₃) y el ángulo límite de Prandtl-Meyer para Mach ≈ 5 en la boca (≈ 61°): la mitad del
//    brillo queda dentro de ≈ 18° del eje, con un ala tenue que llega a los costados.
//  · En el vacío no hay turbulencia: la pluma estacionaria es lisa. Lo que se ve sobre todo es luz del Sol dispersada
//    hacia adelante por las gotitas y cristales (amoníaco, hidracina sin reaccionar): brilla a contraluz, casi
//    desaparece en la sombra de un planeta. El gas caliente de la boca (≈ 1100 K al salir del lecho catalítico) sólo
//    da un resplandor anaranjado tenue en los primeros centímetros.
//  · Los propulsores son de todo o nada: un pedido pequeño se cumple con pulsos (modulación por ancho de pulso), no
//    con un chorro más débil. Tras una pausa larga el lecho catalítico está frío y el primer pulso escupe hidracina sin
//    descomponer: una bocanada blanca y grumosa que sale disparada y se disipa en un cuarto de segundo.
//
// Cada chorro es una caja (marco de la tobera: +Y = escape) en la que el sombreador integra la densidad a lo largo
// del rayo de vista, con muestras apretadas cerca del punto del rayo más próximo a la boca (donde está casi toda la
// luz) para que el núcleo no titile al moverse la cámara.
import * as THREE from 'three';
import type { Simulation } from '../sim/simulation.ts';
import { SHIP } from '../ship/config.ts';

/** Luz del Sol para las plumas (marco del mundo). La fija la escena en cada cuadro; color ya multiplicado por la intensidad y el eclipse. */
export const RCS_SUN = { dir: new THREE.Vector3(1, 0, 0), col: new THREE.Color(0, 0, 0) };

export interface RcsJet {
  m: THREE.Mesh; mat: THREE.ShaderMaterial;
  /** empuje sobre la nave (−escape) y eje del par que hace, normalizados (marco de la nave) */
  u: THREE.Vector3; tq: THREE.Vector3 | null;
  /** envolvente de la válvula (0–1), fase del pulso, segundos apagado, edad de la bocanada */
  k: number; phase: number; period: number; off: number; puffAge: number; puffK: number; on: boolean;
}

const VERT = /* glsl */`#include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec3 vPos;
  void main(){ vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
  }`;

const FRAG = /* glsl */`#include <common>
  #include <logdepthbuf_pars_fragment>
  uniform vec3 uCam; uniform vec3 uSunL; uniform vec3 uSunCol;
  uniform float uK; uniform float uPuff; uniform float uPuffR; uniform float uSeed; uniform float uTime;
  uniform float uRe; uniform float uW; uniform float uL; uniform float uGain; uniform float uRb;
  varying vec3 vPos;

  const float CLIM = 0.485;   // cos del ángulo límite de Prandtl-Meyer para Mach ≈ 5 a la salida (≈ 61°); γ ≈ 1,37

  float hash(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float vnoise(vec3 p){
    vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
  }

  // perfil angular de la pluma estacionaria (Simons), en función de q = punto relativo a la fuente virtual. Se usa el
  // ajuste ((cos θ − cos θ_lím) / (1 − cos θ_lím))^6,9, que sigue a cos(π/2 · θ/θ_lím)^5,4 (mitad a 18°, 0,13 contra
  // 0,16 a 30°, cero a 61°) sin acos ni cos por muestra
  float angular(vec3 q, float r){
    float c = q.y / max(r, 1e-5);
    return pow(max((c - CLIM) / (1.0 - CLIM), 0.0), 6.9);
  }
  // la pluma real se diluye sin borde; el volumen donde se integra sí lo tiene (la tapa del fondo a uL y la pared del
  // tronco de cono). Sin esto la densidad, que a uL todavía no es cero, se cortaba ahí en una línea recta: se apaga a
  // lo largo desde la mitad del volumen y a lo ancho en el último cuarto antes de la pared
  float edgeFade(vec3 p){
    float ax = 1.0 - smoothstep(0.45 * uL, 0.97 * uL, p.y);
    float wall = mix(uRb, uW, clamp(p.y / uL, 0.0, 1.0));
    return ax * (1.0 - smoothstep(0.7, 0.98, length(p.xz) / wall));
  }
  // densidad de la bocanada de arranque: gotitas en un frente que se aleja de la boca, más abierto que el gas y grumoso
  float puffDens(vec3 q){
    float r = length(q), th = acos(clamp(q.y / max(r, 1e-5), -1.0, 1.0));
    float w = 0.12 + 0.45 * uPuffR;
    float shell = exp(-pow((r - uPuffR) / w, 2.0));
    float cone = pow(max(cos(min(th * (PI_HALF / 1.9), PI_HALF)), 0.0), 2.5);
    float n = vnoise(q * (5.0 / (0.4 + uPuffR)) + vec3(uSeed * 31.0, -uTime * 3.0, uSeed * 17.0));
    return shell * cone * smoothstep(0.2, 0.8, n) * uRe / max(r, uRe) * 12.0;
  }

  void main(){
    #include <logdepthbuf_fragment>
    vec3 bmin = vec3(-uW, 0.0, -uW), bmax = vec3(uW, uL, uW);
    // la envolvente que se dibuja es un tronco de cono (radio uRb en la boca, uW al final); la salida del rayo se
    // calcula contra la caja que lo contiene (afuera del cono la densidad ya es despreciable)
    bool inside = uCam.y > 0.0 && uCam.y < uL && length(uCam.xz) < mix(uRb, uW, uCam.y / uL);
    // desde afuera sólo las caras delanteras (una vez por píxel); desde adentro, las traseras
    if (!inside && !gl_FrontFacing) discard;
    vec3 ro = uCam, rd = normalize(vPos - uCam);
    vec3 inv = 1.0 / rd, t0s = (bmin - ro) * inv, t1s = (bmax - ro) * inv;
    vec3 tmin = min(t0s, t1s), tmax = max(t0s, t1s);
    float ta = max(max(max(tmin.x, tmin.y), tmin.z), 0.0), tb = min(min(tmax.x, tmax.y), tmax.z);
    if (tb <= ta) discard;
    // Pluma: densidad = re² / (r² + 0,36 re²) · perfil angular. A lo largo del rayo, r² + 0,36 re² = D² + (t − tc)²,
    // con tc el punto más cercano a la fuente: con el cambio t = tc + D·tan φ la parte radial se integra exacta
    // (dt / (D² + (t−tc)²) = dφ / D) y sólo queda promediar el perfil angular en φ, que es suave: alcanzan 6 muestras
    // (sin ruido ni titileo del núcleo, y un orden de magnitud más barato que marchar el rayo a paso fijo; 8 con el
    // desvanecido de los bordes, para que la cola no escalone)
    vec3 src = vec3(0.0, -uRe * 0.8, 0.0);
    float tc = dot(src - ro, rd);
    vec3 pc = ro + rd * tc - src;
    float D = sqrt(dot(pc, pc) + 0.36 * uRe * uRe);
    float p0 = atan((ta - tc) / D), p1 = atan((tb - tc) / D);
    float cS = 0.0, cE = 0.0, cP = 0.0;
    const int K = 8;
    for (int k = 0; k < K; k++) {
      float t = tc + D * tan(mix(p0, p1, (float(k) + 0.5) / float(K)));
      vec3 q = ro + rd * t - src; float r = length(q);
      float f = angular(q, r) * edgeFade(q + src);
      cS += f; cE += f * exp(-r / (uRe * 3.0));                       // gas caliente: sólo junto a la boca
    }
    float w = uRe * uRe * (p1 - p0) / (D * float(K));
    cS *= w; cE *= w;
    if (uPuff > 0.003) {
      // la bocanada (sólo un cuarto de segundo tras un arranque en frío): muestras parejas con un poco de ruido
      float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      const int NP = 10;
      float dt = (tb - ta) / float(NP);
      for (int i = 0; i < NP; i++) { vec3 pp = ro + rd * (ta + (float(i) + jit) * dt); cP += puffDens(pp - src) * edgeFade(pp) * dt; }
      cP *= uPuff;
    }
    // dispersión hacia adelante (Henyey-Greenstein, g = 0,6) de la luz del Sol, más un poco isótropa
    float mu = dot(uSunL, rd), g = 0.6;
    float hg = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * mu, 1.5);
    float phase = 0.35 + 0.65 * hg;
    vec3 sun = uSunCol * phase;
    vec3 gasTint = vec3(0.92, 0.95, 1.0), dropTint = vec3(1.0);
    vec3 col = uGain / uRe * (
        uK * cS * (sun * gasTint * 0.55 + vec3(0.012, 0.014, 0.02))   // pluma: luz dispersada + un mínimo de cielo
      + uK * cE * vec3(1.0, 0.45, 0.16) * 0.5                          // resplandor del gas caliente (tenue)
      + cP * (sun * dropTint * 1.6 + vec3(0.02)));                     // bocanada de gotitas: mucho más dispersiva
    gl_FragColor = vec4(col, 1.0);
  }`;

/**
 * Crea un chorro por tobera. re = radio de la boca (m); len = largo de la caja donde se integra (m), que acota
 * hasta dónde se ve la pluma; gain = brillo.
 */
export function makeRcsJets(nozzles: { p: THREE.Vector3; d: THREE.Vector3 }[], opts: { re: number; len: number; gain: number }) {
  const group = new THREE.Group(); group.name = 'rcs-jets';
  const list: RcsJet[] = [];
  group.userData.jets = list;   // (para las capturas de desarrollo)
  // envolvente: tronco de cono de 36° de semiángulo desde un anillo de 4 radios de boca (en su borde la densidad ya
  // es < 8 % de la del eje)
  const Rb = opts.re * 4, W = Rb + opts.len * Math.tan(36 * Math.PI / 180);
  const geo = new THREE.CylinderGeometry(W, Rb, opts.len, 20, 1, false); geo.translate(0, opts.len / 2, 0);
  const base = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: {
      uCam: { value: new THREE.Vector3() }, uSunL: { value: new THREE.Vector3(1, 0, 0) }, uSunCol: { value: new THREE.Color() },
      uK: { value: 0 }, uPuff: { value: 0 }, uPuffR: { value: 0 }, uSeed: { value: 0 }, uTime: { value: 0 },
      uRe: { value: opts.re }, uRb: { value: Rb }, uW: { value: W }, uL: { value: opts.len }, uGain: { value: opts.gain },
    },
    vertexShader: VERT, fragmentShader: FRAG,
  });
  for (const nz of nozzles) {
    const mat = base.clone();
    mat.uniforms.uSeed.value = Math.random();
    const m = new THREE.Mesh(geo, mat);
    m.position.copy(nz.p); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), nz.d);
    m.visible = false; m.frustumCulled = false; m.renderOrder = 5;
    group.add(m);
    // empuje sobre la nave = −escape; par respecto del centro (aprox. el centro de masa)
    const u = nz.d.clone().negate();
    const tq = new THREE.Vector3().crossVectors(nz.p, u);
    list.push({ m, mat, u, tq: tq.length() > 0.5 ? tq.normalize() : null, k: 0, phase: Math.random(), period: 0.18 + Math.random() * 0.08, off: 99, puffAge: 9, puffK: 0, on: false });
  }
  return { group, list };
}

const fRcs = new THREE.Vector3(), tRcs = new THREE.Vector3(), qInv = new THREE.Quaternion();

/** Enciende y apaga los chorros según la fuerza y el par que pidieron los mandos en el último paso. */
export function updateRcsJets(group: THREE.Group, list: RcsJet[], sim: Simulation, dt: number, now: number, cam: THREE.Vector3) {
  const act = sim.lastAct, R = SHIP.rcs;
  const live = !!act && act.mdotRcs > 1e-6 && !sim.ship.docked && sim.warp.phase !== 'transit';
  if (act && live) {
    // fuerza del RCS (sin el motor principal) y par, normalizados a la autoridad de cada eje
    fRcs.set((act.forceBody.x - act.thrustMain) / (R.thrust * R.perAxisFwd), act.forceBody.y / (R.thrust * R.perAxis), act.forceBody.z / (R.thrust * R.perAxis));
    tRcs.set(act.torqueRcs.x / (2 * R.thrust * R.armRoll), act.torqueRcs.y / (2 * R.thrust * R.armPitchYaw), act.torqueRcs.z / (2 * R.thrust * R.armPitchYaw));
  }
  let anyVisible = false;
  for (const j of list) {
    // asignación de toberas: dispara la que empuja a favor de la fuerza pedida o hace par a favor del par pedido
    let want = 0;
    if (live) want = Math.min(1, Math.max(0, j.u.dot(fRcs)) + (j.tq ? Math.max(0, j.tq.dot(tRcs)) : 0));
    if (want < 0.06) want = 0;
    // todo o nada: a pedido alto, encendido continuo; si no, pulsos con ciclo de trabajo = pedido (mínimo ≈ 40 ms)
    let on = false;
    if (want >= 0.85) on = true;
    else if (want > 0) {
      j.phase = (j.phase + dt / j.period) % 1;
      on = j.phase < Math.max(0.04 / j.period, want / 0.85);
    } else j.phase = 0;
    if (on && !j.on) {
      // arranque: bocanada de hidracina sin descomponer, más fuerte cuanto más frío está el lecho (más tiempo apagado)
      j.puffK = Math.min(1, Math.max(0, (j.off - 0.15) / 1.5));   // en un tren de pulsos el lecho sigue caliente: sin bocanada
      j.puffAge = 0;
    }
    j.on = on;
    j.off = on ? 0 : j.off + dt;
    j.puffAge += dt;
    // la válvula abre en ~10 ms; al cerrar, el gas que queda en la cámara sale durante unas decenas de ms
    j.k += ((on ? 1 : 0) - j.k) * Math.min(1, dt * (on ? 90 : 22));
    const puff = j.puffK * Math.max(0, 1 - j.puffAge / 0.35);
    j.m.visible = j.k > 0.01 || puff > 0.01;
    if (j.m.visible) anyVisible = true;
    const U = j.mat.uniforms;
    U.uK.value = j.k; U.uPuff.value = puff * puff; U.uPuffR.value = 0.1 + 7 * j.puffAge; U.uTime.value = now;
  }
  if (!anyVisible) return;
  // cámara y Sol en el marco de cada tobera
  group.updateMatrixWorld();
  for (const j of list) {
    if (!j.m.visible) continue;
    const U = j.mat.uniforms;
    j.m.worldToLocal((U.uCam.value as THREE.Vector3).copy(cam));
    j.m.getWorldQuaternion(qInv).invert();
    (U.uSunL.value as THREE.Vector3).copy(RCS_SUN.dir).applyQuaternion(qInv);
    (U.uSunCol.value as THREE.Color).copy(RCS_SUN.col);
  }
}

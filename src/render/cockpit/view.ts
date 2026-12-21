// Cabeza del piloto: orientación independiente de la nave, consulta de consolas con transiciones suaves y
// efectos moderados (respuesta al empuje, vibración localizada). En vuelo inercial la cámara queda quieta.
import * as THREE from 'three';

export const DEFAULT_PITCH = -8 * Math.PI / 180;

/** Ejes de la cámara de three.js expresados en el marco de la nave (x adelante, y izq., z arriba). */
const CAM_BASIS = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(
  new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(-1, 0, 0)));

export interface FocusTarget { pos: THREE.Vector3; normal: THREE.Vector3; heightM: number; widthM: number }

export interface ViewInputs {
  accelBody: THREE.Vector3;   // aceleración propia en el marco de la nave (m/s²)
  mainFrac: number; rcs: boolean; forming: boolean; transit: boolean;
  storm?: number;             // tormenta de plasma en el tránsito (0…1)
}

export class PilotView {
  /** Cabeceo de reposo de la cabeza (depende de la altura del tablero de cada nave). */
  restPitch = DEFAULT_PITCH;
  yaw = 0; pitch = DEFAULT_PITCH;
  private tYaw = 0; private tPitch = DEFAULT_PITCH;
  private lean = new THREE.Vector3(); private tLean = new THREE.Vector3();
  private push = new THREE.Vector3(); private pushV = new THREE.Vector3();
  private shake = new THREE.Vector3(); private shakeRot = 0;
  private kick = 0;
  /** Inclinación voluntaria hacia donde se mira (rueda del ratón), 0…0,32 m. */
  private userLean = 0; private tUserLean = 0;
  private pivotW = 1;
  focus: string | null = null;
  effects = 0.6;
  fovDeg = 66;
  aspect = 1.6;
  private time = 0;

  /** Movimiento de la cabeza con el ratón (vista libre). Cancela la consulta de una consola. */
  look(dx: number, dy: number, sens = 1) {
    if (this.focus) this.release();
    this.tYaw = THREE.MathUtils.clamp(this.tYaw - dx * 0.0032 * sens, -2.6, 2.6);
    this.tPitch = THREE.MathUtils.clamp(this.tPitch - dy * 0.0032 * sens, -1.25, 1.35);
    this.yaw = this.tYaw; this.pitch = this.tPitch;
  }

  recenter() { this.focus = null; this.tYaw = 0; this.tPitch = this.restPitch; this.tLean.set(0, 0, 0); this.tUserLean = 0; }
  /** Acercarse o alejarse hacia donde se mira (como inclinar el torso para leer un panel). */
  leanBy(d: number) { if (this.focus) return; this.tUserLean = THREE.MathUtils.clamp(this.tUserLean + d, 0, 0.32); }
  /** Cambia el cabeceo de reposo; si la cabeza estaba en reposo, la lleva al nuevo (si miraba a otro lado, la deja). */
  setRest(p: number) { if (!this.focus && Math.abs(this.tPitch - this.restPitch) < 1e-4) { this.tPitch = p; this.pitch = p; } this.restPitch = p; }
  release() { this.focus = null; this.tLean.set(0, 0, 0); }

  /** Inclinarse hacia una pantalla para consultarla: la cámara la encara a una distancia que la vuelve legible. */
  focusOn(id: string, f: FocusTarget, fill = 0.78) {
    this.focus = id;
    // la consulta reemplaza al acercamiento con la rueda: si se sumaran, la cámara atravesaba el panel (quedaba a la
    // distancia de lectura y además avanzaba hasta 32 cm más hacia él) y mostraba el exterior de la nave
    this.tUserLean = 0;
    const half = THREE.MathUtils.degToRad(this.fovDeg) / 2;
    // encuadre con la relación de aspecto real de la ventana (alto y ancho deben entrar)
    const tv = Math.tan(half) * fill;
    const d = Math.max(f.heightM / 2 / tv, (f.widthM / 2) / (tv * this.aspect));
    const ideal = f.pos.clone().add(f.normal.clone().multiplyScalar(d));
    // el cuerpo no sale del asiento: el desplazamiento de la cabeza se limita a ~45 cm
    const lean = ideal.clone();
    if (lean.length() > 0.45) lean.setLength(0.45);
    this.tLean.copy(lean);
    const dir = f.pos.clone().sub(lean).normalize();
    this.tYaw = Math.atan2(dir.y, dir.x);
    this.tPitch = Math.asin(THREE.MathUtils.clamp(dir.z, -1, 1));
  }

  /** Golpe breve (liberación de los anclajes, colapso del campo). */
  impulse(k: number) { this.kick = Math.max(this.kick, k); }

  update(dt: number, inp: ViewInputs) {
    this.time += dt;
    const ease = 1 - Math.exp(-dt / 0.16);
    // ángulos por el camino corto
    let dy = this.tYaw - this.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    this.yaw += dy * ease; this.pitch += (this.tPitch - this.pitch) * ease;
    this.lean.lerp(this.tLean, ease);
    this.userLean += (this.tUserLean - this.userLean) * ease;
    this.pivotW += ((this.focus ? 0 : 1) - this.pivotW) * ease;
    // respuesta al empuje: el cuerpo se hunde en el asiento (resorte amortiguado)
    const k = this.effects;
    const target = inp.accelBody.clone().multiplyScalar(-0.014 * k);
    const spring = 60, damp = 2 * Math.sqrt(spring) * 0.9;
    const acc = target.sub(this.push).multiplyScalar(spring).sub(this.pushV.clone().multiplyScalar(damp));
    this.pushV.add(acc.multiplyScalar(dt));
    this.push.add(this.pushV.clone().multiplyScalar(dt));
    if (this.push.length() > 0.05) this.push.setLength(0.05);
    // vibración localizada: motor principal, RCS, formación del campo, tránsito; nada en vuelo inercial
    const st = inp.storm ?? 0;
    // la tormenta no pasa por el ajuste de efectos de cabeza: la nave entera se sacude (con un mínimo aunque estén bajos)
    const amp = k * (0.0016 * Math.min(1, Math.max(0, inp.mainFrac)) + (inp.rcs ? 0.00035 : 0) + (inp.forming ? 0.0009 : 0) + (inp.transit ? 0.00025 : 0) + this.kick * 0.006) + Math.max(0.35, k) * (st * 0.006 + this.kick * 0.004 * st);
    this.kick = Math.max(0, this.kick - dt * 2.5);
    if (amp > 1e-6) {
      const t = this.time;
      this.shake.set(Math.sin(t * 71.3) * 0.6 + Math.sin(t * 43.1), Math.sin(t * 57.7 + 1.3) + Math.sin(t * 91.1) * 0.4, Math.sin(t * 63.9 + 2.1) * 0.8 + Math.sin(t * 37.3)).multiplyScalar(amp);
      this.shakeRot = Math.sin(t * 49.7) * amp * 0.8;
      if (st > 0.01) {
        // bamboleo grave de la estructura (2–6 Hz) además de la vibración fina
        const sw = st * 0.018 * Math.max(0.35, k);
        this.shake.add(new THREE.Vector3(Math.sin(t * 13.1) + 0.6 * Math.sin(t * 31.7 + 0.4), Math.sin(t * 17.9 + 1.1) * 0.8 + 0.5 * Math.sin(t * 27.3), Math.sin(t * 11.3 + 2.0) * 0.7 + 0.5 * Math.sin(t * 23.9)).multiplyScalar(sw));
        this.shakeRot += Math.sin(t * 9.7 + 0.7) * sw * 0.9;
      }
    } else { this.shake.set(0, 0, 0); this.shakeRot = 0; }
  }

  /** Posición de los ojos en el marco de la nave (respecto del punto de diseño). */
  localPos(): THREE.Vector3 {
    // la cabeza gira sobre el cuello: los ojos están ~9 cm adelante y ~6 cm arriba del pivote, así que al mirar
    // a un costado se desplazan (paralaje real entre marcos, consolas y el exterior)
    const eyeArm = new THREE.Vector3(0.09, 0, 0.06);
    const rot = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), this.yaw)
      .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -(this.pitch - this.restPitch)));
    const pivot = eyeArm.clone().applyQuaternion(rot).sub(eyeArm).multiplyScalar(this.pivotW);
    // el acercamiento de la rueda se desvanece mientras se consulta una consola (pivotW → 0), por si quedara algo en curso
    return this.lean.clone().add(pivot).add(this.lookDir().multiplyScalar(this.userLean * this.pivotW)).add(this.push).add(this.shake);
  }

  /** Orientación de la cámara en el marco de la nave. */
  localQuat(): THREE.Quaternion {
    const qy = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), this.yaw);
    const qp = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -this.pitch + this.shakeRot);
    return qy.multiply(qp).multiply(CAM_BASIS);
  }

  /** Dirección de la mirada en el marco de la nave. */
  lookDir(): THREE.Vector3 {
    return new THREE.Vector3(Math.cos(this.pitch) * Math.cos(this.yaw), Math.cos(this.pitch) * Math.sin(this.yaw), Math.sin(this.pitch));
  }
}

// Sonido interior sintetizado y espacializado (HRTF) en el marco de la cabina, más sonificaciones rotuladas.
// Cada sonido corresponde a una operación o un estado: reactor y bombas, ventilación (carga térmica de la cabina),
// motor principal, RCS, ruedas/CMG, relés de los controles, anclajes, formación del campo y tránsito.
import type { Simulation } from '../sim/simulation.ts';
import { WARP, SHIP } from '../ship/config.ts';
import { synthMetal } from './metal.ts';
import type { MetalKind } from './metal.ts';

type P3 = { x: number; y: number; z: number };

export class ShipAudio {
  ctx: AudioContext | null = null;
  enabled = true;
  sonifyParticles = true;
  /** Volumen general (1 = nominal). */
  volume = 1;
  private master!: GainNode;
  private noiseBuf!: AudioBuffer;
  private humGain!: GainNode; private hum!: OscillatorNode;
  private ventGain!: GainNode; private ventFilter!: BiquadFilterNode;
  private rumbleGain!: GainNode; private rcsGain!: GainNode;
  private whine!: OscillatorNode; private whineGain!: GainNode;
  private warpOsc!: OscillatorNode; private warpOsc2!: OscillatorNode; private warpGain!: GainNode;
  // tormentas de plasma: la estructura bajo carga. Un retumbo grave continuo y, como eventos, los sonidos del metal
  // por síntesis modal (metal.ts): torsión, crujidos, tics de expansión y contracción, estampidos y golpes
  private stRumbleGain!: GainNode; private stRumbleLp!: BiquadFilterNode;
  private storm = 0; private creakAcc = 0; private rattleAcc = 0; private groanAcc = 0; private popAcc = 0;
  /** Muestras de metal ya sintetizadas, por tipo (unas pocas, reutilizadas con otra velocidad de reproducción). */
  private metalPool: Record<MetalKind, AudioBuffer[]> = { groan: [], creak: [], pop: [], bang: [], thunk: [] };
  /** Calor residual de la tobera tras apagar el motor (1 → 0): tics de contracción del metal que se enfría. */
  private cool = 0; private coolAcc = 0;
  private lastAlarm = -1;
  private clickAcc = 0;
  private prev = { docked: null as string | null, phase: 'idle', started: false, burning: false };
  private logSeen = 0;

  start() {
    if (this.ctx) { if (this.ctx.state === 'suspended') void this.ctx.resume(); return; }
    const C = new AudioContext();
    this.ctx = C;
    this.master = C.createGain(); this.master.gain.value = 0.4; this.master.connect(C.destination);
    this.noiseBuf = C.createBuffer(1, C.sampleRate * 2, C.sampleRate);
    const d = this.noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const L = C.listener;
    if (L.positionX) { L.positionX.value = 0; L.positionY.value = 0; L.positionZ.value = 0; }
    // reactor y bombas: detrás y abajo
    this.hum = C.createOscillator(); this.hum.frequency.value = 48;
    const hum2 = C.createOscillator(); hum2.frequency.value = 96; hum2.type = 'triangle';
    this.humGain = C.createGain(); this.humGain.gain.value = 0;
    this.hum.connect(this.humGain); hum2.connect(this.humGain); this.humGain.connect(this.panner({ x: -6, y: 0, z: -0.5 }));
    this.hum.start(); hum2.start();
    // ventilación: rejillas del techo trasero
    const vn = this.noise(); this.ventFilter = C.createBiquadFilter(); this.ventFilter.type = 'bandpass'; this.ventFilter.frequency.value = 700; this.ventFilter.Q.value = 0.5;
    this.ventGain = C.createGain(); this.ventGain.gain.value = 0;
    vn.connect(this.ventFilter); this.ventFilter.connect(this.ventGain); this.ventGain.connect(this.panner({ x: -0.5, y: 0, z: 0.6 }));
    // motor principal: grave, detrás
    const rn = this.noise(); const lp = C.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 140;
    this.rumbleGain = C.createGain(); this.rumbleGain.gain.value = 0; rn.connect(lp); lp.connect(this.rumbleGain); this.rumbleGain.connect(this.panner({ x: -12, y: 0, z: 0 }));
    // RCS: soplidos, adelante
    const hn = this.noise(); const bp = C.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2400; bp.Q.value = 0.8;
    this.rcsGain = C.createGain(); this.rcsGain.gain.value = 0; hn.connect(bp); bp.connect(this.rcsGain); this.rcsGain.connect(this.panner({ x: 2, y: 0.8, z: 0.3 }));
    // ruedas de reacción / CMG: bajo el piso
    this.whine = C.createOscillator(); this.whine.type = 'sine'; this.whineGain = C.createGain(); this.whineGain.gain.value = 0;
    this.whine.connect(this.whineGain); this.whineGain.connect(this.panner({ x: -0.6, y: 0, z: -1 })); this.whine.start();
    // anillo de pliegue: detrás (ficción del motor: el sonido es del intercambiador y las bobinas)
    this.warpOsc = C.createOscillator(); this.warpOsc.type = 'sawtooth'; this.warpOsc.frequency.value = 40;
    this.warpOsc2 = C.createOscillator(); this.warpOsc2.type = 'sine'; this.warpOsc2.frequency.value = 80;
    const wlp = C.createBiquadFilter(); wlp.type = 'lowpass'; wlp.frequency.value = 600;
    this.warpGain = C.createGain(); this.warpGain.gain.value = 0;
    this.warpOsc.connect(wlp); this.warpOsc2.connect(wlp); wlp.connect(this.warpGain); this.warpGain.connect(this.panner({ x: -4, y: 0, z: 0 }));
    this.warpOsc.start(); this.warpOsc2.start();
    // tormenta: retumbo (ruido muy grave con un pico de resonancia del casco)
    { const n = this.noise(); this.stRumbleLp = C.createBiquadFilter(); this.stRumbleLp.type = 'lowpass'; this.stRumbleLp.frequency.value = 90;
      const pk = C.createBiquadFilter(); pk.type = 'peaking'; pk.frequency.value = 38; pk.Q.value = 2.5; pk.gain.value = 12;
      this.stRumbleGain = C.createGain(); this.stRumbleGain.gain.value = 0;
      n.connect(this.stRumbleLp); this.stRumbleLp.connect(pk); pk.connect(this.stRumbleGain); this.stRumbleGain.connect(this.panner({ x: -1.5, y: 0, z: -0.8 })); }
  }

  /** Lugares de la cabina donde suena la estructura (paneles, mamparo, techo, piso). */
  private static HULL_SPOTS: P3[] = [{ x: 0.6, y: 1.1, z: 0.2 }, { x: 0.6, y: -1.1, z: 0.2 }, { x: -1.2, y: 0, z: 0.9 }, { x: -1.6, y: 0.7, z: -0.6 }, { x: -1.6, y: -0.7, z: -0.6 }, { x: 1.4, y: 0, z: 0.8 }];
  private spot() { return ShipAudio.HULL_SPOTS[Math.floor(Math.random() * ShipAudio.HULL_SPOTS.length)]; }

  /** Tormenta de plasma (0…1): ajusta las capas continuas; los eventos salen de update(). */
  setStorm(k: number) { this.storm = k; }

  /** Golpe en la estructura: un sacudón de la tormenta (golpe grave y el panel que queda vibrando) y, si es fuerte,
   *  piezas sueltas que traquetean. */
  hullImpact(k: number) {
    if (!this.ctx || !this.enabled) return;
    this.metal('thunk', 0.35 + 0.65 * k);
    if (k > 0.4) this.rattle(0.6 + k);
    if (k > 0.7 && Math.random() < 0.5) this.metal('bang', 0.4 * k, 0.08 + Math.random() * 0.25);
  }

  /** Reproduce un sonido de metal: muestra sintetizada (nueva hasta tener unas pocas por tipo; después, una al azar a
   *  otra velocidad, que corre todos sus modos de tono), con su lugar en la cabina y un filtro que lo apaga un poco,
   *  como se oye a través de la estructura. */
  private metal(kind: MetalKind, gain: number, delay = 0, at?: P3) {
    const C = this.ctx!;
    const pool = this.metalPool[kind];
    const keep = kind === 'pop' ? 10 : kind === 'groan' ? 7 : 6;
    let buf: AudioBuffer;
    if (pool.length < keep) {
      const x = synthMetal(kind, C.sampleRate);
      buf = C.createBuffer(1, x.length, C.sampleRate); buf.getChannelData(0).set(x);
      pool.push(buf);
    } else buf = pool[Math.floor(Math.random() * pool.length)];
    const src = C.createBufferSource(); src.buffer = buf; src.playbackRate.value = 0.82 + Math.random() * 0.36;
    const lp = C.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2500 + Math.random() * 5000; lp.Q.value = 0.5;
    const g = C.createGain(); g.gain.value = gain;
    src.connect(lp); lp.connect(g); g.connect(this.panner(at ?? this.spot()));
    src.start(C.currentTime + delay);
  }

  /** Traqueteo de piezas sueltas: una ráfaga de golpecitos agudos. */
  private rattle(k: number) {
    const C = this.ctx!, t0 = C.currentTime, out = this.panner(this.spot());
    const nTicks = 6 + Math.floor(Math.random() * 14 * Math.min(1.5, k));
    for (let i = 0; i < nTicks; i++) {
      const t = t0 + i * (0.018 + Math.random() * 0.035);
      const n = this.noise(); const hp = C.createBiquadFilter(); hp.type = 'bandpass'; hp.frequency.value = 2200 + Math.random() * 2500; hp.Q.value = 3;
      const g = C.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.05 * Math.min(1.5, k), t + 0.002); g.gain.exponentialRampToValueAtTime(0.0005, t + 0.03);
      n.connect(hp); hp.connect(g); g.connect(out); n.stop(t + 0.04);
    }
  }

  private noise() { const n = this.ctx!.createBufferSource(); n.buffer = this.noiseBuf; n.loop = true; n.start(); return n; }
  private panners = new Map<string, AudioNode>();
  private panner(p: P3): AudioNode {
    // un nodo por posición, reutilizado (los sonidos de evento no acumulan nodos)
    const key = p.x.toFixed(2) + ',' + p.y.toFixed(2) + ',' + p.z.toFixed(2);
    const cached = this.panners.get(key);
    if (cached) return cached;
    const C = this.ctx!;
    const pn = C.createPanner(); pn.panningModel = 'HRTF'; pn.distanceModel = 'inverse'; pn.refDistance = 1; pn.rolloffFactor = 0.6;
    // marco de la nave: x adelante, y izquierda, z arriba
    if (pn.positionX) { pn.positionX.value = p.x; pn.positionY.value = p.y; pn.positionZ.value = p.z; } else pn.setPosition(p.x, p.y, p.z);
    pn.connect(this.master);
    this.panners.set(key, pn);
    return pn;
  }

  /** Oyente: la cabeza del piloto (dirección de la mirada en el marco de la nave). */
  setHead(fwd: P3, up: P3) {
    const L = this.ctx?.listener;
    if (!L) return;
    if (L.forwardX) { L.forwardX.value = fwd.x; L.forwardY.value = fwd.y; L.forwardZ.value = fwd.z; L.upX.value = up.x; L.upY.value = up.y; L.upZ.value = up.z; }
    else L.setOrientation(fwd.x, fwd.y, fwd.z, up.x, up.y, up.z);
  }

  /** Relé de un control de la cabina (en su posición). */
  relay(p: P3) {
    if (!this.ctx || !this.enabled) return;
    const C = this.ctx, t = C.currentTime;
    const out = this.panner(p);
    const o = C.createOscillator(); o.type = 'square'; o.frequency.value = 1400;
    const g = C.createGain(); g.gain.setValueAtTime(0.09, t); g.gain.exponentialRampToValueAtTime(0.0005, t + 0.035);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.05);
    const n = this.noise(); const f = C.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 3000;
    const g2 = C.createGain(); g2.gain.setValueAtTime(0.06, t + 0.01); g2.gain.exponentialRampToValueAtTime(0.0005, t + 0.05);
    n.connect(f); f.connect(g2); g2.connect(out); n.stop(t + 0.08);
  }

  /** Tecla táctil: "blip" electrónico suave (distinto del relé mecánico de los pulsadores físicos). */
  touch(p: P3) {
    if (!this.ctx || !this.enabled) return;
    const C = this.ctx, t = C.currentTime, out = this.panner(p);
    const o = C.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(1250, t); o.frequency.exponentialRampToValueAtTime(1900, t + 0.05);
    const g = C.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.07, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0005, t + 0.09);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.1);
  }

  /** Notas con envolvente (acordes de aviso y de logro), desde la fascia. */
  private notes(freqs: number[], step: number, dur: number, vol: number, type: OscillatorType = 'sine', at: P3 = { x: 0.62, y: 0, z: -0.3 }) {
    const C = this.ctx!, t0 = C.currentTime, out = this.panner(at);
    freqs.forEach((f, i) => {
      const t = t0 + i * step;
      const o = C.createOscillator(); o.type = type; o.frequency.value = f;
      const g = C.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + 0.015); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
      o.connect(g); g.connect(out); o.start(t); o.stop(t + dur + 0.05);
    });
  }
  /** Paso de misión completado: acorde ascendente breve. */
  /** Escotilla de la estación: trabas, el golpe sordo de la hoja y el roce del sello. */
  hatch() {
    if (!this.ctx || !this.enabled) return;
    this.metal('pop', 0.35); this.metal('thunk', 0.6, 0.18); this.metal('creak', 0.3, 0.5);
  }
  success() { if (this.ctx && this.enabled) this.notes([660, 830, 990, 1320], 0.075, 0.45, 0.07); }
  /** Precaución (aviso): dos tonos descendentes suaves. */
  caution() { if (this.ctx && this.enabled) this.notes([740, 554], 0.16, 0.22, 0.06, 'triangle'); }
  /** La guía del modo Asistido pasó a otro control. */
  guideChanged() { if (this.ctx && this.enabled) this.notes([1046, 1318], 0.06, 0.18, 0.035); }

  /** Encendido (ignición) o corte del motor principal, desde atrás. */
  private engineEvent(on: boolean) {
    const C = this.ctx!, t = C.currentTime, out = this.panner({ x: -10, y: 0, z: 0 });
    const n = this.noise(); const f = C.createBiquadFilter(); f.type = 'lowpass';
    f.frequency.setValueAtTime(on ? 180 : 600, t); f.frequency.exponentialRampToValueAtTime(on ? 900 : 90, t + (on ? 0.35 : 0.5));
    const g = C.createGain(); g.gain.setValueAtTime(on ? 0.0001 : 0.5, t); g.gain.linearRampToValueAtTime(on ? 0.6 : 0.3, t + 0.06); g.gain.exponentialRampToValueAtTime(0.001, t + (on ? 0.7 : 0.6));
    n.connect(f); f.connect(g); g.connect(out); n.stop(t + 0.8);
    if (!on) { const o = C.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(70, t); o.frequency.exponentialRampToValueAtTime(35, t + 0.3); const g2 = C.createGain(); g2.gain.setValueAtTime(0.3, t); g2.gain.exponentialRampToValueAtTime(0.001, t + 0.35); o.connect(g2); g2.connect(out); o.start(t); o.stop(t + 0.4); }
  }

  /** Liberación de anclajes: golpe metálico grave y escape de presión de los sellos. */
  private clamps(release: boolean) {
    const C = this.ctx!, t = C.currentTime;
    const out = this.panner({ x: 1.6, y: 0, z: 0.4 });
    for (let i = 0; i < (release ? 2 : 1); i++) {
      const o = C.createOscillator(); o.type = 'triangle'; o.frequency.setValueAtTime(release ? 120 : 90, t + i * 0.18); o.frequency.exponentialRampToValueAtTime(40, t + i * 0.18 + 0.35);
      const g = C.createGain(); g.gain.setValueAtTime(0.5, t + i * 0.18); g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.18 + 0.5);
      o.connect(g); g.connect(out); o.start(t + i * 0.18); o.stop(t + i * 0.18 + 0.6);
    }
    if (release) {
      const n = this.noise(); const f = C.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 3500; f.Q.value = 0.7;
      const g = C.createGain(); g.gain.setValueAtTime(0.0001, t + 0.3); g.gain.linearRampToValueAtTime(0.12, t + 0.4); g.gain.exponentialRampToValueAtTime(0.001, t + 1.6);
      n.connect(f); f.connect(g); g.connect(out); n.stop(t + 1.8);
    }
  }

  private whoomp(up: boolean) {
    const C = this.ctx!, t = C.currentTime;
    const out = this.panner({ x: -2, y: 0, z: 0 });
    const o = C.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(up ? 30 : 160, t); o.frequency.exponentialRampToValueAtTime(up ? 160 : 30, t + 1.2);
    const g = C.createGain(); g.gain.setValueAtTime(0.001, t); g.gain.linearRampToValueAtTime(0.4, t + 0.25); g.gain.exponentialRampToValueAtTime(0.001, t + 1.5);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + 1.6);
  }

  /** El piloto está en la sala de mando de la estación: la nave se oye lejos (por la escotilla) y manda la ventilación
   *  de la estación, más grave y constante. */
  inRoom = false;

  update(sim: Simulation, dt: number, started: boolean) {
    if (!this.ctx) return;
    this.master.gain.setTargetAtTime(this.enabled ? 0.4 * this.volume : 0, this.ctx.currentTime, 0.05);
    if (!this.enabled) return;
    const s = sim.ship, now = this.ctx.currentTime;
    const powered = started && (!!s.docked || s.tel.powerGen > 0 || s.battery > 0);
    const p = s.tel.powerGen / 600_000;
    const far = this.inRoom ? 0.25 : 1;
    this.humGain.gain.setTargetAtTime(powered ? (0.03 + 0.07 * p) * far : 0, now, 0.4);
    this.hum.frequency.setTargetAtTime(46 + 6 * p, now, 0.5);
    // los ventiladores siguen la carga térmica de la cabina
    const vent = this.inRoom ? 0.055 : powered ? 0.02 + Math.min(0.06, s.tel.heatCabinIn / 1.2e6) : 0;
    this.ventGain.gain.setTargetAtTime(vent, now, 0.6);
    this.ventFilter.frequency.setTargetAtTime(this.inRoom ? 380 : 500 + Math.min(900, s.tel.heatCabinIn / 100), now, 1);
    const act = sim.lastAct;
    const thr = act ? Math.min(1, act.thrustMain / SHIP.main.thrust) : 0;   // fracción del empuje de la nave elegida
    this.rumbleGain.gain.setTargetAtTime(thr * 0.9, now, 0.15);
    this.rcsGain.gain.setTargetAtTime(act && act.mdotRcs > 1e-4 ? 0.12 : 0, now, 0.03);
    // momento de las ruedas respecto de su capacidad (la de la Albatros es 36 veces la de la Golondrina)
    const wh = Math.min(4, Math.max(Math.abs(s.hw.x), Math.abs(s.hw.y), Math.abs(s.hw.z)) / (SHIP.wheels.hMax / 4));
    this.whine.frequency.setTargetAtTime(300 + wh * 2200, now, 0.2);
    this.whineGain.gain.setTargetAtTime(powered ? 0.01 + wh * 0.03 : 0, now, 0.2);
    // pliegue: la formación sube de tono con la energía invertida; el tránsito queda como un zumbido grave
    const ph = sim.warp.phase;
    const f = ph === 'forming' ? sim.warp.formEnergyPaid / WARP.formationEnergy : 0;
    this.warpGain.gain.setTargetAtTime(ph === 'forming' ? 0.05 + 0.15 * f : ph === 'transit' ? 0.08 : 0, now, 0.3);
    this.warpOsc.frequency.setTargetAtTime(ph === 'forming' ? 40 + 160 * f : 36, now, 0.3);
    this.warpOsc2.frequency.setTargetAtTime(ph === 'forming' ? 80 + 320 * f : 72, now, 0.3);
    // tránsito: la estructura trabaja. Siempre algún tic suelto de expansión o contracción; en una tormenta, retumbo
    // con las ráfagas, torsiones largas, crujidos, tics, estampidos y traqueteos
    const st = ph === 'transit' ? this.storm : 0;
    this.stRumbleGain.gain.setTargetAtTime(st * (0.55 + 0.35 * Math.random()), now, 0.08);
    this.stRumbleLp.frequency.setTargetAtTime(70 + 80 * st, now, 0.3);
    if (ph === 'transit' && started) {
      this.popAcc += dt * (0.08 + 2.2 * st);
      while (this.popAcc > 1) { this.popAcc -= 1 + Math.random(); this.metal(Math.random() < 0.06 + 0.18 * st ? 'bang' : 'pop', 0.12 + 0.4 * st + 0.1 * Math.random()); }
      if (st > 0.04) {
        this.groanAcc += dt * (0.1 + 0.55 * st); while (this.groanAcc > 1) { this.groanAcc -= 1 + Math.random(); this.metal('groan', 0.3 + 0.55 * st); }
        this.creakAcc += dt * (0.2 + 1.5 * st); while (this.creakAcc > 1) { this.creakAcc -= 1 + Math.random(); this.metal('creak', 0.15 + 0.35 * st); }
        this.rattleAcc += dt * 1.4 * st * st; while (this.rattleAcc > 1) { this.rattleAcc -= 1 + Math.random(); this.rattle(st); }
      }
    }
    // la tobera que se enfría después de un encendido: tics de contracción que se van espaciando (desde popa)
    if (this.cool > 0.01 && started) {
      this.cool = Math.max(0, this.cool - dt / 40);
      this.coolAcc += dt * 1.6 * this.cool * this.cool;
      while (this.coolAcc > 1) { this.coolAcc -= 1 + Math.random(); this.metal('pop', 0.08 + 0.22 * this.cool, 0, { x: -6 - Math.random() * 3, y: (Math.random() - 0.5) * 1.5, z: (Math.random() - 0.5) * 1.5 }); }
    }
    // eventos
    if (this.prev.started) {
      if (this.prev.docked && !s.docked) this.clamps(true);
      if (!this.prev.docked && s.docked) this.clamps(false);
      if (this.prev.phase === 'forming' && ph === 'transit') this.whoomp(true);
      if (this.prev.phase === 'transit' && ph === 'idle') this.whoomp(false);
    }
    const burning = !!act && act.thrustMain > 0;
    if (this.prev.started && burning !== this.prev.burning) { this.engineEvent(burning); if (!burning) this.cool = 1; }
    // mensajes nuevos: logro (misión) o precaución (aviso); las alarmas tienen su propio tono
    if (sim.log.length < this.logSeen) this.logSeen = 0;
    for (let i = this.logSeen; i < sim.log.length; i++) {
      if (!this.prev.started) break;
      const l = sim.log[i];
      if (l.level === 'mision' && l.text.startsWith('Completado')) this.success();
      else if (l.level === 'aviso') this.caution();
    }
    this.logSeen = sim.log.length;
    this.prev = { docked: s.docked, phase: ph, started, burning };
    // sonificación del detector de partículas: cuentas de Poisson (limitadas)
    if (this.sonifyParticles && s.instruments.particles) {
      this.clickAcc += Math.min(60, s.tel.particleRate / 40) * dt;
      while (this.clickAcc > 1) { this.clickAcc -= Math.random() * 2; this.click(); }
    }
    // alarma (desde la lámpara de aviso maestro, adelante)
    const last = sim.log[sim.log.length - 1];
    if (last && last.level === 'alarma' && last.t !== this.lastAlarm) { this.lastAlarm = last.t; this.beep(); }
  }

  private click() {
    const C = this.ctx!; const o = C.createOscillator(); const g = C.createGain();
    o.type = 'square'; o.frequency.value = 1800 + Math.random() * 600; g.gain.value = 0.04;
    g.gain.setTargetAtTime(0, C.currentTime + 0.002, 0.003);
    o.connect(g); g.connect(this.panner({ x: 0.5, y: -0.6, z: -0.3 })); o.start(); o.stop(C.currentTime + 0.02);
  }
  private beep() {
    const C = this.ctx!;
    const out = this.panner({ x: 0.6, y: -0.48, z: -0.3 });
    for (let i = 0; i < 2; i++) {
      const o = C.createOscillator(); const g = C.createGain(); o.frequency.value = 880; g.gain.value = 0;
      const t0 = C.currentTime + i * 0.25; g.gain.setValueAtTime(0.14, t0); g.gain.setValueAtTime(0, t0 + 0.15);
      o.connect(g); g.connect(out); o.start(t0); o.stop(t0 + 0.2);
    }
  }
}

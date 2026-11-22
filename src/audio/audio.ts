// Sonido interno sintetizado y sonificaciones de instrumentos (rotuladas como tales en la interfaz).
import type { Simulation } from '../sim/simulation.ts';

export class ShipAudio {
  ctx: AudioContext | null = null;
  private hum!: OscillatorNode; private humGain!: GainNode;
  private hum2!: OscillatorNode;
  private rumbleGain!: GainNode; private rcsGain!: GainNode;
  private whine!: OscillatorNode; private whineGain!: GainNode;
  private master!: GainNode;
  enabled = true;
  sonifyParticles = true;
  private lastAlarm = 0;
  private clickAcc = 0;

  start() {
    if (this.ctx) return;
    const C = new AudioContext();
    this.ctx = C;
    this.master = C.createGain(); this.master.gain.value = 0.35; this.master.connect(C.destination);
    const noiseBuf = C.createBuffer(1, C.sampleRate * 2, C.sampleRate);
    const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const noise = () => { const n = C.createBufferSource(); n.buffer = noiseBuf; n.loop = true; n.start(); return n; };
    // zumbido del reactor y bombas
    this.hum = C.createOscillator(); this.hum.frequency.value = 48; this.hum2 = C.createOscillator(); this.hum2.frequency.value = 96; this.hum2.type = 'triangle';
    this.humGain = C.createGain(); this.humGain.gain.value = 0;
    this.hum.connect(this.humGain); this.hum2.connect(this.humGain); this.humGain.connect(this.master); this.hum.start(); this.hum2.start();
    // motor principal: ruido grave filtrado
    const rn = noise(); const lp = C.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 160;
    this.rumbleGain = C.createGain(); this.rumbleGain.gain.value = 0; rn.connect(lp); lp.connect(this.rumbleGain); this.rumbleGain.connect(this.master);
    // RCS: soplidos de ruido agudo
    const hn = noise(); const bp = C.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2400; bp.Q.value = 0.8;
    this.rcsGain = C.createGain(); this.rcsGain.gain.value = 0; hn.connect(bp); bp.connect(this.rcsGain); this.rcsGain.connect(this.master);
    // ruedas de reacción
    this.whine = C.createOscillator(); this.whine.type = 'sine'; this.whineGain = C.createGain(); this.whineGain.gain.value = 0;
    this.whine.connect(this.whineGain); this.whineGain.connect(this.master); this.whine.start();
  }

  update(sim: Simulation, dt: number) {
    if (!this.ctx || !this.enabled) { if (this.ctx) this.master.gain.value = 0; return; }
    this.master.gain.value = 0.35;
    const s = sim.ship, now = this.ctx.currentTime;
    const p = s.tel.powerGen / 600_000;
    this.humGain.gain.setTargetAtTime(0.04 + 0.08 * p, now, 0.3);
    this.hum.frequency.setTargetAtTime(46 + 6 * p, now, 0.5);
    const act = sim.lastAct;
    const thr = act ? act.thrustMain / 60_000 : 0;
    this.rumbleGain.gain.setTargetAtTime(thr * 0.9, now, 0.15);
    this.rcsGain.gain.setTargetAtTime(act && act.mdotRcs > 1e-4 ? 0.12 : 0, now, 0.03);
    const wh = Math.max(Math.abs(s.hw.x), Math.abs(s.hw.y), Math.abs(s.hw.z)) / 6000;
    this.whine.frequency.setTargetAtTime(300 + wh * 2200, now, 0.2);
    this.whineGain.gain.setTargetAtTime(0.012 + wh * 0.03, now, 0.2);
    // sonificación del detector de partículas: cuentas de Poisson (limitadas)
    if (this.sonifyParticles && s.instruments.particles) {
      this.clickAcc += Math.min(60, s.tel.particleRate / 40) * dt;
      while (this.clickAcc > 1) { this.clickAcc -= Math.random() * 2; this.click(); }
    }
    // alarma
    const last = sim.log[sim.log.length - 1];
    if (last && last.level === 'alarma' && last.t !== this.lastAlarm) { this.lastAlarm = last.t; this.beep(); }
  }

  private click() {
    const C = this.ctx!; const o = C.createOscillator(); const g = C.createGain();
    o.type = 'square'; o.frequency.value = 1800 + Math.random() * 600; g.gain.value = 0.05;
    g.gain.setTargetAtTime(0, C.currentTime + 0.002, 0.003);
    o.connect(g); g.connect(this.master); o.start(); o.stop(C.currentTime + 0.02);
  }
  private beep() {
    const C = this.ctx!;
    for (let i = 0; i < 2; i++) {
      const o = C.createOscillator(); const g = C.createGain(); o.frequency.value = 880; g.gain.value = 0;
      const t0 = C.currentTime + i * 0.25; g.gain.setValueAtTime(0.12, t0); g.gain.setValueAtTime(0, t0 + 0.15);
      o.connect(g); g.connect(this.master); o.start(t0); o.stop(t0 + 0.2);
    }
  }
}

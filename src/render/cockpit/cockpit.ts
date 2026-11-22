// Orquestador de la cabina: conecta la presentación con el estado real de la nave.
// Pantallas encendidas según el bus eléctrico, lámparas de aviso, controles iluminados por su estado,
// palancas que siguen los mandos, luces interiores y simbología del parabrisas.
import * as THREE from 'three';
import type { Simulation } from '../../sim/simulation.ts';
import { buildCockpit } from './model.ts';
import type { CockpitModel, Screen } from './model.ts';
import { PilotView } from './view.ts';
import { HudLayer } from './hud3d.ts';
import { drawTarget, drawTactical, drawStatus, drawStrip, drawMission, drawChrono, powerOverlay, dimOverlay, warnings, warpReadiness } from './instruments.ts';
import type { TacticalView } from './instruments.ts';
import { SHIP, WARP } from '../../ship/config.ts';
import { len } from '../../core/vec3.ts';

export const COCKPIT_LAYER = 1;

export class Cockpit {
  model: CockpitModel;
  view = new PilotView();
  hud = new HudLayer();
  /** Grupo con la orientación de la nave, centrado en el punto de diseño de los ojos. */
  rig = new THREE.Group();
  started = false;
  tactical: TacticalView = { range: 2e9 };
  masterActive = false;
  private alarmCount = 0;
  private lastMsg: { text: string; level: string; at: number } | null = null;
  private msgCount = 0;
  private hover: string | null = null;
  private screenPeriod: Record<string, number> = { target: 0.1, tactical: 0.2, status: 0.25, strip: 0.08, mission: 0.1, chrono: 0.5 };

  constructor() {
    this.model = buildCockpit();
    this.rig.add(this.model.group);
    this.rig.traverse(o => o.layers.set(COCKPIT_LAYER));
  }

  /** Arranque de las pantallas al tomar el mando (secuencia escalonada). */
  boot(now: number) {
    this.started = true;
    let i = 0;
    for (const s of this.model.screens.values()) { s.bootAt = now + 0.25 + i * 0.22; i++; }
  }

  setHover(id: string | null) { this.hover = id; }

  /** ¿Hay energía en el bus de aviónica? (umbilical, reactor o batería y aviónica servida). */
  avionicsPowered(sim: Simulation): boolean {
    const s = sim.ship;
    if (s.tel.powerShed.includes('Aviónica')) return false;
    return !!s.docked || s.tel.powerGen > 0 || s.battery > 0;
  }
  /** Energía de cada consola (las pantallas HTML también la respetan). */
  consolePowered(sim: Simulation, id: string): boolean {
    if (!this.started || !this.avionicsPowered(sim)) return false;
    if (id === 'sci') return !sim.ship.tel.powerShed.includes('Laboratorio');
    return true;
  }

  update(sim: Simulation, dt: number, now: number, technical: boolean, external: boolean) {
    const s = sim.ship;
    const M = this.model;
    const powered = this.started && this.avionicsPowered(sim);
    // mensajes nuevos → indicador de misión/mensajes; alarmas nuevas → aviso maestro
    if (sim.log.length && sim.log.length !== this.msgCount) {
      const l = sim.log[sim.log.length - 1];
      if (l.level !== 'info' || this.msgCount === 0) this.lastMsg = { text: l.text, level: l.level, at: now };
      this.msgCount = sim.log.length;
    }
    const alarms = sim.log.filter(l => l.level === 'alarma').length;
    if (alarms > this.alarmCount && this.started) this.masterActive = true;
    this.alarmCount = alarms;

    // ── pantallas ──
    for (const scr of M.screens.values()) {
      const target = !powered ? 0 : scr.id === 'tactical' && s.components.nav.status === 'falla' ? 0.25 : 1;
      scr.power += (target - scr.power) * Math.min(1, dt * 4);
      if (!powered && scr.power < 0.02) scr.bootAt = now; // al volver la energía, se repite la autoprueba
      const per = this.screenPeriod[scr.id] ?? 0.2;
      if (now - scr.lastDraw < per) continue;
      scr.lastDraw = now;
      this.draw(scr, sim, now);
      // brillo: la pantalla se ve igual contra una estrella o en la oscuridad (emisiva, sin mapeo tonal)
      const flick = scr.power < 0.98 && scr.power > 0.05 ? 0.85 + Math.random() * 0.15 : 1;
      scr.mat.color.setScalar(Math.min(1, scr.power) * flick);
      scr.tex.needsUpdate = true;
    }

    // ── lámparas ──
    const ws = warnings(sim);
    const tau = s.systemId === 'transito' ? 0 : sim.u.tau(s.systemId, s.r, sim.t);
    const set = (id: string, on: boolean, blink = false) => { const l = M.lamps.get(id); if (l) { l.on = on && powered; l.blink = blink; } };
    set('master', this.masterActive, true);
    set('caution', ws.some(w => w.level === 'amber'));
    set('docked', !!s.docked);
    set('free', !s.docked && s.systemId !== 'transito');
    set('tidal', tau >= WARP.tauMax && !s.docked);
    set('nav', sim.kb.ship.sigR > 1e5 && !s.docked);
    set('obs', !!sim.obs);
    set('burn', !!sim.ap.burn?.active, !!sim.ap.burn?.active && sim.t > sim.ap.burn.tStart - 30);
    set('thermal', ws.some(w => w.comp === 'primary' || w.comp === 'ring' || w.comp === 'cabin'), ws.some(w => w.level === 'red' && (w.comp === 'primary' || w.comp === 'ring' || w.comp === 'cabin')));
    set('power', s.tel.powerShed.length > 0, s.tel.powerShed.length > 0);
    set('rad', s.doseRate * 3600 > 2e-3, true);
    set('leak', Object.values(s.components).some(c => c.leak && c.status !== 'aislado'), true);
    set('dust', s.tel.dustFlux > 0);
    set('fault', Object.values(s.components).some(c => c.status === 'falla'));
    const blinkOn = Math.floor(now * 2.6) % 2 === 0;
    for (const l of M.lamps.values()) {
      const lit = l.on && (!l.blink || blinkOn);
      l.mat.emissiveIntensity += ((lit ? 1.8 : powered ? 0.05 : 0.0) - l.mat.emissiveIntensity) * Math.min(1, dt * 18);
    }

    // ── controles: iluminados por el estado real ──
    const rd = warpReadiness(sim);
    for (const c of M.controls) {
      let lit = false, avail = true;
      switch (c.act) {
        case 'point': lit = sim.ap.point === c.v; break;
        case 'trans': lit = sim.ap.trans === c.v; break;
        case 'warp': lit = c.v === '0' ? sim.warpIdx === 0 : c.v === '1' ? sim.warpIdx > 0 : false; break;
        case 'fix': lit = sim.kb.ship.sigR < 100; break;
        case 'undock': lit = !!s.docked; avail = !!s.docked; break;
        case 'form': lit = rd.every(r => r.ok) && sim.warp.phase === 'idle'; avail = lit || sim.warp.phase === 'forming'; if (sim.warp.phase === 'forming') lit = blinkOn; break;
        case 'abort': lit = sim.warp.phase === 'transit'; avail = lit; break;
        case 'raddeploy': lit = s.radDeployed; break;
        case 'inst': lit = !!s.instruments[c.v as keyof typeof s.instruments]; break;
      }
      c.lit = lit;
      if (c.capMat) {
        const hov = this.hover === c.id ? 0.35 : 0;
        const goal = !powered ? 0 : (lit ? 1.6 : 0.1) + hov;
        c.capMat.emissiveIntensity += (goal - c.capMat.emissiveIntensity) * Math.min(1, dt * 14);
      }
      if (c.kind === 'toggle' && c.lever) { const a = lit ? -0.55 : 0.55; c.lever.rotation.x += (a - c.lever.rotation.x) * Math.min(1, dt * 20); }
      if (c.cover) { const open = avail || this.hover === c.id; const a = open ? -1.9 : 0; c.cover.rotation.x += (a - c.cover.rotation.x) * Math.min(1, dt * 8); }
    }
    // palanca de empuje y controlador de rotación siguen los mandos
    M.throttleLever.rotation.y = -0.35 + sim.pilot.throttle * 0.7;
    M.stick.rotation.y += ((sim.pilot.rot.y * 0.22) - M.stick.rotation.y) * Math.min(1, dt * 12);
    M.stick.rotation.x += ((-sim.pilot.rot.x * 0.22) - M.stick.rotation.x) * Math.min(1, dt * 12);
    M.stick.rotation.z += ((sim.pilot.rot.z * 0.3) - M.stick.rotation.z) * Math.min(1, dt * 12);

    // ── luces interiores ──
    const L = M.interiorLights;
    for (const f of L.flood) f.intensity += ((powered ? (f === L.flood[2] ? 0.16 : 0.14) : 0.02) - f.intensity) * Math.min(1, dt * 3);
    L.warn.intensity = this.masterActive && powered ? (blinkOn ? 0.9 : 0.08) : 0;
    const forming = sim.warp.phase === 'forming', transit = sim.warp.phase === 'transit';
    const wf = forming ? sim.warp.formEnergyPaid / WARP.formationEnergy : 0;
    L.warp.intensity = forming ? 0.3 + 2.2 * wf * (0.8 + 0.2 * Math.sin(now * 9 * (0.5 + wf))) : transit ? 1.2 + 0.3 * Math.sin(now * 1.7) : 0;
    const scrArr = ['target', 'tactical', 'status'].map(id => M.screens.get(id)!);
    L.screenGlow.forEach((g, i) => { g.intensity = 0.22 * scrArr[i].power; });

    // ── simbología del parabrisas ──
    const eye = new THREE.Vector3(); this.rig.getWorldPosition(eye);
    this.hud.update(sim, eye, technical, this.view.fovDeg, this.started && !external);
    void SHIP; void len;
  }

  private draw(scr: Screen, sim: Simulation, now: number) {
    if (!powerOverlay(scr, now)) return;
    switch (scr.id) {
      case 'target': drawTarget(scr, sim); break;
      case 'tactical': drawTactical(scr, sim, this.tactical); break;
      case 'status': drawStatus(scr, sim); break;
      case 'strip': drawStrip(scr, sim); break;
      case 'mission': drawMission(scr, sim, now, this.lastMsg); break;
      case 'chrono': drawChrono(scr, sim); break;
    }
    dimOverlay(scr);
  }
}

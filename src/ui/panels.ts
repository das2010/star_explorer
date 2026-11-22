// Paneles de la cabina. Leen el MODELO (kb), la telemetría propia y el estado de la misión. Nunca la verdad.
import type { Simulation } from '../sim/simulation.ts';
import { fmtKm, WARP_LEVELS } from '../sim/simulation.ts';
import type { Vec3 } from '../core/vec3.ts';
import { v3, sub, add, scale, len, norm, cross, dot, anyPerp } from '../core/vec3.ts';
import { fmt, fmtSpeed, fmtDuration, fmtEnergy, fmtPower, fmtMass, fmtDate, AU, G, LY, C, M_SUN, DAY, HOUR } from '../core/units.ts';
import { solveWarp, localDir, modelBodies, modelPhi, shipOrbit, predictTrajectory, modelSoi } from '../nav/planner.ts';
import type { WarpSolution } from '../nav/planner.ts';
import { elementsFromState, propagate, stateAt, orbitSummary } from '../physics/kepler.ts';
import { WARP, SHIP, MAIN_VE } from '../ship/config.ts';
import { shipMass, INSTRUMENT_POWER } from '../ship/ship.ts';
import type { InstrumentId } from '../ship/ship.ts';
import { INSTRUMENTS } from '../sensors/instruments.ts';
import { STEPS } from '../mission/mission.ts';
import { transitProgress, holdPower } from '../ship/warp.ts';
import { burnDuration } from '../ship/autopilot.ts';
import type { PointMode } from '../ship/autopilot.ts';
import { stellarFromSpectral, blackbodyRGB } from '../universe/stellar.ts';

export type Tab = 'nav' | 'warp' | 'sci' | 'sys' | 'gal' | 'mis';
const TABS: [Tab, string][] = [['mis', 'MISIÓN'], ['nav', 'NAV'], ['warp', 'PLIEGUE'], ['sci', 'CIENCIA'], ['sys', 'SIS'], ['gal', 'GALAXIA']];

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const tag = (src: string) => `<span class="tag ${src}">${({ catalogo: 'catálogo', remoto: 'remoto', petrel: 'Petrel', medido: 'medido', inferido: 'inferido', ficcion: 'ficción', generado: 'generado', observado: 'observado', desconocido: 'desconocido' } as Record<string, string>)[src] ?? src}</span>`;
const bar = (f: number, col = 'var(--cyan)') => `<div class="bar"><i style="width:${Math.max(0, Math.min(100, f * 100)).toFixed(1)}%;background:${col}"></i></div>`;
const ageTxt = (a: number) => !Number.isFinite(a) ? '—' : a > 0.5 * 3.15576e7 ? `${fmt(a / 3.15576e7, 2)} años` : fmtDuration(a);

export class Panels {
  tab: Tab = 'mis';
  sim: Simulation;
  private side: HTMLElement; private tabsEl: HTMLElement; private panel: HTMLElement;
  private topbar: HTMLElement; private gauges: HTMLElement;
  private holdUntil = 0;
  private lastRender = 0;
  // estado de formularios
  nav = { zoom: 0, center: 'ref' as 'ref' | 'ship', when: 'apo' as 'now' | 'apo' | 'peri' | 'min', minutes: 10, dv: v3(0, 0, 0), traj: null as ReturnType<typeof predictTrajectory> | null, trajT: -1e9 };
  wp = { dest: 'gj784', center: 'gj784', az: 180, el: 0, vEff: 400, reserve: true, alt: true, zoom: 0, sol: null as WarpSolution | null, alts: null as WarpSolution | null, solT: -1e9, key: '' };
  sci = { inst: 'cam' as InstrumentId, dur: 60, mode: 'medir' as 'medir' | 'barrido' | 'seguir' };
  gal = { yaw: 0.6, pitch: 0.5, radius: 24 };
  onSave: () => void = () => {};
  onLoad: () => void = () => {};
  audioToggle: () => void = () => {};
  sonifyToggle: () => void = () => {};

  constructor(sim: Simulation) {
    this.sim = sim;
    this.side = document.getElementById('side')!;
    this.tabsEl = document.getElementById('tabs')!;
    this.panel = document.getElementById('panel')!;
    this.topbar = document.getElementById('topbar')!;
    this.gauges = document.getElementById('gauges')!;
    this.tabsEl.innerHTML = TABS.map(([id, n]) => `<button data-tab="${id}">${n}</button>`).join('');
    this.tabsEl.addEventListener('click', e => { const b = (e.target as HTMLElement).closest('button'); if (b?.dataset.tab) { this.tab = b.dataset.tab as Tab; this.render(true); } });
    const hold = () => { this.holdUntil = performance.now() + 1600; };
    this.panel.addEventListener('pointerdown', hold);
    this.panel.addEventListener('input', e => { hold(); this.onInput(e.target as HTMLInputElement); });
    this.panel.addEventListener('change', e => { this.onInput(e.target as HTMLInputElement); this.render(true); });
    this.panel.addEventListener('click', e => this.onClick(e));
    this.gauges.addEventListener('click', e => this.onClick(e));
    this.topbar.addEventListener('click', e => this.onClick(e));
    this.panel.addEventListener('wheel', e => {
      const t = e.target as HTMLElement;
      if (t.id === 'navmap') { this.nav.zoom += e.deltaY > 0 ? 0.25 : -0.25; e.preventDefault(); this.render(true); }
      if (t.id === 'warpmap') { this.wp.zoom += e.deltaY > 0 ? 0.25 : -0.25; e.preventDefault(); this.render(true); }
      if (t.id === 'galmap') { this.gal.radius = Math.max(5, Math.min(120, this.gal.radius * (e.deltaY > 0 ? 1.15 : 0.87))); e.preventDefault(); this.render(true); }
    }, { passive: false });
    let drag: { x: number; y: number } | null = null;
    this.panel.addEventListener('pointerdown', e => { if ((e.target as HTMLElement).id === 'galmap') drag = { x: e.clientX, y: e.clientY }; });
    window.addEventListener('pointermove', e => { if (drag) { this.gal.yaw += (e.clientX - drag.x) * 0.01; this.gal.pitch = Math.max(-1.5, Math.min(1.5, this.gal.pitch + (e.clientY - drag.y) * 0.01)); drag = { x: e.clientX, y: e.clientY }; this.drawGalaxy(); } });
    window.addEventListener('pointerup', () => { drag = null; });
    void this.side;
  }

  // ── render ─────────────────────────────────────────────────────────────────
  render(force = false) {
    const now = performance.now();
    this.renderTop();
    this.renderGauges();
    if (!force && (now < this.holdUntil || now - this.lastRender < 450)) return;
    this.lastRender = now;
    for (const b of this.tabsEl.querySelectorAll('button')) b.classList.toggle('on', b.dataset.tab === this.tab);
    const scrollTop = this.panel.scrollTop;
    let html = '';
    switch (this.tab) {
      case 'nav': html = this.navHtml(); break;
      case 'warp': html = this.warpHtml(); break;
      case 'sci': html = this.sciHtml(); break;
      case 'sys': html = this.sysHtml(); break;
      case 'gal': html = this.galHtml(); break;
      case 'mis': html = this.misHtml(); break;
    }
    this.panel.innerHTML = html;
    this.panel.scrollTop = scrollTop;
    if (this.tab === 'nav') this.drawNav();
    if (this.tab === 'warp') this.drawWarpMap();
    if (this.tab === 'gal') this.drawGalaxy();
  }

  private renderTop() {
    const s = this.sim;
    const step = STEPS[s.mission.idx];
    const sysName = s.ship.systemId === 'transito' ? 'EN TRÁNSITO' : s.u.sys(s.ship.systemId).def.name;
    this.topbar.innerHTML = `<span class="brand">STAR - EXPLORER</span>
      <span><span class="k">MT</span> ${fmtDate(s.t)}</span>
      <span class="warp">×${WARP_LEVELS[s.warpIdx].toLocaleString('es-AR')}</span>
      <span><span class="k">reloj de a bordo</span> ${s.ship.properTimeOffset < 0 ? '−' : '+'}${fmt(Math.abs(s.ship.properTimeOffset) * 1e3, 2)} ms <span class="k">(relatividad)</span></span>
      <span><span class="k">sistema</span> ${sysName}</span>
      <span class="spacer"></span>
      <span class="k">${s.mission.finished ? 'Expedición completada' : esc(step.title)}</span>
      <button data-act="mode">${s.settings.assisted ? 'ASISTIDO' : 'EXPERTO'}</button>
      <button data-act="save">Guardar</button><button data-act="load">Cargar</button>`;
  }

  private renderGauges() {
    const s = this.sim.ship;
    const m = shipMass(s);
    const dvLeft = MAIN_VE * Math.log(m / (m - s.lh2));
    const ap = this.sim.ap;
    const pm = (mode: PointMode, label: string, key = '') => `<button data-act="point" data-v="${mode}" class="${ap.point === mode ? 'on' : ''}" title="${key}">${label}</button>`;
    const tC = (t: number, warn: number, bad: number) => t > bad ? 'bad' : t > warn ? 'warnc' : 'ok';
    this.gauges.innerHTML = `
      <div class="g"><div class="t">PROPULSANTE</div><div class="v">${fmtMass(s.lh2)} LH₂</div>${bar(s.lh2 / SHIP.lh2Max)}<div class="s">Δv ${fmt(dvLeft, 0)} m/s · RCS ${fmt(s.n2h4, 0)} kg</div><div class="s">ebullición ${fmt(s.boiloff, 0)} kg</div></div>
      <div class="g"><div class="t">ENERGÍA</div><div class="v">${fmtEnergy(s.accumulator)}</div>${bar(s.accumulator / SHIP.accumulator.capacity, 'var(--violet)')}<div class="s">acumulador · batería ${fmt(s.battery / SHIP.battery.capacity * 100, 0)} %</div>${bar(s.battery / SHIP.battery.capacity, 'var(--green)')}</div>
      <div class="g"><div class="t">POTENCIA</div><div class="v">${fmtPower(s.tel.powerGen)}</div><div class="s">carga ${fmtPower(s.tel.powerLoad)}</div><div class="s ${s.tel.powerShed.length ? 'bad' : ''}">${s.tel.powerShed.length ? 'DESCONEXIÓN: ' + esc(s.tel.powerShed.join(', ')) : 'sin desconexiones'}</div></div>
      <div class="g"><div class="t">TÉRMICO</div><div class="s">primario <b class="${tC(s.tPrimary, 700, 735)}">${fmt(s.tPrimary, 0)} K</b> / 760</div><div class="s">anillo <b class="${tC(s.tRing, 380, 420)}">${fmt(s.tRing, 0)} K</b> / 420</div><div class="s">cabina <b class="${tC(s.tCabin, 305, 315)}">${fmt(s.tCabin, 1)} K</b></div><div class="s">radiadores ${fmt(s.tel.radArea, 0)} m²${s.radDeployed ? '' : ' (plegados)'}</div></div>
      <div class="g"><div class="t">RADIACIÓN</div><div class="v">${fmt(s.dose * 1e3, 1)} mSv</div><div class="s">${fmt(s.doseRate * 3.6e9, 1)} µSv/h${s.shelter ? ' · en refugio' : ''}</div><div class="s">partículas ${fmt(s.tel.particleRate, 0)}/s</div></div>
      <div class="g"><div class="t">SOPORTE VITAL</div><div class="v">${fmt(s.supplies, 1)} d</div><div class="s">${this.sim.ship.components.life.status === 'ok' ? 'nominal' : '<span class="bad">' + s.components.life.status + '</span>'}</div><div class="s">misión ${fmtDuration(this.sim.t)}</div></div>
      <div class="g"><div class="t">TIEMPO</div><div class="ap"><button data-act="warp" data-v="-1">«</button><button data-act="warp" data-v="0">×1</button><button data-act="warp" data-v="1">»</button></div><div class="s">tecla , y .</div><div class="s">${s.docked ? '<button data-act="undock">DESACOPLAR</button>' : ''}</div></div>
      <div class="g"><div class="t">ASISTENTES</div><div class="ap">
        ${pm('off', 'Manual')}${pm('hold', 'Mantener', 'T')}${pm('killrot', 'Anular rot.', 'R')}${pm('prograde', 'Pro')}${pm('retrograde', 'Retro')}${pm('normal', 'Nor')}${pm('antinormal', 'A-nor')}${pm('radialout', 'Rad+')}${pm('radialin', 'Rad−')}${pm('target', 'Objetivo')}${pm('antitarget', 'A-obj')}
        <button data-act="trans" data-v="matchvel" class="${ap.trans === 'matchvel' ? 'on' : ''}">Igualar vel.</button><button data-act="trans" data-v="approach" class="${ap.trans === 'approach' ? 'on' : ''}">Aproximación</button><button data-act="trans" data-v="off">Trasl. manual</button>
      </div><div class="s cy">${esc(ap.status)}</div></div>`;
  }

  // ── NAV ────────────────────────────────────────────────────────────────────
  private navHtml(): string {
    const s = this.sim;
    if (s.ship.systemId === 'transito') return '<h3>Navegación</h3><p class="note">Dentro de la burbuja no hay navegación convencional. Ver PLIEGUE.</p>';
    const est = s.shipEst();
    const sid = s.ship.systemId;
    const orb = shipOrbit(s.kb, sid, est.r, est.v, s.t);
    const refR = s.kb.tracks.get(orb.ref.id)?.radius?.v ?? 0;
    const tau = s.u.tau(sid, s.ship.r, s.t);
    const tracks = [...s.kb.tracks.values()].filter(t => t.systemId === sid);
    const refOpts = tracks.filter(t => t.kind === 'star' || (t.mass && t.mass.v > 1e18) || t.kind === 'station');
    const sum = orb.sum;
    const node = this.maneuverPreview();
    return `<h3>Órbita estimada</h3>
      <div class="row"><span class="lbl">Referencia</span><select data-bind="ref"><option value="">automática (${esc(orb.ref.name)})</option>${refOpts.map(t => `<option value="${t.id}" ${s.refId === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div>
      <div class="kv">
        <span class="k">Velocidad</span><span>${fmtSpeed(len(orb.vRel))} rel. ${esc(orb.ref.name)}</span>
        <span class="k">Periastro</span><span class="${sum.rp < refR ? 'bad' : ''}">${sum.rp < refR ? '¡TRAYECTORIA DE IMPACTO!' : fmtKm(sum.rp - refR) + ' de altitud'}</span>
        <span class="k">Apoastro</span><span>${Number.isFinite(sum.ra) ? fmtKm(sum.ra - refR) + ' de altitud' : 'escape (hiperbólica)'}</span>
        <span class="k">Excentricidad</span><span>${fmt(sum.e, 4)}</span>
        <span class="k">Período</span><span>${fmtDuration(sum.T)}</span>
        <span class="k">Marea τ</span><span class="${tau < WARP.tauMax ? 'ok' : 'bad'}">${tau.toExponential(2)} s⁻² ${tau < WARP.tauMax ? '(pliegue posible)' : '(zona de marea: no se puede formar el campo)'}</span>
        <span class="k">Posición propia</span><span>±${fmtKm(s.kb.ship.sigR)} <button data-act="fix">Fijar posición</button></span>
      </div>
      <canvas id="navmap" class="map" width="416" height="360" title="Rueda: zoom"></canvas>
      <div class="row"><button data-act="navzoom" data-v="-1">+</button><button data-act="navzoom" data-v="1">−</button><button data-act="navcenter">Centrar en ${this.nav.center === 'ref' ? 'nave' : 'referencia'}</button><span class="note">— trayectoria prevista con el modelo; ⋯ zona de marea; ○ elipse 1σ</span></div>
      ${sid === 'hr7703' && !s.ship.docked ? `<div class="row"><button data-act="tug" class="warn" ${s.flags.tugEta ? 'disabled' : ''}>${s.flags.tugEta ? 'Remolque en camino' : 'Pedir remolque a Umbral'}</button><span class="note">Si no podés llegar al puerto por tus medios.</span></div>` : ''}
      <h3>Objetivo</h3>
      <div class="row"><select data-bind="target"><option value="">(ninguno)</option>${tracks.filter(t => t.kind !== 'star').map(t => `<option value="${t.id}" ${s.targetId === t.id ? 'selected' : ''}>${esc(t.name)} ${t.status === 'observado' ? '' : '(' + t.status + ')'}</option>`).join('')}</select></div>
      <h3>Maniobra</h3>
      <div class="row"><span class="lbl">Momento</span><select data-bind="when"><option value="now" ${this.nav.when === 'now' ? 'selected' : ''}>en 2 min</option><option value="apo" ${this.nav.when === 'apo' ? 'selected' : ''}>próximo apoastro</option><option value="peri" ${this.nav.when === 'peri' ? 'selected' : ''}>próximo periastro</option><option value="min" ${this.nav.when === 'min' ? 'selected' : ''}>dentro de N min</option></select>
        ${this.nav.when === 'min' ? `<input type="number" data-bind="minutes" value="${this.nav.minutes}" min="1"> min` : ''}</div>
      <div class="row"><span class="lbl">Δv prógrado (m/s)</span><input type="number" step="1" data-bind="dvx" value="${this.nav.dv.x}"></div>
      <div class="row"><span class="lbl">Δv normal (m/s)</span><input type="number" step="1" data-bind="dvy" value="${this.nav.dv.y}"></div>
      <div class="row"><span class="lbl">Δv radial + afuera (m/s)</span><input type="number" step="1" data-bind="dvz" value="${this.nav.dv.z}"></div>
      ${node ? `<div class="box"><div class="kv">
        <span class="k">En</span><span>${fmtDuration(node.t - s.t)}</span>
        <span class="k">Encendido</span><span>${fmt(node.burn, 0)} s · ${fmtMass(node.prop)} LH₂</span>
        <span class="k">Nuevo periastro</span><span>${fmtKm(node.after.rp - refR)} alt.</span>
        <span class="k">Nuevo apoastro</span><span>${Number.isFinite(node.after.ra) ? fmtKm(node.after.ra - refR) + ' alt.' : 'escape'}</span>
        <span class="k">τ en apoastro</span><span class="${node.tauApo < WARP.tauMax ? 'ok' : 'warnc'}">${Number.isFinite(node.tauApo) ? node.tauApo.toExponential(1) : '—'}</span></div></div>` : ''}
      <div class="row"><button data-act="suggest">Sugerir: salir de la zona de marea</button><button data-act="rendezvous" ${s.targetId && s.kb.tracks.get(s.targetId)?.parent ? "" : "disabled"} title="Transferencia de dos encendidos hacia el objetivo (modelo kepleriano). Repetila de cerca para corregir.">Encuentro con el objetivo</button><button data-act="burn" class="big">Crear y ejecutar con asistente</button><button data-act="clearman">Borrar</button></div>
      <p class="note">El asistente orienta la nave al vector de maniobra y enciende el motor principal centrado en el nodo. Podés intervenir en cualquier momento (cualquier tecla de rotación toma el control).</p>`;
  }

  private maneuverTime(): number {
    const s = this.sim;
    const est = s.shipEst();
    const orb = shipOrbit(s.kb, s.ship.systemId, est.r, est.v, s.t);
    if (this.nav.when === 'now') return s.t + 120;
    if (this.nav.when === 'min') return s.t + this.nav.minutes * 60;
    if (!orb.sum.bound) return s.t + 120;
    const el = elementsFromState({ r: orb.rRel, v: orb.vRel }, orb.ref.mu, s.t);
    const n = Math.sqrt(orb.ref.mu / el.a ** 3);
    const target = this.nav.when === 'apo' ? Math.PI : 0;
    let dM = ((target - el.M0) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
    if (dM / n < 90) dM += 2 * Math.PI;
    return s.t + dM / n;
  }

  private maneuverPreview() {
    const s = this.sim;
    if (len(this.nav.dv) < 0.01 || s.ship.systemId === 'transito') return null;
    const est = s.shipEst();
    const orb = shipOrbit(s.kb, s.ship.systemId, est.r, est.v, s.t);
    const t = this.maneuverTime();
    const st = propagate({ r: orb.rRel, v: orb.vRel }, orb.ref.mu, t - s.t);
    const pro = norm(st.v), nrm = norm(cross(st.r, st.v)), rad = cross(pro, nrm);
    const dvI = add(add(scale(pro, this.nav.dv.x), scale(nrm, this.nav.dv.y)), scale(rad, this.nav.dv.z));
    const after = orbitSummary({ r: st.r, v: add(st.v, dvI) }, orb.ref.mu);
    const m0 = shipMass(s.ship);
    const prop = m0 * (1 - Math.exp(-len(this.nav.dv) / MAIN_VE));
    let tauApo = Infinity;
    if (Number.isFinite(after.ra)) {
      const refPos = s.kb.predict(orb.ref.id, t)?.r ?? v3();
      const apoDir = norm(st.r); // aproximación: apoastro opuesto al periastro
      const bodies = modelBodies(s.kb, s.ship.systemId, t);
      const x = add(refPos, scale(apoDir, after.ra * (this.nav.when === 'peri' ? -1 : 1)));
      tauApo = bodies.reduce((a, b) => a + 2 * b.mu / len(sub(x, b.p)) ** 3, 0);
    }
    return { t, after, burn: burnDuration(s.ship, len(this.nav.dv)), prop, tauApo };
  }

  private drawNav() {
    const cv = document.getElementById('navmap') as HTMLCanvasElement | null;
    if (!cv) return;
    const s = this.sim;
    const sid = s.ship.systemId;
    const ctx = cv.getContext('2d')!;
    const W = cv.width, H = cv.height;
    ctx.fillStyle = '#04070b'; ctx.fillRect(0, 0, W, H);
    const est = s.shipEst();
    const orb = shipOrbit(s.kb, sid, est.r, est.v, s.t);
    const center = this.nav.center === 'ship' ? est.r : orb.ref.p;
    const nrm = s.kb.planeNormal.get(sid) ?? v3(0, 0, 1);
    const e1 = anyPerp(nrm), e2 = cross(nrm, e1);
    // escala automática: apoastro o distancia a referencia
    const baseR = Math.max(len(orb.rRel) * 1.6, Number.isFinite(orb.sum.ra) ? orb.sum.ra * 1.2 : len(orb.rRel) * 3, 2e3);
    const scaleM = (baseR * Math.pow(2, this.nav.zoom)) / (Math.min(W, H) / 2);
    const P = (x: Vec3) => { const d = sub(x, center); return { x: W / 2 + dot(d, e1) / scaleM, y: H / 2 - dot(d, e2) / scaleM }; };
    ctx.font = '11px ui-monospace, monospace';
    // pistas del modelo
    for (const tr of s.kb.tracks.values()) {
      if (tr.systemId !== sid) continue;
      const p = s.kb.predict(tr.id, s.t);
      if (!p) continue;
      const q = P(p.r);
      const rr = Math.max(2, (tr.radius?.v ?? 0) / scaleM);
      // órbita del modelo
      if (tr.x && tr.parent) {
        const mu = s.kb.muParent(tr);
        const pp = s.kb.predict(tr.parent, s.t);
        const pr = s.kb.propagateTrack(tr, s.t);
        if (mu > 0 && pp && pr) {
          const st0 = { r: v3(pr.x[0], pr.x[1], pr.x[2]), v: v3(pr.x[3], pr.x[4], pr.x[5]) };
          const sm = orbitSummary(st0, mu);
          if (sm.bound) {
            ctx.strokeStyle = tr.status === 'observado' ? 'rgba(89,216,255,.25)' : 'rgba(182,155,255,.25)';
            ctx.beginPath();
            for (let i = 0; i <= 90; i++) { const st = propagate(st0, mu, (sm.T * i) / 90); const qq = P(add(pp.r, st.r)); if (i === 0) ctx.moveTo(qq.x, qq.y); else ctx.lineTo(qq.x, qq.y); }
            ctx.stroke();
          }
        }
      } else if (tr.inferred) {
        const pp = s.kb.predict(tr.parent!, s.t);
        if (pp) {
          const c0 = P(pp.r);
          ctx.strokeStyle = 'rgba(182,155,255,.18)'; ctx.lineWidth = Math.max(2, (tr.inferred.aSig * 2) / scaleM);
          ctx.beginPath(); ctx.arc(c0.x, c0.y, tr.inferred.a / scaleM, 0, Math.PI * 2); ctx.stroke(); ctx.lineWidth = 1;
        }
      }
      // zona de marea y esfera de influencia
      const mu = tr.kind === 'star' ? G * (s.kb.starMass.get(sid)?.v ?? 0) : G * (tr.mass?.v ?? 0);
      if (mu > 1e8) {
        const rT = Math.cbrt((2 * mu) / WARP.tauMax) / scaleM;
        if (rT > 3 && rT < 4000) { ctx.strokeStyle = 'rgba(255,90,90,.55)'; ctx.setLineDash([2, 4]); ctx.beginPath(); ctx.arc(q.x, q.y, rT, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); }
        const soi = modelSoi(s.kb, tr, s.t) / scaleM;
        if (soi > 3 && soi < 4000 && Number.isFinite(soi)) { ctx.strokeStyle = 'rgba(120,135,160,.3)'; ctx.setLineDash([6, 6]); ctx.beginPath(); ctx.arc(q.x, q.y, soi, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); }
      }
      const sig = p.sigma / scaleM;
      if (sig > 3) { ctx.strokeStyle = 'rgba(182,155,255,.6)'; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.arc(q.x, q.y, Math.min(sig, 2000), 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); }
      ctx.fillStyle = tr.kind === 'star' ? '#ffd27a' : tr.id === s.targetId ? '#ffbf4d' : tr.status === 'observado' ? '#c9d6e6' : '#b69bff';
      ctx.beginPath(); ctx.arc(q.x, q.y, Math.min(rr, 60), 0, Math.PI * 2); ctx.fill();
      if (q.x > -50 && q.x < W + 50) ctx.fillText(tr.name.split(' (')[0], q.x + Math.min(rr, 60) + 4, q.y - 4);
    }
    // trayectoria prevista (modelo), recalculada cada ~1,5 s
    if (performance.now() - this.nav.trajT > 1500) {
      this.nav.trajT = performance.now();
      const horizon = orb.sum.bound ? Math.min(orb.sum.T * 1.05, 40 * DAY) : 10 * DAY;
      this.nav.traj = predictTrajectory(s.kb, sid, est.r, est.v, s.t, Math.max(horizon, 600), s.maneuvers, { samples: 240 });
    }
    const tj = this.nav.traj;
    if (tj) {
      ctx.strokeStyle = '#6fe39a'; ctx.beginPath();
      tj.pts.forEach((pt, i) => { const q = P(pt.r); if (i === 0) ctx.moveTo(q.x, q.y); else ctx.lineTo(q.x, q.y); });
      ctx.stroke();
      for (const ev of tj.events) {
        const q = P(ev.r);
        ctx.fillStyle = ev.kind === 'impacto' ? '#ff5a5a' : ev.kind === 'maniobra' ? '#ffbf4d' : '#6fe39a';
        ctx.fillRect(q.x - 3, q.y - 3, 6, 6);
        if (ev.kind !== 'periapsis') ctx.fillText(ev.text, q.x + 6, q.y + 12);
      }
    }
    const qs = P(est.r);
    ctx.strokeStyle = '#6fe39a'; ctx.beginPath(); ctx.moveTo(qs.x, qs.y - 6); ctx.lineTo(qs.x + 5, qs.y + 5); ctx.lineTo(qs.x - 5, qs.y + 5); ctx.closePath(); ctx.stroke();
    const ss = s.kb.ship.sigR / scaleM;
    if (ss > 3) { ctx.strokeStyle = 'rgba(111,227,154,.5)'; ctx.beginPath(); ctx.arc(qs.x, qs.y, Math.min(ss, 2000), 0, Math.PI * 2); ctx.stroke(); }
    ctx.fillStyle = '#7187a1';
    ctx.fillText(`escala: ${fmtKm(scaleM * 100)} / 100 px · plano del sistema según el modelo`, 8, H - 8);
  }

  // ── PLIEGUE ────────────────────────────────────────────────────────────────
  private solveWarpNow(force = false) {
    const s = this.sim;
    if (s.ship.systemId === 'transito') return;
    const key = JSON.stringify([this.wp.dest, this.wp.center, this.wp.az, this.wp.el, this.wp.vEff, this.wp.reserve, this.wp.alt]);
    if (!force && key === this.wp.key && performance.now() - this.wp.solT < 2500) return;
    this.wp.key = key; this.wp.solT = performance.now();
    const est = s.shipEst();
    const from = s.navInfo(s.ship.systemId), dest = s.navInfo(this.wp.dest);
    const cp = s.kb.predict(this.wp.center, s.t);
    if (!s.kb.tracks.has(this.wp.center) || !cp) { this.wp.sol = null; return; }
    const nrm = s.kb.planeNormal.get(this.wp.dest) ?? v3(0, 0, 1);
    const dir = localDir(cp.r, this.wp.az, this.wp.el, nrm);
    this.wp.sol = solveWarp(s.kb, from, est.r, est.v, s.t, dest, this.wp.center, dir, this.wp.vEff, shipMass(s.ship), this.wp.reserve);
    if (this.wp.alt) {
      const dir2 = localDir(cp.r, this.wp.az + 180, this.wp.el, nrm);
      this.wp.alts = solveWarp(s.kb, from, est.r, est.v, s.t, dest, this.wp.center, dir2, this.wp.vEff, shipMass(s.ship), false);
    } else this.wp.alts = null;
  }

  private warpHtml(): string {
    const s = this.sim;
    const tr = s.warp.transit;
    if (s.warp.phase === 'transit' && tr) {
      const prog = transitProgress(tr, s.t);
      const tens = s.flags.tensionDPhi !== undefined && s.t >= tr.tStart + (tr.tArrive - tr.tStart) * (1 - WARP.tensionSensingFrac);
      return `<h3>Tránsito</h3>
        <div class="kv"><span class="k">Destino</span><span>${esc(s.u.sys(tr.plan.destSystem).def.name)}${tr.usingAlt ? ' (salida alternativa)' : ''}</span>
        <span class="k">Velocidad efectiva</span><span>${fmt(tr.plan.vEffC, 0)} c <span class="tag ficcion">ficción</span></span>
        <span class="k">Progreso</span><span>${fmt(prog * 100, 1)} %${tr.aborted ? ' — ABORTANDO' : ''}</span>
        <span class="k">Llegada</span><span>${fmtDuration(tr.aborted ? (tr.tAbort! - tr.tStart) - (s.t - tr.tAbort!) : tr.tArrive - s.t)}</span>
        <span class="k">Sostén del campo</span><span>${fmtPower(holdPower(tr.plan.vEffC))}</span>
        <span class="k">Anillo</span><span>${fmt(s.ship.tRing, 0)} K / ${WARP.ringFailT} K (colapso)</span>
        <span class="k">Dispersión prevista</span><span>±${fmtKm(tr.sigma)}</span></div>
        <div class="prog" style="margin:8px 0"><i style="width:${(prog * 100).toFixed(1)}%"></i></div>
        ${tens ? `<div class="box alarm"><b>Sensor de tensión</b> <span class="tag ficcion">ficción</span><br>ΔΦ en la salida respecto de la partida: <b>${fmt(Number(s.flags.tensionDPhi) / 1e6, 2)} MJ/kg</b> (tolerancia ±${WARP.phiTolerance / 1e6} MJ/kg).<br>
          τ en la salida: ${Number(s.flags.tensionTau).toExponential(1)} s⁻² ${Number(s.flags.tensionTau) > WARP.tauMax ? '<b class="bad">¡ZONA DE MAREA!</b>' : ''}<br>
          <span class="note">Una ΔΦ grande significa que el modelo del destino está mal: la salida se deslizará a lo largo del gradiente hasta el nivel de partida.</span></div>` : '<p class="note">El sensor de tensión se activa en el último 15 % del tramo.</p>'}
        <div class="row"><button data-act="abort" class="danger" ${tr.aborted ? 'disabled' : ''}>ABORTAR (${WARP.formationEnergy / 1e9} GJ)</button>
        <button data-act="altexit" class="warn" ${!tr.plan.altExit || tr.usingAlt ? 'disabled' : ''}>Salida alternativa (${WARP.altExitEnergy / 1e9} GJ)</button></div>
        <p class="note">Acumulador: ${fmtEnergy(s.ship.accumulator)}. Dentro de la burbuja no hay maniobras: la trayectoria es recta en el Marco de Tránsito.</p>`;
    }
    this.solveWarpNow();
    const sol = this.wp.sol;
    const systems = [...s.u.systems.values()];
    const centers = [...s.kb.tracks.values()].filter(t => t.systemId === this.wp.dest && (t.kind === 'star' || t.kind === 'planet' || (t.mass && t.mass.v > 1e20)));
    const bl = s.warpBlockers();
    const forming = s.warp.phase === 'forming';
    const destTr = s.kb.tracks.get(this.wp.dest);
    return `<h3>Destino</h3>
      <div class="row"><span class="lbl">Sistema</span><select data-bind="wdest">${systems.map(x => `<option value="${x.def.id}" ${this.wp.dest === x.def.id ? 'selected' : ''}>${esc(x.def.name)} (${esc(x.def.catalogId)})</option>`).join('')}</select></div>
      ${destTr ? `<p class="note">Último dato de ${esc(destTr.name)}: luz emitida hace ${ageTxt(s.t - destTr.lastEmit)}.</p>` : ''}
      <div class="row"><span class="lbl">Salir cerca de</span><select data-bind="wcenter">${centers.map(t => `<option value="${t.id}" ${this.wp.center === t.id ? 'selected' : ''}>${esc(t.name)} (${t.status})</option>`).join('')}</select></div>
      <div class="row"><span class="lbl">Acimut ${fmt(this.wp.az, 0)}°</span><input type="range" min="0" max="359" step="1" data-bind="waz" value="${this.wp.az}"></div>
      <div class="row"><span class="lbl">Elevación ${fmt(this.wp.el, 0)}°</span><input type="range" min="-80" max="80" step="1" data-bind="wel" value="${this.wp.el}"></div>
      <p class="note">0° = del lado opuesto a la estrella (noche); 90°/270° = terminadores; 180° = hacia la estrella. La distancia la fija el nivel isopotencial.</p>
      <div class="row"><span class="lbl">Velocidad efectiva ${fmt(this.wp.vEff, 0)} c</span><input type="range" min="${WARP.vMinC}" max="${WARP.vMaxC}" step="10" data-bind="wveff" value="${this.wp.vEff}"></div>
      <div class="row"><label><input type="checkbox" data-bind="wres" ${this.wp.reserve ? 'checked' : ''}> Reservar energía para abortar</label> <label><input type="checkbox" data-bind="walt" ${this.wp.alt ? 'checked' : ''}> Salida alternativa (lado opuesto)</label></div>
      <canvas id="warpmap" class="map" width="416" height="300" title="Rueda: zoom"></canvas>
      <p class="note">Curva violeta: superficie isopotencial de tu nivel actual según el modelo. Rojo punteado: zonas de marea. Bandas: regiones inferidas.</p>
      ${sol ? `<h3>Solución ${sol.ok ? '<span class="ok">válida</span>' : '<span class="bad">con problemas</span>'}</h3>
      <div class="kv">
        <span class="k">Nivel de partida Φ</span><span>${fmt(sol.phiEntry / 1e6, 3)} MJ/kg</span>
        <span class="k">Distancia</span><span>${sol.distance > 0.01 * LY ? fmt(sol.distance / LY, 3) + ' ly' : fmtKm(sol.distance)}</span>
        <span class="k">Tránsito</span><span>${fmtDuration(sol.tTransit)} (+90 s de formación)</span>
        <span class="k">Llegada (MT)</span><span>${fmtDate(sol.tArrive)}</span>
        <span class="k">Referencia al llegar</span><span>${esc(sol.refName)}</span>
        <span class="k">Velocidad al llegar</span><span>${fmtSpeed(len(sol.vRel))} rel. ${esc(sol.refName)} (se conserva)</span>
        <span class="k">Órbita al llegar</span><span>${sol.orbit ? `peri ${fmtKm(sol.orbit.rp)} · ${Number.isFinite(sol.orbit.ra) ? 'apo ' + fmtKm(sol.orbit.ra) : 'escape'}` : '—'}</span>
        <span class="k">τ en la salida</span><span class="${sol.tauExit < WARP.tauMax ? 'ok' : 'bad'}">${sol.tauExit.toExponential(1)} s⁻²</span>
        <span class="k">Dispersión del campo</span><span>±${fmtKm(sol.sigmaDisp)}</span>
        <span class="k">Error del modelo</span><span class="${sol.sigmaModel > 5e8 ? 'warnc' : ''}">±${fmtKm(sol.sigmaModel)}</span>
        <span class="k">Energía requerida</span><span class="${sol.energy > s.ship.accumulator ? 'bad' : ''}">${fmtEnergy(sol.energy)} (acumulador ${fmtEnergy(s.ship.accumulator)})</span>
        <span class="k">Potencia de sostén</span><span>${fmtPower(sol.holdP)}${sol.holdP > 420_000 ? ' <span class="warnc">(supera la generación: usa acumulador)</span>' : ''}</span>
        <span class="k">Calor de sostén</span><span>${fmtEnergy(sol.heatEstimate)} al circuito primario (+${fmtEnergy(WARP.formationEnergy * WARP.formationHeatFrac + WARP.exitHeat)} al anillo)</span>
      </div>
      ${sol.problems.length ? `<div class="box alarm">${sol.problems.map(esc).join('<br>')}</div>` : ''}
      ${sol.warnings.length ? `<div class="box"><span class="warnc">${sol.warnings.map(esc).join('<br>')}</span></div>` : ''}
      ${this.wp.alts ? `<p class="note">Alternativa (lado opuesto): ${this.wp.alts.ok ? 'válida' : 'con problemas'}, ±${fmtKm(this.wp.alts.sigmaTotal)}.</p>` : ''}` : '<p class="note">Sin solución.</p>'}
      <div class="row"><button data-act="loadplan" class="big" ${sol && sol.ok ? '' : 'disabled'}>CARGAR PLAN</button>
      <button data-act="form" class="big ${bl.length ? '' : 'on'}" ${forming ? 'disabled' : ''}>${forming ? 'FORMANDO…' : 'FORMAR CAMPO'}</button></div>
      ${bl.length ? `<div class="box"><b>Condiciones pendientes</b><br>${bl.map(esc).join('<br>')}</div>` : '<p class="ok">Todas las condiciones de formación se cumplen.</p>'}
      <p class="note">Reglas del motor (ficción): sólo une puntos de igual potencial; conserva tu velocidad relativa al cuerpo de referencia; no se forma si τ ≥ 10⁻¹⁰ s⁻²; no hay maniobras dentro de la burbuja.</p>`;
  }

  private drawWarpMap() {
    const cv = document.getElementById('warpmap') as HTMLCanvasElement | null;
    if (!cv) return;
    const s = this.sim;
    const ctx = cv.getContext('2d')!;
    const W = cv.width, H = cv.height;
    ctx.fillStyle = '#04070b'; ctx.fillRect(0, 0, W, H);
    const sol = this.wp.sol;
    const sid = this.wp.dest;
    const t = sol?.tArrive ?? s.t;
    const cp = s.kb.predict(this.wp.center, t);
    if (!cp) return;
    const nrm = s.kb.planeNormal.get(sid) ?? v3(0, 0, 1);
    const e1 = anyPerp(nrm), e2 = cross(nrm, e1);
    const centerTr = s.kb.tracks.get(this.wp.center)!;
    const base = centerTr.kind === 'star' ? (sol ? len(sol.exit) * 1.4 : AU) : 8e9;
    const scaleM = (base * Math.pow(2, this.wp.zoom)) / (Math.min(W, H) / 2);
    const P = (x: Vec3) => { const d = sub(x, cp.r); return { x: W / 2 + dot(d, e1) / scaleM, y: H / 2 - dot(d, e2) / scaleM }; };
    const bodies = modelBodies(s.kb, sid, t);
    const info = s.navInfo(sid);
    // superficie isopotencial (marching squares sobre el plano supuesto)
    if (sol) {
      const N = 70;
      const grid: number[] = [];
      for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
        const x = add(cp.r, add(scale(e1, ((i / N) * W - W / 2) * scaleM), scale(e2, -((j / N) * H - H / 2) * scaleM)));
        grid.push(modelPhi(s.kb, info, x, t, bodies) - sol.phiEntry);
      }
      ctx.strokeStyle = 'rgba(182,155,255,.9)'; ctx.lineWidth = 1.5;
      ctx.beginPath();
      const gx = (i: number) => (i / N) * W, gy = (j: number) => (j / N) * H;
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const a = grid[j * (N + 1) + i], b = grid[j * (N + 1) + i + 1], c = grid[(j + 1) * (N + 1) + i + 1], d = grid[(j + 1) * (N + 1) + i];
        const pts: [number, number][] = [];
        if ((a > 0) !== (b > 0)) pts.push([gx(i + a / (a - b)), gy(j)]);
        if ((b > 0) !== (c > 0)) pts.push([gx(i + 1), gy(j + b / (b - c))]);
        if ((d > 0) !== (c > 0)) pts.push([gx(i + d / (d - c)), gy(j + 1)]);
        if ((a > 0) !== (d > 0)) pts.push([gx(i), gy(j + a / (a - d))]);
        if (pts.length >= 2) { ctx.moveTo(pts[0][0], pts[0][1]); ctx.lineTo(pts[1][0], pts[1][1]); }
      }
      ctx.stroke(); ctx.lineWidth = 1;
    }
    ctx.font = '11px ui-monospace, monospace';
    for (const tr of s.kb.tracks.values()) {
      if (tr.systemId !== sid) continue;
      const p = s.kb.predict(tr.id, t);
      if (!p) continue;
      const q = P(p.r);
      const mu = tr.kind === 'star' ? G * (s.kb.starMass.get(sid)?.v ?? 0) : G * (tr.mass?.v ?? 0);
      if (mu > 1e8) { const rT = Math.cbrt(2 * mu / WARP.tauMax) / scaleM; if (rT > 2) { ctx.strokeStyle = 'rgba(255,90,90,.6)'; ctx.setLineDash([2, 4]); ctx.beginPath(); ctx.arc(q.x, q.y, Math.min(rT, 3000), 0, 7); ctx.stroke(); ctx.setLineDash([]); } }
      if (tr.inferred && tr.parent) {
        const pp = s.kb.predict(tr.parent, t)!;
        const c0 = P(pp.r);
        const inf = tr.inferred;
        const lon = inf.lon0 + inf.n * (t - inf.epoch);
        const ls = Math.min(Math.PI, Math.hypot(inf.lonSig, inf.nSig * (t - inf.epoch)));
        ctx.strokeStyle = 'rgba(182,155,255,.25)'; ctx.lineWidth = Math.max(3, inf.aSig * 2 / scaleM);
        ctx.beginPath(); ctx.arc(c0.x, c0.y, inf.a / scaleM, -(lon + ls), -(lon - ls), false); ctx.stroke(); ctx.lineWidth = 1;
      }
      const sig = p.sigma / scaleM;
      if (sig > 3) { ctx.strokeStyle = 'rgba(182,155,255,.5)'; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.arc(q.x, q.y, Math.min(sig, 3000), 0, 7); ctx.stroke(); ctx.setLineDash([]); }
      ctx.fillStyle = tr.kind === 'star' ? '#ffd27a' : '#c9d6e6';
      ctx.beginPath(); ctx.arc(q.x, q.y, tr.kind === 'star' ? 5 : 3, 0, 7); ctx.fill();
      ctx.fillText(tr.name.split(' (')[0], q.x + 6, q.y - 4);
    }
    if (sol) {
      const q = P(sol.exit);
      ctx.strokeStyle = sol.ok ? '#6fe39a' : '#ff5a5a';
      ctx.beginPath(); ctx.moveTo(q.x - 6, q.y - 6); ctx.lineTo(q.x + 6, q.y + 6); ctx.moveTo(q.x + 6, q.y - 6); ctx.lineTo(q.x - 6, q.y + 6); ctx.stroke();
      const sr = sol.sigmaTotal / scaleM;
      if (sr > 2) { ctx.beginPath(); ctx.arc(q.x, q.y, Math.min(sr, 3000), 0, 7); ctx.stroke(); }
      ctx.fillStyle = sol.ok ? '#6fe39a' : '#ff5a5a';
      ctx.fillText('salida', q.x + 8, q.y + 12);
      if (sol.orbit && len(sol.vRel) > 1) { const d = norm(sol.vRel); ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(q.x + dot(d, e1) * 30, q.y - dot(d, e2) * 30); ctx.stroke(); }
    }
    if (this.wp.alts?.ok) { const q = P(this.wp.alts.exit); ctx.strokeStyle = '#ffbf4d'; ctx.strokeRect(q.x - 4, q.y - 4, 8, 8); }
    ctx.fillStyle = '#7187a1';
    ctx.fillText(`escala ${fmtKm(scaleM * 100)}/100 px · llegada ${fmtDate(t)}`, 8, H - 8);
  }

  // ── CIENCIA ────────────────────────────────────────────────────────────────
  private sciHtml(): string {
    const s = this.sim;
    const sid = s.ship.systemId;
    const tracks = [...s.kb.tracks.values()].filter(t => t.systemId === sid && t.kind !== 'star');
    const tr = s.targetId ? s.kb.tracks.get(s.targetId) : null;
    const p = tr ? s.kb.predict(tr.id, s.t) : null;
    const est = s.shipEst();
    const instBtns = (Object.keys(INSTRUMENTS) as InstrumentId[]).map(id => {
      const on = s.ship.instruments[id];
      const extra = id === 'ir' && on ? ` ${s.ship.irCool < 1 ? '(enfriando ' + fmt(s.ship.irCool * 100, 0) + ' %)' : '(listo)'}` : '';
      return `<button data-act="inst" data-v="${id}" class="${on ? 'on' : ''}" title="${esc(INSTRUMENTS[id].desc)}">${esc(INSTRUMENTS[id].name.split(' ')[0])} · ${fmtPower(INSTRUMENT_POWER[id])}${extra}</button>`;
    }).join('');
    const sb = s.science;
    const hyp = sb.hypotheses.map(h => `<div class="hyp ${h.status.split(' ')[0]}"><b>${h.id} · ${esc(h.title)}</b> — <span class="${h.status === 'descartada' ? 'bad' : h.status.includes('apoyada') ? 'ok' : h.status === 'debilitada' ? 'warnc' : 'dim'}">${h.status}</span><br><span class="note">${esc(h.claim)}</span>${s.settings.assisted ? `<br><span class="note">Predicción: ${esc(h.prediction)}</span>` : ''}</div>`).join('');
    const ev = sb.evidence.map(e => `<div class="ev">• <b>${esc(e.instrument)}</b>: ${esc(e.text)}</div>`).join('') || '<p class="note">Todavía no hay evidencia.</p>';
    const env = s.ship.tel;
    return `<h3>Instrumentos (fijos al casco: apuntá la nave)</h3><div class="ap">${instBtns}</div>
      <h3>Objetivo</h3>
      <div class="row"><select data-bind="target"><option value="">(ninguno)</option>${tracks.map(t => `<option value="${t.id}" ${s.targetId === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select><button data-act="pointtarget">Apuntar</button></div>
      ${tr ? `<div class="box"><div class="kv">
        <span class="k">Estado</span><span>${tag(tr.status)} ${tr.nObs} obs.</span>
        <span class="k">Procedencia</span><span>${esc(tr.provenance)}</span>
        ${p ? `<span class="k">Distancia</span><span>${fmtKm(len(sub(p.r, est.r)))} (luz: ${fmtDuration(len(sub(p.r, est.r)) / C)})</span>
        <span class="k">Incertidumbre 1σ</span><span>${fmtKm(p.sigma)} (a lo largo ${fmtKm(p.sigAlong)})</span>` : ''}
        <span class="k">Último dato emitido</span><span>hace ${ageTxt(s.t - tr.lastEmit)}</span>
        ${tr.radius ? `<span class="k">Radio</span><span>${fmtKm(tr.radius.v)} ± ${fmtKm(tr.radius.s)}</span>` : ''}
        ${tr.mass ? `<span class="k">Masa</span><span>${tr.mass.v.toExponential(2)} ± ${tr.mass.s.toExponential(1)} kg</span>` : ''}
        ${tr.kind === 'moon' ? `<span class="k">σ relativa a ${esc(s.kb.tracks.get(tr.parent!)?.name ?? '')}</span><span>${fmtKm(s.kb.relSigma(tr.id, s.t))}</span>` : ''}
        ${tr.kind === 'moon' ? `<span class="k">Próximo eclipse (modelo)</span><span>${this.eclipseText(tr.id)}</span>` : ''}
      </div>${tr.facts.map(f => `<div class="note">${esc(f.label)}: <span style="color:var(--ink)">${esc(f.value)}</span>${tag(f.source)}${f.note ? ' — ' + esc(f.note) : ''}</div>`).join('')}</div>` : ''}
      <h3>Observación</h3>
      <div class="row"><select data-bind="sinst">${(['cam', 'ir', 'spec', 'radar', 'lidar'] as InstrumentId[]).map(i => `<option value="${i}" ${this.sci.inst === i ? 'selected' : ''}>${esc(INSTRUMENTS[i].name)}</option>`).join('')}</select>
        <select data-bind="sdur">${[10, 60, 300, 1200, 3600, 6 * 3600, 12 * 3600].map(d => `<option value="${d}" ${this.sci.dur === d ? 'selected' : ''}>${fmtDuration(d)}</option>`).join('')}</select>
        <select data-bind="smode"><option value="medir" ${this.sci.mode === 'medir' ? 'selected' : ''}>medir</option><option value="barrido" ${this.sci.mode === 'barrido' ? 'selected' : ''}>barrido (región incierta)</option><option value="seguir" ${this.sci.mode === 'seguir' ? 'selected' : ''}>seguimiento (cámara+radar c/20 min)</option></select>
        <button data-act="observe" class="big">Observar</button></div>
      ${s.obs ? `<div class="box">${esc(INSTRUMENTS[s.obs.inst].name)} → ${esc(s.kb.tracks.get(s.obs.targetId)?.name ?? '')}: ${esc(s.obs.status)} <button data-act="cancelobs">Cancelar</button></div>` : ''}
      <p class="note">${esc(INSTRUMENTS[this.sci.inst].desc)} Campo ${INSTRUMENTS[this.sci.inst].fovDeg}°.</p>
      <h3>Sondas y dron</h3>
      <div class="row"><button data-act="probe" ${s.ship.probes > 0 && tr ? '' : 'disabled'}>Lanzar sonda de muestreo (${s.ship.probes})</button>
      <button data-act="capture" ${s.targetId === 'petrel' && s.ship.drone === 'bay' && !s.petrelRecovered ? '' : 'disabled'}>Capturar la Petrel con el dron</button></div>
      ${s.probes.filter(pf => pf.stage !== 'hecho').map(pf => `<div class="note">Sonda → ${esc(s.kb.tracks.get(pf.targetId)?.name ?? '')}: ${pf.stage === 'vuelo' ? 'llega en ' + fmtDuration(pf.tArrive - s.t) : 'datos llegando a velocidad luz'}</div>`).join('')}
      <h3>In situ</h3>
      <div class="kv"><span class="k">Campo magnético</span><span>${fmt(len(env.bField) * 1e9, 1)} nT</span>
      <span class="k">Polvo</span><span>${env.dustFlux > 0 ? env.dustFlux.toExponential(1) + ' /m²/s' : 'nada detectable'}</span>
      <span class="k">Partículas</span><span>${fmt(env.particleRate, 0)} cuentas/s <button data-act="sonify">${'sonificación'}</button></span></div>
      <h3>Investigación: ${esc(sb.subject)}</h3>${hyp}
      <h3>Evidencia (${sb.evidence.length}) · valor ${fmt(sb.dataValue, 0)}</h3>${ev}
      ${sb.notes.slice(-3).map(n => `<div class="note">${esc(n)}</div>`).join('')}`;
  }

  /** Próximo eclipse de una luna por su planeta, según el MODELO (muestreo cada 5 min, 3 días). */
  private eclipseCache = { id: '', t: -1e9, text: '' };
  private eclipseText(id: string): string {
    const s = this.sim;
    if (this.eclipseCache.id === id && Math.abs(s.t - this.eclipseCache.t) < 600) return this.eclipseCache.text;
    const tr = s.kb.tracks.get(id)!;
    const par = s.kb.tracks.get(tr.parent!);
    const R = par?.radius?.v ?? 0;
    let start = -1, end = -1;
    for (let k = 0; k < 864 && end < 0; k++) {
      const t = s.t + k * 300;
      const m = s.kb.predict(id, t), p = s.kb.predict(tr.parent!, t);
      if (!m || !p) break;
      const u = norm(p.r), d = sub(m.r, p.r);
      const al = dot(d, u);
      const ecl = al > 0 && len(sub(d, scale(u, al))) < R;
      if (ecl && start < 0) start = t;
      if (!ecl && start >= 0) end = t;
    }
    const sig = s.kb.relSigma(id, s.t);
    const txt = start < 0 ? 'ninguno en 3 días' : start <= s.t ? `en curso (termina en ${fmtDuration(end - s.t)})` : `en ${fmtDuration(start - s.t)}, dura ${fmtDuration(end - start)}`;
    this.eclipseCache = { id, t: s.t, text: `${txt}${sig > 2e4 ? ' (incierto: refiná la órbita)' : ''}` };
    return this.eclipseCache.text;
  }

  // ── SIS ────────────────────────────────────────────────────────────────────
  private sysHtml(): string {
    const s = this.sim.ship;
    const comps = Object.values(s.components).map(c => `<div class="comp"><span>${esc(c.name)}${c.note ? `<br><span class="note">${esc(c.note)}</span>` : ''}</span>${bar(c.health, c.status === 'ok' ? 'var(--green)' : c.status === 'degradado' ? 'var(--amber)' : 'var(--red)')}
      <span class="${c.status === 'ok' ? 'ok' : c.status === 'degradado' ? 'warnc' : 'bad'}">${c.status}${c.id.startsWith('rad_') && c.status === 'falla' ? ` <button data-act="isolate" data-v="${c.id}">aislar</button>` : ''}${(c.status === 'falla' || c.status === 'aislado') && c.id.startsWith('rad_p') || (c.status === 'falla' || c.status === 'aislado') && c.id.startsWith('rad_s') ? ` <button data-act="repair" data-v="${c.id}" ${s.drone === 'bay' ? '' : 'disabled'}>reparar (dron)</button>` : ''}</span></div>`).join('');
    const t = s.tel;
    return `<h3>Energía y potencia</h3>
      <div class="row"><span class="lbl">Reactor ${fmt(s.reactorSet * 100, 0)} %</span><input type="range" min="0" max="1" step="0.01" data-bind="reactor" value="${s.reactorSet}"></div>
      <div class="row"><span class="lbl">Carga acumulador ${fmtPower(s.accChargeSet)}</span><input type="range" min="0" max="${SHIP.accumulator.maxCharge}" step="10000" data-bind="accset" value="${s.accChargeSet}"></div>
      <div class="kv"><span class="k">Generación</span><span>${fmtPower(t.powerGen)} eléctricos (${fmtPower(t.powerGen / 0.25)} térmicos)</span>
      <span class="k">Consumo</span><span>${fmtPower(t.powerLoad)}</span>
      <span class="k">Batería</span><span>${fmtEnergy(s.battery)} / ${fmtEnergy(SHIP.battery.capacity)}</span>
      <span class="k">Acumulador</span><span>${fmtEnergy(s.accumulator)} / ${fmtEnergy(SHIP.accumulator.capacity)}${s.accChargeSet > 0 && s.accumulator < SHIP.accumulator.capacity ? ` · lleno en ${fmtDuration((SHIP.accumulator.capacity - s.accumulator) / Math.max(1, s.accChargeSet * 0.92))}` : ''}</span></div>
      <p class="note">Energía (J) ≠ potencia (W): el reactor limita lo sostenible; batería y acumulador permiten picos. Todo watt consumido termina como calor.</p>
      <h3>Térmico</h3>
      <div class="row"><button data-act="raddeploy" class="${s.radDeployed ? 'on' : ''}">${s.radDeployed ? 'Radiadores desplegados' : 'Desplegar radiadores'}</button></div>
      <div class="kv"><span class="k">Primario</span><span>${fmt(s.tPrimary, 0)} K · entra ${fmtPower(t.heatPrimaryIn)} · sale ${fmtPower(t.heatPrimaryOut)}</span>
      <span class="k">Anillo</span><span>${fmt(s.tRing, 1)} K (formación < ${WARP.ringFormMaxT} K)</span>
      <span class="k">Cabina</span><span>${fmt(s.tCabin, 1)} K · entra ${fmtPower(t.heatCabinIn)} · sale ${fmtPower(t.heatCabinOut)}</span>
      <span class="k">Área de radiadores</span><span>${fmt(t.radArea, 1)} m² (2 caras)</span>
      <span class="k">Refrigerante</span><span>babor ${fmt(s.coolant.port * 100, 0)} % · estribor ${fmt(s.coolant.stbd * 100, 0)} % · reserva ${fmt(s.coolantReserve * 100, 0)} %</span>
      <span class="k">Irradiancia estelar</span><span>${fmt(t.irradiance, 1)} W/m² ${t.illuminated < 0.5 ? '(en sombra)' : ''}</span></div>
      <p class="note">Radiadores de canto a la estrella absorben menos. En eclipse rechazan más.</p>
      <h3>Propulsante</h3>
      <div class="kv"><span class="k">LH₂</span><span>${fmtMass(s.lh2)} · fuga térmica ${fmtPower(t.tankHeat)}</span>
      <span class="k">Ebullición acumulada</span><span>${fmtMass(s.boiloff)}</span>
      <span class="k">Hidracina</span><span>${fmt(s.n2h4, 1)} kg</span>
      <span class="k">Masa total</span><span>${fmtMass(shipMass(s))}${s.cargo ? ` (carga ${fmtMass(s.cargo)})` : ''}</span></div>
      <div class="row"><button data-act="cryo" class="${s.cryo ? 'on' : ''}">Criocooler ${s.cryo ? 'encendido (22 kW)' : 'apagado'}</button></div>
      <h3>Tripulación</h3>
      <div class="row"><button data-act="shelter" class="${s.shelter ? 'on' : ''}">${s.shelter ? 'En el refugio (×0,25)' : 'Ir al refugio de tormentas'}</button></div>
      <div class="kv"><span class="k">Dosis</span><span>${fmt(s.dose * 1e3, 2)} mSv (límite de misión 250 mSv)</span><span class="k">Suministros</span><span>${fmt(s.supplies, 1)} días</span></div>
      <h3>Componentes</h3>${comps}
      <p class="note">Dron: ${s.drone === 'bay' ? 'en la bahía' : s.drone === 'out' ? 'afuera' : 'perdido'}.</p>`;
  }

  // ── GALAXIA ────────────────────────────────────────────────────────────────
  private galHtml(): string {
    const cat = this.sim.u.catalog;
    return `<h3>Espacio profundo (modelo galáctico de Imperial)</h3>
      <canvas id="galmap" class="map" width="416" height="400" title="Arrastrar: rotar · rueda: radio"></canvas>
      <p class="note">Estrellas reales a ${fmt(this.gal.radius, 0)} ly de tu posición. Cada una se ve como era cuando partió su luz: la etiqueta indica su antigüedad. Línea cian: corredor de exploración.</p>
      <div class="note">${cat ? esc(cat.provenance.source) + '<br>' + esc(cat.provenance.method) : 'Catálogo no cargado.'}</div>`;
  }

  private drawGalaxy() {
    const cv = document.getElementById('galmap') as HTMLCanvasElement | null;
    if (!cv || !this.sim.u.catalog) return;
    const s = this.sim;
    const ctx = cv.getContext('2d')!;
    const W = cv.width, H = cv.height;
    ctx.fillStyle = '#03050a'; ctx.fillRect(0, 0, W, H);
    const sid = s.ship.systemId === 'transito' ? s.warp.transit!.fromSystem : s.ship.systemId;
    const here = s.u.sys(sid).def.galPos;
    const cy = Math.cos(this.gal.yaw), sy = Math.sin(this.gal.yaw), cp = Math.cos(this.gal.pitch), sp = Math.sin(this.gal.pitch);
    const R = this.gal.radius;
    const scl = (Math.min(W, H) / 2 - 20) / R;
    const proj = (p: [number, number, number]) => {
      const x = p[0] - here.x, y = p[1] - here.y, z = p[2] - here.z;
      const x1 = x * cy - y * sy, y1 = x * sy + y * cy;
      const y2 = y1 * cp - z * sp, z2 = y1 * sp + z * cp;
      return { x: W / 2 + x1 * scl, y: H / 2 - z2 * scl, depth: y2, d: Math.hypot(x, y, z) };
    };
    // anillos de distancia y plano galáctico
    ctx.strokeStyle = 'rgba(60,80,110,.35)';
    for (const r of [5, 10, 20, 50, 100]) if (r <= R) { ctx.beginPath(); for (let i = 0; i <= 64; i++) { const a = (i / 64) * Math.PI * 2; const q = proj([here.x + r * Math.cos(a), here.y + r * Math.sin(a), here.z]); if (i === 0) ctx.moveTo(q.x, q.y); else ctx.lineTo(q.x, q.y); } ctx.stroke(); }
    const gc = proj([here.x + R * 0.9, here.y, here.z]);
    ctx.fillStyle = 'rgba(255,200,120,.6)'; ctx.font = '10px ui-monospace, monospace'; ctx.fillText('→ centro galáctico', gc.x - 40, gc.y - 6);
    const cat = s.u.catalog!;
    const stars = cat.stars.map(st => ({ st, q: proj(st.p) })).filter(o => o.q.d <= R).sort((a, b) => b.q.depth - a.q.depth);
    for (const { st, q } of stars) {
      const sp2 = stellarFromSpectral(st.spec);
      const [r, g, b] = blackbodyRGB(sp2.teff);
      const special = st.id === 'hd-191408' || st.id === 'hd-191849' || st.id === 'sol';
      ctx.fillStyle = `rgb(${r * 255 | 0},${g * 255 | 0},${b * 255 | 0})`;
      const rad = special ? 3.5 : Math.max(0.8, 2.4 - q.d / R * 1.6);
      ctx.beginPath(); ctx.arc(q.x, q.y, rad, 0, 7); ctx.fill();
      if (special || (q.d < R * 0.35 && R < 30)) {
        ctx.fillStyle = special ? '#eef6ff' : 'rgba(150,170,195,.8)';
        const name = st.id === 'hd-191408' ? 'HR 7703 · Umbral' : st.id === 'hd-191849' ? 'GJ 784' : st.name;
        ctx.fillText(`${name}${q.d > 0.05 ? ` · luz de hace ${fmt(q.d, 1)} a` : ' · aquí'}`, q.x + 5, q.y - 4);
      }
    }
    const a = cat.stars.find(x => x.id === "hd-191408"), b = cat.stars.find(x => x.id === "hd-191849");
    if (a && b) {
      const qa = proj(a.p), qb = proj(b.p);
      ctx.strokeStyle = s.mission.done.return !== undefined ? '#59d8ff' : 'rgba(89,216,255,.4)'; ctx.setLineDash(s.mission.done.return !== undefined ? [] : [5, 5]);
      ctx.beginPath(); ctx.moveTo(qa.x, qa.y); ctx.lineTo(qb.x, qb.y); ctx.stroke(); ctx.setLineDash([]);
    }
    // recuadro: ubicación en la Vía Láctea (brazos esquemáticos)
    const ix = W - 96, iy = 72, ir = 60;
    ctx.fillStyle = 'rgba(5,8,14,.85)'; ctx.fillRect(ix - ir - 6, iy - ir - 6, 2 * ir + 12, 2 * ir + 22);
    ctx.strokeStyle = 'rgba(180,190,220,.25)';
    for (let arm = 0; arm < 4; arm++) { ctx.beginPath(); for (let i = 0; i < 60; i++) { const rr = 6 + i; const th = arm * Math.PI / 2 + Math.log(rr / 6) * 2.4; const x = ix + rr * Math.cos(th) * ir / 66, y = iy + rr * Math.sin(th) * ir / 66; if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); } ctx.stroke(); }
    ctx.fillStyle = 'rgba(255,220,160,.7)'; ctx.beginPath(); ctx.arc(ix, iy, 4, 0, 7); ctx.fill();
    const sunR = ir * 26_000 / 50_000;
    ctx.fillStyle = '#59d8ff'; ctx.beginPath(); ctx.arc(ix - sunR, iy, 2.5, 0, 7); ctx.fill();
    ctx.fillStyle = '#7187a1'; ctx.fillText('aquí (escala ±1 px)', ix - ir, iy + ir + 12);
  }

  // ── MISIÓN ─────────────────────────────────────────────────────────────────
  private misHtml(): string {
    const s = this.sim;
    const m = s.mission;
    const steps = STEPS.map((st, i) => {
      const done = m.done[st.id] !== undefined;
      const cur = i === m.idx && !m.finished;
      return `<div class="hyp ${done ? 'apoyada' : cur ? 'debilitada' : ''}"><b>${esc(st.title)}</b> ${done ? `<span class="ok">✓ ${fmtDuration(m.done[st.id])}</span>` : cur ? '<span class="warnc">en curso</span>' : ''}
        ${cur ? `<div class="note">${esc(st.brief)}</div>${s.settings.assisted ? `<div class="note cy">Sugerencia: ${esc(st.hint)}</div>` : ''}` : ''}
        ${cur && st.tasks ? st.tasks.map(t => `<div class="note">${m.done[t.id] !== undefined ? '☑' : '☐'} ${esc(t.text)}</div>`).join('') : ''}</div>`;
    }).join('');
    const debrief = m.finished ? this.debrief() : '';
    return `${debrief}<h3>Expedición Golondrina — HR 7703 → GJ 784 → HR 7703</h3>${steps}
      <h3>Opcional</h3><div class="hyp ${m.optional.petrel !== undefined ? 'apoyada' : ''}">Rescatar la Petrel y su registrador ${m.optional.petrel !== undefined ? '<span class="ok">✓</span>' : ''}<div class="note">Su RTG debería seguir tibio: el infrarrojo puede encontrarla aunque no transmita.</div></div>
      <h3>Controles</h3>
      <div class="kv"><span class="k">Rotación</span><span>W/S cabeceo · A/D guiñada · Q/E rolido</span>
      <span class="k">Traslación RCS</span><span>H/N adelante/atrás · J/L izq./der. · I/K arriba/abajo</span>
      <span class="k">Motor principal</span><span>Shift/Ctrl acelerador · Z máximo · X corte</span>
      <span class="k">Asistentes</span><span>T mantener · R anular rotación · B prógrado · G retrógrado</span>
      <span class="k">Tiempo</span><span>, más lento · . más rápido · / ×1</span>
      <span class="k">Vista</span><span>V cabina/exterior (arrastrar para orbitar) · F/+/− campo visual</span></div>
      <h3>Opciones</h3>
      <div class="row"><button data-act="mode">${s.settings.assisted ? 'Modo Asistido (explicaciones y sugerencias)' : 'Modo Experto (datos crudos)'}</button><button data-act="audio">Sonido</button></div>
      <p class="note">Ambos niveles usan exactamente la misma física.</p>`;
  }

  private debrief(): string {
    const s = this.sim;
    const sb = s.science;
    const used = SHIP.lh2Max - s.ship.lh2;
    return `<div class="box"><h3>Informe de la expedición</h3><div class="kv">
      <span class="k">Duración</span><span>${fmtDuration(s.t)}</span>
      <span class="k">Propulsante</span><span>${fmtMass(used)} LH₂ (${fmtMass(s.ship.boiloff)} por ebullición)</span>
      <span class="k">Dosis</span><span class="${s.ship.dose > 0.25 ? 'bad' : ''}">${fmt(s.ship.dose * 1e3, 1)} mSv${s.ship.dose > 0.25 ? ' (¡supera el límite de misión de 250 mSv!)' : ''}</span>
      <span class="k">Evidencia</span><span>${sb.evidence.length} hallazgos · valor ${fmt(sb.dataValue, 0)}</span>
      <span class="k">Petrel</span><span>${s.petrelRecovered ? 'recuperada con su registrador' : 'no recuperada'}</span>
      <span class="k">Regreso</span><span>${s.flags.towed ? 'remolcada por Umbral (no se pudo volver al nivel de la estación)' : 'por sus propios medios'}</span>
      <span class="k">Masa de GJ 784</span><span>${fmt((s.kb.starMass.get('gj784')?.v ?? 0) / M_SUN, 4)} M☉ (medida)</span>
      <span class="k">Corredor</span><span>HR 7703 ↔ GJ 784 abierto: efemérides de Cierzo ±${fmtKm(s.kb.predict('cierzo', s.t)?.sigma ?? 0)}</span></div>
      ${sb.hypotheses.map(h => `<div class="note">${h.id} ${esc(h.title)}: <b>${h.status}</b></div>`).join('')}</div>`;
  }

  // ── eventos ────────────────────────────────────────────────────────────────
  private onInput(el: HTMLInputElement) {
    const s = this.sim;
    const b = el.dataset.bind;
    if (!b) return;
    const v = el.type === 'checkbox' ? el.checked : el.value;
    switch (b) {
      case 'ref': s.refId = (v as string) || null; break;
      case 'target': s.targetId = (v as string) || null; break;
      case 'when': this.nav.when = v as typeof this.nav.when; break;
      case 'minutes': this.nav.minutes = +v; break;
      case 'dvx': this.nav.dv = { ...this.nav.dv, x: +v }; break;
      case 'dvy': this.nav.dv = { ...this.nav.dv, y: +v }; break;
      case 'dvz': this.nav.dv = { ...this.nav.dv, z: +v }; break;
      case 'wdest': this.wp.dest = v as string; this.wp.center = v as string; this.wp.zoom = 0; break;
      case 'wcenter': this.wp.center = v as string; this.wp.zoom = 0; break;
      case 'waz': this.wp.az = +v; break;
      case 'wel': this.wp.el = +v; break;
      case 'wveff': this.wp.vEff = +v; break;
      case 'wres': this.wp.reserve = !!v; break;
      case 'walt': this.wp.alt = !!v; break;
      case 'sinst': this.sci.inst = v as InstrumentId; break;
      case 'sdur': this.sci.dur = +v; break;
      case 'smode': this.sci.mode = v as 'medir' | 'barrido' | 'seguir'; if (v === 'seguir' && this.sci.dur < 3600) this.sci.dur = 6 * 3600; break;
      case 'reactor': s.ship.reactorSet = +v; break;
      case 'accset': s.ship.accChargeSet = +v; break;
    }
    const lbl = el.closest('.row')?.querySelector('.lbl');
    if (lbl && el.type === 'range') {
      if (b === 'waz') lbl.textContent = `Acimut ${v}°`;
      if (b === 'wel') lbl.textContent = `Elevación ${v}°`;
      if (b === 'wveff') lbl.textContent = `Velocidad efectiva ${v} c`;
      if (b === 'reactor') lbl.textContent = `Reactor ${Math.round(+v * 100)} %`;
      if (b === 'accset') lbl.textContent = `Carga acumulador ${fmtPower(+v)}`;
    }
  }

  private onClick(e: MouseEvent) {
    const el = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
    if (!el?.dataset.act) return;
    const s = this.sim;
    const v = el.dataset.v ?? '';
    switch (el.dataset.act) {
      case 'mode': s.settings.assisted = !s.settings.assisted; break;
      case 'save': this.onSave(); break;
      case 'load': this.onLoad(); break;
      case 'audio': this.audioToggle(); break;
      case 'sonify': this.sonifyToggle(); break;
      case 'warp': s.setWarp(v === '0' ? 0 : s.warpIdx + +v); break;
      case 'undock': s.undock(); break;
      case 'point': s.ap.point = v as PointMode; s.ap.holdQ = null; if (v === 'off') s.ap.burn = null; break;
      case 'trans': s.ap.trans = v as typeof s.ap.trans; if (v !== 'off' && !s.targetId) s.say('aviso', 'Elegí un objetivo para los asistentes de traslación.'); break;
      case 'tug': s.requestTug(); break;
      case 'fix': s.navFix(); if (s.ship.systemId === 'hr7703') s.flags.homeFix = true; break;
      case 'navzoom': this.nav.zoom += +v * 0.5; break;
      case 'navcenter': this.nav.center = this.nav.center === 'ref' ? 'ship' : 'ref'; break;
      case 'suggest': this.suggestTidalEscape(); break;
      case 'rendezvous': s.planRendezvous(); break;
      case 'burn': {
        if (len(this.nav.dv) < 0.01) break;
        const est = s.shipEst();
        const orb = shipOrbit(s.kb, s.ship.systemId, est.r, est.v, s.t);
        s.maneuvers = [];
        const m = s.addManeuver(this.maneuverTime(), { ...this.nav.dv }, orb.ref.id);
        s.armBurn(m);
        break;
      }
      case 'clearman': s.maneuvers = []; s.ap.burn = null; this.nav.dv = v3(); break;
      case 'loadplan': {
        this.solveWarpNow(true);
        const sol = this.wp.sol;
        if (sol?.ok) s.armWarp({ destSystem: this.wp.dest, exit: sol.exit, altExit: this.wp.alts?.ok ? this.wp.alts.exit : undefined, vEffC: this.wp.vEff }, sol.exit, sol.sigmaTotal);
        break;
      }
      case 'form': s.formWarp(); break;
      case 'abort': s.abortTransit(); break;
      case 'altexit': s.takeAltExit(); break;
      case 'inst': s.setInstrument(v as InstrumentId, !s.ship.instruments[v as InstrumentId]); break;
      case 'pointtarget': if (s.targetId) { s.ap.point = 'target'; s.ap.holdQ = null; } break;
      case 'observe': if (s.targetId) s.startObservation(this.sci.inst, s.targetId, this.sci.dur, this.sci.mode); else s.say('aviso', 'Elegí un objetivo.'); break;
      case 'cancelobs': s.obs = null; break;
      case 'probe': if (s.targetId) s.launchProbe(s.targetId); break;
      case 'capture': s.droneCapture(); break;
      case 'isolate': s.isolateComponent(v); break;
      case 'repair': s.droneRepair(v); break;
      case 'raddeploy': s.ship.radDeployed = !s.ship.radDeployed; s.say('info', s.ship.radDeployed ? 'Alas de radiadores desplegadas (110 m²).' : 'Radiadores plegados.'); break;
      case 'cryo': s.ship.cryo = !s.ship.cryo; break;
      case 'shelter': s.ship.shelter = !s.ship.shelter; break;
    }
    this.render(true);
  }

  /** Sugerencia del modo asistido: Δv prógrado en el periastro para llevar el apoastro afuera de la zona de marea. */
  private suggestTidalEscape() {
    const s = this.sim;
    if (s.ship.systemId === 'transito') return;
    const est = s.shipEst();
    const orb = shipOrbit(s.kb, s.ship.systemId, est.r, est.v, s.t);
    const rT = Math.cbrt((2 * orb.ref.mu) / WARP.tauMax);
    const target = rT * 1.55;
    const r = len(orb.rRel), vNow = len(orb.vRel);
    const a = (r + target) / 2;
    const vNeed = Math.sqrt(orb.ref.mu * (2 / r - 1 / a));
    this.nav.when = 'now';
    this.nav.dv = v3(Math.max(0, Math.round(vNeed - vNow)), 0, 0);
    s.say('asistente', `Sugerencia: +${this.nav.dv.x} m/s prógrado eleva el apoastro a ~${fmtKm(target)} de ${orb.ref.name} (zona de marea hasta ${fmtKm(rT)}).`);
    void stateAt; void HOUR;
  }
}

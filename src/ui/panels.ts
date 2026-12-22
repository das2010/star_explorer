// Paneles de la cabina. Leen el MODELO (kb), la telemetría propia y el estado de la misión. Nunca la verdad.
import { releaseBlocker, releaseText, startTankRelease, emptyCount, pairIdx, RELEASE_DURATION, TANK_RESIDUAL } from '../sim/tankRelease.ts';
import type { Simulation } from '../sim/simulation.ts';
import { fmtKm } from '../sim/simulation.ts';
import type { Vec3 } from '../core/vec3.ts';
import { v3, sub, add, scale, len, norm, cross, dot, anyPerp } from '../core/vec3.ts';
import { fmt, fmtSpeed, fmtDuration, fmtEnergy, fmtPower, fmtMass, fmtDate, AU, G, LY, C, M_SUN, DAY, HOUR } from '../core/units.ts';
import { solveWarp, localDir, modelBodies, modelPhi, shipOrbit, predictTrajectory, modelSoi } from '../nav/planner.ts';
import type { WarpSolution } from '../nav/planner.ts';
import type { Track } from '../nav/knowledge.ts';
import { elementsFromState, propagate, stateAt, orbitSummary } from '../physics/kepler.ts';
import { WARP, SHIP, MAIN_VE } from '../ship/config.ts';
import { shipMass, INSTRUMENT_POWER, tankBoilRate, SHADE_EXPOSURE, lh2Total, fuelState, fsDv } from '../ship/ship.ts';
import type { InstrumentId } from '../ship/ship.ts';
import { INSTRUMENTS } from '../sensors/instruments.ts';
import { STEPS, stepText } from '../mission/mission.ts';
import { stationDef } from '../universe/stations.ts';
import { stationOps, setStationOp, startDepotSwap, toggleStationFeed } from '../sim/stationOps.ts';
import { boardOffers, offerBlocker, acceptOffer, declineOffer, rescind, insureContract, transmitQuote, transmitData, active, liquidation, defFor, installBlocker, startInstall, STEP_MILESTONES, contractById } from '../economy/economy.ts';
import { repairQuote, repairComponent, coolantNeed, buyCoolant, probesNeed, buyProbes, dronesNeed, buyDrone } from '../economy/costs.ts';
import { ECON, pricesAt, fmtCr, fmtUnit } from '../economy/prices.ts';
import { UPGRADES, upgradePrice, upgradeDays } from '../economy/upgrades.ts';
import { totalPay } from '../economy/contracts.ts';
import type { ContractState, ContractSpec } from '../economy/contracts.ts';
import { transitProgress, holdPower, holdBudget } from '../ship/warp.ts';
import { burnDuration } from '../ship/autopilot.ts';
import { engageAi, disengageAi, gotoBlocker, PHASE_LABEL, aiTrip } from '../sim/aipilot.ts';
import type { AiPhase } from '../sim/aipilot.ts';
import { dvAvailable, fuelPlan } from '../sim/orbiter.ts';
import { tripEstimate } from '../nav/tripEstimate.ts';
import { skipTarget, SKIP_MIN } from '../sim/timeskip.ts';
import { EXIT_VISUAL_S } from '../ship/warp.ts';
import { engageVoyage, confirmVoyageWarp, voyageRoute, voyagePreview } from '../sim/voyage.ts';
import type { VoyagePreview } from '../sim/voyage.ts';
import { planetOf, levelReaches } from '../sim/carry.ts';
import { displayName, starIdForSys, sysIdForStar } from '../universe/procedural.ts';
import { HOP_MAX_LY } from '../nav/route.ts';
import type { Route } from '../nav/route.ts';
import type { CatalogStar } from '../universe/universe.ts';
import type { PointMode } from '../ship/autopilot.ts';
import { stellarFromSpectral, blackbodyRGB } from '../universe/stellar.ts';

export type Tab = 'nav' | 'warp' | 'sci' | 'sys' | 'gal' | 'mis';
const TAB_NAMES: Record<Tab, string> = { mis: 'BITÁCORA', nav: 'NAV', warp: 'PLIEGUE', sci: 'CIENCIA', sys: 'SISTEMAS', gal: 'CARTA' };

/** Filtro por tipo de la lista de objetivos. */
type NavKind = 'all' | 'planet' | 'moon' | 'station' | 'other';
const NAV_KIND: Record<NavKind, string> = { all: 'Todos', planet: 'Planetas', moon: 'Lunas', station: 'Estaciones', other: 'Otros' };
const kindClass = (k: string): NavKind => (k === 'planet' || k === 'moon' || k === 'station' ? k : 'other');
const TRACK_KIND: Record<string, string> = { planet: 'planeta', moon: 'luna', station: 'estación', probe: 'sonda', asteroid: 'asteroide', comet: 'cometa' };
/** Con artículo: «luna de la Tierra». */
const withArticle = (n: string) => ({ Tierra: 'la Tierra', Luna: 'la Luna' } as Record<string, string>)[n] ?? n;
/** «de la Tierra», «del Sol», «de Marte». */
const deName = (n: string) => n === 'Sol' ? 'del Sol' : `de ${withArticle(n)}`;
/** Centro del mapa de NAV. */
type NavCenter = 'ref' | 'ship' | 'target' | 'fit';
const NAV_CENTER: Record<NavCenter, string> = { ref: 'referencia', ship: 'nave', target: 'objetivo', fit: 'nave y objetivo' };
/** Secuencia de fases de cada orden del piloto IA (para la barra de progreso de la consola). */
const AI_SEQ: Partial<Record<string, AiPhase[]>> = {
  orbit: ['plan', 'salida', 'transferencia', 'llegada', 'captura'],
  goto: ['plan', 'transferencia', 'igualar', 'acercamiento', 'aproximacion', 'estacion'],
  voyage: ['ruta', 'escape', 'carga', 'armado', 'confirmar', 'formacion', 'transito'],
};
const PH_SHORT: Partial<Record<AiPhase, string>> = {
  plan: 'Plan', salida: 'Salida', transferencia: 'Transferencia', llegada: 'Llegada', captura: 'Captura', igualar: 'Igualar',
  acercamiento: 'Acercamiento', aproximacion: 'Aprox. final', estacion: 'En estación', ruta: 'Ruta', escape: 'Escape',
  carga: 'Carga', armado: 'Armado', confirmar: 'Confirmar', formacion: 'Formación', transito: 'Tránsito', aerofrenado: 'Aerofrenado', sobrevuelo: 'Asistencia',
};
const NAV_PREFS_KEY = 'star-explorer-nav';

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const tag = (src: string) => `<span class="tag ${src}">${({ catalogo: 'catálogo', remoto: 'remoto', petrel: 'Petrel', medido: 'medido', inferido: 'inferido', ficcion: 'ficción', generado: 'generado', observado: 'observado', desconocido: 'desconocido' } as Record<string, string>)[src] ?? src}</span>`;
const bar = (f: number, col = 'var(--cyan)') => `<div class="bar"><i style="width:${Math.max(0, Math.min(100, f * 100)).toFixed(1)}%;background:${col}"></i></div>`;
const ageTxt = (a: number) => !Number.isFinite(a) ? '—' : a > 0.5 * 3.15576e7 ? `${fmt(a / 3.15576e7, 2)} años` : fmtDuration(a);

/** Una consola física de la cabina: un grupo de pestañas que se dibuja en su propia pantalla. */
export interface ConsoleHost {
  id: string; title: string; key: string; tabs: Tab[]; tab: Tab;
  root: HTMLElement; body: HTMLElement; tabsEl: HTMLElement;
  focused: boolean; lastRender: number; holdUntil: number;
}

/** Preferencias de presentación (por espectador; no son estado de la simulación). */
export type GfxPreset = 'baja' | 'media' | 'alta' | 'ultra' | 'custom';
export interface Prefs {
  effects: number; technical: boolean; sensitivity: number; sound: boolean; volume: number; invertDrag: boolean;
  /** Iluminación de cabina nocturna y brillo de pantallas (1…5). */
  night: boolean; screenDim: number;
  // gráficos
  gfxPreset: GfxPreset; renderScale: number; shadows: number; particles: number; glassFx: boolean; glow: boolean; reflections: number;
  /** Mapas de planetas y lunas: «normal» (hasta 4096 px) o «max» (la resolución nativa, hasta 16384 px, para el cuerpo
   *  cercano; pide una placa con memoria de sobra). */
  planetMaps: 'normal' | 'max';
  exposure: number; fovScale: number; fpsCap: number; showFps: boolean; msaa: boolean;
  /** Resolución dinámica: baja la resolución sola cuando la placa de video no llega a la meta de cuadros. */
  dynRes: boolean;
  /** Piso de la resolución dinámica (0,5…1): cuánto puede bajar como máximo. Más alto = más nítido, menos cuadros. */
  dynMin: number;
  /** Plegado del espacio suave (movimiento reducido): menos aberración, sin giro, ondas ni estallido. */
  foldCalm?: boolean;
}
/** Niveles de calidad: fijan resolución, sombras, partículas y efectos del cristal. */
export const GFX_PRESETS: Record<Exclude<GfxPreset, 'custom'>, Pick<Prefs, 'renderScale' | 'shadows' | 'particles' | 'glassFx' | 'glow' | 'reflections' | 'planetMaps'>> = {
  baja: { renderScale: 0.6, shadows: 0, particles: 0.35, glassFx: false, glow: true, reflections: 1, planetMaps: 'normal' },
  media: { renderScale: 0.8, shadows: 1024, particles: 0.6, glassFx: true, glow: true, reflections: 1, planetMaps: 'normal' },
  alta: { renderScale: 1, shadows: 2048, particles: 1, glassFx: true, glow: true, reflections: 2, planetMaps: 'normal' },
  ultra: { renderScale: 1.25, shadows: 4096, particles: 1, glassFx: true, glow: true, reflections: 2, planetMaps: 'max' },
};

export class Panels {
  sim: Simulation;
  hosts: ConsoleHost[] = [];
  prefs: Prefs = {
    effects: 0.6, technical: false, sensitivity: 1, sound: true, volume: 1, invertDrag: true, night: false, screenDim: 5,
    gfxPreset: 'alta', ...GFX_PRESETS.alta, exposure: 1, fovScale: 1, fpsCap: 0, showFps: false, msaa: true, dynRes: true, dynMin: 0.5,
  };
  // estado de formularios
  nav = { q: '', kind: 'all' as NavKind, sort: 'dist' as 'dist' | 'tree', pts: [] as { id: string; x: number; y: number }[], zoom: 0, center: 'ref' as NavCenter, when: 'apo' as 'now' | 'apo' | 'peri' | 'min', minutes: 10, dv: v3(0, 0, 0), traj: null as ReturnType<typeof predictTrajectory> | null, trajT: -1e9, trajRef: '' };
  wp = { dest: 'gj784', center: 'gj784', az: 180, el: 0, vEff: 400, reserve: true, alt: true, zoom: 0, sol: null as WarpSolution | null, alts: null as WarpSolution | null, solT: -1e9, key: '' };
  sci = { inst: 'cam' as InstrumentId, dur: 60, mode: 'medir' as 'medir' | 'barrido' | 'seguir' };
  gal = { yaw: 0.6, pitch: 0.5, radius: 24, q: '', sel: null as string | null, pts: [] as { id: string; x: number; y: number }[], routeKey: '', route: null as Route | null, routeWhy: '' as string | null, final: '', pv: null as VoyagePreview | null, pvKey: '', pvT: -1e9 };
  /** Último objetivo que vio cada consola NAV (para mostrar el nuevo en la lista sin pisar el desplazamiento). */
  private navSeenTarget = new Map<string, string | null>();
  /** Distancia al comienzo de la orden del piloto IA (barra de progreso) y última fase conocida de su secuencia. */
  private aiStart: { key: string; d0: number } | null = null;
  private aiSeqIdx = 0;
  /** Último clic en una fila de la lista (dos clics seguidos: ir con el piloto IA). */
  private lastRowClick: { v: string; t: number } | null = null;
  onSave: () => void = () => {};
  onLoad: () => void = () => {};
  audioToggle: () => void = () => {};
  sonifyToggle: () => void = () => {};
  onPrefs: () => void = () => {};
  /** Abre o cierra el panel de ajustes del juego (pulsador AJUSTES del tablero). */
  onSettings: () => void = () => {};
  /** Las consolas avisan qué pantallas están sin energía (bus de la nave). */
  powered: (id: string) => boolean = () => true;

  constructor(sim: Simulation, hosts: { id: string; title: string; key: string; tabs: Tab[]; root: HTMLElement }[] = []) {
    this.sim = sim;
    try {
      const p = JSON.parse(localStorage.getItem(NAV_PREFS_KEY) ?? '{}') as { kind?: NavKind; sort?: 'dist' | 'tree' };
      if (p.kind && p.kind in NAV_KIND) this.nav.kind = p.kind;
      if (p.sort === 'tree' || p.sort === 'dist') this.nav.sort = p.sort;
    } catch { /* sin almacenamiento */ }
    for (const h of hosts) this.addHost(h);
    let drag: { x: number; y: number } | null = null;
    window.addEventListener('pointermove', e => { if (drag) { this.gal.yaw += (e.clientX - drag.x) * 0.01; this.gal.pitch = Math.max(-1.5, Math.min(1.5, this.gal.pitch + (e.clientY - drag.y) * 0.01)); drag = { x: e.clientX, y: e.clientY }; this.drawGalaxy(); } });
    let down: { x: number; y: number } | null = null;
    window.addEventListener('pointerup', e => {
      drag = null;
      const cv = e.target as HTMLCanvasElement;
      if (down && cv.id === 'galmap' && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 4) {
        // offsetX/Y están en el espacio propio del lienzo (también dentro de la consola proyectada en 3D)
        const k = cv.width / Math.max(1, cv.clientWidth), px = e.offsetX * k, py = e.offsetY * k;
        let best: string | null = null, bd = 10;
        for (const p of this.gal.pts) { const d = Math.hypot(p.x - px, p.y - py); if (d < bd) { bd = d; best = p.id; } }
        if (best) { this.pickStar(best); this.render(true); }
      }
      // mapa de NAV: un clic sobre un cuerpo lo elige como objetivo
      if (down && cv.id === 'navmap' && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 4) {
        const k = cv.width / Math.max(1, cv.clientWidth), px = e.offsetX * k, py = e.offsetY * k;
        let best: string | null = null, bd = 14;
        for (const p of this.nav.pts) { const d = Math.hypot(p.x - px, p.y - py); if (d < bd) { bd = d; best = p.id; } }
        if (best) this.runAction('tgt', best);
      }
      down = null;
    });
    document.addEventListener('pointerdown', e => {
      const id = (e.target as HTMLElement).id;
      if (id === 'galmap') { drag = { x: e.clientX, y: e.clientY }; down = { x: e.clientX, y: e.clientY }; }
      else if (id === 'navmap') down = { x: e.clientX, y: e.clientY };
    });
  }

  private addHost(h: { id: string; title: string; key: string; tabs: Tab[]; root: HTMLElement }) {
    h.root.innerHTML = `<header class="con-head"><span class="con-title">${esc(h.title)}</span><nav class="con-tabs"></nav><span class="con-key">${esc(h.key)}</span></header><section class="con-body"></section>`;
    const host: ConsoleHost = { ...h, tab: h.tabs[0], body: h.root.querySelector('.con-body')!, tabsEl: h.root.querySelector('.con-tabs')!, focused: false, lastRender: 0, holdUntil: 0 };
    host.tabsEl.innerHTML = h.tabs.length > 1 ? h.tabs.map(t => `<button data-tab="${t}">${TAB_NAMES[t]}</button>`).join('') : '';
    host.tabsEl.addEventListener('click', e => { const b = (e.target as HTMLElement).closest('button'); if (b?.dataset.tab) { host.tab = b.dataset.tab as Tab; this.renderHost(host, true); } });
    const hold = () => { host.holdUntil = performance.now() + 1600; };
    host.body.addEventListener('pointerdown', hold);
    host.body.addEventListener('input', e => { hold(); this.onInput(e.target as HTMLInputElement); });
    host.body.addEventListener('change', e => { this.onInput(e.target as HTMLInputElement); this.renderHost(host, true); });
    host.body.addEventListener('click', e => this.onClick(e));
    // buscador de objetivos: Enter elige el primero de la lista filtrada; Esc borra la búsqueda
    host.body.addEventListener('keydown', e => {
      const t = e.target as HTMLInputElement;
      if (t.dataset?.bind !== 'tgtq') return;
      if (e.key === 'Enter') {
        const first = host.body.querySelector<HTMLElement>('.tlist .trow');
        if (first?.dataset.v) { this.runAction('tgt', first.dataset.v); if (e.shiftKey) this.runAction('ai', 'goto'); this.nav.q = ''; this.renderHost(host, true); }
        e.preventDefault();
      }
      else if (e.key === 'Escape' && t.value) { this.nav.q = ''; this.renderHost(host, true); e.stopPropagation(); }
    });
    host.body.addEventListener('wheel', e => {
      const t = e.target as HTMLElement;
      if (t.id === 'navmap') { this.nav.zoom += e.deltaY > 0 ? 0.25 : -0.25; e.preventDefault(); this.renderHost(host, true); }
      if (t.id === 'warpmap') { this.wp.zoom += e.deltaY > 0 ? 0.25 : -0.25; e.preventDefault(); this.renderHost(host, true); }
      if (t.id === 'galmap') { this.gal.radius = Math.max(5, Math.min(120, this.gal.radius * (e.deltaY > 0 ? 1.15 : 0.87))); e.preventDefault(); this.renderHost(host, true); }
    }, { passive: false });
    this.hosts.push(host);
  }

  host(id: string) { return this.hosts.find(h => h.id === id) ?? null; }
  /** Pestaña visible en una consola (compatibilidad: la de la consola enfocada o la de navegación). */
  get tab(): Tab { return (this.hosts.find(h => h.focused) ?? this.hosts[0])?.tab ?? 'nav'; }
  set tab(t: Tab) { const h = this.hosts.find(x => x.tabs.includes(t)); if (h) h.tab = t; }

  // ── render ─────────────────────────────────────────────────────────────────
  /** Consolas enfocadas: ~2 Hz; en reposo (discretas): cada 2 s. */
  render(force = false) {
    for (const h of this.hosts) this.renderHost(h, force);
  }

  private renderHost(h: ConsoleHost, force = false) {
    const now = performance.now();
    const period = h.focused ? 450 : 2000;
    if (!force && (now < h.holdUntil || now - h.lastRender < period)) return;
    if (!this.powered(h.id)) { if (h.body.dataset.off !== '1') { h.body.innerHTML = '<p class="note off">Sin alimentación.</p>'; h.body.dataset.off = '1'; } return; }
    h.body.dataset.off = '';
    h.lastRender = now;
    for (const b of h.tabsEl.querySelectorAll('button')) b.classList.toggle('on', (b as HTMLElement).dataset.tab === h.tab);
    const scrollTop = h.body.scrollTop;
    // las listas con desplazamiento propio (objetivos, catálogo, bitácora) también lo conservan: el cuerpo se reescribe
    // entero en cada repintado y, si no, volvían arriba mientras el piloto las recorría
    const INNER = '.tlist, .logbox';
    const innerScroll = [...h.body.querySelectorAll<HTMLElement>(INNER)].map(e => e.scrollTop);
    const ae = document.activeElement as HTMLInputElement | null;
    const keep = ae && h.body.contains(ae) && ae.dataset.bind && ae.type !== 'range' ? { bind: ae.dataset.bind, a: ae.selectionStart, b: ae.selectionEnd } : null;
    let html = '';
    switch (h.tab) {
      case 'nav': html = this.navHtml(); break;
      case 'warp': html = this.warpHtml(); break;
      case 'sci': html = this.sciHtml(); break;
      case 'sys': html = this.sysHtml(); break;
      case 'gal': html = this.galHtml(); break;
      case 'mis': html = this.misHtml(); break;
    }
    h.body.innerHTML = html;
    h.body.scrollTop = scrollTop;
    h.body.querySelectorAll<HTMLElement>(INNER).forEach((e, i) => { if (innerScroll[i]) e.scrollTop = innerScroll[i]; });
    // objetivo nuevo (Tab, clic en el cielo): la lista se corre lo justo para mostrarlo; si no cambió, se respeta
    // el desplazamiento del piloto
    if (h.tab === 'nav' && this.navSeenTarget.get(h.id) !== this.sim.targetId) {
      this.navSeenTarget.set(h.id, this.sim.targetId);
      const row = h.body.querySelector<HTMLElement>('.tlist .trow.on'), list = row?.parentElement;
      if (row && list && list.clientHeight > 0) {
        const r = row.getBoundingClientRect(), l = list.getBoundingClientRect();
        if (r.top < l.top) list.scrollTop -= l.top - r.top + 4;
        else if (r.bottom > l.bottom) list.scrollTop += r.bottom - l.bottom + 4;
      }
    }
    if (keep) {
      const el = h.body.querySelector(`[data-bind="${keep.bind}"]`) as HTMLInputElement | null;
      if (el) { el.focus({ preventScroll: true }); try { if (keep.a !== null) el.setSelectionRange(keep.a, keep.b); } catch { /* tipo sin selección */ } }
    }
    if (h.tab === 'nav') this.drawNav();
    if (h.tab === 'warp') this.drawWarpMap();
    if (h.tab === 'gal') this.drawGalaxy();
  }

  // ── NAV ────────────────────────────────────────────────────────────────────
  /** Acoplada a un depósito de combustible: inventario y mandos (cambio de tanques, carga del central, suministros). */
  private depotHtml(): string {
    const s = this.sim, id = s.ship.docked, d = stationDef(id);
    if (!id || !d?.depot) return '';
    const o = stationOps(s, id), D = SHIP.dropTank, sh = s.ship;
    const full = (sh.tanks ?? []).filter(t => t >= 0.98 * D.lh2).length;
    // costo estimado antes de pedir: se cobra lo efectivamente transferido (economy/costs.ts)
    const P = pricesAt(id), needC = Math.max(0, SHIP.lh2Max - sh.lh2);
    const T = sh.tanks ?? [], newT = Math.min(Math.max(0, D.slots - T.length), o.tanks);
    const swapCost = newT * (P.dropTank + D.lh2 * P.lh2) + T.filter(t => t < 0.98 * D.lh2).reduce((a, t) => a + (D.lh2 - t) * P.lh2, 0);
    return `<div class="box"><b class="cy">${esc(d.name.toUpperCase())}</b> <span class="dim">· ${esc(d.place)}</span>
      <div class="kv"><span class="k">En el depósito</span><span>${d.service ? `${fmtMass(o.lh2)} de LH₂ · ${fmtMass(o.n2h4)} de hidracina` : `${o.tanks} tanques llenos · ${fmtMass(o.lh2)} de LH₂`}</span>
      ${D.slots && !d.service ? `<span class="k">Tanques de la nave</span><span>${sh.tanks?.length ?? 0} de ${D.slots} acoplados, ${full} llenos${o.swap ? ` · brazo robótico trabajando (próximo en ${fmtDuration(Math.max(0, o.swapT - s.t))})` : ''}</span>` : ''}
      <span class="k">Tanque central</span><span>${fmtMass(sh.lh2)} de ${fmtMass(SHIP.lh2Max)}${o.feedLH2 ? ' · cargando' : ''}</span>
      <span class="k">Suministros</span><span>${fmt(sh.supplies, 0)} de ${SHIP.life.supplyDays} días${sh.supplies < SHIP.life.supplyDays - 1 ? ' · cargando módulos' : ''}</span>
      <span class="k">Precios</span><span>LH₂ ${fmtUnit(P.lh2, 'kg')} · ${d.service ? `hidracina ${fmtUnit(P.n2h4, 'kg')} · reparaciones robóticas ×${fmt(P.repairMul, 1)}` : `tanque nuevo ${fmtCr(P.dropTank)}`} · soporte vital ${fmtUnit(P.supplyDay, 'día·tripulante')} · puerto ${fmtUnit(P.portDay, 'día')}</span></div>
      <div class="row">${D.slots && !d.service ? `<button data-act="depotswap" class="${o.swap ? 'on' : ''}" ${o.tanks <= 0 && !o.swap ? 'disabled' : ''}>${o.swap ? 'Detener el cambio de tanques' : `Cambiar tanques (vacíos y a medio llenar por llenos) · ≈ ${fmtCr(swapCost)}`}</button>` : ''}<button data-act="depotfeed" class="${o.feedLH2 ? 'on' : ''}" ${sh.lh2 >= SHIP.lh2Max - 1 && !o.feedLH2 ? 'disabled' : ''}>${o.feedLH2 ? 'Detener la carga' : `Cargar el tanque central · ≈ ${fmtCr(needC * P.lh2)}`}</button></div>
      <p class="note">Se cobra lo transferido al detener o completar cada trasvase; suministros y tasa de puerto, al desacoplar (BITÁCORA → Contratos y cuentas).</p></div>`;
  }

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
    const dvT = len(this.nav.dv), dvAv = dvAvailable(s);
    // Δv de una componente: campo numérico con pasos de 10 y 100 m/s a los costados
    const dvRow = (ax: 'x' | 'y' | 'z', label: string) => `<div class="row"><span class="lbl">${label}</span><button class="step" data-act="dvstep" data-v="${ax}:-100">−100</button><button class="step" data-act="dvstep" data-v="${ax}:-10">−10</button><input type="number" step="1" data-bind="dv${ax}" value="${this.nav.dv[ax]}"><button class="step" data-act="dvstep" data-v="${ax}:10">+10</button><button class="step" data-act="dvstep" data-v="${ax}:100">+100</button></div>`;
    const ctr: NavCenter = (this.nav.center === 'target' || this.nav.center === 'fit') && !s.targetId ? 'ref' : this.nav.center;
    return `${this.depotHtml()}${this.targetHtml(orb.ref.id)}<h3>Órbita estimada</h3>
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
      <canvas id="navmap" class="map" width="416" height="360"></canvas>
      <div class="row"><button data-act="navzoom" data-v="-1">+</button><button data-act="navzoom" data-v="1">−</button><button data-act="navcenter">Centro: ${NAV_CENTER[ctr === 'fit' ? 'ref' : ctr]}</button><button data-act="navfit" class="${ctr === 'fit' ? 'on' : ''}" ${s.targetId ? '' : 'disabled'}>Encuadrar nave y objetivo</button></div>
      <p class="note">— trayectoria prevista con el modelo · ⋯ zona de marea · ○ elipse 1σ · clic en un cuerpo: objetivo · rueda: zoom</p>
      ${s.stationHere() && !s.ship.docked ? `<div class="row"><button data-act="tug" class="warn" ${s.flags.tugEta ? 'disabled' : ''}>${s.flags.tugEta ? 'Remolque en camino' : `Pedir remolque a ${stationDef(s.stationHere())?.short}`}</button><span class="note">Si no podés llegar al puerto por tus medios.</span></div>` : ''}
      <h3>Maniobra</h3>
      <div class="row"><span class="lbl">Momento</span><select data-bind="when"><option value="now" ${this.nav.when === 'now' ? 'selected' : ''}>en 2 min</option><option value="apo" ${this.nav.when === 'apo' ? 'selected' : ''}>próximo apoastro</option><option value="peri" ${this.nav.when === 'peri' ? 'selected' : ''}>próximo periastro</option><option value="min" ${this.nav.when === 'min' ? 'selected' : ''}>dentro de N min</option></select>
        ${this.nav.when === 'min' ? `<input type="number" data-bind="minutes" value="${this.nav.minutes}" min="1"> min` : ''}</div>
      ${dvRow('x', 'Δv prógrado (m/s)')}
      ${dvRow('y', 'Δv normal (m/s)')}
      ${dvRow('z', 'Δv radial + afuera (m/s)')}
      <div class="row"><span class="lbl">Δv total</span><span class="num ${dvT > dvAv ? 'bad' : ''}">${fmt(dvT, 0)} de ${fmt(dvAv, 0)} m/s disponibles${dvT > dvAv ? ' — no alcanza el LH₂' : ''}</span><div class="pbar small ${dvT > dvAv ? 'over' : ''}"><i style="width:${Math.min(100, dvAv > 0 ? dvT / dvAv * 100 : 100).toFixed(1)}%"></i></div></div>
      ${node ? `<div class="box"><div class="kv">
        <span class="k">En</span><span>${fmtDuration(node.t - s.t)}</span>
        <span class="k">Encendido</span><span>${fmt(node.burn, 0)} s · ${fmtMass(node.prop)} LH₂</span>
        <span class="k">Nuevo periastro</span><span>${fmtKm(node.after.rp - refR)} alt.</span>
        <span class="k">Nuevo apoastro</span><span>${Number.isFinite(node.after.ra) ? fmtKm(node.after.ra - refR) + ' alt.' : 'escape'}</span>
        <span class="k">τ en apoastro</span><span class="${node.tauApo < WARP.tauMax ? 'ok' : 'warnc'}">${Number.isFinite(node.tauApo) ? node.tauApo.toExponential(1) : '—'}</span></div></div>` : ''}
      <div class="row"><button data-act="suggest">Sugerir: salir de la zona de marea</button><button data-act="rendezvous" ${s.targetId && s.kb.tracks.get(s.targetId)?.parent ? "" : "disabled"}>Encuentro con el objetivo</button><button data-act="burn" class="big">Crear y ejecutar con asistente</button><button data-act="clearman">Borrar</button></div>
      <p class="note">El asistente orienta la nave al vector de maniobra y enciende el motor principal centrado en el nodo. Podés intervenir en cualquier momento (cualquier tecla de rotación toma el control).</p>`;
  }

  /** Lista de contactos para elegir el objetivo y mandos del piloto IA (arriba de la consola NAV). refId: cuerpo de
   *  referencia actual (su fila muestra la altitud en lugar de la distancia al centro). */
  private targetHtml(refId: string | null = null): string {
    const s = this.sim;
    const ai = s.ai;
    // buscador (con muchos contactos: el sistema solar tiene más de 30): sin acentos ni mayúsculas
    const norm = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const all = s.targetCandidates(), q = norm(this.nav.q.trim());
    const counts: Partial<Record<NavKind, number>> = {};
    for (const { tr } of all) { const k = kindClass(tr.kind); counts[k] = (counts[k] ?? 0) + 1; }
    const kindF: NavKind = this.nav.kind !== 'all' && counts[this.nav.kind] ? this.nav.kind : 'all';
    let shown = all.filter(({ tr }) => (kindF === 'all' || kindClass(tr.kind) === kindF) && (!q || norm(tr.name).includes(q)));
    const depth = new Map<string, number>();
    if (this.nav.sort === 'tree') shown = this.treeOrder(shown, all, depth);
    const rows = shown.map(({ tr, d }) => {
      const sel = tr.id === s.targetId;
      // con muchas lunas, de quién es cada una (y qué orbita una estación o una sonda): «luna de Marte»; en el orden
      // por sistema la sangría ya lo dice
      const par = tr.parent ? s.kb.tracks.get(tr.parent) : null;
      const parName = par && par.kind !== 'star' && this.nav.sort !== 'tree' ? withArticle(par.name) : '';
      const kind = (TRACK_KIND[tr.kind] ?? tr.kind) + (parName ? (tr.kind === 'moon' ? ` de ${parName}` : ` · ${parName}`) : '');
      // el cuerpo que se orbita: altitud (la distancia al centro de la Tierra desde una órbita baja no dice nada)
      const R = tr.radius?.v ?? 0;
      const num = s.ship.docked === tr.id ? 'acoplada' : !Number.isFinite(d) ? '—' : tr.id === refId && R > 0 && d > R ? `alt. ${fmtKm(d - R)}` : fmtKm(d);
      const ind = depth.get(tr.id) ?? 0;
      return `<button class="trow ${sel ? 'on' : ''}" data-act="tgt" data-v="${tr.id}"${ind ? ` style="padding-left:${8 + ind * 16}px"` : ''}><span>${ind ? '└ ' : ''}${sel ? '◆' : '◇'} ${esc(tr.name)}</span><span class="dim">${esc(kind)}${tr.status !== 'observado' ? ' · ' + tr.status : ''}</span><span class="num">${num}</span></button>`;
    }).join('');
    const block = gotoBlocker(s, s.targetId);
    const name = s.targetId ? s.kb.tracks.get(s.targetId)?.name ?? s.targetId : '';
    const on = (g: string) => (ai.active && ai.goal === g ? 'on' : '');
    const many = all.length > 8;
    const chips = many ? `<div class="row chips">${(Object.keys(NAV_KIND) as NavKind[]).filter(k => k === 'all' || counts[k]).map(k =>
      `<button class="chip ${kindF === k ? 'on' : ''}" data-act="tkind" data-v="${k}">${NAV_KIND[k]}${k !== 'all' ? ` <span class="dim">${counts[k]}</span>` : ''}</button>`).join('')}
      <button class="chip sort" data-act="tsort">${this.nav.sort === 'tree' ? 'Orden: sistema' : 'Orden: distancia'}</button></div>` : '';
    if (!ai.active) this.aiStart = null;
    return `<h3>Objetivo <span class="note">· Tab · clic en cielo o mapa · doble clic: ir</span></h3>
      ${many || q ? `<div class="row"><input type="search" class="tsearch" data-bind="tgtq" placeholder="Buscar por nombre… (Enter elige · Mayús+Enter elige y va)" value="${esc(this.nav.q)}"></div>` : ''}
      ${chips}
      <div class="tlist">${rows || `<p class="note">${q || kindF !== 'all' ? 'Ningún contacto con ese filtro.' : 'Sin contactos en este sistema.'}</p>`}</div>
      <div class="row"><button data-act="pointtarget" ${s.targetId ? '' : 'disabled'}>Apuntar</button><button data-act="tgt" data-v="" ${s.targetId ? '' : 'disabled'}>Liberar</button></div>
      ${this.targetCard()}
      <h3>Piloto IA <span class="note">· tecla Y</span></h3>
      <div class="row"><button data-act="ai" data-v="orient" class="${on('orient')}" ${s.targetId ? '' : 'disabled'}>Orientar al objetivo</button><button data-act="ai" data-v="goto" class="big ${on('goto')} ${on('orbit')}" ${block ? `disabled data-why="${esc(block)}"` : ''}>Ir al objetivo</button><button data-act="ai" data-v="off" ${ai.active ? '' : 'disabled'}>Desconectar</button></div>
      ${ai.active ? `<div class="box"><b class="cy">PILOTO IA · ${PHASE_LABEL[ai.phase]}</b> <span class="dim">— ${ai.goal === 'voyage' ? `viaje a ${esc(ai.voyage?.names.at(-1) ?? '')}` : ai.goal === 'orbit' ? 'órbita de ' + esc(name) : ai.goal === 'goto' ? 'ir a ' + esc(name) : 'orientar a ' + esc(name)}</span>${this.aiProgressHtml()}<span class="note">${esc(ai.note || '…')}</span>${ai.voyage?.awaitConfirm ? '<div class="row"><button data-act="voyconfirm" class="warn big">Confirmar pliegue</button></div>' : ''}</div>` : ''}
      ${!ai.active && s.aiNotice && s.aiNotice.target === s.targetId && Date.now() - s.aiNotice.wall < 90_000 ? `<div class="box alarm"><b class="warnc">EL PILOTO IA NO PUEDE</b><br><span class="note">${esc(s.aiNotice.text)}</span></div>` : ''}
      ${this.skipHtml()}
      <p class="note">${block && s.targetId && !ai.active ? esc(block) : 'Decide con el modelo de navegación y usa los mismos asistentes que vos: planifica, orienta, enciende, corrige y aproxima. Un mando manual de actitud o de empuje lo desconecta.'}</p>`;
  }

  /** Salto de tiempo hasta el final de una espera (ventana del piloto IA o encendido lejano). */
  private skipHtml(): string {
    const s = this.sim, tg = skipTarget(s);
    if (!tg) return '';
    const why = s.skipBlocker(tg.t), warn = why ? null : s.skipWarning(tg.t);
    if (s.warp.phase === 'transit') return `<div class="row"><button data-act="skip" class="warn big" ${why ? `disabled data-why="${esc(why)}"` : ''}>⏩ Adelantar ${fmtDuration(tg.t - s.t)}</button><span class="note">hasta ${esc(tg.what)} · Mayús + .</span></div>
      <p class="note">El viaje se simula entero, con sus consumos. Los últimos ${EXIT_VISUAL_S} s van en tiempo real, para ver la salida. Se detiene antes si salta una alarma que te pide decidir.</p>`;
    return `<div class="row"><button data-act="skip" class="warn big" ${why ? `disabled data-why="${esc(why)}"` : ''}>⏩ Saltar ${fmtDuration(tg.t - s.t)}</button><span class="note">hasta ${esc(tg.what)} · Mayús + .${s.ship.docked ? ' · acoplada, los suministros se reponen' : ''}</span></div>
      ${why ? `<p class="note">No se puede saltar: ${esc(why)}.</p>` : warn ? `<p class="note warnc">⚠ ${esc(warn)}.</p>` : ''}
      <p class="note">El piloto IA elige la fecha de partida; el salto no la cambia, omite la espera. Saltás una etapa por vez: otro clic ofrece la siguiente.</p>`;
  }

  /** Orden por sistema: cada cuerpo debajo del que orbita, de adentro hacia afuera; la profundidad da la sangría. */
  private treeOrder(shown: { tr: Track; d: number }[], all: { tr: Track; d: number }[], depth: Map<string, number>): { tr: Track; d: number }[] {
    type Row = { tr: Track; d: number };
    const s = this.sim;
    const ids = new Set(all.map(x => x.tr.id)), keep = new Set(shown.map(x => x.tr.id));
    const kids = new Map<string, Row[]>(), roots: Row[] = [];
    const rad = new Map<string, number>();
    for (const x of all) {
      const me = s.kb.predict(x.tr.id, s.t), pp = x.tr.parent ? s.kb.predict(x.tr.parent, s.t) : null;
      rad.set(x.tr.id, me ? len(pp ? sub(me.r, pp.r) : me.r) : Infinity);
      const p = x.tr.parent;
      if (p && ids.has(p)) { if (!kids.has(p)) kids.set(p, []); kids.get(p)!.push(x); } else roots.push(x);
    }
    const out: Row[] = [];
    const walk = (list: Row[], dep: number) => {
      for (const x of list.sort((a, b) => rad.get(a.tr.id)! - rad.get(b.tr.id)!)) {
        if (keep.has(x.tr.id)) { out.push(x); depth.set(x.tr.id, dep); }
        walk(kids.get(x.tr.id) ?? [], dep + 1);
      }
    };
    walk(roots, 0);
    return out;
  }

  /** Ficha del objetivo elegido: qué es, dónde está, cómo se mueve y cuánto costaría ir (estimación de Hohmann). */
  private targetCard(): string {
    const s = this.sim, id = s.targetId;
    if (!id || s.ship.systemId === 'transito') return '';
    const tr = s.kb.tracks.get(id);
    if (!tr || tr.systemId !== s.ship.systemId) return '';
    const est = s.shipEst(), ts = s.targetStateEst(id), p = s.kb.predict(id, s.t);
    const rel = ts ? sub(ts.r, est.r) : null, vrel = ts ? sub(ts.v, est.v) : null;
    const d = rel ? len(rel) : NaN;
    const cl = rel && vrel && d > 0 ? -dot(vrel, rel) / d : 0;
    const R = tr.radius?.v ?? 0;
    const par = tr.parent ? s.kb.tracks.get(tr.parent) : null;
    const lt = d / C;
    const kind = (TRACK_KIND[tr.kind] ?? tr.kind) + (par ? ` ${deName(par.name)}` : '');
    const e = tripEstimate(s, id), dvAv = dvAvailable(s);
    const kms = (v: number) => v >= 1000 ? `${fmt(v / 1000, 2)} km/s` : `${fmt(v, 0)} m/s`;
    let trip = '', foot = '';
    if (e && 'here' in e) trip = `<span class="k">Viaje</span><span>${esc(e.here)}</span>`;
    else if (e) {
      // veredicto con margen: es la transferencia ideal; la ventana real (órbitas excéntricas e inclinadas, giro de plano
      // desde la órbita de estacionamiento) suele costar un 10–20 % más
      // la órbita circular con aerofrenado, si conviene; si no alcanza ni así, la captura elíptica (la más barata)
      const circ = Math.min(e.dv, e.dvAero ?? Infinity), useEll = e.dvEll !== undefined && circ > dvAv;
      const best = useEll ? e.dvEll! : circ;
      const viaAero = !useEll && e.dvAero !== undefined && e.dvAero < e.dv;
      // y el LH₂ que hierve esperando la ventana y en el crucero (cerca del Sol, toneladas)
      const arr = useEll ? e.dvArrEll! : viaAero ? e.dvArrAero! : e.dvArr;
      const fp = fuelPlan(s, s.t + (e.wait ?? 0), e.tof, e.dvDep, arr, e.r1, e.r2, e.aroundStar);
      const boiled = fp.boilWait + fp.boilCruise, short = best > dvAv || !fp.ok;
      const verdict = best <= dvAv && !fp.ok ? `<span class="bad">no alcanza: hierven ≈ ${(boiled / 1000).toFixed(1)} t de LH₂ ${fp.boilWait > fp.boilCruise ? 'esperando la ventana' : 'en el crucero'} (el criocooler no da abasto con la luz del Sol)</span>`
        : best * 1.15 <= dvAv ? `<span class="ok">alcanza${useEll ? ' con la captura elíptica' : viaAero ? ' con aerofrenado' : ''}</span>`
        : best <= dvAv ? '<span class="warnc">al límite: la ventana real puede costar más</span>'
        : `<span class="bad">no alcanza: faltan ≈ ${kms(best - dvAv)}</span>${s.settings.aiFlyby !== false ? '<br><span class="note">es la estimación directa: el piloto IA prueba además salir por un perigeo bajo y asistencias gravitatorias («Ir al objetivo» dice qué encuentra)</span>' : ''}`;
      trip = `<span class="k">Viaje estimado</span><span class="${e.dv > dvAv ? 'warnc' : ''}">Δv ≈ ${kms(e.dv)} · ${fmtDuration(e.tof)} de viaje</span>
        <span class="k">Reparto del Δv</span><span>salida ${kms(e.dvDep)} · llegada ${kms(e.dvArr)}${e.note ? ' · ' + esc(e.note) : ''}</span>
        ${e.dvAero !== undefined ? `<span class="k">Con aerofrenado</span><span>Δv ≈ ${kms(e.dvAero)} (llegada ${kms(e.dvArrAero!)}) · ≈ ${e.aeroPasses} pasadas por la alta atmósfera en ${fmtDuration(e.aeroTime!)}, hasta una órbita circular baja</span>` : ''}
        ${e.dvEll !== undefined ? `<span class="k">Captura elíptica</span><span>Δv ≈ ${kms(e.dvEll)} (llegada ${kms(e.dvArrEll!)}: periastro bajo, apoastro lejano)</span>` : ''}
        <span class="k">¿Alcanza?</span><span>${verdict}</span>
        <span class="k">Próxima ventana</span><span>${e.wait == null ? 'cuando quieras' : e.wait < 600 ? 'ahora' : 'en ' + fmtDuration(e.wait)}${e.wait != null && e.wait > SKIP_MIN && !s.ai.active ? ` <button data-act="skipwin" class="step" ${s.skipBlocker(s.t + this.winSkipSpan(e.wait)) ? 'disabled' : ''} data-why="${esc(s.skipBlocker(s.t + this.winSkipSpan(e.wait)) ?? '')}">⏩ saltar</button>` : ''}</span>
        <span class="k">Δv disponible</span><span class="${short ? 'bad' : 'ok'}">${kms(dvAv)}</span>`;
      foot = `<p class="note">Estimación de Hohmann alrededor ${esc(deName(e.around))} (órbitas circulares y coplanares). El piloto IA calcula la trayectoria real.</p>`;
    }
    return `<div class="box tcard"><div class="kv">
      <span class="k">Tipo</span><span>${esc(kind)}${R > 0 ? ` · radio ${fmtKm(R)}` : ''}</span>
      <span class="k">Distancia</span><span>${Number.isFinite(d) ? fmtKm(d) : '—'}${R > 0 && d > R && d < 60 * R ? ` · ${fmtKm(d - R)} sobre la superficie` : ''}${lt > 1 ? ` · luz ${fmtDuration(lt)}` : ''}</span>
      ${vrel ? `<span class="k">Vel. relativa</span><span>${fmtSpeed(len(vrel))} · ${cl >= 0 ? 'se acerca' : 'se aleja'} a ${fmtSpeed(Math.abs(cl))}</span>` : ''}
      <span class="k">Incertidumbre 1σ</span><span>±${fmtKm(p?.sigma ?? 0)}</span>
      ${trip}</div>${foot}</div>`;
  }

  /** Salto hasta una ventana de Hohmann: se llega antes (hasta 30 días), porque la ventana real del piloto IA (órbitas
   *  excéntricas e inclinadas) puede abrirse un poco antes; él ofrece después su propio salto hasta el encendido. */
  private winSkipSpan(wait: number) { return wait - Math.min(30 * 86400, 0.1 * wait); }

  /** Progreso de la orden del piloto IA: fases (hechas, en curso, por venir), fracción del camino recorrido y ETA. */
  private aiProgressHtml(): string {
    const s = this.sim, ai = s.ai;
    // con asistencia gravitatoria o aerofrenado, sus fases en el lugar del camino donde van
    const o = ai.orbit, base = AI_SEQ[ai.goal];
    const seq = base && ai.goal === 'orbit' ? [...base.slice(0, 3), ...(o?.flyby ? ['sobrevuelo' as AiPhase, 'transferencia' as AiPhase] : []), ...base.slice(3), ...(o?.aero ? ['aerofrenado' as AiPhase] : [])] : base;
    let out = '';
    if (seq) {
      const i = o?.flyby?.done && ai.phase === 'transferencia' ? seq.lastIndexOf(ai.phase) : seq.indexOf(ai.phase);
      if (i >= 0) this.aiSeqIdx = i;
      const cur = i >= 0 ? i : this.aiSeqIdx;
      out += `<div class="phases">${seq.map((p, k) => `<span class="ph ${k < cur ? 'done' : k === cur ? 'on' : ''}">${k < cur ? '✓ ' : ''}${PH_SHORT[p] ?? p}</span>`).join('')}</div>`;
    }
    const trip = aiTrip(s);
    if (trip && Number.isFinite(trip.dist)) {
      const key = `${ai.goal}:${ai.targetId ?? ai.voyage?.names.at(-1) ?? ''}`;
      if (this.aiStart?.key !== key) { this.aiStart = { key, d0: trip.dist }; this.aiSeqIdx = 0; }
      else this.aiStart.d0 = Math.max(this.aiStart.d0, trip.dist);
      const f = this.aiStart.d0 > 0 ? Math.max(0, Math.min(1, 1 - trip.dist / this.aiStart.d0)) : 0;
      const dist = trip.ly ? `${fmt(trip.dist / LY, 2)} ly` : fmtKm(trip.dist);
      out += `<div class="pbar"><i style="width:${(f * 100).toFixed(1)}%"></i></div><div class="note">${dist} por recorrer · ETA ${trip.eta == null ? '—' : fmtDuration(trip.eta)} · ${esc(trip.etaWhat)}</div>`;
    }
    return out;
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
    const tgtP = s.targetId ? s.kb.predict(s.targetId, s.t)?.r ?? null : null;
    let mode = this.nav.center;
    if ((mode === 'target' || mode === 'fit') && !tgtP) mode = 'ref';
    const center = mode === 'ship' ? est.r : mode === 'target' ? tgtP! : mode === 'fit' ? scale(add(est.r, tgtP!), 0.5) : orb.ref.p;
    const nrm = s.kb.planeNormal.get(sid) ?? v3(0, 0, 1);
    const e1 = anyPerp(nrm), e2 = cross(nrm, e1);
    // escala automática: apoastro o distancia a referencia; encuadre: la nave y el objetivo con margen
    const baseR = mode === 'fit' ? Math.max(len(sub(est.r, tgtP!)) * 0.62, 2e3)
      : Math.max(len(orb.rRel) * 1.6, Number.isFinite(orb.sum.ra) ? orb.sum.ra * 1.2 : len(orb.rRel) * 3, 2e3);
    const scaleM = (baseR * Math.pow(2, this.nav.zoom)) / (Math.min(W, H) / 2);
    const P = (x: Vec3) => { const d = sub(x, center); return { x: W / 2 + dot(d, e1) / scaleM, y: H / 2 - dot(d, e2) / scaleM }; };
    ctx.font = '11px ui-monospace, monospace';
    // rótulos: se dibujan al final por prioridad (objetivo, referencia, estrella, planetas…) y se omiten los que se
    // encimarían con uno ya puesto; los puntos sirven para elegir un objetivo con un clic
    const labels: { x: number; y: number; text: string; pri: number; col: string }[] = [];
    const PRI: Record<string, number> = { star: 2, planet: 3, station: 4, moon: 5 };
    this.nav.pts = [];
    let tgtQ: { x: number; y: number; r: number } | null = null;
    // pistas del modelo
    for (const tr of s.kb.tracks.values()) {
      if (tr.systemId !== sid) continue;
      const p = s.kb.predict(tr.id, s.t);
      if (!p) continue;
      const q = P(p.r);
      if (tr.kind !== 'star') this.nav.pts.push({ id: tr.id, x: q.x, y: q.y });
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
      const col = tr.kind === 'star' ? '#ffd27a' : tr.id === s.targetId ? '#ffbf4d' : tr.status === 'observado' ? '#c9d6e6' : '#b69bff';
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.arc(q.x, q.y, Math.min(rr, 60), 0, Math.PI * 2); ctx.fill();
      if (tr.id === s.targetId) tgtQ = { x: q.x, y: q.y, r: Math.min(rr, 60) };
      const pri = tr.id === s.targetId ? 0 : tr.id === orb.ref.id ? 1 : PRI[tr.kind] ?? 6;
      labels.push({ x: q.x + Math.min(rr, 60) + 4, y: q.y - 4, text: tr.name.split(' (')[0], pri, col: tr.id === s.targetId ? '#ffbf4d' : '#c9d6e6' });
    }
    const placed: { x0: number; y0: number; x1: number; y1: number }[] = [];
    for (const l of labels.sort((a, b) => a.pri - b.pri)) {
      const w = ctx.measureText(l.text).width, b = { x0: l.x - 1, y0: l.y - 11, x1: l.x + w + 1, y1: l.y + 3 };
      if (b.x1 < 0 || b.x0 > W || b.y1 < 0 || b.y0 > H) continue;
      if (placed.some(o => b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0)) continue;
      placed.push(b);
      ctx.fillStyle = l.col; ctx.fillText(l.text, l.x, l.y);
    }
    // trayectoria prevista (modelo), recalculada cada ~1,5 s
    if (performance.now() - this.nav.trajT > 1500 || this.nav.trajRef !== orb.ref.id) {
      this.nav.trajT = performance.now();
      const horizon = orb.sum.bound ? Math.min(orb.sum.T * 1.05, 40 * DAY) : 10 * DAY;
      const tj = predictTrajectory(s.kb, sid, est.r, est.v, s.t, Math.max(horizon, 600), s.maneuvers, { samples: 240 });
      // relativa al cuerpo de referencia: en el marco del sistema, una órbita baja de la Tierra se dibujaba como una recta
      // de cientos de miles de kilómetros (la Tierra avanza ≈ 30 km/s mientras tanto). Se guarda el desplazamiento
      // respecto de la referencia en cada instante y se dibuja alrededor de su posición actual
      const refAt = (t: number) => orb.ref.id && s.kb.tracks.get(orb.ref.id)?.kind !== 'star' ? s.kb.predictRV(orb.ref.id, t)?.r ?? orb.ref.p : orb.ref.p;
      for (const pt of tj.pts) pt.r = sub(pt.r, refAt(pt.t));
      for (const ev of tj.events) ev.r = sub(ev.r, refAt(ev.t));
      this.nav.traj = tj; this.nav.trajRef = orb.ref.id;
    }
    const tj = this.nav.traj?.pts.length && this.nav.trajRef === orb.ref.id ? this.nav.traj : null;
    if (tj) {
      ctx.strokeStyle = '#6fe39a'; ctx.beginPath();
      tj.pts.forEach((pt, i) => { const q = P(add(pt.r, orb.ref.p)); if (i === 0) ctx.moveTo(q.x, q.y); else ctx.lineTo(q.x, q.y); });
      ctx.stroke();
      for (const ev of tj.events) {
        // el periastro de una órbita casi circular cae en cualquier lado (ruido numérico), y el «máximo acercamiento» a
        // un cuerpo lejano no sirve en el mapa: sólo se marcan los que dicen algo
        if (ev.kind === 'periapsis' && (ev.bodyId === orb.ref.id ? orb.sum.e < 0.02 : (ev.value ?? Infinity) > 1e8)) continue;
        const q = P(add(ev.r, orb.ref.p));
        ctx.fillStyle = ev.kind === 'impacto' ? '#ff5a5a' : ev.kind === 'maniobra' ? '#ffbf4d' : '#6fe39a';
        ctx.fillRect(q.x - 3, q.y - 3, 6, 6);
        if (ev.kind !== 'periapsis') ctx.fillText(ev.text, q.x + 6, q.y + 12);
      }
    }
    const qs = P(est.r);
    ctx.strokeStyle = '#6fe39a'; ctx.beginPath(); ctx.moveTo(qs.x, qs.y - 6); ctx.lineTo(qs.x + 5, qs.y + 5); ctx.lineTo(qs.x - 5, qs.y + 5); ctx.closePath(); ctx.stroke();
    const ss = s.kb.ship.sigR / scaleM;
    if (ss > 3) { ctx.strokeStyle = 'rgba(111,227,154,.5)'; ctx.beginPath(); ctx.arc(qs.x, qs.y, Math.min(ss, 2000), 0, Math.PI * 2); ctx.stroke(); }
    // objetivo: anillo, línea desde la nave con la distancia y, si queda fuera del mapa, una flecha en el borde
    if (tgtQ && tgtP) {
      const tq = tgtQ as { x: number; y: number; r: number };
      const inside = tq.x > 0 && tq.x < W && tq.y > 0 && tq.y < H;
      ctx.strokeStyle = 'rgba(255,191,77,.55)'; ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(qs.x, qs.y); ctx.lineTo(tq.x, tq.y); ctx.stroke(); ctx.setLineDash([]);
      const dT = len(sub(tgtP, est.r));
      if (inside) {
        ctx.strokeStyle = '#ffbf4d'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(tq.x, tq.y, Math.max(tq.r + 5, 8), 0, Math.PI * 2); ctx.stroke(); ctx.lineWidth = 1;
        const mx = (qs.x + tq.x) / 2, my = (qs.y + tq.y) / 2;
        if (Math.hypot(tq.x - qs.x, tq.y - qs.y) > 70) { ctx.fillStyle = 'rgba(255,191,77,.9)'; ctx.fillText(fmtKm(dT), mx + 6, my - 6); }
      } else {
        const dx = tq.x - W / 2, dy = tq.y - H / 2, k = Math.min((W / 2 - 16) / Math.abs(dx || 1e-9), (H / 2 - 16) / Math.abs(dy || 1e-9));
        const ax = W / 2 + dx * k, ay = H / 2 + dy * k, a = Math.atan2(dy, dx);
        ctx.fillStyle = '#ffbf4d'; ctx.beginPath();
        ctx.moveTo(ax + Math.cos(a) * 9, ay + Math.sin(a) * 9); ctx.lineTo(ax + Math.cos(a + 2.5) * 8, ay + Math.sin(a + 2.5) * 8); ctx.lineTo(ax + Math.cos(a - 2.5) * 8, ay + Math.sin(a - 2.5) * 8);
        ctx.closePath(); ctx.fill();
        const txt = `${s.kb.tracks.get(s.targetId!)?.name ?? ''} · ${fmtKm(dT)}`, tw = ctx.measureText(txt).width;
        ctx.fillText(txt, Math.max(4, Math.min(W - tw - 4, ax - tw / 2)), ay + (ay > H / 2 ? -12 : 20));
      }
    }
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
        ${this.skipHtml()}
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
    // un viaje elegido en la CARTA lo arma solo el piloto IA: esta pestaña es para un salto a mano
    const voy = s.ai.active && s.ai.goal === 'voyage' ? s.ai.voyage : null;
    const galSt = !voy && this.gal.sel ? s.u.catalog?.stars.find(x => x.id === this.gal.sel) : null;
    const galPlan = galSt ? this.selPlan()?.plan : null;
    const banner = voy
      ? `<div class="box next"><b class="cy">Viaje en curso a ${esc(voy.names.at(-1) ?? '')}</b> — el piloto IA arma cada salto solo (salto ${Math.min(voy.leg, voy.route.length - 1) + 1} de ${voy.route.length}). No hace falta tocar nada acá.<div class="row"><button data-act="gotab" data-v="gal">Ver el viaje en la CARTA</button></div></div>`
      : galSt ? `<div class="box next"><b class="cy">Destino en la CARTA: ${esc(this.starLabel(galSt))}</b>${galPlan ? ` — ${galPlan.hops === 1 ? 'un salto' : `${galPlan.hops} saltos`}, ya calculado${galPlan.hops === 1 ? '' : 's'}. Para partir no hace falta esta pestaña: «Navegar con la IA» en la CARTA arma y forma cada salto.` : '.'}<div class="row"><button data-act="gotab" data-v="gal">Ir a la CARTA</button></div></div>`
      : `<p class="note">Salto manual: elegí sistema, lado de salida y velocidad, CARGAR PLAN y FORMAR CAMPO. Para ir a otra estrella sin calcular nada, usá la CARTA.</p>`;
    return `${banner}<h3>Salto manual · destino</h3>
      <div class="row"><span class="lbl">Sistema</span><select data-bind="wdest">${systems.map(x => `<option value="${x.def.id}" ${this.wp.dest === x.def.id ? 'selected' : ''}>${esc(x.def.name)} (${esc(x.def.catalogId)})</option>`).join('')}</select></div>
      ${destTr ? `<p class="note">Último dato de ${esc(destTr.name)}: luz emitida hace ${ageTxt(s.t - destTr.lastEmit)}.</p>` : ''}
      <div class="row"><span class="lbl">Salir cerca de</span><select data-bind="wcenter">${centers.map(t => `<option value="${t.id}" ${this.wp.center === t.id ? 'selected' : ''}>${esc(t.name)} (${t.status})</option>`).join('')}</select></div>
      <div class="row"><span class="lbl">Acimut ${fmt(this.wp.az, 0)}°</span><input type="range" min="0" max="359" step="1" data-bind="waz" value="${this.wp.az}"></div>
      <div class="row"><span class="lbl">Elevación ${fmt(this.wp.el, 0)}°</span><input type="range" min="-80" max="80" step="1" data-bind="wel" value="${this.wp.el}"></div>
      <p class="note">0° = del lado opuesto a la estrella (noche); 90°/270° = terminadores; 180° = hacia la estrella. La distancia la fija el nivel isopotencial.</p>
      <div class="row"><span class="lbl">Velocidad efectiva ${fmt(this.wp.vEff, 0)} c</span><input type="range" min="${WARP.vMinC}" max="${WARP.vMaxC}" step="10" data-bind="wveff" value="${this.wp.vEff}"></div>
      <div class="row"><label><input type="checkbox" data-bind="wres" ${this.wp.reserve ? 'checked' : ''}> Reservar energía para abortar</label> <label><input type="checkbox" data-bind="walt" ${this.wp.alt ? 'checked' : ''}> Salida alternativa (lado opuesto)</label></div>
      <canvas id="warpmap" class="map" width="416" height="300"></canvas>
      <p class="note">Curva violeta: superficie isopotencial de tu nivel actual según el modelo. Rojo punteado: zonas de marea. Bandas: regiones inferidas.</p>
      ${sol ? `<h3>Solución ${sol.ok ? '<span class="ok">válida</span>' : '<span class="bad">con problemas</span>'}</h3>
      <div class="kv">
        <span class="k">Nivel de partida Φ</span><span>${fmt(sol.phiEntry / 1e6, 3)} MJ/kg</span>
        <span class="k">Distancia</span><span>${sol.distance > 0.01 * LY ? fmt(sol.distance / LY, 3) + ' ly' : fmtKm(sol.distance)}</span>
        <span class="k">Tránsito</span><span>${fmtDuration(sol.tTransit)} (+15 s de formación)</span>
        <span class="k">Llegada (MT)</span><span>${fmtDate(sol.tArrive)}</span>
        <span class="k">Referencia al llegar</span><span>${esc(sol.refName)}</span>
        <span class="k">Velocidad al llegar</span><span>${fmtSpeed(len(sol.vRel))} rel. ${esc(sol.refName)} (se conserva)</span>
        <span class="k">Órbita al llegar</span><span>${sol.orbit ? `peri ${fmtKm(sol.orbit.rp)} · ${Number.isFinite(sol.orbit.ra) ? 'apo ' + fmtKm(sol.orbit.ra) : 'escape'}` : '—'}</span>
        <span class="k">τ en la salida</span><span class="${sol.tauExit < WARP.tauMax ? 'ok' : 'bad'}">${sol.tauExit.toExponential(1)} s⁻²</span>
        <span class="k">Dispersión del campo</span><span>±${fmtKm(sol.sigmaDisp)}</span>
        <span class="k">Error del modelo</span><span class="${sol.sigmaModel > 5e8 ? 'warnc' : ''}">±${fmtKm(sol.sigmaModel)}</span>
        <span class="k">Energía requerida</span><span class="${sol.energy > s.ship.accumulator ? 'bad' : ''}">${fmtEnergy(sol.energy)} (acumulador ${fmtEnergy(s.ship.accumulator)})</span>
        <span class="k">Potencia de sostén</span><span>${fmtPower(sol.holdP)}${sol.holdP > holdBudget() ? ' <span class="warnc">(supera la generación: usa acumulador)</span>' : ''}</span>
        <span class="k">Calor de sostén</span><span>${fmtEnergy(sol.heatEstimate)} al circuito primario (+${fmtEnergy(WARP.formationEnergy * WARP.formationHeatFrac + WARP.exitHeat)} al anillo)</span>
      </div>
      ${sol.problems.length ? `<div class="box alarm">${sol.problems.map(esc).join('<br>')}</div>` : ''}
      ${sol.warnings.length ? `<div class="box"><span class="warnc">${sol.warnings.map(esc).join('<br>')}</span></div>` : ''}
      ${this.wp.alts ? `<p class="note">Alternativa (lado opuesto): ${this.wp.alts.ok ? 'válida' : 'con problemas'}, ±${fmtKm(this.wp.alts.sigmaTotal)}.</p>` : ''}` : '<p class="note">Sin solución.</p>'}
      <div class="row"><button data-act="loadplan" class="big" ${sol && sol.ok ? '' : 'disabled'}>CARGAR PLAN</button>
      <button data-act="form" class="big ${bl.length ? '' : 'on'}" ${forming ? 'disabled' : ''}>${forming ? 'FORMANDO…' : 'FORMAR CAMPO'}</button></div>
      ${bl.length ? `<div class="box"><b>Condiciones pendientes</b><br>${bl.map(esc).join('<br>')}</div>` : '<p class="ok">Todas las condiciones de formación se cumplen.</p>'}
      <p class="note">Reglas del motor (ficción): sólo une puntos de igual potencial; conserva tu velocidad relativa al cuerpo de referencia; no se forma si τ ≥ ${WARP.tauMax.toExponential(0)} s⁻² (zona de marea); no hay maniobras dentro de la burbuja.</p>`;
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
      return `<button data-act="inst" data-v="${id}" class="${on ? 'on' : ''}" data-desc="${esc(INSTRUMENTS[id].desc)}">${esc(INSTRUMENTS[id].name.split(' ')[0])} · ${fmtPower(INSTRUMENT_POWER[id])}${extra}</button>`;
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
    return `${s.docked ? `<div class="row"><button data-act="undock" class="warn">Desacoplar de ${stationDef(s.docked)?.short ?? 'la estación'}</button><span class="note">También con el pulsador protegido DESACOPLE del pedestal.</span></div>` : ''}
      <h3>Energía y potencia</h3>
      <div class="row"><span class="lbl">Reactor ${fmt(s.reactorSet * 100, 0)} %</span><input type="range" min="0" max="1" step="0.01" data-bind="reactor" value="${s.reactorSet}"></div>
      <div class="row"><span class="lbl">Carga acumulador ${fmtPower(s.accChargeSet)}${s.accChargeSet > 0 && s.tel.accChargeActual < s.accChargeSet * 0.98 && s.accumulator < SHIP.accumulator.capacity ? ` <span class="warnc">(entra ${fmtPower(s.tel.accChargeActual)}: falta generación)</span>` : ''}</span><input type="range" min="0" max="${SHIP.accumulator.maxCharge}" step="10000" data-bind="accset" value="${s.accChargeSet}"></div>
      <div class="kv"><span class="k">Generación</span><span>${fmtPower(t.powerGen)} eléctricos (${fmtPower(t.powerGen / 0.25)} térmicos)</span>
      <span class="k">Consumo</span><span>${fmtPower(t.powerLoad)}</span>
      <span class="k">Batería</span><span>${fmtEnergy(s.battery)} / ${fmtEnergy(SHIP.battery.capacity)}</span>
      <span class="k">Acumulador</span><span>${fmtEnergy(s.accumulator)} / ${fmtEnergy(SHIP.accumulator.capacity)}${s.accChargeSet > 0 && s.accumulator < SHIP.accumulator.capacity ? ` · lleno en ${fmtDuration((SHIP.accumulator.capacity - s.accumulator) / Math.max(1, Math.min(s.accChargeSet, s.tel.accChargeActual || s.accChargeSet) * 0.92))}` : ''}</span></div>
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
      <div class="kv"><span class="k">LH₂</span><span>${SHIP.dropTank.slots ? `${fmtMass(lh2Total(s))} (central ${fmtMass(s.lh2)})` : fmtMass(s.lh2)} · fuga térmica ${fmtPower(t.tankHeat)}</span>
      ${SHIP.dropTank.slots ? `<span class="k">Tanques desmontables</span><span>${s.tanks?.length ?? 0} de ${SHIP.dropTank.slots} acoplados${s.tanks?.length ? ` · ${s.tanks.map(x => fmt(x / 1e3, 0)).join(' · ')} t` : ''}${emptyCount(s) ? ` · <span class="warnc">${emptyCount(s)} vacíos acoplados (masa muerta)</span>` : ''}</span>` : ''}
      <span class="k">Δv a bordo</span><span>${fmt(fsDv(fuelState(s)) / 1e3, 2)} km/s (por etapas, con ${fmt(SHIP.reserveFrac * 100, 0)} % del central de reserva)</span>
      <span class="k">Tanque al Sol</span><span class="${t.tankExposure < 0.35 ? 'ok' : ''}">${fmt(t.tankExposure * 100, 0)} %${s.systemId !== 'transito' && t.irradiance > 0 ? ` · hierve ${fmt(tankBoilRate(s, t.irradiance, t.illuminated, s.cryo, t.tankExposure) * 86400, 0)} kg/día${t.tankExposure > 0.35 ? ` (con sombra: ${fmt(tankBoilRate(s, t.irradiance, t.illuminated, s.cryo, SHADE_EXPOSURE) * 86400, 0)})` : ''}` : ''}</span>
      <span class="k">Ebullición acumulada</span><span>${fmtMass(s.boiloff)}</span>
      <span class="k">Hidracina</span><span>${fmt(s.n2h4, 1)} kg</span>
      <span class="k">Masa total</span><span>${fmtMass(shipMass(s))}${s.cargo ? ` (carga ${fmtMass(s.cargo)})` : ''}</span></div>
      ${SHIP.dropTank.slots ? (() => {
        const sim = this.sim, r = s.tankRelease, armed = sim.tankArmUntilMs > performance.now(), why = releaseBlocker(sim);
        const st = r ? `soltando ${r.desc} (≈ ${Math.max(0, Math.ceil(RELEASE_DURATION - (sim.t - r.t0)))} s)` : why ? `no disponible: ${why}` : `${armed ? 'ARMADA: ' : ''}se soltaría ${releaseText(sim)}`;
        const pairBtns = Array.from({ length: SHIP.dropTank.slots / 2 }, (_, j) => {
          const ix = pairIdx(s, j), lh = ix.reduce((a, i) => a + (s.tanks ?? [])[i], 0);
          const tag = !ix.length ? '—' : ix.every(i => (s.tanks ?? [])[i] <= TANK_RESIDUAL) ? 'vacío' : `${fmt(lh / 1e3, 0)} t`;
          return `<button data-act="tanksel" data-v="${j}" class="${sim.tankSel === j ? 'on' : ''}" ${ix.length ? '' : 'disabled'}>Par ${j + 1} · ${tag}</button>`;
        }).join('');
        return `<div class="row">${pairBtns}</div><div class="row"><button data-act="armrelease" class="${armed ? 'on' : ''}" ${why && !armed ? 'disabled' : ''}>Armar liberación</button><button data-act="releasetanks" ${armed && !why ? '' : 'disabled'}>Soltar par</button></div>
      <p class="note">Tanques: ${st}. Elegí un par para soltarlo aunque tenga LH₂; sin elegir se sueltan los pares vacíos. Los mismos mandos están en el panel del techo (sección TANQUES DESMONTABLES).</p>`;
      })() : ''}
      <div class="row"><button data-act="cryo" class="${s.cryo ? 'on' : ''}">Criocooler ${s.cryo ? 'encendido (22 kW)' : 'apagado'}</button><button data-act="shade" class="${this.sim.ap.point === 'sombra' ? 'on' : ''}" ${s.docked ? 'disabled' : ''}>Sombra: popa al Sol (U)</button></div>
      <h3>Tripulación</h3>
      <div class="row"><button data-act="shelter" class="${s.shelter ? 'on' : ''}">${s.shelter ? 'En el refugio (×0,25)' : 'Ir al refugio de tormentas'}</button></div>
      <div class="kv"><span class="k">Dosis</span><span>${fmt(s.dose * 1e3, 2)} mSv (límite de misión 250 mSv)</span><span class="k">Suministros</span><span>${fmt(s.supplies, 1)} días</span></div>
      <h3>Componentes</h3>${comps}
      <p class="note">Dron: ${s.drone === 'bay' ? 'en la bahía' : s.drone === 'out' ? 'afuera' : 'perdido'}.</p>`;
  }

  // ── GALAXIA ────────────────────────────────────────────────────────────────
  /** Nombre en la carta: los dos sistemas del escenario con su nombre de misión. */
  private starLabel(st: CatalogStar) { return st.id === 'hd-191408' ? 'HR 7703 · Umbral' : st.id === 'hd-191849' ? 'GJ 784' : st.id === 'sol' ? 'Sol · Selene' : displayName(st.name); }
  private hereStar(): CatalogStar | null {
    const s = this.sim, sid = s.ship.systemId === 'transito' ? s.warp.transit!.fromSystem : s.ship.systemId;
    const id = starIdForSys(sid);
    return s.u.catalog?.stars.find(x => x.id === id) ?? null;
  }
  private pickStar(id: string) {
    const st = this.sim.u.catalog?.stars.find(x => x.id === id), here = this.hereStar();
    if (!st) return;
    if (this.gal.sel !== id) this.gal.final = '';
    this.gal.sel = id;
    if (here) { const d = Math.hypot(st.p[0] - here.p[0], st.p[1] - here.p[1], st.p[2] - here.p[2]); if (d > this.gal.radius * 0.95) this.gal.radius = Math.min(120, d * 1.15); }
  }
  /** Ruta al destino elegido (se recalcula si cambia el sistema actual o el destino). */
  private selRoute() {
    const s = this.sim, here = this.hereStar();
    const key = `${here?.id}|${this.gal.sel}`;
    if (key !== this.gal.routeKey && this.gal.sel) {
      this.gal.routeKey = key;
      const r = voyageRoute(s, this.gal.sel);
      this.gal.route = r.route; this.gal.routeWhy = r.why;
    }
    return this.gal.route;
  }
  /** Plan de saltos al destino elegido: la ruta queda en caché; la salida de la marea y la carga se recalculan cada 2 s. */
  private selPlan(): VoyagePreview | null {
    if (!this.gal.sel) return null;
    this.selRoute();
    const key = `${this.gal.routeKey}|${this.gal.final}`, now = performance.now();
    if (key !== this.gal.pvKey || now - this.gal.pvT > 2000) {
      this.gal.pvKey = key; this.gal.pvT = now;
      this.gal.pv = voyagePreview(this.sim, this.gal.sel, this.gal.final || null, { route: this.gal.route, why: this.gal.routeWhy });
    }
    return this.gal.pv;
  }

  /** Resumen del plan en una línea, junto al botón para partir. */
  private jumpSummaryHtml(pv: VoyagePreview): string {
    const p = pv.plan!;
    return `<div class="jsum">Plan: <b>${p.hops === 1 ? 'un salto directo' : `${p.hops} saltos`}</b>${p.stops.length ? ` (escala en ${p.stops.map(esc).join(', ')})` : ''} · ≈ ${fmtDuration(p.tTotal)} · ${fmtEnergy(p.energyTotal)}${p.lh2 > 0 ? ` · ${fmt(p.lh2 / 1000, 1)} t de LH₂` : ''}${p.suppliesOk ? '' : ' · <span class="bad">no alcanza el soporte vital</span>'} <span class="dim">— detalle abajo</span></div>`;
  }

  /** Plan de saltos: tabla por tramo y lo que cuesta (alcance, consumo, tiempo y soporte vital). */
  private jumpPlanHtml(pv: VoyagePreview): string {
    const p = pv.plan!, s = this.sim, esc0 = p.escape;
    const here = this.hereStar(), rows = p.legs.map((l, i) => `<span class="num">${i + 1}</span><span>${esc(i === 0 && here ? this.starLabel(here) : l.from)} → <b>${esc(l.to)}</b>${i < p.legs.length - 1 ? ' <span class="dim">(escala)</span>' : ''}</span><span class="num">${fmt(l.dLy, 1)} ly</span><span class="num">${fmtDuration(l.tTransit)}</span><span class="num">±${fmtKm(l.sigma)}</span>`).join('');
    const prep = esc0
      ? esc0.carry
        ? `salir de la esfera de ${esc(esc0.body)} para llevar su velocidad orbital: encendido de ${fmt(esc0.dv, 0)} m/s (≈ ${fmt(p.lh2 / 1000, 1)} t de LH₂) y ≈ ${fmtDuration(esc0.t)} hasta alejarse`
        : `salir de la zona de marea de ${esc(esc0.body)} (hasta ${fmtKm(esc0.rTidal)}), donde no se puede formar el campo: ${esc0.dv > 0 ? `encendido prógrado de ${fmt(esc0.dv, 0)} m/s (≈ ${fmt(p.lh2 / 1000, 1)} t de LH₂) y ` : ''}≈ ${fmtDuration(esc0.t)} de subida`
      : 'ya estás fuera de toda zona de marea: se puede formar el campo acá';
    const charge = p.charge0 > 60 ? `cargar el acumulador de ${fmtEnergy(s.ship.accumulator)} a ${fmtEnergy(p.energyNeed)} (≈ ${fmtDuration(p.charge0)}${esc0 ? ', en paralelo' : ''})` : `acumulador cargado (${fmtEnergy(s.ship.accumulator)})`;
    return `<h3>Plan de saltos <span class="dim">· calculado al elegir el destino</span></h3>
      <div class="jplan"><span class="dim">#</span><span class="dim">Tramo</span><span class="dim">Distancia</span><span class="dim">Tránsito</span><span class="dim">Salida</span>${rows}</div>
      <div class="kv">
        <span class="k">Saltos</span><span>${p.hops === 1 ? 'salto directo, sin escalas' : `${p.hops} saltos · ${p.stops.length === 1 ? 'una escala' : `${p.stops.length} escalas`} (${p.stops.map(esc).join(', ')})`}</span>
        <span class="k">Alcance</span><span class="ok">tramo más largo ${fmt(p.maxLegLy, 1)} ly de ${fmt(p.rangeLy, 1)} ly posibles por salto</span>
        <span class="k">Antes del 1.º</span><span>${prep}; ${charge}</span>
        <span class="k">Consumo</span><span>${fmtEnergy(p.energyUsed)} por salto (formación y nivelación), ${fmtEnergy(p.energyTotal)} en total, del reactor: el pliegue no gasta propulsante. Antes de cada salto se juntan ${fmtEnergy(p.energyNeed)} para poder abortar.</span>
        <span class="k">Velocidad</span><span>${p.legs[0].vEffC} c, la que el reactor sostiene solo</span>
        <span class="k">Tiempo</span><span>≈ ${fmtDuration(p.tTotal)}: ${fmtDuration(p.tTransit)} en tránsito y ${fmtDuration(p.tPrep)} de preparación${p.hops > 1 ? ` (en cada escala, ≈ ${fmtDuration(p.legs[1].prep)} para recargar)` : ''}, más el enfriado del anillo si hace falta</span>
        <span class="k">Soporte vital</span><span class="${p.suppliesOk ? 'ok' : 'bad'}">${fmt(p.supplies, 0)} días a bordo: ${p.suppliesOk ? 'alcanza' : 'no alcanza para el viaje'}</span>
      </div>
      ${pv.carry ? '<p class="note warnc">El destino final está en otro nivel de energía: a este plan se suma la transferencia con el motor al llegar (meses; ver abajo).</p>' : ''}
      <p class="note">Estimación con el modelo de hoy. El piloto IA resuelve cada salto al armarlo (lado de salida, nivel isopotencial, dispersión real). Para planificar un salto a mano: pestaña PLIEGUE.</p>`;
  }

  /** Qué hacer ahora en la CARTA, para quien no conoce el flujo. */
  private galNextStepHtml(sel: CatalogStar | null, pv: VoyagePreview | null): string {
    const s = this.sim, here = this.hereStar();
    const step = (n: string, html: string, cls = '') => `<div class="box next ${cls}"><b class="cy">${n}</b> ${html}</div>`;
    if (s.ship.systemId === 'transito') return step('En tránsito', 'Elegí el próximo destino: el plan se calcula desde la estrella de llegada.');
    if (!sel) return step('Paso 1 de 2 · Elegí un destino', 'Escribí abajo el nombre de una estrella o de un planeta conocido (por ejemplo «Sol» o «Tierra»), o hacé clic en una estrella del mapa. El plan de saltos se calcula solo.');
    if (here?.id === sel.id) return step('Ya estás en este sistema', this.gal.final ? `Pulsá «Ir con la IA a ${esc(s.kb.tracks.get(this.gal.final)?.name ?? '')}».` : 'Elegí un cuerpo en «Al llegar» (o en NAV) para ir con la IA, o buscá otra estrella.');
    if (!pv?.plan) return step('No se puede llegar', `${esc(pv?.why ?? 'sin ruta')} Elegí otro destino.`, 'alarm');
    const p = pv.plan, pre: string[] = [];
    if (s.ship.docked && !s.settings.aiUndock) pre.push(`estás acoplada: marcá «Desacoplar sola» abajo o desacoplá vos (pedestal DESACOPLE)`);
    if (!p.suppliesOk) pre.push('el soporte vital no alcanza para el viaje');
    const confirms = s.settings.aiWarpConfirm !== false ? ` Te pide confirmar cada salto (${p.hops === 1 ? 'una vez' : `${p.hops} veces`}).` : ' Forma cada campo sin preguntar.';
    return step('Paso 2 de 2 · Partí', `Revisá el plan y pulsá <b>«Navegar con la IA»</b>: la IA hace ${p.hops === 1 ? 'el salto' : `los ${p.hops} saltos`} y las escalas sola.${confirms}${pre.length ? `<br><span class="warnc">Antes: ${pre.join('; ')}.</span>` : ''}`);
  }

  /** Viaje en curso: etapa, fases, qué hace la IA y qué te toca a vos. */
  private voyageStatusHtml(): string {
    const s = this.sim, ai = s.ai, v = ai.voyage!;
    const n = v.route.length, leg = Math.min(v.leg, n - 1);
    let todo = '<span class="dim">No tenés que hacer nada: la IA sigue sola. Podés acelerar el tiempo.</span>';
    if (v.awaitConfirm) todo = `<b class="warnc">Te toca: confirmá el salto a ${esc(v.names[leg] ?? '')}.</b> Formar el campo gasta ${fmtEnergy(WARP.formationEnergy)} y desde ahí no hay vuelta atrás, salvo abortar el tránsito.<div class="row"><button data-act="voyconfirm" class="warn big">Confirmar pliegue</button></div>`;
    else if (s.ship.docked && !s.settings.aiUndock) todo = `<b class="warnc">Te toca: desacoplar.</b> La IA no desacopla sola (Ajustes → Juego → Desacople automático).<div class="row"><button data-act="voyundock" class="warn big">Desacoplar y partir</button></div>`;
    return `<div class="box next"><b class="cy">Viaje a ${esc(v.names.at(-1) ?? '')}</b> <span class="dim">· salto ${leg + 1} de ${n}${n > 1 ? `, hacia ${esc(v.names[leg] ?? '')}` : ''}${ai.phase === 'ruta' ? '' : ` · ${PHASE_LABEL[ai.phase]}`}</span>
      ${this.aiProgressHtml()}${ai.note ? `<span class="note">${esc(ai.note)}</span>` : ''}<div class="note">${todo}</div>
      <div class="row"><button data-act="ai" data-v="off">Desconectar la IA</button></div></div>`;
  }

  private galHtml(): string {
    const s = this.sim, cat = s.u.catalog, here = this.hereStar();
    const ai = s.ai;
    const nrm = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const dHere = (st: CatalogStar) => here ? Math.hypot(st.p[0] - here.p[0], st.p[1] - here.p[1], st.p[2] - here.p[2]) : st.d;
    // búsqueda: por nombre o designación, sin tildes ni espacios; primero las que empiezan así, después las más cercanas
    let results = '';
    const q = nrm(this.gal.q);
    if (cat && q.length >= 2) {
      const hits = cat.stars
        .map(st => { const n = nrm(this.starLabel(st)), n2 = nrm(st.name), n3 = nrm(st.id); const i = Math.min(...[n, n2, n3].map(x => { const k = x.indexOf(q); return k < 0 ? 99 : k; })); return { st, i }; })
        .filter(h => h.i < 99)
        .sort((a, b) => (a.i === 0 ? 0 : 1) - (b.i === 0 ? 0 : 1) || dHere(a.st) - dHere(b.st))
        .slice(0, 8);
      // cuerpos conocidos (planetas, lunas, estaciones, sondas) de cualquier sistema: se eligen con su estrella
      const KINDS: Record<string, string> = { planet: 'planeta', moon: 'luna', station: 'estación', probe: 'sonda' };
      const bodyHits = [...s.kb.tracks.values()]
        .filter(tr => KINDS[tr.kind])
        .map(tr => { const k = nrm(tr.name).indexOf(q); const st = cat.stars.find(x => x.id === starIdForSys(tr.systemId)); return { tr, st, i: k < 0 ? 99 : k }; })
        .filter(h => h.i < 99 && h.st)
        .sort((a, b) => (a.i === 0 ? 0 : 1) - (b.i === 0 ? 0 : 1) || dHere(a.st!) - dHere(b.st!))
        .slice(0, 6);
      const bodyRows = bodyHits.map(({ tr, st }) => { const d = dHere(st!), on = this.gal.final === tr.id; return `<button class="trow ${on ? 'on' : ''}" data-act="galbody" data-v="${tr.id}"><span>${on ? '◆' : '◇'} ${esc(tr.name)}</span><span class="dim">${KINDS[tr.kind]} de ${esc(this.starLabel(st!))}${here?.id === st!.id ? ' · aquí' : ''}</span><span class="num">${fmt(d, 1)} ly</span></button>`; }).join('');
      const starRows = hits.map(({ st }) => { const d = dHere(st); return `<button class="trow ${this.gal.sel === st.id && !this.gal.final ? 'on' : ''}" data-act="galpick" data-v="${st.id}"><span>${this.gal.sel === st.id ? '◆' : '◇'} ${esc(this.starLabel(st))}</span><span class="dim">${esc(st.spec || '?')}${st.exo ? ' · planetas' : ''}${here?.id === st.id ? ' · aquí' : d <= HOP_MAX_LY ? ' · 1 salto' : ' · con escalas'}</span><span class="num">${fmt(d, 1)} ly</span></button>`; }).join('');
      results = bodyRows || starRows ? `<div class="tlist">${bodyRows}${starRows}</div>` : '<p class="note">Sin coincidencias: ni estrellas del catálogo ni cuerpos conocidos.</p>';
    }
    // destino elegido: plan de saltos (calculado solo), siguiente paso y orden al piloto IA
    let dest = '';
    const sel = this.gal.sel ? cat?.stars.find(x => x.id === this.gal.sel) : null;
    const voyaging = ai.active && ai.goal === 'voyage';
    const pv = sel ? this.selPlan() : null;
    if (sel) {
      const route = this.selRoute(), sp = stellarFromSpectral(sel.spec), d = dHere(sel);
      const legs = route?.legs ?? [];
      const isHere = here?.id === sel.id;
      dest = `<div class="box"><b class="cy">${esc(this.starLabel(sel))}</b> <span class="dim">${esc(sel.spec || '?')} · ${esc(sp.label)}</span>
        <div class="kv"><span class="k">Distancia</span><span>${isHere ? 'estás aquí' : `${fmt(d, 2)} ly · su luz es de hace ${fmt(d, 1)} años`}</span>
        <span class="k">Planetas</span><span>${(() => {
          const known = [...s.kb.tracks.values()].filter(t => t.systemId === sysIdForStar(sel.id) && (t.kind === 'planet' || t.kind === 'moon')).length;
          if (known) return `${known} conocidos (órbitas en el modelo)`;
          return `${sel.pl?.length ? `${sel.pl.length} catalogados (órbitas desconocidas)` : 'ninguno registrado'}${sel.id !== 'hd-191408' && sel.id !== 'hd-191849' && sel.id !== 'sol' ? ' · se generan al llegar (ficticios)' : ''}`;
        })()}</span></div>
        ${isHere ? '' : pv?.plan ? this.jumpSummaryHtml(pv) : `<div class="box alarm"><b>Sin ruta de pliegue</b><br>${esc(this.gal.routeWhy ?? 'sin ruta')}</div>`}
        ${(() => {
          // destino compuesto (opcional): un objetivo conocido del sistema de llegada
          const dsid = sysIdForStar(sel.id);
          const KIND: Record<string, string> = { station: 'encuentro y acople', probe: 'quedarse junto a ella', planet: s.settings.aiOrbitInsert !== false ? 'entrar en órbita' : 'orientarse', moon: s.settings.aiOrbitInsert !== false ? 'entrar en órbita' : 'orientarse' };
          const opts = [...s.kb.tracks.values()].filter(t => t.systemId === dsid && t.kind !== 'star' && KIND[t.kind]);
          // un planeta de otro nivel de energía: la IA lleva la velocidad orbital (más tiempo de viaje); se avisa antes
          const fin = this.gal.final ? s.kb.tracks.get(this.gal.final) : null;
          const pl = fin ? planetOf(s, fin.id, dsid) : null;
          const carryNote = pl && s.ship.systemId !== 'transito' && !levelReaches(s, dsid, pl)
            ? `<p class="note">${esc(s.kb.tracks.get(pl)!.name)} está en otro nivel de energía que el de partida: el salto no puede salir dentro de su esfera. La IA sale antes de la esfera de este planeta para llevar su velocidad orbital (≈ 30 km/s), espera en la última escala a que esa velocidad apunte hacia donde va ${esc(s.kb.tracks.get(pl)!.name)} y, al llegar, la lleva hasta él una transferencia con el motor y una captura elíptica. El tránsito estimado arriba no lo incluye: suma meses (a la Tierra desde HR 7703, ≈ 8 meses en total, casi todo la transferencia final) y ≈ 3 km/s de LH₂.</p>` : '';
          return `<div class="row"><span class="lbl">Al llegar</span><select data-bind="galfinal"><option value="">nada: devolver el mando</option>${opts.map(t => `<option value="${t.id}" ${this.gal.final === t.id ? 'selected' : ''}>${esc(t.name)} — ${KIND[t.kind]}</option>`).join('')}</select></div>${opts.length ? carryNote : `<p class="note">Los cuerpos de ${esc(this.starLabel(sel))} no se conocen todavía: se descubren al llegar observando (CIENCIA → cámara, modo barrido).</p>`}`;
        })()}
        ${!isHere && route && legs.length && !voyaging ? `<div class="row"><label><input type="checkbox" data-bind="galconfirm" ${s.settings.aiWarpConfirm !== false ? 'checked' : ''}> Pedirme confirmación antes de cada salto</label></div>
        ${s.ship.docked ? `<div class="row"><label><input type="checkbox" data-bind="galundock" ${s.settings.aiUndock ? 'checked' : ''}> Desacoplar sola de ${esc(stationDef(s.ship.docked)?.short ?? 'la estación')} al partir</label></div>` : ''}` : ''}
        <div class="row">${isHere && this.gal.final
          ? `<button data-act="galgo" class="big">Ir con la IA a ${esc(s.kb.tracks.get(this.gal.final)?.name ?? '')}</button>`
          : `<button data-act="voyage" class="big ${voyaging ? 'on' : route && legs.length ? 'go' : ''}" ${route && legs.length && !voyaging ? '' : 'disabled'}>${voyaging ? 'Viaje en curso' : 'Navegar con la IA'}</button>`}<button data-act="galclear">Quitar destino</button></div>
        ${!isHere && pv?.plan ? this.jumpPlanHtml(pv) : ''}</div>`;
    }
    return `<h3>Navegación entre estrellas</h3>
      ${voyaging ? this.voyageStatusHtml() : this.galNextStepHtml(sel ?? null, pv)}
      <div class="row"><input type="search" data-bind="galq" placeholder="Buscar estrella o planeta: Próxima, Tau Ceti, GJ 784, Tierra, Cierzo…" value="${esc(this.gal.q)}" style="flex:1"></div>
      ${results}${dest}
      <h3>Espacio profundo (modelo galáctico de Imperial)</h3>
      <canvas id="galmap" class="map" width="416" height="400"></canvas>
      <p class="note">Estrellas reales a ${fmt(this.gal.radius, 0)} ly de tu posición. Cada una se ve como era cuando partió su luz: la etiqueta indica su antigüedad. Clic sobre una estrella para elegirla; arrastrar para girar; rueda para la escala. Línea cian: corredor de exploración; ámbar: ruta del viaje.</p>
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
    this.gal.pts = [];
    for (const { st, q } of stars) {
      this.gal.pts.push({ id: st.id, x: q.x, y: q.y });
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
    // ruta del viaje (elegida o en curso) y destino resaltado
    const voy = s.ai.active && s.ai.goal === 'voyage' ? s.ai.voyage : null;
    const routeIds = voy ? voy.route.slice(voy.leg) : (this.gal.sel ? this.selRoute()?.legs.map(l => l.starId) ?? [] : []);
    const hereSt = cat.stars.find(x => x.id === starIdForSys(sid));
    if (routeIds.length && hereSt) {
      ctx.strokeStyle = '#ffbf4d'; ctx.lineWidth = 1.6; ctx.setLineDash([]);
      ctx.beginPath(); let q0 = proj(hereSt.p); ctx.moveTo(q0.x, q0.y);
      for (const id of routeIds) { const st = cat.stars.find(x => x.id === id); if (!st) continue; const q1 = proj(st.p); ctx.lineTo(q1.x, q1.y); q0 = q1; }
      ctx.stroke(); ctx.lineWidth = 1;
      for (const id of routeIds.slice(0, -1)) { const st = cat.stars.find(x => x.id === id); if (!st) continue; const q1 = proj(st.p); ctx.strokeStyle = '#ffbf4d'; ctx.beginPath(); ctx.arc(q1.x, q1.y, 4, 0, 7); ctx.stroke(); }
    }
    const selId = voy ? voy.route[voy.route.length - 1] : this.gal.sel;
    const selSt = selId ? cat.stars.find(x => x.id === selId) : null;
    if (selSt) {
      const q1 = proj(selSt.p);
      ctx.strokeStyle = '#ffbf4d'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(q1.x, q1.y, 7, 0, 7); ctx.stroke(); ctx.lineWidth = 1;
      ctx.fillStyle = '#ffd88a'; ctx.fillText(`${this.starLabel(selSt)} · ${fmt(q1.d, 1)} ly`, q1.x + 9, q1.y + 12);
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
        ${cur ? `<div class="note">${esc(stepText(st, s).brief)}</div>${s.settings.assisted ? `<div class="note cy">Sugerencia: ${esc(stepText(st, s).hint)}</div>${this.stepMilestoneHtml(st.id)}` : ''}` : ''}
        ${cur && st.tasks ? st.tasks.map(t => `<div class="note">${m.done[t.id] !== undefined ? '☑' : '☐'} ${esc(t.text)}</div>`).join('') : ''}</div>`;
    }).join('');
    const debrief = m.finished && !m.free ? this.debrief() : '';
    const lvl: Record<string, string> = { alarma: 'bad', aviso: 'warnc', ciencia: 'vio', mision: '', asistente: 'cy', info: 'dim' };
    const log = s.log.slice(-40).reverse().map(l => `<div class="logl ${lvl[l.level] ?? ''}"><span class="dim">${fmtDuration(l.t)}</span> ${esc(l.text)}</div>`).join('');
    const albN = s.flags['alb:neptuno'] as number | undefined, albV = s.flags['alb:vuelta'] as number | undefined;
    const albatros = `<h3>Albatros — Tierra → Neptuno → Tierra</h3>
      <div class="hyp ${albN !== undefined ? 'apoyada' : 'debilitada'}"><b>Llegar al depósito de Neptuno (L1 de Neptuno y Tritón)</b> ${albN !== undefined ? `<span class="ok">✓ ${fmtDuration(albN)}</span>` : '<span class="warnc">en curso</span>'}
        ${albN === undefined ? `<div class="note">Elegí el depósito de Neptuno como objetivo y encargale el viaje al piloto IA (Y). Espera la ventana acoplado, baja el periastro, sale encendiendo en el perigeo, captura en Neptuno con el apoastro a la distancia del depósito y lo alcanza. Un tramo dura unos nueve años: saltá las esperas (Mayús + .).</div>` : ''}</div>
      <div class="hyp ${albV !== undefined ? 'apoyada' : albN !== undefined ? 'debilitada' : ''}"><b>Volver al depósito Tierra–Luna</b> ${albV !== undefined ? `<span class="ok">✓ ${fmtDuration(albV)}</span>` : albN !== undefined ? '<span class="warnc">en curso</span>' : ''}
        ${albN !== undefined && albV === undefined ? '<div class="note">Con los tanques cambiados y los suministros repuestos, elegí el depósito Tierra–Luna y el piloto IA hace el viaje de vuelta.</div>' : ''}</div>
      <div class="kv"><span class="k">Δv a bordo</span><span>${fmt(dvAvailable(s) / 1e3, 2)} km/s</span><span class="k">Tanques desmontables</span><span>${s.ship.tanks?.length ?? 0} de ${SHIP.dropTank.slots}</span><span class="k">Suministros</span><span>${fmt(s.ship.supplies, 0)} días</span></div>`;
    const mission = s.ship.model === 'albatros' && s.home.systemId === 'sol' ? albatros : m.free
      ? `<h3>Viaje libre — desde ${esc(m.free)}</h3><div class="hyp debilitada"><b>Sin pasos guiados</b><div class="note">Elegí un destino (Tab, un clic en el cielo o la lista de NAV) y encargale el viaje al piloto IA (tecla Y, o los botones de NAV). La ruta, la ventana y el costo dependen de dónde están hoy los cuerpos del sistema: si no alcanza el LH₂, el piloto lo dice antes de gastar nada.</div></div>`
      : `<h3>Expedición ${esc(SHIP.name)} — ${s.homeId === 'umbral' ? 'HR 7703 → GJ 784 → HR 7703' : `${esc(s.home.short)} (Sol) → GJ 784 → ${esc(s.home.short)}`}</h3>${steps}
      <h3>Opcional</h3><div class="hyp ${m.optional.petrel !== undefined ? 'apoyada' : ''}">Rescatar la Petrel y su registrador ${m.optional.petrel !== undefined ? '<span class="ok">✓</span>' : ''}<div class="note">Su RTG debería seguir tibio: el infrarrojo puede encontrarla aunque no transmita.</div></div>`;
    return `${debrief}${mission}
      ${this.econHtml()}
      <h3>Registro de a bordo</h3><div class="logbox">${log}</div>
      <h3>Ajustes y controles</h3>
      <div class="row"><button data-act="settings">⚙ Abrir ajustes</button><span class="note">También con el pulsador ⚙ AJUSTES del tablero (a la derecha de la alarma) o la tecla O.</span></div>
      <p class="note">Mientras operás una consola, los mandos de vuelo del teclado quedan bloqueados (Esc para volver).</p>`;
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
      <span class="k">Regreso</span><span>${s.flags.towed ? `remolcada por ${stationDef(String(s.flags.tugFrom || s.homeId))?.short} (no se pudo volver al nivel de la estación)` : 'por sus propios medios'}</span>
      <span class="k">Masa de GJ 784</span><span>${fmt((s.kb.starMass.get('gj784')?.v ?? 0) / M_SUN, 4)} M☉ (medida)</span>
      <span class="k">Corredor</span><span>HR 7703 ↔ GJ 784 abierto: efemérides de Cierzo ±${fmtKm(s.kb.predict('cierzo', s.t)?.sigma ?? 0)}</span></div>
      ${sb.hypotheses.map(h => `<div class="note">${h.id} ${esc(h.title)}: <b>${h.status}</b></div>`).join('')}
      ${this.liquidationHtml('golondrina', used)}</div>`;
  }

  // ── CONTRATOS Y CUENTAS ────────────────────────────────────────────────────
  private static KIND_LABEL: Record<string, string> = {
    apertura: 'Saldo de apertura', anticipo: 'Anticipo', hito: 'Hitos entregados', prima: 'Primas por calidad', 'regalía': 'Regalías', salvamento: 'Salvamento',
    compra: 'Compras (propulsante, suministros, repuestos)', tasa: 'Tasas de puerto', 'reparación': 'Reparaciones', remolque: 'Remolque', seguro: 'Seguro', multa: 'Multas por demora', mejora: 'Mejoras',
  };

  /** Liquidación de un contrato: lo cobrado y lo gastado imputado a él, por concepto, y el resultado. Sin calificaciones. */
  private liquidationHtml(id: string, lh2Used: number): string {
    const s = this.sim, c = contractById(s.economy, id);
    if (!c) return '';
    const L = liquidation(s, id), K = Panels.KIND_LABEL;
    const rows = (o: Record<string, number>) => Object.entries(o).map(([k, v]) => `<span class="k">${esc(K[k] ?? k)}</span><span class="${v < 0 ? 'warnc' : 'ok'}">${fmtCr(v)}</span>`).join('');
    const p = pricesAt(c.spec.station).lh2;
    return `<h3>Liquidación del contrato</h3><div class="kv">${rows(L.income)}${L.pending ? `<span class="k">Pendiente (señal en viaje)</span><span>${fmtCr(L.pending)}</span>` : ''}${rows(L.costs)}
      <span class="k">Resultado neto</span><span class="${L.net < 0 ? 'bad' : 'ok'}"><b>${fmtCr(L.net)}</b></span>
      ${lh2Used > 1 ? `<span class="k">Propulsante a reponer</span><span>${fmtMass(lh2Used)} de LH₂ (${fmtMass(s.ship.boiloff)} por ebullición) ≈ ${fmtCr(lh2Used * p)} a precio de ${esc(stationDef(c.spec.station)?.short ?? '')}; se cobra al cargarlo</span>` : ''}</div>`;
  }

  /** Modo Asistido: qué hito del contrato se cumple en este paso de la misión guiada. */
  private stepMilestoneHtml(stepId: string): string {
    const c = contractById(this.sim.economy, 'golondrina');
    if (!c || c.status !== 'aceptado') return '';
    const ids = STEP_MILESTONES[stepId] ?? [];
    const ms = defFor(c).ms.filter(m => ids.includes(m.id));
    if (!ms.length) return `<div class="note">Contrato: este paso no tiene pago propio (lo cubre el anticipo).</div>`;
    return `<div class="note cy">Hito del contrato: ${ms.map(m => `${esc(m.text)} (${fmtCr(m.pay)}${c.aboard[m.id] ? ', a bordo' : c.delivered[m.id] ? ', entregado' : ''})`).join('; ')}.</div>`;
  }

  private contractHtml(c: ContractState): string {
    const s = this.sim, sp = c.spec, d = defFor(c), t = s.t;
    const late = t > sp.deadline;
    const ms = d.ms.map(m => {
      const dl = c.delivered[m.id], ab = c.aboard[m.id];
      const st = dl ? `<span class="ok">✓ ${dl.how === 'puerto' ? 'entregado' : 'transmitido'} ${fmtCr(dl.amount)}${dl.t > t ? ` · llega ${fmtDate(dl.t)}` : ''}</span>`
        : ab ? `<span class="cy">▣ a bordo desde ${fmtDuration(ab.t)}${m.prime && ab.q > 0 ? ` · prima +${fmt(ab.q * 100, 0)} %` : ''}</span>`
        : late ? '<span class="warnc">pendiente · fuera de plazo</span>' : '<span class="dim">pendiente</span>';
      return `<div class="note">${dl ? '☑' : ab ? '▣' : '☐'} ${esc(m.text)} · ${fmtCr(m.pay)}${m.optional ? ' (opcional)' : ''} — ${st}</div>`;
    }).join('');
    const q = transmitQuote(s, c);
    const tx = sp.delivery !== 'puerto' && q.n
      ? `<div class="row"><button data-act="ctx" data-v="${esc(sp.id)}" class="warn" ${q.why ? `disabled data-why="${esc(q.why)}"` : ''}>Transmitir datos · ${fmtCr(q.amount)}</button><span class="note">${q.n} ${q.n === 1 ? 'entregable' : 'entregables'} al ${Math.round(sp.transmitFactor * 100)} %; la señal tarda ${fmtDuration(q.delay)} (cobro el ${fmtDate(t + q.delay)})${t + q.delay > sp.deadline ? ' · llega fuera de plazo' : ''}.</span></div>` : '';
    const canIns = !c.insured && !Object.keys(c.met).length && s.ship.docked === sp.station && sp.premium > 0;
    return `<div class="hyp ${late ? 'debilitada' : 'apoyada'}"><b>${esc(sp.title)}</b> <span class="dim">· ${esc(sp.client)}</span>
      <div class="note">Entrega en ${esc(stationDef(sp.station)?.short ?? sp.station)} · plazo ${fmtDate(sp.deadline)} (${late ? `vencido hace ${fmtDuration(t - sp.deadline)}; multa ${fmtCr(sp.lateFee.perDay)}/día, tope ${fmtCr(sp.lateFee.cap)}` : `faltan ${fmtDuration(sp.deadline - t)}`}) · riesgo ${sp.risk}${c.insured ? ' · asegurado' : ''}${c.cargo ? ` · carga a bordo ${fmt(c.cargo, 0)} kg` : ''}</div>
      ${ms}${tx}
      <div class="row">${canIns ? `<button data-act="cins" data-v="${esc(sp.id)}">Asegurar · ${fmtCr(sp.premium)}</button>` : ''}${!sp.script ? `<button data-act="cresc" data-v="${esc(sp.id)}" class="danger">Rescindir</button>` : ''}</div></div>`;
  }

  private econHtml(): string {
    const s = this.sim, e = s.economy;
    if (!e) return '';
    const L = e.ledger, bal = L.balance;
    const pend = [...L.pending].sort((a, b) => a.tArrive - b.tArrive);
    const act = active(e);
    const hist = e.record.slice(-12).reverse().map(r => `<div class="note">${fmtDate(r.t)} · ${esc(r.title)} — ${r.outcome === 'cumplido' ? `<span class="ok">cumplido${r.onTime ? ' a tiempo' : ' fuera de plazo'}</span>` : r.outcome === 'remolque' ? `<span class="warnc">remolque${r.note ? ` (${esc(r.note)})` : ''}</span>` : `<span class="bad">${r.outcome}</span>`}</div>`).join('');
    const book = L.entries.slice(-30).reverse().map(en => `<div class="logl ${en.amount < 0 ? 'warnc' : ''}"><span class="dim">N.º ${en.n} · ${fmtDate(en.t)}</span> ${esc(en.concept)} <b class="num">${fmtCr(en.amount)}</b></div>`).join('');
    return `<h3>Contratos y cuentas</h3>
      <div class="kv"><span class="k">Saldo</span><span class="${bal < 0 ? 'bad' : ''}"><b>${fmtCr(bal)}</b>${bal < 0 ? ' (deuda con la estación base: sólo contratos de bajo riesgo, sin mejoras)' : ''}</span>
      <span class="k">Cobros pendientes</span><span>${pend.length ? `${fmtCr(pend.reduce((a, p) => a + p.amount, 0))} en ${pend.length} ${pend.length === 1 ? 'cobro' : 'cobros'}` : 'ninguno'}</span>
      ${e.medical && s.t < e.medical.until ? `<span class="k">Licencia médica</span><span class="warnc">sin contratos nuevos hasta ${fmtDate(e.medical.until)}</span>` : ''}
      ${e.install ? `<span class="k">Instalación</span><span class="cy">${esc(UPGRADES.find(u => u.id === e.install!.id)?.name ?? '')}: termina ${fmtDate(e.install.tEnd)} (en ${fmtDuration(Math.max(0, e.install.tEnd - s.t))})</span>` : ''}
      ${e.upgrades.length ? `<span class="k">Mejoras</span><span>${e.upgrades.map(id => esc(UPGRADES.find(u => u.id === id)?.name ?? id)).join(' · ')}</span>` : ''}</div>
      ${act.length ? act.map(c => this.contractHtml(c)).join('') : '<p class="note">Sin contratos en curso. Acoplada a una estación, el tablón ofrece trabajos.</p>'}
      ${s.ship.docked ? this.portHtml(s.ship.docked) : ''}
      ${pend.length ? `<h3>Cobros pendientes (viajan con la luz)</h3>${pend.slice(0, 12).map(p => `<div class="note">${esc(p.concept)} · <b>${fmtCr(p.amount)}</b> · llega ${fmtDate(p.tArrive)} (en ${fmtDuration(p.tArrive - s.t)})</div>`).join('')}${pend.length > 12 ? `<div class="note">… y ${pend.length - 12} más.</div>` : ''}` : ''}
      ${hist ? `<h3>Antecedentes</h3>${hist}` : ''}
      <h3>Libro (últimos 30 asientos)</h3><div class="logbox">${book}</div>`;
  }

  private offerHtml(o: ContractSpec): string {
    const s = this.sim, why = offerBlocker(s, o), total = totalPay(o);
    const dis = why ? `disabled data-why="${esc(why)}"` : '';
    return `<div class="box"><b>${esc(o.title)}</b> <span class="dim">· ${esc(o.client)} · riesgo ${o.risk}</span>
      <div class="note">${esc(o.desc)}</div>
      <div class="kv"><span class="k">Pago total</span><span>${fmtCr(total)} (anticipo ${fmtCr(o.advance)})${o.p.royalty ? ` + regalía ${fmtCr(o.p.royalty.amount)} cada ${fmt(o.p.royalty.every / DAY, 0)} días (hasta ${o.p.royalty.count})` : ''}</span>
      <span class="k">Plazo</span><span>${fmtDate(o.deadline)} (en ${fmtDuration(o.deadline - s.t)}); demora ${fmtCr(o.lateFee.perDay)}/día, tope ${fmtCr(o.lateFee.cap)}</span>
      ${o.requires ? `<span class="k">Requisitos</span><span class="${why === o.requires.text ? 'warnc' : ''}">${esc(o.requires.text)}</span>` : ''}</div>
      <div class="row"><button data-act="cacc" data-v="${esc(o.id)}" ${dis}>Aceptar</button>${o.premium ? `<button data-act="caccs" data-v="${esc(o.id)}" ${dis}>Aceptar con seguro · ${fmtCr(o.premium)}</button>` : ''}<button data-act="cdec" data-v="${esc(o.id)}">Rechazar</button></div></div>`;
  }

  /** Acoplada: tablón, compras, reparaciones y mejoras de la estación, y la cuenta de puerto abierta. */
  private portHtml(sid: string): string {
    const s = this.sim, d = stationDef(sid);
    if (!d) return '';
    const P = pricesAt(sid), sh = s.ship, o = stationOps(s, sid), tab = s.economy.port;
    const offers = boardOffers(s, sid);
    const lh2Need = Math.max(0, SHIP.lh2Max - sh.lh2), n2Need = Math.max(0, SHIP.hydrazineMax - sh.n2h4), supNeed = Math.max(0, SHIP.life.supplyDays - sh.supplies);
    const cool = coolantNeed(s), probes = probesNeed(s), drones = dronesNeed(s);
    const broken = Object.values(sh.components).filter(c => c.status !== 'ok');
    const repAll = broken.reduce((a, c) => a + repairQuote(s, c.id), 0);
    const ups = UPGRADES.filter(u => u.stations.includes(sid) && u.ships.includes(sh.model ?? 'golondrina'));
    const row = (k: string, v: string) => `<span class="k">${k}</span><span>${v}</span>`;
    const days = tab ? (s.t - tab.t0) / DAY : 0;
    return `<h3>Puerto de ${esc(d.short)}</h3>
      <div class="kv">${row('Cuenta de puerto', tab ? `${fmt(days, 2)} días acoplada · tasa ${fmtCr(days * P.portDay)} a pagar al desacoplar (${fmtUnit(P.portDay, 'día')})` : '—')}</div>
      <h3>Tablón de contratos</h3>
      ${offers.length ? offers.map(x => this.offerHtml(x)).join('') : `<p class="note">${d.service ? 'Estación automática: no hay agentes ni tablón de contratos. Se aceptan en Selene, en Umbral y en los depósitos.' : s.u.catalog || sid === 'umbral' ? 'No hay ofertas vigentes: el tablón se renueva cada 30 días MT.' : 'Sin catálogo estelar no hay ofertas.'}</p>`}
      <h3>Compras</h3>
      <div class="kv">
        ${row('Precio del LH₂', `${fmtUnit(P.lh2, 'kg')} · faltan ${fmtMass(lh2Need)} → ${fmtCr(lh2Need * P.lh2)}`)}
        ${row('Precio de la hidracina', `${fmtUnit(P.n2h4, 'kg')} · faltan ${fmt(n2Need, 0)} kg → ${fmtCr(n2Need * P.n2h4)}`)}
        ${row('Soporte vital', `${fmtUnit(P.supplyDay, 'día·tripulante')} · faltan ${fmt(supNeed, 0)} días × ${SHIP.crew} → ${fmtCr(supNeed * SHIP.crew * P.supplyDay)} (se cargan solos acoplada; se cobra lo repuesto al desacoplar)`)}
        ${row('Refrigerante (lazos)', `${fmtCr(P.coolant)} por lazo · faltan ${fmt(cool * 100, 0)} % → ${fmtCr(cool * P.coolant)}`)}
        ${row('Sondas', `${fmtCr(P.probe)} c/u · a bordo ${sh.probes} de ${SHIP.probesMax}`)}
        ${row('Dron', `${fmtCr(P.drone)} c/u · ${sh.drone === 'lost' ? 'perdido' : 'en la bahía'}${(sh.spareDrone ?? 0) > 0 ? ' + repuesto' : ''}`)}</div>
      <div class="row">${d.depot ? '<span class="note">LH₂ y tanques: panel del depósito (NAV).</span>' : `<button data-act="feed" data-v="lh2" class="${o.feedLH2 ? 'on' : ''}" ${lh2Need < 0.5 && !o.feedLH2 ? 'disabled data-why="los tanques están llenos"' : ''}>${o.feedLH2 ? 'Detener LH₂' : `Cargar LH₂ · ≈ ${fmtCr(lh2Need * P.lh2)}`}</button>`}
        <button data-act="feed" data-v="n2h4" class="${o.feedN2H4 ? 'on' : ''}" ${n2Need < 0.05 && !o.feedN2H4 ? 'disabled data-why="la hidracina está llena"' : ''}>${o.feedN2H4 ? 'Detener hidracina' : `Cargar hidracina · ≈ ${fmtCr(n2Need * P.n2h4)}`}</button>
        <button data-act="buycool" ${cool < 0.01 ? 'disabled data-why="lazos y reserva llenos"' : ''}>Refrigerante · ${fmtCr(cool * P.coolant)}</button>
        <button data-act="buyprobes" ${probes ? '' : 'disabled data-why="la bahía de sondas está llena"'}>${probes ? `${probes} ${probes === 1 ? 'sonda' : 'sondas'} · ${fmtCr(probes * P.probe)}` : 'Sondas completas'}</button>
        <button data-act="buydrone" ${drones ? '' : 'disabled data-why="no falta ningún dron"'}>${drones ? `Dron · ${fmtCr(drones * P.drone)}` : 'Dron en la bahía'}</button></div>
      <h3>Reparaciones</h3>
      ${broken.length ? `${broken.map(c => `<div class="row"><span class="lbl">${esc(c.name)} · ${c.status}</span><button data-act="repair1" data-v="${c.id}">Reparar · ${fmtCr(repairQuote(s, c.id))}</button></div>`).join('')}<div class="row"><button data-act="repairall">Reparar todo · ${fmtCr(repAll)}</button><span class="note">En vuelo, el dron parcha con repuestos (${Math.round(ECON.droneRepairFrac * 100)} % del precio, se reponen en el próximo puerto).</span></div>` : '<p class="note">Todos los componentes en servicio.</p>'}
      ${ups.length ? `<h3>Mejoras</h3>${ups.map(u => { const why = installBlocker(s, u.id); return `<div class="box"><b>${esc(u.name)}</b> <span class="dim">· ${fmtCr(upgradePrice(u.id))} · ${upgradeDays(u.id)} ${upgradeDays(u.id) === 1 ? 'día' : 'días'} acoplada</span><div class="note">${esc(u.desc)}</div><div class="row"><button data-act="upg" data-v="${u.id}" ${why ? `disabled data-why="${esc(why)}"` : ''}>${s.economy.upgrades.includes(u.id) ? 'Instalada' : 'Instalar'}</button></div></div>`; }).join('')}` : ''}`;
  }

  // ── eventos ────────────────────────────────────────────────────────────────
  private onInput(el: HTMLInputElement) {
    const s = this.sim;
    const b = el.dataset.bind;
    if (!b) return;
    const v = el.type === 'checkbox' ? el.checked : el.value;
    switch (b) {
      case 'ref': s.refId = (v as string) || null; break;
      case 'target': s.setTarget((v as string) || null); break;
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
      case 'galq': this.gal.q = v as string; this.render(true); return;
      case 'tgtq': this.nav.q = v as string; this.render(true); return;
      case 'galfinal': this.gal.final = v as string; break;
      case 'galconfirm': s.settings.aiWarpConfirm = !!v; break;
      case 'galundock': s.settings.aiUndock = !!v; break;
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

  private saveNavPrefs() {
    try { localStorage.setItem(NAV_PREFS_KEY, JSON.stringify({ kind: this.nav.kind, sort: this.nav.sort })); } catch { /* sin almacenamiento */ }
  }

  private onClick(e: MouseEvent) {
    const el = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
    if (!el?.dataset.act) return;
    // dos clics seguidos en la misma fila de la lista: objetivo y piloto IA en marcha (la fila se reescribe con el
    // primer clic, así que no llega un dblclick del navegador)
    if (el.dataset.act === 'tgt' && el.dataset.v && el.classList.contains('trow')) {
      const now = performance.now(), v = el.dataset.v;
      if (this.lastRowClick?.v === v && now - this.lastRowClick.t < 450 && this.sim.targetId === v) { this.lastRowClick = null; this.runAction('ai', 'goto'); return; }
      this.lastRowClick = { v, t: now };
    }
    this.runAction(el.dataset.act, el.dataset.v ?? '');
  }

  /** Acción de la nave: la usan tanto las consolas como los controles físicos de la cabina (misma lógica). */
  runAction(act: string, v = '') {
    const s = this.sim;
    switch (act) {
      case 'effects': this.prefs.effects = this.prefs.effects >= 1 ? 0 : this.prefs.effects >= 0.6 ? 1 : 0.6; this.onPrefs(); break;
      case 'technical': this.prefs.technical = !this.prefs.technical; this.onPrefs(); break;
      case 'mode': s.settings.assisted = !s.settings.assisted; break;
      case 'settings': this.onSettings(); break;
      case 'cablight': this.prefs.night = v === 'night'; this.onPrefs(); break;
      case 'dim': this.prefs.screenDim = Math.max(1, Math.min(5, +v)); this.onPrefs(); break;
      case 'save': this.onSave(); break;
      case 'load': this.onLoad(); break;
      case 'audio': this.audioToggle(); break;
      case 'sonify': this.sonifyToggle(); break;
      case 'warp': s.setWarp(v === '0' ? 0 : s.warpIdx + +v); break;
      case 'undock': s.undock(); break;
      case 'point': s.manualOverride('orden de actitud manual.'); s.ap.point = v as PointMode; s.ap.holdQ = null; if (v === 'off') s.ap.burn = null; break;
      case 'trans': s.manualOverride('orden de traslación manual.'); s.ap.trans = v as typeof s.ap.trans; if (v !== 'off' && !s.targetId) s.say('aviso', 'Elegí un objetivo para los asistentes de traslación.'); break;
      case 'tug': s.requestTug(); break;
      case 'fix': s.navFix(); if (s.ship.systemId === 'hr7703') s.flags.homeFix = true; break;
      case 'navzoom': this.nav.zoom += +v * 0.5; break;
      case 'galpick': this.pickStar(v); break;
      case 'galbody': { const tr = s.kb.tracks.get(v); if (tr) { this.pickStar(starIdForSys(tr.systemId)); this.gal.final = v; } break; }
      case 'galgo': if (this.gal.final) { s.setTarget(this.gal.final); engageAi(s, 'goto'); } break;
      case 'galclear': this.gal.sel = null; this.gal.final = ''; this.gal.route = null; this.gal.routeKey = ''; break;
      case 'voyage': if (this.gal.sel) engageVoyage(s, this.gal.sel, this.gal.final || null); break;
      case 'voyconfirm': confirmVoyageWarp(s); break;
      case 'voyundock': if (s.ship.docked) { if (!s.ship.radDeployed) this.runAction('raddeploy'); s.undock(); } break;
      case 'gotab': this.tab = v as Tab; break;
      case 'navcenter': { const order: NavCenter[] = s.targetId ? ['ref', 'ship', 'target'] : ['ref', 'ship']; const i = order.indexOf(this.nav.center); this.nav.center = order[(i + 1) % order.length]; this.nav.zoom = 0; break; }
      case 'navfit': if (s.targetId) { this.nav.center = this.nav.center === 'fit' ? 'ref' : 'fit'; this.nav.zoom = 0; } break;
      case 'tkind': this.nav.kind = (v in NAV_KIND ? v : 'all') as NavKind; this.saveNavPrefs(); break;
      case 'skip': { const tg = skipTarget(s); if (tg) s.timeSkip(tg.t, tg.what); else s.say('aviso', 'No hay ninguna espera larga que saltar: el piloto IA no está esperando una ventana ni hay un encendido programado para dentro de mucho.'); break; }
      case 'skipwin': {
        const e = s.targetId ? tripEstimate(s, s.targetId) : null;
        if (e && !('here' in e) && e.wait != null && e.wait > SKIP_MIN) s.timeSkip(s.t + this.winSkipSpan(e.wait), `cerca de la ventana de Hohmann hacia ${s.kb.tracks.get(s.targetId!)?.name ?? 'el objetivo'}`);
        break;
      }
      case 'tsort': this.nav.sort = this.nav.sort === 'tree' ? 'dist' : 'tree'; this.saveNavPrefs(); break;
      case 'dvstep': { const [ax, d] = v.split(':') as ['x' | 'y' | 'z', string]; if (ax === 'x' || ax === 'y' || ax === 'z') this.nav.dv = { ...this.nav.dv, [ax]: Math.round(this.nav.dv[ax] + +d) }; break; }
      case 'suggest': this.suggestTidalEscape(); break;
      case 'rendezvous': s.manualOverride('encuentro planificado a mano.'); s.planRendezvous(); break;
      case 'tgt': if (v === '1' || v === '-1') s.cycleTarget(+v as 1 | -1); else s.setTarget(v || null); break;
      case 'ai':
        if (v === 'off' || (v === 'toggle' && s.ai.active)) disengageAi(s, 'a pedido del piloto.');
        else if (v === 'toggle') engageAi(s, gotoBlocker(s, s.targetId) ? 'orient' : 'goto');
        else engageAi(s, v as 'orient' | 'goto');
        break;
      case 'burn': {
        if (len(this.nav.dv) < 0.01) break;
        s.manualOverride('maniobra manual.');
        const est = s.shipEst();
        const orb = shipOrbit(s.kb, s.ship.systemId, est.r, est.v, s.t);
        s.maneuvers = [];
        const m = s.addManeuver(this.maneuverTime(), { ...this.nav.dv }, orb.ref.id);
        s.armBurn(m);
        break;
      }
      case 'clearman': s.manualOverride('maniobras borradas.'); s.maneuvers = []; s.ap.burn = null; this.nav.dv = v3(); break;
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
      case 'shade': if (!s.ship.docked) { s.manualOverride('orden de actitud manual.'); s.ap.point = 'sombra'; s.ap.holdQ = null; } break;
      case 'pointtarget': if (s.targetId) { s.manualOverride('asistente OBJETIVO elegido a mano.'); s.ap.point = 'target'; s.ap.holdQ = null; } break;
      case 'observe': if (s.targetId) s.startObservation(this.sci.inst, s.targetId, this.sci.dur, this.sci.mode); else s.say('aviso', 'Elegí un objetivo.'); break;
      case 'cancelobs': s.obs = null; break;
      case 'probe': if (s.targetId) s.launchProbe(s.targetId); break;
      case 'capture': s.droneCapture(); break;
      case 'isolate': s.isolateComponent(v); break;
      case 'repair': s.droneRepair(v); break;
      case 'raddeploy': s.ship.radDeployed = !s.ship.radDeployed; s.say('info', s.ship.radDeployed ? 'Alas de radiadores desplegadas (110 m²).' : 'Radiadores plegados.'); break;
      case 'cryo': s.ship.cryo = !s.ship.cryo; break;
      case 'armrelease': {
        if (s.tankArmUntilMs > performance.now()) { s.tankArmUntilMs = 0; s.say('info', 'Liberación de tanques desarmada.'); break; }
        const why = releaseBlocker(s);
        if (why) { s.say('aviso', `No se puede armar la liberación de tanques: ${why}.`); break; }
        s.tankArmUntilMs = performance.now() + 20_000;
        s.say('info', `Liberación ARMADA (20 s) de ${releaseText(s)}: levantá la tapa y pulsá SOLTAR PAR.`); break;
      }
      case 'tanksel': {
        const j = +v;
        s.tankSel = s.tankSel === j ? null : j;
        if (s.tankArmUntilMs > performance.now()) s.tankArmUntilMs = 0;   // cambiar la elección desarma
        if (s.tankSel !== null) { const lh = pairIdx(s.ship, j).reduce((a, i) => a + (s.ship.tanks ?? [])[i], 0); if (lh > 2 * TANK_RESIDUAL) s.say('aviso', `Par ${j + 1} elegido: tiene ${fmt(lh / 1e3, 1)} t de LH₂, que se perderían si lo soltás.`); }
        break;
      }
      case 'releasetanks': {
        if (!(s.tankArmUntilMs > performance.now())) { s.say('aviso', 'Para soltar tanques, primero ARMAR (panel del techo o SISTEMAS).'); break; }
        s.tankArmUntilMs = 0;
        const why = startTankRelease(s);
        if (why) s.say('aviso', `No se pueden soltar los tanques: ${why}.`);
        break;
      }
      case 'depotswap': if (s.ship.docked) startDepotSwap(s, s.ship.docked, !stationOps(s, s.ship.docked).swap); break;
      case 'depotfeed': if (s.ship.docked) { const on = !stationOps(s, s.ship.docked).feedLH2; setStationOp(s, s.ship.docked, 'feedLH2', on); } break;
      case 'shelter': s.ship.shelter = !s.ship.shelter; break;
      // contratos y cuentas (economy/)
      case 'feed': if (s.ship.docked && (v === 'lh2' || v === 'n2h4')) toggleStationFeed(s, s.ship.docked, v); break;
      case 'cacc': acceptOffer(s, v, false); break;
      case 'caccs': acceptOffer(s, v, true); break;
      case 'cdec': declineOffer(s, v); break;
      case 'cresc': rescind(s, v); break;
      case 'cins': insureContract(s, v); break;
      case 'ctx': transmitData(s, v); break;
      case 'repair1': repairComponent(s, v); break;
      case 'repairall': for (const c of Object.values(s.ship.components)) if (c.status !== 'ok') repairComponent(s, c.id); break;
      case 'buycool': buyCoolant(s); break;
      case 'buyprobes': buyProbes(s); break;
      case 'buydrone': buyDrone(s); break;
      case 'upg': if (startInstall(s, v)) { const tEnd = s.economy.install!.tEnd; if (!s.timeSkip(tEnd + 60, 'el fin de la instalación')) s.say('info', 'La instalación sigue: acelerá el tiempo hasta que termine (la nave no puede desacoplar mientras tanto).'); } break;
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

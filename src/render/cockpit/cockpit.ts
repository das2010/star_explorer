// Orquestador de la cabina: conecta la presentación con el estado real de la nave.
// Pantallas encendidas según el bus eléctrico, lámparas de aviso, controles iluminados por su estado,
// palancas que siguen los mandos, luces interiores y simbología del parabrisas.
import * as THREE from 'three';
import type { Simulation } from '../../sim/simulation.ts';
import { buildCockpit } from './model.ts';
import { lampFlicker } from '../artificialLight.ts';
import type { CockpitModel, Screen } from './model.ts';
import { PilotView, DEFAULT_PITCH } from './view.ts';
import { HudLayer } from './hud3d.ts';
import { drawTarget, drawTactical, drawStatus, drawStrip, drawStripCompact, drawFold, drawGaugeDock, drawGaugeProp, drawTrend, drawMission, drawChrono, drawTouch, drawAnn, powerOverlay, dimOverlay, warnings, warpReadiness } from './instruments.ts';
import type { TacticalView } from './instruments.ts';
import { SHIP, WARP } from '../../ship/config.ts';
import { STEPS } from '../../mission/mission.ts';
import { len, sub } from '../../core/vec3.ts';
import { shineColor } from '../planets.ts';
import { atmosphereOf } from '../../universe/atmosphere.ts';

export const COCKPIT_LAYER = 1;
const NIGHT_RED = new THREE.Color(0xff3020), FLOOD_DAY = new THREE.Color(0xdfe7f2), DOME_DAY = new THREE.Color(0xd8e4ff), PANEL_DAY = new THREE.Color(0xffd7b0);
/** Luz del anillo de pliegue: al formar el campo y en tránsito. */
const WARP_FORM = new THREE.Color(0xa58aff), WARP_TRANSIT = new THREE.Color(0x8fa6ff);
const ENV_NIGHT = new THREE.Color(1, 0.32, 0.26), ENV_DAY = new THREE.Color(1, 1, 1), MAP_DAY = new THREE.Color(0xffe2c4);
/** Escalas de las luces interiores: pantallas (por unidad de luminancia media del contenido), parabrisas (por unidad de radiancia del cuerpo que lo llena) y luz de lectura del techo. */
const MFD_K = 2.4, WIN_K = 2.1, MAP_K = 2.0;
/** Brillo del derrame de luz de cada pantalla sobre su marco y la consola. */
const SPILL_K = 0.8;
/** Marco de la nave (x proa, y babor, z arriba) → marco del mapa de entorno (Y arriba, Z estribor). */
const ENV_BASIS = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1);
import { CabinDust } from './glass.ts';
import { releaseBlocker, TANK_RESIDUAL, tankSlotsOf, pairIdx } from '../../sim/tankRelease.ts';

export class Cockpit {
  model: CockpitModel;
  view = new PilotView();
  hud = new HudLayer();
  /** Grupo con la orientación de la nave, centrado en el punto de diseño de los ojos. */
  rig = new THREE.Group();
  started = false;
  tactical: TacticalView = { range: 2e9 };
  masterActive = false;
  /** Panel de ajustes abierto (enciende el pulsador AJUSTES). */
  settingsOpen = false;
  /** Nave para la que se rotularon la lista y el parche. */
  private labelModel: string | undefined;
  /** Iluminación nocturna: luces de cabina rojas y tenues (la vista se adapta a la oscuridad). */
  night = false;
  /** Brillo de las pantallas (1 mínimo … 5 máximo). También atenúa su reflejo en el parabrisas. */
  dimLevel = 5;
  get screenBright() { return [0.28, 0.42, 0.6, 0.8, 1][Math.max(0, Math.min(4, this.dimLevel - 1))]; }
  /** Polvo y reflejos del parabrisas (ajuste gráfico). */
  glassFx = true;
  /** Reflejos en los vidrios: 0 ninguno, 1 las pantallas del tablero, 2 además espejos reales de la cabina en los vidrios delanteros. */
  reflections = 2;
  /** Densidad de partículas (polvo en suspensión). */
  particles = 1;
  /** Alto del búfer de render en píxeles (tamaño aparente de las motas). */
  pxH = 900;
  /** Parasol: despliegue actual (0 enrollado … 1 abajo) y objetivo (P o clic en el agarre lo alternan). */
  visor = 0; visorTarget = 0;
  /** Fracción de la luz del sol que el parasol quita en la línea ojo → sol (0 … 0,85). */
  visorSunBlock = 0;
  private filmT = 0;
  private tmpQ = new THREE.Quaternion();
  /** Cuerpo que llena los vidrios (se refleja en los metales): dirección en el marco del mundo, radio angular y radiancia. */
  private winBody = { t: -1, dir: new THREE.Vector3(1, 0, 0), ang: 0.1, col: new THREE.Color(0, 0, 0) };
  private tmpM = new THREE.Matrix4();
  private filmRay = new THREE.Raycaster();
  private occluders: THREE.Object3D[] | null = null;
  /** Polvo en suspensión en el aire de la cabina. */
  dust = new CabinDust();
  private alarmCount = 0;
  /** Color medio y luminancia (lineal) de lo que muestra cada pantalla principal: tiñe su luz de área. Se mide de a una
   *  pantalla por vez, reduciendo su lienzo a 8×4 píxeles (barato). */
  private scrCol = [0, 1, 2].map(() => ({ c: new THREE.Color(0.66, 0.74, 0.8), lum: 0.06 }));
  private sampleT = 0; private sampleI = 0;
  private sampleCtx: CanvasRenderingContext2D | null = null;
  /** Muestreo en curso de cada pantalla (createImageBitmap es asincrónico: uno por pantalla a la vez). */
  private samplePending = [false, false, false];
  private tmpC = new THREE.Color();
  /** Dirección del cuerpo de los vidrios en el marco de la cabina. */
  private winLocal = new THREE.Vector3(1, 0, 0);
  private lastMsg: { text: string; level: string; at: number } | null = null;
  private msgCount = 0;
  private hover: string | null = null;
  /** ¿Se ve la pantalla en el cuadro? (lo fija la escena). Redibujar una pantalla y subir su textura con mipmaps a
   *  la GPU cuesta caro: las once juntas eran ~7 ms por cuadro. Las que están fuera de la vista no se actualizan. */
  screenVisible: (m: THREE.Object3D) => boolean = () => true;
  private screenPeriod: Record<string, number> = { tp_light: 0.15, target: 0.15, tactical: 0.2, status: 0.25, strip: 0.12, mission: 0.2, chrono: 0.5, tp_flight: 0.08, tp_ped: 0.1, ann_nav: 0.12, ann_sys: 0.12, fold: 0.25, gauge_dock: 0.15, gauge_prop: 0.5, trend: 1 };   // ≈ 5–8 Hz en las de datos, como la aviónica real
  /** Dirección del sol en el marco de la cabina (la fija la escena cada cuadro; null en tránsito). */
  sunDirLocal: THREE.Vector3 | null = null;
  /** Destello de las descargas del túnel de pliegue (0…1): la luz violeta de la cabina salta un instante. */
  warpFlash = 0;
  private warpLit = 0;
  /** Intensidad del túnel a lo largo del tramo (0…1): la luz violeta de la cabina la acompaña. */
  warpEnv = 1;
  /** Estado de los anunciadores (paneles de vidrio de las alas). */
  ann = new Map<string, { on: boolean; blink: boolean }>();
  private blinkOn = false;

  /** Guía del modo Asistido: qué control pide el paso actual de la misión (null si no hay o en modo Experto). */
  guide: { id: string; where: 'key' | 'control' | 'console'; text: string; sel?: string } | null = null;
  private guideRing: THREE.Mesh;

  computeGuide(sim: Simulation): { id: string; where: 'key' | 'control' | 'console'; text: string; sel?: string } | null {
    const m = sim.mission, s = sim.ship;
    if (!sim.settings.assisted || m.finished || m.free || !this.started) return null;
    const step = STEPS[m.idx].id;
    const todo = (id: string) => m.done[id] === undefined;
    switch (step) {
      case 'prep':
        if (todo('rad')) return { id: 'sw_rad', where: 'key', text: 'Desplegar radiadores · pedestal' };
        if (todo('reactor')) return { id: 'sys', where: 'console', text: 'Reactor ≥ 50 % · consola SISTEMAS [2]', sel: '[data-bind="reactor"]' };
        if (todo('acc')) return { id: 'sys', where: 'console', text: 'Cargar el acumulador · consola SISTEMAS [2]', sel: '[data-bind="accset"]' };
        if (todo('fix')) return { id: 'btn_fix', where: 'key', text: 'Fijar posición · pedestal' };
        if (todo('undock')) return { id: 'g_undock', where: 'control', text: 'Desacoplar · pulsador protegido del pedestal' };
        return { id: '', where: 'key', text: 'Alejarse 200 m del puerto: tecla N (RCS hacia atrás)' };
      case 'tidal':
        if (!sim.ap.burn?.active && !sim.maneuvers.length) return { id: 'nav', where: 'console', text: 'Maniobra de escape · consola NAV [1]', sel: '[data-act="suggest"], [data-act="burn"]' };
        return { id: '', where: 'key', text: 'Acelerá el tiempo ( . ) hasta salir de la zona de marea' };
      case 'plan': return { id: 'nav', where: 'console', text: 'Planificar el tránsito · NAV [1] → PLIEGUE', sel: '[data-tab="warp"]:not(.on), [data-act="loadplan"]' };
      case 'transit':
        if (sim.warp.phase === 'idle' && s.systemId !== 'transito') return { id: 'g_form', where: 'control', text: 'Formar el campo · pulsador FORMAR del pedestal' };
        return { id: '', where: 'key', text: 'Tránsito en curso: acelerá el tiempo ( . )' };
      case 'model': return { id: 'sci', where: 'console', text: 'Encontrar a Cierzo · consola CIENCIA [3]' };
      case 'investigate': return { id: 'sci', where: 'console', text: 'Investigar Ámbar · consola CIENCIA [3]' };
      case 'trouble': return { id: 'sys', where: 'console', text: 'Revisar averías y márgenes · SISTEMAS [2]' };
      case 'return': return { id: 'nav', where: 'console', text: `Regresar a ${sim.home.short} · NAV [1] → ${sim.homeId === 'umbral' ? 'PLIEGUE' : 'CARTA'}` };
    }
    return null;
  }

  /** ¿La tecla o el pulsador está activo según el estado real de la nave? */
  keyLit(sim: Simulation, act: string, v: string): boolean {
    const s = sim.ship;
    switch (act) {
      case 'point': return sim.ap.point === v;
      case 'trans': return sim.ap.trans === v;
      case 'ai': return sim.ai.active;
      case 'tgt': return !!sim.targetId;
      case 'warp': return v === '0' ? sim.warpIdx === 0 : v === '1' ? sim.warpIdx > 0 : false;
      case 'fix': return sim.kb.ship.sigR < 100;
      case 'undock': return !!s.docked;
      case 'form': return sim.warp.phase === 'forming' ? this.blinkOn : warpReadiness(sim).every(r => r.ok) && sim.warp.phase === 'idle';
      case 'abort': return sim.warp.phase === 'transit';
      case 'raddeploy': return s.radDeployed;
      case 'inst': return !!s.instruments[v as keyof typeof s.instruments];
      case 'cablight': return this.night === (v === 'night');
      case 'dim': return this.dimLevel >= +v;   // barra segmentada
      case 'armrelease': return (sim.tankArmUntilMs ?? 0) > performance.now() ? this.blinkOn : false;
      case 'releasetanks': return !!s.tankRelease;
      case 'tanksel': return sim.tankSel === +v;
    }
    return false;
  }
  /** ¿La operación está disponible ahora? (las no disponibles se ven apagadas) */
  keyAvail(sim: Simulation, act: string): boolean {
    switch (act) {
      case 'undock': return !!sim.ship.docked;
      case 'form': return sim.warp.phase === 'forming' || (warpReadiness(sim).every(r => r.ok) && sim.warp.phase === 'idle');
      case 'abort': return sim.warp.phase === 'transit';
      case 'trans': return !!sim.targetId;
      case 'ai': return sim.ai.active || !!sim.targetId;
      case 'tgt': return sim.ship.systemId !== 'transito';
      // tanques desmontables: se arma si se puede soltar; la tapa de SOLTAR PAR se levanta sólo armada
      case 'armrelease': return !releaseBlocker(sim) || (sim.tankArmUntilMs ?? 0) > performance.now();
      case 'releasetanks': return (sim.tankArmUntilMs ?? 0) > performance.now() && !releaseBlocker(sim);
    }
    return true;
  }
  /** Tecla de un panel táctil bajo una coordenada de textura (uv de la intersección). */
  keyAt(screenId: string, uvx: number, uvy: number) {
    const scr = this.model.screens.get(screenId);
    if (!scr?.keys) return null;
    const px = uvx * scr.w, py = (1 - uvy) * scr.h;
    return scr.keys.find(k => px >= k.x && px <= k.x + k.w && py >= k.y && py <= k.y + k.h) ?? null;
  }
  /** Sol sobre pantallas y paneles: incidencia × visibilidad (3 rayos por pantalla contra la estructura, ~4 Hz). */
  private updateFilms(dt: number, now: number, external: boolean) {
    const films = this.model.films, sun = this.sunDirLocal;
    if (!this.occluders) {
      this.occluders = [];
      this.model.group.traverse(o => { if ((o as THREE.Mesh).isMesh && o.castShadow) this.occluders!.push(o); });
    }
    if (now - this.filmT > 0.25) {
      this.filmT = now;
      const g = this.model.group;
      const dirW = sun ? sun.clone().applyQuaternion(this.rig.getWorldQuaternion(new THREE.Quaternion())) : null;
      for (const f of films) {
        let target = 0;
        const cosI = sun ? sun.dot(f.n) : 0;
        if (sun && dirW && cosI > 0.05 && !external) {
          let lit = 0;
          for (const t of [-0.35, 0, 0.35]) {
            const o = g.localToWorld(f.center.clone().addScaledVector(f.r, t * f.w));
            this.filmRay.set(o, dirW); this.filmRay.near = 0.003; this.filmRay.far = 3;
            if (this.filmRay.intersectObjects(this.occluders, false).length === 0) lit++;
          }
          target = cosI * (lit / 3);
        }
        f.k = target;
      }
    }
    const kSmooth = Math.min(1, dt * 6);
    for (const f of films) {
      const goal = 0.38 * f.k;
      f.mat.opacity += (goal - f.mat.opacity) * kSmooth;
      f.mat.visible = f.mat.opacity > 0.004;
    }
  }
  /** Destello de confirmación en la tecla táctil de una acción (al tocarla o al usar su atajo). */
  flashKey(act: string, v: string, now: number) {
    for (const scr of this.model.screens.values()) {
      if (scr.kind !== 'touch') continue;
      const k = scr.keys?.find(q => q.act === act && q.v === v);
      if (k) { scr.pressed = { id: k.id, t: now }; scr.lastDraw = -1; }
    }
  }
  setHoverKey(screenId: string | null, keyId: string | null) {
    for (const scr of this.model.screens.values()) if (scr.kind === 'touch') { const h = scr.id === screenId ? keyId : null; if (scr.hover !== h) { scr.hover = h; scr.lastDraw = -1; } }
  }

  /** Nave para la que está armada la cabina, y las ya armadas (cada nave tiene su arquitectura: la Albatros, su bóveda). */
  private variant = 'golondrina';
  private built = new Map<string, CockpitModel>();
  /** Sube cada vez que cambia la cabina armada: la escena olvida lo que guardaba de la anterior. */
  version = 0;
  /**
   * Arma (o retoma) la cabina de la nave elegida. Las pantallas, los mandos y las consolas HTML están en el mismo lugar
   * en todas las variantes: las anclas de las consolas se copian en los mapas que ya tiene la capa HTML.
   */
  useModel(model: string) {
    if (model === this.variant) return;
    const old = this.model;
    let next = this.built.get(model);
    if (!next) { next = buildCockpit(model); this.built.set(model, next); }
    this.rig.remove(old.group);
    old.group.remove(this.guideRing, this.dust.points);
    for (const [a, b] of [[old.anchors, next.anchors], [old.deployed, next.deployed]] as const) {
      if (a === b) continue;
      const entries = [...b]; a.clear(); for (const [k, v] of entries) a.set(k, v);
    }
    next.anchors = old.anchors; next.deployed = old.deployed;
    // el encendido sigue donde estaba (no se repite la autoprueba por cambiar de cabina)
    for (const [id, scr] of next.screens) { const o = old.screens.get(id); if (o) { scr.power = o.power; scr.bootAt = o.bootAt; scr.lastDraw = -1; scr.contentKey = undefined; } }
    this.model = next; this.variant = model;
    this.rig.add(next.group);
    next.group.add(this.guideRing, this.dust.points);
    this.rig.traverse(o => o.layers.set(COCKPIT_LAYER));
    // el tablero de la Hornero es más alto: la mirada de reposo baja para abarcar el parabrisas y las pantallas
    this.view.setRest(model === 'hornero' ? -16 * Math.PI / 180 : DEFAULT_PITCH);
    this.occluders = null; this.labelModel = undefined;
    this.version++;
  }

  constructor() {
    this.model = buildCockpit('golondrina');
    this.built.set('golondrina', this.model);
    this.rig.add(this.model.group);
    // anillo pulsante que señala un control físico (guía del modo Asistido)
    this.guideRing = new THREE.Mesh(new THREE.TorusGeometry(0.036, 0.0022, 8, 40), new THREE.MeshBasicMaterial({ color: 0x59d8ff, transparent: true, opacity: 0.8, depthTest: false, toneMapped: false }));
    this.guideRing.renderOrder = 30; this.guideRing.visible = false;
    this.model.group.add(this.guideRing);
    this.model.group.add(this.dust.points);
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
    this.blinkOn = Math.floor(now * 2.6) % 2 === 0;
    // mensajes nuevos → indicador de misión/mensajes; alarmas nuevas → aviso maestro
    if (sim.log.length && sim.log.length !== this.msgCount) {
      const l = sim.log[sim.log.length - 1];
      if (l.level !== 'info' || this.msgCount === 0) this.lastMsg = { text: l.text, level: l.level, at: now };
      this.msgCount = sim.log.length;
    }
    const alarms = sim.log.filter(l => l.level === 'alarma').length;
    if (alarms > this.alarmCount && this.started) this.masterActive = true;
    this.alarmCount = alarms;

    // ── guía del modo Asistido ──
    const pulse = 0.5 + 0.5 * Math.sin(now * 5);
    this.guide = this.computeGuide(sim);
    const gc = this.guide?.where === 'control' ? M.controls.find(c => c.id === this.guide!.id) : null;
    this.guideRing.visible = !!gc && !external;
    if (gc) {
      const pos = gc.mesh.getWorldPosition(new THREE.Vector3());
      this.model.group.worldToLocal(pos);
      this.guideRing.position.copy(pos).add(pos.clone().multiplyScalar(-0.02));
      this.guideRing.lookAt(this.model.group.localToWorld(new THREE.Vector3(0, 0, 0)));
      this.guideRing.scale.setScalar(1 + 0.18 * pulse);
      (this.guideRing.material as THREE.MeshBasicMaterial).opacity = 0.35 + 0.6 * pulse;
    }
    for (const id of ['tp_flight', 'tp_ped']) { const sc = M.screens.get(id); if (sc && this.guide?.where === 'key' && sc.keys?.some(k => k.id === this.guide!.id)) sc.lastDraw = -1; }

    // ── pantallas ──
    for (const scr of M.screens.values()) {
      const target = !powered ? 0 : scr.id === 'tactical' && s.components.nav.status === 'falla' ? 0.25 : 1;
      scr.power += (target - scr.power) * Math.min(1, dt * 4);
      if (!powered && scr.power < 0.02) scr.bootAt = now; // al volver la energía, se repite la autoprueba
      const per = this.screenPeriod[scr.id] ?? 0.2;
      if (now - scr.lastDraw < per) continue;
      if (!this.screenVisible(scr.mesh)) continue;   // fuera de cuadro: se redibuja apenas vuelva a verse
      scr.lastDraw = now;
      // brillo: la pantalla se ve igual contra una estrella o en la oscuridad (emisiva, sin mapeo tonal)
      const flick = scr.power < 0.98 && scr.power > 0.05 ? lampFlicker(sim.t, `screen:${scr.id}`, 9, 0.15) : 1;
      scr.mat.color.setScalar(Math.min(1, scr.power) * flick * this.screenBright);
      // paneles que casi nunca cambian: si su contenido es el mismo, ni se redibujan ni se suben a la GPU
      const key = this.contentKey(scr, sim, now);
      if (key !== null && key === scr.contentKey) continue;
      scr.contentKey = key ?? undefined;
      this.draw(scr, sim, now);
      scr.tex.needsUpdate = true;
    }

    // ── lámparas ──
    const ws = warnings(sim);
    const tau = s.systemId === 'transito' ? 0 : sim.u.tau(s.systemId, s.r, sim.t);
    const set = (id: string, on: boolean, blink = false) => { const l = M.lamps.get(id); if (l) { l.on = on && powered; l.blink = blink; } this.ann.set(id, { on: on && powered, blink }); };
    set('master', this.masterActive, true);
    { const l = M.lamps.get('settings'); if (l) { l.on = this.settingsOpen; l.blink = false; } } // control del juego: no depende del bus de la nave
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
    const blinkOn = this.blinkOn;
    for (const l of M.lamps.values()) {
      const lit = l.on && (!l.blink || blinkOn);
      const goal = lit ? 1 : l.idle ?? (powered ? l.powIdle ?? 0.1 : 0);
      const cur = l.mat.userData.k ?? 0;
      const k = cur + (goal - cur) * Math.min(1, dt * 18);
      l.mat.userData.k = k;
      l.mat.color.copy(l.color).multiplyScalar(k);
      if (l.cabin && this.night) l.mat.color.setRGB(0.55 * l.color.r * k, 0.05 * l.color.r * k, 0.03 * l.color.r * k);
    }
    // perilla de brillo: apunta al nivel actual y cada clic pide el siguiente (del máximo vuelve al mínimo)
    if (M.knob) { M.knob.v = String(this.dimLevel % 5 + 1); const a = (3 - this.dimLevel) * 0.6, kn = M.knob.lever!; kn.rotation.z += (a - kn.rotation.z) * Math.min(1, dt * 12); }

    // ── controles: iluminados por el estado real ──
    for (const c of M.controls) {
      const lit = this.keyLit(sim, c.act, c.v);
      const avail = this.keyAvail(sim, c.act);
      c.lit = lit;
      if (c.legMat) {
        const hov = this.hover === c.id ? 0.25 : 0;
        const goal = !powered ? 0 : lit ? 1 : (avail ? 0.32 : 0.12) + hov;
        const cur = c.legMat.userData.k ?? 0;
        const k = cur + (goal - cur) * Math.min(1, dt * 14);
        c.legMat.userData.k = k;
        c.legMat.color.copy(c.color).multiplyScalar(k);
      }
      if (c.kind === 'toggle' && c.lever) { const a = lit ? -0.55 : 0.55; c.lever.rotation.x += (a - c.lever.rotation.x) * Math.min(1, dt * 20); }
      if (c.cover) { const open = avail || this.hover === c.id; const a = open ? -1.9 : 0; c.cover.rotation.x += (a - c.cover.rotation.x) * Math.min(1, dt * 8); }
    }
    // palanca de empuje y controlador de rotación siguen los mandos
    M.throttleLever.rotation.y = -0.4 + sim.pilot.throttle * 0.8;
    // parasol: se acerca al objetivo (resorte del rodillo) y se calcula si tapa el sol
    {
      const vz = M.visor;
      this.visor += (this.visorTarget - this.visor) * Math.min(1, dt * 7);
      const len = this.visor * vz.length;
      vz.film.visible = this.visor > 0.01;
      vz.film.scale.y = Math.max(0.001, len);
      vz.bar.position.copy(vz.top).addScaledVector(vz.down, len);
      let block = 0;
      const sun = this.sunDirLocal;
      if (sun && this.visor > 0.01) {
        const eye = this.view.localPos();
        const den = sun.dot(vz.n);
        if (den < -1e-4) {
          const t = vz.top.clone().sub(eye).dot(vz.n) / den;
          if (t > 0) {
            const hit = eye.clone().addScaledVector(sun, t).sub(vz.top);
            const a = Math.abs(hit.y), b = hit.dot(vz.down);
            if (a < vz.width / 2 && b > 0 && b < len) block = 0.85;
          }
        }
      }
      this.visorSunBlock += (block - this.visorSunBlock) * Math.min(1, dt * 10);
    }
    // barra del cuadrante: empuje solicitado; el botón del pulgar se enciende con empuje aplicado
    const lit = Math.round(sim.pilot.throttle * 10);
    M.throttleLeds.forEach((m, i) => { if (!powered) m.color.setRGB(0.02, 0.016, 0.01); else if (i < lit) m.color.setRGB(1, i >= 8 ? 0.45 : 0.7, i >= 8 ? 0.2 : 0.28); else m.color.setRGB(0.1, 0.075, 0.035); });
    const applied = sim.lastAct ? sim.lastAct.thrustMain / SHIP.main.thrust : 0;
    M.thumbMat.color.setRGB(applied > 0 ? 1 : 0.23, applied > 0 ? 0.7 : 0.1, applied > 0 ? 0.28 : 0.03);
    M.stick.rotation.y += ((sim.pilot.rot.y * 0.22) - M.stick.rotation.y) * Math.min(1, dt * 12);
    M.stick.rotation.x += ((-sim.pilot.rot.x * 0.22) - M.stick.rotation.x) * Math.min(1, dt * 12);
    M.stick.rotation.z += ((sim.pilot.rot.z * 0.3) - M.stick.rotation.z) * Math.min(1, dt * 12);

    // ── luces interiores ──
    const L = M.interiorLights;
    // luz de cabina: neutra y fría de día; de noche, roja y tenue (no deslumbra y deja ver estrellas débiles)
    const nightK = this.night ? 0.3 : 1;
    for (const f of L.flood) {
      f.intensity += ((powered ? (f === L.flood[2] ? 0.95 : 0.2 * ((f.userData.k as number | undefined) ?? 1)) * nightK : 0.02) - f.intensity) * Math.min(1, dt * 3);
      f.color.lerp(this.night ? NIGHT_RED : (f === L.flood[2] ? DOME_DAY : (f.userData.day as THREE.Color | undefined) ?? FLOOD_DAY), Math.min(1, dt * 4));
    }
    // luminarias del techo y franjas del piso: siguen a la luz de cabina; de noche, rojas y tenues
    { const fx = M.cabinFx, k = L.flood[2]?.intensity ?? 0;
      fx.domeMat.emissiveIntensity = Math.min(1.2, k * 1.5); fx.domeMat.emissive.lerp(this.night ? NIGHT_RED : DOME_DAY, Math.min(1, dt * 4));
      fx.floorGlow.opacity = powered ? (this.night ? 0.6 : 0.35) : 0.75; }   // fotoluminiscentes: se notan más a oscuras
    // luz de tablero (proyector cálido sobre la fascia y las pantallas): sigue al brillo elegido; de noche, roja y tenue
    L.panel.intensity += ((powered ? (this.night ? 0.08 : 0.45) * (0.55 + 0.45 * this.screenBright) : 0) - L.panel.intensity) * Math.min(1, dt * 3);
    L.panel.color.lerp(this.night ? NIGHT_RED : PANEL_DAY, Math.min(1, dt * 4));
    // entorno reflejado por los metales: gira con la nave; su brillo sigue a la luz de la cabina y al sol que entra
    {
      const env = M.mats.env;
      this.tmpQ.copy(this.rig.getWorldQuaternion(this.tmpQ)).invert();
      env.rot.value.setFromMatrix4(this.tmpM.makeRotationFromQuaternion(this.tmpQ).premultiply(ENV_BASIS));
      const sl = this.sunDirLocal;
      const sunIn = sl ? Math.max(0, Math.min(1, (sl.z + 0.25) * 1.3)) * Math.max(0, Math.min(1, sl.x + 0.7)) * (1 - 0.6 * this.visorSunBlock) : 0;
      const cab = Math.min(1, (L.flood[2]?.intensity ?? 0) / 0.95);
      const want = 0.22 + 0.78 * cab + 0.5 * sunIn;
      env.k.value += (want - env.k.value) * Math.min(1, dt * 3);
      env.tint.value.lerp(this.night ? ENV_NIGHT : ENV_DAY, Math.min(1, dt * 4));
      // planeta o luna en los vidrios: su disco iluminado se refleja en la visera, el tablero y el aluminio
      if (now - this.winBody.t > 0.5) { this.winBody.t = now; this.findWindowBody(sim); }
      this.winLocal.copy(this.winBody.dir).applyQuaternion(this.tmpQ);
      env.winDir.value.copy(this.winBody.dir).applyMatrix3(env.rot.value).normalize();
      env.winAng.value = this.winBody.ang;
      env.winCol.value.lerp(this.winBody.col, Math.min(1, dt * 2));
    }
    L.warn.intensity = this.masterActive && powered ? (blinkOn ? 0.4 : 0.05) : 0;
    L.warn.visible = L.warn.intensity > 0;   // apagada no se evalúa (cambia el número de luces sólo al empezar/terminar la alarma)
    const forming = sim.warp.phase === 'forming', transit = sim.warp.phase === 'transit';
    const wf = forming ? sim.warp.formEnergyPaid / WARP.formationEnergy : 0;
    // luz del anillo: violeta y cada vez más viva al formar el campo; en tránsito queda fría y respira. Pasa de una a otra
    // sin escalón
    const wk = Math.min(1, dt * 1.2);
    const wWant = forming ? 1.7 * wf * (0.92 + 0.08 * Math.sin(now * 5)) : transit ? (1.2 + 0.3 * Math.sin(now * 1.7)) * (0.3 + 0.7 * this.warpEnv) : 0;
    this.warpLit += (wWant - this.warpLit) * wk; if (!forming && !transit && this.warpLit < 0.01) this.warpLit = 0;
    L.warp.intensity = this.warpLit + (transit ? this.warpFlash * 6 : 0);
    if (forming || transit) L.warp.color.lerp(forming ? WARP_FORM : WARP_TRANSIT, wk);
    L.warp.visible = L.warp.intensity > 0;
    const scrArr = ['target', 'tactical', 'status'].map(id => M.screens.get(id)!);
    // resplandor de las pantallas: del color medio de lo que muestran (medido de a una por vez, lienzo reducido a 8×4)
    const fx = this.glassFx;
    if (now - this.sampleT > 0.2) { this.sampleT = now; this.sampleScreen(scrArr, this.sampleI++ % 3); }
    {
      let r = 0, gg = 0, b = 0, lum = 0;
      this.scrCol.forEach((c, i) => { const w = c.lum * scrArr[i].power; r += c.c.r * w; gg += c.c.g * w; b += c.c.b * w; lum += w; });
      if (lum > 1e-5) { const m = Math.max(r, gg, b); L.screenGlow[0].color.setRGB(r / m, gg / m, b / m); }
      const want = MFD_K * lum * this.screenBright;
      L.screenGlow[0].intensity += (want - L.screenGlow[0].intensity) * Math.min(1, dt * 6);
      // derrame de cada pantalla sobre su marco y la consola: su color medio, con el brillo de lo que muestra
      M.spills.forEach((sp, i) => {
        const c = this.scrCol[i], scr = scrArr[i];
        const k = scr.power * this.screenBright * Math.min(1, 0.18 + 4 * c.lum) * SPILL_K;
        for (const m of sp.mats) m.color.copy(c.c).multiplyScalar(k);
      });
    }
    // tira de luz de cortesía: sigue a la luz de lectura (mismo color; de noche, roja y tenue)
    { const k = Math.min(1.2, L.map.intensity / MAP_K); for (const m of M.courtesy) m.color.copy(L.map.color).multiplyScalar(k); }
    {
      // fracción del parabrisas que ocupa el disco iluminado (ángulo sólido del disco / del parabrisas ≈ 1,4 sr) y si
      // está delante (eje del parabrisas visto desde los ojos ≈ proa, 2° abajo)
      const wl = this.winLocal, wb = this.winBody;
      const omega = 2 * Math.PI * (1 - Math.cos(Math.min(1.2, wb.ang)));
      const front = THREE.MathUtils.smoothstep(wl.x * 0.9994 - wl.z * 0.035, 0.26, 0.8);
      const frac = Math.min(1, omega / 1.4) * front;
      const lum = 0.2126 * wb.col.r + 0.7152 * wb.col.g + 0.0722 * wb.col.b;
      const want = fx ? WIN_K * lum * frac : 0;
      L.window.intensity += (want - L.window.intensity) * Math.min(1, dt * 2);
      if (lum > 1e-4) L.window.color.copy(wb.col).multiplyScalar(1 / Math.max(wb.col.r, wb.col.g, wb.col.b));
    }
    // luz de lectura del techo: sigue a la luz de cabina (de noche, roja y tenue)
    L.map.intensity += ((powered ? (this.night ? 0.18 : MAP_K) : 0) - L.map.intensity) * Math.min(1, dt * 3);
    L.map.color.lerp(this.night ? NIGHT_RED : MAP_DAY, Math.min(1, dt * 4));

    // ── cristal: el polvo se enciende a contraluz; el reflejo de las pantallas sigue a su brillo ──
    const look = this.view.lookDir();
    const glare = (this.sunDirLocal ? Math.pow(Math.max(0, look.dot(this.sunDirLocal)), 5) * Math.max(0, this.sunDirLocal.x + 0.3) : 0) * (1 - this.visorSunBlock);
    M.glassFx.dust.opacity = this.glassFx ? 0.012 + 0.26 * glare : 0;
    // manchas: apenas visibles con la luz de la cabina, marcadas a contraluz
    const cabinLight = 0.5 * scrArr[1].power + 0.5 * Math.min(1, (L.flood[0]?.intensity ?? 0) * 5);
    M.glassFx.smudge.opacity = this.glassFx ? 0.05 + 0.05 * cabinLight + 0.32 * glare : 0;
    // reflejos: espejos reales del tablero, o el reflejo difuso fijo si están apagados
    const mirrors = M.glassFx.mirrors;
    for (const m of mirrors) { m.visible = !external && this.reflections >= 2; (m.material as THREE.ShaderMaterial).uniforms.uStrength.value = 2.4; }
    for (const gm of M.glassFx.screenGhosts) gm.visible = this.reflections >= 1;
    // sol sobre las pantallas: la película mate se ilumina según la incidencia y la parte que el sol alcanza
    this.updateFilms(dt, now, external);
    // polvo en suspensión: se rezaga con la aceleración propia y brilla a contraluz
    {
      const act = sim.lastAct, mass = s.tel.mass || 72_000;
      const accel = act && !s.docked ? new THREE.Vector3(act.forceBody.x, act.forceBody.y, act.forceBody.z).divideScalar(mass) : new THREE.Vector3();
      const sun = this.sunDirLocal;
      const sunK = sun ? Math.max(0, Math.min(1, (sun.x + 0.35) / 0.8)) : 0;
      const pxScale = this.pxH / (2 * Math.tan(THREE.MathUtils.degToRad(this.view.fovDeg) / 2));
      this.dust.points.visible = this.particles > 0 && !external;
      if (this.dust.points.visible) this.dust.update(dt, { accel, sun, sunK: sunK * (1 - this.visorSunBlock * 0.8), eye: this.view.localPos(), density: this.particles, glow: scrArr[1].power }, pxScale);
      // objetos sueltos, cinta de la rejilla, dosímetro e instrumentos de respaldo
      if (!external) M.life.update(sim, dt, now, accel, powered, !!act && act.thrustMain > 0);
    }
    // rotulación según la nave (la cabina se arma antes de elegirla)
    if (s.model !== this.labelModel) { this.labelModel = s.model; M.cabinFx.relabel(s.model ?? 'golondrina'); M.tankPanel.setModel(s.model ?? 'golondrina'); }
    // lámparas de los pares de tanques (panel del techo): verde con LH₂, ámbar vacío, titila mientras se suelta, apagada sin tanque
    if (M.tankPanel.group.visible) {
      const T = s.tanks ?? [], rel = s.tankRelease, blink = Math.floor(now * 3) % 2 === 0, sl = tankSlotsOf(s);
      M.tankPanel.lamps.forEach((mat, j) => {
        const ix = pairIdx(s, j);
        let col = 0x101010;
        if (powered && ix.length) {
          const empty = ix.every(i => T[i] <= TANK_RESIDUAL), going = !!rel && ix.some(i => rel.slots.includes(sl[i]));
          col = going ? (blink ? 0xffa020 : 0x301800) : empty ? 0xffa020 : 0x40ff70;
        }
        mat.color.setHex(col);
        M.tankPanel.frames[j].visible = powered && sim.tankSel === j;
      });
    }
    // escarcha en los vidrios si la cabina se enfría por debajo de ≈ 13 °C (crece y se va despacio)
    { const want = Math.max(0, Math.min(1, (286 - s.tCabin) / 10)); M.glassFx.frost.opacity += (want * 0.9 - M.glassFx.frost.opacity) * Math.min(1, dt * 0.05); }

    // ── simbología del parabrisas ──
    const eye = new THREE.Vector3(); this.rig.getWorldPosition(eye);
    const camQ = this.rig.getWorldQuaternion(new THREE.Quaternion()).multiply(this.view.localQuat());
    this.hud.update(sim, eye, technical, this.view.fovDeg, this.started && !external, camQ);
    void SHIP; void len;
  }

  /** El planeta o la luna que más luz refleja hacia la nave (albedo × ángulo sólido × fase): su dirección, su radio
   *  angular y la radiancia media de su disco (color de la superficie × luz de la estrella × fase). */
  private findWindowBody(sim: Simulation) {
    const s = sim.ship, wb = this.winBody;
    wb.col.setRGB(0, 0, 0);
    if (s.systemId === 'transito' || sim.illumination < 0.02) return;
    const sys = sim.u.sys(s.systemId), t = sim.t;
    const starPos = sys.posOf(sys.star.id, t), dStar = len(sub(starPos, s.r));
    const lumFactor = Math.min(3, Math.max(0.15, ((sys.star.lum ?? 3.8e26) / (4 * Math.PI * dStar * dStar)) / 400));
    let best = 0;
    for (const b of sys.order) {
      if (b.kind === 'star' || b.kind === 'probe') continue;
      const p = sys.posOf(b.id, t), rel = sub(p, s.r);
      let d = len(rel);
      // una estación cercana (acoplado o en la aproximación) llena el parabrisas de aluminio al sol: también ilumina
      // la cabina. Desde el puerto el centro queda a menos de un radio: se toma el disco que se ve desde el borde
      if (b.kind === 'station') { if (d > 3000 || d < 1) continue; d = Math.max(d, b.radius * 1.15); }
      else if (d <= b.radius) continue;
      const toB = { x: rel.x / d, y: rel.y / d, z: rel.z / d }, sb = sub(starPos, p), ls = len(sb);
      const phase = Math.max(0, (1 - (toB.x * sb.x + toB.y * sb.y + toB.z * sb.z) / ls) / 2);
      const k = (b.surface.albedo ?? 0.3) * (b.radius / d) ** 2 * phase;
      if (k <= best) continue;
      best = k;
      wb.dir.set(toB.x, toB.y, toB.z);
      wb.ang = Math.asin(Math.min(1, b.radius / d));
      const c = b.kind === 'station' ? [0.88, 0.9, 0.94] : shineColor(b), L = (b.surface.albedo ?? 0.3) * phase * (1.2 + lumFactor) * Math.min(1, sim.illumination + 0.02) * 0.9;
      // la paleta del suelo no es el color con que el disco ilumina: con aire y océanos manda el azul de Rayleigh y el blanco
      // de las nubes (la Tierra vista de lejos es azul blanquecina, no beige); sin ella, el suelo se ve algo desaturado
      const grey = 0.3 * c[0] + 0.55 * c[1] + 0.15 * c[2];
      const atm = atmosphereOf(b);
      if (b.kind === 'station') wb.col.setRGB(0.88, 0.9, 0.94);   // aluminio y paneles blancos al sol
      else if (atm && atm.h0 > 0 && (b.id === 'sol-d' || b.surface.composition.some(c => c.includes('H₂O')))) wb.col.setRGB(0.72, 0.84, 1).lerp(this.tmpC.setRGB(c[0], c[1], c[2]), 0.35);
      else wb.col.setRGB(c[0], c[1], c[2]).lerp(this.tmpC.setRGB(grey, grey, grey), 0.3);
      wb.col.multiplyScalar(L);
    }
    // un cuerpo diminuto no aporta (el lóbulo lo atenúa igual, pero así no se evalúa una dirección errática)
    if (wb.ang < 0.004) wb.col.setRGB(0, 0, 0);
  }

  /**
   * Color medio de una pantalla (para su luz sobre la cabina): la pantalla reducida a 8×4. La reducción la hace el
   * navegador de forma asincrónica (createImageBitmap) y sólo se leen esos 32 píxeles. Antes, drawImage del canvas de la
   * pantalla (acelerado en la GPU) sobre uno de CPU bajaba la pantalla entera y bloqueaba el cuadro hasta tenerla: más de
   * la mitad del JavaScript de la cabina y tirones de cientos de ms en una placa integrada. Los colores son los mismos
   * (medido en las once pantallas); llegan uno o dos cuadros después, dentro del muestreo cada 0,2 s y su suavizado.
   */
  private sampleScreen(scrs: Screen[], i: number) {
    const scr = scrs[i];
    if (!scr || scr.power < 0.05 || this.samplePending[i]) return;
    if (!this.sampleCtx) { const c = document.createElement('canvas'); c.width = 8; c.height = 4; this.sampleCtx = c.getContext('2d', { willReadFrequently: true }); }
    const x = this.sampleCtx; if (!x) return;
    this.samplePending[i] = true;
    createImageBitmap(scr.canvas, { resizeWidth: 8, resizeHeight: 4, resizeQuality: 'low' })
      .then(bm => { try { x.clearRect(0, 0, 8, 4); x.drawImage(bm, 0, 0); this.applySample(i, x.getImageData(0, 0, 8, 4).data); } finally { bm.close(); } })
      .catch(() => { /* pantalla sin contenido todavía: se vuelve a intentar en el próximo muestreo */ })
      .finally(() => { this.samplePending[i] = false; });
  }

  private applySample(i: number, d: Uint8ClampedArray) {
    let r = 0, g = 0, b = 0;
    for (let k = 0; k < d.length; k += 4) { this.tmpC.setRGB(d[k] / 255, d[k + 1] / 255, d[k + 2] / 255, THREE.SRGBColorSpace); r += this.tmpC.r; g += this.tmpC.g; b += this.tmpC.b; }
    const n = d.length / 4; r /= n; g /= n; b /= n;
    const m = Math.max(r, g, b, 1e-4), out = this.scrCol[i];
    out.lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    out.c.setRGB(r / m, g / m, b / m);
  }

  /** Firma barata de lo que mostraría un panel táctil o un anunciador (null para las pantallas de datos, que cambian
   *  siempre): energía, autoprueba, estado de cada tecla o celda, cursor, destello de pulsación y guía pulsante. */
  private contentKey(scr: Screen, sim: Simulation, now: number): string | null {
    const touch = scr.kind === 'touch', ann = scr.id.startsWith('ann_');
    if (!touch && !ann) return null;
    const age = now - scr.bootAt;
    let k = `${Math.round(scr.power * 60)}|${age < 1.1 ? Math.round(age * 30) : 'ok'}|`;
    if (touch) {
      const gid = this.guide?.where === 'key' ? this.guide.id : null;
      for (const t of scr.keys ?? []) {
        const pr = scr.pressed && scr.pressed.id === t.id ? Math.max(0, 1 - (now - scr.pressed.t) / 0.35) : 0;
        k += (this.keyLit(sim, t.act, t.v) ? 'L' : '-') + (this.keyAvail(sim, t.act) ? 'A' : '-') + (pr > 0 ? Math.round(pr * 12) : '') + ',';
      }
      k += `${scr.hover}|${gid}`;
      if (gid && scr.keys?.some(t => t.id === gid)) k += '|' + Math.round((0.5 + 0.5 * Math.sin(now * 5)) * 12);
    } else for (const t of scr.keys ?? []) { const st = this.ann.get(t.id); k += st && st.on && (!st.blink || this.blinkOn) ? '1' : '0'; }
    return k;
  }

  private draw(scr: Screen, sim: Simulation, now: number) {
    if (!powerOverlay(scr, now)) return;
    switch (scr.id) {
      case 'target': drawTarget(scr, sim); break;
      case 'tactical': drawTactical(scr, sim, this.tactical); break;
      case 'status': drawStatus(scr, sim); break;
      case 'strip': if (scr.flush) drawStripCompact(scr, sim); else drawStrip(scr, sim); break;
      case 'fold': drawFold(scr, sim); break;
      case 'gauge_dock': drawGaugeDock(scr, sim); break;
      case 'gauge_prop': drawGaugeProp(scr, sim); break;
      case 'trend': drawTrend(scr, sim, now); break;
      case 'mission': drawMission(scr, sim, now, this.lastMsg, this.guide?.text ?? null); break;
      case 'chrono': drawChrono(scr, sim); break;
      case 'tp_flight': case 'tp_ped': case 'tp_light': drawTouch(scr, (a, v) => this.keyLit(sim, a, v), a => this.keyAvail(sim, a), this.guide?.where === 'key' ? this.guide.id : null, 0.5 + 0.5 * Math.sin(now * 5), now); break;
      case 'ann_nav': drawAnn(scr, 'NAVEGACIÓN', id => this.ann.get(id) ?? { on: false, blink: false }, this.blinkOn); break;
      case 'ann_sys': drawAnn(scr, 'SISTEMAS', id => this.ann.get(id) ?? { on: false, blink: false }, this.blinkOn); break;
    }
    dimOverlay(scr);
  }
}

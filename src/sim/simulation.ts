// Bucle maestro: verdad (universo + nave) → mediciones → modelo; aceleración temporal y eventos.
import { aiTankRelease, stepTankRelease } from './tankRelease.ts';
import type { Vec3 } from '../core/vec3.ts';
import { qSlerp } from '../core/quat.ts';
import type { Quat } from '../core/quat.ts';
import { v3, add, sub, scale, len, norm, dot, cross } from '../core/vec3.ts';
import { qRotate, qLookAt, qErrorBody } from '../core/quat.ts';
import { Rng } from '../core/rng.ts';
import { C, G, DEG, HOUR, LY } from '../core/units.ts';
import { Universe } from '../universe/universe.ts';
import type { Catalog } from '../universe/universe.ts';
import { buildScenario } from '../universe/scenario.ts';
import { legacySolElements } from '../universe/procedural.ts';
import { orbitRadiusFor } from './orbiter.ts';
import { gravAccel, nearestSurface } from '../universe/system.ts';
import type { StarSystem } from '../universe/system.ts';
import { atmosphereOf, atmoTop, density } from '../universe/atmosphere.ts';
import type { Atmosphere } from '../universe/atmosphere.ts';
import { aeroRails, shipBeta, aeroSkipRa } from './aerobrake.ts';
import type { ShipState, Controls, Actuation, InstrumentId } from '../ship/ship.ts';
import { newShip, actuate, stepAttitude, stepSystems, shipMass, zeroControls, thrustAccelInertial, lh2Total, drawLH2, inertia, inertiaMul, gravityGradientTorque, desatOnRails, holdOnRails, attitudeAuthority } from '../ship/ship.ts';
import type { TidalSource } from '../ship/ship.ts';
import type { WarpState, WarpPlan } from '../ship/warp.ts';
import { newWarpState, formationBlockers, beginFormation, stepFormation, resolveExit, transitLoads, tensionReading, transitProgress, holdPower, formationLeft, FOLD_VISUAL_S, EXIT_VISUAL_S, transitEnd } from '../ship/warp.ts';
import { WARP, SHIP, selectShip } from '../ship/config.ts';
import type { ShipModel } from '../ship/config.ts';
import type { AutopilotState, NavContext } from '../ship/autopilot.ts';
import { newAutopilot, autopilotControls, consumeBurn, burnDuration, pointTarget } from '../ship/autopilot.ts';
import type { KnowledgeBase } from '../nav/knowledge.ts';
import { buildPriors, addSolEphemerides } from './priors.ts';
import { STATIONS, stationDef } from '../universe/stations.ts';
import { computeEnvironment } from '../sensors/environment.ts';
import { measure, survey, INSTRUMENTS, retardedState, reflectedFlux, appMag } from '../sensors/instruments.ts';
import type { Measurement } from '../sensors/instruments.ts';
import type { Maneuver, NavSystemInfo } from '../nav/planner.ts';
import { modelReference, orbitalToInertial, modelBodies, modelPhi, planRendezvous, inertialToOrbital } from '../nav/planner.ts';
import { dopri5Integrate } from '../physics/integrators.ts';
import { propagateShipArc } from './shiparc.ts';
import type { Deriv } from '../physics/integrators.ts';
import { elementsFromState, stateAt, propagate, orbitSummary } from '../physics/kepler.ts';
import { fmt, fmtDuration } from '../core/units.ts';
import type { ScienceBoard } from '../science/science.ts';
import { newScienceBoard, onAmbarThermal, onAmbarSpectrum, onAmbarOrbit, onProbeSample, onInduced, onPetrelData } from '../science/science.ts';
import type { MissionState } from '../mission/mission.ts';
import { newMission, updateMission } from '../mission/mission.ts';
import type { AiPilotState } from './aipilot.ts';
import { newAiPilot, tickAi, disengageAi } from './aipilot.ts';
import type { Track } from '../nav/knowledge.ts';
import { stationService, stopFeeds, depotAutoService } from './stationOps.ts';
import type { Economy } from '../economy/economy.ts';
import { newEconomy, econTick, econDocked, econUndocked, econTugArrived, loadEconomy, migrateEconomy, installHolds } from '../economy/economy.ts';
import { tugRequested, droneParts } from '../economy/costs.ts';

export type LogLevel = 'info' | 'aviso' | 'alarma' | 'ciencia' | 'mision' | 'asistente';
export interface LogEntry { t: number; level: LogLevel; text: string }

export interface Observation {
  inst: InstrumentId; targetId: string; mode: 'medir' | 'barrido' | 'seguir';
  nextShot?: number;
  duration: number; elapsed: number; needed: number; status: string; coneDeg: number;
}
export interface ProbeFlight { targetId: string; tLaunch: number; tArrive: number; tData: number; stage: 'vuelo' | 'datos' | 'hecho'; speed: number }
export interface DroneTask { kind: 'reparar' | 'capturar'; target: string; tEnd: number }

export const WARP_LEVELS = [1, 2, 5, 10, 50, 100, 1_000, 10_000, 100_000];

/** Opciones del piloto IA · aiWarpConfirm: en un viaje espera la confirmación antes de formar cada campo · aiUndock:
 *  desacopla solo (despliega los radiadores) · aiOrbitInsert: «Ir al objetivo» a un planeta o una luna entra en órbita ·
 *  aiShade: en las esperas y los cruceros, popa al Sol (sombra del tanque de LH₂) · aiAerobrake: aerofrenado en los
 *  cuerpos con atmósfera · aiFlyby: asistencias gravitatorias si el viaje directo no alcanza. */
export interface SimSettings { assisted: boolean; aiWarpConfirm?: boolean; aiUndock?: boolean; aiOrbitInsert?: boolean; aiShade?: boolean; aiAerobrake?: boolean; aiFlyby?: boolean; aiReleaseTanks?: boolean }

/** Captura: nariz a menos de esto del plano del puerto (contacto de los anillos, guiado por los pétalos). */
export const DOCK_CONTACT = 0.4;
/** Giro sin asistente de actitud a partir del cual el salto de tiempo se niega (rad/s, 0,5 °/s). */
export const SKIP_TUMBLE = 0.5 * DEG;
/** Segundos de retracción del anillo de captura hasta el acople rígido. */
const DOCK_RETRACT = 6;

export class Simulation {
  u: Universe;
  ship: ShipState;
  warp: WarpState;
  kb: KnowledgeBase;
  ap: AutopilotState;
  rng: Rng;
  t = 0;
  warpIdx = 0;
  /** Captura blanda en curso: desplazamiento y orientación al contacto, que se retraen hasta la pose acoplada. */
  dockCapture: { t0: number; off: Vec3; q0: Quat } | null = null;
  science: ScienceBoard;
  mission: MissionState;
  maneuvers: Maneuver[] = [];
  obs: Observation | null = null;
  probes: ProbeFlight[] = [];
  drone: DroneTask | null = null;
  log: LogEntry[] = [];
  pilot: Controls = zeroControls();
  targetId: string | null = 'umbral';
  /** Piloto IA (orden de alto nivel sobre el objetivo). */
  ai: AiPilotState = newAiPilot();
  refId: string | null = null;          // referencia elegida para velocidades (null = automática)
  /** Liberación de tanques armada hasta esta hora (ms de reloj real: el armado es del piloto, no de la simulación). */
  tankArmUntilMs = 0;
  /** Par de tanques elegido para soltar (aunque tenga LH₂); null: los pares vacíos. */
  tankSel: number | null = null;
  settings: SimSettings = { assisted: true, aiWarpConfirm: true, aiUndock: false, aiOrbitInsert: true, aiShade: true, aiAerobrake: true, aiFlyby: true, aiReleaseTanks: true };
  flags: Record<string, boolean | number | string> = {};
  petrelRecovered = false;
  lastAct: Actuation | null = null;
  private stopRequested = false;
  private dopriH = 10;
  navCtx: NavContext | null = null;
  private lastRef = '';
  private lastIllum = 1;
  private lastDustAlarm = -1e9;
  private lastTension = -1e9;
  maneuverId = 1;

  /** Estación de partida (y de regreso): la elige el piloto al iniciar. */
  homeId = 'umbral';
  /** Economía de contratos (economy/economy.ts): lee la simulación y se guarda con la partida. */
  economy!: Economy;

  constructor(catalog: Catalog | null = null, seed = 7703, start = 'umbral', model: ShipModel = 'golondrina') {
    // la nave de la partida: su especificación pasa a ser la activa (SHIP, MAIN_VE)
    selectShip(model);
    const sc = buildScenario();
    this.u = new Universe([sc.home, sc.dest], catalog);
    this.rng = new Rng(seed);
    this.kb = buildPriors(this.u, new Rng(seed ^ 0x5eed));
    // el sistema solar es conocido desde antes de partir (efemérides): sus planetas se pueden elegir como destino
    if (catalog) addSolEphemerides(this.kb, this.u, 0);
    // las estaciones fuera del escenario (Selene) están en sistemas del catálogo: sin catálogo se parte de Umbral
    const want = STATIONS[start];
    const hs = want && (want.systemId === 'hr7703' || (catalog && this.u.ensureCatalogSystem(want.starId))) ? want : STATIONS.umbral;
    this.homeId = hs.id; this.targetId = hs.id;
    const home = this.u.sys(hs.systemId);
    const st = home.stateOf(hs.id, 0);
    this.ship = newShip(hs.systemId, st.r, st.v, 0);
    this.ship.docked = hs.id;
    this.ship.dockOffset = scale(this.portAxis(0, hs.id), hs.port + SHIP.length / 2);
    this.ship.r = add(st.r, this.ship.dockOffset);
    this.ship.q = qLookAt(scale(this.portAxis(0, hs.id), -1), v3(0, 0, 1));
    this.warp = newWarpState();
    this.ap = newAutopilot();
    this.science = newScienceBoard();
    this.mission = newMission();
    this.kb.ship = { systemId: hs.systemId, err: v3(), errV: v3(), sigR: 5, sigV: 0.005, fixTime: 0 };
    this.say('mision', `${hs.name}, ${hs.place}. La ${SHIP.name} está acoplada al puerto ${hs.depot ? 'del depósito' : 'cenital'}.`);
    // desde el Sistema Solar, la Albatros hace su viaje (Neptuno y vuelta, en la pestaña MISIÓN); desde Umbral, con su
    // motor de pliegue, la misma expedición que la Golondrina
    if (model === 'albatros' && hs.systemId === 'sol') this.mission.free = hs.short;
    // economía: saldo de apertura, la cuenta del puerto y el contrato que representa el guion
    this.economy = newEconomy(this);
  }

  /**
   * Viaje libre: la nave en la órbita circular estándar de un planeta o una luna del sistema solar (la que usa el piloto IA
   * para ese cuerpo), en el plano de la órbita del cuerpo, con los tanques llenos y sin los pasos guiados de la
   * expedición. Los cuerpos están donde los pone la fecha de la partida. False si el cuerpo no admite una órbita estable.
   */
  startInOrbit(id: string): boolean {
    const sid = this.ship.systemId, sys = this.u.sys(sid), b = sys.byId.get(id);
    if (!b || !b.parent || !b.elements || (b.kind !== 'planet' && b.kind !== 'moon')) return false;
    const r = orbitRadiusFor(this, id);
    if (r < 1.05 * b.radius + 10e3) return false;
    const st = sys.stateOf(id, this.t), ps = sys.stateOf(b.parent, this.t);
    const n = norm(cross(sub(st.r, ps.r), sub(st.v, ps.v)));
    const x = norm(cross(n, Math.abs(n.z) < 0.9 ? v3(0, 0, 1) : v3(1, 0, 0))), y = norm(cross(n, x));
    const s = this.ship;
    s.docked = null; s.radDeployed = true; s.lh2 = SHIP.lh2Max; s.n2h4 = SHIP.hydrazineMax;
    s.tanks = Array.from({ length: SHIP.dropTank.slots }, () => SHIP.dropTank.lh2); s.tankSlots = s.tanks.map((_, i) => i); s.tankRelease = null;
    s.r = add(st.r, scale(x, r)); s.v = add(st.v, scale(y, Math.sqrt((G * b.mass) / r))); s.w = v3();
    s.q = qLookAt(y, n);
    this.targetId = null; this.refId = null;
    this.mission.free = b.name;
    this.log = [];
    // viaje libre: sin el contrato de la expedición ni la cuenta del puerto de partida
    this.economy = newEconomy(this);
    this.say('mision', `La ${SHIP.name} en órbita de ${b.name}: ${fmtKm(r - b.radius)} de altitud, tanques llenos. Viaje libre: elegí un destino (Tab o la consola NAV) y encargale el viaje al piloto IA (tecla Y); la ruta depende de dónde están hoy los cuerpos.`);
    return true;
  }

  /** Estación de partida. */
  get home() { return STATIONS[this.homeId] ?? STATIONS.umbral; }
  /** Estación cuyo puerto cuenta ahora: la acoplada, el objetivo si es una estación, o la de partida. */
  portStation(): string { return stationDef(this.ship?.docked)?.id ?? stationDef(this.targetId)?.id ?? this.homeId; }
  /** Estación del sistema donde está la nave más cercana a ella (la que da balizas y remolque). */
  stationHere(): string | null {
    const sid = this.ship.systemId;
    let best: string | null = null, bd = Infinity;
    for (const d of Object.values(STATIONS)) {
      if (d.systemId !== sid) continue;
      const dist = len(sub(this.u.sys(sid).posOf(d.id, this.t), this.ship.r));
      if (dist < bd) { bd = dist; best = d.id; }
    }
    return best;
  }

  get warpLevel() { return WARP_LEVELS[this.warpIdx]; }
  /** Fracción iluminada del disco de la estrella vista desde la nave (0 en la sombra del planeta). */
  get illumination() { return this.lastIllum; }

  /** keepWarp: una alarma que no corta la aceleración temporal (p. ej. la vibración en el tránsito, que no pide
   *  ninguna acción inmediata del piloto). */
  /** Último aviso del piloto IA (por qué no hace lo que se le pidió): la consola NAV y el HUD lo muestran un rato. */
  aiNotice: { text: string; target: string | null; wall: number } | null = null;

  say(level: LogLevel, text: string, keepWarp = false) {
    this.log.push({ t: this.t, level, text });
    if (level === 'aviso' && text.startsWith('Piloto IA:')) this.aiNotice = { text: text.slice(10).trim(), target: this.targetId, wall: Date.now() };
    if (this.log.length > 500) this.log.shift();
    if (level === 'alarma' && !keepWarp) this.stopRequested = true;
  }

  // ── Geometría de la estación ─────────────────────────────────────────────────
  /** Eje del puerto de acople de una estación: cenital (radial, lejos del cuerpo que orbita). Estabilizada por gradiente. */
  portAxis(t: number, id = this.portStation()): Vec3 {
    const d = STATIONS[id] ?? STATIONS.umbral, sys = this.u.sys(d.systemId);
    return norm(sub(sys.posOf(d.id, t), sys.posOf(d.parent, t)));
  }
  portPos(t: number, id = this.portStation()): Vec3 {
    const d = STATIONS[id] ?? STATIONS.umbral;
    return add(this.u.sys(d.systemId).posOf(d.id, t), scale(this.portAxis(t, d.id), d.port));
  }
  shipNose(): Vec3 { return add(this.ship.r, qRotate(this.ship.q, v3(SHIP.length / 2, 0, 0))); }

  // ── Navegación estimada (MODELO) ─────────────────────────────────────────────
  shipEst() { return this.kb.shipEstimate(this.ship.r, this.ship.v); }
  navInfo(sid: string): NavSystemInfo { const s = this.u.sys(sid); return { id: sid, galPos: s.def.galPos, name: s.def.name }; }

  /** Referencia para la velocidad mostrada y los asistentes (modelo). */
  reference() {
    const sid = this.ship.systemId;
    if (sid === 'transito') return null;
    const est = this.shipEst();
    if (this.refId) {
      const p = this.kb.predict(this.refId, this.t);
      const tr = this.kb.tracks.get(this.refId);
      if (p && tr && tr.systemId === sid) {
        const mu = tr.kind === 'star' ? G * (this.kb.starMass.get(sid)?.v ?? 0) : G * (tr.mass?.v ?? 0);
        return { id: this.refId, name: tr.name, p: p.r, v: p.v, mu, auto: false };
      }
    }
    const r = modelReference(this.kb, sid, est.r, this.t);
    return { ...r, auto: true };
  }

  /** Calor aerodinámico del último paso (para la telemetría y los daños): W/m², presión dinámica y el cuerpo. */
  aeroNow: { q: number; p: number; id: string; name: string } | null = null;

  /** Contexto del arrastre para un paso: el cuerpo de referencia si tiene atmósfera y la nave puede entrar en ella. */
  private dragContext(sys: StarSystem, refId: string, r: Vec3, v: Vec3, t: number, h: number, mass: number) {
    const b = sys.byId.get(refId), atm = atmosphereOf(b);
    if (!b || !atm) return null;
    const st = sys.stateOf(refId, t), top = atmoTop(atm);
    const alt = len(sub(r, st.r)) - b.radius;
    if (alt > top + len(sub(v, st.v)) * h * 1.2 + 1e3) return null;
    return { p: st.r, v: st.v, R: b.radius, atm, top, cdAm: SHIP.aero.cdA / mass, id: b.id, name: b.name };
  }

  private aeroHeat(dg: { p: Vec3; v: Vec3; R: number; atm: Atmosphere; top: number; id: string; name: string }, t: number) {
    const sys = this.u.sys(this.ship.systemId), st = sys.stateOf(dg.id, t);
    const alt = len(sub(this.ship.r, st.r)) - dg.R;
    if (alt > dg.top) return null;
    const rho = density(dg.atm, Math.max(alt, -dg.R * 0.5)), u = len(sub(this.ship.v, st.v));
    return { q: 0.5 * rho * u ** 3, p: 0.5 * rho * u * u, id: dg.id, name: dg.name };
  }

  /** Calentamiento aerodinámico: aviso, daño a los radiadores y, muy por encima del límite, la nave no sobrevive. */
  private aeroEffects(a: { q: number; p: number; id: string; name: string }, h: number) {
    const A = SHIP.aero, s = this.ship;
    s.tel.aeroQ = a.q;
    if (this.flags.crashed) return;
    if (a.q > A.qBreak || a.p > A.pBreak) {
      this.flags.crashed = true; this.warpIdx = 0;
      this.say('alarma', `La nave se desintegró en la atmósfera de ${a.name}: ${(a.q / 1e4).toFixed(0)} W/cm² y ${(a.p / 1000).toFixed(1)} kPa de presión dinámica (no tiene escudo térmico). La simulación se detiene.`);
      return;
    }
    const key = `aero:${a.id}`;
    // fuera de la pasada (las colas de baja densidad): se rearman los avisos para la próxima
    if (a.q < 0.1 * A.qWarn) { delete this.flags[key]; delete this.flags[key + ':dmg']; return; }
    if (a.q > A.qWarn && !this.flags[key]) { this.flags[key] = true; this.say('alarma', `Calentamiento aerodinámico en ${a.name}: ${(a.q / 1e4).toFixed(2)} W/cm² sobre los radiadores (el aerofrenado apunta a ${(A.qTarget / 1e4).toFixed(2)}; desde ${(A.qDamage / 1e4).toFixed(1)} se dañan). Subí el periastro.`); }
    if (a.q > A.qDamage) {
      const loss = h * 2e-3 * (a.q / A.qDamage - 1);
      for (const id of ['rad_p1', 'rad_p2', 'rad_s1', 'rad_s2']) {
        const c = s.components[id];
        c.health = Math.max(0, c.health - loss);
        if (c.health < 0.2 && c.status !== 'falla') { c.status = 'falla'; c.note = `Quemado en la atmósfera de ${a.name}.`; }
        else if (c.health < 0.7 && c.status === 'ok') { c.status = 'degradado'; c.note = `Recalentado en la atmósfera de ${a.name}.`; }
      }
      if (!this.flags[key + ':dmg']) { this.flags[key + ':dmg'] = true; this.say('alarma', `Los radiadores se recalientan en la atmósfera de ${a.name} (${(a.q / 1e4).toFixed(1)} W/cm²): se están dañando.`); }
    }
  }

  /** Unitario de la nave hacia la estrella del sistema (la estrella se ve siempre: no hace falta el modelo). */
  starDir(): Vec3 | null {
    const s = this.ship;
    if (s.systemId === 'transito') return null;
    const sys = this.u.sys(s.systemId), d = sub(sys.posOf(sys.star.id, this.t), s.r);
    return len(d) > 0 ? norm(d) : null;
  }

  computeNav(): NavContext {
    const est = this.shipEst();
    const ref = this.reference();
    const ctx: NavContext = { vRelRef: ref ? sub(est.v, ref.v) : v3(1, 0, 0), rRelRef: ref ? sub(est.r, ref.p) : v3(0, 0, 1), target: null, nodeDir: null, starDir: this.starDir() };
    if (this.targetId && this.ship.systemId !== 'transito') {
      const tr = this.kb.tracks.get(this.targetId);
      if (tr && tr.systemId === this.ship.systemId) {
        const p = this.kb.predict(this.targetId, this.t);
        if (p) {
          let rRel = sub(p.r, est.r);
          let portAxis: Vec3 | undefined;
          const tgtStation = stationDef(this.targetId)?.systemId === this.ship.systemId;
          if (tgtStation) {
            // el puerto se ve con el lidar/balizas de acople: geometría de la estación (aproximación: balizas activas)
            const nose = this.shipNose();
            rRel = sub(this.portPos(this.t, this.targetId), nose);
            portAxis = this.portAxis(this.t, this.targetId);
          }
          let vRelT = sub(p.v, est.v);
          // las balizas de acople de la estación dan también la velocidad relativa en los últimos kilómetros (como el
          // lidar): el guiado fino no puede depender de la velocidad del modelo, que deriva con cada pulso del RCS
          if (tgtStation && len(rRel) < 5000) vRelT = sub(this.u.sys(this.ship.systemId).stateOf(this.targetId, this.t).v, this.ship.v);
          // con navegación relativa al planeta (radar reciente), las lunas se apuntan en el marco del planeta
          if (tr.parent && tr.kind !== 'planet' && this.t - Number(this.flags[`radar:${tr.parent}`] ?? -1e12) < 3 * 86400) {
            const sys = this.u.sys(this.ship.systemId);
            const pr = this.kb.propagateTrack(tr, this.t);
            if (pr && sys.byId.has(tr.parent)) {
              const ps = sys.stateOf(tr.parent, this.t);
              rRel = add(sub(ps.r, this.ship.r), v3(pr.x[0], pr.x[1], pr.x[2]));
              vRelT = add(sub(ps.v, this.ship.v), v3(pr.x[3], pr.x[4], pr.x[5]));
            }
          }
          // cámara de navegación (30°): un blanco brillante visible se sigue por su dirección observada
          if (!tgtStation) {
            const sys = this.u.sys(this.ship.systemId);
            const b = sys.byId.get(this.targetId);
            if (b) {
              const ret = retardedState(sys, this.targetId, this.ship.r, this.t);
              const dTrue = norm(sub(ret.r, this.ship.r));
              const bright = appMag(reflectedFlux(sys, b, ret.r, this.ship.r, ret.tEmit)) < 4;
              const veryBright = appMag(reflectedFlux(sys, b, ret.r, this.ship.r, ret.tEmit)) < -3; // inconfundible en todo el cielo
              if (bright && (veryBright || Math.acos(Math.max(-1, Math.min(1, dot(dTrue, norm(rRel))))) < 15 * DEG)) rRel = scale(dTrue, len(rRel));
            }
          }
          ctx.target = { rRel, vRel: vRelT, portAxis };
          if (tgtStation && portAxis) {
            // el eje del puerto gira con la órbita de la estación alrededor de su cuerpo: ω = r × v / r² (balizas de acople)
            const sd = STATIONS[this.targetId], sys = this.u.sys(this.ship.systemId);
            const ss = sys.stateOf(this.targetId, this.t), ps = sys.stateOf(sd.parent, this.t);
            const rr = sub(ss.r, ps.r), vv = sub(ss.v, ps.v);
            ctx.target.omega = scale(cross(rr, vv), 1 / dot(rr, rr));
            ctx.target.arm = sd.port;
          }
          // con lidar en alcance usamos la velocidad relativa medida (mejor que el modelo)
          if (this.ship.instruments.lidar && len(rRel) < 5e5 && this.ship.systemId === 'hr7703' || (this.ship.instruments.lidar && len(rRel) < 5e5)) {
            const sys = this.u.sys(this.ship.systemId);
            const b = sys.byId.get(this.targetId);
            if (b) {
              const tv = sys.stateOf(this.targetId, this.t).v;
              ctx.target.vRel = sub(tv, this.ship.v);
              if (!tgtStation) ctx.target.rRel = sub(sys.posOf(this.targetId, this.t), this.ship.r);
            }
          }
        }
      }
    }
    const node = this.nextManeuver();
    if (node && ref) {
      const pr = this.kb.predict(node.refId, this.t);
      if (pr) ctx.nodeDir = norm(orbitalToInertial(node.dv, sub(est.r, pr.r), sub(est.v, pr.v)));
    }
    if (this.ap.burn?.active) ctx.nodeDir = norm(this.ap.burn.dvRemaining);
    return ctx;
  }

  nextManeuver(): Maneuver | null {
    const m = this.maneuvers.filter(x => x.t > this.t - 600).sort((a, b) => a.t - b.t);
    return m[0] ?? null;
  }

  // ── Bucle principal ──────────────────────────────────────────────────────────
  maxWarpIdx(): number { return this.warpLimit().idx; }

  /** Tope de la aceleración temporal y su motivo, para decírselo al piloto cuando pide más. */
  warpLimit(): { idx: number; why: string } {
    // por encima de ×100 la actitud va sobre rieles: el asistente tiene que haber convergido de verdad (si no, el giro que
    // le falta se integra entero a ×100, con las ruedas y el RCS)
    const b = this.warpLimitBase(), X100 = WARP_LEVELS.indexOf(100);
    if (b.idx > X100) { const un = this.attitudeUnsettled(); if (un) return { idx: X100, why: un }; }
    return b;
  }

  /**
   * ¿La actitud ya está donde la quiere el asistente? null si sí (o sin asistente: el giro libre se integra a cualquier
   * aceleración temporal); si no, el motivo. Umbrales: 2° de error y 0,06 °/s respecto del giro del blanco (lo que queda
   * pasa a las ruedas al entrar en rieles: ≤ 5000 N·m·s en la Golondrina, un quinto de su máximo).
   */
  attitudeUnsettled(): string | null {
    const s = this.ship;
    // sin con qué moverla (ruedas saturadas o rotas y sin RCS), esperar no sirve: sobre rieles el asistente se desconecta
    if (s.docked || this.ap.point === 'off' || !attitudeAuthority(s)) return null;
    const tg = this.railsTarget(this.t);
    if (!tg) return 'el asistente de actitud todavía está anulando la rotación';
    const dw = len(sub(s.w, tg.w)), err = len(qErrorBody(s.q, tg.q));
    if (dw > 1e-3 || err > 2 * DEG) return `el asistente de actitud todavía no convergió (${(err / DEG).toFixed(1)}° de error, ${(dw / DEG).toFixed(2)} °/s de giro)`;
    return null;
  }

  /**
   * Actitud que sostiene el asistente a la hora t, sobre rieles: orientación y velocidad angular (marco nave), con la
   * navegación estimada a esa hora (no la del principio del cuadro: a ×1000 un cuadro de 10 FPS son 100 s, y la actitud
   * LVLH atrasada creaba un torque de gradiente que no existe y que dependía de los FPS). El giro del blanco sale de la
   * misma orientación 1 s después, con la navegación extrapolada (Kepler local). Anular la rotación: la orientación de
   * ahora, quieta. null si el asistente no fija una todavía («mantener» mientras anula la rotación).
   */
  private railsTarget(t: number): { q: Quat; w: Vec3 } | null {
    const s = this.ship;
    if (this.ap.point === 'killrot') return { q: s.q, w: v3() };
    if (this.ap.point === 'hold') return this.ap.holdQ ? { q: this.ap.holdQ, w: v3() } : null;
    const tS = this.t;
    this.t = t;
    try {
      const nav = this.computeNav();
      if (this.ap.burn?.active && len(this.ap.burn.dvRemaining) > 1e-6) nav.nodeDir = norm(this.ap.burn.dvRemaining);
      const q = pointTarget(this.ap, nav);
      if (!q) return { q: s.q, w: v3() };
      const ref = this.reference(), r = nav.rRelRef, v = nav.vRelRef, e = 1, lr = len(r);
      const a = ref && ref.mu > 0 && lr > 0 ? scale(r, -ref.mu / lr ** 3) : v3();
      const nav2: NavContext = { ...nav, rRelRef: add(r, scale(v, e)), vRelRef: add(v, scale(a, e)), target: nav.target ? { ...nav.target, rRel: add(nav.target.rRel, scale(nav.target.vRel, e)) } : null };
      const q2 = pointTarget(this.ap, nav2) ?? q;
      return { q, w: scale(qErrorBody(q, q2), 1 / e) };
    } finally { this.t = tS; }
  }

  private warpLimitBase(): { idx: number; why: string } {
    // topes: ×10 para pilotar a mano con el RCS, acoplar y formar el campo de pliegue; ×1000 para el viaje normal
    // (encendidos del motor principal, órbitas bajas y cercanías de una estación); sin tope en el crucero lejos de todo
    const X10 = WARP_LEVELS.indexOf(10), X1000 = WARP_LEVELS.indexOf(1000);
    const manual = len(this.pilot.trans) > 0.01 || len(this.pilot.rot) > 0.01;
    const burnSoon = this.ap.burn && this.ap.burn.active && this.t > this.ap.burn.tStart - 120;
    if (this.warp.phase === 'forming') return formationLeft(this.warp) <= FOLD_VISUAL_S + 0.5 ? { idx: 0, why: 'el espacio se está plegando alrededor de la nave' } : { idx: X10, why: 'se está formando el campo de pliegue' };
    if (this.warp.phase === 'transit' && this.warp.transit && transitEnd(this.warp.transit) - this.t <= EXIT_VISUAL_S + 0.5) return { idx: 0, why: 'la nave está por salir del pliegue' };
    if (manual) return { idx: X10, why: 'estás pilotando a mano (rotación o RCS)' };
    if (this.ap.trans !== 'off') return { idx: X10, why: 'el asistente está maniobrando con el RCS (aproximación o estación)' };
    if (this.ship.systemId !== 'transito' && !this.ship.docked) {
      const tgt = stationDef(this.targetId)?.systemId === this.ship.systemId ? len(sub(this.portPos(this.t, this.targetId!), this.ship.r)) : Infinity;
      if (tgt < 2e3) {
        // a menos de 2 km del puerto: ×10 si se acerca (maniobras de acople); alejándose, nada que chocar
        const st = this.u.sys(this.ship.systemId).stateOf(this.targetId!, this.t);
        if (dot(sub(this.ship.r, this.portPos(this.t, this.targetId!)), sub(this.ship.v, st.v)) <= 0) return { idx: X10, why: `te acercás al puerto de ${stationDef(this.targetId)?.short ?? 'la estación'} (a ${len(sub(this.portPos(this.t, this.targetId!), this.ship.r)).toFixed(0)} m)` };
      }
      if (tgt < 50e3) return { idx: X1000, why: `estás a menos de 50 km de ${stationDef(this.targetId)?.short ?? 'la estación'}` };
      const ns = nearestSurface(this.ship.r, this.u.sys(this.ship.systemId).gravBodies(this.t));
      if (ns.alt < 2e6) return { idx: X1000, why: `estás a ${fmtKm(ns.alt)} de la superficie de ${this.u.sys(this.ship.systemId).byId.get(ns.id)?.name ?? 'un cuerpo'}` };
    }
    if (this.pilot.throttle > 0) return { idx: X1000, why: 'el motor principal está encendido' };
    if (burnSoon) return { idx: X1000, why: 'hay un encendido programado en menos de 2 minutos' };
    return { idx: WARP_LEVELS.length - 1, why: '' };
  }

  /**
   * ¿Se puede saltar el tiempo hasta tEnd? Devuelve el motivo si no. El salto es para esperas largas en vuelo libre
   * (una ventana de lanzamiento, un encendido programado para dentro de meses): nada que maniobrar en el medio.
   */
  skipBlocker(tEnd: number): string | null {
    const s = this.ship;
    if (this.warp.phase === 'transit') return this.flags.crashed ? 'la nave se estrelló' : tEnd > this.t ? null : 'la nave está por salir del pliegue';
    if (!(tEnd > this.t + 3600)) return 'falta poco: alcanza con la aceleración temporal';
    if (s.systemId === 'transito' || this.warp.phase !== 'idle') return 'el motor de pliegue está activo';
    if (this.flags.crashed) return 'la nave se estrelló';
    if (this.pilot.throttle > 0 || len(this.pilot.trans) > 0.01 || len(this.pilot.rot) > 0.01) return 'estás pilotando a mano';
    if (this.ap.trans !== 'off') return 'el asistente está maniobrando con el RCS';
    // sin asistente, el giro libre se integra sobre los rieles del salto (spinOnRails), pero un tumbo de más de 0,5 °/s
    // (7 veces el movimiento medio de la órbita más baja) pediría subpasos de segundos durante meses: que lo frene antes.
    // Con asistente, éste tiene que haber convergido (al final, attitudeUnsettled): sobre rieles la actitud pedida se
    // sostiene sin integrarla
    if (!s.docked && this.ap.point === 'off' && len(s.w) > SKIP_TUMBLE) return 'la nave tumba sin asistente de actitud a más de 0,5 °/s (activá anular rotación)';
    if (this.ap.burn?.active && this.ap.burn.tStart < tEnd + 600) return 'hay un encendido programado antes';
    if (this.dockCapture) return 'el acople todavía no terminó';
    if (s.tankRelease) return 'se están soltando tanques vacíos';
    if (this.obs) return 'hay una observación en curso';
    if (this.flags.tugEta) return 'el remolcador está en camino';
    if (s.drone === 'out') return 'el dron está afuera';
    // sin suministros la tripulación aguanta 60 días: un salto que la deje más tiempo sin ellos no se hace
    if (!s.docked && (tEnd - this.t) / 86400 - s.supplies + (s.hunger ?? 0) > 50) return `los suministros alcanzan para ${s.supplies.toFixed(0)} días: la tripulación no sobreviviría el salto (reponelos en una estación o un depósito)`;
    if (!s.docked) {
      const sys = this.u.sys(s.systemId), ref = sys.referenceBody(s.r, this.t), st = sys.stateOf(ref.id, this.t);
      const sum = orbitSummary({ r: sub(s.r, st.r), v: sub(s.v, st.v) }, G * ref.mass);
      if (!sum.bound) return `la trayectoria no es una órbita cerrada alrededor de ${ref.name}`;
      // en pleno aerofrenado del piloto IA, el periastro va por la alta atmósfera a propósito: las pasadas van sobre rieles
      const aeroOk = this.ai.active && this.ai.orbit?.aero?.phase === 'passes' && !!atmosphereOf(ref);
      if (sum.rp < ref.radius + 100e3 && !aeroOk) return `el periastro pasa a menos de 100 km de ${ref.name}`;
      if (sum.ra > 0.7 * sys.soiRadius(ref.id)) return `la órbita llega al borde de la esfera de influencia de ${ref.name}`;
    }
    // sobre rieles la actitud se sostiene sin integrar el giro: el asistente tiene que haber convergido antes
    return this.attitudeUnsettled();
  }

  /** Aviso (no impide el salto): en órbita, los suministros de a bordo no alcanzan para la espera. Acoplada, la
   *  estación abastece a la tripulación. */
  skipWarning(tEnd: number): string | null {
    const s = this.ship, days = (tEnd - this.t) / 86400;
    return !s.docked && s.supplies < days ? `los suministros de a bordo alcanzan para ${s.supplies.toFixed(0)} días y la espera es de ${days.toFixed(0)}: conviene esperar acoplada a una estación, que los repone` : null;
  }

  /**
   * Salto de tiempo hasta tEnd (esperar una ventana de lanzamiento, el crucero entre correcciones) sin minutos de
   * aceleración temporal. Aproximación declarada, por tramos de hasta 30 días:
   *  1. una muestra simulada entera (6 h, o la décima parte del tramo) mide los consumos que se acumulan (ebullición del
   *     LH₂, suministros, hidracina de la desaturación, dosis, reloj propio);
   *  2. el resto del tramo la órbita avanza sobre rieles keplerianos alrededor del cuerpo de referencia (sin las mareas de
   *     los demás) y los consumos se extrapolan; si los rieles entran en la esfera de otro cuerpo (o salen de la propia),
   *     el salto termina un rato antes, para que eso se simule entero.
   * Temperaturas y energía quedan en el equilibrio de la última muestra. Al final, una fijación de posición, como la
   * que la tripulación haría durante la espera. Por tramos, en un crucero los consumos siguen la distancia al Sol.
   */
  timeSkip(tEnd: number, what: string): boolean {
    const why = this.skipBlocker(tEnd);
    if (why) { this.say('aviso', `No se puede saltar el tiempo: ${why}.`); return false; }
    if (this.warp.phase === 'transit') return this.skipTransit(tEnd, what);
    const s = this.ship, tA = this.t;
    const warn = this.skipWarning(tEnd);
    this.warpIdx = 0;
    const take = () => ({ lh2: lh2Total(s), n2h4: s.n2h4, boiloff: s.boiloff, supplies: s.supplies, dose: s.dose, pto: s.properTimeOffset });
    const x0 = take();
    const CHUNK = 30 * 86400;
    let stop = '';
    while (this.t < tEnd - 1 && !stop) {
      const tC = Math.min(tEnd, this.t + CHUNK), tS = this.t;
      // 1 · muestra entera
      const xs = take(), S = Math.min(6 * 3600, (tC - tS) / 10);
      while (this.t < tS + S - 1e-6) {
        this.step(Math.min(300, tS + S - this.t));
        if (this.flags.crashed) break;
      }
      const late = this.flags.crashed ? 'la nave se estrelló' : this.skipBlocker(tEnd);
      if (late) { stop = late; break; }
      const xe = take(), ds = this.t - tS;
      const rate = (k: keyof typeof xs) => (xe[k] - xs[k]) / ds;
      // 2 · el resto del tramo sobre rieles (acoplada, la nave sigue a la estación)
      let tR = tC;
      const sys = this.u.sys(s.systemId);
      if (s.docked) {
        this.t = tR - 1;
        this.step(1);
      } else {
        const ref = sys.referenceBody(s.r, this.t), st0 = sys.stateOf(ref.id, this.t), mu = G * ref.mass;
        const rel0 = { r: sub(s.r, st0.r), v: sub(s.v, st0.v) }, t0 = this.t;
        // alrededor de la estrella (crucero entre planetas), la trayectoria se integra con toda la gravedad, como en la
        // simulación pero con pasos largos: sobre rieles keplerianos se perdía el tirón del planeta recién dejado (más
        // allá de su esfera todavía suma ≈ μ/(v·r): ≈ 90 m/s de error al salir de la Tierra hacia Marte). Alrededor de
        // un planeta o una luna, la órbita cerrada va sobre rieles (integrarla años con pasos de minutos costaría segundos)
        const heli = ref.id === sys.star.id;
        const f: Deriv = (tt, y, out) => {
          const g = gravAccel(v3(y[0], y[1], y[2]), sys.gravBodies(tt)), c = sys.frameAccel(ref.id, tt);
          out[0] = y[3]; out[1] = y[4]; out[2] = y[5]; out[3] = g.x + c.x; out[4] = g.y + c.y; out[5] = g.z + c.z;
        };
        let yI: Float64Array = Float64Array.from([s.r.x, s.r.y, s.r.z, s.v.x, s.v.y, s.v.z]), tI = t0, hI = 600;
        // aerofrenado: entre periastros sobre rieles keplerianos y, en cada pasada, el Δv del arrastre (modelo analítico)
        const atm = heli ? null : atmosphereOf(ref);
        const raStop = aeroSkipRa(this.ai.orbit?.aero?.rFinal ?? ref.radius + atmoTop(atm ?? { rho0: 1e-11, h0: 0, H: 1 }) + 300e3, ref.radius);
        const aeroAt = atm && orbitSummary(rel0, mu).rp - ref.radius < atmoTop(atm) ? aeroRails(rel0, mu, ref.radius, atm, shipBeta(shipMass(s)), t0, raStop) : null;
        const at = (t: number) => {
          if (aeroAt) { const o = aeroAt(t), st = sys.stateOf(ref.id, t); return { r: add(st.r, o.r), v: add(st.v, o.v) }; }
          if (!heli) { const o = propagate(rel0, mu, t - t0), st = sys.stateOf(ref.id, t); return { r: add(st.r, o.r), v: add(st.v, o.v) }; }
          const res = dopri5Integrate(f, tI, yI, t, { atol: Float64Array.from([10, 10, 10, 1e-5, 1e-5, 1e-5]), rtol: 1e-10, hInit: hI, hMax: 86400, hMin: 1 });
          yI = res.y; tI = t; hI = res.h;
          return { r: v3(yI[0], yI[1], yI[2]), v: v3(yI[3], yI[4], yI[5]) };
        };
        // control de esferas: 80 muestras del tramo; al primer cambio de cuerpo de referencia, se corta dos muestras antes
        const N = 80, hist: { t: number; r: Vec3; v: Vec3 }[] = [{ t: t0, r: s.r, v: s.v }];
        let cut: { t: number; r: Vec3; v: Vec3 } | null = null;
        for (let k = 1; k <= N; k++) {
          const t = t0 + ((tR - t0) * k) / N, x = at(t), rb = sys.referenceBody(x.r, t);
          hist.push({ t, ...x });
          if (aeroAt?.done) {
            cut = hist[Math.max(0, k - 1)];
            stop = `el aerofrenado llegó a su apoastro final: desde acá se simula entera`;
            break;
          }
          if (rb.id !== ref.id) {
            cut = hist[Math.max(0, k - 2)];
            stop = `la nave entraría en la esfera de ${rb.id === sys.star.id ? 'la estrella' : rb.name}${ref.id !== sys.star.id && rb.id === sys.star.id ? ` (sale de la de ${ref.name})` : ''}: desde acá se simula entera`;
            break;
          }
        }
        const fin = cut ?? hist[hist.length - 1];
        tR = fin.t;
        const dtR = tR - this.t;
        // sin asistente, el giro libre sigue sobre los rieles, con el gradiente gravitatorio (antes se borraba: ω = 0 y la
        // actitud del final de la muestra quedaba congelada el resto del tramo)
        const free = this.ap.point === 'off';
        if (free) this.spinOnRails(sys, ref.id, mu, hist, tR);
        s.r = fin.r; s.v = fin.v;
        if (!free) s.w = v3();
        this.kb.ship.err = add(this.kb.ship.err, scale(this.kb.ship.errV, dtR));
        this.kb.ship.sigR += this.kb.ship.sigV * dtR;
        this.t = tR;
        // el asistente sigue apuntando donde pide (prógrado, radial…) a la hora nueva, con el giro de su blanco
        const tg = this.ap.point !== 'off' ? this.railsTarget(this.t) : null;
        if (tg) { s.q = tg.q; s.w = tg.w; }
      }
      const rest = this.t - tS - ds;
      // del LH₂ se extrapola la ebullición: un encendido que caiga en la muestra (una maniobra del aerofrenado) no se repite
      drawLH2(s, Math.max(0, rate('boiloff')) * rest);
      s.n2h4 = Math.max(0, s.n2h4 + rate('n2h4') * rest);
      s.boiloff += Math.max(0, rate('boiloff') * rest);
      const supN = s.supplies + rate('supplies') * rest;
      if (supN < 0) s.hunger = (s.hunger ?? 0) - supN;
      s.supplies = Math.max(0, Math.min(SHIP.life.supplyDays, supN));
      s.dose += Math.max(0, rate('dose') * rest);
      s.properTimeOffset += rate('pto') * rest;
      s.mt = this.t;
    }
    this.dopriH = 10;
    if (!s.docked && this.t > tA + 1) this.navFix();
    this.navCtx = this.computeNav();
    updateMission(this.mission, this);
    econTick(this);
    const x1 = take(), used = (k: 'lh2' | 'supplies' | 'dose' | 'n2h4' | 'boiloff') => k === 'boiloff' ? x1.boiloff - x0.boiloff : x0[k] - x1[k];
    if (this.t - tA < 60) { this.say('aviso', `Salto de tiempo detenido: ${stop || 'nada que saltar'}.`); return false; }
    this.say('info', `Salto de tiempo: ${fmtDuration(this.t - tA)} hasta ${stop ? 'poco antes de lo previsto' : what}. En el lapso se perdieron ${Math.max(0, Math.round(used('boiloff')))} kg de LH₂ por ebullición${used('lh2') - used('boiloff') > 5 ? ` (y ${Math.round(used('lh2') - used('boiloff'))} kg en encendidos)` : ''}${used('n2h4') > 0.5 ? ` y ${used('n2h4').toFixed(1)} kg de hidracina` : ''}, ${s.docked ? 'la estación mantuvo los suministros' : `se consumieron ${used('supplies').toFixed(0)} días de suministros`} y la dosis subió ${((s.dose - x0.dose) * 1e3).toFixed(1)} mSv.`);
    if (stop) this.say('aviso', `Salto de tiempo detenido ${fmtDuration(Math.max(0, tEnd - this.t))} antes: ${stop}.`);
    if (warn && x0.supplies > 0) this.say('aviso', `Salto de tiempo: ${warn}. Quedan ${s.supplies.toFixed(0)} días de suministros.`);
    if (s.dose > 0.25 && x0.dose <= 0.25) this.say('aviso', `Salto de tiempo: la dosis acumulada (${(s.dose * 1e3).toFixed(0)} mSv) supera el límite de misión de 250 mSv${s.docked ? '' : '. Acoplada, la tripulación vive en los módulos blindados de la estación y recibe la cuarta parte'}.`);
    return true;
  }

  /**
   * Adelanto dentro de un tránsito de pliegue: el viaje se simula entero, con los pasos de la aceleración máxima (nada se
   * extrapola: energía, calor, suministros y dosis son los de siempre). Una alarma lo detiene, como a la aceleración
   * temporal, con dos salvedades: la lectura del sensor de tensión si la salida está dentro de tolerancia (no hay nada
   * que decidir) y la misma alarma que ya lo detuvo (el piloto la vio y eligió seguir).
   */
  private skipTransit(tEnd: number, what: string): boolean {
    const tA = this.t, tr = this.warp.transit;
    let stop = '';
    this.warpIdx = 0;
    while (this.t < tEnd - 1e-3) {
      this.stopRequested = false;
      this.step(Math.min(300, tEnd - this.t));
      if (this.warp.phase !== 'transit' || this.warp.transit !== tr) { stop = 'el campo colapsó'; break; }
      if (!this.stopRequested) continue;
      const text = [...this.log].reverse().find(l => l.level === 'alarma')?.text ?? '', key = text.split(':')[0].replace(/[\d.,]+/g, '#');   // (la misma con otro detalle no vuelve a detenerlo)
      const calm = text.startsWith('Sensor de tensión') && Math.abs(Number(this.flags.tensionDPhi)) <= WARP.phiTolerance && Number(this.flags.tensionTau) < WARP.tauMax;
      if (calm || key === this.skipAlarm) continue;
      this.skipAlarm = key; stop = 'saltó una alarma'; break;
    }
    this.stopRequested = false;
    this.navCtx = this.computeNav();
    updateMission(this.mission, this);
    econTick(this);
    this.say(stop ? 'aviso' : 'info', stop ? `Adelanto detenido a ${fmtDuration(Math.max(0, tEnd - this.t))} de la salida: ${stop}.` : `Tránsito adelantado ${fmtDuration(this.t - tA)}, hasta ${what}.`);
    return !stop;
  }
  private skipAlarm = '';

  /**
   * Giro libre durante el tramo del salto de tiempo que va sobre rieles (nave sin asistente de actitud): la misma
   * partición de Lie–Poisson de 4.º orden que a gran aceleración temporal, con el gradiente gravitatorio de los cuerpos
   * cercanos sobre la trayectoria del tramo. Entre dos muestras del control de esferas (`hist`), la posición respecto del
   * cuerpo de referencia sale de la cónica desde la muestra anterior (exacta sobre los rieles keplerianos; en el crucero
   * o el aerofrenado, una aproximación de horas que sólo usa el torque), y la de los demás cuerpos se interpola entre
   * las dos muestras. Pasos de T/40 de la órbita y subpasos según la escala de la rotación o la libración (≈ 170 s en
   * órbita baja con la nave casi quieta), con un piso que acota el costo a 5·10⁴ subpasos por tramo (≈ 0,2 s). Las
   * ruedas quedan como estaban: sin asistente no absorben nada, y su desaturación de la muestra ya se extrapoló.
   * Antes ω se ponía en cero y la actitud quedaba fija ≈ 30 días por tramo (y un umbral de 10⁻⁴ rad/s en el marco
   * inercial impedía el salto a una nave estabilizada por gradiente en órbita baja, que gira con n ≈ 1,1·10⁻³ rad/s).
   * Ahora sólo se niega un tumbo de más de SKIP_TUMBLE (skipBlocker).
   */
  private spinOnRails(sys: StarSystem, refId: string, mu: number, hist: { t: number; r: Vec3; v: Vec3 }[], tEnd: number) {
    const s = this.ship, act: Actuation = { forceBody: v3(), torqueRcs: v3(), torqueWheel: v3(), mdotMain: 0, mdotRcs: 0, thrustMain: 0 };
    const hsMin = Math.max(0.05, (tEnd - hist[0].t) / 5e4);
    for (let k = 1; k < hist.length && hist[k - 1].t < tEnd - 1e-6; k++) {
      const ta = hist[k - 1].t, tb = Math.min(hist[k].t, tEnd), span = tb - ta;
      if (!(span > 0)) continue;
      const ga = sys.gravBodies(ta), sa = sys.stateOf(refId, ta);
      const rel = { r: sub(hist[k - 1].r, sa.r), v: sub(hist[k - 1].v, sa.v) };
      const pa = ga.map(b => sub(b.p, sa.r));
      const gb = sys.gravBodies(tb), sb = sys.stateOf(refId, tb), pb = gb.map(b => sub(b.p, sb.r));
      // los cuerpos que pesan en el gradiente al principio del intervalo (el mismo criterio que tidalSources)
      const kk = ga.map((b, i) => b.mu / len(sub(rel.r, pa[i])) ** 3), m = Math.max(...kk);
      const use = ga.map((_, i) => i).filter(i => kk[i] >= 1e-3 * m);
      const T = orbitSummary(rel, mu).T, H = Number.isFinite(T) && T > 0 ? Math.min(span, T / 40) : span;
      const pos = (tau: number) => propagate(rel, mu, tau).r;
      const body = (i: number, f: number) => add(pa[i], scale(sub(pb[i], pa[i]), f));
      let r0 = rel.r;
      for (let t = ta; t < tb - 1e-6;) {
        const h = Math.min(H, tb - t), r1 = pos(t + h - ta), f0 = (t - ta) / span, f1 = (t + h - ta) / span;
        const tidal: TidalSource[] = use.map(i => ({ mu: ga[i].mu, r0: sub(r0, body(i, f0)), r1: sub(r1, body(i, f1)) }));
        stepAttitude(s, act, h, { tidal, free: true, hsMax: h, hsMin });
        r0 = r1; t += h;
      }
    }
  }

  setWarp(idx: number) {
    const mx = this.maxWarpIdx();
    this.warpIdx = Math.max(0, Math.min(idx, mx));
    if (idx > mx) {
      // el mismo límite por el mismo motivo se avisa una vez (pedir más a cada rato llenaba la bitácora)
      const w = this.warpLimit(), key = `${mx}:${w.why.replace(/[\d.,]+/g, '#')}`;
      if (key !== this.lastWarpLimit) this.say('aviso', `Aceleración temporal limitada a ×${WARP_LEVELS[mx].toLocaleString('es-AR')}: ${w.why || 'es el máximo'}.`);
      this.lastWarpLimit = key;
    } else this.lastWarpLimit = '';
  }
  private lastWarpLimit = '';
  /** Sobre rieles, la actitud ya no se pudo sostener (para avisarlo una vez). */
  private railsLost = false;
  /** Pasos de DOPRI5 aceptados en su mínimo fuera de la tolerancia (propagateShipArc), y el último aviso. */
  arcForced = 0;
  private lastArcWarn = -Infinity;

  advance(realDt: number) {
    realDt = Math.min(realDt, 0.1);
    // el plegado final de la formación va a ×1: la aceleración que había se recuerda y vuelve al entrar en tránsito
    if (this.warp.phase === 'forming' && formationLeft(this.warp) <= FOLD_VISUAL_S + 0.5) this.foldWarpIdx = Math.max(this.foldWarpIdx, this.warpIdx);
    if (this.warpIdx > this.maxWarpIdx()) this.warpIdx = this.maxWarpIdx();
    let remaining = realDt * this.warpLevel;
    // un cuadro muy acelerado no se pasa de largo la salida del pliegue: frena donde empiezan los segundos en tiempo real
    if (this.warp.phase === 'transit' && this.warp.transit && this.warpIdx > 0) remaining = Math.min(remaining, Math.max(realDt, transitEnd(this.warp.transit) - EXIT_VISUAL_S - this.t));
    this.navCtx = this.computeNav();
    this.stopRequested = false;
    let guard = 0;
    while (remaining > 1e-9 && guard++ < 5000) {
      const h = Math.min(remaining, this.substepMax());
      this.step(h);
      remaining -= h;
      if (this.stopRequested) { this.warpIdx = 0; break; }
    }
    if (this.foldWarpIdx > 0 && this.warp.phase !== 'forming') {
      if (this.warp.phase === 'transit') this.warpIdx = Math.max(this.warpIdx, Math.min(this.foldWarpIdx, this.maxWarpIdx()));
      this.foldWarpIdx = 0;
    }
    updateMission(this.mission, this);
    econTick(this);
  }
  /** Aceleración temporal que había antes del plegado final de la formación (0: ninguna pendiente). */
  private foldWarpIdx = 0;

  private substepMax(): number {
    const w = this.warpLevel;
    // un encendido armado para dentro de mucho no frena la aceleración temporal: los subpasos se acortan al acercarse
    const burnNear = !!this.ap.burn?.active && this.t > this.ap.burn.tStart - 300;
    const active = this.pilot.throttle > 0 || len(this.pilot.trans) > 0.01 || burnNear || this.ap.trans !== 'off' || this.warp.phase === 'forming';
    // con el motor encendido a ×1000 el paso llega a 1 s: el corte es exacto igual (el acelerador se dosifica por el Δv
    // que falta en el paso) y la actitud va sobre rieles por encima de ×100
    if (active || w <= 10) return Math.min(0.1 * Math.max(1, w / 2), w > 100 ? 1 : 0.25);
    if (this.ap.burn?.active) return Math.max(0.25, Math.min(this.coastStep(w), this.ap.burn.tStart - 300 - this.t));
    return this.coastStep(w);
  }

  private coastStep(w: number): number {
    if (w <= 100) return 1;
    if (w <= 1000) return 10;
    if (w <= 10000) return 60;
    return 300;
  }

  private step(h: number) {
    const s = this.ship;
    const t0 = this.t;
    tickAi(this);
    aiTankRelease(this);
    stepTankRelease(this, h);
    // sin LH₂ un encendido no termina nunca (y mantendría frenada la aceleración temporal): se cancela y se avisa
    if (this.ap.burn?.active && t0 >= this.ap.burn.tStart && lh2Total(s) <= 1) { this.ap.burn = null; this.ap.point = 'hold'; this.ap.holdQ = null; this.say('alarma', 'Sin LH₂: el motor principal no enciende y la maniobra quedó incompleta.'); }
    // maniobras encadenadas (p. ej. el frenado de un encuentro): el asistente las arma 30 min antes
    if (!this.ap.burn?.active && !s.docked && s.systemId !== 'transito') {
      const nx = this.maneuvers.find(m => m.auto && !m.armed && m.t - t0 < 1800);
      if (nx) { this.armBurn(nx); this.navCtx = this.computeNav(); }
    }
    // controles: piloto + asistentes
    const nav = this.navCtx ?? this.computeNav();
    // el vector del encendido cambia dentro del cuadro (encendidos armados en este subpaso, guiado en lazo cerrado de la
    // captura): la proa sigue el de ahora, no el del principio del cuadro (a ×100 000 un cuadro son casi 3 h)
    if (this.ap.burn?.active && len(this.ap.burn.dvRemaining) > 1e-6) nav.nodeDir = norm(this.ap.burn.dvRemaining);
    // la dirección al Sol también, para la sombra del tanque (en un salto de tiempo el contexto es de semanas antes)
    if (this.ap.point === 'sombra') nav.starDir = this.starDir();
    let ctrl = autopilotControls(this.ap, s, this.pilot, nav, t0, h);
    if (s.docked) ctrl = zeroControls();
    else if (this.warp.phase === 'transit') ctrl = { ...ctrl, throttle: 0, trans: v3() };
    // a gran aceleración temporal la actitud va sobre rieles (asistente convergido): no se integran torques de mando, y la
    // desaturación de las ruedas se dosifica aparte (desatOnRails)
    const rails = !(this.warpLevel <= 100 && h <= 1);
    if (rails) ctrl = { ...ctrl, rot: v3() };
    let act = actuate(s, ctrl, !rails);
    this.lastAct = act;
    const rStart = s.r;
    const mass = shipMass(s);

    // ── traslación ──
    if (s.docked) {
      const st = this.u.sys(s.systemId).stateOf(s.docked, t0 + h);
      const dk = STATIONS[s.docked] ?? STATIONS.umbral;
      const rDock = add(st.r, scale(this.portAxis(t0 + h, dk.id), dk.port + SHIP.length / 2));
      const qDock = qLookAt(scale(this.portAxis(t0 + h, dk.id), -1), v3(0, 0, 1));
      s.v = st.v; s.w = v3();
      const cap = this.dockCapture;
      if (cap) {
        // captura blanda → acople rígido: el anillo de captura amortigua el contacto y se retrae, alineando la nave
        // con el puerto en DOCK_RETRACT segundos (sin el salto de antes, que la teletransportaba a la pose final)
        const k = Math.min(1, (t0 + h - cap.t0) / DOCK_RETRACT), e = k * k * (3 - 2 * k);
        s.r = add(rDock, scale(cap.off, 1 - e));
        s.q = qSlerp(cap.q0, qDock, e);
        if (k >= 1) { this.dockCapture = null; this.say('mision', 'Acople rígido: anillo retraído y pestillos estructurales cerrados.'); }
      } else { s.r = rDock; s.q = qDock; }
    } else if (s.systemId !== 'transito') {
      const aT = thrustAccelInertial(s, act, mass);
      const sys = this.u.sys(s.systemId);
      // la corrección del marco (rieles keplerianos) es la del cuerpo de referencia; si el subpaso cruza el borde de su
      // esfera de influencia se corta en el cruce (bisección) y el resto sigue con el cuerpo nuevo: antes la referencia
      // quedaba fija hasta 300 s del otro lado del borde
      const refId = sys.referenceBody(s.r, t0).id;
      // arrastre en la alta atmósfera del cuerpo de referencia (respecto de su centro: la rotación de la atmósfera, unos
      // cientos de m/s contra los km/s de la nave, queda afuera)
      const dg = this.dragContext(sys, refId, s.r, s.v, t0, h, mass);
      const thrust = len(aT) > 0;
      const arc = (ref: string, r: Vec3, v: Vec3, ta: number, tb: number, d: typeof dg) => {
        const o = propagateShipArc(sys, ref, r, v, ta, tb, { aT: thrust ? aT : undefined, drag: d, hInit: this.dopriH });
        if (!thrust) this.dopriH = o.h;
        if (o.forced) {
          // pasos que DOPRI5 aceptó en su mínimo (1 ms) fuera de la tolerancia: se cuentan y se avisa (una vez por hora)
          this.arcForced += o.forced;
          if (this.t - this.lastArcWarn > HOUR) { this.lastArcWarn = this.t; this.say('aviso', `Integrador de la trayectoria: ${o.forced} paso(s) en el mínimo de 1 ms fuera de la tolerancia (paso rasante o singular); la posición puede tener un error mayor que el nominal.`); }
        }
        return o;
      };
      let out = arc(refId, s.r, s.v, t0, t0 + h, dg);
      const ref1 = thrust ? refId : sys.referenceBody(out.r, t0 + h).id;
      if (ref1 !== refId) {
        let lo = 0, hi = h, at = out;
        for (let k = 0; k < 40 && hi - lo > 1e-3; k++) {
          const mid = 0.5 * (lo + hi), o = arc(refId, s.r, s.v, t0, t0 + mid, dg);
          if (sys.referenceBody(o.r, t0 + mid).id === refId) lo = mid; else { hi = mid; at = o; }
        }
        const refB = sys.referenceBody(at.r, t0 + hi).id;
        out = arc(refB, at.r, at.v, t0 + hi, t0 + h, this.dragContext(sys, refB, at.r, at.v, t0 + hi, h - hi, mass));
      }
      if (thrust) consumeBurn(this.ap, aT, h);
      s.r = out.r; s.v = out.v;
      this.aeroNow = dg ? this.aeroHeat(dg, t0 + h) : null;
      // propagar error del estimador propio
      this.kb.ship.err = add(this.kb.ship.err, scale(this.kb.ship.errV, h));
      this.kb.ship.sigR += this.kb.ship.sigV * h;
    }

    // ── actitud ──
    if (!s.docked) {
      // gradiente gravitatorio de los cuerpos cercanos (torque externo, como el del RCS)
      const tidal = s.systemId !== 'transito' ? this.tidalSources(this.u.sys(s.systemId), rStart, s.r, t0, t0 + h) : undefined;
      if (!rails) stepAttitude(s, act, h, { tidal });
      else {
        // aproximación declarada: a gran aceleración temporal, un asistente de apuntado convergido (warpLimit lo exige)
        // sostiene su actitud a la hora del final del paso, y el momento angular que sobra va a las ruedas (holdOnRails)
        const tg = this.ap.point === 'off' ? null : this.railsTarget(t0 + h);
        let ex: { torqueRcs: Vec3; torqueWheel: Vec3; mdotRcs: number };
        if (!tg) {
          // sin asistente (o sin una orientación fijada todavía), la nave sigue girando libre (con la marea): antes la
          // actitud quedaba congelada por encima de ×100 y retomaba el giro al bajar la aceleración temporal
          ex = desatOnRails(s, h);
          stepAttitude(s, { ...act, torqueRcs: v3(), torqueWheel: v3() }, h, { tidal, free: true });
        } else {
          const I = inertia(s);
          let L = qRotate(s.q, add(inertiaMul(I, s.w), s.hw));
          // gradiente gravitatorio del paso (inercial), trapecio entre la actitud de partida y la del final, cada una con
          // su posición: en una actitud LVLH de equilibrio, nulo en los dos extremos
          if (tidal) {
            const a = qRotate(s.q, gravityGradientTorque(s.q, I, tidal, 0)), b = qRotate(tg.q, gravityGradientTorque(tg.q, I, tidal, 1));
            L = add(L, scale(add(a, b), h / 2));
          }
          const held = holdOnRails(s, L, tg.q, tg.w, h);
          ex = held;
          // sin con qué sostenerla, el asistente se desconecta y la nave queda en giro libre con la marea (integrado a
          // cualquier aceleración temporal): antes las ruedas se recortaban en el tope y la actitud seguía fija gratis
          if (!held.held) {
            if (!this.railsLost) this.say('alarma', 'Ruedas saturadas y sin RCS para desaturarlas: el asistente de actitud se desconecta y la nave queda girando libre.');
            this.ap.point = 'off'; this.ap.holdQ = null;
          }
          this.railsLost = !held.held;
        }
        act = { ...act, torqueRcs: add(act.torqueRcs, ex.torqueRcs), torqueWheel: add(act.torqueWheel, ex.torqueWheel), mdotRcs: act.mdotRcs + ex.mdotRcs };
        this.lastAct = act;
      }
    }

    // ── motor de pliegue ──
    const mainOn = act.thrustMain > 0;
    if (this.warp.phase === 'forming') for (const m of stepFormation(this.warp, this.u, s, t0, h, mainOn, this.rng)) this.say(m.startsWith('Formación abortada') ? 'alarma' : 'info', m);
    const wl = transitLoads(this.warp);

    // ── sistemas ──
    const envSys = s.systemId;
    // la nave ya está en t0 + h: el entorno (sombra, infrarrojo del planeta) con los cuerpos a esa misma hora (a 100 km de
    // Marte, con los cuerpos 300 s atrás la nave quedaba «adentro» del planeta y el infrarrojo hervía la cabina)
    const env = computeEnvironment(this.u, s.systemId, s.r, s.v, t0 + h);
    const evs = stepSystems(s, env, { act, warpPowerDraw: wl.power, warpHeatToRing: wl.heat, stationUmbilical: !!s.docked }, h, () => this.rng.next());
    if (s.docked) stationService(this, h);   // trasvase de propulsante ordenado desde la sala de mando
    if ((s.hunger ?? 0) > 60 && !this.flags.crashed) {
      this.flags.crashed = true; this.flags.crewLost = true; this.warpIdx = 0;
      this.say('alarma', `La tripulación de la ${SHIP.name} no sobrevivió: ${Math.floor(s.hunger ?? 0)} días sin suministros. La simulación se detiene.`);
    }
    if (this.aeroNow) this.aeroEffects(this.aeroNow, h);
    for (const e of evs) this.say(e.startsWith('¡IMPACTO') || e.startsWith('Desconexión') || e.includes('excesiva') ? 'alarma' : 'aviso', e);
    if (s.instruments.ir && s.irCool < 1) s.irCool = Math.min(1, s.irCool + h / 1200);
    if (!s.instruments.ir) s.irCool = Math.max(0, s.irCool - h / 600);
    // relatividad ordinaria: dτ/dt ≈ 1 − v²/2c² + Φ/c² (Φ local, en el marco del sistema)
    if (s.systemId !== 'transito') {
      const phiLoc = -this.u.sys(s.systemId).gravBodies(t0).reduce((a, b) => a + b.mu / len(sub(s.r, b.p)), 0);
      s.properTimeOffset += (-(dot(s.v, s.v)) / (2 * C * C) + phiLoc / (C * C)) * h;
    }
    s.mt = t0 + h;
    this.t = t0 + h;

    // ── tránsito ──
    if (this.warp.phase === 'transit' && this.warp.transit) {
      const tr = this.warp.transit;
      const prog = transitProgress(tr, this.t);
      if (s.accumulator <= 0 && s.tel.powerShed.includes('Pliegue (sostén)')) this.forceCollapse('energía insuficiente para sostener el campo');
      else if (s.tRing > WARP.ringFailT) this.forceCollapse('anillo sobre 600 K');
      if (!tr.aborted && prog >= 1 - WARP.tensionSensingFrac && this.lastTension < tr.tStart) {
        this.lastTension = this.t;
        const tens = tensionReading(this.warp, this.u, this.t);
        this.flags.tensionDPhi = tens.dPhi; this.flags.tensionTau = tens.tau;
        this.say('alarma', `Sensor de tensión activo: el potencial real en la salida difiere del de partida en ${(tens.dPhi / 1e6).toFixed(2)} MJ/kg; τ = ${tens.tau.toExponential(1)} s⁻². Podés continuar, tomar la salida alternativa o abortar.`);
      }
      const done = tr.aborted ? prog <= 0 : prog >= 1;
      if (this.warp.phase === 'transit' && done) this.completeExit();
    }

    // ── observación en curso ──
    if (this.obs) this.stepObservation(h);
    // ── sondas y dron ──
    this.stepProbes();
    this.stepDrone();
    this.stepTug();
    // ── eventos detectados por la nave ──
    if (envSys === s.systemId) this.detectEvents(env.dustDensity, env.illuminated);
  }

  /** Cuerpos cuyo gradiente gravitatorio cuenta para la actitud (los que pasan del 0,1 % del mayor), con la posición de
   *  la nave respecto de cada uno al principio y al final del paso. */
  private tidalSources(sys: StarSystem, r0: Vec3, r1: Vec3, t0: number, t1: number): TidalSource[] {
    const b0 = sys.gravBodies(t0), b1 = sys.gravBodies(t1);
    const src = b0.map((b, i) => ({ mu: b.mu, r0: sub(r0, b.p), r1: sub(r1, b1[i].p) }));
    const k = src.map(c => c.mu / len(c.r0) ** 3), m = Math.max(...k);
    return src.filter((_, i) => k[i] >= 1e-3 * m);
  }

  pointDirection(nav: NavContext): Vec3 | null {
    switch (this.ap.point) {
      case 'prograde': return norm(nav.vRelRef);
      case 'retrograde': return norm(scale(nav.vRelRef, -1));
      case 'normal': return norm(cross(nav.rRelRef, nav.vRelRef));
      case 'antinormal': return norm(cross(nav.vRelRef, nav.rRelRef));
      case 'radialout': return norm(nav.rRelRef);
      case 'radialin': return norm(scale(nav.rRelRef, -1));
      case 'target': return nav.target ? norm(nav.target.rRel) : null;
      case 'antitarget': return nav.target ? norm(scale(nav.target.rRel, -1)) : null;
      case 'node': return nav.nodeDir;
      case 'custom': return this.ap.customDir;
      case 'sombra': return nav.starDir ? scale(nav.starDir, -1) : null;
      default: return null;
    }
  }

  private detectEvents(dust: number, illum: number) {
    const s = this.ship;
    if (s.systemId === 'transito') { this.lastIllum = 1; return; }
    const sys = this.u.sys(s.systemId);
    if (!s.docked) {
      const ns = nearestSurface(s.r, sys.gravBodies(this.t));
      const b = sys.byId.get(ns.id);
      if (b && ns.alt < Math.max(50e3, b.radius * 0.3)) {
        const p = sys.stateOf(ns.id, this.t);
        const closing = dot(sub(s.v, p.v), norm(sub(p.r, s.r)));
        // en el aerofrenado del piloto IA cada pasada baja a la alta atmósfera a propósito: sin alarma (frenaría el tiempo)
        const aeroPass = this.ai.active && this.ai.phase === 'aerofrenado' && ns.alt > 50e3;
        if (closing > 0 && ns.alt / closing < 1800 && !this.flags[`alt:${ns.id}`] && !aeroPass) { this.flags[`alt:${ns.id}`] = true; this.say('alarma', `Altímetro: ${(ns.alt / 1e3).toFixed(0)} km sobre ${b.name}, acercándose a ${closing.toFixed(0)} m/s.`); }
        if (ns.alt < 0) { this.flags.crashed = true; this.say('alarma', `Impacto contra ${b.name}. La simulación se detiene.`); this.warpIdx = 0; }
      } else if (b) delete this.flags[`alt:${ns.id}`];
    }
    // el campo del motor percibe el gradiente de marea (ficción): avisar al cruzar el límite de formación
    const tauNow = this.u.tau(s.systemId, s.r, this.t);
    const inTidal = tauNow >= WARP.tauMax;
    if (inTidal !== !!this.flags.inTidal && !s.docked) {
      this.flags.inTidal = inTidal;
      if (inTidal && this.t > 1) this.say('alarma', `Entrando en zona de marea (τ = ${tauNow.toExponential(1)} s⁻²): desde acá el pliegue no puede formarse. Para saltar habrá que salir con el motor.`);
      else if (!inTidal && this.t > 1) {
        this.say('aviso', 'Fuera de la zona de marea: el pliegue vuelve a ser posible.');
        // la aceleración temporal vuelve a ×1 justo al salir: se puede subir el tiempo sin pasarse
        if (this.warpIdx > 0) this.stopRequested = true;
      }
    }
    const doseH = s.doseRate * 3600;
    if (doseH > 2e-3 && !this.flags.radAlarm && !s.shelter) { this.flags.radAlarm = true; this.say('alarma', `Radiación alta: ${(doseH * 1e3).toFixed(1)} mSv/h. Al refugio de tormentas (SIS) o alejate de los cinturones.`); }
    if (doseH < 5e-4) this.flags.radAlarm = false;
    if (dust > 1e-4 && this.t - this.lastDustAlarm > 3 * HOUR) { this.lastDustAlarm = this.t; this.say('alarma', `Detector de partículas: densidad de polvo en aumento (${dust.toExponential(1)} /m³). Riesgo de impactos.`); }
    if ((illum < 0.5) !== (this.lastIllum < 0.5)) this.say('info', illum < 0.5 ? 'Entrando en sombra (eclipse).' : 'Saliendo de la sombra.');
    this.lastIllum = illum;
    const ref = this.reference();
    if (ref && ref.auto && ref.id !== this.lastRef) {
      if (this.lastRef) this.say('aviso', `Cambio de cuerpo de referencia: ahora ${ref.name}.`);
      this.lastRef = ref.id;
    }
    const m = this.ap.burn;
    if (m?.active && this.t > m.tStart - 30 && this.t < m.tStart && !this.flags[`burnwarn:${m.tStart}`]) { this.flags[`burnwarn:${m.tStart}`] = true; this.say('alarma', `Encendido en 30 s: ${m.label}.`); }
  }

  // ── Acciones del piloto ─────────────────────────────────────────────────────
  undock() {
    if (!this.ship.docked) return;
    this.dockCapture = null;
    if (!this.ship.radDeployed) { this.say('aviso', 'Desplegá los radiadores antes de desacoplar: sin el umbilical de la estación el reactor se sobrecalentaría.'); return; }
    if (installHolds(this)) { this.say('aviso', `No se puede desacoplar: la instalación de una mejora sigue en curso (termina ${fmtDuration(Math.max(0, this.economy.install!.tEnd - this.t))} después).`); return; }
    const from = STATIONS[this.ship.docked] ?? STATIONS.umbral;
    const axis = this.portAxis(this.t, from.id);
    stopFeeds(this, from.id);
    this.ship.docked = null;
    econUndocked(this);
    this.ship.v = add(this.ship.v, scale(axis, 0.25));
    this.ap.point = 'hold'; this.ap.holdQ = { ...this.ship.q };
    this.say('mision', `Desacople. Resortes de separación: 0,25 m/s respecto de ${from.short}.`);
  }

  tryDock(): boolean {
    if (this.ship.docked) return false;
    const sid = this.stationHere();
    if (!sid) return false;
    const sd = STATIONS[sid];
    const nose = this.shipNose();
    const port = this.portPos(this.t, sid);
    const d = len(sub(nose, port));
    // se arma al separarse 10 m (antes del punto de espera de 12 m): con 30 m, tras desacoplar el guiado nunca se
    // alejaba lo suficiente y entraba y salía del anillo sin que la captura pudiera ocurrir
    if (d > 10) this.flags.dockArmed = true;
    if (!this.flags.dockArmed) return false;
    const st = this.u.sys(sd.systemId).stateOf(sid, this.t);
    const rv = len(sub(this.ship.v, st.v));
    const fwd = qRotate(this.ship.q, v3(1, 0, 0));
    const ang = Math.acos(Math.max(-1, Math.min(1, dot(fwd, scale(this.portAxis(this.t, sid), -1))))) / DEG;
    // captura blanda al contacto de los anillos (nariz a < 0,4 m del plano del puerto): antes bastaban 4 m
    if (d < DOCK_CONTACT && rv < 0.35 && ang < 10) {
      this.dockCapture = { t0: this.t, off: sub(this.ship.r, add(st.r, scale(this.portAxis(this.t, sid), sd.port + SHIP.length / 2))), q0: { ...this.ship.q } };
      this.ship.docked = sid; this.ap.trans = 'off'; this.flags.dockArmed = false;
      if (this.ai.active) { this.ai.active = false; this.ai.note = ''; this.ap.point = 'hold'; this.ap.holdQ = null; this.say('asistente', `Piloto IA: acoplados en ${sd.name}.${sd.depot ? depotAutoService(this, sid) : ''} Mando devuelto al piloto.`); }
      this.say('mision', `Contacto y captura en el puerto de ${sd.short} (${rv.toFixed(2)} m/s, ${ang.toFixed(1)}°).`);
      // viaje de la Albatros: Neptuno y vuelta
      if (this.ship.model === 'albatros' && sd.depot) {
        if (sid === 'dep-neptuno' && this.flags['alb:neptuno'] === undefined) { this.flags['alb:neptuno'] = this.t; this.say('mision', `La Albatros llegó al depósito de Neptuno: ${fmtDuration(this.t)} desde la partida.`); }
        if (sid === 'dep-tierra' && this.flags['alb:neptuno'] !== undefined && this.flags['alb:vuelta'] === undefined) { this.flags['alb:vuelta'] = this.t; this.say('mision', `La Albatros volvió al depósito Tierra–Luna: viaje a Neptuno y vuelta completo en ${fmtDuration(this.t)}.`); }
      }
      // cuenta del puerto y entrega de lo que viaja a bordo para esta estación
      econDocked(this, sid);
      return true;
    }
    return false;
  }

  setInstrument(id: InstrumentId, on: boolean) { this.ship.instruments[id] = on; }

  startObservation(inst: InstrumentId, targetId: string, duration: number, mode: 'medir' | 'barrido' | 'seguir' = 'medir') {
    if (this.ship.systemId === 'transito') { this.say('aviso', 'Los sensores no ven fuera de la burbuja.'); return; }
    if (!this.ship.instruments[inst]) { this.say('aviso', `${INSTRUMENTS[inst].name} está apagado.`); return; }
    let needed = duration;
    let coneDeg = INSTRUMENTS[inst].fovDeg;
    if (mode === 'barrido') {
      const p = this.kb.predict(targetId, this.t);
      const est = this.shipEst();
      let sigAng = p ? (3 * p.sigma) / Math.max(1, len(sub(p.r, est.r))) : Math.PI;
      // una luna no puede estar lejos de su planeta: el barrido se limita a la región orbital alrededor del padre
      const trk = this.kb.tracks.get(targetId);
      if (trk?.parent && trk.kind !== 'planet' && this.kb.tracks.get(trk.parent)?.kind !== 'star') {
        const pp = this.kb.predict(trk.parent, this.t);
        const aEst = trk.x ? Math.hypot(trk.x[0], trk.x[1], trk.x[2]) : this.trackSemiMajor(targetId);
        if (pp && aEst) {
          sigAng = (1.4 * aEst + pp.sigma * 2) / Math.max(1, len(sub(pp.r, est.r)));
          // el barrido de una luna se centra en su planeta: cubre toda su región orbital
          this.ap.point = 'target'; this.targetId = trk.parent; this.flags.barridoReturn = targetId;
          this.say('ciencia', `Barrido centrado en ${this.kb.tracks.get(trk.parent)?.name}: cubre la región orbital de ${trk.name}.`);
        }
      }
      const half = (INSTRUMENTS[inst].fovDeg * DEG) / 2;
      const coneHalf = Math.max(half, Math.min(sigAng, Math.PI / 2));
      coneDeg = (2 * coneHalf) / DEG;
      // el barrido cubre el cono con mosaicos del campo del instrumento; la sensibilidad por mosaico baja si el total excede 24 h
      needed = Math.min(duration * Math.pow(coneHalf / half, 2), 24 * HOUR);
    }
    if (mode === 'seguir') { needed = duration; this.ap.point = 'target'; this.targetId = targetId; }
    this.obs = { inst, targetId, mode, duration, elapsed: 0, needed, status: 'Integrando…', coneDeg, nextShot: 0 };
    this.say('ciencia', `${mode === 'barrido' ? 'Barrido' : 'Observación'} con ${INSTRUMENTS[inst].name}: ${this.kb.tracks.get(targetId)?.name ?? targetId}, ${Math.round(needed)} s.`);
  }

  private stepObservation(h: number) {
    const o = this.obs!;
    const s = this.ship;
    if (s.systemId === 'transito') { this.obs = null; return; }
    // la puntería se verifica con la física (dirección verdadera retardada): si el modelo está mal, el blanco no está en el campo
    const sys = this.u.sys(s.systemId);
    const b = sys.byId.get(o.targetId);
    let inField = false;
    if (b) {
      const ret = retardedState(sys, o.targetId, s.r, this.t);
      const dir = norm(sub(ret.r, s.r));
      const fwd = qRotate(s.q, v3(1, 0, 0));
      const fov = o.mode === 'barrido' ? o.coneDeg : INSTRUMENTS[o.inst].fovDeg;
      inField = Math.acos(Math.max(-1, Math.min(1, dot(dir, fwd)))) <= (fov * DEG) / 2 || fov >= 360;
    }
    if (o.mode === 'seguir') {
      o.elapsed += h;
      if (o.elapsed >= (o.nextShot ?? 0)) {
        o.nextShot = o.elapsed + 1200;
        // cada 20 min: cámara (dirección) y, si está encendido, radar (distancia y Doppler)
        this.ingest(measure(this.u, s, 'cam', o.targetId, 10, this.t, this.rng), true);
        if (s.instruments.radar) this.ingest(measure(this.u, s, 'radar', o.targetId, 5, this.t, this.rng), true);
      }
      o.status = `Seguimiento ${fmtKm(this.kb.relSigma(o.targetId, this.t))} (relativa) · ${Math.round(o.elapsed / 60)}/${Math.round(o.needed / 60)} min`;
      if (o.elapsed >= o.needed) { this.obs = null; this.say('ciencia', `Seguimiento de ${this.kb.tracks.get(o.targetId)?.name} terminado.`); }
      return;
    }
    const stable = len(s.w) < 0.002 || o.mode === 'barrido';
    if (stable) o.elapsed += h;
    o.status = !stable ? 'Puntería inestable: la integración se pausa' : `Integrando ${Math.round(o.elapsed)}/${Math.round(o.needed)} s`;
    if (o.elapsed >= o.needed) {
      this.obs = null;
      if (o.mode === 'barrido') {
        const perTile = o.needed / Math.max(1, Math.pow(o.coneDeg / INSTRUMENTS[o.inst].fovDeg, 2));
        const found = survey(this.u, s, o.inst === 'ir' ? 'ir' : 'cam', o.coneDeg, Math.min(o.duration, perTile), this.t);
        if (this.flags.barridoReturn && !found.length) { this.targetId = String(this.flags.barridoReturn); delete this.flags.barridoReturn; }
        if (!found.length) { this.say('ciencia', 'Barrido completado: nada sobre el umbral de detección en la región.'); return; }
        for (const f of found) this.ingestDetection(f.id, f.dir, o.inst);
        if (this.flags.barridoReturn) { this.targetId = String(this.flags.barridoReturn); delete this.flags.barridoReturn; }
        return;
      }
      if (!inField && b) { this.say('ciencia', `Sin detección: el objetivo no estuvo en el campo de ${INSTRUMENTS[o.inst].name}. ¿El modelo es impreciso? Probá un barrido.`); return; }
      const m = measure(this.u, s, o.inst, o.targetId, o.duration, this.t, this.rng);
      this.ingest(m);
    }
  }

  /** Detección de un objeto en un barrido: crea o actualiza su pista. */
  private ingestDetection(id: string, dirTrue: Vec3, inst: InstrumentId) {
    const sys = this.u.sys(this.ship.systemId);
    const b = sys.byId.get(id)!;
    const sig = INSTRUMENTS[inst].resolution * 2;
    const dir = norm(add(dirTrue, v3(this.rng.gauss(0, sig), this.rng.gauss(0, sig), this.rng.gauss(0, sig))));
    let tr = this.kb.tracks.get(id);
    const est = this.shipEst();
    if (!tr) {
      tr = this.kb.addTrack({ id, name: `${sys.def.name} — objeto nuevo (${id === 'tizon' ? 'c' : id})`, kind: b.kind, parent: b.parent, systemId: sys.def.id, provenance: `Descubierto por la ${SHIP.name}` });
      this.say('ciencia', `¡Descubrimiento! Objeto no catalogado en ${sys.def.name}. Designación provisoria: ${tr.name}.`);
      tr.radius = { v: b.radius * (1 + this.rng.gauss(0, 0.3)), s: b.radius * 0.4 };
      if (b.mass > 1e18) tr.mass = { v: b.mass * (1 + this.rng.gauss(0, 0.5)), s: b.mass * 0.6 };
    }
    if (!tr.x || this.trackLost(tr.id, dir)) this.initTrackFromDirection(tr.id, dir, est.r);
    else { this.setParentRel(id); this.kb.updateDirection(id, dir, this.t, sig, est.r, 0, !!this.kb.parentRel); this.kb.parentRel = null; }
    this.say('ciencia', `Detectado ${tr.name} (${inst === 'ir' ? 'firma térmica' : 'luz reflejada'}). Elipse 1σ: ${fmtKm(this.kb.predict(id, this.t)?.sigma ?? 0)}.`);
  }

  /** Inicializa la órbita de una pista con sólo una dirección: región admisible (distancia supuesta). */
  private initTrackFromDirection(id: string, dir: Vec3, shipR: Vec3) {
    const tr = this.kb.tracks.get(id)!;
    this.setParentRel(id);
    const rel0 = this.kb.parentRel;
    this.kb.parentRel = null;
    const parPred = tr.parent ? this.kb.predict(tr.parent, this.t) : null;
    // con navegación relativa, el padre se ubica respecto de la nave (consistente con la puntería)
    const par = parPred && rel0 ? { ...parPred, r: add(shipR, rel0.r), sigma: 0 } : parPred;
    if (!par || !tr.parent) return;
    const parTr = this.kb.tracks.get(tr.parent)!;
    const muP = parTr.kind === 'star' ? G * (this.kb.starMass.get(tr.systemId)?.v ?? 0) : G * (parTr.mass?.v ?? 0);
    // distancia supuesta: radio inferido si existe, si no, la distancia al padre
    const prevR = tr.x ? Math.hypot(tr.x[0], tr.x[1], tr.x[2]) : null;
    const aGuess = tr.inferred?.a ?? tr.nominalA ?? prevR ?? Math.max(1e7, len(sub(par.r, shipR)) * 0.2);
    // intersección rayo–esfera de radio aGuess alrededor del padre
    const oc = sub(shipR, par.r);
    const bq = dot(oc, dir), cq = dot(oc, oc) - aGuess * aGuess;
    const disc = bq * bq - cq;
    let dist = disc > 0 ? Math.max(1e6, -bq - Math.sqrt(disc) > 0 ? -bq - Math.sqrt(disc) : -bq + Math.sqrt(disc)) : len(oc);
    // con plano orbital conocido, elegir la intersección más cercana a ese plano
    if (disc > 0 && tr.planeN) {
      const roots = [-bq - Math.sqrt(disc), -bq + Math.sqrt(disc)].filter(x => x > 1e6);
      const off = (dd: number) => Math.abs(dot(sub(add(shipR, scale(dir, dd)), par.r), tr.planeN!));
      if (roots.length) dist = roots.reduce((a, b) => (off(a) <= off(b) ? a : b));
    }
    const pos = add(shipR, scale(dir, dist));
    const rel = sub(pos, par.r);
    const planeKnown = !!tr.planeN;
    const nrm = tr.planeN ?? this.kb.planeNormal.get(tr.systemId) ?? v3(0, 0, 1);
    const vc = Math.sqrt(muP / Math.max(len(rel), 1));
    // velocidad circular en el plano (proyectando la posición sobre él si el plano es conocido)
    const relIn = sub(rel, scale(nrm, dot(rel, nrm)));
    const vel = scale(norm(cross(nrm, len(relIn) > 1 ? relIn : rel)), vc);
    const sigPerp = rel0 ? dist * 2e-6 + 2e4 : Math.max(dist * 2e-6, this.kb.ship.sigR + par.sigma * 0.1);
    const sigLos = tr.nominalA ? 0.08 * tr.nominalA + par.sigma : Math.max(dist * 0.25, (tr.inferred?.aSig ?? 0) * 2);
    this.kb.initOrbitLos(id, { r: rel, v: vel }, this.t - dist / C, dir, sigLos, sigPerp, vc * (planeKnown ? 0.08 : 0.6));
    tr.inferred = null;
    tr.status = 'observado';
    tr.lastEmit = this.t - dist / C; tr.lastRecv = this.t; tr.nObs = 1;
    this.kb.invalidatePredictions();   // el descubrimiento cambia la predicción de este cuerpo
  }

  /** Semieje mayor estimado de una pista (del estado del EKF). */
  trackSemiMajor(id: string): number | null {
    const tr = this.kb.tracks.get(id);
    if (!tr?.x) return null;
    const mu = this.kb.muParent(tr);
    if (mu <= 0) return null;
    const r = Math.hypot(tr.x[0], tr.x[1], tr.x[2]), v2 = tr.x[3] ** 2 + tr.x[4] ** 2 + tr.x[5] ** 2;
    const a = 1 / (2 / r - v2 / mu);
    return a > 0 && Number.isFinite(a) ? a : r;
  }

  /** Pista 'perdida': su incertidumbre supera el tamaño de la órbita (el EKF lineal ya no sirve). */
  /** Dirección prevista (unitaria) del cuerpo vista desde la nave, en el mismo marco que la puntería. */
  predictedDir(id: string): Vec3 | null {
    const tr = this.kb.tracks.get(id);
    if (!tr || this.ship.systemId === 'transito') return null;
    const est = this.shipEst();
    if (tr.parent && tr.kind !== 'planet' && this.t - Number(this.flags[`radar:${tr.parent}`] ?? -1e12) < 3 * 86400) {
      const sys = this.u.sys(this.ship.systemId);
      const pr = this.kb.propagateTrack(tr, this.t);
      if (pr && sys.byId.has(tr.parent)) return norm(add(sub(sys.stateOf(tr.parent, this.t).r, this.ship.r), v3(pr.x[0], pr.x[1], pr.x[2])));
    }
    const p = this.kb.predict(id, this.t);
    return p ? norm(sub(p.r, est.r)) : null;
  }

  trackLost(id: string, measuredDir?: Vec3): boolean {
    const tr = this.kb.tracks.get(id);
    if (!tr?.x || !tr.parent || tr.kind === 'planet') return false;
    if (measuredDir) {
      // innovación angular enorme: el filtro lineal no puede absorberla → reiniciar desde la detección
      const pd = this.predictedDir(id);
      const dist = len(sub(this.kb.predict(id, this.t)?.r ?? v3(), this.shipEst().r)) || 1;
      const sigAngPred = this.kb.relSigma(id, this.t) / dist;
      if (pd && Math.acos(Math.max(-1, Math.min(1, dot(pd, measuredDir)))) > Math.max(0.6 * DEG, 4 * sigAngPred)) return true;
    }
    const r = Math.hypot(tr.x[0], tr.x[1], tr.x[2]);
    return this.kb.relSigma(id, this.t) > 0.3 * r;
  }

  /** Aplica una medición al modelo y a la investigación. */
  /** Radiociencia: seguir con radar al propio cuerpo de referencia ≥ 6 h dentro de su esfera de influencia revela su masa
   *  (la curvatura de nuestra trayectoria relativa). Estimador simulado con σ = 0,3 %. */
  private planetMassFromTracking(id: string) {
    const tr = this.kb.tracks.get(id);
    if (!tr || tr.kind !== 'planet' || !tr.mass || tr.mass.s / tr.mass.v < 0.004 || this.ship.systemId === 'transito') return;
    const sys = this.u.sys(this.ship.systemId);
    if (sys.referenceBody(this.ship.r, this.t).id !== id) { delete this.flags[`massArc:${id}`]; return; }
    const k = `massArc:${id}`;
    const prev = String(this.flags[k] ?? '').split(',').filter(Boolean).map(Number);
    prev.push(this.t);
    this.flags[k] = prev.join(',');
    if (prev.length >= 4 && this.t - prev[0] >= 6 * 3600) {
      const truth = sys.byId.get(id)!.mass;
      const before = tr.mass.v;
      tr.mass = { v: truth * (1 + this.rng.gauss(0, 0.003)), s: truth * 0.003 };
      this.kb.addFact(id, { key: 'masa', label: 'Masa (dinámica de nuestra trayectoria)', value: `${(tr.mass.v / 1.8982e27).toFixed(4)} ± ${(tr.mass.s / 1.8982e27).toFixed(4)} M♃`, source: 'medido', tEmit: this.t, tRecv: this.t });
      this.say('ciencia', `Radiociencia: tras ${((this.t - prev[0]) / 3600).toFixed(1)} h de seguimiento, la masa de ${tr.name} es ${(tr.mass.v / 1.8982e27).toFixed(3)} M♃ (${((tr.mass.v / before - 1) * 100).toFixed(1)} % respecto del valor de la Petrel). Las órbitas de sus lunas se recalculan.`);
    }
  }

  /** Navegación relativa a un planeta medido con radar en las últimas 24 h: vector nave→planeta (con su ruido). */
  private setParentRel(trackId: string) {
    this.kb.parentRel = null;
    const tr = this.kb.tracks.get(trackId);
    if (!tr?.parent || this.ship.systemId === 'transito') return;
    const tRad = Number(this.flags[`radar:${tr.parent}`] ?? -1e12);
    if (this.t - tRad > 3 * 86400) return; // cámara de navegación de gran campo + rango de radar de hasta 3 días
    const sys = this.u.sys(this.ship.systemId);
    if (!sys.byId.has(tr.parent)) return;
    const st = sys.stateOf(tr.parent, this.t);
    const r = sub(st.r, this.ship.r), d = len(r);
    const nz = 1.5e-6 * d + 20;
    this.kb.parentRel = { id: tr.parent, r: add(r, v3(this.rng.gauss(0, nz), this.rng.gauss(0, nz), this.rng.gauss(0, nz))), v: add(sub(st.v, this.ship.v), v3(this.rng.gauss(0, 0.05), this.rng.gauss(0, 0.05), this.rng.gauss(0, 0.05))) };
  }

  ingest(m: Measurement, quiet = false) {
    const name = this.kb.tracks.get(m.targetId)?.name ?? m.targetId;
    if (m.ok && m.instrument === 'radar') { this.flags[`radar:${m.targetId}`] = this.t; this.planetMassFromTracking(m.targetId); }
    this.setParentRel(m.targetId);
    if (!m.ok) { if (!quiet) this.say('ciencia', `${INSTRUMENTS[m.instrument].name} → ${name}: ${m.reason}`); return; }
    const est = this.shipEst();
    const tr = this.kb.tracks.get(m.targetId);
    if (m.dir && m.sigAng !== undefined && tr) {
      if (!tr.x || this.trackLost(m.targetId, m.dir)) this.initTrackFromDirection(m.targetId, m.dir, est.r);
      else this.kb.updateDirection(m.targetId, m.dir, m.tRecv, m.sigAng, est.r, 0, !!this.kb.parentRel);
    }
    if (m.range !== undefined && m.rangeSig !== undefined && tr?.x) {
      const rr = m.range + (tr.kind === 'probe' || tr.kind === 'station' ? 0 : (tr.radius?.v ?? 0));
      const diff = !!this.kb.parentRel;
      this.kb.updateRange(m.targetId, rr, m.tRecv, m.rangeSig + (tr.radius?.s ?? 0), est.r, diff);
      if (m.rangeRate !== undefined) this.kb.updateRangeRate(m.targetId, m.rangeRate, m.tRecv, 0.02, est.r, est.v, diff);
      // navegación relativa: radar + ángulo a un cuerpo masivo fijan la posición propia respecto de él
      if (m.instrument === 'radar' && (tr.kind === 'planet' || tr.kind === 'moon')) this.relativeNav(m.targetId, m.rangeSig);
    }
    if (m.angDiam && tr && m.range === undefined) {
      const p = this.kb.predict(m.targetId, this.t);
      if (p) {
        const d = len(sub(p.r, est.r));
        const R = (m.angDiam * d) / 2;
        const sR = Math.hypot((m.angDiamSig ?? 0) * d / 2, R * p.sigma / d);
        if (!tr.radius || sR < tr.radius.s) tr.radius = { v: R, s: sR };
      }
    }
    const p = this.kb.predict(m.targetId, this.t);
    let text = `${INSTRUMENTS[m.instrument].name} → ${name}:`;
    if (m.magnitude !== undefined) text += ` mag ${m.magnitude.toFixed(2)};`;
    if (m.range !== undefined) text += ` distancia ${fmtKm(m.range)} ± ${m.rangeSig! < 1 ? m.rangeSig!.toFixed(2) + ' m' : Math.round(m.rangeSig!) + ' m'};`;
    if (m.rangeRate !== undefined) text += ` vel. radial ${m.rangeRate.toFixed(2)} m/s;`;
    if (m.thermal) text += ` disco ${m.thermal.tDisk.toFixed(0)} K${m.thermal.tHot ? `, zona caliente ${m.thermal.tHot.toFixed(0)} ± ${m.thermal.tHotSig.toFixed(0)} K` : ''}${m.thermal.eclipsed ? ' (en eclipse)' : ''};`;
    if (m.spectrum) text += ` ${m.spectrum.geometry}: ${m.spectrum.species.map(s => `${s.name} (SNR ${s.snr.toFixed(0)})`).join(', ')};`;
    if (p) text += ` posición ±${fmtKm(p.sigma)}.`;
    this.kb.parentRel = null;
    if (!quiet) this.say('ciencia', text);
    this.science.dataValue += 1;
    // investigación
    if (m.targetId === 'ambar') {
      if (m.thermal) {
        const amb = this.u.sys('gj784').byId.get('ambar')!.elements!;
        void amb;
        const meanAnom = this.ambarMeanAnomalyEstimate(m.tEmit);
        onAmbarThermal(this.science, this.t, m.thermal, meanAnom);
      }
      if (m.spectrum) onAmbarSpectrum(this.science, this.t, m.spectrum.species, m.spectrum.geometry);
    }
    if (m.targetId === 'ambar' || m.targetId === 'plomo') this.checkAmbarOrbit();
  }

  /** Anomalía media de Ámbar según el MODELO (para ordenar la serie térmica). */
  ambarMeanAnomalyEstimate(t: number): number {
    const tr = this.kb.tracks.get('ambar');
    const cz = this.kb.tracks.get('cierzo');
    if (!tr?.x || !cz?.mass) return 0;
    const pr = this.kb.propagateTrack(tr, t);
    if (!pr) return 0;
    const el = elementsFromState({ r: v3(pr.x[0], pr.x[1], pr.x[2]), v: v3(pr.x[3], pr.x[4], pr.x[5]) }, G * cz.mass.v, t);
    return (el.M0 * 180) / Math.PI;
  }

  private checkAmbarOrbit() {
    const a = this.kb.tracks.get('ambar'), p = this.kb.tracks.get('plomo'), cz = this.kb.tracks.get('cierzo');
    if (!a?.x || !a.P || !cz?.mass || a.nObs < 6) return;
    const aEst = this.trackSemiMajor('ambar') ?? 0;
    const P = 2 * Math.PI * Math.sqrt(Math.max(aEst, 1) ** 3 / (G * cz.mass.v));
    if (this.t - (a.arcStart ?? this.t) < 0.3 * P) { if (this.t - Number(this.flags.arcNoteT ?? -1e9) > 7200) { this.flags.arcNoteT = this.t; this.science.notes.push(`Órbita de Ámbar: arco observado ${((this.t - (a.arcStart ?? this.t)) / 3600).toFixed(1)} h de ~${(P / 3600).toFixed(0)} h; hace falta ≥ 30 % para estimar la excentricidad.`); } return; }
    const mu = G * cz.mass.v;
    const el = elementsFromState({ r: v3(a.x[0], a.x[1], a.x[2]), v: v3(a.x[3], a.x[4], a.x[5]) }, mu, a.epoch);
    // σ de e aproximada desde la covarianza de velocidad
    const sv = Math.sqrt((a.P.d[21] + a.P.d[28] + a.P.d[35]) / 3);
    const vc = Math.sqrt(mu / el.a);
    const eSig = Math.max(0.0005, (2 * sv) / vc, 0.6 * cz.mass.s / cz.mass.v); // la masa del planeta mal conocida distorsiona la forma ajustada
    let ratio: number | null = null;
    if (p?.x && p.nObs >= 6 && this.t - (p.arcStart ?? this.t) > 0.3 * P * 2) {
      const ep = elementsFromState({ r: v3(p.x[0], p.x[1], p.x[2]), v: v3(p.x[3], p.x[4], p.x[5]) }, mu, p.epoch);
      ratio = Math.pow(ep.a / el.a, 1.5);
    }
    onAmbarOrbit(this.science, this.t, el.e, eSig, ratio);
  }

  /** Navegación relativa (aproximación declarada): tras medir distancia y dirección a un cuerpo, el error de la posición
   *  propia queda igual al error del modelo de ese cuerpo (más el ruido de la medición): la geometría relativa es exacta. */
  relativeNav(bodyId: string, rangeSig: number) {
    if (this.ship.systemId === 'transito') return;
    const p = this.kb.predict(bodyId, this.t);
    const sys = this.u.sys(this.ship.systemId);
    if (!p || !sys.byId.has(bodyId)) return;
    const st = sys.stateOf(bodyId, this.t);
    const d = len(sub(st.r, this.ship.r));
    const noise = Math.hypot(rangeSig, 1.5e-6 * d);
    const errBody = sub(p.r, st.r);
    const errVBody = sub(p.v, st.v);
    {
      this.kb.ship.err = add(errBody, v3(this.rng.gauss(0, noise), this.rng.gauss(0, noise), this.rng.gauss(0, noise)));
      this.kb.ship.errV = add(errVBody, v3(this.rng.gauss(0, 0.05), this.rng.gauss(0, 0.05), this.rng.gauss(0, 0.05)));
      this.kb.ship.sigR = Math.max(noise, p.sigma);
      this.kb.ship.sigV = 0.1;
      this.kb.ship.fixTime = this.t;
    }
  }

  // ── Navegación: fijar posición, maniobras ────────────────────────────────────
  /**
   * Navegación relativa a un cuerpo cercano: altimetría con el radar en el periastro y Doppler de la portadora, como la
   * determinación de órbita de las misiones que aerofrenan. Deja la posición y la velocidad estimadas RELATIVAS al
   * cuerpo (según su efeméride en el modelo) a ±150 m y ±5 cm/s; la absoluta sigue con el error de la efeméride. El
   * rastreador estelar solo da ±1 µrad de la distancia al Sol (cientos de km en Marte): no alcanza para un corredor de
   * pocos km de alto.
   */
  relFix(bodyId: string): boolean {
    const s = this.ship;
    if (s.systemId === 'transito' || s.docked) return false;
    const p = this.kb.predict(bodyId, this.t), sys = this.u.sys(s.systemId), b = sys.byId.get(bodyId);
    if (!p || !b) return false;
    const st = sys.stateOf(bodyId, this.t);
    if (len(sub(s.r, st.r)) > 50 * b.radius) return false;
    const n = (sg: number) => v3(this.rng.gauss(0, sg), this.rng.gauss(0, sg), this.rng.gauss(0, sg));
    const relR = add(sub(s.r, st.r), n(150 / Math.sqrt(3))), relV = add(sub(s.v, st.v), n(0.05 / Math.sqrt(3)));
    const nav = this.kb.ship;
    nav.err = sub(add(p.r, relR), s.r); nav.errV = sub(add(p.v, relV), s.v);
    nav.fixTime = this.t;
    return true;
  }

  /**
   * Fijación con la baliza de una estación o un depósito en alcance: la posición y la velocidad estimadas quedan exactas
   * RESPECTO DE ELLA (±5 m, ±1 cm/s), aunque la absoluta tenga el error de las efemérides (a la distancia de Neptuno, el
   * rastreador estelar da la posición a miles de km). Los saltos hacia el puerto se calculan con eso.
   */
  beaconFix(stationId: string): boolean {
    const s = this.ship, d = STATIONS[stationId];
    if (!d || s.systemId !== d.systemId || s.docked) return false;
    const sys = this.u.sys(d.systemId), st = sys.stateOf(stationId, this.t), p = this.kb.predict(stationId, this.t);
    if (!p || len(sub(s.r, st.r)) > d.beaconRange) return false;
    const n = (sg: number) => v3(this.rng.gauss(0, sg), this.rng.gauss(0, sg), this.rng.gauss(0, sg));
    const nav = this.kb.ship;
    nav.err = sub(add(p.r, add(sub(s.r, st.r), n(3))), s.r); nav.errV = sub(add(p.v, add(sub(s.v, st.v), n(0.006))), s.v);
    nav.fixTime = this.t;
    return true;
  }

  navFix() {
    const s = this.ship;
    if (s.systemId === 'transito') return;
    const nav = this.kb.ship;
    const bs = this.stationHere(), bd = bs ? STATIONS[bs] : null;
    if (bd && len(sub(this.u.sys(bd.systemId).posOf(bd.id, this.t), s.r)) < bd.beaconRange) {
      nav.err = v3(this.rng.gauss(0, 5), this.rng.gauss(0, 5), this.rng.gauss(0, 5)); nav.errV = v3(); nav.sigR = 8; nav.sigV = 0.005;
      // las balizas también transmiten la efeméride de la estación (su órbita envejece si no se renueva)
      const home = this.u.sys(bd.systemId);
      const st = home.stateOf(bd.id, this.t), pc = home.stateOf(bd.parent, this.t);
      const n = () => this.rng.gauss(0, 3);
      this.kb.initOrbit(bd.id, { r: add(sub(st.r, pc.r), v3(n(), n(), n())), v: sub(st.v, pc.v) }, this.t, 5, 0.002);
      this.say('info', `Fijación con balizas de ${bd.short}: ±8 m (efeméride de la estación actualizada).`);
      return;
    }
    // dirección a la estrella (rastreador estelar, 1 µrad) + distancia por radar a un cuerpo bien rastreado
    const r = len(s.r);
    let sigRad = nav.sigR;
    let source = 'sin referencia de distancia mejor que la actual';
    if (s.instruments.radar) {
      for (const tr of this.kb.tracks.values()) {
        if (tr.systemId !== s.systemId || tr.kind === 'star' || !tr.x) continue;
        const p = this.kb.predict(tr.id, this.t);
        if (!p) continue;
        const d = len(sub(p.r, this.shipEst().r));
        const b = this.u.sys(s.systemId).byId.get(tr.id)!;
        const sigma = b.surface.crossSection ?? Math.PI * b.radius * b.radius * 0.1;
        if (d < 5e7 * Math.pow(sigma, 0.25) && p.sigma < sigRad) { sigRad = Math.max(p.sigma, 50); source = `radar a ${tr.name}`; }
      }
    }
    const sigTan = Math.max(1e-6 * r, 20);
    const sig = Math.hypot(sigTan, sigRad);
    // medición sintética de la posición (verdad + ruido) y combinación de Kalman con la estimación previa
    const k = (nav.sigR * nav.sigR) / (nav.sigR * nav.sigR + sig * sig);
    const z = v3(this.rng.gauss(0, sig / Math.sqrt(3)), this.rng.gauss(0, sig / Math.sqrt(3)), this.rng.gauss(0, sig / Math.sqrt(3)));
    nav.err = add(nav.err, scale(sub(z, nav.err), k));
    nav.sigR = Math.sqrt(1 / (1 / (nav.sigR * nav.sigR) + 1 / (sig * sig)));
    nav.errV = scale(nav.errV, 0.3); nav.sigV = Math.max(0.01, nav.sigV * 0.3);
    nav.fixTime = this.t;
    this.say('info', `Fijación de posición (rastreador estelar + ${source}): ±${fmtKm(nav.sigR)}.`);
  }

  addManeuver(t: number, dv: Vec3, refId: string) {
    const m: Maneuver = { id: this.maneuverId++, t, dv, frame: 'orbital', refId };
    this.maneuvers.push(m);
    return m;
  }

  /** Programa el asistente para ejecutar la próxima maniobra con el motor principal. */
  armBurn(m: Maneuver) {
    const sh = this.shipStateAt(m.refId, m.t);
    if (!sh) return;
    // igualar velocidad con un objetivo: Δv recalculado con el estado actual (corrige errores del primer encendido)
    if (m.matchTarget) {
      const tp = this.kb.predict(m.matchTarget, m.t), rp = this.kb.predict(m.refId, m.t);
      if (tp && rp) m.dv = inertialToOrbital(sub(sub(tp.v, rp.v), sh.v), sh.r, sh.v);
    }
    m.armed = true;
    // dirección inercial evaluada en el instante de la maniobra (propagación kepleriana del modelo)
    const dvI = orbitalToInertial(m.dv, sh.r, sh.v);
    const dur = burnDuration(this.ship, len(m.dv));
    this.ap.burn = { active: true, dvRemaining: dvI, tStart: m.t - dur / 2, label: `Δv ${len(m.dv).toFixed(1)} m/s (${dur.toFixed(0)} s)` };
    this.ap.point = 'node';
    this.say('asistente', `Asistente: orientando al vector de maniobra; encendido de ${dur.toFixed(0)} s centrado en el nodo.`);
  }

  /** Estado estimado de la nave relativo a un cuerpo, propagado (Kepler, modelo) hasta t. */
  shipStateAt(refId: string, t: number): { r: Vec3; v: Vec3 } | null {
    const est = this.shipEst();
    const p0 = this.kb.predict(refId, this.t);
    const p1 = this.kb.predict(refId, t);
    if (!p0 || !p1) return null;
    const rel = { r: sub(est.r, p0.r), v: sub(est.v, p0.v) };
    const tr = this.kb.tracks.get(refId);
    const mu = tr?.kind === 'star' ? G * (this.kb.starMass.get(this.ship.systemId)?.v ?? 0) : G * (tr?.mass?.v ?? 0);
    return mu > 0 && Math.abs(t - this.t) > 1 ? propagate(rel, mu, t - this.t) : rel;
  }

  /** Asistente de encuentro: dos encendidos (transferencia de Lambert sobre el modelo) hacia el objetivo. */
  planRendezvous(maxDv = Infinity): boolean {
    const s = this.ship;
    if (!this.targetId || s.systemId === 'transito' || s.docked) { this.say('aviso', 'Encuentro: elegí un objetivo en este sistema.'); return false; }
    const est = this.shipEst();
    const p = planRendezvous(this.kb, s.systemId, this.targetId, est.r, est.v, this.t);
    if (!p.ok) { this.say('aviso', `Encuentro: ${p.reason}`); return false; }
    if (p.dvTotal > maxDv) { this.say('aviso', `Encuentro con ${this.kb.tracks.get(this.targetId)?.name ?? this.targetId}: pide ≈ ${(p.dvTotal / 1000).toFixed(1)} km/s y el LH₂ a bordo da ≈ ${(maxDv / 1000).toFixed(1)} km/s (con 10 % de reserva). No lo intento.`); return false; }
    const sh1 = this.shipStateAt(p.refId, p.t1)!;
    this.maneuvers = [];
    this.ap.burn = null;
    const m1 = this.addManeuver(p.t1, inertialToOrbital(p.dv1, sh1.r, sh1.v), p.refId);
    const m2 = this.addManeuver(p.t2, v3(), p.refId);
    m2.auto = true; m2.matchTarget = this.targetId;
    this.armBurn(m1);
    const name = this.kb.tracks.get(this.targetId)?.name ?? this.targetId;
    const ve = SHIP.main.isp * 9.80665;
    const prop = shipMass(s) * (1 - Math.exp(-p.dvTotal / ve));
    this.say('asistente', `Encuentro con ${name}: encendido de ${len(p.dv1).toFixed(0)} m/s en ${((p.t1 - this.t) / 60).toFixed(0)} min, vuelo de ${((p.t2 - p.t1) / 3600).toFixed(1)} h y frenado de ~${len(p.dv2).toFixed(0)} m/s (Δv total ${p.dvTotal.toFixed(0)} m/s, ~${(prop / 1e3).toFixed(1)} t LH₂). El frenado se arma solo; después, aproximación con lidar.`);
    return true;
  }

  // ── Objetivo ─────────────────────────────────────────────────────────────────
  /** Contactos elegibles como objetivo en el sistema actual (sin la estrella), del más cercano al más lejano (modelo). */
  targetCandidates(): { tr: Track; d: number }[] {
    const sid = this.ship.systemId;
    if (sid === 'transito') return [];
    const est = this.shipEst();
    const out: { tr: Track; d: number }[] = [];
    for (const tr of this.kb.tracks.values()) {
      if (tr.systemId !== sid || tr.kind === 'star') continue;
      const p = this.kb.predict(tr.id, this.t);
      out.push({ tr, d: p ? len(sub(p.r, est.r)) : Infinity });
    }
    return out.sort((a, b) => a.d - b.d);
  }

  /** Estado (marco estimado) del objetivo: medido por el lidar si está en alcance, si no el del modelo. */
  targetStateEst(id: string): { r: Vec3; v: Vec3 } | null {
    const sys = this.ship.systemId === 'transito' ? null : this.u.sys(this.ship.systemId);
    if (sys && this.ship.instruments.lidar && sys.byId.has(id)) {
      const st = sys.stateOf(id, this.t);
      if (len(sub(st.r, this.ship.r)) < 5e5) { const est = this.shipEst(); return { r: add(est.r, sub(st.r, this.ship.r)), v: add(est.v, sub(st.v, this.ship.v)) }; }
    }
    const p = this.kb.predict(id, this.t);
    return p ? { r: p.r, v: p.v } : null;
  }

  setTarget(id: string | null) {
    if (id === this.targetId) return;
    this.targetId = id;
    if (!id) { this.say('info', 'Objetivo liberado.'); return; }
    const c = this.targetCandidates().find(x => x.tr.id === id);
    this.say('info', `Objetivo: ${c?.tr.name ?? id}${c && Number.isFinite(c.d) ? ' a ' + fmtKm(c.d) : ''}.`);
  }

  /** El piloto tomó un mando que contradice al piloto IA: se desconecta sin tocar lo que el piloto acaba de elegir. */
  manualOverride(why: string) { disengageAi(this, why, true); }

  /** Siguiente (dir = 1) o anterior (−1) contacto por distancia. */
  cycleTarget(dir: 1 | -1) {
    const list = this.targetCandidates();
    if (!list.length) return;
    const i = list.findIndex(x => x.tr.id === this.targetId);
    const j = i < 0 ? (dir > 0 ? 0 : list.length - 1) : (i + dir + list.length) % list.length;
    this.setTarget(list[j].tr.id);
  }

  // ── Pliegue ──────────────────────────────────────────────────────────────────
  armWarp(plan: WarpPlan, predictedExitModel: Vec3, sigma: number) {
    this.warp.plan = plan;
    this.flags.planSigma = sigma;
    (this.flags as Record<string, unknown>).planExitModel = JSON.stringify(predictedExitModel);
    this.say('info', `Plan de pliegue cargado: ${this.u.sys(plan.destSystem).def.name}, ${plan.vEffC.toFixed(0)} c, dispersión prevista ±${fmtKm(sigma)}.`);
  }

  warpBlockers(): string[] {
    return formationBlockers(this.u, this.ship, this.warp.plan, this.t, { mainOn: (this.lastAct?.thrustMain ?? 0) > 0 });
  }

  formWarp(): boolean {
    const bl = this.warpBlockers();
    if (bl.length) { this.say('aviso', `No se puede formar el campo: ${bl.join(' ')}`); return false; }
    this.ap.point = 'killrot';
    beginFormation(this.warp, this.u, this.ship, this.t);
    this.say('info', 'Formación del campo: 90 s. Mantené la nave quieta y el motor apagado.');
    return true;
  }

  abortTransit() {
    const tr = this.warp.transit;
    if (!tr || this.warp.phase !== 'transit' || tr.aborted) return;
    if (this.ship.accumulator < WARP.formationEnergy) { this.say('alarma', `Aborto imposible: el acumulador tiene ${(this.ship.accumulator / 1e9).toFixed(2)} GJ y se necesitan ${WARP.formationEnergy / 1e9} GJ.`); return; }
    this.ship.accumulator -= WARP.formationEnergy;
    tr.aborted = true; tr.tAbort = this.t;
    this.say('aviso', 'Aborto: el campo se invierte hacia la superficie isopotencial de partida.');
  }

  takeAltExit() {
    const tr = this.warp.transit;
    if (!tr || !tr.plan.altExit || tr.usingAlt) return;
    if (this.ship.accumulator < WARP.altExitEnergy) { this.say('aviso', 'Energía insuficiente para la salida alternativa.'); return; }
    this.ship.accumulator -= WARP.altExitEnergy;
    tr.usingAlt = true;
    this.say('aviso', 'Salida alternativa seleccionada.');
  }

  private forceCollapse(why: string) {
    const tr = this.warp.transit!;
    const prog = transitProgress(tr, this.t);
    this.say('alarma', `¡COLAPSO FORZADO del campo: ${why}!`);
    if (prog < 0.5) { tr.aborted = true; tr.tAbort = this.t; tr.tArrive = this.t; tr.tStart = this.t - 1; }
    tr.dispersion = scale(tr.dispersion, WARP.forcedDispersionMul);
    this.ship.tRing += WARP.forcedHeat / SHIP.thermal.ringC;
    this.ship.components.ring.health = Math.max(0, this.ship.components.ring.health - WARP.forcedRingDamage);
    this.ship.components.ring.status = 'degradado';
    this.completeExit();
  }

  private completeExit() {
    const tr = this.warp.transit!;
    const planExit = tr.usingAlt && tr.plan.altExit ? tr.plan.altExit : tr.plan.exit;
    const phiEntry = tr.phiEntry;
    const res = resolveExit(this.warp, this.u, this.ship, this.t, this.rng);
    for (const m of res.messages) this.say(res.forced ? 'alarma' : 'mision', m);
    this.warpIdx = 0;
    this.stopRequested = true; // no seguir integrando a la aceleración del tránsito después de salir
    // el estimador propio: la computadora cree estar en la salida planificada, con la velocidad del modelo
    const sid = res.sysId;
    const ref = modelReference(this.kb, sid, planExit, this.t);
    const vRelModel = sub(this.ship.v, this.u.sys(sid).stateOf(res.refId, this.t).v);
    const estV = add(ref.v, vRelModel);
    this.kb.ship.systemId = sid;
    this.kb.ship.err = sub(planExit, this.ship.r);
    this.kb.ship.errV = sub(estV, this.ship.v);
    this.kb.ship.sigR = Math.max(Number(this.flags.planSigma) || 1e6, len(this.kb.ship.err) * 0.5);
    this.kb.ship.sigV = Math.max(1, len(this.kb.ship.errV));
    // medición de salida: nivel del campo (Φ) + sensor de tensión (τ) → distancia y masa de la estrella
    this.exitMeasurement(sid, phiEntry);
    this.navCtx = this.computeNav();
  }

  /** El tránsito como instrumento: r★ = √(2|Φ★|/τ★), M★ = |Φ★|·r★/G (sensor de tensión: postulado ficticio). */
  private exitMeasurement(sid: string, phiEntry: number) {
    const s = this.ship;
    const tauTrue = this.u.tau(sid, s.r, this.t);
    const tauMeas = tauTrue * (1 + this.rng.gauss(0, 0.001));
    const info = this.navInfo(sid);
    const est = this.shipEst();
    const bodies = modelBodies(this.kb, sid, this.t).filter(b => b.kind !== 'star');
    let phiPl = 0, tauPl = 0;
    for (const b of bodies) { const d = len(sub(est.r, b.p)); phiPl -= b.mu / d; tauPl += (2 * b.mu) / (d * d * d); }
    const phiGal = modelPhi(this.kb, info, est.r, this.t, []);
    const phiStar = phiEntry - phiGal - phiPl;
    const tauStar = tauMeas - tauPl;
    if (tauPl > 0.15 * tauMeas || phiStar >= 0) { this.say('ciencia', 'Medición de salida: cerca de un planeta; la contribución estelar no se puede separar con confianza.'); return; }
    const known = this.kb.starMass.get(sid)!;
    if (known.s / known.v < 0.01) {
      // masa ya conocida: el nivel Φ basta para la distancia (r = GM/|Φ★|) → fijación de posición
      const rK = (G * known.v) / Math.abs(phiStar);
      const dirK = norm(scale(s.r, -1));
      this.kb.ship.err = sub(scale(norm(add(dirK, v3(this.rng.gauss(0, 1e-6), this.rng.gauss(0, 1e-6), this.rng.gauss(0, 1e-6)))), -rK), s.r);
      this.kb.ship.sigR = Math.max(rK * known.s / known.v, 1e-6 * rK);
      this.say('ciencia', `Salida en sistema conocido: posición fijada por el nivel del campo (±${fmtKm(this.kb.ship.sigR)}).`);
      return;
    }
    const r = Math.sqrt((2 * Math.abs(phiStar)) / tauStar);
    const M = (Math.abs(phiStar) * r) / G;
    const sigFrac = Math.hypot(0.0005, tauPl / tauMeas * 0.3);
    const prior = this.kb.starMass.get(sid)!;
    const sM = M * sigFrac * 2;
    const w = 1 / (prior.s * prior.s), wm = 1 / (sM * sM);
    const Mnew = (prior.v * w + M * wm) / (w + wm);
    const ratio = (Mnew / prior.v - 1) * 100;
    this.kb.starMass.set(sid, { v: Mnew, s: Math.sqrt(1 / (w + wm)) });
    this.kb.invalidatePredictions();   // cambia μ de todas las pistas de este sistema
    // posición propia: dirección a la estrella medida + distancia r
    const dirStar = norm(scale(s.r, -1));
    const noisy = norm(add(dirStar, v3(this.rng.gauss(0, 1e-6), this.rng.gauss(0, 1e-6), this.rng.gauss(0, 1e-6))));
    const rMeas = r;
    const estR = scale(noisy, -rMeas);
    this.kb.ship.err = sub(estR, s.r);
    this.kb.ship.sigR = Math.hypot(rMeas * sigFrac, 1e-6 * rMeas);
    this.kb.addFact(sid, { key: 'masa', label: 'Masa (medición de salida)', value: `${(Mnew / 1.98847e30).toFixed(4)} ± ${(Math.sqrt(1 / (w + wm)) / 1.98847e30).toFixed(4)} M☉`, source: 'ficcion', tEmit: this.t, tRecv: this.t, note: 'Nivel del campo Φ (motor) + gradiente de marea τ (sensor de tensión): postulado ficticio.' });
    this.say('ciencia', `Medición de salida: r★ = ${(rMeas / 1.495978707e11).toFixed(4)} UA, M★ = ${(M / 1.98847e30).toFixed(3)} M☉. ${Math.abs(ratio) > 1 ? `La estrella es ${Math.abs(ratio).toFixed(1)} % ${ratio < 0 ? 'menos' : 'más'} masiva de lo que suponíamos: por eso salimos ${ratio < 0 ? 'más adentro' : 'más afuera'} de lo planeado.` : 'Coincide con el modelo previo.'}`);
    this.flags.massMeasured = true;
  }

  // ── Remolque (fracaso recuperable) ───────────────────────────────────────────
  /** Pide a la estación del sistema que envíe un remolque. El pedido viaja a velocidad luz; el remolque, a ~60 km/s tras 6 h de preparación. */
  requestTug() {
    const s = this.ship, sid = this.stationHere();
    if (!sid || s.docked || this.flags.tugEta) return;
    const port = this.portPos(this.t, sid);
    const d = len(sub(s.r, port));
    const eta = this.t + d / C + 6 * HOUR + d / 60e3;
    this.flags.tugEta = eta; this.flags.tugFrom = sid;
    tugRequested(this, d, sid);
    this.say('mision', `Pedido de remolque transmitido. ${STATIONS[sid].short} lo recibirá en ${(d / C / 60).toFixed(1)} min (luz); el remolque llegará en ~${((eta - this.t) / 3600).toFixed(0)} h.`);
  }

  private stepTug() {
    const eta = Number(this.flags.tugEta || 0);
    if (!eta || this.t < eta || this.ship.docked) return;
    const sd = STATIONS[String(this.flags.tugFrom || 'umbral')] ?? STATIONS.umbral;
    if (this.ship.systemId !== sd.systemId) { this.flags.tugEta = 0; return; }
    const st = this.u.sys(sd.systemId).stateOf(sd.id, this.t);
    this.ship.docked = sd.id;
    this.ship.r = add(st.r, scale(this.portAxis(this.t, sd.id), sd.port + SHIP.length / 2)); this.ship.v = st.v; this.ship.w = v3();
    this.flags.tugEta = 0; this.flags.towed = true;
    this.say('mision', `El remolque de ${sd.short} nos acopló a la estación. Volvimos, aunque no por nuestros medios.`);
    // factura del remolque y, como en todo acople, la entrega de los datos: llegaron, aunque remolcados
    econTugArrived(this, sd.id);
  }

  // ── Sondas y dron ───────────────────────────────────────────────────────────
  launchProbe(targetId: string) {
    const s = this.ship;
    if (s.probes <= 0) { this.say('aviso', 'No quedan sondas de muestreo.'); return; }
    if (s.systemId === 'transito') return;
    const sys = this.u.sys(s.systemId);
    const p = this.kb.predict(targetId, this.t);
    if (!p) return;
    const d = len(sub(p.r, this.shipEst().r));
    if (d > 3e9) { this.say('aviso', 'Objetivo fuera del alcance de las sondas (3 millones de km).'); return; }
    const rs = this.kb.relSigma(targetId, this.t);
    if (rs > 2e4) { this.say('aviso', `La posición del objetivo respecto de su planeta es demasiado incierta (±${fmtKm(rs)}) para guiar una sonda: refiná el modelo con radar y cámara.`); return; }
    const vt = sys.stateOf(targetId, this.t).v;
    const speed = Math.max(3000, len(sub(vt, s.v)));
    const tof = Math.max(4 * HOUR, d / 12000);
    s.probes--;
    this.probes.push({ targetId, tLaunch: this.t, tArrive: this.t + tof, tData: this.t + tof + d / C, stage: 'vuelo', speed });
    this.say('ciencia', `Sonda de muestreo lanzada hacia ${this.kb.tracks.get(targetId)?.name}. Llegada en ${(tof / 3600).toFixed(1)} h; los datos tardarán ${(d / C).toFixed(1)} s más en llegar.`);
  }

  private stepProbes() {
    for (const pf of this.probes) {
      if (pf.stage === 'vuelo' && this.t >= pf.tArrive) pf.stage = 'datos';
      if (pf.stage === 'datos' && this.t >= pf.tData) {
        pf.stage = 'hecho';
        const b = this.u.sys('gj784').byId.get(pf.targetId);
        if (b?.surface.plume) {
          onProbeSample(this.science, this.t, b.surface.plume.species, pf.speed / 1000);
          const k = b.surface.magnetic?.induced ?? 0;
          onInduced(this.science, this.t, k + this.rng.gauss(0, 0.08), 0.08, 'sonda');
          this.say('ciencia', `Datos de la sonda: atravesó la pluma de ${b.name}. Composición in situ: ${b.surface.plume.species.join(', ')}. La sonda se perdió por impactos tras el paso.`);
        } else this.say('ciencia', 'Datos de la sonda: sobrevuelo sin plumas activas detectadas.');
      }
    }
  }

  isolateComponent(id: string) {
    const c = this.ship.components[id];
    if (!c) return;
    c.status = 'aislado';
    this.say('info', `${c.name} aislado: se detiene la fuga, se pierde su capacidad.`);
  }

  droneRepair(id: string) {
    const c = this.ship.components[id];
    if (!c || this.ship.drone !== 'bay' || this.drone) return;
    if (this.warp.phase !== 'idle') { this.say('aviso', 'El dron no puede salir durante el pliegue.'); return; }
    this.ship.drone = 'out';
    this.drone = { kind: 'reparar', target: id, tEnd: this.t + 2.5 * HOUR };
    this.say('info', `Dron afuera: reparación de ${c.name} (≈2,5 h). Evitá encender motores.`);
  }

  droneCapture() {
    if (this.ship.drone !== 'bay' || this.drone || this.ship.systemId !== 'gj784') return;
    const sys = this.u.sys('gj784');
    const p = sys.stateOf('petrel', this.t);
    const d = len(sub(p.r, this.ship.r)), rv = len(sub(p.v, this.ship.v));
    if (d > 2000 || rv > 1.5) { this.say('aviso', `El dron necesita la Petrel a < 2 km y < 1,5 m/s (lidar: ${fmtKm(d)}, ${rv.toFixed(1)} m/s).`); return; }
    this.ship.drone = 'out';
    this.drone = { kind: 'capturar', target: 'petrel', tEnd: this.t + 50 * 60 };
    this.say('info', 'Dron en camino a la Petrel. Mantené la posición relativa.');
  }

  private stepDrone() {
    const dt = this.drone;
    if (!dt) return;
    const s = this.ship;
    if (s.tel.thrustN > 0 || s.doseRate > 2e-6) {
      const lost = s.doseRate > 2e-6 && this.rng.next() < 0.002;
      if (lost) {
        this.drone = null;
        // con la mejora del dron de repuesto, el segundo queda listo en la bahía
        if ((s.spareDrone ?? 0) > 0) { s.spareDrone = (s.spareDrone ?? 1) - 1; s.drone = 'bay'; this.say('alarma', 'Perdimos el dron: la radiación dañó su electrónica. El dron de repuesto queda listo en la bahía.'); }
        else { s.drone = 'lost'; this.say('alarma', 'Perdimos el dron: la radiación dañó su electrónica.'); }
        return;
      }
    }
    if (this.t < dt.tEnd) return;
    this.drone = null; s.drone = 'bay';
    if (dt.kind === 'reparar') {
      const c = s.components[dt.target];
      c.health = Math.max(c.health, 0.7); c.status = 'degradado'; c.leak = 0; c.note = 'Parche del dron: 70 % de capacidad.';
      const wing = dt.target.startsWith('rad_p') ? 'port' : 'stbd';
      const refill = Math.min(s.coolantReserve, 1 - s.coolant[wing]);
      s.coolant[wing] += refill; s.coolantReserve -= refill;
      this.say('info', `Reparación completada: ${c.name} al 70 %. Lazo recargado con ${(refill * 100).toFixed(0)} % de la reserva.`);
      droneParts(this, dt.target);   // repuestos de a bordo: se reponen (y se pagan) en el próximo puerto
    } else {
      const sys = this.u.sys('gj784');
      const p = sys.stateOf('petrel', this.t);
      if (len(sub(p.r, s.r)) < 3000) {
        this.petrelRecovered = true; s.cargo += 1150;
        sys.byId.get('petrel')!.elements = undefined;
        sys.def.bodies = sys.def.bodies.filter(b => b.id !== 'petrel');
        sys.order = sys.order.filter(b => b.id !== 'petrel');
        this.say('mision', 'La Petrel está en la bodega. Su registrador sobrevivió: tres años de datos.');
        onPetrelData(this.science, this.t);
      } else this.say('aviso', 'El dron no alcanzó a la Petrel: nos alejamos demasiado.');
    }
  }

  // ── Guardado ────────────────────────────────────────────────────────────────
  save(): string {
    const kbTracks = [...this.kb.tracks.values()].map(tr => ({ ...tr, x: tr.x ? Array.from(tr.x) : null, P: tr.P ? { n: 6, m: 6, d: Array.from(tr.P.d) } : null }));
    return JSON.stringify({
      v: 3, savedAt: Date.now(), homeId: this.homeId, t: this.t, warpIdx: this.warpIdx, ship: this.ship, warp: this.warp, generated: this.u.generated,
      kb: { tracks: kbTracks, starMass: [...this.kb.starMass], ship: this.kb.ship, log: this.kb.log, planeNormal: [...this.kb.planeNormal] },
      ap: this.ap, ai: this.ai, rng: this.rng.save(), science: this.science, mission: this.mission, maneuvers: this.maneuvers, maneuverId: this.maneuverId,
      obs: this.obs, probes: this.probes, drone: this.drone, log: this.log, targetId: this.targetId, refId: this.refId, settings: this.settings,
      flags: this.flags, petrelRecovered: this.petrelRecovered, dopriH: this.dopriH, lastRef: this.lastRef, lastIllum: this.lastIllum, lastDustAlarm: this.lastDustAlarm, lastTension: this.lastTension,
      economy: this.economy,
    }, (_k, v) => (v === Infinity ? 'Infinity' : v === -Infinity ? '-Infinity' : v));
  }

  /**
   * Partidas guardadas antes de que los planetas del Sol tuvieran sus órbitas reales: lo que estaba cerca de un planeta
   * (la nave en vuelo, la salida planificada de un pliegue hacia el Sol) se traslada con él, a la misma posición y
   * velocidad relativas; el modelo de navegación toma las efemérides nuevas; y un plan del piloto IA dentro del sistema
   * solar se descarta (se calculó con los planetas en otro lugar).
   */
  private migrateSolOrbits() {
    const sid = this.u.ensureCatalogSystem('sol');
    if (!sid) return;
    const sys = this.u.sys(sid), old = legacySolElements(sys.def);
    const planets = [...old.keys()];
    const oldState = (id: string, t: number) => { const s0 = stateAt(old.get(id)!, t); return { r: qRotate(sys.def.plane, s0.r), v: qRotate(sys.def.plane, s0.v) }; };
    /** Planeta cuya esfera (con margen) contenía el punto con las órbitas viejas, y su estado viejo y nuevo. */
    const nearPlanet = (x: Vec3, t: number) => {
      for (const id of planets) {
        const o = oldState(id, t);
        if (len(sub(x, o.r)) < 1.5 * sys.soiRadius(id)) return { o, n: sys.stateOf(id, t) };
      }
      return null;
    };
    const s = this.ship;
    let moved = false;
    if (s.systemId === sid && !s.docked) {
      const np = nearPlanet(s.r, this.t);
      if (np) { s.r = add(np.n.r, sub(s.r, np.o.r)); s.v = add(np.n.v, sub(s.v, np.o.v)); moved = true; }
    }
    const tr = this.warp.transit;
    if (tr && tr.plan.destSystem === sid) {
      for (const k of ['exit', 'altExit'] as const) {
        const x = tr.plan[k];
        const np = x ? nearPlanet(x, tr.tArrive) : null;
        if (x && np) tr.plan[k] = add(np.n.r, sub(x, np.o.r));
      }
    }
    // modelo: las pistas de los planetas se rehacen con las efemérides nuevas (las de la Luna y Selene son relativas a la
    // Tierra y siguen valiendo)
    for (const id of planets) this.kb.tracks.delete(id);
    if (s.systemId === sid || tr?.plan.destSystem === sid) {
      if (this.ai.active) { this.ai = newAiPilot(); this.ap.trans = 'off'; this.ap.point = 'hold'; this.ap.holdQ = null; }
      this.ap.burn = null; this.maneuvers = [];
      this.say('aviso', `Los planetas del Sistema Solar tienen ahora sus órbitas reales${moved ? ': la nave se trasladó con el planeta junto al que estaba' : ''}. Un plan del piloto IA o una maniobra programada en este sistema se descartaron; hay que volver a pedirlos.`);
    }
  }

  static load(json: string, catalog: Catalog | null = null): Simulation {
    const d = JSON.parse(json, (_k, v) => (v === 'Infinity' ? Infinity : v === '-Infinity' ? -Infinity : v));
    const sim = new Simulation(catalog, 7703, d.homeId ?? 'umbral', d.ship?.model ?? 'golondrina');
    sim.log = [];
    // sistemas generados en la partida: se regeneran igual (semilla fija por estrella) antes de restaurar el conocimiento
    for (const id of (d.generated ?? []) as string[]) sim.u.ensureCatalogSystem(id);
    sim.t = d.t; sim.warpIdx = d.warpIdx; sim.ship = d.ship;
    sim.ship.model ??= 'golondrina'; sim.ship.tanks ??= []; sim.ship.hunger ??= 0; sim.warp = d.warp; sim.ap = d.ap; sim.ai = d.ai ?? newAiPilot();
    sim.rng.load(d.rng); sim.science = d.science; sim.mission = d.mission; sim.maneuvers = d.maneuvers; sim.maneuverId = d.maneuverId;
    sim.obs = d.obs; sim.probes = d.probes; sim.drone = d.drone; sim.log = d.log; sim.targetId = d.targetId; sim.refId = d.refId; sim.settings = d.settings;
    sim.flags = d.flags; sim.petrelRecovered = d.petrelRecovered; sim.dopriH = d.dopriH; sim.lastRef = d.lastRef; sim.lastIllum = d.lastIllum; sim.lastDustAlarm = d.lastDustAlarm; sim.lastTension = d.lastTension;
    sim.kb.tracks.clear();
    for (const tr of d.kb.tracks) sim.kb.tracks.set(tr.id, { ...tr, x: tr.x ? Float64Array.from(tr.x) : null, P: tr.P ? { n: 6, m: 6, d: Float64Array.from(tr.P.d) } : null });
    sim.kb.starMass = new Map(d.kb.starMass); sim.kb.ship = d.kb.ship; sim.kb.log = d.kb.log; sim.kb.planeNormal = new Map(d.kb.planeNormal);
    if ((d.v ?? 1) < 2 && catalog) sim.migrateSolOrbits();
    if (catalog) addSolEphemerides(sim.kb, sim.u, sim.t);   // partidas guardadas antes de que existieran
    if (sim.petrelRecovered) {
      const sys = sim.u.sys('gj784');
      sys.def.bodies = sys.def.bodies.filter(b => b.id !== 'petrel');
      sys.order = sys.order.filter(b => b.id !== 'petrel');
    }
    // economía (v 3): con sus mejoras, que rehacen la especificación activa; una partida de antes recibe la inicial,
    // coherente con lo que la misión ya registra
    if (d.economy) loadEconomy(sim, d.economy);
    else migrateEconomy(sim);
    return sim;
  }
}

/**
 * Distancia legible. `fmt` reutiliza los formateadores de `core/units.ts`: crear un `Intl.NumberFormat` en cada llamada
 * costaba ≈ 65 µs y esto se llama decenas de veces por cuadro (HUD, consolas y notas del piloto IA). Misma salida,
 * ahora ≈ 1,5 µs.
 */
export function fmtKm(m: number): string {
  if (!Number.isFinite(m)) return "—";
  const a = Math.abs(m);
  if (a < 1000) return `${fmt(m, a < 10 ? 1 : 0)} m`;
  if (a < 1e9) return `${fmt(m / 1e3, a < 1e4 ? 1 : 0)} km`;
  if (a < 0.05 * 1.495978707e11) return `${fmt(m / 1e9, 2)} M km`;
  return `${fmt(m / 1.495978707e11, 3)} UA`;
}

export { holdPower, LY, stateAt };
